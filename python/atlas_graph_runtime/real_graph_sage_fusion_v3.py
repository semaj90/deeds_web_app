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
    nested_autoencoder_loss,
)
from python.atlas_graph_runtime.eg2_mrl_latent_sparse_mlp_bridge_v1 import (
    score_bm25_csr_torch_v1,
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
    id_to_idx = {str(nid): i for i, nid in enumerate(node_ids)}
    rel_vocab: dict[str, int] = {}
    out_adj: list[list[tuple[int, int]]] = [[] for _ in range(n)]
    in_adj: list[list[tuple[int, int]]] = [[] for _ in range(n)]

    for u_id, v_id, rel_type in typed_edges:
        ui = id_to_idx.get(str(u_id))
        vi = id_to_idx.get(str(v_id))
        if ui is None or vi is None:
            continue
        r_name = str(rel_type or "related_to")
        r_code = rel_vocab.setdefault(r_name, len(rel_vocab))
        out_adj[ui].append((vi, r_code))
        in_adj[vi].append((ui, r_code))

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

    return {
        "schema": "atlas.typed-csr-csc.v1",
        "numNodes": n,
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
    return torch.sparse_csr_tensor(
        torch.tensor(crow, dtype=torch.int64, device=device),
        torch.tensor(cols, dtype=torch.int64, device=device),
        torch.tensor(vals, dtype=torch.float32, device=device),
        size=(n_nodes, n_nodes),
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


def train_nested_ae_latents_v3(
    vectors_768_train: np.ndarray,
    vectors_768_eval: np.ndarray,
    *,
    device: str = "cpu",
    epochs: int = 45,
    lr: float = 2e-3,
    save_path: Path | None = None,
) -> dict[str, Any]:
    """Trains NestedSemanticAutoencoder (768->512->256->128->prefix64) and evaluates held-out latents."""
    dev = torch.device(device)
    cfg = NestedAutoencoderConfig()
    model = NestedSemanticAutoencoder(cfg).to(dev)
    opt = torch.optim.AdamW(model.parameters(), lr=lr, weight_decay=1e-4)

    x_tr = torch.from_numpy(np.asarray(vectors_768_train, dtype=np.float32)).to(dev)
    x_ev = torch.from_numpy(np.asarray(vectors_768_eval, dtype=np.float32)).to(dev)
    losses: list[float] = []

    for _ in range(epochs):
        model.train()
        opt.zero_grad(set_to_none=True)
        outs = model(x_tr)
        loss, _ = nested_autoencoder_loss(outs, cfg)
        loss.backward()
        torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
        opt.step()
        losses.append(float(loss.detach().item()))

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
