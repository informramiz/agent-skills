#!/usr/bin/env bash
# Run a folder of tasks through `claude -p` for one setup ("arm") and save every stream.
set -euo pipefail
unset CDPATH
# Inherited git variables would point git at another repository, index, object store or
# config (GIT_DIR, GIT_CONFIG_COUNT, GIT_EXEC_PATH and the rest). Drop them all.
for name in $(compgen -e); do
  case "$name" in
    GIT_TERMINAL_PROMPT) ;;
    GIT_*) unset "$name" ;;
  esac
done
unset name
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
  --tasks DIR        folder of task folders, each with prompt.md and optional check.sh;
                     names must differ, ignoring case
  --repo GITDIR      top level of the git repository the tasks run on (committed HEAD)
  --out DIR          results folder; use the same one for every arm you compare
  --reps N           passes over all tasks, 1 to 1000, decimal without leading zeros
                     (default 1)
  --timeout SECS     limit per claude run, check.sh and git step, 1 to 86400 (default 900).
                     Needs timeout or gtimeout on PATH; without one there is no limit.
  --setup CMD        shell command run in each fresh copy before claude
  --keep PATH        file, relative to the repo, carried from one run to the next
                     (repeatable; no directories, symlinks, special files or .git paths)
  --after-rep CMD    shell command run in the last copy after each rep
  -h, --help         this help
  --                 everything after it is passed to claude

Exit codes: 0 every claude run and check succeeded; 1 at least one claude run or
check failed or timed out; 2 bad arguments, stopped early, or the temp copy could not be
removed; 129, 130, 143 stopped by SIGHUP, SIGINT, SIGTERM. A claude or check exit status of
124 or 137 is reported as "timed out" or "killed", but the command can also exit with it itself.

Limits: needs git 2.28 or newer. Each command runs in its own session; the time limit
sends TERM, then KILL 10 seconds later. Once a command has ended or is stopped, the runner sends
what is left of its process group TERM, then KILL after 5 seconds. There is no sandbox:
--setup, check.sh, --after-rep and claude can write anywhere your user can, so isolation needs
a container. A committed symlink under .claude that leads outside the copy is refused. Files
bench.sh itself writes (ledger, logs, kept files) are refused when the target is a symlink or
not a regular file; this is checked just before the write, so a swap in between is not caught
(files are not opened relative to a directory handle).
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
root="" ledger="" planned=0 recorded=0 completed=0 child="" cwd="" lock_dir="" status_file=""

# Kill a whole process group: TERM, then KILL after 5 seconds. The group is named by its
# id, so this works after its leader has exited.
kill_group() {
  local pg="$1" tries
  [[ -n "$pg" ]] || return 0
  kill -0 -- "-$pg" 2>/dev/null || return 0
  kill -TERM -- "-$pg" 2>/dev/null || true
  for ((tries = 0; tries < 50; tries++)); do
    kill -0 -- "-$pg" 2>/dev/null || return 0
    sleep 0.1
  done
  kill -KILL -- "-$pg" 2>/dev/null || true
}

# True if bench.sh may write to this path: it is absent or a regular file, never a symlink.
writable_dest() { [[ ! -L "$1" ]] && { [[ ! -e "$1" ]] || [[ -f "$1" ]]; }; }
safe_dest() { writable_dest "$1" || die "refusing to write to a symlink or a file that is not regular: $1"; }

# Remove a tree; if that fails, give its owner full rights back and try once more.
remove_tree() {
  [[ -e "$1" || -L "$1" ]] || return 0
  rm -rf -- "$1" 2>/dev/null && return 0
  chmod -R u+rwx -- "$1" 2>/dev/null || true
  rm -rf -- "$1"
}

# Fails when the marker could not be written.
write_status() { # started, complete or failed
  [[ -n "$status_file" ]] || return 0
  writable_dest "$status_file" || return 1
  printf '%s\n' "$1" >"$status_file" 2>/dev/null
}

