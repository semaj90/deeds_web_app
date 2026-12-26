"""Unified 4-Lane KAG / DAG End-to-End Alignment Engine (Read-Only, Proposal Only).

Chains four independently verified Parent Atlas lanes into one bounded ACE KAG/DAG
alignment packet without fabricating missing signals or mutating any datastore:
  1. Keyword[] + PFB1 Bitmask lane (`build-feature-label-obo-proposals-v1.py`)
  2. Multi-hop OBO + Proposal CURIE DAG lane (`ATLASFEAT:* -> ATLASDOM:* -> parent`)
  3. Live PostgreSQL 18 FTS/GIN external-doc lane (`verify-pg18-doc-recommendations-and-tuples-v1.py`)
  4. Unified 12-Corpus Stage-4 OKF API KV + N-ary tuple lane (`query-okf-stage4-corpora-v1.py`)

Usage:
  py -3.13 scripts/atlas/query-kag-dag-e2e-alignment-v1.py --query "PostgreSQL 18 GIN index array containment"
"""
from __future__ import annotations

import argparse
import importlib.util
import json
import os
import re
import sys
import urllib.request
from collections import defaultdict
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))

OBO_RECEIPT_PATH = ROOT / ".tmp/atlas/obo-register-tuple-dryrun-v1.json"
PROPOSAL_OBO_PATH = ROOT / ".okf/ontologies/proposals/atlas-feature-label-terms-v1.proposal.obo"
DEFAULT_EG2_QUERY_URL = "http://127.0.0.1:8094"
DEFAULT_QDRANT_URL = "http://127.0.0.1:6333"
EG2_TURBO8_COLLECTION = "codebase_chunks_eg2_768_turbo8"


def _load_script_module(name: str, rel_path: str) -> Any:
    spec = importlib.util.spec_from_file_location(name, ROOT / rel_path)
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def _load_env() -> None:
    for rel in (".env", ".env.local"):
        p = ROOT / rel
        if not p.exists():
            continue
        for line in p.read_text(encoding="utf-8").splitlines():
            if "=" in line and not line.strip().startswith("#"):
                k, v = line.split("=", 1)
                os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


def _build_combined_dag_v1(
    obo_receipt_path: Path = OBO_RECEIPT_PATH,
    proposal_obo_path: Path = PROPOSAL_OBO_PATH,
) -> dict[str, list[tuple[str, str, str]]]:
    """Combine canonical OBO dry-run edges and proposal ATLASFEAT->ATLASDOM edges."""
    adj: dict[str, list[tuple[str, str, str]]] = defaultdict(list)

    if obo_receipt_path.exists():
        obo = json.loads(obo_receipt_path.read_text(encoding="utf-8"))
        for tup in obo.get("tuples") or []:
            parts = tup.get("participants") or []
            src = next((p["entityId"] for p in parts if p.get("role") in ("source", "subject")), None)
            tgt = next((p["entityId"] for p in parts if p.get("role") in ("target", "object")), None)
            if src and tgt:
                adj[src].append((tup.get("label") or "related", tgt, "OBO_DRYRUN"))

    if proposal_obo_path.exists():
        from parent_atlas_ontology import obo_register_tuple_driver_v1 as drv

        terms, _typedefs, _sha = drv.parse_obo(
            proposal_obo_path.relative_to(ROOT).as_posix(),
            repo_root=ROOT,
        )
        for tid, term in terms.items():
            for pred, obj, _a, _b in term.edges:
                adj[tid].append((pred, obj, "FEATURE_LABEL_PROPOSAL"))

    return dict(adj)


def traverse_kag_dag_v1(
    seed_curies: list[str],
    adj: dict[str, list[tuple[str, str, str]]],
    *,
    max_hops: int = 3,
) -> list[dict[str, Any]]:
    """Bounded deterministic BFS over the combined KAG/OBO DAG."""
    hits: list[dict[str, Any]] = []
    seen_edges: set[tuple[str, str, str]] = set()
    for seed in seed_curies:
        visited = {seed}
        frontier = [(seed, 0)]
        while frontier:
            node, depth = frontier.pop(0)
            if depth >= max_hops:
                continue
            for pred, nxt, origin in adj.get(node, []):
                edge_key = (node, pred, nxt)
                if edge_key not in seen_edges:
                    seen_edges.add(edge_key)
                    hits.append({
                        "from": node,
                        "predicate": pred,
                        "to": nxt,
                        "hop": depth + 1,
                        "origin": origin,
                    })
                if nxt not in visited:
                    visited.add(nxt)
                    frontier.append((nxt, depth + 1))
    return hits


