#!/usr/bin/env python3
"""Isolated Granite Docling V2 HTTP adapter (:8086) matching constitution-pipeline.mjs.

Contract:
  GET  /health      -> live identity & load state (never claims loaded when unloaded)
  POST /v2/extract  -> strict allowlist, verifies loaded model_id === requested model_id

Designed to run inside C:\\Users\\james\\.venvs\\docling-v2 (torch 2.12.1+cu130,
transformers >= 5.23.0). Does NOT route through Ornith (:8090) or :8085.
"""

from __future__ import annotations

import base64
import hashlib
import io
import json
import os
import sys
from http.server import BaseHTTPRequestHandler, HTTPServer
from typing import Any, Callable

ALLOWLIST = frozenset({
    "ibm-granite/granite-docling-v2-500m",
    "ibm-granite/granite-docling-v2-2b",
})
DEFAULT_MODEL_ID = os.environ.get("DOCLING_V2_MODEL", "ibm-granite/granite-docling-v2-500m")
DEFAULT_PORT = int(os.environ.get("DOCLING_V2_PORT", "8086"))
DEFAULT_HOST = os.environ.get("DOCLING_V2_HOST", "127.0.0.1")
DEFAULT_DEVICE = os.environ.get("DOCLING_V2_DEVICE", "cpu")
PARSER_REVISION = os.environ.get("DOCLING_PARSER_REVISION", "granite-docling-v2-doclang-v1")
MAX_IMAGE_BYTES = 20 * 1024 * 1024  # 20 MiB cap per page image


def validate_extract_request(payload: Any) -> tuple[dict[str, Any] | None, str | None, int]:
    """Validate POST /v2/extract JSON payload strictly."""
    if not isinstance(payload, dict):
        return None, "INVALID_JSON_OBJECT", 400
    model_id = payload.get("model_id")
    if not isinstance(model_id, str) or model_id not in ALLOWLIST:
        return None, f"DOCLING_V2_MODEL_NOT_ALLOWED: {model_id!r}", 400
    page_number = payload.get("page_number")
    if not isinstance(page_number, int) or isinstance(page_number, bool) or page_number < 1:
        return None, "INVALID_PAGE_NUMBER", 400
    source_sha256 = payload.get("source_sha256")
    if not isinstance(source_sha256, str) or len(source_sha256) != 64:
        return None, "INVALID_SOURCE_SHA256", 400
    try:
        int(source_sha256, 16)
    except ValueError:
        return None, "INVALID_SOURCE_SHA256", 400
    image_b64 = payload.get("image_base64")
    if not isinstance(image_b64, str) or not image_b64.strip():
        return None, "MISSING_IMAGE_BASE64", 400
    try:
        image_bytes = base64.b64decode(image_b64, validate=True)
    except Exception:
        return None, "INVALID_IMAGE_BASE64", 400
    if len(image_bytes) == 0 or len(image_bytes) > MAX_IMAGE_BYTES:
        return None, "IMAGE_SIZE_OUT_OF_BOUNDS", 413
    return {
        "model_id": model_id,
        "page_number": page_number,
        "source_sha256": source_sha256.lower(),
        "image_bytes": image_bytes,
    }, None, 200


class DoclingV2State:
    """Holds the explicitly loaded model identity and inference callable."""

    def __init__(
        self,
        *,
        model_id: str | None = None,
        model_revision: str | None = None,
        weights_sha256: str | None = None,
        device: str = DEFAULT_DEVICE,
        infer_fn: Callable[[bytes, int], str] | None = None,
    ) -> None:
        self.model_id = model_id
        self.model_revision = model_revision
        self.weights_sha256 = weights_sha256
        self.device = device
        self.infer_fn = infer_fn

    def health(self) -> dict[str, Any]:
        loaded = self.model_id is not None and self.infer_fn is not None
        return {
            "service": "granite-docling-v2-adapter",
            "status": "ok" if loaded else "not_loaded",
            "loaded": loaded,
            "model_id": self.model_id,
            "model_revision": self.model_revision,
            "weights_sha256": self.weights_sha256,
            "parser_revision": PARSER_REVISION,
            "device": self.device,
            "allowlist": sorted(ALLOWLIST),
        }

    def extract(self, req: dict[str, Any]) -> tuple[dict[str, Any], int]:
        if self.model_id is None or self.infer_fn is None:
            return {"error": "DOCLING_V2_MODEL_NOT_LOADED", "model_id": None}, 503
        # P0: Fail closed on any requested vs loaded identity mismatch.
        if req["model_id"] != self.model_id:
            return {
                "error": f"DOCLING_V2_MODEL_MISMATCH: requested={req['model_id']} loaded={self.model_id}",
                "model_id": self.model_id,
            }, 409
        doclang_raw = self.infer_fn(req["image_bytes"], req["page_number"])
        return {
            "model_id": self.model_id,
            "model_revision": self.model_revision,
            "weights_sha256": self.weights_sha256,
            "parser_revision": PARSER_REVISION,
            "device": self.device,
            "page_number": req["page_number"],
            "source_sha256": req["source_sha256"],
            "image_sha256": hashlib.sha256(req["image_bytes"]).hexdigest(),
            "doclang_raw": doclang_raw,
        }, 200


