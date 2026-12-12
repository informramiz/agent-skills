#!/usr/bin/env bash
# bench.sh argument errors, and full runs against the stub claude. No API calls.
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

# F1: names that differ only in case share files on some filesystems.
before=$(cksum "$tmp/out/a/one-r1.jsonl")
expect_error "F1 case collision refused" "already has results" "${base[@]}" --arm A
expect "F1 earlier stream untouched" test "$(cksum "$tmp/out/a/one-r1.jsonl")" = "$before"
rm -rf "$tmp/out/b"
expect_error "F1 case collision with a ledger-only arm" "already has results" "${base[@]}" --arm B
mkdir -p "$tmp/dironly/Lean"
expect_error "F1 case collision with a folder only" "already has results" "${fresh[@]}" --out "$tmp/dironly" --arm lean

# F4, C7: reserved names.
for name in .hidden -x ledger.tsv Ledger.TSV; do
  expect_error "F4 C7 arm name $name refused" "cannot be ledger.tsv" "${fresh[@]}" --out "$tmp/names" --arm "$name"
done

# F5: the header is not an arm, and names are compared as strings.
for name in first arm rep 1 1.0 01; do
  expect "F5 arm '$name' accepted" bash "$bench" "${fresh[@]}" --out "$tmp/strings" --arm "$name"
done

# C8, C14: ranges and dash paths.
expect_error "C8 huge timeout" "--timeout must be" "${base[@]}" --timeout 99999999999999999999
expect_error "C8 timeout over a day" "--timeout must be" "${base[@]}" --timeout 86401
expect_error "C8 huge reps" "--reps must be" "${base[@]}" --reps 99999999999999999999
expect_error "C8 reps over 1000" "--reps must be" "${base[@]}" --reps 1001
expect_error "C14 dash out" "--out must not start with -" "${base[@]}" --out -x

# C9: the clone's remote need not be called origin.
printf '[clone]\n\tdefaultRemoteName = upstream\n' >"$tmp/gitconfig"
remotes_before=$(count '^remotes=0')
GIT_CONFIG_GLOBAL="$tmp/gitconfig" run "${fresh[@]}" --out "$tmp/remote" --arm a
expect "C9 other default remote name works" test "$rc" -eq 0
expect "C9 copy still has no remote" test "$(count '^remotes=0')" -eq $((remotes_before + 2))

# C10: --keep paths.
expect_error "C10 keep ." "without . or .. parts" "${base[@]}" --keep .
expect_error "C10 keep .." "without . or .. parts" "${base[@]}" --keep ..
expect_error "C10 keep directory" "not a directory" "${base[@]}" --keep sub

links="$tmp/links"
mkdir -p "$links" "$tmp/outside"
echo ORIG >"$tmp/outside/f"
ln -s "$tmp/outside/f" "$links/state.txt"
ln -s "$tmp/outside" "$links/d"
git -C "$links" init -q
git -C "$links" add -A
git -C "$links" -c user.name=test -c user.email=test@example.com commit -qm links
linked=(--arm a --tasks "$tmp/tasks" --repo "$links" --out "$tmp/linkout" --reps 2)
expect_error "C10 keep committed symlink" "refuses a symlink: state.txt" "${linked[@]}" --keep state.txt
expect_error "C10 keep under a symlinked folder" "refuses a symlink: d" "${linked[@]}" --keep d/f
expect_error "C10 keep symlink made by setup" "refuses a symlink: made" "${fresh[@]}" --out "$tmp/madelink" --arm a \
  --setup "ln -s '$tmp/outside/f' made" --keep made
expect_error "C10 keep directory made at run time" "not a directory" "${fresh[@]}" --out "$tmp/madedir" --arm a \
  --setup "mkdir made" --keep made
expect "C10 nothing written through a link" grep -qx ORIG "$tmp/outside/f"

# C4: a run that stops early records what did not happen.
echo 0 >"$tmp/counter"
run "${fresh[@]}" --out "$tmp/partial" --arm a --reps 2 \
  --setup "n=\$((\$(cat '$tmp/counter') + 1)); echo \$n >'$tmp/counter'; test \$n -ne 2"
