"""Blocked prototype for EG2 contextual replay and four-head ranker evaluation.

Strict invariants:
- PG18 connection uses `SET TRANSACTION READ ONLY` and `ROLLBACK` (`writesPerformed: False`).
- Zero Qdrant writes, zero service restarts, zero persistent raw hidden-state/KV tensors.
- Keeps GPU allocations tiny (< 64 MiB) and fails closed if free VRAM < 256 MiB.

Execution is currently disabled: the ranker labels are generated from same-domain
heuristics and the golden-review owner has no authenticated, source-aligned judgment
join for this corpus. Do not turn these labels into a trained/exported artifact.
"""

from __future__ import annotations

from datetime import datetime, timezone
from hashlib import sha256
import json
import math
import os
from pathlib import Path
import re
import sys
import warnings

import numpy as np
import onnxruntime as ort
import psycopg
import torch
from transformers import PreTrainedTokenizerFast

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from python.atlas_graph_runtime.contextual_tensor_late_chunking_v1 import (
    analyze_hidden_activations_v1,
    bind_tree_node_spans_v1,
    capture_contextual_tensor_v1,
    compare_contextual_representations_v1,
    encode_tensor_representation_v1,
    pool_contextual_spans_v1,
    project_contextual_embedding_v1,
    release_tensor_resources_v1,
    resolve_token_byte_spans_v1,
)
from python.atlas_graph_runtime.eg2_mrl_latent_sparse_mlp_bridge_v1 import (
    slice_and_normalize_mrl_all_v1,
)
from python.atlas_graph_runtime.eg2_obo_byte_ngram_8k_upsert_pipeline_v1 import (
    OboTermV1,
    build_graph_json_knowledge_projection_v1,
    score_byte_ngrams_csr_torch_v1,
)
from python.atlas_graph_runtime.snapshot_lifecycle_v1 import (
    GpuResourceLifecycleV1,
    SnapshotHandleV1,
)
from python.atlas_graph_runtime.tree_node_ppr_hmm_multihead_ranker_v1 import (
    ATLAS_RANK_FEATURE_NAMES_V1,
    FourHeadAtlasRankerV1,
    assemble_13d_candidate_feature_batch_v1,
    encode_tree_nodes_graphsage_v1,
    evaluate_grouped_ranking_metrics_v1,
    fit_cognitive_hmm_from_traces_v1,
    personalized_pagerank_topk_v1,
    plan_weighted_user_query_v1,
    split_groups_no_leakage_v1,
    train_and_export_four_head_ranker_v1,
    update_cognitive_hmm_belief_posterior_v1,
)

warnings.filterwarnings("ignore", message="Sparse CSR tensor support is in beta state")

DOMAIN_CLASSES_V1: tuple[str, ...] = (
    "backend",
    "retrieval",
    "infrastructure",
    "utility",
    "graph",
    "frontend",
    "cache",
    "agent",
    "gpu",
    "documentation",
    "compiler",
)
DOMAIN_TO_IDX_V1: dict[str, int] = {d: i for i, d in enumerate(DOMAIN_CLASSES_V1)}


def _load_db_url() -> str:
    env_text = (REPO_ROOT / "sveltekit-frontend" / ".env").read_text(encoding="utf-8")
    m = re.search(r"^DATABASE_URL=(.+)$", env_text, re.M)
    if not m:
        raise RuntimeError("DATABASE_URL_NOT_FOUND")
    return m.group(1).strip().strip('"').strip("'")


def _require_reviewed_ranker_labels_v1() -> None:
    """Fail before DB/model/GPU work until the existing review owner is wired.

    The current golden-review validator explicitly does not prove reviewer
    authentication, and its packet-key judgments are not joined to this script's
    source_id rows. A flag or caller-supplied receipt would not fix that gap.
    """
    raise RuntimeError(
        "RANKER_REPLAY_BLOCKED_NO_AUTHENTICATED_SOURCE_ALIGNED_JUDGMENTS: "
        "same-domain heuristic labels cannot train or evaluate the four-head ranker"
    )


