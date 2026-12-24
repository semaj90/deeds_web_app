"""Extend task-concept-labels-proposal-v1.json in place (proposal only, no database access).

Applies the operator's chat approval (review-level use only), moves SIMD-AUDIT-04 and TILE-04 labels from
parent group `gpu` to proposed `compute` (prior gpu membership kept as a separate facet), keeps LOG-07's
primary concept apart from its validation-blocker concept, and adds reusable concept definitions.
"""
import copy
import hashlib
import json
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
FILE = ROOT / "docs/reports/task-validation/task-concept-labels-proposal-v1.json"
BACKUP = ROOT / ".tmp/atlas/wave40-seven-task-pipeline-v1/task-concept-labels-proposal-v1.pre-extension.json"

APPROVAL = {
    "status": "APPROVED",
    "approvalScope": "REVIEW_LEVEL_ONLY",
    "reviewedBy": "operator-chat-approval-2026-12-23",
    "registryAdmission": False,
    "ordinal": None,
}

EXTRA = {  # per labelId: reusable definition fields
    "compute.parser_engine_parity": dict(
        preferredLabel="Parser engine parity",
        keywords=["parity", "native", "V8", "simdjson", "duplicate keys", "BOM", "fixture"],
        parentConcepts=["compute"], executionDevices=["cpu"],
        taskActions=["compare", "record_differences", "assert_equal"],
        relatedConcepts=["compute.simd_backend_parity", "encoding.utf8_validation"],
    ),
    "compute.simd_backend_parity": dict(
        preferredLabel="SIMD backend parity",
        keywords=["AVX2", "scalar", "haswell", "fallback", "forced backend", "parity"],
        parentConcepts=["compute"], executionDevices=["cpu"],
        taskActions=["force_backend", "compare", "assert_equal"],
        relatedConcepts=["compute.parser_engine_parity"],
    ),
    "retrieval.zero_result_remediation": dict(
        preferredLabel="Zero-result retrieval remediation",
        keywords=["0 rows returned", "qdrant search", "retrieval miss", "zero results"],
        parentConcepts=["retrieval"], executionDevices=["unspecified"],
        taskActions=["diagnose", "remediate", "show_results_return"],
        relatedConcepts=["retrieval.representation_binding"],
    ),
    "ranking.challenger_ownership": dict(
        preferredLabel="Ranking challenger ownership",
        keywords=["MLP", "challenger", "owner", "baseline", "duplicate authorities"],
        parentConcepts=["machine-learning"], executionDevices=["cpu"],
        taskActions=["select_owner", "demote_to_baseline"],
        relatedConcepts=["ranking.feature_layout_alignment"],
    ),
    "graph.experiment_receipt": dict(
        preferredLabel="Graph experiment receipt",
        keywords=["experiment receipt", "sampler", "split", "model checksum", "GraphSAGE"],
        parentConcepts=["graph"], executionDevices=["unspecified"],
        taskActions=["emit_receipt", "record_checksums"],
        relatedConcepts=["graph.producer_inventory"],
    ),
    "graph.producer_inventory": dict(
        preferredLabel="Graph feature producer inventory",
        keywords=["inventory", "producer", "graph feature", "registry-only declaration"],
        parentConcepts=["graph"], executionDevices=["unspecified"],
        taskActions=["inventory", "separate_declared_from_executable"],
        relatedConcepts=["graph.experiment_receipt"],
    ),
    "ranking.feature_layout_alignment": dict(
        preferredLabel="Ranking feature layout alignment",
        keywords=["feature layout", "CPU/GPU alignment", "ranking_feature_layout", "executor"],
        parentConcepts=["machine-learning"], executionDevices=["cpu", "gpu"],
        taskActions=["align", "test_layout"],
        relatedConcepts=["ranking.challenger_ownership"],
    ),
}

PROJECT_FACET = {  # membership taken from each label's evidence sourceRef, never from the parent group
}


