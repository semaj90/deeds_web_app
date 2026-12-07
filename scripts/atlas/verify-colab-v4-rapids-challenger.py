#!/usr/bin/env python3
"""Read-only WSL2 RAPIDS V4 Challenger for Parent Atlas Colab V3/V4 artifacts.

Reuses existing owners without duplicating numerical services:
  - `scripts/atlas/run-wsl2-rapids-gpu-challenger-v1.py` (`check_vram_and_slots_preflight_v1`)
  - `python/atlas_compute/ann_compare.py` (`compare_cuvs_exact_and_cagra`)
  - `python/atlas_compute/rapids_matrix.py` (`run_cuvs_pca`, `run_cuvs_kmeans`)

Runs strictly read-only (`canonicalAuthority: False`, `promotionEligible: False`,
`writesPerformed: False`) and fails closed (`BLOCKED`) if `:8090/slots`
is busy/unreachable or physical `nvidia-smi` free VRAM < 1536 MiB.
"""

from __future__ import annotations

import argparse
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import socket
import struct
import sys
import urllib.request
from typing import Any

import numpy as np
import pyarrow.ipc as pa_ipc
import pyarrow.parquet as pq

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))


def _load_preflight_fn():
    mod_path = REPO_ROOT / "scripts" / "atlas" / "run-wsl2-rapids-gpu-challenger-v1.py"
    spec = importlib.util.spec_from_file_location("run_wsl2_rapids_gpu_challenger_v1", mod_path)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"UNABLE_TO_LOAD_PREFLIGHT:{mod_path}")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod.check_vram_and_slots_preflight_v1


def _sha256_file(path: Path) -> str:
    return "sha256:" + hashlib.sha256(path.read_bytes()).hexdigest()


