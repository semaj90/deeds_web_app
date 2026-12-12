from __future__ import annotations

import hashlib

import pytest

from parent_atlas_learning.task_prefill_ace_qlora_packet_v1 import (
    build_task_prefill_ace_qlora_packet_v1,
    export_colab_reviewed_examples_jsonl_v1,
    make_colab_reviewed_example_v1,
    make_human_reviewed_qlora_sample_v1,
    validate_colab_reviewed_examples_v1,
    verify_task_prefill_ace_qlora_packet_v1,
)
from atlas_graph_runtime.doc14_bounded_rlm_recommender_v1 import _canonical_sha256_v1


def _fixture():
    text = "def search(): return 'evidence'\n"
    source_revision = "sha256:" + "a" * 64
    workspace_revision = "sha256:" + "b" * 64
    identity = {
        "selectedOrdinalSetChecksum": "1" * 64,
        "ordinalMapChecksum": "2" * 64,
        "retrievalPolicyRevision": "policy-v1",
        "acePlaybookRevision": "playbook-v1",
        "evidenceRevisions": {
            "sourceRevision": _canonical_sha256_v1({
                "schema": "atlas.ace-context-source-revision-set.v1", "revisions": [source_revision],
            }),
            "representationRevision": "rep-v1", "featureRevision": "sha256:" + "d" * 64,
            "ontologyRevision": "ontology-v1", "modelRevision": "model-v1",
            "promptTemplateRevision": "prompt-v1",
        },
    }
    v1 = {
        "schema": "atlas.context-manifest.v1", "requestId": "req-task-prefill-1",
        "snapshotId": "snapshot-task-prefill-1", "candidateBucket": 1, "candidateCount": 1,
        "tokenBudget": 2048, "query": "How does search verify evidence?",
        "producerRevision": "ace-producer-v1", "workspaceRevision": workspace_revision,
        "selectedNodeKeys": ["chunk-node-1"], "evidenceRefs": ["python/search.py"],
    }
    context = {
        "schema": "atlas.context-manifest.v2", "identityInput": identity, "v1": v1,
        "identityChecksum": _canonical_sha256_v1({
            "schema": "atlas.context-manifest-v2-identity.v1", "v1RequestId": v1["requestId"],
            "v1SnapshotId": v1["snapshotId"], "v1CandidateBucket": v1["candidateBucket"], **identity,
        }),
    }
    rows = [{
        "manifestNodeKey": "chunk-node-1",
        "chunkId": "chunk-1",
        "sourceRef": "python/search.py",
        "sourceRevision": source_revision,
        "workspaceRevision": workspace_revision,
        "chunkSha256": hashlib.sha256(text.encode()).hexdigest(),
        "text": text,
        "evidenceRefs": ["python/search.py"],
        "pgReadbackStatus": "PROVEN",
        "lineageMembershipStatus": "EXACT_SINGLE_MEMBER",
        "lineageRevisionStatus": "PROVEN",
    }]
    packet = build_task_prefill_ace_qlora_packet_v1(
        task_id="task-search-42",
        query="How does search verify evidence?",
        concept_id="atlas:retrieval-search",
        instruction="Review the cited implementation for this task.",
        context_manifest=context,
        readback_rows=rows,
        unsupervised_features_by_source={"python/search.py": {
            "clusterId": "cluster-7",
            "clusterRevision": "sha256:" + "e" * 64,
            "topicIds": ["retrieval", "evidence"],
            "pagerankScore": 0.71,
        }},
        created_at="2026-11-27T18:00:00Z",
    )
    return packet, context, rows


def test_builds_task_bound_ace_packet_and_ungraded_qlora_review_candidate():
    packet, _, _ = _fixture()
    assert verify_task_prefill_ace_qlora_packet_v1(packet)
    assert packet["taskId"] == "task-search-42"
    assert packet["trainingStatus"] == "REVIEW_CANDIDATES_ONLY"
    assert packet["unsupervisedFeaturesAreLabels"] is False
    assert packet["acePackets"][0]["unsupervisedFeatures"]["clusterId"] == "cluster-7"
    assert packet["qloraReviewCandidates"][0]["grade"] is None
    assert packet["qloraReviewCandidates"][0]["reviewStatus"] == "AWAITING_HUMAN_REVIEW"
    assert "text" not in packet["acePackets"][0]
    assert packet["writesPerformed"] is False


