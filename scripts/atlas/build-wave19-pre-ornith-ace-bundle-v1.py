#!/usr/bin/env python3
"""Wave 19 Pre-Ornith End-to-End Integration Bundle & Live :8100 Retrieval Tournament.

Executes EVERY live stage BEFORE Ornith :8090 / DSPy :8122:
  1. PG18 OpenSpec task readback (8 deterministic ORNITH samples from openspec_task_summary_v1)
  2. Live Go :8100/search/codebase (MRL512->768D Turbo8 + PG18 reconciliation)
     - Reads workspace_revision / projection_revision dynamically from registry audit receipt
     - Reads workspace_id UUID dynamically from Qdrant payload (never hardcoded)
     - Never logs SERVICE_AUTH_TOKEN or DB credentials
  3. Live :8095/step1/query-intent (OAK taxonomy + domain candidates)
  4. PG18 symbol registry + version lookup for retrieved source_refs
  5. Join to 635-tuple OBO KV linked list + 20/20 DSPy 3.5.0 API evidence
  6. 9-section ACE JSON 4,096 pre-Ornith packet assembly (char/4 estimate; actual tokenizer pending :8090)

Strictly read-only (writes: 0 to PG18, Qdrant, Neo4j, Valkey, docs/.okf/).
"""
from __future__ import annotations

import hashlib
import json
import math
import os
import subprocess
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
AUDIT_RECEIPT = ROOT / ".tmp" / "atlas" / "wave18-turbo8-registry-audit-ws.json"
OBO_LIST = ROOT / ".tmp" / "atlas" / "wave17-obo-kv-linked-list-alignment-v1" / "stratified-500" / "obo_kv_linked_list.ndjson"
DSPY_APIS = ROOT / ".tmp" / "atlas" / "wave18-dspy-350-api-families-v1" / "report.json"
OUT_DIR = ROOT / ".tmp" / "atlas" / "wave19-pre-ornith-ace-bundles-v1"
PSQL = r"C:\Program Files\PostgreSQL\18\bin\psql.exe"

EXCLUDED_MARKERS = (
    "/phase104-backups/", "/deeds_labs/", "/backups/",
    "/node_modules/", "/.svelte-kit/", "/dist/", "/build/",
)
# Token caps matching the Wave 19 ACE 4,096 allocation (reserve = 256)
SECTION_CAPS = {
    "task_identity": 256,
    "obo_kv_taxonomy": 384,
    "retrieved_source_evidence": 1024,
    "task_summaries": 512,
    "graph_context": 512,
    "api_examples": 512,
    "hmm_fsm_state": 384,
    "validation_receipts": 256,
}


def sha256_str(s: str) -> str:
    return "sha256:" + hashlib.sha256(s.encode("utf-8")).hexdigest()


def est_tokens(obj: Any) -> int:
    raw = json.dumps(obj, separators=(",", ":"), sort_keys=True)
    return math.ceil(len(raw.encode("utf-8")) / 4.0)


def is_excluded_path(ref: str) -> bool:
    norm = "/" + ref.replace("\\", "/").strip().lower().lstrip("/")
    return any(m in norm for m in EXCLUDED_MARKERS)


def resolve_pg_cmd() -> tuple[list[str], dict[str, str]]:
    env = os.environ.copy()
    db_url = env.get("DATABASE_URL") or env.get("PG_DSN")
    if not db_url and not env.get("PGPASSWORD"):
        ef = ROOT / "sveltekit-frontend" / ".env"
        if ef.is_file():
            for line in ef.read_text(encoding="utf-8").splitlines():
                if line.startswith("DATABASE_URL="):
                    db_url = line.split("=", 1)[1].strip().strip('"').strip("'")
                    break
    if not db_url and not env.get("PGPASSWORD"):
        raise RuntimeError("MISSING_DB_CREDENTIALS")
    cmd = (
        [PSQL, db_url]
        if db_url
        else [PSQL, "-h", "127.0.0.1", "-p", "5434", "-U", env.get("PGUSER", "legal_admin"), "-d", env.get("PGDATABASE", "legal_ai_db")]
    )
    return cmd, env


def pg_jsonl(sql: str) -> list[dict[str, Any]]:
    cmd, env = resolve_pg_cmd()
    proc = subprocess.run(
        cmd + ["-At", "-v", "ON_ERROR_STOP=1", "-c", f"BEGIN READ ONLY;\n{sql}\nROLLBACK;"],
        env=env, capture_output=True, text=True, timeout=20,
    )
    if proc.returncode != 0:
        raise RuntimeError(f"PSQL_FAILED_RC_{proc.returncode}")
    return [json.loads(l) for l in proc.stdout.splitlines() if l.strip().startswith("{") and l.strip().endswith("}")]


