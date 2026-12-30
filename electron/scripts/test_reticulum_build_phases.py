import importlib.util
from contextlib import ExitStack
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest import mock

SCRIPT = Path(__file__).with_name("build-rnsd-frozen.py")
SPEC = importlib.util.spec_from_file_location("frozen_builder", SCRIPT)
builder = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(builder)


class ReticulumBuildTests(unittest.TestCase):
    def test_commit_pin_rejects_a_different_installed_commit(self):
        metadata = json.dumps({"source": "https://github.com/Philreact/Reticulum.git@abc123"})
        with mock.patch.object(builder, "reticulum_install_source", return_value=metadata):
            with mock.patch.dict(os.environ, {"QORTAL_RETICULUM_EXPECTED_COMMIT": "abc123"}):
                self.assertEqual(builder.verify_reticulum_source("python"), metadata)
            with mock.patch.dict(os.environ, {"QORTAL_RETICULUM_EXPECTED_COMMIT": "different"}):
                with self.assertRaises(SystemExit):
                    builder.verify_reticulum_source("python")

    def test_preparation_and_freezing_are_separate(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            script = root / "scripts" / "build-rnsd-frozen.py"
            script.parent.mkdir()
            venv_python = root / ".build" / "rnsd-frozen" / "venv" / "bin" / "python"

            def make_venv(_python, _root):
                venv_python.parent.mkdir(parents=True)
                venv_python.touch()
                return str(venv_python), False

            patches = [
                mock.patch.object(builder, "__file__", str(script)),
                mock.patch.object(builder, "create_build_python", side_effect=make_venv),
                mock.patch.object(builder, "ensure_pip"),
                mock.patch.object(builder, "has_module", return_value=False),
                mock.patch.object(builder, "pip_install"),
                mock.patch.object(builder, "verify_websockets_version"),
                mock.patch.object(builder, "verify_reticulum_source", return_value="{}"),
                mock.patch.object(builder, "freeze_target"),
                mock.patch.object(builder, "copy_runtime_sources"),
                mock.patch.object(builder, "remove_python_cache_artifacts"),
                mock.patch.object(builder, "BUILD_TARGETS", ({"name": "rnsd", "entry_resolver": lambda *_: "entry.py"},)),
            ]
            with ExitStack() as stack:
                mocks = [stack.enter_context(patch) for patch in patches]
                with mock.patch.object(sys, "argv", [str(script), "--prepare-only"]):
                    builder.main()
                self.assertGreater(mocks[4].call_count, 0)
                mocks[4].reset_mock()
                mocks[7].assert_not_called()
                output = root / "output"
                output.mkdir()
                with mock.patch.object(sys, "argv", [str(script), "--freeze-only", "--output-dir", str(output)]):
                    builder.main()
                mocks[4].assert_not_called()
                mocks[7].assert_called_once()
                self.assertTrue((output / "BUNDLE_READY").is_file())


if __name__ == "__main__":
    unittest.main()
