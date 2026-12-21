#!/usr/bin/env python3
"""De-skewed symbol-OBO crosswalk -> NES LUT bin counter, PCA/SVD, K/E-means, kNN top-K,
bipolar ±1 polynomial basis features, PFB1 nibbles, THV1 4x4x6 remap, and next-steps helper.

Strictly read-only / CPU-only / PROPOSAL_ONLY (zero DB writes, zero model training,
zero GPU VRAM allocation). Reuses existing Parent Atlas owners.
"""
from __future__ import annotations

import hashlib
import json
import subprocess
import sys
from collections import Counter
from pathlib import Path
from typing import Any

import numpy as np
import polars as pl

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))

from atlas_compute.unsupervised_topology_tang_pipeline_v1 import fit_kmeans_and_emeans_v1  # noqa: E402
from atlas_graph_runtime.packed_feature_block_v1 import encode_packed_feature_block_v1  # noqa: E402

IN_PARQUET = ROOT / ".tmp" / "atlas" / "wave16-symbol-obo-crosswalk-v1" / "symbol-domain-crosswalk-full.zstd.parquet"
IN_REPORT = ROOT / ".tmp" / "atlas" / "wave16-symbol-obo-crosswalk-v1" / "report-full.json"
PR_REPORT = ROOT / ".tmp" / "atlas" / "wave16-neo4j-cheirank-polars-pfb1-v1" / "report.json"
OUT_DIR = ROOT / ".tmp" / "atlas" / "wave16-crosswalk-summary-4x4x6-v1"

# NES LUT 1..10 domain bin mapping (0x00 reserved for unknown/unmatched fail-closed)
NES_LUT_BIN_MAP: dict[str, int] = {
    "ATLASDOM:frontend": 1,
    "ATLASDOM:api": 2,
    "ATLASDOM:database": 3,
    "ATLASTECH:pgvector": 3,
    "ATLASDOM:retrieval": 4,
    "ATLASTECH:qdrant": 4,
    "ATLASDOM:graph": 5,
    "ATLASTECH:graphify": 5,
    "ATLASALG:pagerank": 5,
    "ATLASDOM:cache": 6,
    "ATLASTECH:valkey": 6,
    "ATLASDOM:gpu": 7,
    "ATLASDOM:test": 8,
    "ATLASTECH:mcp": 9,
    "ATLASDOM:auth": 10,
    "ATLASDOM:compiler": 10,
    "ATLASDOM:devops": 10,
}


