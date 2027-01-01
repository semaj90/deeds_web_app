"""Train a candidate NestedSemanticAutoencoder from the canonical 768-D column.

The source query reads the revisioned EG2 representation from
codebase_chunk_eg2_embeddings and joins identity/revisions from codebase_chunk_index.
The admitted source authority and per-row provenance gates remain closed, so any artifact
from this trainer is a candidate and cannot close SEMANTIC_OWNER_PROVEN or LATENT_FAMILY_PROVEN.
It writes a local checkpoint and checksummed receipt, never Postgres rows.

Usage:
  python train_latent_autoencoder.py --limit 2000 --epochs 20            # bounded proof run
  python train_latent_autoencoder.py --limit 0 --epochs 50 --out ckpt.safetensors # full corpus
"""
from __future__ import annotations

import os

# Must be set before CUDA initializes (i.e. before `import torch` below actually touches the
# GPU) - torch.use_deterministic_algorithms(True) raises at the first CuBLAS matmul otherwise
# (RuntimeError, confirmed live 2026-08-29: "CUBLAS_WORKSPACE_CONFIG=:4096:8 or :16:8" required
# for deterministic behavior on CUDA >= 10.2, per PyTorch's own error message). This is the
# documented requirement, not a workaround that weakens determinism.
os.environ.setdefault("CUBLAS_WORKSPACE_CONFIG", ":4096:8")

import argparse
import gzip
import json
import random
import re
import sys
import time
from hashlib import sha256
from pathlib import Path

sys.path.insert(0, os.path.dirname(__file__))
from atlas_compute.checkpoint_io_v1 import save_state_dict_safetensors

# Deliberately false until SEMANTIC_OWNER_PROVEN and a frozen, admitted
# semantic_768 input manifest are independently proven. Keep the direct Python
# entrypoint fail-closed too; the npm wrapper is not the only way to invoke it.
TRAINING_AUTHORITY_PROVEN = False
TARGET_EG2_REPRESENTATION_ID = "semantic_768_eg2_trt_rtx_v1"
CANONICAL_EG2_VECTOR_COLUMN = "embedding_fp32"
EXPECTED_AE_DATABASE = "legal_ai_db"


def classify_ae_database_profile(database: str, expected: str = EXPECTED_AE_DATABASE) -> tuple[str, str | None]:
    if database != expected:
        return "BLOCKED_WRONG_DATABASE_PROFILE", f"database={database} expected={expected}"
    return "READY_DATABASE_PROFILE", None


def classify_ae_fp32_column(column: dict | None) -> tuple[str, str | None]:
    """Validate PostgreSQL's declared EG2 reference column without treating casts as FP32."""
    if column is None:
        return "BLOCKED_CANONICAL_FP32_COLUMN_MISSING", "embedding_fp32 not found"
    declared_type = str(column.get("format_type") or "").strip()
    match = re.fullmatch(r"vector\((\d+)\)", declared_type)
    if not match:
        return "BLOCKED_FP32_COLUMN_WRONG_TYPE", f"type={declared_type}"
    if int(match.group(1)) != 768:
        return "BLOCKED_FP32_COLUMN_WRONG_DIMENSIONS", f"dimensions={match.group(1)} expected=768"
    derivation = f"{column.get('generation_expression') or ''} {column.get('column_default') or ''}".lower()
    if re.search(r"halfvec|\bembedding\b", derivation):
        return "BLOCKED_FP32_DERIVED_FROM_HALFVEC", "column expression/default derives from an existing embedding"
    return "READY_FP32_COLUMN_SHAPE", None



def blocked_training_report(
    with_context: bool = False,
    quant_bits: int = 0,
    with_ldr: bool = False,
    with_firecrawl: bool = False,
) -> dict:
    quant_label = {0: "NONE", 1: "1_BIT_SIGN_CHALLENGER", 2: "2_BIT_TERNARY_CHALLENGER"}.get(quant_bits, "NONE")
    report = {
        "schema": "atlas.latent-autoencoder-training-plan.v1",
        "status": "TRAINING_BLOCKED",
        "reason": "SEMANTIC_WRITER_AND_ADMITTED_INPUT_PROVENANCE_REQUIRED",
        "architectureRevision": "atlas.latent-ae.768-512-256-128.v2",
        "input": {
            "representation": "semantic_768",
            "expectedModelFamily": "EmbeddingGemma",
            "dimensions": 768,
            "canonicalColumn": f"codebase_chunk_eg2_embeddings.{CANONICAL_EG2_VECTOR_COLUMN}",
            "representationId": TARGET_EG2_REPRESENTATION_ID,
            "writerAndPerRowProvenance": "NOT_PROVEN",
        },
        "encoderDimensions": [768, 512, 256, 128],
        "precisionPolicy": {
            "parameterDtype": "float32",
            "activationDtype": "float32",
            "autocast": "DISABLED",
            "quantization": quant_label,
            "quantBits": quant_bits,
            "lowerPrecisionChallengers": "PROPOSAL_ONLY_CHALLENGER_NOT_PROMOTED" if quant_bits in (1, 2) else "NOT_ENABLED",
        },
        "optionalEnrichment": {
            "withLdr": with_ldr,
            "withFirecrawl": with_firecrawl,
            "canonicalAuthority": False,
        },
        "outputs": {
            "latent_256": "learned_intermediate",
            "latent_128": "learned_bottleneck",
            "latent_64": "normalized_prefix_of_latent_128",
            "topology4d": "separate_revisioned_projection_from_latent_256",
        },
        "databaseRead": False,
        "trainingPerformed": False,
        "checkpointWritten": False,
    }
    if with_context:
        from atlas_graph_runtime.codebase_semantic_mlp_context_v1 import (
            CONTEXT_FEATURE_DIM_V1,
            CONTEXT_FEATURE_REVISION_V1,
            CONTEXTUAL_CONCAT_DIM_V1,
        )

        report["contextualInput"] = {
            "featureRevision": CONTEXT_FEATURE_REVISION_V1,
            "contextDimensions": CONTEXT_FEATURE_DIM_V1,
            "contextualConcatDimensions": CONTEXTUAL_CONCAT_DIM_V1,
            "fusionModule": "ContextualSemanticMlpFusionV1",
            "signals": ["domain_6class", "topology_4d", "structural_ast_cst_graph", "mrl_128_energy_ratio"],
            "canonicalAuthority": False,
        }
    return report


