import ast
import importlib.util
import os
import subprocess
import sys
import unittest
from unittest.mock import patch
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SIDECAR_PATH = ROOT / 'scripts' / 'atlas' / 'serve-xgboost-reranker.py'
SIDECAR_SPEC = importlib.util.spec_from_file_location('serve_xgboost_reranker', SIDECAR_PATH)
if SIDECAR_SPEC is None or SIDECAR_SPEC.loader is None:
    raise ImportError(f'Cannot load sidecar module: {SIDECAR_PATH}')
serve_xgboost_reranker = importlib.util.module_from_spec(SIDECAR_SPEC)
SIDECAR_SPEC.loader.exec_module(serve_xgboost_reranker)
TRAINING_PATH = ROOT / 'scripts' / 'atlas' / 'train-xgboost-reranker.py'
TRAINING_SPEC = importlib.util.spec_from_file_location('train_xgboost_reranker', TRAINING_PATH)
if TRAINING_SPEC is None or TRAINING_SPEC.loader is None:
    raise ImportError(f'Cannot load trainer module: {TRAINING_PATH}')
train_xgboost_reranker = importlib.util.module_from_spec(TRAINING_SPEC)
TRAINING_SPEC.loader.exec_module(train_xgboost_reranker)


def read_feature_columns(path: Path) -> list[str]:
    module = ast.parse(path.read_text(encoding='utf-8'))
    for node in module.body:
        if isinstance(node, ast.Assign) and any(
            isinstance(target, ast.Name) and target.id == 'FEATURE_COLS'
            for target in node.targets
        ):
            return ast.literal_eval(node.value)
    raise AssertionError(f'FEATURE_COLS missing from {path}')