def main() -> None:
    BACKUP.parent.mkdir(parents=True, exist_ok=True)
    original_bytes = FILE.read_bytes()
    if not BACKUP.exists():
        shutil.copyfile(FILE, BACKUP)
    doc = json.loads(original_bytes)
    if doc.get("schema") != "atlas.task-concept-label-proposal.v1":
        raise SystemExit("UNEXPECTED_SCHEMA")
    if doc.get("extensionRevision"):
        raise SystemExit("ALREADY_EXTENDED")

    for label in doc["labels"]:
        extra = EXTRA[label["labelId"]]
        change = label["evidence"][0]["sourceRef"].split("/")[2]
        label["priorParentGroupId"] = label["parentGroupId"]
        if label["labelId"] in ("compute.parser_engine_parity", "compute.simd_backend_parity"):
            label["parentGroupId"] = "compute"
            label["parentGroupStatus"] = "PROPOSED_NOT_IN_REGISTRY"
            label["facets"] = {
                "gpuSidecarProject": {
                    "retained": True,
                    "priorParentGroupId": "gpu",
                    "sourceChange": change,
                    "note": "Project membership kept as a facet; it is not the concept's parent domain.",
                }
            }
        else:
            label["parentGroupStatus"] = "REGISTRY_EXISTS_atlas_domain_ontology"
            label["facets"] = {"sourceChange": change}
        label.update({k: extra[k] for k in ("preferredLabel", "keywords", "parentConcepts", "executionDevices",
                                             "taskActions", "relatedConcepts")})
        label["aliases"] = sorted(set(label["aliases"]))
        label.update(copy.deepcopy(APPROVAL))
        label["role"] = "PRIMARY_CONCEPT"
        label["sourceProvenance"] = {
            "proposedBy": doc["parentAssignment"],
            "approvalSource": "operator chat message 2026-12-23",
            "evidence": label["evidence"],
        }

    doc["conceptDefinitions"] = [
        {
            "labelId": "retrieval.representation_binding",
            "role": "VALIDATION_BLOCKER_CONCEPT",
            "status": "PROPOSED",
            "preferredLabel": "Retrieval representation binding",
            "definition": "The representation used to embed a query is bound to the registry identity of the vectors being searched.",
            "aliases": ["representation binding"],
            "keywords": ["representation", "binding", "registry", "projection revision"],
            "parentConcepts": ["retrieval"],
            "executionDevices": ["unspecified"],
            "taskActions": ["bind", "verify_binding"],
            "relatedConcepts": ["retrieval.zero_result_remediation"],
            "appliesToTasks": ["LOG-07"],
            "causalClaim": "NOT_ESTABLISHED",
            "causalClaimNote": "No evidence shows that missing registry fields caused the zero-result search.",
            "pastedLabelOf": "retrieval.zero_result_remediation",
            "sourceProvenance": {"proposedBy": doc["parentAssignment"], "evidence": []},
            "registryAdmission": False, "ordinal": None,
        },
        {
            "labelId": "encoding.utf8_validation",
            "role": "SECONDARY_CONCEPT_CANDIDATE",
            "status": "PROPOSED",
            "preferredLabel": "UTF-8 validation",
            "definition": "Invalid UTF-8 byte sequences are rejected rather than decoded.",
            "aliases": ["utf8 validation", "invalid UTF-8"],
            "keywords": ["UTF-8", "continuation byte", "U+10FFFF", "fail closed"],
            "parentConcepts": ["compute"],
            "executionDevices": ["cpu"],
            "taskActions": ["reject_invalid_bytes"],
            "relatedConcepts": ["compute.parser_engine_parity"],
            "appliesToTasks": ["SIMD-AUDIT-04"],
            "sourceProvenance": {"proposedBy": "operator plan (pastedLabel)", "evidence": [
                {"taskId": "SIMD-AUDIT-04", "criterion": "Raw invalid UTF-8 bytes fail closed in the NDJSON stream"}]},
            "registryAdmission": False, "ordinal": None,
        },
    ]
    doc["parentGroups"] = [
        {"groupId": "compute", "status": "PROPOSED_NOT_IN_REGISTRY",
         "definition": "Execution-engine and kernel behaviour independent of which device runs it."},
        {"groupId": "retrieval", "status": "REGISTRY_EXISTS_atlas_domain_ontology"},
        {"groupId": "graph", "status": "REGISTRY_EXISTS_atlas_domain_ontology"},
        {"groupId": "machine-learning", "status": "REGISTRY_EXISTS_atlas_domain_ontology"},
        {"groupId": "gpu", "status": "REGISTRY_EXISTS_atlas_domain_ontology",
         "note": "Kept as a project/device facet for SIMD-AUDIT-04 and TILE-04, not as their parent domain."},
    ]
    doc["taskAssignments"] = [
        {"taskId": "SIMD-AUDIT-04", "primaryConcept": "compute.parser_engine_parity",
         "secondaryConceptCandidates": ["encoding.utf8_validation"], "validationBlockerConcepts": []},
        {"taskId": "TILE-04", "primaryConcept": "compute.simd_backend_parity",
         "secondaryConceptCandidates": [], "validationBlockerConcepts": []},
        {"taskId": "LOG-07", "primaryConcept": "retrieval.zero_result_remediation",
         "secondaryConceptCandidates": [], "validationBlockerConcepts": ["retrieval.representation_binding"]},
        {"taskId": "ML-CPU-01", "primaryConcept": "ranking.challenger_ownership",
         "secondaryConceptCandidates": [], "validationBlockerConcepts": []},
        {"taskId": "GNN-05", "primaryConcept": "graph.experiment_receipt",
         "secondaryConceptCandidates": [], "validationBlockerConcepts": []},
        {"taskId": "GNN-01", "primaryConcept": "graph.producer_inventory",
         "secondaryConceptCandidates": [], "validationBlockerConcepts": []},
        {"taskId": "ALIGN-04", "primaryConcept": "ranking.feature_layout_alignment",
         "secondaryConceptCandidates": [], "validationBlockerConcepts": []},
    ]
    doc["extensionRevision"] = "task-concept-labels-extension-v1"
    doc["previousVersionSha256"] = "sha256:" + hashlib.sha256(original_bytes).hexdigest()
    doc["approval"] = {**APPROVAL, "labelsApproved": len(doc["labels"]), "note":
                       "Review-level use only. Not registry admission; no ordinal allocated."}
    doc["canonicalAuthority"] = False
    doc["admitted"] = False
    doc["databaseWrites"] = 0

    text = json.dumps(doc, indent=1, ensure_ascii=False) + "\n"
    FILE.write_text(text, encoding="utf-8", newline="\n")
    print(json.dumps({"file": str(FILE.relative_to(ROOT)), "sha256": "sha256:" + hashlib.sha256(text.encode()).hexdigest(),
                      "labels": len(doc["labels"]), "conceptDefinitions": len(doc["conceptDefinitions"]),
                      "backup": str(BACKUP.relative_to(ROOT))}, indent=1))


if __name__ == "__main__":
    main()
