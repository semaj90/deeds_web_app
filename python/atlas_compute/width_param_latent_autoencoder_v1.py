"""Width-parameterized latent autoencoder CHALLENGER (not canonical).

The canonical NestedSemanticAutoencoder (latent_autoencoder.py, 768->512->256->128) is unchanged.
This module trains on an MRL prefix of EG2 768 stored as symmetric int8, for chunks that only need
routing-grade width. Measured (20k stored EG2 vectors, tie-aware recall@10 vs 768): int8 costs <=1.5
points; truncation costs ~10 (512), ~23 (256), ~42 (128). Diagnostic only; reference was halfvec.

canonicalAuthority is always False. Input must come from a qualified FP32 reference (see
scripts/atlas/lib/eg2-fp32-reference-contract-v1.mjs); this module never reads the database.
"""
from __future__ import annotations

from dataclasses import dataclass
from hashlib import sha256

import numpy as np
import torch
from torch import nn
import torch.nn.functional as F

SUPPORTED_WIDTHS = (512, 256, 128)
CANONICAL_INPUT_DIM = 768


def mrl_prefix(vectors_768: np.ndarray, width: int) -> np.ndarray:
    """normalize(v[:, :width]); rejects zero-norm prefixes like the MRL fanout evaluator."""
    if width not in SUPPORTED_WIDTHS:
        raise ValueError(f"UNSUPPORTED_MRL_WIDTH:{width}")
    v = np.asarray(vectors_768, dtype=np.float32)
    if v.ndim != 2 or v.shape[1] != CANONICAL_INPUT_DIM or not np.isfinite(v).all():
        raise ValueError("INPUT_MUST_BE_FINITE_N_X_768")
    prefix = v[:, :width]
    norms = np.linalg.norm(prefix, axis=1, keepdims=True)
    if bool((norms <= 1e-12).any()):
        raise ValueError(f"MRL_{width}_PREFIX_HAS_ZERO_NORM")
    return (prefix / norms).astype(np.float32)


def quantize_int8(vectors: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Per-vector symmetric int8: codes in [-127, 127], scale = max|v| / 127."""
    v = np.asarray(vectors, dtype=np.float32)
    scales = np.maximum(np.abs(v).max(axis=1, keepdims=True), 1e-12) / 127.0
    codes = np.clip(np.rint(v / scales), -127, 127).astype(np.int8)
    return codes, scales.astype(np.float32)


def dequantize_int8(codes: np.ndarray, scales: np.ndarray) -> np.ndarray:
    out = codes.astype(np.float32) * scales.astype(np.float32)
    norms = np.maximum(np.linalg.norm(out, axis=1, keepdims=True), 1e-12)
    return (out / norms).astype(np.float32)


def quantized_matrix_checksum(codes: np.ndarray, scales: np.ndarray) -> str:
    h = sha256()
    h.update(np.ascontiguousarray(codes, dtype=np.int8).tobytes())
    h.update(np.ascontiguousarray(scales, dtype="<f4").tobytes())
    return h.hexdigest()


@dataclass(frozen=True)
class WidthParamConfig:
    input_width: int = 512
    latent128_dim: int = 128
    latent64_dim: int = 64

    def __post_init__(self) -> None:
        if self.input_width not in SUPPORTED_WIDTHS:
            raise ValueError(f"UNSUPPORTED_MRL_WIDTH:{self.input_width}")
        if self.latent128_dim > self.input_width:
            raise ValueError("BOTTLENECK_EXCEEDS_INPUT_WIDTH")
        if self.latent64_dim > self.latent128_dim:
            raise ValueError("latent64 must be <= latent128")

    @property
    def architecture_revision(self) -> str:
        return f"atlas.latent-ae.mrl{self.input_width}-int8-challenger.v1"


class WidthParamAutoencoder(nn.Module):
    """input_width -> hidden -> latent128 (learned bottleneck); latent64 = normalized prefix."""

    canonical_authority = False

    def __init__(self, config: WidthParamConfig | None = None) -> None:
        super().__init__()
        self.config = config or WidthParamConfig()
        w, z = self.config.input_width, self.config.latent128_dim
        hidden = max(z, w // 2)
        self.encoder = nn.Sequential(nn.Linear(w, hidden), nn.GELU(), nn.Linear(hidden, z), nn.LayerNorm(z))
        self.decoder = nn.Sequential(nn.Linear(z, hidden), nn.GELU(), nn.Linear(hidden, w))

    def encode(self, x: torch.Tensor) -> tuple[torch.Tensor, torch.Tensor]:
        if x.ndim != 2 or x.shape[1] != self.config.input_width:
            raise ValueError("INPUT_WIDTH_MISMATCH")
        z128 = F.normalize(self.encoder(x), p=2, dim=-1)
        z64 = F.normalize(z128[:, : self.config.latent64_dim], p=2, dim=-1)
        return z128, z64

    def forward(self, x: torch.Tensor) -> dict[str, torch.Tensor]:
        z128, z64 = self.encode(x)
        return {"latent_128": z128, "latent_64": z64, "reconstruction": F.normalize(self.decoder(z128), p=2, dim=-1)}


def reconstruction_loss(x: torch.Tensor, out: dict[str, torch.Tensor]) -> torch.Tensor:
    """1 - cosine(reconstruction, input), the same geometry the retrieval lane scores in."""
    return (1.0 - F.cosine_similarity(out["reconstruction"], x, dim=-1)).mean()


def train_width_param(codes: np.ndarray, scales: np.ndarray, config: WidthParamConfig, *,
                      epochs: int = 5, batch_size: int = 256, lr: float = 1e-3, seed: int = 0xA71A5) -> dict:
    """CPU-only fit on int8-dequantized prefixes. Returns metrics, never writes anything."""
    if codes.shape[1] != config.input_width:
        raise ValueError("CODES_WIDTH_MISMATCH")
    torch.manual_seed(seed)
    x = torch.from_numpy(dequantize_int8(codes, scales))
    model = WidthParamAutoencoder(config)
    opt = torch.optim.AdamW(model.parameters(), lr=lr)
    first = last = None
    for _ in range(epochs):
        perm = torch.randperm(x.shape[0])
        for i in range(0, x.shape[0], batch_size):
            batch = x[perm[i:i + batch_size]]
            loss = reconstruction_loss(batch, model(batch))
            opt.zero_grad()
            loss.backward()
            opt.step()
            first = float(loss.detach()) if first is None else first
            last = float(loss.detach())
    return {
        "architectureRevision": config.architecture_revision,
        "inputWidth": config.input_width,
        "inputChecksum": quantized_matrix_checksum(codes, scales),
        "firstLoss": first,
        "lastLoss": last,
        "canonicalAuthority": False,
        "writesPerformed": False,
    }
