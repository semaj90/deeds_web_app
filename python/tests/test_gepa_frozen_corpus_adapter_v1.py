"""Tests for DSPy GEPA frozen-corpus alignment adapter."""
from __future__ import annotations

import hashlib
import json

import pytest

from atlas_graph_runtime.doc14_versioned_replay_export_v1 import (
    build_versioned_replay_bundle_v1,
)
from atlas_graph_runtime.dspy_predict_ace_recommender_v1 import (
    AceGroundedRecommendationSignature,
)
from atlas_graph_runtime.gepa_frozen_corpus_adapter_v1 import (
    build_frozen_gepa_corpus_from_replays_v1,
    check_gepa_corpus_and_promotion_ready_v1,
    run_simba_frozen_corpus_tournament_v1,
    to_dspy_examples_v1,
)


def _mk_bundle_and_env(
    qid: str,
    src_file: str,
    shared_candidate_ref: str | None = None,
) -> tuple[dict, dict[str, str], dict[str, str], dict[str, bytes], dict[str, tuple[int, int]]]:
    raw = f"hello {qid} source text".encode("utf-8")
    c0_sha = "sha256:" + hashlib.sha256(raw).hexdigest()
    q_sha = "sha256:" + hashlib.sha256(raw[:5]).hexdigest()
    alt_ref = shared_candidate_ref or f"scripts/atlas/other_{qid}.mjs"
    alt_raw = f"distractor text {shared_candidate_ref or qid}".encode("utf-8")
    alt_sha = "sha256:" + hashlib.sha256(alt_raw).hexdigest()
    bundle = build_versioned_replay_bundle_v1(
        query_id=qid,
        query_text=f"Question {qid}?",
        feature_definitions=["authority_norm", "domain_fit"],
        candidates=[
            {"chunkId": f"{qid}:c0", "sourceRef": src_file, "sourceRevision": c0_sha, "chunkSha256": c0_sha},
            {"chunkId": f"{qid}:c1", "sourceRef": alt_ref, "sourceRevision": alt_sha, "chunkSha256": alt_sha},
        ],
        feature_matrix=[[0.9, 0.8], [0.1, 0.2]],
        presence_mask=[[1, 1], [1, 1]],
        tuple_provenance=[],
        relevance_grades=[
            {"chunkId": f"{qid}:c0", "reviewedGrade": 3, "reviewerRef": "human-op"},
            {"chunkId": f"{qid}:c1", "reviewedGrade": 0, "reviewerRef": "human-op"},
        ],
        quote_checks=[
            {"sourceRef": src_file, "startByte": 0, "endByte": 5, "quote": "hello", "quoteSha256": q_sha}
        ],
    )
    revs = {src_file: c0_sha, alt_ref: alt_sha}
    hashes = {f"{qid}:c0": c0_sha, f"{qid}:c1": alt_sha}
    bytes_map = {src_file: raw, alt_ref: alt_raw}
    spans = {f"{qid}:c0": (0, len(raw)), f"{qid}:c1": (0, len(alt_raw))}
    return bundle, revs, hashes, bytes_map, spans


def test_candidate_source_aliases_share_a_split_group() -> None:
    from atlas_graph_runtime.gepa_frozen_corpus_adapter_v1 import _group_by_candidate_source_overlap_v1

    records = [
        {"queryId": "a", "candidateContext": [{"sourceRef": "one", "sourceContentSha256": "a" * 64}]},
        {"queryId": "b", "candidateContext": [{"sourceRef": "alias", "sourceContentSha256": "a" * 64}]},
        {"queryId": "c", "candidateContext": [{"sourceRef": "other", "sourceContentSha256": "b" * 64}]},
    ]
    groups = _group_by_candidate_source_overlap_v1(records)
    assert sorted(sorted(row["queryId"] for row in group) for group in groups.values()) == [["a", "b"], ["c"]]


