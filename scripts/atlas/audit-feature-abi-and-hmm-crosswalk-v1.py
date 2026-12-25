#!/usr/bin/env python3
"""Read-only Track C & Track E auditor:
1. Historical 8D (`FEATURE_NAMES_V1`) -> 13D (`ATLAS_RANK_FEATURE_NAMES_V1`) projection crosswalk
   with explicit uint16 13-bit presence mask, zero fabrication, and strict namespace separation
   from the 64-bit LSB0 PFB1 taxonomy bitmask.
2. Session 105 6-state repair advisory (`REPAIR_HMM_STATES_V1`) -> 8-state cognitive HMM
   (`HMM_STATES_V1`) crosswalk + fresh deterministic log-Viterbi replay across all 8 states.
3. Read-only Golden QRELS human-review floor check (`docs/reports/reviewed-task-eval-set-v1.jsonl`),
   explicitly separated from the 49 historical classifier review rows.

Zero database, Qdrant, Neo4j, or Valkey writes. `canonicalAuthority: false`.
"""
from __future__ import annotations

import argparse
import hashlib
import importlib.util
import json
import math
import sys
from pathlib import Path
from typing import Any, Mapping, Sequence

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from python.atlas_graph_runtime.adaptive_hmm_quaternion_hilbert_v1 import (  # noqa: E402
    REPAIR_HMM_LANES_V1,
    REPAIR_HMM_STATES_V1,
    detect_six_state_hmm_repair_v1,
)
from python.atlas_graph_runtime.contextual_25_to_rank_13_v1 import (  # noqa: E402
    CANDIDATE_FEATURE_NAMES_25,
    CONTEXTUAL_25_TO_RANK_13_V1,
)
from python.atlas_graph_runtime.tree_node_ppr_hmm_multihead_ranker_v1 import (  # noqa: E402
    ATLAS_RANK_FEATURE_NAMES_V1,
    HMM_STATES_V1,
    infer_cognitive_hmm_routing_v1,
    update_cognitive_hmm_belief_posterior_v1,
)


def _load_historical_8d_feature_names() -> tuple[str, ...]:
    owner = REPO_ROOT / "scripts" / "atlas" / "ace_packet_proposal_v1.py"
    spec = importlib.util.spec_from_file_location("atlas_ace_packet_proposal_v1", owner)
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    names = tuple(mod.FEATURE_NAMES_V1)
    if len(names) != 8:
        raise RuntimeError(f"HISTORICAL_8D_LENGTH_INVALID:{len(names)}")
    return names


HISTORICAL_8D_FEATURE_NAMES_V1: tuple[str, ...] = _load_historical_8d_feature_names()