expect "C4 mid-run failure exits 2" test "$rc" -eq 2
expect "C4 finished run kept" grep -q "^a	1	one	0	pass	" "$tmp/partial/ledger.tsv"
expect "C4 remaining runs recorded" test "$(grep -c "	-	incomplete	" "$tmp/partial/ledger.tsv")" -eq 3
output=$(python3 "$here/../summarize.py" "$tmp/partial") && rc=0 || rc=$?
expect "C4 summary says incomplete" says "INCOMPLETE, runs that did not finish (not counted above): a: 3"
expect "C4 summary shows 1 of 4" says "| a | 1 of 4 |"
expect "C4 summary exits 1" test "$rc" -eq 1

# C11: skipped task folders are named.
odd="$tmp/oddtasks"
mkdir -p "$odd/good" "$odd/.hid" "$odd/noprompt" "$odd/badprompt"
echo p >"$odd/good/prompt.md"
echo p >"$odd/.hid/prompt.md"
ln -s "$tmp/nowhere" "$odd/badprompt/prompt.md"
ln -s "$tmp/nowhere" "$odd/dangling"
run --tasks "$odd" --repo "$repo" --out "$tmp/skips" --arm a
expect "C11 good task still runs" test "$rc" -eq 0
for message in ".hid: hidden" "noprompt: no prompt.md" "badprompt: prompt.md is a broken symlink" "dangling: broken symlink"; do
  expect "C11 reports skipped $message" says "skipping task folder $message"
done

# F3, C11: a failed claude run or check exits 1.
STUB_EXIT=7 run "${fresh[@]}" --out "$tmp/exit7" --arm a
expect "F3 failed claude run exits 1" test "$rc" -eq 1
expect "F3 failed claude rc reported" says "claude exited 7,"
mkdir -p "$tmp/failtasks/one"
echo p >"$tmp/failtasks/one/prompt.md"
echo false >"$tmp/failtasks/one/check.sh"
run --tasks "$tmp/failtasks" --repo "$repo" --out "$tmp/checkfail" --arm a
expect "F3 failed check exits 1" test "$rc" -eq 1
expect "F3 failed check reported" says "check.sh exited 1,"

if command -v timeout >/dev/null || command -v gtimeout >/dev/null; then
  rc=0
  STUB_SLEEP=5 bash "$bench" "${base[@]}" --arm slow --timeout 1 >/dev/null 2>&1 || rc=$?
  expect "timeout exits 1" test "$rc" -eq 1
  expect "timeout recorded as rc 124" grep -q "^slow	1	one	124	" "$tmp/out/ledger.tsv"

  echo 'sleep 5' >"$tmp/failtasks/one/check.sh"
  run --tasks "$tmp/failtasks" --repo "$repo" --out "$tmp/checkslow" --arm a --timeout 1
  expect "F3 timed out check exits 1" test "$rc" -eq 1
  expect "F3 timed out check reported" says "check.sh exited 124 (timed out)"

  STUB_SLEEP=30 STUB_IGNORE_TERM=1 run --tasks "$tmp/failtasks" --repo "$repo" --out "$tmp/killed" --arm a --timeout 1
  expect "F6 killed run exits 1" test "$rc" -eq 1
  expect "F6 137 reported as a kill" says "claude exited 137 (killed:"
else
  echo "skip timeout test: no timeout or gtimeout"
fi

