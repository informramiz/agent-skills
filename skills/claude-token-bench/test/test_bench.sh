#!/usr/bin/env bash
# bench.sh argument errors, and full runs against the stub claude. No API calls.
# shellcheck disable=SC2016 # commands for the child shell stay in single quotes on purpose
set -euo pipefail

here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
bench="$here/../bench.sh"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
export PATH="$here/stub:$PATH" TMPDIR="$tmp/scratch" STUB_LOG="$tmp/stub.log"
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null
mkdir "$TMPDIR"

fails=0
ok() { echo "ok   $1"; }
no() {
  echo "FAIL $1"
  fails=$((fails + 1))
}
expect() { # description, command...
  local what="$1"
  shift
  if "$@" >/dev/null 2>&1; then ok "$what"; else no "$what"; fi
}
expect_error() { # description, expected message, bench args...
  local what="$1" message="$2" rc=0 output
  shift 2
  output=$(bash "$bench" "$@" 2>&1) || rc=$?
  if [[ "$rc" -eq 2 && "$output" == *"$message"* ]]; then ok "$what"; else no "$what (rc=$rc: $output)"; fi
}
count() { grep -c "$1" "$STUB_LOG"; }

repo="$tmp/repo"
mkdir -p "$repo/sub" "$tmp/tasks/one" "$tmp/tasks/two" "$tmp/empty" "$tmp/notgit"
echo hi >"$repo/sub/file"
git -C "$repo" init -q
git -C "$repo" add -A
git -C "$repo" -c user.name=test -c user.email=test@example.com commit -qm init
echo "first prompt" >"$tmp/tasks/one/prompt.md"
echo "second prompt" >"$tmp/tasks/two/prompt.md"
echo "test -f stub-output.txt" >"$tmp/tasks/one/check.sh"

base=(--arm a --tasks "$tmp/tasks" --repo "$repo" --out "$tmp/out")
expect_error "no arguments" "--arm is required"
expect_error "unknown argument" "unknown argument" --bogus
expect_error "flag without value" "needs a value" --arm
expect_error "missing --out" "--out is required" --arm a --tasks "$tmp/tasks" --repo "$repo"
expect_error "bad arm name" "--arm may only use" "${base[@]}" --arm ../x
expect_error "bad reps" "--reps must be" "${base[@]}" --reps 0
expect_error "bad timeout" "--timeout must be" "${base[@]}" --timeout soon
expect_error "keep outside repo" "--keep takes a path" "${base[@]}" --keep ../x
expect_error "keep absolute path" "--keep takes a path" "${base[@]}" --keep /etc/hosts
expect_error "repo not git" "not a git repository" "${base[@]}" --repo "$tmp/notgit"
expect_error "repo subfolder" "top level" "${base[@]}" --repo "$repo/sub"
expect_error "no tasks" "no task folders" "${base[@]}" --tasks "$tmp/empty"

expect "dry run exits 0" bash "$bench" "${base[@]}" --reps 2 --keep .claude/state \
  --after-rep "echo after >>'$tmp/after.log'" -- --tools "Bash,Read" --model x
expect "ledger has header and 4 rows" test "$(wc -l <"$tmp/out/ledger.tsv" | tr -d ' ')" -eq 5
expect "check.sh pass recorded" grep -q "^a	1	one	0	pass	" "$tmp/out/ledger.tsv"
expect "task without check.sh recorded" grep -q "^a	2	two	0	none	" "$tmp/out/ledger.tsv"
expect "stream saved" grep -q msg_stub "$tmp/out/a/two-r2.jsonl"
expect "claude flags passed" grep -qF -e "args=-p --output-format stream-json --verbose --tools Bash,Read --model x" "$STUB_LOG"
expect "prompt on stdin" grep -qF "prompt=second prompt" "$STUB_LOG"
expect "same copy path every run" test "$(grep '^cwd=' "$STUB_LOG" | sort -u | wc -l | tr -d ' ')" -eq 1
expect "each copy is fresh" test "$(count '^leftover=no')" -eq 4
expect "copy has no remote" test "$(count '^remotes=0')" -eq 4
expect "--keep carries the file" test "$(count '^carried=seen')" -eq 3
expect "--after-rep runs per rep" test "$(wc -l <"$tmp/after.log" | tr -d ' ')" -eq 2
expect "source repo untouched" test -z "$(git -C "$repo" status --porcelain)"
expect "scratch copy removed" test -z "$(ls -A "$TMPDIR")"
expect_error "arm not reused" "already has results" "${base[@]}"

