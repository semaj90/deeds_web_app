"""Task-bound ACE prefill packets and human-review handoff for QLoRA.

This is an offline/proposal bridge. It consumes an already sealed ContextManifest
and its independently read-back rows, attaches unsupervised features as hints,
and emits review candidates. It never invents grades or writes to a datastore.
"""
from __future__ import annotations

import hashlib
import json
import math
import re
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any, Mapping, Sequence

from .ace_compiler import compile_ace_packet_from_proposal
from atlas_graph_runtime.doc14_bounded_rlm_recommender_v1 import validate_ace_context_readback_rows_v1

_SHA256 = re.compile(r"^(?:sha256:)?[a-f0-9]{64}$")
_TASK_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$")
_UNSUPERVISED_FIELDS = {
    "clusterId", "clusterRevision", "topicIds", "domainId",
    "domainModelRevision", "pagerankScore", "prefillScore",
    "eg2ModelId", "eg2PromptRevision", "eg2RepresentationId",
    "eg2FileDocumentKey", "oboConceptIds", "oboOntologyRevision",
}


def _canonical_json(value: Any) -> str:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False)


def _valid_revision(value: Any, label: str) -> str:
    if not isinstance(value, str) or not _SHA256.fullmatch(value):
        raise ValueError(f"{label}_MUST_BE_SHA256")
    return value if value.startswith("sha256:") else f"sha256:{value}"


def _feature_map(value: Mapping[str, Any] | None) -> dict[str, Any]:
    features = dict(value or {})
    unknown = sorted(set(features) - _UNSUPERVISED_FIELDS)
    if unknown:
        raise ValueError(f"UNSUPPORTED_UNSUPERVISED_FEATURES:{','.join(unknown)}")
    for key, item in features.items():
        if key in {"pagerankScore", "prefillScore"}:
            if isinstance(item, bool) or not isinstance(item, (int, float)) or not math.isfinite(float(item)):
                raise ValueError(f"INVALID_NUMERIC_FEATURE:{key}")
        elif key in {"topicIds", "oboConceptIds"}:
            if not isinstance(item, list) or len(item) > 32 or any(not isinstance(v, str) or not v.strip() for v in item):
                raise ValueError("INVALID_TOPIC_IDS" if key == "topicIds" else "INVALID_OBO_CONCEPT_IDS")
        elif not isinstance(item, str) or not item.strip():
            raise ValueError(f"INVALID_UNSUPERVISED_FEATURE:{key}")
    return features