def test_human_review_conversion_uses_existing_qlora_sample_contract():
    packet, _, _ = _fixture()
    candidate_key = packet["qloraReviewCandidates"][0]["candidatePacketKey"]
    sample = make_human_reviewed_qlora_sample_v1(
        packet, candidate_packet_key=candidate_key, grade=3, reviewer_id="reviewer:one",
    )
    assert sample["query_group_id"] == "task-search-42"
    assert sample["reviewer_kind"] == "HUMAN"
    assert sample["grade"] == 3


def test_same_source_multiple_chunks_receive_distinct_review_keys():
    _, context, rows = _fixture()
    context["v1"]["selectedNodeKeys"] = ["chunk-node-1", "chunk-node-2"]
    context["v1"]["candidateCount"] = 2
    second_text = "def rerank(): return 'candidate'\n"
    second = dict(rows[0])
    second.update(
        manifestNodeKey="chunk-node-2",
        chunkId="chunk-2",
        chunkSha256=hashlib.sha256(second_text.encode()).hexdigest(),
        text=second_text,
    )
    packet = build_task_prefill_ace_qlora_packet_v1(
        task_id="task-search-42", query="How does search verify evidence?",
        concept_id="atlas:retrieval-search", instruction="Review the cited implementation for this task.",
        context_manifest=context, readback_rows=[*rows, second], created_at="2026-11-27T18:00:00Z",
    )
    candidates = packet["qloraReviewCandidates"]
    assert candidates[0]["candidatePacketKey"] != candidates[1]["candidatePacketKey"]
    assert candidates[0]["acePacketId"] == candidates[1]["acePacketId"]


@pytest.mark.parametrize("change, error", [
    (lambda ctx, rows: (ctx.update(schema="atlas.context-manifest.v1"), rows), "CONTEXT_MANIFEST_V2_REQUIRED"),
    (lambda ctx, rows: (rows[0].update(pgReadbackStatus="MISSING"), rows), "ACE_CONTEXT_ROW_NOT_VERIFIED"),
    (lambda ctx, rows: (rows[0].update(workspaceRevision="sha256:" + "f" * 64), rows), "READBACK_WORKSPACE_REVISION_MISMATCH"),
])
def test_fail_closed_on_manifest_or_readback_mismatch(change, error):
    packet, _, _ = _fixture()
    # Reconstruct a fully valid manifest so the mutation reaches the intended boundary.
    source_revision = "sha256:" + "a" * 64
    identity = {
        "selectedOrdinalSetChecksum": "1" * 64, "ordinalMapChecksum": "2" * 64,
        "retrievalPolicyRevision": "policy-v1", "acePlaybookRevision": "playbook-v1",
        "evidenceRevisions": {
            "sourceRevision": _canonical_sha256_v1({
                "schema": "atlas.ace-context-source-revision-set.v1", "revisions": [source_revision],
            }),
            "representationRevision": "rep-v1", "featureRevision": "feat-v1",
            "ontologyRevision": "ontology-v1", "modelRevision": "model-v1", "promptTemplateRevision": "prompt-v1",
        },
    }
    v1 = {
        "schema": "atlas.context-manifest.v1", "requestId": "req-1", "snapshotId": "snap-1",
        "candidateBucket": 1, "candidateCount": 1, "tokenBudget": 1024, "query": "query",
        "producerRevision": "producer-v1", "workspaceRevision": packet["workspaceRevision"],
        "selectedNodeKeys": ["chunk-node-1"], "evidenceRefs": ["python/search.py"],
    }
    context = {
        "schema": "atlas.context-manifest.v2", "identityInput": identity, "v1": v1,
        "identityChecksum": _canonical_sha256_v1({
            "schema": "atlas.context-manifest-v2-identity.v1", "v1RequestId": v1["requestId"],
            "v1SnapshotId": v1["snapshotId"], "v1CandidateBucket": v1["candidateBucket"], **identity,
        }),
    }
    text = "def search(): return 'evidence'\n"
    row = {
        "manifestNodeKey": "chunk-node-1", "chunkId": "chunk-1",
        "sourceRef": "python/search.py", "sourceRevision": source_revision,
        "workspaceRevision": packet["workspaceRevision"],
        "chunkSha256": hashlib.sha256(text.encode()).hexdigest(), "text": text,
        "evidenceRefs": ["python/search.py"],
        "pgReadbackStatus": "PROVEN", "lineageMembershipStatus": "EXACT_SINGLE_MEMBER",
        "lineageRevisionStatus": "PROVEN",
    }
    rows = [row]
    change(context, rows)
    with pytest.raises(ValueError, match=error):
        build_task_prefill_ace_qlora_packet_v1(
            task_id="task-search-42", query="query", concept_id="atlas:retrieval",
            instruction="Review evidence", context_manifest=context,
            readback_rows=rows, created_at="2026-11-27T18:00:00Z",
        )


