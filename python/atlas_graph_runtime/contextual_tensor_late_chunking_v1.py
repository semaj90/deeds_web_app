"""Contextual Tensor Extraction, AST Late-Chunking & Distillation Registry (v1).

Implements the 9 contextual tensor lifecycle helpers on top of existing owners:
- `capture_contextual_tensor_v1` (ONNX `last_hidden_state` or PyTorch `output_hidden_states=True`)
- `resolve_token_byte_spans_v1` (char offsets -> UTF-8 byte offsets)
- `bind_tree_node_spans_v1` (token byte spans -> `tree_node_id` + `symbol_id`)
- `pool_contextual_spans_v1` (masked mean pooling + L2 normalization -> late chunking)
- `project_contextual_embedding_v1` (`ContextualDistillationProjectorV1` with MRL `{768,512,256,128}` loss)
- `analyze_hidden_activations_v1` (SVD variance & effective rank diagnostics; zero raw persistence)
- `encode_tensor_representation_v1` (MRL slice BEFORE `IsoQuant4` `BFQA` + `LB21` `BYTEA` round-trip)
- `release_tensor_resources_v1` (`SnapshotHandleV1` + `GpuResourceLifecycleV1` fence retirement)
- `compare_contextual_representations_v1` (MRL cosine + Top-K neighbor parity vs frozen EG2)

Invariants:
- Never persist raw multidimensional activations, `hiddenThoughts`, `chainOfThought`, or `kv_cache`.
- `canonicalAuthority: False`, `promotionEligible: False`.
"""

from __future__ import annotations

import math
from typing import Any, Mapping, Sequence

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

from python.atlas_graph_runtime.aqfb_packet_codec_v1 import (
    decode_aqfb_isoquant4_packet_v1,
    encode_aqfb_isoquant4_packet_v1,
)
from python.atlas_graph_runtime.eg2_mrl_latent_sparse_mlp_bridge_v1 import (
    pack_vectors_bytea_v1,
    slice_and_normalize_mrl_all_v1,
)
from python.atlas_graph_runtime.hypersphere_isoquant4_helpers_v1 import (
    project_hypersphere_batch_v1,
)
from python.atlas_graph_runtime.snapshot_lifecycle_v1 import (
    GpuResourceLifecycleV1,
    SnapshotHandleV1,
)