expect "second arm into same out" bash "$bench" "${base[@]}" --arm b
expect "summarize reads bench output" grep -qF "| b | 2 | 0 | 1/1 | 1,000 | 2,000 | 2 |" \
  <(python3 "$here/../summarize.py" "$tmp/out")
expect "summarize exits 0 on a clean run" python3 "$here/../summarize.py" "$tmp/out"

run() { # sets rc and output
  rc=0
  output=$(bash "$bench" "$@" 2>&1) || rc=$?
}
says() { [[ "$output" == *"$1"* ]]; }
fresh=(--tasks "$tmp/tasks" --repo "$repo")

# names that differ only in case share files on some filesystems.
before=$(cksum "$tmp/out/a/one-r1.jsonl")
expect_error "case collision refused" "already has results" "${base[@]}" --arm A
expect "earlier stream untouched" test "$(cksum "$tmp/out/a/one-r1.jsonl")" = "$before"
rm -rf "$tmp/out/b"
expect_error "case collision with a ledger-only arm" "already has results" "${base[@]}" --arm B
mkdir -p "$tmp/dironly/Lean"
expect_error "case collision with a folder only" "already has results" "${fresh[@]}" --out "$tmp/dironly" --arm lean

# reserved names.
for name in .hidden -x ledger.tsv Ledger.TSV; do
  expect_error "arm name $name refused" "cannot be ledger.tsv" "${fresh[@]}" --out "$tmp/names" --arm "$name"
done

# the header is not an arm, and names are compared as strings.
for name in first arm rep 1 1.0 01; do
  expect "arm '$name' accepted" bash "$bench" "${fresh[@]}" --out "$tmp/strings" --arm "$name"
done

# ranges and dash paths.
expect_error "huge timeout" "--timeout must be" "${base[@]}" --timeout 99999999999999999999
expect_error "timeout over a day" "--timeout must be" "${base[@]}" --timeout 86401
expect_error "huge reps" "--reps must be" "${base[@]}" --reps 99999999999999999999
expect_error "reps over 1000" "--reps must be" "${base[@]}" --reps 1001
expect_error "dash out" "--out must not start with -" "${base[@]}" --out -x

# the clone's remote need not be called origin.
printf '[clone]\n\tdefaultRemoteName = upstream\n' >"$tmp/gitconfig"
remotes_before=$(count '^remotes=0')
GIT_CONFIG_GLOBAL="$tmp/gitconfig" run "${fresh[@]}" --out "$tmp/remote" --arm a
expect "other default remote name works" test "$rc" -eq 0
expect "copy still has no remote" test "$(count '^remotes=0')" -eq $((remotes_before + 2))

# --keep paths.
expect_error "keep ." "without . or .. parts" "${base[@]}" --keep .
expect_error "keep .." "without . or .. parts" "${base[@]}" --keep ..
expect_error "keep directory" "not a directory" "${base[@]}" --keep sub

links="$tmp/links"
mkdir -p "$links" "$tmp/outside"
echo ORIG >"$tmp/outside/f"
ln -s "$tmp/outside/f" "$links/state.txt"
ln -s "$tmp/outside" "$links/d"
git -C "$links" init -q
git -C "$links" add -A
git -C "$links" -c user.name=test -c user.email=test@example.com commit -qm links
linked=(--arm a --tasks "$tmp/tasks" --repo "$links" --out "$tmp/linkout" --reps 2)
expect_error "keep committed symlink" "refuses a symlink: state.txt" "${linked[@]}" --keep state.txt
expect_error "keep under a symlinked folder" "refuses a symlink: d" "${linked[@]}" --keep d/f
expect_error "keep symlink made by setup" "refuses a symlink: made" "${fresh[@]}" --out "$tmp/madelink" --arm a \
  --setup "ln -s '$tmp/outside/f' made" --keep made
