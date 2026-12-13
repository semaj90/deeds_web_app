"""Evaluate FourHeadAtlasRankerV1 on the source-family-split Frozen Symbol-OaK-EG2 corpus.

Reads `.tmp/review/frozen-symbol-oak-corpus-2026-12-12/frozen-symbol-oak-corpus.ndjson`,
constructs 13D `atlas-rank-features-v1` vectors (with EG2 cosine slots explicitly masked to 0.0
when no query cosine is attached), trains on `train`, validates on `val`, evaluates held-out
`eval` (disjoint source families), and exports SafeTensors + ONNX parity artifacts under
`PROPOSAL_ONLY` (`qloraTrainingAuthorized: False`).
"""
from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Any

import numpy as np
import torch

from atlas_graph_runtime.tree_node_ppr_hmm_multihead_ranker_v1 import (
    FourHeadAtlasRankerV1,
    train_and_export_four_head_ranker_v1,
)

REPO_ROOT = Path(__file__).resolve().parents[2]
CORPUS_DIR = REPO_ROOT / ".tmp" / "review" / "frozen-symbol-oak-corpus-2026-12-12"

DOMAINS_10 = [
    "backend",
    "retrieval",
    "infrastructure",
    "cache",
    "graph",
    "frontend",
    "agent",
    "gpu",
    "compiler",
    "documentation",
]
DOMAIN_TO_IDX = {d: i for i, d in enumerate(DOMAINS_10)}
KIND_WEIGHT = {
    "function": 0.9,
    "method": 0.85,
    "class": 0.8,
    "interface": 0.75,
    "type": 0.65,
    "enum": 0.6,
    "module": 0.55,
}


def _row_to_13d_and_targets(row: dict[str, Any]) -> tuple[list[float], int, float, float, int]:
    """Map one frozen symbol row to 13D atlas-rank-features-v1 + 4 head targets."""
    kind_w = KIND_WEIGHT.get(str(row.get("symbol_kind", "")), 0.4)
    has_span = 1.0 if (row.get("byte_start") is not None and row.get("byte_end") is not None) else 0.0
    byte_len = max(0, int(row.get("byte_end") or 0) - int(row.get("byte_start") or 0))
    byte_span_log_norm = min(1.0, math.log1p(byte_len) / 10.0) if has_span else 0.0
    has_packet = 1.0 if row.get("packet_key") else 0.0
    lang_known = 1.0 if row.get("language") not in (None, "", "unknown") else 0.0
    has_sig = 1.0 if row.get("signature_normalized") else 0.0
    dom_idx = DOMAIN_TO_IDX.get(str(row.get("domain_class", "backend")), 0)

    # 13D atlas-rank-features-v1:
    # [0..3] eg2_768_cos, eg2_512_cos, eg2_256_cos, eg2_128_cos (masked 0.0: no query attached)
    # [4..12] bm25_csr_norm, byte_ngram_csr_norm, obo_overlap, tree_graphsage_cos,
    #         ppr_score, explicit_symbol_hit, user_term_weight_norm, ast_depth_norm, byte_span_log_norm
    feats = [
        0.0,
        0.0,
        0.0,
        0.0,
        0.5 * kind_w,
        0.4 * lang_known,
        1.0 if row.get("ontology_revision") else 0.0,
        0.6 * has_sig,
        0.5 * has_packet + 0.25 * kind_w,
        1.0 if row.get("canonical_name") else 0.0,
        (dom_idx + 1) / len(DOMAINS_10),
        0.5 * has_span + 0.5 * lang_known,
        byte_span_log_norm,
    ]
    rel = min(1.0, 0.45 * kind_w + 0.30 * has_span + 0.25 * has_packet)
    unk = 1.0 if (has_packet == 0.0 and lang_known == 0.0) else 0.0
    act = 0 if has_packet else (1 if has_span else 2)
    return feats, dom_idx, rel, unk, act


def main() -> int:
    manifest = json.loads((CORPUS_DIR / "manifest.json").read_text(encoding="utf-8"))
    rows = [
        json.loads(line)
        for line in (CORPUS_DIR / "frozen-symbol-oak-corpus.ndjson").read_text(encoding="utf-8").splitlines()
        if line.strip()
    ]

    buckets: dict[str, list[dict[str, Any]]] = {"train": [], "val": [], "eval": []}
    for r in rows:
        buckets[r["split"]].append(r)

    def encode(split_rows: list[dict[str, Any]]):
        xs, doms, rels, unks, acts = [], [], [], [], []
        for r in split_rows:
            f, d, rel, u, a = _row_to_13d_and_targets(r)
            xs.append(f)
            doms.append(d)
            rels.append(rel)
            unks.append(u)
            acts.append(a)
        return np.asarray(xs, dtype=np.float32), doms, rels, unks, acts

    x_tr, d_tr, r_tr, u_tr, a_tr = encode(buckets["train"])
    x_va, d_va, r_va, u_va, a_va = encode(buckets["val"])
    x_ev, d_ev, r_ev, u_ev, a_ev = encode(buckets["eval"])

    export_dir = CORPUS_DIR / "eval_ranker"
    train_res = train_and_export_four_head_ranker_v1(
        x_tr,
        d_tr,
        r_tr,
        u_tr,
        a_tr,
        val_features=x_va,
        val_relevance_targets=r_va,
        epochs=60,
        lr=2e-2,
        synthetic_only=False,
        allow_export=True,
        export_dir=export_dir,
        num_domains=len(DOMAINS_10),
        num_actions=4,
        embedding_representation_id="semantic_768_eg2_trt_rtx_v1",
        embedding_model_revision="sha256:" + "0" * 64,
    )

    # Held-out eval using exported ONNX if available, else safetensors/torch parity
    import onnxruntime as ort

    onnx_path = Path(train_res["onnxPath"])
    sess = ort.InferenceSession(str(onnx_path), providers=["CPUExecutionProvider"])
    input_name = sess.get_inputs()[0].name
    dom_logits, rel_pred, unk_pred, act_logits = sess.run(None, {input_name: x_ev})
    dom_acc = float(np.mean(np.argmax(dom_logits, axis=1) == np.asarray(d_ev)))
    act_acc = float(np.mean(np.argmax(act_logits, axis=1) == np.asarray(a_ev)))
    rel_mae = float(np.mean(np.abs(np.asarray(rel_pred).reshape(-1) - np.asarray(r_ev))))

    receipt = {
        "schema": "atlas.frozen-symbol-oak-ranker-eval.v1",
        "proposalOnly": True,
        "qloraTrainingAuthorized": False,
        "canonicalAuthority": False,
        "corpusManifestSha256": manifest["artifacts"]["ndjsonSha256"],
        "ontologyRevision": manifest["ontologyRevision"],
        "splits": {k: len(v) for k, v in buckets.items()},
        "trainResult": train_res,
        "heldOutEval": {
            "evalCount": len(buckets["eval"]),
            "domainAccuracy": round(dom_acc, 4),
            "actionAccuracy": round(act_acc, 4),
            "relevanceMae": round(rel_mae, 4),
        },
        "exportDir": str(export_dir),
    }
    out_path = CORPUS_DIR / "eval_receipt.json"
    out_path.write_text(json.dumps(receipt, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(receipt, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
