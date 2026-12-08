from __future__ import annotations

import asyncio
import math
import re
from dataclasses import dataclass
from typing import Any, Callable, Literal, Sequence

import httpx
from fastapi import APIRouter, FastAPI, HTTPException
from pydantic import BaseModel, Field

from scripts.atlas.hypergraph_rag_helpers_v1 import (
    HyperRAGRetriever,
    NaryFact,
    build_ace_chain_proposal_packet,
    pack_pfb1_nibble_safetensor,
)

# ---------------------------------------------------------------------------
# 1. Lexical Nouns, -ly Adverbs, and BM25 Stitching Helpers
# ---------------------------------------------------------------------------
_IDENT_RE = re.compile(r"[A-Za-z_][A-Za-z0-9_]{1,63}")
_LY_ADV_RE = re.compile(r"\b[a-z]{3,}ly\b", re.IGNORECASE)


@dataclass(frozen=True)
class LexicalFeatures:
    identifiers: tuple[str, ...]
    nouns: tuple[str, ...]
    ly_adverbs: tuple[str, ...]
    bm25_query: str


def normalize_ly_adverb(token: str) -> str | None:
    """Normalize -ly adverbs to base stem (e.g., asynchronously -> asynchronous, automatically -> automatic)."""
    low = token.lower()
    if len(low) <= 4 or not low.endswith("ly"):
        return None
    if low.endswith("ically"):
        return low[:-4]  # atomically -> atomic, automatically -> automatic
    return low[:-2]


def extract_lexical_and_ly_features(
    text: str,
    pos_payload: dict[str, Any] | None = None,
) -> LexicalFeatures:
    """Combine :8095 spaCy POS nouns/adverbs with code identifiers and -ly normalization for BM25 stitching."""
    identifiers = tuple(dict.fromkeys(_IDENT_RE.findall(text)))
    ly_from_text = {w.lower() for w in _LY_ADV_RE.findall(text)}

    nouns: list[str] = []
    if pos_payload:
        nouns.extend(str(n) for n in (pos_payload.get("nouns") or []))
        nouns.extend(str(n) for n in (pos_payload.get("proper_nouns") or []))
        for adv in pos_payload.get("adverbs") or []:
            if str(adv).lower().endswith("ly"):
                ly_from_text.add(str(adv).lower())
    else:
        nouns.extend(tok for tok in identifiers if not tok.lower().endswith("ly"))

    dedup_nouns = tuple(dict.fromkeys(nouns))
    dedup_ly = tuple(sorted(ly_from_text))
    ly_bases = [b for w in dedup_ly if (b := normalize_ly_adverb(w)) is not None]
    stitched_terms = list(dict.fromkeys([*identifiers[:12], *dedup_nouns[:12], *dedup_ly[:6], *ly_bases[:6]]))
    return LexicalFeatures(
        identifiers=identifiers,
        nouns=dedup_nouns,
        ly_adverbs=dedup_ly,
        bm25_query=" ".join(stitched_terms),
    )


def stitch_bm25_chunks(
    rows: Sequence[dict[str, Any]],
    *,
    max_chars: int = 2400,
) -> list[dict[str, Any]]:
    """Stitch adjacent PG18 pg_search BM25/FTS chunks by (source_ref, start_byte) without duplicating."""
    ordered = sorted(
        rows,
        key=lambda r: (str(r.get("source_ref") or ""), int(r.get("start_byte") or 0)),
    )
    stitched: list[dict[str, Any]] = []
    total_chars = 0

    for row in ordered:
        text = str(row.get("content") or row.get("text") or "").strip()
        if not text:
            continue
        if stitched and stitched[-1]["source_ref"] == row.get("source_ref"):
            prev_end = int(stitched[-1].get("end_byte") or 0)
            cur_start = int(row.get("start_byte") or 0)
            if cur_start <= prev_end + 64:
                merged = stitched[-1]["content"] + "\n" + text
                if total_chars + len(text) + 1 <= max_chars:
                    stitched[-1]["content"] = merged
                    stitched[-1]["end_byte"] = max(prev_end, int(row.get("end_byte") or prev_end))
                    stitched[-1]["bm25_score"] = max(
                        float(stitched[-1].get("bm25_score") or 0.0),
                        float(row.get("bm25_score") or 0.0),
                    )
                    total_chars += len(text) + 1
                    continue
        if total_chars + len(text) > max_chars:
            break
        stitched.append({
            "source_ref": row.get("source_ref"),
            "source_revision": row.get("source_revision"),
            "start_byte": int(row.get("start_byte") or 0),
            "end_byte": int(row.get("end_byte") or len(text)),
            "content": text,
            "bm25_score": float(row.get("bm25_score") or 0.0),
        })
        total_chars += len(text)
    return stitched