# Explicit 8D -> 13D crosswalk. Never fabricate missing MRL, BM25, AST, OBO, or symbol slots.
HISTORICAL_8D_TO_RANK_13_CROSSWALK_V1: tuple[dict[str, Any], ...] = (
    {
        "rank13Index": 0,
        "rank13Name": "eg2_768_cos",
        "historical8dName": "semantic_score",
        "correspondence": "DIRECT_REQUIRES_EG2_QUALIFICATION",
        "requiresEg2Representation": True,
        "note": "Admit only when producer receipt confirms EG2 768D FP32; never admit legacy EG1 scores.",
    },
    {
        "rank13Index": 1,
        "rank13Name": "eg2_512_cos",
        "historical8dName": None,
        "correspondence": "MISSING_FROM_8D",
        "requiresEg2Representation": True,
        "note": "Masked 0; MRL512 was not present in the historical 50x8 ABI.",
    },
    {
        "rank13Index": 2,
        "rank13Name": "eg2_256_cos",
        "historical8dName": None,
        "correspondence": "MISSING_FROM_8D",
        "requiresEg2Representation": True,
        "note": "Masked 0; MRL256 was not present in the historical 50x8 ABI.",
    },
    {
        "rank13Index": 3,
        "rank13Name": "eg2_128_cos",
        "historical8dName": None,
        "correspondence": "MISSING_FROM_8D",
        "requiresEg2Representation": True,
        "note": "Masked 0; MRL128 was not present in the historical 50x8 ABI.",
    },
    {
        "rank13Index": 4,
        "rank13Name": "bm25_csr_norm",
        "historical8dName": "lexical_score",
        "correspondence": "PROXY_ONLY_REQUIRES_PARADEDB_BM25",
        "requiresParadeDbBm25": True,
        "note": "Historical lexical_score may be PG FTS ts_rank; admit only when ParadeDB BM25 provenance is verified.",
    },
    {
        "rank13Index": 5,
        "rank13Name": "byte_ngram_csr_norm",
        "historical8dName": None,
        "correspondence": "MISSING_FROM_8D",
        "note": "Masked 0; byte n-gram CSR was not present in the historical 50x8 ABI.",
    },
    {
        "rank13Index": 6,
        "rank13Name": "obo_overlap",
        "historical8dName": None,
        "correspondence": "MISSING_FROM_8D",
        "note": "Masked 0; OBO concept overlap was not present in the historical 50x8 ABI.",
    },
    {
        "rank13Index": 7,
        "rank13Name": "tree_graphsage_cos",
        "historical8dName": None,
        "correspondence": "MISSING_FROM_8D",
        "note": "Masked 0; GraphSAGE cosine was not present in the historical 50x8 ABI.",
    },
    {
        "rank13Index": 8,
        "rank13Name": "ppr_score",
        "historical8dName": "graph_score",
        "correspondence": "PROXY_ONLY_REQUIRES_PPR_PROVENANCE",
        "requiresPprProvenance": True,
        "note": "Historical graph_score is proxy-only; admit only when PPR/PageRank provenance is explicit.",
    },
    {
        "rank13Index": 9,
        "rank13Name": "explicit_symbol_hit",
        "historical8dName": None,
        "correspondence": "MISSING_FROM_8D",
        "note": "Masked 0; exact symbol binding was not present in the historical 50x8 ABI.",
    },
    {
        "rank13Index": 10,
        "rank13Name": "user_term_weight_norm",
        "historical8dName": None,
        "correspondence": "MISSING_FROM_8D",
        "note": "Masked 0; explicit user term weight was not present in the historical 50x8 ABI.",
    },
    {
        "rank13Index": 11,
        "rank13Name": "ast_depth_norm",
        "historical8dName": None,
        "correspondence": "MISSING_FROM_8D",
        "note": "Masked 0; Tree-sitter AST depth was not present in the historical 50x8 ABI.",
    },
    {
        "rank13Index": 12,
        "rank13Name": "byte_span_log_norm",
        "historical8dName": None,
        "correspondence": "MISSING_FROM_8D",
        "note": "Masked 0; verified source byte-span log norm was not present in the historical 50x8 ABI.",
    },
)

HISTORICAL_8D_AUXILIARY_ONLY_V1: tuple[str, ...] = (
    "dependency_score",
    "recency_score",
    "breadth_score",
    "risk_score",
    "provenance_score",
)

