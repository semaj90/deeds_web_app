"""Parent Atlas V3 Real Graph Learning, Trainable GraphSAGE, Nested AE, Fitted HMM & CUDA Parity (v3).

Reuses existing owners without replacing them:
- `eg2_mrl_latent_sparse_mlp_bridge_v1.py` (CSR BM25, MRL slicing, BYTEA)
- `python/atlas_compute/latent_autoencoder.py` (`NestedSemanticAutoencoder`, `evaluate_nested_latents`)
- `tree_node_ppr_hmm_multihead_ranker_v1.py` (`HMM_STATES_V1`, `FourHeadAtlasRankerV1`, V1 13-feature API unchanged)
"""

from __future__ import annotations

import copy
import ctypes
from ctypes import wintypes
import hashlib
import json
import math
import os
from pathlib import Path
import re
from typing import Any, Mapping, Sequence

import numpy as np
import onnxruntime as ort
from safetensors.torch import load_file as load_safetensors, save_file as save_safetensors
import torch
import torch.nn as nn
import torch.nn.functional as F

from python.atlas_compute.latent_autoencoder import (
    NestedAutoencoderConfig,
    NestedSemanticAutoencoder,
    evaluate_nested_latents,
    exact_knn_indices,
    knn_recall,
    nested_autoencoder_loss,
)
from python.atlas_graph_runtime.eg2_mrl_latent_sparse_mlp_bridge_v1 import (
    score_bm25_csr_torch_v1,
    slice_and_normalize_mrl_all_v1,
)
from python.atlas_graph_runtime.tree_node_ppr_hmm_multihead_ranker_v1 import (
    HMM_STATES_V1,
    infer_cognitive_hmm_routing_v1,
)

_TOKEN_RE = re.compile(r"[A-Za-z0-9_]{2,}")


def compile_typed_csr_csc_v1(
    node_ids: Sequence[str],
    typed_edges: Sequence[tuple[str, str, str]],
) -> dict[str, Any]:
    """Compiles typed edges into CSR and CSC arrays independently of 2D visualization coords."""
    n = len(node_ids)
    if n == 0:
        raise ValueError("NODE_IDS_REQUIRED")
    if any(not isinstance(nid, str) or not nid.strip() for nid in node_ids):
        raise ValueError("INVALID_NODE_ID")
    id_to_idx = {nid: i for i, nid in enumerate(node_ids)}
    if len(id_to_idx) != n:
        raise ValueError("DUPLICATE_NODE_ID")
    rel_vocab: dict[str, int] = {}
    out_adj: list[list[tuple[int, int]]] = [[] for _ in range(n)]
    in_adj: list[list[tuple[int, int]]] = [[] for _ in range(n)]

    incident_vertices: set[int] = set()
    seen_edges: set[tuple[str, str, str]] = set()
    for u_id, v_id, rel_type in typed_edges:
        if not all(isinstance(v, str) and v.strip() for v in (u_id, v_id, rel_type)):
            raise ValueError("INVALID_TYPED_EDGE")
        edge = (u_id, v_id, rel_type)
        if edge in seen_edges:
            raise ValueError("DUPLICATE_TYPED_EDGE")
        seen_edges.add(edge)
        ui = id_to_idx.get(u_id)
        vi = id_to_idx.get(v_id)
        if ui is None or vi is None:
            raise ValueError("UNKNOWN_EDGE_ENDPOINT")
        r_name = rel_type
        r_code = rel_vocab.setdefault(r_name, len(rel_vocab))
        out_adj[ui].append((vi, r_code))
        in_adj[vi].append((ui, r_code))
        incident_vertices.add(ui)
        incident_vertices.add(vi)

    csr_crow = [0]
    csr_col: list[int] = []
    csr_rel: list[int] = []
    for i in range(n):
        for j, rc in sorted(out_adj[i], key=lambda t: (t[0], t[1])):
            csr_col.append(j)
            csr_rel.append(rc)
        csr_crow.append(len(csr_col))

    csc_ccol = [0]
    csc_row: list[int] = []
    csc_rel: list[int] = []
    for j in range(n):
        for i, rc in sorted(in_adj[j], key=lambda t: (t[0], t[1])):
            csc_row.append(i)
            csc_rel.append(rc)
        csc_ccol.append(len(csc_row))

    incident_count = len(incident_vertices)
    return {
        "schema": "atlas.typed-csr-csc.v1",
        "numNodes": n,
        "declaredVertexCount": n,
        "incidentVertexCount": incident_count,
        "isolatedVertexCount": n - incident_count,
        "edgeCount": len(csr_col),
        "relVocab": rel_vocab,
        "csr": {"crow": csr_crow, "col": csr_col, "relCodes": csr_rel},
        "csc": {"ccol": csc_ccol, "row": csc_row, "relCodes": csc_rel},
        "canonicalAuthority": False,
    }


def build_corpus_bm25_csr_features_v1(
    documents: Sequence[str],
    query_text: str,
    *,
    max_vocab: int = 2048,
    prefer_cuda: bool = True,
) -> dict[str, Any]:
    """Computes full corpus-IDF BM25 scores on CUDA/CPU sparse CSR without hardcoded weights."""
    if not documents:
        raise ValueError("DOCUMENTS_REQUIRED")
    doc_tokens = [[t.lower() for t in _TOKEN_RE.findall(d or "")] for d in documents]
    q_tokens = [t.lower() for t in _TOKEN_RE.findall(query_text or "")]

    df_counts: dict[str, int] = {}
    for toks in doc_tokens:
        for tok in set(toks):
            df_counts[tok] = df_counts.get(tok, 0) + 1
    vocab_terms = [
        t for t, _ in sorted(df_counts.items(), key=lambda kv: (-kv[1], kv[0]))[:max_vocab]
    ]
    for qt in q_tokens:
        if qt not in vocab_terms and len(vocab_terms) < max_vocab + 64:
            vocab_terms.append(qt)
    term_to_idx = {t: i for i, t in enumerate(vocab_terms)}
    v_size = max(1, len(vocab_terms))

    tf_mat = np.zeros((len(documents), v_size), dtype=np.float32)
    for row_idx, toks in enumerate(doc_tokens):
        for tok in toks:
            col_idx = term_to_idx.get(tok)
            if col_idx is not None:
                tf_mat[row_idx, col_idx] += 1.0

    n_docs = float(len(documents))
    idf = np.zeros((v_size,), dtype=np.float32)
    for term, col_idx in term_to_idx.items():
        df = float(df_counts.get(term, 0))
        idf[col_idx] = math.log(1.0 + (n_docs - df + 0.5) / (df + 0.5))

    q_tf = np.zeros((v_size,), dtype=np.float32)
    for qt in q_tokens:
        col_idx = term_to_idx.get(qt)
        if col_idx is not None:
            q_tf[col_idx] += 1.0

    res = score_bm25_csr_torch_v1(tf_mat, q_tf, idf, prefer_cuda=prefer_cuda)
    raw_scores = np.asarray(res["scores"], dtype=np.float32)
    max_s = float(raw_scores.max()) if raw_scores.size else 0.0
    norm_scores = raw_scores / max(max_s, 1e-6) if max_s > 0.0 else raw_scores
    return {
        "schema": "atlas.corpus-bm25-csr.v1",
        "device": res["device"],
        "vocabSize": v_size,
        "rawScores": raw_scores,
        "normScores": norm_scores,
        "canonicalAuthority": False,
    }


def _get_process_rss_mib() -> float:
    if os.name == "nt":
        class _PROCESS_MEMORY_COUNTERS(ctypes.Structure):
            _fields_ = [
                ("cb", wintypes.DWORD),
                ("PageFaultCount", wintypes.DWORD),
                ("PeakWorkingSetSize", ctypes.c_size_t),
                ("WorkingSetSize", ctypes.c_size_t),
                ("QuotaPeakPagedPoolUsage", ctypes.c_size_t),
                ("QuotaPagedPoolUsage", ctypes.c_size_t),
                ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t),
                ("QuotaNonPagedPoolUsage", ctypes.c_size_t),
                ("PagefileUsage", ctypes.c_size_t),
                ("PeakPagefileUsage", ctypes.c_size_t),
            ]

        pmc = _PROCESS_MEMORY_COUNTERS()
        pmc.cb = ctypes.sizeof(_PROCESS_MEMORY_COUNTERS)
        kernel32 = ctypes.windll.kernel32
        kernel32.GetCurrentProcess.restype = wintypes.HANDLE
        kernel32.K32GetProcessMemoryInfo.argtypes = [wintypes.HANDLE, ctypes.POINTER(_PROCESS_MEMORY_COUNTERS), wintypes.DWORD]
        kernel32.K32GetProcessMemoryInfo.restype = wintypes.BOOL
        h_proc = kernel32.GetCurrentProcess()
        if kernel32.K32GetProcessMemoryInfo(h_proc, ctypes.byref(pmc), pmc.cb):
            return round(pmc.WorkingSetSize / (1024 * 1024), 3)
        return 0.0
    import resource

    ru = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    return round(float(ru) / 1024.0, 3)


def measure_cuda_and_process_memory_v3(device: torch.device | str) -> dict[str, float]:
    """Separately reports CUDA allocated, reserved, peak, and OS process RSS MiB."""
    dev = torch.device(device)
    rss = _get_process_rss_mib()
    if dev.type == "cuda" and torch.cuda.is_available():
        idx = dev.index or 0
        free_b, total_b = torch.cuda.mem_get_info(idx)
        return {
            "cudaAllocatedMiB": round(torch.cuda.memory_allocated(idx) / (1024 * 1024), 4),
            "cudaReservedMiB": round(torch.cuda.memory_reserved(idx) / (1024 * 1024), 4),
            "cudaMaxAllocatedMiB": round(torch.cuda.max_memory_allocated(idx) / (1024 * 1024), 4),
            "cudaMaxReservedMiB": round(torch.cuda.max_memory_reserved(idx) / (1024 * 1024), 4),
            "cudaFreeMiB": round(free_b / (1024 * 1024), 2),
            "cudaTotalMiB": round(total_b / (1024 * 1024), 2),
            "processRssMiB": rss,
        }
    return {
        "cudaAllocatedMiB": 0.0,
        "cudaReservedMiB": 0.0,
        "cudaMaxAllocatedMiB": 0.0,
        "cudaMaxReservedMiB": 0.0,
        "cudaFreeMiB": 0.0,
        "cudaTotalMiB": 0.0,
        "processRssMiB": rss,
    }