class XgboostRerankerSidecarSchemaTests(unittest.TestCase):
    def test_score_semantics_distinguish_binary_probabilities_from_regression(self):
        self.assertEqual(serve_xgboost_reranker.score_semantics_for_objective('binary:logistic'), 'BINARY_PROBABILITY_UNCALIBRATED')
        self.assertEqual(serve_xgboost_reranker.score_semantics_for_objective('reg:squarederror'), 'REGRESSION_SCORE')
        self.assertEqual(serve_xgboost_reranker.score_semantics_for_objective('rank:pairwise'), 'RANKING_SCORE')
        self.assertEqual(serve_xgboost_reranker.score_semantics_for_objective('binary:logitraw'), 'BINARY_MARGIN')

    def test_binary_xgboost_requires_binary_labels_with_both_classes(self):
        validate = train_xgboost_reranker.validate_objective_labels
        validate([0.0, 1.0], 'binary:logistic', 'train')
        with self.assertRaisesRegex(ValueError, 'XGB_BINARY_LABELS_REQUIRED:train'):
            validate([0.0, 0.25, 1.0], 'binary:logistic', 'train')
        with self.assertRaisesRegex(ValueError, 'XGB_BINARY_BOTH_CLASSES_REQUIRED:validation'):
            validate([1.0, 1.0], 'binary:logistic', 'validation')

    def test_binary_metrics_are_separate_from_ranking_metrics(self):
        metrics = train_xgboost_reranker.binary_relevance_metrics_v1([0, 1, 1, 0], [0.1, 0.9, 0.4, 0.6])
        self.assertAlmostEqual(metrics['accuracy_at_0_5'], 0.5)
        self.assertAlmostEqual(metrics['precision_at_0_5'], 0.5)
        self.assertAlmostEqual(metrics['recall_at_0_5'], 0.5)
        self.assertGreater(metrics['logloss'], 0)
        with self.assertRaisesRegex(ValueError, 'XGB_BINARY_METRIC_RANGE_INVALID'):
            train_xgboost_reranker.binary_relevance_metrics_v1([0, 1], [0.1, 1.2])

    def test_lightgbm_regression_path_refuses_xgboost_only_objectives(self):
        with patch.object(sys, 'argv', ['train-xgboost-reranker.py', '--lightgbm', '--objective=binary:logistic']):
            with self.assertRaises(SystemExit) as raised:
                train_xgboost_reranker.main()
        self.assertEqual(raised.exception.code, 2)
    def test_training_and_serving_feature_columns_are_identical(self):
        training = read_feature_columns(ROOT / 'scripts' / 'atlas' / 'train-xgboost-reranker.py')
        self.assertEqual(training, serve_xgboost_reranker.FEATURE_COLS)

    def test_loaded_model_feature_names_must_match_in_order(self):
        serve_xgboost_reranker.validate_model_feature_schema(
            serve_xgboost_reranker.FEATURE_COLS,
            'xgboost',
        )

        reordered = list(serve_xgboost_reranker.FEATURE_COLS)
        reordered[0], reordered[1] = reordered[1], reordered[0]
        with self.assertRaisesRegex(ValueError, 'MODEL_FEATURE_SCHEMA_MISMATCH:xgboost'):
            serve_xgboost_reranker.validate_model_feature_schema(reordered, 'xgboost')

    def test_missing_model_feature_names_are_refused(self):
        with self.assertRaisesRegex(ValueError, 'MODEL_FEATURE_SCHEMA_MISMATCH:lightgbm'):
            serve_xgboost_reranker.validate_model_feature_schema(None, 'lightgbm')

    def test_score_rows_require_all_ordered_abi_features_and_finite_numbers(self):
        row = {name: 0.25 for name in serve_xgboost_reranker.FEATURE_COLS}
        serve_xgboost_reranker.validate_score_rows([row])
        missing = dict(row)
        missing.pop(serve_xgboost_reranker.FEATURE_COLS[0])
        with self.assertRaisesRegex(ValueError, 'SCORE_FEATURES_MISSING:0:'):
            serve_xgboost_reranker.validate_score_rows([missing])
        with self.assertRaisesRegex(ValueError, 'SCORE_FEATURE_NOT_FINITE:0:'):
            serve_xgboost_reranker.validate_score_rows([{**row, serve_xgboost_reranker.FEATURE_COLS[0]: float('nan')}])
        with self.assertRaisesRegex(ValueError, 'SCORE_FEATURE_NOT_NUMERIC:0:'):
            serve_xgboost_reranker.validate_score_rows([{**row, serve_xgboost_reranker.FEATURE_COLS[0]: True}])

    def test_training_rows_preserve_explicit_zero_and_reject_missing_values(self):
        row = {name: '0.25' for name in train_xgboost_reranker.FEATURE_COLS}
        row.update({'label': '0', 'trace_id': 'trace:reviewed'})
        row[train_xgboost_reranker.FEATURE_COLS[0]] = '0'
        X, y, groups = train_xgboost_reranker.build_arrays([row])
        self.assertEqual(float(X[0, 0]), 0.0)
        self.assertEqual(float(y[0]), 0.0)
        self.assertEqual(groups, ['trace:reviewed'])

        missing_feature = dict(row)
        missing_feature.pop(train_xgboost_reranker.FEATURE_COLS[0])
        with self.assertRaisesRegex(ValueError, 'XGB_TRAINING_FEATURE_MISSING:row=0:'):
            train_xgboost_reranker.build_arrays([missing_feature])

        missing_label = dict(row)
        missing_label['label'] = ''
        with self.assertRaisesRegex(ValueError, 'XGB_TRAINING_LABEL_MISSING:row=0'):
            train_xgboost_reranker.build_arrays([missing_label])

    def test_training_rows_reject_nonfinite_values_and_missing_query_identity(self):
        row = {name: '0.25' for name in train_xgboost_reranker.FEATURE_COLS}
        row.update({'label': '1', 'trace_id': 'trace:reviewed'})
        row[train_xgboost_reranker.FEATURE_COLS[0]] = 'nan'
        with self.assertRaisesRegex(ValueError, 'XGB_TRAINING_NUMERIC_VALUE_NONFINITE:row=0'):
            train_xgboost_reranker.build_arrays([row])

        row[train_xgboost_reranker.FEATURE_COLS[0]] = '0.25'
        row['trace_id'] = ''
        with self.assertRaisesRegex(ValueError, 'XGB_TRAINING_QUERY_ID_MISSING:row=0'):
            train_xgboost_reranker.build_arrays([row])

    def test_grouped_splits_are_seed_deterministic_and_never_split_query_groups(self):
        import numpy as np

        groups = ['query-z', 'query-a', 'query-c', 'query-b', 'query-a', 'query-z']
        X = np.arange(len(groups) * 2, dtype=np.float32).reshape(len(groups), 2)
        y = np.arange(len(groups), dtype=np.float32)
        first = train_xgboost_reranker.train_val_split(X, y, groups, val_ratio=0.5, seed=17)
        second = train_xgboost_reranker.train_val_split(X, y, groups, val_ratio=0.5, seed=17)
        self.assertEqual(first[2], second[2])
        self.assertEqual(first[5], second[5])
        self.assertTrue(set(first[2]).isdisjoint(first[5]))
        self.assertEqual(set(first[2]) | set(first[5]), set(groups))
        self.assertTrue(np.array_equal(first[0], second[0]))
        self.assertTrue(np.array_equal(first[3], second[3]))

        rows = [{'trace_id': group, 'row': index} for index, group in enumerate(groups)]
        train_rows, val_rows = train_xgboost_reranker.split_rows_by_trace(rows, val_ratio=0.5, seed=17)
        train_groups = {row['trace_id'] for row in train_rows}
        val_groups = {row['trace_id'] for row in val_rows}
        self.assertTrue(train_groups.isdisjoint(val_groups))
        self.assertEqual(train_groups | val_groups, set(groups))
        self.assertEqual(
            sorted(row['row'] for row in train_rows + val_rows),
            list(range(len(rows))),
        )

        script = f"""
import importlib.util, json
spec = importlib.util.spec_from_file_location('trainer', {str(TRAINING_PATH)!r})
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
rows = [{{'trace_id': group}} for group in ['query-z', 'query-a', 'query-c', 'query-b', 'query-a', 'query-z']]
train, valid = module.split_rows_by_trace(rows, val_ratio=0.5, seed=17)
print(json.dumps([sorted({{row['trace_id'] for row in train}}), sorted({{row['trace_id'] for row in valid}})]))
"""
        split_outputs = []
        for hash_seed in ('1', '123456'):
            env = os.environ.copy()
            env['PYTHONHASHSEED'] = hash_seed
            result = subprocess.run(
                [sys.executable, '-c', script],
                cwd=ROOT,
                env=env,
                text=True,
                capture_output=True,
                check=True,
            )
            split_outputs.append(result.stdout.strip())
        self.assertEqual(split_outputs[0], split_outputs[1])

    def test_grouped_split_requires_two_query_groups(self):
        import numpy as np

        with self.assertRaisesRegex(ValueError, 'XGB_TRAINING_QUERY_GROUPS_REQUIRED'):
            train_xgboost_reranker.train_val_split(
                np.zeros((2, 1), dtype=np.float32),
                np.zeros((2,), dtype=np.float32),
                ['one', 'one'],
            )


if __name__ == '__main__':
    unittest.main()
