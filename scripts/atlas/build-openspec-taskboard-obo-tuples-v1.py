#!/usr/bin/env python
"""Proposal-only OntologyLinkedTupleV1 records from the OpenSpec taskboard ACE descriptor packets.

Reuses python/parent_atlas_ontology (models, validation, obo_register_tuple_driver_v1.parse_obo).
conceptIds/ontologyIds are set ONLY on an exact normalized name match against the repo OBO files;
nothing is guessed. No DB/cache writes, no model calls. Not input to the DSPy recommender:
that owner requires an admitted atlas.context-manifest.v2 via server-owned readback.
Usage: py -3.13 -I scripts/atlas/build-openspec-taskboard-obo-tuples-v1.py
"""
import hashlib, json, re, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))
from parent_atlas_ontology.models import (  # noqa: E402
    OntologyLinkedTupleV1, OntologyLinkedTupleProvenanceV1, OntologyParticipantV1, OntologyLinkedTupleEvidenceSpanV1)
from parent_atlas_ontology.validation import validate_ontology_linked_tuple  # noqa: E402
from parent_atlas_ontology.obo_register_tuple_driver_v1 import parse_obo, OBO_FILES  # noqa: E402
from parent_atlas_ontology.openspec_source_mentions_v1 import mention_index, source_mentions  # noqa: E402

import argparse  # noqa: E402
_a = argparse.ArgumentParser()
_a.add_argument("--packets", default=".tmp/atlas/openspec-taskboard-ace-packets-v1/packets.json")
_a.add_argument("--out", default=".tmp/atlas/openspec-taskboard-obo-tuples-v1")
_a.add_argument("--source-mentions", action="store_true", help="Propose exact OBO mentions in source-verified open task blocks")
_a = _a.parse_args()
PKT = ROOT / _a.packets
OUT = ROOT / _a.out
norm = lambda s: re.sub(r"[^a-z0-9]+", " ", s.lower()).strip()

index, obo_sha, all_terms = {}, {}, []
for f in OBO_FILES:
    terms, _, sha = parse_obo(f, repo_root=ROOT)
    obo_sha[f] = sha
    all_terms.extend(terms.values())
    for t in terms.values():
        for name in [t.name] + [s for s, _ in t.synonyms]:
            if name:
                index.setdefault(norm(name), set()).add(t.id)

def resolve(text):
    ids = index.get(norm(text), set())
    return sorted(ids) if len(ids) == 1 else []  # ambiguous or none -> unresolved