# ---------------------------------------------------------------------------
# 2. Async :8094 EG2 + :8095 AST/POS/OBO + :8098 PageRank + Degraded Lexical
# ---------------------------------------------------------------------------
KEYWORD_MEMORY_TRIGGERS = ("remember", "recall", "previous", "decision", "error", "pattern", "schema", "fix")


def should_trigger_mcp_memory(query: str) -> bool:
    q = query.lower()
    return any(kw in q for kw in KEYWORD_MEMORY_TRIGGERS)


@dataclass
class AtlasAsyncClients:
    eg2_url: str = "http://127.0.0.1:8094"
    nlp_8095_url: str = "http://127.0.0.1:8095"
    gpu_8098_url: str = "http://127.0.0.1:8098"
    timeout_s: float = 5.0

    async def embed_eg2(self, client: httpx.AsyncClient, texts: list[str], dim: int = 768) -> list[list[float]] | None:
        try:
            resp = await client.post(
                f"{self.eg2_url}/embed",
                json={"texts": texts, "dim": dim},
                timeout=self.timeout_s,
            )
            if resp.status_code != 200:
                return None
            data = resp.json()
            return data.get("embeddings")
        except Exception:
            return None

    async def pos_tag_8095(self, client: httpx.AsyncClient, text: str) -> dict[str, Any] | None:
        try:
            resp = await client.post(
                f"{self.nlp_8095_url}/pos",
                json={"text": text},
                timeout=self.timeout_s,
            )
            return resp.json() if resp.status_code == 200 else None
        except Exception:
            return None

    async def ast_chunk_8095(
        self, client: httpx.AsyncClient, file_path: str, language: str, source: str, source_revision: str
    ) -> dict[str, Any] | None:
        try:
            resp = await client.post(
                f"{self.nlp_8095_url}/ast/chunk",
                json={
                    "file_path": file_path,
                    "language": language,
                    "source": source,
                    "sourceRevision": source_revision,
                },
                timeout=self.timeout_s,
            )
            return resp.json() if resp.status_code == 200 else None
        except Exception:
            return None

    async def pagerank_8098(
        self, client: httpx.AsyncClient, edges: list[tuple[int, int]], num_nodes: int
    ) -> dict[str, Any] | None:
        try:
            resp = await client.post(
                f"{self.gpu_8098_url}/pagerank",
                json={"edges": edges, "num_nodes": num_nodes},
                timeout=self.timeout_s,
            )
            return resp.json() if resp.status_code == 200 else None
        except Exception:
            return None


def score_degraded_lexical(bm25_score: float, age_hours: float, half_life_hours: float = 336.0) -> float:
    """Configurable half-life decay R(t) = 2^(-t/H) for degraded lexical scoring (default H=336h / 14d)."""
    h = max(1.0, float(half_life_hours))
    recency = math.pow(2.0, -max(0.0, age_hours) / h)
    return 0.85 * max(0.0, bm25_score) + 0.15 * recency


def smoothed_helper_utility(useful_count: int, evaluated_count: int) -> float:
    """Smoothed helper utility estimator: P = (u + 2) / (n + 4). Starts at 0.5 for unseen helpers."""
    u = max(0, int(useful_count))
    n = max(u, int(evaluated_count))
    return (u + 2) / (n + 4)


