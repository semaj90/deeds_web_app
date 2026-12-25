#!/usr/bin/env python3
"""ACEPKT-15 — Documentation corpus to symbol alignment (`PROPOSAL_ONLY`, read-only).

1. Recovers `docs/.okf/dev/manifest.json` + `.okf/manifest.yaml` capture recipes.
2. Reads `atlas_external_doc_pages` and `atlas_external_doc_chunks` inside
   `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; ... ROLLBACK` (GAN PG18 identity readback).
3. Verifies UTF-8 chunk byte spans (`start_byte`, `end_byte`, `chunk_checksum`) against
   source/chunk bytes without mutating any table.
4. Proposes exact-word-boundary `PROPOSAL_ONLY` symbol annotations for unannotated chunks
   matched against active `atlas_symbol_registry` declarations (zero fuzzy matching).
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
from pathlib import Path
from typing import Any, Mapping, Sequence

import psycopg
import yaml

REPO_ROOT = Path(__file__).resolve().parents[2]
DEV_MANIFEST_PATH = REPO_ROOT / "docs" / ".okf" / "dev" / "manifest.json"
OKF_MANIFEST_PATH = REPO_ROOT / ".okf" / "manifest.yaml"

_IDENT_RE = re.compile(r"\b[A-Za-z_][A-Za-z0-9_]{3,80}\b")


def verify_chunk_span_and_checksum_v1(chunk: Mapping[str, Any]) -> dict[str, Any]:
    text = str(chunk.get("text") or "")
    raw = text.encode("utf-8")
    start_b = chunk.get("start_byte")
    end_b = chunk.get("end_byte")
    span_valid = (
        isinstance(start_b, int)
        and isinstance(end_b, int)
        and not isinstance(start_b, bool)
        and not isinstance(end_b, bool)
        and start_b >= 0
        and end_b > start_b
    )
    span_length = (end_b - start_b) if span_valid else None
    text_byte_len = len(raw)
    computed_sha256 = hashlib.sha256(raw).hexdigest()
    stored_checksum = str(chunk.get("chunk_checksum") or "").replace("sha256:", "").strip()
    checksum_matches = bool(stored_checksum) and (stored_checksum == computed_sha256)
    return {
        "spanRangeValid": span_valid,
        "spanLengthBytes": span_length,
        "textByteLength": text_byte_len,
        "spanMatchesTextLength": bool(span_valid and span_length == text_byte_len),
        "checksumMatches": checksum_matches,
        "computedSha256": f"sha256:{computed_sha256}",
    }


def propose_symbol_annotations_for_chunk_v1(
    chunk: Mapping[str, Any],
    active_symbol_index: Mapping[str, list[dict[str, str]]],
    *,
    max_proposals_per_chunk: int = 8,
) -> list[dict[str, Any]]:
    """Exact-identifier match against active `atlas_symbol_registry` names (PROPOSAL_ONLY)."""
    text = str(chunk.get("text") or "")
    if not text:
        return []
    seen_tokens = set(_IDENT_RE.findall(text))
    proposals: list[dict[str, Any]] = []
    for tok in sorted(seen_tokens):
        matches = active_symbol_index.get(tok)
        if not matches:
            continue
        # Only emit unambiguous or bounded proposals; preserve exact match span inside chunk text
        m = re.search(rf"\b{re.escape(tok)}\b", text)
        if not m:
            continue
        byte_start = len(text[: m.start()].encode("utf-8"))
        byte_end = byte_start + len(tok.encode("utf-8"))
        proposals.append({
            "admission": "PROPOSAL_ONLY",
            "chunkId": str(chunk.get("chunk_id") or chunk.get("id")),
            "symbolName": tok,
            "matchedRegistryRows": matches[:3],
            "registryMatchCount": len(matches),
            "chunkLocalUtf8Span": {"startByte": byte_start, "endByte": byte_end},
            "canonicalAuthority": False,
        })
        if len(proposals) >= max_proposals_per_chunk:
            break
    return proposals


def recover_okf_manifests_v1(repo_root: Path = REPO_ROOT) -> dict[str, Any]:
    dev_path = repo_root / "docs" / ".okf" / "dev" / "manifest.json"
    okf_path = repo_root / ".okf" / "manifest.yaml"
    dev_sources: list[dict[str, Any]] = []
    dev_schema = None
    if dev_path.exists():
        data = json.loads(dev_path.read_text(encoding="utf-8"))
        dev_schema = data.get("schema_version")
        raw_sources = data.get("sources") or []
        if isinstance(raw_sources, dict):
            for k, v in raw_sources.items():
                dev_sources.append({"id": k, "recipe": v if isinstance(v, dict) else {"value": v}})
        elif isinstance(raw_sources, list):
            for idx, item in enumerate(raw_sources):
                if isinstance(item, dict):
                    pages = item.get("pages") if isinstance(item.get("pages"), list) else []
                    dev_sources.append({
                        "sourceId": str(item.get("source_id") or item.get("id") or f"source-{idx}"),
                        "title": item.get("title"),
                        "kind": item.get("kind"),
                        "domainClass": item.get("domain_class"),
                        "pageCount": len(pages),
                        "firstPage": pages[0] if pages else None,
                    })

    okf_entries: dict[str, Any] = {}
    if okf_path.exists():
        okf_yaml = yaml.safe_load(okf_path.read_text(encoding="utf-8")) or {}
        okf_entries = {
            "exists": True,
            "topKeys": sorted(okf_yaml.keys()) if isinstance(okf_yaml, dict) else [],
        }
    return {
        "devManifestPath": "docs/.okf/dev/manifest.json",
        "devManifestExists": dev_path.exists(),
        "devSchemaVersion": dev_schema,
        "devSourceRecipeCount": len(dev_sources),
        "devSourceSample": dev_sources[:10],
        "okfManifestPath": ".okf/manifest.yaml",
        "okfManifest": okf_entries,
    }


def run_acepkt15_alignment_v1(
    *,
    dsn: str | None = None,
    repo_root: Path = REPO_ROOT,
    chunk_limit: int = 200,
) -> dict[str, Any]:
    manifests = recover_okf_manifests_v1(repo_root)
    conn_str = dsn or os.environ.get("DATABASE_URL") or "postgresql://legal_admin:123456@127.0.0.1:5434/legal_ai_db"

    with psycopg.connect(conn_str) as conn:
        with conn.cursor() as cur:
            cur.execute("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY")
            cur.execute(
                "SELECT current_database(), current_user, current_schema(), "
                "current_setting('search_path'), current_setting('transaction_read_only')"
            )
            pg_identity = dict(
                zip(
                    ["current_database", "current_user", "current_schema", "search_path", "transaction_read_only"],
                    cur.fetchone(),
                )
            )
            if pg_identity["transaction_read_only"] != "on":
                raise RuntimeError("PG_READ_ONLY_GUARD_FAILED")

            cur.execute("SELECT COUNT(*)::bigint FROM public.atlas_external_doc_pages")
            total_pages = int(cur.fetchone()[0])

            cur.execute(
                """
                SELECT
                    COUNT(*)::bigint AS total_chunks,
                    COUNT(*) FILTER (WHERE symbols IS NULL OR cardinality(symbols) = 0)::bigint AS unannotated_symbols,
                    COUNT(*) FILTER (WHERE start_byte IS NOT NULL AND end_byte IS NOT NULL AND end_byte > start_byte)::bigint AS with_valid_byte_bounds
                FROM public.atlas_external_doc_chunks
                """
            )
            total_chunks, unannotated_symbols, with_valid_byte_bounds = [int(x) for x in cur.fetchone()]

            # Load active canonical symbol names (length >= 6, CamelCase or snake_case to avoid noisy English words)
            cur.execute(
                """
                SELECT stable_symbol_id, canonical_name, symbol_kind, created_from_source_ref
                FROM public.atlas_symbol_registry
                WHERE status = 'active'
                  AND char_length(canonical_name) >= 6
                  AND (canonical_name ~ '[A-Z].*[a-z]|[a-z].*[A-Z]|_')
                ORDER BY stable_symbol_id
                LIMIT 15000
                """
            )
            symbol_index: dict[str, list[dict[str, str]]] = {}
            for sid, cname, skind, sref in cur.fetchall():
                symbol_index.setdefault(str(cname), []).append({
                    "stableSymbolId": str(sid),
                    "symbolKind": str(skind or ""),
                    "sourceRef": str(sref or ""),
                })

            cur.execute(
                """
                SELECT c.id::text, c.chunk_id, c.text, c.start_byte, c.end_byte, c.chunk_checksum,
                       c.evidence_revision, p.product, p.title
                FROM public.atlas_external_doc_chunks c
                JOIN public.atlas_external_doc_pages p ON p.id = c.page_id
                WHERE c.symbols IS NULL OR cardinality(c.symbols) = 0
                ORDER BY c.id
                LIMIT %s
                """,
                (chunk_limit,),
            )
            sampled_chunks = cur.fetchall()
            cur.execute("ROLLBACK")

    spans_valid = 0
    spans_matching_text_len = 0
    checksums_matched = 0
    proposals: list[dict[str, Any]] = []
    chunks_with_proposals = 0

    for cid_uuid, chunk_id, text, sb, eb, csum, erev, product, title in sampled_chunks:
        row = {
            "id": cid_uuid,
            "chunk_id": chunk_id,
            "text": text,
            "start_byte": sb,
            "end_byte": eb,
            "chunk_checksum": csum,
        }
        v = verify_chunk_span_and_checksum_v1(row)
        spans_valid += int(v["spanRangeValid"])
        spans_matching_text_len += int(v["spanMatchesTextLength"])
        checksums_matched += int(v["checksumMatches"])
        chunk_props = propose_symbol_annotations_for_chunk_v1(row, symbol_index, max_proposals_per_chunk=5)
        if chunk_props:
            chunks_with_proposals += 1
            for p in chunk_props:
                p["product"] = product
                p["pageTitle"] = title
                p["evidenceRevision"] = erev
                proposals.append(p)

    report = {
        "schema": "atlas.acepkt15-doc-symbol-alignment.v1",
        "taskId": "ACEPKT-15",
        "admission": "PROPOSAL_ONLY",
        "canonicalAuthority": False,
        "writesPerformed": False,
        "pgIdentity": pg_identity,
        "manifests": manifests,
        "corpusTotals": {
            "totalExternalDocPages": total_pages,
            "totalExternalDocChunks": total_chunks,
            "unannotatedSymbolChunks": unannotated_symbols,
            "chunksWithValidByteBounds": with_valid_byte_bounds,
            "activeRegistrySymbolsIndexed": len(symbol_index),
        },
        "sampleVerification": {
            "sampledUnannotatedChunks": len(sampled_chunks),
            "spanRangeValidCount": spans_valid,
            "spanMatchesTextLengthCount": spans_matching_text_len,
            "checksumMatchedCount": checksums_matched,
            "chunksWithSymbolProposals": chunks_with_proposals,
            "totalSymbolProposalsEmitted": len(proposals),
        },
        "sampleProposals": proposals[:25],
    }
    raw = json.dumps(report, sort_keys=True, separators=(",", ":")).encode("utf-8")
    report["reportSha256"] = "sha256:" + hashlib.sha256(raw).hexdigest()
    return report


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="ACEPKT-15 read-only OKF doc corpus to symbol alignment.")
    parser.add_argument("--out", type=Path, default=None)
    parser.add_argument("--chunk-limit", type=int, default=200)
    args = parser.parse_args(argv)
    report = run_acepkt15_alignment_v1(chunk_limit=args.chunk_limit)
    if args.out is not None:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    summary = {k: v for k, v in report.items() if k != "sampleProposals"}
    summary["sampleProposalCountIncluded"] = len(report["sampleProposals"])
    print(json.dumps(summary, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