def load_cohort_manifest(manifest_path: str) -> dict[str, str]:
    """Return {source_id: input_sha256} from a frozen cohort manifest, after verifying its rows digest."""
    manifest_file = Path(manifest_path)
    manifest = json.loads(manifest_file.read_text(encoding="utf-8"))
    if manifest.get("schema") != "atlas.eg2-cohort-manifest.v1":
        raise ValueError("EG2_COHORT_MANIFEST_SCHEMA_MISMATCH")
    if manifest.get("representationId") != TARGET_EG2_REPRESENTATION_ID:
        raise ValueError("EG2_COHORT_MANIFEST_REPRESENTATION_MISMATCH")
    rows_file = manifest_file.parent / Path(manifest["rowsFile"]).name
    body = gzip.decompress(rows_file.read_bytes())
    if "sha256:" + sha256(body).hexdigest() != manifest.get("rowsSha256"):
        raise ValueError("EG2_COHORT_MANIFEST_DIGEST_MISMATCH")
    cohort: dict[str, str] = {}
    for line in body.decode("utf-8").splitlines():
        source_id, _ref, _revision, input_digest, _vector_digest = json.loads(line)
        if source_id in cohort:
            raise ValueError("EG2_COHORT_MANIFEST_DUPLICATE_ID")
        cohort[source_id] = input_digest
    if not cohort or len(cohort) != manifest.get("cohortRows"):
        raise ValueError("EG2_COHORT_MANIFEST_ROW_COUNT_MISMATCH")
    return cohort


def mrl_prefix_baselines(semantic_768, k: int = 10) -> dict[str, float]:
    """kNN recall of L2-renormalized MRL prefixes, on the same rows the AE latents are scored on."""
    import numpy as np
    from atlas_compute.latent_autoencoder import knn_recall

    source = np.asarray(semantic_768, dtype=np.float32)
    source = source / np.linalg.norm(source, axis=1, keepdims=True)
    out: dict[str, float] = {}
    for width in (256, 128, 64):
        prefix = source[:, :width]
        norms = np.linalg.norm(prefix, axis=1, keepdims=True)
        if not (norms > 0).all():
            raise ValueError(f"MRL_{width}_PREFIX_HAS_ZERO_NORM")
        out[f"mrl_knn_recall_{width}"] = knn_recall(source, prefix / norms, k)
    return out