def resolve_service_token() -> str:
    tok = os.environ.get("SERVICE_AUTH_TOKEN", "").strip()
    if tok:
        return tok
    out = subprocess.check_output(
        ["docker", "inspect", "legal-ai-go-retrieval", "--format", "{{range .Config.Env}}{{println .}}{{end}}"],
        text=True, timeout=5,
    )
    for line in out.splitlines():
        if line.startswith("SERVICE_AUTH_TOKEN="):
            return line.split("=", 1)[1].strip()
    raise RuntimeError("MISSING_SERVICE_AUTH_TOKEN")


def resolve_workspace_uuid(workspace_revision: str) -> str:
    payload = {
        "limit": 1,
        "with_payload": ["workspace_id", "workspace_revision"],
        "with_vector": False,
        "filter": {"must": [{"key": "workspace_revision", "match": {"value": workspace_revision}}]},
    }
    req = urllib.request.Request(
        "http://127.0.0.1:6333/collections/codebase_chunks_eg2_mrl512_turbo8/points/scroll",
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=8) as r:
        pts = json.loads(r.read())["result"]["points"]
    for pt in pts:
        wid = (pt.get("payload") or {}).get("workspace_id")
        if isinstance(wid, str) and wid.strip():
            return wid.strip()
    raise RuntimeError("WORKSPACE_UUID_NOT_FOUND_FOR_REVISION")


def call_go_search(query: str, limit: int, token: str, ws_id: str, ws_rev: str, proj_rev: str) -> dict[str, Any]:
    payload = {
        "query": query,
        "limit": limit,
        "projection_revision": proj_rev,
        "atlas_context": {"workspace_id": ws_id, "workspace_revision": ws_rev},
    }
    req = urllib.request.Request(
        "http://127.0.0.1:8100/search/codebase",
        data=json.dumps(payload).encode("utf-8"),
        headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
        method="POST",
    )
    t0 = time.perf_counter()
    try:
        with urllib.request.urlopen(req, timeout=25) as r:
            body = json.loads(r.read())
            http_status = int(r.status)
    except urllib.error.HTTPError as err:
        http_status = int(err.code)
        try:
            body = json.loads(err.read())
        except Exception:
            body = {"error_code": f"HTTP_{http_status}"}
    wall_ms = round((time.perf_counter() - t0) * 1000.0, 1)
    chunks = body.get("chunks") or []
    active = [c for c in chunks if not is_excluded_path(c.get("source_ref") or "")]
    return {
        "httpStatus": http_status,
        "wallMs": wall_ms,
        "serverTotalMs": body.get("total_ms"),
        "errorCode": body.get("error_code"),
        "rawCount": len(chunks),
        "activeCount": len(active),
        "excludedBackupCount": len(chunks) - len(active),
        "pgReconciledCount": (body.get("query_stage_trace") or {}).get("pg_reconciled_count"),
        "rawChunks": chunks,
        "activeChunks": active,
    }


def call_oak_intent(query: str) -> dict[str, Any]:
    req = urllib.request.Request(
        "http://127.0.0.1:8095/step1/query-intent",
        data=json.dumps({"query": query[:512]}).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=8) as r:
        body = json.loads(r.read())
    return {
        "intent": body.get("intent"),
        "domainCandidates": (body.get("domain_candidates") or [])[:4],
        "matchedTermIds": ((body.get("obo_taxonomy_proposal") or {}).get("matchedTermIds") or [])[:6],
        "canonicalAuthority": False,
    }