# One lock guards the ledger header and every row. owns_lock is set only after this
# process made the folder, so only the owner ever removes it.
owns_lock=0
lock_take() {
  local tries
  for ((tries = 0; tries < 100; tries++)); do
    if mkdir "$lock_dir" 2>/dev/null; then
      owns_lock=1
      return 0
    fi
    sleep 0.1
  done
  return 1
}
lock_drop() {
  if [[ "$owns_lock" -eq 1 ]]; then
    owns_lock=0
    rmdir "$lock_dir" 2>/dev/null || true
  fi
}

ledger_add() { # one row, as printf arguments
  local rc=0
  writable_dest "$ledger" || return 1
  lock_take || return 1
  printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\n' "$@" >>"$ledger" 2>/dev/null || rc=1
  lock_drop
  return "$rc"
}

# On every exit: stop leftovers, mark the runs that never finished, then remove the copy.
finish() {
  local status=$? i tasks_n=${#task_dirs[@]} dir
  trap '' INT TERM HUP
  kill_group "$child"
  lock_drop
  if [[ -n "$ledger" ]]; then
    for ((i = recorded; i < planned; i++)); do
      dir="${task_dirs[i % tasks_n]}"
      ledger_add "$arm" "$((i / tasks_n + 1))" "${dir##*/}" - incomplete 0 - 2>/dev/null || true
    done
  fi
  # Only a copy this run made is removed: it holds the owner marker. The final marker is
  # written after that, so a failed cleanup is recorded as failed.
  local final=failed
  if [[ "$completed" -eq 1 ]]; then final=complete; fi
  if [[ -n "$root" && -f "$root/.owner" && "$(cat "$root/.owner" 2>/dev/null)" == "$$" ]]; then
    if ! remove_tree "$root"; then
      warn "could not remove $root"
      final=failed
      [[ "$status" -ne 0 ]] || status=2
    fi
  fi
  if ! write_status "$final"; then
    warn "could not write the arm marker $status_file"
    [[ "$status" -ne 0 ]] || status=2
  fi
  # Anything that stopped the script early, including a failed command, is exit 2.
  if [[ "$completed" -eq 0 && "$status" -lt 128 ]]; then exit 2; fi
  exit "$status"
}

stop() {
  trap '' INT TERM HUP
  (echo "bench.sh: stopped by SIG$1" >&3) 2>/dev/null || true
  kill_group "$child"
  exit "$2"
}

# Traps come first, before anything is created.
trap finish EXIT
trap 'stop INT 130' INT
trap 'stop TERM 143' TERM
trap 'stop HUP 129' HUP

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
# The commit is pinned once: every run fetches this one, even if the repo moves meanwhile.
head_commit=$(git -C "$repo" rev-parse --verify -q 'HEAD^{commit}') || die "--repo has no commits: $repo"
command -v claude >/dev/null || die "claude is not on PATH"

# Refuse committed symlinks and directories at --keep paths before spending anything.
for path in ${keep[@]+"${keep[@]}"}; do
  at="" rest="$path"
  while [[ -n "$rest" ]]; do
    at="$at${rest%%/*}"
    entry=$(git -C "$repo" ls-tree "$head_commit" -- "$at")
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

skip() { warn "skipped task folder ${1##*/}: $2"; }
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

# Two tasks whose names differ only in case would share a stream file on many filesystems.
seen_names=" "
for dir in "${task_dirs[@]}"; do
  name=$(lower "${dir##*/}")
  case "$seen_names" in
    *" $name "*) die "task folder names must differ ignoring case: ${dir##*/}" ;;
  esac
  seen_names="$seen_names$name "
done

