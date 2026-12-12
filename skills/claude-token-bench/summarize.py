#!/usr/bin/env python3
"""Summarise bench.sh results per arm.

Usage: summarize.py OUT_DIR [--json]
Reads OUT_DIR/ledger.tsv and the stream-json files it lists.
Exits 1 if a run failed, did not finish, has no usage data or a partial stream (no result
event, a result with is_error true, or a last result with no usable usage), an arm did not finish, a ledger row is bad, or there
is nothing to report.
"""
import argparse
import json
import os
import pathlib
import re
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
SPLIT_FIELDS = ("ephemeral_5m_input_tokens", "ephemeral_1h_input_tokens")
LEDGER_COLUMNS = ("arm", "rep", "task", "rc", "check", "wall_s", "stream")
MAX_COUNT = 10 ** 15  # anything larger is not a token count
MAX_REPS = 1000  # as in bench.sh
RESULT_TEXT = re.compile(r'"type"\s*:\s*"result"')
ARM_NAME = re.compile(r"[A-Za-z0-9_][A-Za-z0-9._-]*")  # as in bench.sh


def price_for(model):
    for name, price in PRICES.items():
        if model == name or model.startswith(name + "-"):
            return price
    return None


def printable(text):
    """Text from a file, made safe for a table cell on any terminal."""
    return "".join(c if " " <= c <= "~" and c != "|" else "?" for c in text)


def expect(value, kind):
    """value if it is of this type, an empty one if missing; a ValueError otherwise."""
    if value is None:
        return kind()
    if not isinstance(value, kind):
        raise ValueError("unexpected type")
    return value


def count(value):
    """A token count as an int; a ValueError for anything else."""
    if value is None:
        return 0
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError("not a token count")
    if not 0 <= value <= MAX_COUNT or value != int(value):
        raise ValueError("not a token count")
    return int(value)


def clean_usage(value):
    usage = expect(value, dict)
    split = expect(usage.get("cache_creation"), dict)
    clean = {field: count(usage.get(field)) for field in USAGE_FIELDS}
    clean["cache_creation"] = {field: count(split.get(field)) for field in SPLIT_FIELDS}
    return clean


def clean_result(event):
    """(output tokens, is_error, valid) of a result event. Valid needs a usable usage object
    and an is_error that is absent or a boolean."""
    failed = event.get("is_error")
    try:
        if failed is not None and not isinstance(failed, bool):
            raise ValueError("unexpected type")
        if event.get("usage") is None:
            raise ValueError("no usage")
        return clean_usage(event["usage"])["output_tokens"], bool(failed), True
    except ValueError:
        return 0, True, False


def clean_event(line):
    """The parts of one stream line that are used; a ValueError if they have the wrong types."""
    event = json.loads(line)
    if not isinstance(event, dict):
        raise ValueError("stream line is not an object")
    kind = expect(event.get("type"), str)
    if kind == "system":
        if event.get("subtype") == "init":
            return "init", len(expect(event.get("tools"), list))
        return ("compact_boundary" if event.get("subtype") == "compact_boundary" else None), None
    if kind == "result":
        return "result", clean_result(event)
    if kind == "assistant":
        message = expect(event.get("message"), dict)
        key, model = expect(message.get("id"), str), expect(message.get("model"), str)
        if key and message.get("usage") is not None:
            is_subagent = bool(event.get("parent_tool_use_id"))
            return "call", (key, printable(model), clean_usage(message["usage"]), is_subagent)
    return None, None


def read_events(path, skipped, problems):
    """Yield the events in a stream file.

    Adds the number of each unusable line to skipped, and "missing", "empty" or "unreadable"
    to problems when the file itself is the trouble.
    """
    try:
        if not path.is_file():
            problems.append("unreadable" if path.exists() else "missing")
            return
        seen = False
        with open(path, encoding="utf-8-sig", errors="replace") as handle:
            for number, line in enumerate(handle, 1):
                if not line.strip():
                    continue
                seen = True
                try:
                    event = clean_event(line)
                except (ValueError, RecursionError):
                    skipped.append(number)
                    if RESULT_TEXT.search(line):  # a result line that cannot be read
                        yield "result", (0, True, False)
                    continue
                if event[0] == "result" and not event[1][2]:
                    skipped.append(number)
                yield event
        if not seen:
            problems.append("empty")
    except (OSError, ValueError):  # the run has no usage data
        problems.append("unreadable")


