#!/usr/bin/env python3
"""Unified read-only Wave 4 / Wave 16 end-to-end verification & honest 0-100% scorecard.

Checks live services and on-disk verified receipts without mutating any datastore,
running GPU jobs, or closing OpenSpec checkboxes.
"""
from __future__ import annotations

import hashlib
import json
import urllib.request
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
OUT_PATH = ROOT / ".tmp" / "atlas" / "wave16-e2e-rank-scorecard-v1.json"


def get_json(url: str, timeout: float = 4.0) -> tuple[int, dict[str, Any]]:
    try:
        with urllib.request.urlopen(url, timeout=timeout) as r:
            return r.status, json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        return e.code, {}
    except Exception:
        return 0, {}


def sha256_file(path: Path) -> str | None:
    if not path.is_file():
        return None
    return "sha256:" + hashlib.sha256(path.read_bytes()).hexdigest()


def check_json(rel: str) -> dict[str, Any] | None:
    p = ROOT / rel
    if not p.is_file():
        return None
    return json.loads(p.read_text(encoding="utf-8"))


def main() -> None:
    s8094, h8094 = get_json("http://127.0.0.1:8094/health")
    s8100, h8100 = get_json("http://127.0.0.1:8100/health")
    s8095, h8095 = get_json("http://127.0.0.1:8095/health")
    s8122, h8122 = get_json("http://127.0.0.1:8122/health")
    s8098, h8098 = get_json("http://127.0.0.1:8098/health")

    v3_sha = sha256_file(ROOT / "docs/reports/eg2-cpu-query-compat-receipt-v3.json")
    v2_sha = sha256_file(ROOT / "docs/reports/eg2-cpu-query-compat-receipt-v2.json")
    w16_ont = check_json(".tmp/atlas/wave16-ontology-fabric-v1/report.json")
    w16_rdf = check_json(".tmp/atlas/wave16-rdf-spectral-v1/report.json")
    w16_dag = check_json(".tmp/atlas/wave16-rdf-spectral-v1/cross-runtime-and-dag-parity.json")
    w16_pfb = check_json(".tmp/atlas/wave16-neo4j-cheirank-polars-pfb1-v1/report.json")
    w16_thv = check_json(".tmp/atlas/wave16-tensor-4x4x6-v1/kv-and-4x4x6-summary.json")
    w16_grg = check_json(".tmp/atlas/wave16-neo4j-graphrag-export-v1/report.json")
    w16_tng = check_json(".tmp/review/e2e-tang-pfb1-ace-receipt-20261220.json")

    lanes = [
        {
            "id": "eg2-cpu-8094-go-8100-v3",
            "layer": "Retrieval / Receipt Pin",
            "engineeringPct": 100 if (s8094 == 200 and s8100 == 200 and h8100.get("readiness_state") == "READY_EG2") else 50,
            "admissionPct": 60,  # DEV exception approved; MRL512 projection request-time binding + full corpus pending
            "status": "CPU_PROVEN / DEV_QUALIFIED",
            "evidence": f"8094={s8094} 8100={s8100} ({h8100.get('readiness_state')}) v3={v3_sha[:18] if v3_sha else None}",
        },
        {
            "id": "ontology-fabric-obo-mentions",
            "layer": "Ontology / Linked Lists / Tuples",
            "engineeringPct": 90 if (w16_ont and w16_ont.get("sourceMentionTuples", 0) >= 390) else 40,
            "admissionPct": 20,  # OAK-08 4 blocked is_a triples + atlas_ontology_* empty
            "status": "CPU_PROVEN / PROPOSAL_ONLY",
            "evidence": f"mentions={w16_ont.get('sourceMentionTuples') if w16_ont else 0}, quarantined={w16_ont.get('quarantinedBlockedIsaTriples') if w16_ont else None}",
        },
        {
            "id": "rdf-sparql-hypergraph-laplacian",
            "layer": "Semantic Graph / L_H",
            "engineeringPct": 95 if (w16_rdf and w16_rdf.get("quarantinedSubclassLeaks") == 0) else 40,
            "admissionPct": 25,  # read-only RDFLib verified on host+:8095; no /sparql HTTP route or OWL reasoner
            "status": "CPU_PROVEN / READ_ONLY",
            "evidence": f"triples={w16_rdf.get('rdfTriples') if w16_rdf else 0}, gap={w16_rdf.get('hypergraphLaplacian', {}).get('spectralGap') if w16_rdf else None}",
        },
        {
            "id": "neo4j-graphrag-pagerank-cheirank",
            "layer": "Graph / DAG / CheiRank",
            "engineeringPct": 90 if (w16_pfb and w16_grg and w16_grg.get("sidecar8095ArrowNetworkxParity", {}).get("parityOk")) else 40,
            "admissionPct": 30,  # Neo4j DEPENDS_ON has 16 edges vs 3031 PG18
            "status": "CPU_PROVEN / 2_OF_3_DAG",
            "evidence": f"pr_diff={w16_pfb.get('pagerankCheirank8095Parity', {}).get('pagerankMaxAbsDiff') if w16_pfb else None}, dag_depth={w16_dag.get('dagVerification', {}).get('networkxAndKahn', {}).get('longestPathDepth') if w16_dag else None}",
        },
        {
            "id": "simdjson-avx512-csr-strict",
            "layer": "Native SIMD / CSR",
            "engineeringPct": 95 if (w16_grg and w16_grg.get("nativeTensorrtBridgeSimdjson", {}).get("csrNumEdges", 0) > 0) else 50,
            "admissionPct": 60,  # fastJsonToCSR fixed + 20/20 Vitest; corpus-scale NDJSON route wiring pending
            "status": "CPU_PROVEN (icelake AVX-512)",
            "evidence": f"csr_ms={w16_grg.get('nativeTensorrtBridgeSimdjson', {}).get('csrMs') if w16_grg else None}, backend={w16_grg.get('nativeTensorrtBridgeSimdjson', {}).get('simdjsonBackend') if w16_grg else None}",
        },
        {
            "id": "avx512-hamming128-pfb1-thv1-4x4x6",
            "layer": "Bit/Byte/Nibble Synthesis",
            "engineeringPct": 95 if (w16_pfb and w16_thv and w16_thv.get("staleRevisionRejected")) else 50,
            "admissionPct": 45,  # atlas_tensor_tiles/packet_binary_registry empty (0 rows)
            "status": "CPU_PROVEN (AVX-512 VPOPCNTDQ)",
            "evidence": f"hamming={w16_pfb.get('hamming128Native', {}).get('backend') if w16_pfb else None}, pfb1={w16_pfb.get('pfb1', {}).get('totalBytes') if w16_pfb else None}B, thv1={w16_thv.get('totalBytes') if w16_thv else None}B",
        },
        {
            "id": "polars-arrow-parquet-compression",
            "layer": "Columnar / Memory Compression",
            "engineeringPct": 95 if (w16_pfb and w16_grg) else 40,
            "admissionPct": 40,  # CPU Parquet staged; RTX cuDF/cuGraph gated by ~356 MiB free VRAM
            "status": "CPU_PROVEN / RTX_STAGED",
            "evidence": f"pfb_ratio={w16_pfb.get('polarsParquetCompression', {}).get('compressionRatio') if w16_pfb else None}x, graphrag_ratio={w16_grg.get('compression', {}).get('parquetCompressionRatio') if w16_grg else None}x",
        },
        {
            "id": "ewin-tang-ace-dspy-8122",
            "layer": "ACE / DSPy 3.5.0 / Recommender",
            "engineeringPct": 90 if (s8122 == 200 and w16_tng) else 50,
            "admissionPct": 25,  # B4 live PG18 manifest readback & reviewed GEPA labels pending
            "status": "CPU_PROVEN / LIVE_SHADOW",
            "evidence": f"8122={s8122} dspy={h8122.get('packageVersions', {}).get('dspy')} tokens={w16_tng.get('ornith8090', {}).get('acePacketTokenCount') if w16_tng else None}/4096",
        },
        {
            "id": "rtx-gpu-cuvs-cugraph-cutile-gemm",
            "layer": "RTX 3060 Ti SM86 Compute",
            "engineeringPct": 45 if (s8098 == 200) else 20,
            "admissionPct": 10,  # CUTLASS stub, :18094 lease expired, ~356 MiB free VRAM while :8090 loaded
            "status": "SOURCE_PRESENT / VRAM_GATED",
            "evidence": f"8098={s8098} cuda={h8098.get('cudaAvailable')} torch={h8098.get('torchAvailable')}",
        },
        {
            "id": "pg18-b1-b2-b4-canonical-admission",
            "layer": "Production Authority / Persistence",
            "engineeringPct": 60,
            "admissionPct": 15,  # atlas_context_manifests=0, llm_outputs=0, feature_registry=0, code_relations_v1=0
            "status": "PROPOSAL_ONLY / OPERATOR_GATED",
            "evidence": "26/26 grants expired/revoked; B4 readback flag unset; atlas_ontology_* empty",
        },
    ]

    eng_avg = round(sum(l["engineeringPct"] for l in lanes) / len(lanes), 1)
    adm_avg = round(sum(l["admissionPct"] for l in lanes) / len(lanes), 1)
    ranked = sorted(lanes, key=lambda l: (-l["engineeringPct"], -l["admissionPct"], l["id"]))

    payload = {
        "schema": "atlas.wave16-e2e-rank-scorecard.v1",
        "canonicalAuthority": False,
        "writes": {"db": 0, "neo4j": 0, "qdrant": 0, "valkey": 0},
        "v2ReceiptIntact": v2_sha == "sha256:b231e00c52db345cdb712f88a86f756aa89aae1485f923a12640907633050b13",
        "v3ReceiptSha256": v3_sha,
        "services": {"8094": s8094, "8100": s8100, "8095": s8095, "8122": s8122, "8098": s8098},
        "overallEngineeringScorePct": eng_avg,
        "overallProductionAdmissionPct": adm_avg,
        "lanesRanked": ranked,
        "note": "Engineering score reflects live/CPU-proven end-to-end execution; Production Admission strictly reflects admitted canonical PG18/GPU/reviewed-label state.",
    }
    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUT_PATH.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(payload, indent=2))


if __name__ == "__main__":
    main()
