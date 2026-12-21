import importlib.util
from pathlib import Path

script = Path(__file__).resolve().parents[2] / "scripts/atlas/match-versioned-dspy-docs-to-tasks-v1.py"
spec = importlib.util.spec_from_file_location("doc_task_match", script)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


def test_contextual_names_do_not_match_generic_prose():
    assert module.task_api_references({"text": "Run search and load data"}) == set()
    assert module.task_api_references({"change": "dspy-gepa", "text": "Review GEPA and `RLM`"}) == {
        "dspy.GEPA", "dspy.RLM"
    }
    assert module.task_api_references({"text": "Use dspy.RLM"}) == {"dspy.RLM"}
