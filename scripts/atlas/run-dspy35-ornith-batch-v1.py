"""Bounded DSPy 3.5.0 batch runner for live :8090 /v1/models (PROPOSAL_ONLY).

Resolves the active loaded model ID dynamically from `GET :8090/v1/models`,
uses `dspy.LM(model="openai/<id>", api_base="http://127.0.0.1:8090/v1")` (required
by DSPy 3.5.0 instead of legacy `BaseLM.forward()`), runs `JSONAdapter` with
`use_native_function_calling=False`, enforces post-DSPy citation validation, and
writes one checksummed JSON receipt.

Strictly read-only / PROPOSAL_ONLY (`canonicalAuthority=False`, `writesPerformed=False`).
"""

from __future__ import annotations

import argparse
from hashlib import sha256
import json
import os
import time
import urllib.request
from typing import Any

import dspy

DEFAULT_BASE_URL = "http://127.0.0.1:8090/v1"
DEFAULT_OUT = r".tmp\review\dspy35-ornith-batch-4-receipt-v1.json"


class GroundedBatchSummarySignature(dspy.Signature):
    """PROPOSAL_ONLY: return a one-sentence grounded summary citing only provided evidence_ids."""
    task_id: str = dspy.InputField()
    question: str = dspy.InputField()
    evidence_json: str = dspy.InputField()
    summary: str = dspy.OutputField(desc="Concise one-sentence summary grounded in evidence_json")
    cited_ids: list[str] = dspy.OutputField(desc="Exact evidence_id strings copied from evidence_json")
    status_label: str = dspy.OutputField(desc="One of: VERIFIED, BLOCKED, NEEDS_REVIEW")


def resolve_live_model_id(base_url: str) -> str:
    url = base_url.rstrip("/") + "/models"
    with urllib.request.urlopen(url, timeout=10) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    models = data.get("data") or []
    if not models or not models[0].get("id"):
        raise RuntimeError(f"NO_LIVE_MODEL_ON:{url}")
    return str(models[0]["id"])


DEFAULT_BATCH: list[dict[str, Any]] = [
    {
        "task_id": "eg2-8100-promotion",
        "question": "What collection is :8100 serving and what was its measured Recall@10?",
        "evidence": [
            {"evidence_id": "ev:8100-health", "fact": "GET :8100/health reports healthy, READY_EG2, collection=codebase_chunks_eg2_768_turbo8_b2f3f976 (223,539 indexed, green)."},
            {"evidence_id": "ev:ef-sweep", "fact": "ef=128, rescore=true, oversampling=2.0 measured 1.000 Recall@10, 3.07ms P50, 3.67ms P95."},
        ],
    },
    {
        "task_id": "rf56-sibling-canary",
        "question": "Did both b2f3f976 sibling chunks survive fusion with one vote per logical lane?",
        "evidence": [
            {"evidence_id": "ev:sib-canary", "fact": "SIBLING_CANARY_PASS: both 0000136c and 06920228 survived fuseSearchRuntimeCandidates with 1 dense vote and conflicting revision rejected before fusion."},
        ],
    },
    {
        "task_id": "bm25-hyphen-fix",
        "question": "How should hyphenated code identifiers be queried in PG18 ParadeDB BM25?",
        "evidence": [
            {"evidence_id": "ev:bm25-conj", "fact": "paradedb.match('content', term, conjunction_mode => true) returned 2/2 exact hits (20.231ms via idx_codebase_chunk_pgsearch_bm25), vs 0 via parse() and 24,121 via OR match()."},
        ],
    },
    {
        "task_id": "docpipe07-policy",
        "question": "Are the 2,272 linked ontology tuples admitted to canonical tables yet?",
        "evidence": [
            {"evidence_id": "ev:docpipe07", "fact": "PACKET granularity policy sealed; canonicalWritesPerformed=false; atlas_ontology_concepts=0 and atlas_ontology_tuples=0 awaiting per-row human review."},
        ],
    },
]


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--base-url", default=DEFAULT_BASE_URL)
    parser.add_argument("--max-tokens", type=int, default=256)
    parser.add_argument("--out", default=DEFAULT_OUT)
    args = parser.parse_args()

    model_id = resolve_live_model_id(args.base_url)
    lm = dspy.LM(
        model=f"openai/{model_id}",
        api_base=args.base_url,
        api_key="local",
        temperature=0.0,
        max_tokens=args.max_tokens,
        cache=False,
    )
    adapter = dspy.JSONAdapter(use_native_function_calling=False)
    predict = dspy.Predict(GroundedBatchSummarySignature)

    results: list[dict[str, Any]] = []
    t_all = time.perf_counter()
    with dspy.context(lm=lm, adapter=adapter):
        for item in DEFAULT_BATCH:
            allowed_ids = {e["evidence_id"] for e in item["evidence"]}
            calls_before = len(getattr(lm, "history", []) or [])
            t0 = time.perf_counter()
            pred = predict(
                task_id=item["task_id"],
                question=item["question"],
                evidence_json=json.dumps(item["evidence"]),
            )
            elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 1)
            calls_used = (len(getattr(lm, "history", []) or [])) - calls_before
            cited = list(pred.cited_ids or [])
            invalid_ids = [cid for cid in cited if cid not in allowed_ids]
            ok = calls_used == 1 and bool(cited) and not invalid_ids
            results.append({
                "taskId": item["task_id"],
                "passed": ok,
                "llmCalls": calls_used,
                "elapsedMs": elapsed_ms,
                "statusLabel": pred.status_label,
                "summary": pred.summary,
                "citedIds": cited,
                "invalidCitedIds": invalid_ids,
            })

    total_ms = round((time.perf_counter() - t_all) * 1000.0, 1)
    passed = sum(1 for r in results if r["passed"])
    receipt: dict[str, Any] = {
        "schema": "atlas.dspy35-ornith-batch.v1",
        "status": "BATCH_PASS" if passed == len(results) else "BATCH_PARTIAL",
        "canonicalAuthority": False,
        "writesPerformed": False,
        "dspyVersion": dspy.__version__,
        "baseUrl": args.base_url,
        "resolvedModelId": model_id,
        "useNativeFunctionCalling": False,
        "itemCount": len(results),
        "passedCount": passed,
        "totalElapsedMs": total_ms,
        "results": results,
    }
    receipt["sha256"] = "sha256:" + sha256(
        json.dumps(receipt, sort_keys=True, separators=(",", ":")).encode("utf-8")
    ).hexdigest()

    os.makedirs(os.path.dirname(args.out) or ".", exist_ok=True)
    with open(args.out, "w", encoding="utf-8") as f:
        json.dump(receipt, f, indent=2)
        f.write("\n")
    print(json.dumps(receipt, indent=2))


if __name__ == "__main__":
    main()
