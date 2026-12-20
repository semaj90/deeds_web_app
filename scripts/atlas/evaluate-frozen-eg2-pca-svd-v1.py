"""CPU-only held-out PCA/SVD versus MRL on the pinned Pass 6 cohort."""
import argparse
import hashlib
import json
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))
from pca_svd_representation_baseline_v1 import (  # noqa: E402
    fit_centered_pca_basis_v1, fit_uncentered_svd_basis_v1, project_centered_pca_basis_v1,
)
from atlas_compute.frozen_som_holdout_v1 import split_rows_by_source_ref_v1  # noqa: E402
import numpy as np  # noqa: E402
from threadpoolctl import threadpool_limits  # noqa: E402


def sha(data):
    return hashlib.sha256(data).hexdigest()


def file_sha(path):
    h = hashlib.sha256()
    with path.open("rb") as f:
        for block in iter(lambda: f.read(1024 * 1024), b""):
            h.update(block)
    return h.hexdigest()


def normalized(x):
    norms = np.linalg.norm(x, axis=1, keepdims=True)
    if np.any(norms <= 1e-12):
        raise ValueError("ZERO_NORM_PROJECTION")
    return x / norms


def neighbors(documents, queries, k):
    # One query at a time, with deterministic ordinal tie-breaking.
    return np.stack([np.lexsort((np.arange(len(documents)), -(documents @ q)))[:k] for q in queries])


def source_grouped_split(payload, ids, rng):
    refs = payload["refs"]
    if (payload["ids"] != ids or len(refs) != len(ids)
            or sha(json.dumps(refs, ensure_ascii=False, separators=(",", ":")).encode()) != payload["sourceMapSha256"]):
        raise ValueError("SOURCE_MAP_IDENTITY_MISMATCH")
    mask = split_rows_by_source_ref_v1(refs)
    train = rng.permutation(np.flatnonzero(~mask))
    held = rng.permutation(np.flatnonzero(mask))[:256]
    train_refs = {refs[i] for i in train}
    held_refs = {refs[i] for i in held}
    if train_refs & held_refs or len(held) < 10 or len(train) < 256:
        raise ValueError("SOURCE_SPLIT_INVALID")
    split = {"mode": "source-grouped", "trainFiles": len(train_refs), "heldFiles": len(held_refs),
             "overlappingFiles": 0, "sourceMapSha256": payload["sourceMapSha256"],
             "historicalWorkspaceRevision": payload["workspace"], "maskSha256": sha(mask.astype("u1").tobytes())}
    return train, held, split


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--output-dir", required=True)
    parser.add_argument("--source-grouped", action="store_true", help="Read pinned source crosswalk from stdin")
    args = parser.parse_args()
    output = (ROOT / args.output_dir).resolve()
    if not output.is_relative_to((ROOT / ".tmp/review").resolve()):
        raise ValueError("OUTPUT_MUST_BE_REVIEW_SCRATCH")
    source = ROOT / ".tmp/atlas/pass6-eg2-cpu-2026-12-01"
    paths = [source / "eg2-768-document.npy", source / "observation-ids.json",
             ROOT / ".tmp/atlas/pass8-ordinal-crosswalk-2026-12-02/ordinal-crosswalk.jsonl"]
    expected = ["94179fbb0819db81d193c498578e0fb40514a30b3aa9e7e3a089eb0ec01d2311",
                "a17062ae7b07df950ade21ee9a607b0d3eaf7d70b994d074dd65d16f2ce8fc26",
                "2ca11a74565d985c90c64a250d2feeaa233248457db1f51459250d2d709ba52f"]
    if [file_sha(p) for p in paths] != expected:
        raise ValueError("FROZEN_INPUT_DIGEST_MISMATCH")
    x = np.load(paths[0], mmap_mode="r")
    ids = json.loads(paths[1].read_text(encoding="utf8"))
    rows = [json.loads(line) for line in paths[2].read_text(encoding="utf8").splitlines() if line]
    if (x.shape != (6524, 768) or len(ids) != len(x) or len(set(ids)) != len(ids)
            or len(rows) != len(x) or not np.isfinite(x).all()
            or any(r.get("eg2_row") != i or r.get("candidate_ordinal") != i or r.get("observationId") != ids[i]
                   for i, r in enumerate(rows))):
        raise ValueError("FROZEN_COHORT_IDENTITY_INVALID")
    # Deterministic disjoint diagnostic split. No relevance labels are available.
    rng = np.random.default_rng(42)
    split = {"mode": "ordinal", "overlappingFiles": None}
    if args.source_grouped:
        payload = json.load(sys.stdin)
        train, held, split = source_grouped_split(payload, ids, rng)
        order = np.concatenate((train, held))
    else:
        order = rng.permutation(len(x))
        train, held = order[:6000], order[6000:6256]
    docs, queries = np.asarray(x[train]), np.asarray(x[held])
    output.mkdir(parents=True, exist_ok=False)
    results = []
    with threadpool_limits(limits=2):
        reference = neighbors(docs, queries, 10)
        for dim in (4, 32, 64, 128, 256):
            for method in ("pca", "svd", "mrl"):
                start = time.perf_counter()
                basis_hash = None
                variance = None
                if method == "mrl":
                    d, q = docs[:, :dim], queries[:, :dim]
                else:
                    fit = fit_centered_pca_basis_v1 if method == "pca" else fit_uncentered_svd_basis_v1
                    basis = fit(docs, dim, 42)
                    basis_path = output / f"{method}-{dim}.npz"
                    np.savez(basis_path, **basis)
                    basis_hash = file_sha(basis_path)
                    variance = float(np.sum(basis["explainedVarianceRatio"]))
                    d = project_centered_pca_basis_v1(docs, basis)
                    q = project_centered_pca_basis_v1(queries, basis)
                found = neighbors(normalized(d), normalized(q), 10)
                recall = float(np.mean([len(set(a) & set(b)) / 10 for a, b in zip(reference, found)]))
                results.append({"method": method, "dimension": dim, "recallAt10VsFull": recall,
                                "explainedVarianceRatio": variance, "basisSha256": basis_hash,
                                "elapsedMs": (time.perf_counter() - start) * 1000})
    report = {"schema": "atlas.frozen-eg2-pca-svd-diagnostic.v1", "inputSha256": expected,
              "fitRows": len(train), "heldOutQueries": len(held),
              "splitSha256": sha(order.astype("<u4").tobytes()), "split": split, "results": results,
              "canonicalAuthority": False, "writesPerformed": False, "productionAdmission": False,
              "limitation": ("Historical source binding; no independent relevance labels." if args.source_grouped
                             else "Ordinal split; no task-group or independent relevance labels.")}
    data = json.dumps(report, indent=2, allow_nan=False).encode()
    (output / "report.json").write_bytes(data)
    print(json.dumps({"report": str(output / "report.json"), "sha256": sha(data), "split": split, "results": results}))


if __name__ == "__main__":
    main()