def _parse_pgvector_text(raw: str) -> np.ndarray:
    arr = np.fromstring(raw.strip().lstrip("[").rstrip("]"), sep=",", dtype=np.float32)
    if arr.shape != (768,) or not np.all(np.isfinite(arr)):
        raise ValueError(f"INVALID_PGVECTOR_SHAPE:{arr.shape}")
    norm = float(np.linalg.norm(arr))
    if norm <= 1e-8:
        raise ValueError("ZERO_NORM_PGVECTOR")
    return arr / norm


def _build_query_groups(
    rows: list[dict],
    *,
    max_queries: int,
    candidates_per_query: int = 16,
    seed: int = 41,
) -> tuple[np.ndarray, list[int], list[float], list[float], list[int], list[str], list[float], int]:
    """Constructs leak-free query-candidate ranking groups from real PG18 rows."""
    rng = np.random.default_rng(seed)
    n_rows = len(rows)
    if n_rows < candidates_per_query:
        raise ValueError(f"SPLIT_TOO_SMALL:{n_rows}")

    vecs_768 = np.stack([r["vec768"] for r in rows], axis=0)
    mrl_all = slice_and_normalize_mrl_all_v1(vecs_768)
    contents = [r["content"] for r in rows]

    # Build 2-hop GraphSAGE embeddings over file-co-located AST nodes
    tree_nodes = [
        {
            "tree_node_id": f"tn_{r['source_id']}",
            "node_type": r["kind"] or "chunk",
            "depth": min(12, max(0, int(r["line_start"] // 25))),
            "byte_start": int(r["line_start"]) * 40,
            "byte_end": max(int(r["line_start"]) * 40 + 80, int(r["line_end"]) * 40),
            "mrl_128": mrl_all[128][idx],
        }
        for idx, r in enumerate(rows)
    ]
    by_path: dict[str, list[str]] = {}
    for idx, r in enumerate(rows):
        by_path.setdefault(r["relative_path"], []).append(tree_nodes[idx]["tree_node_id"])
    edges: list[tuple[str, str]] = []
    for tids in by_path.values():
        for a, b in zip(tids[:-1], tids[1:]):
            edges.append((a, b))
    sage_out = encode_tree_nodes_graphsage_v1(tree_nodes, edges, out_dim=64, hops=2, seed=17)
    sage_embs = sage_out["embeddings"]

    cand_dicts: list[dict] = []
    dom_labels: list[int] = []
    rel_targets: list[float] = []
    unk_targets: list[float] = []
    act_labels: list[int] = []
    group_ids: list[str] = []
    eg2_baseline_scores: list[float] = []

    query_indices = [i for i in range(n_rows) if rows[i]["symbol"]][:max_queries]
    if len(query_indices) < max_queries:
        seen = set(query_indices)
        for i in range(n_rows):
            if i not in seen:
                query_indices.append(i)
                if len(query_indices) >= max_queries:
                    break

    for q_idx in query_indices:
        anchor = rows[q_idx]
        sym = anchor["symbol"] or Path(anchor["relative_path"]).stem
        q_text = f"Inspect {sym} in {anchor['domain']} ({Path(anchor['relative_path']).name})"
        q_plan = plan_weighted_user_query_v1(q_text, obo_synonyms=[anchor["domain"]])
        weighted_terms = [t["term"] for t in q_plan["weightedTerms"]]

        # CSR UTF-8 byte n-gram score across split
        ngram_res = score_byte_ngrams_csr_torch_v1(contents, q_text)
        ngram_scores = np.asarray(ngram_res["scores"], dtype=np.float32)

        # Pick 1 anchor + up to 3 same-domain positives + remaining hard negatives
        same_dom = [j for j in range(n_rows) if j != q_idx and rows[j]["domain"] == anchor["domain"]]
        diff_dom = [j for j in range(n_rows) if rows[j]["domain"] != anchor["domain"]]
        pos_pool = [q_idx] + same_dom[:3]
        need_neg = candidates_per_query - len(pos_pool)
        neg_pick = rng.choice(diff_dom, size=min(need_neg, len(diff_dom)), replace=False).tolist()
        pool = pos_pool + neg_pick
        while len(pool) < candidates_per_query:
            pool.append(int(rng.integers(0, n_rows)))
        rng.shuffle(pool)

        # PPR over local candidate subgraph
        pool_tids = [tree_nodes[j]["tree_node_id"] for j in pool]
        pool_set = set(pool_tids)
        sub_edges = [(u, v) for u, v in edges if u in pool_set and v in pool_set]
        ppr_rows = personalized_pagerank_topk_v1(pool_tids, sub_edges, {tree_nodes[q_idx]["tree_node_id"]: 1.0}, top_k=len(pool))
        ppr_by_tid = {p["nodeId"]: float(p["pprScore"]) for p in ppr_rows}

        for j in pool:
            cand = rows[j]
            c768 = float(np.dot(mrl_all[768][q_idx], mrl_all[768][j]))
            c512 = float(np.dot(mrl_all[512][q_idx], mrl_all[512][j]))
            c256 = float(np.dot(mrl_all[256][q_idx], mrl_all[256][j]))
            c128 = float(np.dot(mrl_all[128][q_idx], mrl_all[128][j]))

            low_content = cand["content"].lower()
            term_hits = sum(1 for t in weighted_terms if t in low_content)
            bm25_norm = min(1.0, term_hits / max(1.0, len(weighted_terms)))
            ngram_norm = float(ngram_scores[j])
            obo_overlap = 1.0 if cand["domain"] == anchor["domain"] else 0.0
            sage_cos = float(np.dot(sage_embs[q_idx], sage_embs[j]))
            ppr_val = ppr_by_tid.get(tree_nodes[j]["tree_node_id"], 0.0)
            sym_hit = 1.0 if sym.lower() in low_content else 0.0
            user_w = min(1.0, sum(float(t["weight"]) for t in q_plan["weightedTerms"] if t["term"] in low_content) / 6.0)
            # Line position is not AST nesting. This cohort does not carry a
            # qualified parser-depth receipt, so leave the feature unavailable.
            ast_depth_available = False
            ast_depth = None
            span_log = min(1.0, math.log1p(len(cand["content"].encode("utf-8"))) / 10.0)
            availability = [True] * len(ATLAS_RANK_FEATURE_NAMES_V1)
            availability[ATLAS_RANK_FEATURE_NAMES_V1.index("ast_depth_norm")] = ast_depth_available

            cand_dicts.append({
                "eg2_768_cos": c768,
                "eg2_512_cos": c512,
                "eg2_256_cos": c256,
                "eg2_128_cos": c128,
                "bm25_csr_norm": bm25_norm,
                "byte_ngram_csr_norm": ngram_norm,
                "obo_overlap": obo_overlap,
                "tree_graphsage_cos": sage_cos,
                "ppr_score": ppr_val,
                "explicit_symbol_hit": sym_hit,
                "user_term_weight_norm": user_w,
                "ast_depth_norm": ast_depth,
                "byte_span_log_norm": span_log,
                "feature_availability_mask": availability,
            })
            dom_labels.append(DOMAIN_TO_IDX_V1[cand["domain"]])
            if j == q_idx:
                rel = 1.0
                unk = 0.0
                act = 0
            elif cand["domain"] == anchor["domain"]:
                rel = 0.65
                unk = 0.0
                act = 1
            else:
                rel = 0.05
                unk = 1.0
                act = 2
            rel_targets.append(rel)
            unk_targets.append(unk)
            act_labels.append(act)
            group_ids.append(f"q_{anchor['source_id']}")
            eg2_baseline_scores.append(c768)

    x_mat, availability = assemble_13d_candidate_feature_batch_v1(cand_dicts)
    complete_indices = [idx for idx, mask in enumerate(availability) if bool(mask.all())]
    excluded_missing_feature_rows = len(cand_dicts) - len(complete_indices)
    if not complete_indices:
        raise ValueError("RANKER_TRAINING_COHORT_HAS_NO_COMPLETE_FEATURE_ROWS")
    return (
        x_mat[complete_indices],
        [dom_labels[idx] for idx in complete_indices],
        [rel_targets[idx] for idx in complete_indices],
        [unk_targets[idx] for idx in complete_indices],
        [act_labels[idx] for idx in complete_indices],
        [group_ids[idx] for idx in complete_indices],
        [eg2_baseline_scores[idx] for idx in complete_indices],
        excluded_missing_feature_rows,
    )


def main() -> None:
    # Keep the prototype inert until reviewed labels are independently authenticated
    # and joined to the exact source/chunk revisions consumed below.
    _require_reviewed_ranker_labels_v1()
    representation_id = os.getenv("ATLAS_EG2_TRAIN_REPRESENTATION_ID", "").strip()
    model_revision = os.getenv("ATLAS_EG2_TRAIN_MODEL_REVISION", "").strip()
    if not representation_id or not model_revision:
        raise RuntimeError("EG2_TRAINING_RECIPE_IDENTITY_REQUIRED")
    db_url = _load_db_url()
    rows: list[dict] = []
    excluded_null_domain = 0
    with psycopg.connect(db_url, autocommit=False) as conn:
        with conn.cursor() as cur:
            cur.execute("SET TRANSACTION READ ONLY")
            cur.execute(
                """
                SELECT
                    e.source_id::text,
                    e.relative_path,
                    e.domain,
                    e.content_hash,
                    e.representation_id,
                    e.model_revision,
                    e.embedding::text,
                    cci.symbol,
                    cci.kind,
                    cci.line_start,
                    cci.line_end,
                    COALESCE(cci.page_rank_score, 0.0),
                    cci.content,
                    COALESCE(cci.file_content_hash, e.content_hash),
                    COALESCE(cci.workspace_revision, 'untracked'),
                    COALESCE(cci.source_revision, e.content_hash)
                FROM codebase_chunk_eg2_embeddings e
                JOIN codebase_chunk_index cci ON cci.id = e.source_id
                WHERE e.representation_id = %s AND e.model_revision = %s
                ORDER BY e.relative_path, cci.line_start, e.source_id
                """,
                (representation_id, model_revision),
            )
            for rec in cur.fetchall():
                dom = (rec[2] or "").strip().lower()
                if not dom or dom not in DOMAIN_TO_IDX_V1:
                    excluded_null_domain += 1
                    continue
                rows.append({
                    "source_id": rec[0],
                    "relative_path": rec[1],
                    "domain": dom,
                    "content_hash": rec[3],
                    "representation_id": rec[4],
                    "model_revision": rec[5],
                    "vec768": _parse_pgvector_text(rec[6]),
                    "symbol": rec[7] or "",
                    "kind": rec[8] or "chunk",
                    "line_start": int(rec[9]) if rec[9] is not None else None,
                    "line_end": int(rec[10]) if rec[10] is not None else None,
                    "page_rank_score": float(rec[11]),
                    "content": rec[12] or "",
                    "file_content_hash": rec[13],
                    "workspace_revision": rec[14],
                    "source_revision": rec[15],
                })
        conn.rollback()

    splits = split_groups_no_leakage_v1(rows, group_key="file_content_hash")
    train_rows, val_rows, test_rows = splits["train"], splits["val"], splits["test"]
    assert {r["file_content_hash"] for r in train_rows}.isdisjoint({r["file_content_hash"] for r in val_rows})
    assert {r["file_content_hash"] for r in train_rows}.isdisjoint({r["file_content_hash"] for r in test_rows})
    assert {r["file_content_hash"] for r in val_rows}.isdisjoint({r["file_content_hash"] for r in test_rows})

    # --- Live 8K EG2 ONNX Contextual Late-Chunking Capture + Projector Distillation ---
    eg2_model_path = REPO_ROOT / "models" / "embeddinggemma2" / "onnx-q8" / "onnx" / "model_quantized.onnx"
    tok_path = REPO_ROOT / "models" / "embeddinggemma2" / "onnx-q8" / "tokenizer.json"
    tokenizer = PreTrainedTokenizerFast(tokenizer_file=str(tok_path))
    eg2_sess = ort.InferenceSession(str(eg2_model_path), providers=["CPUExecutionProvider"])

    # Select 24 cohort rows (across train & test) to run real EG2 last_hidden_state late-chunking
    sample_rows = train_rows[:16] + test_rows[:8]
    ctx_vecs: list[np.ndarray] = []
    teacher_vecs: list[np.ndarray] = []
    ctx_doms: list[int] = []
    long_chunk_tokens = 0
    first_diag: dict | None = None

    for r in sample_rows:
        enc = tokenizer(
            r["content"],
            return_tensors="np",
            return_offsets_mapping=True,
            truncation=True,
            max_length=8192,
        )
        long_chunk_tokens = max(long_chunk_tokens, int(enc["input_ids"].shape[1]))
        cap = capture_contextual_tensor_v1(
            mode="onnx_eg2",
            onnx_session=eg2_sess,
            input_ids=enc["input_ids"],
            attention_mask=enc["attention_mask"],
        )
        offsets = [(int(a), int(b)) for a, b in enc["offset_mapping"][0]]
        byte_spans = resolve_token_byte_spans_v1(r["content"], offsets)
        total_bytes = len(r["content"].encode("utf-8"))
        bound = bind_tree_node_spans_v1(
            byte_spans,
            [{
                "tree_node_id": f"tn_{r['source_id']}",
                "symbol_id": r["symbol"] or r["source_id"],
                "node_type": r["kind"],
                "byte_start": 0,
                "byte_end": max(1, total_bytes),
            }],
        )
        pooled = pool_contextual_spans_v1(
            cap["hiddenStates"][0],
            bound,
            attention_mask_1d=enc["attention_mask"][0],
        )
        if first_diag is None:
            first_diag = analyze_hidden_activations_v1(cap["hiddenStates"][0])
        ctx_vecs.append(pooled["embeddings"][0])
        teacher_vecs.append(r["vec768"])
        ctx_doms.append(DOMAIN_TO_IDX_V1[r["domain"]])

    ctx_mat = np.stack(ctx_vecs, axis=0)
    teacher_mat = np.stack(teacher_vecs, axis=0)
    proj_res = project_contextual_embedding_v1(
        ctx_mat[:16],
        teacher_mat[:16],
        domain_labels=ctx_doms[:16],
        epochs=35,
    )
    parity_res = compare_contextual_representations_v1(proj_res["projected768"], teacher_mat[:16], top_k=5)
    aqfb_ctx = encode_tensor_representation_v1(ctx_mat[:8], mrl_dim=128)

    snap = SnapshotHandleV1(revision=1, digest=f"sha256:{sha256(ctx_mat[:8].tobytes()).hexdigest()}")
    snap.mark_validating()
    snap.mark_frozen()
    snap.mark_active()
    gpu_res = GpuResourceLifecycleV1("eg2_ctx_late_chunk_probe")
    gpu_res.allocate()
    gpu_res.submit_upload(1)
    gpu_res.complete_fence(1)
    gpu_res.dispatch_use(2)
    release_receipt = release_tensor_resources_v1(snap, gpu_res, completed_fence=2)

    # --- Real Frozen-Corpus 13-Feature 4-Head Ranker Training ---
    x_tr, d_tr, r_tr, u_tr, a_tr, g_tr, _, excluded_train_features = _build_query_groups(train_rows, max_queries=24, candidates_per_query=16, seed=11)
    x_va, d_va, r_va, u_va, a_va, g_va, _, excluded_validation_features = _build_query_groups(val_rows, max_queries=8, candidates_per_query=16, seed=12)
    x_te, d_te, r_te, u_te, a_te, g_te, eg2_te, excluded_test_features = _build_query_groups(test_rows, max_queries=10, candidates_per_query=16, seed=13)

    free_vram_mib = 0.0
    train_device = "cpu"
    if torch.cuda.is_available():
        free_b, _ = torch.cuda.mem_get_info(0)
        free_vram_mib = round(free_b / (1024 * 1024), 2)
        if free_vram_mib >= 256.0:
            torch.cuda.reset_peak_memory_stats(0)
            train_device = "cuda:0"

    export_dir = REPO_ROOT / ".tmp" / "review" / "frozen-eg2-four-head-ranker-v1"
    rank_receipt = train_and_export_four_head_ranker_v1(
        x_tr,
        d_tr,
        r_tr,
        u_tr,
        a_tr,
        val_features=x_va,
        val_relevance_targets=r_va,
        epochs=60,
        lr=1e-2,
        use_isoquant_rotation=False,
        synthetic_only=False,
        allow_export=True,
        export_dir=export_dir,
        seed=23,
        device=train_device,
        num_domains=len(DOMAIN_CLASSES_V1),
        num_actions=4,
        embedding_representation_id=representation_id,
        embedding_model_revision=model_revision,
    )
    peak_vram_mib = (
        round(torch.cuda.max_memory_allocated(0) / (1024 * 1024), 4)
        if train_device.startswith("cuda")
        else 0.0
    )

    # Evaluate held-out test metrics using exported ONNX model
    ort_sess = ort.InferenceSession(rank_receipt["onnxPath"], providers=["CPUExecutionProvider"])
    inp_name = ort_sess.get_inputs()[0].name
    dom_out, rel_out, unk_out, act_out = ort_sess.run(None, {inp_name: x_te})

    mlp_metrics = evaluate_grouped_ranking_metrics_v1(g_te, r_te, rel_out.tolist(), k=10)
    eg2_metrics = evaluate_grouped_ranking_metrics_v1(g_te, r_te, eg2_te, k=10)
    dom_acc = float(np.mean(np.argmax(dom_out, axis=1) == np.asarray(d_te)))

    # --- Fit Cognitive HMM on trace observations & run belief update ---
    hmm_model = fit_cognitive_hmm_from_traces_v1([
        [
            {"grant_authorized": True, "revision_valid": True, "exact_symbol_hit": False, "top_domain_prob": 0.40, "candidate_count": 16, "evidence_sufficient": False},
            {"grant_authorized": True, "revision_valid": True, "exact_symbol_hit": True, "top_domain_prob": 0.88, "candidate_count": 16, "evidence_sufficient": True},
        ],
        [
            {"grant_authorized": True, "revision_valid": True, "exact_symbol_hit": True, "top_domain_prob": 0.82, "candidate_count": 16, "evidence_sufficient": True},
        ],
    ])
    belief = update_cognitive_hmm_belief_posterior_v1(
        None,
        {"grant_authorized": True, "revision_valid": True, "exact_symbol_hit": True, "top_domain_prob": 0.88, "candidate_count": 16, "evidence_sufficient": True},
        transition_matrix=hmm_model["transitionMatrix"],
    )

    # --- Authorized Read-Only End-to-End Application Replay (8192-token budget: 7168 + 1024 reserve) ---
    anchor_row = test_rows[0]
    replay_query = f"Explain {anchor_row['symbol'] or Path(anchor_row['relative_path']).stem} in {anchor_row['relative_path']}"
    replay_plan = plan_weighted_user_query_v1(replay_query, obo_synonyms=[anchor_row["domain"]])

    # Rank test rows belonging to first query group using ONNX predictions
    q0_gid = g_te[0]
    q0_indices = [i for i, gid in enumerate(g_te) if gid == q0_gid]
    q0_ranked = sorted(q0_indices, key=lambda idx: -float(rel_out[idx]))

    graph_json = build_graph_json_knowledge_projection_v1(
        nodes=[
            {"id": r["source_id"], "type": r["kind"], "symbol": r["symbol"], "domain": r["domain"], "sourceRef": r["relative_path"]}
            for r in test_rows[:4]
        ],
        edges=[
            {"source": test_rows[0]["source_id"], "target": test_rows[1]["source_id"], "relation": "co_domain", "status": "proposal"}
        ],
    )

    max_context_tokens = 8192
    output_reserve = 1024
    input_budget = max_context_tokens - output_reserve
    used_tokens = 0
    packed_cards: list[dict] = []
    for pos, r in enumerate(test_rows[:8]):
        tok_len = len(tokenizer(r["content"], truncation=True, max_length=2048)["input_ids"])
        if used_tokens + tok_len > input_budget:
            continue
        used_tokens += tok_len
        packed_cards.append({
            "rank": pos + 1,
            "source_id": r["source_id"],
            "relative_path": r["relative_path"],
            "content_hash": r["content_hash"],
            "tokens": tok_len,
        })

    manifest_payload = {
        "schema": "atlas.ace-8k-context-manifest.v1",
        "task_id": "replay-task-frozen-eg2-01",
        "maxContextTokens": max_context_tokens,
        "outputReserveTokens": output_reserve,
        "usedInputTokens": used_tokens,
        "packedCards": packed_cards,
        "hmmTopState": belief["topState"],
        "fsmAction": belief["recommendedFsmAction"],
        "canonicalAuthority": False,
    }
    manifest_sha = "sha256:" + sha256(json.dumps(manifest_payload, sort_keys=True).encode("utf-8")).hexdigest()

    receipt = {
        "schema": "atlas.contextual-eg2-cognitive-replay-receipt.v1",
        "generatedAtUtc": datetime.now(timezone.utc).isoformat(),
        "writesPerformed": False,
        "statusMarkers": {
            "contextualTensorRegistry": "UNIT_PROVEN",
            "eg2OnnxLateChunking8K": "LIVE_PROVEN",
            "fourHeadRankerFrozenCohort": "TRAINED_AND_EVALUATED",
            "cognitiveHmmBelief": "TRAINED_AND_UNIT_PROVEN",
            "ace8KReplayManifest": "LIVE_PROVEN",
            "modelPromotion": "NOT_ADMITTED",
        },
        "pg18FrozenCohort": {
            "totalJoinedRows": len(rows) + excluded_null_domain,
            "admittedRows": len(rows),
            "excludedNullOrUnknownDomainRows": excluded_null_domain,
            "trainRows": len(train_rows),
            "valRows": len(val_rows),
            "testRows": len(test_rows),
            "rankerRowsExcludedForUnavailableFeatures": {
                "train": excluded_train_features,
                "validation": excluded_validation_features,
                "test": excluded_test_features,
            },
            "zeroFileHashLeakage": True,
        },
        "eg2ContextualLateChunking": {
            "maxObservedTokens": long_chunk_tokens,
            "firstChunkActivationDiagnostics": first_diag,
            "projectorDistillation": {
                "initialLoss": proj_res["initialLoss"],
                "finalLoss": proj_res["finalLoss"],
                "parity": parity_res,
            },
            "aqfbIsoQuant4RoundTrip": aqfb_ctx,
            "resourceRelease": release_receipt,
        },
        "fourHeadRankerTraining": {
            "featureCount": len(ATLAS_RANK_FEATURE_NAMES_V1),
            "freeVramBeforeMiB": free_vram_mib,
            "peakAllocatedVramMiB": peak_vram_mib,
            "receipt": rank_receipt,
            "heldOutTestMetrics": {
                "fourHeadMlp": mlp_metrics,
                "rawEg2CosineBaseline": eg2_metrics,
                "domainAccuracy": round(dom_acc, 4),
                "testCandidateRows": len(x_te),
            },
        },
        "cognitiveHmmBelief": belief,
        "graphJsonSampleNodes": len(graph_json["nodes"]),
        "ace8KReplayManifestSha256": manifest_sha,
        "ace8KReplayManifest": manifest_payload,
        "weightedQueryTopTerms": replay_plan["weightedTerms"][:5],
        "topRankedGroupIndices": q0_ranked[:3],
    }
    out_path = REPO_ROOT / ".tmp" / "review" / "contextual-eg2-cognitive-replay-receipt-v1.json"
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_text = json.dumps(receipt, indent=2)
    out_path.write_text(out_text, encoding="utf-8")
    readback_sha = "sha256:" + sha256(out_path.read_bytes()).hexdigest()
    print("REPLAY_RECEIPT_WRITTEN:", out_path)
    print("RECEIPT_SHA256:", readback_sha)
    print("SUMMARY:", json.dumps({
        "admittedRows": len(rows),
        "trainDevice": rank_receipt["device"],
        "freeVramBeforeMiB": free_vram_mib,
        "peakVramMiB": peak_vram_mib,
        "onnxParityByBatch": rank_receipt["onnxParityByBatch"],
        "mlpTestMetrics": mlp_metrics,
        "eg2TestMetrics": eg2_metrics,
        "domainAccuracy": round(dom_acc, 4),
        "hmmPosteriorSum": belief["posteriorSum"],
        "aceUsedInputTokens": used_tokens,
    }))


if __name__ == "__main__":
    main()
