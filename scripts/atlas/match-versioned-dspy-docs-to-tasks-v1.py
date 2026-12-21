"""Propose exact API-name matches to revision-qualified OpenSpec tasks."""
import argparse
import hashlib
import importlib.util
import json
import keyword
from pathlib import Path
import re
from urllib.parse import urlsplit, unquote

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("task_binding", ROOT / "scripts/atlas/compile-okf-docs-openspec-relations-v1.py")
binding = importlib.util.module_from_spec(spec)
spec.loader.exec_module(binding)
NAME = re.compile(r"^(?:async\s+)?(?:def|class)\s+([A-Za-z_][A-Za-z_0-9]*)\b")


def sha(data):
    return "sha256:" + hashlib.sha256(data).hexdigest()


def task_api_references(task):
    text = task.get("text") or ""
    references = set(re.findall(r"\bdspy\.[A-Z][A-Za-z_0-9]*\b", text))
    if "dspy" in str(task.get("change", "")).lower() or re.search(r"\bDSPy\b", text):
        references.update("dspy." + name for name in re.findall(r"`([A-Z][A-Za-z_0-9]*)`", text))
        references.update("dspy." + name for name in re.findall(r"\b[A-Z][A-Z0-9]{2,}\b", text))
    return references


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--proposal", required=True)
    parser.add_argument("--output", required=True)
    args = parser.parse_args()
    proposal = (ROOT / args.proposal).resolve()
    output = (ROOT / args.output).resolve()
    if not output.is_relative_to((ROOT / ".tmp/review").resolve()):
        raise ValueError("OUTPUT_MUST_BE_REVIEW_SCRATCH")
    receipt = json.loads((proposal / "receipt.json").read_bytes())
    data = (proposal / "chunks.ndjson").read_bytes()
    if sha(data) != receipt["payloadSha256"]:
        raise ValueError("CHUNK_PAYLOAD_MISMATCH")
    symbols = {}
    for line in data.splitlines():
        chunk = json.loads(line)["chunk"]
        path = unquote(urlsplit(chunk["source_url"]).path)
        page_name = path.rstrip("/").split("/")[-1]
        if page_name == "overview":
            page_name = path.rstrip("/").split("/")[-2]
        # The official API page coordinate can identify a named API even
        # when its signature spans multiple chunks. Keep page evidence explicit.
        if chunk["ordinal"] == 0 and "/api/" in path and re.fullmatch(r"[A-Z][A-Za-z0-9_]{2,}", page_name):
            symbols.setdefault("dspy." + page_name, []).append({
                "chunkId": chunk["chunk_id"], "pageUrl": chunk["source_url"],
                "pageRevision": chunk["source_revision"], "evidenceKind": "API_PAGE_NAME_PROPOSAL",
            })
        for signature in chunk["api_signatures"]:
            match = NAME.match(signature.strip())
            if (match and match.group(1)[0].isupper() and not keyword.iskeyword(match.group(1))
                    and (not signature.strip().startswith("class ") or match.group(1)[0].isupper())
                    and unquote(urlsplit(chunk["source_url"]).path).rstrip("/").split("/")[-1] == match.group(1)
                    and "/api/" in urlsplit(chunk["source_url"]).path
                    and ("(" in signature or ":" in signature)):
                symbols.setdefault(match.group(1), []).append({
                    "chunkId": chunk["chunk_id"], "pageUrl": chunk["source_url"],
                    "pageRevision": chunk["source_revision"],
                })
    board_bytes = binding.WORKBOARD_PATH.read_bytes()
    board = json.loads(board_bytes)
    matches, rejected = [], 0
    for task in board["taskInventory"]:
        if task.get("state") != "OPEN":
            continue
        text = task.get("text") or ""
        # Require an explicit code reference; ordinary prose words such as
        # "run" and "search" cannot establish a symbol match.
        references = task_api_references(task)
        names = sorted(references & symbols.keys())
        if not names:
            continue
        qualified = binding._qualify_task_binding(task, board["sourceFileHashes"])
        if qualified["status"] != "SOURCE_AND_TASK_REVISION_QUALIFIED":
            rejected += 1
            continue
        for name in names:
            matches.append({"task": qualified, "apiName": name,
                "documentationCandidates": sorted(symbols[name], key=lambda x: x["chunkId"]),
                "method": "CONTEXTUAL_API_NAME_PROPOSAL", "status": "PROPOSAL_ONLY",
                "taskReferenceExplicit": name in text})
    matches.sort(key=lambda x: (x["task"]["logicalTaskKey"], x["apiName"]))
    payload = b"".join((json.dumps(row, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n").encode()
                       for row in matches)
    output.mkdir(parents=True, exist_ok=False)
    (output / "matches.ndjson").write_bytes(payload)
    report = {"schema": "atlas.doc-task-name-match-receipt.v1", "workboardSha256": sha(board_bytes),
        "chunkPayloadSha256": sha(data), "matchCount": len(matches), "rejectedTaskCount": rejected,
        "payloadSha256": sha(payload), "canonicalAuthority": False, "trainingEligible": False}
    (output / "receipt.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report))


if __name__ == "__main__":
    main()