def make_handler(state: DoclingV2State):
    class Handler(BaseHTTPRequestHandler):
        def _send_json(self, code: int, body: dict[str, Any]) -> None:
            raw = json.dumps(body).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def do_GET(self) -> None:
            if self.path == "/health":
                self._send_json(200, state.health())
                return
            self._send_json(404, {"error": "NOT_FOUND"})

        def do_POST(self) -> None:
            if self.path != "/v2/extract":
                self._send_json(404, {"error": "NOT_FOUND"})
                return
            length = int(self.headers.get("Content-Length", "0"))
            if length <= 0 or length > MAX_IMAGE_BYTES * 2:
                self._send_json(400, {"error": "INVALID_CONTENT_LENGTH"})
                return
            try:
                payload = json.loads(self.rfile.read(length).decode("utf-8"))
            except Exception:
                self._send_json(400, {"error": "INVALID_JSON"})
                return
            req, err, err_code = validate_extract_request(payload)
            if err or req is None:
                self._send_json(err_code, {"error": err})
                return
            body, code = state.extract(req)
            self._send_json(code, body)

        def log_message(self, fmt: str, *args: Any) -> None:
            sys.stderr.write(f"[docling-v2] {self.address_string()} - {fmt % args}\n")

    return Handler


def load_transformers_backend(model_id: str, device: str) -> DoclingV2State:
    """Load Granite Docling V2 explicitly via Transformers >= 5.23.0."""
    if model_id not in ALLOWLIST:
        raise ValueError(f"Model not in allowlist: {model_id}")
    import torch
    from PIL import Image
    from transformers import AutoModelForImageTextToText, AutoProcessor

    dtype = torch.bfloat16 if device == "cuda" and torch.cuda.is_available() else torch.float32
    processor = AutoProcessor.from_pretrained(model_id)
    model = AutoModelForImageTextToText.from_pretrained(model_id, dtype=dtype)
    if device == "cuda" and torch.cuda.is_available():
        model = model.to("cuda")
    model.eval()
    revision = getattr(model.config, "_commit_hash", None)

    def infer(image_bytes: bytes, page_number: int) -> str:
        image = Image.open(io.BytesIO(image_bytes)).convert("RGB")
        messages = [
            {"role": "user", "content": [{"type": "image"}, {"type": "text", "text": "Convert this page to doclang."}]}
        ]
        prompt = processor.apply_chat_template(messages, add_generation_prompt=True)
        inputs = processor(text=prompt, images=[image], return_tensors="pt")
        if device == "cuda" and torch.cuda.is_available():
            inputs = {k: v.to("cuda") for k, v in inputs.items()}
        with torch.inference_mode():
            generated = model.generate(**inputs, max_new_tokens=4096)
        prompt_len = inputs["input_ids"].shape[1]
        return processor.decode(generated[0][prompt_len:], skip_special_tokens=False)

    return DoclingV2State(
        model_id=model_id,
        model_revision=revision,
        weights_sha256=None,
        device=device,
        infer_fn=infer,
    )


def main() -> None:
    dry_run = "--dry-run" in sys.argv
    if dry_run:
        state = DoclingV2State(device=DEFAULT_DEVICE)
    else:
        state = load_transformers_backend(DEFAULT_MODEL_ID, DEFAULT_DEVICE)
    server = HTTPServer((DEFAULT_HOST, DEFAULT_PORT), make_handler(state))
    print(f"granite-docling-v2-adapter listening on http://{DEFAULT_HOST}:{DEFAULT_PORT} (loaded={state.model_id is not None}, device={state.device})")
    server.serve_forever()


if __name__ == "__main__":
    main()
