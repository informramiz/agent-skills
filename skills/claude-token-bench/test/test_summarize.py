import json
import pathlib
import subprocess
import sys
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
        text = subprocess.check_output([sys.executable, script, str(RESULTS)], universal_newlines=True)
        self.assertIn("| lean | 2 | 2/2 | 11,000 | 35,010 | 6 | 0 |", text)
        self.assertIn("| stock | 2 | 1/2 | 29,000 | 29,500 | ? | 1 |", text)
        self.assertIn("some-other-model", text)
        data = json.loads(subprocess.check_output([sys.executable, script, str(RESULTS), "--json"]))
        self.assertEqual(data["arms"]["lean"]["context_processed"], 35010)

    def test_missing_ledger(self):
        proc = subprocess.run(
            [sys.executable, str(ROOT / "summarize.py"), str(ROOT / "test")], stderr=subprocess.PIPE
        )
        self.assertEqual(proc.returncode, 1)


if __name__ == "__main__":
    unittest.main()
