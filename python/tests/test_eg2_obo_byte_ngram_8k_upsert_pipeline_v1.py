from __future__ import annotations

from hashlib import sha256
import numpy as np
import pytest

from python.atlas_graph_runtime.eg2_mrl_latent_sparse_mlp_bridge_v1 import (
    LATENT_DIMS_V1,
    MRL_DIMS_V1,
    unpack_vectors_bytea_v1,
)
from python.atlas_graph_runtime.eg2_obo_byte_ngram_8k_upsert_pipeline_v1 import (
    build_gpjson_graphrag_projection_v1,
    build_graph_json_knowledge_projection_v1,
    build_structured_binary_grpc_upsert_bundle_v1,
    pack_8k_kag_dag_context_v1,
    score_byte_ngrams_csr_torch_v1,
)
from python.atlas_graph_runtime.obo_taxonomy_topk_helpers_v1 import OboTermV1


def test_byte_ngram_8k_kag_gpjson_and_full_upsert_bundle() -> None:
    rng = np.random.default_rng(29)
    obo_terms = {
        "ATLASDOM:retrieval": OboTermV1(
            id="ATLASDOM:retrieval",
            name="retrieval",
            synonyms=("qdrant", "bm25", "mrl"),
            is_a=("ATLASDOM:root",),
            relationships=(),
        ),
        "ATLASDOM:native": OboTermV1(
            id="ATLASDOM:native",
            name="native_simd",
            synonyms=("avx2", "aqfb", "bytea"),
            is_a=("ATLASDOM:root",),
            relationships=(),
        ),
    }

    records = [
        {
            "id": "chunk-1",
            "relative_path": "services/go-retrieval-service/eg2_mrl_query.go",
            "content": "func BuildEG2MRLHybridQueryPoints qdrant bm25_code mrl 256 768",
            "domain_class": "retrieval_rag",
            "obo_id": "ATLASDOM:retrieval",
            "confidence": 0.92,
            "is_correct_calibration": True,
            "vector_768": rng.normal(size=768).astype(np.float32),
        },
        {
            "id": "chunk-2",
            "relative_path": "python/atlas_graph_runtime/eg2_mrl_latent_sparse_mlp_bridge_v1.py",
            "content": "pack_vectors_bytea_v1 latent256 latent128 latent64 aqfb avx2",
            "domain_class": "gpu_native",
            "obo_id": "ATLASDOM:native",
            "confidence": 0.88,
            "is_correct_calibration": True,
            "vector_768": rng.normal(size=768).astype(np.float32),
        },
        {
            "id": "chunk-3",
            "relative_path": "sveltekit-frontend/src/lib/server/atlas/qdrant-collection-contracts.ts",
            "content": "atlas_codebase_eg2_mrl_v1 eg2_256 eg2_768 bm25_code",
            "domain_class": "server_atlas",
            "obo_id": "ATLASDOM:retrieval",
            "confidence": 0.35,
            "is_correct_calibration": False,
            "vector_768": rng.normal(size=768).astype(np.float32),
        },
    ]

    ngram_res = score_byte_ngrams_csr_torch_v1([r["content"] for r in records], "bm25_code mrl 256")
    assert ngram_res["canonicalAuthority"] is False
    assert ngram_res["scores"].shape == (3,)

    workspace_revision = "sha256:" + "a" * 64
    taxonomy_revision = "sha256:" + "b" * 64
    for index, row in enumerate(records):
        content_sha256 = sha256(row["content"].encode("utf-8")).hexdigest()
        row.update({
            "packetKey": f"packet:fixture:{index}",
            "sourceRef": row["relative_path"],
            "sourceRevision": "sha256:" + format(index + 1, "064x"),
            "workspaceRevision": workspace_revision,
            "contentSha256": "sha256:" + content_sha256,
            "feature_id": f"feature:fixture:{index}",
            "feature_label": row["domain_class"],
            "feature_label_revision": "feature-label-fixture-v1",
            "taxonomy_revision": taxonomy_revision,
            "representation_id": "semantic_768_eg2_trt_rtx_v1",
            "model_revision": "sha256:" + "c" * 64,
            "embeddingInputSha256": "sha256:" + content_sha256,
            "embeddingReceiptSha256": "sha256:" + format(index + 4, "064x"),
        })
    first_symbol_bytes = records[0]["content"].encode("utf-8")
    symbol_name = b"BuildEG2MRLHybridQueryPoints"
    symbol_start = first_symbol_bytes.index(symbol_name)
    records[0]["symbolEvidence"] = [{
        "symbolVersionId": "symbol-version:fixture-qdrant-query",
        "packetKey": records[0]["packetKey"],
        "sourceRef": records[0]["sourceRef"],
        "workspaceRevision": records[0]["workspaceRevision"],
        "symbolName": symbol_name.decode("ascii"),
        "symbolKind": "function",
        "provider": "AST_GREP",
        "producerRevision": "ast-grep:napi-fixture-v1",
        "sourceRevision": records[0]["sourceRevision"],
        "contentSha256": records[0]["contentSha256"],
        "byteStart": symbol_start,
        "byteEnd": symbol_start + len(symbol_name),
    }]
    third_symbol_bytes = records[2]["content"].encode("utf-8")
    lsp_symbol_name = b"eg2_768"
    lsp_symbol_start = third_symbol_bytes.index(lsp_symbol_name)
    records[2]["symbolEvidence"] = [{
        "symbolVersionId": "symbol-version:fixture-eg2-768",
        "packetKey": records[2]["packetKey"],
        "sourceRef": records[2]["sourceRef"],
        "workspaceRevision": records[2]["workspaceRevision"],
        "symbolName": lsp_symbol_name.decode("ascii"),
        "symbolKind": "variable",
        "provider": "LSP",
        "producerRevision": "lsp-fixture-v1",
        "sourceRevision": records[2]["sourceRevision"],
        "contentSha256": records[2]["contentSha256"],
        "byteStart": lsp_symbol_start,
        "byteEnd": lsp_symbol_start + len(lsp_symbol_name),
    }]

    bundle = build_structured_binary_grpc_upsert_bundle_v1(
        records,
        query_text="bm25_code qdrant mrl 256 768 eg2_768",
        obo_terms=obo_terms,
        task_id="task-eg2-mrl-01",
        workspace_revision=workspace_revision,
        dag_edges=[("chunk-1", "chunk-3")],
        max_context_tokens=8192,
    )

    assert bundle["canonicalAuthority"] is False
    assert bundle["writesPerformed"] is False
    assert bundle["aqfbColdBytes"][:4] == b"BFQA"
    assert bundle["context8kManifest"]["usedTokens"] <= 8192
    assert bundle["context8kManifest"]["rawHitsPassedToLlm"] is False
    assert bundle["gpjsonGraphrag"]["nonVotingProjection"] is True
    assert bundle["adaptiveMlpBackprop"]["trainingPerformed"] is False
    assert bundle["adaptiveMlpBackprop"]["status"] == "DISABLED_REVIEWED_LABELS_AND_TRAINING_ADMISSION_REQUIRED"
    assert bundle["unknownThresholdCalibration"]["status"] == "DISABLED_REVIEWED_CALIBRATION_RECEIPT_REQUIRED"
    assert bundle["byteNgramDevice"] == "cpu"
    assert bundle["computeQualification"]["lexicalScoring"] == "TORCH_CPU_EXECUTED"
    assert bundle["computeQualification"]["cudfNgrams"] == "NOT_EXECUTED"
    assert bundle["computeQualification"]["cuvsCagra"] == "NOT_EXECUTED"
    assert bundle["computeQualification"]["polarsGpu"] == "NOT_EXECUTED"
    assert len(bundle["grpcUpsertPoints"]) == 3
    assert len(bundle["grpcUpsertPoints"][0]["eg2_256"]) == 256
    assert len(bundle["grpcUpsertPoints"][0]["eg2_768"]) == 768
    assert len(bundle["topology4d"]["topology4d"]) == 3
    assert bundle["acePacketProposal"]["writesPerformed"] is False
    assert bundle["acePacketProposal"]["candidates"][0]["packetKey"] == "packet:fixture:0"
    assert bundle["acePacketProposal"]["candidates"][0]["representationId"] == "semantic_768_eg2_trt_rtx_v1"
    assert bundle["gpjsonGraphrag"]["features"][0]["properties"]["candidateOrdinal"] == 0
    assert bundle["gpjsonGraphrag"]["features"][0]["properties"]["embeddingReceiptSha256"] == records[0]["embeddingReceiptSha256"]
    assert bundle["acePacketProposal"]["candidates"][0]["symbolVersionIds"] == ["symbol-version:fixture-qdrant-query"]
    assert bundle["auxiliarySymbolRerankerFeatures"][0]["scorerAbi"] == "AUXILIARY_NOT_13D"
    assert bundle["auxiliarySymbolRerankerFeatures"][0]["availabilityMask"] == [1, 1, 0, 0]
    assert bundle["auxiliarySymbolRerankerFeatures"][2]["availabilityMask"] == [1, 1, 0, 1]
    assert bundle["auxiliarySymbolRerankerFeatures"][2]["values"][3] == 1.0
    assert bundle["sourceScopedSymbolEvidence"][0]["symbolRegistryReadback"] == "NOT_PERFORMED"
    assert bundle["symbolRerankerIntegration"]["canonical13dConsumed"] is False
    assert bundle["symbolRerankerIntegration"]["existingRecommendationOrderChanged"] is False
    assert any("symbol-version:fixture-qdrant-query" in item["symbolVersionIds"] for item in bundle["sourceScopedLexicalNgramFeatureEvidence"])
    assert bundle["sourceScopedLexicalNgramFeatureEvidence"]
    assert all(item["nativeTokenId"] is None for item in bundle["sourceScopedLexicalNgramFeatureEvidence"])

    for dim in MRL_DIMS_V1:
        unpacked = unpack_vectors_bytea_v1(bundle["mrlBytea"][dim])
        assert unpacked.shape == (3, dim)
    for ldim in LATENT_DIMS_V1:
        unpacked = unpack_vectors_bytea_v1(bundle["latentBytea"][ldim])
        assert unpacked.shape == (3, ldim)

    ctx_tiny = pack_8k_kag_dag_context_v1(
        "q",
        [{"id": "a", "content": "x" * 40, "token_count": 10}, {"id": "b", "content": "y" * 40, "token_count": 10}],
        {},
        [-1, -1],
        max_tokens=12,
    )
    assert ctx_tiny["usedTokens"] == 10
    assert ctx_tiny["droppedCount"] == 1

    gp = build_gpjson_graphrag_projection_v1([{"id": "n1", "coords2d": [1, 2]}])
    assert gp["type"] == "FeatureCollection"
    assert gp["nonVotingProjection"] is True