def verify_aot_autograd_backward_parity_v3(
    model: nn.Module,
    x: torch.Tensor,
    y_rel: torch.Tensor,
) -> dict[str, Any]:
    """Verifies forward & backward gradient parity between Eager and AOTAutograd (`aot_eager`)."""
    m_eager = copy.deepcopy(model).train()
    m_aot_base = copy.deepcopy(model).train()
    m_aot = torch.compile(m_aot_base, backend="aot_eager")

    for m in (m_eager, m_aot_base):
        for p in m.parameters():
            p.grad = None

    out_e = m_eager(x)
    pred_e = out_e[1] if isinstance(out_e, tuple) else out_e.squeeze(-1)
    F.mse_loss(pred_e, y_rel).backward()

    out_a = m_aot(x)
    pred_a = out_a[1] if isinstance(out_a, tuple) else out_a.squeeze(-1)
    F.mse_loss(pred_a, y_rel).backward()

    fwd_diff = float((pred_e.detach() - pred_a.detach()).abs().max().item())
    grad_diffs = [
        float((pe.grad - pa.grad).abs().max().item())
        for pe, pa in zip(m_eager.parameters(), m_aot_base.parameters())
        if pe.grad is not None and pa.grad is not None
    ]
    return {
        "schema": "atlas.aot-autograd-parity.v3",
        "device": str(x.device),
        "maxForwardAbsDiff": round(fwd_diff, 8),
        "maxBackwardGradAbsDiff": round(max(grad_diffs) if grad_diffs else 0.0, 8),
        "gradParameterCount": len(grad_diffs),
    }


class TrainableGraphSageEncoderV1(nn.Module):
    """Registered 2-hop GraphSAGE encoder with trainable self/neighbor projections."""

    def __init__(self, in_dim: int, hidden_dim: int = 64, out_dim: int = 64, num_domains: int = 11) -> None:
        super().__init__()
        self.self_lin1 = nn.Linear(in_dim, hidden_dim)
        self.neigh_lin1 = nn.Linear(in_dim, hidden_dim, bias=False)
        self.norm1 = nn.LayerNorm(hidden_dim)
        self.self_lin2 = nn.Linear(hidden_dim, out_dim)
        self.neigh_lin2 = nn.Linear(hidden_dim, out_dim, bias=False)
        self.norm2 = nn.LayerNorm(out_dim)
        self.domain_head = nn.Linear(out_dim, num_domains)

    def encode(self, x: torch.Tensor, adj_norm: torch.Tensor) -> torch.Tensor:
        agg1 = torch.sparse.mm(adj_norm, x) if adj_norm.is_sparse_csr else adj_norm @ x
        h1 = F.gelu(self.norm1(self.self_lin1(x) + self.neigh_lin1(agg1)))
        agg2 = torch.sparse.mm(adj_norm, h1) if adj_norm.is_sparse_csr else adj_norm @ h1
        h2 = self.norm2(self.self_lin2(h1) + self.neigh_lin2(agg2))
        return F.normalize(h2, p=2, dim=-1)

    def forward(self, x: torch.Tensor, adj_norm: torch.Tensor) -> tuple[torch.Tensor, torch.Tensor]:
        emb = self.encode(x, adj_norm)
        return emb, self.domain_head(emb)


def _build_norm_adj_csr(
    n_nodes: int,
    edges: Sequence[tuple[int, int]],
    device: torch.device,
) -> torch.Tensor:
    nbrs: list[set[int]] = [{i} for i in range(n_nodes)]
    for u, v in edges:
        if 0 <= u < n_nodes and 0 <= v < n_nodes:
            nbrs[u].add(v)
            nbrs[v].add(u)
    crow = [0]
    cols: list[int] = []
    vals: list[float] = []
    for i in range(n_nodes):
        w = 1.0 / float(len(nbrs[i]))
        for j in sorted(nbrs[i]):
            cols.append(j)
            vals.append(w)
        crow.append(len(cols))
    if crow[0] != 0 or crow[-1] != len(cols) or len(cols) != len(vals):
        raise ValueError("INVALID_GRAPHSAGE_CSR_OFFSETS")
    if any(not math.isfinite(w) or w < 0.0 for w in vals):
        raise ValueError("INVALID_GRAPHSAGE_CSR_WEIGHTS")
    return torch.sparse_csr_tensor(
        torch.tensor(crow, dtype=torch.int64, device=device),
        torch.tensor(cols, dtype=torch.int64, device=device),
        torch.tensor(vals, dtype=torch.float32, device=device),
        size=(n_nodes, n_nodes),
        check_invariants=True,
    )


def train_graphsage_encoder_v3(
    node_features: np.ndarray,
    edge_pairs: Sequence[tuple[int, int]],
    domain_labels: Sequence[int],
    train_mask: Sequence[bool],
    *,
    num_domains: int = 11,
    epochs: int = 40,
    lr: float = 1e-2,
    device: str = "cpu",
    save_path: Path | None = None,
    seed: int = 17,
) -> dict[str, Any]:
    """Trains TrainableGraphSageEncoderV1 on CUDA/CPU using real backprop over graph neighborhoods."""
    torch.manual_seed(seed)
    dev = torch.device(device)
    x_np = np.asarray(node_features, dtype=np.float32)
    x_t = torch.from_numpy(x_np).to(dev)
    y_dom = torch.tensor(list(domain_labels), dtype=torch.long, device=dev)
    t_mask = torch.tensor(list(train_mask), dtype=torch.bool, device=dev)
    adj_csr = _build_norm_adj_csr(x_np.shape[0], edge_pairs, dev)

    # Filter edges so only train-train edges supervise neighborhood margin
    tr_idx = set(int(i) for i, flag in enumerate(train_mask) if flag)
    train_edges = [(u, v) for u, v in edge_pairs if u in tr_idx and v in tr_idx and u != v]

    model = TrainableGraphSageEncoderV1(x_np.shape[1], hidden_dim=64, out_dim=64, num_domains=num_domains).to(dev)
    opt = torch.optim.AdamW(model.parameters(), lr=lr, weight_decay=1e-3)
    losses: list[float] = []
    saw_grad = False

    for _ in range(epochs):
        model.train()
        opt.zero_grad(set_to_none=True)
        emb, dom_logits = model(x_t, adj_csr)
        loss = F.cross_entropy(dom_logits[t_mask], y_dom[t_mask])
        if train_edges:
            u_t = torch.tensor([e[0] for e in train_edges], dtype=torch.long, device=dev)
            v_t = torch.tensor([e[1] for e in train_edges], dtype=torch.long, device=dev)
            pos_cos = (emb[u_t] * emb[v_t]).sum(dim=-1)
            loss = loss + 0.35 * (1.0 - pos_cos).mean()
        loss.backward()
        if not saw_grad:
            saw_grad = all(p.grad is not None for p in model.parameters())
        torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
        opt.step()
        losses.append(float(loss.detach().item()))

    model.eval()
    with torch.no_grad():
        final_emb, _ = model(x_t, adj_csr)
        emb_np = final_emb.detach().cpu().numpy().astype(np.float32)

    reload_diff = None
    if save_path is not None:
        save_path.parent.mkdir(parents=True, exist_ok=True)
        save_safetensors({k: v.detach().cpu().contiguous() for k, v in model.state_dict().items()}, str(save_path))
        reloaded = TrainableGraphSageEncoderV1(x_np.shape[1], hidden_dim=64, out_dim=64, num_domains=num_domains)
        reloaded.load_state_dict(load_safetensors(str(save_path)))
        reloaded.eval()
        with torch.no_grad():
            r_emb, _ = reloaded(x_t.cpu(), _build_norm_adj_csr(x_np.shape[0], edge_pairs, torch.device("cpu")))
        reload_diff = float(np.max(np.abs(emb_np - r_emb.numpy())))

    return {
        "schema": "atlas.trainable-graphsage-receipt.v3",
        "device": str(dev),
        "initialLoss": round(losses[0], 6),
        "finalLoss": round(losses[-1], 6),
        "gradientsFlowed": saw_grad,
        "embeddings": emb_np,
        "safetensorsPath": str(save_path) if save_path else None,
        "safetensorsReloadMaxDiff": round(reload_diff, 8) if reload_diff is not None else None,
        "canonicalAuthority": False,
    }


def _svd_warmstart_nested_ae_v4(model: NestedSemanticAutoencoder, x_tr_norm: torch.Tensor) -> None:
    """Initializes NestedSemanticAutoencoder weights from train-only SVD singular subspaces."""
    with torch.no_grad():
        # x_tr_norm is [N, 768] unit-normalized on train split only
        _, _, vt = torch.linalg.svd(x_tr_norm, full_matrices=False)
        k = vt.shape[0]
        # encoder_512: [512, 768]
        w512 = torch.zeros_like(model.encoder_512[0].weight)
        c512 = min(512, k)
        w512[:c512] = vt[:c512]
        model.encoder_512[0].weight.copy_(w512)
        model.encoder_512[0].bias.zero_()

        # encoder_256: [256, 512] -> pass through top-256 singular coords
        w256 = torch.zeros_like(model.encoder_256[0].weight)
        c256 = min(256, c512)
        w256[:c256, :c256] = torch.eye(c256, device=w256.device, dtype=w256.dtype)
        model.encoder_256[0].weight.copy_(w256)
        model.encoder_256[0].bias.zero_()

        # encoder_128: [128, 256] -> pass through top-128 singular coords (prefix 64 aligns with top-64)
        w128 = torch.zeros_like(model.encoder_128[0].weight)
        c128 = min(128, c256)
        w128[:c128, :c128] = torch.eye(c128, device=w128.device, dtype=w128.dtype)
        model.encoder_128[0].weight.copy_(w128)
        model.encoder_128[0].bias.zero_()

        # Decoders: transpose singular basis back to 768D
        for dec, dim_d in ((model.decoder256, 256), (model.decoder128, 128), (model.decoder64, 64)):
            cd = min(dim_d, k)
            w_h = torch.zeros_like(dec[0].weight)
            w_h[:cd, :cd] = torch.eye(cd, device=w_h.device, dtype=w_h.dtype)
            dec[0].weight.copy_(w_h)
            dec[0].bias.zero_()
            w_out = torch.zeros_like(dec[2].weight)
            w_out[:, :cd] = vt[:cd].T
            dec[2].weight.copy_(w_out)
            dec[2].bias.zero_()


