#!/usr/bin/env python3
"""ACEPKT-16 — Read-only PG18 census of API signatures and parameters in `atlas_symbol_versions`.

Measures how many rows have `parameter_names`, `parameter_types`, `return_types`,
and `signature_normalized` populated — both overall and at a matching current disk
`source_revision` — BEFORE extracting anything new.

Strictly read-only (`BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; ... ROLLBACK`)
with full GAN database identity readback (`current_database`, `current_user`,
`current_schema`, `search_path`, `transaction_read_only = on`).
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
from typing import Any, Sequence

import psycopg

REPO_ROOT = Path(__file__).resolve().parents[2]


def _sha256_file(path: Path) -> str:
    return "sha256:" + hashlib.sha256(path.read_bytes()).hexdigest()


def _normalize_rev(rev: str | None) -> str:
    s = str(rev or "").strip()
    if not s:
        return ""
    return s if s.startswith("sha256:") else f"sha256:{s}"


def _resolve_repo_file(repo_root: Path, source_ref: str) -> Path | None:
    rel = source_ref.replace("\\", "/").lstrip("/")
    for candidate in (repo_root / rel, repo_root / "sveltekit-frontend" / rel):
        try:
            resolved = candidate.resolve()
            if resolved.is_relative_to(repo_root.resolve()) and resolved.is_file():
                return resolved
        except OSError:
            continue
    return None


def classify_symbol_version_row_v1(
    row: dict[str, Any],
    disk_revision: str | None,
) -> dict[str, Any]:
    row_rev = _normalize_rev(row.get("source_revision"))
    rev_matches_disk = bool(disk_revision and row_rev and row_rev == disk_revision)
    has_param_names = bool(row.get("parameter_names"))
    has_param_types = bool(row.get("parameter_types"))
    has_return_types = bool(row.get("return_types"))
    has_sig_norm = bool(str(row.get("signature_normalized") or "").strip())
    return {
        "revMatchesDisk": rev_matches_disk,
        "hasParamNames": has_param_names,
        "hasParamTypes": has_param_types,
        "hasReturnTypes": has_return_types,
        "hasAnySignatureField": has_param_names or has_param_types or has_return_types or has_sig_norm,
        "hasFullApiSignature": has_param_names and has_param_types and has_return_types,
    }


def run_acepkt16_census_v1(
    *,
    dsn: str | None = None,
    repo_root: Path = REPO_ROOT,
    sample_file_limit: int = 250,
) -> dict[str, Any]:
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

            cur.execute(
                """
                SELECT
                    COUNT(*)::bigint AS total_rows,
                    COUNT(*) FILTER (WHERE parameter_names IS NOT NULL AND cardinality(parameter_names) > 0)::bigint AS with_param_names,
                    COUNT(*) FILTER (WHERE parameter_types IS NOT NULL AND cardinality(parameter_types) > 0)::bigint AS with_param_types,
                    COUNT(*) FILTER (WHERE return_types IS NOT NULL AND cardinality(return_types) > 0)::bigint AS with_return_types,
                    COUNT(*) FILTER (WHERE signature_normalized IS NOT NULL AND btrim(signature_normalized) <> '')::bigint AS with_signature_normalized,
                    COUNT(*) FILTER (WHERE callable_metadata IS NOT NULL AND callable_metadata <> '{}'::jsonb)::bigint AS with_callable_metadata,
                    COUNT(*) FILTER (WHERE imports IS NOT NULL AND cardinality(imports) > 0)::bigint AS with_imports,
                    COUNT(*) FILTER (WHERE calls IS NOT NULL AND cardinality(calls) > 0)::bigint AS with_calls,
                    COUNT(DISTINCT source_ref)::bigint AS distinct_source_refs
                FROM public.atlas_symbol_versions
                """
            )
            agg_cols = [
                "totalRows", "withParamNames", "withParamTypes", "withReturnTypes",
                "withSignatureNormalized", "withCallableMetadata", "withImports",
                "withCalls", "distinctSourceRefs",
            ]
            overall = dict(zip(agg_cols, [int(x) for x in cur.fetchone()]))

            # Active registry join census
            cur.execute(
                """
                SELECT
                    COUNT(*)::bigint AS active_joined_rows,
                    COUNT(*) FILTER (WHERE v.parameter_names IS NOT NULL AND cardinality(v.parameter_names) > 0)::bigint,
                    COUNT(*) FILTER (WHERE v.parameter_types IS NOT NULL AND cardinality(v.parameter_types) > 0)::bigint,
                    COUNT(*) FILTER (WHERE v.return_types IS NOT NULL AND cardinality(v.return_types) > 0)::bigint,
                    COUNT(*) FILTER (WHERE v.signature_normalized IS NOT NULL AND btrim(v.signature_normalized) <> '')::bigint
                FROM public.atlas_symbol_versions v
                JOIN public.atlas_symbol_registry r ON r.stable_symbol_id = v.stable_symbol_id
                WHERE r.status = 'active'
                """
            )
            active_joined = dict(
                zip(
                    ["activeJoinedRows", "withParamNames", "withParamTypes", "withReturnTypes", "withSignatureNormalized"],
                    [int(x) for x in cur.fetchone()],
                )
            )

            # Bounded current-disk source_revision match check across distinct source_refs
            cur.execute(
                """
                SELECT DISTINCT source_ref
                FROM public.atlas_symbol_versions
                WHERE source_ref IS NOT NULL
                ORDER BY source_ref
                LIMIT %s
                """,
                (sample_file_limit,),
            )
            sampled_refs = [r[0] for r in cur.fetchall()]
            disk_revs: dict[str, str | None] = {}
            for ref in sampled_refs:
                fp = _resolve_repo_file(repo_root, ref)
                disk_revs[ref] = _sha256_file(fp) if fp is not None else None

            cur.execute(
                """
                SELECT source_ref, source_revision, parameter_names, parameter_types, return_types, signature_normalized
                FROM public.atlas_symbol_versions
                WHERE source_ref = ANY(%s)
                """,
                (sampled_refs,),
            )
            matched_rev_rows = 0
            stale_rev_rows = 0
            missing_file_rows = 0
            matched_with_param_names = 0
            matched_with_param_types = 0
            matched_with_return_types = 0
            matched_with_any_sig = 0
            matched_with_full_sig = 0
            for sref, srev, pnames, ptypes, rtypes, snorm in cur.fetchall():
                drev = disk_revs.get(sref)
                if drev is None:
                    missing_file_rows += 1
                    continue
                cls = classify_symbol_version_row_v1(
                    {
                        "source_revision": srev,
                        "parameter_names": pnames,
                        "parameter_types": ptypes,
                        "return_types": rtypes,
                        "signature_normalized": snorm,
                    },
                    drev,
                )
                if cls["revMatchesDisk"]:
                    matched_rev_rows += 1
                    matched_with_param_names += int(cls["hasParamNames"])
                    matched_with_param_types += int(cls["hasParamTypes"])
                    matched_with_return_types += int(cls["hasReturnTypes"])
                    matched_with_any_sig += int(cls["hasAnySignatureField"])
                    matched_with_full_sig += int(cls["hasFullApiSignature"])
                else:
                    stale_rev_rows += 1

            cur.execute("ROLLBACK")

    needs_extraction = (
        overall["withParamNames"] == 0
        or overall["withParamTypes"] == 0
        or overall["withReturnTypes"] == 0
    )
    report = {
        "schema": "atlas.acepkt16-api-signatures-census.v1",
        "taskId": "ACEPKT-16",
        "canonicalAuthority": False,
        "writesPerformed": False,
        "pgIdentity": pg_identity,
        "overall": overall,
        "activeRegistryJoined": active_joined,
        "diskRevisionSample": {
            "sampledDistinctSourceRefs": len(sampled_refs),
            "filesResolvedOnDisk": sum(1 for v in disk_revs.values() if v is not None),
            "matchedRevisionRows": matched_rev_rows,
            "staleRevisionRows": stale_rev_rows,
            "missingFileRows": missing_file_rows,
            "matchedWithParamNames": matched_with_param_names,
            "matchedWithParamTypes": matched_with_param_types,
            "matchedWithReturnTypes": matched_with_return_types,
            "matchedWithAnySignatureField": matched_with_any_sig,
            "matchedWithFullApiSignature": matched_with_full_sig,
        },
        "extractionNeededBeforeUse": needs_extraction,
    }
    raw = json.dumps(report, sort_keys=True, separators=(",", ":")).encode("utf-8")
    report["reportSha256"] = "sha256:" + hashlib.sha256(raw).hexdigest()
    return report


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="ACEPKT-16 read-only PG18 API signature/parameter census.")
    parser.add_argument("--out", type=Path, default=None)
    parser.add_argument("--sample-files", type=int, default=250)
    args = parser.parse_args(argv)
    report = run_acepkt16_census_v1(sample_file_limit=args.sample_files)
    if args.out is not None:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