expect_error "keep directory made at run time" "not a directory" "${fresh[@]}" --out "$tmp/madedir" --arm a \
  --setup "mkdir made" --keep made
expect "nothing written through a link" grep -qx ORIG "$tmp/outside/f"

# a run that stops early records what did not happen.
echo 0 >"$tmp/counter"
run "${fresh[@]}" --out "$tmp/partial" --arm a --reps 2 \
  --setup "n=\$((\$(cat '$tmp/counter') + 1)); echo \$n >'$tmp/counter'; test \$n -ne 2"
expect "mid-run failure exits 2" test "$rc" -eq 2
expect "finished run kept" grep -q "^a	1	one	0	pass	" "$tmp/partial/ledger.tsv"
expect "remaining runs recorded" test "$(grep -c "	-	incomplete	" "$tmp/partial/ledger.tsv")" -eq 3
output=$(python3 "$here/../summarize.py" "$tmp/partial") && rc=0 || rc=$?
expect "summary says incomplete" says "INCOMPLETE, runs that did not finish (not counted above): a: 3"
expect "summary shows 1 of 4" says "| a | 1 of 4 |"
expect "summary exits 1" test "$rc" -eq 1

# skipped task folders are named.
odd="$tmp/oddtasks"
mkdir -p "$odd/good" "$odd/.hid" "$odd/noprompt" "$odd/badprompt"
echo p >"$odd/good/prompt.md"
echo p >"$odd/.hid/prompt.md"
ln -s "$tmp/nowhere" "$odd/badprompt/prompt.md"
ln -s "$tmp/nowhere" "$odd/dangling"
run --tasks "$odd" --repo "$repo" --out "$tmp/skips" --arm a
expect "good task still runs" test "$rc" -eq 0
for message in ".hid: hidden" "noprompt: no prompt.md" "badprompt: prompt.md is a broken symlink" "dangling: broken symlink"; do
  expect "reports skipped $message" says "skipped task folder $message"
done

# a failed claude run or check exits 1.
STUB_EXIT=7 run "${fresh[@]}" --out "$tmp/exit7" --arm a
expect "failed claude run exits 1" test "$rc" -eq 1
expect "failed claude rc reported" says "claude exited 7,"
mkdir -p "$tmp/failtasks/one"
echo p >"$tmp/failtasks/one/prompt.md"
echo false >"$tmp/failtasks/one/check.sh"
run --tasks "$tmp/failtasks" --repo "$repo" --out "$tmp/checkfail" --arm a
expect "failed check exits 1" test "$rc" -eq 1
expect "failed check reported" says "check.sh exited 1,"

if command -v timeout >/dev/null || command -v gtimeout >/dev/null; then
  rc=0
  STUB_SLEEP=5 bash "$bench" "${base[@]}" --arm slow --timeout 1 >/dev/null 2>&1 || rc=$?
  expect "timeout exits 1" test "$rc" -eq 1
  expect "timeout recorded as rc 124" grep -q "^slow	1	one	124	" "$tmp/out/ledger.tsv"

  echo 'sleep 5' >"$tmp/failtasks/one/check.sh"
  run --tasks "$tmp/failtasks" --repo "$repo" --out "$tmp/checkslow" --arm a --timeout 1
  expect "timed out check exits 1" test "$rc" -eq 1
  expect "timed out check reported" says "check.sh exited 124 (timed out)"

  STUB_SLEEP=30 STUB_IGNORE_TERM=1 run --tasks "$tmp/failtasks" --repo "$repo" --out "$tmp/killed" --arm a --timeout 1
  expect "killed run exits 1" test "$rc" -eq 1
  expect "137 reported as a kill" says "claude exited 137 (killed:"
else
  echo "skip timeout test: no timeout or gtimeout"
fi