def train_nested_ae_latents_v3(
    vectors_768_train: np.ndarray,
    vectors_768_eval: np.ndarray,
    *,
    vectors_768_val: np.ndarray | None = None,
    device: str = "cpu",
    epochs: int = 45,
    lr: float = 2e-3,
    spectral_warmstart: bool = True,
    batch_size: int = 128,
    save_path: Path | None = None,
) -> dict[str, Any]:
    """Trains NestedSemanticAutoencoder (768->512->256->128->prefix64) and evaluates held-out latents."""
    dev = torch.device(device)
    use_v4_repair = bool(spectral_warmstart and len(vectors_768_train) >= 64)
    cfg = NestedAutoencoderConfig(
        cosine_weight=1.0 if use_v4_repair else 0.25,
        pairwise_weight=2.5 if use_v4_repair else 0.10,
    )
    model = NestedSemanticAutoencoder(cfg).to(dev)

    x_tr = F.normalize(torch.from_numpy(np.asarray(vectors_768_train, dtype=np.float32)).to(dev), p=2, dim=-1)
    x_ev = F.normalize(torch.from_numpy(np.asarray(vectors_768_eval, dtype=np.float32)).to(dev), p=2, dim=-1)
    x_va = (
        F.normalize(torch.from_numpy(np.asarray(vectors_768_val, dtype=np.float32)).to(dev), p=2, dim=-1)
        if vectors_768_val is not None and len(vectors_768_val) > 1
        else None
    )

    if use_v4_repair:
        _svd_warmstart_nested_ae_v4(model, x_tr)
        eff_epochs = max(epochs, 90)
        eff_lr = min(lr, 8e-4)
    else:
        eff_epochs = epochs
        eff_lr = lr

    opt = torch.optim.AdamW(model.parameters(), lr=eff_lr, weight_decay=1e-4)
    losses: list[float] = []
    best_val_loss = float("inf")
    best_state = None
    gen = torch.Generator(device="cpu").manual_seed(cfg.seed)

    for _ in range(eff_epochs):
        model.train()
        if use_v4_repair and len(x_tr) > batch_size:
            perm = torch.randperm(len(x_tr), generator=gen).to(dev)
            ep_losses: list[float] = []
            for start in range(0, len(x_tr), batch_size):
                idx = perm[start : start + batch_size]
                if len(idx) < 4:
                    continue
                xb = x_tr[idx]
                opt.zero_grad(set_to_none=True)
                outs = model(xb)
                loss, _ = nested_autoencoder_loss(outs, cfg)
                # Soft-kNN cosine neighborhood distillation (tau=0.1)
                sim_ref = outs["source"] @ outs["source"].T
                mask_diag = torch.eye(len(xb), device=dev, dtype=torch.bool)
                p_ref = F.softmax(sim_ref.masked_fill(mask_diag, -1e4) / 0.1, dim=-1)
                kl_term = xb.new_zeros(())
                for key in ("latent256", "latent128", "latent64"):
                    sim_lat = (outs[key] @ outs[key].T).masked_fill(mask_diag, -1e4) / 0.1
                    kl_term = kl_term + F.kl_div(F.log_softmax(sim_lat, dim=-1), p_ref, reduction="batchmean")
                total_loss = loss + 0.35 * (kl_term / 3.0)
                total_loss.backward()
                torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
                opt.step()
                ep_losses.append(float(total_loss.detach().item()))
            losses.append(float(np.mean(ep_losses)) if ep_losses else 0.0)
        else:
            opt.zero_grad(set_to_none=True)
            outs = model(x_tr)
            loss, _ = nested_autoencoder_loss(outs, cfg)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            opt.step()
            losses.append(float(loss.detach().item()))

        if x_va is not None:
            model.eval()
            with torch.no_grad():
                v_outs = model(x_va)
                v_loss, _ = nested_autoencoder_loss(v_outs, cfg)
                v_val = float(v_loss.item())
            if v_val < best_val_loss:
                best_val_loss = v_val
                best_state = copy.deepcopy(model.state_dict())

    if best_state is not None:
        model.load_state_dict(best_state)

    model.eval()
    with torch.no_grad():
        ev_outs = model(x_ev)
        l256 = ev_outs["latent256"].detach().cpu().numpy().astype(np.float32)
        l128 = ev_outs["latent128"].detach().cpu().numpy().astype(np.float32)
        l64 = ev_outs["latent64"].detach().cpu().numpy().astype(np.float32)
        d256 = ev_outs["decoded256"].detach().cpu().numpy().astype(np.float32)
        d128 = ev_outs["decoded128"].detach().cpu().numpy().astype(np.float32)
        d64 = ev_outs["decoded64"].detach().cpu().numpy().astype(np.float32)

    k_eval = min(10, max(1, len(vectors_768_eval) - 1))
    eval_metrics = evaluate_nested_latents(
        np.asarray(vectors_768_eval, dtype=np.float32),
        l256,
        l128,
        l64,
        d256,
        d128,
        d64,
        k=k_eval,
    )
    if save_path is not None:
        save_path.parent.mkdir(parents=True, exist_ok=True)
        save_safetensors({k: v.detach().cpu().contiguous() for k, v in model.state_dict().items()}, str(save_path))

    return {
        "schema": "atlas.nested-ae-receipt.v3",
        "device": str(dev),
        "spectralWarmstart": use_v4_repair,
        "initialLoss": round(losses[0], 6),
        "finalLoss": round(losses[-1], 6),
        "evalMetrics": eval_metrics,
        "latent256": l256,
        "latent128": l128,
        "latent64": l64,
        "safetensorsPath": str(save_path) if save_path else None,
        "canonicalAuthority": False,
    }


class MultiInputFusionRankerV3(nn.Module):
    """Separate multi-input challenger (`13` V1 + `64` GraphSAGE + `64` latent64 + `4` context)."""

    def __init__(self, input_dim: int = 145, hidden_dim: int = 96, num_domains: int = 11, num_actions: int = 4) -> None:
        super().__init__()
        self.fc_in = nn.Linear(input_dim, hidden_dim)
        self.norm1 = nn.LayerNorm(hidden_dim)
        self.fc_mid = nn.Linear(hidden_dim, hidden_dim)
        self.domain_head = nn.Linear(hidden_dim, num_domains)
        self.relevance_head = nn.Linear(hidden_dim, 1)
        self.unknown_head = nn.Linear(hidden_dim, 1)
        self.recommendation_head = nn.Linear(hidden_dim, num_actions)

    def forward(self, x: torch.Tensor) -> tuple[torch.Tensor, torch.Tensor, torch.Tensor, torch.Tensor]:
        h = F.gelu(self.norm1(self.fc_in(x)))
        h = F.gelu(self.fc_mid(h))
        return (
            self.domain_head(h),
            self.relevance_head(h).squeeze(-1),
            self.unknown_head(h).squeeze(-1),
            self.recommendation_head(h),
        )


def train_and_export_multi_input_fusion_v3(
    x_train: np.ndarray,
    domain_train: Sequence[int],
    rel_train: Sequence[float],
    unk_train: Sequence[float],
    act_train: Sequence[int],
    *,
    x_val: np.ndarray | None = None,
    rel_val: Sequence[float] | None = None,
    epochs: int = 55,
    lr: float = 8e-3,
    device: str = "cpu",
    export_dir: Path | None = None,
    num_domains: int = 11,
    num_actions: int = 4,
    seed: int = 31,
) -> dict[str, Any]:
    """Trains MultiInputFusionRankerV3 on CUDA/CPU, verifies safetensors reload & 4-output ONNX parity."""
    torch.manual_seed(seed)
    dev = torch.device(device)
    x_np = np.asarray(x_train, dtype=np.float32)
    x_t = torch.from_numpy(x_np).to(dev)
    y_dom = torch.tensor(list(domain_train), dtype=torch.long, device=dev)
    y_rel = torch.tensor(list(rel_train), dtype=torch.float32, device=dev)
    y_unk = torch.tensor(list(unk_train), dtype=torch.float32, device=dev)
    y_act = torch.tensor(list(act_train), dtype=torch.long, device=dev)

    xv_t = torch.from_numpy(np.asarray(x_val, dtype=np.float32)).to(dev) if x_val is not None else None
    yv_rel = torch.tensor(list(rel_val), dtype=torch.float32, device=dev) if rel_val is not None else None

    model = MultiInputFusionRankerV3(input_dim=x_np.shape[1], num_domains=num_domains, num_actions=num_actions).to(dev)
    aot_parity = verify_aot_autograd_backward_parity_v3(model, x_t[: min(8, len(x_t))], y_rel[: min(8, len(y_rel))])

    opt = torch.optim.AdamW(model.parameters(), lr=lr, weight_decay=1e-3)
    ce = nn.CrossEntropyLoss()
    bce = nn.BCEWithLogitsLoss()
    mse = nn.MSELoss()

    losses: list[float] = []
    best_val = float("inf")
    best_state = None
    for _ in range(epochs):
        model.train()
        opt.zero_grad(set_to_none=True)
        d, r, u, a = model(x_t)
        loss = ce(d, y_dom) + mse(r, y_rel) + bce(u, y_unk) + ce(a, y_act)
        loss.backward()
        torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
        opt.step()
        losses.append(float(loss.detach().item()))
        if xv_t is not None and yv_rel is not None:
            model.eval()
            with torch.no_grad():
                _, vr, _, _ = model(xv_t)
                vm = float(mse(vr, yv_rel).item())
            if vm < best_val:
                best_val = vm
                best_state = copy.deepcopy(model.state_dict())

    if best_state is not None:
        model.load_state_dict(best_state)
    model_cpu = model.to("cpu").eval()
    x_cpu = x_t.to("cpu")

    sf_path = None
    onnx_path = None
    reload_diff = None
    per_batch_4out: dict[str, dict[str, float]] = {}

    if export_dir is not None:
        export_dir.mkdir(parents=True, exist_ok=True)
        sf_file = export_dir / "multi_input_fusion_v3.safetensors"
        onnx_file = export_dir / "multi_input_fusion_v3.onnx"
        save_safetensors({k: v.detach().cpu().contiguous() for k, v in model_cpu.state_dict().items()}, str(sf_file))
        reloaded = MultiInputFusionRankerV3(input_dim=x_np.shape[1], num_domains=num_domains, num_actions=num_actions).eval()
        reloaded.load_state_dict(load_safetensors(str(sf_file)))
        with torch.no_grad():
            pt_ref = [t.numpy() for t in model_cpu(x_cpu[:8])]
            rl_ref = [t.numpy() for t in reloaded(x_cpu[:8])]
        reload_diff = float(max(np.max(np.abs(a - b)) for a, b in zip(pt_ref, rl_ref)))

        prog = torch.onnx.export(
            model_cpu,
            (x_cpu[:2],),
            input_names=["features"],
            output_names=["domain_logits", "relevance", "unknown_logits", "action_logits"],
            dynamic_shapes={"x": {0: torch.export.Dim("batch", min=1, max=4096)}},
            opset_version=18,
            dynamo=True,
        )
        if prog is None:
            raise RuntimeError("ONNX_EXPORT_NONE")
        prog.save(str(onnx_file))
        sess = ort.InferenceSession(str(onnx_file), providers=["CPUExecutionProvider"])
        inp_name = sess.get_inputs()[0].name
        out_names = [o.name for o in sess.get_outputs()]
        for bsz in (1, 8, 32):
            reps = max(1, math.ceil(bsz / len(x_np)))
            probe = np.tile(x_np, (reps, 1))[:bsz]
            with torch.no_grad():
                pt_o = [t.numpy() for t in model_cpu(torch.from_numpy(probe))]
            ort_o = sess.run(out_names, {inp_name: probe})
            per_batch_4out[str(bsz)] = {
                name: round(float(np.max(np.abs(a - b))), 8)
                for name, a, b in zip(out_names, pt_o, ort_o)
            }
        sf_path = str(sf_file)
        onnx_path = str(onnx_file)

    return {
        "schema": "atlas.multi-input-fusion-v3",
        "device": str(dev),
        "initialLoss": round(losses[0], 6),
        "finalLoss": round(losses[-1], 6),
        "aotAutogradParity": aot_parity,
        "safetensorsPath": sf_path,
        "onnxPath": onnx_path,
        "safetensorsReloadMaxDiff": round(reload_diff, 8) if reload_diff is not None else None,
        "onnx4OutputParityByBatch": per_batch_4out,
        "canonicalAuthority": False,
    }


