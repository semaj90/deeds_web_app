"""Read-only admission plan for the existing versioned DSPy task matches."""
import argparse
import hashlib
import json
import re
import sys
from pathlib import Path
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))
from atlas_dspy_corpus_config_v1 import qualified_dspy_snapshot_version_v1  # noqa: E402


def sha(data):
    return "sha256:" + hashlib.sha256(data).hexdigest()


def api_evidence_kind(api_name, chunk):
    """Verify the same API-page or signature witness used by the matcher."""
    url = urlsplit(chunk["source_url"])
    path = unquote(url.path).rstrip("/")
    parts = path.split("/")
    name = parts[-2] if parts[-1] == "overview" and len(parts) > 1 else parts[-1]
    if url.hostname != "dspy.ai" or "/api/" not in path or not re.fullmatch(r"[A-Z][A-Za-z0-9_]{2,}", name):
        raise ValueError("API_COORDINATE_MISMATCH")
    if api_name not in (name, "dspy." + name):
        raise ValueError("API_NAME_MISMATCH")
    if chunk["ordinal"] == 0:
        return "API_PAGE_NAME_PROPOSAL"
    for signature in chunk["api_signatures"]:
        match = re.match(r"^(?:async\s+)?(?:def|class)\s+([A-Za-z_][A-Za-z_0-9]*)\b", signature.strip())
        if match and match.group(1) == name and ("(" in signature or ":" in signature):
            return "API_SIGNATURE_PROPOSAL"
    raise ValueError("API_WITNESS_MISSING")


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--output", required=True)
    args = p.parse_args()
    out = (ROOT / args.output).resolve()
    if out.parent != (ROOT / ".tmp/review").resolve() or out.exists():
        raise ValueError("NEW_REVIEW_OUTPUT_REQUIRED")
    base = ROOT / ".tmp/review"
    chunks_dir = base / "dspy-versioned-chunks-20261220-v2"
    matches_dir = base / "dspy-task-matches-20261220-v8"
    cr = json.loads((chunks_dir / "receipt.json").read_bytes())
    mr = json.loads((matches_dir / "receipt.json").read_bytes())
    chunk_bytes = (chunks_dir / "chunks.ndjson").read_bytes()
    match_bytes = (matches_dir / "matches.ndjson").read_bytes()
    board_bytes = (ROOT / "docs/reports/openspec-workboard-v1.json").read_bytes()
    if (sha(chunk_bytes) != cr["payloadSha256"] or sha(chunk_bytes) != mr["chunkPayloadSha256"]
            or sha(match_bytes) != mr["payloadSha256"] or sha(board_bytes) != mr["workboardSha256"]):
        raise ValueError("INPUT_RECEIPT_MISMATCH")
    chunks = {}
    for line in chunk_bytes.splitlines():
        c = json.loads(line)["chunk"]
        if c["chunk_id"] in chunks:
            raise ValueError("DUPLICATE_CHUNK_ID")
        chunks[c["chunk_id"]] = c
    matches = [json.loads(line) for line in match_bytes.splitlines()]
    snapshot = ROOT / ".okf/docs/dspy/snapshots/20261218T045258Z-053564a1211d"
    if qualified_dspy_snapshot_version_v1(snapshot) != "3.5.0":
        raise ValueError("SNAPSHOT_VERSION_MISMATCH")
    manifest_bytes = (snapshot / "manifest.json").read_bytes()
    if sha(manifest_bytes) != cr["manifestSha256"]:
        raise ValueError("SNAPSHOT_MANIFEST_MISMATCH")
    pages = {page["canonicalUrl"]: page for page in json.loads(manifest_bytes)["pages"]}
    board = json.loads(board_bytes)
    tasks = {task.get("logicalTaskKey"): task for task in board["taskInventory"]}
    rows = []
    for match in matches:
        task = match["task"]
        current_task = tasks.get(task["logicalTaskKey"])
        if (not current_task or current_task.get("blockHash") != task["taskRevision"]
                or current_task.get("source") != task["sourceRef"]):
            raise ValueError("TASK_REVISION_MISMATCH")
        path = (ROOT / task["sourceRef"]).resolve()
        if not path.is_relative_to(ROOT) or not path.is_file() or sha(path.read_bytes()) != task["sourceFileRevision"]:
            raise ValueError("CURRENT_TASK_SOURCE_MISMATCH")
        for doc in match["documentationCandidates"]:
            c = chunks.get(doc["chunkId"])
            if not c or c["source_url"] != doc["pageUrl"] or c["source_revision"] != doc["pageRevision"]:
                raise ValueError("DOCUMENT_MATCH_BINDING_MISMATCH")
            if c["doc_coordinate"]["product_version"] != "3.5.0" or sha(c["text"].encode())[7:] != c["chunk_checksum"]:
                raise ValueError("DOCUMENT_VERSION_OR_TEXT_MISMATCH")
            page = pages.get(c["source_url"])
            if not page or page["normalizedTextSha256"] != "sha256:" + c["document_checksum"]:
                raise ValueError("DOCUMENT_PAGE_BINDING_MISMATCH")
            body = (snapshot / page["artifactRefs"]["normalizedText"]).read_bytes()
            if sha(body) != page["normalizedTextSha256"]:
                raise ValueError("DOCUMENT_PAGE_BYTES_MISMATCH")
            start, end = c["start_byte"], c["end_byte"]
            if not 0 <= start < end <= len(body) or body[start:end] != c["text"].encode("utf-8"):
                raise ValueError("DOCUMENT_SPAN_MISMATCH")
            kind = api_evidence_kind(match["apiName"], c)
            if doc.get("evidenceKind", kind) != kind:
                raise ValueError("API_WITNESS_KIND_MISMATCH")
            rows.append({"task": task, "apiName": match["apiName"], "chunkId": c["chunk_id"],
                         "apiEvidenceKind": kind,
                         "sourceRevision": c["source_revision"], "chunkChecksum": c["chunk_checksum"],
                         "pageChecksum": page["normalizedTextSha256"], "byteStart": start, "byteEnd": end,
                         "taskReferenceExplicit": match["taskReferenceExplicit"],
                         "embeddingRepresentation": None,
                         "sourceUrl": c["source_url"], "status": "PROPOSAL_ONLY"})
    report = {"schema": "atlas.wave19-dspy-doc-admission-plan.v1", "status": "PROPOSAL_ONLY",
              "taskCount": len({r["task"]["logicalTaskKey"] for r in rows}),
              "matchCount": len(matches), "documentBindings": len(rows), "rows": rows,
              "inputChecksums": {"chunks": sha(chunk_bytes), "matches": sha(match_bytes), "workboard": sha(board_bytes)},
              "blockers": ["EG2_DOCUMENT_RECIPE_AND_MODEL_PIN_REQUIRED", "CANONICAL_ADMISSION_REQUIRED",
                           "LIVE_RETRIEVAL_AND_ACE_REPLAY_PENDING"],
              "canonicalAuthority": False, "embeddingPerformed": False, "writesPerformed": False}
    with out.open("x", encoding="utf-8") as f:
        json.dump(report, f, indent=2, ensure_ascii=False)
        f.write("\n")
    print(json.dumps({k: report[k] for k in ("status", "taskCount", "matchCount", "documentBindings")}))


if __name__ == "__main__":
    main()