# a closed stdout or stderr must not leave a partial arm.
full() { # description, ledger: a header and 6 finished rows, temp copy removed
  expect "$1: all rows" test "$(wc -l <"$2" | tr -d ' ')" -eq 7
  expect "$1: none incomplete" test "$(grep -c incomplete "$2")" -eq 0
  expect "$1: temp copy removed" test -z "$(ls -A "$TMPDIR")"
}
set +e
bash "$bench" "${fresh[@]}" --out "$tmp/pipe" --arm a --reps 3 2>/dev/null | head -1 >/dev/null
rc=${PIPESTATUS[0]}
set -e
expect "stdout pipe closed exits 0" test "$rc" -eq 0
full "stdout pipe closed" "$tmp/pipe/ledger.tsv"
set +e
STUB_EXIT=7 bash "$bench" "${fresh[@]}" --out "$tmp/pipe2" --arm a --reps 3 2>&1 | head -1 >/dev/null
rc=${PIPESTATUS[0]}
set -e
expect "stderr pipe closed exits 1" test "$rc" -eq 1
full "stderr pipe closed" "$tmp/pipe2/ledger.tsv"
rc=0
bash "$bench" "${fresh[@]}" --out "$tmp/closed" --arm a --reps 3 >&- 2>&- || rc=$?
expect "stdout and stderr closed exits 0" test "$rc" -eq 0
full "stdout and stderr closed" "$tmp/closed/ledger.tsv"
# Children keep the default SIGPIPE: yes dies of it (141).
# shellcheck disable=SC2016
run "${fresh[@]}" --out "$tmp/sigpipe" --arm a --setup 'set -o pipefail; rc=0; yes | head -1 || rc=$?; test $rc -eq 141'
expect "setup still gets SIGPIPE" test "$rc" -eq 0

# the copy holds the HEAD commit and nothing else.
history="$tmp/history"
git init -q "$history"
commit() { git -C "$history" add -A && git -C "$history" -c user.name=test -c user.email=test@example.com commit -qm "$1"; }
echo OLDSECRET >"$history/old" && commit one
git -C "$history" rm -q old && echo new >"$history/new" && commit two
git -C "$history" checkout -qb side && echo SOLUTION >"$history/sol" && commit side
git -C "$history" tag answer
git -C "$history" checkout -q -
blob=$(git -C "$history" rev-parse answer:sol)
old_blob=$(git -C "$history" rev-parse HEAD~1:old)
only_head="test \$(git rev-list --all | wc -l) -eq 1 && test -z \"\$(git tag)\$(git remote)\" &&
  test \$(git for-each-ref | wc -l) -le 1 && ! git cat-file -e $blob && ! git cat-file -e $old_blob &&
  test ! -e .git/FETCH_HEAD && test -f new && test -z \"\$(git status --porcelain --untracked-files=no)\""
run --tasks "$tmp/tasks" --repo "$history" --out "$tmp/onlyhead" --arm a --setup "$only_head"
expect "only HEAD reaches the copy" test "$rc" -eq 0
git -C "$history" checkout -q --detach
run --tasks "$tmp/tasks" --repo "$history" --out "$tmp/detached" --arm a --setup "$only_head"
expect "detached HEAD works" test "$rc" -eq 0

# nothing under .git can be carried.
for path in .git/config .GIT/hooks/pre-commit sub/.git/x; do
  expect_error "keep $path refused" "anything under .git" "${base[@]}" --keep "$path"
done

# a check.sh that cannot be run is a failed check.
for kind in folder dangling unreadable; do
  mkdir -p "$tmp/check-$kind/t"
  echo p >"$tmp/check-$kind/t/prompt.md"
done
mkdir "$tmp/check-folder/t/check.sh"
ln -s "$tmp/nowhere" "$tmp/check-dangling/t/check.sh"
echo true >"$tmp/check-unreadable/t/check.sh"
chmod 000 "$tmp/check-unreadable/t/check.sh"
for kind in folder dangling unreadable; do
  [[ "$kind" == unreadable && "$(id -u)" -eq 0 ]] && continue
  run --tasks "$tmp/check-$kind" --repo "$repo" --out "$tmp/out-$kind" --arm a
  expect "$kind check.sh exits 1" test "$rc" -eq 1
  expect "$kind check.sh reported" says "check.sh is not a readable file"
  expect "$kind check.sh recorded as fail" grep -q "^a	1	t	0	fail	" "$tmp/out-$kind/ledger.tsv"
done