def test_build_frozen_gepa_corpus_full_context_and_group_split() -> None:
    bundles, revs, hashes, bytes_map, spans = [], {}, {}, {}, {}
    for qid, sref in (("q1", "scripts/atlas/f1.mjs"), ("q2", "scripts/atlas/f2.mjs"), ("q3", "scripts/atlas/f3.mjs")):
        b, r, h, m, s = _mk_bundle_and_env(qid, sref)
        bundles.append(b)
        revs.update(r)
        hashes.update(h)
        bytes_map.update(m)
        spans.update(s)

    corpus = build_frozen_gepa_corpus_from_replays_v1(
        bundles,
        expected_source_revisions=revs,
        expected_chunk_hashes=hashes,
        source_bytes_by_ref=bytes_map,
        expected_chunk_spans=spans,
    )
    assert corpus["canonicalAuthority"] is False
    assert corpus["writesPerformed"] is False
    assert corpus["corpusChecksum"].startswith("sha256:")
    assert corpus["counts"]["train"] >= 1
    assert corpus["counts"]["held_out"] >= 1

    train_ex = to_dspy_examples_v1(corpus["splits"]["train"])
    ctx = json.loads(train_ex[0].ace_manifest_json)
    assert len(ctx) == 2

    gate_small = check_gepa_corpus_and_promotion_ready_v1(
        corpus,
        expected_corpus_checksum=corpus["corpusChecksum"],
        program_version="gepa-prog-v1",
        metric_version="doc14-gepa-metric-v1",
        before_held_out_score=0.5,
        after_held_out_score=0.8,
    )
    assert gate_small["promotionAllowed"] is False

    big_bundles, big_revs, big_hashes, big_bytes, big_spans = [], {}, {}, {}, {}
    for i in range(30):
        b, r, h, m, s = _mk_bundle_and_env(f"q{i:02d}", f"scripts/atlas/f{i:02d}.mjs")
        big_bundles.append(b)
        big_revs.update(r)
        big_hashes.update(h)
        big_bytes.update(m)
        big_spans.update(s)
    big_corpus = build_frozen_gepa_corpus_from_replays_v1(
        big_bundles,
        expected_source_revisions=big_revs,
        expected_chunk_hashes=big_hashes,
        source_bytes_by_ref=big_bytes,
        expected_chunk_spans=big_spans,
        train_ratio=0.5,
        val_ratio=0.1,
    )
    gate_ok = check_gepa_corpus_and_promotion_ready_v1(
        big_corpus,
        expected_corpus_checksum=big_corpus["corpusChecksum"],
        program_version="gepa-prog-v1",
        metric_version="doc14-gepa-metric-v1",
        before_held_out_score=0.5,
        after_held_out_score=0.8,
        approval_receipt={
            "schema": "atlas.gepa-promotion-approval.v1",
            "decision": "APPROVE",
            "reviewerRef": "reviewer:human-op",
            "approvalEvidenceRef": "review-record:gepa-v1",
            "datasetChecksum": big_corpus["corpusChecksum"],
            "programVersion": "gepa-prog-v1",
            "metricVersion": "doc14-gepa-metric-v1",
            "beforeHeldOutScore": 0.5,
            "afterHeldOutScore": 0.8,
        },
        approval_verifier=lambda receipt, claim: receipt.get("reviewerRef") == "reviewer:human-op",
    )
    assert gate_ok["promotionAllowed"] is True


