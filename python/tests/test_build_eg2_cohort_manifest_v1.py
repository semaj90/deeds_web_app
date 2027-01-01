import tempfile
import unittest
from pathlib import Path

from build_eg2_cohort_manifest_v1 import encode_rows, exclusion_reason, select_cohort, write_cohort
from train_latent_autoencoder import load_cohort_manifest

WS_A = "sha256:" + "a" * 64
WS_B = "sha256:" + "b" * 64


def row(row_id: str, **changes) -> dict:
    return {
        "id": row_id,
        "source_ref": "src/a.ts",
        "source_revision": "sha256:" + "c" * 64,
        "workspace_revision": WS_A,
        "model_revision": "model-1",
        "input_sha256": "d" * 64,
        "input_truncated": False,
        "embedding_content_hash": "h",
        "source_content_hash": "h",
        "has_fp32": True,
        **changes,
    }


class TestEg2CohortManifestBuilder(unittest.TestCase):
    def test_each_rejected_row_has_one_reason(self):
        cases = {
            "NULL_FP32": {"has_fp32": False},
            "INPUT_TRUNCATED_OR_UNKNOWN": {"input_truncated": None},
            "SOURCE_REF_MISSING": {"source_ref": "  "},
            "CONTENT_HASH_STALE_OR_MISSING": {"source_content_hash": "other"},
            "SOURCE_REVISION_UNQUALIFIED": {"source_revision": "0"},
            "WORKSPACE_REVISION_UNQUALIFIED": {"workspace_revision": None},
            "INPUT_SHA256_UNQUALIFIED": {"input_sha256": "xyz"},
            "MODEL_REVISION_MISSING": {"model_revision": " "},
        }
        self.assertIsNone(exclusion_reason(row("1")))
        for reason, changes in cases.items():
            self.assertEqual(exclusion_reason(row("1", **changes)), reason)

    def test_largest_group_is_taken_unless_one_is_named(self):
        rows = [row("2"), row("1"), row("3", workspace_revision=WS_B), row("4", has_fp32=False)]
        chosen, summary = select_cohort(rows)
        self.assertEqual([r["id"] for r in chosen], ["1", "2"])
        self.assertEqual(summary["sourceRows"], 4)
        self.assertEqual(summary["excludedRows"], {"NULL_FP32": 1})
        self.assertEqual(summary["eligibleRows"], 3)
        named, _ = select_cohort(rows, workspace_revision=WS_B)
        self.assertEqual([r["id"] for r in named], ["3"])

    def test_no_eligible_rows_fails(self):
        with self.assertRaisesRegex(ValueError, "EG2_COHORT_NO_ELIGIBLE_ROWS"):
            select_cohort([row("1", has_fp32=False)])

    def test_written_manifest_loads_and_is_not_overwritten(self):
        chosen, summary = select_cohort([row("1"), row("2", input_sha256="e" * 64)])
        body = encode_rows(chosen, {"1": "0" * 64, "2": "1" * 64})
        with tempfile.TemporaryDirectory() as directory:
            manifest = write_cohort(Path(directory), body, summary)
            self.assertEqual(load_cohort_manifest(str(manifest)), {"1": "d" * 64, "2": "e" * 64})
            with self.assertRaises(FileExistsError):
                write_cohort(Path(directory), body, summary)

    def test_missing_vector_digest_fails(self):
        with self.assertRaisesRegex(ValueError, "EG2_COHORT_VECTOR_MISSING"):
            encode_rows([row("1")], {})


if __name__ == "__main__":
    unittest.main()
