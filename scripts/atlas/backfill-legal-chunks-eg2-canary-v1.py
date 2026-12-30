#!/usr/bin/env python3
"""Bounded 100-chunk dry-run/canary script for public.legal_chunks_eg2_embeddings.

Safety contract:
- Default mode is STRICT READ-ONLY `--dry-run` (`REPEATABLE READ READ ONLY`).
- Never modifies public.legal_chunks.embedding (legacy EG1 vectors remain untouched).
- Never cuts over /api/statutes/search, /api/precedents/search, or /api/glossary/search.
- Never writes placeholder, hash, or zero vectors; `--apply` fails closed without
  `ATLAS_LEGAL_EG2_BACKFILL_AUTHORIZED=1`, a verified live EG2 TRT-RTX worker on
  `--eg2-url`, an admitted `--model-revision`, and `--manifest` with its SHA-256.
- The worker must report `truncated_indices`; over-context rows abort the run unless
  `--quarantine` names a file, which records them and skips them on later runs.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import re
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

import psycopg

REPRESENTATION_ID_DEFAULT = "semantic_768_eg2_trt_rtx_v1"
AUTH_ENV = "ATLAS_LEGAL_EG2_BACKFILL_AUTHORIZED"
# Must equal the document revision the query side filters on (retrieval/eg2-codebase-query-v1.ts).
ADMITTED_MODEL_REVISIONS = frozenset({
    "eg2-trt-epcontext@sha256:ca64164a62f26ba55c5115f3d379f59e040adf5025c9ff3ade80c3b30e6027dd",
})
OVER_CONTEXT_RE = re.compile(r"OVER_CONTEXT_INPUTS:indices=\[([0-9, ]*)\]")
# The worker rejects long strings before tokenizing, with no batch positions.
CHAR_LIMIT_RE = re.compile(r"text exceeds (\d+) chars")
QUARANTINE_SCHEMA = "atlas.legal-eg2-quarantine.v1"

TABLE_CONFIGS: dict[str, dict[str, str]] = {
    "legal_chunks": {
        "source": "public.legal_chunks",
        "target": "public.legal_chunks_eg2_embeddings",
        "fk_col": "chunk_id",
        "text_col": "chunk_text",
    },
    "legal_glossary": {
        "source": "public.legal_glossary",
        "target": "public.legal_glossary_eg2_embeddings",
        "fk_col": "glossary_id",
        "text_col": "definition",
    },
}


def probe_eg2_endpoints(urls: dict[str, str], timeout_s: float = 3.0) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for name, url in urls.items():
        try:
            with urllib.request.urlopen(url, timeout=timeout_s) as resp:
                body = json.loads(resp.read().decode("utf-8"))
                out[name] = {
                    "reachable": resp.status == 200,
                    "httpStatus": resp.status,
                    "status": body.get("status"),
                    "provider": body.get("provider"),
                    "modelId": body.get("model_id"),
                    "embeddingDimension": body.get("embedding_dimension"),
                    "device": body.get("device"),
                }
        except Exception as err:
            out[name] = {"reachable": False, "httpStatus": 0, "error": str(err)[:120]}
    return out


def _load_dsn() -> str:
    env: dict[str, str] = {}
    for p in (Path(".env"), Path("sveltekit-frontend/.env")):
        if p.exists():
            for line in p.read_text(encoding="utf-8", errors="ignore").splitlines():
                line = line.strip()
                if line and not line.startswith("#") and "=" in line:
                    k, v = line.split("=", 1)
                    env.setdefault(k.strip(), v.strip().strip('"').strip("'"))
    return (
        os.environ.get("DATABASE_URL")
        or env.get("DATABASE_URL")
        or "postgresql://legal_admin:123456@127.0.0.1:5434/legal_ai_db"
    )


def _sha256_text(text: str) -> str:
    return "sha256:" + hashlib.sha256(text.encode("utf-8")).hexdigest()


def _sha256_hex(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def _format_pg_vector(vec: list[float]) -> str:
    return "[" + ",".join(f"{v:.8g}" for v in vec) + "]"


def _http_json(url: str, payload: dict[str, Any] | None = None, timeout_s: float = 60.0) -> dict[str, Any]:
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    headers = {"content-type": "application/json"} if payload is not None else {}
    req = urllib.request.Request(url, data=data, headers=headers, method="POST" if payload is not None else "GET")
    try:
        with urllib.request.urlopen(req, timeout=timeout_s) as resp:
            if getattr(resp, "status", 200) != 200:
                raise RuntimeError(f"EG2_HTTP_STATUS:{resp.status}")
            body = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as err:
        detail = err.read().decode("utf-8", errors="replace")[:500]
        raise RuntimeError(f"EG2_HTTP_STATUS:{err.code}:{detail}") from err
    if not isinstance(body, dict):
        raise ValueError("EG2_RESPONSE_NOT_OBJECT")
    return body


def _validate_manifest_binding(manifest_path: Path, expected_sha256: str) -> dict[str, str]:
    raw = manifest_path.read_bytes()
    actual = hashlib.sha256(raw).hexdigest()
    norm_expected = expected_sha256.removeprefix("sha256:").lower()
    if not norm_expected or actual != norm_expected:
        raise ValueError(f"EG2_MANIFEST_SHA256_MISMATCH:{actual}!={norm_expected}")
    payload = json.loads(raw.decode("utf-8"))
    if not isinstance(payload, dict) or not isinstance(payload.get("candidates"), list):
        raise ValueError("EG2_MANIFEST_INVALID")
    out: dict[str, str] = {}
    for item in payload["candidates"]:
        if not isinstance(item, dict):
            raise ValueError("EG2_MANIFEST_CANDIDATE_INVALID")
        row_id = str(item.get("chunk_id") or item.get("glossary_id") or "")
        input_sha = str(item.get("inputSha256") or "").removeprefix("sha256:").lower()
        if not row_id or len(input_sha) != 64:
            raise ValueError(f"EG2_MANIFEST_CANDIDATE_INCOMPLETE:{row_id}")
        if row_id in out:
            raise ValueError(f"EG2_DUPLICATE_ROW_ID:{row_id}")
        out[row_id] = input_sha
    return out


def _load_quarantine(path: Path | None) -> list[dict[str, str]]:
    if path is None or not path.exists():
        return []
    payload = json.loads(path.read_text(encoding="utf-8"))
    entries = payload.get("entries") if isinstance(payload, dict) else None
    if payload.get("schema") != QUARANTINE_SCHEMA or not isinstance(entries, list):
        raise ValueError(f"EG2_QUARANTINE_INVALID:{path}")
    if not all(isinstance(e, dict) and e.get("rowId") for e in entries):
        raise ValueError(f"EG2_QUARANTINE_ENTRY_INVALID:{path}")
    return entries


def _write_quarantine(path: Path, entries: list[dict[str, str]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps({"schema": QUARANTINE_SCHEMA, "entries": entries}, indent=2) + "\n", encoding="utf-8")
    os.replace(tmp, path)


def run_apply_rtx(
    *,
    dsn: str,
    table_key: str,
    limit: int,
    batch_size: int,
    representation_id: str,
    model_revision: str,
    eg2_url: str,
    out_path: Path | None,
    expected_artifact_manifest_sha256: str | None = None,
    expected_model_id: str | None = None,
    expected_lease_id: str | None = None,
    expected_manifest_hashes: dict[str, str] | None = None,
    reject_over_context: bool = True,
    sort_by_length: bool = False,
    commit_every: int = 0,
    quarantine_path: Path | None = None,
) -> dict[str, Any]:
    if model_revision not in ADMITTED_MODEL_REVISIONS:
        raise ValueError(f"EG2_MODEL_REVISION_NOT_ADMITTED:{model_revision}")
    if batch_size < 1 or batch_size > 8:
        raise ValueError(f"EG2_BATCH_SIZE_OUT_OF_RANGE:{batch_size}")
    if commit_every < 0:
        raise ValueError(f"EG2_COMMIT_EVERY_INVALID:{commit_every}")
    base_url = eg2_url.rstrip("/")
    health = _http_json(f"{base_url}/health", timeout_s=10.0)
    if health.get("status") != "ok":
        raise RuntimeError(f"EG2_WORKER_UNHEALTHY:{health.get('status')}")
    if health.get("provider_mode") != "trt_rtx":
        raise RuntimeError(f"EG2_PROVIDER_NOT_TRT_RTX:{health.get('provider_mode')}")
    if health.get("gpu_lease_valid") is not True or health.get("gpu_lease_error"):
        raise RuntimeError(f"EG2_GPU_LEASE_NOT_VALID:{health.get('gpu_lease_error') or 'invalid'}")
    if expected_lease_id and str(health.get("gpu_lease_id") or "") != expected_lease_id:
        raise RuntimeError("EG2_GPU_LEASE_ID_MISMATCH")
    if health.get("fallback_used") is not False:
        raise RuntimeError("EG2_CPU_FALLBACK_DETECTED")
    worker_model_id = str(health.get("model_id") or "")
    worker_manifest = str(health.get("artifact_manifest_sha256") or "")
    worker_instance_id = str(health.get("instance_id") or "")
    if not worker_model_id or not worker_manifest:
        raise RuntimeError("EG2_WORKER_IDENTITY_MISSING")
    if expected_model_id and worker_model_id != expected_model_id:
        raise RuntimeError(f"EG2_MODEL_ID_MISMATCH:{worker_model_id}!={expected_model_id}")
    if expected_artifact_manifest_sha256 and worker_manifest != expected_artifact_manifest_sha256:
        raise RuntimeError("EG2_ARTIFACT_MANIFEST_MISMATCH")

    cfg = TABLE_CONFIGS[table_key]
    src, tgt, fk_col, text_col = cfg["source"], cfg["target"], cfg["fk_col"], cfg["text_col"]
    t0 = time.perf_counter()
    inserted = 0
    already_present = 0
    truncated_total = 0
    inference_requests = 0
    min_norm = float("inf")
    max_norm = 0.0
    quarantine = _load_quarantine(quarantine_path)
    excluded = [e["rowId"] for e in quarantine]
    quarantined_now = 0
    exclude_sql = "AND NOT (lc.id::text = ANY(%s))" if excluded else ""

    with psycopg.connect(dsn) as conn:
        with conn.cursor() as cur:
            cur.execute(
                f"""
                SELECT lc.id::text, lc.{text_col}
                FROM {src} lc
                WHERE lc.{text_col} IS NOT NULL
                  AND length(trim(lc.{text_col})) > 0
                  AND NOT EXISTS (
                    SELECT 1 FROM {tgt} e
                    WHERE e.{fk_col} = lc.id
                      AND e.representation_id = %s
                      AND e.model_revision = %s
                  )
                  {exclude_sql}
                ORDER BY lc.id
                LIMIT %s
                """,
                (representation_id, model_revision, *([excluded] if excluded else []), limit),
            )
            rows = cur.fetchall()

        seen_ids: set[str] = set()
        for row_id, raw_text in rows:
            sid = str(row_id)
            if sid in seen_ids:
                raise ValueError(f"EG2_DUPLICATE_ROW_ID:{sid}")
            seen_ids.add(sid)
            if expected_manifest_hashes is not None:
                if sid not in expected_manifest_hashes:
                    raise PermissionError(f"EG2_UNAUTHORIZED_LEGAL_SOURCE:{sid}")
                actual_sha = _sha256_hex(str(raw_text).strip())
                if actual_sha != expected_manifest_hashes[sid]:
                    raise ValueError(f"EG2_SOURCE_REVISION_DRIFT:{sid}")

        if sort_by_length:
            # Group similar-length texts into microbatches to minimize TensorRT padding waste.
            rows = sorted(rows, key=lambda pair: (len(str(pair[1])), str(pair[0])))

        pending_writes: list[tuple[str, str, str, bool, str]] = []
        embed_ms_total = 0.0
        db_ms_total = 0.0

        def _flush_pending() -> None:
            nonlocal inserted, already_present, db_ms_total
            if not pending_writes:
                return
            t_db = time.perf_counter()
            try:
                with conn.cursor() as cur:
                    for row_id, content_hash, input_sha, is_trunc, vec_lit in pending_writes:
                        cur.execute(
                            f"""
                            INSERT INTO {tgt}
                              ({fk_col}, representation_id, model_revision, content_hash, input_sha256,
                               input_truncated, embedding, embedding_fp32)
                            VALUES (%s::uuid, %s, %s, %s, %s, %s, %s::halfvec(768), %s::vector(768))
                            ON CONFLICT ({fk_col}, representation_id, model_revision) DO NOTHING
                            """,
                            (row_id, representation_id, model_revision, content_hash, input_sha, is_trunc, vec_lit, vec_lit),
                        )
                        if cur.rowcount == 1:
                            inserted += 1
                        else:
                            already_present += 1
                conn.commit()
                pending_writes.clear()
                db_ms_total += (time.perf_counter() - t_db) * 1000.0
            except Exception:
                pending_writes.clear()
                conn.rollback()
                raise

        for start in range(0, len(rows), batch_size):
            chunk = rows[start : start + batch_size]
            t_emb = time.perf_counter()
            resp = None
            while chunk and resp is None:
                try:
                    resp = _http_json(
                        f"{base_url}/embed",
                        {
                            "texts": [str(text).strip() for _, text in chunk],
                            "dims": [768],
                            "reject_over_context": reject_over_context,
                            "expected_artifact_manifest_sha256": worker_manifest,
                            "expected_instance_id": worker_instance_id or None,
                        },
                        timeout_s=120.0,
                    )
                except RuntimeError as err:
                    match = OVER_CONTEXT_RE.search(str(err))
                    char_match = CHAR_LIMIT_RE.search(str(err))
                    if match:
                        reason = "OVER_CONTEXT"
                        over = {int(i) for i in match.group(1).split(",") if i.strip()}
                    elif char_match:
                        reason = "OVER_CHAR_LIMIT"
                        limit_chars = int(char_match.group(1))
                        over = {i for i, (_, text) in enumerate(chunk) if len(str(text).strip()) > limit_chars}
                    else:
                        raise
                    if not over or not all(0 <= i < len(chunk) for i in over):
                        raise
                    over_ids = [str(chunk[i][0]) for i in sorted(over)]
                    if quarantine_path is None:
                        raise ValueError(f"EG2_OVER_CONTEXT_REJECTED:{over_ids}") from err
                    for i in sorted(over):
                        quarantine.append({
                            "rowId": str(chunk[i][0]),
                            "inputSha256": _sha256_hex(str(chunk[i][1]).strip()),
                            "reason": reason,
                            "modelRevision": model_revision,
                        })
                    _write_quarantine(quarantine_path, quarantine)
                    quarantined_now += len(over)
                    chunk = [pair for i, pair in enumerate(chunk) if i not in over]
            embed_ms_total += (time.perf_counter() - t_emb) * 1000.0
            if resp is None:
                continue
            if str(resp.get("model_id") or "") != worker_model_id:
                raise RuntimeError("EG2_MODEL_ID_DRIFT")
            if str(resp.get("artifact_manifest_sha256") or "") != worker_manifest:
                raise RuntimeError("EG2_ARTIFACT_MANIFEST_DRIFT")
            if resp.get("count") != len(chunk):
                raise ValueError(f"EG2_COUNT_MISMATCH:{resp.get('count')}!={len(chunk)}")
            vecs = (resp.get("embeddings") or {}).get("768")
            if not isinstance(vecs, list) or len(vecs) != len(chunk):
                raise ValueError("EG2_VEC768_MISSING_OR_COUNT_MISMATCH")
            reported = resp.get("truncated_indices")
            if not isinstance(reported, list) or not all(
                type(i) is int and 0 <= i < len(chunk) for i in reported
            ):
                raise ValueError("EG2_TRUNCATION_EVIDENCE_MISSING")
            trunc_indices = set(reported)
            if reject_over_context and trunc_indices:
                raise ValueError(f"EG2_OVER_CONTEXT_REJECTED:{sorted(trunc_indices)}")
            truncated_total += len(trunc_indices)
            inference_requests += 1

            validated: list[tuple[str, str, str, bool, str]] = []
            for idx, ((row_id, raw_text), raw_vec) in enumerate(zip(chunk, vecs)):
                if not isinstance(raw_vec, list) or len(raw_vec) != 768:
                    raise ValueError(f"EG2_DIM_MISMATCH:{row_id}")
                vec: list[float] = []
                for val in raw_vec:
                    if isinstance(val, bool) or not isinstance(val, (int, float)):
                        raise ValueError(f"EG2_NON_NUMERIC:{row_id}")
                    fval = float(val)
                    if not math.isfinite(fval):
                        raise ValueError(f"EG2_NON_FINITE:{row_id}")
                    vec.append(fval)
                norm = math.sqrt(sum(x * x for x in vec))
                if norm == 0.0:
                    raise ValueError(f"EG2_ZERO_NORM:{row_id}")
                if not (0.98 <= norm <= 1.02):
                    raise ValueError(f"EG2_NORM_OUT_OF_RANGE:{row_id}:{norm:.6f}")
                min_norm = min(min_norm, norm)
                max_norm = max(max_norm, norm)
                digest = _sha256_hex(str(raw_text).strip())
                validated.append((str(row_id), digest, digest, idx in trunc_indices, _format_pg_vector(vec)))

            pending_writes.extend(validated)
            if commit_every == 0 or len(pending_writes) >= commit_every:
                _flush_pending()

        _flush_pending()

        with conn.cursor() as cur:
            cur.execute(
                f"SELECT COUNT(*) FROM {tgt} WHERE representation_id = %s AND model_revision = %s",
                (representation_id, model_revision),
            )
            total_after = int(cur.fetchone()[0])

    elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 2)
    receipt: dict[str, Any] = {
        "schema": "atlas.legal-eg2-backfill-apply.v1",
        "mode": "APPLY_TRT_RTX",
        "writesPerformed": True,
        "canonicalTable": src,
        "targetSidecar": tgt,
        "representationId": representation_id,
        "modelRevision": model_revision,
        "workerModelId": worker_model_id,
        "workerInstanceId": worker_instance_id,
        "artifactManifestSha256": worker_manifest,
        "ortProfilePrefix": health.get("ort_profile_prefix"),
        "gpuLeaseId": health.get("gpu_lease_id"),
        "gpuLeaseGeneration": health.get("gpu_lease_generation"),
        "rejectOverContext": reject_over_context,
        "sortByLength": sort_by_length,
        "commitEvery": commit_every,
        "codebaseGrantReused": False,
        "legalGrantOwnerStatus": "DEDICATED_LEGAL_GRANT_TABLE_NOT_PRESENT_ENV_AND_LEASE_GATED",
        "selected": len(rows),
        "inserted": inserted,
        "alreadyPresent": already_present,
        "truncated": truncated_total,
        "quarantined": quarantined_now,
        "quarantineExcludedAtStart": len(excluded),
        "nonFiniteCount": 0,
        "normRange768": [round(min_norm, 7), round(max_norm, 7)] if inserted or already_present else None,
        "inferenceRequests": inference_requests,
        "batchSize": batch_size,
        "totalRowsInSidecarAfter": total_after,
        "elapsedMs": elapsed_ms,
        "embedMs": round(embed_ms_total, 2),
        "dbMs": round(db_ms_total, 2),
        "chunksPerSec": round(len(rows) / (elapsed_ms / 1000.0), 2) if elapsed_ms > 0 and rows else 0.0,
        "productionCutover": False,
        "canonicalAuthority": False,
    }
    if out_path is not None:
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(json.dumps(receipt, indent=2) + "\n", encoding="utf-8")
    return receipt


def run_dry_run(
    *,
    dsn: str,
    table_key: str,
    limit: int,
    representation_id: str,
    model_revision: str,
    probe_eg2: bool,
    out_path: Path | None,
    quarantine_path: Path | None = None,
) -> dict[str, Any]:
    cfg = TABLE_CONFIGS[table_key]
    src, tgt, fk_col, text_col = cfg["source"], cfg["target"], cfg["fk_col"], cfg["text_col"]
    excluded = [e["rowId"] for e in _load_quarantine(quarantine_path)]
    exclude_sql = "AND NOT (lc.id::text = ANY(%s))" if excluded else ""
    select_params = (representation_id, *([excluded] if excluded else []), limit)
    with psycopg.connect(dsn) as conn:
        with conn.cursor() as cur:
            cur.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
            cur.execute(f"SELECT COUNT(*) FROM {src}")
            total_rows = int(cur.fetchone()[0])
            cur.execute(
                f"SELECT COUNT(*) FROM {tgt} WHERE representation_id = %s",
                (representation_id,),
            )
            already_embedded = int(cur.fetchone()[0])
            if table_key == "legal_chunks":
                cur.execute(
                    f"""
                    SELECT lc.id::text, lc.{text_col},
                           ln.document_id::text, ln.version_id::text, ln.citation_label, ln.ordinal, ln.heading,
                           lc.page_start, lc.page_end, lc.char_start, lc.char_end,
                           lc.char_offset_unit, lc.parser_revision, lc.chunk_hash
                    FROM {src} lc
                    LEFT JOIN public.legal_nodes ln ON ln.id = lc.legal_node_id
                    WHERE lc.{text_col} IS NOT NULL
                      AND length(trim(lc.{text_col})) > 0
                      AND NOT EXISTS (
                        SELECT 1 FROM {tgt} e
                        WHERE e.{fk_col} = lc.id
                          AND e.representation_id = %s
                      )
                      {exclude_sql}
                    ORDER BY lc.id
                    LIMIT %s
                    """,
                    select_params,
                )
            else:
                cur.execute(
                    f"""
                    SELECT lc.id::text, lc.{text_col}, lc.term, lc.category, lc.jurisdiction, lc.sources
                    FROM {src} lc
                    WHERE lc.{text_col} IS NOT NULL
                      AND length(trim(lc.{text_col})) > 0
                      AND NOT EXISTS (
                        SELECT 1 FROM {tgt} e
                        WHERE e.{fk_col} = lc.id
                          AND e.representation_id = %s
                      )
                      {exclude_sql}
                    ORDER BY lc.id
                    LIMIT %s
                    """,
                    select_params,
                )
            rows = cur.fetchall()

    candidates: list[dict[str, Any]] = []
    for row in rows:
        row_id, text = row[0], row[1]
        trimmed = str(text).strip()
        item: dict[str, Any] = {
            fk_col: str(row_id),
            "byteLength": len(str(text).encode("utf-8")),
            "contentHash": _sha256_text(trimmed),
            "inputSha256": _sha256_text(trimmed),
        }
        if table_key == "legal_chunks" and len(row) >= 14:
            item["legalMetadata"] = {
                "documentId": row[2],
                "versionId": row[3],
                "citationLabel": row[4],
                "ordinal": row[5],
                "heading": row[6],
                "pageStart": row[7],
                "pageEnd": row[8],
                "charStart": row[9],
                "charEnd": row[10],
                "charOffsetUnit": row[11],
                "parserRevision": row[12],
                "chunkHash": row[13],
            }
        elif table_key == "legal_glossary" and len(row) >= 6:
            item["legalMetadata"] = {
                "term": row[2],
                "category": row[3],
                "jurisdiction": row[4],
                "sources": row[5],
            }
        candidates.append(item)

    manifest: dict[str, Any] = {
        "schema": "atlas.legal-eg2-backfill-canary.v1",
        "mode": "DRY_RUN_READ_ONLY",
        "writesPerformed": False,
        "canonicalTable": src,
        "targetSidecar": tgt,
        "representationId": representation_id,
        "modelRevision": model_revision or None,
        "codebaseGrantReused": False,
        "legalGrantOwnerStatus": "DEDICATED_LEGAL_GRANT_TABLE_NOT_PRESENT_ENV_AND_LEASE_GATED",
        "totalSourceRows": total_rows,
        "alreadyEmbeddedInSidecar": already_embedded,
        "selectedCandidateCount": len(candidates),
        "quarantineExcluded": len(excluded),
        "candidates": candidates,
        "productionCutover": False,
    }
    if probe_eg2:
        manifest["eg2Endpoints"] = probe_eg2_endpoints({
            "eg2Go8097": "http://127.0.0.1:8097/health",
            "eg2Cpu8094": "http://127.0.0.1:8094/health",
            "eg2Trt18094": "http://127.0.0.1:18094/health",
        })
    manifest["manifestSha256"] = _sha256_text(
        json.dumps(manifest, sort_keys=True, separators=(",", ":"))
    )
    if out_path is not None:
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    return manifest


def main() -> int:
    parser = argparse.ArgumentParser(description="Legal EG2 backfill canary (dry-run default)")
    parser.add_argument("--table", choices=sorted(TABLE_CONFIGS.keys()), default="legal_chunks")
    parser.add_argument("--limit", type=int, default=100)
    parser.add_argument("--representation-id", default=REPRESENTATION_ID_DEFAULT)
    parser.add_argument("--model-revision", default="")
    parser.add_argument("--eg2-url", default="http://127.0.0.1:18094")
    parser.add_argument("--batch-size", type=int, default=4)
    parser.add_argument("--manifest", default=None)
    parser.add_argument("--manifest-sha256", default=None)
    parser.add_argument("--expected-artifact-manifest-sha256", default=None)
    parser.add_argument("--expected-model-id", default=None)
    parser.add_argument("--expected-lease-id", default=None)
    parser.add_argument("--sort-by-length", action="store_true")
    parser.add_argument("--commit-every", type=int, default=0)
    parser.add_argument("--probe-eg2", action="store_true")
    parser.add_argument("--quarantine", default=None,
                        help="JSON list of over-context rows: skipped on select, appended on apply")
    parser.add_argument("--apply", action="store_true")
    parser.add_argument("--out", default=None)
    args = parser.parse_args()

    out_path = Path(args.out) if args.out else None
    quarantine_path = Path(args.quarantine) if args.quarantine else None
    if args.apply:
        if os.environ.get(AUTH_ENV) != "1":
            print(f"REFUSED: {AUTH_ENV}=1 required for --apply", file=sys.stderr)
            return 2
        if args.model_revision.strip() not in ADMITTED_MODEL_REVISIONS:
            print("REFUSED: --model-revision must be an admitted EG2 document revision", file=sys.stderr)
            return 2
        if not args.manifest or not args.manifest_sha256:
            print("REFUSED: --manifest and --manifest-sha256 are required for --apply", file=sys.stderr)
            return 2
        manifest_hashes = _validate_manifest_binding(Path(args.manifest), args.manifest_sha256)
        receipt = run_apply_rtx(
            dsn=_load_dsn(),
            table_key=args.table,
            limit=max(1, min(args.limit, 10000)),
            batch_size=args.batch_size,
            representation_id=args.representation_id,
            model_revision=args.model_revision.strip(),
            eg2_url=args.eg2_url,
            out_path=out_path,
            expected_artifact_manifest_sha256=args.expected_artifact_manifest_sha256,
            expected_model_id=args.expected_model_id,
            expected_lease_id=args.expected_lease_id,
            expected_manifest_hashes=manifest_hashes,
            sort_by_length=args.sort_by_length,
            commit_every=args.commit_every,
            quarantine_path=quarantine_path,
        )
        print(json.dumps(receipt, indent=2))
        return 0

    manifest = run_dry_run(
        dsn=_load_dsn(),
        table_key=args.table,
        limit=max(1, min(args.limit, 1000)),
        representation_id=args.representation_id,
        model_revision=args.model_revision,
        probe_eg2=args.probe_eg2,
        out_path=out_path,
        quarantine_path=quarantine_path,
    )
    print(json.dumps({
        "mode": manifest["mode"],
        "canonicalTable": manifest["canonicalTable"],
        "targetSidecar": manifest["targetSidecar"],
        "totalSourceRows": manifest["totalSourceRows"],
        "alreadyEmbeddedInSidecar": manifest["alreadyEmbeddedInSidecar"],
        "selectedCandidateCount": manifest["selectedCandidateCount"],
        "representationId": manifest["representationId"],
        **({"eg2Endpoints": manifest["eg2Endpoints"]} if "eg2Endpoints" in manifest else {}),
        "manifestSha256": manifest["manifestSha256"],
        "out": str(out_path) if out_path else None,
    }, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