def inspect_ae_database_readiness(
    database_url: str | None, cohort_ids: list[str] | None = None
) -> tuple[bool, dict]:
    """Read-only PG18 + pgvector + LangChain SQLDatabase readiness probe for ae:train."""
    import importlib.util

    langchain_sql_db_available = importlib.util.find_spec("langchain_community") is not None
    if not database_url:
        return False, {
            "schema": "atlas.ae-db-inspect.v1",
            "status": "UNCONFIGURED",
            "error": "DATABASE_URL_NOT_SET",
            "langchainSqlDatabaseAvailable": langchain_sql_db_available,
            "canonicalAuthority": False,
            "writesPerformed": False,
        }

    import psycopg2
    import psycopg2.extras

    conn = None
    try:
        conn = psycopg2.connect(database_url)
        conn.set_session(readonly=True, autocommit=True)
        with conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as cur:
            cur.execute("SELECT current_database() AS database_name")
            database_name = cur.fetchone()["database_name"]
            profile_verdict, profile_reason = classify_ae_database_profile(database_name)
            if profile_verdict != "READY_DATABASE_PROFILE":
                return True, {
                    "schema": "atlas.ae-db-inspect.v1",
                    "status": "OK",
                    "database": database_name,
                    "readinessVerdict": profile_verdict,
                    "readinessReason": profile_reason,
                    "canonicalAuthority": False,
                    "writesPerformed": False,
                }
            cur.execute("SHOW server_version")
            pg_version = cur.fetchone()["server_version"]
            cur.execute("SELECT extversion FROM pg_extension WHERE extname = 'vector'")
            vec_row = cur.fetchone()
            pgvector_version = vec_row["extversion"] if vec_row else None

            cur.execute(
                """
                SELECT a.attname AS column_name,
                       format_type(a.atttypid, a.atttypmod) AS format_type,
                       pg_get_expr(d.adbin, d.adrelid) AS generation_expression,
                       pg_get_expr(d.adbin, d.adrelid) AS column_default
                  FROM pg_attribute a
                  JOIN pg_class c ON c.oid = a.attrelid
                  JOIN pg_namespace n ON n.oid = c.relnamespace
                  LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
                 WHERE n.nspname = 'public'
                   AND c.relname = 'codebase_chunk_eg2_embeddings'
                   AND a.attname = %s AND a.attnum > 0 AND NOT a.attisdropped
                """,
                (CANONICAL_EG2_VECTOR_COLUMN,),
            )
            fp32_column = cur.fetchone()
            column_verdict, column_reason = classify_ae_fp32_column(dict(fp32_column) if fp32_column else None)
            if column_verdict != "READY_FP32_COLUMN_SHAPE":
                return True, {
                    "schema": "atlas.ae-db-inspect.v1",
                    "status": "OK",
                    "postgresVersion": pg_version,
                    "pgvectorVersion": pgvector_version,
                    "langchainSqlDatabaseAvailable": langchain_sql_db_available,
                    "targetRepresentationId": TARGET_EG2_REPRESENTATION_ID,
                    "canonicalVectorColumn": CANONICAL_EG2_VECTOR_COLUMN,
                    "readinessVerdict": column_verdict,
                    "readinessReason": column_reason,
                    "canonicalAuthority": False,
                    "writesPerformed": False,
                }

            cur.execute(
                """
                SELECT COUNT(*)::bigint AS total_rows,
                  COUNT(*) FILTER (WHERE e.embedding_fp32 IS NOT NULL)::bigint AS eg2_768_rows,
                  COUNT(*) FILTER (WHERE e.embedding_fp32 IS NULL)::bigint AS null_fp32_rows,
                  COUNT(*) FILTER (WHERE c.source_revision ~ '^sha256:[a-f0-9]{64}$')::bigint AS qualified_source_rev_rows,
                  COUNT(*) FILTER (WHERE c.workspace_revision ~ '^sha256:[a-f0-9]{64}$')::bigint AS qualified_workspace_rev_rows,
                  COUNT(*) FILTER (
                    WHERE e.embedding_fp32 IS NOT NULL AND c.source_ref IS NOT NULL AND c.source_ref <> ''
                      AND c.source_revision ~ '^sha256:[a-f0-9]{64}$'
                      AND c.workspace_revision ~ '^sha256:[a-f0-9]{64}$'
                      AND e.input_sha256 ~ '^[a-f0-9]{64}$'
                      AND e.input_truncated IS FALSE
                      AND e.model_revision IS NOT NULL AND btrim(e.model_revision) <> ''
                  )::bigint AS lineage_shaped_rows,
                  COUNT(*) FILTER (WHERE c.source_ref IS NULL OR c.source_ref = ''
                    OR c.source_revision IS NULL OR c.source_revision !~ '^sha256:[a-f0-9]{64}$'
                    OR c.workspace_revision IS NULL OR c.workspace_revision !~ '^sha256:[a-f0-9]{64}$'
                    OR e.input_sha256 IS NULL OR e.input_sha256 !~ '^[a-f0-9]{64}$'
                    OR e.input_truncated IS DISTINCT FROM FALSE
                    OR e.content_hash IS DISTINCT FROM c.content_hash)::bigint AS stale_binding_rows,
                  COALESCE(array_agg(DISTINCT e.model_revision) FILTER (WHERE e.model_revision IS NOT NULL), '{}') AS model_revisions,
                  COUNT(DISTINCT c.workspace_revision) FILTER (
                    WHERE c.workspace_revision ~ '^sha256:[a-f0-9]{64}$'
                  )::bigint AS distinct_qualified_workspace_revisions,
                  COUNT(DISTINCT e.model_revision)::bigint AS distinct_model_revisions
                FROM public.codebase_chunk_eg2_embeddings e
                LEFT JOIN public.codebase_chunk_index c ON c.id = e.source_id
                WHERE e.representation_id = %s
                  AND (%s::uuid[] IS NULL OR e.source_id = ANY(%s::uuid[]))
                """,
                (TARGET_EG2_REPRESENTATION_ID, cohort_ids, cohort_ids),
            )
            chunk_stats = dict(cur.fetchone())
            chunk_stats["cohort_manifest_rows"] = None if cohort_ids is None else len(cohort_ids)

            cur.execute(
                "SELECT upstream_revision FROM public.atlas_representations WHERE representation_id = %s",
                (TARGET_EG2_REPRESENTATION_ID,),
            )
            registry_row = cur.fetchone()

            cur.execute(
                """
                SELECT c.workspace_revision, e.model_revision, COUNT(*)::bigint AS rows
                FROM public.codebase_chunk_eg2_embeddings e
                JOIN public.codebase_chunk_index c ON c.id = e.source_id
                WHERE e.representation_id = %s
                  AND e.embedding_fp32 IS NOT NULL
                  AND c.source_ref IS NOT NULL AND c.source_ref <> ''
                  AND c.source_revision ~ '^sha256:[a-f0-9]{64}$'
                  AND c.workspace_revision ~ '^sha256:[a-f0-9]{64}$'
                  AND e.input_sha256 ~ '^[a-f0-9]{64}$'
                  AND e.input_truncated IS FALSE
                  AND (%s::uuid[] IS NULL OR e.source_id = ANY(%s::uuid[]))
                GROUP BY c.workspace_revision, e.model_revision
                ORDER BY rows DESC
                """,
                (TARGET_EG2_REPRESENTATION_ID, cohort_ids, cohort_ids),
            )
            chunk_stats["workspace_revision_breakdown"] = [dict(r) for r in cur.fetchall()]

            cur.execute("SELECT to_regclass('public.codebase_chunk_eg2_embeddings') IS NOT NULL AS present")
            eg2_present = bool(cur.fetchone()["present"])
            eg2_by_rep = []
            if eg2_present:
                cur.execute(
                    """
                    SELECT representation_id, model_revision, COUNT(*)::bigint AS rows,
                           COUNT(*) FILTER (WHERE input_sha256 ~ '^[a-f0-9]{64}$')::bigint AS digest_shaped_rows
                    FROM public.codebase_chunk_eg2_embeddings
                    GROUP BY representation_id, model_revision
                    ORDER BY representation_id, model_revision
                    """
                )
                eg2_by_rep = [dict(r) for r in cur.fetchall()]

            cur.execute(
                """
                SELECT tablename, indexname, indexdef
                FROM pg_indexes
                WHERE schemaname = 'public'
                  AND tablename IN ('codebase_chunk_index', 'codebase_chunk_eg2_embeddings')
                  AND (indexdef ILIKE '%USING hnsw%' OR indexdef ILIKE '%USING bm25%' OR indexdef ILIKE '%USING ivfflat%')
                ORDER BY tablename, indexname
                """
            )
            indexes = [dict(r) for r in cur.fetchall()]

        eligible = int(chunk_stats["lineage_shaped_rows"])
        distinct_ws = int(chunk_stats["distinct_qualified_workspace_revisions"])
        distinct_models = int(chunk_stats["distinct_model_revisions"])
        verdict = "BLOCKED_TRAINING_AUTHORITY_NOT_PROVEN"
        if int(chunk_stats["null_fp32_rows"]) > 0:
            verdict = "BLOCKED_FP32_NULL_VALUES"
        elif int(chunk_stats["stale_binding_rows"]) > 0:
            verdict = "BLOCKED_STALE_SOURCE_BINDING"
        elif (
            distinct_models != 1
            or not registry_row
            or chunk_stats["model_revisions"] != [registry_row["upstream_revision"]]
        ):
            verdict = "BLOCKED_MODEL_REVISION_INCOMPATIBLE"
        elif eligible == 0 or distinct_ws != 1 or distinct_models != 1:
            verdict = "BLOCKED_EG2_LINEAGE_OR_SINGLE_RECIPE_REQUIREMENTS"
        return True, {
            "schema": "atlas.ae-db-inspect.v1",
            "status": "OK",
            "database": database_name,
            "postgresVersion": pg_version,
            "pgvectorVersion": pgvector_version,
            "langchainSqlDatabaseAvailable": langchain_sql_db_available,
            "targetRepresentationId": TARGET_EG2_REPRESENTATION_ID,
            "eg2TrainingCohort": chunk_stats,
            "codebaseChunkEg2Embeddings": {
                "tablePresent": eg2_present,
                "rowsByRepresentation": eg2_by_rep,
            },
            "vectorAndBm25Indexes": indexes,
            "readinessVerdict": verdict,
            "fp32Column": dict(fp32_column),
            "representationRegistryRevision": registry_row["upstream_revision"] if registry_row else None,
            "canonicalAuthority": False,
            "writesPerformed": False,
        }
    except Exception as exc:
        return False, {
            "schema": "atlas.ae-db-inspect.v1",
            "status": "UNREACHABLE",
            "error": str(exc).splitlines()[0],
            "langchainSqlDatabaseAvailable": langchain_sql_db_available,
            "canonicalAuthority": False,
            "writesPerformed": False,
        }
    finally:
        if conn is not None:
            conn.close()


