"""Bounded diagnostic PCA and graph spectral projections over stdin FP32 bytes."""
import hashlib
import json
import sys
from pathlib import Path

import numpy as np
from atlas_compute.spectral import symmetric_eigenspace
from atlas_compute.spectral_reference import normalized_laplacian


def evaluate(payload, meta):
    n, width = meta["shape"]
    ids = meta["ordinalIds"]
    if not (11 <= n <= 128 and width == 768 and len(ids) == n and len(set(ids)) == n):
        raise ValueError("INVALID_SHAPE_OR_ORDINALS")
    if hashlib.sha256(payload).hexdigest() != meta["payloadSha256"] or len(payload) != n * width * 4:
        raise ValueError("PAYLOAD_DIGEST_OR_LENGTH")
    x = np.frombuffer(payload, dtype="<f4").reshape(n, width).astype(np.float64)
    norms = np.linalg.norm(x, axis=1)
    if not np.isfinite(x).all() or np.any(norms <= 0):
        raise ValueError("INVALID_VECTOR")
    x /= norms[:, None]

    def neighbors(scores, row, k):
        return sorted((j for j in range(n) if j != row), key=lambda j: (-float(scores[j]), ids[j]))[:k]

    # One query at a time. The small graph is bounded to 128 vertices.
    edges = set()
    reference = []
    for i in range(n):
        scores = x @ x[i]
        reference.append(set(neighbors(scores, i, 10)))
        for j in neighbors(scores, i, 8):
            edges.add((min(i, j), max(i, j)))
    lap = normalized_laplacian(n, [(i, j, 1.0) for i, j in sorted(edges)])
    eigenvalues = np.linalg.eigvalsh(lap)
    zero_count = int(np.sum(np.abs(eigenvalues) < 1e-9))
    if zero_count + 4 > n:
        raise ValueError("INSUFFICIENT_NONTRIVIAL_MODES")
    # Existing reference selects the smallest eigenvectors, including trivial modes.
    modes, receipt = symmetric_eigenspace(lap, component_count=zero_count + 4, largest=False)
    spectral = modes[:, zero_count:zero_count + 4]
    centered = x - x.mean(axis=0)
    u, singular, _ = np.linalg.svd(centered, full_matrices=False)
    pca = u[:, :4] * singular[:4]

    def recall(coords):
        values = []
        for i in range(n):
            dist = np.sum((coords - coords[i]) ** 2, axis=1)
            actual = neighbors(-dist, i, 10)
            values.append(len(reference[i].intersection(actual)) / 10)
        return float(np.mean(values))

    residual = np.linalg.norm(lap @ spectral - spectral * eigenvalues[zero_count:zero_count + 4], ord="fro")
    total = float(np.sum(singular ** 2))
    return {
        "schema": "atlas.svelte-spectral-diagnostic.v1",
        "shape": [n, width], "payloadSha256": meta["payloadSha256"],
        "planSha256": meta["planSha256"], "workspaceRevision": meta["workspaceRevision"],
        "ordinalIds": ids, "graph": {"method": "SYMMETRIZED_COSINE_KNN_8_UNWEIGHTED",
                                     "edges": len(edges), "zeroEigenvalues": zero_count},
        "pca4": {"recallAt10": recall(pca), "explainedVarianceRatio": float(np.sum(singular[:4] ** 2) / total) if total else None},
        "spectral4": {"recallAt10": recall(spectral), "eigenvalues": eigenvalues[zero_count:zero_count + 4].tolist(),
                      "residualFrobenius": float(residual), "projectorChecksum": receipt.projector_checksum},
        "writesPerformed": False, "productionAdmission": False,
        "limitations": ["Diagnostic fit on the same restricted cohort; no held-out retrieval or graph admission proof.",
                        "Spectral graph is derived from cosine neighbors and supplies no factual relations."],
    }


if __name__ == "__main__":
    metadata = json.loads(sys.argv[1])
    output = Path(sys.argv[2])
    report = evaluate(sys.stdin.buffer.read(128 * 768 * 4 + 1), metadata)
    with output.open("x", encoding="utf-8") as handle:
        json.dump(report, handle, indent=2, allow_nan=False)
    print(json.dumps({k: report[k] for k in ("pca4", "spectral4", "graph")}))