def build_task_prefill_ace_qlora_packet_v1(
    *,
    task_id: str,
    query: str,
    concept_id: str,
    instruction: str,
    context_manifest: Mapping[str, Any],
    readback_rows: Sequence[Mapping[str, Any]],
    unsupervised_features_by_source: Mapping[str, Mapping[str, Any]] | None = None,
    domain: str = "general",
    created_at: str,
) -> dict[str, Any]:
    """Build a sealed ACE JSON packet plus ungraded, human-review QLoRA candidates.

    `readback_rows` must be the selected rows returned by the existing ACE/PG18
    readback owner. Text is used only to verify its supplied chunk hash and is
    never copied into the returned packet.
    """
    if not isinstance(task_id, str) or not _TASK_ID.fullmatch(task_id):
        raise ValueError("INVALID_TASK_ID")
    if not isinstance(query, str) or not query.strip() or len(query.encode("utf-8")) > 4096:
        raise ValueError("INVALID_QUERY")
    if not isinstance(concept_id, str) or not concept_id.strip():
        raise ValueError("INVALID_CONCEPT_ID")
    if not isinstance(instruction, str) or not instruction.strip() or len(instruction.encode("utf-8")) > 2048:
        raise ValueError("INVALID_INSTRUCTION")
    if not isinstance(created_at, str) or not created_at.strip():
        raise ValueError("CREATED_AT_REQUIRED_FOR_DETERMINISM")

    manifest, verified_rows = validate_ace_context_readback_rows_v1(
        records=[dict(row) for row in readback_rows],
        context_manifest=context_manifest,
        max_chunks=20,
    )
    identity_checksum = manifest.get("identityChecksum")
    if not isinstance(identity_checksum, str) or not re.fullmatch(r"[a-f0-9]{64}", identity_checksum):
        raise ValueError("INVALID_CONTEXT_MANIFEST_IDENTITY_CHECKSUM")
    v1 = manifest.get("v1")
    if not isinstance(v1, Mapping):
        raise ValueError("CONTEXT_MANIFEST_V1_BODY_REQUIRED")
    if v1.get("query", "").strip() != query.strip():
        raise ValueError("CONTEXT_MANIFEST_QUERY_MISMATCH")
    identity = manifest["identityInput"]
    task_binding = identity.get("taskBinding")
    if task_binding is not None and task_binding.get("logicalTaskKey") != task_id:
        raise ValueError("CONTEXT_MANIFEST_TASK_BINDING_MISMATCH")
    workspace_revision = _valid_revision(v1.get("workspaceRevision"), "WORKSPACE_REVISION")
    selected = v1.get("selectedNodeKeys")
    evidence_refs = v1.get("evidenceRefs")
    if not isinstance(selected, list) or not selected or any(not isinstance(x, str) or not x for x in selected):
        raise ValueError("CONTEXT_MANIFEST_SELECTED_KEYS_REQUIRED")
    if not isinstance(evidence_refs, list) or not evidence_refs or any(not isinstance(x, str) or not x for x in evidence_refs):
        raise ValueError("CONTEXT_MANIFEST_EVIDENCE_REFS_REQUIRED")

    features = unsupervised_features_by_source or {}
    rows_by_key: dict[str, Mapping[str, Any]] = {}
    for row in verified_rows:
        key = row.get("manifestNodeKey")
        if isinstance(key, str):
            if key in rows_by_key:
                raise ValueError("DUPLICATE_MANIFEST_READBACK_KEY")
            rows_by_key[key] = row
    if set(selected) - set(rows_by_key):
        raise ValueError("CONTEXT_MANIFEST_READBACK_ROWS_MISSING")

    compiled: list[dict[str, Any]] = []
    review_candidates: list[dict[str, Any]] = []
    manifest_refs = sorted(set(evidence_refs))
    for node_key in selected:
        row = rows_by_key[node_key]
        if row.get("lineageMembershipStatus") != "EXACT_SINGLE_MEMBER":
            raise ValueError("ACE_READBACK_REQUIRES_EXACT_SINGLE_MEMBER")
        source_ref = row.get("sourceRef")
        if not isinstance(source_ref, str) or source_ref not in manifest_refs:
            raise ValueError("READBACK_SOURCE_NOT_IN_CONTEXT_MANIFEST")
        source_revision = _valid_revision(row.get("sourceRevision"), "SOURCE_REVISION")
        row_workspace = _valid_revision(row.get("workspaceRevision"), "WORKSPACE_REVISION")
        if row_workspace != workspace_revision:
            raise ValueError("READBACK_WORKSPACE_REVISION_MISMATCH")
        chunk_id = row.get("chunkId")
        if not isinstance(chunk_id, str) or not chunk_id.strip():
            raise ValueError("READBACK_CHUNK_ID_REQUIRED")
        chunk_sha_raw = row.get("chunkSha256")
        if not isinstance(chunk_sha_raw, str) or not re.fullmatch(r"[a-f0-9]{64}", chunk_sha_raw):
            raise ValueError("CHUNK_SHA256_MUST_BE_HEX")
        chunk_sha = f"sha256:{chunk_sha_raw}"
        text = row.get("text")
        if text is not None:
            if not isinstance(text, str) or "sha256:" + hashlib.sha256(text.encode("utf-8")).hexdigest() != chunk_sha:
                raise ValueError("READBACK_CHUNK_HASH_MISMATCH")
        row_features = _feature_map(features.get(source_ref))

        manifest_for_compiler = {"checksum": identity_checksum, "evidenceRefs": [source_ref]}
        proposal = {
            "schema": "atlas.ace-packet-proposal.v1",
            "taskId": task_id,
            "conceptId": concept_id,
            "evidenceRefs": [source_ref],
            "instruction": instruction,
            "contextManifestChecksum": identity_checksum,
        }
        ace_packet = compile_ace_packet_from_proposal(
            proposal,
            context_manifest=manifest_for_compiler,
            domain=domain,
            created_at=created_at,
        )
        candidate_key_digest = hashlib.sha256(_canonical_json({
            "taskId": task_id,
            "contextManifestChecksum": identity_checksum,
            "chunkId": chunk_id,
            "sourceRef": source_ref,
            "sourceRevision": source_revision,
        }).encode("utf-8")).hexdigest()[:24]
        review_candidate_key = f"ace:review:{candidate_key_digest}"
        compiled.append({
            "packet": ace_packet,
            "candidatePacketKey": review_candidate_key,
            "sourceRef": source_ref,
            "chunkId": chunk_id,
            "chunkSha256": chunk_sha,
            "sourceRevision": source_revision,
            "workspaceRevision": workspace_revision,
            "unsupervisedFeatures": row_features,
            "featureUse": "PREFILL_HINT_ONLY_NOT_A_LABEL_OR_AUTHORITY",
        })
        review_candidates.append({
            "queryGroupId": task_id,
            "query": query.strip(),
            "candidatePacketKey": review_candidate_key,
            "acePacketId": ace_packet["packet_id"],
            "sourceRef": source_ref,
            "sourceRevision": source_revision,
            "workspaceRevision": workspace_revision,
            "evidenceRef": source_ref,
            "grade": None,
            "reviewerKind": None,
            "reviewerId": None,
            "reviewStatus": "AWAITING_HUMAN_REVIEW",
        })

    body = {
        "schema": "atlas.task-prefill-ace-qlora-packet.v1",
        "taskId": task_id,
        "contextManifestChecksum": identity_checksum,
        "workspaceRevision": workspace_revision,
        "query": query.strip(),
        "instruction": instruction.strip(),
        "canonicalAuthority": False,
        "writesPerformed": False,
        "hiddenStatePersisted": False,
        "trainingStatus": "REVIEW_CANDIDATES_ONLY",
        "unsupervisedFeaturesAreLabels": False,
        "acePackets": compiled,
        "qloraReviewCandidates": review_candidates,
    }
    body["checksum"] = "sha256:" + hashlib.sha256(_canonical_json(body).encode("utf-8")).hexdigest()
    return body


