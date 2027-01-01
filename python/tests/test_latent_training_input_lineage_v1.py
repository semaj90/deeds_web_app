from __future__ import annotations

import gzip
import json
import sys
import tempfile
import unittest
from hashlib import sha256
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from train_latent_autoencoder import (  # noqa: E402
    TARGET_EG2_REPRESENTATION_ID,
    build_input_row_digest_ledger,
    build_eg2_checkpoint_metadata,
    classify_ae_fp32_column,
    classify_ae_database_profile,
    load_cohort_manifest,
    mrl_prefix_baselines,
    collect_eg2_rows,
    encode_in_batches,
    iter_training_batches,
    parse_vector_text_chunk,
    semantic_matrix_checksum,
)


class FakeCursor:
    def __init__(self, rows):
        self.rows = list(rows)
        self.requested = []

    def fetchmany(self, size):
        self.requested.append(size)
        head, self.rows = self.rows[:size], self.rows[size:]
        return head


def eg2_row(n, **overrides):
    row = {
        "id": f"chunk-{n}", "source_ref": f"src/{n}.ts", "source_revision": "sha256:" + "a" * 64,
        "workspace_revision": "sha256:" + "b" * 64, "representation_id": TARGET_EG2_REPRESENTATION_ID,
        "model_revision": "m", "input_sha256": "c" * 64, "input_truncated": False,
        "embedding_content_hash": "h", "source_content_hash": "h",
        "embedding": "[" + ",".join([str(n)] * 768) + "]",
    }
    row.update(overrides)
    return row


class TestChunkedLoadingHelpers(unittest.TestCase):
    def test_collect_reads_in_chunks_and_keeps_row_order(self) -> None:
        cursor = FakeCursor([eg2_row(n) for n in range(5)])
        columns, vectors = collect_eg2_rows(cursor, chunk_rows=2)
        self.assertEqual(cursor.requested, [2, 2, 2, 2])
        self.assertEqual(columns["id"], [f"chunk-{n}" for n in range(5)])
        self.assertEqual(vectors.shape, (5, 768))
        self.assertEqual(vectors.dtype, np.float32)
        self.assertEqual(vectors[:, 0].tolist(), [0, 1, 2, 3, 4])
        self.assertTrue(vectors.flags.writeable)
        self.assertEqual(semantic_matrix_checksum(vectors), sha256(vectors.tobytes()).hexdigest())

    def test_collect_returns_an_empty_matrix_for_no_rows(self) -> None:
        columns, vectors = collect_eg2_rows(FakeCursor([]))
        self.assertEqual(columns["id"], [])
        self.assertEqual(vectors.shape, (0, 768))

    def test_collect_fails_closed_on_a_bad_row_in_a_later_chunk(self) -> None:
        cases = {
            "EG2_INPUT_TRUNCATION_UNQUALIFIED": {"input_truncated": True},
            "EG2_SOURCE_BINDING_STALE_OR_MISSING": {"source_content_hash": "other"},
            "EG2_FP32_NULL_VALUE": {"embedding": None},
        }
        for code, override in cases.items():
            with self.subTest(code), self.assertRaisesRegex(ValueError, code):
                collect_eg2_rows(FakeCursor([eg2_row(0), eg2_row(1, **override)]), chunk_rows=1)
        with self.assertRaisesRegex(ValueError, "EG2_COHORT_INPUT_DIGEST_DRIFT"):
            collect_eg2_rows(FakeCursor([eg2_row(0)]), {"chunk-0": "d" * 64})

    def test_parse_rejects_wrong_width_and_non_finite(self) -> None:
        with self.assertRaisesRegex(ValueError, "got width 2"):
            parse_vector_text_chunk(["[1,2]"])
        with self.assertRaisesRegex(ValueError, "non-finite"):
            parse_vector_text_chunk(["[" + ",".join(["nan"] * 768) + "]"])

    def test_batches_cover_every_selected_row_once_and_repeat_by_seed(self) -> None:
        import torch

        matrix = np.arange(20, dtype=np.float32).reshape(10, 2)
        indices = np.array([1, 3, 4, 6, 8, 9])

        def run(seed):
            generator = torch.Generator().manual_seed(seed)
            return [b[:, 0].tolist() for b in iter_training_batches(matrix, indices, 4, generator, "cpu")]

        self.assertEqual([len(b) for b in run(1)], [4, 2])
        self.assertEqual(sorted(v for b in run(1) for v in b), (indices * 2.0).tolist())
        self.assertEqual(run(1), run(1))
        one_left_over = list(iter_training_batches(matrix, indices[:5], 4, torch.Generator(), "cpu"))
        self.assertEqual([len(b) for b in one_left_over], [4])

    def test_encode_in_batches_matches_a_single_pass(self) -> None:
        import torch

        matrix = np.arange(20, dtype=np.float32).reshape(10, 2)
        indices = np.array([0, 2, 5, 7, 9])

        def model(batch):
            return {"latent": batch * 2, "decoded": batch + 1, "input": batch}

        outputs = encode_in_batches(model, matrix, indices, 2, torch.device("cpu"))
        self.assertEqual(sorted(outputs), ["decoded", "latent"])
        np.testing.assert_array_equal(outputs["latent"], matrix[indices] * 2)
        np.testing.assert_array_equal(outputs["decoded"], matrix[indices] + 1)
        with self.assertRaisesRegex(ValueError, "ENCODE_EMPTY_SELECTION"):
            encode_in_batches(model, matrix, indices[:0], 2, torch.device("cpu"))


