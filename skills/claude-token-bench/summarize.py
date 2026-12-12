#!/usr/bin/env python3
"""Summarise bench.sh results per arm.

Usage: summarize.py OUT_DIR [--json]
Reads OUT_DIR/ledger.tsv and the stream-json files it lists.
"""
import argparse
import csv
import json
import pathlib
import sys

# USD per million tokens, list price. Prices as of 2026-12-12, edit for your model.
# A model id matches an entry exactly or with a suffix (for example a date).
PRICES = {
    "claude-sonnet-5-5": {
        "input": 2.00,
        "cache_read": 0.10,
        "cache_write_5m": 2.50,
        "cache_write_1h": 4.00,
        "output": 10.00,
    },
}

TOKEN_KINDS = ("input", "cache_read", "cache_write_5m", "cache_write_1h", "output")
CONTEXT_KINDS = ("input", "cache_read", "cache_write_5m", "cache_write_1h")
USAGE_FIELDS = ("input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens", "output_tokens")


def price_for(model):
    for name, price in PRICES.items():
        if model == name or model.startswith(name + "-"):
            return price
    return None


def read_events(path):
    """Yield each JSON object in a stream file; skip anything else."""
    if not path.is_file():
        return
    with open(path, encoding="utf-8", errors="replace") as handle:
        for line in handle:
            try:
                event = json.loads(line)
            except ValueError:
                continue
            if isinstance(event, dict):
                yield event


def merge_usage(old, new):
    """The stream repeats a message once per content block: keep the largest of each count."""
    merged = dict(old)
    for field in USAGE_FIELDS:
        merged[field] = max(old.get(field) or 0, new.get(field) or 0)
    split = dict(old.get("cache_creation") or {})
    for field, value in (new.get("cache_creation") or {}).items():
        if isinstance(value, int):
            split[field] = max(split.get(field) or 0, value)
    merged["cache_creation"] = split
    return merged


def token_counts(usage):
    split = usage.get("cache_creation") or {}
    write_5m = split.get("ephemeral_5m_input_tokens") or 0
    write_1h = split.get("ephemeral_1h_input_tokens") or 0
    # Writes without a 5m/1h label are priced at the 5m rate.
    write_5m += max(0, (usage.get("cache_creation_input_tokens") or 0) - write_5m - write_1h)
    return {
        "input": usage.get("input_tokens") or 0,
        "cache_read": usage.get("cache_read_input_tokens") or 0,
        "cache_write_5m": write_5m,
        "cache_write_1h": write_1h,
        "output": usage.get("output_tokens") or 0,
    }


def parse_stream(path):
    """Metrics for one run."""
    calls = {}  # message id -> (model, usage, is_subagent), in first-seen order
    tools_loaded = None
    compactions = 0
    result_output = 0
    for event in read_events(path):
        kind = event.get("type")
        if kind == "system":
            if event.get("subtype") == "init" and tools_loaded is None:
                tools_loaded = len(event.get("tools") or [])
            elif event.get("subtype") == "compact_boundary":
                compactions += 1
        elif kind == "result":
            result_output += (event.get("usage") or {}).get("output_tokens") or 0
        elif kind == "assistant":
            message = event.get("message") or {}
            key, usage = message.get("id"), message.get("usage")
            if not key or not usage:
                continue
            old = calls.get(key, ("", {}, False))[1]
            calls[key] = (message.get("model") or "", merge_usage(old, usage), bool(event.get("parent_tool_use_id")))

    tokens = dict.fromkeys(TOKEN_KINDS, 0)
    usd = 0.0
    unpriced = set()
    models = set()
    first_request = None
    for model, usage, is_subagent in calls.values():
        counts = token_counts(usage)
        if first_request is None and not is_subagent:
            first_request = sum(counts[k] for k in CONTEXT_KINDS)
        for k in TOKEN_KINDS:
            tokens[k] += counts[k]
        if not any(counts.values()):
            continue
        models.add(model)
        price = price_for(model)
        if price is None:
            unpriced.add(model or "unknown")
        else:
            usd += sum(counts[k] * price[k] for k in TOKEN_KINDS) / 1e6

    # Per-message output counts in the stream can be partial; the result event has the total.
    missing_output = result_output - tokens["output"]
    if missing_output > 0:
        tokens["output"] = result_output
        price = price_for(next(iter(models))) if len(models) == 1 else None
        if price:
            usd += missing_output * price["output"] / 1e6

    return {
        "has_data": bool(calls),
        "calls": len(calls),
        "first_request": first_request,
        "context_processed": sum(tokens[k] for k in CONTEXT_KINDS),
        "tokens": tokens,
        "tools_loaded": tools_loaded,
        "compactions": compactions,
        "usd": usd,
        "unpriced_models": sorted(unpriced),
    }