# Explicit Session 105 6-state repair advisory <-> 8-state cognitive HMM crosswalk
SIX_TO_EIGHT_HMM_CROSSWALK_V1: tuple[dict[str, Any], ...] = (
    {
        "sixStateIndex": 0,
        "sixStateRepairLabel": "IDENTITY_ERROR",
        "repairLane": REPAIR_HMM_LANES_V1["IDENTITY_ERROR"],
        "eightStateCognitiveTargets": ["BLOCKED", "STALE_SOURCE"],
        "relation": "REPAIR_ADVISORY_TO_POLICY_STATE",
        "note": "Missing canonical packet/feature identity blocks promotion or indicates unverified revision.",
    },
    {
        "sixStateIndex": 1,
        "sixStateRepairLabel": "STRUCTURE_ERROR",
        "repairLane": REPAIR_HMM_LANES_V1["STRUCTURE_ERROR"],
        "eightStateCognitiveTargets": ["STALE_SOURCE", "MISSING_IMPLEMENTATION"],
        "relation": "REPAIR_ADVISORY_TO_POLICY_STATE",
        "note": "Missing tree_node_id/source_ref requires source revision verification or broadened symbol search.",
    },
    {
        "sixStateIndex": 2,
        "sixStateRepairLabel": "LEXICAL_ERROR",
        "repairLane": REPAIR_HMM_LANES_V1["LEXICAL_ERROR"],
        "eightStateCognitiveTargets": ["AMBIGUOUS_DOMAIN", "INSUFFICIENT_EVIDENCE"],
        "relation": "REPAIR_ADVISORY_TO_POLICY_STATE",
        "note": "Missing AST-grep/lexical n-grams degrades lexical disambiguation.",
    },
    {
        "sixStateIndex": 3,
        "sixStateRepairLabel": "SEMANTIC_ERROR",
        "repairLane": REPAIR_HMM_LANES_V1["SEMANTIC_ERROR"],
        "eightStateCognitiveTargets": ["AMBIGUOUS_DOMAIN", "INSUFFICIENT_EVIDENCE"],
        "relation": "REPAIR_ADVISORY_TO_POLICY_STATE",
        "note": "Missing OBO concept_ids/domain_class triggers OBO expansion.",
    },
    {
        "sixStateIndex": 4,
        "sixStateRepairLabel": "TOPOLOGY_ERROR",
        "repairLane": REPAIR_HMM_LANES_V1["TOPOLOGY_ERROR"],
        "eightStateCognitiveTargets": ["INSUFFICIENT_EVIDENCE"],
        "relation": "REPAIR_ADVISORY_TO_POLICY_STATE",
        "note": "Missing SOM/PageRank/community is non-blocking for identity but leaves topology features masked.",
    },
    {
        "sixStateIndex": 5,
        "sixStateRepairLabel": "RETRIEVAL_ERROR",
        "repairLane": REPAIR_HMM_LANES_V1["RETRIEVAL_ERROR"],
        "eightStateCognitiveTargets": ["MISSING_IMPLEMENTATION", "INSUFFICIENT_EVIDENCE"],
        "relation": "REPAIR_ADVISORY_TO_POLICY_STATE",
        "note": "Missing EG2 embedding/Qdrant projection prevents dense retrieval; no implicit EG1 fallback.",
    },
)


def _sha256_canonical(payload: Any) -> str:
    raw = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    return "sha256:" + hashlib.sha256(raw).hexdigest()


