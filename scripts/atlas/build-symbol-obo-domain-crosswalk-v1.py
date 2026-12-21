#!/usr/bin/env python3
"""Full-corpus read-only crosswalk: all PG18 atlas_symbol_registry rows <-> OBO domains.

Strictly read-only (BEGIN READ ONLY ... ROLLBACK), zero DB writes, zero training runs.
Separates ATLASEXT:* file/directory extension tags from semantic ATLASDOM:* / ATLASTECH:*
domain labels so tokens like `lib` (from `src/lib/`) never pollute domain class balance.
"""
from __future__ import annotations

import csv
import hashlib
import io
import json
import re
import subprocess
import sys
from collections import Counter
from pathlib import Path
from typing import Any

import polars as pl

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))

from parent_atlas_ontology.obo_register_tuple_driver_v1 import OBO_FILES, parse_obo  # noqa: E402

OUT_DIR = ROOT / ".tmp" / "atlas" / "wave16-symbol-obo-crosswalk-v1"
NORM = lambda s: re.sub(r"[^a-z0-9]+", " ", s.lower()).strip()


def psql_json(sql: str) -> Any:
    raw = subprocess.check_output(
        ["docker", "exec", "legal-ai-postgres", "psql", "-U", "legal_admin", "-d", "legal_ai_db", "-At", "-c", f"BEGIN READ ONLY; {sql}; ROLLBACK;"],
        text=True,
    )
    lines = [l for l in raw.splitlines() if l not in ("BEGIN", "ROLLBACK") and l.strip()]
    return json.loads("\n".join(lines)) if lines else None


