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
tasks folder outside the repo under test. Hidden or unreadable folders, folders without a
readable `prompt.md` and broken symlinks are skipped, and `bench.sh` names each one on stderr. A
`check.sh` that is not a readable file (a folder, a broken symlink) counts as a failed check.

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

1. makes a new git repository in a temp folder holding only the repo's `HEAD` commit: no
   remotes, tags, other branches or earlier history;
2. runs `claude -p --output-format stream-json --verbose` plus your flags, prompt on stdin;
3. runs `check.sh` in that copy (`bash /path/to/task/check.sh`);
4. saves `<out>/<arm>/<task>-r<rep>.jsonl` and adds a row to `<out>/ledger.tsv`.

| Option | Meaning |
|---|---|
| `--reps N` | passes over all tasks, 1 to 1000, default 1 |
| `--timeout SECS` | limit per claude run and per check, 1 to 86400, default 900 |
| `--setup CMD` | run in each fresh copy before claude, for example `npm ci` |
| `--keep PATH` | carry a repo-relative file from one run to the next (repeatable) |
| `--after-rep CMD` | run in the last copy after each rep |

**Arm names** use letters, digits, `.`, `_` and `-` only. They must not start with `.` or `-`,
cannot be `ledger.tsv`, and must differ, ignoring case, from every arm in the ledger and every
file or folder already in `--out`. `--out` itself must not start with `-`.

**`--keep`** takes files only. Absolute paths, `.` and `..` parts, anything under `.git`,
directories and symlinks (at the path or above it) are refused. If a run deletes a kept file that is committed in the
repo, the next fresh copy has the committed version again.

It adds no permission flags. `claude -p` denies whatever would prompt, so pass the permissions
your tasks need after `--`. The prompts, `--setup`, `check.sh` and `--after-rep` run on your
machine with your user's rights, and the copy is not a sandbox: use tasks and repos you trust.

Every arm sees your user settings, `CLAUDE.md`, plugins, skills and MCP servers unless your
flags turn them off. Change one thing between arms.

## Exit codes

`bench.sh`:

| Code | Meaning |
|---|---|
| 0 | every claude run and every check succeeded |
| 1 | at least one claude run or check failed or timed out; all runs were still made |
| 2 | bad arguments, unreadable input, or stopped early (for example `--setup` or `--after-rep` failed) |
| 129, 130, 143 | stopped by SIGHUP, SIGINT (Ctrl-C) or SIGTERM |

A claude exit code of 124 means the time limit was hit; 137 means the process was killed,
which is what happens when it ignores the time limit's first signal.

When a run stops early or is interrupted, the runs that did not finish get an `incomplete` row
in the ledger, and `summarize.py` reports them. `kill -9` on `bench.sh` skips this and leaves
the temp folder behind. Closing `bench.sh`'s output (for example `| head`) does not stop it:
the runs go on and are recorded.

`summarize.py` exits 1 without tables if there is no `ledger.tsv`, it cannot be read, its header
is wrong, or stdout is closed or cannot be written. Otherwise it prints the tables, and exits 1
if any run failed, did not finish or has no usage data, a ledger row is bad, or there are no
usable rows. A failed check alone does not change its exit code: it shows in the `pass` column.
A reader that stops early (`| head`) does not change the exit code either.

## Metrics

| Column | Definition |
|---|---|
| runs | finished runs in the ledger (`1 of 3` when some did not finish) |
| failed | finished runs where `claude` exited nonzero |
| pass | runs where `check.sh` exited 0, out of runs that have one |
| mean first request | input + cache read + cache write tokens of the first main-loop API call that reports tokens, averaged over runs |
| context processed | input + cache read + cache write, summed over all unique API calls in all runs |
| tools loaded | number of tools listed in the `init` event (`?` if there is none; a range if runs differ) |
| compactions | `compact_boundary` events |
| list price | tokens times the price table at the top of `summarize.py` |