def capture_contextual_tensor_v1(
    *,
    mode: str,
    onnx_session: Any | None = None,
    input_ids: np.ndarray | None = None,
    attention_mask: np.ndarray | None = None,
    pytorch_module: nn.Module | None = None,
    pytorch_inputs: Mapping[str, torch.Tensor] | None = None,
    layer_index: int = -1,
    output_name: str = "last_hidden_state",
) -> dict[str, Any]:
    """Captures selected contextual hidden-state tensors in memory without persisting raw activations."""
    if mode == "onnx_eg2":
        if onnx_session is None or input_ids is None or attention_mask is None:
            raise ValueError("ONNX_SESSION_AND_INPUTS_REQUIRED")
        declared_outputs = [o.name for o in onnx_session.get_outputs()]
        if output_name not in declared_outputs:
            raise ValueError(f"CONTEXTUAL_OUTPUT_NOT_DECLARED:{output_name}:declared={declared_outputs}")
        feeds: dict[str, Any] = {
            "input_ids": np.asarray(input_ids, dtype=np.int64),
            "attention_mask": np.asarray(attention_mask, dtype=np.int64),
        }
        for inp in onnx_session.get_inputs():
            if inp.name not in feeds:
                if inp.name in ("image_features", "video_features", "audio_features"):
                    feat_dim = int(inp.shape[-1]) if len(inp.shape) >= 2 and isinstance(inp.shape[-1], int) else 512
                    feeds[inp.name] = np.zeros((0, feat_dim), dtype=np.float32)
        outs = onnx_session.run(declared_outputs, feeds)
        by_name = dict(zip(declared_outputs, outs))
        hidden = np.asarray(by_name[output_name], dtype=np.float32)
        sent = (
            np.asarray(by_name["sentence_embedding"], dtype=np.float32)
            if "sentence_embedding" in by_name
            else None
        )
        return {
            "schema": "atlas.contextual-tensor-capture.v1",
            "mode": "onnx_eg2",
            "outputName": output_name,
            "hiddenStates": hidden,
            "sentenceEmbedding": sent,
            "shape": list(hidden.shape),
            "canonicalAuthority": False,
        }

    if mode == "pytorch_module":
        if pytorch_module is None or pytorch_inputs is None:
            raise ValueError("PYTORCH_MODULE_AND_INPUTS_REQUIRED")
        pytorch_module.eval()
        with torch.inference_mode():
            out = pytorch_module(
                **dict(pytorch_inputs),
                output_hidden_states=True,
                use_cache=False,
                return_dict=True,
            )
            hidden_tuple = getattr(out, "hidden_states", None)
            if not hidden_tuple:
                raise ValueError("PYTORCH_HIDDEN_STATES_MISSING")
            selected = hidden_tuple[layer_index].detach().cpu().to(torch.float32).numpy()
        return {
            "schema": "atlas.contextual-tensor-capture.v1",
            "mode": "pytorch_module",
            "layerIndex": int(layer_index),
            "hiddenStates": selected,
            "sentenceEmbedding": None,
            "shape": list(selected.shape),
            "canonicalAuthority": False,
        }

    raise ValueError(f"UNSUPPORTED_CAPTURE_MODE:{mode}")


def resolve_token_byte_spans_v1(
    source_text: str,
    offset_mapping: Sequence[tuple[int, int]],
) -> list[tuple[int, int]]:
    """Maps tokenizer `(char_start, char_end)` offsets to exact UTF-8 `(byte_start, byte_end)` spans."""
    char_to_byte = [0]
    acc = 0
    for ch in source_text:
        acc += len(ch.encode("utf-8"))
        char_to_byte.append(acc)
    n_chars = len(source_text)
    out: list[tuple[int, int]] = []
    for c_start, c_end in offset_mapping:
        cs = max(0, min(n_chars, int(c_start)))
        ce = max(cs, min(n_chars, int(c_end)))
        out.append((char_to_byte[cs], char_to_byte[ce]))
    return out


def bind_tree_node_spans_v1(
    token_byte_spans: Sequence[tuple[int, int]],
    ast_nodes: Sequence[Mapping[str, Any]],
) -> list[dict[str, Any]]:
    """Associates overlapping non-empty tokens with AST/CST `tree_node_id` and `symbol_id` spans."""
    bound: list[dict[str, Any]] = []
    for node in ast_nodes:
        tid = str(node.get("tree_node_id") or "").strip()
        if not tid:
            raise ValueError("TREE_NODE_ID_REQUIRED")
        b_start = int(node.get("byte_start", 0))
        b_end = int(node.get("byte_end", 0))
        tok_indices = [
            idx
            for idx, (ts, te) in enumerate(token_byte_spans)
            if te > ts and te > b_start and ts < b_end
        ]
        bound.append({
            "tree_node_id": tid,
            "symbol_id": str(node.get("symbol_id") or ""),
            "node_type": str(node.get("node_type") or "unknown"),
            "byte_start": b_start,
            "byte_end": b_end,
            "token_indices": tok_indices,
        })
    return bound


