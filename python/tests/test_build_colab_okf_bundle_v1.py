import importlib.util
import json
from pathlib import Path
import re

import pytest


ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "scripts/atlas/build-colab-okf-bundle-v1.py"
SPEC = importlib.util.spec_from_file_location("atlas_colab_bundle", SCRIPT)
bundle = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(bundle)


def reviewed_rows():
    rows = []
    for i in range(200):
        grade = i % 4
        split = "train" if i < 140 else "val" if i < 170 else "test"
        rows.append({
            "id": f"row-{i}",
            "instruction": "Grade the retrieved evidence.",
            "input": f"query-{i}",
            "output": str(grade),
            "split": split,
            "group": f"source-family-{i}",
            "reviewer": "reviewer:human",
            "schema": "atlas.colab-reviewed-example.v1",
            "candidate_packet_key": f"packet-{i:08d}",
            "source_ref": f"src/file-{i}.py",
            "source_revision": f"sha256:{i + 1:064x}",
            "workspace_revision": f"sha256:{i + 1000:064x}",
            "grade": grade,
            "reviewer_kind": "HUMAN",
        })
    return rows


def test_bundle_builder_does_not_include_historical_unqualified_training_sets():
    source = SCRIPT.read_text(encoding="utf-8")
    assert "lora-training-pairs.jsonl" not in source
    assert "lora-training-pairs-contrastive.jsonl" not in source
    assert "DATASETS" not in source
    notebook = json.loads((ROOT / "python/atlas_okf_learning_colab/Parent_Atlas_RTXPRO6000_QLoRA_Autoresearch_Colab_v2.ipynb").read_text(encoding="utf-8"))
    code = "\n".join("".join(cell.get("source", [])) for cell in notebook["cells"] if cell.get("cell_type") == "code")
    assert "legacy_path" not in code
    assert "NO_REVIEWED_DATASET" in code


def test_reviewed_dataset_requires_canonical_gate_and_records_checksum(tmp_path):
    path = tmp_path / "reviewed.jsonl"
    rows = reviewed_rows()
    path.write_text("\n".join(json.dumps(row) for row in rows) + "\n", encoding="utf-8")
    gate = bundle.validate_reviewed_dataset(path)
    assert gate["status"] == "PASS"
    assert gate["rows"] == 200
    assert gate["corpusSha256"].startswith("sha256:")


def test_reviewed_dataset_refuses_missing_lineage_and_invalid_json(tmp_path):
    missing_lineage = tmp_path / "missing.jsonl"
    rows = reviewed_rows()
    rows[0].pop("source_revision")
    missing_lineage.write_text("\n".join(json.dumps(row) for row in rows) + "\n", encoding="utf-8")
    with pytest.raises(ValueError, match="REVIEWED_DATASET_GATE_BLOCKED"):
        bundle.validate_reviewed_dataset(missing_lineage)

    invalid = tmp_path / "invalid.jsonl"
    invalid.write_text('{"id":\n', encoding="utf-8")
    with pytest.raises(ValueError, match="REVIEWED_DATASET_INVALID_JSONL"):
        bundle.validate_reviewed_dataset(invalid)