EG2_FETCH_CHUNK_ROWS = 2000
EG2_ROW_FIELDS = (
    "id", "source_ref", "source_revision", "workspace_revision",
    "representation_id", "model_revision", "input_sha256",
)


def parse_vector_text_chunk(texts: list[str | None]):
    """Parse pgvector '[x,y,...]' strings into one finite [n,768] float32 block."""
    import numpy as np

    block = np.empty((len(texts), 768), dtype=np.float32)
    for row_index, text in enumerate(texts):
        if text is None:
            raise ValueError("EG2_FP32_NULL_VALUE")
        vector = np.fromstring(text.strip("[]"), sep=",", dtype=np.float32)
        if vector.size != 768:
            raise ValueError(f"target EG2 representation must be [N,768], got width {vector.size}")
        block[row_index] = vector
    if not np.isfinite(block).all():
        raise ValueError("target EG2 embedding contains non-finite values")
    return block


def collect_eg2_rows(cursor, cohort: dict[str, str] | None = None, chunk_rows: int = EG2_FETCH_CHUNK_ROWS):
    """Drain an executed cursor in chunks, checking each row and keeping vectors as packed FP32.

    Only one chunk of vector text is alive at a time. Returns ({field: list}, [N,768] float32).
    """
    import numpy as np

    columns: dict[str, list] = {field: [] for field in EG2_ROW_FIELDS}
    packed = bytearray()
    while rows := cursor.fetchmany(chunk_rows):
        for row in rows:
            if cohort is not None and row["input_sha256"] != cohort.get(row["id"]):
                raise ValueError("EG2_COHORT_INPUT_DIGEST_DRIFT")
            if row["input_truncated"] is not False:
                raise ValueError("EG2_INPUT_TRUNCATION_UNQUALIFIED")
            if (
                row["source_ref"] is None
                or not row["source_ref"].strip()
                or row["embedding_content_hash"] is None
                or row["embedding_content_hash"] != row["source_content_hash"]
            ):
                raise ValueError("EG2_SOURCE_BINDING_STALE_OR_MISSING")
            for field in EG2_ROW_FIELDS:
                columns[field].append(row[field])
        packed += parse_vector_text_chunk([row["embedding"] for row in rows]).data
    vectors = np.frombuffer(packed, dtype=np.float32).reshape(-1, 768)
    return columns, vectors


def iter_training_batches(matrix, indices, batch_size: int, generator, device):
    """Yield shuffled batches of matrix[indices], moving one batch at a time to the device.

    The matrix stays in host memory. Trailing batches of fewer than 2 rows are skipped.
    """
    import torch

    order = torch.randperm(len(indices), generator=generator).numpy()
    for start in range(0, len(order), batch_size):
        batch_indices = indices[order[start:start + batch_size]]
        if len(batch_indices) < 2:
            continue
        yield torch.from_numpy(matrix[batch_indices]).to(device)


def encode_in_batches(model, matrix, indices, batch_size: int, device) -> dict:
    """Run the model over matrix[indices] in batches; outputs are gathered as host arrays."""
    import numpy as np
    import torch

    if len(indices) == 0:
        raise ValueError("ENCODE_EMPTY_SELECTION")
    parts: dict[str, list] = {}
    with torch.no_grad():
        for start in range(0, len(indices), batch_size):
            batch = torch.from_numpy(matrix[indices[start:start + batch_size]]).to(device)
            for name, value in model(batch).items():
                if name.startswith(("latent", "decoded")):
                    parts.setdefault(name, []).append(value.cpu().numpy())
    return {name: np.concatenate(values) for name, values in parts.items()}


def fetch_semantic_768(database_url: str, limit: int, cohort: dict[str, str] | None = None):
    """Read-only EG2 source, exact representation/model scoped and joined to chunk revisions."""
    import numpy as np
    import psycopg2
    import psycopg2.extras

    conn = psycopg2.connect(database_url)
    try:
        conn.set_session(readonly=True)
        # A named (server-side) cursor, so PostgreSQL sends rows in chunks instead of all at once.
        with conn.cursor(name="ae_eg2_rows", cursor_factory=psycopg2.extras.RealDictCursor) as cur:
            sql = """SELECT e.source_id::text AS id, c.source_ref, c.source_revision, c.workspace_revision,
                            e.representation_id, e.model_revision, e.input_sha256, e.input_truncated,
                            e.content_hash AS embedding_content_hash, c.content_hash AS source_content_hash,
                            e.embedding_fp32::text AS embedding
                       FROM public.codebase_chunk_eg2_embeddings e
                       LEFT JOIN public.codebase_chunk_index c ON c.id = e.source_id
                      WHERE e.representation_id = %s
                        AND (%s::uuid[] IS NULL OR e.source_id = ANY(%s::uuid[]))
                      ORDER BY e.source_id, e.model_revision"""
            cohort_ids = None if cohort is None else list(cohort)
            params: tuple = (TARGET_EG2_REPRESENTATION_ID, cohort_ids, cohort_ids)
            if limit > 0:
                sql += " LIMIT %s"
                params += (int(limit),)
            cur.execute(sql, params)
            columns, vectors = collect_eg2_rows(cur, cohort)
    finally:
        conn.close()
    if cohort is not None:
        expected = len(cohort) if limit <= 0 else min(limit, len(cohort))
        if len(columns["id"]) != expected:
            raise ValueError("EG2_COHORT_ROWS_MISSING_OR_DUPLICATED")
    return (*(columns[field] for field in EG2_ROW_FIELDS), vectors)


