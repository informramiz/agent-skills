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
expect "summarize reads bench output" grep -qF "| b | 2 | 1/1 | 1,000 | 2,000 | 2 |" \
  <(python3 "$here/../summarize.py" "$tmp/out")

if command -v timeout >/dev/null || command -v gtimeout >/dev/null; then
  rc=0
  STUB_SLEEP=5 bash "$bench" "${base[@]}" --arm slow --timeout 1 >/dev/null 2>&1 || rc=$?
  expect "timeout exits 1" test "$rc" -eq 1
  expect "timeout recorded as rc 124" grep -q "^slow	1	one	124	" "$tmp/out/ledger.tsv"
else
  echo "skip timeout test: no timeout or gtimeout"
fi

expect_error "failing --setup stops the run" "--setup failed" "${base[@]}" --arm s --setup false

if [[ "$fails" -gt 0 ]]; then
  echo "$fails bench.sh test(s) failed"
  exit 1
fi
