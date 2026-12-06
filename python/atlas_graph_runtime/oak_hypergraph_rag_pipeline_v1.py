"""End-to-end read-only OaK + PG18 pgvector/KMeans + DSPy lm15 HyperGraphRAG pipeline.

Connects:
1. SSD-backed PG18 `pgvector` HNSW + optional `kmeans_cluster` / FTS prefill
   (`fetch_pgvector_kmeans_dag_prefill_v1`)
2. SHA-256-sealed `ContextManifest` + allowlisted read-only OaK ops
   (`build_sealed_oak_manifest_v1`, `verify_sealed_oak_manifest_v1`)
3. Bounded chunk-content hydration (`[:900]` chars for `<= 4` hits)
4. Bounded `dspy.Predict` (`engine="lm15"`) cited recommendation
   (`run_dspy_predict_ace_recommender_v1`)

Strictly non-canonical and read-only (`canonicalAuthority: False`,
`writesPerformed: False`, `hiddenStatePersisted: False`).
"""
from __future__ import annotations

import os
from typing import TYPE_CHECKING, Any, Callable, Mapping, Sequence

if TYPE_CHECKING:
    from atlas_graph_runtime.dspy_predict_ace_recommender_v1 import ScopedAceReadbackV1
from atlas_graph_runtime.pgvector_kmeans_dag_prefill_v1 import (
    fetch_pgvector_kmeans_dag_prefill_v1,
)
from atlas_graph_runtime.sealed_oak_manifest_v1 import (
    OAK_ALLOWLISTED_READONLY_OPS,
    build_sealed_oak_manifest_v1,
    verify_sealed_oak_manifest_v1,
)



def _required_database_url(dsn: str | None) -> str:
    db_url = dsn or os.getenv("DATABASE_URL")
    if not db_url:
        raise ValueError("DATABASE_URL_REQUIRED")
    return db_url