def psql_csv_rows(select_sql: str) -> list[dict[str, str]]:
    cmd = f"BEGIN READ ONLY; COPY ({select_sql}) TO STDOUT WITH CSV HEADER; ROLLBACK;"
    raw = subprocess.check_output(
        ["docker", "exec", "legal-ai-postgres", "psql", "-U", "legal_admin", "-d", "legal_ai_db", "-v", "ON_ERROR_STOP=1", "-c", cmd],
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    # Strip trailing ROLLBACK / leading BEGIN lines if emitted
    lines = [l for l in raw.splitlines() if l not in ("BEGIN", "ROLLBACK")]
    return list(csv.DictReader(io.StringIO("\n".join(lines))))


def sha_bytes(b: bytes) -> str:
    return "sha256:" + hashlib.sha256(b).hexdigest()


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)

    split_audit = psql_json(
        """
        SELECT json_build_object(
          'registryTotal', (SELECT count(*) FROM public.atlas_symbol_registry),
          'versionsTotal', (SELECT count(*) FROM public.atlas_symbol_versions),
          'exactIdJoin', (SELECT count(*) FROM public.atlas_symbol_versions v JOIN public.atlas_symbol_registry r ON r.stable_symbol_id = v.stable_symbol_id),
          'registryPrefixes', (SELECT json_agg(t) FROM (SELECT split_part(stable_symbol_id, ':', 1) AS prefix, count(*) AS cnt FROM public.atlas_symbol_registry GROUP BY 1 ORDER BY 2 DESC) t),
          'versionPrefixes', (SELECT json_agg(t) FROM (SELECT split_part(stable_symbol_id, ':', 1) AS prefix, count(*) AS cnt FROM public.atlas_symbol_versions GROUP BY 1 ORDER BY 2 DESC) t)
        )
        """
    )

    # Separate semantic domain/tech terms (ATLASDOM/ATLASTECH/etc.) from ATLASEXT file/dir tokens
    domain_index: dict[str, set[str]] = {}
    ext_index: dict[str, set[str]] = {}
    obo_revisions: dict[str, str] = {}
    for rel in OBO_FILES:
        terms, _, sha = parse_obo(rel, repo_root=ROOT)
        obo_revisions[rel] = sha
        for term in terms.values():
            target = ext_index if term.id.startswith("ATLASEXT:") else domain_index
            for name in [term.name, *(s for s, sc in term.synonyms if sc == "EXACT")]:
                norm_n = NORM(name)
                if len(norm_n) >= 3:
                    target.setdefault(norm_n, set()).add(term.id)

    unique_domain = {k: next(iter(v)) for k, v in domain_index.items() if len(v) == 1}
    unique_ext = {k: next(iter(v)) for k, v in ext_index.items() if len(v) == 1}
    ambiguous_domain = sum(1 for v in domain_index.values() if len(v) > 1)

    vocab_rows = psql_json(
        "SELECT COALESCE(json_agg(row_to_json(t)), '[]'::json) FROM (SELECT source_vocab, source_value, taxonomy_domain_id FROM public.atlas_domain_vocabulary_crosswalk_v1) t"
    )

    # Full-corpus scan (all active atlas_symbol_registry rows)
    reg_rows = psql_csv_rows(
        """
        SELECT r.stable_symbol_id, r.symbol_kind, r.canonical_name, r.created_from_source_ref,
               r.created_from_source_revision, r.registry_revision, r.language,
               EXISTS (SELECT 1 FROM public.atlas_symbol_versions v WHERE v.stable_symbol_id = r.stable_symbol_id) AS has_version
        FROM public.atlas_symbol_registry r
        WHERE r.status = 'active'
        ORDER BY r.stable_symbol_id
        """
    )

    rows_flat: list[dict[str, Any]] = []
    domain_counts: Counter[str] = Counter()
    ext_counts: Counter[str] = Counter()
    method_counts: Counter[str] = Counter()
    kind_counts: Counter[str] = Counter()
    files_by_domain: dict[str, set[str]] = {}
    unmatched = 0
    matched_ext_only = 0

    for row in reg_rows:
        src = row.get("created_from_source_ref") or ""
        # Strip wrapper prefix 'sveltekit-frontend/' when deeper semantic path tokens exist so
        # ATLASDOM:frontend does not swallow api/qdrant/retrieval/cache/gpu/graph symbols.
        src_effective = src[len("sveltekit-frontend/"):] if src.startswith("sveltekit-frontend/") else src
        tokens = [t for t in NORM(src_effective).split() if len(t) >= 3]
        fallback_tokens = [t for t in NORM(src).split() if len(t) >= 3]
        cname = NORM(row.get("canonical_name") or "")

        dom_hits: list[tuple[str, str]] = []
        seen_d: set[str] = set()
        if cname in unique_domain:
            cid = unique_domain[cname]
            seen_d.add(cid)
            dom_hits.append((cid, "exact_symbol_name"))
        # Prefer deepest semantic path tokens (right-to-left) after stripping wrapper root
        for tok in reversed(tokens):
            if tok in unique_domain:
                cid = unique_domain[tok]
                if cid not in seen_d:
                    seen_d.add(cid)
                    dom_hits.append((cid, "deepest_source_path_token"))
        if not dom_hits:
            for tok in reversed(fallback_tokens):
                if tok in unique_domain:
                    cid = unique_domain[tok]
                    if cid not in seen_d:
                        seen_d.add(cid)
                        dom_hits.append((cid, "wrapper_fallback_path_token"))

        ext_hits = sorted({unique_ext[tok] for tok in fallback_tokens if tok in unique_ext})
        for ex in ext_hits:
            ext_counts[ex] += 1

        if not dom_hits:
            if ext_hits:
                matched_ext_only += 1
            else:
                unmatched += 1
            continue

        primary_cid, match_kind = dom_hits[0]
        domain_counts[primary_cid] += 1
        method_counts[match_kind] += 1
        kind_counts[row.get("symbol_kind") or "unknown"] += 1
        if src:
            files_by_domain.setdefault(primary_cid, set()).add(src)

        rows_flat.append({
            "stable_symbol_id": row["stable_symbol_id"],
            "symbol_kind": row.get("symbol_kind") or "unknown",
            "canonical_name": row.get("canonical_name") or "",
            "source_ref": src,
            "source_revision": row.get("created_from_source_revision") or "",
            "registry_revision": row.get("registry_revision") or "",
            "has_version": row.get("has_version") == "t",
            "primary_domain_concept": primary_cid,
            "match_method": match_kind,
            "domain_concept_count": len(dom_hits),
            "extension_tags": ",".join(ext_hits),
        })

    pq_path = OUT_DIR / "symbol-domain-crosswalk-full.zstd.parquet"
    sample_json_path = OUT_DIR / "symbol-domain-crosswalk-sample-250.json"
    if rows_flat:
        pl.DataFrame(rows_flat).write_parquet(pq_path, compression="zstd")
    sample_bytes = (json.dumps(rows_flat[:250], indent=2) + "\n").encode("utf-8")
    sample_json_path.write_bytes(sample_bytes)
    pq_bytes = pq_path.stat().st_size if pq_path.exists() else 0

    class_balance = [
        {
            "conceptId": cid,
            "symbolCount": cnt,
            "distinctSourceFiles": len(files_by_domain.get(cid, set())),
        }
        for cid, cnt in domain_counts.most_common()
    ]
    trainable_ge_50_symbols_10_files = [
        c for c in class_balance if c["symbolCount"] >= 50 and c["distinctSourceFiles"] >= 10
    ]

    report = {
        "schema": "atlas.wave16-symbol-obo-domain-crosswalk.v2",
        "canonicalAuthority": False,
        "trainingAuthorized": False,
        "writes": {"postgres": 0, "neo4j": 0, "qdrant": 0, "valkey": 0},
        "symbolIdentitySplit": split_audit,
        "oboRevisions": obo_revisions,
        "uniqueSemanticDomainTerms": len(unique_domain),
        "uniqueExtensionTermsSeparated": len(unique_ext),
        "ambiguousSemanticTermsExcluded": ambiguous_domain,
        "pg18DomainVocabCrosswalkRows": len(vocab_rows),
        "totalSymbolsScanned": len(reg_rows),
        "symbolsMatchedSemanticDomain": len(rows_flat),
        "symbolsMatchedExtensionOnlyExcluded": matched_ext_only,
        "symbolsUnmatched": unmatched,
        "matchMethodCounts": dict(method_counts),
        "matchedBySymbolKind": dict(kind_counts.most_common(10)),
        "uniqueSemanticConceptsMatched": len(domain_counts),
        "semanticClassBalance": class_balance[:30],
        "classesWithGe50SymbolsAnd10Files": len(trainable_ge_50_symbols_10_files),
        "topExtensionTagsSeparated": ext_counts.most_common(8),
        "artifacts": {
            "parquetPath": str(pq_path.relative_to(ROOT).as_posix()),
            "parquetBytes": pq_bytes,
            "parquetSha256": sha_bytes(pq_path.read_bytes()) if pq_bytes else None,
            "sampleJson250Bytes": len(sample_bytes),
            "sampleJsonSha256": sha_bytes(sample_bytes),
        },
        "note": "ATLASEXT:* separated from semantic ATLASDOM/ATLASTECH concepts. Still PROPOSAL_ONLY until OAK-08 & human label review.",
    }
    (OUT_DIR / "report-full.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