class TestLatentTrainingInputLineageV1(unittest.TestCase):
    def test_checkpoint_binds_input_without_claiming_storage_precision(self) -> None:
        digest = "a" * 64
        metadata = build_eg2_checkpoint_metadata("architecture-v1", "model-v1", "sha256:" + digest,
                                                  "sha256:" + digest, digest, digest)
        self.assertEqual(metadata["representation_id"], TARGET_EG2_REPRESENTATION_ID)
        self.assertEqual(metadata["training_tensor_dtype"], "float32")
        self.assertEqual(metadata["input_storage_column"], "codebase_chunk_eg2_embeddings.embedding_fp32")
        self.assertEqual(metadata["input_storage_type"], "vector(768)")
        self.assertEqual(metadata["input_storage_dtype"], "float32")
        self.assertEqual(metadata["source_precision_status"], "NOT_PROVEN_ORIGINAL_MODEL_OUTPUT_PRECISION")
        with self.assertRaisesRegex(ValueError, "CHECKPOINT_INPUT_DIGEST_INVALID"):
            build_eg2_checkpoint_metadata("architecture-v1", "model-v1", "sha256:" + digest,
                                           "sha256:" + digest, "bad", digest)

    def setUp(self) -> None:
        self.ids = ["chunk-a"]
        self.source_refs = ["repo-a/src/a.ts"]
        self.source_revisions = [f"sha256:{'a' * 64}"]
        self.workspace_revisions = [f"sha256:{'b' * 64}"]
        self.representation_ids = [TARGET_EG2_REPRESENTATION_ID]
        self.model_revisions = ["eg2-model-revision-a"]
        self.input_sha256s = ["c" * 64]
        self.embeddings = np.ones((1, 768), dtype=np.float32)

    def build(self, **overrides):
        fields = {
            "ids": self.ids,
            "source_refs": self.source_refs,
            "source_revisions": self.source_revisions,
            "workspace_revisions": self.workspace_revisions,
            "representation_ids": self.representation_ids,
            "model_revisions": self.model_revisions,
            "input_sha256s": self.input_sha256s,
            "embeddings": self.embeddings,
        }
        fields.update(overrides)
        return build_input_row_digest_ledger(**fields)

    def test_ledger_binds_eg2_recipe_and_input_digest(self) -> None:
        payload, checksum, workspace = self.build()
        self.assertEqual(len(checksum), 64)
        self.assertEqual(workspace, self.workspace_revisions[0])
        self.assertIn(TARGET_EG2_REPRESENTATION_ID, payload.decode())
        self.assertIn(self.model_revisions[0], payload.decode())
        self.assertIn(self.input_sha256s[0], payload.decode())
        row = json.loads(payload.decode().splitlines()[0])
        self.assertEqual(row["schema"], "atlas.latent-training-input-row.v2")
        self.assertEqual(row["inputStorageColumn"], "codebase_chunk_eg2_embeddings.embedding_fp32")
        self.assertEqual(row["inputStorageType"], "vector(768)")
        self.assertEqual(row["inputStorageDtype"], "float32")
        self.assertIsNone(row["sourceModelExecutionDtype"])
        self.assertEqual(row["sourcePrecisionStatus"], "NOT_RECORDED")
        self.assertEqual(row["trainingTensorDtype"], "float32")

    def test_ledger_rejects_half_precision_values_before_float32_cast(self) -> None:
        with self.assertRaisesRegex(ValueError, "STORAGE_PRECISION_MISMATCH"):
            self.build(embeddings=self.embeddings.astype(np.float16))

    def test_ledger_rejects_halfvec_storage_claim_even_with_float32_tensor(self) -> None:
        with self.assertRaisesRegex(ValueError, "PRECISION_CONTRACT_MISMATCH"):
            self.build(input_storage_type="halfvec(768)")

    def test_rejects_legacy_or_other_representation(self) -> None:
        with self.assertRaisesRegex(ValueError, "EG2_REPRESENTATION_MISMATCH"):
            self.build(representation_ids=["embeddinggemma_300m_768_native_v1"])

    def test_rejects_missing_or_mixed_model_revisions(self) -> None:
        with self.assertRaisesRegex(ValueError, "MODEL_REVISION_MISSING_OR_MIXED"):
            self.build(model_revisions=[""])
        with self.assertRaisesRegex(ValueError, "MODEL_REVISION_MISSING_OR_MIXED"):
            self.build(
                ids=["chunk-a", "chunk-b"],
                source_refs=["repo-a/src/a.ts", "repo-a/src/b.ts"],
                source_revisions=[f"sha256:{'a' * 64}"] * 2,
                workspace_revisions=[f"sha256:{'b' * 64}"] * 2,
                representation_ids=[TARGET_EG2_REPRESENTATION_ID] * 2,
                model_revisions=["model-a", "model-b"],
                input_sha256s=["c" * 64, "d" * 64],
                embeddings=np.ones((2, 768), dtype=np.float32),
            )

    def test_rejects_unqualified_worker_input_digest(self) -> None:
        with self.assertRaisesRegex(ValueError, "INPUT_SHA256_UNQUALIFIED"):
            self.build(input_sha256s=[None])

    def test_fp32_column_readiness_rejects_missing_wrong_type_and_dimensions(self) -> None:
        self.assertEqual(classify_ae_fp32_column(None)[0], "BLOCKED_CANONICAL_FP32_COLUMN_MISSING")
        self.assertEqual(classify_ae_fp32_column({"format_type": "halfvec(768)"})[0], "BLOCKED_FP32_COLUMN_WRONG_TYPE")
        self.assertEqual(classify_ae_fp32_column({"format_type": "vector(512)"})[0], "BLOCKED_FP32_COLUMN_WRONG_DIMENSIONS")
        self.assertEqual(
            classify_ae_fp32_column({"format_type": "vector(768)", "generation_expression": "embedding::vector(768)"})[0],
            "BLOCKED_FP32_DERIVED_FROM_HALFVEC",
        )
        self.assertEqual(classify_ae_fp32_column({"format_type": "vector(768)"})[0], "READY_FP32_COLUMN_SHAPE")

    def test_database_profile_is_explicit_and_isolated(self) -> None:
        self.assertEqual(classify_ae_database_profile("legal_ai_db")[0], "READY_DATABASE_PROFILE")
        self.assertEqual(classify_ae_database_profile("workstation")[0], "BLOCKED_WRONG_DATABASE_PROFILE")

    def test_ledger_rejects_wrong_dimensions_and_stale_source_revisions(self) -> None:
        with self.assertRaisesRegex(ValueError, "INPUT_ROW_LEDGER_MATRIX_INVALID"):
            self.build(embeddings=np.ones((1, 512), dtype=np.float32))
        with self.assertRaisesRegex(ValueError, "SOURCE_REVISION_UNQUALIFIED"):
            self.build(source_revisions=["stale"])

    def test_ledger_rejects_null_and_nonfinite_embedding_values(self) -> None:
        with self.assertRaisesRegex(ValueError, "INPUT_ROW_LEDGER_MATRIX_INVALID"):
            self.build(embeddings=np.full((1, 768), np.nan, dtype=np.float32))

    def write_manifest(self, directory: str, **overrides) -> str:
        body = (json.dumps(["id-a", "a.ts", "sha256:" + "a" * 64, "b" * 64, "c" * 64]) + "\n").encode()
        rows = Path(directory) / "cohort.rows.ndjson.gz"
        rows.write_bytes(gzip.compress(body))
        manifest = {
            "schema": "atlas.eg2-cohort-manifest.v1",
            "representationId": TARGET_EG2_REPRESENTATION_ID,
            "rowsFile": rows.name,
            "rowsSha256": "sha256:" + sha256(body).hexdigest(),
            "cohortRows": 1,
            **overrides,
        }
        path = Path(directory) / "cohort.json"
        path.write_text(json.dumps(manifest), encoding="utf-8")
        return str(path)

    def test_cohort_manifest_maps_id_to_input_digest(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            self.assertEqual(load_cohort_manifest(self.write_manifest(directory)), {"id-a": "b" * 64})

    def test_cohort_manifest_fails_closed(self) -> None:
        cases = [
            ({"rowsSha256": "sha256:" + "0" * 64}, "EG2_COHORT_MANIFEST_DIGEST_MISMATCH"),
            ({"cohortRows": 2}, "EG2_COHORT_MANIFEST_ROW_COUNT_MISMATCH"),
            ({"representationId": "other"}, "EG2_COHORT_MANIFEST_REPRESENTATION_MISMATCH"),
            ({"schema": "other"}, "EG2_COHORT_MANIFEST_SCHEMA_MISMATCH"),
        ]
        for overrides, reason in cases:
            with self.subTest(reason=reason), tempfile.TemporaryDirectory() as directory:
                with self.assertRaisesRegex(ValueError, reason):
                    load_cohort_manifest(self.write_manifest(directory, **overrides))

    def test_mrl_baselines_are_exact_when_all_signal_is_in_the_prefix(self) -> None:
        matrix = np.zeros((40, 768), dtype=np.float32)
        matrix[:, :64] = np.random.default_rng(7).normal(size=(40, 64))
        self.assertEqual(
            mrl_prefix_baselines(matrix, k=5),
            {"mrl_knn_recall_256": 1.0, "mrl_knn_recall_128": 1.0, "mrl_knn_recall_64": 1.0},
        )

    def test_mrl_baselines_reject_a_zero_norm_prefix(self) -> None:
        matrix = np.zeros((12, 768), dtype=np.float32)
        matrix[:, 700] = 1.0
        with self.assertRaisesRegex(ValueError, "PREFIX_HAS_ZERO_NORM"):
            mrl_prefix_baselines(matrix, k=5)


if __name__ == "__main__":
    unittest.main()
