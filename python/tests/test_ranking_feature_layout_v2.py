"""CPU-only layout regression tests; no optional CUDA imports."""
import unittest
from pathlib import Path
import re
import numpy as np
from atlas_compute.ranking_alignment_v1 import align_rows
from atlas_compute.ranking_feature_layout_v2 import (
    encode_cpu, validate_semantic_vectors, crosswalk_ranking_feature_row_v1,
    xgboost_feature_fields_from_crosswalk_v1,
    LAYOUT, SOURCE_RANKING_FEATURE_NAMES_V1, SOURCE_RANKING_FEATURE_SCHEMA_V1,
)
from atlas_xgboost_grouped_ranking_v1 import prepare_grouped_ranking_dataset_v1

class FeatureLayoutV2Tests(unittest.TestCase):
    def test_runtime_typescript_feature_order_matches_python_crosswalk_contract(self):
        source = (
            Path(__file__).resolve().parents[2]
            / "sveltekit-frontend"
            / "src"
            / "lib"
            / "server"
            / "retrieval"
            / "ranking-features.ts"
        ).read_text(encoding="utf-8")
        schema_match = re.search(
            r"export const RANKING_FEATURE_ROW_SCHEMA_V1\s*=\s*'([^']+)'",
            source,
        )
        names_match = re.search(
            r"export const RANKING_FEATURE_ROW_NAMES_V1\s*=\s*\[(.*?)\]\s*as const",
            source,
            re.DOTALL,
        )
        self.assertIsNotNone(schema_match)
        self.assertIsNotNone(names_match)
        names = tuple(re.findall(r"'([^']+)'", names_match.group(1)))
        self.assertEqual(schema_match.group(1), SOURCE_RANKING_FEATURE_SCHEMA_V1)
        self.assertEqual(names, SOURCE_RANKING_FEATURE_NAMES_V1)

    def test_mask_kept_and_concatenated_in_known_order(self):
        row=dict(qid="q",packet_key="p",label=1,source_revision="sr",
          workspace_revision="wr",representation_revision="rr",revision_status="PROVEN",
          semantic_similarity=0.75)
        rows=align_rows([row])
        values,mask,scoring=encode_cpu(rows)
        self.assertEqual(values.shape,(1,8))
        self.assertEqual(mask.shape,(1,8))
        self.assertEqual(scoring.shape,(1,16))
        self.assertEqual(scoring[0,2],0.75)
        self.assertEqual(scoring[0,8+2],0.)
        self.assertEqual(scoring[0,8+0],1.)
        self.assertEqual(LAYOUT.semantic_dim,768)

    def test_semantic_vectors_dimension_mismatch(self):
        with self.assertRaisesRegex(ValueError,"SEMANTIC_768"):
            validate_semantic_vectors([[0.]*64],expected_rows=1)

    def test_runtime_row_crosswalk_keeps_unqualified_features_masked_and_omits_labels_identity(self):
        row = {
            "cosine": 0.7, "bm25": 0.8, "topology": 0.5, "authority": 0.4,
            "recency": 0.9, "cache_hit": 0, "hmm_error_risk": 0.1, "rerank_score": 0.6,
            "chunk_id": "fixture-chunk", "source": "postgres_fts", "selected": 1, "reward": 1.0,
        }

        result = crosswalk_ranking_feature_row_v1(
            row,
            source_schema=SOURCE_RANKING_FEATURE_SCHEMA_V1,
        )

        self.assertEqual(result["target_feature_names"], LAYOUT.feature_names)
        self.assertEqual(result["target_values"], (0.0,) * 8)
        self.assertEqual(result["target_missing"], (True,) * 8)
        self.assertEqual(result["candidate_identity_status"], "NOT_INCLUDED")
        self.assertEqual(result["label_status"], "NOT_INCLUDED")
        self.assertFalse(result["training_eligible"])

    def test_runtime_row_crosswalk_maps_only_provenance_qualified_cosine_and_fts(self):
        row = {
            "cosine": 0.7, "bm25": 0.8, "topology": 0.5, "authority": 0.4,
            "recency": 0.9, "cache_hit": 0, "hmm_error_risk": 0.1, "rerank_score": 0.6,
            "chunk_id": "fixture-chunk", "source": "retrieval-hit",
        }
        result = crosswalk_ranking_feature_row_v1(
            row,
            source_schema=SOURCE_RANKING_FEATURE_SCHEMA_V1,
            feature_provenance={
                "cosine": {
                    "score_kind": "semantic_cosine",
                    "model_revision": "fixture-eg2-r1",
                    "representation_revision": "fixture-semantic-768-r1",
                },
                "bm25": {
                    "score_source": "postgres_fts",
                    "executor_revision": "fixture-fts-r1",
                },
                "authority": {"score_source": "unverified-mixed-authority"},
            },
        )

        self.assertEqual(result["mapped_sources"], {"semantic_similarity": "cosine", "fts_score": "bm25"})
        self.assertEqual(result["target_values"][2], 0.7)
        self.assertEqual(result["target_missing"][2], False)
        self.assertEqual(result["target_values"][1], 0.8)
        self.assertEqual(result["target_missing"][1], False)
        self.assertEqual(result["target_missing"][7], True)
        self.assertEqual(result["provenance_status"], "CALLER_SUPPLIED_UNVERIFIED")
        self.assertEqual(result["canonical_admission"], "NOT_PROVEN")

    def test_xgboost_adapter_preserves_v2_order_and_mask_without_owning_labels(self):
        base = {
            "cosine": 0.7, "bm25": 0.8, "topology": 0.0, "authority": 0.0,
            "recency": 0.0, "cache_hit": 0, "hmm_error_risk": 0.0, "rerank_score": 0.0,
        }
        qualified = crosswalk_ranking_feature_row_v1(
            base,
            source_schema=SOURCE_RANKING_FEATURE_SCHEMA_V1,
            feature_provenance={
                "cosine": {
                    "score_kind": "semantic_cosine",
                    "model_revision": "fixture-eg2-r1",
                    "representation_revision": "fixture-semantic-768-r1",
                },
                "bm25": {"score_source": "postgres_fts", "executor_revision": "fixture-fts-r1"},
            },
        )
        unqualified = crosswalk_ranking_feature_row_v1(
            {**base, "cosine": 0.0, "bm25": 0.0},
            source_schema=SOURCE_RANKING_FEATURE_SCHEMA_V1,
            feature_provenance={
                "bm25": {"score_source": "postgres_fts", "executor_revision": "fixture-fts-r1"},
            },
        )
        first = xgboost_feature_fields_from_crosswalk_v1(qualified)
        second = xgboost_feature_fields_from_crosswalk_v1(unqualified)

        self.assertEqual(first["schema"], "atlas.ranking-feature-xgboost-fields.v1")
        self.assertEqual(first["feature_names"], LAYOUT.feature_names)
        self.assertEqual(first["features"]["fts_score"], 0.8)
        self.assertEqual(first["features"]["semantic_similarity"], 0.7)
        self.assertIsNone(second["features"]["semantic_similarity"])
        self.assertEqual(second["features"]["fts_score"], 0.0)
        self.assertEqual(first["identity_status"], "EXTERNAL_OWNER_REQUIRED")
        self.assertEqual(first["label_status"], "EXTERNAL_REVIEW_REQUIRED")
        self.assertFalse(first["training_eligible"])

        # Fixture labels and identities are supplied only by this test to prove
        # the existing grouped builder keeps the explicit feature order/mask.
        rows = [
            {"qid": "fixture-q", "packet_key": "fixture-a", "label": 1.0, **first["features"]},
            {"qid": "fixture-q", "packet_key": "fixture-b", "label": 0.0, **second["features"]},
        ]
        dataset = prepare_grouped_ranking_dataset_v1(rows, first["feature_names"])
        self.assertEqual(dataset.feature_names, LAYOUT.feature_names)
        self.assertTrue(np.isclose(float(dataset.X[0, 1]), 0.8))
        self.assertTrue(np.isclose(float(dataset.X[0, 2]), 0.7))
        self.assertTrue(np.isclose(float(dataset.X[1, 1]), 0.0))
        self.assertTrue(np.isnan(dataset.X[1, 2]))

    def test_xgboost_adapter_rejects_unversioned_and_misaligned_crosswalks(self):
        with self.assertRaisesRegex(ValueError, "CROSSWALK_SCHEMA_INVALID"):
            xgboost_feature_fields_from_crosswalk_v1({"target_values": (0.0,) * 8})

        row = crosswalk_ranking_feature_row_v1(
            {
                "cosine": 0.0, "bm25": 0.0, "topology": 0.0, "authority": 0.0,
                "recency": 0.0, "cache_hit": 0, "hmm_error_risk": 0.0, "rerank_score": 0.0,
            },
            source_schema=SOURCE_RANKING_FEATURE_SCHEMA_V1,
        )
        malformed = {**row, "target_missing": (True,)}
        with self.assertRaisesRegex(ValueError, "CROSSWALK_ROW_WIDTH_INVALID"):
            xgboost_feature_fields_from_crosswalk_v1(malformed)

    def test_runtime_row_crosswalk_rejects_wrong_schema_and_nonfinite_features(self):
        row = {
            "cosine": 0.0, "bm25": 0.0, "topology": 0.0, "authority": 0.0,
            "recency": 0.0, "cache_hit": 0, "hmm_error_risk": 0.0, "rerank_score": 0.0,
        }
        with self.assertRaisesRegex(ValueError, "SOURCE_SCHEMA_UNSUPPORTED"):
            crosswalk_ranking_feature_row_v1(row, source_schema="unknown.v1")
        row["cosine"] = float("nan")
        with self.assertRaisesRegex(ValueError, "FEATURE_RANGE_INVALID:cosine"):
            crosswalk_ranking_feature_row_v1(row, source_schema=SOURCE_RANKING_FEATURE_SCHEMA_V1)

if __name__=="__main__":
    unittest.main()