def test_unsupervised_scores_cannot_be_injected_as_training_labels_and_packet_tamper_fails():
    packet, context, rows = _fixture()
    candidate_key = packet["qloraReviewCandidates"][0]["candidatePacketKey"]
    with pytest.raises(ValueError, match="UNSUPPORTED_UNSUPERVISED_FEATURES"):
        build_task_prefill_ace_qlora_packet_v1(
            task_id="task-search-42", query="How does search verify evidence?", concept_id="atlas:retrieval",
            instruction="Review evidence", context_manifest=context,
            readback_rows=rows,
            unsupervised_features_by_source={"python/search.py": {"grade": 3}},
            created_at="2026-11-27T18:00:00Z",
        )
    packet["qloraReviewCandidates"][0]["grade"] = 3
    assert not verify_task_prefill_ace_qlora_packet_v1(packet)
    with pytest.raises(ValueError, match="TASK_PREFILL_PACKET_CHECKSUM_OR_STATUS_INVALID"):
        make_human_reviewed_qlora_sample_v1(packet, candidate_packet_key=candidate_key, grade=3, reviewer_id="reviewer:one")


def test_qlora_packet_preserves_eg2_file_document_kv_and_obo_taxonomy_metadata():
    packet, context, rows = _fixture()
    enriched = build_task_prefill_ace_qlora_packet_v1(
        task_id="task-search-42",
        query="How does search verify evidence?",
        concept_id="atlas:retrieval",
        instruction="Review evidence",
        context_manifest=context,
        readback_rows=rows,
        unsupervised_features_by_source={
            "python/search.py": {
                "eg2ModelId": "google/embeddinggemma-2",
                "eg2PromptRevision": "embeddinggemma2.corpus-document.path-title-512.v1",
                "eg2RepresentationId": "semantic_768_eg2_trt_rtx_v1",
                "eg2FileDocumentKey": "title: python/search.py | text: search_admitted_chunks",
                "oboConceptIds": ["ATLAS:0001", "ATLAS:0007"],
                "oboOntologyRevision": "atlas-domain-and-language-terms-v1",
            }
        },
        created_at="2026-12-02T09:56:00Z",
    )
    assert verify_task_prefill_ace_qlora_packet_v1(enriched)
    hints = enriched["acePackets"][0]["unsupervisedFeatures"]
    assert hints["eg2ModelId"] == "google/embeddinggemma-2"
    assert hints["eg2RepresentationId"] == "semantic_768_eg2_trt_rtx_v1"
    assert hints["oboConceptIds"] == ["ATLAS:0001", "ATLAS:0007"]


def test_colab_reviewed_example_bridge_preserves_eg2_obo_and_rejects_bad_split_or_reward():
    _, context, rows = _fixture()
    enriched = build_task_prefill_ace_qlora_packet_v1(
        task_id="task-search-42",
        query="How does search verify evidence?",
        concept_id="atlas:retrieval",
        instruction="Classify retrieval candidate relevance.",
        context_manifest=context,
        readback_rows=rows,
        unsupervised_features_by_source={
            "python/search.py": {
                "eg2ModelId": "google/embeddinggemma-2",
                "eg2RepresentationId": "semantic_768_eg2_trt_rtx_v1",
                "oboConceptIds": ["ATLAS:0001"],
            }
        },
        created_at="2026-12-02T09:56:00Z",
    )
    candidate_key = enriched["qloraReviewCandidates"][0]["candidatePacketKey"]
    colab_row = make_colab_reviewed_example_v1(
        enriched,
        candidate_packet_key=candidate_key,
        grade=3,
        reviewer_id="reviewer:human-1",
        split="train",
    )
    for field in ("id", "instruction", "input", "output", "split", "group", "reviewer"):
        assert str(colab_row[field]).strip()
    assert colab_row["output"] == "grade_3_exact_evidence"
    assert colab_row["group"] == "task-search-42"
    assert colab_row["reviewer"] == "reviewer:human-1"
    assert colab_row["eg2_representation_id"] == "semantic_768_eg2_trt_rtx_v1"
    assert colab_row["obo_concept_ids"] == ["ATLAS:0001"]
    assert "def search():" not in colab_row["input"]

    with pytest.raises(ValueError, match="COLAB_SPLIT_MUST_BE_TRAIN_VAL_OR_TEST"):
        make_colab_reviewed_example_v1(
            enriched, candidate_packet_key=candidate_key, grade=3, reviewer_id="reviewer:human-1", split="dev"
        )
    with pytest.raises(ValueError, match="FORBIDDEN_THOUGHT_OR_REWARD_IN_EXAMPLE"):
        make_colab_reviewed_example_v1(
            enriched,
            candidate_packet_key=candidate_key,
            grade=3,
            reviewer_id="reviewer:human-1",
            split="train",
            label_map={3: "Reward: 1.0"},
        )