def pool_contextual_spans_v1(
    hidden_state_2d: np.ndarray,
    bound_spans: Sequence[Mapping[str, Any]],
    attention_mask_1d: Sequence[int] | None = None,
) -> dict[str, Any]:
    """Masked mean-pools token hidden states into unit-norm AST late-chunk embeddings."""
    h = np.asarray(hidden_state_2d, dtype=np.float32)
    if h.ndim != 2:
        raise ValueError(f"EXPECTED_2D_HIDDEN_STATE:got={h.shape}")
    seq_len, dim = h.shape
    mask = (
        np.ones((seq_len,), dtype=np.float32)
        if attention_mask_1d is None
        else np.asarray(attention_mask_1d, dtype=np.float32)
    )
    if mask.shape != (seq_len,):
        raise ValueError(f"ATTENTION_MASK_SHAPE_MISMATCH:{mask.shape}!={(seq_len,)}")

    pooled_rows: list[np.ndarray] = []
    node_ids: list[str] = []
    token_counts: list[int] = []
    for span in bound_spans:
        indices = [int(i) for i in span.get("token_indices", []) if 0 <= int(i) < seq_len and mask[int(i)] > 0.0]
        if not indices:
            continue
        mean_vec = h[indices].mean(axis=0, dtype=np.float32)
        pooled_rows.append(mean_vec)
        node_ids.append(str(span["tree_node_id"]))
        token_counts.append(len(indices))

    if not pooled_rows:
        raise ValueError("NO_NONEMPTY_BOUND_SPANS")
    mat = project_hypersphere_batch_v1(np.stack(pooled_rows, axis=0))
    return {
        "schema": "atlas.contextual-late-chunk-pool.v1",
        "representationId": "eg2_contextual_late_chunk_768_v1",
        "nodeIds": node_ids,
        "tokenCounts": token_counts,
        "embeddings": mat,
        "dim": dim,
        "canonicalAuthority": False,
        "promotionEligible": False,
    }


class ContextualDistillationProjectorV1(nn.Module):
    """Trainable MLP aligning contextual hidden-state vectors to EG2 + MRL prefixes."""

    def __init__(self, in_dim: int, hidden_dim: int = 256, out_dim: int = 768) -> None:
        super().__init__()
        self.net = nn.Sequential(
            nn.Linear(in_dim, hidden_dim),
            nn.LayerNorm(hidden_dim),
            nn.GELU(),
            nn.Linear(hidden_dim, out_dim),
        )

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return F.normalize(self.net(x), p=2, dim=-1)


