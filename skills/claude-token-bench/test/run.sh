#!/usr/bin/env bash
# All tests. No API calls, no network.
set -euo pipefail
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
export PYTHONDONTWRITEBYTECODE=1
status=0
python3 "$here/test_summarize.py" || status=1
bash "$here/test_bench.sh" || status=1
python3 "$here/test_signals.py" || status=1
if [[ "$status" -eq 0 ]]; then echo "ALL TESTS PASSED"; else echo "TESTS FAILED"; fi
exit "$status"
