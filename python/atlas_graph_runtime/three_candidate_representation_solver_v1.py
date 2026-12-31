"""Three-candidate competing representation solver (v1) — PROPOSAL_ONLY.

Compares three competing retrieval & predictive representations of the same
source-bound Parent Atlas problem:
  - Candidate A: `semantic_fp32`    (canonical PG18 EG2 768-D FP32)
  - Candidate B: `compressed_turbo` (Turbo8 / TurboVec compressed retrieval)
  - Candidate C: `lexical_ast_obo`  (BM25/BM42 lexical, AST/CST spans, OBO tuples)

Reuses `encode_masked_4x4x6_v1` from `feature_remap_4x4x6_v1` and maps strictly
to existing OpenSpec task IDs (zero new OpenSpec IDs created).

Safety & authority invariants:
  - Strictly `PROPOSAL_ONLY`: `canonicalAuthority=False`, `writesPerformed=False`.
  - Never converts missing features into measured `0.0`: coverage and lane mean
    scores are computed strictly over observed (`presenceMask == 1`) entries.
  - Fails closed to `ABSTAIN` when fewer than 3 distinct candidates are supplied,
    when required revisions (`workspace_revision`, `source_revision`) are missing
    or mismatched, or when no candidate meets minimum observed-feature coverage.
  - Emits one deterministic SHA-256 checksummed verdict packet.
"""

from __future__ import annotations

from hashlib import sha256
import json
import math
from typing import Any, Mapping, Sequence

import numpy as np

from atlas_graph_runtime.feature_remap_4x4x6_v1 import (
    FLAT_DIM,
    LANES,
    encode_masked_4x4x6_v1,
)

SCHEMA = "atlas.three-candidate-representation-solver.v1"

EXISTING_OPENSPEC_OWNERS: tuple[str, ...] = (
    "REPAIR-LOOP-01",
    "OAK-ROUTE-01",
    "DSPY-SHADOW-01",
    "POLICY-FEEDBACK-01",
    "DSPY-SIDECAR-01",
    "GEPA-768-INPUT-01",
    "GEPA-VERSION-01",
    "GEPA-HELDOUT-01",
    "GEPA-SHADOW-01",
    "PRIME-ROUTE-OWNER-01",
    "PRIMEAGENT-ORNITH-HANDOFF-01",
    "RLM-E2E-01",
)

EXPECTED_REPRESENTATION_LANES: tuple[str, ...] = (
    "semantic_fp32",
    "compressed_turbo",
    "lexical_ast_obo",
)

DEFAULT_OWNER_BY_LANE: dict[str, tuple[str, ...]] = {
    "semantic_fp32": ("GEPA-768-INPUT-01", "DSPY-SHADOW-01"),
    "compressed_turbo": ("DSPY-SHADOW-01", "GEPA-HELDOUT-01"),
    "lexical_ast_obo": ("OAK-ROUTE-01", "REPAIR-LOOP-01"),
}


def _masked_lane_mean(values: np.ndarray, mask: np.ndarray, lane_idx: int) -> tuple[float | None, int]:
    """Return `(mean_over_observed_entries, observed_count)` for one lane."""
    lv = values[lane_idx].reshape(-1)
    lm = mask[lane_idx].reshape(-1)
    obs = lm == 1
    count = int(np.sum(obs))
    if count == 0:
        return None, 0
    mean = float(np.mean(lv[obs].astype(np.float64)))
    if not math.isfinite(mean):
        return None, 0
    return round(mean, 8), count


def _validate_owner_ids(owner_ids: Sequence[str]) -> list[str]:
    unknown = [oid for oid in owner_ids if oid not in EXISTING_OPENSPEC_OWNERS]
    if unknown:
        raise ValueError(f"SOLVER_UNKNOWN_OPENSPEC_OWNER:{','.join(sorted(unknown))}")
    return list(owner_ids)


