import json
from types import SimpleNamespace as NS
from atlas_graph_runtime.dspy_predict_ace_recommender_v1 import taskkv_gepa_metric_v1 as m

ROWS = json.dumps([{"taskKey": "a:1", "keywords": ["x"]}, {"taskKey": "a:2", "keywords": ["y"]}])
EX = NS(task_rows_json=ROWS)
P = lambda items: NS(recommendations_json=items if isinstance(items, str) else json.dumps(items))


def test_grounded_scores_one():
    assert m(EX, P([{"key": "k", "action": "do", "supportingTaskKeys": ["a:1", "a:2"]}])).score == 1.0


def test_invented_key_scores_zero_with_feedback():
    r = m(EX, P([{"key": "k", "action": "do", "supportingTaskKeys": ["a:9"]}]))
    assert r.score == 0.0 and "a:9" in r.feedback


def test_bad_json_empty_and_missing_fields():
    assert m(EX, P("not json")).score == 0.0
    assert m(EX, P([])).score == 0.0
    assert m(EX, P([{"key": "", "action": "x", "supportingTaskKeys": ["a:1"]}])).score == 0.0
    assert m(EX, P([{"key": "k", "action": "x"}])).score == 0.0
    assert m(NS(task_rows_json="{"), P([{"key": "k", "action": "x", "supportingTaskKeys": ["a:1"]}])).score == 0.0