def project_contextual_embedding_v1(
    contextual_vecs: np.ndarray,
    teacher_eg2_768: np.ndarray,
    *,
    domain_labels: Sequence[int] | None = None,
    epochs: int = 40,
    lr: float = 5e-3,
    hidden_dim: int = 256,
    seed: int = 19,
    device: str = "cpu",
) -> dict[str, Any]:
    """Trains ContextualDistillationProjectorV1 with MRL {768,512,256,128} cosine distillation."""
    x_np = np.asarray(contextual_vecs, dtype=np.float32)
    t_np = np.asarray(teacher_eg2_768, dtype=np.float32)
    if x_np.ndim != 2 or t_np.ndim != 2 or x_np.shape[0] != t_np.shape[0] or t_np.shape[1] != 768:
        raise ValueError(f"INVALID_PROJECTOR_SHAPES:x={x_np.shape}:teacher={t_np.shape}")
    if x_np.shape[0] < 2:
        raise ValueError("AT_LEAST_2_ROWS_REQUIRED")

    torch.manual_seed(seed)
    dev = torch.device(device)
    x_t = torch.from_numpy(x_np).to(dev)
    t_t = F.normalize(torch.from_numpy(t_np).to(dev), p=2, dim=-1)

    model = ContextualDistillationProjectorV1(x_np.shape[1], hidden_dim=hidden_dim, out_dim=768).to(dev)
    dom_head = (
        nn.Linear(768, int(max(domain_labels)) + 1).to(dev)
        if domain_labels is not None and len(domain_labels) == x_np.shape[0]
        else None
    )
    params = list(model.parameters()) + (list(dom_head.parameters()) if dom_head is not None else [])
    opt = torch.optim.AdamW(params, lr=lr, weight_decay=1e-3)
    y_dom = torch.tensor(list(domain_labels), dtype=torch.long, device=dev) if dom_head is not None else None

    mrl_weights = ((768, 0.40), (512, 0.25), (256, 0.20), (128, 0.15))
    losses: list[float] = []
    model.train()
    for _ in range(epochs):
        opt.zero_grad(set_to_none=True)
        z = model(x_t)
        loss = torch.zeros((), dtype=torch.float32, device=dev)
        for dim, w in mrl_weights:
            zd = F.normalize(z[:, :dim], p=2, dim=-1)
            td = F.normalize(t_t[:, :dim], p=2, dim=-1)
            loss = loss + w * (1.0 - (zd * td).sum(dim=-1)).mean()
        # Preserve local pairwise geometry
        sim_z = z @ z.T
        sim_t = t_t @ t_t.T
        loss = loss + 0.15 * F.mse_loss(sim_z, sim_t)
        if dom_head is not None and y_dom is not None:
            loss = loss + 0.10 * F.cross_entropy(dom_head(z), y_dom)
        loss.backward()
        torch.nn.utils.clip_grad_norm_(params, 1.0)
        opt.step()
        losses.append(float(loss.detach().item()))

    model.eval()
    with torch.no_grad():
        projected = model(x_t).detach().cpu().numpy().astype(np.float32)

    mrl_views = slice_and_normalize_mrl_all_v1(projected)
    return {
        "schema": "atlas.contextual-distillation-projection.v1",
        "representationId": "contextual_proj_eg2_aligned_v1",
        "initialLoss": round(losses[0], 6),
        "finalLoss": round(losses[-1], 6),
        "projected768": projected,
        "mrlViews": mrl_views,
        "device": str(dev),
        "promotionEligible": False,
        "canonicalAuthority": False,
    }


def analyze_hidden_activations_v1(hidden_state_2d: np.ndarray) -> dict[str, Any]:
    """Computes compact SVD variance & norm diagnostics without persisting raw activations."""
    h = np.asarray(hidden_state_2d, dtype=np.float32)
    if h.ndim != 2 or h.shape[0] == 0:
        raise ValueError(f"EXPECTED_NONEMPTY_2D_HIDDEN_STATE:got={h.shape}")
    if not np.all(np.isfinite(h)):
        raise ValueError("NON_FINITE_HIDDEN_ACTIVATIONS")
    centered = h - h.mean(axis=0, keepdims=True)
    _, s, _ = np.linalg.svd(centered, full_matrices=False)
    eig = s**2
    total = float(eig.sum())
    if total <= 1e-12:
        explained = [0.0]
        eff_rank = 1.0
    else:
        ratios = eig / total
        explained = [round(float(r), 6) for r in ratios[:4]]
        p = np.clip(ratios, 1e-12, 1.0)
        eff_rank = float(np.exp(-np.sum(p * np.log(p))))
    norms = np.linalg.norm(h, axis=1)
    return {
        "schema": "atlas.hidden-activation-diagnostics.v1",
        "tokenCount": int(h.shape[0]),
        "hiddenDim": int(h.shape[1]),
        "top4ExplainedVariance": explained,
        "effectiveRank": round(eff_rank, 4),
        "tokenNormMean": round(float(norms.mean()), 6),
        "tokenNormStd": round(float(norms.std()), 6),
        "rawTensorsPersisted": False,
    }