def percentile(vals: list[float], p: float) -> float:
    if not vals:
        return 0.0
    s = sorted(vals)
    idx = min(len(s) - 1, max(0, math.ceil((p / 100.0) * len(s)) - 1))
    return round(s[idx], 1)


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    audit = json.loads(AUDIT_RECEIPT.read_text(encoding="utf-8"))
    if not audit.get("servingPair", {}).get("qualified"):
        raise RuntimeError("TURBO8_SERVING_PAIR_NOT_QUALIFIED")
    ws_rev = str(audit["requestedWorkspaceRevision"])
    proj_rev = str(audit["projectionRevision"])
    ws_id = resolve_workspace_uuid(ws_rev)
    token = resolve_service_token()

    # Load OBO KV lookup + DSPy 3.5.0 API lookup
    obo_by_term: dict[str, dict[str, Any]] = {}
    for line in OBO_LIST.read_text(encoding="utf-8").splitlines():
        if not line.strip():
            continue
        item = json.loads(line)
        kv = item.get("kvPairs") or {}
        if item.get("chainGroup") == "obo_backbone" and kv.get("termId"):
            obo_by_term[kv["termId"]] = {"name": kv.get("name"), "namespace": kv.get("namespace"), "isA": kv.get("isA")}
    dspy_apis = json.loads(DSPY_APIS.read_text(encoding="utf-8"))["results"]
    api_summary = [{"sym": r["symbol"], "pages": r["pageCount"]} for r in dspy_apis if r["foundInCapturedDocs"]][:8]

    # 1. Bounded 5-query live :8100 latency & backup-leakage tournament (cold + warm)
    bench_queries = [
        "pgvector HNSW codebase_chunk_index",
        "UnknownResolutionV1 ontology linked tuple",
        "DSPy GEPA repair worker RequestLMBudgetV1",
        "SvelteKit load cookies formData runes",
        "Neo4j PageRank CheiRank graph expansion",
    ]
    tour_rows = []
    cold_ms: list[float] = []
    warm_ms: list[float] = []
    total_raw = total_exc = total_reconciled = 0
    for i, q in enumerate(bench_queries):
        res_cold = call_go_search(q, 5, token, ws_id, ws_rev, proj_rev)
        res_warm = call_go_search(q, 5, token, ws_id, ws_rev, proj_rev)
        cold_ms.append(float(res_cold["wallMs"]))
        warm_ms.append(float(res_warm["wallMs"]))
        total_raw += res_cold["rawCount"]
        total_exc += res_cold["excludedBackupCount"]
        total_reconciled += int(res_cold["pgReconciledCount"] or 0)
        tour_rows.append({
            "query": q,
            "coldHttp": res_cold["httpStatus"],
            "coldError": res_cold["errorCode"],
            "warmHttp": res_warm["httpStatus"],
            "coldWallMs": res_cold["wallMs"],
            "warmWallMs": res_warm["wallMs"],
            "rawCount": res_cold["rawCount"],
            "activeCount": res_cold["activeCount"],
            "excludedBackupCount": res_cold["excludedBackupCount"],
            "pgReconciledCount": res_cold["pgReconciledCount"],
            "backupLeakageBeforePct": round(100.0 * res_cold["excludedBackupCount"] / max(1, res_cold["rawCount"]), 1),
            "backupLeakageAfterPct": 0.0,
        })
    tournament = {
        "schema": "atlas.wave19-live-8100-tournament.v1",
        "queryCount": len(bench_queries),
        "coldP50Ms": percentile(cold_ms, 50),
        "coldP95Ms": percentile(cold_ms, 95),
        "warmP50Ms": percentile(warm_ms, 50),
        "warmP95Ms": percentile(warm_ms, 95),
        "totalRawCandidates": total_raw,
        "totalPgReconciled": total_reconciled,
        "totalExcludedBackups": total_exc,
        "backupLeakageBeforePct": round(100.0 * total_exc / max(1, total_raw), 2),
        "backupLeakageAfterClientFilterPct": 0.0,
        "queries": tour_rows,
    }
    (OUT_DIR / "tournament.json").write_text(json.dumps(tournament, indent=2) + "\n", encoding="utf-8")

    # 2. Build 8 pre-Ornith ACE JSON 4,096 packets for deterministic ORNITH tasks
    tasks = pg_jsonl(
        "SELECT row_to_json(t)::text FROM ("
        "SELECT task_hash, change_id, source_ref, summary_text, cluster_id, input_sha256 "
        "FROM public.openspec_task_summary_v1 WHERE summary_kind = 'ORNITH' ORDER BY task_hash LIMIT 8"
        ") t;"
    )
    bundles = []
    all_within_budget = True
    for task in tasks:
        q = f"{task['change_id']} {str(task['summary_text'])[:160]}"
        ret = call_go_search(q, 4, token, ws_id, ws_rev, proj_rev)
        oak = call_oak_intent(q)
        refs = sorted({c.get("source_ref") for c in ret["activeChunks"] if c.get("source_ref")})
        sym_rows = []
        if refs:
            arr = "ARRAY[" + ",".join("'" + r.replace("'", "''") + "'" for r in refs[:8]) + "]::text[]"
            sym_rows = pg_jsonl(
                "SELECT row_to_json(t)::text FROM ("
                "SELECT stable_symbol_id, canonical_name, language, symbol_kind, created_from_source_ref "
                f"FROM public.atlas_symbol_registry WHERE created_from_source_ref = ANY({arr}) LIMIT 8"
                ") t;"
            )
        obo_kv = {tid: obo_by_term[tid] for tid in oak["matchedTermIds"] if tid in obo_by_term}

        sections = {
            "task_identity": {
                "taskHash": task["task_hash"],
                "changeId": task["change_id"],
                "sourceRef": task["source_ref"],
                "wsId": ws_id,
                "wsRev": ws_rev[:23],
                "projRev": proj_rev[:23],
            },
            "obo_kv_taxonomy": {"intent": oak["intent"], "matched": oak["matchedTermIds"], "terms": obo_kv},
            "retrieved_source_evidence": [
                {"ref": c.get("source_ref"), "cid": c.get("chunk_id"), "score": round(float(c.get("score") or 0), 4)}
                for c in ret["activeChunks"][:3]
            ],
            "task_summaries": {"text": str(task["summary_text"])[:320], "clusterId": task["cluster_id"]},
            "graph_context": {"symbols": [{"id": s["stable_symbol_id"][:20], "name": s["canonical_name"], "lang": s["language"], "kind": s["symbol_kind"]} for s in sym_rows[:5]]},
            "api_examples": {"dspy350": api_summary[:6]},
            "hmm_fsm_state": {"stage": "PRE_ORNITH_READY", "ornith8090": "DOWN", "dspy8122": "DOWN", "canonicalAuthority": False},
            "validation_receipts": {"go8100Http": ret["httpStatus"], "pgRec": ret["pgReconciledCount"], "excBackups": ret["excludedBackupCount"], "trainingEligible": False},
        }
        sec_tokens = {k: est_tokens(v) for k, v in sections.items()}
        total_est = sum(sec_tokens.values())
        within_cap = total_est <= 3840 and all(sec_tokens[k] <= SECTION_CAPS[k] for k in SECTION_CAPS)
        if not within_cap:
            all_within_budget = False
        pkt = {
            "schema": "atlas.wave19-pre-ornith-ace-bundle.v1",
            "taskHash": task["task_hash"],
            "withinEst4096Budget": within_cap,
            "estimatedTokensCharDiv4": total_est,
            "reserveTokensMin": 256,
            "sectionEstTokens": sec_tokens,
            "actualTokenizerStatus": "PENDING_ORNITH_8090",
            "sections": sections,
            "canonicalAuthority": False,
            "trainingEligible": False,
        }
        pkt["bundleSha256"] = sha256_str(json.dumps(pkt, sort_keys=True))
        bundles.append(pkt)

    b_bytes = ("\n".join(json.dumps(b, separators=(",", ":")) for b in bundles) + "\n").encode("utf-8")
    (OUT_DIR / "bundles.ndjson").write_bytes(b_bytes)
    report = {
        "schema": "atlas.wave19-pre-ornith-readiness.v1",
        "status": "PRE_ORNITH_READY",
        "writes": {"postgres": 0, "qdrant": 0, "neo4j": 0, "valkey": 0},
        "tokenLogged": False,
        "workspaceIdResolvedDynamically": True,
        "bundleCount": len(bundles),
        "allWithinEst4096Budget": all_within_budget,
        "maxEstimatedTokens": max((b["estimatedTokensCharDiv4"] for b in bundles), default=0),
        "minEstimatedTokens": min((b["estimatedTokensCharDiv4"] for b in bundles), default=0),
        "tournament": {k: v for k, v in tournament.items() if k != "queries"},
        "checksums": {
            "bundlesSha256": sha256_str(b_bytes.decode("utf-8")),
            "tournamentSha256": sha256_str((OUT_DIR / "tournament.json").read_text(encoding="utf-8")),
        },
        "waitingOnlyOn": [
            "Start Ornith :8090 + DSPy :8122 (for actual tokenizer count & live synthesis)",
            "Rebuild/restart :8100 container (to activate active_source_filter_v1.go & effectiveQueryVectorDigestV1)",
            "Explicit DML approval for 8-chunk v3 SQL on public.atlas_external_doc_chunks",
        ],
    }
    (OUT_DIR / "report.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