def build_input_row_digest_ledger(
    ids: list[str],
    source_refs: list[str],
    source_revisions: list[str],
    workspace_revisions: list[str],
    representation_ids: list[str],
    model_revisions: list[str],
    input_sha256s: list[str],
    embeddings,
    *,
    input_storage_column: str = "codebase_chunk_eg2_embeddings.embedding_fp32",
    input_storage_type: str = "vector(768)",
    input_storage_dtype: str = "float32",
    training_tensor_dtype: str = "float32",
) -> tuple[bytes, str, str]:
    import numpy as np

    row_count = len(ids)
    if not row_count or any(len(values) != row_count for values in (source_refs, source_revisions, workspace_revisions, representation_ids, model_revisions, input_sha256s)):
        raise ValueError("INPUT_ROW_LEDGER_CARDINALITY_MISMATCH")
    raw_matrix = np.asarray(embeddings)
    if raw_matrix.dtype != np.dtype("float32"):
        raise ValueError("INPUT_ROW_LEDGER_STORAGE_PRECISION_MISMATCH")
    if (
        input_storage_column != "codebase_chunk_eg2_embeddings.embedding_fp32"
        or input_storage_type != "vector(768)"
        or input_storage_dtype != "float32"
        or training_tensor_dtype != "float32"
    ):
        raise ValueError("INPUT_ROW_LEDGER_PRECISION_CONTRACT_MISMATCH")
    matrix = np.ascontiguousarray(raw_matrix)
    if matrix.shape != (row_count, 768) or not np.isfinite(matrix).all():
        raise ValueError("INPUT_ROW_LEDGER_MATRIX_INVALID")
    if len(set(ids)) != row_count:
        raise ValueError("INPUT_ROW_LEDGER_DUPLICATE_CHUNK_ID")
    revision_pattern = re.compile(r"^sha256:[a-f0-9]{64}$")
    if any(not isinstance(value, str) or not value for value in source_refs):
        raise ValueError("INPUT_ROW_LEDGER_SOURCE_REF_MISSING")
    if any(not isinstance(value, str) or not revision_pattern.fullmatch(value) for value in source_revisions):
        raise ValueError("INPUT_ROW_LEDGER_SOURCE_REVISION_UNQUALIFIED")
    if any(not isinstance(value, str) or not revision_pattern.fullmatch(value) for value in workspace_revisions):
        raise ValueError("INPUT_ROW_LEDGER_WORKSPACE_REVISION_UNQUALIFIED")
    if len(set(workspace_revisions)) != 1:
        raise ValueError("INPUT_ROW_LEDGER_WORKSPACE_REVISION_MIXED")
    if set(representation_ids) != {TARGET_EG2_REPRESENTATION_ID}:
        raise ValueError("INPUT_ROW_LEDGER_EG2_REPRESENTATION_MISMATCH")
    if any(not isinstance(value, str) or not value.strip() for value in model_revisions) or len(set(model_revisions)) != 1:
        raise ValueError("INPUT_ROW_LEDGER_EG2_MODEL_REVISION_MISSING_OR_MIXED")
    if any(not isinstance(value, str) or not re.fullmatch(r"[a-f0-9]{64}", value) for value in input_sha256s):
        raise ValueError("INPUT_ROW_LEDGER_EG2_INPUT_SHA256_UNQUALIFIED")

    lines = []
    for ordinal, (chunk_id, source_ref, source_revision, workspace_revision, representation_id, model_revision, input_sha256, vector) in enumerate(
        zip(ids, source_refs, source_revisions, workspace_revisions, representation_ids, model_revisions, input_sha256s, matrix, strict=True)
    ):
        row = {
            "schema": "atlas.latent-training-input-row.v2",
            "ordinal": ordinal,
            "codebaseChunkId": chunk_id,
            "sourceRef": source_ref,
            "sourceRevision": source_revision,
            "workspaceRevision": workspace_revision,
            "representationId": representation_id,
            "modelRevision": model_revision,
            "inputSha256": input_sha256,
            "inputStorageColumn": input_storage_column,
            "inputStorageType": input_storage_type,
            "inputStorageDtype": input_storage_dtype,
            "sourceModelExecutionDtype": None,
            "sourcePrecisionStatus": "NOT_RECORDED",
            "trainingTensorDtype": training_tensor_dtype,
            "embeddingSha256": sha256(np.ascontiguousarray(vector, dtype=np.float32).tobytes()).hexdigest(),
        }
        lines.append(json.dumps(row, sort_keys=True, separators=(",", ":"), ensure_ascii=False))
    payload = ("\n".join(lines) + "\n").encode("utf-8")
    return payload, sha256(payload).hexdigest(), workspace_revisions[0]


def semantic_input_snapshot_revision(workspace_revision: str, row_ledger_checksum: str, matrix_checksum: str) -> str:
    identity = json.dumps({
        "schema": "atlas.latent-semantic-input-snapshot.v1",
        "workspaceRevision": workspace_revision,
        "rowDigestLedgerChecksum": row_ledger_checksum,
        "semanticMatrixChecksum": matrix_checksum,
    }, sort_keys=True, separators=(",", ":")).encode("utf-8")
    return f"sha256:{sha256(identity).hexdigest()}"


