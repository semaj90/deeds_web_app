import base64
import hashlib
import json
import sys
import threading
import urllib.error
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from docling_v2_server import DoclingV2State, make_handler, validate_extract_request
from http.server import HTTPServer

VALID_SHA = "a" * 64
VALID_IMG_B64 = base64.b64encode(b"\x89PNG\r\n\x1a\nfake").decode("ascii")


def test_validate_rejects_disallowed_model():
    req, err, code = validate_extract_request({
        "model_id": "ornith-1.5-9b",
        "page_number": 1,
        "source_sha256": VALID_SHA,
        "image_base64": VALID_IMG_B64,
    })
    assert req is None and code == 400 and "NOT_ALLOWED" in str(err)


def test_validate_rejects_bad_page_and_sha():
    _, err, code = validate_extract_request({
        "model_id": "ibm-granite/granite-docling-v2-500m",
        "page_number": 0,
        "source_sha256": VALID_SHA,
        "image_base64": VALID_IMG_B64,
    })
    assert code == 400 and err == "INVALID_PAGE_NUMBER"

    _, err, code = validate_extract_request({
        "model_id": "ibm-granite/granite-docling-v2-500m",
        "page_number": 1,
        "source_sha256": "not-a-sha",
        "image_base64": VALID_IMG_B64,
    })
    assert code == 400 and err == "INVALID_SOURCE_SHA256"


def test_state_fails_closed_when_unloaded_or_mismatched():
    unloaded = DoclingV2State()
    assert unloaded.health()["status"] == "not_loaded"
    assert unloaded.health()["loaded"] is False
    req, err, _ = validate_extract_request({
        "model_id": "ibm-granite/granite-docling-v2-500m",
        "page_number": 1,
        "source_sha256": VALID_SHA,
        "image_base64": VALID_IMG_B64,
    })
    assert err is None and req is not None
    body, code = unloaded.extract(req)
    assert code == 503 and body["error"] == "DOCLING_V2_MODEL_NOT_LOADED"

    loaded_2b = DoclingV2State(
        model_id="ibm-granite/granite-docling-v2-2b",
        model_revision="rev-test",
        infer_fn=lambda _b, _p: "<text>ok</text>",
    )
    body, code = loaded_2b.extract(req)
    assert code == 409 and "MODEL_MISMATCH" in body["error"]


def test_http_health_and_extract_roundtrip():
    state = DoclingV2State(
        model_id="ibm-granite/granite-docling-v2-500m",
        model_revision="rev-123",
        weights_sha256="b" * 64,
        device="cpu",
        infer_fn=lambda b, p: f"<text>page {p} ({len(b)}B)</text>",
    )
    server = HTTPServer(("127.0.0.1", 0), make_handler(state))
    port = server.server_address[1]
    t = threading.Thread(target=server.serve_forever, daemon=True)
    t.start()
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/health") as r:
            health = json.loads(r.read())
        assert health["status"] == "ok" and health["model_id"] == "ibm-granite/granite-docling-v2-500m"

        payload = json.dumps({
            "model_id": "ibm-granite/granite-docling-v2-500m",
            "page_number": 3,
            "source_sha256": VALID_SHA,
            "image_base64": VALID_IMG_B64,
        }).encode("utf-8")
        req = urllib.request.Request(
            f"http://127.0.0.1:{port}/v2/extract",
            data=payload,
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(req) as r:
            out = json.loads(r.read())
        assert out["model_id"] == "ibm-granite/granite-docling-v2-500m"
        assert out["model_revision"] == "rev-123"
        assert out["image_sha256"] == hashlib.sha256(b"\x89PNG\r\n\x1a\nfake").hexdigest()
        assert out["doclang_raw"] == "<text>page 3 (12B)</text>"
    finally:
        server.shutdown()
        server.server_close()
