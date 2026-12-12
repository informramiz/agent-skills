import json
import os
import pathlib
import subprocess
import sys
import tempfile
import unittest

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
import summarize  # noqa: E402

RESULTS = ROOT / "test" / "fixtures" / "results"


class SummarizeTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.arms = summarize.summarize(RESULTS)["arms"]

    def test_duplicate_message_id_counts_once(self):
        run = self.arms["lean"]["per_run"][0]
        self.assertEqual(run["calls"], 2)
        self.assertEqual(run["tokens"]["input"], 1010)
        self.assertEqual(run["tokens"]["cache_write_1h"], 10000)
        self.assertEqual(run["tokens"]["cache_write_5m"], 2000)
        self.assertEqual(run["tokens"]["cache_read"], 11000)
        self.assertEqual(run["first_request"], 11000)
        self.assertEqual(run["context_processed"], 24010)

    def test_price_uses_result_output_total(self):
        run = self.arms["lean"]["per_run"][0]
        self.assertEqual(run["tokens"]["output"], 400)
        expected = (1010 * 2 + 11000 * 0.10 + 2000 * 2.50 + 10000 * 4 + 400 * 10) / 1e6
        self.assertAlmostEqual(run["usd"], expected, places=10)

    def test_arm_and_rep_totals(self):
        lean = self.arms["lean"]
        self.assertEqual((lean["passed"], lean["checked"], lean["runs"]), (2, 2, 2))
        self.assertEqual(lean["mean_first_request"], 11000)
        self.assertEqual(lean["context_processed"], 35010)
        self.assertEqual(lean["tools_loaded"], [6])
        self.assertEqual(lean["reps"]["2"]["context_processed"], 11000)

    def test_no_init_event_and_unpriced_model(self):
        run = self.arms["stock"]["per_run"][0]
        self.assertIsNone(run["tools_loaded"])
        self.assertEqual(run["first_request"], 29000)
        self.assertEqual(run["compactions"], 1)
        self.assertEqual(run["unpriced_models"], ["some-other-model"])
        self.assertAlmostEqual(run["usd"], (2000 * 2 + 27000 * 2.50 + 100 * 10) / 1e6, places=10)

    def test_empty_file(self):
        run = self.arms["stock"]["per_run"][1]
        self.assertFalse(run["has_data"])
        self.assertIsNone(run["first_request"])
        self.assertEqual(run["usd"], 0)
        self.assertEqual(self.arms["stock"]["runs_without_data"], 1)
        self.assertEqual(self.arms["stock"]["mean_first_request"], 29000)

    def test_cli_table_and_json(self):
        script = str(ROOT / "summarize.py")
        proc = subprocess.run([sys.executable, script, str(RESULTS)], stdout=subprocess.PIPE, universal_newlines=True)
        text = proc.stdout
        self.assertEqual(proc.returncode, 1)  # the fixtures hold a failed run with no usage
        self.assertIn("| lean | 2 | 0 | 2/2 | 11,000 | 35,010 | 6 | 0 |", text)
        self.assertIn("| stock | 2 | 1 | 1/2 | 29,000 | 29,500 | ? | 1 |", text)
        self.assertIn("some-other-model", text)
        sample = (ROOT / "README.md").read_text()
        for line in text.split("\n"):
            self.assertIn(line, sample)
        proc = subprocess.run([sys.executable, script, str(RESULTS), "--json"], stdout=subprocess.PIPE)
        data = json.loads(proc.stdout)
        self.assertEqual(data["arms"]["lean"]["context_processed"], 35010)

    def test_missing_ledger(self):
        proc = subprocess.run(
            [sys.executable, str(ROOT / "summarize.py"), str(ROOT / "test")], stderr=subprocess.PIPE
        )
        self.assertEqual(proc.returncode, 1)


def call(model="claude-sonnet-5-5", key="m", parent=None, **usage):
    return {"type": "assistant", "parent_tool_use_id": parent, "message": {"id": key, "model": model, "usage": usage}}


def result(output):
    return {"type": "result", "usage": {"output_tokens": output}}


HEADER = "arm\trep\ttask\trc\tcheck\twall_s\tstream\n"
ROW = "a\t1\tt\t0\tpass\t1\ta/t.jsonl\n"