The stream repeats an assistant message once per content block, so calls are deduplicated by
message id, keeping the largest count of each field. Cache writes are split into 5 minute and
1 hour, capped at the message's total cache writes; writes with no split are priced as 5 minute.
If one id appears with two models, the last one is used. Per-message output counts can be
partial, so when the last `result` event reports more output, its total is used. The extra output is
shared among the calls in proportion to their streamed output (equally if they streamed none)
and each share is priced at that call's model. With models at different prices this share is
an estimate.

**Prices are as of 2026-12-12 and cover Claude Sonnet 5.5 only.** Edit `PRICES` for your model.
Calls on a model with no entry still count as tokens; the price gets a `*` and the model is
named. So does output reported by a run that has no per-call usage.

Stream lines that are not JSON, or where a field that is read has an unexpected type, are
skipped and counted in a note. Missing, empty and unreadable stream files are named.

The ledger is plain tab-separated text with no quoting. A row is left out and reported by line
number if it has the wrong number of columns, a bad value, a rep outside 1 to 1000, a stream path
that leads out of the results folder, or repeats an arm (ignoring case), rep and task.

## Sample output

From the test fixtures (`python3 summarize.py test/fixtures/results`, which exits 1 because one
run failed). The fixtures are written by hand, not recorded, and the numbers say nothing about
any setup.

| arm | runs | failed | pass | mean first request | context processed | tools loaded | compactions | list price |
|---|---|---|---|---|---|---|---|---|
| lean | 2 | 0 | 2/2 | 11,000 | 35,010 | 6 | 0 | $0.0571 |
| stock | 2 | 1 | 1/2 | 29,000 | 29,500 | ? | 1 | $0.0725* |

Per rep

| arm | rep | runs | failed | pass | mean first request | context processed | tools loaded | compactions | list price |
|---|---|---|---|---|---|---|---|---|---|
| lean | 1 | 1 | 0 | 1/1 | 11,000 | 24,010 | 6 | 0 | $0.0521 |
| lean | 2 | 1 | 0 | 1/1 | 11,000 | 11,000 | 6 | 0 | $0.0050 |
| stock | 1 | 1 | 0 | 1/1 | 29,000 | 29,500 | ? | 1 | $0.0725* |
| stock | 2 | 1 | 1 | 0/1 | ? | 0 | ? | 0 | $0.0000 |

```
Failed claude runs (124 = timed out, 137 = killed): stock t1 rep 2 rc=1

Runs with no per-call usage data (their input and cache count as 0): stock: 1

Stream file empty: stock t1 rep 2

Unreadable or malformed stream lines skipped: stock: 1

* price leaves out models missing from PRICES: some-other-model
```

## Limits

- stream-json field names can change between Claude Code versions. Check one `.jsonl` by eye
  after an update.
- Costs are list price computed from token counts, not a bill. On a subscription you are not
  charged this way.
- Only calls that appear in the stream are counted. A plugin that calls a model in its own
  separate session (TokenEconomizer can) is not included.
- Tokens spent by a run that did not finish are not counted.
- n is small unless you raise `--reps`. Cost per run varies a lot between identical runs, so do
  not read much into small gaps.
- Arms run one after another, so model or service changes between them are not controlled for.
- Only the files and commit of `HEAD` reach the copy. Uncommitted changes and installed
  dependencies do not (use `--setup` for dependencies), and submodules are not initialised. This
  limits what the copy holds, not what a run can reach: there is no sandbox.
- A child that moves itself into its own session (`setsid`) is not stopped with the run.
- A run that fails or times out stays in the ledger and in the totals. An arm name cannot be
  reused in the same `--out`, also after a run that stopped early.
- `summarize.py` reads one stream line into memory at a time; a single 300 MB line takes about
  1 GB of RAM.

## Tests

```bash
bash test/run.sh
```

They use a stub `claude` and hand-made streams: no API calls.

Sources are in [CREDITS.md](CREDITS.md). MIT, like the rest of the repo.
