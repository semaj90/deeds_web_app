import pytest

from parent_atlas_dspy_repair import render_recommend_messages_v1, run_recommend_request_v1, validate_dspy_recommend_request_v1

REQUEST = {
    "schema": "atlas.dspy-recommend-request.v1",
    "authority": "PROPOSAL_ONLY",
    "contextManifestChecksum": "sha256:" + "a" * 64,
    "taskId": "change#1",
    "query": "Rerun the crawler",
    "taskContext": "Rerun the crawler\nparam site=oaklib",
    "params": {"site": "oaklib"},
    "keywords": ["crawler"],
    "tuples": [{"subject": "change#1", "predicate": "writes", "object": "out", "reviewed": False}],
    "excerpts": [{"path": "a.py", "sha256": "sha256:x", "startLine": 1, "endLine": 2, "text": "code"}],
    "allowedTargetCandidateIds": ["out"],
    "allowedEvidenceRefs": ["tasks.md#L1"],
}


class Prediction:
    recommendation = "Rerun with a higher page cap."
    next_validation_step = "Read the manifest."
    target_candidates = ["out"]
    evidence_refs = ["tasks.md#L1"]


def program(prediction):
    return lambda **_: prediction


def test_valid_request_and_output():
    out = run_recommend_request_v1(REQUEST, program(Prediction()))
    assert out["authority"] == "PROPOSAL_ONLY"
    assert out["targetCandidates"] == ["out"]


@pytest.mark.parametrize("field,value,code", [
    ("target_candidates", ["elsewhere"], "UNAUTHORIZED_TARGET_ID"),
    ("evidence_refs", ["made-up"], "UNAUTHORIZED_EVIDENCE_REF"),
    ("evidence_refs", [], "must not be empty"),
    ("recommendation", "  ", "non-empty"),
])
def test_output_outside_contract_is_rejected(field, value, code):
    prediction = Prediction()
    setattr(prediction, field, value)
    with pytest.raises(ValueError, match=code):
        run_recommend_request_v1(REQUEST, program(prediction))


def test_unmarked_tuple_is_rejected():
    bad = {**REQUEST, "tuples": [{"subject": "a", "predicate": "b", "object": "c"}]}
    with pytest.raises(ValueError, match="reviewed"):
        validate_dspy_recommend_request_v1(bad)


def test_http_route(monkeypatch):
    import json
    import threading
    import urllib.error
    import urllib.request
    from http.server import HTTPServer

    import parent_atlas_dspy_repair as worker

    monkeypatch.setattr(worker, "build_recommend_program_v1", lambda: program(Prediction()))
    server = HTTPServer(("127.0.0.1", 0), worker.make_repair_worker_handler_v1(None))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    url = f"http://127.0.0.1:{server.server_port}/v1/recommend"
    try:
        post = lambda body: urllib.request.urlopen(urllib.request.Request(url, data=json.dumps(body).encode()), timeout=10)
        with post(REQUEST) as response:
            assert json.load(response)["targetCandidates"] == ["out"]
        with pytest.raises(urllib.error.HTTPError) as err:
            post({**REQUEST, "authority": "APPLY"})
        assert err.value.code == 422
    finally:
        server.shutdown()
        server.server_close()


def test_rendered_prompt_is_plain_json_messages():
    import json

    messages = render_recommend_messages_v1(REQUEST)
    json.dumps(messages)
    assert [m["role"] for m in messages] == ["system", "user"]
    assert "code" in messages[-1]["content"]
