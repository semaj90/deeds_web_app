from __future__ import annotations

import numpy as np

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

    bundle = build_structured_binary_grpc_upsert_bundle_v1(
        records,
        query_text="bm25_code qdrant mrl 256 768",
        obo_terms=obo_terms,
        task_id="task-eg2-mrl-01",
        workspace_revision="sha256:" + "a" * 64,
        dag_edges=[("chunk-1", "chunk-3")],
        max_context_tokens=8192,
    )

    assert bundle["canonicalAuthority"] is False
    assert bundle["writesPerformed"] is False
    assert bundle["aqfbColdBytes"][:4] == b"BFQA"
    assert bundle["context8kManifest"]["usedTokens"] <= 8192
    assert bundle["context8kManifest"]["rawHitsPassedToLlm"] is False
    assert bundle["gpjsonGraphrag"]["nonVotingProjection"] is True
    assert bundle["adaptiveMlpBackprop"]["finalLoss"] < bundle["adaptiveMlpBackprop"]["initialLoss"]
    assert len(bundle["grpcUpsertPoints"]) == 3
    assert len(bundle["grpcUpsertPoints"][0]["eg2_256"]) == 256
    assert len(bundle["grpcUpsertPoints"][0]["eg2_768"]) == 768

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
