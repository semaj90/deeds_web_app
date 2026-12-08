import asyncio
import os
import sys
import unittest

import httpx
from pydantic import ValidationError

_REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
if _REPO_ROOT not in sys.path:
    sys.path.insert(0, _REPO_ROOT)

from fastapi import HTTPException
from scripts.atlas.atlas_async_rag_pipeline_v1 import (
    AtlasAsyncClients,
    RouteRequest,
    create_atlas_rag_app,
    detect_keyword_route,
    extract_lexical_and_ly_features,
    normalize_ly_adverb,
    run_consolidated_async_recall,
    route_query,
    score_degraded_lexical,
    should_trigger_mcp_memory,
    smoothed_helper_utility,
    stitch_bm25_chunks,
    validate_representation_isolation,
)
from scripts.atlas.hypergraph_rag_helpers_v1 import NaryFact


class _OfflineMockClients(AtlasAsyncClients):
    async def embed_eg2(self, client, texts, dim=768):
        return None  # Force degraded lexical path

    async def pos_tag_8095(self, client, text):
        return {"nouns": ["schema", "index"], "proper_nouns": ["Postgres"], "adverbs": ["atomically"]}


class _EmbeddingOnlyClients(AtlasAsyncClients):
    async def embed_eg2(self, client, texts, dim=768):
        return [[0.25] * dim]

    async def pos_tag_8095(self, client, text):
        return None