def verify_task_prefill_ace_qlora_packet_v1(packet: Mapping[str, Any]) -> bool:
    """Verify outer packet checksum and non-promotion invariants."""
    if packet.get("schema") != "atlas.task-prefill-ace-qlora-packet.v1":
        return False
    if packet.get("canonicalAuthority") is not False or packet.get("writesPerformed") is not False:
        return False
    if packet.get("trainingStatus") != "REVIEW_CANDIDATES_ONLY" or packet.get("unsupervisedFeaturesAreLabels") is not False:
        return False
    expected = packet.get("checksum")
    if not isinstance(expected, str) or not _SHA256.fullmatch(expected):
        return False
    body = {k: v for k, v in packet.items() if k != "checksum"}
    actual = "sha256:" + hashlib.sha256(_canonical_json(body).encode("utf-8")).hexdigest()
    return actual == expected


def make_human_reviewed_qlora_sample_v1(
    packet: Mapping[str, Any], *, candidate_packet_key: str, grade: int, reviewer_id: str,
) -> dict[str, Any]:
    """Convert one reviewed candidate into the existing strict QLoRA sample schema."""
    if not verify_task_prefill_ace_qlora_packet_v1(packet):
        raise ValueError("TASK_PREFILL_PACKET_CHECKSUM_OR_STATUS_INVALID")
    if isinstance(grade, bool) or not isinstance(grade, int) or not 0 <= grade <= 3:
        raise ValueError("HUMAN_GRADE_MUST_BE_INTEGER_0_TO_3")
    if not isinstance(reviewer_id, str) or not reviewer_id.strip():
        raise ValueError("HUMAN_REVIEWER_ID_REQUIRED")
    matches = [row for row in packet.get("qloraReviewCandidates", []) if row.get("candidatePacketKey") == candidate_packet_key]
    if len(matches) != 1:
        raise ValueError("QLORA_REVIEW_CANDIDATE_NOT_UNIQUE")
    candidate = matches[0]
    if candidate.get("reviewStatus") != "AWAITING_HUMAN_REVIEW":
        raise ValueError("QLORA_CANDIDATE_NOT_AWAITING_REVIEW")
    sample = {
        "query_group_id": candidate["queryGroupId"],
        "query": candidate["query"],
        "candidate_packet_key": candidate["candidatePacketKey"],
        "source_ref": candidate["sourceRef"],
        "source_revision": candidate["sourceRevision"],
        "workspace_revision": candidate["workspaceRevision"],
        "evidence_ref": candidate["evidenceRef"],
        "grade": grade,
        "reviewer_kind": "HUMAN",
        "reviewer_id": reviewer_id.strip(),
    }
    try:
        from atlas_corpus_lib.schema_validator_qlora import QloraTrainingSampleV1
    except ImportError:
        from atlas_corpus_lib.atlas_corpus_lib.schema_validator_qlora import QloraTrainingSampleV1
    return QloraTrainingSampleV1.model_validate(sample).model_dump(mode="json")