def build_compact_candidate_handles(
    stitched_chunks: Sequence[dict[str, Any]],
    *,
    max_handles: int = 12,
) -> list[dict[str, Any]]:
    """Handle-first recall: return lightweight source-bound handles before full content hydration."""
    handles: list[dict[str, Any]] = []
    for idx, chunk in enumerate(stitched_chunks[:max_handles]):
        content = str(chunk.get("content") or "")
        handles.append({
            "handle_id": f"hdl-{idx + 1}",
            "source_ref": chunk.get("source_ref"),
            "source_revision": chunk.get("source_revision"),
            "start_byte": int(chunk.get("start_byte") or 0),
            "end_byte": int(chunk.get("end_byte") or 0),
            "summary": content[:160],
            "bm25_score": float(chunk.get("bm25_score") or 0.0),
            "fetch_hint": "atlas_read_source_window(source_ref, start_byte, end_byte)",
        })
    return handles


async def run_consolidated_async_recall(
    *,
    task_id: str,
    query: str,
    workspace_revision: str,
    facts: Sequence[NaryFact],
    bm25_rows: Sequence[dict[str, Any]],
    clients: AtlasAsyncClients | None = None,
    http_client: httpx.AsyncClient | None = None,
    pg_memory_recall_fn: Callable[[str], list[dict[str, Any]]] | None = None,
) -> dict[str, Any]:
    """Async/await orchestrator combining EG2 (:8094), POS/AST/OBO (:8095), BM25 stitching, and MCP memory."""
    cfg = clients or AtlasAsyncClients()
    owns_client = http_client is None
    client = http_client or httpx.AsyncClient()
    try:
        eg2_task = asyncio.create_task(cfg.embed_eg2(client, [query], dim=768))
        pos_task = asyncio.create_task(cfg.pos_tag_8095(client, query))
        eg2_vecs, pos_payload = await asyncio.gather(eg2_task, pos_task)
    finally:
        if owns_client:
            await client.aclose()

    lexical = extract_lexical_and_ly_features(query, pos_payload)
    stitched = stitch_bm25_chunks(bm25_rows)
    embedding_available = bool(eg2_vecs and len(eg2_vecs) > 0)
    # Query embedding is not candidate retrieval. This scaffold has no qualified
    # EG2 retrieval provider and must not claim a dense lane from an encoder response.
    dense_retrieval_available = False

    # Keyword-triggered persistent PostgreSQL MCP memory recall
    memory_triggered = should_trigger_mcp_memory(query)
    memory_hits = pg_memory_recall_fn(lexical.bm25_query) if (memory_triggered and pg_memory_recall_fn) else []

    retriever = HyperRAGRetriever(facts)
    seed_entities = {f"kw:{tok}" for tok in lexical.identifiers[:4]}
    chain = retriever.hyper_retriever(
        seed_entities=seed_entities,
        semantic_score_fn=None,
        max_hops=3,
        token_budget=1200,
    )

    # Pack compact PFB1 nibble SafeTensor kernel over retrieved rank nibbles
    nibbles = [min(15, max(0, idx + 1)) for idx in range(max(1, len(chain)))]
    kernel_bytes = pack_pfb1_nibble_safetensor(
        nibbles,
        {
            "task_id": task_id,
            "mode": "DEGRADED_LEXICAL" if stitched else "PROPOSAL_ONLY",
            "model_space": "semantic_768_eg2",
        },
    )

    proposal_packet = (
        build_ace_chain_proposal_packet(
            task_id=task_id,
            facts=chain,
            rank=1,
            workspace_revision=workspace_revision,
            in_ellipsoid=False,
            rpc_kernel_bytes=kernel_bytes,
        )
        if chain
        else None
    )

    return {
        "schema": "atlas.consolidated-async-recall.v1",
        "mode": "DEGRADED_LEXICAL" if stitched else "PROPOSAL_ONLY",
        "retrieval_mode": "CANDIDATE_INPUTS_ONLY" if (stitched or facts) else "NO_RETRIEVAL_CANDIDATES",
        "dense_requested": True,
        "dense_available": dense_retrieval_available,
        "dense_score": None,
        "embedding_available": embedding_available,
        "reason": "EG2_RETRIEVAL_NOT_WIRED" if embedding_available else "EG2_RUNTIME_UNAVAILABLE",
        "direct_ollama_embedding_fallback": False,
        "active_lanes": (["BM25_CANDIDATE_INPUT"] if stitched else []) + (["HYPERGRAPH_ADVISORY_INPUT"] if facts else []),
        "semanticAvailable": dense_retrieval_available,
        "lexical": {
            "identifiers": list(lexical.identifiers),
            "nouns": list(lexical.nouns),
            "lyAdverbs": list(lexical.ly_adverbs),
            "bm25Query": lexical.bm25_query,
        },
        "stitchedBm25Chunks": stitched,
        "handles": build_compact_candidate_handles(stitched),
        "mcpMemoryTriggered": memory_triggered,
        "mcpMemoryHits": memory_hits,
        "proposalPacket": proposal_packet,
        "rrfFusionHint": {
            "owner": "SearchRuntime",
            "serverSideQdrantRrf": False,
            "qdrantServerSideFusion": False,
            "bm42Retired": True,
            "graphAddedRetrievalVote": False,
            "collapseRepresentationAliases": True,
            "collapseDuplicateSourceIdentities": True,
            "rrfK": 60,
            "lanes": (["bm25_candidate_input"] if stitched else []) + (["hypergraph_advisory_input"] if facts else []),
            "fusionReady": False,
            "reason": "SEARCH_RUNTIME_NOT_CALLED",
            "eg2MrlDimensions": [768, 512, 256, 128],
            "degradedWeights": {"bm25": 0.85, "recency": 0.15} if stitched else None,
            "tokenBudget": 1200,
            "tensorTileShape": "4x4x6",
            "featureRowCols": 10,
            "advisoryOnly": True,
            "trainingEligible": False,
        },
        "contextBudgetHint": {
            "retrievalTokens": 1200,
            "requiresFinalTokenization": True,
        },
        "metricTransportHint": {
            "schema": "atlas.feature-row-rpc-packet.v1",
            "columns": 10,
            "encoding": "float32-le",
            "presenceMask": "lsb0",
        },
        "tensorHint": {
            "shape": [4, 4, 6],
            "shapeCode": 70,
            "optional": True,
            "requiresMappingRecipe": True,
            "requiresGpuLease": True,
        },
        "status": "PROPOSAL_ONLY",
        "authority": "PROPOSAL_ONLY",
        "executionAllowed": False,
    }


