#!/usr/bin/env python3
"""10-task live sequential DSPy 3.5.0 + Ornith 1.5 9B (:8090) summary & keyword canary.

Strictly read-only / single-slot / PROPOSAL_ONLY (zero DB writes, zero EG2 overwrite,
zero training/dispatch authorization). Excludes all OAK-08 conflicted OBO term IDs.
"""
from __future__ import annotations

import hashlib
import json
import re
import sys
import time
import urllib.request
from pathlib import Path
from typing import Any

import dspy
import numpy as np

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))

from parent_atlas_ontology.obo_register_tuple_driver_v1 import OBO_FILES, parse_obo  # noqa: E402

PACKETS_PATH = ROOT / ".tmp" / "atlas" / "wave16-workitem-ace-packets-v1" / "workitem-ace-packets.json"
OAK08_PATH = Path(r"C:\Users\james\Desktop\graphsage-colab-current-20261213\runs\muse_outputs\oaklib\oak08-duplicate-conflicts-review-v1.json")
OUT_DIR = ROOT / ".tmp" / "atlas" / "wave16-ornith-summary-canary-v1"
CANARY_N = 10
NORM = lambda s: re.sub(r"[^a-z0-9]+", " ", s.lower()).strip()


class OpenSpecTaskSummary(dspy.Signature):
    """Summarize one OpenSpec task in 1-3 concise factual sentences and extract up to 6 technical keywords.
    Do not invent files, test results, approvals, or canonical status."""

    task_text: str = dspy.InputField(desc="Original OpenSpec task description")
    task_status: str = dspy.InputField(desc="Exported OpenSpec task status (e.g. OPEN)")
    ontology_pairs: str = dspy.InputField(desc="JSON list of matched non-conflicted OBO concept pairs")
    language_context: str = dspy.InputField(desc="Language context hint or UNKNOWN")
    implementation_evidence: str = dspy.InputField(desc="Qualification status (NOT_QUALIFIED)")

    summary: str = dspy.OutputField(desc="1 to 3 concise factual sentences summarizing the task")
    keywords: str = dspy.OutputField(desc="Comma-separated list of up to 6 concise technical keywords")


def resolve_8090_model() -> str:
    with urllib.request.urlopen("http://127.0.0.1:8090/v1/models", timeout=5) as r:
        data = json.loads(r.read().decode("utf-8"))
    models = data.get("data") or []
    if not models:
        raise RuntimeError("NO_MODEL_ON_8090")
    return str(models[0]["id"])


def load_obo_and_conflicts() -> tuple[list[dict[str, str]], set[str]]:
    conflicted: set[str] = set()
    if not OAK08_PATH.is_file():
        raise RuntimeError(f"OAK08_CONFLICT_FILE_MISSING:{OAK08_PATH}")
    d = json.loads(OAK08_PATH.read_text(encoding="utf-8"))
    for key in ("conflicts", "duplicateTermIds", "conflictedIds", "items"):
        vals = d.get(key)
        if isinstance(vals, list):
            for entry in vals:
                if isinstance(entry, str):
                    conflicted.add(entry)
                elif isinstance(entry, dict):
                    tid = entry.get("termId") or entry.get("id")
                    if tid:
                        conflicted.add(str(tid))
    for entry in d.get("blockedEdges", []):
        if isinstance(entry, dict):
            for k in ("subject", "object", "subjectId", "objectId"):
                if entry.get(k):
                    conflicted.add(str(entry[k]))
    if not conflicted:
        raise RuntimeError(f"OAK08_CONFLICTS_EMPTY_OR_UNPARSED:{OAK08_PATH}")
    expected = d.get("conflictCount")
    if isinstance(expected, int) and expected > 0 and len(conflicted) < expected:
        raise RuntimeError(f"OAK08_CONFLICT_COUNT_MISMATCH:{len(conflicted)}<{expected}")

    seen: set[str] = set()
    records: list[dict[str, str]] = []
    for rel in OBO_FILES:
        terms, _, _ = parse_obo(rel, repo_root=ROOT)
        for t in terms.values():
            if t.id in seen or t.id.startswith("ATLASEXT:"):
                continue
            seen.add(t.id)
            records.append({"id": t.id, "label": t.name, "norm": NORM(t.name)})
    return records, conflicted


