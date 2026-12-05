#!/usr/bin/env python3
"""
Stage 4 End-to-End Numerical Closure (v1, Read-Only / PROPOSAL_ONLY).

Joins:
  - PG18 `semantic_768_eg2_trt_rtx_v1` dense embeddings (keyed by canonical `source_id`)
  - `:8098` `cugraph.pagerank` Forward PageRank + Reversed CheiRank (`.tmp/atlas/neo4j-8098-pagerank-cheirank-v1.json`)
  - AVX2 E2E retrieval candidates (`.tmp/atlas/avx2-agentic-dense-retrieval-e2e-v1.json`)
into a contiguous PyTorch feature tensor `[semantic_768 || pagerank || cheirank]`,
computes `torch.svd_lowrank` (Randomized SVD, `niter=2`) + 20x20 SOM grid coords,
packs via `:8095/step1/pack-pfb1` (`PFB1`), and writes `.tmp/atlas/stage4-pagerank-cheirank-svd-e2e-v1.json`.
"""
from __future__ import annotations

import argparse
import json
import os
import urllib.request
from pathlib import Path
from typing import Any

import numpy as np
import psycopg

ROOT = Path(__file__).resolve().parents[2]
AVX2_PATH = ROOT / ".tmp" / "atlas" / "avx2-agentic-dense-retrieval-e2e-v1.json"
GRAPH_PATH = ROOT / ".tmp" / "atlas" / "neo4j-8098-pagerank-cheirank-v1.json"
OUT_PATH = ROOT / ".tmp" / "atlas" / "stage4-pagerank-cheirank-svd-e2e-v1.json"
DATABASE_URL = os.getenv("ATLAS_DATABASE_URL", "postgresql://legal_admin:123456@127.0.0.1:5434/legal_ai_db")
NLP_URL = os.getenv("NLP_SIDECAR_URL", "http://127.0.0.1:8095").rstrip("/")


def parse_vec(text: str) -> list[float]:
    return [float(x) for x in text.strip().lstrip("[").rstrip("]").split(",")]


