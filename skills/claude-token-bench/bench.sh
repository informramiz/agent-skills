#!/usr/bin/env bash
# Run a folder of tasks through `claude -p` for one setup ("arm") and save every stream.
set -euo pipefail
unset CDPATH
# A closed stdout or stderr must not stop a benchmark halfway. The signal is caught, not
# ignored, so that claude, check.sh and the other children still get the default.
trap ':' PIPE
true 3>&2 || exec 2>/dev/null
{ true 3>&1; } 2>/dev/null || exec >/dev/null
exec 3>&2 # messages from signal traps, which can run while stderr is redirected

max_reps=1000
max_limit=86400

usage() {
  cat <<'EOF'
Usage: bench.sh --arm NAME --tasks DIR --repo GITDIR --out DIR [options] [-- CLAUDE_FLAGS...]

  --arm NAME         label for this setup: letters, digits, . _ - only; must not
                     start with . or -; not "ledger.tsv"; must differ, ignoring
                     case, from every arm and file already in --out
  --tasks DIR        folder of task folders, each with prompt.md and optional check.sh
  --repo GITDIR      top level of the git repository the tasks run on (committed HEAD)
  --out DIR          results folder; use the same one for every arm you compare
  --reps N           passes over all tasks, 1 to 1000 (default 1)
  --timeout SECS     limit per claude run and per check.sh, 1 to 86400 (default 900)
  --setup CMD        shell command run in each fresh copy before claude
  --keep PATH        file, relative to the repo, carried from one run to the next
                     (repeatable; no directories, symlinks or .git paths)
  --after-rep CMD    shell command run in the last copy after each rep
  -h, --help         this help
  --                 everything after it is passed to claude

Exit codes: 0 every claude run and check succeeded; 1 at least one claude run or
check failed or timed out; 2 bad arguments, or stopped early; 129, 130, 143
stopped by SIGHUP, SIGINT, SIGTERM.
EOF
}

# Each message is written from a subshell: a failed write then cannot end the script,
# and no half-written text is left in this shell's buffer.
say() { (echo "$*") 2>/dev/null || true; }
warn() { (echo "bench.sh: $*" >&2) || true; }
die() {
  warn "$*"
  exit 2
}

arm="" tasks="" repo="" out="" reps=1 limit=900 setup="" after_rep=""
keep=()
extra=()
task_dirs=()
root="" ledger="" planned=0 recorded=0 completed=0

# On every exit: mark the runs that never finished, then remove the copy.
finish() {
  local status=$? i tasks_n=${#task_dirs[@]} dir
  trap '' INT TERM HUP
  for ((i = recorded; i < planned; i++)); do
    dir="${task_dirs[i % tasks_n]}"
    printf '%s\t%s\t%s\t-\tincomplete\t0\t-\n' "$arm" "$((i / tasks_n + 1))" "${dir##*/}" >>"$ledger" || true
  done
  if [[ -n "$root" ]]; then rm -rf "$root" || warn "could not remove $root"; fi
  # Anything that stopped the script early, including a failed command, is exit 2.
  if [[ "$completed" -eq 0 && "$status" -lt 128 ]]; then exit 2; fi
  exit "$status"
}
trap finish EXIT

lower() { printf '%s' "$1" | LC_ALL=C tr '[:upper:]' '[:lower:]'; }

while [[ $# -gt 0 ]]; do
  case "$1" in
    -h | --help) usage || true; completed=1; exit 0 ;;
    --) shift; extra=("$@"); break ;;
    --arm | --tasks | --repo | --out | --reps | --timeout | --setup | --keep | --after-rep)
      [[ $# -ge 2 ]] || die "$1 needs a value"
      case "$1" in
        --arm) arm="$2" ;;
        --tasks) tasks="$2" ;;
        --repo) repo="$2" ;;
        --out) out="$2" ;;
        --reps) reps="$2" ;;
        --timeout) limit="$2" ;;
        --setup) setup="$2" ;;
        --keep) keep+=("$2") ;;
        --after-rep) after_rep="$2" ;;
      esac
      shift 2
      ;;
    *) die "unknown argument: $1 (claude flags go after --)" ;;
  esac
