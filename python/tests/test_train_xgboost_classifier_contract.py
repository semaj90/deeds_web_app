"""Fail-closed input contract for the legacy retrieval-lane classifier CLI."""

import importlib.util
from pathlib import Path
import unittest

import numpy as np
import pandas as pd


SCRIPT = Path(__file__).resolve().parents[2] / "scripts" / "atlas" / "train-xgboost-classifier.py"
SPEC = importlib.util.spec_from_file_location("atlas_train_xgboost_classifier", SCRIPT)
assert SPEC is not None and SPEC.loader is not None
TRAINER = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(TRAINER)


def make_frame() -> pd.DataFrame:
    values = {name: [0.0, 1.0] for name in TRAINER.FEATURE_COLUMNS}
    values[TRAINER.LABEL_COLUMN] = ["postgres_fts", "qdrant_dense"]
    return pd.DataFrame(values)


class TrainXgboostClassifierContractTests(unittest.TestCase):
    def test_complete_features_and_reviewed_labels_are_preserved(self):
        frame = make_frame()
        features, labels = TRAINER.prepare_training_frame(frame)
        self.assertEqual(features.shape, (2, len(TRAINER.FEATURE_COLUMNS)))
        self.assertEqual(labels.tolist(), ["postgres_fts", "qdrant_dense"])
        self.assertEqual(features.iloc[0].tolist(), [0.0] * len(TRAINER.FEATURE_COLUMNS))

    def test_missing_feature_is_rejected_instead_of_zero_filled(self):
        frame = make_frame()
        frame.loc[1, TRAINER.FEATURE_COLUMNS[0]] = np.nan
        with self.assertRaisesRegex(ValueError, "XGB_CLASSIFIER_FEATURE_MISSING"):
            TRAINER.prepare_training_frame(frame)

    def test_nonfinite_feature_is_rejected(self):
        frame = make_frame()
        frame.loc[1, TRAINER.FEATURE_COLUMNS[0]] = np.inf
        with self.assertRaisesRegex(ValueError, "XGB_CLASSIFIER_FEATURE_NONFINITE"):
            TRAINER.prepare_training_frame(frame)

    def test_missing_or_blank_review_label_is_rejected(self):
        for value in (None, "   "):
            frame = make_frame()
            frame.loc[1, TRAINER.LABEL_COLUMN] = value
            with self.subTest(value=value), self.assertRaisesRegex(ValueError, "XGB_CLASSIFIER_LABEL_MISSING"):
                TRAINER.prepare_training_frame(frame)

    def test_missing_feature_column_is_rejected(self):
        frame = make_frame().drop(columns=[TRAINER.FEATURE_COLUMNS[0]])
        with self.assertRaisesRegex(ValueError, "XGB_CLASSIFIER_COLUMNS_MISSING"):
            TRAINER.prepare_training_frame(frame)


if __name__ == "__main__":
    unittest.main()