def merge_usage(old, new):
    """The stream repeats a message once per content block: keep the largest of each count."""
    merged = {field: max(old[field], new[field]) for field in USAGE_FIELDS}
    merged["cache_creation"] = {
        field: max(old["cache_creation"][field], new["cache_creation"][field]) for field in SPLIT_FIELDS
    }
    return merged


def token_counts(usage):
    write_5m, write_1h = (usage["cache_creation"][field] for field in SPLIT_FIELDS)
    # The split never adds up to more than the total.
    write_5m = min(write_5m, usage["cache_creation_input_tokens"])
    write_1h = min(write_1h, usage["cache_creation_input_tokens"] - write_5m)
    # Writes without a 5m/1h label are priced at the 5m rate.
    write_5m += max(0, usage["cache_creation_input_tokens"] - write_5m - write_1h)
    return {
        "input": usage["input_tokens"],
        "cache_read": usage["cache_read_input_tokens"],
        "cache_write_5m": write_5m,
        "cache_write_1h": write_1h,
        "output": usage["output_tokens"],
    }


def parse_stream(path):
    """Metrics for one run."""
    calls = {}  # message id -> (model, usage, is_subagent), in first-seen order
    tools_loaded = None
    compactions = 0
    result_output = 0
    result_seen = result_error = False
    result_valid = True
    conflicts = 0
    skipped, problems = [], []
    for kind, value in read_events(path, skipped, problems):
        if kind == "init" and tools_loaded is None:
            tools_loaded = value
        elif kind == "compact_boundary":
            compactions += 1
        elif kind == "result":
            result_output, result_error, result_valid = value  # the last result event wins
            result_seen = True
        elif kind == "call":
            key, model, usage, is_subagent = value
            if key in calls:
                usage = merge_usage(calls[key][1], usage)
                known = calls[key][0]
                if known and model and known != model:
                    conflicts += 1  # two explicit models for one message: keep the first
                model = known or model  # a partial repeat keeps the known model
            calls[key] = (model, usage, is_subagent)

    used = []  # (model, counts) for every call that reports tokens
    first_request = None
    for model, usage, is_subagent in calls.values():
        counts = token_counts(usage)
        if not any(counts.values()):
            continue
        used.append((model or "unknown", counts))
        if first_request is None and not is_subagent:
            first_request = sum(counts[k] for k in CONTEXT_KINDS)

    tokens = {k: sum(counts[k] for _, counts in used) for k in TOKEN_KINDS}
    usd = 0.0
    unpriced = set()
    for model, counts in used:
        price = price_for(model)
        if price is None:
            unpriced.add(model)
        else:
            usd += sum(counts[k] * price[k] for k in TOKEN_KINDS) / 1e6

    # Per-message output counts in the stream can be partial; the result event has the total.
    # The difference is shared among the calls in proportion to their streamed output
    # (equally if they streamed none), and each share is priced at that call's model.
    missing_output = result_output - tokens["output"]
    if missing_output > 0:
        streamed = tokens["output"]
        tokens["output"] = result_output
        for model, counts in used:
            share = counts["output"] / streamed if streamed else 1 / len(used)
            price = price_for(model)
            if price:
                usd += missing_output * share * price["output"] / 1e6
        if not used:
            unpriced.add("unknown (output with no per-call usage)")

    return {
        "has_data": bool(used),
        "calls": len(calls),
        "first_request": first_request,
        "context_processed": sum(tokens[k] for k in CONTEXT_KINDS),
        "tokens": tokens,
        "tools_loaded": tools_loaded,
        "compactions": compactions,
        "usd": usd,
        "unpriced_models": sorted(unpriced),
        "skipped_lines": len(skipped),
        "model_conflicts": conflicts,
        "stream_problem": problems[0] if problems else None,
        # Counts of a stream with no terminal result, or with an error result, are partial.
        "stream_state": (
            None if problems else "no_result" if not result_seen else "invalid_result" if not result_valid
            else "error" if result_error else "complete"
        ),
    }