def aggregate(runs):
    firsts = [r["first_request"] for r in runs if r["first_request"] is not None]
    tools = sorted({r["tools_loaded"] for r in runs if r["tools_loaded"] is not None})
    checked = [r for r in runs if r["check"] != "none"]
    return {
        "runs": len(runs),
        "runs_without_data": sum(not r["has_data"] for r in runs),
        "passed": sum(r["check"] == "pass" for r in checked),
        "checked": len(checked),
        "mean_first_request": round(sum(firsts) / len(firsts)) if firsts else None,
        "context_processed": sum(r["context_processed"] for r in runs),
        "tokens": {k: sum(r["tokens"][k] for r in runs) for k in TOKEN_KINDS},
        "tools_loaded": tools,
        "compactions": sum(r["compactions"] for r in runs),
        "usd": round(sum(r["usd"] for r in runs), 6),
        "unpriced_models": sorted({m for r in runs for m in r["unpriced_models"]}),
    }


def summarize(out_dir):
    with open(out_dir / "ledger.tsv", encoding="utf-8", newline="") as handle:
        rows = list(csv.DictReader(handle, delimiter="\t"))
    arms = {}
    for row in rows:
        run = parse_stream(out_dir / row["stream"])
        run.update(rep=int(row["rep"]), task=row["task"], rc=int(row["rc"]), check=row["check"])
        arms.setdefault(row["arm"], []).append(run)
    result = {}
    for name, runs in arms.items():
        entry = aggregate(runs)
        entry["reps"] = {
            str(rep): aggregate([r for r in runs if r["rep"] == rep]) for rep in sorted({r["rep"] for r in runs})
        }
        entry["per_run"] = runs
        result[name] = entry
    return {"arms": result}


def cells(entry):
    first = entry["mean_first_request"]
    tools = entry["tools_loaded"]
    if not tools:
        tools_text = "?"
    elif len(tools) == 1:
        tools_text = str(tools[0])
    else:
        tools_text = f"{tools[0]}-{tools[-1]}"
    return [
        str(entry["runs"]),
        f"{entry['passed']}/{entry['checked']}" if entry["checked"] else "-",
        "?" if first is None else f"{first:,}",
        f"{entry['context_processed']:,}",
        tools_text,
        str(entry["compactions"]),
        f"${entry['usd']:.4f}" + ("*" if entry["unpriced_models"] else ""),
    ]


def table(header, rows):
    lines = ["| " + " | ".join(header) + " |", "|" + "---|" * len(header)]
    lines += ["| " + " | ".join(row) + " |" for row in rows]
    return "\n".join(lines)


def render(summary):
    columns = ["runs", "pass", "mean first request", "context processed", "tools loaded", "compactions", "list price"]
    arms = summary["arms"]
    parts = [
        table(["arm"] + columns, [[name] + cells(a) for name, a in arms.items()]),
        "\nPer rep\n",
        table(["arm", "rep"] + columns, [[name, rep] + cells(e) for name, a in arms.items() for rep, e in a["reps"].items()]),
    ]
    empty = [f"{name}: {a['runs_without_data']}" for name, a in arms.items() if a["runs_without_data"]]
    if empty:
        parts.append("\nRuns with no usage data (they count as 0 tokens and $0): " + ", ".join(empty))
    unpriced = sorted({m for a in arms.values() for m in a["unpriced_models"]})
    if unpriced:
        parts.append("\n* price leaves out models missing from PRICES: " + ", ".join(unpriced))
    return "\n".join(parts)


def main(argv=None):
    parser = argparse.ArgumentParser(description="Summarise bench.sh results per arm.")
    parser.add_argument("out_dir", type=pathlib.Path)
    parser.add_argument("--json", action="store_true", help="machine-readable output, with per-run detail")
    args = parser.parse_args(argv)
    if not (args.out_dir / "ledger.tsv").is_file():
        print(f"summarize.py: no ledger.tsv in {args.out_dir}", file=sys.stderr)
        return 1
    summary = summarize(args.out_dir)
    print(json.dumps(summary, indent=2) if args.json else render(summary))
    return 0


if __name__ == "__main__":
    sys.exit(main())