def fit_hmm_and_optional_gru_from_traces_v3(
    traces: Sequence[Sequence[Mapping[str, Any]]],
    *,
    min_sequences_for_gru: int = 50,
    laplace: float = 0.5,
    device: str = "cpu",
) -> dict[str, Any]:
    """Fits HMM transitions & state-conditioned emissions; runs GRU only if sequential traces suffice."""
    if not traces:
        raise ValueError("TRACES_REQUIRED")
    n_states = len(HMM_STATES_V1)
    idx_of = {s: i for i, s in enumerate(HMM_STATES_V1)}
    start_counts = np.full(n_states, laplace, dtype=np.float64)
    trans_counts = np.full((n_states, n_states), laplace, dtype=np.float64)
    dom_probs_by_state: list[list[float]] = [[] for _ in range(n_states)]
    sym_hits_by_state: list[list[float]] = [[] for _ in range(n_states)]
    multi_step_traces: list[tuple[list[list[float]], int]] = []

    for tr in traces:
        if not tr:
            continue
        seq_states: list[int] = []
        seq_feats: list[list[float]] = []
        for step in tr:
            st_name = (
                str(step["state"])
                if "state" in step and step["state"] in idx_of
                else infer_cognitive_hmm_routing_v1([step])["finalState"]
            )
            si = idx_of[st_name]
            seq_states.append(si)
            dp = float(step.get("top_domain_prob", 0.5))
            sh = 1.0 if step.get("exact_symbol_hit", False) else 0.0
            cc = min(1.0, float(step.get("candidate_count", 0)) / 32.0)
            ev = 1.0 if step.get("evidence_sufficient", False) else 0.0
            dom_probs_by_state[si].append(dp)
            sym_hits_by_state[si].append(sh)
            seq_feats.append([dp, sh, cc, ev])

        start_counts[seq_states[0]] += 1.0
        for s0, s1 in zip(seq_states[:-1], seq_states[1:]):
            trans_counts[s0, s1] += 1.0
        if len(seq_feats) >= 2:
            multi_step_traces.append((seq_feats, seq_states[-1]))

    start_probs = start_counts / start_counts.sum()
    trans_matrix = trans_counts / trans_counts.sum(axis=1, keepdims=True)
    emission_params = {
        HMM_STATES_V1[i]: {
            "count": len(dom_probs_by_state[i]),
            "meanDomainProb": round(float(np.mean(dom_probs_by_state[i])) if dom_probs_by_state[i] else 0.5, 4),
            "exactSymbolRate": round(float(np.mean(sym_hits_by_state[i])) if sym_hits_by_state[i] else 0.0, 4),
        }
        for i in range(n_states)
    }

    gru_evaluated = False
    gru_reason = f"INSUFFICIENT_MULTI_STEP_TRACES:{len(multi_step_traces)}<{min_sequences_for_gru}"
    gru_final_loss = None
    if len(multi_step_traces) >= min_sequences_for_gru:
        dev = torch.device(device)
        gru = nn.GRU(4, 16, batch_first=True).to(dev)
        head = nn.Linear(16, n_states).to(dev)
        opt = torch.optim.AdamW(list(gru.parameters()) + list(head.parameters()), lr=1e-2)
        for _ in range(15):
            opt.zero_grad(set_to_none=True)
            total_l = torch.zeros((), device=dev)
            for seq_f, target_s in multi_step_traces[:128]:
                xt = torch.tensor([seq_f], dtype=torch.float32, device=dev)
                yt = torch.tensor([target_s], dtype=torch.long, device=dev)
                _, h_n = gru(xt)
                total_l = total_l + F.cross_entropy(head(h_n.squeeze(0)), yt)
            total_l = total_l / float(min(128, len(multi_step_traces)))
            total_l.backward()
            opt.step()
            gru_final_loss = round(float(total_l.detach().item()), 6)
        gru_evaluated = True
        gru_reason = "EVALUATED_ON_MULTI_STEP_SEQUENCES"

    return {
        "schema": "atlas.hmm-gru-fit-receipt.v3",
        "traceCount": len(traces),
        "multiStepSequenceCount": len(multi_step_traces),
        "startProbs": [round(float(x), 8) for x in start_probs],
        "transitionMatrix": [[round(float(v), 8) for v in row] for row in trans_matrix],
        "emissionParams": emission_params,
        "gruEvaluated": gru_evaluated,
        "gruReason": gru_reason,
        "gruFinalLoss": gru_final_loss,
        "fsmAuthorityPreserved": True,
        "canonicalAuthority": False,
    }


V4_STATUS_ENUM: frozenset[str] = frozenset({
    "PROVEN",
    "EXECUTED_WITH_HITS",
    "ZERO_HITS",
    "BLOCKED",
    "NOT_EXECUTED",
    "FAILED",
})


def write_json_exclusive_v4(path: Path, payload: Mapping[str, Any]) -> str:
    """Writes JSON using exclusive create (`x` mode) so sealed receipts are never overwritten."""
    target = Path(path)
    target.parent.mkdir(parents=True, exist_ok=True)
    serialized = json.dumps(payload, indent=2) + "\n"
    raw = serialized.encode("utf-8")
    with open(target, "xb") as fh:
        fh.write(raw)
    return "sha256:" + hashlib.sha256(raw).hexdigest()


def build_candidate_ordinal_map_v4(
    cohort_rows: Sequence[Mapping[str, Any]],
    corpus_revision: str,
) -> dict[str, Any]:
    """Builds a deterministic CandidateOrdinalMapV1-compatible ledger for a cohort."""
    if not cohort_rows:
        raise ValueError("COHORT_ROWS_REQUIRED")
    ordered = sorted(
        cohort_rows,
        key=lambda r: (
            str(r.get("relative_path") or ""),
            int(r.get("line_start") or 0),
            str(r.get("source_id") or ""),
        ),
    )
    entries = [
        {
            "candidateOrdinal": idx,
            "sourceId": str(r.get("source_id") or ""),
            "relativePath": str(r.get("relative_path") or ""),
            "contentHash": str(r.get("content_hash") or ""),
            "domain": str(r.get("domain") or ""),
        }
        for idx, r in enumerate(ordered)
    ]
    digest_payload = json.dumps(entries, sort_keys=True, separators=(",", ":")).encode("utf-8")
    ordinal_digest = "sha256:" + hashlib.sha256(digest_payload).hexdigest()
    return {
        "schema": "atlas.candidate-ordinal-map.v1",
        "corpusRevision": str(corpus_revision),
        "count": len(entries),
        "candidateOrdinalDigest": ordinal_digest,
        "entries": entries,
        "canonicalAuthority": False,
    }


