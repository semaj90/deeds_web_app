"""Pure bridge from validated domain/N-ary evidence to CandidateConceptTileV1.
No IO, no DB, no cache writes, no claim that supplied proof was verified live.
"""
from __future__ import annotations
from dataclasses import dataclass
import hashlib
import json
from typing import Mapping, Sequence
from .candidate_concept_tile_v1 import materialize, ConceptTileV1

def digest(value: object) -> str:
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(",",":"), ensure_ascii=False).encode()).hexdigest()

@dataclass(frozen=True)
class EvidenceBindingV1:
    fact_id: str
    graph_revision: str
    checksum: str
    participant_ids: tuple[str,...]
    participant_roles: tuple[str,...]
    evidence_refs: tuple[str,...]

def parse_fact(value: Mapping[str,object], *, graph_revision: str, packet_key: str) -> EvidenceBindingV1:
    keys=("fact_id","graph_revision","checksum","participant_ids","participant_roles","evidence_refs")
    if any(k not in value for k in keys):
        raise ValueError("BRIDGE_FACT_FIELDS_MISSING")
    fid, gr, checksum=(str(value[k]).strip() for k in keys[:3])
    ids=value["participant_ids"]; roles=value["participant_roles"]; refs=value["evidence_refs"]
    if (not fid or not checksum or gr!=graph_revision or not isinstance(ids,(tuple,list))
        or not isinstance(roles,(tuple,list)) or not isinstance(refs,(tuple,list))
        or len(ids)<2 or len(ids)!=len(roles) or not refs):
        raise ValueError("BRIDGE_FACT_UNGROUNDED")
    if not all(isinstance(s,str) and s.strip() for s in [*ids,*roles,*refs]):
        raise ValueError("BRIDGE_FACT_BLANK")
    if packet_key not in ids:
        raise ValueError("BRIDGE_FACT_CANDIDATE_ABSENT")
    return EvidenceBindingV1(fid,gr,checksum,tuple(ids),tuple(roles),tuple(refs))

def _canonical_json(value: object) -> str:
    """Mirror of canonicalJson in nary-fact-proposal-v1.ts (keys sorted by UTF-8 bytes)."""
    if value is None or isinstance(value, (bool, int, float, str)):
        return json.dumps(value, ensure_ascii=False, separators=(",", ":"))
    if isinstance(value, (list, tuple)):
        return "[" + ",".join(_canonical_json(v) for v in value) + "]"
    if isinstance(value, Mapping):
        items = sorted(value.items(), key=lambda kv: kv[0].encode("utf-8"))
        return "{" + ",".join(json.dumps(k, ensure_ascii=False) + ":" + _canonical_json(v) for k, v in items) + "}"
    raise ValueError("BRIDGE_PROPOSAL_UNSERIALIZABLE")

def proposal_checksum(proposal: Mapping[str, object]) -> str:
    body = {k: v for k, v in proposal.items() if k != "proposalChecksum"}
    return hashlib.sha256(_canonical_json(body).encode("utf-8")).hexdigest()

def parse_proposal(proposal: Mapping[str, object], *, graph_revision: str, packet_key: str) -> EvidenceBindingV1:
    """Accept an atlas.nary-fact-proposal.v1 payload. Recomputes the checksum; never trusts the supplied one."""
    if proposal.get("schema") != "atlas.nary-fact-proposal.v1" or proposal.get("canonicalAuthority") is not False:
        raise ValueError("BRIDGE_PROPOSAL_SCHEMA_INVALID")
    supplied = proposal.get("proposalChecksum")
    if not isinstance(supplied, str) or proposal_checksum(proposal) != supplied:
        raise ValueError("BRIDGE_PROPOSAL_CHECKSUM_MISMATCH")
    if proposal.get("admission") != "ADMITTED":
        raise ValueError("BRIDGE_PROPOSAL_NOT_ADMITTED")
    parts = proposal.get("participants")
    refs = proposal.get("evidenceRefs")
    if not isinstance(parts, list) or not isinstance(refs, list):
        raise ValueError("BRIDGE_FACT_UNGROUNDED")
    fact = dict(
        fact_id="nary:" + supplied,
        graph_revision=str(proposal.get("graphRevision") or ""),
        checksum=supplied,
        participant_ids=[p.get("canonicalId") for p in parts],
        participant_roles=[p.get("role") for p in parts],
        evidence_refs=list(refs),
    )
    return parse_fact(fact, graph_revision=graph_revision, packet_key=packet_key)

def project_candidates(candidates: Sequence[Mapping[str,object]]) -> ConceptTileV1:
    """Adapter for up to four already authorized candidate/evidence envelopes.

    Score derivation is left to caller's proven producers. This adapter validates
    evidence binding and derives only the count-based N-ary overlap indicator.
    """
    rows=[]
    for candidate in candidates:
        row=dict(candidate)
        packet=str(row.get("packet_key") or "")
        gr=str(row.get("graph_revision") or "")
        if not packet or not gr:
            raise ValueError("BRIDGE_CANDIDATE_IDENTITY_MISSING")
        facts=row.get("nary_facts",[])
        if not isinstance(facts,list):
            raise ValueError("BRIDGE_FACT_LIST_REQUIRED")
        proposals=row.get("nary_fact_proposals",[])
        if not isinstance(proposals,list):
            raise ValueError("BRIDGE_FACT_LIST_REQUIRED")
        verified=[parse_fact(f,graph_revision=gr,packet_key=packet) for f in facts]
        verified+=[parse_proposal(f,graph_revision=gr,packet_key=packet) for f in proposals]
        fact_ids=[f.fact_id for f in verified]
        if len(set(fact_ids))!=len(fact_ids):
            raise ValueError("BRIDGE_DUPLICATE_FACT")
        # Only derive from actual fact list if caller did not supply a score;
        # do not fabricate an overlap score without a query concept denominator.
        if "nary_fact_overlap" in row and row["nary_fact_overlap"] is not None and not verified:
            raise ValueError("BRIDGE_UNSUPPORTED_NARY_SCORE")
        rows.append(row)
    return materialize(rows)