def encode_tensor_representation_v1(
    vectors_768: np.ndarray,
    *,
    mrl_dim: int = 128,
    variant: str = "isoquant_fast",
) -> dict[str, Any]:
    """Slices & normalizes MRL dimension BEFORE IsoQuant4 BFQA + LB21 BYTEA encoding."""
    if mrl_dim not in (768, 512, 256, 128):
        raise ValueError(f"UNSUPPORTED_MRL_DIM:{mrl_dim}")
    mrl_views = slice_and_normalize_mrl_all_v1(np.asarray(vectors_768, dtype=np.float32))
    selected = mrl_views[mrl_dim]
    aqfb_pkt = encode_aqfb_isoquant4_packet_v1(selected, variant=variant, lod_tier=2)
    aqfb_bytes = aqfb_pkt["packetBytes"]
    assert isinstance(aqfb_bytes, (bytes, bytearray))
    decoded_res = decode_aqfb_isoquant4_packet_v1(bytes(aqfb_bytes))
    decoded = project_hypersphere_batch_v1(np.asarray(decoded_res["vectors"], dtype=np.float32))
    cos = np.sum(selected * decoded, axis=1)
    bytea_blob = pack_vectors_bytea_v1(selected, use_fp16=(mrl_dim != 768))
    return {
        "schema": "atlas.contextual-tensor-encoding.v1",
        "mrlDim": int(mrl_dim),
        "variant": variant,
        "aqfbBytesLen": len(aqfb_bytes),
        "byteaBytesLen": len(bytea_blob),
        "aqfbMinCosine": round(float(cos.min()), 6),
        "aqfbMeanCosine": round(float(cos.mean()), 6),
        "canonicalAuthority": False,
    }


def release_tensor_resources_v1(
    snapshot_handle: SnapshotHandleV1,
    gpu_resource: GpuResourceLifecycleV1,
    *,
    completed_fence: int,
) -> dict[str, Any]:
    """Completes GPU fence, retires SnapshotHandleV1 + GpuResourceLifecycleV1, and verifies release."""
    gpu_resource.complete_fence(completed_fence)
    gpu_resource.retire()
    snapshot_handle.mark_retiring()
    return {
        "schema": "atlas.tensor-resource-release.v1",
        "resourceId": gpu_resource.resource_id,
        "gpuState": gpu_resource.state.value,
        "snapshotState": snapshot_handle.state.value,
        "releasedCleanly": gpu_resource.state.value == "FREED" and snapshot_handle.state.value == "RELEASED",
    }


def compare_contextual_representations_v1(
    contextual_768: np.ndarray,
    teacher_eg2_768: np.ndarray,
    *,
    top_k: int = 5,
) -> dict[str, Any]:
    """Evaluates MRL cosine alignment and Top-K neighborhood overlap against frozen EG2 768d."""
    a_views = slice_and_normalize_mrl_all_v1(np.asarray(contextual_768, dtype=np.float32))
    b_views = slice_and_normalize_mrl_all_v1(np.asarray(teacher_eg2_768, dtype=np.float32))
    mrl_cos: dict[str, dict[str, float]] = {}
    for dim in (768, 512, 256, 128):
        cos = np.sum(a_views[dim] * b_views[dim], axis=1)
        mrl_cos[str(dim)] = {
            "min": round(float(cos.min()), 6),
            "mean": round(float(cos.mean()), 6),
        }

    n = a_views[768].shape[0]
    k_eff = max(1, min(int(top_k), n - 1)) if n > 1 else 0
    overlaps: list[float] = []
    if k_eff > 0:
        sim_a = a_views[768] @ a_views[768].T
        sim_b = b_views[768] @ b_views[768].T
        for i in range(n):
            sim_a[i, i] = -2.0
            sim_b[i, i] = -2.0
            top_a = set(np.argsort(-sim_a[i])[:k_eff].tolist())
            top_b = set(np.argsort(-sim_b[i])[:k_eff].tolist())
            overlaps.append(len(top_a & top_b) / float(k_eff))

    return {
        "schema": "atlas.contextual-representation-parity.v1",
        "rowCount": int(n),
        "mrlCosine": mrl_cos,
        "topK": int(k_eff),
        "meanTopKNeighborOverlap": round(float(sum(overlaps) / len(overlaps)), 6) if overlaps else 1.0,
        "compatibleWithCanonicalEg2": False,
    }
