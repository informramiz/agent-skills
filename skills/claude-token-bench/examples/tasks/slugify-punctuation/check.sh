#!/usr/bin/env bash
# Runs in the copy of the repo after claude. The test comes from the task folder,
# which is outside that copy.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
cp "$here/hidden.test.js" ./hidden.test.js
node --test
