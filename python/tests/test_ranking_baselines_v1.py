"""Fixture-only tests for the CPU ranking baseline's shared feature layout."""
from __future__ import annotations

import json
import hashlib
from pathlib import Path
import unittest

from atlas_compute.ranking_alignment_v1 import align_rows
from atlas_compute.ranking_baselines_v1 import (
    EarlyStoppingStateV1,
    build_mlp_checkpoint_receipt_v1,
    checkpoint_state_sha256_v1,
    clip_grad_norm_cpu_v1,
    fit_mlp_cpu_grouped_v1,
    fit_logistic,
    predict_binary_probability_v1,
    query_group_batches_v1,
    to_matrices,
    update_early_stopping_v1,
)
from atlas_compute.ranking_feature_layout_v2 import LAYOUT, SCHEMA, encode_cpu


class RankingBaselineLayoutTests(unittest.TestCase):
    def setUp(self):
        fixture = Path(__file__).parent / "fixtures" / "ranking_dataset_v1.jsonl"
        source_rows = [json.loads(line) for line in fixture.read_text(encoding="utf-8").splitlines() if line.strip()]
        self.rows = align_rows(source_rows)

    def test_baseline_uses_shared_feature_order_and_mask_columns(self):
        values, missing, expected_scoring = encode_cpu(self.rows)
        actual_scoring, labels = to_matrices(self.rows)

        self.assertEqual(actual_scoring.shape, (len(self.rows), LAYOUT.scoring_width))
        self.assertEqual(actual_scoring.shape[1], 2 * len(LAYOUT.feature_names))
        self.assertEqual(actual_scoring.tolist(), expected_scoring.tolist())
        self.assertEqual(actual_scoring[:, len(LAYOUT.feature_names):].tolist(), missing.astype("float32").tolist())
        self.assertEqual(actual_scoring[:, :len(LAYOUT.feature_names)].tolist(), values.tolist())
        self.assertEqual(labels.tolist(), [row.label for row in self.rows])

    def test_empty_training_rows_fail_closed(self):
        with self.assertRaisesRegex(ValueError, "RANK_NO_ROWS"):
            to_matrices(())

    def test_binary_logistic_uses_review_labels_and_returns_probabilities(self):
        from dataclasses import replace

        rows = [replace(row, label=float(index % 2)) for index, row in enumerate(self.rows)]
        model = fit_logistic(rows)
        scores = predict_binary_probability_v1(model, rows)
        self.assertEqual(scores.shape, (len(rows),))
        self.assertTrue(((scores >= 0) & (scores <= 1)).all())
        self.assertGreater(float(scores[1]), float(scores[0]))

    def test_binary_logistic_refuses_continuous_or_single_class_labels(self):
        from dataclasses import replace

        with self.assertRaisesRegex(ValueError, "RANK_LOGISTIC_BINARY_LABELS_REQUIRED"):
            fit_logistic([replace(row, label=0.25) for row in self.rows])
        with self.assertRaisesRegex(ValueError, "RANK_LOGISTIC_BINARY_LABELS_REQUIRED"):
            fit_logistic([replace(row, label=0.0) for row in self.rows])

    def test_layout_checksum_pins_order_dtypes_masks_and_semantic_dimension(self):
        fields = {
            "schema": SCHEMA,
            "feature_names": list(LAYOUT.feature_names),
            "numeric_dtype": LAYOUT.numeric_dtype,
            "missing_dtype": LAYOUT.missing_dtype,
            "scoring_width": LAYOUT.scoring_width,
            "semantic_dim": LAYOUT.semantic_dim,
            "mask_semantics": LAYOUT.mask_semantics,
            "column_order": "features_then_missing_mask",
        }
        canonical = json.dumps(fields, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
        self.assertEqual(LAYOUT.schema_sha256, hashlib.sha256(canonical).hexdigest())

    def test_query_group_batches_are_deterministic_and_never_split_groups(self):
        first = query_group_batches_v1(self.rows, queries_per_batch=1, seed=17, epoch=2)
        second = query_group_batches_v1(self.rows, queries_per_batch=1, seed=17, epoch=2)
        self.assertEqual(first, second)
        self.assertEqual(sorted(index for batch in first for index in batch), list(range(len(self.rows))))
        batch_for_query = {}
        for batch_index, batch in enumerate(first):
            query_ids = {self.rows[index].qid for index in batch}
            self.assertEqual(len(query_ids), 1)
            query_id = next(iter(query_ids))
            self.assertNotIn(query_id, batch_for_query)
            batch_for_query[query_id] = batch_index
        self.assertEqual(set(batch_for_query), {row.qid for row in self.rows})

    def test_early_stopping_state_is_pure_and_patience_bounded(self):
        state = EarlyStoppingStateV1()
        state, improved = update_early_stopping_v1(state, metric=1.0, epoch=0, patience=2)
        self.assertTrue(improved)
        state, improved = update_early_stopping_v1(state, metric=0.8, epoch=1, patience=2)
        self.assertTrue(improved)
        state, improved = update_early_stopping_v1(state, metric=0.81, epoch=2, patience=2)
        self.assertFalse(improved)
        self.assertFalse(state.should_stop)
        state, improved = update_early_stopping_v1(state, metric=0.82, epoch=3, patience=2)
        self.assertFalse(improved)
        self.assertTrue(state.should_stop)
        self.assertEqual(state.best_epoch, 1)

    def test_gradient_clipping_helper_scales_gradients_without_optimizer_step(self):
        import torch

        parameter = torch.nn.Parameter(torch.tensor([0.0, 0.0]))
        parameter.grad = torch.tensor([3.0, 4.0])
        before = parameter.detach().clone()
        original_norm = clip_grad_norm_cpu_v1((parameter,), max_norm=1.0)
        self.assertAlmostEqual(original_norm, 5.0, places=6)
        self.assertAlmostEqual(float(torch.linalg.vector_norm(parameter.grad)), 1.0, places=6)
        torch.testing.assert_close(parameter.detach(), before)

    def test_checkpoint_receipt_is_deterministic_and_not_persisted_or_promoted(self):
        state = {"weight": [[1.0, 2.0], [3.0, 4.0]], "bias": [0.5]}
        digest = checkpoint_state_sha256_v1(state)
        left = build_mlp_checkpoint_receipt_v1(
            state,
            model_revision="fixture-mlp-r1",
            dataset_sha256="a" * 64,
            feature_layout_sha256=LAYOUT.schema_sha256,
            seed=42,
        )
        right = build_mlp_checkpoint_receipt_v1(
            state,
            model_revision="fixture-mlp-r1",
            dataset_sha256="a" * 64,
            feature_layout_sha256=LAYOUT.schema_sha256,
            seed=42,
        )
        changed = build_mlp_checkpoint_receipt_v1(
            {**state, "bias": [0.6]},
            model_revision="fixture-mlp-r1",
            dataset_sha256="a" * 64,
            feature_layout_sha256=LAYOUT.schema_sha256,
            seed=42,
        )
        self.assertEqual(left, right)
        self.assertEqual(left["state_sha256"], digest)
        self.assertNotEqual(left["state_sha256"], changed["state_sha256"])
        self.assertFalse(left["artifact_written"])
        self.assertFalse(left["promotion_authorized"])
        self.assertFalse(left["canonical_authority"])

    def test_grouped_trainer_rejects_query_leakage_before_training(self):
        with self.assertRaisesRegex(ValueError, "RANK_QUERY_GROUP_SPLIT_LEAKAGE"):
            fit_mlp_cpu_grouped_v1(
                self.rows[:2],
                self.rows[:2],
                dataset_sha256="a" * 64,
                model_revision="fixture-mlp-r1",
            )

    def test_grouped_trainer_requires_source_families_before_training(self):
        with self.assertRaisesRegex(ValueError, "RANK_SOURCE_FAMILY_REQUIRED"):
            fit_mlp_cpu_grouped_v1(
                self.rows[:2],
                self.rows[2:4],
                dataset_sha256="a" * 64,
                model_revision="fixture-mlp-r1",
            )


if __name__ == "__main__":
    unittest.main()
