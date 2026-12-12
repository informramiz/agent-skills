# claude-token-bench

Compare how many tokens Claude Code uses under different setups ("arms"), on your own repo and
your own tasks. An arm is a name plus a set of `claude` flags: a shorter tool list, a plugin, a
different model.

This is a tool that lives in this repo. It is not a skill for Claude to invoke, and it has no
plugin entry.

## When to use it

- You trimmed tools, skills, plugins or MCP servers and want to know what that saved.
- You are trying a token-saving plugin and want it measured against your current setup.
- You want a pass/fail check next to the token numbers, so a cheaper setup that breaks tasks
  shows up.

[examples/arms.md](examples/arms.md) has the three-arm comparison of a hand-picked tool set
against stock tools with Microsoft's [TokenEconomizer](https://github.com/microsoft/TokenEconomizer).

## Install

Copy this folder. It needs bash, git, Python 3.9 or newer (standard library only) and the
`claude` CLI, signed in. `timeout` or `gtimeout` gives runs a time limit; without one the script
warns and runs unlimited. The sample task also needs Node.

```bash
git clone https://github.com/informramiz/agent-skills
cp -r agent-skills/skills/claude-token-bench .
```

## Usage

A task is a folder with `prompt.md` and, optionally, `check.sh` that exits 0 on pass. Keep the
tasks folder outside the repo under test.

```
tasks/
  fix-login/
    prompt.md
    check.sh
```

```bash
./bench.sh --arm lean  --tasks tasks --repo ~/code/app --out results --reps 2 -- \
  --permission-mode acceptEdits --tools "Bash,Edit,Glob,Grep,Read,Write"
./bench.sh --arm stock --tasks tasks --repo ~/code/app --out results --reps 2 -- \
  --permission-mode acceptEdits
python3 summarize.py results          # add --json for per-run detail
```

For each rep, and each task in it, `bench.sh`:

1. makes a fresh `git clone` of the repo's committed `HEAD` in a temp folder, with no remote;
2. runs `claude -p --output-format stream-json --verbose` plus your flags, prompt on stdin;
3. runs `check.sh` in that copy (`bash /path/to/task/check.sh`);
4. saves `<out>/<arm>/<task>-r<rep>.jsonl` and adds a row to `<out>/ledger.tsv`.

| Option | Meaning |
|---|---|
| `--reps N` | passes over all tasks, default 1 |
| `--timeout SECS` | limit per claude run and per check, default 900 |
| `--setup CMD` | run in each fresh copy before claude, for example `npm ci` |
| `--keep PATH` | carry a repo-relative file from one run to the next (repeatable) |
| `--after-rep CMD` | run in the last copy after each rep |

It adds no permission flags. `claude -p` denies whatever would prompt, so pass the permissions
your tasks need after `--`. The prompts, `--setup`, `check.sh` and `--after-rep` run on your
machine with your user's rights, and the copy is not a sandbox: use tasks and repos you trust.

Every arm sees your user settings, `CLAUDE.md`, plugins, skills and MCP servers unless your
flags turn them off. Change one thing between arms.

## Metrics

| Column | Definition |
|---|---|
| runs | rows in the ledger |
| pass | runs where `check.sh` exited 0, out of runs that have one |
| mean first request | input + cache read + cache write tokens of the first main-loop API call, averaged over runs |
| context processed | input + cache read + cache write, summed over all unique API calls in all runs |
| tools loaded | number of tools listed in the `init` event (`?` if there is none; a range if runs differ) |
| compactions | `compact_boundary` events |
| list price | tokens times the price table at the top of `summarize.py` |

The stream repeats an assistant message once per content block, so calls are deduplicated by
message id, keeping the largest count of each field. Cache writes are split into 5 minute and
1 hour; writes with no split are priced as 5 minute. Per-message output counts can be partial,
so when the final `result` event reports more output, that total is used.

**Prices are as of 2026-12-12 and cover Claude Sonnet 5.5 only.** Edit `PRICES` for your model.
Calls on a model with no entry still count as tokens; the price gets a `*` and the model is named.

## Sample output

From the test fixtures (`python3 summarize.py test/fixtures/results`). The numbers are made up
to exercise the parser and say nothing about any setup.

| arm | runs | pass | mean first request | context processed | tools loaded | compactions | list price |
|---|---|---|---|---|---|---|---|
| lean | 2 | 2/2 | 11,000 | 35,010 | 6 | 0 | $0.0571 |
| stock | 2 | 1/2 | 29,000 | 29,500 | ? | 1 | $0.0725* |

Per rep

| arm | rep | runs | pass | mean first request | context processed | tools loaded | compactions | list price |
|---|---|---|---|---|---|---|---|---|
| lean | 1 | 1 | 1/1 | 11,000 | 24,010 | 6 | 0 | $0.0521 |
| lean | 2 | 1 | 1/1 | 11,000 | 11,000 | 6 | 0 | $0.0050 |
| stock | 1 | 1 | 1/1 | 29,000 | 29,500 | ? | 1 | $0.0725* |
| stock | 2 | 1 | 0/1 | ? | 0 | ? | 0 | $0.0000 |

```
Runs with no usage data (they count as 0 tokens and $0): stock: 1

* price leaves out models missing from PRICES: some-other-model
```

## Limits

- stream-json field names can change between Claude Code versions. Check one `.jsonl` by eye
  after an update.
- Costs are list price computed from token counts, not a bill. On a subscription you are not
  charged this way.
- Only calls that appear in the stream are counted. A plugin that calls a model in its own
  separate session (TokenEconomizer can) is not included.
- n is small unless you raise `--reps`. Cost per run varies a lot between identical runs, so do
  not read much into small gaps.
- Arms run one after another, so model or service changes between them are not controlled for.
- Only committed files reach the copy. Installed dependencies do not: use `--setup`.
- A run that fails or times out stays in the ledger and in the totals, and `bench.sh` exits 1.
  An arm name cannot be reused in the same `--out`.

## Tests

```bash
bash test/run.sh
```

They use a stub `claude` and canned streams: no API calls.

Sources are in [CREDITS.md](CREDITS.md). MIT, like the rest of the repo.
