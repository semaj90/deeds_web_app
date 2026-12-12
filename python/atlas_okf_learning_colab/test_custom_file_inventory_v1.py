import hashlib
import json
import re
import sys
import tempfile
import types
import unittest
from collections import Counter, defaultdict
from pathlib import Path

from custom_file_inventory_v1 import build_inventory, classify_name


class CustomFileInventoryTests(unittest.TestCase):
    def test_classifies_stale_supporting_artifacts_without_granting_authority(self):
        self.assertEqual(classify_name("superseded-feature-labels.jsonl"), "FEATURE_LABEL_OR_DOMAIN_LABEL")
        self.assertEqual(classify_name("old-recommendation-summaries.md"), "SUMMARY_OR_RECOMMENDATION")
        self.assertEqual(classify_name("helper-output.json"), "HELPER_OR_MODEL_OUTPUT")

    def test_jsonl_receipt_contains_hash_and_aggregate_lineage_only(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "feature-labels.jsonl"
            raw = (
                json.dumps({"task_id": "t1", "source_ref": "src/a", "source_revision": "sha256:x"})
                + "\n"
                + json.dumps({"feature_label": "retrieval", "label_status": "STALE"})
                + "\n"
            )
            path.write_text(raw, encoding="utf-8")
            item = build_inventory([path])["items"][0]
            self.assertEqual(item["sha256"], hashlib.sha256(path.read_bytes()).hexdigest())
            self.assertEqual(item["row_census"]["valid_object_rows"], 2)
            self.assertEqual(item["row_census"]["rows_with_field"]["task_id"], 1)
            self.assertEqual(item["row_census"]["rows_with_field"]["source_revision"], 1)
            self.assertFalse(item["training_eligible"])
            self.assertNotIn("src/a", json.dumps(item))

    def test_malformed_jsonl_is_counted_and_never_training_eligible(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "custom.jsonl"
            path.write_text('{"task_id":"ok"}\nnot-json\n[]\n', encoding="utf-8")
            inventory = build_inventory([path])
            census = inventory["items"][0]["row_census"]
            self.assertEqual(census["nonblank_lines"], 3)
            self.assertEqual(census["valid_object_rows"], 1)
            self.assertEqual(census["malformed_rows"], 2)
            self.assertEqual(inventory["counts"]["training_eligible"], 0)
            self.assertFalse(inventory["canonical_store_writes_performed"])

    def test_empty_input_is_rejected(self):
        with self.assertRaisesRegex(ValueError, "CUSTOM_INPUT_REQUIRED"):
            build_inventory([])

    def test_notebook_custom_upload_cell_is_syntax_valid_and_training_isolated(self):
        notebook_path = Path(__file__).with_name("Parent_Atlas_OKF_GRU_Shadow_Colab_v2.ipynb")
        notebook = json.loads(notebook_path.read_text(encoding="utf-8"))
        cells = ["".join(cell.get("source", [])) for cell in notebook["cells"] if cell.get("cell_type") == "code"]
        upload_cell = next(cell for cell in cells if "UPLOAD_CUSTOM_REVIEW_FILES" in cell)
        compile(upload_cell, str(notebook_path), "exec")
        self.assertIn("CUSTOM_REVIEW_DIR = BASE / 'custom_review_inputs'", upload_cell)
        self.assertIn("training_eligible': False", upload_cell)
        self.assertIn("TRAIN_PATH = BASE / 'atlas_reviewed_training_examples.jsonl'", upload_cell)
        self.assertNotIn("CUSTOM_REVIEW_DIR / 'atlas_reviewed_training_examples.jsonl'", upload_cell)

    def test_notebook_upload_writes_review_only_file_and_receipt(self):
        notebook_path = Path(__file__).with_name("Parent_Atlas_OKF_GRU_Shadow_Colab_v2.ipynb")
        notebook = json.loads(notebook_path.read_text(encoding="utf-8"))
        cells = ["".join(cell.get("source", [])) for cell in notebook["cells"] if cell.get("cell_type") == "code"]
        upload_cell = next(cell for cell in cells if "UPLOAD_CUSTOM_REVIEW_FILES" in cell)
        upload_setup = upload_cell.split("TRAIN_PATH =", 1)[0].replace(
            "UPLOAD_CUSTOM_REVIEW_FILES = False", "UPLOAD_CUSTOM_REVIEW_FILES = True", 1
        )
        raw = b'{"feature_label":"stale","source_ref":"private/path","source_revision":"old"}\n'
        colab = types.ModuleType("google.colab")
        colab.files = types.SimpleNamespace(upload=lambda: {"../superseded-feature-labels.jsonl": raw})
        google = types.ModuleType("google")
        google.colab = colab
        with tempfile.TemporaryDirectory() as directory:
            base = Path(directory)
            previous_google = sys.modules.get("google")
            previous_colab = sys.modules.get("google.colab")
            sys.modules["google"] = google
            sys.modules["google.colab"] = colab
            try:
                exec(upload_setup, {"BASE": base, "OUTPUT": base / "atlas_okf_shadow_outputs",
                                    "Path": Path, "json": json, "hashlib": hashlib})
            finally:
                if previous_google is None: sys.modules.pop("google", None)
                else: sys.modules["google"] = previous_google
                if previous_colab is None: sys.modules.pop("google.colab", None)
                else: sys.modules["google.colab"] = previous_colab
            saved = base / "custom_review_inputs" / "superseded-feature-labels.jsonl"
            receipt_path = base / "atlas_okf_shadow_outputs" / "custom-file-review-inventory.json"
            self.assertEqual(saved.read_bytes(), raw)
            receipt = json.loads(receipt_path.read_text(encoding="utf-8"))
            self.assertEqual(receipt["counts"]["training_eligible"], 0)
            self.assertFalse(receipt["canonical_store_writes_performed"])
            self.assertNotIn("private/path", receipt_path.read_text(encoding="utf-8"))
            self.assertFalse((base / "atlas_reviewed_training_examples.jsonl").exists())

    def test_qlora_smoke_mode_uses_only_generated_synthetic_rows(self):
        notebook_path = Path(__file__).with_name("Parent_Atlas_RTXPRO6000_QLoRA_Autoresearch_Colab_v2.ipynb")
        notebook = json.loads(notebook_path.read_text(encoding="utf-8"))
        cells = ["".join(cell.get("source", [])) for cell in notebook["cells"] if cell.get("cell_type") == "code"]
        smoke_cell = next(cell for cell in cells if "synthetic_smoke_rows" in cell and "if MODE == 'SMOKE'" in cell)
        compile(smoke_cell, str(notebook_path), "exec")
        captured = {}

        def fake_train_once(config, train_rows, eval_rows, out_dir, max_steps=-1):
            captured["rows"] = train_rows
            return ({"trainingLoss": 0.0}, object())

        with tempfile.TemporaryDirectory() as directory:
            namespace = {
                "MODE": "SMOKE", "RUN_DIR": Path(directory), "receipt": {"stages": {}},
                "train_once": fake_train_once, "free": lambda: None,
                "BASE_CONFIG": {}, "SMOKE_STEPS": 1, "json": json,
                # If the old path regresses, these stale rows would be recognizable.
                "rows": [{"instruction": "old", "output": "stale_bundled_label"}],
            }
            exec(smoke_cell, namespace)
        self.assertEqual(len(captured["rows"]), 32)
        self.assertTrue(all(row["output"].startswith("synthetic_tool_") for row in captured["rows"]))
        self.assertEqual(namespace["receipt"]["stages"]["qloraSmoke"]["label"], "SMOKE_NOT_EVIDENCE")
        self.assertFalse(namespace["receipt"]["stages"]["qloraSmoke"]["adapterSaved"])

    def test_qlora_colab_gate_requires_canonical_lineage_and_human_review(self):
        notebook_path = Path(__file__).with_name("Parent_Atlas_RTXPRO6000_QLoRA_Autoresearch_Colab_v2.ipynb")
        notebook = json.loads(notebook_path.read_text(encoding="utf-8"))
        cells = ["".join(cell.get("source", [])) for cell in notebook["cells"] if cell.get("cell_type") == "code"]
        gate_cell = next(cell for cell in cells if "def data_gate(rows" in cell)
        namespace = {"Counter": Counter, "defaultdict": defaultdict, "re": re}
        exec(gate_cell, namespace)
        rows = [
            {"id": f"ex-{i}", "instruction": "Grade candidate.", "input": f"q-{i}",
             "output": "grade_0_irrelevant" if i % 2 == 0 else "grade_3_exact_evidence",
             "split": "train" if i < 4 else ("val" if i == 4 else "test"), "group": f"g-{i}",
             "reviewer": "reviewer:human", "schema": "atlas.colab-reviewed-example.v1",
             "candidate_packet_key": f"packet-{i:08d}", "source_ref": f"src/{i}.ts",
             "source_revision": f"sha256:{i + 1:064x}", "workspace_revision": f"sha256:{i + 1:064x}",
             "grade": 0 if i % 2 == 0 else 3, "reviewer_kind": "HUMAN"}
            for i in range(6)
        ]
        valid = namespace["data_gate"](rows, min_rows=6, min_per_class=3)
        self.assertEqual(valid["status"], "PASS")
        rows[0].pop("source_revision")
        blocked = namespace["data_gate"](rows, min_rows=6, min_per_class=3)
        self.assertEqual(blocked["status"], "BLOCKED")
        self.assertEqual(blocked["reasons"]["SOURCE_REVISION_MUST_BE_SHA256"], 1)
        rows[0]["source_revision"] = "sha256:" + "f" * 64
        rows[0]["input"] = "hiddenThoughts: private reasoning"
        thought_blocked = namespace["data_gate"](rows, min_rows=6, min_per_class=3)
        self.assertEqual(thought_blocked["status"], "BLOCKED")
        self.assertEqual(thought_blocked["reasons"]["FORBIDDEN_THOUGHT_OR_RUNTIME_STATE"], 1)


if __name__ == "__main__":
    unittest.main()
