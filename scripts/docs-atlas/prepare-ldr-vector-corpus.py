#!/usr/bin/env python3
"""Stage verified LDR captures as external-doc chunks and optional vectors.

This helper reuses python/atlas_external_docs.py. Outputs are derived local
artifacts only; they are not ACE packets and are not admitted to PostgreSQL.
"""

from __future__ import annotations

import argparse
from datetime import datetime, timezone
from hashlib import sha256
import json
import math
from pathlib import Path
import sys
from typing import Any
from uuid import uuid4

import urllib.request

ROOT = Path(__file__).resolve().parents[2]
PYTHON_ROOT = ROOT / "python"
if str(PYTHON_ROOT) not in sys.path:
    sys.path.insert(0, str(PYTHON_ROOT))

from atlas_external_docs import chunk_document, _normalize_ws

CPU_PINS = {
    "model_id": "onnx-community/embeddinggemma2-q8:onnx/model_quantized.onnx",
    "artifact_manifest_sha256": "ddb234314f18df88f8997f1d252e2b673c14a9ced053b601af23319ea49ee996",
    "worker_source_sha256": "7d7a1006ac9d145644449c50a7838ea311a79834e6fdcad782d46008b073f848",
}
TOKENIZER = "4d777ef5bdc1aa36227abdfb77c3e49e7b9c892d16e1b6bda41c393504828be4"
PREFIX = "title: none | text: "


def embed_eg2_sidecar_768(
    texts: list[str],
    *,
    base_url: str,
    model: str,
    batch_size: int = 4,
) -> tuple[list[list[float]], dict[str, Any]]:
    """Local CPU challenger only. Never alias this lane to the RTX representation."""
    if base_url.rstrip("/") not in ("http://127.0.0.1:8094", "http://localhost:8094") or not 1 <= batch_size <= 4:
        raise ValueError("EG2_CPU_ENDPOINT_OR_BATCH_INVALID")
    if model not in ("embeddinggemma2", CPU_PINS["model_id"]):
        raise ValueError("EG2_MODEL_MISMATCH")
    if not texts:
        return [], {}
    endpoint = base_url.rstrip("/") + "/embed"
    with urllib.request.urlopen(base_url.rstrip("/") + "/health", timeout=5) as resp:
        health = json.load(resp)
    if (any(health.get(k) != v for k, v in CPU_PINS.items()) or not health.get("instance_id")
            or health.get("providers") != ["CPUExecutionProvider"] or health.get("provider_mode") != "cpu"):
        raise ValueError("EG2_HEALTH_PIN_MISMATCH")
    pins = {k: health[k] for k in ("artifact_manifest_sha256", "worker_source_sha256", "instance_id")}
    all_vectors: list[list[float]] = []
    lineage: dict[str, Any] = {}
    for start in range(0, len(texts), batch_size):
        batch = [PREFIX + text for text in texts[start : start + batch_size]]
        req_body = json.dumps({"texts": batch, "dims": [768], "reject_over_context": True,
                              **{"expected_" + k: v for k, v in pins.items()}}).encode("utf-8")
        req = urllib.request.Request(
            endpoint,
            data=req_body,
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=120) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
        model_id = str(payload.get("model_id") or "")
        if (model_id != CPU_PINS["model_id"] or any(payload.get(k) != v for k, v in pins.items())
                or payload.get("tokenizer_sha256") != TOKENIZER or payload.get("truncated_count") != 0
                or payload.get("execution_providers") != ["CPUExecutionProvider"]
                or payload.get("input_sha256") != [_sha(t.encode()) for t in batch]):
            raise ValueError("EG2_RESPONSE_BINDING_MISMATCH")
        vecs = (payload.get("embeddings") or {}).get("768")
        if not isinstance(vecs, list) or len(vecs) != len(batch):
            raise ValueError(f"EG2_BATCH_COUNT_MISMATCH:expected={len(batch)}:got={len(vecs) if isinstance(vecs, list) else 'invalid'}")
        for vec in vecs:
            values = [float(v) for v in vec]
            norm = math.sqrt(sum(v * v for v in values))
            if len(values) != 768 or not math.isfinite(norm) or abs(norm - 1) > 1e-3:
                raise ValueError("EMBEDDING_VECTOR_INVALID")
            all_vectors.append(values)
        lineage = {
            "model_id": model_id,
            "manifest_sha256": pins["artifact_manifest_sha256"],
            "representation_id": "embeddinggemma2-q8-challenger",
            "tokenizer_sha256": TOKENIZER, "prefix": PREFIX, **pins,
        }
    return all_vectors, lineage