def test_source_scoped_lexical_ngram_evidence_fails_closed() -> None:
    from python.atlas_graph_runtime.eg2_obo_byte_ngram_8k_upsert_pipeline_v1 import (
        build_source_scoped_lexical_ngram_feature_evidence_v1,
    )

    record = {
        "packetKey": "packet:fixture:unicode",
        "sourceRef": "docs/.okf/example.md",
        "sourceRevision": "sha256:" + "a" * 64,
        "workspaceRevision": "sha256:" + "b" * 64,
        "contentSha256": "sha256:" + sha256("Qwen4 PLE café".encode("utf-8")).hexdigest(),
        "feature_id": "feature:fixture:qwen4",
        "feature_label": "conditional_memory",
        "feature_label_revision": "feature-label-v1",
        "content": "Qwen4 PLE café",
    }
    evidence = build_source_scoped_lexical_ngram_feature_evidence_v1(record)
    assert evidence
    assert all(item["sourceRef"] == record["sourceRef"] for item in evidence)
    assert all(item["nativeTokenId"] is None for item in evidence)
    with pytest.raises(ValueError, match="LEXICAL_NGRAM_CONTENT_DIGEST_MISMATCH"):
        build_source_scoped_lexical_ngram_feature_evidence_v1({**record, "contentSha256": "0" * 64})
    with pytest.raises(ValueError, match="LEXICAL_NGRAM_BINDING_FIELDS_MISSING"):
        build_source_scoped_lexical_ngram_feature_evidence_v1({k: v for k, v in record.items() if k != "feature_id"})

    symbol_name = "café".encode("utf-8")
    byte_start = record["content"].encode("utf-8").index(symbol_name)
    symbol = {
        "symbolVersionId": "symbol-version:fixture-cafe",
        "packetKey": record["packetKey"],
        "sourceRef": record["sourceRef"],
        "workspaceRevision": record["workspaceRevision"],
        "symbolName": "café",
        "symbolKind": "identifier",
        "provider": "TREE_SITTER_CST",
        "producerRevision": "tree-sitter:fixture-v1",
        "sourceRevision": record["sourceRevision"],
        "contentSha256": record["contentSha256"],
        "byteStart": byte_start,
        "byteEnd": byte_start + len(symbol_name),
    }
    with_symbol = build_source_scoped_lexical_ngram_feature_evidence_v1({**record, "symbolEvidence": [symbol]})
    assert any("symbol-version:fixture-cafe" in item["symbolVersionIds"] for item in with_symbol)
    with pytest.raises(ValueError, match="SYMBOL_EVIDENCE_SOURCE_REVISION_MISMATCH"):
        build_source_scoped_lexical_ngram_feature_evidence_v1({**record, "symbolEvidence": [{**symbol, "sourceRevision": "sha256:" + "c" * 64}]})
    with pytest.raises(ValueError, match="SYMBOL_EVIDENCE_SPAN_NOT_UTF8_BOUNDARY"):
        build_source_scoped_lexical_ngram_feature_evidence_v1({**record, "symbolEvidence": [{**symbol, "byteStart": byte_start + 4}]})
    with pytest.raises(ValueError, match="SYMBOL_EVIDENCE_SOURCE_REF_MISMATCH"):
        build_source_scoped_lexical_ngram_feature_evidence_v1({**record, "symbolEvidence": [{**symbol, "sourceRef": "docs/.okf/other.md"}]})
    with pytest.raises(ValueError, match="SYMBOL_EVIDENCE_SYMBOL_NAME_NOT_IN_SPAN"):
        build_source_scoped_lexical_ngram_feature_evidence_v1({**record, "symbolEvidence": [{**symbol, "symbolName": "other"}]})


