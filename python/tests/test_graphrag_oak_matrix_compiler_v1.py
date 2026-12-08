from __future__ import annotations

import csv
import hashlib
import json
import tempfile
import unittest
from pathlib import Path

import numpy as np

from python.atlas_graph_runtime.graphrag_oak_matrix_compiler_v1 import (
    EG2_QUERY_RECIPE_ID_V1,
    EG2_STORED_REPRESENTATION_ID_V1,
    FEATURE_COLUMNS_V2,
    compile_graphrag_oak_matrix_v1,
    export_xgb_csv_and_grpo_pairs_v1,
)


def candidate(chunk_id: str, source_id: str, suffix: str) -> dict[str, str]:
    return {
        "chunkId": chunk_id,
        "sourceId": source_id,
        "sourceRef": f"docs/{chunk_id}.md",
        "sourceRevision": "sha256:" + suffix * 64,
        "workspaceRevision": "sha256:" + "f" * 64,
        "contentHash": "sha256:" + suffix * 64,
        "sourceFamily": "docs-family",
        "representationId": EG2_STORED_REPRESENTATION_ID_V1,
        "modelRevision": "eg2-trt-rtx-rev1",
        "inputSha256": "sha256:" + "e" * 64,
        "text": f"fixture text {chunk_id}",
    }


def query_identity() -> dict[str, str]:
    return {
        "representationId": EG2_STORED_REPRESENTATION_ID_V1,
        "queryRecipeId": EG2_QUERY_RECIPE_ID_V1,
        "inputMode": "code_retrieval_query",
        "promptRevision": "embeddinggemma.task-prompts.google-v1",
        "modelRevision": "eg2-trt-rtx-rev1",
        "inputSha256": "sha256:" + "d" * 64,
    }


def query_embedding_receipt(identity: dict[str, str], vector: np.ndarray) -> dict[str, object]:
    vector_bytes = np.asarray(vector, dtype="<f4").reshape(-1).tobytes(order="C")
    return {
        "schema": "atlas.eg2-query-embedding-receipt.v1",
        "status": "VERIFIED",
        "representationId": EG2_STORED_REPRESENTATION_ID_V1,
        "modelRevision": identity["modelRevision"],
        "queryRecipeId": identity["queryRecipeId"],
        "inputMode": identity["inputMode"],
        "promptRevision": identity["promptRevision"],
        "inputSha256": identity["inputSha256"],
        "vectorDimension": 768,
        "vectorSha256": "sha256:" + hashlib.sha256(vector_bytes).hexdigest(),
        "backendId": "fixture-eg2-query-encoder",
    }