def test_colab_reviewed_examples_gate_blocks_violations_and_exports_when_pass(tmp_path):
    # Synthetic structure test with explicit reduced floors (min_rows=6, min_per_class=3) to test gate mechanics.
    valid_rows = [
        {"id": f"ex-{i}", "instruction": "Grade candidate.", "input": f"query-{i}", "output": "grade_0_irrelevant" if i % 2 == 0 else "grade_3_exact_evidence",
         "split": "train" if i < 4 else ("val" if i == 4 else "test"), "group": f"grp-{i}", "reviewer": "reviewer:human-1",
         "schema": "atlas.colab-reviewed-example.v1", "candidate_packet_key": f"packet-{i:08d}",
         "source_ref": f"src/review-{i}.ts", "source_revision": f"sha256:{i + 1:064x}",
         "workspace_revision": f"sha256:{i + 1:064x}", "grade": 0 if i % 2 == 0 else 3,
         "reviewer_kind": "HUMAN"}
        for i in range(6)
    ]
    # Ensure default 200-row floor fails closed and writes nothing.
    blocked_default = validate_colab_reviewed_examples_v1(valid_rows)
    assert blocked_default["status"] == "BLOCKED"
    assert "TOO_FEW_ROWS" in blocked_default["reasons"]
    out_blocked = tmp_path / "blocked.jsonl"
    with pytest.raises(ValueError, match="COLAB_REVIEWED_EXPORT_BLOCKED"):
        export_colab_reviewed_examples_jsonl_v1(valid_rows, out_blocked)
    assert not out_blocked.exists()

    # Cross-split group leakage must be blocked.
    leaked = [dict(r) for r in valid_rows]
    leaked[4]["group"] = leaked[0]["group"]
    leaked_gate = validate_colab_reviewed_examples_v1(leaked, min_rows=6, min_per_class=3)
    assert leaked_gate["status"] == "BLOCKED"
    assert leaked_gate["reasons"].get("GROUP_ACROSS_SPLITS") == 1

    # Forbidden thought/KV leakage must be blocked.
    thought_leak = [dict(r) for r in valid_rows]
    thought_leak[0]["input"] = "hiddenThoughts: secret"
    thought_gate = validate_colab_reviewed_examples_v1(thought_leak, min_rows=6, min_per_class=3)
    assert thought_gate["status"] == "BLOCKED"
    assert thought_gate["reasons"].get("FORBIDDEN_THOUGHT_OR_RUNTIME_STATE") == 1

    # Clean set passes and writes canonical JSONL.
    out_ok = tmp_path / "reviewed_examples.jsonl"
    receipt = export_colab_reviewed_examples_jsonl_v1(valid_rows, out_ok, min_rows=6, min_per_class=3)
    assert receipt["status"] == "PASS"
    assert receipt["written"] is True
    assert out_ok.is_file()
    lines = out_ok.read_text(encoding="utf-8").splitlines()
    assert len(lines) == 6

    missing_lineage = [dict(r) for r in valid_rows]
    missing_lineage[0].pop("source_revision")
    missing_lineage[1]["reviewer_kind"] = "MODEL"
    blocked_lineage = validate_colab_reviewed_examples_v1(missing_lineage, min_rows=6, min_per_class=3)
    assert blocked_lineage["status"] == "BLOCKED"
    assert "source_revision".upper() + "_MUST_BE_SHA256" in blocked_lineage["reasons"]
    assert blocked_lineage["reasons"].get("HUMAN_REVIEWER_REQUIRED") == 1

    revision_leak = [dict(r) for r in valid_rows]
    revision_leak[4]["source_revision"] = revision_leak[0]["source_revision"]
    revision_gate = validate_colab_reviewed_examples_v1(revision_leak, min_rows=6, min_per_class=3)
    assert revision_gate["status"] == "BLOCKED"
    assert revision_gate["reasons"].get("SOURCE_REVISION_ACROSS_SPLITS") == 1