def test_bundle_rejects_incompatible_or_missing_eg2_receipts() -> None:
    rng = np.random.default_rng(29)
    terms = {
        "ATLASDOM:retrieval": OboTermV1(
            id="ATLASDOM:retrieval", name="retrieval", synonyms=(), is_a=(), relationships=(),
        )
    }
    content = "source qualified semantic retrieval"
    record = {
        "id": "chunk", "packetKey": "packet:fixture", "sourceRef": "docs/.okf/source.md",
        "sourceRevision": "sha256:" + "a" * 64, "workspaceRevision": "sha256:" + "b" * 64,
        "content": content, "contentSha256": sha256(content.encode("utf-8")).hexdigest(),
        "feature_id": "feature:retrieval", "feature_label": "retrieval",
        "feature_label_revision": "feature-label-fixture-v1", "taxonomy_revision": "sha256:" + "c" * 64,
        "domain_class": "retrieval", "obo_id": "ATLASDOM:retrieval", "confidence": 0.9,
        "vector_768": rng.normal(size=768).astype(np.float32),
        "representation_id": "semantic_768_eg2_trt_rtx_v1", "model_revision": "sha256:" + "d" * 64,
        "embeddingInputSha256": "sha256:" + "e" * 64, "embeddingReceiptSha256": "sha256:" + "f" * 64,
    }
    kwargs = dict(query_text="retrieval", obo_terms=terms, task_id="task-fixture", workspace_revision=record["workspaceRevision"])
    with pytest.raises(ValueError, match="EG2_REPRESENTATION_MISMATCH"):
        build_structured_binary_grpc_upsert_bundle_v1([{**record, "representation_id": "legacy-768"}], **kwargs)
    with pytest.raises(ValueError, match="EG2_MODEL_REVISION_INVALID"):
        build_structured_binary_grpc_upsert_bundle_v1([{**record, "model_revision": "embeddinggemma:latest"}], **kwargs)
    with pytest.raises(ValueError, match="BUNDLE_RECORD_FIELDS_MISSING"):
        build_structured_binary_grpc_upsert_bundle_v1([{k: v for k, v in record.items() if k != "embeddingReceiptSha256"}], **kwargs)


def test_graph_json_vs_geojson_separation() -> None:
    graph_json = build_graph_json_knowledge_projection_v1(
        nodes=[
            {"id": "tree-node-001", "type": "function", "symbol": "BuildEG2MRLPointStruct"},
            {"id": "ATLASDOM:retrieval", "type": "domain"},
        ],
        edges=[
            {"source": "tree-node-001", "target": "ATLASDOM:retrieval", "relation": "classified_as", "status": "proposal"}
        ],
    )
    assert graph_json["schema"] == "atlas.graph-json.v1"
    assert graph_json["csrAdjacency"]["crow"] == [0, 1, 1]
    assert graph_json["csrAdjacency"]["col"] == [1]
    assert graph_json["canonicalAuthority"] is False
