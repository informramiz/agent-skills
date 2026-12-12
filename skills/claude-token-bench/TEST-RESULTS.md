# Test results

## Offline suite

`bash test/run.sh` needs no API access. It uses a stub `claude` (`test/stub/claude`) and small
hand-made streams (`test/fixtures/`), not recordings. It ends with `ALL TESTS PASSED`.

## Real run

Claude Code 2.1.346, Sonnet 5.5 at medium effort, the sample task in `examples/`, 1 rep per arm,
2026-12-12. The fixture folder was copied out and committed to its own git repo first. The
table is as that version printed it, before `summarize.py` had a `failed` column.

```bash
./bench.sh --arm lean --tasks examples/tasks --repo /tmp/fixture --out out --timeout 400 -- \
  --permission-mode acceptEdits --strict-mcp-config \
  --tools "Bash,Edit,Glob,Grep,Read,Write" --allowedTools "Bash(node:*)"
./bench.sh --arm stock --tasks examples/tasks --repo /tmp/fixture --out out --timeout 400 -- \
  --permission-mode acceptEdits --strict-mcp-config --allowedTools "Bash(node:*)"
python3 summarize.py out
```

```
| arm | runs | pass | mean first request | context processed | tools loaded | compactions | list price |
|---|---|---|---|---|---|---|---|
| lean | 1 | 1/1 | 12,224 | 37,552 | 6 | 0 | $0.0392 |
| stock | 1 | 1/1 | 32,774 | 99,202 | 28 | 0 | $0.0975 |
```

The first-request and context numbers match a separate count with `jq` over the same streams
(assistant messages deduplicated by message id). One run per arm is a smoke test, not a result.