class RobustnessTest(unittest.TestCase):
    def setUp(self):
        holder = tempfile.TemporaryDirectory()
        self.addCleanup(holder.cleanup)
        self.out = pathlib.Path(holder.name)
        (self.out / "a").mkdir()

    def write(self, *events, ledger=HEADER + ROW):
        lines = [e if isinstance(e, str) else json.dumps(e) for e in events]
        (self.out / "a" / "t.jsonl").write_text("\n".join(lines) + "\n", encoding="utf-8")
        (self.out / "ledger.tsv").write_text(ledger, encoding="utf-8")

    def cli(self, *extra):
        return subprocess.run(
            [sys.executable, str(ROOT / "summarize.py"), str(self.out), *extra],
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, universal_newlines=True,
        )

    def only_run(self):
        return summarize.summarize(self.out)["arms"]["a"]["per_run"][0]

    def test_output_priced_when_ids_share_a_price(self):
        self.write(
            call(key="1", input_tokens=100), call("claude-sonnet-5-5-20260101", key="2", input_tokens=100),
            result(1000000),
        )
        run = self.only_run()
        self.assertAlmostEqual(run["usd"], (200 * 2 + 1000000 * 10) / 1e6)
        self.assertEqual(run["unpriced_models"], [])

    def test_output_shared_across_models_and_unpriced_flagged(self):
        self.write(
            call(key="1", input_tokens=100, output_tokens=30), call("mystery", key="2", input_tokens=100, output_tokens=10),
            result(400),
        )
        run = self.only_run()
        self.assertAlmostEqual(run["usd"], (100 * 2 + 300 * 10) / 1e6)
        self.assertEqual(run["unpriced_models"], ["mystery"])
        self.assertIn("*", self.cli().stdout)

    def test_wrong_types_are_skipped_and_counted(self):
        bad = [
            call(input_tokens="10"),
            {"type": "assistant", "message": {"id": "m", "usage": [1]}},
            {"type": "assistant", "message": "text"},
            {"type": "system", "subtype": "init", "tools": 3},
            {"type": "result", "usage": [1]},
            {"type": "result", "usage": {"output_tokens": "5"}},
            call(cache_creation=5),
            call(key=["x"], input_tokens=1),
            call(["x"], input_tokens=1),
            call(7, input_tokens=1),
            '{"type":"result","usage":{"output_tokens":1e999}}',
            call(input_tokens=True),
            call(input_tokens=-1),
            call(input_tokens=1.5),
            "[1]",
            "[" * 100000,
            '{"type":"result","usa',
        ]
        self.write(*bad, call(key="good", input_tokens=10), result(0))
        run = self.only_run()
        self.assertEqual(run["skipped_lines"], len(bad))
        self.assertEqual(run["tokens"]["input"], 10)
        proc = self.cli()
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertIn(f"malformed stream lines skipped: a: {len(bad)}", proc.stdout)

    def test_bad_rows_are_counted_not_fatal(self):
        rows = "a\t1\tt\t0\tpass\n" + "a\tx\tt\t0\tpass\t1\ts\n" + "a\t1\tt\t\tpass\t1\ts\n"
        self.write(call(input_tokens=1), ledger=HEADER + rows + ROW)
        proc = self.cli()
        self.assertEqual(proc.returncode, 1, proc.stderr)
        self.assertIn("Bad ledger.tsv rows left out, at line: 2, 3, 4", proc.stdout)
        self.assertIn("| a | 1 | 0 |", proc.stdout)

    def test_bom_and_quotes_are_plain_text(self):
        quoted = 'a\t1\t"t\t0\tpass\t1\ta/q.jsonl\n'
        self.write(call(input_tokens=1), ledger="﻿" + HEADER + quoted + ROW)
        self.assertEqual(summarize.summarize(self.out)["arms"]["a"]["runs"], 2)

    def test_broken_header(self):
        self.write(ledger="nonsense\n")
        proc = self.cli()
        self.assertEqual(proc.returncode, 1)
        self.assertIn("header lacks", proc.stderr)
        self.assertNotIn("Traceback", proc.stderr)

    def test_failed_runs_are_shown(self):
        self.write(call(input_tokens=1), ledger=HEADER + "a\t1\tt\t124\tfail\t9\ta/t.jsonl\n")
        proc = self.cli()
        self.assertEqual(proc.returncode, 1)
        self.assertIn("| a | 1 | 1 | 0/1 |", proc.stdout)
        self.assertIn("a t rep 1 rc=124", proc.stdout)

    def test_closed_pipe_is_quiet(self):
        self.write(call(input_tokens=1), result(0))
        read_end, write_end = os.pipe()
        os.close(read_end)
        try:
            proc = subprocess.run(
                [sys.executable, str(ROOT / "summarize.py"), str(self.out), "--json"],
                stdout=write_end, stderr=subprocess.PIPE,
            )
        finally:
            os.close(write_end)
        self.assertEqual((proc.returncode, proc.stderr), (0, b""))

    def test_json_is_strict(self):
        self.write(call(input_tokens=1e308), call(key="2", input_tokens=float("inf")), result(float("nan")))

        def reject(value):
            raise AssertionError(value)

        data = json.loads(self.cli("--json").stdout, parse_constant=reject)
        self.assertEqual(data["arms"]["a"]["skipped_lines"], 3)
        self.assertEqual(data["arms"]["a"]["per_run"][0]["stream_state"], "invalid_result")

    def test_output_without_per_call_usage_is_flagged(self):
        self.write(result(500))
        run = self.only_run()
        self.assertFalse(run["has_data"])
        self.assertEqual((run["tokens"]["output"], run["usd"]), (500, 0))
        proc = self.cli()
        self.assertEqual(proc.returncode, 1)
        self.assertIn("$0.0000*", proc.stdout)
        self.assertIn("no per-call usage", proc.stdout)

    def test_zero_usage_message_is_not_the_first_request(self):
        self.write(call("<synthetic>", key="s", input_tokens=0), call(key="r", input_tokens=50))
        self.assertEqual(self.only_run()["first_request"], 50)

    def test_tables_only_when_ledger_is_readable(self):
        self.write(ledger=HEADER)
        proc = self.cli()
        self.assertEqual(proc.returncode, 1)
        self.assertIn("| arm |", proc.stdout)
        for ledger in ("nonsense\n", HEADER.replace("\n", "\textra\n")):
            self.write(ledger=ledger)
            proc = self.cli()
            self.assertEqual((proc.returncode, proc.stdout), (1, ""))

    def test_last_result_wins(self):
        self.write(call(input_tokens=1, output_tokens=10), result(50), result(80))
        self.assertEqual(self.only_run()["tokens"]["output"], 80)
        self.write(call(input_tokens=1, output_tokens=10), result(50), {"type": "result"})
        self.assertEqual(self.only_run()["tokens"]["output"], 10)

    def test_wrong_typed_type_is_counted(self):
        self.write({"type": 123}, {"type": ["x"]}, call(input_tokens=1))
        self.assertEqual(self.only_run()["skipped_lines"], 2)

    def test_system_subtype_cannot_pose_as_another_event(self):
        events = [{"type": "system", "subtype": s} for s in ("call", "result", "init2", ["x"])]
        self.write(*events, call(input_tokens=1))
        self.assertEqual(self.only_run()["tokens"]["input"], 1)

    def test_bad_ledger_rows(self):
        rows = [
            "a\t1\tt\t0\tpass\t1\ta/t.jsonl\tEXTRA",
            "a\t0\tt\t0\tpass\t1\ta/t.jsonl",
            "a\t1001\tt\t0\tpass\t1\ta/t.jsonl",
            "a\t2\tt\t0\tpass\t1\t/etc/hosts",
            "a\t3\tt\t0\tpass\t1\t../../../../etc/hosts",
            "a\t4\tt\t999\tpass\t1\ta/t.jsonl",
            "a\t5\tt\t0\tpass\tsoon\ta/t.jsonl",
            "a b\t1\tt\t0\tpass\t1\ta/t.jsonl",
            ROW.strip(),
            "A\t1\tt\t0\tpass\t1\ta/t.jsonl",
        ]
        self.write(call(input_tokens=1), ledger=HEADER + ROW + "\n".join(rows) + "\n")
        summary = summarize.summarize(self.out)
        self.assertEqual(summary["bad_ledger_lines"], list(range(3, 13)))
        self.assertEqual(summary["arms"]["a"]["runs"], 1)
        self.assertEqual(self.cli().returncode, 1)

    def test_arm_case_is_one_arm(self):
        self.write(call(input_tokens=1), ledger=HEADER + ROW + "A\t2\tt\t0\tpass\t1\ta/t2.jsonl\n")
        arms = summarize.summarize(self.out)["arms"]
        self.assertEqual((list(arms), arms["a"]["runs"]), (["a"], 2))

    def test_closed_stdout_has_no_traceback(self):
        self.write(call(input_tokens=1))
        proc = subprocess.run(
            ["bash", "-c", 'exec "$@" >&-', "bash", sys.executable, str(ROOT / "summarize.py"), str(self.out)],
            stderr=subprocess.PIPE, universal_newlines=True,
        )
        self.assertEqual((proc.returncode, proc.stderr), (1, "summarize.py: stdout is closed\n"))

    def test_split_is_capped_at_the_total(self):
        split = {"ephemeral_5m_input_tokens": 100, "ephemeral_1h_input_tokens": 100}
        self.write(call(input_tokens=1, cache_creation_input_tokens=10, cache_creation=split))
        self.assertEqual(self.only_run()["context_processed"], 11)

    def test_missing_and_empty_streams_differ(self):
        rows = ROW + "a\t2\tt\t0\tpass\t1\ta/gone.jsonl\na\t3\tt\t0\tpass\t1\ta/empty.jsonl\n"
        self.write(call(input_tokens=1), ledger=HEADER + rows)
        (self.out / "a" / "empty.jsonl").write_text("")
        text = self.cli().stdout
        self.assertIn("Stream file missing: a t rep 2", text)
        self.assertIn("Stream file empty: a t rep 3", text)

    def test_model_name_cannot_break_the_table(self):
        self.write(call("x|y\n\ud800", input_tokens=1))
        self.assertIn("x?y??", self.cli().stdout)

    def test_stream_without_result_is_partial(self):
        self.write(call(input_tokens=5, output_tokens=10))
        run = self.only_run()
        self.assertEqual((run["stream_state"], run["tokens"]["output"], run["tokens"]["input"]), ("no_result", 10, 5))
        proc = self.cli()
        self.assertEqual(proc.returncode, 1)
        self.assertIn("PARTIAL", proc.stdout)

    def test_error_result_is_a_failed_stream(self):
        self.write(call(input_tokens=5), {"type": "result", "is_error": True, "usage": {"output_tokens": 3}})
        proc = self.cli()
        self.assertEqual(self.only_run()["stream_state"], "error")
        self.assertEqual(proc.returncode, 1)
        self.assertIn("PARTIAL", proc.stdout)
        self.write(call(input_tokens=5), {"type": "result", "is_error": False, "usage": {"output_tokens": 1}})
        self.assertEqual(self.cli().returncode, 0)

    def test_last_result_without_usage_makes_the_stream_partial(self):
        self.write(call(input_tokens=5, output_tokens=10), result(50), {"type": "result"})
        run = self.only_run()
        self.assertEqual((run["stream_state"], run["tokens"]["output"]), ("invalid_result", 10))
        self.assertEqual(self.cli().returncode, 1)

    def test_last_result_with_a_non_boolean_is_error_makes_the_stream_partial(self):
        bad = {"type": "result", "is_error": "true", "usage": {"output_tokens": 99}}
        self.write(call(input_tokens=5, output_tokens=10), result(50), bad)
        run = self.only_run()
        self.assertEqual((run["stream_state"], run["tokens"]["output"]), ("invalid_result", 10))
        self.assertEqual(self.cli().returncode, 1)

    def test_last_result_that_cannot_be_parsed_makes_the_stream_partial(self):
        self.write(call(input_tokens=5, output_tokens=10), result(50), '{"type": "result", "usage": {')
        run = self.only_run()
        self.assertEqual(
            (run["stream_state"], run["tokens"]["output"], run["skipped_lines"]), ("invalid_result", 10, 1)
        )
        self.assertEqual(self.cli().returncode, 1)

    def test_a_valid_last_result_replaces_an_invalid_earlier_one(self):
        self.write(call(input_tokens=5, output_tokens=10), {"type": "result"}, result(50))
        run = self.only_run()
        self.assertEqual((run["stream_state"], run["tokens"]["output"]), ("complete", 50))

    def test_conflicting_models_for_one_message_keep_the_first_and_are_reported(self):
        self.write(call(key="m", input_tokens=100), call("other", key="m", input_tokens=100), result(10))
        run = self.only_run()
        self.assertEqual((run["model_conflicts"], run["unpriced_models"]), (1, []))
        self.assertAlmostEqual(run["usd"], (100 * 2 + 10 * 10) / 1e6)
        self.assertIn("two different models", self.cli().stdout)

    def test_hard_linked_stream_files_are_one_stream(self):
        row2 = "a\t1\tu\t0\tpass\t1\ta/u.jsonl\n"
        self.write(call(input_tokens=7), result(0), ledger=HEADER + ROW + row2)
        os.link(self.out / "a" / "t.jsonl", self.out / "a" / "u.jsonl")
        self.assertEqual(summarize.summarize(self.out)["bad_ledger_lines"], [3])

    def test_files_whose_names_differ_only_in_case_are_two_streams(self):
        (self.out / "a" / "t.jsonl").write_text("x")
        (self.out / "a" / "T.jsonl").write_text("y")
        if len(os.listdir(self.out / "a")) != 2:
            self.skipTest("case-insensitive filesystem: the names are one file")
        rows = HEADER + ROW + "a\t1\tT\t0\tpass\t1\ta/T.jsonl\n"
        (self.out / "ledger.tsv").write_text(rows)
        self.assertEqual(summarize.summarize(self.out)["bad_ledger_lines"], [])

    def test_line_that_is_not_an_object_is_skipped_and_counted(self):
        self.write("null", "5", '"text"', call(input_tokens=1), result(0))
        self.assertEqual(self.only_run()["skipped_lines"], 3)

    def test_known_model_survives_a_partial_repeat(self):
        self.write(call(key="m", input_tokens=100), call("", key="m", output_tokens=10), result(10))
        run = self.only_run()
        self.assertEqual(run["unpriced_models"], [])
        self.assertAlmostEqual(run["usd"], (100 * 2 + 10 * 10) / 1e6)

    def test_two_rows_sharing_a_stream_are_not_counted_twice(self):
        row2 = "a\t1\tT\t0\tpass\t1\ta/t.jsonl\n"
        self.write(call(input_tokens=7), result(0), ledger=HEADER + ROW + row2)
        summary = summarize.summarize(self.out)
        self.assertEqual(summary["bad_ledger_lines"], [3])
        self.assertEqual(summary["arms"]["a"]["context_processed"], 7)
        self.assertEqual(self.cli().returncode, 1)

    def test_repeated_header_and_bad_incomplete_rows_are_reported(self):
        rows = [
            HEADER.strip(),
            "a\t2\tt\tgarbage\tincomplete\t1\t../../elsewhere",
            "a\t3\tt\t-\tincomplete\t0\t-",
        ]
        self.write(call(input_tokens=1), result(0), ledger=HEADER + ROW + "\n".join(rows) + "\n")
        summary = summarize.summarize(self.out)
        self.assertEqual(summary["bad_ledger_lines"], [3, 4])
        self.assertEqual(summary["arms"]["a"]["incomplete"], 1)

    def test_arm_status_marker_is_surfaced(self):
        self.write(call(input_tokens=1), result(0))
        self.assertEqual(self.cli().returncode, 0)
        marker = self.out / "a" / ".status"
        for state in ("started", "failed"):
            marker.write_text(state + "\n")
            proc = self.cli()
            self.assertEqual(proc.returncode, 1)
            self.assertIn("ARM DID NOT FINISH", proc.stdout)
            self.assertIn(state, proc.stdout)
        marker.write_text("complete\n")
        self.assertEqual(self.cli().returncode, 0)


if __name__ == "__main__":
    unittest.main()