class GraphRagOakMatrixCompilerTests(unittest.TestCase):
    def compile(self, chunks: list[dict[str, str]], vectors: np.ndarray):
        graph_revision = "sha256:" + "c" * 64
        rels = [{
            "subjectId": chunks[0]["sourceRef"],
            "objectId": chunks[-1]["sourceRef"],
            "predicate": "DOCUMENTED_BY",
            "sourceRef": chunks[0]["sourceRef"],
            "sourceRevision": chunks[0]["sourceRevision"],
            "evidenceRef": chunks[0]["sourceRef"] + "#bytes=0-20",
            "graphRevision": graph_revision,
            "admissionState": "GRAPH_ADMITTED",
            "canonicalAuthority": True,
        }] if len(chunks) > 1 else []
        query_vector = np.eye(768, dtype=np.float32)[0]
        identity = query_identity()
        return compile_graphrag_oak_matrix_v1(
            chunks=chunks,
            relations=rels,
            oak_concepts_by_ref={chunks[0]["sourceRef"]: ["concept:a"]},
            embeddings=vectors,
            query_embedding=query_vector,
            graph_revision=graph_revision,
            model_revision="eg2-trt-rtx-rev1",
            query_identity=identity,
            query_embedding_receipt=query_embedding_receipt(identity, query_vector),
        )

    def test_compiles_768d_eg2_feature_matrix_with_explicit_cosine_mask(self) -> None:
        chunks = [candidate("c1", "11111111-1111-4111-8111-111111111111", "a"), candidate("c2", "22222222-2222-4222-8222-222222222222", "b")]
        vectors = np.zeros((2, 768), dtype=np.float32)
        vectors[0, 0] = 1.0
        vectors[1, 1] = 1.0
        res = self.compile(chunks, vectors)
        self.assertEqual(res["schema"], "atlas.graphrag-oak-matrix-eg2.v2")
        self.assertEqual(res["matrixShape"], [2, 6])
        self.assertEqual(res["featureColumns"], list(FEATURE_COLUMNS_V2))
        self.assertAlmostEqual(res["xgbAndRlRows"][0]["features"][0], 1.0, places=5)
        self.assertEqual(res["xgbAndRlRows"][0]["features"][1], 1.0)
        self.assertFalse(res["trainingEligible"])
        self.assertFalse(res["canonicalAuthority"])
        self.assertFalse(res["writesPerformed"])

        with tempfile.TemporaryDirectory() as tmp:
            csv_path = Path(tmp) / "features.csv"
            receipt_path = Path(tmp) / "diagnostic.json"
            export = export_xgb_csv_and_grpo_pairs_v1(
                rows=res["xgbAndRlRows"], csv_path=csv_path, grpo_path=receipt_path,
                query_identity=query_identity(), model_revision="eg2-trt-rtx-rev1",
                graph_revision="sha256:" + "c" * 64,
                query_embedding_receipt=query_embedding_receipt(query_identity(), np.eye(768, dtype=np.float32)[0]),
            )
            with csv_path.open(encoding="utf-8", newline="") as f:
                reader = csv.DictReader(f)
                rows = list(reader)
                self.assertIn("eg2_cosine_similarity", reader.fieldnames)
                self.assertIn("eg2_cosine_available", reader.fieldnames)
                self.assertNotIn("observable_reward", reader.fieldnames)
                self.assertNotIn("relevance_label", reader.fieldnames)
            self.assertEqual(len(rows), 2)
            manifest = json.loads(Path(export["manifestPath"]).read_text(encoding="utf-8"))
            self.assertFalse(manifest["trainingEligible"])
            self.assertIsNone(manifest["labelSource"])

    def test_missing_vector_is_nan_with_zero_mask_not_imputed(self) -> None:
        chunks = [candidate("c1", "11111111-1111-4111-8111-111111111111", "a")]
        chunks[0]["embeddingAvailable"] = False
        chunks[0]["inputSha256"] = None
        vectors = np.full((1, 768), np.nan, dtype=np.float32)
        res = self.compile(chunks, vectors)
        self.assertIsNone(res["xgbAndRlRows"][0]["features"][0])
        self.assertEqual(res["xgbAndRlRows"][0]["features"][1], 0.0)

    def test_rejects_wrong_representation_or_incomplete_lineage(self) -> None:
        chunks = [candidate("c1", "11111111-1111-4111-8111-111111111111", "a")]
        vectors = np.eye(768, dtype=np.float32)[:1]
        chunks[0]["representationId"] = "semantic_768"
        with self.assertRaisesRegex(ValueError, "EG2_CANDIDATE_REPRESENTATION_MISMATCH"):
            self.compile(chunks, vectors)
        chunks[0] = candidate("c1", "11111111-1111-4111-8111-111111111111", "a")
        chunks[0]["workspaceRevision"] = ""
        with self.assertRaisesRegex(ValueError, "EG2_CANDIDATE_SOURCE_LINEAGE_REQUIRED"):
            self.compile(chunks, vectors)

    def test_rejects_unqualified_query_recipe(self) -> None:
        chunk = candidate("c1", "11111111-1111-4111-8111-111111111111", "a")
        identity = query_identity()
        identity["queryRecipeId"] = "legacy-semantic-768"
        with self.assertRaisesRegex(ValueError, "QUERY_EG2_RECIPE_UNQUALIFIED"):
            compile_graphrag_oak_matrix_v1(
                chunks=[chunk], relations=[], oak_concepts_by_ref={},
                embeddings=np.eye(768, dtype=np.float32)[:1],
                query_embedding=np.eye(768, dtype=np.float32)[0],
                graph_revision="sha256:" + "c" * 64,
                model_revision="eg2-trt-rtx-rev1", query_identity=identity,
                query_embedding_receipt=query_embedding_receipt(identity, np.eye(768, dtype=np.float32)[0]),
            )

    def test_pending_or_mismatched_relations_never_enter_graph_features(self) -> None:
        chunks = [candidate("c1", "11111111-1111-4111-8111-111111111111", "a")]
        base = {
            "subjectId": "docs/c1.md", "objectId": "docs/c2.md", "predicate": "DOCUMENTED_BY",
            "sourceRef": "docs/c1.md", "sourceRevision": "sha256:" + "a" * 64,
            "evidenceRef": "docs/c1.md#bytes=0-20", "graphRevision": "sha256:" + "c" * 64,
            "canonicalAuthority": True,
        }
        vectors = np.eye(768, dtype=np.float32)[:1]
        with self.assertRaisesRegex(ValueError, "RELATION_NOT_GRAPH_ADMITTED"):
            compile_graphrag_oak_matrix_v1(
                chunks=chunks, relations=[{**base, "admissionState": "PENDING"}],
                oak_concepts_by_ref={}, embeddings=vectors, query_embedding=vectors[0],
                graph_revision="sha256:" + "c" * 64, model_revision="eg2-trt-rtx-rev1",
                query_identity=query_identity(),
                query_embedding_receipt=query_embedding_receipt(query_identity(), vectors[0]),
            )

    def test_query_embedding_receipt_must_bind_vector_digest(self) -> None:
        chunks = [candidate("c1", "11111111-1111-4111-8111-111111111111", "a")]
        query_vector = np.eye(768, dtype=np.float32)[0]
        identity = query_identity()
        receipt = query_embedding_receipt(identity, query_vector)
        receipt["vectorSha256"] = "sha256:" + "0" * 64
        with self.assertRaisesRegex(ValueError, "QUERY_EG2_EMBEDDING_RECEIPT_VECTOR_DIGEST_MISMATCH"):
            compile_graphrag_oak_matrix_v1(
                chunks=chunks, relations=[], oak_concepts_by_ref={},
                embeddings=np.eye(768, dtype=np.float32)[:1], query_embedding=query_vector,
                graph_revision="sha256:" + "c" * 64, model_revision="eg2-trt-rtx-rev1",
                query_identity=identity, query_embedding_receipt=receipt,
            )


if __name__ == "__main__":
    unittest.main()
