"""Unit coverage for interpreter-check deadlines; never builds a runtime payload."""

import importlib.util
from pathlib import Path
import subprocess
import unittest
from unittest.mock import patch


class InterpreterSmokeTests(unittest.TestCase):
    def load_smoke(self):
        spec = importlib.util.spec_from_file_location("primary_runtime_smoke", Path(__file__).with_name("smoke.py"))
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        return module

    def test_venv_bootstrap_can_exceed_one_minute_within_the_check_budget(self):
        smoke = self.load_smoke()
        with patch.object(smoke.subprocess, "run") as run:
            smoke.check_interpreters()
        bootstrap = next(call for call in run.call_args_list if "venv" in call.args[0])
        self.assertGreater(bootstrap.kwargs["timeout"], 60)
        self.assertTrue(all(call.kwargs["check"] for call in run.call_args_list))
        self.assertTrue(any("pip" in call.args[0] and "check" in call.args[0] for call in run.call_args_list))

    def test_checks_consume_one_deadline_instead_of_resetting_each_child_budget(self):
        smoke = self.load_smoke()
        clock = [100.0]
        observed = []

        def run(command, **options):
            observed.append(options["timeout"])
            clock[0] += 75.0 if "venv" in command else 5.0

        with patch("time.monotonic", side_effect=lambda: clock[0]), patch.object(smoke.subprocess, "run", side_effect=run):
            smoke.check_interpreters(deadline=400.0)
        self.assertEqual(observed[0], 300.0)
        self.assertTrue(all(left > right for left, right in zip(observed, observed[1:])))
        self.assertGreater(min(observed), 0)

    def test_timeout_identifies_the_failed_check_and_stops_later_checks(self):
        smoke = self.load_smoke()

        def run(command, **options):
            if "venv" in command:
                raise subprocess.TimeoutExpired(command, options["timeout"])

        with patch.object(smoke.subprocess, "run", side_effect=run) as child:
            with self.assertRaisesRegex(RuntimeError, "create pip-enabled virtual environment"):
                smoke.check_interpreters()
        self.assertFalse(any("pip" in call.args[0] for call in child.call_args_list))

    def test_expired_budget_does_not_start_another_child(self):
        smoke = self.load_smoke()
        with patch("time.monotonic", return_value=100.0), patch.object(smoke.subprocess, "run") as child:
            with self.assertRaisesRegex(RuntimeError, "budget exhausted before interpreter alias"):
                smoke.check_interpreters(deadline=99.0)
        child.assert_not_called()

    def test_nested_interpreter_receives_the_remaining_budget(self):
        smoke = self.load_smoke()
        with patch("time.monotonic", return_value=100.0), patch.object(smoke.subprocess, "run") as child:
            smoke.check_interpreters(deadline=400.0)
        alias = child.call_args_list[0].args[0]
        self.assertEqual(alias[-1], "300.0")
        self.assertIn("timeout=float(sys.argv[2])", alias[4])

    def test_a_failed_child_remains_a_failure(self):
        smoke = self.load_smoke()
        with patch.object(smoke.subprocess, "run", side_effect=subprocess.CalledProcessError(2, ["python"])) as child:
            with self.assertRaises(subprocess.CalledProcessError):
                smoke.check_interpreters()
        self.assertEqual(child.call_count, 1)


if __name__ == "__main__":
    unittest.main()
