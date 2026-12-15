"""msgspec mirror of .okf/schemas/domain-taxonomy-v1.schema.json (validation only, canonical=false).
The JSON Schema stays the contract owner; this is a fast typed reader. PostgreSQL atlas_domain_ontology owns the taxonomy."""
from __future__ import annotations
import re
from typing import Annotated, Literal, Optional
import msgspec
from msgspec import Meta

Sha256 = Annotated[str, Meta(pattern=r"^sha256:[a-f0-9]{64}$")]
GroupId = Annotated[str, Meta(pattern=r"^[a-z]+(?:-[a-z]+)*(?:\.[a-z]+(?:-[a-z]+)*)?$")]
Nonempty = Annotated[str, Meta(min_length=1)]

class CanonicalAuthority(msgspec.Struct, forbid_unknown_fields=True):
    ontology_source: Nonempty
    rule: Nonempty
    canonical: Literal[False]

class Snapshot(msgspec.Struct, forbid_unknown_fields=True):
    source_file: Nonempty
    source_checksum: Sha256
    captured_at: Annotated[str, Meta(pattern=r"^\d{4}-\d{2}-\d{2}$")]

class Ordinals(msgspec.Struct, forbid_unknown_fields=True):
    status: Literal["UNASSIGNED", "ASSIGNED"]
    rule: str

class Crosswalk(msgspec.Struct, forbid_unknown_fields=True):
    status: Literal["PROPOSAL_NOT_APPLIED", "APPROVED"]
    ref: str

class Group(msgspec.Struct, forbid_unknown_fields=True):
    group_id: GroupId
    label: Nonempty
    parent_group_id: Optional[str]
    taxonomy_level: Literal[0, 1]
    description: str

class DomainTaxonomyV1(msgspec.Struct, forbid_unknown_fields=True):
    version: Literal[1]
    domain_id: Literal["atlas.domain-taxonomy"]
    name: Nonempty
    status: Literal["reference_snapshot"]
    owner: Nonempty
    purpose: Nonempty
    canonical_authority: CanonicalAuthority
    snapshot: Snapshot
    matching_policy: Nonempty
    ordinals: Ordinals
    legacy_label_crosswalk: Crosswalk
    groups: Annotated[list[Group], Meta(min_length=1)]

def load_domain_taxonomy_v1(path: str) -> DomainTaxonomyV1:
    import msgspec.yaml
    with open(path, "rb") as fh:
        doc = msgspec.yaml.decode(fh.read(), type=DomainTaxonomyV1)
    ids = [g.group_id for g in doc.groups]
    if len(set(ids)) != len(ids):
        raise ValueError("TAXONOMY_DUPLICATE_GROUP_ID")
    known = set(ids)
    for g in doc.groups:
        if g.parent_group_id is not None and g.parent_group_id not in known:
            raise ValueError(f"TAXONOMY_UNKNOWN_PARENT:{g.group_id}")
    return doc