UNCORROBORATED_DENSE_MIN_SCORE_V1 = 0.85
UNCORROBORATED_DENSE_LEXICAL_ANCHOR_MIN_SCORE_V1 = 0.75


def _has_dense_identifier_anchor_v1(query: str, hit: dict[str, Any]) -> bool:
    """True when a >=4-char query token matches the hit's sourceRef or symbol (guards against anisotropic ~0.72 OOD floor)."""
    q_tokens = {t.lower() for t in re.findall(r"[A-Za-z0-9_]+", query) if len(t) >= 4}
    if not q_tokens:
        return False
    hay = f"{hit.get('sourceRef') or ''} {hit.get('symbol') or ''}".lower()
    hay_tokens = {t for t in re.findall(r"[a-z0-9_]+", hay) if len(t) >= 4}
    return bool(q_tokens & hay_tokens)


def query_eg2_dense_qdrant_turbo8_v1(
    query: str,
    *,
    embed_base_url: str = DEFAULT_EG2_QUERY_URL,
    qdrant_url: str = DEFAULT_QDRANT_URL,
    collection: str = EG2_TURBO8_COLLECTION,
    top_k: int = 3,
    min_score: float = 0.25,
    timeout_s: float = 30.0,
) -> dict[str, Any]:
    """Embed query via :8094 EG2 CPU ONNX (DEV query lane) and search Qdrant EG2 Turbo8 (read-only)."""
    if collection not in ("codebase_chunks_eg2_768_turbo8", "codebase_chunks_eg2_mrl512_turbo8"):
        raise ValueError(f"NON_EG2_COLLECTION_REFUSED:{collection}")
    dim = 512 if collection.endswith("mrl512_turbo8") else 768
    formatted = f"task: code retrieval | query: {query}"

    req = urllib.request.Request(
        f"{embed_base_url.rstrip('/')}/embed",
        data=json.dumps({"texts": [formatted], "dims": [dim]}).encode("utf-8"),
        headers={"content-type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=timeout_s) as resp:
        emb_body = json.loads(resp.read().decode("utf-8"))

    # Handle both {"embeddings": {"768": [[...]]}} and {"vectors": [[...]]} shapes
    vec = None
    if isinstance(emb_body.get("embeddings"), dict):
        bucket = emb_body["embeddings"].get(str(dim))
        if isinstance(bucket, list) and bucket:
            vec = bucket[0]
    elif isinstance(emb_body.get("embeddings"), list) and emb_body["embeddings"]:
        vec = emb_body["embeddings"][0]
    elif isinstance(emb_body.get("vectors"), list) and emb_body["vectors"]:
        vec = emb_body["vectors"][0]
    if not isinstance(vec, list) or len(vec) != dim:
        raise ValueError(f"UNEXPECTED_EG2_EMBED_RESPONSE_KEYS:{sorted(emb_body.keys())}")

    qreq = urllib.request.Request(
        f"{qdrant_url.rstrip('/')}/collections/{collection}/points/search",
        data=json.dumps({
            "vector": {"name": "content", "vector": vec},
            "limit": top_k,
            "score_threshold": min_score,
            "with_payload": ["pg_id", "source_ref", "source_revision", "workspace_revision", "domain_id", "representation_id", "symbol"],
            "with_vector": False,
        }).encode("utf-8"),
        headers={"content-type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(qreq, timeout=timeout_s) as qresp:
        qbody = json.loads(qresp.read().decode("utf-8"))

    hits = []
    for pt in qbody.get("result") or []:
        pl = pt.get("payload") or {}
        hits.append({
            "pointId": str(pt.get("id")),
            "score": round(float(pt.get("score", 0.0)), 4),
            "pgId": pl.get("pg_id"),
            "sourceRef": pl.get("source_ref"),
            "domainId": pl.get("domain_id"),
            "symbol": pl.get("symbol"),
            "representationId": pl.get("representation_id"),
            "workspaceRevision": pl.get("workspace_revision"),
        })

    return {
        "schema": "atlas.eg2-dense-qdrant-turbo8-search.v1",
        "collection": collection,
        "dim": dim,
        "queryEmbedderEndpoint": f"{embed_base_url.rstrip('/')}/embed",
        "queryEmbedderModelId": emb_body.get("model_id"),
        "devQueryQualificationOnly": True,
        "canonicalAuthority": False,
        "hits": hits,
    }


def run_kag_dag_e2e_alignment_v1(
    query: str,
    *,
    dsn: str | None = None,
    enable_eg2_dense: bool = True,
    eg2_embed_url: str = DEFAULT_EG2_QUERY_URL,
    qdrant_url: str = DEFAULT_QDRANT_URL,
    top_k: int = 3,
    uncorroborated_dense_min_score: float = UNCORROBORATED_DENSE_MIN_SCORE_V1,
    dense_query_fn: Any | None = None,
) -> dict[str, Any]:
    kw_mod = _load_script_module("build_feature_label_obo_proposals_v1", "scripts/atlas/build-feature-label-obo-proposals-v1.py")
    s4_mod = _load_script_module("query_okf_stage4_corpora_v1", "scripts/atlas/query-okf-stage4-corpora-v1.py")
    pg_mod = _load_script_module("verify_pg18_doc_recommendations_and_tuples_v1", "scripts/atlas/verify-pg18-doc-recommendations-and-tuples-v1.py")

    # Lane 1: keyword[] + PFB1 bitmask
    kw_res = kw_mod.match_keywords_to_feature_labels_v1(query, top_k=top_k)

    # Lane 2: multi-hop KAG/OBO DAG traversal from matched ATLASFEAT + ATLASDOM seeds
    seed_curies: list[str] = []
    for h in kw_res["hits"]:
        if h["proposedCurie"] not in seed_curies:
            seed_curies.append(h["proposedCurie"])

    # Lane 4: unified 12-corpus Stage-4 OKF API KV + N-ary tuples
    s4_res = s4_mod.query_stage4_corpora_v1(query, top_k=top_k)
    for h in s4_res.get("hits") or []:
        ref = h.get("ontologyRef")
        if ref and ref not in seed_curies:
            seed_curies.append(ref)

    adj = _build_combined_dag_v1()
    dag_hits = traverse_kag_dag_v1(seed_curies, adj, max_hops=3)

    # Lane 3: live PG18 FTS/GIN external docs (when DSN is available).
    # Bounded 1-step KAG query relaxation: if full-sentence AND FTS returns 0 hits
    # (e.g., query mentions "PostgreSQL 18" which doesn't repeat inside every section),
    # retry once using only the matched deterministic keywords from Lane 1.
    pg_res: dict[str, Any] | None = None
    pg_query_used = query
    if dsn:
        pg_res = pg_mod.query_live_pg18_recommendations_and_tuples_v1(query, dsn=dsn, top_k=top_k)
        if pg_res.get("status") == "ABSTAIN" and kw_res["hits"]:
            relaxed_terms = " ".join(kw_res["hits"][0]["matchedKeywords"][:3])
            if relaxed_terms and relaxed_terms.lower() != query.lower():
                pg_query_used = relaxed_terms
                pg_res = pg_mod.query_live_pg18_recommendations_and_tuples_v1(relaxed_terms, dsn=dsn, top_k=top_k)

    # Lane 5: live EG2 CPU (:8094) -> Qdrant EG2 Turbo8 dense search (read-only DEV lane)
    dense_res: dict[str, Any] | None = None
    dense_error: str | None = None
    if enable_eg2_dense:
        try:
            eff_dense_fn = dense_query_fn or query_eg2_dense_qdrant_turbo8_v1
            dense_res = eff_dense_fn(
                query,
                embed_base_url=eg2_embed_url,
                qdrant_url=qdrant_url,
                top_k=top_k,
            )
        except Exception as exc:
            dense_error = f"{type(exc).__name__}: {exc}"

    symbolic_or_lexical_corroborated = (
        kw_res["matchedCount"] > 0
        or len(dag_hits) > 0
        or bool(pg_res and pg_res.get("status") == "EVIDENCE_FOUND_PROPOSAL_ONLY")
        or s4_res.get("status") == "EVIDENCE_FOUND_PROPOSAL_ONLY"
    )
    raw_dense_hits = list((dense_res or {}).get("hits") or [])
    if symbolic_or_lexical_corroborated:
        admitted_dense_hits = raw_dense_hits
        uncorroborated_dense_hints: list[dict[str, Any]] = []
    else:
        admitted_dense_hits = []
        uncorroborated_dense_hints = []
        for h in raw_dense_hits:
            sc = float(h.get("score", 0.0))
            anchored = _has_dense_identifier_anchor_v1(query, h) and sc >= UNCORROBORATED_DENSE_LEXICAL_ANCHOR_MIN_SCORE_V1
            if sc >= uncorroborated_dense_min_score or anchored:
                admitted_dense_hits.append(h)
            else:
                uncorroborated_dense_hints.append(h)
    if dense_res is not None:
        dense_res = {
            **dense_res,
            "hits": admitted_dense_hits,
            "uncorroboratedDenseHints": uncorroborated_dense_hints,
            "oodCorroborationGateApplied": not symbolic_or_lexical_corroborated,
            "uncorroboratedMinScore": uncorroborated_dense_min_score,
        }

    lanes_present = {
        "keyword_pfb1": kw_res["matchedCount"] > 0,
        "obo_kag_dag": len(dag_hits) > 0,
        "pg18_live_fts": bool(pg_res and pg_res.get("status") == "EVIDENCE_FOUND_PROPOSAL_ONLY"),
        "okf_stage4_kv": s4_res.get("status") == "EVIDENCE_FOUND_PROPOSAL_ONLY",
        "eg2_dense_qdrant_turbo8": len(admitted_dense_hits) > 0,
    }
    active_lane_count = sum(1 for v in lanes_present.values() if v)

    # Check cross-lane feature_label / domain alignment
    kw_labels = {h["featureLabel"] for h in kw_res["hits"]}
    s4_labels = {h["featureLabel"] for h in s4_res.get("hits") or []}
    pg_labels = {r["featureLabel"] for r in (pg_res.get("recommendations") if pg_res else [])}
    shared_labels = sorted((kw_labels & s4_labels) | (kw_labels & pg_labels) | (s4_labels & pg_labels))

    if active_lane_count == 0:
        status = "ABSTAIN"
        reason = (
            "NO_CORROBORATED_EVIDENCE_OOD_DENSE_QUARANTINED"
            if uncorroborated_dense_hints
            else "NO_EVIDENCE_ACROSS_ALL_FOUR_LANES"
        )
    else:
        status = "ALIGNED_PROPOSAL_ONLY" if shared_labels or active_lane_count >= 2 else "PARTIAL_PROPOSAL_ONLY"
        reason = None

    return {
        "schema": "atlas.kag-dag-e2e-alignment-packet.v1",
        "query": query,
        "status": status,
        "abstentionReason": reason,
        "canonicalAuthority": False,
        "databaseWritesPerformed": False,
        "lanesPresent": lanes_present,
        "activeLaneCount": active_lane_count,
        "pfb1BitmaskHex": kw_res["pfb1BitmaskHex"],
        "sharedAlignedFeatureLabels": shared_labels,
        "seedCuries": seed_curies,
        "dagHopsMax": max((d["hop"] for d in dag_hits), default=0),
        "dagHits": dag_hits,
        "keywordRecommendations": [
            {"featureLabel": h["featureLabel"], "proposedCurie": h["proposedCurie"], "matchedKeywords": h["matchedKeywords"], "recommendationHint": h["recommendationHint"]}
            for h in kw_res["hits"]
        ],
        "stage4TopHits": [
            {"corpusId": h["corpusId"], "featureLabel": h["featureLabel"], "title": h["title"], "score": h["score"]}
            for h in s4_res.get("hits") or []
        ],
        "stage4NaryTupleCount": len(s4_res.get("naryTuples") or []),
        "pg18LiveQueryUsed": pg_query_used,
        "pg18LiveTopHits": [
            {"featureLabel": r["featureLabel"], "section": r["section"], "pageAnchor": r["pageAnchor"], "pgChunkUuid": r["pgChunkUuid"]}
            for r in (pg_res.get("recommendations") if pg_res else [])
        ],
        "pg18LiveTupleCount": len(pg_res.get("relationTuples") or []) if pg_res else 0,
        "eg2DenseQdrant": dense_res,
        "eg2DenseError": dense_error,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Run 4-lane KAG/DAG end-to-end alignment query.")
    parser.add_argument("--query", required=True)
    parser.add_argument("--top-k", type=int, default=3)
    args = parser.parse_args()
    _load_env()
    res = run_kag_dag_e2e_alignment_v1(args.query, dsn=os.environ.get("DATABASE_URL"), top_k=args.top_k)
    print(json.dumps(res, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
