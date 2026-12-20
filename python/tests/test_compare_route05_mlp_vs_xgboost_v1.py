from __future__ import annotations

import importlib.util
import unittest
from pathlib import Path

import numpy as np

REPO_ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location(
    "cmp_route05", REPO_ROOT / "scripts" / "atlas" / "compare-route05-mlp-vs-xgboost-v1.py"
)
MOD = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MOD)


class Route05MlpVsXgboostTests(unittest.TestCase):
    def test_grouped_ndcg_matches_canonical_gain_and_tie_policy(self) -> None:
        from python.atlas_graph_runtime.tree_node_ppr_hmm_multihead_ranker_v1 import evaluate_grouped_ranking_metrics_v1

        truth = np.array([3, 1, 0, 2], dtype=np.float32)
        scores = np.array([1, 1, 0, 1], dtype=np.float32)
        groups = ["a", "a", "a", "b"]
        expected = evaluate_grouped_ranking_metrics_v1(groups, truth, scores, k=3)
        self.assertAlmostEqual(MOD.grouped_ndcg_at_k_v1(truth, scores, groups, k=3), expected["ndcgAtK"], places=6)

    def test_grouped_ndcg_is_invariant_to_query_score_offsets(self) -> None:
        truth = np.array([2, 0, 1, 0], dtype=np.float32)
        scores = np.array([2, 0, 1, 0], dtype=np.float32)
        groups = ["a", "a", "b", "b"]
        shifted = scores + np.array([0, 0, 100, 100])
        self.assertEqual(MOD.grouped_ndcg_at_k_v1(truth, scores, groups), 1.0)
        self.assertEqual(MOD.grouped_ndcg_at_k_v1(truth, shifted, groups), 1.0)
        self.assertLess(MOD._ndcg_at_k(truth, shifted), 1.0)

    def test_grouped_ndcg_rejects_invalid_evidence_and_handles_zero_gain(self) -> None:
        with self.assertRaisesRegex(ValueError, "NDCG_QUERY_GROUPS_INVALID"):
            MOD.grouped_ndcg_at_k_v1(np.array([1, 0]), np.array([1, 0]), ["a"])
        with self.assertRaisesRegex(ValueError, "NDCG_INPUT_INVALID"):
            MOD.grouped_ndcg_at_k_v1(np.array([1, 0]), np.array([np.nan, 0]), ["a", "a"])
        self.assertEqual(MOD.grouped_ndcg_at_k_v1(np.array([0, 0]), np.array([1, 0]), ["a", "a"]), 0.0)

    def test_compares_mlp_and_xgboost_on_identical_frozen_split(self) -> None:
        rng = np.random.default_rng(7)
        x = rng.uniform(0.0, 1.0, size=(20, 5)).astype(np.float32)
        y = (0.55 * x[:, 0] + 0.25 * x[:, 1] + 0.20 * x[:, 2]).astype(np.float32)

        res1 = MOD.run_frozen_mlp_vs_xgboost_v1(x, y, seed=42, epochs=40)
        res2 = MOD.run_frozen_mlp_vs_xgboost_v1(x, y, seed=42, epochs=40)
        self.assertEqual(res1["frozenTensorChecksum"], res2["frozenTensorChecksum"])
        self.assertTrue(res1["identicalFrozenSplit"])
        self.assertFalse(res1["canonicalAuthority"])
        self.assertFalse(res1["writesPerformed"])
        self.assertEqual(res1["pytorchMlp"]["evalMse"], res2["pytorchMlp"]["evalMse"])
        self.assertEqual(res1["xgboost"]["evalMse"], res2["xgboost"]["evalMse"])

    def test_grouped_split_holds_out_query_groups_and_checks_source_families(self) -> None:
        rng = np.random.default_rng(8)
        x = rng.uniform(0.0, 1.0, size=(24, 6)).astype(np.float32)
        x[0, 0] = np.nan  # Missing cosine stays masked; model imputation is train-only.
        y = rng.uniform(0.0, 4.0, size=24).astype(np.float32)
        groups = [f"q{idx // 6}" for idx in range(24)]
        families = [f"family-{idx // 6}" for idx in range(24)]
        result = MOD.run_frozen_mlp_vs_xgboost_v1(
            x, y, seed=7, epochs=3, query_groups=groups, source_families=families,
        )
        self.assertEqual(result["split"]["mode"], "source_family_component_holdout")
        self.assertEqual(result["xgboost"]["objective"], "rank:ndcg")
        self.assertTrue(set(result["split"]["trainGroups"]).isdisjoint(result["split"]["evalGroups"]))
        self.assertEqual(result["missingFeatureHandling"], "TRAIN_ONLY_MEDIAN_WITH_EXPLICIT_AVAILABILITY_MASK")

        leaked_families = list(families)
        leaked_families[-1] = leaked_families[0]
        train, heldout, _ = MOD.qualified_split_indices_v1(groups, leaked_families, len(groups), 7)
        self.assertTrue({leaked_families[i] for i in train}.isdisjoint({leaked_families[i] for i in heldout}))
        with self.assertRaisesRegex(ValueError, "SOURCE_FAMILY_COMPONENTS_INSUFFICIENT"):
            MOD.run_frozen_mlp_vs_xgboost_v1(
                x, y, seed=7, epochs=3, query_groups=groups, source_families=["one-family"] * len(groups),
            )

    def test_source_family_transitive_split_is_order_independent(self) -> None:
        groups = ["a", "a", "b", "b", "c", "c", "d", "d", "e", "e", "f", "f"]
        families = ["x", "y", "y", "z", "z", "w", "d", "d", "e", "e", "f", "f"]
        train, heldout, receipt = MOD.qualified_split_indices_v1(groups, families, len(groups), 19)
        train_groups = {groups[i] for i in train}
        self.assertTrue({"a", "b", "c"} <= train_groups or {"a", "b", "c"}.isdisjoint(train_groups))
        _, _, reversed_receipt = MOD.qualified_split_indices_v1(groups[::-1], families[::-1], len(groups), 19)
        self.assertEqual(receipt, reversed_receipt)
        self.assertTrue({families[i] for i in train}.isdisjoint({families[i] for i in heldout}))
        with self.assertRaisesRegex(ValueError, "SOURCE_FAMILY_IDS_REQUIRED"):
            MOD.qualified_split_indices_v1(groups, families[:-1], len(groups))


if __name__ == "__main__":
    unittest.main()