def project_historical_8d_to_rank_13_v1(
    row_8d: Mapping[str, Any],
    *,
    representation_id: str | None = None,
    lexical_backend: str | None = None,
    graph_backend: str | None = None,
    pfb1_taxonomy_mask_u64: int | None = None,
) -> dict[str, Any]:
    """Fail-closed projection of a historical 8D feature row into the 13D ranking ABI.

    Never fabricates missing slots, refuses EG1 for `eg2_768_cos`, and keeps the 64-bit
    PFB1 taxonomy bitmask strictly separate from the 13-bit (`uint16`) ranking presence mask.
    """
    if tuple(m["rank13Name"] for m in HISTORICAL_8D_TO_RANK_13_CROSSWALK_V1) != ATLAS_RANK_FEATURE_NAMES_V1:
        raise RuntimeError("CROSSWALK_13D_ORDER_MISMATCH")

    if pfb1_taxonomy_mask_u64 is not None:
        if isinstance(pfb1_taxonomy_mask_u64, bool) or not isinstance(pfb1_taxonomy_mask_u64, int):
            raise ValueError("INVALID_PFB1_TAXONOMY_MASK")
        if pfb1_taxonomy_mask_u64 < 0 or pfb1_taxonomy_mask_u64 >= (1 << 64):
            raise ValueError("PFB1_TAXONOMY_MASK_OUT_OF_RANGE")

    values = [0.0] * len(ATLAS_RANK_FEATURE_NAMES_V1)
    availability = [0] * len(ATLAS_RANK_FEATURE_NAMES_V1)
    presence_mask_u16 = 0
    refused_slots: list[dict[str, str]] = []

    eg2_qualified = representation_id in (
        "semantic_768_eg2_trt_rtx_v1",
        "semantic_768_eg2_onnx_cpu_q8_v1",
    )
    bm25_qualified = lexical_backend == "paradedb_pg_search_bm25"
    ppr_qualified = graph_backend in ("ppr_networkx_oracle_v1", "ppr_cugraph_parity_v1")

    def _valid_unit(val: Any) -> float | None:
        if isinstance(val, bool) or not isinstance(val, (int, float)):
            return None
        f = float(val)
        if not math.isfinite(f):
            return None
        return max(0.0, min(1.0, f))

    for entry in HISTORICAL_8D_TO_RANK_13_CROSSWALK_V1:
        idx = entry["rank13Index"]
        src_name = entry["historical8dName"]
        if src_name is None or src_name not in row_8d or row_8d[src_name] is None:
            continue
        val = _valid_unit(row_8d[src_name])
        if val is None:
            refused_slots.append({"rank13Name": entry["rank13Name"], "reason": "NON_FINITE_VALUE"})
            continue
        if entry.get("requiresEg2Representation") and not eg2_qualified:
            refused_slots.append({
                "rank13Name": entry["rank13Name"],
                "reason": "REPRESENTATION_NOT_EG2_QUALIFIED",
            })
            continue
        if entry.get("requiresParadeDbBm25") and not bm25_qualified:
            refused_slots.append({
                "rank13Name": entry["rank13Name"],
                "reason": "LEXICAL_BACKEND_NOT_PARADEDB_BM25",
            })
            continue
        if entry.get("requiresPprProvenance") and not ppr_qualified:
            refused_slots.append({
                "rank13Name": entry["rank13Name"],
                "reason": "GRAPH_BACKEND_NOT_PPR_PROVEN",
            })
            continue
        values[idx] = round(val, 6)
        availability[idx] = 1
        presence_mask_u16 |= 1 << idx

    auxiliary_context = {
        k: _valid_unit(row_8d[k])
        for k in HISTORICAL_8D_AUXILIARY_ONLY_V1
        if k in row_8d and row_8d[k] is not None
    }

    return {
        "schema": "atlas.feature-8d-to-13d-projection.v1",
        "featureNames13d": list(ATLAS_RANK_FEATURE_NAMES_V1),
        "values13d": values,
        "availability13d": availability,
        "presenceMask13dUint16": presence_mask_u16,
        "presenceMask13dHex": f"0x{presence_mask_u16:04x}",
        "pfb1TaxonomyMaskNamespace": "PFB1_OBO_TAXONOMY_LSB0_U64",
        "pfb1TaxonomyMaskHex": (
            f"0x{pfb1_taxonomy_mask_u64:016x}" if pfb1_taxonomy_mask_u64 is not None else None
        ),
        "maskNamespacesDisjoint": True,
        "auxiliaryContextPreserved": auxiliary_context,
        "refusedSlots": refused_slots,
        "canonicalAuthority": False,
        "writesPerformed": False,
    }


