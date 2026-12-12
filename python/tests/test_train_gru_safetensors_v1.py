import importlib.util
import subprocess
import sys
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "scripts/atlas/train-gru-safetensors-v1.py"
SPEC = importlib.util.spec_from_file_location("atlas_gru_safetensors", SCRIPT)
trainer = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(trainer)


def test_synthetic_smoke_rows_are_explicitly_not_reviewed_training_data():
    rows = trainer.synthetic_smoke_rows()
    assert len(rows) == 64
    assert {row["label"] for row in rows} == {0, 1}
    assert all(row["reviewed"] is False for row in rows)
    splits = trainer.split_by_family(rows)
    assert splits["train"] and splits["heldout"]
    assert not ({r["source_family"] for r in splits["train"]} & {r["source_family"] for r in splits["heldout"]})


def test_synthetic_smoke_output_must_be_under_system_temp(tmp_path):
    assert trainer.is_within_system_temp(Path(__import__("tempfile").gettempdir()) / "atlas-smoke")
    assert not trainer.is_within_system_temp(ROOT / ".tmp" / "atlas" / "repo-output")


def test_real_training_refuses_before_reading_dataset_or_creating_output(tmp_path):
    output = tmp_path / "output"
    result = subprocess.run(
        [sys.executable, str(SCRIPT), "--dataset", str(tmp_path / "missing.jsonl"),
         "--snapshot-revision", "unverified", "--out-dir", str(output), "--confirm-run"],
        capture_output=True, text=True, check=False,
    )
    assert result.returncode != 0
    assert "TRAINING_ADMISSION_ADAPTER_REQUIRED" in result.stderr
    assert not output.exists()