packets = json.loads(PKT.read_text(encoding="utf8"))
mention_lookup = mention_index(all_terms) if _a.source_mentions else None
ontology_revision = "sha256:" + hashlib.sha256(json.dumps(obo_sha, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
mention_proposals = []
mention_tuples = []
tuples, unresolved = [], 0
for p in packets:
    if "change" not in p:
        continue
    if mention_lookup is not None:
        for mention in source_mentions(ROOT, p, mention_lookup):
            mention_proposals.append({**mention, "packetKey": p["packetKey"], "sourceRef": p["sourceRef"],
                                      "sourceRevision": p["sourceFileSha256"], "packetChecksum": p["packetChecksum"],
                                      "status": "PROPOSED_MENTION", "canonicalAuthority": False})
            mention_id = hashlib.sha256(f"{p['packetKey']}:{mention['start']}:{mention['end']}:{mention['conceptId']}".encode()).hexdigest()
            linked = OntologyLinkedTupleV1(
                tupleId="openspec-mention:" + mention_id, schemaVersion="ontology-linked-tuple.v1",
                sourceRef=p["sourceRef"], packetKey=p["packetKey"], surfaceText=mention["surface"],
                label=mention["conceptId"], labelKind="ontology", labelSource="regex", confidence=1.0,
                evidenceState="REFERENCE_ONLY", lifecycle="DERIVED",
                provenance=OntologyLinkedTupleProvenanceV1(sourceTables=("openspec-workboard-v1.json",),
                    labelerVersion=None, taggerVersion=None, ontologyVersion=",".join(f"{k}@{v}" for k, v in obo_sha.items()),
                    ontologyRevision=ontology_revision,
                    nlpVersion=None, sourceRevision=p["sourceFileSha256"], taskRevision=mention["blockHash"],
                    producerId="build-openspec-taskboard-obo-tuples-v1", producerRevision="source-mentions-v1",
                    inputDigest=p["packetChecksum"]),
                ontologyIds=(mention["conceptId"].split(":")[0],), conceptIds=(mention["conceptId"],),
                participants=(OntologyParticipantV1(entityId=p["sourceRef"], entityKind="source_ref", role="source"),
                              OntologyParticipantV1(entityId=mention["conceptId"], entityKind="concept", role="target")),
                evidenceRefs=(mention["blockHash"],),
                evidenceSpan=OntologyLinkedTupleEvidenceSpanV1(sourceRef=p["sourceRef"], start=mention["start"], end=mention["end"]))
            mention_tuples.append(validate_ontology_linked_tuple(linked).to_dict())
    ids = resolve(p["change"])
    for lane in p["lanes"]:
        ids += [i for i in resolve(lane) if i not in ids]
    unresolved += 0 if ids else 1
    prov = OntologyLinkedTupleProvenanceV1(
        sourceTables=("openspec-workboard-v1.json",), labelerVersion=None, taggerVersion=None,
        ontologyVersion=",".join(f"{k}@{v[:19]}" for k, v in obo_sha.items()), nlpVersion=None,
        taskRevision=p["sourceFileSha256"], producerId="build-openspec-taskboard-obo-tuples-v1",
        producerRevision="1", inputDigest=p["packetChecksum"])
    c = p["counts"]
    t = OntologyLinkedTupleV1(
        tupleId="openspec-taskboard:" + hashlib.sha256(p["packetKey"].encode()).hexdigest()[:24],
        schemaVersion="ontology-linked-tuple.v1", sourceRef=p["sourceRef"], surfaceText=p["change"],
        label=f"{p['executionState']}: {c['open']} open / {c['total']} tasks",
        labelKind="tag", labelSource="regex", confidence=1.0, evidenceState="REFERENCE_ONLY",
        provenance=prov, ontologyIds=tuple(sorted({i.split(":")[0] for i in ids})), conceptIds=tuple(ids[:32]),
        participants=(OntologyParticipantV1(entityId=p["sourceRef"], entityKind="source_ref", role="source"),),
        evidenceRefs=tuple(x["blockHash"] for x in p["topOpenTasks"][:32]), lifecycle="DERIVED")
    validate_ontology_linked_tuple(t)
    tuples.append(t.to_dict())

OUT.mkdir(parents=True, exist_ok=True)
if _a.source_mentions:
    (OUT / "source-mention-tuples.json").write_text(json.dumps(mention_tuples, indent=1) + "\n", encoding="utf8")
    (OUT / "source-mention-proposals.json").write_text(json.dumps({"schema": "atlas.openspec-obo-mentions.v1",
        "ontologyRevisions": obo_sha, "mentions": mention_proposals, "canonicalAuthority": False}, indent=1) + "\n", encoding="utf8")
(OUT / "tuples.json").write_text(json.dumps(tuples, indent=1) + "\n", encoding="utf8")
rep = {"schema": "atlas.openspec-taskboard-obo-tuples-report.v1", "tuples": len(tuples),
       "validated": len(tuples), "withOboConcept": len(tuples) - unresolved, "withoutOboConcept": unresolved,
       "oboFiles": obo_sha, "canonicalAuthority": False, "lifecycle": "DERIVED",
       "sourceMentionProposals": len(mention_proposals) if _a.source_mentions else None,
       "sourceMentionTuplesValidated": len(mention_tuples) if _a.source_mentions else None,
       "writes": {"db": 0, "cache": 0, "qdrant": 0, "neo4j": 0, "modelCalls": 0}}
(OUT / "report.json").write_text(json.dumps(rep, indent=1) + "\n", encoding="utf8")
print(json.dumps(rep, indent=1))
