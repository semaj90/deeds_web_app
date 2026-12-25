"""Live PG18 External-Doc Analysis Recommendation & N-ary Relation Tuple Verifier (v1).

Queries live PostgreSQL 18 (`atlas_external_doc_pages` + `atlas_external_doc_chunks`)
in a `REPEATABLE READ READ ONLY` transaction using the GIN-indexed `search_vector`
(`aedc_fts_gin`), `domain_class`, `heading_path`, `symbols`, and `code_blocks` JSONB,
then emits:
  1. Grounded `PROPOSAL_ONLY` analysis recommendations with exact PG18 UUIDs & checksums.
  2. Live PG18-bound N-ary relation tuple candidates (`arity >= 6`, `PROPOSAL_ONLY`)
     ready for `kag-hyperedge-postgres.ts` review.
  3. OBO CURIE DAG ancestors (`ATLASDOM:database.postgresql -> ATLASDOM:database`).

Zero database writes; `canonicalAuthority: false`.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from collections import defaultdict
from pathlib import Path
from typing import Any

import psycopg

ROOT = Path(__file__).resolve().parents[2]
OBO_RECEIPT_PATH = ROOT / ".tmp/atlas/obo-register-tuple-dryrun-v1.json"
PG18_PROVIDER = "postgresql-official-pdf"


def _load_env(repo_root: Path = ROOT) -> None:
    for rel in (".env", ".env.local"):
        p = repo_root / rel
        if not p.exists():
            continue
        for line in p.read_text(encoding="utf-8").splitlines():
            if "=" in line and not line.strip().startswith("#"):
                k, v = line.split("=", 1)
                os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


def _load_obo_dag(obo_path: Path = OBO_RECEIPT_PATH) -> tuple[dict[str, Any], dict[str, list[tuple[str, str]]]]:
    if not obo_path.exists():
        return {}, {}
    obo = json.loads(obo_path.read_text(encoding="utf-8"))
    adj: dict[str, list[tuple[str, str]]] = defaultdict(list)
    for tup in obo.get("tuples") or []:
        parts = tup.get("participants") or []
        src = next((p["entityId"] for p in parts if p.get("role") in ("source", "subject")), None)
        tgt = next((p["entityId"] for p in parts if p.get("role") in ("target", "object")), None)
        if src and tgt:
            adj[src].append((tup.get("label") or "related", tgt))
    return obo.get("register") or {}, dict(adj)


def _sha256_text(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def query_live_pg18_recommendations_and_tuples_v1(
    query: str,
    *,
    dsn: str,
    top_k: int = 5,
    obo_path: Path = OBO_RECEIPT_PATH,
) -> dict[str, Any]:
    """Query live PG18 `atlas_external_doc_chunks` and build grounded recommendations + N-ary tuples."""
    with psycopg.connect(dsn, options="-c default_transaction_read_only=on") as conn:
        with conn.cursor() as cur:
            cur.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
            cur.execute(
                """
                SELECT c.id::text AS chunk_uuid,
                       c.page_id::text AS page_uuid,
                       c.chunk_id,
                       c.ordinal,
                       c.section_anchor,
                       c.heading_path,
                       c.domain_class,
                       c.ontology_classes,
                       c.code_blocks,
                       c.api_signatures,
                       c.symbols,
                       c.chunk_checksum,
                       c.evidence_revision,
                       c.start_byte,
                       c.end_byte,
                       p.product,
                       p.product_version,
                       p.content_hash AS document_hash,
                       ts_rank_cd(c.search_vector, websearch_to_tsquery('english', %s)) AS fts_rank,
                       left(regexp_replace(c.text, E'\\s+', ' ', 'g'), 220) AS excerpt
                FROM public.atlas_external_doc_chunks c
                JOIN public.atlas_external_doc_pages p ON p.id = c.page_id
                WHERE p.provider = %s
                  AND c.search_vector @@ websearch_to_tsquery('english', %s)
                ORDER BY fts_rank DESC,
                         (jsonb_array_length(c.code_blocks) > 0) DESC,
                         c.ordinal ASC
                LIMIT %s
                """,
                (query, PG18_PROVIDER, query, top_k),
            )
            cols = [d.name for d in cur.description]
            hits = [dict(zip(cols, r)) for r in cur.fetchall()]

    if not hits:
        return {
            "schema": "atlas.pg18-live-doc-recommendation-tuples.v1",
            "query": query,
            "status": "ABSTAIN",
            "abstentionReason": "NO_PG18_FTS_HITS",
            "canonicalAuthority": False,
            "databaseWritesPerformed": False,
            "recommendations": [],
            "relationTuples": [],
            "dagHits": {},
        }

    register, adj = _load_obo_dag(obo_path)
    dag_hits: dict[str, list[dict[str, Any]]] = {}
    recommendations: list[dict[str, Any]] = []
    relation_tuples: list[dict[str, Any]] = []

    for rank, h in enumerate(hits, start=1):
        heading_path = h["heading_path"] or []
        section = heading_path[-1] if heading_path else h["section_anchor"]
        code_blocks = h["code_blocks"] if isinstance(h["code_blocks"], list) else []
        requires_ddl_approval = any(bool(cb.get("requires_approval")) for cb in code_blocks)

        for ref in h["ontology_classes"] or []:
            if ref in register and ref not in dag_hits:
                dag_hits[ref] = [{"from": ref, "predicate": pred, "to": obj, "hop": 1} for pred, obj in adj.get(ref, [])]

        recommendations.append({
            "rank": rank,
            "ftsRank": round(float(h["fts_rank"]), 5),
            "pgChunkUuid": h["chunk_uuid"],
            "pgPageUuid": h["page_uuid"],
            "featureLabel": h["domain_class"],
            "section": section,
            "pageAnchor": h["section_anchor"],
            "runtime": f"{h['product']} {h['product_version']}",
            "apiSignatures": h["api_signatures"] or [],
            "symbols": h["symbols"] or [],
            "requiresDdlApproval": requires_ddl_approval,
            "evidenceRevision": h["evidence_revision"],
            "chunkChecksum": h["chunk_checksum"],
            "byteSpan": {"startByte": h["start_byte"], "endByte": h["end_byte"]},
            "excerpt": h["excerpt"],
            "recommendationStatus": "PROPOSAL_ONLY",
        })

        members = [
            {"role": "runtime", "value": f"{h['product']} {h['product_version']}"},
            {"role": "feature_label", "value": h["domain_class"]},
            {"role": "section", "value": section},
            {"role": "pg_doc_page_uuid", "value": h["page_uuid"]},
            {"role": "pg_doc_chunk_uuid", "value": h["chunk_uuid"]},
            {"role": "evidence_revision", "value": h["evidence_revision"]},
        ]
        if h["symbols"]:
            members.insert(2, {"role": "access_method_or_symbol", "value": h["symbols"][0]})
        if h["api_signatures"]:
            members.insert(2, {"role": "sql_statement_kind", "value": h["api_signatures"][0]})

        he_id = "pg_doc_he_v1_" + _sha256_text(f"{query}|{h['chunk_uuid']}|{h['chunk_checksum']}")[:32]
        relation_tuples.append({
            "hyperedgeId": he_id,
            "relation": "PG18_DOC_RECOMMENDATION_EVIDENCE",
            "tupleOrigin": "LIVE_PG18_EXTERNAL_DOC_QUERY",
            "members": members,
            "arity": len(members),
            "status": "PROPOSAL_ONLY",
            "canonicalAuthority": False,
            "sourceDocumentHash": h["document_hash"],
            "chunkChecksum": h["chunk_checksum"],
        })

    return {
        "schema": "atlas.pg18-live-doc-recommendation-tuples.v1",
        "query": query,
        "status": "EVIDENCE_FOUND_PROPOSAL_ONLY",
        "abstentionReason": None,
        "canonicalAuthority": False,
        "databaseWritesPerformed": False,
        "hitCount": len(hits),
        "recommendations": recommendations,
        "relationTuples": relation_tuples,
        "dagHits": dag_hits,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Verify live PG18 external doc recommendations and N-ary tuples.")
    parser.add_argument("--query", default="CREATE INDEX CONCURRENTLY GIN")
    parser.add_argument("--top-k", type=int, default=3)
    args = parser.parse_args()
    _load_env()
    res = query_live_pg18_recommendations_and_tuples_v1(args.query, dsn=os.environ["DATABASE_URL"], top_k=args.top_k)
    compact = {
        "schema": res["schema"],
        "query": res["query"],
        "status": res["status"],
        "hitCount": res.get("hitCount", 0),
        "topRecommendations": [
            {"rank": r["rank"], "ftsRank": r["ftsRank"], "featureLabel": r["featureLabel"], "section": r["section"], "pageAnchor": r["pageAnchor"], "symbols": r["symbols"], "apiSignatures": r["apiSignatures"]}
            for r in res["recommendations"]
        ],
        "tupleArities": [t["arity"] for t in res["relationTuples"]],
        "dagHits": res["dagHits"],
        "databaseWritesPerformed": res["databaseWritesPerformed"],
    }
    print(json.dumps(compact, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
