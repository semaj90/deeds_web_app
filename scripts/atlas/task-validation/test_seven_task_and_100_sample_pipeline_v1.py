"""Regression and artifact-integrity tests for the extended concept proposal,
7-task canary (Steps 1-10), and stratified 100-task concept classification sample.

Read-only: performs zero database writes, zero network calls, and zero mutations.
"""
from __future__ import annotations

import csv
import hashlib
import json
import pathlib

import numpy as np
import pyarrow.ipc as pa_ipc
import pyarrow.parquet as pq

ROOT = pathlib.Path(__file__).resolve().parents[3]
PROPOSAL_PATH = ROOT / "docs/reports/task-validation/task-concept-labels-proposal-v1.json"
OUT_DIR = ROOT / ".tmp/atlas/wave40-seven-task-pipeline-v1/out"

FORBIDDEN_PERSIST_KEYS = {"hiddenThoughts", "chainOfThought", "reasoning_content", "kv_cache", "tensor"}


def _sha256_bytes(data: bytes) -> str:
    return "sha256:" + hashlib.sha256(data).hexdigest()


def _walk_keys(obj) -> set[str]:
    found: set[str] = set()
    if isinstance(obj, dict):
        for k, v in obj.items():
            found.add(str(k))
            found |= _walk_keys(v)
    elif isinstance(obj, list):
        for item in obj:
            found |= _walk_keys(item)
    return found


def test_concept_proposal_review_approval_and_facets():
    doc = json.loads(PROPOSAL_PATH.read_text(encoding="utf-8"))
    assert doc["canonicalAuthority"] is False
    assert doc["admitted"] is False
    assert doc["databaseWrites"] == 0
    assert doc["approval"]["approvalScope"] == "REVIEW_LEVEL_ONLY"
    assert doc["approval"]["registryAdmission"] is False
    assert len(doc["labels"]) == 7

    assert doc["approval"]["status"] == "APPROVED"
    by_id = {x["labelId"]: x for x in doc["labels"]}
    for lbl in doc["labels"]:
        assert lbl["status"] in ("APPROVED", "PROPOSAL_ONLY")
        assert lbl["reviewedBy"] == "operator-chat-approval-2026-12-23"
        assert lbl["approvalScope"] == "REVIEW_LEVEL_ONLY"
        assert lbl["registryAdmission"] is False
        assert lbl["ordinal"] is None
        for req in ("preferredLabel", "aliases", "keywords", "parentConcepts", "executionDevices", "taskActions", "relatedConcepts", "sourceProvenance"):
            assert req in lbl and lbl[req], f"Missing {req} on {lbl['labelId']}"

    # SIMD-AUDIT-04 & TILE-04 moved from gpu -> proposed compute with gpuSidecarProject facet preserved
    for cid in ("compute.parser_engine_parity", "compute.simd_backend_parity"):
        assert by_id[cid]["parentGroupId"] == "compute"
        assert by_id[cid]["parentGroupStatus"] == "PROPOSED_NOT_IN_REGISTRY"
        assert by_id[cid]["facets"]["gpuSidecarProject"]["retained"] is True
        assert by_id[cid]["facets"]["gpuSidecarProject"]["priorParentGroupId"] == "gpu"

    # LOG-07 retains retrieval.zero_result_remediation as primary and retrieval.representation_binding as validation blocker without causal claim
    assign = {a["taskId"]: a for a in doc["taskAssignments"]}
    assert assign["LOG-07"]["primaryConcept"] == "retrieval.zero_result_remediation"
    assert "retrieval.representation_binding" in assign["LOG-07"]["validationBlockerConcepts"]
    blocker = next(c for c in doc["conceptDefinitions"] if c["labelId"] == "retrieval.representation_binding")
    assert blocker["role"] == "VALIDATION_BLOCKER_CONCEPT"
    assert blocker["causalClaim"] == "NOT_ESTABLISHED"