# ---------------------------------------------------------------------------
# 3. FastAPI Async Router for :8095 Consolidation + Budget/MRL/AE Gates
# ---------------------------------------------------------------------------
router = APIRouter(prefix="/atlas-rag", tags=["atlas-async-rag"])

EG2_MRL_ALLOWED_DIMS = frozenset({768, 512, 256, 128})
AE_LATENT_ALLOWED_DIMS = frozenset({512, 256, 128, 64})


def validate_representation_isolation(
    representation_id: str,
    representation_family: Literal["EG2_MRL", "AE_LATENT"],
    dim: int,
) -> None:
    """Prevent EG1/EG2 aliasing and MRL-vs-Autoencoder cross-family substitution."""
    if representation_id == "semantic_768":
        raise HTTPException(status_code=400, detail="EG1_EG2_ALIASING_FORBIDDEN")
    if representation_family == "EG2_MRL":
        if dim not in EG2_MRL_ALLOWED_DIMS or representation_id.startswith("latent_"):
            raise HTTPException(status_code=400, detail="EG2_MRL_AE_CROSS_FAMILY_FORBIDDEN")
    elif representation_family == "AE_LATENT":
        if dim not in AE_LATENT_ALLOWED_DIMS or "eg2" in representation_id.lower():
            raise HTTPException(status_code=400, detail="AE_LATENT_EG2_CROSS_FAMILY_FORBIDDEN")


def detect_keyword_route(query: str) -> str:
    q = query.lower()
    if any(k in q for k in ("explore", "why does", "root cause", "synthesize")):
        return "memory_explore"
    if any(k in q for k in ("pagerank", "obo", "graph", "caused_by", "resolved_by")):
        return "graph_obo_pagerank"
    if any(k in q for k in ("safetensor", "mrl", "768", "512", "128")):
        return "safetensors_helper"
    if any(k in q for k in ("document", "ingest", "synopsis", "tier-2")):
        return "tiered_document"
    return "memory_recall"