def sha_bytes(b: bytes) -> str:
    return "sha256:" + hashlib.sha256(b).hexdigest()


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    df = pl.read_parquet(IN_PARQUET)
    cw_rep = json.loads(IN_REPORT.read_text(encoding="utf-8"))
    pr_rep = json.loads(PR_REPORT.read_text(encoding="utf-8")) if PR_REPORT.exists() else {}

    # 1. NES LUT bin counter (0 = unknown/unmapped, 1..10 = domain bins)
    bins = [NES_LUT_BIN_MAP.get(c, 0) for c in df["primary_domain_concept"].to_list()]
    bin_counts = Counter(bins)
    nes_lut_histogram = {f"bin_{b:02d}": int(bin_counts.get(b, 0)) for b in range(11)}

    # 2. Build top-16 semantic concept feature matrix [16 x 6]:
    #    [log_symbols, log_files, versioned_frac, fn_frac, iface_frac, multi_concept_frac]
    grp = (
        df.group_by("primary_domain_concept")
        .agg([
            pl.len().alias("symbols"),
            pl.col("source_ref").n_unique().alias("files"),
            pl.col("has_version").mean().alias("versioned_frac"),
            (pl.col("symbol_kind") == "function").mean().alias("fn_frac"),
            (pl.col("symbol_kind") == "interface").mean().alias("iface_frac"),
            (pl.col("domain_concept_count") > 1).mean().alias("multi_frac"),
        ])
        .sort("symbols", descending=True)
        .head(16)
    )
    concepts = grp["primary_domain_concept"].to_list()
    raw_mat = np.column_stack([
        np.log1p(grp["symbols"].to_numpy().astype(np.float64)),
        np.log1p(grp["files"].to_numpy().astype(np.float64)),
        grp["versioned_frac"].to_numpy().astype(np.float64),
        grp["fn_frac"].to_numpy().astype(np.float64),
        grp["iface_frac"].to_numpy().astype(np.float64),
        grp["multi_frac"].to_numpy().astype(np.float64),
    ])
    # Normalize columns to [0, 1] for stable SVD, bipolar ±1, and PFB1 nibble packing
    cmin = raw_mat.min(axis=0)
    cspan = np.where((raw_mat.max(axis=0) - cmin) > 1e-12, raw_mat.max(axis=0) - cmin, 1.0)
    norm_01 = np.clip((raw_mat - cmin[None, :]) / cspan[None, :], 0.0, 1.0)

    # 3. Bipolar (+1 / -1) + degree-2 polynomial basis summary (untrained feature descriptor)
    centered = norm_01 - norm_01.mean(axis=0, keepdims=True)
    bipolar_pm1 = np.where(centered >= 0.0, 1.0, -1.0)
    # Upper-triangular pairwise products + squares -> 6 + 15 = 21 degree-2 terms
    poly_terms = [norm_01 ** 2]
    for i in range(norm_01.shape[1]):
        for j in range(i + 1, norm_01.shape[1]):
            poly_terms.append((norm_01[:, i] * norm_01[:, j])[:, None])
    poly_deg2 = np.hstack(poly_terms)

    # 4. PCA / SVD spectral energy over centered matrix
    _, svals, vt = np.linalg.svd(centered, full_matrices=False)
    var = svals ** 2
    var_ratio = (var / max(1e-12, float(var.sum()))).tolist()

    # 5. K-means + E-means (existing owner) + cosine kNN top-3 per concept
    k = min(4, max(2, len(concepts) // 4))
    cl = fit_kmeans_and_emeans_v1(norm_01, k=k, max_iter=25)
    norms = np.linalg.norm(norm_01, axis=1, keepdims=True)
    unit = norm_01 / np.where(norms > 1e-12, norms, 1.0)
    sim = unit @ unit.T
    np.fill_diagonal(sim, -np.inf)
    knn_topk: dict[str, list[dict[str, Any]]] = {}
    for i, cid in enumerate(concepts):
        top_idx = np.argsort(-sim[i])[:3]
        knn_topk[cid] = [{"neighbor": concepts[int(j)], "cosine": round(float(sim[i, j]), 4)} for j in top_idx]

    # 6. PFB1 nibble + LSB0 bitset packing (16 concepts x 6 features = 96 cells)
    nibbles = np.round(norm_01 * 15.0).astype(np.uint8).reshape(-1).tolist()
    bits = [1 if v > 0 else 0 for v in nibbles]
    pfb1_bytes = encode_packed_feature_block_v1(
        feature_map_rev=17,
        candidate_count=len(concepts),
        feature_count=norm_01.shape[1],
        bits=bits,
        nibbles=nibbles,
    )
    pfb1_path = OUT_DIR / "domain_crosswalk_16x6.pfb1.bin"
    pfb1_path.write_bytes(pfb1_bytes)

    # 7. THV1 4x4x6 (160 B) live N-API feature remapping (6 channels x 16 concept cells = 96 floats)
    #    Transpose norm_01 ([16, 6] -> [6, 16]) so each THV1 channel holds one feature across 16 concepts
    tile_96 = norm_01.T.reshape(-1).astype(np.float32)
    # Pad cleanly to 96 if fewer than 16 concepts matched
    if tile_96.size < 96:
        padded = np.zeros((6, 16), dtype=np.float32)
        padded[:, :norm_01.shape[0]] = norm_01.T.astype(np.float32)
        tile_96 = padded.reshape(-1)
    tile_in = OUT_DIR / "tile_96_input.f32"
    tile_in.write_bytes(tile_96.tobytes())
    thv_out = OUT_DIR / "domain_crosswalk_4x4x6.thv1.bin"
    js = (
        "const fs = require('node:fs');"
        "const addon = require('./packages/atlas-native-core/build/Release/atlas_native_core.node');"
        f"const raw = fs.readFileSync({json.dumps(str(tile_in))});"
        "const f32 = new Float32Array(raw.buffer, raw.byteOffset, 96);"
        "const wsRev = BigInt('0xe24bb97187ea6394');"
        "const srcRev = BigInt('0x3ca5d3c6d5711432');"
        "const affine = new Float32Array([1, 0, 0, 0, 1, 0]);"
        "const buf = addon.encodeTensorHandle4x4x6V1(f32, 16, 0, 0, wsRev, srcRev, affine, 1, 0);"
        "const dec = addon.decodeTensorHandle4x4x6V1(buf, wsRev);"
        "let err = 0; for (let i = 0; i < 96; i++) err = Math.max(err, Math.abs(dec[i] - f32[i]));"
        f"fs.writeFileSync({json.dumps(str(thv_out))}, buf);"
        "console.log(JSON.stringify({ totalBytes: buf.length, shapeCodeHex: '0x' + buf[57].toString(16), maxInt4QuantError: Number(err.toFixed(6)) }));"
    )
    thv_info = json.loads(subprocess.check_output(["node", "-e", js], cwd=str(ROOT), text=True).strip())

    # 8. Compact next-steps prompt helper (bounded, advisory, PROPOSAL_ONLY)
    prompt_helper = {
        "schema": "atlas.wave16-next-steps-prompt-helper.v1",
        "authority": "PROPOSAL_ONLY",
        "canonicalAuthority": False,
        "trainingAuthorized": False,
        "topConcepts": concepts[:8],
        "pagerankTop1": pr_rep.get("top5PageRank", [None])[0],
        "cheirankTop1": pr_rep.get("top5CheiRank", [None])[0],
        "recommendedNextPrompt": (
            "Review OAK-08 (4 quarantined is_a triples) and promote approved "
            "ATLASDOM/ATLASTECH labels from symbol-domain-crosswalk-full.zstd.parquet "
            "using source-file-disjoint splits before training FourHead/domain classifiers."
        ),
    }

    summary = {
        "schema": "atlas.wave16-crosswalk-summary-4x4x6.v1",
        "canonicalAuthority": False,
        "trainingAuthorized": False,
        "writes": {"postgres": 0, "neo4j": 0, "qdrant": 0, "valkey": 0},
        "crosswalkStats": {
            "totalSymbolsScanned": cw_rep.get("totalSymbolsScanned"),
            "symbolsMatchedSemanticDomain": cw_rep.get("symbolsMatchedSemanticDomain"),
            "matchMethodCounts": cw_rep.get("matchMethodCounts"),
            "classesWithGe50SymbolsAnd10Files": cw_rep.get("classesWithGe50SymbolsAnd10Files"),
            "top10Domains": cw_rep.get("semanticClassBalance", [])[:10],
        },
        "nesLutBinCounter": nes_lut_histogram,
        "svdVarianceExplained": [round(float(x), 4) for x in var_ratio],
        "bipolarPm1Shape": list(bipolar_pm1.shape),
        "polyDeg2Shape": list(poly_deg2.shape),
        "clustering": cl["receipt"],
        "knnTop3Sample": {c: knn_topk[c] for c in concepts[:5]},
        "pfb1": {
            "totalBytes": len(pfb1_bytes),
            "sha256": sha_bytes(pfb1_bytes),
            "cells": len(concepts) * norm_01.shape[1],
        },
        "thv1_4x4x6": {
            **thv_info,
            "channelOrder": ["log_symbols", "log_files", "versioned_frac", "fn_frac", "iface_frac", "multi_frac"],
            "sha256": sha_bytes(thv_out.read_bytes()),
        },
        "pagerankCheirankRef": {
            "pagerankMaxAbsDiff8095": pr_rep.get("pagerankCheirank8095Parity", {}).get("pagerankMaxAbsDiff"),
            "cheirankMaxAbsDiff8095": pr_rep.get("pagerankCheirank8095Parity", {}).get("cheirankMaxAbsDiff"),
        },
        "nextStepsPromptHelper": prompt_helper,
    }
    (OUT_DIR / "report.json").write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
