from __future__ import annotations

import hashlib

import pytest

from python.parent_atlas_ontology import obo_register_tuple_driver_v1 as drv

DOM_LANG = ".okf/ontologies/dl.obo"
TAXO = ".okf/ontologies/taxo.obo"
PROPOSAL = ".okf/ontologies/proposal.obo"

DL_TEXT = (
    "format-version: 1.2\n\n"
    "[Typedef]\nid: uses\nname: uses\n\n"
    "[Term]\nid: T:a\nname: Alpha short\ndef: \"Alpha def\" []\n"
    'synonym: "Alef" EXACT []\n'
    "relationship: uses T:b ! Beta\n\n"
    "[Term]\nid: T:b\nname: Bêta\n"
    "is_a: T:a ! Alpha\n\n"
)
TAXO_TEXT = "[Term]\nid: T:a\nname: Alpha long\nrelationship: uses T:b\n\n"


@pytest.fixture()
def repo(tmp_path, monkeypatch):
    def put(rel: str, text: str) -> None:
        p = tmp_path / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(text.encode("utf-8"))

    put(DOM_LANG, DL_TEXT)
    put(TAXO, TAXO_TEXT)
    put(PROPOSAL, "[Term]\nid: T:z\nname: ignored\n")
    monkeypatch.setattr(drv, "REPO_ROOT", tmp_path)
    monkeypatch.setattr(drv, "OBO_FILES", (DOM_LANG, TAXO))
    monkeypatch.setattr(drv, "TAXONOMY_FILE", TAXO)
    monkeypatch.setattr(drv, "PROPOSAL_FILE", PROPOSAL)
    return tmp_path


def test_parse_terms_typedefs_synonyms_and_hash(repo) -> None:
    terms, typedefs, sha = drv.parse_obo(DOM_LANG)
    assert typedefs == {"uses": "uses"}
    assert set(terms) == {"T:a", "T:b"}
    a = terms["T:a"]
    assert (a.name, a.definition) == ("Alpha short", "Alpha def")
    assert a.synonyms == [("Alef", "EXACT")]
    assert [(p, o) for p, o, _s, _e in a.edges] == [("uses", "T:b")]
    assert [(p, o) for p, o, _s, _e in terms["T:b"].edges] == [("is_a", "T:a")]
    assert sha == "sha256:" + hashlib.sha256(DL_TEXT.encode()).hexdigest()


def test_edge_span_is_utf8_byte_range_of_the_line(repo) -> None:
    raw = DL_TEXT.encode("utf-8")
    terms, _, _ = drv.parse_obo(DOM_LANG)
    for term in terms.values():
        for pred, _obj, start, end in term.edges:
            line = raw[start:end].decode("utf-8")
            assert line.startswith(("relationship:", "is_a:"))
            assert pred in line or pred == "is_a"
    # the multibyte "ê" before the is_a line makes byte offsets differ from char offsets
    assert len(raw) > len(DL_TEXT)


def test_crlf_files_parse_and_keep_byte_offsets(repo) -> None:
    crlf = DL_TEXT.replace("\n", "\r\n")
    (repo / DOM_LANG).write_bytes(crlf.encode("utf-8"))
    raw = crlf.encode("utf-8")
    terms, _, _ = drv.parse_obo(DOM_LANG)
    assert terms["T:a"].name == "Alpha short"
    _p, _o, start, end = terms["T:b"].edges[0]
    assert raw[start:end].decode() == "is_a: T:a ! Alpha\r"[:-1]


def test_duplicate_resolution_taxonomy_wins_and_keeps_losing_label(repo) -> None:
    receipt = drv.run("2026-12-12T00:00:00Z")
    assert receipt["register"]["T:a"]["label"] == "Alpha long"
    texts = {(s["text"], s["scope"]) for s in receipt["register"]["T:a"]["synonyms"]}
    assert ("Alpha short", "RELATED") in texts
    assert ("Alef", "EXACT") in texts
    assert receipt["register"]["T:a"]["definition"] == "Alpha def"  # filled from the loser
    dup = receipt["duplicateTermIds"]
    assert len(dup) == 1 and dup[0]["kept"] == TAXO and dup[0]["ignored"] == DOM_LANG
    assert dup[0]["nameConflict"] is True
    assert dup[0]["relationsConflict"] is False
    assert receipt["counts"]["duplicateTermIds"] == 1


def test_no_implicit_label_precedence_without_taxonomy(repo, monkeypatch) -> None:
    monkeypatch.setattr(drv, "TAXONOMY_FILE", "absent.obo")
    with pytest.raises(ValueError, match="OBO_LABEL_CONFLICT_WITHOUT_TAXONOMY:T:a"):
        drv.run("fixture")


