import json

from atlas_nlp_classification_helper_v1 import ClassificationRequestV1, classify_request


def request() -> ClassificationRequestV1:
    return ClassificationRequestV1(
        text="Qdrant embedding retrieval uses PostgreSQL evidence and an AST graph relation.",
        sourceRef="fixture/nlp-classification.py",
        sourceRevision="sha256:" + "1" * 64,
        workspaceRevision="sha256:" + "2" * 64,
        sourceNamespace="fixture",
        treeNodeId="fixture:node:1",
        language="python",
    )


def test_classification_is_revision_bound_and_noncanonical():
    first = classify_request(request())
    second = classify_request(request())
    assert first["proposalChecksum"] == second["proposalChecksum"]
    assert first["domain"] == "retrieval"
    assert first["linkedTupleProposal"]["status"] == "PROPOSAL_ONLY"
    assert first["canonicalAuthority"] is False
    assert first["writesPerformed"] is False
    assert first["hmmWorkflow"]["promotionAuthorized"] is False
    assert first["signal"]["sourceRevision"].startswith("sha256:")
    assert first["okfSchemaRevision"] == "atlas.okf-v02"
    assert first["linkedTupleProposal"]["sourceRevision"] == first["sourceRevision"]
    assert first["linkedTupleProposal"]["evidenceRefs"] == first["signal"]["evidenceRefs"]


def test_webgpu_type_names_qualify_but_generic_timestamps_do_not():
    for text, expected in [
        ("Timestamp Query GPUQuerySet GPUBuffer GPUCommandEncoder device failure", "gpu"),
        ("WebGPU WGSL", "gpu"),
        ("timestamp query failure", "error_fixing"),
        ("timestamp GPUDeviceSuffix prefixWebGPU", "documentation"),
        ("Postgres SQL timestamp query", "database"),
    ]:
        observed = classify_request(request().model_copy(update={"text": text}))
        assert observed["domain"] == expected
        assert observed["signal"]["classifierRevision"] == "atlas-external-doc-domain-rules-v2"
        assert observed["linkedTupleProposal"]["status"] == "PROPOSAL_ONLY"
        assert observed["canonicalAuthority"] is False


def test_workspace_revision_is_metadata_not_label_authority():
    first = classify_request(request())
    changed = request().model_copy(update={"workspace_revision": "sha256:" + "3" * 64})
    second = classify_request(changed)
    assert first["domain"] == second["domain"]
    assert first["signal"]["sourceRevision"] == second["signal"]["sourceRevision"]
    # The label is unchanged, but the revision-bound proposal receipt changes
    # because workspace context is part of the evidence envelope.
    assert first["proposalChecksum"] != second["proposalChecksum"]


def test_serialization_is_json_safe():
    json.dumps(classify_request(request()), sort_keys=True)


def test_existing_sidecar_analysis_can_attach_advisory_proposal():
    from miniforge_nlp_sidecar import AnalyzeRequest, _analyze

    response = _analyze(
        AnalyzeRequest(
            text="Qdrant retrieval uses a revision-qualified AST graph.",
            source_ref="fixture/sidecar.py",
            sourceRevision="sha256:" + "4" * 64,
            workspaceRevision="sha256:" + "5" * 64,
            sourceNamespace="fixture",
            treeNodeId="fixture:sidecar:1",
            source_type="plain_text",
        )
    )
    assert response.classification_proposal is not None
    assert response.classification_proposal["canonicalAuthority"] is False
    assert response.classification_proposal["writesPerformed"] is False


def test_sidecar_classify_model_challenger_is_shadow_only():
    from miniforge_nlp_sidecar import classify

    result = classify(request().model_copy(update={"run_model_challenger": True}))
    assert result["trainedClassifier"]["status"] in {"SHADOW_ONLY", "UNAVAILABLE"}
    assert result["trainedClassifier"]["promotionAuthorized"] is False
    assert result["trainedClassifier"]["canonicalAuthority"] is False
    assert result["trainedClassifier"]["writesPerformed"] is False