mkdir -p "$out" || die "cannot create --out: $out"
[[ -r "$out" && -w "$out" && -x "$out" ]] || die "--out folder is not readable and writable: $out"
out=$(cd -- "$out" && pwd)
ledger="$out/ledger.tsv"
if [[ -e "$ledger" || -L "$ledger" ]]; then
  [[ -f "$ledger" && ! -L "$ledger" && -r "$ledger" && -w "$ledger" ]] ||
    die "$ledger must be a regular, readable and writable file, not a symlink"
fi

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

# A command that makes itself the leader of a new session, then becomes the target. setsid
# is from util-linux and missing on macOS, so perl and python3 stand in for it.
if command -v setsid >/dev/null; then
  session=(setsid)
elif command -v perl >/dev/null; then
  # shellcheck disable=SC2016
  session=(perl -MPOSIX -e 'POSIX::setsid(); exec {$ARGV[0]} @ARGV; print STDERR "$ARGV[0]: $!\n"; exit 127;' --)
else
  session=(python3 -I -c 'import os, sys
os.setsid()
os.execvp(sys.argv[1], sys.argv[1:])')
fi

# The copy lives at the same path on every run of this arm, because some plugins
# file what they learn under the repository path. mkdir without -p doubles as a lock.
key=$(printf '%s|%s' "$out" "$want" | cksum | awk '{ print $1 }')
tmp_base="${TMPDIR:-/tmp}"
copy_root="${tmp_base%/}/claude-token-bench-$key"
root="$copy_root" # finish removes it only if the owner marker below is ours
mkdir -m 700 "$copy_root" 2>/dev/null || {
  root=""
  die "cannot create $copy_root (another run of this arm, or left over from a killed one)"
}
printf '%s\n' "$$" >"$copy_root/.owner"

root=$(cd -- "$root" && pwd -P)
work="$root/repo"

arm_out="$out/$arm"
kept="$arm_out/.keep"
mkdir -p "$arm_out"
[[ ! -L "$arm_out" ]] || die "refusing to write into a symlink: $arm_out"
status_file="$arm_out/.status"
write_status started || die "cannot write the arm marker $status_file"

# Create the ledger once, even when several arms start together into the same --out.
lock_dir="$out/.ledger.lock"
lock_take || die "cannot lock $lock_dir (left over from a killed run? remove it)"
if [[ ! -e "$ledger" ]]; then
  safe_dest "$ledger"
  printf 'arm\trep\ttask\trc\tcheck\twall_s\tstream\n' >"$ledger"
fi
lock_drop
planned=$((reps * ${#task_dirs[@]}))

# Run a command in $cwd, in its own session, wait for it, then stop anything it left behind.
run_group() {
  local rc=0
  (cd "$cwd" && exec "${session[@]}" "$@") 3>&- <&0 &
  child=$!
  wait "$child" || rc=$?
  kill_group "$child"
  child=""
  return "$rc"
}

# Die if any part of ROOT/PATH is a symlink, so a copy never follows one.
no_symlink() {
  local at="$1" rest="$2"
  [[ ! -L "$1" ]] || die "--keep refuses a symlink: $1"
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
    no_symlink "$kept" "$path"
    [[ ! -d "$work/$path" ]] || die "--keep takes a file, not a directory: $path"
    if [[ -f "$from/$path" ]]; then
      safe_dest "$to/$path"
      mkdir -p "$(dirname "$to/$path")"
      cp "$from/$path" "$to/$path"
    elif [[ -e "$from/$path" ]]; then
      die "--keep takes a regular file, not a pipe, socket or device: $path"
    elif [[ "$from" == "$work" ]]; then
      rm -f "$to/$path"
    fi
  done
}

# A committed symlink under .claude must not lead out of the copy.
check_links() {
  local entry mode path real
  while IFS= read -r -d '' entry; do
    mode=${entry%% *}
    path=${entry#*$'\t'}
    [[ "$mode" == 120000 ]] || continue
    [[ "$path" == .claude || "$path" == .claude/* ]] || continue
    real=$(python3 -I -c 'import os, sys; print(os.path.realpath(sys.argv[1]))' "$work/$path")
    case "$real/" in
      "$work"/*) ;;
      *) die "the copy has a symlink that leads outside it: $path -> $real" ;;
    esac
  done < <(git -C "$work" ls-files -s -z)
}

# What a failed exit code from a time-limited command means.
reason() {
  [[ ${#limiter[@]} -gt 0 ]] || return 0
  case "$1" in
    124) echo " (timed out)" ;;
    137) echo " (killed: still running after the time limit's TERM, or killed from outside)" ;;
  esac
}

# A new repository holding the pinned commit alone: no remotes, tags, other branches or history.
head_branch=$(git -C "$repo" symbolic-ref -q --short HEAD) || head_branch=""
object_format=$(git -C "$repo" rev-parse --show-object-format)
git_step() { run_group ${limiter[@]+"${limiter[@]}"} git "$@" </dev/null || die "git $1 failed while making the copy"; }
fresh_copy() {
  remove_tree "$work" || die "cannot remove $work"
  cwd="$root"
  git_step init -q --object-format="$object_format" "$work"
  git_step -C "$work" fetch -q --depth 1 --no-tags "$repo" "$head_commit"
  if [[ -n "$head_branch" ]]; then
    git_step -C "$work" checkout -q -B "$head_branch" FETCH_HEAD
  else
    git_step -C "$work" checkout -q --detach FETCH_HEAD
  fi
  rm -f "$work/.git/FETCH_HEAD" # it names the source repository
  cwd="$work"
}

errors=0 check_failures=0
for ((rep = 1; rep <= reps; rep++)); do
  for dir in "${task_dirs[@]}"; do
    task="${dir##*/}"
    tag="$task-r$rep"

    fresh_copy
    check_links
    copy_kept "$kept" "$work"
    if [[ -n "$setup" ]]; then
      safe_dest "$arm_out/$tag.setup.log"
      run_group bash -c "$setup" >"$arm_out/$tag.setup.log" 2>&1 </dev/null ||
        die "--setup failed, see $arm_out/$tag.setup.log"
    fi

    safe_dest "$arm_out/$tag.jsonl"
    safe_dest "$arm_out/$tag.stderr"
    start=$(date +%s)
    rc=0
    run_group ${limiter[@]+"${limiter[@]}"} claude -p --output-format stream-json --verbose \
      ${extra[@]+"${extra[@]}"} <"$dir/prompt.md" >"$arm_out/$tag.jsonl" 2>"$arm_out/$tag.stderr" || rc=$?
    wall=$(($(date +%s) - start))

    check=none
    check_rc=0
    if [[ -e "$dir/check.sh" || -L "$dir/check.sh" ]]; then
      check=pass
      safe_dest "$arm_out/$tag.check.log"
      if [[ ! -f "$dir/check.sh" || ! -r "$dir/check.sh" ]]; then
        check=fail
        echo "check.sh is not a readable file" >"$arm_out/$tag.check.log"
      else
        run_group ${limiter[@]+"${limiter[@]}"} bash "$dir/check.sh" \
          >"$arm_out/$tag.check.log" 2>&1 </dev/null || check_rc=$?
        [[ "$check_rc" -eq 0 ]] || check=fail
      fi
    fi

    ledger_add "$arm" "$rep" "$task" "$rc" "$check" "$wall" "$arm/$tag.jsonl" ||
      die "cannot append to $ledger (a symlink, not a regular file, or locked)"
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
    safe_dest "$arm_out/after-rep-r$rep.log"
    run_group bash -c "$after_rep" >"$arm_out/after-rep-r$rep.log" 2>&1 </dev/null ||
      die "--after-rep failed, see $arm_out/after-rep-r$rep.log"
    copy_kept "$work" "$kept"
  fi
done

completed=1
if [[ $((errors + check_failures)) -gt 0 ]]; then
  warn "$errors claude run(s) and $check_failures check(s) failed or timed out"
  exit 1
fi