# B-F1: a closed stdout or stderr must not leave a partial arm.
full() { # description, ledger: a header and 6 finished rows, temp copy removed
  expect "$1: all rows" test "$(wc -l <"$2" | tr -d ' ')" -eq 7
  expect "$1: none incomplete" test "$(grep -c incomplete "$2")" -eq 0
  expect "$1: temp copy removed" test -z "$(ls -A "$TMPDIR")"
}
set +e
bash "$bench" "${fresh[@]}" --out "$tmp/pipe" --arm a --reps 3 2>/dev/null | head -1 >/dev/null
rc=${PIPESTATUS[0]}
set -e
expect "B-F1 stdout pipe closed exits 0" test "$rc" -eq 0
full "B-F1 stdout pipe closed" "$tmp/pipe/ledger.tsv"
set +e
STUB_EXIT=7 bash "$bench" "${fresh[@]}" --out "$tmp/pipe2" --arm a --reps 3 2>&1 | head -1 >/dev/null
rc=${PIPESTATUS[0]}
set -e
expect "B-F1 stderr pipe closed exits 1" test "$rc" -eq 1
full "B-F1 stderr pipe closed" "$tmp/pipe2/ledger.tsv"
rc=0
bash "$bench" "${fresh[@]}" --out "$tmp/closed" --arm a --reps 3 >&- 2>&- || rc=$?
expect "B-F1 stdout and stderr closed exits 0" test "$rc" -eq 0
full "B-F1 stdout and stderr closed" "$tmp/closed/ledger.tsv"
# Children keep the default SIGPIPE: yes dies of it (141).
# shellcheck disable=SC2016
run "${fresh[@]}" --out "$tmp/sigpipe" --arm a --setup 'set -o pipefail; rc=0; yes | head -1 || rc=$?; test $rc -eq 141'
expect "B-F1 setup still gets SIGPIPE" test "$rc" -eq 0

# B-F4: the copy holds the HEAD commit and nothing else.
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
expect "B-F4 only HEAD reaches the copy" test "$rc" -eq 0
git -C "$history" checkout -q --detach
run --tasks "$tmp/tasks" --repo "$history" --out "$tmp/detached" --arm a --setup "$only_head"
expect "B-F4 detached HEAD works" test "$rc" -eq 0

# C-3: nothing under .git can be carried.
for path in .git/config .GIT/hooks/pre-commit sub/.git/x; do
  expect_error "C-3 keep $path refused" "anything under .git" "${base[@]}" --keep "$path"
done

# C-2: a check.sh that cannot be run is a failed check.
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
  expect "C-2 $kind check.sh exits 1" test "$rc" -eq 1
  expect "C-2 $kind check.sh reported" says "check.sh is not a readable file"
  expect "C-2 $kind check.sh recorded as fail" grep -q "^a	1	t	0	fail	" "$tmp/out-$kind/ledger.tsv"
done

# B-F2, C-6: unreadable inputs.
if [[ "$(id -u)" -ne 0 ]]; then
  mkdir -p "$tmp/locked/t" "$tmp/lockedout" "$tmp/mixed/good" "$tmp/mixed/noread" "$tmp/mixed/nodir"
  for f in locked/t mixed/good mixed/noread mixed/nodir; do echo p >"$tmp/$f/prompt.md"; done
  chmod 000 "$tmp/locked" "$tmp/lockedout" "$tmp/mixed/noread/prompt.md" "$tmp/mixed/nodir"
  expect_error "B-F2 unreadable --tasks exits 2" "--tasks folder is not readable" "${base[@]}" --tasks "$tmp/locked"
  expect_error "B-F2 unreadable --out exits 2" "--out folder is not readable" "${base[@]}" --out "$tmp/lockedout"
  calls=$(count '^prompt=')
  run --tasks "$tmp/mixed" --repo "$repo" --out "$tmp/mixedout" --arm a
  expect "C-6 other tasks still run" test "$rc" -eq 0
  expect "C-6 unreadable prompt.md named" says "noread: prompt.md is not readable"
  expect "C-6 unreadable task folder named" says "nodir: folder is not readable"
  expect "C-6 claude not run for it" test "$(count '^prompt=')" -eq $((calls + 1))
  chmod 755 "$tmp/locked" "$tmp/lockedout" "$tmp/mixed/nodir"
fi

expect_error "failing --setup stops the run" "--setup failed" "${base[@]}" --arm s --setup false

if [[ "$fails" -gt 0 ]]; then
  echo "$fails bench.sh test(s) failed"
  exit 1
fi