def aggregate(rows):
    runs = [r for r in rows if r["check"] != "incomplete"]
    firsts = [r["first_request"] for r in runs if r["first_request"] is not None]
    tools = sorted({r["tools_loaded"] for r in runs if r["tools_loaded"] is not None})
    checked = [r for r in runs if r["check"] != "none"]
    return {
        "runs": len(runs),
        "incomplete": len(rows) - len(runs),
        "failed": sum(r["rc"] != 0 for r in runs),
        "runs_without_data": sum(not r["has_data"] for r in runs),
        "partial_streams": sum(r.get("stream_state") in ("no_result", "invalid_result", "error") for r in runs),
        "skipped_lines": sum(r["skipped_lines"] for r in runs),
        "model_conflicts": sum(r["model_conflicts"] for r in runs),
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


def whole(text):
    if not (0 < len(text) <= 10 and all(c in "0123456789" for c in text)):
        raise ValueError("not a whole number")
    return int(text)


def parse_row(header, fields, out_dir):
    """One ledger row; a ValueError if it cannot be used."""
    if len(fields) != len(header):
        raise ValueError("wrong number of columns")
    row = dict(zip(header, fields))
    if not (ARM_NAME.fullmatch(row["arm"]) and row["task"] and row["stream"]):
        raise ValueError("bad or empty field")
    if row["check"] not in ("pass", "fail", "none", "incomplete"):
        raise ValueError("unknown check value")
    row["rep"] = whole(row["rep"])
    if not 1 <= row["rep"] <= MAX_REPS:
        raise ValueError("rep out of range")
    whole(row["wall_s"])
    if row["check"] == "incomplete":
        if (row["rc"], row["wall_s"], row["stream"]) != ("-", "0", "-"):
            raise ValueError("bad placeholders in an incomplete row")
        row["rc"] = None
        return row
    row["rc"] = whole(row["rc"])
    if row["rc"] > 255:
        raise ValueError("rc out of range")
    try:
        row["path"] = (out_dir / row["stream"]).resolve()
    except (OSError, RuntimeError) as error:  # for example a symlink loop
        raise ValueError("bad stream path") from error
    if out_dir.resolve() not in row["path"].parents:
        raise ValueError("stream path leaves the results folder")
    return row


def file_identity(path):
    """Device and inode of an existing file (what os.path.samefile compares), else its path.
    Names that differ only in case are one file only if the filesystem says so."""
    try:
        info = os.stat(path)
        return (info.st_dev, info.st_ino)
    except OSError:
        return str(path)


def read_ledger(out_dir):
    """Plain tab-separated text, no quoting. Returns (rows, numbers of the bad lines)."""
    with open(out_dir / "ledger.tsv", encoding="utf-8-sig", errors="replace", newline="") as handle:
        lines = [line.rstrip("\r") for line in handle.read().split("\n")]
    header = lines[0].split("\t")
    if header != list(LEDGER_COLUMNS):
        missing = [name for name in LEDGER_COLUMNS if name not in header]
        if missing:
            raise ValueError("ledger.tsv header lacks: " + ", ".join(missing))
        raise ValueError("ledger.tsv header has extra or reordered columns")
    rows, bad, seen, streams = [], [], set(), set()  # streams: identities of the files used
    for number, line in enumerate(lines[1:], 2):
        if not line:
            continue
        try:
            row = parse_row(header, line.split("\t"), out_dir)  # a repeated header fails here
            key = (row["arm"].lower(), row["rep"], row["task"])
            if key in seen:
                raise ValueError("duplicate row")
            if "path" in row:
                stream = file_identity(row["path"])
                if stream in streams:
                    raise ValueError("stream file already used by another row")
                streams.add(stream)
        except ValueError:
            bad.append(number)
        else:
            seen.add(key)
            rows.append(row)
    return rows, bad


def arm_status(out_dir, arm):
    """started, complete or failed as bench.sh left it; None for results without a marker."""
    path = out_dir / arm / ".status"
    try:
        if not path.is_file():
            return None
        text = path.read_text(encoding="utf-8", errors="replace").strip()
    except OSError:
        return "unreadable"
    return text if text in ("started", "complete", "failed") else "unreadable"


def summarize(out_dir):
    rows, bad = read_ledger(out_dir)
    arms = {}  # lower-case name -> (name as first written, runs), as bench.sh compares them
    for row in rows:
        # A run that never finished has no stream to count.
        run = {} if row["check"] == "incomplete" else parse_stream(row["path"])
        run.update(rep=row["rep"], task=printable(row["task"]), rc=row["rc"], check=row["check"])
        arms.setdefault(row["arm"].lower(), (row["arm"], []))[1].append(run)
    result = {}
    for name, runs in arms.values():
        entry = aggregate(runs)
        entry["status"] = arm_status(out_dir, name)
        entry["reps"] = {
            str(rep): aggregate([r for r in runs if r["rep"] == rep]) for rep in sorted({r["rep"] for r in runs})
        }
        entry["per_run"] = runs
        result[name] = entry
    return {"arms": result, "bad_ledger_lines": bad}


def has_problems(summary):
    arms = summary["arms"].values()
    return bool(
        summary["bad_ledger_lines"]
        or not arms
        or any(
            a["failed"] or a["incomplete"] or a["runs_without_data"] or a["partial_streams"]
            or a["status"] not in (None, "complete")
            for a in arms
        )
    )


def cells(entry):
    first = entry["mean_first_request"]
    tools = entry["tools_loaded"]
    if not tools:
        tools_text = "?"
    elif len(tools) == 1:
        tools_text = str(tools[0])
    else:
        tools_text = f"{tools[0]}-{tools[-1]}"
    runs = str(entry["runs"])
    if entry["incomplete"]:
        runs += f" of {entry['runs'] + entry['incomplete']}"
    return [
        runs,
        str(entry["failed"]),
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


def notes_for(summary):
    arms = summary["arms"]
    notes = []

    def per_arm(label, field):
        found = [f"{name}: {a[field]}" for name, a in arms.items() if a[field]]
        if found:
            notes.append(label + ": " + ", ".join(found))

    failed = [
        f"{name} {r['task']} rep {r['rep']} rc={r['rc']}"
        for name, a in arms.items()
        for r in a["per_run"]
        if r["rc"]
    ]
    if failed:
        notes.append("Failed claude runs (124 = timed out, 137 = killed): " + ", ".join(failed))
    per_arm("INCOMPLETE, runs that did not finish (not counted above)", "incomplete")
    per_arm("PARTIAL, streams with no result event, an error result or an unusable last result (counts above are partial)", "partial_streams")
    unfinished = [f"{name}: {a['status']}" for name, a in arms.items() if a["status"] not in (None, "complete")]
    if unfinished:
        notes.append("ARM DID NOT FINISH, status marker says: " + ", ".join(unfinished))
    per_arm("Runs with no per-call usage data (their input and cache count as 0)", "runs_without_data")
    for problem in ("missing", "empty", "unreadable"):
        found = [
            f"{name} {r['task']} rep {r['rep']}"
            for name, a in arms.items()
            for r in a["per_run"]
            if r.get("stream_problem") == problem
        ]
        if found:
            notes.append(f"Stream file {problem}: " + ", ".join(found))
    per_arm("Unreadable or malformed stream lines skipped", "skipped_lines")
    per_arm("Messages with two different models (the first is priced)", "model_conflicts")
    if summary["bad_ledger_lines"]:
        numbers = ", ".join(map(str, summary["bad_ledger_lines"]))
        notes.append("Bad ledger.tsv rows left out, at line: " + numbers)
    unpriced = sorted({m for a in arms.values() for m in a["unpriced_models"]})
    if unpriced:
        notes.append("* price leaves out models missing from PRICES: " + ", ".join(unpriced))
    return notes


def render(summary):
    columns = [
        "runs", "failed", "pass", "mean first request", "context processed",
        "tools loaded", "compactions", "list price",
    ]
    arms = summary["arms"]
    parts = [
        table(["arm"] + columns, [[name] + cells(a) for name, a in arms.items()]),
        "\nPer rep\n",
        table(["arm", "rep"] + columns, [[name, rep] + cells(e) for name, a in arms.items() for rep, e in a["reps"].items()]),
    ]
    return "\n".join(parts + ["\n" + note for note in notes_for(summary)])


def fail(message):
    try:
        print(f"summarize.py: {message}", file=sys.stderr)
    except OSError:
        pass  # nowhere left to say it
    return 1


def main(argv=None):
    parser = argparse.ArgumentParser(description="Summarise bench.sh results per arm.")
    parser.add_argument("out_dir", type=pathlib.Path)
    parser.add_argument("--json", action="store_true", help="machine-readable output, with per-run detail")
    args = parser.parse_args(argv)
    try:
        if not (args.out_dir / "ledger.tsv").is_file():
            return fail(f"no ledger.tsv in {args.out_dir}")
        summary = summarize(args.out_dir)
    except (OSError, ValueError) as error:
        return fail(error)
    if sys.stdout is None:
        return fail("stdout is closed")
    text = json.dumps(summary, indent=2, allow_nan=False) if args.json else render(summary)
    try:
        print(text)
        sys.stdout.flush()
    except OSError as error:
        # Discard the rest, so that nothing more is raised when Python exits.
        os.dup2(os.open(os.devnull, os.O_WRONLY), sys.stdout.fileno())
        # A reader that went away (for example `| head`) is not an error.
        if not isinstance(error, BrokenPipeError):
            return fail(error)
    return 1 if has_problems(summary) else 0


if __name__ == "__main__":
    sys.exit(main())