def build_eg2_checkpoint_metadata(architecture_revision: str, model_revision: str,
                                  workspace_revision: str, snapshot_revision: str,
                                  row_ledger_checksum: str, matrix_checksum: str) -> dict[str, str]:
    """Bind the checkpoint to the actual training input without claiming FP32 storage."""
    if not architecture_revision.strip() or not model_revision.strip():
        raise ValueError("CHECKPOINT_MODEL_IDENTITY_REQUIRED")
    if not re.fullmatch(r"sha256:[a-f0-9]{64}", workspace_revision) or not re.fullmatch(r"sha256:[a-f0-9]{64}", snapshot_revision):
        raise ValueError("CHECKPOINT_SOURCE_REVISION_INVALID")
    if any(not re.fullmatch(r"[a-f0-9]{64}", digest) for digest in (row_ledger_checksum, matrix_checksum)):
        raise ValueError("CHECKPOINT_INPUT_DIGEST_INVALID")
    return {
        "architecture_revision": architecture_revision,
        "input_representation": "semantic_768",
        "representation_id": TARGET_EG2_REPRESENTATION_ID,
        "model_revision": model_revision,
        "workspace_revision": workspace_revision,
        "input_snapshot_revision": snapshot_revision,
        "row_ledger_sha256": row_ledger_checksum,
        "input_matrix_sha256": matrix_checksum,
        "input_storage_column": "codebase_chunk_eg2_embeddings.embedding_fp32",
        "input_storage_type": "vector(768)",
        "input_storage_dtype": "float32",
        "source_model_execution_dtype": "NOT_RECORDED",
        "source_precision_status": "NOT_PROVEN_ORIGINAL_MODEL_OUTPUT_PRECISION",
        "training_tensor_dtype": "float32",
        "input_dimension": "768",
        "latent_dimensions": "512,256,128",
        "artifact_kind": "inference_state_dict",
    }


def write_input_row_digest_ledger(path: str, payload: bytes) -> None:
    temporary_path = f"{path}.tmp-{os.getpid()}"
    os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
    try:
        with open(temporary_path, "xb") as output:
            output.write(payload)
            output.flush()
            os.fsync(output.fileno())
        os.replace(temporary_path, path)
    finally:
        if os.path.exists(temporary_path):
            os.remove(temporary_path)


def row_identity_checksum(ids: list[str]) -> str:
    digest = sha256()
    for chunk_id in sorted(ids):
        digest.update(chunk_id.encode("utf-8"))
    return digest.hexdigest()


def ordered_row_identity_checksum(ids: list[str]) -> str:
    """Unlike row_identity_checksum (order-independent, set membership only), this binds the
    EXACT ORDER fetch_semantic_768 returned (already ORDER BY id, so deterministic) — proves which
    55,169 vectors were trained, not just that some 55,169-row set was. Two different tables that
    happen to have the same 55,169 ids but different embeddings would still produce different
    semanticMatrixChecksum below; this checksum alone only proves row-set identity + order."""
    digest = sha256()
    for chunk_id in ids:
        digest.update(chunk_id.encode("utf-8"))
    return digest.hexdigest()


def semantic_matrix_checksum(embeddings: np.ndarray) -> str:
    """Checksums the actual ordered FP32 bytes — binds the receipt to the exact vectors trained
    on, not just their row identities. Catches the case row_identity_checksum can't: same ids,
    different embedding values (e.g. a re-embedding run between snapshot and training)."""
    import numpy as np
    return sha256(np.ascontiguousarray(embeddings, dtype=np.float32).data).hexdigest()


def source_grouped_split(source_refs: list[str], val_fraction: float, seed: int) -> tuple[np.ndarray, np.ndarray]:
    """Splits by DISTINCT source_ref, not by row — every chunk from one source file lands
    entirely in train or entirely in val, never both. Row-random splitting lets near-duplicate
    chunks from the same file leak across the split, inflating reconstruction/KNN metrics."""
    import numpy as np
    unique_sources = sorted(set(source_refs))
    rng = np.random.default_rng(seed=seed)
    perm = rng.permutation(len(unique_sources))
    val_source_count = max(1, int(len(unique_sources) * val_fraction))
    val_sources = set(np.array(unique_sources)[perm[:val_source_count]])
    source_array = np.array(source_refs)
    val_mask = np.isin(source_array, list(val_sources))
    val_idx = np.nonzero(val_mask)[0]
    train_idx = np.nonzero(~val_mask)[0]
    return train_idx, val_idx, len(unique_sources) - val_source_count, val_source_count


