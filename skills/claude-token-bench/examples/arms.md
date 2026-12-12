# The three arms

| Arm | Built-in tools | TokenEconomizer |
|---|---|---|
| A | six, picked by hand | no |
| B | the same six | yes |
| C | stock set | yes, with its tool catalog refreshed |

TokenEconomizer is a Microsoft plugin. Install and configuration are documented at
https://github.com/microsoft/TokenEconomizer (nothing from it is copied here). This recipe was
tested with plugin revision `7993da5`. The Claude Code version is not pinned; this was tested
with the version current on 2026-12-12. The plugin itself needs Python 3.10 or newer, while
`bench.sh` and `summarize.py` run on 3.9, so check the `python3` the plugin will use.

## Setup

Run from the `claude-token-bench` folder. Make the sample fixture a git repository:

```bash
cp -R examples/fixture-repo /tmp/fixture
git -C /tmp/fixture init -q
git -C /tmp/fixture add -A
git -C /tmp/fixture commit -qm fixture
```

Clone TokenEconomizer and point at its `plugin` folder. Loading it with `--plugin-dir` keeps it
out of arm A. If you installed it as a plugin instead, run arm A with `TE_DISABLE=1`.

```bash
git clone https://github.com/microsoft/TokenEconomizer.git /tmp/TokenEconomizer
git -C /tmp/TokenEconomizer checkout 7993da5
TE=/tmp/TokenEconomizer/plugin
```

`claude -p` cannot answer permission prompts, so give each arm the permissions its tasks need.
These suit the sample task; adjust them for your repo.

```bash
PERMS=(--permission-mode acceptEdits --allowedTools "Bash(node --test)")
COMMON=(--model claude-sonnet-5-5 --strict-mcp-config)
RUN=(./bench.sh --tasks examples/tasks --repo /tmp/fixture --out /tmp/bench-out --reps 2)
```

Your own installed plugins, skills and hooks load in every arm. Disable what you do not want
measured, and keep it the same for all arms.

## A: six tools

```bash
"${RUN[@]}" --arm A -- "${COMMON[@]}" "${PERMS[@]}" --tools "Bash,Edit,Glob,Grep,Read,Write"
```

## B: six tools plus TokenEconomizer

```bash
"${RUN[@]}" --arm B -- "${COMMON[@]}" "${PERMS[@]}" --tools "Bash,Edit,Glob,Grep,Read,Write" --plugin-dir "$TE"
```

## C: stock tools plus TokenEconomizer

Refresh the tool catalog first. TokenEconomizer's README asks for this once per machine and
again after Claude Code updates.

```bash
"$TE/scripts/te" --host claude toolprune refresh-catalog
```

Run arm C in **proposal mode**. `toolprune apply`, which the recipe below runs after each rep,
is the command for proposal mode. In the default automatic mode the plugin waits for an idle
period (60 minutes) before it prunes, so a benchmark run would never see the change.
TokenEconomizer's README says a setting can be given as an environment variable: `TE_` plus its
name in capitals. `config set` would only change the repository you run it in, not the copy
`bench.sh` makes, so export `TE_TOOLPRUNE=propose` for the arm C command; the plugin, the
`--after-rep` command and every other child inherit it. The `--after-rep` command applies the
proposal, then copies the kept settings file to `C-settings-after-rep-1.json`, `-2.json` and so
on in the out folder, so you can see the deny list rep 2 started with (the copy after rep 1).

```bash
OUT=/tmp/bench-out
AFTER="'$TE/scripts/te' --host claude toolprune apply && cp .claude/settings.local.json \
  '$OUT'/C-settings-after-rep-\$(( \$(ls '$OUT'/C-settings-after-rep-* 2>/dev/null | wc -l) + 1 )).json"
TE_TOOLPRUNE=propose "${RUN[@]}" --arm C \
  --keep .claude/settings.local.json \
  --after-rep "$AFTER" \
  -- "${COMMON[@]}" "${PERMS[@]}" --plugin-dir "$TE"
```

Tool pruning acts only after it has seen enough sessions and prompts (see the settings table in
TokenEconomizer's README), so use enough tasks in the first rep to get past that, then compare
rep 1 with rep 2. It writes its deny list to `.claude/settings.local.json`; `--keep` carries that
file into the next fresh copy. Before reading rep 2 as pruned, open
`C-settings-after-rep-1.json` (the file rep 2 started with) and check that it holds a deny
list. With the one sample task you will see the harness work, but you should not expect any
pruning.

TokenEconomizer keeps what it learns under `~/.tokeneconomizer`, keyed on the repository path.
The same `--out` and `--arm` names give the same path again, so use a new `--out` to start clean.

## Report

```bash
python3 summarize.py /tmp/bench-out
```