def validate_sealed_receipt_lineage_v4(
    receipt: Mapping[str, Any],
    expected: Mapping[str, Any],
    *,
    required_hash_keys: Sequence[str] = (),
) -> dict[str, Any]:
    """Validates runId, corpusRevision, candidateOrdinalDigest, inputArtifactHashes, and modelRevisions."""
    mismatches: list[str] = []
    for key in ("runId", "corpusRevision", "candidateOrdinalDigest"):
        exp_val = expected.get(key)
        got_val = receipt.get(key)
        if not exp_val or got_val != exp_val:
            mismatches.append(f"{key}:expected={exp_val}:got={got_val}")

    exp_hashes = expected.get("inputArtifactHashes") or {}
    got_hashes = receipt.get("inputArtifactHashes") or {}
    keys_to_check = list(required_hash_keys) if required_hash_keys else list(exp_hashes.keys())
    for hk in keys_to_check:
        if hk not in exp_hashes or got_hashes.get(hk) != exp_hashes.get(hk):
            mismatches.append(f"inputArtifactHashes.{hk}:expected={exp_hashes.get(hk)}:got={got_hashes.get(hk)}")

    exp_mods = expected.get("modelRevisions") or {}
    got_mods = receipt.get("modelRevisions") or {}
    if exp_mods:
        for mk, mv in exp_mods.items():
            if got_mods.get(mk) != mv:
                mismatches.append(f"modelRevisions.{mk}:expected={mv}:got={got_mods.get(mk)}")

    if mismatches:
        raise ValueError("SEALED_RECEIPT_LINEAGE_MISMATCH:" + ";".join(mismatches))
    return {"valid": True, "mismatches": []}


def extract_nonempty_ast_facts_v4(
    ast_symbols_json: Any,
    ast_imports_arr: Any,
    ast_exports_arr: Any,
    symbol_col: str = "",
) -> dict[str, Any]:
    """Extracts nonempty AST symbol names, imports, and exports from PG18 chunk metadata."""
    sym_names: list[str] = []
    seen: set[str] = set()
    if symbol_col and str(symbol_col).strip():
        s = str(symbol_col).strip()
        seen.add(s)
        sym_names.append(s)
    if isinstance(ast_symbols_json, list):
        for item in ast_symbols_json:
            if isinstance(item, Mapping):
                kind = str(item.get("kind") or "").lower()
                name = str(item.get("name") or "").strip()
                if name and kind != "import" and len(name) >= 2 and name not in seen:
                    seen.add(name)
                    sym_names.append(name)
            elif isinstance(item, str) and item.strip() and item.strip() not in seen:
                s = item.strip()
                seen.add(s)
                sym_names.append(s)

    imports = [str(x).strip() for x in (ast_imports_arr or []) if str(x).strip()]
    exports = [str(x).strip() for x in (ast_exports_arr or []) if str(x).strip()]
    return {
        "symbols": sym_names,
        "symbolCount": len(sym_names),
        "importCount": len(imports),
        "exportCount": len(exports),
        "hasNonemptySymbols": len(sym_names) > 0,
        "hasNonemptyImports": len(imports) > 0,
        "hasNonemptyExports": len(exports) > 0,
    }


def build_hmm_observations_from_events_v4(
    event_rows: Sequence[Mapping[str, Any]],
    *,
    verified_outcome_packet_keys: set[str],
    verified_ast_symbols_by_source_ref: Mapping[str, set[str]],
    execution_receipts_by_ranked_list_id: Mapping[str, Mapping[str, Any]] | None = None,
) -> dict[str, Any]:
    """Builds HMM observations strictly from execution/AST/outcome receipts without fabricated channels."""
    receipts_map = execution_receipts_by_ranked_list_id or {}
    by_qh: dict[str, list[dict[str, Any]]] = {}
    exposed_cnt = 0
    non_exposed_cnt = 0
    exact_sym_hits = 0

    for row in event_rows:
        qh = str(row.get("query_hash") or "unknown")
        et = str(row.get("event_type") or "").strip().lower()
        if et == "exposed":
            exposed_cnt += 1
        else:
            non_exposed_cnt += 1

        rl_id = row.get("ranked_list_id")
        exec_rec = receipts_map.get(str(rl_id)) if rl_id else None
        grant_auth = bool(exec_rec["grant_authorized"]) if exec_rec and "grant_authorized" in exec_rec else None
        rev_valid = bool(exec_rec["revision_valid"]) if exec_rec and "revision_valid" in exec_rec else None
        dom_prob = float(exec_rec["top_domain_prob"]) if exec_rec and exec_rec.get("top_domain_prob") is not None else None
        cand_cnt = int(exec_rec["candidate_count"]) if exec_rec and exec_rec.get("candidate_count") is not None else None

        q_text = str(row.get("query_text") or "")
        q_tokens = {t.lower() for t in _TOKEN_RE.findall(q_text) if len(t) >= 3}
        src_ref = str(row.get("source_ref") or "").replace("\\", "/")
        ast_syms = {s.lower() for s in verified_ast_symbols_by_source_ref.get(src_ref, set()) if len(s) >= 3}
        exact_sym = bool(q_tokens and ast_syms and (q_tokens & ast_syms))
        if exact_sym:
            exact_sym_hits += 1

        pkt_key = str(row.get("packet_key") or "")
        ev_sufficient = bool(et in ("accepted", "verified_outcome") and pkt_key and pkt_key in verified_outcome_packet_keys)

        by_qh.setdefault(qh, []).append({
            "grant_authorized": grant_auth,
            "revision_valid": rev_valid,
            "exact_symbol_hit": exact_sym,
            "top_domain_prob": dom_prob,
            "candidate_count": cand_cnt,
            "evidence_sufficient": ev_sufficient,
            "event_type": et,
            "ranked_list_id": rl_id,
        })

    all_traces = list(by_qh.values())
    qualified_traces: list[list[dict[str, Any]]] = []
    for tr in all_traces:
        if all(
            step["grant_authorized"] is not None
            and step["revision_valid"] is not None
            and step["top_domain_prob"] is not None
            and step["candidate_count"] is not None
            for step in tr
        ):
            qualified_traces.append(tr)

    qualified_multistep = sum(1 for tr in qualified_traces if len(tr) >= 2)
    channel_avail = {
        "grant_authorized": any(s["grant_authorized"] is not None for tr in all_traces for s in tr),
        "revision_valid": any(s["revision_valid"] is not None for tr in all_traces for s in tr),
        "top_domain_prob": any(s["top_domain_prob"] is not None for tr in all_traces for s in tr),
        "candidate_count": any(s["candidate_count"] is not None for tr in all_traces for s in tr),
        "exact_symbol_hit_from_ast": True,
        "evidence_sufficient_from_outcomes": True,
    }
    return {
        "schema": "atlas.hmm-observation-audit.v4",
        "traceCount": len(all_traces),
        "qualifiedTraceCount": len(qualified_traces),
        "qualifiedMultiStepCount": qualified_multistep,
        "unqualifiedTraceCount": len(all_traces) - len(qualified_traces),
        "exposedEventCount": exposed_cnt,
        "nonExposedEventCount": non_exposed_cnt,
        "verifiedOutcomeCount": len(verified_outcome_packet_keys),
        "exactSymbolHits": exact_sym_hits,
        "channelAvailability": channel_avail,
        "qualifiedTraces": qualified_traces,
        "hmmFitStatus": "PROVEN" if qualified_traces else "BLOCKED_UNQUALIFIED_OBSERVATION_CHANNELS",
        "gruStatus": "PROVEN" if qualified_multistep >= 50 else "BLOCKED_INSUFFICIENT_QUALIFIED_MULTISTEP_TRACES",
        "canonicalAuthority": False,
    }


def compute_multiclass_classification_metrics_v4(
    y_true: np.ndarray,
    probs: np.ndarray,
    class_names: Sequence[str],
    *,
    n_bins: int = 10,
) -> dict[str, Any]:
    """Computes accuracy, log loss, macro-F1, per-class recall, ECE, and multiclass Brier."""
    from sklearn.metrics import accuracy_score, f1_score, log_loss, recall_score

    y_arr = np.asarray(y_true, dtype=np.int64)
    p_arr = np.clip(np.asarray(probs, dtype=np.float64), 1e-9, 1.0)
    p_arr = p_arr / p_arr.sum(axis=1, keepdims=True)
    n_classes = len(class_names)
    preds = np.argmax(p_arr, axis=1)

    acc = float(accuracy_score(y_arr, preds))
    ll = float(log_loss(y_arr, p_arr, labels=list(range(n_classes))))
    mf1 = float(f1_score(y_arr, preds, labels=list(range(n_classes)), average="macro", zero_division=0))
    recalls = recall_score(y_arr, preds, labels=list(range(n_classes)), average=None, zero_division=0)

    one_hot = np.eye(n_classes, dtype=np.float64)[y_arr]
    brier = float(np.mean(np.sum((p_arr - one_hot) ** 2, axis=1)))

    confs = np.max(p_arr, axis=1)
    correct = (preds == y_arr).astype(np.float64)
    bins = np.linspace(0.0, 1.0, n_bins + 1)
    ece = 0.0
    for b_idx in range(n_bins):
        lo, hi = bins[b_idx], bins[b_idx + 1]
        mask = (confs >= lo) & (confs <= hi if b_idx == n_bins - 1 else confs < hi)
        if np.any(mask):
            ece += (float(np.sum(mask)) / float(len(y_arr))) * abs(float(np.mean(correct[mask])) - float(np.mean(confs[mask])))

    return {
        "accuracy": round(acc, 4),
        "logLoss": round(ll, 4),
        "macroF1": round(mf1, 4),
        "ece": round(ece, 4),
        "multiclassBrier": round(brier, 4),
        "perClassRecall": {str(class_names[i]): round(float(recalls[i]), 4) for i in range(n_classes)},
    }


