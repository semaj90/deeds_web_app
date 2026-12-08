"""GraphRAG + OAKLib + NetworkX PageRank -> EG2-aligned feature matrix (v2).

Connects:
  - PostgreSQL 18 EG2 vector readback bundle with exact chunk lineage
  - admitted DOC-14 relations only (proposal rows are rejected; OAK candidates remain advisory)
  - NetworkX `run_pagerank_v2` CPU oracle (`atlas.graph-execution-receipt.v2`)
  - Vectorized float32 cosine similarity + pinned `[N, F]` feature matrix (AGENTS.md § 8)
  - diagnostic ranking score and identity-bound XGBoost feature export (not training labels).
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import sys
from pathlib import Path
from typing import Any, Sequence

import numpy as np

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from python.atlas_graph_runtime.contracts import TypedGraphEdge
from python.atlas_graph_runtime.networkx_executor import run_pagerank_v2

EG2_STORED_REPRESENTATION_ID_V1 = "semantic_768_eg2_trt_rtx_v1"
EG2_QUERY_RECIPE_ID_V1 = "embeddinggemma2-trt-rtx-code-retrieval-doc-v1"
FEATURE_COLUMNS_V2 = (
    "eg2_cosine_similarity",
    "eg2_cosine_available",
    "pagerank_prior",
    "concept_overlap_jaccard",
    "relation_degree_norm",
    "chunk_char_len_norm",
)
SHA256_RE = __import__("re").compile(r"^sha256:[0-9a-f]{64}$")
UUID_RE = __import__("re").compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$", __import__("re").I)


def _sha256_bytes(data: bytes) -> str:
    return f"sha256:{hashlib.sha256(data).hexdigest()}"


def _float32_le_sha256(values: np.ndarray) -> str:
    vector = np.asarray(values, dtype="<f4").reshape(-1)
    return _sha256_bytes(vector.tobytes(order="C"))


def _validate_query_embedding_receipt_v1(
    *, query_embedding: np.ndarray, query_identity: dict[str, Any],
    receipt: dict[str, Any] | None, model_revision: str,
) -> None:
    if not isinstance(receipt, dict):
        raise ValueError("QUERY_EG2_EMBEDDING_RECEIPT_REQUIRED")
    if receipt.get("schema") != "atlas.eg2-query-embedding-receipt.v1" or receipt.get("status") != "VERIFIED":
        raise ValueError("QUERY_EG2_EMBEDDING_RECEIPT_UNQUALIFIED")
    if receipt.get("representationId") != EG2_STORED_REPRESENTATION_ID_V1:
        raise ValueError("QUERY_EG2_EMBEDDING_RECEIPT_REPRESENTATION_MISMATCH")
    if receipt.get("modelRevision") != model_revision:
        raise ValueError("QUERY_EG2_EMBEDDING_RECEIPT_MODEL_MISMATCH")
    if receipt.get("inputSha256") != query_identity.get("inputSha256"):
        raise ValueError("QUERY_EG2_EMBEDDING_RECEIPT_INPUT_MISMATCH")
    if receipt.get("queryRecipeId") != query_identity.get("queryRecipeId"):
        raise ValueError("QUERY_EG2_EMBEDDING_RECEIPT_RECIPE_MISMATCH")
    if receipt.get("promptRevision") != query_identity.get("promptRevision") or receipt.get("promptRevision") != "embeddinggemma.task-prompts.google-v1":
        raise ValueError("QUERY_EG2_EMBEDDING_RECEIPT_PROMPT_MISMATCH")
    if receipt.get("inputMode") != "code_retrieval_query" or query_identity.get("inputMode") != "code_retrieval_query":
        raise ValueError("QUERY_EG2_EMBEDDING_RECEIPT_MODE_MISMATCH")
    if receipt.get("vectorDimension") != 768:
        raise ValueError("QUERY_EG2_EMBEDDING_RECEIPT_DIMENSION_MISMATCH")
    if not str(receipt.get("backendId") or "").strip():
        raise ValueError("QUERY_EG2_EMBEDDING_RECEIPT_BACKEND_REQUIRED")
    if receipt.get("vectorSha256") != _float32_le_sha256(query_embedding):
        raise ValueError("QUERY_EG2_EMBEDDING_RECEIPT_VECTOR_DIGEST_MISMATCH")


def _candidate_key_digest(candidates: Sequence[dict[str, Any]]) -> str:
    keys = [
        [str(c.get("sourceId") or "").lower(), str(c.get("representationId") or ""),
         str(c.get("modelRevision") or ""), str(c.get("inputSha256") or "")]
        for c in candidates
    ]
    return _sha256_bytes(json.dumps(keys, separators=(",", ":")).encode("utf-8"))


def _validate_admitted_relation_v1(relation: dict[str, Any], *, graph_revision: str) -> None:
    """Reject proposal-shaped rows at the graph-feature boundary.

    A source-backed proposal is still not a graph edge. The caller must pass a
    row from the existing admission owner, carrying the exact graph revision,
    source identity, and evidence reference that were admitted together.
    """
    if relation.get("admissionState") != "GRAPH_ADMITTED" or relation.get("canonicalAuthority") is not True:
        raise ValueError("RELATION_NOT_GRAPH_ADMITTED")
    if relation.get("graphRevision") != graph_revision:
        raise ValueError("RELATION_GRAPH_REVISION_MISMATCH")
    if not all(str(relation.get(field) or "").strip() for field in ("sourceRef", "sourceRevision", "evidenceRef")):
        raise ValueError("RELATION_SOURCE_EVIDENCE_BINDING_REQUIRED")
    if not all(str(relation.get(field) or "").strip() for field in ("subjectId", "objectId", "predicate")):
        raise ValueError("RELATION_ENDPOINTS_AND_PREDICATE_REQUIRED")


def compile_graphrag_oak_matrix_v1(
    *,
    chunks: Sequence[dict[str, Any]],
    relations: Sequence[dict[str, Any]],
    oak_concepts_by_ref: dict[str, list[str]],
    embeddings: np.ndarray,
    query_embedding: np.ndarray,
    graph_revision: str,
    model_revision: str,
    query_identity: dict[str, Any],
    query_embedding_receipt: dict[str, Any] | None,
) -> dict[str, Any]:
    """Build EG2-bound candidate features; heuristic scores are diagnostic, never labels."""
    n = len(chunks)
    if n == 0:
        raise ValueError("EMPTY_CHUNK_COHORT")
    emb = np.asarray(embeddings, dtype=np.float32)
    q = np.asarray(query_embedding, dtype=np.float32).reshape(-1)
    if emb.ndim != 2 or emb.shape != (n, 768) or q.shape != (768,):
        raise ValueError("EMBEDDING_SHAPE_MISMATCH")
    if not np.all(np.isfinite(q)) or float(np.linalg.norm(q)) == 0.0:
        raise ValueError("QUERY_EG2_VECTOR_INVALID")
    if query_identity.get("queryRecipeId") != EG2_QUERY_RECIPE_ID_V1:
        raise ValueError("QUERY_EG2_RECIPE_UNQUALIFIED")
    if query_identity.get("representationId") != EG2_STORED_REPRESENTATION_ID_V1:
        raise ValueError("QUERY_EG2_REPRESENTATION_MISMATCH")
    if query_identity.get("modelRevision") != model_revision or not model_revision.strip():
        raise ValueError("QUERY_EG2_MODEL_REVISION_MISMATCH")
    if not SHA256_RE.fullmatch(str(query_identity.get("inputSha256") or "")):
        raise ValueError("QUERY_EG2_INPUT_DIGEST_REQUIRED")
    if query_identity.get("inputMode") != "code_retrieval_query":
        raise ValueError("QUERY_EG2_INPUT_MODE_UNQUALIFIED")
    if query_identity.get("promptRevision") != "embeddinggemma.task-prompts.google-v1":
        raise ValueError("QUERY_EG2_PROMPT_REVISION_UNQUALIFIED")
    _validate_query_embedding_receipt_v1(
        query_embedding=q, query_identity=query_identity,
        receipt=query_embedding_receipt, model_revision=model_revision,
    )

    seen_chunk_ids: set[str] = set()
    seen_source_ids: set[str] = set()
    workspace_revision: str | None = None
    candidate_available: list[bool] = []
    for idx, chunk in enumerate(chunks):
        chunk_id = str(chunk.get("chunkId") or "").strip()
        source_id = str(chunk.get("sourceId") or "").strip().lower()
        if not chunk_id or chunk_id in seen_chunk_ids:
            raise ValueError("EG2_CANDIDATE_CHUNK_ID_MISSING_OR_DUPLICATE")
        if not source_id or source_id in seen_source_ids:
            raise ValueError("EG2_CANDIDATE_SOURCE_ID_MISSING_OR_DUPLICATE")
        if not UUID_RE.fullmatch(source_id):
            raise ValueError("EG2_CANDIDATE_SOURCE_ID_INVALID")
        seen_chunk_ids.add(chunk_id)
        seen_source_ids.add(source_id)
        if not all(str(chunk.get(field) or "").strip() for field in ("sourceRef", "sourceRevision", "workspaceRevision", "contentHash", "sourceFamily")):
            raise ValueError("EG2_CANDIDATE_SOURCE_LINEAGE_REQUIRED")
        if not all(SHA256_RE.fullmatch(str(chunk.get(field) or "")) for field in ("sourceRevision", "workspaceRevision", "contentHash")):
            raise ValueError("EG2_CANDIDATE_REVISION_INVALID")
        if workspace_revision is None:
            workspace_revision = str(chunk["workspaceRevision"])
        elif workspace_revision != chunk["workspaceRevision"]:
            raise ValueError("EG2_CANDIDATE_WORKSPACE_REVISION_MISMATCH")
        if chunk.get("representationId") != EG2_STORED_REPRESENTATION_ID_V1:
            raise ValueError("EG2_CANDIDATE_REPRESENTATION_MISMATCH")
        if chunk.get("modelRevision") != model_revision:
            raise ValueError("EG2_CANDIDATE_MODEL_REVISION_MISMATCH")
        available = bool(chunk.get("embeddingAvailable", True))
        if not isinstance(chunk.get("embeddingAvailable", True), bool):
            raise ValueError("EG2_CANDIDATE_EMBEDDING_AVAILABILITY_INVALID")
        candidate_available.append(available)
        digest = chunk.get("inputSha256")
        if available and not SHA256_RE.fullmatch(str(digest or "")):
            raise ValueError("EG2_CANDIDATE_INPUT_DIGEST_REQUIRED")
        if not available and digest is not None:
            raise ValueError("EG2_MISSING_VECTOR_MUST_HAVE_NULL_INPUT_DIGEST")
        if available and not np.all(np.isfinite(emb[idx])):
            raise ValueError("EG2_CANDIDATE_VECTOR_NONFINITE")
        if not available and not np.isnan(emb[idx]).all():
            raise ValueError("EG2_MISSING_VECTOR_MUST_REMAIN_NULL")

    # Pending proposals are never graph input. Validate the full relation batch
    # before computing any derived graph feature.
    for relation in relations:
        _validate_admitted_relation_v1(relation, graph_revision=graph_revision)

    # 1. Build directed NetworkX graph over unique sourceRefs + targetRefs
    node_refs = sorted(
        {str(c["sourceRef"]) for c in chunks}
        | {str(r["subjectId"]) for r in relations if r.get("subjectId")}
        | {str(r["objectId"]) for r in relations if r.get("objectId")}
    )
    ordinal_by_ref = {ref: idx for idx, ref in enumerate(node_refs)}
    edges: list[TypedGraphEdge] = []
    out_degree: dict[str, int] = {}
    for rel in relations:
        src = str(rel.get("subjectId") or "")
        dst = str(rel.get("objectId") or "")
        if src in ordinal_by_ref and dst in ordinal_by_ref:
            edges.append(
                TypedGraphEdge(
                    src_ordinal=ordinal_by_ref[src],
                    dst_ordinal=ordinal_by_ref[dst],
                    kind=str(rel.get("predicate") or "TASK_REFERENCES_DOCUMENT"),
                    weight=1.0,
                )
            )
            out_degree[src] = out_degree.get(src, 0) + 1
            out_degree[dst] = out_degree.get(dst, 0) + 1

    pr_scores, pr_receipt = run_pagerank_v2(
        graph_revision=graph_revision,
        node_ordinals=list(range(len(node_refs))),
        edges=edges,
    )

    # 2. Vectorized cosine similarity [N]
    q_norm = float(np.linalg.norm(q))
    emb_norms = np.linalg.norm(emb, axis=1)
    cos_sims = np.full((n,), np.nan, dtype=np.float32)
    for idx, available in enumerate(candidate_available):
        if not available:
            continue
        if emb_norms[idx] <= 0.0:
            raise ValueError("EG2_CANDIDATE_VECTOR_ZERO_NORM")
        cos_sims[idx] = float(np.dot(emb[idx], q) / (emb_norms[idx] * q_norm))

    # 3. Assemble a pinned [N, 6] float32 matrix. Missing cosine remains NaN
    # with an explicit availability mask; diagnostics are never training labels.
    all_query_concepts = {c for cs in oak_concepts_by_ref.values() for c in cs}
    max_deg = max(1, max(out_degree.values(), default=1))
    matrix = np.zeros((n, len(FEATURE_COLUMNS_V2)), dtype=np.float32)
    ordinal_map: list[dict[str, Any]] = []
    xgb_rl_rows: list[dict[str, Any]] = []

    for idx, ch in enumerate(chunks):
        ref = str(ch["sourceRef"])
        concepts = set(oak_concepts_by_ref.get(ref, []))
        jaccard = (
            float(len(concepts & all_query_concepts)) / float(len(concepts | all_query_concepts))
            if all_query_concepts
            else 0.0
        )
        pr_val = float(pr_scores.get(ordinal_by_ref.get(ref, -1), 0.0))
        deg_norm = float(out_degree.get(ref, 0)) / float(max_deg)
        char_norm = min(1.0, float(len(str(ch.get("text") or ""))) / 8192.0)

        matrix[idx, 0] = float(cos_sims[idx])
        matrix[idx, 1] = 1.0 if candidate_available[idx] else 0.0
        matrix[idx, 2] = pr_val
        matrix[idx, 3] = jaccard
        matrix[idx, 4] = deg_norm
        matrix[idx, 5] = char_norm

        ordinal_map.append({
            "ordinal": idx,
            "chunkId": ch["chunkId"],
            "sourceId": ch["sourceId"],
            "sourceRef": ref,
            "sourceRevision": ch["sourceRevision"],
            "workspaceRevision": ch["workspaceRevision"],
            "contentHash": ch["contentHash"],
            "representationId": ch["representationId"],
            "modelRevision": ch["modelRevision"],
            "inputSha256": ch.get("inputSha256"),
            "sourceFamily": ch["sourceFamily"],
            "queryRecipeId": EG2_QUERY_RECIPE_ID_V1,
            "queryInputSha256": query_identity["inputSha256"],
            "graphRevision": graph_revision,
            "eg2CosineSimilarity": None if not candidate_available[idx] else round(float(cos_sims[idx]), 6),
            "eg2CosineAvailable": candidate_available[idx],
        })
        diagnostic_score = round(
            0.55 * (float(cos_sims[idx]) if candidate_available[idx] else 0.0) + 0.25 * pr_val + 0.20 * jaccard, 6
        )
        xgb_rl_rows.append({
            "ordinal": idx,
            "chunkId": ch["chunkId"],
            "sourceId": ch["sourceId"],
            "sourceRef": ref,
            "sourceRevision": ch["sourceRevision"],
            "workspaceRevision": ch["workspaceRevision"],
            "contentHash": ch["contentHash"],
            "representationId": ch["representationId"],
            "modelRevision": ch["modelRevision"],
            "inputSha256": ch.get("inputSha256"),
            "sourceFamily": ch["sourceFamily"],
            "queryRecipeId": EG2_QUERY_RECIPE_ID_V1,
            "queryInputSha256": query_identity["inputSha256"],
            "graphRevision": graph_revision,
            "features": [round(float(x), 6) if np.isfinite(x) else None for x in matrix[idx]],
            "diagnosticScore": diagnostic_score,
            "trainingEligible": False,
            "oakConcepts": sorted(concepts),
        })

    return {
        "schema": "atlas.graphrag-oak-matrix-eg2.v2",
        "featureColumns": list(FEATURE_COLUMNS_V2),
        "matrixShape": [int(matrix.shape[0]), int(matrix.shape[1])],
        "dtype": "float32",
        "modelRevision": model_revision,
        "representationId": EG2_STORED_REPRESENTATION_ID_V1,
        "queryRecipeId": EG2_QUERY_RECIPE_ID_V1,
        "queryInputSha256": query_identity["inputSha256"],
        "queryEmbeddingReceipt": query_embedding_receipt,
        "graphRevision": graph_revision,
        "candidateOrdinalMapChecksum": _sha256_bytes(
            json.dumps(ordinal_map, sort_keys=True, separators=(",", ":")).encode("utf-8")
        ),
        "matrixChecksum": _sha256_bytes(matrix.tobytes()),
        "pageRankReceipt": pr_receipt.__dict__,
        "xgbAndRlRows": xgb_rl_rows,
        "trainingEligible": False,
        "canonicalAuthority": False,
        "writesPerformed": False,
    }


def export_xgb_csv_and_grpo_pairs_v1(
    *,
    rows: Sequence[dict[str, Any]],
    csv_path: Path,
    grpo_path: Path,
    query_identity: dict[str, Any],
    model_revision: str,
    graph_revision: str,
    query_embedding_receipt: dict[str, Any],
    readback_receipt: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Export feature-only CSV and a non-training diagnostic receipt.

    The feature file intentionally contains no target/label column. Reviewed
    relevance labels must be joined later by exact candidate and revision keys.
    """
    csv_path.parent.mkdir(parents=True, exist_ok=True)
    grpo_path.parent.mkdir(parents=True, exist_ok=True)
    qid = _sha256_bytes("\0".join((
        query_identity["inputSha256"], query_identity["queryRecipeId"], model_revision,
        query_embedding_receipt["vectorSha256"],
    )).encode("utf-8"))
    columns = (
        "query_group_id", "candidate_ordinal", "chunk_id", "source_id", "source_ref",
        "source_revision", "workspace_revision", "content_hash", "source_family",
        "representation_id", "model_revision", "input_sha256", "query_recipe_id",
        "query_input_sha256", "graph_revision", *FEATURE_COLUMNS_V2,
    )
    with csv_path.open("w", encoding="utf-8", newline="") as f:
        writer = csv.writer(f)
        writer.writerow(columns)
        for r in rows:
            values = [
                qid, r["ordinal"], r["chunkId"], r["sourceId"], r["sourceRef"],
                r["sourceRevision"], r["workspaceRevision"], r["contentHash"], r["sourceFamily"],
                r["representationId"], r["modelRevision"], r.get("inputSha256") or "",
                r["queryRecipeId"], r["queryInputSha256"], graph_revision,
                *["" if np.isnan(float(x)) else float(x) for x in r["features"]],
            ]
            writer.writerow(values)

    metadata = {
        "schema": "atlas.eg2-xgboost-feature-export.v2",
        "featureSchema": "atlas.graphrag-oak-matrix-eg2.v2",
        "featureColumns": list(FEATURE_COLUMNS_V2),
        "queryGroupId": qid,
        "queryRecipeId": query_identity["queryRecipeId"],
        "queryPromptRevision": query_identity["promptRevision"],
        "queryInputMode": query_identity["inputMode"],
        "queryVectorSha256": query_embedding_receipt["vectorSha256"],
        "queryInputSha256": query_identity["inputSha256"],
        "representationId": EG2_STORED_REPRESENTATION_ID_V1,
        "modelRevision": model_revision,
        "graphRevision": graph_revision,
        "pg18ReadbackReceiptSha256": _sha256_bytes(
            json.dumps(readback_receipt, sort_keys=True, separators=(",", ":")).encode("utf-8")
        ) if readback_receipt is not None else None,
        "rowCount": len(rows),
        "labelSource": None,
        "trainingEligible": False,
        "canonicalAuthority": False,
        "writesPerformed": False,
    }
    csv_bytes = csv_path.read_bytes()
    metadata["csvSha256"] = _sha256_bytes(csv_bytes)
    metadata_path = csv_path.with_suffix(csv_path.suffix + ".manifest.json")
    metadata_path.write_text(json.dumps(metadata, indent=2) + "\n", encoding="utf-8")
    grpo_path.write_text(json.dumps({
        "schema": "atlas.eg2-xgboost-diagnostic.v2",
        "status": "NOT_TRAINING_DATA",
        "rowCount": len(rows),
        "trainingEligible": False,
        "reason": "FIXED_FEATURE_DIAGNOSTICS_ARE_NOT_INDEPENDENT_LABELS",
    }, indent=2) + "\n", encoding="utf-8")
    return {
        "xgbCsvPath": str(csv_path),
        "xgbRowCount": len(rows),
        "xgbCsvSha256": metadata["csvSha256"],
        "manifestPath": str(metadata_path),
        "diagnosticReceiptPath": str(grpo_path),
        "trainingEligible": False,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="GraphRAG + OAKLib + NetworkX PageRank matrix compiler.")
    parser.add_argument("--input-bundle", type=Path)
    parser.add_argument("--output-dir", type=Path)
    args = parser.parse_args()

    repo_root = REPO_ROOT
    if args.input_bundle is None:
        print(json.dumps({"status": "BLOCKED_EG2_READBACK_BUNDLE_REQUIRED", "trainingEligible": False, "writesPerformed": False}))
        raise SystemExit(2)
    bundle_path = args.input_bundle.resolve()
    bundle = json.loads(bundle_path.read_text(encoding="utf-8"))
    if bundle.get("schema") != "atlas.eg2-candidate-readback-bundle.v1" or bundle.get("readbackVerified") is not True:
        raise SystemExit("BLOCKED_EG2_READBACK_BUNDLE_UNQUALIFIED")
    query_identity = bundle.get("queryIdentity") or {}
    query_embedding_receipt = bundle.get("queryEmbeddingReceipt")
    if bundle.get("representationId") != EG2_STORED_REPRESENTATION_ID_V1:
        raise SystemExit("BLOCKED_EG2_BUNDLE_REPRESENTATION_MISMATCH")
    chunks = bundle.get("candidates") or []
    if not chunks or not isinstance(chunks, list):
        raise SystemExit("BLOCKED_EG2_BUNDLE_EMPTY")
    readback = bundle.get("readbackReceipt") or {}
    if (
        readback.get("schema") != "atlas.eg2-pg18-readback-receipt.v1"
        or readback.get("table") != "public.codebase_chunk_eg2_embeddings"
        or readback.get("transactionMode") != "READ_ONLY"
        or readback.get("rowCount") != len(chunks)
        or readback.get("candidateKeysSha256") != _candidate_key_digest(chunks)
    ):
        raise SystemExit("BLOCKED_EG2_READBACK_RECEIPT_MISMATCH")
    embeddings = np.asarray([c.get("embedding") if c.get("embeddingAvailable", True) else [np.nan] * 768 for c in chunks], dtype=np.float32)
    relations = bundle.get("relations") or []
    oak_map = bundle.get("oakConceptsByRef") or {}
    model_revision = str(bundle.get("modelRevision") or "")
    graph_revision = str(bundle.get("graphRevision") or "")
    if not SHA256_RE.fullmatch(graph_revision):
        raise SystemExit("BLOCKED_GRAPH_REVISION_REQUIRED")
    res = compile_graphrag_oak_matrix_v1(
        chunks=chunks,
        relations=relations,
        oak_concepts_by_ref=oak_map,
        embeddings=embeddings,
        query_embedding=np.asarray(bundle.get("queryEmbedding"), dtype=np.float32),
        graph_revision=graph_revision,
        model_revision=model_revision,
        query_identity=query_identity,
        query_embedding_receipt=query_embedding_receipt,
    )
    res["pg18ReadbackReceipt"] = readback
    out_dir = (args.output_dir or (repo_root / ".tmp" / "atlas" / "eg2-xgb-v2")).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    csv_path = out_dir / "eg2-xgb-features-v2.csv"
    diag_path = out_dir / "eg2-xgb-diagnostic-v2.json"
    export = export_xgb_csv_and_grpo_pairs_v1(
        rows=res["xgbAndRlRows"], csv_path=csv_path, grpo_path=diag_path,
        query_identity=query_identity, model_revision=model_revision, graph_revision=graph_revision,
        query_embedding_receipt=query_embedding_receipt,
        readback_receipt=readback,
    )
    res["featureExport"] = export
    out_path = out_dir / "graphrag-oak-eg2-matrix-v2.json"
    out_path.write_text(json.dumps(res, indent=2, allow_nan=False) + "\n", encoding="utf-8")
    print(json.dumps({
        "schema": res["schema"],
        "matrixShape": res["matrixShape"],
        "matrixChecksum": res["matrixChecksum"],
        "pageRankStatus": res["pageRankReceipt"]["status"],
        "rowCount": len(res["xgbAndRlRows"]),
        "datasetExport": export,
        "trainingEligible": False,
        "reportPath": str(out_path),
    }, indent=2))