class AtlasAsyncRagPipelineTest(unittest.TestCase):
    def test_lexical_ly_adverbs_and_bm25_stitching(self) -> None:
        feats = extract_lexical_and_ly_features(
            "persist contextual_proposals atomically and safely",
            {"nouns": ["contextual_proposals"], "adverbs": ["atomically", "safely"]},
        )
        self.assertIn("atomically", feats.ly_adverbs)
        self.assertIn("safely", feats.ly_adverbs)
        self.assertEqual(normalize_ly_adverb("atomically"), "atomic")
        self.assertEqual(normalize_ly_adverb("asynchronously"), "asynchronous")
        self.assertIn("atomic", feats.bm25_query)
        self.assertIn("contextual_proposals", feats.bm25_query)
        self.assertEqual(detect_keyword_route("run pagerank over obo graph"), "graph_obo_pagerank")
        with self.assertRaises(HTTPException):
            validate_representation_isolation("semantic_768", "EG2_MRL", 768)
        with self.assertRaises(HTTPException):
            validate_representation_isolation("latent_256", "EG2_MRL", 256)

        stitched = stitch_bm25_chunks([
            {"source_ref": "a.ts", "start_byte": 0, "end_byte": 10, "content": "part one", "bm25_score": 0.4},
            {"source_ref": "a.ts", "start_byte": 20, "end_byte": 35, "content": "part two", "bm25_score": 0.8},
        ])
        self.assertEqual(len(stitched), 1)
        self.assertIn("part one\npart two", stitched[0]["content"])
        self.assertEqual(stitched[0]["bm25_score"], 0.8)

    def test_degraded_lexical_and_keyword_mcp_memory(self) -> None:
        self.assertTrue(should_trigger_mcp_memory("recall previous schema error fix"))
        self.assertGreater(score_degraded_lexical(0.9, 1.0), score_degraded_lexical(0.2, 1.0))

        rev = "sha256:" + ("a" * 64)
        fact = NaryFact("edge:1", ("kw:schema", "dom:pg18"), "uniqueIndex schema fix", 80, rev)
        result = asyncio.run(
            run_consolidated_async_recall(
                task_id="task-1",
                query="fix schema error atomically",
                workspace_revision=rev,
                facts=[fact],
                bm25_rows=[{"source_ref": "schema.ts", "start_byte": 0, "end_byte": 12, "content": "uniqueIndex", "bm25_score": 0.7}],
                clients=_OfflineMockClients(),
                pg_memory_recall_fn=lambda q: [{"memory_id": "mem-1", "query": q}],
            )
        )
        self.assertEqual(result["mode"], "DEGRADED_LEXICAL")
        self.assertEqual(result["retrieval_mode"], "CANDIDATE_INPUTS_ONLY")
        self.assertIsNone(result["dense_score"])
        self.assertEqual(result["reason"], "EG2_RUNTIME_UNAVAILABLE")
        self.assertFalse(result["dense_available"])
        self.assertFalse(result["direct_ollama_embedding_fallback"])
        self.assertEqual(result["authority"], "PROPOSAL_ONLY")
        self.assertFalse(result["semanticAvailable"])
        self.assertTrue(result["mcpMemoryTriggered"])
        self.assertEqual(len(result["mcpMemoryHits"]), 1)
        self.assertEqual(result["proposalPacket"]["qualification"], "ABSTAIN")
        self.assertEqual(result["rrfFusionHint"]["owner"], "SearchRuntime")
        self.assertFalse(result["rrfFusionHint"]["serverSideQdrantRrf"])
        self.assertTrue(result["rrfFusionHint"]["bm42Retired"])
        self.assertFalse(result["rrfFusionHint"]["graphAddedRetrievalVote"])
        self.assertFalse(result["rrfFusionHint"]["trainingEligible"])
        self.assertEqual(result["rrfFusionHint"]["tensorTileShape"], "4x4x6")
        self.assertEqual(result["rrfFusionHint"]["degradedWeights"], {"bm25": 0.85, "recency": 0.15})
        self.assertEqual(result["contextBudgetHint"]["retrievalTokens"], 1200)
        self.assertTrue(result["contextBudgetHint"]["requiresFinalTokenization"])
        self.assertEqual(result["metricTransportHint"]["schema"], "atlas.feature-row-rpc-packet.v1")
        self.assertEqual(result["metricTransportHint"]["columns"], 10)
        self.assertEqual(result["tensorHint"]["shape"], [4, 4, 6])
        self.assertTrue(result["tensorHint"]["requiresMappingRecipe"])
        self.assertTrue(result["tensorHint"]["requiresGpuLease"])
        self.assertEqual(len(result["handles"]), 1)
        self.assertEqual(result["handles"][0]["source_ref"], "schema.ts")
        self.assertAlmostEqual(smoothed_helper_utility(0, 0), 0.5)
        self.assertAlmostEqual(smoothed_helper_utility(1, 1), 0.6)
        self.assertAlmostEqual(smoothed_helper_utility(48, 50), 50 / 54)
        self.assertFalse(result["executionAllowed"])

    def test_encoder_success_does_not_claim_dense_retrieval_or_score(self) -> None:
        result = asyncio.run(
            run_consolidated_async_recall(
                task_id="task-2",
                query="find exact parser behavior",
                workspace_revision="sha256:" + ("c" * 64),
                facts=[],
                bm25_rows=[],
                clients=_EmbeddingOnlyClients(),
            )
        )
        self.assertTrue(result["embedding_available"])
        self.assertFalse(result["dense_available"])
        self.assertFalse(result["semanticAvailable"])
        self.assertIsNone(result["dense_score"])
        self.assertEqual(result["reason"], "EG2_RETRIEVAL_NOT_WIRED")
        self.assertEqual(result["retrieval_mode"], "NO_RETRIEVAL_CANDIDATES")
        self.assertEqual(result["rrfFusionHint"]["lanes"], [])
        self.assertFalse(result["rrfFusionHint"]["fusionReady"])

    def test_8095_pos_endpoint_matches_existing_sidecar_route(self) -> None:
        seen = {}

        def respond(request: httpx.Request) -> httpx.Response:
            seen["path"] = request.url.path
            seen["json"] = request.read().decode("utf-8")
            return httpx.Response(200, json={"nouns": ["schema"]})

        async def run() -> dict:
            async with httpx.AsyncClient(transport=httpx.MockTransport(respond)) as client:
                return await AtlasAsyncClients().pos_tag_8095(client, "schema")

        result = asyncio.run(run())
        self.assertEqual(seen["path"], "/pos")
        self.assertIn('"text":"schema"', seen["json"])
        self.assertEqual(result, {"nouns": ["schema"]})

    def test_route_requires_real_revision_and_fails_closed_without_providers(self) -> None:
        with self.assertRaises(ValidationError):
            RouteRequest(query="query", task_id="task-3", deadline_ms=500, candidate_limit=5)
        req = RouteRequest(
            query="query",
            task_id="task-3",
            workspace_revision="sha256:" + ("d" * 64),
            deadline_ms=500,
            candidate_limit=5,
        )
        with self.assertRaises(HTTPException) as error:
            asyncio.run(route_query(req))
        self.assertEqual(error.exception.status_code, 503)
        self.assertEqual(error.exception.detail, "SERVER_AUTHORIZATION_AND_RETRIEVAL_PROVIDERS_NOT_WIRED")

    def test_fastapi_recall_endpoint_timeout_and_isolation(self) -> None:
        rev = "sha256:" + ("e" * 64)

        class _SlowClients(AtlasAsyncClients):
            async def embed_eg2(self, http_client, texts, dim=768):
                await asyncio.sleep(0.2)
                return None

            async def pos_tag_8095(self, http_client, text):
                await asyncio.sleep(0.2)
                return None

        async def run_asgi() -> None:
            transport = httpx.ASGITransport(app=create_atlas_rag_app(clients=_OfflineMockClients()))
            async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
                res = await client.post(
                    "/atlas-rag/v1/recall",
                    json={
                        "query": "fix schema error atomically",
                        "task_id": "task-fastapi-1",
                        "workspace_revision": rev,
                        "deadline_ms": 2000,
                        "candidate_limit": 1,
                        "representation_id": "embeddinggemma2-trt-rtx-code-retrieval-doc-v1",
                        "representation_family": "EG2_MRL",
                        "dim": 768,
                        "detail": "summary",
                        "bm25_rows": [
                            {"source_ref": "a.ts", "start_byte": 0, "end_byte": 10, "content": "one", "bm25_score": 0.9},
                            {"source_ref": "b.ts", "start_byte": 0, "end_byte": 10, "content": "two", "bm25_score": 0.5},
                        ],
                        "facts": [
                            {
                                "fact_id": "edge:fastapi-1",
                                "entities": ["kw:schema", "dom:pg18"],
                                "text": "schema fix",
                                "tokens": 40,
                                "workspace_revision": rev,
                            }
                        ],
                    },
                )
                self.assertEqual(res.status_code, 200)
                body = res.json()
                self.assertEqual(body["authority"], "PROPOSAL_ONLY")
                self.assertFalse(body["executionAllowed"])
                self.assertEqual(len(body["handles"]), 1)
                self.assertEqual(body["stitchedBm25Chunks"], [])
                self.assertEqual(body["route"], "memory_recall")

                bad = await client.post(
                    "/atlas-rag/v1/recall",
                    json={
                        "query": "fix schema error",
                        "task_id": "task-fastapi-2",
                        "workspace_revision": rev,
                        "deadline_ms": 1000,
                        "candidate_limit": 5,
                        "representation_id": "semantic_768",
                        "representation_family": "EG2_MRL",
                        "dim": 768,
                    },
                )
                self.assertEqual(bad.status_code, 400)
                self.assertEqual(bad.json()["detail"], "EG1_EG2_ALIASING_FORBIDDEN")

            slow_transport = httpx.ASGITransport(app=create_atlas_rag_app(clients=_SlowClients()))
            async with httpx.AsyncClient(transport=slow_transport, base_url="http://testserver") as slow_client:
                timeout_res = await slow_client.post(
                    "/atlas-rag/v1/recall",
                    json={
                        "query": "slow query",
                        "task_id": "task-fastapi-3",
                        "workspace_revision": rev,
                        "deadline_ms": 5,
                        "candidate_limit": 5,
                    },
                )
                self.assertEqual(timeout_res.status_code, 504)
                self.assertEqual(timeout_res.json()["detail"], "DEADLINE_EXCEEDED")

        asyncio.run(run_asgi())


if __name__ == "__main__":
    unittest.main()
