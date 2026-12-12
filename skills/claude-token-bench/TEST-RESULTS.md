# Test results

## Offline suite

`bash test/run.sh` needs no API access. It uses a stub `claude` (`test/stub/claude`) and small
hand-made streams (`test/fixtures/`), not recordings. It ends with `ALL TESTS PASSED`.

## Real run

Claude Code 2.1.346, Sonnet 5.5 at medium effort, the sample task in `examples/`, 1 rep per arm,
2026-12-12. The fixture folder was copied out and committed to its own git repo first. The tool
was at commit `7448c23` when this was measured. The commands below pin the model and effort
(`--model claude-sonnet-5-5 --effort medium`). The measured runs did not pass those flags and
relied on the session defaults being the same, so use the pinned form when you repeat them.

The raw `.jsonl` streams and the `jq` cross-check are not in this repository, only the table
below. The figures cannot be re-derived from files here, so read them as a smoke test.

```bash
./bench.sh --arm lean --tasks examples/tasks --repo /tmp/fixture --out out --timeout 400 -- \
  --model claude-sonnet-5-5 --effort medium --permission-mode acceptEdits --strict-mcp-config \
  --tools "Bash,Edit,Glob,Grep,Read,Write" --allowedTools "Bash(node:*)"
./bench.sh --arm stock --tasks examples/tasks --repo /tmp/fixture --out out --timeout 400 -- \
  --model claude-sonnet-5-5 --effort medium --permission-mode acceptEdits --strict-mcp-config \
  --allowedTools "Bash(node:*)"
python3 summarize.py out
```

```
| arm | runs | failed | pass | mean first request | context processed | tools loaded | compactions | list price |
|---|---|---|---|---|---|---|---|---|
| lean | 1 | 0 | 1/1 | 12,224 | 37,552 | 6 | 0 | $0.0117 |
| stock | 1 | 0 | 1/1 | 32,774 | 99,167 | 28 | 0 | $0.0173 |
```

An earlier run of the same commands, on an earlier commit, printed the same first-request
sizes at $0.0392 and $0.0975. That run wrote the prompt cache; this one mostly read it (lean:
36,970 cache-read and 576 cache-write tokens). Price depends on cache state, so compare arms
run back to back, and rely on token counts more than dollars.

The first-request and context numbers match a separate count with `jq` over the same streams
(assistant messages deduplicated by message id). One run per arm is a smoke test, not a result.