def run_eight_state_hmm_deterministic_replay_v1() -> dict[str, Any]:
    """Deterministically replay all 8 canonical cognitive HMM states through the real owner."""
    scenarios: tuple[tuple[str, list[dict[str, Any]]], ...] = (
        ("KNOWN_SYMBOL", [{"grant_authorized": True, "revision_valid": True, "exact_symbol_hit": True, "top_domain_prob": 0.55, "candidate_count": 3, "evidence_sufficient": False}]),
        ("KNOWN_DOMAIN", [{"grant_authorized": True, "revision_valid": True, "exact_symbol_hit": False, "top_domain_prob": 0.85, "candidate_count": 5, "evidence_sufficient": False}]),
        ("AMBIGUOUS_DOMAIN", [{"grant_authorized": True, "revision_valid": True, "exact_symbol_hit": False, "top_domain_prob": 0.30, "candidate_count": 6, "evidence_sufficient": False}]),
        ("MISSING_IMPLEMENTATION", [{"grant_authorized": True, "revision_valid": True, "exact_symbol_hit": False, "top_domain_prob": 0.50, "candidate_count": 0, "implementation_files_found": False, "evidence_sufficient": False}]),
        ("STALE_SOURCE", [{"grant_authorized": True, "revision_valid": False, "exact_symbol_hit": True, "top_domain_prob": 0.90, "candidate_count": 4, "evidence_sufficient": False}]),
        ("INSUFFICIENT_EVIDENCE", [{"grant_authorized": True, "revision_valid": True, "exact_symbol_hit": False, "top_domain_prob": 0.50, "candidate_count": 0, "evidence_sufficient": False}]),
        ("BLOCKED", [{"grant_authorized": False, "revision_valid": True, "exact_symbol_hit": True, "top_domain_prob": 0.90, "candidate_count": 4, "evidence_sufficient": True}]),
        ("RESOLVED", [{"grant_authorized": True, "revision_valid": True, "exact_symbol_hit": True, "top_domain_prob": 0.90, "candidate_count": 4, "evidence_sufficient": True}]),
    )

    # Note: In infer_cognitive_hmm_routing_v1, cand_cnt==0 scores INSUFFICIENT_EVIDENCE (-0.1) > MISSING_IMPLEMENTATION (-0.3).
    # We explicitly record exact observed vs expected so any tie/dominance behavior is transparent, never hidden.
    results: list[dict[str, Any]] = []
    deterministic = True
    observed_states: set[str] = set()
    for label, obs in scenarios:
        r1 = infer_cognitive_hmm_routing_v1(obs)
        r2 = infer_cognitive_hmm_routing_v1(obs)
        if r1 != r2:
            deterministic = False
        observed_states.add(r1["finalState"])
        results.append({
            "scenarioLabel": label,
            "observedFinalState": r1["finalState"],
            "recommendedFsmAction": r1["recommendedFsmAction"],
            "matchesScenarioLabel": r1["finalState"] == label,
            "fsmAuthorityPreserved": bool(r1["fsmAuthorityPreserved"]),
        })

    # Also replay Session 105 6-state advisory over all 6 error states + healthy packet
    six_state_packets: tuple[tuple[str | None, dict[str, object]], ...] = (
        ("IDENTITY_ERROR", {}),
        ("STRUCTURE_ERROR", {"packet_key": "p1", "feature_id": "f1"}),
        ("LEXICAL_ERROR", {"packet_key": "p1", "feature_id": "f1", "tree_node_id": "n1", "source_ref": "a.ts"}),
        ("SEMANTIC_ERROR", {"packet_key": "p1", "feature_id": "f1", "tree_node_id": "n1", "source_ref": "a.ts", "ast_grep_features": ["x"], "ngrams": ["ab"]}),
        ("TOPOLOGY_ERROR", {"packet_key": "p1", "feature_id": "f1", "tree_node_id": "n1", "source_ref": "a.ts", "ast_grep_features": ["x"], "ngrams": ["ab"], "concept_ids": ["ATLASDOM:database"], "domain_class": "database"}),
        ("RETRIEVAL_ERROR", {"packet_key": "p1", "feature_id": "f1", "tree_node_id": "n1", "source_ref": "a.ts", "ast_grep_features": ["x"], "ngrams": ["ab"], "concept_ids": ["ATLASDOM:database"], "domain_class": "database", "som_cluster": 1, "page_rank_score": 0.5, "community_id": 2}),
        (None, {"packet_key": "p1", "feature_id": "f1", "tree_node_id": "n1", "source_ref": "a.ts", "ast_grep_features": ["x"], "ngrams": ["ab"], "concept_ids": ["ATLASDOM:database"], "domain_class": "database", "som_cluster": 1, "page_rank_score": 0.5, "community_id": 2, "embedding": [0.1], "indexed": True}),
    )
    six_state_replay = []
    for expected, pkt in six_state_packets:
        out = detect_six_state_hmm_repair_v1(pkt)
        six_state_replay.append({
            "expectedState": expected,
            "observedState": out["errorState"],
            "status": out["status"],
            "matches": out["errorState"] == expected,
        })

    # Verify backward compatibility: omitting implementation_files_found keeps INSUFFICIENT_EVIDENCE top for cand_cnt==0
    legacy_zero_cand = infer_cognitive_hmm_routing_v1(
        [{"grant_authorized": True, "revision_valid": True, "exact_symbol_hit": False, "top_domain_prob": 0.50, "candidate_count": 0, "evidence_sufficient": False}]
    )["finalState"]
    # Verify belief posterior updater reaches MISSING_IMPLEMENTATION when implementation_files_found=False
    posterior_missing = update_cognitive_hmm_belief_posterior_v1(
        None,
        {"separate_execution_policy": True, "revision_valid": True, "candidate_count": 0, "implementation_files_found": False, "top_domain_prob": 0.50},
    )["topState"]

    unreachable_in_default_heuristic = sorted(set(HMM_STATES_V1) - observed_states)
    return {
        "schema": "atlas.hmm-6-to-8-crosswalk-replay.v1",
        "sixStateSchema": list(REPAIR_HMM_STATES_V1),
        "eightStateSchema": list(HMM_STATES_V1),
        "crosswalk": list(SIX_TO_EIGHT_HMM_CROSSWALK_V1),
        "replayDeterministic": deterministic,
        "eightStateReplay": results,
        "reachableEightStatesWithExplicitSignal": sorted(observed_states),
        "unreachableWithExplicitSignal": unreachable_in_default_heuristic,
        "legacyZeroCandidateTopState": legacy_zero_cand,
        "posteriorMissingImplementationTopState": posterior_missing,
        "sixStateReplay": six_state_replay,
        "allSixStatesMatched": all(row["matches"] for row in six_state_replay),
        "fsmAuthorityPreserved": all(row["fsmAuthorityPreserved"] for row in results),
        "canonicalAuthority": False,
        "writesPerformed": False,
    }