def test_gepa_gate_does_not_trust_reviewer_string_without_independent_verifier() -> None:
    bundles, revs, hashes, bytes_map, spans = [], {}, {}, {}, {}
    for qid, source_ref in (("q1", "scripts/atlas/f1.mjs"), ("q2", "scripts/atlas/f2.mjs"), ("q3", "scripts/atlas/f3.mjs")):
        bundle, row_revs, row_hashes, row_bytes, row_spans = _mk_bundle_and_env(qid, source_ref)
        bundles.append(bundle)
        revs.update(row_revs)
        hashes.update(row_hashes)
        bytes_map.update(row_bytes)
        spans.update(row_spans)
    corpus = build_frozen_gepa_corpus_from_replays_v1(
        bundles,
        expected_source_revisions=revs,
        expected_chunk_hashes=hashes,
        source_bytes_by_ref=bytes_map,
        expected_chunk_spans=spans,
    )
    receipt = {
        "schema": "atlas.gepa-promotion-approval.v1",
        "decision": "APPROVE",
        "reviewerRef": "reviewer:human-op",
        "approvalEvidenceRef": "review-record:gepa-v1",
        "datasetChecksum": corpus["corpusChecksum"],
        "programVersion": "gepa-prog-v1",
        "metricVersion": "doc14-gepa-metric-v1",
        "beforeHeldOutScore": 0.5,
        "afterHeldOutScore": 0.8,
    }
    denied = check_gepa_corpus_and_promotion_ready_v1(
        corpus,
        expected_corpus_checksum=corpus["corpusChecksum"],
        program_version="gepa-prog-v1",
        metric_version="doc14-gepa-metric-v1",
        before_held_out_score=0.5,
        after_held_out_score=0.8,
        approval_receipt=receipt,
        approval_verifier=lambda _receipt, _claim: False,
    )
    assert denied["promotionAllowed"] is False
    assert "AWAITING_INDEPENDENT_PROMOTION_APPROVAL" in denied["reasons"]


def test_gepa_gate_rejects_candidate_context_source_leakage_across_splits() -> None:
    bundles, revs, hashes, bytes_map, spans = [], {}, {}, {}, {}
    for qid, source_ref in (("q1", "scripts/atlas/f1.mjs"), ("q2", "scripts/atlas/f2.mjs")):
        bundle, row_revs, row_hashes, row_bytes, row_spans = _mk_bundle_and_env(
            qid, source_ref, shared_candidate_ref="scripts/atlas/shared-distractor.mjs"
        )
        bundles.append(bundle)
        revs.update(row_revs)
        hashes.update(row_hashes)
        bytes_map.update(row_bytes)
        spans.update(row_spans)

    with pytest.raises(ValueError, match="GEPA_HELD_OUT_SPLIT_EMPTY"):
        build_frozen_gepa_corpus_from_replays_v1(
            bundles,
            expected_source_revisions=revs,
            expected_chunk_hashes=hashes,
            source_bytes_by_ref=bytes_map,
            expected_chunk_spans=spans,
        )


def test_gepa_promotion_gate_rechecks_frozen_checksum_and_counts() -> None:
    bundles, revs, hashes, bytes_map, spans = [], {}, {}, {}, {}
    for qid, source_ref in (("q1", "scripts/atlas/f1.mjs"), ("q2", "scripts/atlas/f2.mjs"), ("q3", "scripts/atlas/f3.mjs")):
        bundle, row_revs, row_hashes, row_bytes, row_spans = _mk_bundle_and_env(qid, source_ref)
        bundles.append(bundle)
        revs.update(row_revs)
        hashes.update(row_hashes)
        bytes_map.update(row_bytes)
        spans.update(row_spans)
    corpus = build_frozen_gepa_corpus_from_replays_v1(
        bundles,
        expected_source_revisions=revs,
        expected_chunk_hashes=hashes,
        source_bytes_by_ref=bytes_map,
        expected_chunk_spans=spans,
    )
    corpus["splits"]["held_out"][0]["queryText"] = "tampered after freeze"
    with pytest.raises(ValueError, match="GEPA_CORPUS_CHECKSUM_MISMATCH"):
        check_gepa_corpus_and_promotion_ready_v1(
            corpus,
            expected_corpus_checksum=corpus["corpusChecksum"],
            program_version="gepa-prog-v1",
            metric_version="doc14-gepa-metric-v1",
            before_held_out_score=0.5,
            after_held_out_score=0.8,
        )