def test_all_shared_domain_labels_and_related_aliases() -> None:
    taxonomy, _, _ = drv.parse_obo(drv.TAXONOMY_FILE)
    receipt = drv.run("readback")
    duplicates = [d for d in receipt["duplicateTermIds"] if d["id"].startswith("ATLASDOM:")]
    assert len(duplicates) == len({d["id"] for d in duplicates}) == 17
    audit = receipt["duplicateResolutionAudit"]
    assert audit["schema"] == "atlas.obo-duplicate-resolution-audit.v1"
    assert audit["status"] == "VERIFIED"
    assert audit["verifiedCount"] == receipt["counts"]["taxonomyDuplicateAudits"] == 17
    assert audit["ontologyRevision"] == receipt["ontologyRevision"]
    assert audit["projectionSha256"].startswith("sha256:") and len(audit["projectionSha256"]) == 71
    assert {entry["id"] for entry in audit["entries"]} == {d["id"] for d in duplicates}
    for duplicate in duplicates:
        tid = duplicate["id"]
        other, _, _ = drv.parse_obo(duplicate["ignored"])
        entry = receipt["register"][tid]
        assert entry["sourceFile"] == drv.TAXONOMY_FILE
        assert entry["label"] == taxonomy[tid].name
        audited = next(row for row in audit["entries"] if row["id"] == tid)
        assert audited["canonicalLabel"] == taxonomy[tid].name
        assert audited["alternateLabel"] == other[tid].name
        if other[tid].name != taxonomy[tid].name:
            assert {"text": other[tid].name, "scope": "RELATED"} in entry["synonyms"]
            assert audited["alternateSynonymScope"] == "RELATED"
        else:
            assert audited["alternateSynonymScope"] is None
        assert audited["resolutionSha256"].startswith("sha256:") and len(audited["resolutionSha256"]) == 71


def test_duplicate_resolution_audit_fails_closed_if_related_synonym_is_removed() -> None:
    receipt = drv.run("readback")
    duplicate = next(d for d in receipt["duplicateTermIds"] if d["id"].startswith("ATLASDOM:"))
    duplicate["ignoredName"] = f"{duplicate['keptName']} (Legacy Alternate)"
    entry = receipt["register"][duplicate["id"]]
    entry["synonyms"] = [s for s in entry["synonyms"] if s["text"] != duplicate["ignoredName"]]
    with pytest.raises(ValueError, match="DUPLICATE_AUDIT_RELATED_SYNONYM_MISSING"):
        drv._duplicate_resolution_audit(
            receipt["duplicateTermIds"],
            receipt["register"],
            receipt["sourceFiles"],
            receipt["ontologyRevision"],
        )


def test_alias_index_has_no_collisions_and_file_is_not_proposal(repo) -> None:
    receipt = drv.run("2026-12-12T00:00:00Z")
    assert receipt["counts"]["aliasCollisions"] == 0
    assert "T:z" not in receipt["register"]
    assert receipt["ignoredProposalFile"]["path"] == PROPOSAL
    assert receipt["canonicalAuthority"] is False
    assert receipt["writesPerformed"] is False
    assert receipt["status"] == "PROPOSAL_ONLY"
    assert all(v["canonicalAuthority"] is False for v in receipt["register"].values())


def test_tuples_round_trip_and_span_points_at_the_source_line(repo) -> None:
    receipt = drv.run("2026-12-12T00:00:00Z")
    assert receipt["counts"]["tupleErrors"] == 0
    assert receipt["counts"]["tuples"] == receipt["counts"]["relationCandidates"] == 2
    for tup in receipt["tuples"]:
        parsed = drv.OntologyLinkedTupleV1.from_dict(tup)
        assert parsed.to_dict() == tup
        span = tup["evidenceSpan"]
        text = (repo / span["sourceRef"]).read_bytes()[span["start"]: span["end"]].decode()
        assert any(term in text for term in tup["ontologyIds"])


def test_ids_are_deterministic_across_runs(repo) -> None:
    one = drv.run("2026-12-12T00:00:00Z")
    two = drv.run("2026-12-12T00:00:00Z")
    assert [t["tupleId"] for t in one["tuples"]] == [t["tupleId"] for t in two["tuples"]]
    assert one["ontologyRevision"] == two["ontologyRevision"]
    assert all(t["tupleId"].startswith("obo-tuple:") for t in one["tuples"])
    # a changed source file changes the ontology revision
    (repo / TAXO).write_bytes((TAXO_TEXT + "\n").encode())
    assert drv.run("2026-12-12T00:00:00Z")["ontologyRevision"] != one["ontologyRevision"]


def test_main_writes_receipt_with_exclusive_create(repo, capsys) -> None:
    import sys
    out = repo / "out" / "r.json"
    sys.argv = ["x", "--out", str(out)]
    assert drv.main() == 0
    assert out.exists()
    with pytest.raises(FileExistsError):
        drv.main()