_COLAB_REQUIRED_FIELDS = (
    "id", "instruction", "input", "output", "split", "group", "reviewer",
    "schema", "candidate_packet_key", "source_ref", "source_revision", "workspace_revision",
    "grade", "reviewer_kind",
)
_COLAB_VALID_SPLITS = ("train", "val", "test")
_DEFAULT_GRADE_LABELS: dict[int, str] = {
    0: "grade_0_irrelevant",
    1: "grade_1_tangential",
    2: "grade_2_relevant",
    3: "grade_3_exact_evidence",
}
_FORBIDDEN_THOUGHT_RE = re.compile(
    r"(?:hiddenThoughts|chainOfThought|reasoning_content|kv_cache|device_ptr|Reward\s*:)",
    re.IGNORECASE,
)


def make_colab_reviewed_example_v1(
    packet: Mapping[str, Any],
    *,
    candidate_packet_key: str,
    grade: int,
    reviewer_id: str,
    split: str,
    instruction: str | None = None,
    label_map: Mapping[int, str] | None = None,
) -> dict[str, Any]:
    """Convert one human-reviewed packet candidate into a Colab reviewed_examples.jsonl row.

    Delegates first to `make_human_reviewed_qlora_sample_v1` so every packet checksum,
    non-promotion invariant, `QloraTrainingSampleV1` schema check, and human-reviewer
    requirement is enforced before building the notebook row.
    """
    if split not in _COLAB_VALID_SPLITS:
        raise ValueError("COLAB_SPLIT_MUST_BE_TRAIN_VAL_OR_TEST")

    sample = make_human_reviewed_qlora_sample_v1(
        packet,
        candidate_packet_key=candidate_packet_key,
        grade=grade,
        reviewer_id=reviewer_id,
    )

    resolved_labels = dict(_DEFAULT_GRADE_LABELS if label_map is None else label_map)
    output_label = resolved_labels.get(sample["grade"])
    if not isinstance(output_label, str) or not output_label.strip():
        raise ValueError("COLAB_LABEL_MISSING_FOR_GRADE")
    output_label = output_label.strip()
    if _FORBIDDEN_THOUGHT_RE.search(output_label):
        raise ValueError("FORBIDDEN_THOUGHT_OR_REWARD_IN_EXAMPLE")

    ace_matches = [
        entry for entry in packet.get("acePackets", [])
        if entry.get("candidatePacketKey") == candidate_packet_key
    ]
    if len(ace_matches) != 1:
        raise ValueError("ACE_PACKET_ENTRY_NOT_UNIQUE")
    ace_entry = ace_matches[0]
    resolved_instruction = str(
        instruction if instruction is not None else packet.get("instruction", "")
    ).strip()
    if not resolved_instruction:
        raise ValueError("ACE_PACKET_INSTRUCTION_REQUIRED")

    hints = ace_entry.get("unsupervisedFeatures") or {}
    input_payload: dict[str, Any] = {
        "query": sample["query"],
        "sourceRef": sample["source_ref"],
        "sourceRevision": sample["source_revision"],
        "workspaceRevision": sample["workspace_revision"],
        "chunkId": ace_entry["chunkId"],
        "chunkSha256": ace_entry["chunkSha256"],
    }
    for hint_key in ("eg2ModelId", "eg2PromptRevision", "eg2RepresentationId", "eg2FileDocumentKey", "oboConceptIds", "oboOntologyRevision"):
        if hint_key in hints:
            input_payload[hint_key] = hints[hint_key]
    input_text = _canonical_json(input_payload)

    if _FORBIDDEN_THOUGHT_RE.search(resolved_instruction) or _FORBIDDEN_THOUGHT_RE.search(input_text):
        raise ValueError("FORBIDDEN_THOUGHT_OR_REWARD_IN_EXAMPLE")

    row: dict[str, Any] = {
        "id": f"{sample['query_group_id']}::{sample['candidate_packet_key']}",
        "instruction": resolved_instruction,
        "input": input_text,
        "output": output_label,
        "split": split,
        "group": sample["query_group_id"],
        "reviewer": sample["reviewer_id"],
        "schema": "atlas.colab-reviewed-example.v1",
        "candidate_packet_key": sample["candidate_packet_key"],
        "source_ref": sample["source_ref"],
        "source_revision": sample["source_revision"],
        "workspace_revision": sample["workspace_revision"],
        "grade": sample["grade"],
        "reviewer_kind": sample["reviewer_kind"],
    }
    if "eg2RepresentationId" in hints:
        row["eg2_representation_id"] = hints["eg2RepresentationId"]
    if "oboConceptIds" in hints:
        row["obo_concept_ids"] = list(hints["oboConceptIds"])
    return row