# unreadable inputs.
if [[ "$(id -u)" -ne 0 ]]; then
  mkdir -p "$tmp/locked/t" "$tmp/lockedout" "$tmp/mixed/good" "$tmp/mixed/noread" "$tmp/mixed/nodir"
  for f in locked/t mixed/good mixed/noread mixed/nodir; do echo p >"$tmp/$f/prompt.md"; done
  chmod 000 "$tmp/locked" "$tmp/lockedout" "$tmp/mixed/noread/prompt.md" "$tmp/mixed/nodir"
  expect_error "unreadable --tasks exits 2" "--tasks folder is not readable" "${base[@]}" --tasks "$tmp/locked"
  expect_error "unreadable --out exits 2" "--out folder is not readable" "${base[@]}" --out "$tmp/lockedout"
  calls=$(count '^prompt=')
  run --tasks "$tmp/mixed" --repo "$repo" --out "$tmp/mixedout" --arm a
  expect "other tasks still run" test "$rc" -eq 0
  expect "unreadable prompt.md named" says "noread: prompt.md is not readable"
  expect "unreadable task folder named" says "nodir: folder is not readable"
  expect "claude not run for it" test "$(count '^prompt=')" -eq $((calls + 1))
  chmod 755 "$tmp/locked" "$tmp/lockedout" "$tmp/mixed/nodir"
fi

expect_error "failing --setup stops the run" "--setup failed" "${base[@]}" --arm s --setup false

gone() { # a pid that is no longer running, allowing a moment for the kill to land
  local tries
  for ((tries = 0; tries < 30; tries++)); do
    kill -0 "$1" 2>/dev/null || return 0
    sleep 0.1
  done
  return 1
}
mkdir -p "$tmp/safe"

# files bench.sh writes are never created through a symlink or onto a special file.
mkdir "$tmp/ledgerlink"
ln -s "$tmp/safe/ledger-target.tsv" "$tmp/ledgerlink/ledger.tsv"
expect_error "ledger symlink refused" "must be a regular" "${fresh[@]}" --out "$tmp/ledgerlink" --arm a
expect "nothing written through the ledger symlink" test ! -e "$tmp/safe/ledger-target.tsv"
expect_error "log symlink refused" "refusing to write to a symlink" "${fresh[@]}" --out "$tmp/loglink" --arm a \
  --setup "ln -s '$tmp/safe/log-target' '$tmp/loglink/a/one-r1.jsonl'"
expect "nothing written through the log symlink" test ! -e "$tmp/safe/log-target"
expect_error "kept store symlink refused" "refuses a symlink" "${fresh[@]}" --out "$tmp/storelink" --arm a \
  --keep made --setup "echo x >made; rm -rf '$tmp/storelink/a/.keep'; ln -s '$tmp/safe' '$tmp/storelink/a/.keep'"
expect "nothing written through the kept store symlink" test -z "$(ls -A "$tmp/safe")"

# a committed symlink that leads out of the copy is refused before anything runs.
outlink="$tmp/outlink"
mkdir -p "$outlink" "$tmp/outside-dir"
ln -s "$tmp/outside-dir" "$outlink/.claude"
git -C "$outlink" init -q
git -C "$outlink" add -A
git -C "$outlink" -c user.name=test -c user.email=test@example.com commit -qm link
run --tasks "$tmp/tasks" --repo "$outlink" --out "$tmp/outlinkout" --arm a
expect "symlink out of the copy exits 2" test "$rc" -eq 2
expect "symlink out of the copy named" says "leads outside it: .claude"
expect "nothing written outside the copy" test -z "$(ls -A "$tmp/outside-dir")"

# inherited git variables and a moving source HEAD do not change what is copied.
heads="$tmp/heads.log"
GIT_DIR="$repo/.git" GIT_WORK_TREE="$repo" GIT_INDEX_FILE="$tmp/idx" run "${fresh[@]}" --out "$tmp/gitenv" --arm a \
  --setup 'git rev-parse --show-toplevel >/dev/null && test "$(git rev-parse --git-dir)" = .git'
