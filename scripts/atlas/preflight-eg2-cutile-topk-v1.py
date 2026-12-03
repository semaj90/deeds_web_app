"""Read-only preflight joining the frozen EG2 matrix to the cuTile Top-K adapter."""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path

import numpy as np


ROOT = Path(__file__).resolve().parents[2]
DEFAULT_MATRIX = ROOT / ".tmp/atlas/pass6-eg2-cpu-2026-12-01/eg2-768-document.npy"
DEFAULT_IDS = ROOT / ".tmp/atlas/pass6-eg2-cpu-2026-12-01/observation-ids.json"
DEFAULT_CROSSWALK = ROOT / ".tmp/atlas/pass8-ordinal-crosswalk-2026-12-02/ordinal-crosswalk.jsonl"
DEFAULT_CROSSWALK_RECEIPT = ROOT / ".tmp/atlas/pass8-ordinal-crosswalk-2026-12-02/pass8-ordinal-crosswalk-receipt.json"
DEFAULT_CPU_RECEIPT = ROOT / ".tmp/atlas/pass8-eg2-cpu-reference-2026-12-02/cpu-exact-mrl-reference-receipt.json"
DEFAULT_CPU_IDS = ROOT / ".tmp/atlas/pass8-eg2-cpu-reference-2026-12-02/exact-knn50-768d-ids.npy"
DEFAULT_CPU_SCORES = ROOT / ".tmp/atlas/pass8-eg2-cpu-reference-2026-12-02/exact-knn50-768d-scores.npy"


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--matrix", type=Path, default=DEFAULT_MATRIX)
    parser.add_argument("--observation-ids", type=Path, default=DEFAULT_IDS)
    parser.add_argument("--crosswalk", type=Path, default=DEFAULT_CROSSWALK)
    parser.add_argument("--crosswalk-receipt", type=Path, default=DEFAULT_CROSSWALK_RECEIPT)
    parser.add_argument("--cpu-receipt", type=Path, default=DEFAULT_CPU_RECEIPT)
    parser.add_argument("--cpu-ids", type=Path, default=DEFAULT_CPU_IDS)
    parser.add_argument("--cpu-scores", type=Path, default=DEFAULT_CPU_SCORES)
    parser.add_argument("--queries", type=int, default=256)
    parser.add_argument("--top-k", type=int, default=50)
    parser.add_argument("--out", type=Path)
    args = parser.parse_args()

    matrix = np.load(args.matrix, mmap_mode="r", allow_pickle=False)
    if matrix.ndim != 2 or matrix.dtype != np.float32 or matrix.shape != (6524, 768):
        raise RuntimeError(f"EG2_MATRIX_SHAPE_OR_DTYPE_INVALID:{matrix.shape}:{matrix.dtype}")
    matrix_hash = sha256(args.matrix)
    ids = json.loads(args.observation_ids.read_text(encoding="utf-8"))
    crosswalk_payload = args.crosswalk.read_text(encoding="utf-8")
    crosswalk_rows = [json.loads(line) for line in crosswalk_payload.splitlines() if line.strip()]
    crosswalk_receipt = json.loads(args.crosswalk_receipt.read_text(encoding="utf-8"))
    cpu_receipt = json.loads(args.cpu_receipt.read_text(encoding="utf-8"))

    if len(ids) != len(matrix) or len(set(ids)) != len(ids):
        raise RuntimeError("EG2_OBSERVATION_IDS_INVALID")
    if len(crosswalk_rows) != len(matrix) or crosswalk_receipt.get("population") != len(matrix):
        raise RuntimeError("EG2_ORDINAL_CROSSWALK_POPULATION_INVALID")
    crosswalk_hash = hashlib.sha256(crosswalk_payload.encode("utf-8")).hexdigest()
    if crosswalk_hash != crosswalk_receipt.get("sha256_crosswalk"):
        raise RuntimeError("EG2_ORDINAL_CROSSWALK_CHECKSUM_MISMATCH")
    candidate_ordinals = np.empty((len(matrix),), dtype=np.uint32)
    feature_ordinals = set()
    for row_index, row in enumerate(crosswalk_rows):
        if row.get("eg2_row") != row_index or row.get("observationId") != ids[row_index]:
            raise RuntimeError(f"EG2_OBSERVATION_ORDER_MISMATCH:{row_index}")
        candidate_ordinal = row.get("candidate_ordinal")
        feature_ordinal = row.get("feature_ordinal")
        if candidate_ordinal != row_index or not isinstance(feature_ordinal, int) or feature_ordinal in feature_ordinals:
            raise RuntimeError(f"EG2_EXPERIMENTAL_ORDINAL_INVALID:{row_index}")
        candidate_ordinals[row_index] = candidate_ordinal
        feature_ordinals.add(feature_ordinal)
    if matrix_hash != cpu_receipt.get("matrixSha256"):
        raise RuntimeError("EG2_CPU_REFERENCE_MATRIX_CHECKSUM_MISMATCH")
    if len(matrix) < args.queries or not 1 <= args.top_k < len(matrix):
        raise RuntimeError("EG2_QUERY_OR_TOPK_RANGE_INVALID")

    query_rows = np.linspace(0, len(matrix) - 1, args.queries, dtype=np.int64)
    if len(np.unique(query_rows)) != args.queries:
        raise RuntimeError("EG2_QUERY_SAMPLE_ORDINALS_NOT_UNIQUE")
    cpu_ids = np.load(args.cpu_ids, mmap_mode="r", allow_pickle=False)
    cpu_scores = np.load(args.cpu_scores, mmap_mode="r", allow_pickle=False)
    if cpu_ids.shape != (args.queries, args.top_k) or cpu_scores.shape != cpu_ids.shape:
        raise RuntimeError("EG2_CPU_REFERENCE_SHAPE_INVALID")
    if cpu_receipt.get("topK") != args.top_k or cpu_receipt.get("queries") != args.queries:
        raise RuntimeError("EG2_CPU_REFERENCE_CONFIGURATION_MISMATCH")

    gpu_allocation_bytes = int(matrix.nbytes + args.queries * matrix.shape[1] * 4 + args.queries * len(matrix) * 4)
    result = {
        "schema": "atlas.eg2-cutile-topk-preflight.v1",
        "status": "INPUTS_VERIFIED_GPU_LEASE_REQUIRED",
        "authority": "PROPOSAL_ONLY",
        "matrixSha256": matrix_hash,
        "rows": int(matrix.shape[0]),
        "dimensions": int(matrix.shape[1]),
        "dtype": str(matrix.dtype),
        "queryRows": int(args.queries),
        "queryOrdinalPolicy": "evenly spaced over frozen EG2 row order",
        "topK": int(args.top_k),
        "minimumGpuBufferBytes": gpu_allocation_bytes,
        "candidateOrdinalPolicy": "proposal-only row-aligned ordinal; not canonical identity",
        "featureOrdinalCoverage": len(feature_ordinals),
        "crosswalkSha256": crosswalk_hash,
        "cpuReferenceMatrixSha256": cpu_receipt.get("matrixSha256"),
        "cpuReferenceAvailable": True,
        "gpuKernel": "atlas_eg2_cutile_topk_v1.cutile_cosine_topk_v1",
        "executionPerformed": False,
        "canonicalWrites": 0,
        "blockers": [
            "No active shared GPU lease issuer/receipt is available for executor=cutile.",
            "Existing lease descriptor validates budget fields only; it does not prove active ownership, expiry, or GPU identity.",
            "The experimental crosswalk does not resolve canonical packet/source revisions and cannot be promoted to production retrieval.",
        ],
    }
    if args.out:
        out = args.out.resolve()
        scratch_root = (ROOT / ".tmp/atlas").resolve()
        if scratch_root not in out.parents:
            raise RuntimeError("PREFLIGHT_OUTPUT_MUST_STAY_UNDER_TMP_ATLAS")
        if out.exists():
            raise RuntimeError("PREFLIGHT_OUTPUT_ALREADY_EXISTS")
        out.parent.mkdir(parents=True, exist_ok=True)
        result["receiptPath"] = str(out.relative_to(ROOT))
        out.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(result, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
