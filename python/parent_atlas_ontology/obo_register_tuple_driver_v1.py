"""OBO register + tuple driver (dry run, proposal only).

Reads the repository OBO files, builds a term key-value register (id -> label,
definition, synonyms) and OntologyLinkedTupleV1 proposals. Relation candidates
come from the existing `build_oaklib_candidate_bundle_v1` owner, fed by a small
in-memory adapter; nothing here creates identity, calls a service, or writes to
a datastore. The only write is the JSON receipt, and only with --out.

    py -3.13 -I python/parent_atlas_ontology/obo_register_tuple_driver_v1.py \
        --out .tmp/atlas/obo-register-tuple-dryrun-v1.json
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import unicodedata
from dataclasses import dataclass, field
from datetime import datetime, timezone
from hashlib import sha256
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / "python"))

from parent_atlas_ontology.models import (  # noqa: E402
    OntologyLinkedTupleEvidenceSpanV1,
    OntologyLinkedTupleProvenanceV1,
    OntologyLinkedTupleV1,
    OntologyParticipantV1,
)
from parent_atlas_ontology.oaklib_external_adapter import (  # noqa: E402
    build_oaklib_candidate_bundle_v1,
)

SCHEMA = "atlas.obo-register-tuple-dryrun.v1"
OBO_FILES = (
    ".okf/ontologies/atlas-domain-and-language-terms-v1.obo",
    ".okf/ontologies/atlas-domain-taxonomy-v1.obo",
    ".okf/ontologies/atlas-codebase-semantic-terms-v1.obo",
)
TAXONOMY_FILE = ".okf/ontologies/atlas-domain-taxonomy-v1.obo"
PROPOSAL_FILE =".okf/ontologies/proposals/atlas-codebase-semantic-terms-v1.proposal.obo"
BATCH = 32  # build_oaklib_candidate_bundle_v1 accepts at most 32 subjects
_DEF = re.compile(r'^"((?:[^"\\]|\\.)*)"')
_SYN = re.compile(r'^"((?:[^"\\]|\\.)*)"\s+([A-Z]+)')


@dataclass
class Term:
    id: str
    file: str
    name: str | None = None
    definition: str | None = None
    synonyms: list[tuple[str, str]] = field(default_factory=list)
    edges: list[tuple[str, str, int, int]] = field(default_factory=list)  # pred, obj, start, end


def _sha(data: bytes) -> str:
    return "sha256:" + sha256(data).hexdigest()


def parse_obo(rel_path: str, *, repo_root: Path | None = None) -> tuple[dict[str, Term], dict[str, str], str]:
    raw = ((repo_root or REPO_ROOT) / rel_path).read_bytes()
    terms: dict[str, Term] = {}
    typedefs: dict[str, str] = {}
    stanza = None
    cur_id: str | None = None
    pos = 0
    for line_b in raw.split(b"\n"):
        start, end = pos, pos + len(line_b)  # UTF-8 byte offsets of the line, without the newline
        pos = end + 1
        if line_b.endswith(b"\r"):
            end -= 1  # a CRLF file's span must stop at the line text, not include the CR
        line = line_b.decode("utf-8").rstrip("\r")
        if line.startswith("["):
            stanza, cur_id = line.strip("[]"), None
            continue
        if stanza not in ("Term", "Typedef") or ":" not in line:
            continue
        key, _, value = line.partition(":")
        value = value.strip()
        if key == "id":
            cur_id = value
            if stanza == "Term":
                terms[cur_id] = Term(id=cur_id, file=rel_path)
            continue
        if cur_id is None:
            continue
        if stanza == "Typedef":
            if key == "name":
                typedefs[cur_id] = value
            continue
        term = terms[cur_id]
        if key == "name":
            term.name = value
        elif key == "def":
            m = _DEF.match(value)
            term.definition = m.group(1) if m else value
        elif key == "synonym":
            m = _SYN.match(value)
            if m:
                term.synonyms.append((m.group(1), m.group(2)))
        elif key == "is_a":
            term.edges.append(("is_a", value.split("!")[0].strip(), start, end))
        elif key == "relationship":
            parts = value.split("!")[0].split()
            if len(parts) >= 2:
                term.edges.append((parts[0], parts[1], start, end))
    return terms, typedefs, _sha(raw)


class InMemoryObo:
    """Satisfies OakOntologyAdapterProtocol; no oaklib import, no I/O."""

    def __init__(self, terms: dict[str, Term], typedefs: dict[str, str]) -> None:
        self.terms, self.typedefs = terms, typedefs

    def label(self, entity_id: str) -> str | None:
        t = self.terms.get(entity_id)
        return (t.name if t else None) or self.typedefs.get(entity_id)

    def definition(self, entity_id: str) -> str | None:
        t = self.terms.get(entity_id)
        return t.definition if t else None

    def relationships(self, subjects):
        for s in subjects:
            t = self.terms.get(s)
            for pred, obj, _a, _b in (t.edges if t else ()):
                yield (s, pred, obj)

    def basic_search(self, search_term: str, config=None):
        needle = search_term.casefold()
        return (i for i, t in self.terms.items() if t.name and needle in t.name.casefold())


def _norm(text: str) -> str:
    return " ".join(unicodedata.normalize("NFKC", text).casefold().split())


def _duplicate_resolution_audit(
    duplicate_ids: list[dict],
    register: dict[str, dict],
    source_files: dict[str, str],
    ontology_revision: str,
) -> dict:
    """Make taxonomy label precedence explicit and checksummed in the proposal receipt."""
    entries = []
    for duplicate in sorted(duplicate_ids, key=lambda row: row["id"]):
        term_id = duplicate["id"]
        if not term_id.startswith("ATLASDOM:"):
            continue
        entry = register.get(term_id)
        if entry is None:
            raise ValueError(f"DUPLICATE_AUDIT_REGISTER_ENTRY_MISSING:{term_id}")
        taxonomy_label = duplicate["keptName"] if duplicate["kept"] == TAXONOMY_FILE else None
        if taxonomy_label is None:
            raise ValueError(f"DUPLICATE_AUDIT_TAXONOMY_NOT_CANONICAL:{term_id}")
        alternate_label = duplicate["ignoredName"]
        alternate_synonym = {"text": alternate_label, "scope": "RELATED"}
        if entry["sourceFile"] != TAXONOMY_FILE or entry["label"] != taxonomy_label:
            raise ValueError(f"DUPLICATE_AUDIT_CANONICAL_LABEL_MISMATCH:{term_id}")
        if alternate_label and alternate_label != taxonomy_label and alternate_synonym not in entry["synonyms"]:
            raise ValueError(f"DUPLICATE_AUDIT_RELATED_SYNONYM_MISSING:{term_id}")
        record = {
            "id": term_id,
            "canonicalLabel": taxonomy_label,
            "canonicalSource": TAXONOMY_FILE,
            "alternateLabel": alternate_label,
            "alternateSource": duplicate["ignored"],
            "alternateSynonymScope": "RELATED" if alternate_label and alternate_label != taxonomy_label else None,
            "canonicalSourceSha256": source_files[TAXONOMY_FILE],
            "alternateSourceSha256": source_files[duplicate["ignored"]],
            "ontologyRevision": ontology_revision,
        }
        canonical = json.dumps(record, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")
        entries.append({**record, "resolutionSha256": _sha(canonical)})
    projection_payload = {
        "schema": "atlas.obo-duplicate-resolution-audit.v1",
        "ontologyRevision": ontology_revision,
        "entries": entries,
    }
    projection_bytes = json.dumps(projection_payload, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")
    return {
        **projection_payload,
        "status": "VERIFIED" if entries else "NO_ATLASDOM_DUPLICATES",
        "verifiedCount": len(entries),
        "projectionSha256": _sha(projection_bytes),
    }


def run(generated_at: str, *, repo_root: Path | None = None) -> dict:
    source_root = repo_root or REPO_ROOT
    terms: dict[str, Term] = {}
    typedefs: dict[str, str] = {}
    file_shas: dict[str, str] = {}
    duplicate_ids: list[dict] = []
    for rel in OBO_FILES:
        t, td, sha = parse_obo(rel, repo_root=source_root)
        file_shas[rel] = sha
        for tid, term in t.items():
            if tid in terms:
                kept = terms[tid]
                if TAXONOMY_FILE not in (kept.file, term.file) and kept.name != term.name:
                    raise ValueError(f"OBO_LABEL_CONFLICT_WITHOUT_TAXONOMY:{tid}")
                # Operator decision 2026-12-12: the taxonomy file is upstream and wins on a
                # shared id; the losing label is kept as a RELATED synonym, nothing is dropped.
                winner, loser = (term, kept) if rel == TAXONOMY_FILE else (kept, term)
                duplicate_ids.append({
                    "id": tid, "kept": winner.file, "ignored": loser.file,
                    "keptName": winner.name, "ignoredName": loser.name,
                    "nameConflict": kept.name != term.name,
                    "relationsConflict": sorted((p, o) for p, o, _a, _b in kept.edges)
                    != sorted((p, o) for p, o, _a, _b in term.edges),
                })
                if loser.name and loser.name != winner.name and (loser.name, "RELATED") not in winner.synonyms:
                    winner.synonyms.append((loser.name, "RELATED"))
                for syn in loser.synonyms:
                    if syn not in winner.synonyms:
                        winner.synonyms.append(syn)
                if not winner.definition:
                    winner.definition = loser.definition
                terms[tid] = winner
            else:
                terms[tid] = term
        for k, v in td.items():
            typedefs.setdefault(k, v)
    ontology_revision = _sha("\n".join(f"{k}={file_shas[k]}" for k in sorted(file_shas)).encode())
    producer_revision = _sha(Path(__file__).read_bytes())
    adapter = InMemoryObo(terms, typedefs)

    ids = sorted(terms)
    concepts, relations = {}, {}
    for i in range(0, len(ids), BATCH):
        bundle = build_oaklib_candidate_bundle_v1(
            adapter,
            subjects=ids[i : i + BATCH],
            source_selector="obo-files:atlas-v1",
            ontology_revision=ontology_revision,
            producer_revision=producer_revision,
            namespace="atlas-obo",
        )
        for c in bundle.concepts:
            concepts.setdefault(c.externalId, c)
        for r in bundle.relations:
            relations.setdefault(r.candidateId, r)

    undefined = sorted(c for c in concepts if c not in terms)
    register: dict[str, dict] = {}
    alias_index: dict[str, set[str]] = {}
    for cid, c in sorted(concepts.items()):
        term = terms.get(cid)
        syns = [{"text": s, "scope": sc} for s, sc in (term.synonyms if term else [])]
        register[cid] = {
            "label": c.label,
            "definition": c.description,
            "synonyms": syns,
            "prefix": cid.split(":")[0] if ":" in cid else None,
            "sourceFile": term.file if term else None,
            "status": "PROPOSED" if term else "UNDEFINED_TERM",
            "canonicalAuthority": False,
        }
        for key in [c.label, *[s["text"] for s in syns]]:
            alias_index.setdefault(_norm(key), set()).add(cid)
    alias_collisions = {k: sorted(v) for k, v in alias_index.items() if len(v) > 1}
    duplicate_audit = _duplicate_resolution_audit(duplicate_ids, register, file_shas, ontology_revision)

    tuples, tuple_errors = [], []
    for r in sorted(relations.values(), key=lambda x: x.candidateId):
        src = terms.get(r.subjectExternalId)
        edge = next(((a, b) for p, o, a, b in (src.edges if src else ())
                     if p == r.predicateExternalId and o == r.objectExternalId), None)
        if src is None or edge is None:
            tuple_errors.append({"candidateId": r.candidateId, "error": "NO_SOURCE_SPAN"})
            continue
        try:
            tup = OntologyLinkedTupleV1(
                tupleId="obo-tuple:" + sha256(f"{r.candidateId}".encode()).hexdigest()[:32],
                schemaVersion="ontology-linked-tuple.v1",
                sourceRef=src.file,
                surfaceText=f"{r.subjectLabel} {r.predicateLabel or r.predicateExternalId} {r.objectLabel}",
                label=r.predicateLabel or r.predicateExternalId,
                labelKind="ontology",
                labelSource="manual",
                confidence=1.0,
                evidenceState="REFERENCE_ONLY",
                provenance=OntologyLinkedTupleProvenanceV1(
                    sourceTables=("obo-file",),
                    labelerVersion=None, taggerVersion=None, nlpVersion=None,
                    ontologyVersion="atlas-obo-v1",
                    sourceRevision=file_shas[src.file],
                    ontologyRevision=ontology_revision,
                    producerId="obo_register_tuple_driver_v1",
                    producerRevision=producer_revision,
                    generatedAt=generated_at,
                ),
                ontologyIds=tuple(sorted({r.subjectExternalId, r.objectExternalId})),
                participants=(
                    OntologyParticipantV1(r.subjectExternalId, "concept", "source", r.subjectLabel),
                    OntologyParticipantV1(r.objectExternalId, "concept", "target", r.objectLabel),
                ),
                evidenceRefs=r.evidenceRefs,
                lifecycle="OBSERVED",
                evidenceSpan=OntologyLinkedTupleEvidenceSpanV1(src.file, edge[0], edge[1]),
            )
            if OntologyLinkedTupleV1.from_dict(tup.to_dict()) != tup:
                raise ValueError("ROUND_TRIP_MISMATCH")
            tuples.append(tup.to_dict())
        except Exception as exc:  # recorded, never coerced
            tuple_errors.append({"candidateId": r.candidateId, "error": f"{type(exc).__name__}:{exc}"})

    proposal_sha = _sha((source_root / PROPOSAL_FILE).read_bytes())
    return {
        "schema": SCHEMA,
        "status": "PROPOSAL_ONLY",
        "canonicalAuthority": False,
        "writesPerformed": False,
        "generatedAt": generated_at,
        "ontologyRevision": ontology_revision,
        "producerRevision": producer_revision,
        "sourceFiles": file_shas,
        "ignoredProposalFile": {"path": PROPOSAL_FILE, "sha256": proposal_sha},
        "counts": {
            "terms": len(terms), "typedefs": len(typedefs), "registerKeys": len(register),
            "undefinedReferencedTerms": len(undefined), "relationCandidates": len(relations),
            "tuples": len(tuples), "tupleErrors": len(tuple_errors),
            "aliasKeys": len(alias_index), "aliasCollisions": len(alias_collisions),
            "duplicateTermIds": len(duplicate_ids),
            "taxonomyDuplicateAudits": duplicate_audit["verifiedCount"],
            "duplicateNameConflicts": sum(1 for d in duplicate_ids if d["nameConflict"]),
            "duplicateRelationConflicts": sum(1 for d in duplicate_ids if d["relationsConflict"]),
        },
        "undefinedReferencedTerms": undefined,
        "aliasCollisions": alias_collisions,
        "duplicateTermIds": duplicate_ids,
        "duplicateResolutionAudit": duplicate_audit,
        "tupleErrors": tuple_errors,
        "register": register,
        "tuples": tuples,
    }


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--out", help="write the JSON receipt here (default: print counts only)")
    args = ap.parse_args()
    receipt = run(datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"))
    if args.out:
        out = Path(args.out)
        if not out.is_absolute():
            out = REPO_ROOT / out
        out.parent.mkdir(parents=True, exist_ok=True)
        with open(out, "x", encoding="utf-8", newline="\n") as fh:  # exclusive create: never overwrite
            json.dump(receipt, fh, indent=2, sort_keys=True)
        print("receipt:", out)
    print(json.dumps(receipt["counts"], indent=2))
    return 1 if receipt["counts"]["tupleErrors"] else 0


if __name__ == "__main__":
    raise SystemExit(main())