def test_build_frozen_gepa_corpus_rejects_same_source_group_or_duplicate() -> None:
    b1, r1, h1, m1, s1 = _mk_bundle_and_env("q1", "scripts/atlas/shared.mjs")
    with pytest.raises(ValueError, match="GEPA_DUPLICATE_QUERY_ID"):
        build_frozen_gepa_corpus_from_replays_v1(
            [b1, b1],
            expected_source_revisions=r1,
            expected_chunk_hashes=h1,
            source_bytes_by_ref=m1,
            expected_chunk_spans=s1,
        )
    b2 = copy.deepcopy(b1) if False else build_versioned_replay_bundle_v1(
        query_id="q2",
        query_text="Question q2?",
        feature_definitions=b1["featureDefinitions"],
        candidates=b1["ordinalMap"],
        feature_matrix=b1["featureMatrix"],
        presence_mask=b1["presenceMask"],
        tuple_provenance=b1["tupleProvenance"],
        relevance_grades=b1["relevanceGrades"],
        quote_checks=b1["quoteChecks"],
    )
    with pytest.raises(ValueError, match="GEPA_HELD_OUT_SPLIT_EMPTY"):
        build_frozen_gepa_corpus_from_replays_v1(
            [b1, b2],
            expected_source_revisions=r1,
            expected_chunk_hashes=h1,
            source_bytes_by_ref=m1,
            expected_chunk_spans=s1,
        )


def test_simba_frozen_corpus_tournament_offline_with_dummylm(tmp_path) -> None:
    import dspy

    bundles, revs, hashes, bytes_map, spans = [], {}, {}, {}, {}
    for qid, source_ref in (
        ("q1", "scripts/atlas/f1.mjs"),
        ("q2", "scripts/atlas/f2.mjs"),
        ("q3", "scripts/atlas/f3.mjs"),
        ("q4", "scripts/atlas/f4.mjs"),
    ):
        bundle, row_revs, row_hashes, row_bytes, row_spans = _mk_bundle_and_env(qid, source_ref)
        bundles.append(bundle)
        revs.update(row_revs)
        hashes.update(row_hashes)
        bytes_map.update(row_bytes)
        spans.update(row_spans)

    corpus = build_frozen_gepa_corpus_from_replays_v1(
        bundles,
        expected_source_revisions=revs,
        expected_chunk_hashes=hashes,
        source_bytes_by_ref=bytes_map,
        expected_chunk_spans=spans,
    )

    dummy_responses = [
        {
            "recommendation": "Inspect grounded source span",
            "cited_chunk_id": row["expectedChunkId"],
            "exact_quote": row["expectedQuote"],
        }
        for row in (corpus["splits"]["held_out"] + corpus["splits"]["train"] * 12)
    ]
    lm = dspy.utils.DummyLM(dummy_responses)
    save_file = tmp_path / "atlas-toolhop-simba-v1.json"

    result = run_simba_frozen_corpus_tournament_v1(
        corpus,
        expected_corpus_checksum=corpus["corpusChecksum"],
        program_factory=lambda: dspy.Predict(AceGroundedRecommendationSignature),
        lm=lm,
        bsize=2,
        num_candidates=2,
        max_steps=1,
        max_demos=1,
        save_path=str(save_file),
    )

    assert result["schema"] == "atlas.simba-frozen-corpus-tournament.v1"
    assert result["optimizer"] == "dspy.SIMBA"
    assert result["canonicalAuthority"] is False
    assert result["writesPerformed"] is False
    assert result["afterHeldOutScore"] >= 0.0
    assert result["gate"]["promotionAllowed"] is False
    assert "AWAITING_INDEPENDENT_PROMOTION_APPROVAL" in result["gate"]["reasons"]
    assert result["gate"]["canPromoteOntologyRelations"] is False
    assert save_file.is_file()
