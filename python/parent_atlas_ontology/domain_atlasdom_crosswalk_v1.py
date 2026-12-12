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