def test_atlasdom_candidate_is_additive_and_does_not_change_v1_checksum(tmp_path, monkeypatch):
    import hashlib, json
    from atlas_nlp_classification_helper_v1 import ClassificationRequestV1, classify_request
    from parent_atlas_ontology.oaklib_resource_v1 import read_configured_oaklib_resource_v1
    from parent_atlas_ontology.domain_atlasdom_crosswalk_v1 import verify_classifier_crosswalk_projection_v1

    # Bind the fixture to exact local ontology bytes; this does not load or write a database.
    ontology_root = tmp_path
    ontology_path = ontology_root / "atlasdom-crosswalk-test-v1.obo"
    ontology_path.write_text(
        "[Term]\nid: ATLASDOM:retrieval\nname: retrieval\n\n[Term]\nid: ATLASDOM:test\nname: test\n",
        encoding="utf-8",
    )
    monkeypatch.setenv("ATLAS_OAKLIB_ONTOLOGY_ROOT", str(ontology_root))
    monkeypatch.setenv("ATLAS_OAKLIB_ONTOLOGY_FILE", ontology_path.name)
    text = "pgvector HNSW cosine similarity index for embedding retrieval over postgres"
    req = ClassificationRequestV1(text=text, sourceRef="a.md", sourceRevision="sha256:" + "a" * 64)
    out = classify_request(req)
    assert out["domain"] == "retrieval"
    assert out["atlasdomCandidate"] == "ATLASDOM:retrieval"
    assert out["atlasdomCrosswalk"]["status"] == "MAPPED_EXACT"
    assert out["atlasdomCrosswalk"]["canonicalAuthority"] is False
    _, ontology_revision, _ = read_configured_oaklib_resource_v1()
    assert out["atlasdomProjection"]["ontologyRevision"] == ontology_revision
    assert out["atlasdomProjection"]["proposedAtlasdomId"] == "ATLASDOM:retrieval"
    projection_body = dict(out["atlasdomProjection"])
    projection_checksum = projection_body.pop("projectionChecksum")
    projection_canon = json.dumps(projection_body, sort_keys=True, separators=(",", ":"), ensure_ascii=True)
    assert projection_checksum == "sha256:" + hashlib.sha256(projection_canon.encode()).hexdigest()
    assert out["atlasdomProjection"]["proposalChecksum"] == out["proposalChecksum"]
    assert out["atlasdomProjection"]["sourceRef"] == out["sourceRef"]
    assert out["atlasdomProjection"]["sourceRevision"] == out["sourceRevision"]
    assert verify_classifier_crosswalk_projection_v1(
        out["atlasdomProjection"],
        out["atlasdomCrosswalk"],
        proposal_checksum=out["proposalChecksum"],
        ontology_revision=ontology_revision,
        source_ref=out["sourceRef"],
        source_revision=out["sourceRevision"],
        workspace_revision=out["workspaceRevision"],
    )
    legacy = {k: v for k, v in out.items() if k not in ("proposalChecksum", "atlasdomCandidate", "atlasdomCrosswalk", "atlasdomProjection", "atlasdomProjectionStatus")}
    canon = json.dumps(legacy, sort_keys=True, separators=(",", ":"), ensure_ascii=True)
    assert out["proposalChecksum"] == "sha256:" + hashlib.sha256(canon.encode()).hexdigest()


def test_atlasdom_projection_rejects_identity_tampering(tmp_path, monkeypatch):
    from copy import deepcopy
    from atlas_nlp_classification_helper_v1 import ClassificationRequestV1, classify_request
    from parent_atlas_ontology.domain_atlasdom_crosswalk_v1 import verify_classifier_crosswalk_projection_v1
    ontology_path = tmp_path / "crosswalk.obo"
    ontology_path.write_text("[Term]\nid: ATLASDOM:retrieval\nname: retrieval\n", encoding="utf-8")
    monkeypatch.setenv("ATLAS_OAKLIB_ONTOLOGY_ROOT", str(tmp_path))
    monkeypatch.setenv("ATLAS_OAKLIB_ONTOLOGY_FILE", ontology_path.name)
    out = classify_request(ClassificationRequestV1(
        text="pgvector HNSW cosine similarity index for embedding retrieval over postgres",
        sourceRef="a.md",
        sourceRevision="sha256:" + "a" * 64,
    ))
    p = out["atlasdomProjection"]
    args = {
        "proposal_checksum": out["proposalChecksum"],
        "ontology_revision": p["ontologyRevision"],
        "source_ref": out["sourceRef"],
        "source_revision": out["sourceRevision"],
        "workspace_revision": out["workspaceRevision"],
    }
    assert verify_classifier_crosswalk_projection_v1(p, out["atlasdomCrosswalk"], **args)
    tampered_projection = deepcopy(p)
    tampered_projection["sourceRevision"] = "sha256:" + "f" * 64
    assert not verify_classifier_crosswalk_projection_v1(tampered_projection, out["atlasdomCrosswalk"], **args)
    tampered_crosswalk = deepcopy(out["atlasdomCrosswalk"])
    tampered_crosswalk["crosswalkRevision"] = "sha256:" + "e" * 64
    assert not verify_classifier_crosswalk_projection_v1(p, tampered_crosswalk, **args)
    import hashlib
    import json
    for field, value in [("proposedAtlasdomId", "ATLASDOM:graph"),
                         ("canonicalAuthority", 0), ("writesPerformed", 0)]:
        forged = deepcopy(p)
        forged[field] = value
        forged.pop("projectionChecksum")
        forged["projectionChecksum"] = "sha256:" + hashlib.sha256(
            json.dumps(forged, sort_keys=True, separators=(",", ":"), ensure_ascii=True).encode("utf-8")
        ).hexdigest()
        assert not verify_classifier_crosswalk_projection_v1(forged, out["atlasdomCrosswalk"], **args)