def evaluate_leakage_free_grouped_ranking_v4(
    group_ids: Sequence[str],
    relevances: Sequence[float],
    scores: Sequence[float],
    *,
    split_total_relevant_by_group: Mapping[str, int] | None = None,
    split_relevance_by_group: Mapping[str, Sequence[float]] | None = None,
    k: int = 10,
) -> dict[str, Any]:
    """Grouped ranking metrics with pessimistic tie-breaking and split-total Recall@K."""
    if not (len(group_ids) == len(relevances) == len(scores)) or not group_ids or isinstance(k, bool) or not isinstance(k, int) or k < 1:
        raise ValueError("INVALID_RANKING_EVAL_INPUTS")
    by_group: dict[str, list[tuple[float, float, int]]] = {}
    for idx, (gid, rel, sc) in enumerate(zip(group_ids, relevances, scores)):
        if not math.isfinite(float(rel)) or float(rel) < 0 or not math.isfinite(float(sc)):
            raise ValueError("INVALID_RANKING_EVAL_VALUES")
        by_group.setdefault(str(gid), []).append((float(sc), float(rel), idx))

    mrrs: list[float] = []
    recalls_split: list[float] = []
    recalls_pool: list[float] = []
    ndcgs: list[float] = []
    precisions: list[float] = []
    average_precisions: list[float] = []
    split_average_precisions: list[float] = []
    zero_rel_groups = 0

    for gid, items in by_group.items():
        # Pessimistic tie-breaking: lower relevance first on exact score ties
        ranked = sorted(items, key=lambda x: (-x[0], x[1], x[2]))[:k]
        pool_pos = sum(1 for _, r, _ in items if r > 0.0)
        split_pos = int(split_total_relevant_by_group[gid]) if split_total_relevant_by_group and gid in split_total_relevant_by_group else pool_pos
        ideal_relevances = [r for _, r, _ in items]
        if split_relevance_by_group is not None:
            if gid not in split_relevance_by_group:
                raise ValueError("SPLIT_RELEVANCE_MISSING")
            ideal_relevances = [float(r) for r in split_relevance_by_group[gid]]
            if any(not math.isfinite(r) or r < 0 for r in ideal_relevances):
                raise ValueError("SPLIT_RELEVANCE_INVALID")
            from collections import Counter
            if Counter(r for _, r, _ in items) - Counter(ideal_relevances):
                raise ValueError("POOL_RELEVANCE_NOT_IN_SPLIT")
            full_pos = sum(r > 0 for r in ideal_relevances)
            if split_total_relevant_by_group is not None and split_total_relevant_by_group.get(gid) != full_pos:
                raise ValueError("SPLIT_RELEVANCE_TOTAL_MISMATCH")
            split_pos = full_pos
        if split_pos < pool_pos:
            raise ValueError("SPLIT_RELEVANCE_TOTAL_TOO_SMALL")
        if split_pos == 0:
            zero_rel_groups += 1
            continue

        rr = 0.0
        hits = 0
        ap_sum = 0.0
        dcg = 0.0
        for rank_idx, (_, rel, _) in enumerate(ranked, start=1):
            if rel > 0.0:
                if rr == 0.0:
                    rr = 1.0 / rank_idx
                hits += 1
                ap_sum += hits / rank_idx
            dcg += (2.0**rel - 1.0) / math.log2(rank_idx + 1.0)
        ideal = sorted(ideal_relevances, reverse=True)[:k]
        idcg = sum((2.0**r - 1.0) / math.log2(i + 1.0) for i, r in enumerate(ideal, start=1))
        mrrs.append(rr)
        recalls_pool.append((hits / pool_pos) if pool_pos > 0 else 0.0)
        recalls_split.append(hits / float(split_pos))
        ndcgs.append((dcg / idcg) if idcg > 0 else 0.0)
        precisions.append(hits / k)
        average_precisions.append(ap_sum / pool_pos if pool_pos else 0.0)
        split_average_precisions.append(ap_sum / min(k, split_pos))

    n = float(max(1, len(mrrs)))
    return {
        "mrr": round(sum(mrrs) / n, 6) if mrrs else 0.0,
        "recallAtKSplitTotal": round(sum(recalls_split) / n, 6) if recalls_split else 0.0,
        "recallAtKPool": round(sum(recalls_pool) / n, 6) if recalls_pool else 0.0,
        "ndcgAtK": round(sum(ndcgs) / n, 6) if ndcgs else 0.0,
        "precisionAtK": round(sum(precisions) / n, 6) if precisions else 0.0,
        "mapAtK": round(sum(average_precisions) / n, 6) if average_precisions else 0.0,
        "mapAtKSplitTotal": round(sum(split_average_precisions) / n, 6) if split_average_precisions else 0.0,
        "evaluatedGroupCount": len(mrrs),
        "zeroRelevantGroupCount": zero_rel_groups,
    }


def paired_query_bootstrap_v1(baseline, challenger, *, seed=42, resamples=2000):
    """Paired query-level metric deltas; callers must first align query IDs."""
    a, b = np.asarray(baseline, dtype=float), np.asarray(challenger, dtype=float)
    if (a.ndim != 1 or a.shape != b.shape or not len(a) or not np.isfinite(a).all()
            or not np.isfinite(b).all() or not 100 <= resamples <= 10000):
        raise ValueError("PAIRED_BOOTSTRAP_INPUT_INVALID")
    delta = b - a
    rng = np.random.default_rng(seed)
    means = np.empty(resamples)
    for i in range(resamples):
        means[i] = np.mean(delta[rng.integers(0, len(delta), size=len(delta))])
    lo, hi = np.quantile(means, [.025, .975])
    return {"meanDelta": float(delta.mean()), "ci95": [float(lo), float(hi)],
            "queryCount": len(delta), "resamples": resamples, "seed": seed}