def inspect_golden_qrels_readiness_v1(eval_path: Path | None = None) -> dict[str, Any]:
    """Read-only inspection of reviewed-task-eval-set-v1.jsonl confirming human review status."""
    path = eval_path or (REPO_ROOT / "docs" / "reports" / "reviewed-task-eval-set-v1.jsonl")
    if not path.exists():
        return {
            "schema": "atlas.golden-qrels-readiness.v1",
            "path": str(path.relative_to(REPO_ROOT)).replace("\\", "/"),
            "exists": False,
            "totalGroups": 0,
            "humanReviewedGroups": 0,
            "classifierReviewFloorSeparate": True,
            "trainingReady": False,
            "status": "EVAL_SET_MISSING",
        }
    total = 0
    reviewed = 0
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line:
            continue
        total += 1
        row = json.loads(line)
        status = str(row.get("reviewStatus") or row.get("review_status") or "").upper()
        judgments = row.get("judgments") or row.get("humanJudgments") or []
        has_reviewed_judgment = isinstance(judgments, list) and any(
            isinstance(j, dict) and j.get("relevance") is not None and j.get("reviewer")
            for j in judgments
        )
        if status in ("REVIEWED", "APPROVED", "ADMITTED") or has_reviewed_judgment:
            reviewed += 1

    return {
        "schema": "atlas.golden-qrels-readiness.v1",
        "path": str(path.relative_to(REPO_ROOT)).replace("\\", "/") if path.is_relative_to(REPO_ROOT) else str(path),
        "exists": True,
        "totalGroups": total,
        "humanReviewedGroups": reviewed,
        "classifierReviewFloorSeparate": True,
        "historicalClassifierRowsAreNotQrels": True,
        "trainingReady": reviewed > 0 and reviewed == total,
        "status": "READY" if (reviewed > 0 and reviewed == total) else "BLOCKED_UNREVIEWED_GOLDEN_QRELS",
        "canonicalAuthority": False,
        "writesPerformed": False,
    }