def test_atlasdom_projection_refuses_target_when_ontology_identity_is_missing(monkeypatch):
    from atlas_nlp_classification_helper_v1 import ClassificationRequestV1, classify_request
    monkeypatch.delenv("ATLAS_OAKLIB_ONTOLOGY_ROOT", raising=False)
    monkeypatch.delenv("ATLAS_OAKLIB_ONTOLOGY_FILE", raising=False)
    out = classify_request(ClassificationRequestV1(
        text="pgvector HNSW cosine similarity index for embedding retrieval over postgres",
        sourceRef="a.md",
        sourceRevision="sha256:" + "a" * 64,
    ))
    assert out["atlasdomCandidate"] is None
    assert out["atlasdomCrosswalk"]["status"] == "ONTOLOGY_REVISION_UNAVAILABLE"
    assert out["atlasdomProjection"]["ontologyRevision"] is None
    assert out["atlasdomProjection"]["proposedAtlasdomId"] == "ATLASDOM:retrieval"
    assert out["atlasdomProjection"]["canonicalAuthority"] is False
    assert out["atlasdomProjection"]["writesPerformed"] is False


def test_atlasdom_projection_digest_changes_when_ontology_bytes_change(tmp_path, monkeypatch):
    from atlas_nlp_classification_helper_v1 import ClassificationRequestV1, classify_request
    ontology_path = tmp_path / "crosswalk.obo"
    ontology_path.write_text("[Term]\nid: ATLASDOM:retrieval\nname: retrieval\n", encoding="utf-8")
    monkeypatch.setenv("ATLAS_OAKLIB_ONTOLOGY_ROOT", str(tmp_path))
    monkeypatch.setenv("ATLAS_OAKLIB_ONTOLOGY_FILE", ontology_path.name)
    req = ClassificationRequestV1(
        text="pgvector HNSW cosine similarity index for embedding retrieval over postgres",
        sourceRef="a.md",
        sourceRevision="sha256:" + "a" * 64,
    )
    first = classify_request(req)
    ontology_path.write_text(
        "[Term]\nid: ATLASDOM:retrieval\nname: retrieval\n\n[Term]\nid: ATLASDOM:other\nname: other\n",
        encoding="utf-8",
    )
    second = classify_request(req)
    assert first["atlasdomCrosswalk"]["crosswalkRevision"] == second["atlasdomCrosswalk"]["crosswalkRevision"]
    assert first["atlasdomProjection"]["ontologyRevision"] != second["atlasdomProjection"]["ontologyRevision"]
    assert first["atlasdomProjection"]["projectionChecksum"] != second["atlasdomProjection"]["projectionChecksum"]


def test_atlasdom_candidate_absent_when_rule_did_not_match():
    from atlas_nlp_classification_helper_v1 import ClassificationRequestV1, classify_request
    out = classify_request(ClassificationRequestV1(text="zzz qqq", sourceRef="b.md", sourceRevision="sha256:" + "b" * 64))
    assert out["atlasdomCandidate"] is None


def test_shared_crosswalk_projection_rejects_stale_proposal_checksum():
    from parent_atlas_ontology.domain_atlasdom_crosswalk_v1 import build_classifier_crosswalk_projection_v1

    payload = {
        "schema": "atlas.fixture-proposal.v1",
        "domain": "retrieval",
        "proposalChecksum": "sha256:" + "0" * 64,
    }
    try:
        build_classifier_crosswalk_projection_v1(
            "retrieval",
            proposal_payload=payload,
            source_ref="fixture/a.ts",
            source_revision="sha256:" + "a" * 64,
            workspace_revision="sha256:" + "b" * 64,
        )
    except ValueError as exc:
        assert str(exc) == "CLASSIFIER_PROPOSAL_CHECKSUM_MISMATCH"
    else:
        raise AssertionError("stale proposal checksum must be rejected")
