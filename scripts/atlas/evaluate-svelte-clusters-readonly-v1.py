"""File-grouped CPU clustering diagnostic over the verified Svelte EG2 batch."""
import hashlib
import json
import sys
from pathlib import Path

import numpy as np
from sklearn.cluster import KMeans
from sklearn.decomposition import PCA
from sklearn.mixture import GaussianMixture
from atlas_compute.frozen_som_holdout_v1 import split_rows_by_source_ref_v1


def evaluate(payload, meta):
    n, width = meta["shape"]
    ids, refs = meta["ordinalIds"], meta["sourceRefs"]
    if not (32 <= n <= 128 and width == 768 and len(ids) == len(refs) == n
            and len(set(ids)) == n and all(refs)):
        raise ValueError("INVALID_SHAPE_OR_IDENTITIES")
    if len(payload) != n * width * 4 or hashlib.sha256(payload).hexdigest() != meta["payloadSha256"]:
        raise ValueError("PAYLOAD_DIGEST_OR_LENGTH")
    x = np.frombuffer(payload, dtype="<f4").reshape(n, width).copy()
    norms = np.linalg.norm(x, axis=1, keepdims=True)
    if not np.isfinite(x).all() or np.any(norms <= 0):
        raise ValueError("INVALID_VECTOR")
    x /= norms
    test = split_rows_by_source_ref_v1(refs)
    train = ~test
    if train.sum() < 16:
        raise ValueError("INSUFFICIENT_TRAIN_ROWS")
    pca = PCA(n_components=min(32, int(train.sum()) - 1), svd_solver="full")
    projected = pca.fit_transform(x[train])
    heldout = pca.transform(x[test])
    results = []
    train_indices = np.flatnonzero(train)
    test_indices = np.flatnonzero(test)
    ids_array = np.asarray(ids, dtype=str)
    reference = []
    for i in test_indices:
        scores = x[train_indices] @ x[i]
        order = np.lexsort((ids_array[train_indices], -scores))[:min(10, len(scores))]
        reference.append(set(train_indices[order].tolist()))
    for k in (4, 8, 16):
        km = KMeans(n_clusters=k, random_state=42, n_init=5).fit(x[train])
        centers = km.cluster_centers_
        distances = np.maximum(0, np.sum(x[test] ** 2, axis=1)[:, None]
                               + np.sum(centers ** 2, axis=1)[None, :] - 2 * x[test] @ centers.T)
        gmm = GaussianMixture(n_components=k, covariance_type="diag", reg_covar=1e-5,
                              random_state=42, max_iter=100).fit(projected)
        posterior = gmm.predict_proba(heldout)
        train_labels = km.labels_
        routing = []
        for count in (v for v in (1, 2, 4, 8, 16) if v <= k):
            recalls, fractions = [], []
            for row, distance in enumerate(distances):
                selected = np.argsort(distance, kind="stable")[:count]
                candidates = set(train_indices[np.isin(train_labels, selected)].tolist())
                recalls.append(len(candidates & reference[row]) / len(reference[row]))
                fractions.append(len(candidates) / len(train_indices))
            routing.append({"topClusters": count, "meanRecallAt10": float(np.mean(recalls)),
                            "meanCandidateFraction": float(np.mean(fractions))})
        results.append({"clusters": k, "kmeansHeldoutMeanSquaredDistance": float(distances.min(axis=1).mean()),
                        "kmeansOccupiedHeldout": int(len(set(distances.argmin(axis=1)))),
                        "gmmHeldoutMeanLogLikelihood": float(gmm.score(heldout)),
                        "gmmConverged": bool(gmm.converged_),
                        "gmmMeanPosteriorEntropy": float(-np.sum(posterior * np.log(np.maximum(posterior, 1e-30)), axis=1).mean()),
                        "centroidSha256": hashlib.sha256(centers.tobytes()).hexdigest(),
                        "routingVsExactTrainCosine": routing})
    return {"schema": "atlas.svelte-cluster-diagnostic.v1", "shape": [n, width],
            "payloadSha256": meta["payloadSha256"], "planSha256": meta["planSha256"],
            "workspaceRevision": meta["workspaceRevision"], "ordinalIds": ids,
            "split": {"unit": "source_ref", "trainRows": int(train.sum()), "testRows": int(test.sum()),
                      "trainFiles": len({r for r, t in zip(refs, test) if not t}),
                      "testFiles": len({r for r, t in zip(refs, test) if t}),
                      "assignmentSha256": hashlib.sha256(test.tobytes()).hexdigest()},
            "results": results, "writesPerformed": False, "productionAdmission": False,
            "limitations": ["Restricted source-group split; no semantic relevance labels.",
                            "Clusters are derived geometry and confer no identity or ontology authority."]}


if __name__ == "__main__":
    report = evaluate(sys.stdin.buffer.read(128 * 768 * 4 + 1), json.loads(sys.argv[1]))
    with Path(sys.argv[2]).open("x", encoding="utf-8") as handle:
        json.dump(report, handle, indent=2, allow_nan=False)
    print(json.dumps({"rows": report["shape"][0], "split": report["split"]}))
