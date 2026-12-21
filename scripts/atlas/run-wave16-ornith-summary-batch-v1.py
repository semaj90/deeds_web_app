#!/usr/bin/env python3
"""Resumable bounded DSPy 3.5.0 + Ornith 1.5 9B (:8090) summary, keyword & OBO matrix batch.

Strictly read-only / single-slot / PROPOSAL_ONLY (zero DB writes, zero EG2 overwrite,
zero training/dispatch authorization). Fixes:
  - OAK-08 duplicate-conflict quarantine via termId (fail-closed)
  - Grounded Parent Atlas acronym glossary hint (prevents NES/CHROM -> bioinformatics drift)
  - Atomic per-task NDJSON checkpointing so interrupted runs resume cleanly
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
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
DEFAULT_OUT_DIR = ROOT / ".tmp" / "atlas" / "wave16-ornith-summary-batch-100-v1"
NORM = lambda s: re.sub(r"[^a-z0-9]+", " ", s.lower()).strip()

ATLAS_GLOSSARY_HINT = (
    "Parent Atlas terminology (software/legal-AI repo, NOT biology): "
    "NES/CHROM (or CHROM97/NESCHROM97) = compact indexed JSON/LDJSON evidence cards and 8-byte metadata descriptors; "
    "ACE = Agentic Context Engineering bounded packet (<=4096 tokens); "
    "EG2 = EmbeddingGemma 2 canonical 768D dense vector; "
    "MRL512/256/128 = Matryoshka nested vector projections; "
    "PFB1 = 104B-header packed bitset+nibble feature buffer; "
    "THV1 = 4x4x6 int4 tensor tile packet; "
    "ARPC = MessagePack/LZ4 binary RPC packet; "
    "OBO/OAK = controlled software/domain ontology vocabulary; "
    "RRF = reciprocal rank fusion; "
    "KAG/DAG = knowledge/directed acyclic graph."
)

SPURIOUS_BIO_TERMS = ("bioinformatics", "chromosome", "chromosomal", "genetics", "genomic", "dna", "rna")


class OpenSpecTaskSummaryV2(dspy.Signature):
    """Summarize one OpenSpec software-engineering task in 1-3 concise factual sentences and extract up to 6 technical keywords.
    Use domain_glossary to interpret repository acronyms accurately.
    Do not invent files, test results, approvals, biology terms, or canonical status."""

    task_text: str = dspy.InputField(desc="Original OpenSpec task description")
    task_status: str = dspy.InputField(desc="Exported OpenSpec task status (e.g. OPEN)")
    ontology_pairs: str = dspy.InputField(desc="JSON list of matched non-conflicted OBO concept pairs")
    domain_glossary: str = dspy.InputField(desc="Repository acronym glossary for disambiguation")
    language_context: str = dspy.InputField(desc="Language context hint or UNKNOWN")
    implementation_evidence: str = dspy.InputField(desc="Qualification status (NOT_QUALIFIED)")

    summary: str = dspy.OutputField(desc="1 to 3 concise factual sentences summarizing the software task")
    keywords: str = dspy.OutputField(desc="Comma-separated list of up to 6 concise technical keywords")


def resolve_8090_model() -> str:
    with urllib.request.urlopen("http://127.0.0.1:8090/v1/models", timeout=5) as r:
        data = json.loads(r.read().decode("utf-8"))
    models = data.get("data") or []
    if not models:
        raise RuntimeError("NO_MODEL_ON_8090")
    return str(models[0]["id"])


def assert_8090_slots_idle() -> None:
    with urllib.request.urlopen("http://127.0.0.1:8090/slots", timeout=5) as r:
        slots = json.loads(r.read().decode("utf-8"))
    if not isinstance(slots, list) or not slots:
        raise RuntimeError("INVALID_SLOTS_RESPONSE_8090")
    busy = [s.get("id") for s in slots if s.get("is_processing")]
    if busy:
        raise RuntimeError(f"SLOTS_BUSY_8090:{busy}")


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


def select_round_robin_tasks(packets: list[dict[str, Any]], limit: int) -> list[dict[str, Any]]:
    buckets: list[list[dict[str, Any]]] = []
    for p in packets:
        intent = p["nodes"]["packet-node-001"]["payload"]
        ev = p["nodes"]["packet-node-003"]["payload"]
        chg = intent["change"]
        bucket: list[dict[str, Any]] = []
        for t in intent["tasks"]:
            bucket.append({
                "taskId": t["taskKey"],
                "taskRevision": t.get("blockHash"),
                "sourceRef": ev.get("sourceRef"),
                "sourceSha256": ev.get("sourceFileSha256"),
                "status": "OPEN",
                "text": t["text"],
                "change": chg,
                "packetKey": p["packetKey"],
            })
        if bucket:
            buckets.append(bucket)

    selected: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    round_idx = 0
    while len(selected) < limit:
        added = False
        for b in buckets:
            if round_idx < len(b):
                t = b[round_idx]
                if t["taskId"] not in seen_ids:
                    seen_ids.add(t["taskId"])
                    selected.append(t)
                    added = True
                    if len(selected) >= limit:
                        break
        if not added:
            break
        round_idx += 1
    return selected


def load_checkpoint(ckpt_path: Path) -> dict[tuple[str, str], dict[str, Any]]:
    done: dict[tuple[str, str], dict[str, Any]] = {}
    if not ckpt_path.is_file():
        return done
    for line in ckpt_path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line:
            continue
        rec = json.loads(line)
        key = (str(rec["taskId"]), str(rec.get("taskRevision") or ""))
        done[key] = rec
    return done


def append_checkpoint(ckpt_fh: Any, rec: dict[str, Any]) -> None:
    ckpt_fh.write(json.dumps(rec, separators=(",", ":")) + "\n")
    ckpt_fh.flush()
    os.fsync(ckpt_fh.fileno())


def main() -> None:
    ap = argparse.ArgumentParser(description="Resumable Ornith 1.5 9B OpenSpec summary batch")
    ap.add_argument("--limit", type=int, default=100, help="Max tasks to summarize (default 100)")
    ap.add_argument("--out-dir", type=Path, default=DEFAULT_OUT_DIR, help="Output directory")
    ap.add_argument("--resume", action="store_true", default=True, help="Resume from checkpoint NDJSON")
    ap.add_argument("--no-resume", dest="resume", action="store_false", help="Ignore existing checkpoint")
    args = ap.parse_args()

    out_dir: Path = args.out_dir
    out_dir.mkdir(parents=True, exist_ok=True)
    ckpt_path = out_dir / "summaries.ckpt.ndjson"

    model_id = resolve_8090_model()
    obo_records, conflicted_ids = load_obo_and_conflicts()
    packets = json.loads(PACKETS_PATH.read_text(encoding="utf-8"))
    tasks = select_round_robin_tasks(packets, args.limit)

    cached = load_checkpoint(ckpt_path) if args.resume else {}
    pending = [t for t in tasks if (str(t["taskId"]), str(t.get("taskRevision") or "")) not in cached]
    if pending:
        assert_8090_slots_idle()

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
    summarize_task = dspy.Predict(OpenSpecTaskSummaryV2)

    results_by_key: dict[tuple[str, str], dict[str, Any]] = dict(cached)
    resumed_count = 0
    fresh_count = 0
    leaked_conflicts = 0
    spurious_bio_hits: list[dict[str, Any]] = []

    mode = "a" if (args.resume and ckpt_path.is_file()) else "w"
    with ckpt_path.open(mode, encoding="utf-8") as ckpt_fh:
        for idx, task in enumerate(tasks, start=1):
            key = (str(task["taskId"]), str(task.get("taskRevision") or ""))
            if key in cached:
                resumed_count += 1
                rec = cached[key]
            else:
                pairs = match_obo_pairs(task["text"], obo_records, conflicted_ids, limit=6)
                if any(pr["id"] in conflicted_ids for pr in pairs):
                    leaked_conflicts += 1
                t0 = time.perf_counter()
                pred = summarize_task(
                    task_text=task["text"],
                    task_status=task["status"],
                    ontology_pairs=json.dumps(pairs),
                    domain_glossary=ATLAS_GLOSSARY_HINT,
                    language_context="UNKNOWN",
                    implementation_evidence="NOT_QUALIFIED",
                )
                lat_ms = (time.perf_counter() - t0) * 1000.0
                summary = (getattr(pred, "summary", "") or "").strip()
                if not summary:
                    raise RuntimeError(f"EMPTY_SUMMARY:{task['taskId']}")
                kw_raw = (getattr(pred, "keywords", "") or "").strip()
                kws = [k.strip().lower() for k in kw_raw.split(",") if k.strip()][:6]
                sentences = [s for s in re.split(r"(?<=[.!?])\s+", summary) if s.strip()]
                rec = {
                    "taskId": task["taskId"],
                    "change": task["change"],
                    "packetKey": task["packetKey"],
                    "taskRevision": task["taskRevision"],
                    "sourceRef": task["sourceRef"],
                    "sourceSha256": task["sourceSha256"],
                    "exportedStatus": task["status"],
                    "representation": "derived_ornith_1_5_9b_summary_v2_glossary",
                    "originalTextDistinct": True,
                    "summary": summary,
                    "sentenceCount": len(sentences),
                    "keywords": kws,
                    "ontologyPairs": pairs,
                    "latencyMs": round(lat_ms, 1),
                    "canonicalAuthority": False,
                    "trainingEligible": False,
                    "dispatchAuthorized": False,
                }
                append_checkpoint(ckpt_fh, rec)
                results_by_key[key] = rec
                fresh_count += 1
                if fresh_count % 10 == 0:
                    print(f"[progress] {idx}/{len(tasks)} (fresh={fresh_count}, resumed={resumed_count}, last={lat_ms:.0f}ms)", flush=True)

            # Re-verify conflict quarantine & spurious bio terms across all records (resumed + fresh)
            if any(pr["id"] in conflicted_ids for pr in rec.get("ontologyPairs", [])):
                leaked_conflicts += 1
            text_blob = (rec["summary"] + " " + " ".join(rec["keywords"])).lower()
            bio_hits = [term for term in SPURIOUS_BIO_TERMS if re.search(rf"\b{re.escape(term)}\b", text_blob)]
            if bio_hits:
                spurious_bio_hits.append({"taskId": rec["taskId"], "terms": bio_hits, "keywords": rec["keywords"]})

    results = [results_by_key[(str(t["taskId"]), str(t.get("taskRevision") or ""))] for t in tasks]
    all_keywords = sorted({k for r in results for k in r["keywords"]})
    all_obo_ids = sorted({pr["id"] for r in results for pr in r["ontologyPairs"]})
    cols = [f"kw:{k}" for k in all_keywords] + [f"obo:{o}" for o in all_obo_ids]
    mat = np.zeros((len(results), len(cols)), dtype=np.uint8)
    col_idx = {c: i for i, c in enumerate(cols)}
    for r_i, rec in enumerate(results):
        for k in rec["keywords"]:
            mat[r_i, col_idx[f"kw:{k}"]] = 1
        for pr in rec["ontologyPairs"]:
            mat[r_i, col_idx[f"obo:{pr['id']}"]] = 1

    matrix_obj = {
        "schema": "atlas.wave16-ornith-keyword-obo-matrix.v2",
        "rows": [r["taskId"] for r in results],
        "columns": cols,
        "shape": [int(mat.shape[0]), int(mat.shape[1])],
        "nnz": int(mat.sum()),
        "canonicalAuthority": False,
    }
    stem = f"summaries-{len(results)}"
    json_bytes = (json.dumps(results, indent=2) + "\n").encode("utf-8")
    ndjson_bytes = ("\n".join(json.dumps(r, separators=(",", ":")) for r in results) + "\n").encode("utf-8")
    (out_dir / f"{stem}.json").write_bytes(json_bytes)
    (out_dir / f"{stem}.ndjson").write_bytes(ndjson_bytes)
    (out_dir / "keyword-obo-matrix.json").write_text(json.dumps(matrix_obj, indent=2) + "\n", encoding="utf-8")

    lats = sorted(float(r["latencyMs"]) for r in results)
    p50 = lats[len(lats) // 2] if lats else 0.0
    p95 = lats[min(len(lats) - 1, int(0.95 * len(lats)))] if lats else 0.0
    changes_covered = len({r["change"] for r in results})
    obo_linked_tasks = sum(1 for r in results if r["ontologyPairs"])
    nes_sample = next((r for r in results if r["taskId"] == "parent-atlas-neural-prefill-encoder:10618"), None)

    report = {
        "schema": "atlas.wave16-ornith-summary-batch.v1",
        "modelId": model_id,
        "modelType": "chat",
        "temperature": 0.0,
        "cache": False,
        "glossaryHintApplied": True,
        "checkpointFile": ckpt_path.name,
        "canonicalAuthority": False,
        "trainingEligible": False,
        "dispatchAuthorized": False,
        "writes": {"db": 0, "eg2Vectors": 0, "qdrant": 0, "valkey": 0},
        "tasksSummarized": len(results),
        "freshCalls": fresh_count,
        "resumedFromCheckpoint": resumed_count,
        "changesCovered": changes_covered,
        "oboLinkedTasks": obo_linked_tasks,
        "uniqueKeywords": len(all_keywords),
        "uniqueOboIds": len(all_obo_ids),
        "oboIdsEmitted": all_obo_ids,
        "conflictedOboIdsLoaded": len(conflicted_ids),
        "leakedConflictedIds": leaked_conflicts,
        "spuriousBioTermHits": spurious_bio_hits,
        "matrixShape": matrix_obj["shape"],
        "matrixNnz": matrix_obj["nnz"],
        "latencyMs": {"p50": round(p50, 1), "p95": round(p95, 1), "total": round(sum(lats), 1)},
        "sha256SummariesJson": "sha256:" + hashlib.sha256(json_bytes).hexdigest(),
        "nesChromRegressionCheck": {
            "taskId": nes_sample["taskId"],
            "keywords": nes_sample["keywords"],
            "summary": nes_sample["summary"],
        } if nes_sample else None,
    }
    (out_dir / "report.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