def paired_source_bootstrap_v1(rows, *, seed=42, resamples=2000):
    """Resample connected query/source groups, preserving paired query weights."""
    if not rows or not isinstance(resamples, int) or not 100 <= resamples <= 10000:
        raise ValueError("SOURCE_BOOTSTRAP_INPUT_INVALID")
    parent = list(range(len(rows)))
    owners, ids, deltas = {}, set(), []

    def root(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    for i, row in enumerate(rows):
        qid, sources = row.get("queryId"), row.get("sourceRefs")
        a, b = row.get("baseline"), row.get("challenger")
        if (not isinstance(qid, str) or not qid.strip() or qid in ids
                or not isinstance(sources, (list, tuple)) or not sources
                or any(not isinstance(s, str) or not s.strip() for s in sources)
                or not isinstance(a, (int, float)) or not isinstance(b, (int, float))
                or not math.isfinite(a) or not math.isfinite(b) or not 0 <= a <= 1 or not 0 <= b <= 1):
            raise ValueError("SOURCE_BOOTSTRAP_ROW_INVALID")
        ids.add(qid)
        deltas.append(b - a)
        for source in sources:
            if source in owners:
                parent[root(i)] = root(owners[source])
            else:
                owners[source] = i
    groups = {}
    for i, delta in enumerate(deltas):
        groups.setdefault(root(i), []).append(delta)
    values = list(groups.values())
    result = {"queryCount": len(rows), "sourceGroupCount": len(values), "meanDelta": float(np.mean(deltas)),
              "ci95": None, "seed": seed, "resamples": resamples, "method": "CONNECTED_SOURCE_PERCENTILE_BOOTSTRAP"}
    if len(values) < 2:
        return result
    sums = np.asarray([sum(v) for v in values])
    counts = np.asarray([len(v) for v in values])
    rng = np.random.default_rng(seed)
    means = np.empty(resamples)
    for i in range(resamples):
        draw = rng.integers(0, len(values), size=len(values))
        means[i] = sums[draw].sum() / counts[draw].sum()
    result["ci95"] = list(map(float, np.quantile(means, [.025, .975])))
    return result


def compare_reviewed_ranking_queries_v1(queries, *, k=10, seed=42):
    """Compare paired rankings only after an upstream review/trace gate."""
    seen, per_query, source_pairs = set(), [], []
    for query in queries:
        qid = query.get("queryId")
        if not qid or qid in seen or not query.get("reviewReceipt") or not query.get("traceReceipt"):
            raise ValueError("RANKING_QUERY_PROVENANCE_INVALID")
        seen.add(qid)
        ids, rel = query["candidateIds"], query["relevance"]
        baseline, challenger = query["baselineScores"], query["challengerScores"]
        if (not ids or len(set(ids)) != len(ids) or not len(ids) == len(rel) == len(baseline) == len(challenger)
                or not np.isfinite([rel, baseline, challenger]).all() or min(rel) < 0 or k < 1):
            raise ValueError("RANKING_QUERY_ALIGNMENT_INVALID")
        full_relevance = query.get("splitRelevance")
        metrics = [evaluate_leakage_free_grouped_ranking_v4([qid] * len(ids), rel, scores, k=k,
                   split_relevance_by_group={qid: full_relevance} if full_relevance is not None else None)
                   for scores in (baseline, challenger)]
        per_query.append({"queryId": qid, "stratum": query.get("stratum"),
                          "idealScope": "FULL_SPLIT" if full_relevance is not None else "RETRIEVED_POOL_ONLY",
                          "baselineNdcg": metrics[0]["ndcgAtK"], "challengerNdcg": metrics[1]["ndcgAtK"],
                          "baselineMetrics": metrics[0], "challengerMetrics": metrics[1],
                          "hasRelevant": metrics[0]["evaluatedGroupCount"] > 0})
        if metrics[0]["evaluatedGroupCount"]:
            source_pairs.append({"queryId": qid, "sourceRefs": query.get("positiveSourceRefs"),
                                 "baseline": metrics[0]["ndcgAtK"], "challenger": metrics[1]["ndcgAtK"]})
    scored = [q for q in per_query if q["hasRelevant"]]
    interval = paired_query_bootstrap_v1([q["baselineNdcg"] for q in scored],
                                         [q["challengerNdcg"] for q in scored], seed=seed) if scored else None
    strata = {}
    for stratum in sorted({q["stratum"] for q in scored if isinstance(q["stratum"], str)}):
        group = [q for q in scored if q["stratum"] == stratum]
        strata[stratum] = {"queries": len(group), "ndcgDelta": paired_query_bootstrap_v1(
            [q["baselineNdcg"] for q in group], [q["challengerNdcg"] for q in group], seed=seed)}
    return {"queries": per_query, "ndcgDelta": interval, "strata": strata, "scoredQueries": len(scored),
            "sourceNdcgDelta": paired_source_bootstrap_v1(source_pairs, seed=seed)
            if source_pairs and all(p["sourceRefs"] for p in source_pairs) else None,
            "fullSplitQueryCount": sum(q["idealScope"] == "FULL_SPLIT" for q in per_query),
            "noRelevantQueries": len(per_query) - len(scored), "promotionEligible": False,
            "limitation": "Receipt references require independent authentication upstream."}


def compare_retrieval_lanes_v1(queries, *, baseline_lane, challenger_lane, k=10, seed=42,
                               fixture_manifest_sha256=None):
    """Compare different nominations against one query-level judgment universe.

    Rankings contain ordered IDs, judgments map IDs to grades. Unjudged IDs have
    zero gain for this diagnostic and are counted separately. Receipts still need
    independent authentication before any promotion.
    """
    if not queries or isinstance(k, bool) or not isinstance(k, int) or k < 1 or baseline_lane == challenger_lane:
        raise ValueError('RETRIEVAL_LANES_INPUT_INVALID')
    fixture = fixture_manifest_sha256 is not None
    if fixture and (not isinstance(fixture_manifest_sha256, str)
                    or not re.fullmatch('[0-9a-f]{64}', fixture_manifest_sha256)):
        raise ValueError('RETRIEVAL_FIXTURE_PIN_INVALID')
    results, pairs, seen = [], [], set()
    for query in queries:
        qid, judgments, lanes = query.get('queryId'), query.get('judgments'), query.get('lanes')
        if fixture:
            valid_origin = (query.get('fixtureManifestSha256') == fixture_manifest_sha256
                            and query.get('fixtureOnly') is True and 'reviewReceipt' not in query
                            and 'traceReceipt' not in query)
        else:
            valid_origin = (not query.get('fixtureOnly') and 'fixtureManifestSha256' not in query
                            and query.get('reviewReceipt') != 'MANUAL_FIXTURE_NOT_REVIEWED'
                            and query.get('reviewReceipt') and query.get('traceReceipt'))
        if (not isinstance(qid, str) or not qid.strip() or qid in seen or not isinstance(judgments, dict)
                or not isinstance(lanes, dict) or not valid_origin
                or any(not isinstance(i, str) or not i or isinstance(r, bool) or not isinstance(r, (int, float))
                       or not math.isfinite(r) or not 0 <= r <= 30 for i, r in judgments.items())):
            raise ValueError('RETRIEVAL_LANES_PROVENANCE_INVALID')
        seen.add(qid)
        ideal = list(judgments.values())
        row = {'queryId': qid, 'stratum': query.get('stratum'), 'lanes': {}}
        for name in (baseline_lane, challenger_lane):
            ids = lanes.get(name)
            if (not isinstance(ids, (list, tuple)) or any(not isinstance(i, str) or not i for i in ids)
                    or len(set(ids)) != len(ids)):
                raise ValueError('RETRIEVAL_LANES_IDENTITY_INVALID')
            grades = [judgments.get(i, 0) for i in ids]
            # An empty nomination has zero gain against the same full judgment set.
            if ids:
                metrics = evaluate_leakage_free_grouped_ranking_v4([qid] * len(ids), grades,
                    list(range(len(ids), 0, -1)), split_relevance_by_group={qid: ideal + [0] * sum(i not in judgments for i in ids)}, k=k)
            else:
                metrics = {'mrr': 0., 'recallAtKSplitTotal': 0., 'ndcgAtK': 0.,
                           'precisionAtK': 0., 'mapAtKSplitTotal': 0.,
                           'evaluatedGroupCount': int(any(ideal))}
            row['lanes'][name] = {'metrics': metrics, 'returned': len(ids),
                'rankedCandidateIdsAtK': list(ids[:k]),
                'unjudgedAtK': sum(i not in judgments for i in ids[:k]),
                'judgedAtK': sum(i in judgments for i in ids[:k])}
        a, b = (set(lanes[name][:k]) for name in (baseline_lane, challenger_lane))
        relevant = {i for i, grade in judgments.items() if grade > 0}
        row['overlapAtK'] = {'intersection': len(a & b), 'union': len(a | b)}
        row['relevantGainedAtK'] = sorted((b - a) & relevant)
        row['relevantLostAtK'] = sorted((a - b) & relevant)
        if any(ideal) and query.get('positiveSourceRefs'):
            pairs.append({'queryId': qid, 'sourceRefs': query['positiveSourceRefs'],
                          'baseline': row['lanes'][baseline_lane]['metrics']['ndcgAtK'],
                          'challenger': row['lanes'][challenger_lane]['metrics']['ndcgAtK']})
        row['hasRelevant'] = any(ideal)
        results.append(row)
    scored = [r for r in results if r['hasRelevant']]
    summary = {}
    for name in (baseline_lane, challenger_lane):
        summary[name] = {metric: float(np.mean([r['lanes'][name]['metrics'][metric] for r in scored])) if scored else None
                         for metric in ('mrr', 'recallAtKSplitTotal', 'ndcgAtK', 'precisionAtK', 'mapAtKSplitTotal')}
        summary[name]['emptyAnswerNominations'] = sum(r['lanes'][name]['returned'] == 0 for r in scored)
        summary[name]['unjudgedAtK'] = sum(r['lanes'][name]['unjudgedAtK'] for r in results)
        summary[name]['judgedAtK'] = sum(r['lanes'][name]['judgedAtK'] for r in results)
    return {'schema': 'atlas.retrieval-lane-comparison.v1', 'k': k, 'queries': results, 'summary': summary,
            'fixtureOnly': fixture, 'fixtureManifestSha256': fixture_manifest_sha256,
            'queryNdcgDelta': paired_query_bootstrap_v1(
                [r['lanes'][baseline_lane]['metrics']['ndcgAtK'] for r in scored],
                [r['lanes'][challenger_lane]['metrics']['ndcgAtK'] for r in scored], seed=seed) if scored else None,
            'sourceNdcgDelta': paired_source_bootstrap_v1(pairs, seed=seed) if pairs and len(pairs) == len(scored) else None,
            'unjudgedPolicy': 'ZERO_GAIN_DIAGNOSTIC', 'promotionEligible': False}


def ranking_feature_coverage_v1(availability, *, feature_names):
    """Measure actual mask coverage for the existing ordered ranking ABI."""
    from .tree_node_ppr_hmm_multihead_ranker_v1 import ATLAS_RANK_FEATURE_NAMES_V1

    mask = np.asarray(availability)
    if (tuple(feature_names) != ATLAS_RANK_FEATURE_NAMES_V1 or mask.ndim != 2
            or mask.shape[1] != len(ATLAS_RANK_FEATURE_NAMES_V1) or not len(mask)
            or mask.dtype != np.bool_):
        raise ValueError("RANKING_COVERAGE_ABI_INVALID")
    coverage = mask.mean(axis=0)
    return {"rows": len(mask), "overall": float(mask.mean()),
            "byFeature": dict(zip(feature_names, map(float, coverage))),
            "completeRows": int(mask.all(axis=1).sum()),
            "meetsAggregateCoverageFloor": bool(mask.mean() >= .8),
            "promotionEligible": False}


def run_cpu_ml_and_ranking_tournament_v4(
    *,
    train_texts: Sequence[str],
    test_texts: Sequence[str],
    train_vec768: np.ndarray,
    test_vec768: np.ndarray,
    train_dom: Sequence[int],
    test_dom: Sequence[int],
    x13_train: np.ndarray,
    x13_test: np.ndarray,
    r_train: Sequence[float],
    r_test: Sequence[float],
    g_train: Sequence[str],
    g_test: Sequence[str],
    anchor_ids_test: Sequence[str],
    cand_ids_test: Sequence[str],
    eg2_cos_test: Sequence[float],
    four_head_probs_test: np.ndarray,
    four_head_rel_test: Sequence[float],
    fusion_probs_test: np.ndarray,
    fusion_rel_test: Sequence[float],
    class_names: Sequence[str],
    split_total_relevant_by_group: Mapping[str, int] | None = None,
) -> dict[str, Any]:
    """Runs CPU baselines (NB, LogReg, PCA/SVD+LogReg, XGBClassifier, XGBRanker) vs neural challengers."""
    from sklearn.decomposition import PCA, TruncatedSVD
    from sklearn.feature_extraction.text import TfidfVectorizer
    from sklearn.linear_model import LogisticRegression
    from sklearn.naive_bayes import GaussianNB, MultinomialNB
    from sklearn.pipeline import make_pipeline
    from sklearn.preprocessing import StandardScaler
    import xgboost as xgb

    for aid, cid in zip(anchor_ids_test, cand_ids_test):
        if str(aid) == str(cid):
            raise ValueError("SELF_MATCH_CANDIDATE_FORBIDDEN")

    n_classes = len(class_names)
    y_tr = np.asarray(train_dom, dtype=np.int64)
    y_te = np.asarray(test_dom, dtype=np.int64)
    x_tr_768 = np.asarray(train_vec768, dtype=np.float32)
    x_te_768 = np.asarray(test_vec768, dtype=np.float32)

    def _scatter_probs(clf_classes: np.ndarray, raw_probs: np.ndarray) -> np.ndarray:
        out = np.full((len(raw_probs), n_classes), 1e-9, dtype=np.float64)
        for col_i, cls_id in enumerate(clf_classes):
            out[:, int(cls_id)] = raw_probs[:, col_i]
        return out / out.sum(axis=1, keepdims=True)

    cls_results: dict[str, Any] = {}

    # 1. TF-IDF + MultinomialNB
    tfidf = TfidfVectorizer(ngram_range=(1, 2), min_df=2, max_features=3000, sublinear_tf=True)
    x_tr_tf = tfidf.fit_transform(train_texts)
    x_te_tf = tfidf.transform(test_texts)
    mnb = MultinomialNB(alpha=0.5).fit(x_tr_tf, y_tr)
    cls_results["tfidf_multinomial_nb"] = compute_multiclass_classification_metrics_v4(
        y_te, _scatter_probs(mnb.classes_, mnb.predict_proba(x_te_tf)), class_names
    )

    # 2. EG2-768 GaussianNB
    gnb = GaussianNB().fit(x_tr_768, y_tr)
    cls_results["eg2_768_gaussian_nb"] = compute_multiclass_classification_metrics_v4(
        y_te, _scatter_probs(gnb.classes_, gnb.predict_proba(x_te_768)), class_names
    )

    # 3. EG2-768 LogisticRegression
    lr768 = make_pipeline(StandardScaler(), LogisticRegression(max_iter=500, random_state=42)).fit(x_tr_768, y_tr)
    cls_results["eg2_768_logreg"] = compute_multiclass_classification_metrics_v4(
        y_te, _scatter_probs(lr768.classes_, lr768.predict_proba(x_te_768)), class_names
    )

    # 4. Train-fitted PCA(64) + LogisticRegression
    n_comp = min(64, max(2, min(x_tr_768.shape[0] - 1, x_tr_768.shape[1])))
    pca = PCA(n_components=n_comp, random_state=42).fit(x_tr_768)
    lr_pca = make_pipeline(StandardScaler(), LogisticRegression(max_iter=500, random_state=42)).fit(
        pca.transform(x_tr_768), y_tr
    )
    cls_results["pca64_logreg"] = compute_multiclass_classification_metrics_v4(
        y_te, _scatter_probs(lr_pca.classes_, lr_pca.predict_proba(pca.transform(x_te_768))), class_names
    )

    # 5. Train-fitted TruncatedSVD(64) + LogisticRegression
    svd = TruncatedSVD(n_components=n_comp, random_state=42).fit(x_tr_768)
    lr_svd = make_pipeline(StandardScaler(), LogisticRegression(max_iter=500, random_state=42)).fit(
        svd.transform(x_tr_768), y_tr
    )
    cls_results["svd64_logreg"] = compute_multiclass_classification_metrics_v4(
        y_te, _scatter_probs(lr_svd.classes_, lr_svd.predict_proba(svd.transform(x_te_768))), class_names
    )

    # 6. EG2-MRL128 XGBClassifier
    mrl_tr_128 = slice_and_normalize_mrl_all_v1(x_tr_768)[128]
    mrl_te_128 = slice_and_normalize_mrl_all_v1(x_te_768)[128]
    present = np.unique(y_tr)
    remap = {int(c): i for i, c in enumerate(present)}
    xgb_clf = xgb.XGBClassifier(
        objective="multi:softprob",
        n_estimators=60,
        max_depth=4,
        learning_rate=0.15,
        tree_method="hist",
        random_state=42,
        eval_metric="mlogloss",
    )
    xgb_clf.fit(mrl_tr_128, np.asarray([remap[int(c)] for c in y_tr], dtype=np.int64))
    cls_results["eg2_mrl128_xgb_classifier"] = compute_multiclass_classification_metrics_v4(
        y_te, _scatter_probs(present, xgb_clf.predict_proba(mrl_te_128)), class_names
    )

    # 7 & 8. Neural challengers
    cls_results["four_head_v1_13d"] = compute_multiclass_classification_metrics_v4(y_te, four_head_probs_test, class_names)
    cls_results["multi_input_fusion_v3_145d"] = compute_multiclass_classification_metrics_v4(
        y_te, fusion_probs_test, class_names
    )

    # Ranking baselines on identical 13D V1 feature matrix
    r_tr_bin = (np.asarray(r_train, dtype=np.float32) > 0.0).astype(np.int64)
    lr_rank = make_pipeline(StandardScaler(), LogisticRegression(max_iter=500, random_state=42)).fit(x13_train, r_tr_bin)
    lr_rank_scores = lr_rank.predict_proba(x13_test)[:, 1].tolist()

    # Contiguous group ids for XGBRanker
    tr_g_order: list[str] = []
    tr_g_sizes: list[int] = []
    prev_g = None
    for g in g_train:
        gs = str(g)
        if gs != prev_g:
            tr_g_order.append(gs)
            tr_g_sizes.append(1)
            prev_g = gs
        else:
            tr_g_sizes[-1] += 1
    r_tr_int = np.clip(np.rint(np.asarray(r_train, dtype=np.float32) * 4.0), 0, 4).astype(np.int64)
    xgb_ranker = xgb.XGBRanker(
        objective="rank:ndcg",
        n_estimators=80,
        max_depth=4,
        learning_rate=0.1,
        tree_method="hist",
        random_state=42,
    )
    xgb_ranker.fit(x13_train, r_tr_int, group=tr_g_sizes)
    xgb_rank_scores = xgb_ranker.predict(x13_test).tolist()

    rank_results = {
        "raw_eg2_768_cosine": evaluate_leakage_free_grouped_ranking_v4(
            g_test, r_test, eg2_cos_test, split_total_relevant_by_group=split_total_relevant_by_group
        ),
        "cpu_logistic_13d": evaluate_leakage_free_grouped_ranking_v4(
            g_test, r_test, lr_rank_scores, split_total_relevant_by_group=split_total_relevant_by_group
        ),
        "cpu_xgb_ranker_13d": evaluate_leakage_free_grouped_ranking_v4(
            g_test, r_test, xgb_rank_scores, split_total_relevant_by_group=split_total_relevant_by_group
        ),
        "four_head_v1_13d": evaluate_leakage_free_grouped_ranking_v4(
            g_test, r_test, four_head_rel_test, split_total_relevant_by_group=split_total_relevant_by_group
        ),
        "multi_input_fusion_v3_145d": evaluate_leakage_free_grouped_ranking_v4(
            g_test, r_test, fusion_rel_test, split_total_relevant_by_group=split_total_relevant_by_group
        ),
    }

    return {
        "schema": "atlas.cpu-ml-and-ranking-tournament.v4",
        "selfMatchesExcluded": True,
        "v1FeatureContractPreserved": True,
        "domainClassification": cls_results,
        "groupedRanking": rank_results,
        "v3TenGroupAudit": {
            "priorSelfMatchIncluded": True,
            "priorOboOverlapUsedOracleDomainEquality": True,
            "relevanceLabelProvenance": "WEAK_STRUCTURAL_SAME_FILE_AND_DOMAIN_PROXY_NOT_HUMAN_GOLD",
            "promotionDecision": "NOT_ADMITTED_SMALL_COHORT_AND_PROXY_LABELS",
        },
        "canonicalAuthority": False,
        "promotionEligible": False,
    }


def compare_mrl_pca_svd_nested_ae_v4(
    x_train_768: np.ndarray,
    x_val_768: np.ndarray | None,
    x_test_768: np.ndarray,
    *,
    device: str = "cpu",
    save_path: Path | None = None,
    k: int = 10,
) -> dict[str, Any]:
    """Compares Native EG2 MRL, train-fitted PCA, TruncatedSVD, V3 cold AE, and repaired V4 Nested AE on held-out test."""
    from sklearn.decomposition import PCA, TruncatedSVD

    x_tr = np.asarray(x_train_768, dtype=np.float32)
    x_te = np.asarray(x_test_768, dtype=np.float32)
    x_tr = x_tr / np.maximum(1e-8, np.linalg.norm(x_tr, axis=1, keepdims=True))
    x_te = x_te / np.maximum(1e-8, np.linalg.norm(x_te, axis=1, keepdims=True))
    k_eff = min(k, max(1, len(x_te) - 1))

    # 1. Native EG2 MRL
    mrl_te = slice_and_normalize_mrl_all_v1(x_te)
    mrl_64 = x_te[:, :64].copy()
    mrl_64 /= np.maximum(1e-8, np.linalg.norm(mrl_64, axis=1, keepdims=True))
    native_mrl = {
        "512": round(knn_recall(x_te, mrl_te[512], k_eff), 6),
        "256": round(knn_recall(x_te, mrl_te[256], k_eff), 6),
        "128": round(knn_recall(x_te, mrl_te[128], k_eff), 6),
        "64": round(knn_recall(x_te, mrl_64, k_eff), 6),
    }

    # 2 & 3. Train-fitted PCA and TruncatedSVD
    pca_metrics: dict[str, Any] = {}
    svd_metrics: dict[str, Any] = {}
    max_comp = max(2, min(x_tr.shape[0] - 1, x_tr.shape[1]))
    for dim in (256, 128, 64):
        c_dim = min(dim, max_comp)
        pca = PCA(n_components=c_dim, random_state=42).fit(x_tr)
        z_pca = pca.transform(x_te).astype(np.float32)
        z_pca /= np.maximum(1e-8, np.linalg.norm(z_pca, axis=1, keepdims=True))
        rec_pca = pca.inverse_transform(pca.transform(x_te)).astype(np.float32)
        rec_pca /= np.maximum(1e-8, np.linalg.norm(rec_pca, axis=1, keepdims=True))
        pca_metrics[str(dim)] = {
            "effectiveDim": c_dim,
            "knnRecall": round(knn_recall(x_te, z_pca, k_eff), 6),
            "reconCosine": round(float(np.mean(np.sum(x_te * rec_pca, axis=1))), 6),
        }

        svd = TruncatedSVD(n_components=c_dim, random_state=42).fit(x_tr)
        z_svd = svd.transform(x_te).astype(np.float32)
        z_svd /= np.maximum(1e-8, np.linalg.norm(z_svd, axis=1, keepdims=True))
        rec_svd = svd.inverse_transform(svd.transform(x_te)).astype(np.float32)
        rec_svd /= np.maximum(1e-8, np.linalg.norm(rec_svd, axis=1, keepdims=True))
        svd_metrics[str(dim)] = {
            "effectiveDim": c_dim,
            "knnRecall": round(knn_recall(x_te, z_svd, k_eff), 6),
            "reconCosine": round(float(np.mean(np.sum(x_te * rec_svd, axis=1))), 6),
        }

    # 4. Cold-init V3 baseline (45 epochs, no spectral warm-start)
    v3_cold = train_nested_ae_latents_v3(
        x_tr, x_te, device=device, epochs=45, spectral_warmstart=False, save_path=None
    )

    # 5. Repaired V4 Nested AE (SVD warm-start + soft-kNN KL + val early-stop, evaluated strictly on held-out test)
    v4_repaired = train_nested_ae_latents_v3(
        x_tr, x_te, vectors_768_val=x_val_768, device=device, epochs=110, spectral_warmstart=True, save_path=save_path
    )

    return {
        "schema": "atlas.mrl-pca-svd-nested-ae-comparison.v4",
        "heldOutIndependent": True,
        "testRows": int(len(x_te)),
        "k": k_eff,
        "nativeEg2MrlKnnRecall": native_mrl,
        "pca": pca_metrics,
        "truncatedSvd": svd_metrics,
        "nestedAeV3ColdBaseline": v3_cold["evalMetrics"],
        "nestedAeV4Repaired": v4_repaired["evalMetrics"],
        "repairedReceipt": {
            "initialLoss": v4_repaired["initialLoss"],
            "finalLoss": v4_repaired["finalLoss"],
            "safetensorsPath": v4_repaired["safetensorsPath"],
        },
        "canonicalAuthority": False,
        "promotionEligible": False,
    }