def main() -> None:
    with_context = "--with-context" in sys.argv[1:]
    with_ldr = "--with-ldr" in sys.argv[1:]
    with_firecrawl = "--with-firecrawl" in sys.argv[1:]
    db_inspect = "--db-inspect" in sys.argv[1:]
    quant_bits = 0
    for arg in sys.argv[1:]:
        if arg.startswith("--quant-bits="):
            quant_bits = int(arg.split("=", 1)[1])
    if quant_bits not in (0, 1, 2):
        raise ValueError(f"UNSUPPORTED_QUANT_BITS:{quant_bits}")
    if "--plan-only" in sys.argv[1:]:
        report = {
            **blocked_training_report(
                with_context=with_context,
                quant_bits=quant_bits,
                with_ldr=with_ldr,
                with_firecrawl=with_firecrawl,
            ),
            "mode": "PLAN_ONLY",
        }
        if db_inspect:
            cohort_path = next(
                (a.split("=", 1)[1] for a in sys.argv[1:] if a.startswith("--cohort-manifest=")), None
            )
            db_read, db_report = inspect_ae_database_readiness(
                os.environ.get("DATABASE_URL"),
                list(load_cohort_manifest(cohort_path)) if cohort_path else None,
            )
            report["databaseRead"] = db_read
            report["dbInspect"] = db_report
        print(json.dumps(report, sort_keys=True))
        return

    if not TRAINING_AUTHORITY_PROVEN:
        print(
            json.dumps(
                blocked_training_report(
                    with_context=with_context,
                    quant_bits=quant_bits,
                    with_ldr=with_ldr,
                    with_firecrawl=with_firecrawl,
                ),
                sort_keys=True,
            )
        )
        raise SystemExit(78)

    # Heavy/runtime imports happen only after the provenance gate opens.
    import numpy as np
    import psycopg2
    import psycopg2.extras
    import torch
    from torch.optim import AdamW
    from atlas_compute.latent_autoencoder import (
        NestedAutoencoderConfig,
        NestedSemanticAutoencoder,
        build_training_receipt,
        evaluate_nested_latents,
        nested_autoencoder_loss,
        receipt_checksum,
    )

    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--database-url",
        default=os.getenv("DATABASE_URL"),
        help="Protected PostgreSQL connection string; required only after the training authority gate opens.",
    )
    parser.add_argument("--limit", type=int, default=2000, help="0 = full corpus")
    parser.add_argument("--cohort-manifest", default=None, help="Frozen atlas.eg2-cohort-manifest.v1 JSON; restricts training rows to it")
    parser.add_argument("--epochs", type=int, default=20)
    parser.add_argument("--batch-size", type=int, default=256)
    parser.add_argument("--lr", type=float, default=1e-3)
    parser.add_argument("--weight-decay", type=float, default=1e-4)
    parser.add_argument("--val-fraction", type=float, default=0.1)
    parser.add_argument("--out", default="latent_autoencoder_768_512_256_128_candidate.safetensors")
    parser.add_argument("--receipt-out", default="docs/reports/latent-autoencoder-training-receipt-v2-candidate.json")
    parser.add_argument("--require-cuda", action="store_true", help="fail closed instead of silently falling back to CPU")
    parser.add_argument("--seed", type=int, default=0xA71A5)
    args = parser.parse_args()
    if not args.database_url:
        parser.error("DATABASE_URL_REQUIRED: configure protected DATABASE_URL or pass --database-url after training authority is admitted")

    # Determinism: seed every RNG this run touches, and force deterministic CUDA kernels rather
    # than silently accepting whichever algorithm is fastest. If an op refuses deterministic
    # execution, that's useful evidence to surface, not something to quietly work around.
    random.seed(args.seed)
    np.random.seed(args.seed)
    torch.manual_seed(args.seed)
    torch.cuda.manual_seed_all(args.seed)
    deterministic_algorithms_enabled = False
    try:
        torch.use_deterministic_algorithms(True)
        deterministic_algorithms_enabled = True
    except Exception as exc:
        print(json.dumps({"event": "DETERMINISM_WARNING", "message": str(exc)}))

    cuda_available = torch.cuda.is_available()
    if args.require_cuda and not cuda_available:
        print(json.dumps({"status": "FAILED", "reason": "CUDA_REQUIRED"}))
        raise RuntimeError("CUDA_REQUIRED")
    device = torch.device("cuda" if cuda_available else "cpu")
    device_info = {"event": "device_selected", "device": str(device), "cuda_available": cuda_available, "require_cuda": args.require_cuda}
    if cuda_available:
        device_info["torch_version"] = torch.__version__
        device_info["cuda_runtime_version"] = torch.version.cuda
        device_info["device_name"] = torch.cuda.get_device_name(0)
        device_info["device_capability"] = list(torch.cuda.get_device_capability(0))
    print(json.dumps(device_info))
    if device.type == "cpu":
        print(json.dumps({"event": "NO_FALLBACK_NOTICE", "message": "CUDA unavailable; training on CPU. This is logged explicitly, not silent. Pass --require-cuda to fail closed instead."}))

    print(json.dumps({"event": "fetching_data", "limit": args.limit}))
    (ids, source_refs, source_revisions, workspace_revisions, representation_ids,
     model_revisions, input_sha256s, embeddings) = fetch_semantic_768(
         args.database_url, args.limit,
         load_cohort_manifest(args.cohort_manifest) if args.cohort_manifest else None,
     )
    if len(ids) == 0:
        print(json.dumps({"status": "FAILED", "reason": "no rows fetched"}))
        sys.exit(1)
    print(json.dumps({"event": "data_fetched", "row_count": len(ids), "embedding_dim": embeddings.shape[1]}))

    input_ledger_bytes, input_ledger_checksum, input_workspace_revision = build_input_row_digest_ledger(
        ids, source_refs, source_revisions, workspace_revisions,
        representation_ids, model_revisions, input_sha256s, embeddings
    )
    input_matrix_checksum = semantic_matrix_checksum(embeddings)
    input_snapshot_revision = semantic_input_snapshot_revision(
        input_workspace_revision, input_ledger_checksum, input_matrix_checksum
    )

    train_idx, val_idx, train_source_count, val_source_count = source_grouped_split(source_refs, args.val_fraction, args.seed)
    train_source_checksum = row_identity_checksum(sorted(set(np.array(source_refs)[train_idx])))
    val_source_checksum = row_identity_checksum(sorted(set(np.array(source_refs)[val_idx])))
    print(json.dumps({
        "event": "split", "policy": "SOURCE_REF_GROUPED_V1",
        "train_rows": len(train_idx), "val_rows": len(val_idx),
        "train_source_count": train_source_count, "val_source_count": val_source_count,
    }))

    batch_generator = torch.Generator().manual_seed(args.seed)

    config = NestedAutoencoderConfig(seed=args.seed)
    model = NestedSemanticAutoencoder(config).to(device)
    optimizer = AdamW(model.parameters(), lr=args.lr, weight_decay=args.weight_decay)

    started_at = time.time()
    for epoch in range(args.epochs):
        model.train()
        epoch_loss_sum, batch_count = 0.0, 0
        for batch in iter_training_batches(embeddings, train_idx, args.batch_size, batch_generator, device):
            optimizer.zero_grad()
            outputs = model(batch)
            loss, _metrics = nested_autoencoder_loss(outputs, config)
            loss.backward()
            optimizer.step()
            epoch_loss_sum += float(loss.detach().cpu())
            batch_count += 1
        avg_loss = epoch_loss_sum / max(batch_count, 1)

        model.eval()
        val_outputs = encode_in_batches(model, embeddings, val_idx, args.batch_size, device)
        val_metrics = evaluate_nested_latents(
            semantic_768=embeddings[val_idx],
            latent256=val_outputs["latent256"],
            latent128=val_outputs["latent128"],
            latent64=val_outputs["latent64"],
            decoded256=val_outputs["decoded256"],
            decoded128=val_outputs["decoded128"],
            decoded64=val_outputs["decoded64"],
            k=10,
        )
        print(json.dumps({"event": "epoch_complete", "epoch": epoch, "train_avg_loss": avg_loss, "val_metrics": val_metrics}))

    duration_s = time.time() - started_at
    print(json.dumps({"event": "training_complete", "duration_s": duration_s}))

    input_ledger_path = f"{args.receipt_out}.input-row-digests.jsonl"
    write_input_row_digest_ledger(input_ledger_path, input_ledger_bytes)
    save_state_dict_safetensors(
        model.state_dict(),
        args.out,
        metadata=build_eg2_checkpoint_metadata(
            config.architecture_revision, model_revisions[0], input_workspace_revision,
            input_snapshot_revision, input_ledger_checksum, input_matrix_checksum,
        ),
    )
    print(json.dumps({"event": "checkpoint_saved", "path": args.out}))

    receipt = build_training_receipt(
        model=model,
        source_snapshot_revision=input_snapshot_revision,
        row_identity_checksum=row_identity_checksum(ids),
        metrics=val_metrics,
        producer_revision="atlas.train-latent-autoencoder.2026-09-30.v2",
    )
    receipt["training_duration_s"] = duration_s
    receipt["device"] = str(device)
    receipt["precision_policy"] = {
        "parameter_dtype": "float32",
        "input_dtype": "float32",
        "input_storage_dtype": "float32",
        "source_model_execution_dtype": "NOT_RECORDED",
        "source_precision_status": "NOT_PROVEN_ORIGINAL_MODEL_OUTPUT_PRECISION",
        "autocast": "disabled",
        "quantization": "none",
    }
    receipt["mrl_prefix_baselines"] = mrl_prefix_baselines(embeddings[val_idx], k=10)
    receipt["train_rows"] = len(train_idx)
    receipt["val_rows"] = len(val_idx)
    receipt["checkpoint_path"] = args.out
    receipt["checkpoint_sha256"] = sha256(Path(args.out).read_bytes()).hexdigest()
    receipt["checkpoint_format"] = "safetensors"
    receipt["seed"] = args.seed
    receipt["deterministic_algorithms"] = deterministic_algorithms_enabled
    receipt["require_cuda"] = args.require_cuda
    # Immutable snapshot binding: source_snapshot_revision alone (limit+rowcount string) doesn't
    # prove WHICH 55,169 vectors were trained - two different table states could produce the same
    # string. These two checksums close that gap: order-bound row identity, and the actual FP32
    # bytes trained on.
    receipt["training_snapshot"] = {
        "schema": "atlas.latent-training-input-snapshot.v3",
        "sourceTable": "codebase_chunk_eg2_embeddings",
        "sourceColumn": CANONICAL_EG2_VECTOR_COLUMN,
        "identityJoin": "codebase_chunk_eg2_embeddings.source_id = codebase_chunk_index.id",
        "representationId": representation_ids[0],
        "representationClaim": "semantic_768",
        "expectedEmbeddingFamily": "EmbeddingGemma",
        "embeddingModelRevision": model_revisions[0],
        "tokenizerRevision": None,
        "authorityStatus": "CANDIDATE_ROW_LINEAGE_CAPTURED_SEMANTIC_WRITER_AUTHORITY_UNPROVEN",
        "orderedRowIdentityChecksum": ordered_row_identity_checksum(ids),
        "semanticMatrixChecksum": input_matrix_checksum,
        "workspaceRevision": input_workspace_revision,
        "inputRowDigestLedger": os.path.relpath(input_ledger_path),
        "inputRowDigestLedgerChecksum": input_ledger_checksum,
        "inputRowDigestLedgerRowCount": len(ids),
        "eligibleRowCount": len(ids),
        "embeddingDimension": embeddings.shape[1],
    }
    receipt["split_policy"] = {
        "schema": "atlas.source-grouped-split.v1",
        "splitPolicy": "SOURCE_REF_GROUPED_V1",
        "splitSeed": args.seed,
        "trainSourceCount": train_source_count,
        "validationSourceCount": val_source_count,
        "trainSourceChecksum": train_source_checksum,
        "validationSourceChecksum": val_source_checksum,
        "sourceOverlap": 0,
    }
    if cuda_available:
        receipt["device_info"] = {
            "torchVersion": torch.__version__,
            "cudaRuntimeVersion": torch.version.cuda,
            "deviceName": torch.cuda.get_device_name(0),
            "deviceCapability": list(torch.cuda.get_device_capability(0)),
        }
    receipt["representations"] = {
        "architectureRevision": "atlas.latent-ae.768-512-256-128.v2",
        "encoderDimensions": [768, 512, 256, 128],
        "latent_256": {"dimensions": 256, "relationship": "LEARNED_INTERMEDIATE_STAGE"},
        "latent_128": {"dimensions": 128, "relationship": "LEARNED_PHYSICAL_BOTTLENECK"},
        "latent_64": {"dimensions": 64, "relationship": "PREFIX_OF_LATENT_128", "prefixLength": 64, "renormalized": True},
        "topology4d": {"producedByThisModel": False, "owner": "separate_revisioned_topology_projection"},
    }
    receipt["receipt_checksum"] = receipt_checksum(receipt)

    os.makedirs(os.path.dirname(args.receipt_out) or ".", exist_ok=True)
    with open(args.receipt_out, "w", encoding="utf-8") as f:
        json.dump(receipt, f, indent=2)
    print(json.dumps({"event": "receipt_written", "path": args.receipt_out}))
    print(json.dumps({"status": "TRAINING_ARTIFACT_WRITTEN_CANDIDATE_NOT_PROMOTED", "receipt": receipt}))


if __name__ == "__main__":
    main()