expect "inherited git variables are ignored" test "$rc" -eq 0
expect "source repo has no FETCH_HEAD" test ! -e "$repo/.git/FETCH_HEAD"
expect "source repo still clean" test -z "$(git -C "$repo" status --porcelain)"
pinrepo="$tmp/pinrepo"
git init -q "$pinrepo"
echo one >"$pinrepo/f"
git -C "$pinrepo" add -A
git -C "$pinrepo" -c user.name=test -c user.email=test@example.com commit -qm one
run --tasks "$tmp/tasks" --repo "$pinrepo" --out "$tmp/pin" --arm a --reps 2 --setup "
  git rev-parse HEAD >>'$heads'
  test -f '$tmp/moved' || { touch '$tmp/moved'; git -C '$pinrepo' -c user.name=t -c user.email=t@example.com commit -q --allow-empty -m moved; }"
expect "source HEAD moving mid-run changes nothing" test "$rc" -eq 0
expect "every run copies the pinned commit" test "$(sort -u "$heads" | wc -l | tr -d ' ')" -eq 1

# a command's leftover children are stopped when it ends.
run "${fresh[@]}" --out "$tmp/leftover" --arm a --setup "sleep 30 >/dev/null 2>&1 & echo \$! >'$tmp/leftover.pid'"
expect "setup with a background child succeeds" test "$rc" -eq 0
expect "background child of setup is stopped" gone "$(cat "$tmp/leftover.pid")"
if command -v timeout >/dev/null || command -v gtimeout >/dev/null; then
  mkdir -p "$tmp/slowcheck/t"
  echo p >"$tmp/slowcheck/t/prompt.md"
  # shellcheck disable=SC2016
  echo "bash -c 'trap \"\" TERM; exec sleep 30' >/dev/null 2>&1 & echo \$! >'$tmp/stubborn.pid'; wait" >"$tmp/slowcheck/t/check.sh"
  run --tasks "$tmp/slowcheck" --repo "$repo" --out "$tmp/slowcheckout" --arm a --timeout 1
  expect "timed out check exits 1 with a child that ignores TERM" test "$rc" -eq 1
  expect "child that ignores TERM is killed after the grace period" gone "$(cat "$tmp/stubborn.pid")"
fi