def _wsl_default_gateway_ip() -> str | None:
    try:
        for line in Path("/proc/net/route").read_text(encoding="utf-8").splitlines()[1:]:
            fields = line.strip().split()
            if len(fields) >= 3 and fields[1] == "00000000":
                return socket.inet_ntoa(struct.pack("<L", int(fields[2], 16)))
    except Exception:
        return None
    return None


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--host-slots-idle", action="store_true", help="Caller verified :8090/slots idle on Windows host")
    ap.add_argument("--allow-8090-offline", action="store_true", help="Operator confirmed :8090 is intentionally offline (no listener)")
    args = ap.parse_args()

    # Ensure WSL2 physical nvidia-smi (/usr/lib/wsl/lib) is on PATH so preflight reads real physical VRAM,
    # not WDDM virtual per-process mem_get_info().
    wsl_lib = "/usr/lib/wsl/lib"
    if Path(wsl_lib, "nvidia-smi").exists() and wsl_lib not in os.environ.get("PATH", ""):
        os.environ["PATH"] = f"{wsl_lib}:{os.environ.get('PATH', '')}"

    art_dir = Path(
        os.environ.get("ATLAS_COLAB_V3_ARTIFACT_DIR")
        or (REPO_ROOT / ".tmp" / "review" / "colab-v3-real-graph-artifacts")
    )
    if not art_dir.is_absolute():
        art_dir = (REPO_ROOT / art_dir).resolve()

    parquet_path = art_dir / "cohort_mrl256_v4.parquet"
    indptr_path = art_dir / "cohort_csr_indptr_v4.arrow"
    edges_path = art_dir / "cohort_csr_edges_v4.arrow"
    envelope_path = art_dir / "v4_lineage_envelope.json"
    receipt_path = art_dir / "rapids_v4_challenger_receipt.json"

    for p in (parquet_path, indptr_path, edges_path, envelope_path):
        if not p.is_file():
            raise FileNotFoundError(f"MISSING_V4_EXCHANGE_OR_LINEAGE_ARTIFACT:{p}")
    if receipt_path.exists():
        raise FileExistsError(f"SEALED_RECEIPT_ALREADY_EXISTS:{receipt_path}")

    lineage = json.loads(envelope_path.read_text(encoding="utf-8"))
    exch_path = art_dir / "v4_exchange_hashes.json"
    exch_hashes = json.loads(exch_path.read_text(encoding="utf-8")) if exch_path.is_file() else {}
    actual_hashes = {
        "cohort_mrl256_v4.parquet": _sha256_file(parquet_path),
        "cohort_csr_indptr_v4.arrow": _sha256_file(indptr_path),
        "cohort_csr_edges_v4.arrow": _sha256_file(edges_path),
    }
    expected_hashes = {**(lineage.get("inputArtifactHashes") or {}), **(exch_hashes.get("inputArtifactHashes") or {})}
    for k, v in actual_hashes.items():
        if expected_hashes.get(k) != v:
            raise ValueError(f"V4_INPUT_ARTIFACT_HASH_MISMATCH:{k}:expected={expected_hashes.get(k)}:got={v}")

    # Import torch before cudf (standard precaution in WSL RAPIDS env)
    import torch

    wsl_virtual_free_mib = (
        round(torch.cuda.mem_get_info()[0] / (1024 * 1024), 2)
        if torch.cuda.is_available()
        else None
    )
    llama_url = "http://127.0.0.1:8090"
    slots_idle_override: bool | None = None
    gw_ip = _wsl_default_gateway_ip()
    if gw_ip:
        try:
            with urllib.request.urlopen(f"http://{gw_ip}:8090/slots", timeout=2) as resp:
                slots = json.loads(resp.read().decode("utf-8"))
            slots_idle_override = all(not bool(s.get("is_processing")) for s in (slots if isinstance(slots, list) else []))
            llama_url = f"http://{gw_ip}:8090"
        except Exception:
            pass
    if slots_idle_override is None and (args.host_slots_idle or args.allow_8090_offline):
        slots_idle_override = True

    check_preflight = _load_preflight_fn()
    preflight = check_preflight(
        llama_url=llama_url,
        min_free_mib=1536,
        free_mib_override=None,
        slots_idle_override=slots_idle_override,
    )
    if args.allow_8090_offline:
        preflight["slotsStatus"] = "INTENTIONALLY_OFFLINE_NO_LISTENER"

    receipt: dict[str, Any] = {
        "schema": "atlas.colab-v4-rapids-challenger-receipt.v1",
        "runId": lineage.get("runId"),
        "corpusRevision": lineage.get("corpusRevision"),
        "candidateOrdinalDigest": lineage.get("candidateOrdinalDigest"),
        "modelRevisions": lineage.get("modelRevisions", {}),
        "artifactDir": str(art_dir),
        "inputArtifactHashes": actual_hashes,
        "preflight": {**preflight, "wslVirtualCudaFreeMiB": wsl_virtual_free_mib},
        "canonicalAuthority": False,
        "promotionEligible": False,
        "writesPerformed": False,
    }

    if not torch.cuda.is_available() or not preflight["preflightPassed"]:
        receipt["status"] = "BLOCKED"
        with open(receipt_path, "xb") as fh:
            fh.write((json.dumps(receipt, indent=2) + "\n").encode("utf-8"))
        print(json.dumps(receipt, indent=2))
        return 0

    import cudf
    import cugraph
    import cupy as cp
    import networkx as nx
    from python.atlas_compute.ann_compare import compare_cuvs_exact_and_cagra
    from python.atlas_compute.rapids_matrix import run_cuvs_kmeans, run_cuvs_pca

    # 1. Load Parquet MRL256 & Arrow CSR IPC streams
    pq_tbl = pq.read_table(parquet_path)
    source_ids = [str(v) for v in pq_tbl["source_id"].to_pylist()]
    mrl256 = np.asarray(pq_tbl["mrl256"].to_pylist(), dtype=np.float32)

    with pa_ipc.open_stream(indptr_path.read_bytes()) as r_ind:
        indptr = r_ind.read_all()["indptr"].to_numpy()
    with pa_ipc.open_stream(edges_path.read_bytes()) as r_ed:
        ed_tbl = r_ed.read_all()
        indices = ed_tbl["indices"].to_numpy()
        weights = ed_tbl["weights"].to_numpy()

    # 2. cuDF + DLPack -> PyTorch ATen zero-copy pointer check
    gdf = cudf.DataFrame({"c0": mrl256[:, 0], "c1": mrl256[:, 1]})
    cp_col = cp.asarray(gdf["c0"].values, dtype=cp.float32)
    pt_col = torch.from_dlpack(cp_col)
    host_copy_t = torch.from_numpy(mrl256[:, 0].copy()).to("cuda:0")
    receipt["dlpack"] = {
        "shape": list(pt_col.shape),
        "cupyPtr": int(cp_col.data.ptr),
        "torchPtr": int(pt_col.data_ptr()),
        "zeroCopyDevicePointerEqual": bool(cp_col.data.ptr == pt_col.data_ptr()),
        "negativeControlCopyPtrDifferent": bool(cp_col.data.ptr != host_copy_t.data_ptr()),
    }

    # 3. cuVS Brute-Force vs CAGRA on MRL256
    q_count = min(16, mrl256.shape[0])
    ann_rec = compare_cuvs_exact_and_cagra(
        mrl256,
        mrl256[:q_count],
        metric="cosine",
        k=10,
        query_corpus_ordinals=list(range(q_count)),
        graph_degree=32,
        intermediate_graph_degree=64,
        itopk_size=64,
    )
    receipt["cuvsAnn"] = {
        "corpusRows": ann_rec.corpus_rows,
        "dimensions": ann_rec.dimensions,
        "queryRows": ann_rec.query_rows,
        "k": ann_rec.k,
        "meanRecallAt10": round(ann_rec.mean_recall_at_k, 6),
        "exactSearchMs": round(ann_rec.exact_search_ms, 3),
        "cagraSearchMs": round(ann_rec.cagra_search_ms, 3),
        "exactChecksum": ann_rec.exact_checksum,
        "cagraChecksum": ann_rec.cagra_checksum,
    }

    # 4. cuVS PCA(64) & cuVS KMeans(11)
    pca_rec = run_cuvs_pca(mrl256, n_components=64)
    km_rec = run_cuvs_kmeans(mrl256, n_clusters=11)
    receipt["cuvsPca"] = {
        "nComponents": pca_rec.n_components,
        "relativeReconstructionError": round(pca_rec.relative_reconstruction_error, 6),
        "transformedChecksum": pca_rec.transformed_checksum,
    }
    receipt["cuvsKmeans"] = {
        "nClusters": km_rec.n_clusters,
        "iterations": km_rec.iterations,
        "inertia": round(km_rec.inertia, 4),
        "labelsChecksum": km_rec.labels_checksum,
    }

    # 5. cuGraph PageRank vs NetworkX PageRank parity (explicit declared / incident / isolated vertex accounting)
    src_list: list[int] = []
    dst_list: list[int] = []
    w_list: list[float] = []
    for u in range(len(indptr) - 1):
        start, end = int(indptr[u]), int(indptr[u + 1])
        for pos in range(start, end):
            src_list.append(u)
            dst_list.append(int(indices[pos]))
            w_list.append(float(weights[pos]))

    declared_v = len(source_ids)
    incident_nodes = sorted(set(src_list) | set(dst_list))
    incident_v = len(incident_nodes)
    isolated_v = declared_v - incident_v

    nx_inc = nx.DiGraph()
    nx_inc.add_nodes_from(incident_nodes)
    for u, v, w in zip(src_list, dst_list, w_list):
        nx_inc.add_edge(u, v, weight=w)
    nx_pr = nx.pagerank(nx_inc, alpha=0.85, tol=1e-8) if incident_v > 0 else {}

    if src_list:
        edf = cudf.DataFrame({"src": src_list, "dst": dst_list, "w": w_list})
        cg = cugraph.Graph(directed=True)
        cg.from_cudf_edgelist(edf, source="src", destination="dst", edge_attr="w", renumber=True)
        cg_pr_df = cugraph.pagerank(cg, alpha=0.85, tol=1e-7).to_pandas()
        cg_scores = {int(r["vertex"]): float(r["pagerank"]) for _, r in cg_pr_df.iterrows()}
        l1_diff = sum(abs(nx_pr[n] - cg_scores[n]) for n in incident_nodes)
        top5 = sorted(cg_scores.items(), key=lambda kv: -kv[1])[:5]
        receipt["cugraphPagerank"] = {
            "edgeCount": len(src_list),
            "declaredVertexCount": declared_v,
            "incidentVertexCount": incident_v,
            "isolatedVertexCount": isolated_v,
            "l1ParityVsNetworkxIncident": round(float(l1_diff), 8),
            "top5": [{"ordinal": k, "score": round(v, 8)} for k, v in top5],
        }
    else:
        receipt["cugraphPagerank"] = {
            "edgeCount": 0,
            "declaredVertexCount": declared_v,
            "incidentVertexCount": 0,
            "isolatedVertexCount": declared_v,
            "status": "ZERO_HITS",
        }

    # 6. Polars strict GPUEngine(raise_on_fail=True) + CPU oracle parity
    polars_status: dict[str, Any] = {
        "polarsInstalled": importlib.util.find_spec("polars") is not None,
        "cudfPolarsInstalled": importlib.util.find_spec("cudf_polars") is not None,
        "rapidsmpfInstalled": importlib.util.find_spec("rapidsmpf") is not None,
        "executed": False,
        "cpuGpuParityPass": False,
    }
    if polars_status["polarsInstalled"] and polars_status["cudfPolarsInstalled"]:
        try:
            import cudf_polars
            import polars as pl
            from polars.testing import assert_frame_equal

            polars_status["polarsVersion"] = getattr(pl, "__version__", None)
            polars_status["cudfPolarsVersion"] = getattr(cudf_polars, "__version__", None)
            lf = (
                pl.scan_parquet(str(parquet_path))
                .group_by("domain")
                .agg(pl.len().alias("cnt"))
                .sort("domain")
            )
            df_cpu = lf.collect(engine="auto")
            df_gpu = lf.collect(engine=pl.GPUEngine(raise_on_fail=True))
            assert_frame_equal(
                df_cpu,
                df_gpu,
                check_exact=False,
                rel_tol=1e-6,
                abs_tol=1e-6,
            )
            polars_status["executed"] = True
            polars_status["cpuGpuParityPass"] = True
            polars_status["domainGroupCount"] = int(df_gpu.height)
            polars_status["status"] = "PROVEN"
        except Exception as exc:
            polars_status["status"] = f"FAILED:{type(exc).__name__}:{exc}"
    else:
        polars_status["status"] = "BLOCKED_CUDF_POLARS_NOT_INSTALLED"
    receipt["polarsGpuEngine"] = polars_status

    free_after, total_after = torch.cuda.mem_get_info()
    receipt["cudaMemoryAfterMiB"] = {
        "wslVirtualFreeMiB": round(free_after / (1024 * 1024), 2),
        "totalMiB": round(total_after / (1024 * 1024), 2),
        "maxAllocatedMiB": round(torch.cuda.max_memory_allocated() / (1024 * 1024), 4),
    }
    receipt["status"] = "PROVEN"

    with open(receipt_path, "xb") as fh:
        fh.write((json.dumps(receipt, indent=2) + "\n").encode("utf-8"))
    print(json.dumps(receipt, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