def test_seven_task_ace_packets_separation_and_token_budget():
    pkts = sorted((OUT_DIR / "ace-packets").glob("*.ace.v1.json"))
    assert len(pkts) == 7
    for p in pkts:
        pkt = json.loads(p.read_text(encoding="utf-8"))
        assert pkt["canonicalAuthority"] is False
        assert pkt["databaseWrites"] == 0
        assert pkt["trainingEligible"] is False
        assert pkt["productionAdmission"] is False
        for section in ("original_intent", "implementation_context", "validation_findings", "next_actions"):
            assert section in pkt
        assert pkt["tokenBudgetLimit"] == 4096
        assert pkt["tokenBudgetPassed"] is True
        if pkt["actualOrnithTokens"] is not None:
            assert 0 < pkt["actualOrnithTokens"] <= 4096
        assert FORBIDDEN_PERSIST_KEYS.isdisjoint(_walk_keys(pkt))
        if pkt["taskId"] == "LOG-07":
            assert pkt["validation_findings"]["causalClaim"] == "NOT_ESTABLISHED"


def test_arrow_parquet_csr_and_checksums_integrity():
    checksums = json.loads((OUT_DIR / "checksums.sha256.json").read_text(encoding="utf-8"))
    assert len(checksums) >= 18
    for rel, meta in checksums.items():
        fpath = OUT_DIR / rel
        assert fpath.is_file(), f"Missing exported file: {rel}"
        raw = fpath.read_bytes()
        assert len(raw) == meta["bytes"]
        assert _sha256_bytes(raw) == meta["sha256"]

    # Arrow IPC vs Parquet exact parity
    pq_tbl = pq.read_table(OUT_DIR / "seven-task-tuples.parquet")
    with pa_ipc.open_file(str(OUT_DIR / "seven-task-tuples.arrow")) as reader:
        arrow_tbl = reader.read_all()
    assert pq_tbl.num_rows == arrow_tbl.num_rows
    assert pq_tbl.column_names == arrow_tbl.column_names
    assert pq_tbl.to_pydict() == arrow_tbl.to_pydict()

    # Sparse CSR incidence matrix invariants
    npz = np.load(OUT_DIR / "seven-task-incidence-csr.npz")
    meta = json.loads((OUT_DIR / "seven-task-incidence-meta.json").read_text(encoding="utf-8"))
    assert meta["separateFrom13DRankingAbi"] is True
    assert meta["canonicalAuthority"] is False
    indptr, indices, data, shape = npz["indptr"], npz["indices"], npz["data"], npz["shape"]
    assert int(shape[0]) == 7 and int(shape[1]) == meta["cols"]
    assert len(indptr) == 8 and int(indptr[0]) == 0 and int(indptr[-1]) == len(indices) == len(data) == meta["nnz"]
    assert np.all(np.diff(indptr) >= 0)


def test_stratified_100_sample_and_review_csv_invariants():
    summary = json.loads((OUT_DIR / "pipeline-summary-v1.json").read_text(encoding="utf-8"))
    assert summary["databaseWrites"] == 0
    assert summary["registryAdmission"] is False
    assert summary["ordinalsAllocated"] == 0
    assert summary["tasksClosed"] == 0
    assert summary["trainingPerformed"] is False

    s100 = summary["stratified100Sample"]
    assert s100["sampleSize"] == 100
    assert s100["semanticClassificationPrecision"] == "PENDING_HUMAN_REVIEW"
    assert s100["semanticClassificationRecall"] == "PENDING_HUMAN_REVIEW"
    assert s100["conceptReuse"]["distinctConceptsAssigned"] < s100["assignedCount"]
    assert "balancedCatalogComparison" in s100

    # Verify human review CSV has 100 data rows, contextual summaries, and blank human review columns
    with (OUT_DIR / "stratified-100-human-review-sheet.csv").open(encoding="utf-8") as fh:
        rows = list(csv.DictReader(fh))
    assert len(rows) == 100
    assert all(r["humanApprovedConcept"] == "" for r in rows)
    assert all(r.get("taskSummary", "").strip() for r in rows)
    assert all(r.get("summarySource") in ("PG18_ORNITH", "PG18_EXTRACTIVE", "EXTRACTIVE_FALLBACK") for r in rows)


def test_dspy_mcp_contracts_proposal_coverage():
    doc = json.loads((OUT_DIR / "dspy-mcp-contracts-proposal-v1.json").read_text(encoding="utf-8"))
    assert doc["status"] == "PROPOSAL_ONLY"
    assert doc["canonicalAuthority"] is False
    assert doc["databaseWrites"] == 0
    assert len(doc["dspySignatures"]) == 5
    assert len(doc["mcpContracts"]) == 5
    assert all(t["readOnly"] is True for t in doc["mcpContracts"])