done

name_re='^[A-Za-z0-9_][A-Za-z0-9._-]*$'
# Up to six digits, so the range checks below cannot overflow.
number_re='^[1-9][0-9]{0,5}$'
[[ -n "$arm" ]] || die "--arm is required"
[[ -n "$tasks" ]] || die "--tasks is required"
[[ -n "$repo" ]] || die "--repo is required"
[[ -n "$out" ]] || die "--out is required"
[[ "$arm" =~ $name_re && "$(lower "$arm")" != ledger.tsv ]] ||
  die "--arm may only use letters, digits, . _ -, must not start with . or -, and cannot be ledger.tsv"
[[ "$reps" =~ $number_re && "$reps" -le "$max_reps" ]] ||
  die "--reps must be a whole number from 1 to $max_reps"
[[ "$limit" =~ $number_re && "$limit" -le "$max_limit" ]] ||
  die "--timeout must be a whole number of seconds from 1 to $max_limit"
[[ "$out" != -* ]] || die "--out must not start with - (write ./$out)"
for path in ${keep[@]+"${keep[@]}"}; do
  case "/$path/" in
    *//* | */./* | */../*) die "--keep takes a path inside the repo, without . or .. parts: $path" ;;
  esac
  [[ "$(lower "/$path/")" != */.git/* ]] || die "--keep refuses anything under .git: $path"
done
[[ -d "$tasks" ]] || die "--tasks is not a folder: $tasks"
[[ -r "$tasks" && -x "$tasks" ]] || die "--tasks folder is not readable: $tasks"
[[ -d "$repo" ]] || die "--repo is not a folder: $repo"
prefix=$(git -C "$repo" rev-parse --show-prefix 2>/dev/null) || die "--repo is not a git repository: $repo"
[[ -z "$prefix" ]] || die "--repo must be the top level of the repository: $repo"
git -C "$repo" rev-parse --verify -q HEAD >/dev/null || die "--repo has no commits: $repo"
command -v claude >/dev/null || die "claude is not on PATH"

# Refuse committed symlinks and directories at --keep paths before spending anything.
for path in ${keep[@]+"${keep[@]}"}; do
  at="" rest="$path"
  while [[ -n "$rest" ]]; do
    at="$at${rest%%/*}"
    entry=$(git -C "$repo" ls-tree HEAD -- "$at")
    [[ "$entry" != 120000* ]] || die "--keep refuses a symlink: $at"
    if [[ "$rest" == */* ]]; then
      rest=${rest#*/}
      at="$at/"
    else
      [[ "$entry" != 040000* ]] || die "--keep takes a file, not a directory: $path"
      rest=""
    fi
  done
done

tasks=$(cd -- "$tasks" && pwd)
repo=$(cd -- "$repo" && pwd)

skip() { warn "skipping task folder ${1##*/}: $2"; }
shopt -s nullglob dotglob
for dir in "$tasks"/*; do
  if [[ -L "$dir" && ! -e "$dir" ]]; then
    skip "$dir" "broken symlink"
  elif [[ ! -d "$dir" ]]; then
    continue
  elif [[ "${dir##*/}" == .* ]]; then
    skip "$dir" "hidden"
  elif [[ ! -r "$dir" || ! -x "$dir" ]]; then
    skip "$dir" "folder is not readable"
  elif [[ -L "$dir/prompt.md" && ! -e "$dir/prompt.md" ]]; then
    skip "$dir" "prompt.md is a broken symlink"
  elif [[ ! -f "$dir/prompt.md" ]]; then
    skip "$dir" "no prompt.md"
  elif [[ ! -r "$dir/prompt.md" ]]; then
    skip "$dir" "prompt.md is not readable"
  else
    [[ "${dir##*/}" =~ $name_re ]] || die "task folder name may only use letters, digits, . _ -: ${dir##*/}"
    task_dirs+=("$dir")
  fi
