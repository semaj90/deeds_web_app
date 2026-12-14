from __future__ import annotations

import sys
from pathlib import Path

import yaml

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / "scripts" / "atlas"))

from audit_okf_manifest_coverage_v1 import audit_okf_manifest  # noqa: E402


def _write_manifest(root: Path, resources: object) -> None:
    okf_root = root / ".okf"
    (okf_root / "ontologies").mkdir(parents=True, exist_ok=True)
    (okf_root / "ontologies" / "example.obo").write_text(
        "format-version: 1.2\n", encoding="utf-8"
    )
    manifest = {
        "version": 2,
        "registries": {},
        "extractors": {"semantic_ontology": {"resources": resources}},
    }
    (okf_root / "manifest.yaml").write_text(
        yaml.safe_dump(manifest, sort_keys=False), encoding="utf-8"
    )


def _resource(**overrides: object) -> dict[str, object]:
    return {
        "path": "ontologies/example.obo",
        "oaklib_profile": "configured",
        "role": "local lookup source",
        "authority": "PROPOSAL_ONLY",
        "canonical_authority": False,
        **overrides,
    }


def test_ontology_resources_are_manifested_and_resolved(tmp_path: Path) -> None:
    _write_manifest(tmp_path, [_resource()])

    result = audit_okf_manifest(tmp_path)

    assert result["status"] == "OKF_MANIFEST_REFERENCES_PROVEN"
    assert result["declaredReferenceCount"] == 1
    assert result["resolvedReferenceCount"] == 1
    assert result["missingReferences"] == []
    assert result["unsafeReferences"] == []


def test_missing_ontology_resource_is_reported(tmp_path: Path) -> None:
    _write_manifest(tmp_path, [_resource(path="ontologies/missing.obo")])

    result = audit_okf_manifest(tmp_path)

    assert result["status"] == "OKF_MANIFEST_REFERENCES_STALE"
    assert result["missingReferences"][0]["kind"] == "ontology_resource"


def test_ontology_resource_path_cannot_escape_okf_root(tmp_path: Path) -> None:
    _write_manifest(tmp_path, [_resource(path="../outside.obo")])

    result = audit_okf_manifest(tmp_path)

    assert result["status"] == "OKF_MANIFEST_REFERENCES_STALE"
    assert result["unsafeReferences"][0]["reason"] == "PATH_ESCAPES_OKF_ROOT"


def test_ontology_resource_cannot_claim_canonical_authority(tmp_path: Path) -> None:
    _write_manifest(tmp_path, [_resource(authority="CANONICAL", canonical_authority=True)])

    result = audit_okf_manifest(tmp_path)

    assert result["status"] == "OKF_MANIFEST_REFERENCES_STALE"
    assert any(
        row["reason"] == "ONTOLOGY_RESOURCE_AUTHORITY_MUST_REMAIN_PROPOSAL_ONLY"
        for row in result["unsafeReferences"]
    )


def test_duplicate_ontology_resource_is_reported(tmp_path: Path) -> None:
    _write_manifest(tmp_path, [_resource(), _resource()])

    result = audit_okf_manifest(tmp_path)

    assert result["status"] == "OKF_MANIFEST_REFERENCES_STALE"
    assert any(row["reason"] == "DUPLICATE_ONTOLOGY_RESOURCE" for row in result["unsafeReferences"])