# cleanup restores permissions, and fails loudly when it cannot remove the copy.
run "${fresh[@]}" --out "$tmp/chmod0" --arm a --after-rep 'chmod 000 "$PWD"'
expect "copy made unreadable is still removed" test "$rc" -eq 0
expect "unreadable copy leaves nothing behind" test -z "$(ls -A "$TMPDIR")"
if [[ "$(id -u)" -ne 0 ]]; then
  run "${fresh[@]}" --out "$tmp/stuck" --arm a --setup 'chmod 500 "$TMPDIR"'
  chmod 700 "$TMPDIR"
  expect "copy that cannot be removed exits nonzero" test "$rc" -ne 0
  expect "copy that cannot be removed is reported" says "could not remove"
  rm -rf "${TMPDIR:?}"/*
fi

# task names that differ only in case are refused; some filesystems cannot hold both.
mkdir -p "$tmp/casetasks/Same"
mkdir -p "$tmp/casetasks/same" 2>/dev/null || true
if [[ "$(find "$tmp/casetasks" -mindepth 1 -maxdepth 1 | wc -l | tr -d ' ')" -eq 2 ]]; then
  echo p >"$tmp/casetasks/Same/prompt.md"
  echo p >"$tmp/casetasks/same/prompt.md"
  expect_error "task names that differ only in case refused" "must differ ignoring case" \
    --tasks "$tmp/casetasks" --repo "$repo" --out "$tmp/caseout" --arm a
else
  echo "skip case-colliding task names: this filesystem ignores case"
fi

# special files cannot be kept, and a kept file is not lost to one.
expect_error "keep a pipe refused" "not a pipe, socket or device" "${fresh[@]}" --out "$tmp/fifo" --arm a \
  --keep state --setup 'mkfifo state'
# shellcheck disable=SC2016
run "${fresh[@]}" --out "$tmp/fifo2" --arm a --keep state \
  --setup "if [ -f '$tmp/fifo2.flag' ]; then rm -f state; mkfifo state; else echo kept >state; touch '$tmp/fifo2.flag'; fi"
expect "pipe replacing a kept file exits 2" test "$rc" -eq 2
expect "kept file survives the pipe" grep -qx kept "$tmp/fifo2/a/.keep/state"

# each arm leaves a status marker that the summary reports.
run "${fresh[@]}" --out "$tmp/status" --arm ok
expect "finished arm marked complete" grep -qx complete "$tmp/status/ok/.status"
run "${fresh[@]}" --out "$tmp/status" --arm early --after-rep false
expect "arm stopped by --after-rep exits 2" test "$rc" -eq 2
expect "stopped arm marked failed" grep -qx failed "$tmp/status/early/.status"
expect "every run of the stopped arm was recorded" test "$(grep -c '^early	' "$tmp/status/ledger.tsv")" -eq 2
output=$(python3 "$here/../summarize.py" "$tmp/status") && rc=0 || rc=$?
expect "summary exits 1 for a stopped arm" test "$rc" -eq 1
expect "summary names the stopped arm" says "ARM DID NOT FINISH, status marker says: early: failed"

# arms started together create the ledger once.
rm -rf "$tmp/together"
bash "$bench" "${fresh[@]}" --out "$tmp/together" --arm x >/dev/null 2>&1 &
pid_x=$!
bash "$bench" "${fresh[@]}" --out "$tmp/together" --arm y >/dev/null 2>&1 &
pid_y=$!
wait "$pid_x" "$pid_y" || true
expect "one header with two arms starting together" test "$(grep -c '^arm	' "$tmp/together/ledger.tsv")" -eq 1
expect "all rows kept with two arms starting together" test "$(wc -l <"$tmp/together/ledger.tsv" | tr -d ' ')" -eq 5
expect "lock folder removed" test ! -e "$tmp/together/.ledger.lock"

# inherited git configuration and paths are dropped, including the GIT_CONFIG_COUNT protocol.
rc=0
GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=protocol.file.allow GIT_CONFIG_VALUE_0=never \
  GIT_CONFIG_GLOBAL=/nonexistent GIT_EXEC_PATH=/nonexistent \
  bash "$bench" "${fresh[@]}" --out "$tmp/gitconf" --arm a >/dev/null 2>&1 || rc=$?
expect "inherited GIT_CONFIG_* and GIT_EXEC_PATH are ignored" test "$rc" -eq 0

# a waiter stopped while the ledger lock is held by another arm must leave that lock alone.
mkdir -p "$tmp/held/.ledger.lock"
bash "$bench" "${fresh[@]}" --out "$tmp/held" --arm waiter >/dev/null 2>&1 &
pid_w=$!
sleep 1
kill -TERM "$pid_w"
rc=0
wait "$pid_w" || rc=$?
expect "interrupted waiter exits 143" test "$rc" -eq 143
expect "interrupted waiter leaves the other arm's lock" test -d "$tmp/held/.ledger.lock"
rmdir "$tmp/held/.ledger.lock"

# a failed cleanup is recorded as failed, after the cleanup, and never as complete.
if [[ "$(id -u)" -ne 0 ]]; then
  run "${fresh[@]}" --out "$tmp/cleanup" --arm a --setup 'chmod 500 "$TMPDIR"'
  chmod -R u+rwx "$TMPDIR"
  expect "cleanup failure exits 2" test "$rc" -eq 2
  expect "cleanup failure leaves the marker failed" grep -qx failed "$tmp/cleanup/a/.status"
  expect "cleanup failure is said" says "could not remove"
  rm -rf "${TMPDIR:?}"/*
else
  echo "skip cleanup-failure test: running as root"
fi

# a marker that cannot be written makes the run fail.
run "${fresh[@]}" --out "$tmp/marker" --arm m \
  --setup "rm -f '$tmp/marker/m/.status'; ln -s '$tmp/marker/elsewhere' '$tmp/marker/m/.status'"
expect "unwritable arm marker exits 2" test "$rc" -eq 2
expect "unwritable arm marker is said" says "could not write the arm marker"
expect "nothing written through the marker symlink" test ! -e "$tmp/marker/elsewhere"

# the help states the limits.
help=$(bash "$bench" --help)
for text in "no sandbox" "git 2.28" "without leading zeros" "gtimeout" "can also exit with it" \
  "KILL 10 seconds later" "KILL after 5 seconds"; do
  expect "help mentions: $text" grep -qF "$text" <<<"$help"
done

if [[ "$fails" -gt 0 ]]; then
  echo "$fails bench.sh test(s) failed"
  exit 1
fi