def post_json(url: str, body: dict[str, Any]) -> dict[str, Any]:
    req = urllib.request.Request(
        url,
        data=json.dumps(body).encode("utf-8"),
        headers={"content-type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=15) as resp:
        return json.loads(resp.read().decode("utf-8"))


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--rank", type=int, default=8)
    args = parser.parse_args()

    avx2 = json.loads(AVX2_PATH.read_text(encoding="utf-8"))
    graph = json.loads(GRAPH_PATH.read_text(encoding="utf-8"))

    candidates = avx2.get("rankedCandidates", [])
    if not candidates:
        raise SystemExit("NO_AVX2_CANDIDATES")

    pr_map = {r["nodeKey"].split("::")[0]: float(r["score"]) for r in graph.get("pagerank", {}).get("top10", [])}
    cr_map = {r["nodeKey"].split("::")[0]: float(r["score"]) for r in graph.get("cheirank", {}).get("top10", [])}

    source_ids = [c["sourceId"] for c in candidates]
    vec_by_id: dict[str, list[float]] = {}
    with psycopg.connect(DATABASE_URL) as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT source_id::text, embedding::text
                FROM public.codebase_chunk_eg2_embeddings
                WHERE representation_id = 'semantic_768_eg2_trt_rtx_v1'
                  AND source_id::text = ANY(%s)
                """,
                (source_ids,),
            )
            for sid, vtext in cur.fetchall():
                vec_by_id[str(sid)] = parse_vec(str(vtext))

    rows_mat: list[list[float]] = []
    meta_rows: list[dict[str, Any]] = []
    for c in candidates:
        sid = c["sourceId"]
        vec = vec_by_id.get(sid)
        if vec is None:
            continue
        rel = c["relativePath"]
        pr = pr_map.get(rel)
        cr = cr_map.get(rel)
        m_pr = 1 if pr is not None else 0
        m_cr = 1 if cr is not None else 0
        rows_mat.append(vec + [pr if pr is not None else 0.0, cr if cr is not None else 0.0])
        meta_rows.append(
            {
                "sourceId": sid,
                "relativePath": rel,
                "domain": c["domain"],
                "nativeCosine": c["nativeCosine"],
                "pagerank": pr,
                "cheirank": cr,
                "availabilityMask": {"m_eg2": 1, "m_pagerank": m_pr, "m_cheirank": m_cr},
            }
        )

    mat_np = np.asarray(rows_mat, dtype=np.float32)
    svd_backend = "numpy.linalg.svd"
    q_rank = min(max(1, args.rank), mat_np.shape[0], mat_np.shape[1])
    l2_norms: list[float] = []
    softmax_probs: list[float] = []
    try:
        import torch
        import torch.nn.functional as F

        tensor = torch.from_numpy(mat_np)
        u, s, v = torch.svd_lowrank(tensor, q=q_rank, niter=2)
        proj_t = u * s
        proj_l2 = F.normalize(proj_t, p=2, dim=-1)
        l2_norms = [round(float(x), 6) for x in torch.linalg.vector_norm(proj_l2, dim=-1).tolist()]
        # Uncalibrated softmax over 1st singular projection (probability simplex, sum=1; not confidence)
        softmax_probs = [round(float(x), 6) for x in F.softmax(proj_t[:, 0], dim=0).tolist()]
        proj = proj_l2.numpy()
        singular_values = [round(float(x), 6) for x in s.tolist()]
        svd_backend = f"torch.svd_lowrank(torch=={torch.__version__},rank={q_rank})"
    except ImportError:
        u, s, _vt = np.linalg.svd(mat_np, full_matrices=False)
        proj_raw = u[:, :q_rank] * s[:q_rank]
        norms = np.linalg.norm(proj_raw, axis=-1, keepdims=True)
        norms = np.where(norms > 0, norms, 1.0)
        proj = proj_raw / norms
        l2_norms = [round(float(x), 6) for x in np.linalg.norm(proj, axis=-1).tolist()]
        exp_x = np.exp(proj_raw[:, 0] - np.max(proj_raw[:, 0]))
        softmax_probs = [round(float(x), 6) for x in (exp_x / exp_x.sum()).tolist()]
        singular_values = [round(float(x), 6) for x in s[:q_rank].tolist()]

    # Project first 2 latent dims onto 20x20 SOM grid (0..19, 0..19)
    p0 = proj[:, 0]
    p1 = proj[:, 1] if proj.shape[1] > 1 else np.zeros_like(p0)
    def to_grid(arr: np.ndarray) -> list[int]:
        lo, hi = float(arr.min()), float(arr.max())
        span = hi - lo if hi > lo else 1.0
        return [int(max(0, min(19, round(((float(x) - lo) / span) * 19)))) for x in arr]

    gx = to_grid(p0)
    gy = to_grid(p1)
    for i, m in enumerate(meta_rows):
        m["somBmu"] = {"x": gx[i], "y": gy[i], "cellId": gy[i] * 20 + gx[i]}
        m["svdLatentL2Norm"] = l2_norms[i]
        m["softmaxSimplexUncalibrated"] = softmax_probs[i]
        m["svdLatentTopK"] = [round(float(v), 6) for v in proj[i, : min(q_rank, proj.shape[1])]]

    pfb_res = post_json(
        f"{NLP_URL}/step1/pack-pfb1",
        {
            "workspace_revision": "stage4-pagerank-cheirank-svd-v1",
            "feature_map_revision": 1,
            "items": [
                {
                    "source_ref": m["relativePath"],
                    "symbol_name": Path(m["relativePath"]).name,
                    "domain_id": f"ATLASDOM:{m['domain']}",
                    "score": max(0.0, min(1.0, float(m["nativeCosine"]))),
                    "active": True,
                }
                for m in meta_rows
            ],
        },
    )

    report = {
        "schema": "atlas.stage4-pagerank-cheirank-svd-e2e.v1",
        "canonicalAuthority": False,
        "writesPerformed": False,
        "authority": "PROPOSAL_ONLY",
        "tensorShape": list(mat_np.shape),
        "svdBackend": svd_backend,
        "singularValuesTopK": singular_values,
        "pfb1Schema": pfb_res.get("schema"),
        "pfb1RowCount": pfb_res.get("rowCount", len(meta_rows)),
        "candidates": meta_rows,
    }
    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUT_PATH.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(
        json.dumps(
            {
                "schema": report["schema"],
                "tensorShape": report["tensorShape"],
                "svdBackend": report["svdBackend"],
                "singularValuesTopK": report["singularValuesTopK"],
                "pfb1RowCount": report["pfb1RowCount"],
                "outPath": str(OUT_PATH.relative_to(ROOT)),
            },
            indent=2,
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
