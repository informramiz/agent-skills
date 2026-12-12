#!/usr/bin/env bash
# Run a folder of tasks through `claude -p` for one setup ("arm") and record every stream.
set -euo pipefail

usage() {
  cat <<'EOF'
Usage: bench.sh --arm NAME --tasks DIR --repo GITDIR --out DIR [options] [-- CLAUDE_FLAGS...]

  --arm NAME         label for this setup (letters, digits, . _ -)
  --tasks DIR        folder of task folders, each with prompt.md and optional check.sh
  --repo GITDIR      top level of the git repository the tasks run on (committed HEAD)
  --out DIR          results folder; use the same one for every arm you compare
  --reps N           passes over all tasks (default 1)
  --timeout SECS     limit per claude run and per check.sh (default 900)
  --setup CMD        shell command run in each fresh copy before claude
  --keep PATH        file, relative to the repo, carried from one run to the next (repeatable)
  --after-rep CMD    shell command run in the last copy after each rep
  -h, --help         this help
  --                 everything after it is passed to claude
EOF
}

die() {
  echo "bench.sh: $*" >&2
  exit 2
}

arm="" tasks="" repo="" out="" reps=1 limit=900 setup="" after_rep=""
keep=()
extra=()
while [[ $# -gt 0 ]]; do
  case "$1" in
    -h | --help) usage; exit 0 ;;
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
number_re='^[1-9][0-9]*$'
[[ -n "$arm" ]] || die "--arm is required"
[[ -n "$tasks" ]] || die "--tasks is required"
[[ -n "$repo" ]] || die "--repo is required"
[[ -n "$out" ]] || die "--out is required"
[[ "$arm" =~ $name_re ]] || die "--arm may only use letters, digits, . _ -"
[[ "$reps" =~ $number_re ]] || die "--reps must be a positive whole number"
[[ "$limit" =~ $number_re ]] || die "--timeout must be a positive whole number of seconds"
for path in ${keep[@]+"${keep[@]}"}; do
  case "/$path/" in
    //* | */../*) die "--keep takes a path inside the repo: $path" ;;
  esac
done
[[ -d "$tasks" ]] || die "--tasks is not a folder: $tasks"
[[ -d "$repo" ]] || die "--repo is not a folder: $repo"
prefix=$(git -C "$repo" rev-parse --show-prefix 2>/dev/null) || die "--repo is not a git repository: $repo"
[[ -z "$prefix" ]] || die "--repo must be the top level of the repository: $repo"
git -C "$repo" rev-parse --verify -q HEAD >/dev/null || die "--repo has no commits: $repo"
command -v claude >/dev/null || die "claude is not on PATH"

tasks=$(cd "$tasks" && pwd)
repo=$(cd "$repo" && pwd)

task_dirs=()
for dir in "$tasks"/*/; do
  dir="${dir%/}"
  [[ -f "$dir/prompt.md" ]] || continue
  [[ "${dir##*/}" =~ $name_re ]] || die "task folder name may only use letters, digits, . _ -: ${dir##*/}"
  task_dirs+=("$dir")
done
[[ ${#task_dirs[@]} -gt 0 ]] || die "no task folders with a prompt.md in $tasks"

mkdir -p "$out"
out=$(cd "$out" && pwd)
ledger="$out/ledger.tsv"
if [[ -f "$ledger" ]] && awk -F'\t' -v arm="$arm" '$1 == arm { found = 1 } END { exit !found }' "$ledger"; then
  die "arm '$arm' already has results in $ledger; use another --arm or --out"
fi

limiter=()
if command -v timeout >/dev/null; then
  limiter=(timeout -k 10 "$limit")
elif command -v gtimeout >/dev/null; then
  limiter=(gtimeout -k 10 "$limit")
else
  echo "bench.sh: warning: no timeout or gtimeout on PATH; runs have no time limit" >&2
fi

# The copy lives at the same path on every run of this arm, because some plugins
# file what they learn under the repository path. mkdir without -p doubles as a lock.
key=$(printf '%s|%s' "$out" "$arm" | cksum | awk '{ print $1 }')
tmp_base="${TMPDIR:-/tmp}"
root="${tmp_base%/}/claude-token-bench-$key"
mkdir -m 700 "$root" 2>/dev/null || die "cannot create $root (another run of this arm, or left over from a killed one)"
trap 'rm -rf "$root"' EXIT
root=$(cd "$root" && pwd -P)
work="$root/repo"

arm_out="$out/$arm"
kept="$arm_out/.keep"
mkdir -p "$arm_out"
[[ -f "$ledger" ]] || printf 'arm\trep\ttask\trc\tcheck\twall_s\tstream\n' >"$ledger"

# Mirror the --keep files from one folder to another.
copy_kept() {
  local from="$1" to="$2" path
  for path in ${keep[@]+"${keep[@]}"}; do
    if [[ -f "$from/$path" ]]; then
      mkdir -p "$(dirname "$to/$path")"
      cp "$from/$path" "$to/$path"
    elif [[ "$from" == "$work" ]]; then
      rm -f "$to/$path"
    fi
  done
}

errors=0
for ((rep = 1; rep <= reps; rep++)); do
  for dir in "${task_dirs[@]}"; do
    task="${dir##*/}"
    tag="$task-r$rep"

    rm -rf "$work"
    git clone -q "$repo" "$work"
    git -C "$work" remote remove origin
    copy_kept "$kept" "$work"
    if [[ -n "$setup" ]]; then
      (cd "$work" && bash -c "$setup") >"$arm_out/$tag.setup.log" 2>&1 </dev/null ||
        die "--setup failed, see $arm_out/$tag.setup.log"
    fi

    start=$(date +%s)
    rc=0
    (cd "$work" && ${limiter[@]+"${limiter[@]}"} claude -p --output-format stream-json --verbose \
      ${extra[@]+"${extra[@]}"}) <"$dir/prompt.md" >"$arm_out/$tag.jsonl" 2>"$arm_out/$tag.stderr" || rc=$?
    wall=$(($(date +%s) - start))

    check=none
    if [[ -f "$dir/check.sh" ]]; then
      check=pass
      (cd "$work" && ${limiter[@]+"${limiter[@]}"} bash "$dir/check.sh") \
        >"$arm_out/$tag.check.log" 2>&1 </dev/null || check=fail
    fi
    copy_kept "$work" "$kept"

    printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\n' "$arm" "$rep" "$task" "$rc" "$check" "$wall" "$arm/$tag.jsonl" >>"$ledger"
    echo "$arm $tag rc=$rc check=$check wall=${wall}s"
    [[ "$rc" -eq 0 ]] || errors=$((errors + 1))
  done

  if [[ -n "$after_rep" ]]; then
    (cd "$work" && bash -c "$after_rep") >"$arm_out/after-rep-r$rep.log" 2>&1 </dev/null ||
      die "--after-rep failed, see $arm_out/after-rep-r$rep.log"
    copy_kept "$work" "$kept"
  fi
done

if [[ "$errors" -gt 0 ]]; then
  echo "bench.sh: $errors run(s) had a nonzero claude exit (124 = timed out); see the .stderr files in $arm_out" >&2
  exit 1
fi
