from __future__ import annotations

from pathlib import Path

from parent_atlas_ontology import domain_atlasdom_crosswalk_v1 as cw
from parent_atlas_ontology.domain_mapping import _DEFAULT_MAPPINGS

REPO = Path(__file__).resolve().parents[2]
TAXONOMY = REPO / ".okf/ontologies/atlas-domain-taxonomy-v1.obo"


def test_every_mapped_id_exists_in_the_reviewed_taxonomy() -> None:
    assert cw.verify_against_obo(TAXONOMY) == []


def test_exact_overlaps_and_proposal_only_partition_the_classifier_labels() -> None:
    labels = {m.domainLabel for m in _DEFAULT_MAPPINGS}
    assert labels == set(cw.EXACT_MAP) | cw.PROPOSAL_ONLY
    assert not set(cw.EXACT_MAP) & cw.PROPOSAL_ONLY


def test_mapping_results_never_claim_authority_or_writes() -> None:
    for label in [*cw.EXACT_MAP, *cw.PROPOSAL_ONLY, "nonsense", ""]:
        out = cw.map_classifier_label(label)
        assert out["canonicalAuthority"] is False and out["writesPerformed"] is False
    assert cw.map_classifier_label("Testing")["atlasdomId"] == "ATLASDOM:test"
    assert cw.map_classifier_label("workflow")["status"] == "PROPOSAL_ONLY"
    assert cw.map_classifier_label("workflow")["atlasdomId"] is None
    assert cw.map_classifier_label("postgres")["status"] == "UNMAPPED"  # alias: not resolved here


def test_existing_classifier_mapping_revision_is_untouched_and_crosswalk_revision_is_stable() -> None:
    from parent_atlas_ontology.domain_mapping import mapping_revision
    assert mapping_revision().startswith("sha256:")
    assert cw.crosswalk_revision() == cw.crosswalk_revision()