class RouteRequest(BaseModel):
    query: str = Field(..., min_length=1, max_length=8000)
    task_id: str = Field(..., min_length=1)
    workspace_revision: str = Field(..., pattern=r"^sha256:[0-9a-f]{64}$")
    deadline_ms: int = Field(..., gt=0)
    candidate_limit: int = Field(..., gt=0, le=128)
    representation_id: str = "embeddinggemma2-trt-rtx-code-retrieval-doc-v1"
    representation_family: Literal["EG2_MRL", "AE_LATENT"] = "EG2_MRL"
    dim: int = 768
    detail: Literal["summary", "chunk", "full"] = "summary"


class RecallFactInput(BaseModel):
    fact_id: str = Field(..., min_length=1)
    entities: tuple[str, ...] = Field(..., min_length=1)
    text: str = Field(..., min_length=1)
    tokens: int = Field(default=64, gt=0)
    workspace_revision: str = Field(..., pattern=r"^sha256:[0-9a-f]{64}$")


class RecallRequest(BaseModel):
    query: str = Field(..., min_length=1, max_length=8000)
    task_id: str = Field(..., min_length=1)
    workspace_revision: str = Field(..., pattern=r"^sha256:[0-9a-f]{64}$")
    deadline_ms: int = Field(..., gt=0, le=30000)
    candidate_limit: int = Field(..., gt=0, le=128)
    representation_id: str = "embeddinggemma2-trt-rtx-code-retrieval-doc-v1"
    representation_family: Literal["EG2_MRL", "AE_LATENT"] = "EG2_MRL"
    dim: int = 768
    detail: Literal["summary", "chunk", "full"] = "summary"
    bm25_rows: list[dict[str, Any]] = Field(default_factory=list)
    facts: list[RecallFactInput] = Field(default_factory=list)


@router.post("/v1/route")
async def route_query(req: RouteRequest) -> dict[str, Any]:
    validate_representation_isolation(req.representation_id, req.representation_family, req.dim)
    # No server-side authorization or real retrieval/SearchRuntime provider is
    # injected here. Do not treat request-body booleans or empty candidate inputs
    # as permission or a successful retrieval response.
    raise HTTPException(status_code=503, detail="SERVER_AUTHORIZATION_AND_RETRIEVAL_PROVIDERS_NOT_WIRED")


@router.post("/v1/recall")
async def recall_consolidated(req: RecallRequest) -> dict[str, Any]:
    validate_representation_isolation(req.representation_id, req.representation_family, req.dim)
    facts = [
        NaryFact(
            f.fact_id,
            f.entities,
            f.text,
            f.tokens,
            f.workspace_revision,
        )
        for f in req.facts
    ]
    clients = getattr(recall_consolidated, "_clients", None)
    try:
        payload = await asyncio.wait_for(
            run_consolidated_async_recall(
                task_id=req.task_id,
                query=req.query,
                workspace_revision=req.workspace_revision,
                facts=facts,
                bm25_rows=req.bm25_rows,
                clients=clients,
            ),
            timeout=req.deadline_ms / 1000.0,
        )
    except asyncio.TimeoutError as exc:
        raise HTTPException(status_code=504, detail="DEADLINE_EXCEEDED") from exc

    payload["handles"] = payload["handles"][: req.candidate_limit]
    if req.detail == "summary":
        payload["stitchedBm25Chunks"] = []
    payload["route"] = detect_keyword_route(req.query)
    payload["representation_id"] = req.representation_id
    payload["representation_family"] = req.representation_family
    payload["dim"] = req.dim
    payload["detail"] = req.detail
    return payload


def create_atlas_rag_app(*, clients: AtlasAsyncClients | None = None) -> FastAPI:
    """Create a standalone FastAPI app exposing the Atlas async RAG consolidation router."""
    if clients is not None:
        recall_consolidated._clients = clients  # type: ignore[attr-defined]
    application = FastAPI(title="Atlas Async RAG Consolidation", version="1.0.0")
    application.include_router(router)
    return application


app = create_atlas_rag_app()