def validate_colab_reviewed_examples_v1(
    rows: Sequence[Mapping[str, Any]],
    *,
    min_rows: int = 200,
    min_per_class: int = 30,
) -> dict[str, Any]:
    """Fail-closed validator mirroring Parent_Atlas_RTXPRO6000_QLoRA_Autoresearch_Colab_v2.ipynb data_gate."""
    reasons: Counter[str] = Counter()
    for r in rows:
        if any(not str(r.get(k, "")).strip() for k in _COLAB_REQUIRED_FIELDS):
            reasons["MISSING_REQUIRED_FIELD"] += 1
        if r.get("split") not in _COLAB_VALID_SPLITS:
            reasons["BAD_SPLIT"] += 1
        if r.get("schema") != "atlas.colab-reviewed-example.v1":
            reasons["BAD_REVIEWED_EXAMPLE_SCHEMA"] += 1
        if not isinstance(r.get("candidate_packet_key"), str) or len(r["candidate_packet_key"].strip()) < 8:
            reasons["CANONICAL_CANDIDATE_ID_REQUIRED"] += 1
        if not isinstance(r.get("source_ref"), str) or not r["source_ref"].strip():
            reasons["SOURCE_REF_REQUIRED"] += 1
        for field in ("source_revision", "workspace_revision"):
            if not isinstance(r.get(field), str) or not re.fullmatch(r"sha256:[a-f0-9]{64}", r[field]):
                reasons[f"{field.upper()}_MUST_BE_SHA256"] += 1
        grade = r.get("grade")
        if isinstance(grade, bool) or not isinstance(grade, int) or not 0 <= grade <= 3:
            reasons["HUMAN_GRADE_MUST_BE_INTEGER_0_TO_3"] += 1
        if r.get("reviewer_kind") != "HUMAN":
            reasons["HUMAN_REVIEWER_REQUIRED"] += 1
        if re.search(r"Reward\s*:", str(r.get("output", "")), re.I):
            reasons["OUTPUT_CONTAINS_REWARD"] += 1
        if any(
            _FORBIDDEN_THOUGHT_RE.search(str(r.get(field, "")))
            for field in ("instruction", "input", "output")
        ):
            reasons["FORBIDDEN_THOUGHT_OR_RUNTIME_STATE"] += 1

    answers: dict[tuple[str, str], set[str]] = defaultdict(set)
    key_splits: dict[tuple[str, str], set[Any]] = defaultdict(set)
    group_splits: dict[Any, set[Any]] = defaultdict(set)
    source_ref_splits: dict[Any, set[Any]] = defaultdict(set)
    source_revision_splits: dict[Any, set[Any]] = defaultdict(set)
    ids: Counter[Any] = Counter()
    for r in rows:
        key = (str(r.get("instruction", "")).strip(), str(r.get("input", "")).strip())
        answers[key].add(str(r.get("output", "")).strip())
        key_splits[key].add(r.get("split"))
        group_splits[r.get("group")].add(r.get("split"))
        source_ref_splits[r.get("source_ref")].add(r.get("split"))
        source_revision_splits[r.get("source_revision")].add(r.get("split"))
        ids[r.get("id")] += 1

    reasons["CONTRADICTORY_DUPLICATE_INPUT"] += sum(len(v) > 1 for v in answers.values())
    reasons["SAME_INPUT_ACROSS_SPLITS"] += sum(len(v) > 1 for v in key_splits.values())
    reasons["GROUP_ACROSS_SPLITS"] += sum(len(v) > 1 for k, v in group_splits.items() if k)
    reasons["SOURCE_REF_ACROSS_SPLITS"] += sum(len(v) > 1 for k, v in source_ref_splits.items() if k)
    reasons["SOURCE_REVISION_ACROSS_SPLITS"] += sum(len(v) > 1 for k, v in source_revision_splits.items() if k)
    reasons["DUPLICATE_ID"] += sum(n > 1 for k, n in ids.items() if k)

    classes = Counter(str(r.get("output", "")).strip() for r in rows)
    if len(rows) < min_rows:
        reasons["TOO_FEW_ROWS"] += 1
    if len(classes) < 2:
        reasons["FEWER_THAN_TWO_CLASSES"] += 1
    reasons["CLASS_BELOW_FLOOR"] += sum(n < min_per_class for n in classes.values())
    for split_name in _COLAB_VALID_SPLITS:
        if not any(r.get("split") == split_name for r in rows):
            reasons[f"EMPTY_{split_name.upper()}_SPLIT"] += 1
    train_classes = {str(t.get("output", "")).strip() for t in rows if t.get("split") == "train"}
    if any(
        str(r.get("output", "")).strip() not in train_classes
        for r in rows
        if r.get("split") in ("val", "test")
    ):
        reasons["EVAL_CLASS_NOT_IN_TRAIN"] += 1

    active_reasons = {k: v for k, v in reasons.items() if v}
    canonical_lines = [_canonical_json(dict(r)) for r in sorted(rows, key=lambda x: str(x.get("id", "")))]
    digest = hashlib.sha256(
        ("\n".join(canonical_lines) + ("\n" if canonical_lines else "")).encode("utf-8")
    ).hexdigest()
    return {
        "schema": "atlas.colab-reviewed-examples-gate.v1",
        "status": "PASS" if not active_reasons else "BLOCKED",
        "rows": len(rows),
        "classes": len(classes),
        "reasons": active_reasons,
        "corpusSha256": f"sha256:{digest}",
    }


def export_colab_reviewed_examples_jsonl_v1(
    rows: Sequence[Mapping[str, Any]],
    output_path: str | Path,
    *,
    min_rows: int = 200,
    min_per_class: int = 30,
) -> dict[str, Any]:
    """Validate and write canonical data/reviewed_examples.jsonl; refuses to write if BLOCKED."""
    gate = validate_colab_reviewed_examples_v1(rows, min_rows=min_rows, min_per_class=min_per_class)
    if gate["status"] != "PASS":
        raise ValueError(f"COLAB_REVIEWED_EXPORT_BLOCKED:{','.join(sorted(gate['reasons']))}")
    sorted_rows = sorted((dict(r) for r in rows), key=lambda x: str(x["id"]))
    canonical_lines = [_canonical_json(r) for r in sorted_rows]
    target = Path(output_path)
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text("\n".join(canonical_lines) + "\n", encoding="utf-8", newline="\n")
    return {**gate, "outputPath": str(target), "written": True}