done
shopt -u nullglob dotglob
[[ ${#task_dirs[@]} -gt 0 ]] || die "no task folders with a prompt.md in $tasks"

mkdir -p "$out" || die "cannot create --out: $out"
[[ -r "$out" && -w "$out" && -x "$out" ]] || die "--out folder is not readable and writable: $out"
out=$(cd -- "$out" && pwd)
ledger="$out/ledger.tsv"
[[ ! -e "$ledger" || (-f "$ledger" && -r "$ledger" && -w "$ledger") ]] ||
  die "cannot read and write $ledger"

# Compare names as lower-case strings: many filesystems ignore case.
want=$(lower "$arm")
for entry in "$out"/*; do
  [[ "$(lower "${entry##*/}")" != "$want" ]] ||
    die "arm '$arm' already has results: $entry exists; use another --arm or --out"
done
if [[ -f "$ledger" ]] &&
  LC_ALL=C awk -F'\t' -v want="$want" 'NR > 1 && tolower($1 "") == want "" { found = 1 } END { exit !found }' "$ledger"; then
  die "arm '$arm' already has results in $ledger; use another --arm or --out"
fi

limiter=()
if command -v timeout >/dev/null; then
  limiter=(timeout -k 10 "$limit")
elif command -v gtimeout >/dev/null; then
  limiter=(gtimeout -k 10 "$limit")
else
  warn "warning: no timeout or gtimeout on PATH; runs have no time limit"
fi

# The copy lives at the same path on every run of this arm, because some plugins
# file what they learn under the repository path. mkdir without -p doubles as a lock.
key=$(printf '%s|%s' "$out" "$want" | cksum | awk '{ print $1 }')
tmp_base="${TMPDIR:-/tmp}"
copy_root="${tmp_base%/}/claude-token-bench-$key"
mkdir -m 700 "$copy_root" 2>/dev/null ||
  die "cannot create $copy_root (another run of this arm, or left over from a killed one)"
root="$copy_root" # only now is it ours to remove

# Kill the process group of whatever is running: TERM, then KILL after 5 seconds.
kill_child() {
  local pid tries
  for pid in $(jobs -p); do
    kill -TERM -- "-$pid" 2>/dev/null || continue
    for ((tries = 0; tries < 50; tries++)); do
      kill -0 -- "-$pid" 2>/dev/null || break
      sleep 0.1
    done
    kill -KILL -- "-$pid" 2>/dev/null || true
  done
}

stop() {
  trap '' INT TERM HUP
  (echo "bench.sh: stopped by SIG$1" >&3) 2>/dev/null || true
  kill_child
  exit "$2"
}

trap 'stop INT 130' INT
trap 'stop TERM 143' TERM
trap 'stop HUP 129' HUP

root=$(cd -- "$root" && pwd -P)
work="$root/repo"

