"""12-stage bounded Parent Atlas numerical recommendation integration slice.

Reuses existing owners only (no duplicate rankers/caches/formats). Executes a
read-only, revision-qualified episode for parent-atlas-retrieval-fusion-reachability:1601
and writes a deterministic receipt to .tmp/atlas/12stage-numerical-slice-receipt-v1.json.
"""
from __future__ import annotations

import hashlib
import importlib.util
import json
import sys
from pathlib import Path
from typing import Any

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))
sys.path.insert(0, str(ROOT / "services" / "atlas-gpu-8098"))

from atlas_graph_runtime.networkx_executor import TypedGraphEdge, run_structural_pagerank_v1  # noqa: E402
from atlas_graph_runtime.unknown_path_nb_logreg_classifier_v1 import classify_or_abstain_v1  # noqa: E402
from sparse_causal_cosine_v1 import SparseCausalCosineRankRequest, run_sparse_causal_cosine_rank_v1  # noqa: E402


def _load_bench_13d():
    spec = importlib.util.spec_from_file_location(
        "bench_13d_mlp_fsm_proposal_v1",
        ROOT / "scripts" / "atlas" / "bench-13d-mlp-fsm-proposal-v1.py",
    )
    mod = importlib.util.module_from_spec(spec)
    assert spec and spec.loader
    spec.loader.exec_module(mod)
    return mod


def run_12stage_slice_v1() -> dict[str, Any]:
    admission_path = ROOT / "docs" / "reports" / "workspace-revision-tournament-admission-v1.json"
    admission = json.loads(admission_path.read_text(encoding="utf-8"))
    workspace_revision = str(admission["workspaceRevision"])
    task_id = "parent-atlas-retrieval-fusion-reachability:1601"

    # Stage 2: Classifier abstention gate (acceptedLabel stays None)
    cls_result = classify_or_abstain_v1(
        [0.82, 0.11, 0.07],
        ["ATLASDOM:retrieval", "ATLASDOM:graph", "ATLASDOM:storage"],
        source_qualified=True,
        in_distribution=True,
    )

    # Stage 4 + 6: Eligibility bitset (0/1) + exact cosine rescoring via :8098 owner
    ordinals = [101, 202, 303, 404]
    features = [
        [0.92, 0.39, 0.0, 0.0],
        [0.70, 0.71, 0.0, 0.0],
        [0.10, 0.99, 0.0, 0.0],
        [0.99, 0.10, 0.0, 0.0],
    ]
    validity_mask = [1, 1, 0, 1]  # ineligible row 2 masked out cleanly (no NxN attention matrix)
    matrix_digest = hashlib.sha256(np.ascontiguousarray(features, dtype=np.float32).tobytes()).hexdigest()
    ordinal_seq_digest = hashlib.sha256(np.asarray(ordinals, dtype="<u4").tobytes()).hexdigest()
    cosine_res = run_sparse_causal_cosine_rank_v1(
        SparseCausalCosineRankRequest(
            features=features,
            query=[1.0, 0.0, 0.0, 0.0],
            validityMask=validity_mask,
            mode="eligibility_masked",
            workspaceRevision=workspace_revision,
            representationRevision="eg2_768:sha256:94179fbb0819db81d193c498578e0fb40514a30b3aa9e7e3a089eb0ec01d2311",
            expectedMatrixDigest=matrix_digest,
            candidateOrdinals=ordinals,
            candidateOrdinalMapChecksum=ordinal_seq_digest,
            candidateOrdinalSequenceDigest=ordinal_seq_digest,
            shape=(len(features), len(features[0])),
            dtype="float32",
            queryNormalization="L2_NORMALIZE_V1",
            temperature=0.5,
            limit=4,
            preferGpu=False,
        )
    )

    # Stage 7: Structural PageRank / PPR (graphAddedRetrievalVote: False)
    ppr_res = run_structural_pagerank_v1(
        graph_revision=workspace_revision,
        expected_graph_revision=workspace_revision,
        node_ordinals=ordinals,
        edges=[
            TypedGraphEdge(src_ordinal=101, dst_ordinal=404, kind="imports", weight=0.95),
            TypedGraphEdge(src_ordinal=404, dst_ordinal=202, kind="calls", weight=0.88),
            TypedGraphEdge(src_ordinal=202, dst_ordinal=303, kind="semantic_similar", weight=0.99),
        ],
        seed_weights={101: 1.0},
    )

    # Stage 8 + 9: 13-D MLP challenger + FSM action-masked softmax (1-4 proposals)
    bench_13d = _load_bench_13d()
    mlp_receipt = bench_13d.evaluate_13d_models(epochs=10)

    receipt = {
        "schema": "atlas.12stage-numerical-slice-receipt.v1",
        "status": "FIXTURE_PROVEN",
        "taskId": task_id,
        "workspaceRevision": workspace_revision,
        "firstBlockingInvariant": "SNAPSHOT_READBACK_NOT_PROVEN",
        "stages": {
            "01_identity": {"taskId": task_id, "workspaceRevision": workspace_revision, "admitted": bool(admission.get("authority"))},
            "02_classifier": cls_result,
            "04_06_eligibility_cosine": {
                "backend": cosine_res["executionBackend"],
                "mode": cosine_res["mode"],
                "matrixDigest": cosine_res["matrixDigest"],
                "topRow": cosine_res["rows"][0],
            },
            "07_structural_ppr": {
                "retainedEdgeCount": ppr_res["retainedEdgeCount"],
                "excludedSimilarityEdgeCount": ppr_res["excludedSimilarityEdgeCount"],
                "graphAddedRetrievalVote": ppr_res["graphAddedRetrievalVote"],
                "topScore": max(ppr_res["scores"].values()),
            },
            "08_09_mlp_fsm": {
                "models": mlp_receipt["models"],
                "fsmActionProposals": mlp_receipt["fsmActionProposals"],
            },
        },
        "graphAddedRetrievalVote": False,
        "acceptedLabel": None,
        "canonicalAuthority": False,
        "writesPerformed": False,
        "hiddenStatePersisted": False,
    }
    receipt["receiptSha256"] = hashlib.sha256(json.dumps(receipt, sort_keys=True).encode("utf-8")).hexdigest()
    return receipt


def main() -> None:
    receipt = run_12stage_slice_v1()
    out_path = ROOT / ".tmp" / "atlas" / "12stage-numerical-slice-receipt-v1.json"
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(receipt, indent=2), encoding="utf-8")
    print(json.dumps({"status": receipt["status"], "taskId": receipt["taskId"], "receiptSha256": receipt["receiptSha256"]}, indent=2))


if __name__ == "__main__":
    main()