def _sha(data: bytes) -> str:
    return sha256(data).hexdigest()


def _stable(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def _repo_path(raw: str) -> Path:
    path = (ROOT / raw).resolve()
    if not path.is_relative_to(ROOT):
        raise ValueError("CAPTURE_PATH_OUTSIDE_REPOSITORY")
    return path


def load_verified_captures(manifest_paths: list[str], fetcher: str) -> list[dict[str, Any]]:
    selected: dict[str, dict[str, Any]] = {}
    for raw_manifest in manifest_paths:
        manifest_path = _repo_path(raw_manifest)
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        if manifest.get("schema") != "atlas.okf.ldr.documentation-capture.v1":
            raise ValueError(f"INVALID_LDR_CAPTURE_MANIFEST:{manifest_path.name}")
        if manifest.get("canonicalAuthority") is not False or manifest.get("datastoreWrites") is not False:
            raise ValueError(f"CAPTURE_MANIFEST_AUTHORITY_INVALID:{manifest_path.name}")
        for source in manifest.get("sources", []):
            source_id = source.get("id")
            for capture in source.get("captures", []):
                if capture.get("fetcher", "").upper() != fetcher:
                    continue
                if not capture.get("checksum"):
                    raise ValueError("CAPTURE_CHECKSUM_MISSING")
                markdown_path = _repo_path(capture["markdown"])
                metadata_path = _repo_path(capture["metadata"])
                markdown_bytes = markdown_path.read_bytes()
                metadata = json.loads(metadata_path.read_text(encoding="utf-8"))
                actual = _sha(markdown_bytes)
                if actual != capture["checksum"] or actual != metadata.get("capturedMarkdownSha256"):
                    raise ValueError(f"CAPTURE_CHECKSUM_MISMATCH:{source_id}:{fetcher}")
                if (metadata.get("canonicalAuthority") is not False or metadata.get("sourceId") != source_id
                        or metadata.get("fetcher") != fetcher or not manifest.get("runId")
                        or metadata.get("runId") != manifest["runId"]):
                    raise ValueError(f"CAPTURE_METADATA_INVALID:{source_id}:{fetcher}")
                if metadata.get("requestedUrl") != source.get("url"):
                    raise ValueError(f"CAPTURE_URL_MISMATCH:{source_id}:{fetcher}")
                item = {
                    "sourceId": source_id,
                    "url": source["url"],
                    "title": source["title"],
                    "markdown": markdown_bytes.decode("utf-8", errors="strict"),
                    "checksum": actual,
                    "metadata": metadata,
                }
                previous = selected.get(source_id)
                if previous is not None and previous["checksum"] != actual:
                    raise ValueError(f"AMBIGUOUS_CAPTURE_REVISION:{source_id}:{fetcher}")
                selected[source_id] = item
    if not selected:
        raise ValueError(f"NO_VERIFIED_CAPTURES:{fetcher}")
    return [selected[key] for key in sorted(selected)]


def build_chunk_rows(captures: list[dict[str, Any]], maximum_chars: int, overlap_chars: int) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    for capture in captures:
        source_revision = f"sha256:{capture['checksum']}"
        normalized = _normalize_ws(capture["markdown"]).encode()
        normalized_hash = _sha(normalized)
        chunks = chunk_document(
            source_id=f"ldr:{capture['sourceId']}",
            source_revision=source_revision,
            source_url=capture["url"],
            title=capture["title"],
            text=capture["markdown"],
            maximum_chars=maximum_chars,
            overlap_chars=overlap_chars,
        )
        for chunk in chunks:
            if not (0 <= chunk.start_byte < chunk.end_byte <= len(normalized)
                    and normalized[chunk.start_byte:chunk.end_byte] == chunk.text.encode()):
                raise ValueError("LDR_NORMALIZED_SPAN_INVALID")
            rows.append({
                "schema": "atlas.ldr.external-doc-chunk-proposal.v1",
                "chunk": chunk.to_dict(),
                "page": {
                    "sourceId": capture["sourceId"],
                    "url": capture["url"],
                    "title": capture["title"],
                    "captureFetcher": capture["metadata"]["fetcher"],
                    "capturedAt": capture["metadata"]["capturedAt"],
                    "contentSha256": capture["checksum"],
                    "normalizedTextSha256": normalized_hash,
                    "sourceEvidenceRevision": source_revision,
                },
                "canonicalAuthority": False,
                "embedding": None,
            })
    return rows


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Verify and stage captured LDR docs for external-doc vector preparation")
    parser.add_argument("--manifest", action="append", required=True, help="Capture manifest; repeat to combine fetcher runs")
    parser.add_argument("--fetcher", choices=("FIRECRAWL_V2", "BEAUTIFULSOUP_HTTP"), default="FIRECRAWL_V2")
    parser.add_argument("--maximum-chars", type=int, default=1600)
    parser.add_argument("--overlap-chars", type=int, default=200)
    parser.add_argument("--embed", action="store_true", help="Call the pinned CPU EG2 challenger (:8094), refusing truncated inputs")
    parser.add_argument("--embedding-url")
    parser.add_argument("--embedding-model")
    parser.add_argument("--write-artifacts", action="store_true", help="Write derived JSONL and receipt under docs/.okf/ldr/derived")
    args = parser.parse_args(argv)
    if args.embed and (not args.write_artifacts or not args.embedding_url or not args.embedding_model):
        parser.error("--embed requires --write-artifacts, --embedding-url, and --embedding-model")
    if not args.embed and (args.embedding_url or args.embedding_model):
        parser.error("embedding endpoint/model options require --embed")

    captures = load_verified_captures(args.manifest, args.fetcher)
    rows = build_chunk_rows(captures, args.maximum_chars, args.overlap_chars)
    embedding_summary = None
    if args.embed:
        vectors, lineage = embed_eg2_sidecar_768(
            [row["chunk"]["text"] for row in rows],
            base_url=args.embedding_url,
            model=args.embedding_model,
        )
        for row, vector in zip(rows, vectors, strict=True):
            norm = math.sqrt(sum(value * value for value in vector))
            row["embedding"] = {
                "representation": lineage["representation_id"],
                "inputSha256": _sha((PREFIX + row["chunk"]["text"]).encode()),
                "lineage": lineage,
                "model": lineage.get("model_id") or args.embedding_model,
                "manifestSha256": lineage.get("manifest_sha256"),
                "dimension": 768,
                "cosineVector": vector,
                "l2Norm": norm,
                "canonicalAuthority": False,
            }
        embedding_summary = {
            "status": "DERIVED_EMBEDDINGS_CREATED",
            "model": lineage.get("model_id") or args.embedding_model,
            "manifestSha256": lineage.get("manifest_sha256"),
            "representation": lineage["representation_id"],
            "lineage": lineage,
            "endpoint": args.embedding_url,
            "dimension": 768,
            "count": len(vectors),
        }

    result: dict[str, Any] = {
        "schema": "atlas.ldr.vector-corpus-stage-receipt.v1",
        "runId": str(uuid4()),
        "createdAt": datetime.now(timezone.utc).isoformat(),
        "fetcher": args.fetcher,
        "sourceCount": len(captures),
        "chunkCount": len(rows),
        "sourceChecksums": {capture["sourceId"]: capture["checksum"] for capture in captures},
        "embedding": embedding_summary or {"status": "NOT_REQUESTED", "count": 0},
        "canonicalAuthority": False,
        "localArtifactsWritten": args.write_artifacts,
        "postgresWrites": False,
        "qdrantWrites": False,
        "acePacketsCreated": False,
    }
    run_dir = None
    if args.write_artifacts:
        run_dir = ROOT / "docs/.okf/ldr/derived" / result["runId"]
        run_dir.mkdir(parents=True, exist_ok=False)
        jsonl_path = run_dir / "chunks.jsonl"
        payload = "".join(_stable(row) + "\n" for row in rows)
        jsonl_path.write_text(payload, encoding="utf-8", newline="\n")
        result["chunksJsonl"] = jsonl_path.relative_to(ROOT).as_posix()
        result["chunksJsonlSha256"] = _sha(payload.encode("utf-8"))
        result["receiptPath"] = (run_dir / "receipt.json").relative_to(ROOT).as_posix()
    result["receiptChecksum"] = f"sha256:{_sha(_stable(result).encode('utf-8'))}"
    if run_dir is not None:
        (run_dir / "receipt.json").write_text(
            json.dumps(result, indent=2, ensure_ascii=False) + "\n", encoding="utf-8", newline="\n"
        )
    print(json.dumps(result, indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
