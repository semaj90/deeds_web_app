"""Classifier label -> canonical ATLASDOM id crosswalk (proposal only, read-only).

Operator decision 2026-12-12: ``ATLASDOM:*`` (reviewed OBO taxonomy) is the canonical domain
vocabulary; the classifier's ``atlas:*Domain`` classIds in ``domain_mapping.py`` stay legacy
classifier observations. This module is additive: ``domain_mapping.py`` and its mapping
revision are unchanged. Only exact label matches are mapped; aliases are not resolved here
(ambiguous aliases are reviewed separately) and no canonical id is invented.
"""

from __future__ import annotations

import hashlib
import json
import re
from pathlib import Path

SCHEMA = "atlas.domain-atlasdom-crosswalk.v1"

# Exact classifier label -> existing ATLASDOM term id. Seven overlaps verified on 2026-12-12.
EXACT_MAP: dict[str, str] = {
    "api": "ATLASDOM:api",
    "cache": "ATLASDOM:cache",
    "database": "ATLASDOM:database",
    "gpu": "ATLASDOM:gpu",
    "graph": "ATLASDOM:graph",
    "retrieval": "ATLASDOM:retrieval",
    "testing": "ATLASDOM:test",
}

# Classifier labels with no ATLASDOM term: they stay proposals, never mapped to an invented id.
PROPOSAL_ONLY: frozenset[str] = frozenset(
    {"code", "documentation", "model", "model_runtime", "protocol", "training", "workflow"}
)

_ID = re.compile(r"^id:\s*(ATLASDOM:\S+)\s*$", re.MULTILINE)


def crosswalk_revision() -> str:
    body = json.dumps({"map": EXACT_MAP, "proposalOnly": sorted(PROPOSAL_ONLY)}, sort_keys=True, separators=(",", ":"))
    return "sha256:" + hashlib.sha256(body.encode("utf-8")).hexdigest()


def atlasdom_ids_in(obo_text: str) -> set[str]:
    return set(_ID.findall(obo_text))


def verify_against_obo(obo_path: str | Path) -> list[str]:
    """Return the mapped ids that do NOT exist in the reviewed OBO file (empty means all exist)."""
    known = atlasdom_ids_in(Path(obo_path).read_text(encoding="utf-8"))
    return sorted(v for v in EXACT_MAP.values() if v not in known)


def build_classifier_crosswalk_projection_v1(
    classifier_label: str,
    *,
    proposal_payload: dict[str, object],
    source_ref: str | None,
    source_revision: str | None,
    workspace_revision: str | None,
) -> dict[str, object]:
    """Build shared, non-authoritative crosswalk metadata for a source proposal.

    The V1 proposal checksum is computed over the original proposal fields. The
    additive crosswalk projection binds that checksum to the exact configured
    ontology bytes and source/workspace identity. Missing source identity keeps
    the mapping visible as a proposal but withholds the projection.
    """
    base_payload = {
        key: value for key, value in proposal_payload.items()
        if key not in {"proposalChecksum", "atlasdomCrosswalk", "atlasdomProjection", "atlasdomProjectionStatus"}
    }
    proposal_checksum = "sha256:" + hashlib.sha256(
        json.dumps(base_payload, sort_keys=True, separators=(",", ":"), ensure_ascii=True).encode("utf-8")
    ).hexdigest()
    existing_checksum = proposal_payload.get("proposalChecksum")
    if existing_checksum is not None and existing_checksum != proposal_checksum:
        raise ValueError("CLASSIFIER_PROPOSAL_CHECKSUM_MISMATCH")
    crosswalk = map_classifier_label(classifier_label)
    ontology_revision = None
    ontology_ids: set[str] = set()
    try:
        from parent_atlas_ontology.oaklib_resource_v1 import read_configured_oaklib_resource_v1

        _ontology_path, ontology_revision, ontology_text = read_configured_oaklib_resource_v1()
        ontology_ids = atlasdom_ids_in(ontology_text)
    except (OSError, ValueError):
        pass

    proposed_id = crosswalk.get("atlasdomId")
    if not ontology_revision:
        crosswalk = {**crosswalk, "status": "ONTOLOGY_REVISION_UNAVAILABLE", "atlasdomId": None}
    elif isinstance(proposed_id, str) and proposed_id not in ontology_ids:
        crosswalk = {**crosswalk, "status": "TARGET_NOT_IN_ONTOLOGY", "atlasdomId": None}

    projection = None
    projection_status = "BLOCKED_SOURCE_IDENTITY"
    if (isinstance(source_ref, str) and source_ref.strip()
            and isinstance(source_revision, str) and source_revision.strip()):
        projection = bind_classifier_crosswalk_projection_v1(
            crosswalk,
            proposal_checksum=proposal_checksum,
            ontology_revision=ontology_revision,
            proposed_atlasdom_id=proposed_id if isinstance(proposed_id, str) else None,
            source_ref=source_ref.strip(),
            source_revision=source_revision.strip(),
            workspace_revision=workspace_revision,
        )
        projection_status = "SEALED_PROPOSAL_ONLY"

    return {
        "proposalChecksum": proposal_checksum,
        "atlasdomCrosswalk": crosswalk,
        "atlasdomProjection": projection,
        "atlasdomProjectionStatus": projection_status,
    }