arm_out="$out/$arm"
kept="$arm_out/.keep"
mkdir -p "$arm_out"
[[ -f "$ledger" ]] || printf 'arm\trep\ttask\trc\tcheck\twall_s\tstream\n' >"$ledger"
planned=$((reps * ${#task_dirs[@]}))

# Run a command in the copy, in its own process group, so a signal can stop all of it.
in_work() { cd "$work" && exec "$@" 3>&-; }
run_child() {
  local rc=0
  set -m
  in_work "$@" &
  set +m
  wait $! || rc=$?
  return "$rc"
}

# Die if any part of ROOT/PATH is a symlink, so a copy never follows one.
no_symlink() {
  local at="$1" rest="$2"
  while [[ -n "$rest" ]]; do
    at="$at/${rest%%/*}"
    [[ ! -L "$at" ]] || die "--keep refuses a symlink: ${at#"$1"/}"
    if [[ "$rest" == */* ]]; then rest=${rest#*/}; else rest=""; fi
  done
}

# Mirror the --keep files between the copy and the arm's store.
copy_kept() {
  local from="$1" to="$2" path
  for path in ${keep[@]+"${keep[@]}"}; do
    no_symlink "$work" "$path"
    [[ ! -d "$work/$path" ]] || die "--keep takes a file, not a directory: $path"
    if [[ -f "$from/$path" ]]; then
      mkdir -p "$(dirname "$to/$path")"
      cp "$from/$path" "$to/$path"
    elif [[ "$from" == "$work" ]]; then
      rm -f "$to/$path"
    fi
  done
}

# What a failed exit code from a time-limited command means.
reason() {
  [[ ${#limiter[@]} -gt 0 ]] || return 0
  case "$1" in
    124) echo " (timed out)" ;;
    137) echo " (killed: still running after the time limit's TERM, or killed from outside)" ;;
  esac
}

# A new repository holding the HEAD commit alone: no remotes, tags, other branches or history.
head_branch=$(git -C "$repo" symbolic-ref -q --short HEAD) || head_branch=""
object_format=$(git -C "$repo" rev-parse --show-object-format)
fresh_copy() {
  rm -rf "$work"
  git init -q --object-format="$object_format" "$work"
  git -C "$work" fetch -q --depth 1 --no-tags "$repo" HEAD
  if [[ -n "$head_branch" ]]; then
    git -C "$work" checkout -q -B "$head_branch" FETCH_HEAD
  else
    git -C "$work" checkout -q --detach FETCH_HEAD
  fi
  rm -f "$work/.git/FETCH_HEAD" # it names the source repository
}

errors=0 check_failures=0
for ((rep = 1; rep <= reps; rep++)); do
  for dir in "${task_dirs[@]}"; do
    task="${dir##*/}"
    tag="$task-r$rep"

    fresh_copy
    copy_kept "$kept" "$work"
    if [[ -n "$setup" ]]; then
      run_child bash -c "$setup" >"$arm_out/$tag.setup.log" 2>&1 </dev/null ||
        die "--setup failed, see $arm_out/$tag.setup.log"
    fi

    start=$(date +%s)
    rc=0
    run_child ${limiter[@]+"${limiter[@]}"} claude -p --output-format stream-json --verbose \
      ${extra[@]+"${extra[@]}"} <"$dir/prompt.md" >"$arm_out/$tag.jsonl" 2>"$arm_out/$tag.stderr" || rc=$?
    wall=$(($(date +%s) - start))

    check=none
    check_rc=0
    if [[ -e "$dir/check.sh" || -L "$dir/check.sh" ]]; then
      check=pass
      if [[ ! -f "$dir/check.sh" || ! -r "$dir/check.sh" ]]; then
        check=fail
        echo "check.sh is not a readable file" >"$arm_out/$tag.check.log"
      else
        run_child ${limiter[@]+"${limiter[@]}"} bash "$dir/check.sh" \
          >"$arm_out/$tag.check.log" 2>&1 </dev/null || check_rc=$?
        [[ "$check_rc" -eq 0 ]] || check=fail
      fi
    fi

    printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\n' "$arm" "$rep" "$task" "$rc" "$check" "$wall" "$arm/$tag.jsonl" >>"$ledger"
    recorded=$((recorded + 1))
    say "$arm $tag rc=$rc check=$check wall=${wall}s"
    if [[ "$rc" -ne 0 ]]; then
      errors=$((errors + 1))
      warn "$arm $tag: claude exited $rc$(reason "$rc"), see $arm_out/$tag.stderr"
    fi
    if [[ "$check" == fail ]]; then
      check_failures=$((check_failures + 1))
      if [[ "$check_rc" -eq 0 ]]; then
        warn "$arm $tag: check.sh is not a readable file, counted as failed: $dir/check.sh"
      else
        warn "$arm $tag: check.sh exited $check_rc$(reason "$check_rc"), see $arm_out/$tag.check.log"
      fi
    fi
    copy_kept "$work" "$kept"
  done

  if [[ -n "$after_rep" ]]; then
    run_child bash -c "$after_rep" >"$arm_out/after-rep-r$rep.log" 2>&1 </dev/null ||
      die "--after-rep failed, see $arm_out/after-rep-r$rep.log"
    copy_kept "$work" "$kept"
  fi
done

completed=1
if [[ $((errors + check_failures)) -gt 0 ]]; then
  warn "$errors claude run(s) and $check_failures check(s) failed or timed out"
  exit 1
fi