def _hydrate_chunk_texts_readonly_v1(
    chunk_ids: list[str],
    *,
    workspace_revision: str,
    dsn: str | None = None,
    max_chars: int = 900,
) -> dict[str, dict[str, str]]:
    """Fetch bounded text only through an exact, digest-checked source binding."""
    import psycopg

    if not chunk_ids:
        return {}
    db_url = _required_database_url(dsn)
    out: dict[str, dict[str, str]] = {}
    with psycopg.connect(db_url, options="-c default_transaction_read_only=on") as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT c.id::text, b.canonical_source_ref, b.source_revision,
                       b.workspace_revision, left(coalesce(c.content, ''), %s)
                FROM codebase_chunk_index c
                JOIN atlas_stable_file_revision_binding b
                  ON b.repository_id = c.repo_id
                 AND b.canonical_source_ref = c.source_ref
                 AND b.source_revision = c.source_revision
                 AND b.workspace_revision = c.workspace_revision
                 AND b.content_digest = lower(regexp_replace(c.file_content_hash, '^sha256:', '', 'i'))
                WHERE c.id::text = ANY(%s)
                  AND b.workspace_revision = %s
                """,
                (int(max_chars), chunk_ids, workspace_revision),
            )
            for cid, canonical_source_ref, src_rev, bound_workspace_revision, text in cur.fetchall():
                if not all(isinstance(value, str) and value.strip() for value in (
                    canonical_source_ref, src_rev, bound_workspace_revision,
                )):
                    continue
                out[str(cid)] = {
                    "chunkId": str(cid),
                    "sourceRef": canonical_source_ref,
                    "sourceRevision": src_rev,
                    "workspaceRevision": bound_workspace_revision,
                    "text": str(text or ""),
                }
    return out



def run_sealed_oak_hypergraph_rag_v1(
    *,
    task_id: str,
    query_text: str,
    source_revision: str | None = None,
    workspace_revision: str | None = None,
    graph_snapshot_revision: str | None = None,
    top_k: int = 4,
    ef_search: int = 40,
    kmeans_clusters: list[int] | None = None,
    kmeans_model_version: str | None = None,
    fts_query: str | None = None,
    dsn: str | None = None,
    base_url: str = "http://127.0.0.1:8090",
    lm: Any | None = None,
    prefill_result: dict[str, Any] | None = None,
    hydrated_chunks: dict[str, dict[str, str]] | None = None,
    context_manifest_v2: Mapping[str, Any] | None = None,
    ace_records: Sequence[dict[str, Any]] | None = None,
    scoped_ace_readback: ScopedAceReadbackV1 | None = None,
    token_counter: Callable[[str], int] | None = None,
    model_revision: str | None = None,
    program_revision: str = "atlas.doc14-dspy-predict-ace.v1",
) -> dict[str, Any]:
    """Run diagnostic OAK prefill; synthesize only from a separate admitted ACE V2 manifest."""
    prefill = prefill_result or fetch_pgvector_kmeans_dag_prefill_v1(
        query_text,
        top_k=top_k,
        ef_search=ef_search,
        kmeans_clusters=kmeans_clusters,
        kmeans_model_version=kmeans_model_version,
        fts_query=fts_query,
        dsn=dsn,
    )
    hits = prefill.get("hits") or []
    if not hits:
        return {
            "schema": "atlas.oak-hypergraph-rag-pipeline.v1",
            "status": "NO_PREFILL_HITS",
            "canonicalAuthority": False,
            "writesPerformed": False,
            "hiddenStatePersisted": False,
        }

    if not all(isinstance(value, str) and value.strip() for value in (
        source_revision, workspace_revision, graph_snapshot_revision,
    )):
        return {
            "schema": "atlas.oak-hypergraph-rag-pipeline.v1",
            "status": "PREFILL_LINEAGE_REQUIRED",
            "canonicalAuthority": False,
            "writesPerformed": False,
            "hiddenStatePersisted": False,
        }

    # Caller-supplied hydration is useful for fixtures, but cannot prove the
    # database source binding. Never seal it as if it were qualified evidence.
    if hydrated_chunks is not None:
        return {
            "schema": "atlas.oak-hypergraph-rag-pipeline.v1",
            "status": "PREFILL_BINDING_READBACK_REQUIRED",
            "canonicalAuthority": False,
            "writesPerformed": False,
            "hiddenStatePersisted": False,
        }

    chunk_ids = [
        str(hit["chunkId"])
        for hit in hits
        if isinstance(hit, dict) and isinstance(hit.get("chunkId"), str) and hit["chunkId"].strip()
    ][:top_k]
    if not chunk_ids:
        return {
            "schema": "atlas.oak-hypergraph-rag-pipeline.v1",
            "status": "PREFILL_CHUNK_ID_REQUIRED",
            "canonicalAuthority": False,
            "writesPerformed": False,
            "hiddenStatePersisted": False,
        }

    hydrated = _hydrate_chunk_texts_readonly_v1(
        chunk_ids,
        workspace_revision=workspace_revision,
        dsn=dsn,
    )
    if any(chunk_id not in hydrated for chunk_id in chunk_ids):
        return {
            "schema": "atlas.oak-hypergraph-rag-pipeline.v1",
            "status": "PREFILL_SOURCE_BINDING_READBACK_INCOMPLETE",
            "canonicalAuthority": False,
            "writesPerformed": False,
            "hiddenStatePersisted": False,
        }

    source_refs = sorted({row["sourceRef"] for row in hydrated.values()})
    if any(
        hydrated[chunk_id].get("workspaceRevision") != workspace_revision
        or not hydrated[chunk_id].get("sourceRef")
        or not hydrated[chunk_id].get("sourceRevision")
        for chunk_id in chunk_ids
    ):
        return {
            "schema": "atlas.oak-hypergraph-rag-pipeline.v1",
            "status": "PREFILL_SOURCE_BINDING_READBACK_INVALID",
            "canonicalAuthority": False,
            "writesPerformed": False,
            "hiddenStatePersisted": False,
        }

    sealed_manifest = build_sealed_oak_manifest_v1(
        task_id=task_id,
        source_refs=source_refs,
        source_revision=source_revision,
        workspace_revision=workspace_revision,
        graph_snapshot_revision=graph_snapshot_revision,
        allowed_oak_ops=OAK_ALLOWLISTED_READONLY_OPS,
        prefill_hits=hits,
    )
    if not verify_sealed_oak_manifest_v1(sealed_manifest):
        raise RuntimeError("SEALED_MANIFEST_VERIFICATION_FAILED")

    if context_manifest_v2 is None or scoped_ace_readback is None:
        recommendation = {
            "schema": "atlas.dspy-predict-ace-recommendation.v1",
            "status": "CANONICAL_ACE_CONTEXT_REQUIRED",
            "citationVerified": False,
            "canonicalAuthority": False,
            "writesPerformed": False,
        }
    else:
        # DSPy is only needed for the separately admitted synthesis branch.
        from atlas_graph_runtime.dspy_predict_ace_recommender_v1 import (
            run_dspy_predict_ace_recommender_v1,
        )

        recommendation = run_dspy_predict_ace_recommender_v1(
            task_query=query_text,
            context_manifest=context_manifest_v2,
            records=ace_records,
            scoped_readback=scoped_ace_readback,
            lm=lm,
            base_url=base_url,
            max_chunks=top_k,
            model_revision=model_revision,
            program_revision=program_revision,
            token_counter=token_counter,
        )

    return {
        "schema": "atlas.oak-hypergraph-rag-pipeline.v1",
        "status": recommendation.get("status", "UNKNOWN"),
        "canonicalAuthority": False,
        "writesPerformed": False,
        "hiddenStatePersisted": False,
        "prefillManifestChecksum": sealed_manifest["manifestChecksum"],
        "allowedOakOps": sealed_manifest["allowedOakOps"],
        "memoryTelemetry": prefill.get("memoryTelemetry"),
        "recommendation": recommendation,
    }