def map_classifier_label(label: str) -> dict[str, object]:
    key = (label or "").strip().lower()
    if key in EXACT_MAP:
        status, atlasdom = "MAPPED_EXACT", EXACT_MAP[key]
    elif key in PROPOSAL_ONLY:
        status, atlasdom = "PROPOSAL_ONLY", None
    else:
        status, atlasdom = "UNMAPPED", None
    return {
        "schema": SCHEMA,
        "crosswalkRevision": crosswalk_revision(),
        "classifierLabel": key,
        "atlasdomId": atlasdom,
        "status": status,
        "canonicalAuthority": False,
        "writesPerformed": False,
    }


def bind_classifier_crosswalk_projection_v1(
    crosswalk: dict[str, object],
    *,
    proposal_checksum: str,
    ontology_revision: str | None,
    proposed_atlasdom_id: str | None,
    source_ref: str,
    source_revision: str,
    workspace_revision: str | None,
) -> dict[str, object]:
    """Seal crosswalk metadata to its proposal and exact source/ontology identities.

    This is an integrity receipt only. It does not grant canonical authority or
    admit a classifier label as an ontology assertion.
    """
    projection: dict[str, object] = {
        "schema": "atlas.domain-atlasdom-crosswalk-projection.v1",
        "proposalChecksum": proposal_checksum,
        "crosswalkRevision": crosswalk.get("crosswalkRevision"),
        "ontologyRevision": ontology_revision,
        "classifierLabel": crosswalk.get("classifierLabel"),
        "atlasdomId": crosswalk.get("atlasdomId"),
        "proposedAtlasdomId": proposed_atlasdom_id,
        "sourceRef": source_ref,
        "sourceRevision": source_revision,
        "workspaceRevision": workspace_revision,
        "canonicalAuthority": False,
        "writesPerformed": False,
    }
    projection["projectionChecksum"] = "sha256:" + hashlib.sha256(
        json.dumps(projection, sort_keys=True, separators=(",", ":"), ensure_ascii=True).encode("utf-8")
    ).hexdigest()
    return projection


def verify_classifier_crosswalk_projection_v1(
    projection: dict[str, object],
    crosswalk: dict[str, object],
    *,
    proposal_checksum: str,
    ontology_revision: str | None,
    source_ref: str,
    source_revision: str,
    workspace_revision: str | None,
) -> bool:
    """Verify both the sealed bytes and their externally supplied identity bindings."""
    if not isinstance(crosswalk, dict) or not isinstance(projection, dict) or projection.get("schema") != "atlas.domain-atlasdom-crosswalk-projection.v1":
        return False
    label = crosswalk.get("classifierLabel")
    if (crosswalk.get("schema") != SCHEMA or not isinstance(label, str)
            or crosswalk.get("crosswalkRevision") != crosswalk_revision()
            or crosswalk.get("canonicalAuthority") is not False
            or crosswalk.get("writesPerformed") is not False
            or projection.get("canonicalAuthority") is not False
            or projection.get("writesPerformed") is not False):
        return False
    proposed = EXACT_MAP.get(label)
    if projection.get("proposedAtlasdomId") != proposed:
        return False
    if crosswalk.get("atlasdomId") is not None and (
            crosswalk.get("status") != "MAPPED_EXACT" or crosswalk.get("atlasdomId") != proposed):
        return False
    checksum = projection.get("projectionChecksum")
    if not isinstance(checksum, str):
        return False
    body = {key: value for key, value in projection.items() if key != "projectionChecksum"}
    expected_checksum = "sha256:" + hashlib.sha256(
        json.dumps(body, sort_keys=True, separators=(",", ":"), ensure_ascii=True).encode("utf-8")
    ).hexdigest()
    expected_bindings = {
        "proposalChecksum": proposal_checksum,
        "crosswalkRevision": crosswalk.get("crosswalkRevision"),
        "ontologyRevision": ontology_revision,
        "classifierLabel": crosswalk.get("classifierLabel"),
        "atlasdomId": crosswalk.get("atlasdomId"),
        "sourceRef": source_ref,
        "sourceRevision": source_revision,
        "workspaceRevision": workspace_revision,
        "canonicalAuthority": False,
        "writesPerformed": False,
    }
    return checksum == expected_checksum and all(projection.get(key) == value for key, value in expected_bindings.items())