def evaluate_three_candidates_v1(
    problem_statement: str,
    candidates: Sequence[Mapping[str, Any]],
    *,
    expected_workspace_revision: str,
    min_observed_slots: int = 3,
    min_primary_score: float = 0.0,
) -> dict[str, Any]:
    """Evaluate three competing source-bound representation candidates or `ABSTAIN`."""
    statement = str(problem_statement or "").strip()
    if not statement:
        raise ValueError("SOLVER_EMPTY_PROBLEM_STATEMENT")
    exp_ws = str(expected_workspace_revision or "").strip()
    if not exp_ws:
        raise ValueError("SOLVER_MISSING_WORKSPACE_REVISION")
    if min_observed_slots < 1:
        raise ValueError("SOLVER_INVALID_MIN_OBSERVED_SLOTS")

    # Enforce exactly 3 distinct candidate IDs and all 3 competing lanes.
    seen_ids: set[str] = set()
    seen_lanes: set[str] = set()
    evaluations: list[dict[str, Any]] = []
    blockers: list[str] = []

    if len(candidates) != 3:
        blockers.append(f"EXPECTED_EXACTLY_3_CANDIDATES:got={len(candidates)}")

    for idx, cand in enumerate(candidates):
        cand_id = str(cand.get("candidate_id") or "").strip()
        lane = str(cand.get("representation_lane") or "").strip()
        source_rev = str(cand.get("source_revision") or "").strip()
        ws_rev = str(cand.get("workspace_revision") or "").strip()
        owners = _validate_owner_ids(
            cand.get("openspec_owners") or DEFAULT_OWNER_BY_LANE.get(lane, ("DSPY-SHADOW-01",))
        )

        cand_blockers: list[str] = []
        if not cand_id:
            cand_blockers.append("MISSING_CANDIDATE_ID")
        elif cand_id in seen_ids:
            cand_blockers.append("DUPLICATE_CANDIDATE_ID")
        else:
            seen_ids.add(cand_id)

        if lane not in EXPECTED_REPRESENTATION_LANES:
            cand_blockers.append(f"INVALID_REPRESENTATION_LANE:{lane}")
        elif lane in seen_lanes:
            cand_blockers.append(f"DUPLICATE_REPRESENTATION_LANE:{lane}")
        else:
            seen_lanes.add(lane)

        if not source_rev:
            cand_blockers.append("MISSING_SOURCE_REVISION")
        if not ws_rev or ws_rev != exp_ws:
            cand_blockers.append("WORKSPACE_REVISION_MISMATCH")

        node = dict(cand.get("node") or {})
        lane_obs = dict(cand.get("lane_observations") or {})
        encoded = encode_masked_4x4x6_v1(
            node,
            lane_observations=lane_obs,
            revision_meta={
                "candidate_id": cand_id,
                "representation_lane": lane,
                "source_revision": source_rev,
                "workspace_revision": ws_rev,
            },
        )

        primary_lane_idx = LANES.index(lane) if lane in LANES else 0
        primary_mean, primary_obs = _masked_lane_mean(
            encoded["values"], encoded["presenceMask"], primary_lane_idx
        )
        graph_mean, graph_obs = _masked_lane_mean(
            encoded["values"], encoded["presenceMask"], LANES.index("graph_topology")
        )
        total_obs = int(encoded["observedCount"])

        if total_obs < min_observed_slots:
            cand_blockers.append(f"INSUFFICIENT_OBSERVED_FEATURES:{total_obs}<{min_observed_slots}")
        if primary_mean is None:
            cand_blockers.append("PRIMARY_LANE_UNOBSERVED")
        elif primary_mean < min_primary_score:
            cand_blockers.append(f"BELOW_MIN_PRIMARY_SCORE:{primary_mean}<{min_primary_score}")

        eligible = len(cand_blockers) == 0
        # Deterministic composite ranking score over eligible candidates only:
        # primary lane mean (0.7) + observed coverage fraction (0.3).
        coverage_ratio = round(total_obs / float(FLAT_DIM), 8)
        composite = (
            round(0.7 * float(primary_mean) + 0.3 * coverage_ratio, 8)
            if (eligible and primary_mean is not None)
            else None
        )

        evaluations.append(
            {
                "index": idx,
                "candidateId": cand_id or None,
                "representationLane": lane or None,
                "sourceRevision": source_rev or None,
                "workspaceRevision": ws_rev or None,
                "openspecOwners": owners,
                "featureChecksum": encoded["checksum"],
                "observedCount": total_obs,
                "missingCount": int(encoded["missingCount"]),
                "coverageRatio": coverage_ratio,
                "primaryLaneMean": primary_mean,
                "primaryLaneObserved": primary_obs,
                "graphLaneMean": graph_mean,
                "graphLaneObserved": graph_obs,
                "eligible": eligible,
                "blockers": cand_blockers,
                "compositeScore": composite,
            }
        )

    if len(candidates) == 3 and seen_lanes != set(EXPECTED_REPRESENTATION_LANES):
        missing = sorted(set(EXPECTED_REPRESENTATION_LANES) - seen_lanes)
        blockers.append(f"MISSING_COMPETING_LANES:{','.join(missing)}")

    eligible_evals = [e for e in evaluations if e["eligible"] and e["compositeScore"] is not None]
    if blockers or not eligible_evals:
        decision = "ABSTAIN"
        selected_id = None
        selected_lane = None
    else:
        ranked = sorted(
            eligible_evals,
            key=lambda e: (-float(e["compositeScore"]), -int(e["observedCount"]), str(e["candidateId"])),
        )
        decision = "SELECT"
        selected_id = ranked[0]["candidateId"]
        selected_lane = ranked[0]["representationLane"]

    verdict = {
        "schema": SCHEMA,
        "status": "PROPOSAL_ONLY",
        "canonicalAuthority": False,
        "writesPerformed": False,
        "newOpenSpecIdsCreated": 0,
        "expectedWorkspaceRevision": exp_ws,
        "problemStatementSha256": "sha256:" + sha256(statement.encode("utf-8")).hexdigest(),
        "decision": decision,
        "selectedCandidateId": selected_id,
        "selectedRepresentationLane": selected_lane,
        "blockers": blockers,
        "candidates": evaluations,
    }
    digest = sha256(
        json.dumps(verdict, sort_keys=True, separators=(",", ":")).encode("utf-8")
    ).hexdigest()
    verdict["verdictChecksum"] = "sha256:" + digest
    return verdict