def match_obo_pairs(text: str, obo_records: list[dict[str, str]], conflicted_ids: set[str], limit: int = 6) -> list[dict[str, str]]:
    nt = f" {NORM(text)} "
    hits: list[dict[str, str]] = []
    for rec in obo_records:
        if rec["id"] in conflicted_ids:
            continue
        if len(rec["norm"]) >= 3 and f" {rec['norm']} " in nt:
            hits.append({"id": rec["id"], "label": rec["label"]})
            if len(hits) >= limit:
                break
    return hits


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    model_id = resolve_8090_model()
    obo_records, conflicted_ids = load_obo_and_conflicts()

    packets = json.loads(PACKETS_PATH.read_text(encoding="utf-8"))
    # Select 10 distinct WORK_ITEM tasks across different changes
    tasks: list[dict[str, Any]] = []
    seen_changes: set[str] = set()
    for p in packets:
        intent = p["nodes"]["packet-node-001"]["payload"]
        ev = p["nodes"]["packet-node-003"]["payload"]
        chg = intent["change"]
        if chg in seen_changes or not intent["tasks"]:
            continue
        t = intent["tasks"][0]
        seen_changes.add(chg)
        tasks.append({
            "taskId": t["taskKey"],
            "taskRevision": t.get("blockHash"),
            "sourceRef": ev.get("sourceRef"),
            "sourceSha256": ev.get("sourceFileSha256"),
            "status": "OPEN",
            "text": t["text"],
            "change": chg,
            "packetKey": p["packetKey"],
        })
        if len(tasks) >= CANARY_N:
            break

    lm = dspy.LM(
        f"openai/{model_id}",
        model_type="chat",
        api_base="http://127.0.0.1:8090/v1",
        api_key="local",
        temperature=0.0,
        max_tokens=256,
        cache=False,
    )
    dspy.configure(lm=lm, adapter=dspy.ChatAdapter(use_json_adapter_fallback=False))
    summarize_task = dspy.Predict(OpenSpecTaskSummary)

    results: list[dict[str, Any]] = []
    latencies_ms: list[float] = []
    leaked_conflicts = 0
    all_keywords: set[str] = set()
    all_obo_ids: set[str] = set()

    for task in tasks:
        pairs = match_obo_pairs(task["text"], obo_records, conflicted_ids, limit=6)
        if any(pr["id"] in conflicted_ids for pr in pairs):
            leaked_conflicts += 1
        t0 = time.perf_counter()
        pred = summarize_task(
            task_text=task["text"],
            task_status=task["status"],
            ontology_pairs=json.dumps(pairs),
            language_context="UNKNOWN",
            implementation_evidence="NOT_QUALIFIED",
        )
        lat_ms = (time.perf_counter() - t0) * 1000.0
        latencies_ms.append(lat_ms)

        summary = (getattr(pred, "summary", "") or "").strip()
        if not summary:
            raise RuntimeError(f"EMPTY_SUMMARY:{task['taskId']}")
        kw_raw = (getattr(pred, "keywords", "") or "").strip()
        kws = [k.strip().lower() for k in kw_raw.split(",") if k.strip()][:6]
        all_keywords.update(kws)
        all_obo_ids.update(pr["id"] for pr in pairs)
        sentences = [s for s in re.split(r"(?<=[.!?])\s+", summary) if s.strip()]

        results.append({
            "taskId": task["taskId"],
            "change": task["change"],
            "packetKey": task["packetKey"],
            "taskRevision": task["taskRevision"],
            "sourceRef": task["sourceRef"],
            "sourceSha256": task["sourceSha256"],
            "exportedStatus": task["status"],
            "representation": "derived_ornith_1_5_9b_summary_v1",
            "originalTextDistinct": True,
            "summary": summary,
            "sentenceCount": len(sentences),
            "keywords": kws,
            "ontologyPairs": pairs,
            "latencyMs": round(lat_ms, 1),
            "canonicalAuthority": False,
            "trainingEligible": False,
            "dispatchAuthorized": False,
        })

    # Build 10 x (K_keywords + K_obo) binary matrix
    vocab_kw = sorted(all_keywords)
    vocab_obo = sorted(all_obo_ids)
    cols = [f"kw:{k}" for k in vocab_kw] + [f"obo:{o}" for o in vocab_obo]
    mat = np.zeros((len(results), len(cols)), dtype=np.uint8)
    col_idx = {c: i for i, c in enumerate(cols)}
    for r_i, rec in enumerate(results):
        for k in rec["keywords"]:
            mat[r_i, col_idx[f"kw:{k}"]] = 1
        for pr in rec["ontologyPairs"]:
            mat[r_i, col_idx[f"obo:{pr['id']}"]] = 1

    matrix_obj = {
        "schema": "atlas.wave16-ornith-keyword-obo-matrix.v1",
        "rows": [r["taskId"] for r in results],
        "columns": cols,
        "shape": [int(mat.shape[0]), int(mat.shape[1])],
        "nnz": int(mat.sum()),
        "values": mat.tolist(),
        "canonicalAuthority": False,
    }
    json_bytes = (json.dumps(results, indent=2) + "\n").encode("utf-8")
    ndjson_bytes = ("\n".join(json.dumps(r, separators=(",", ":")) for r in results) + "\n").encode("utf-8")
    (OUT_DIR / "summaries-10.json").write_bytes(json_bytes)
    (OUT_DIR / "summaries-10.ndjson").write_bytes(ndjson_bytes)
    (OUT_DIR / "keyword-obo-matrix.json").write_text(json.dumps(matrix_obj, indent=2) + "\n", encoding="utf-8")

    lats = sorted(latencies_ms)
    p50 = lats[len(lats) // 2]
    p95 = lats[min(len(lats) - 1, int(0.95 * len(lats)))]
    report = {
        "schema": "atlas.wave16-ornith-summary-canary.v1",
        "modelId": model_id,
        "modelType": "chat",
        "temperature": 0.0,
        "cache": False,
        "canonicalAuthority": False,
        "trainingEligible": False,
        "dispatchAuthorized": False,
        "writes": {"db": 0, "eg2Vectors": 0, "qdrant": 0, "valkey": 0},
        "tasksSummarized": len(results),
        "conflictedOboIdsLoaded": len(conflicted_ids),
        "leakedConflictedIds": leaked_conflicts,
        "matrixShape": matrix_obj["shape"],
        "matrixNnz": matrix_obj["nnz"],
        "latencyMs": {"p50": round(p50, 1), "p95": round(p95, 1), "total": round(sum(lats), 1)},
        "sentenceCounts": [r["sentenceCount"] for r in results],
        "sha256SummariesJson": "sha256:" + hashlib.sha256(json_bytes).hexdigest(),
        "samples": [{"taskId": r["taskId"], "summary": r["summary"], "keywords": r["keywords"], "oboCount": len(r["ontologyPairs"])} for r in results[:3]],
    }
    (OUT_DIR / "report.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