def build_full_crosswalk_audit_v1() -> dict[str, Any]:
    sample_eg2_projection = project_historical_8d_to_rank_13_v1(
        {
            "semantic_score": 0.84,
            "lexical_score": 0.72,
            "graph_score": 0.31,
            "dependency_score": 0.50,
            "recency_score": 0.90,
            "breadth_score": 0.40,
            "risk_score": 0.20,
            "provenance_score": 1.0,
        },
        representation_id="semantic_768_eg2_trt_rtx_v1",
        lexical_backend="paradedb_pg_search_bm25",
        graph_backend="ppr_networkx_oracle_v1",
        pfb1_taxonomy_mask_u64=1 << 21,
    )
    sample_eg1_refusal = project_historical_8d_to_rank_13_v1(
        {"semantic_score": 0.91, "lexical_score": 0.60, "graph_score": 0.25},
        representation_id="semantic_768_eg1_ollama_v1",
        lexical_backend="postgres_fts_ts_rank",
        graph_backend="unknown",
    )
    hmm_replay = run_eight_state_hmm_deterministic_replay_v1()
    qrels = inspect_golden_qrels_readiness_v1()

    report = {
        "schema": "atlas.track-ce-feature-hmm-qrels-audit.v1",
        "canonicalAuthority": False,
        "writesPerformed": False,
        "p12DeferralRespected": True,
        "featureAbi": {
            "historical8dNames": list(HISTORICAL_8D_FEATURE_NAMES_V1),
            "contextual25dCount": len(CANDIDATE_FEATURE_NAMES_25),
            "contextual25dTo13dCount": len(CONTEXTUAL_25_TO_RANK_13_V1),
            "canonical13dNames": list(ATLAS_RANK_FEATURE_NAMES_V1),
            "crosswalk8dTo13d": list(HISTORICAL_8D_TO_RANK_13_CROSSWALK_V1),
            "auxiliaryOnly8dNames": list(HISTORICAL_8D_AUXILIARY_ONLY_V1),
            "sampleQualifiedEg2Projection": sample_eg2_projection,
            "sampleUnqualifiedRefusal": sample_eg1_refusal,
        },
        "hmmCrosswalk": hmm_replay,
        "goldenQrels": qrels,
    }
    report["reportSha256"] = _sha256_canonical(report)
    return report


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Read-only 8D->13D feature ABI, 6->8 HMM, and Golden QRELS audit.")
    parser.add_argument("--receipt", type=Path, default=None, help="Optional local JSON receipt output path.")
    args = parser.parse_args(argv)
    report = build_full_crosswalk_audit_v1()
    if args.receipt is not None:
        args.receipt.parent.mkdir(parents=True, exist_ok=True)
        args.receipt.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({
        "schema": report["schema"],
        "reportSha256": report["reportSha256"],
        "presenceMaskQualifiedEg2": report["featureAbi"]["sampleQualifiedEg2Projection"]["presenceMask13dHex"],
        "presenceMaskUnqualifiedRefusal": report["featureAbi"]["sampleUnqualifiedRefusal"]["presenceMask13dHex"],
        "refusedSlotCountOnUnqualified": len(report["featureAbi"]["sampleUnqualifiedRefusal"]["refusedSlots"]),
        "hmmReplayDeterministic": report["hmmCrosswalk"]["replayDeterministic"],
        "allSixStatesMatched": report["hmmCrosswalk"]["allSixStatesMatched"],
        "reachableEightStates": len(report["hmmCrosswalk"]["reachableEightStatesWithExplicitSignal"]),
        "unreachableWithExplicitSignal": report["hmmCrosswalk"]["unreachableWithExplicitSignal"],
        "legacyZeroCandidateTopState": report["hmmCrosswalk"]["legacyZeroCandidateTopState"],
        "posteriorMissingImplementationTopState": report["hmmCrosswalk"]["posteriorMissingImplementationTopState"],
        "goldenQrelsStatus": report["goldenQrels"]["status"],
        "goldenQrelsHumanReviewed": report["goldenQrels"]["humanReviewedGroups"],
        "goldenQrelsTotalGroups": report["goldenQrels"]["totalGroups"],
        "writesPerformed": report["writesPerformed"],
    }, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
