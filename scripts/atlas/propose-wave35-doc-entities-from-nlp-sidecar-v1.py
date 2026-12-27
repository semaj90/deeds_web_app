"""Extract read-only entity/OAK candidates from exact-source external-doc chunks."""
from __future__ import annotations

import argparse
import hashlib
import json
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def post_json(url: str, value: dict[str, Any], timeout: float) -> dict[str, Any]:
    body = json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    request = urllib.request.Request(url, data=body, headers={"Content-Type": "application/json"}, method="POST")
    with urllib.request.urlopen(request, timeout=timeout) as response:
        if response.status != 200:
            raise RuntimeError(f"HTTP_STATUS_{response.status}")
        return json.loads(response.read().decode("utf-8"))


def get_json(url: str, timeout: float) -> dict[str, Any]:
    with urllib.request.urlopen(url, timeout=timeout) as response:
        if response.status != 200:
            raise RuntimeError(f"HTTP_STATUS_{response.status}")
        return json.loads(response.read().decode("utf-8"))


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--source", type=Path, required=True)
    parser.add_argument("--crosswalk", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--base-url", default="http://127.0.0.1:8095")
    parser.add_argument("--limit", type=int, default=206)
    parser.add_argument("--timeout", type=float, default=30.0)
    args = parser.parse_args()
    if not 1 <= args.limit <= 206 or not 1 <= args.timeout <= 60:
        raise ValueError("BOUNDED_REQUEST_LIMIT_REQUIRED")

    source_bytes = args.source.read_bytes()
    crosswalk_bytes = args.crosswalk.read_bytes()
    source = json.loads(source_bytes.decode("utf-8"))
    crosswalk = json.loads(crosswalk_bytes.decode("utf-8"))
    if crosswalk.get("readOnly") is not True or crosswalk.get("writesPerformed") is not False:
        raise ValueError("READ_ONLY_CROSSWALK_REQUIRED")

    qualified: dict[str, dict[str, Any]] = {}
    for capture in crosswalk.get("libraryCaptureCrosswalk", []):
        for page in capture.get("pgPages", []):
            for chunk in page.get("chunkResults", []):
                if chunk.get("sourceQualified") is True:
                    qualified[chunk["chunkId"]] = {
                        "pageId": page["pageId"], "url": capture["url"],
                        "pageContentHash": page["pageContentHash"],
                        "pageEvidenceRevision": page["pageEvidenceRevision"],
                        "product": page["product"], "productVersion": page["productVersion"],
                        "startByte": chunk["startByte"], "endByte": chunk["endByte"],
                        "chunkEvidenceRevision": chunk["chunkEvidenceRevision"],
                    }
    selected = [row for row in source.get("rows", []) if row.get("chunk_id") in qualified][:args.limit]
    if len(selected) != min(args.limit, len(qualified)):
        raise ValueError("QUALIFIED_SOURCE_EXPORT_JOIN_MISMATCH")

    health = get_json(args.base_url.rstrip("/") + "/health", args.timeout)
    if health.get("status") != "ok" or not (health.get("capabilities") or {}).get("spacy"):
        raise RuntimeError("CPU_ENTITY_EXTRACTION_CAPABILITY_UNAVAILABLE")
    health_identity = {
        "status": health.get("status"),
        "runtime": health.get("runtime"),
        "capabilities": health.get("capabilities"),
        "providerRevision": (health.get("runtimeSourceBindings") or {}).get("modules", {}).get("miniforge_nlp_sidecar"),
        "sourceReadback": health.get("sourceReadback"),
    }

    extracted: list[dict[str, Any]] = []
    service_revisions: set[str] = set()
    failures: list[dict[str, str]] = []
    started = time.perf_counter()
    for index, row in enumerate(selected, start=1):
        chunk_id = row["chunk_id"]
        binding = qualified[chunk_id]
        text = str(row["text"] or "")
        raw = text.encode("utf-8")
        chunk_hash = sha(raw)
        if chunk_hash != str(row.get("chunk_checksum", "")).removeprefix("sha256:"):
            raise ValueError(f"CHUNK_CHECKSUM_MISMATCH:{chunk_id}")
        if len(raw) != binding["endByte"] - binding["startByte"]:
            raise ValueError(f"CHUNK_BYTE_SPAN_MISMATCH:{chunk_id}")

        request = {
            "text": text,
            "source_type": "docling_markdown",
            "extraction_mode": "entities",
            "document_id": chunk_id,
            "sourceRef": binding["url"],
            "sourceRevision": binding["pageEvidenceRevision"],
            "max_chars": max(1, len(text)),
            "passes": ["lexical"],
            "grounded_extraction_required": False,
        }
        try:
            result = post_json(args.base_url.rstrip("/") + "/extract", request, args.timeout)
        except (urllib.error.URLError, TimeoutError, ValueError, RuntimeError) as exc:
            failures.append({"chunkId": chunk_id, "reason": type(exc).__name__})
            print(f"failed {index}/{len(selected)} {chunk_id}", flush=True)
            continue
        metadata = result.get("metadata") or {}
        service_revisions.add(str(metadata.get("provider_revision") or "UNKNOWN"))
        grounded = metadata.get("grounded_execution") or {}
        if grounded.get("requested") is not False or grounded.get("executorAttempted") is not False:
            raise ValueError(f"UNEXPECTED_GROUNDED_EXECUTION:{chunk_id}")
        if metadata.get("text_sha256") != chunk_hash:
            raise ValueError(f"SIDECAR_INPUT_HASH_MISMATCH:{chunk_id}")

        mentions: list[dict[str, Any]] = []
        for entity in result.get("entities", []):
            start = entity.get("start")
            end = entity.get("end")
            if not isinstance(start, int) or not isinstance(end, int) or not (0 <= start < end <= len(text)):
                continue
            evidence = text[start:end]
            if evidence != entity.get("text"):
                continue
            local_start = len(text[:start].encode("utf-8"))
            local_end = len(text[:end].encode("utf-8"))
            mention_key = f"{chunk_id}|{local_start}|{local_end}|{evidence.casefold()}".encode("utf-8")
            mentions.append({
                "mentionId": "mention:" + sha(mention_key)[:24],
                "text": evidence,
                "entityLabel": str(entity.get("label") or "UNLABELED"),
                "confidence": entity.get("confidence"),
                "extractor": entity.get("source"),
                "chunkLocalCharSpan": {"start": start, "end": end},
                "chunkLocalUtf8Span": {"startByte": local_start, "endByte": local_end},
                "pageUtf8Span": {"startByte": binding["startByte"] + local_start,
                                  "endByte": binding["startByte"] + local_end},
                "evidenceTextSha256": "sha256:" + sha(evidence.encode("utf-8")),
            })
        extracted.append({
            "chunkId": chunk_id,
            "pageId": binding["pageId"],
            "sourceUrl": binding["url"],
            "product": binding["product"],
            "productVersion": binding["productVersion"],
            "pageEvidenceRevision": binding["pageEvidenceRevision"],
            "chunkEvidenceRevision": binding["chunkEvidenceRevision"],
            "chunkSha256": "sha256:" + chunk_hash,
            "sidecarInputSha256": "sha256:" + str(metadata.get("text_sha256")),
            "sidecarProviderRevision": metadata.get("provider_revision"),
            "sidecarModelId": metadata.get("model_id"),
            "mentionCount": len(mentions),
            "mentions": mentions,
            "status": "PROPOSAL_ONLY",
        })
        if index % 20 == 0 or index == len(selected):
            print(f"processed {index}/{len(selected)}", flush=True)

    if failures:
        raise RuntimeError(f"INCOMPLETE_EXTRACTION:{len(failures)}")
    elapsed_ms = (time.perf_counter() - started) * 1000
    report = {
        "schema": "atlas.wave35.external-doc-entity-proposals.v1",
        "sourceSha256": "sha256:" + sha(source_bytes),
        "crosswalkSha256": "sha256:" + sha(crosswalk_bytes),
        "serviceUrl": args.base_url,
        "serviceHealthIdentity": health_identity,
        "serviceHealthSha256": "sha256:" + sha(json.dumps(health_identity, sort_keys=True, separators=(",", ":")).encode("utf-8")),
        "serviceProviderRevisions": sorted(service_revisions),
        "chunksRequested": len(selected),
        "chunksCompleted": len(extracted),
        "entityMentions": sum(row["mentionCount"] for row in extracted),
        "elapsedMs": round(elapsed_ms, 3),
        "rows": extracted,
        "canonicalAuthority": False,
        "productionAdmission": False,
        "trainingEligible": False,
        "writesPerformed": False,
    }
    output = (json.dumps(report, sort_keys=True, ensure_ascii=False, separators=(",", ":")) + "\n").encode("utf-8")
    args.out.parent.mkdir(parents=True, exist_ok=True)
    with args.out.open("xb") as handle:
        handle.write(output)
    print(json.dumps({"chunks": len(extracted), "entityMentions": report["entityMentions"],
                      "elapsedMs": report["elapsedMs"], "outputSha256": "sha256:" + sha(output)}, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
