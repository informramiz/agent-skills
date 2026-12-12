"""Signals must stop bench.sh, its children and its temp copy. Uses the stub claude."""
import os
import pathlib
import signal
import subprocess
import tempfile
import time
import unittest

ROOT = pathlib.Path(__file__).resolve().parent.parent


def alive(pid):
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    return True


def default_signals():
    # A test run started in the background may inherit these as ignored.
    for number in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP):
        signal.signal(number, signal.SIG_DFL)


def wait_for(condition, seconds):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        if condition():
            return True
        time.sleep(0.05)
    return False


class SignalTest(unittest.TestCase):
    def setUp(self):
        holder = tempfile.TemporaryDirectory()
        self.addCleanup(holder.cleanup)
        self.tmp = pathlib.Path(holder.name)
        repo, task, scratch = self.tmp / "repo", self.tmp / "tasks" / "one", self.tmp / "scratch"
        for folder in (repo, task, scratch):
            folder.mkdir(parents=True)
        (repo / "file").write_text("hi\n")
        (task / "prompt.md").write_text("prompt\n")
        self.env = dict(
            os.environ,
            PATH=f"{ROOT / 'test' / 'stub'}{os.pathsep}{os.environ['PATH']}",
            TMPDIR=str(scratch),
            GIT_CONFIG_GLOBAL=os.devnull,
            GIT_CONFIG_SYSTEM=os.devnull,
            STUB_PIDS=str(self.tmp / "pids"),
        )
        self.env.pop("STUB_LOG", None)
        git = ["git", "-C", str(repo), "-c", "user.name=test", "-c", "user.email=test@example.com"]
        for command in (["init", "-q"], ["add", "-A"], ["commit", "-qm", "init"]):
            subprocess.check_call(git + command, env=self.env)
        self.command = [
            "bash", str(ROOT / "bench.sh"), "--arm", "a", "--tasks", str(self.tmp / "tasks"),
            "--repo", str(repo), "--out", str(self.tmp / "out"), "--reps", "3",
        ]

    def interrupt(self, number, send, **env):
        errors = self.tmp / "stderr"
        with errors.open("wb") as handle:
            proc = subprocess.Popen(
                self.command, env=dict(self.env, **env), stdout=subprocess.DEVNULL, stderr=handle,
                start_new_session=True, preexec_fn=default_signals,
            )
        self.addCleanup(lambda: proc.poll() is None and os.killpg(proc.pid, signal.SIGKILL))
        pids_file = self.tmp / "pids"
        self.assertTrue(wait_for(lambda: pids_file.is_file() and len(pids_file.read_text().split()) == 2, 20))
        pids = [int(p) for p in pids_file.read_text().split()]
        send(proc.pid, number)
        self.assertEqual(proc.wait(timeout=20), 128 + number)
        # The message reaches the terminal, not the claude stderr file.
        self.assertIn(f"bench.sh: stopped by {signal.Signals(number).name}", errors.read_text())
        self.assertTrue(wait_for(lambda: not any(map(alive, pids)), 5), "claude or its child survived")
        self.assertEqual(list((self.tmp / "scratch").iterdir()), [], "temp copy left behind")
        rows = (self.tmp / "out" / "ledger.tsv").read_text().splitlines()[1:]
        self.assertEqual([r.split("\t")[1:5] for r in rows], [[str(n), "one", "-", "incomplete"] for n in (1, 2, 3)])

    def test_ctrl_c_stops_the_run(self):
        self.interrupt(signal.SIGINT, os.killpg, STUB_SLEEP="60")

    def test_sigterm_stops_the_run(self):
        self.interrupt(signal.SIGTERM, os.kill, STUB_SLEEP="60")

    def test_sighup_stops_the_run(self):
        self.interrupt(signal.SIGHUP, os.kill, STUB_SLEEP="60")

    def test_sigterm_during_a_stuck_git_fetch_stops_the_run(self):
        shim = self.tmp / "shim"
        shim.mkdir()
        real_git = subprocess.check_output(["which", "git"], env=self.env, universal_newlines=True).strip()
        script = shim / "git"
        script.write_text(
            '#!/usr/bin/env bash\n'
            'if [[ " $* " == *" fetch "* ]]; then echo "$$ $$" >"$STUB_PIDS"; exec sleep 60; fi\n'
            f'exec "{real_git}" "$@"\n'
        )
        script.chmod(0o755)
        self.interrupt(signal.SIGTERM, os.kill, PATH=f"{shim}{os.pathsep}{self.env['PATH']}")

    def test_child_that_ignores_term_is_killed(self):
        self.interrupt(signal.SIGTERM, os.kill, STUB_SLEEP="60", STUB_IGNORE_TERM="1")


if __name__ == "__main__":
    unittest.main()
