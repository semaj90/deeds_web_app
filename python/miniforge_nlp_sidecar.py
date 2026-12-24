#!/usr/bin/env python3
"""
Miniforge NLP sidecar.

This is the Python process behind the Atlas NLP middleware lane.
It is currently Docker-hosted in a Python 3.13 slim container, even though
the service name retains the historical "miniforge" label.

It keeps the hot TypeScript path thin while handling:

- LangExtract-compatible text extraction
- spaCy entity extraction when available
- tree-sitter chunking when available
- ast-grep structural features when available
- optional PyTorch feature summaries

The service degrades cleanly when optional packages are missing. A future
GPU-sidecar may add CUDA/PyTorch explicitly, but that is not part of the
current checked-in runtime.
"""

from __future__ import annotations

import bisect
import hashlib
import importlib
import json
from importlib import metadata as importlib_metadata
from datetime import datetime, timezone
import os
import re
import sys
import tempfile
import time
import unicodedata
import urllib.error
import urllib.request
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal, Optional

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from atlas_structural_provenance import find_occurrence_positions, occurrence_to_absolute_byte_position

try:
    from atlas_nlp_classification_helper_v1 import ClassificationRequestV1, classify_request
    CLASSIFICATION_HELPER_AVAILABLE = True
except Exception:
    ClassificationRequestV1 = None  # type: ignore[assignment]
    classify_request = None  # type: ignore[assignment]
    CLASSIFICATION_HELPER_AVAILABLE = False

try:
    _CLASSIFICATION_HELPER_SOURCE_PATH = (
        Path(classify_request.__code__.co_filename)
        if callable(classify_request)
        else None
    )
    _CLASSIFICATION_HELPER_SOURCE_SHA256_AT_IMPORT = (
        hashlib.sha256(_CLASSIFICATION_HELPER_SOURCE_PATH.read_bytes()).hexdigest()
        if _CLASSIFICATION_HELPER_SOURCE_PATH is not None and _CLASSIFICATION_HELPER_SOURCE_PATH.is_file()
        else None
    )
except Exception:  # unreadable or unavailable helper: report absence, never a guessed digest
    _CLASSIFICATION_HELPER_SOURCE_PATH = None
    _CLASSIFICATION_HELPER_SOURCE_SHA256_AT_IMPORT = None

try:
    import uvicorn
except ImportError as exc:  # pragma: no cover - launcher/runtime only
    raise RuntimeError("uvicorn is required to run the NLP sidecar") from exc

try:
    from atlas_langextract_runtime import load_langextract

    langextract = load_langextract()  # type: ignore
    LANGEXTRACT_AVAILABLE = True
except Exception:
    langextract = None  # type: ignore
    LANGEXTRACT_AVAILABLE = False

try:
    from bs4 import BeautifulSoup  # type: ignore
    BEAUTIFULSOUP_AVAILABLE = True
except Exception:
    BeautifulSoup = None  # type: ignore
    BEAUTIFULSOUP_AVAILABLE = False

try:
    TREESITTER_CHUNKER_MODULE_NAME = None
    TREESITTER_CHUNKER_MODULE = None
    for candidate in ("treesitter_chunker", "tree_sitter_chunker", "chunker"):
        try:
            TREESITTER_CHUNKER_MODULE = importlib.import_module(candidate)
            TREESITTER_CHUNKER_MODULE_NAME = candidate
            break
        except Exception:
            continue
    TREESITTER_CHUNKER_AVAILABLE = TREESITTER_CHUNKER_MODULE is not None
except Exception:
    TREESITTER_CHUNKER_MODULE_NAME = None
    TREESITTER_CHUNKER_MODULE = None  # type: ignore[assignment]
    TREESITTER_CHUNKER_AVAILABLE = False

try:
    import spacy  # type: ignore
    SPACY_AVAILABLE = True
except Exception:
    spacy = None  # type: ignore
    SPACY_AVAILABLE = False

try:
    import torch  # type: ignore
    TORCH_AVAILABLE = True
except Exception:
    torch = None  # type: ignore
    TORCH_AVAILABLE = False

try:
    from tree_sitter_language_pack import get_parser  # type: ignore
    TREE_SITTER_AVAILABLE = True
except Exception:
    get_parser = None  # type: ignore
    TREE_SITTER_AVAILABLE = False

try:
    import ctypes
    import tree_sitter as _ts_mod  # type: ignore
except Exception:
    ctypes = None  # type: ignore
    _ts_mod = None  # type: ignore

_PINNED_SVELTE_SO_SHA256 = "72282f98a2e71e87b1faad0e568e773c407e319ea83c0aac7fa4a86625cf13c3"
_PINNED_SVELTE_DLL_SHA256 = "25a74a5befbd76d29d06e93517975c4d153249962b54cd6f0175096309de8fe1"
_SVELTE_GRAMMAR_LANGUAGE: Any = None
_SVELTE_GRAMMAR_SHA256: Optional[str] = None
_SVELTE_GRAMMAR_PATH: Optional[str] = None


def _init_pinned_svelte_grammar() -> None:
    global _SVELTE_GRAMMAR_LANGUAGE, _SVELTE_GRAMMAR_SHA256, _SVELTE_GRAMMAR_PATH
    if ctypes is None or _ts_mod is None:
        return
    repo_root = Path(__file__).resolve().parent.parent
    env_path = os.getenv("ATLAS_SVELTE_GRAMMAR_SO", "").strip()
    if os.name == "nt":
        candidates = [
            Path(env_path) if env_path else None,
            repo_root / "packages" / "atlas-svelte-grammar" / "dist" / "win32-x64" / "tree-sitter-svelte.dll",
        ]
        expected_sha = _PINNED_SVELTE_DLL_SHA256
    else:
        candidates = [
            Path(env_path) if env_path else None,
            Path("/workspace/packages/atlas-svelte-grammar/dist/linux-x64/tree-sitter-svelte-e36b60c.so"),
            repo_root / "packages" / "atlas-svelte-grammar" / "dist" / "linux-x64" / "tree-sitter-svelte-e36b60c.so",
        ]
        expected_sha = _PINNED_SVELTE_SO_SHA256
    for cand in candidates:
        if cand is None or not cand.is_file():
            continue
        try:
            digest = hashlib.sha256(cand.read_bytes()).hexdigest()
            if digest != expected_sha:
                continue
            lib = ctypes.cdll.LoadLibrary(str(cand))
            fn = getattr(lib, "tree_sitter_svelte")
            fn.restype = ctypes.c_void_p
            ptr = fn()
            if not ptr:
                continue
            _SVELTE_GRAMMAR_LANGUAGE = _ts_mod.Language(ptr)
            _SVELTE_GRAMMAR_SHA256 = digest
            _SVELTE_GRAMMAR_PATH = str(cand)
            return
        except Exception:
            continue


_init_pinned_svelte_grammar()


def _get_parser_for_language(language: str) -> Any:
    if (language or "").strip().lower() == "svelte" and _SVELTE_GRAMMAR_LANGUAGE is not None and _ts_mod is not None:
        return _ts_mod.Parser(_SVELTE_GRAMMAR_LANGUAGE)
    if get_parser is not None:
        return get_parser(language)
    raise RuntimeError(f"No tree-sitter parser available for {language}")

try:
    from ast_grep_py import SgRoot  # type: ignore
    AST_GREP_AVAILABLE = True
except Exception:
    SgRoot = None  # type: ignore
    AST_GREP_AVAILABLE = False

try:
    import networkx  # type: ignore
    NETWORKX_AVAILABLE = True
except Exception:
    networkx = None  # type: ignore
    NETWORKX_AVAILABLE = False

try:
    import nx_cugraph  # type: ignore
    NX_CUGRAPH_AVAILABLE = True
except Exception:
    nx_cugraph = None  # type: ignore
    NX_CUGRAPH_AVAILABLE = False

try:
    import cugraph  # type: ignore
    CUGRAPH_AVAILABLE = True
except Exception:
    cugraph = None  # type: ignore
    CUGRAPH_AVAILABLE = False

try:
    import cuvs  # type: ignore
    CUVS_AVAILABLE = True
except Exception:
    cuvs = None  # type: ignore
    CUVS_AVAILABLE = False

try:
    import cupy  # type: ignore
    CUPY_AVAILABLE = True
except Exception:
    cupy = None  # type: ignore
    CUPY_AVAILABLE = False

try:
    import numpy as np  # type: ignore
    from sklearn.naive_bayes import MultinomialNB  # type: ignore
    from sklearn.linear_model import LogisticRegression  # type: ignore
    from sklearn.cluster import KMeans  # type: ignore
    SKLEARN_AVAILABLE = True
except Exception:
    np = None  # type: ignore
    MultinomialNB = None  # type: ignore
    LogisticRegression = None  # type: ignore
    KMeans = None  # type: ignore
    SKLEARN_AVAILABLE = False

try:
    import joblib  # type: ignore
    JOBLIB_AVAILABLE = True
except Exception:
    joblib = None  # type: ignore
    JOBLIB_AVAILABLE = False


SOURCE_TYPES = Literal[
    "plain_text",
    "docling_markdown",
    "docling_json",
    "ocr_text",
    "transcript",
    "codebase",
    "general",
]

EXTRACTION_MODES = Literal["entities", "relationships", "concepts", "full"]

app = FastAPI(
    title="Miniforge NLP Sidecar",
    version="1.0.0",
    description="LangExtract-compatible extraction + tree-sitter/ast-grep code analysis",
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def request_timer(request: Request, call_next):
    started = time.perf_counter()
    response = await call_next(request)
    duration_ms = int((time.perf_counter() - started) * 1000)
    response.headers["x-nlp-sidecar-ms"] = str(duration_ms)
    response.headers["x-nlp-sidecar-request-id"] = request.headers.get("x-request-id", "")
    return response


class AnalyzeRequest(BaseModel):
    text: str = Field(..., min_length=1)
    source_type: SOURCE_TYPES = "plain_text"
    extraction_mode: EXTRACTION_MODES = "full"
    document_id: Optional[str] = None
    source_ref: Optional[str] = Field(default=None, alias="sourceRef")
    source_revision: Optional[str] = Field(default=None, alias="sourceRevision")
    workspace_revision: Optional[str] = Field(default=None, alias="workspaceRevision")
    source_namespace: Optional[str] = Field(default=None, alias="sourceNamespace")
    tree_node_id: Optional[str] = Field(default=None, alias="treeNodeId")
    packet_key: Optional[str] = None
    language: Optional[str] = None
    model_id: Optional[str] = None
    max_chars: int = Field(default=50_000, ge=1, le=1_000_000)
    passes: list[Literal["structural", "lexical", "linguistic", "semantic", "sequence", "rerank", "grounded", "classify"]] = Field(default_factory=list)
    grounded_extraction_required: bool = False

    model_config = {"populate_by_name": True}


MAX_AST_SOURCE_CHARS = 1_000_000


class AstChunkRequest(BaseModel):
    source: str = Field(..., min_length=1, max_length=MAX_AST_SOURCE_CHARS)
    language: str = Field(..., min_length=1, max_length=64)
    file_path: str = Field(..., alias="filePath", min_length=1, max_length=2_000)
    source_revision: str = Field(..., alias="sourceRevision", min_length=1, max_length=256)
    source_ref: Optional[str] = Field(default=None, alias="sourceRef", max_length=2_000)
    workspace_revision: Optional[str] = Field(default=None, alias="workspaceRevision", max_length=256)

    model_config = {"populate_by_name": True}


class AstEvidenceChunk(BaseModel):
    # The AST chunk route uses this as a stable observation key. Callers that
    # need a source-bound chunk must still validate its source/revision binding.
    upstream_chunk_id: str = Field(..., min_length=1, max_length=256, pattern=r"^[A-Za-z0-9][A-Za-z0-9:._-]{0,255}$")
    node_type: str
    kind: str
    name: Optional[str] = None
    start_byte: int
    end_byte: int
    start_line: int
    start_column: int
    end_line: int
    end_column: int
    calls: list[str] = Field(default_factory=list)
    imports: list[str] = Field(default_factory=list)
    exports: list[str] = Field(default_factory=list)


class AstEvidenceEdge(BaseModel):
    from_evidence_key: str
    to_evidence_key: str
    type: Literal["DEFINES", "IMPORTS", "EXPORTS", "CALLS", "REFERENCES"]
    evidence_start_line: int
    evidence_start_column: int
    evidence_end_line: int
    evidence_end_column: int
    resolved: bool = False
    resolution: Optional[str] = None
    # Additive, optional (2026-08-29, CSGR-3) — evidence_start_line/column above remain the
    # enclosing CHUNK's boundary, unchanged, for backward compatibility with existing consumers.
    # Absolute source positions as [1-based line, 0-based UTF-8 byte column].
    occurrence_positions: Optional[list[list[int]]] = None
    occurrence_byte_spans: Optional[list[list[int]]] = None


class AstEvidenceResponse(BaseModel):
    schema_: Literal["atlas.ast.evidence.v1"] = Field(alias="schema")
    engine: str
    engine_version: str
    language: str
    file_path: str
    # Echoed request provenance for the caller to join against its authoritative
    # source-binding receipt. These fields are identifiers, not admission proof.
    source_ref: Optional[str] = Field(default=None, alias="sourceRef")
    source_revision: str
    workspace_revision: Optional[str] = Field(default=None, alias="workspaceRevision")
    chunks: list[AstEvidenceChunk]
    edges: list[AstEvidenceEdge] = Field(default_factory=list)
    diagnostics: list[str] = Field(default_factory=list)
    error_tag: Optional[Literal["ChunkingError", "UnsupportedLanguageError"]] = None
    syntax_status: Literal["CLEAN", "RECOVERED_WITH_ERRORS"] = "CLEAN"
    scan_completeness: Literal["COMPLETE", "INCOMPLETE"]
    scan_failure: Optional[str] = None


class Chunk(BaseModel):
    kind: str
    text: str
    start: int
    end: int
    symbol: Optional[str] = None
    language: Optional[str] = None
    metadata: dict[str, Any] = Field(default_factory=dict)


class Entity(BaseModel):
    text: str
    label: str
    start: Optional[int] = None
    end: Optional[int] = None
    confidence: float = 0.6
    source: str = "regex"


class Relationship(BaseModel):
    subject: str
    predicate: str
    object: str
    confidence: float = 0.5
    source: str = "regex"


try:
    _LOADED_SOURCE_SHA256 = __import__("hashlib").sha256(open(__file__, "rb").read()).hexdigest()
except Exception:  # unreadable source: report absence, never a guess
    _LOADED_SOURCE_SHA256 = None


class Feature(BaseModel):
    kind: str
    name: str
    description: str
    source: Literal["tree-sitter", "ast-grep", "langextract", "regex", "spacy", "torch"]
    lineNumber: Optional[int] = None
    confidence: float = 0.7
    rawText: Optional[str] = None
    byteStart: Optional[int] = None  # exact UTF-8 byte span in the analysed text (ast-grep features only)
    byteEnd: Optional[int] = None


class EvidenceSpan(BaseModel):
    source_ref: str
    source_revision: Optional[str] = None
    packet_key: Optional[str] = None
    start_byte: Optional[int] = None
    end_byte: Optional[int] = None
    start_line: Optional[int] = None
    end_line: Optional[int] = None
    confidence: Optional[float] = None
    excerpt: Optional[str] = None
    kind: Optional[str] = None


class AnalysisPassResult(BaseModel):
    request_id: str
    packet_key: Optional[str] = None
    source_ref: str
    source_revision: str
    workspace_revision: Optional[str] = None
    family: Literal["structural", "lexical", "linguistic", "semantic", "sequence", "rerank", "grounded", "classify"]
    pass_name: str
    pass_revision: str
    backend: str
    backend_version: str
    device: Literal["cpu", "cuda", "external"]
    input_hash: str
    output_hash: str
    started_at: str
    completed_at: str
    status: Literal["succeeded", "skipped", "failed"]
    features: dict[str, Any] = Field(default_factory=dict)
    artifacts: dict[str, Any] = Field(default_factory=dict)
    evidence: list[EvidenceSpan] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)


class AstUnit(BaseModel):
    source_ref: str
    source_revision: str
    packet_key: Optional[str] = None
    tree_node_id: str
    symbol_version_id: Optional[str] = None
    # These are sidecar-local proposal coordinates, never authoritative Atlas identity.
    # _build_ast_units uses a revision-qualified SHA-256 tree_node_id when source_revision
    # is known, and a legacy fallback digest otherwise. symbol_version_id is also a local
    # digest, not the canonical registry's revision-bound identity. Consumers must not
    # promote either value into atlas_symbol_versions, CandidateOrdinal, GraphNodeKey, or
    # structural edges without independent reviewed resolution. Literal[False] prevents
    # this claim from being silently flipped.
    canonical_authority: Literal[False] = False
    language: str
    node_kind: str
    qualified_symbol: Optional[str] = None
    byte_start: int
    byte_end: int
    line_start: int
    line_end: int
    parent_symbol: Optional[str] = None
    imports: list[str] = Field(default_factory=list)
    exports: list[str] = Field(default_factory=list)
    calls: list[str] = Field(default_factory=list)
    references: list[str] = Field(default_factory=list)
    tests: list[str] = Field(default_factory=list)
    comments: list[str] = Field(default_factory=list)
    docstrings: list[str] = Field(default_factory=list)
    parser_engine: str
    parser_revision: str
    grammar_revision: str
    chunker: str
    chunker_revision: str
    structural_revision: str
    content_hash: str


class SemanticCodeCard(BaseModel):
    source_ref: str
    source_revision: str
    tree_node_id: str
    symbol_version_id: Optional[str] = None
    # Same non-canonical boundary as AstUnit — see its comment above.
    canonical_authority: Literal[False] = False
    language: str
    symbol: str
    kind: str
    role: str
    calls: list[str] = Field(default_factory=list)
    references: list[str] = Field(default_factory=list)
    invariants: list[str] = Field(default_factory=list)
    excerpt: str
    lexical_facts: list[str] = Field(default_factory=list)
    linguistic_facts: list[str] = Field(default_factory=list)
    structural_revision: str
    semantic_card_revision: str
    semantic_revision: str
    input_hash: str
    output_hash: str


class HMMObservation(BaseModel):
    request_id: str
    packet_key: Optional[str] = None
    source_ref: str
    source_revision: str
    position: int
    observation: str
    weight: float = 1.0
    source_pass: str
    state_hint: Optional[str] = None
    created_at: str
    metadata: dict[str, Any] = Field(default_factory=dict)


HMM_OBSERVATION_VOCABULARY_REVISION_V1 = "atlas.route-observation.v1"
HMM_OBSERVATION_VOCABULARY_V1 = frozenset({
    "STRUCTURAL_CHUNK_PRESENT",
    "ENTITY_EVIDENCE_FOUND",
    "IMPORT_RELATIONSHIP_FOUND",
    "SEMANTIC_CARD_BUILT",
    "REPAIR_AMBIGUOUS",
})


class Control5(BaseModel):
    lexical_confidence: Optional[float] = None
    semantic_confidence: Optional[float] = None
    structural_confidence: Optional[float] = None
    topological_confidence: Optional[float] = None
    execution_confidence: Optional[float] = None


class ExperimentFeatureMatrix(BaseModel):
    request_id: str
    candidate_id: str
    packet_key: Optional[str] = None
    source_ref: str
    source_revision: str
    feature_revision: str
    graph_revision: Optional[str] = None
    representation_revision: Optional[str] = None
    dense_cosine: Optional[float] = None
    bm25: Optional[float] = None
    rrf: Optional[float] = None
    ast_match: Optional[float] = None
    pagerank: Optional[float] = None
    cheirank: Optional[float] = None
    community_affinity: Optional[float] = None
    hop_distance: Optional[float] = None
    kmeans_distance: Optional[float] = None
    som_distance: Optional[float] = None
    manifold_distance: Optional[float] = None
    cross_encoder_score: Optional[float] = None
    mixedbread_score: Optional[float] = None
    historical_execution_success: Optional[float] = None
    test_impact: Optional[float] = None
    reranker_score: Optional[float] = None
    control5: Optional[Control5] = None
    features: dict[str, Any] = Field(default_factory=dict)
    pass_count: int = 0
    input_hash: str
    output_hash: str


class EventHypergraphPayload(BaseModel):
    status: Literal["BUILT", "SKIPPED_LINEAGE"] = "BUILT"
    warnings: list[str] = Field(default_factory=list)
    events: list[dict[str, Any]] = Field(default_factory=list)
    ontology_event_tuples: list[dict[str, Any]] = Field(default_factory=list)
    event_breadth_features: Optional[dict[str, Any]] = None
    recommendation_feature_rows: list[dict[str, Any]] = Field(default_factory=list)
    recommendation_judgment: Optional[dict[str, Any]] = None
    event_sort_revision: str = "atlas.event.sort.v1"


class AnalyzeResponse(BaseModel):
    document_id: str
    provider_revision: str
    source_type: SOURCE_TYPES
    extraction_mode: EXTRACTION_MODES
    entities: list[Entity]
    relationships: list[Relationship]
    concepts: list[str]
    chunks: list[Chunk]
    features: list[Feature]
    metadata: dict[str, Any]
    capabilities: dict[str, bool]
    pass_results: list[AnalysisPassResult] = Field(default_factory=list)
    control5: Optional[Control5] = None
    experiment_feature_matrix: Optional[ExperimentFeatureMatrix] = None
    event_hypergraph: Optional[EventHypergraphPayload] = None
    entity_graph_metrics: dict[str, Any] = Field(default_factory=dict)
    classification_proposal: Optional[dict[str, Any]] = None
    processing_time_ms: int


def _compute_entity_graph_metrics(relationships: list["Relationship"]) -> dict[str, Any]:
    """Real networkx usage (2026-08-26) — previously NETWORKX_AVAILABLE was a
    true-but-unused capability flag (networkx is only a transitive dependency
    of langextract/spacy; grep-confirmed zero call sites before this).

    Builds a directed subject->object graph from this document's extracted
    relationships and computes PageRank per entity — how central each entity
    is within the relationships this document actually asserts about it, not
    a corpus-wide authority score (that's atlas_packets.page_rank_score,
    computed by cugraph-pagerank.py from a completely different, cross-file
    import graph — the two must never be confused).

    Uses the nx_cugraph backend when available (RAPIDS installed in this
    process — not the case in the sidecar's own Docker container as of
    2026-08-26; this only activates in a future run where nx_cugraph is
    actually installed). Falls through to plain CPU networkx otherwise; a
    per-document entity graph is small (bounded by 100 relationships), so GPU
    dispatch overhead would dominate at this scale regardless — the backend
    switch exists for correctness/forward-compat, not because it is expected
    to matter yet.
    """
    if not NETWORKX_AVAILABLE or not relationships:
        return {}
    graph = networkx.DiGraph()
    for rel in relationships:
        graph.add_edge(rel.subject, rel.object, predicate=rel.predicate)
    if graph.number_of_nodes() == 0:
        return {}
    try:
        if NX_CUGRAPH_AVAILABLE:
            scores = networkx.pagerank(graph, backend="cugraph")
        else:
            scores = networkx.pagerank(graph)
    except Exception:
        # PageRank can fail to converge on pathological small graphs;
        # degree centrality always succeeds and is still a real metric.
        scores = networkx.degree_centrality(graph)
    return {"backend": "cugraph" if NX_CUGRAPH_AVAILABLE else "networkx", "scores": {str(k): float(v) for k, v in scores.items()}}


class ExtractResponse(BaseModel):
    document_id: str
    structure: dict[str, Any]
    entities: list[Entity]
    metadata: dict[str, Any]
    processing_time: float


SPACY_MODEL = os.getenv("SPACY_MODEL", "en_core_web_sm")
MAX_TEXT_CHARS = int(os.getenv("NLP_SIDEcar_MAX_CHARS", "50000"))

_spacy_nlp = None


def _spacy_model_installed() -> bool:
    """Report trained-model availability separately from the spaCy import."""
    if not SPACY_AVAILABLE or spacy is None:
        return False
    try:
        if bool(spacy.util.is_package(SPACY_MODEL)):  # type: ignore[union-attr]
            return True
    except Exception:
        pass
    try:
        return Path(SPACY_MODEL).exists()
    except Exception:
        return False


def _capabilities() -> dict[str, bool]:
    return {
        "spacy": SPACY_AVAILABLE,
        "spacy_pos": SPACY_AVAILABLE and _spacy_model_installed(),
        "langextract": LANGEXTRACT_AVAILABLE,
        "tree_sitter": TREE_SITTER_AVAILABLE,
        "treesitter_chunker": TREESITTER_CHUNKER_AVAILABLE,
        "ast_grep": AST_GREP_AVAILABLE,
        "torch": TORCH_AVAILABLE,
        "networkx": NETWORKX_AVAILABLE,
        "nx_cugraph": NX_CUGRAPH_AVAILABLE,
        "cugraph": CUGRAPH_AVAILABLE,
        "cuvs": CUVS_AVAILABLE,
        "cupy": CUPY_AVAILABLE,
        "classification_helper": CLASSIFICATION_HELPER_AVAILABLE,
    }


def _capability_report() -> dict[str, Any]:
    capabilities = _capabilities()
    language_pairs = sorted(_AST_LANGUAGE_EXTENSIONS.items())
    language_revision = "sha256:" + hashlib.sha256(
        json.dumps(language_pairs, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    ).hexdigest()
    return {
        "service": "parent-atlas-compute-sidecar",
        "ast": {
            "engine": "treesitter-chunker" if TREESITTER_CHUNKER_AVAILABLE else "unavailable",
            "available": TREESITTER_CHUNKER_AVAILABLE,
            "xref": TREESITTER_CHUNKER_AVAILABLE,
            "repositoryProcessing": TREESITTER_CHUNKER_AVAILABLE,
            "languageVocabularies": [
                {
                    "sourceOwner": "python/miniforge_nlp_sidecar.py::_AST_LANGUAGE_EXTENSIONS",
                    "sourceRevision": language_revision,
                    "namespace": "FILE_EXTENSION",
                    "labels": [extension for extension, _ in language_pairs],
                },
                {
                    "sourceOwner": "python/miniforge_nlp_sidecar.py::_AST_LANGUAGE_EXTENSIONS",
                    "sourceRevision": language_revision,
                    "namespace": "SIDECAR_LANGUAGE",
                    "labels": sorted({language for _, language in language_pairs}),
                },
            ],
            "languageBindings": [
                {
                    "fromNamespace": "FILE_EXTENSION",
                    "fromLabel": extension,
                    "toNamespace": "SIDECAR_LANGUAGE",
                    "toLabel": language,
                    "authorityOwner": "python/miniforge_nlp_sidecar.py::_AST_LANGUAGE_EXTENSIONS",
                    "authorityRevision": language_revision,
                    "evidenceRefs": ["python/miniforge_nlp_sidecar.py::_AST_LANGUAGE_EXTENSIONS"],
                }
                for extension, language in language_pairs
            ],
        },
        "gpu": {"available": TORCH_AVAILABLE},
        "graph": {"networkx": NETWORKX_AVAILABLE, "cugraph": CUGRAPH_AVAILABLE, "nx_cugraph": NX_CUGRAPH_AVAILABLE},
        "vector": {"cuvs": CUVS_AVAILABLE, "cagra": CUVS_AVAILABLE},
        "capabilityDetails": {
            "spacy_model": {
                "package": SPACY_MODEL,
                "installed": _spacy_model_installed(),
                "loaded": _spacy_nlp is not None,
                "pos_ready": bool(_spacy_nlp is not None and getattr(_spacy_nlp, "pipe_names", [])),
            },
            "networkx": {
                "installed": NETWORKX_AVAILABLE,
                "active": NETWORKX_AVAILABLE,
                "owner": "entity_graph_metrics" if NETWORKX_AVAILABLE else None,
                "scope": "per_document_entity_graph",
            },
            "nx_cugraph": {
                "installed": NX_CUGRAPH_AVAILABLE,
                "active": NX_CUGRAPH_AVAILABLE,
                "owner": "entity_graph_metrics" if NX_CUGRAPH_AVAILABLE else None,
            },
            "rapids_graph_executor": {
                "available": False,
                "runtime": None,
                "owner": "external_wsl2_rapids_executor",
                "note": "The CPU NLP sidecar does not probe or own the external RAPIDS runtime.",
            },
        },
        "legacy": capabilities,
        "imports": _module_proof(),
    }


def _package_version(*distribution_names: str) -> Optional[str]:
    for dist_name in distribution_names:
        try:
            return importlib_metadata.version(dist_name)
        except importlib_metadata.PackageNotFoundError:
            continue
        except Exception:
            continue
    return None


def _module_path(module: Any) -> Optional[str]:
    path = getattr(module, "__file__", None)
    if not path:
        return None
    try:
        return str(Path(path).resolve())
    except Exception:
        return str(path)


def _editable_source(dist_name: str) -> Optional[str]:
    try:
        dist = importlib_metadata.distribution(dist_name)
        raw = dist.read_text("direct_url.json")
        return raw.strip() if raw else None
    except Exception:
        return None


def _extract_html_text(html: str) -> dict[str, Any]:
    if BEAUTIFULSOUP_AVAILABLE and BeautifulSoup is not None:
        soup = BeautifulSoup(html, "html.parser")
        for tag_name in ("script", "style", "noscript", "svg"):
            for node in soup.find_all(tag_name):
                node.decompose()

        title = ""
        if soup.title and soup.title.string:
            title = soup.title.get_text(" ", strip=True)

        text = soup.get_text(" ", strip=True)
        return {
            "title": title,
            "text": text,
            "content_length": len(text),
            "source": "beautifulsoup",
        }

    title_match = re.search(r"<title[^>]*>(.*?)</title>", html, flags=re.IGNORECASE | re.DOTALL)
    title = title_match.group(1).strip() if title_match else ""
    text = re.sub(r"<script[^>]*>[\s\S]*?</script>", " ", html, flags=re.IGNORECASE)
    text = re.sub(r"<style[^>]*>[\s\S]*?</style>", " ", text, flags=re.IGNORECASE)
    text = re.sub(r"<[^>]+>", " ", text)
    text = re.sub(r"\s+", " ", text).strip()
    return {
        "title": title,
        "text": text,
        "content_length": len(text),
        "source": "regex",
    }


def _fetch_html(url: str) -> str:
    request = urllib.request.Request(
        url,
        headers={
            "User-Agent": "DeedsAI/1.0 (legal research)",
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        },
    )
    from atlas_public_url_guard_v1 import open_public_url

    with open_public_url(request, timeout=10) as response:
        charset = response.headers.get_content_charset() or "utf-8"
        return response.read().decode(charset, errors="ignore")


def _runtime_info() -> dict[str, Any]:
    return {
        "pythonExecutable": sys.executable,
        "pythonVersion": sys.version.split()[0],
        "environmentType": "system-python" if Path(sys.executable).name.lower().startswith("python") else "unknown",
    }


def _module_proof() -> dict[str, Any]:
    langextract_module_path = _module_path(langextract) if LANGEXTRACT_AVAILABLE else None
    langextract_version = getattr(langextract, "__atlas_runtime_version__", None) or _package_version("langextract")
    requested_langextract_runtime = os.getenv("LANGEXTRACT_RUNTIME", "shim").strip().lower()
    active_langextract_runtime = (
        "unavailable"
        if not LANGEXTRACT_AVAILABLE or langextract is None
        else "official"
        if getattr(langextract, "__atlas_runtime_version__", None)
        else "shim"
    )
    tree_sitter_pack_version = _package_version("tree-sitter-language-pack", "tree_sitter_language_pack")
    ast_grep_version = _package_version("ast-grep-py", "ast_grep_py")
    treesitter_chunker_version = _package_version("treesitter-chunker", "treesitter_chunker", "tree_sitter_chunker", "chunker")

    return {
        "langextract": {
            "available": LANGEXTRACT_AVAILABLE,
            "requestedRuntime": requested_langextract_runtime,
            "activeRuntime": active_langextract_runtime,
            "runtimeMismatch": requested_langextract_runtime not in {"shim", "official"}
            or active_langextract_runtime != requested_langextract_runtime,
            "version": langextract_version,
            "modulePath": langextract_module_path,
            "importVerified": LANGEXTRACT_AVAILABLE and bool(langextract_module_path),
            "editableSource": _editable_source("langextract"),
            "beautifulsoup4": {
                "available": BEAUTIFULSOUP_AVAILABLE,
                "version": _package_version("beautifulsoup4"),
                "modulePath": _module_path(BeautifulSoup) if BEAUTIFULSOUP_AVAILABLE else None,
                "importVerified": BEAUTIFULSOUP_AVAILABLE,
            },
        },
        "treesitterChunker": {
            "available": TREESITTER_CHUNKER_AVAILABLE,
            "version": treesitter_chunker_version,
            "modulePath": _module_path(TREESITTER_CHUNKER_MODULE) if TREESITTER_CHUNKER_AVAILABLE else None,
            "moduleName": TREESITTER_CHUNKER_MODULE_NAME,
            "importVerified": TREESITTER_CHUNKER_AVAILABLE,
            "fixtureVerified": False,
        },
        "treeSitterLanguagePack": {
            "available": TREE_SITTER_AVAILABLE,
            "version": tree_sitter_pack_version,
            "importVerified": TREE_SITTER_AVAILABLE,
        },
        "astGrepPy": {
            "available": AST_GREP_AVAILABLE,
            "version": ast_grep_version,
            "importVerified": AST_GREP_AVAILABLE,
        },
    }


def _is_code(source_type: str, text: str) -> bool:
    if source_type in {"codebase", "general"}:
        return True
    code_markers = (
        "function ",
        "class ",
        "interface ",
        "type ",
        "const ",
        "let ",
        "var ",
        "import ",
        "export ",
        "def ",
        "package ",
        "module ",
        "=>",
        "{",
        "};",
    )
    return sum(marker in text for marker in code_markers) >= 3


def _lazy_spacy():
    global _spacy_nlp
    if _spacy_nlp is not None:
        return _spacy_nlp
    if not SPACY_AVAILABLE:
        return None
    try:
        _spacy_nlp = spacy.load(SPACY_MODEL)  # type: ignore[operator]
    except Exception:
        try:
            _spacy_nlp = spacy.blank("en")  # type: ignore[operator]
        except Exception:
            _spacy_nlp = None
    return _spacy_nlp


def _safe_text(text: str, max_chars: int) -> str:
    return text[:max_chars] if len(text) > max_chars else text


class PosTagRequest(BaseModel):
    text: str


class LinguisticTokenAssertion(BaseModel):
    text: str
    lemma: str
    pos: str
    tag: str
    dependency: str
    start_byte: int
    end_byte: int


class LinguisticTextSpan(BaseModel):
    text: str
    start_byte: int
    end_byte: int


class LinguisticDependencyEdge(BaseModel):
    dependent_text: str
    dependent_start_byte: int
    dependent_end_byte: int
    head_text: str
    head_start_byte: int
    head_end_byte: int
    relation: str


class PosTagResponse(BaseModel):
    nouns: list[str]
    proper_nouns: list[str]
    verbs: list[str]
    adjectives: list[str]
    adverbs: list[str]
    lemmas: list[str]
    noun_phrases: list[str]
    source: Literal["spacy", "unavailable"]
    token_assertions: list[LinguisticTokenAssertion] = Field(default_factory=list)
    noun_phrase_spans: list[LinguisticTextSpan] = Field(default_factory=list)
    dependency_edges: list[LinguisticDependencyEdge] = Field(default_factory=list)
    dependency_parser_available: bool = False
    coordinate_basis: Literal["UTF8_BYTES"] = "UTF8_BYTES"


def _utf8_byte_offset(text: str, character_offset: int) -> int:
    return len(text[:character_offset].encode("utf-8"))


def _strict_utf8_to_utf16_offset(source_bytes: bytes, utf8_offset: int) -> int:
    """CANDIDATE, unwired, review-only. Map a UTF-8 byte offset to a UTF-16 code-unit offset.
    Fails closed: an out-of-range offset, or one that cuts a multi-byte sequence, raises ValueError."""
    if utf8_offset < 0 or utf8_offset > len(source_bytes):
        raise ValueError(f"FAIL_CLOSED: UTF-8 offset {utf8_offset} outside 0..{len(source_bytes)}")
    try:
        prefix = source_bytes[:utf8_offset].decode("utf-8", errors="strict")
    except UnicodeDecodeError as exc:
        raise ValueError(f"FAIL_CLOSED: UTF-8 offset {utf8_offset} cuts a code point") from exc
    return len(prefix.encode("utf-16-le")) // 2


def _spacy_pos_tags(text: str) -> PosTagResponse:
    """Real noun/verb/adjective/adverb/lemma/noun-phrase extraction via spaCy's
    POS tagger -- distinct from `_spacy_entities()` above (named-entity
    recognition is a different task; this is part-of-speech tagging).

    Added 2026-09-13: this capability was previously only attempted by a
    Node-side script (scripts/atlas/extract-lexical-features.mjs) that spawned
    a brand-new Python process per call, reloading the spaCy model every time
    (~1-2s startup cost per row) -- and had never actually been run against
    production data (extractor_version='spacy-nlp-v1' had zero rows live).
    This reuses the SAME already-loaded `_lazy_spacy()` model this sidecar
    keeps warm for `_spacy_entities()`, so a caller gets POS tags at the cost
    of one HTTP round-trip, not a process spawn + model load.
    """
    nlp = _lazy_spacy()
    if nlp is None:
        return PosTagResponse(
            nouns=[], proper_nouns=[], verbs=[], adjectives=[], adverbs=[],
            lemmas=[], noun_phrases=[], source="unavailable",
        )
    doc = nlp(text)
    # A package import (or the blank-English fallback used by _lazy_spacy)
    # does not provide statistical POS annotations.  Do not label that result
    # as spaCy output: an empty annotation set is an unavailable-model state,
    # not a successful linguistic proof.
    try:
        has_pos_annotations = bool(doc.has_annotation("POS"))
    except Exception:
        has_pos_annotations = False
    if not has_pos_annotations:
        return PosTagResponse(
            nouns=[], proper_nouns=[], verbs=[], adjectives=[], adverbs=[],
            lemmas=[], noun_phrases=[], source="unavailable",
        )
    try:
        dependency_parser_available = bool(doc.has_annotation("DEP"))
    except Exception:
        dependency_parser_available = False
    token_assertions = []
    for token in doc:
        char_start = int(token.idx)
        char_end = char_start + len(token.text)
        token_assertions.append(LinguisticTokenAssertion(
            text=token.text,
            lemma=token.lemma_ or token.text,
            pos=token.pos_ or "",
            tag=token.tag_ or "",
            dependency=token.dep_ or "",
            start_byte=_utf8_byte_offset(text, char_start),
            end_byte=_utf8_byte_offset(text, char_end),
        ))
    nouns = sorted({tok.text for tok in doc if tok.pos_ == "NOUN"})
    proper_nouns = sorted({tok.text for tok in doc if tok.pos_ == "PROPN"})
    verbs = sorted({tok.text for tok in doc if tok.pos_ == "VERB"})
    adjectives = sorted({tok.text for tok in doc if tok.pos_ == "ADJ"})
    adverbs = sorted({tok.text for tok in doc if tok.pos_ == "ADV"})
    lemmas = sorted({tok.lemma_ for tok in doc if tok.pos_ in ("NOUN", "VERB", "ADJ")})
    try:
        chunks = list(doc.noun_chunks)
        noun_phrases = sorted({chunk.text for chunk in chunks})
        noun_phrase_spans = [LinguisticTextSpan(
            text=chunk.text,
            start_byte=_utf8_byte_offset(text, int(chunk.start_char)),
            end_byte=_utf8_byte_offset(text, int(chunk.end_char)),
        ) for chunk in chunks]
    except Exception:
        # noun_chunks requires a parser component; the blank("en") fallback in
        # _lazy_spacy() has none -- degrade to empty rather than raising.
        noun_phrases = []
        noun_phrase_spans = []
    dependency_edges = []
    if dependency_parser_available:
        for token in doc:
            head = token.head
            if (
                head is token
                or not token.dep_
                or token.text.isspace()
                or token.pos_ in {"PUNCT", "SPACE"}
                or not any(character.isalnum() for character in token.text)
            ):
                continue
            dependent_start = int(token.idx)
            head_start = int(head.idx)
            dependency_edges.append(LinguisticDependencyEdge(
                dependent_text=token.text,
                dependent_start_byte=_utf8_byte_offset(text, dependent_start),
                dependent_end_byte=_utf8_byte_offset(text, dependent_start + len(token.text)),
                head_text=head.text,
                head_start_byte=_utf8_byte_offset(text, head_start),
                head_end_byte=_utf8_byte_offset(text, head_start + len(head.text)),
                relation=token.dep_,
            ))
    return PosTagResponse(
        nouns=nouns, proper_nouns=proper_nouns, verbs=verbs, adjectives=adjectives,
        adverbs=adverbs, lemmas=lemmas, noun_phrases=noun_phrases, source="spacy",
        token_assertions=token_assertions,
        noun_phrase_spans=noun_phrase_spans,
        dependency_edges=dependency_edges,
        dependency_parser_available=dependency_parser_available,
    )


def _regex_entities(text: str) -> list[Entity]:
    patterns = [
        ("DATE", r"\b\d{4}-\d{2}-\d{2}\b|\b(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},?\s+\d{4}\b", 0.95),
        ("MONEY", r"\$\s?\d{1,3}(?:,\d{3})*(?:\.\d+)?\s*(?:million|billion|thousand|M|B|K)?\b", 0.90),
        ("STATUTE", r"\b\d{1,3}\s+(?:U\.?S\.?C\.?|C\.?F\.?R\.?)\s*§+\s*[\w\-\(\)]+", 0.95),
        ("CASE", r"\b[A-Z][A-Za-z.&'\-]+(?:\s+[A-Z][A-Za-z.&'\-]+){0,3}\s+v\.?\s+[A-Z][A-Za-z.&'\-]+(?:\s+[A-Z][A-Za-z.&'\-]+){0,3}\b", 0.85),
        ("PERSON", r"\b(?:Justice|Judge|Chief Justice|Senator|Representative|Dr\.|Prof\.|Mr\.|Ms\.|Mrs\.)\s+[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?", 0.8),
        ("ORG", r"\b(?:ACLU|FBI|CIA|DOJ|EPA|FTC|SEC|IRS|DEA|ATF|Department\s+of\s+[A-Z][a-z]+(?:\s+[A-Z][a-z]+)*)\b", 0.85),
        ("CODE_SYMBOL", r"\b(?:function|class|interface|type|const|let|var|enum)\s+([A-Za-z_][A-Za-z0-9_]*)", 0.88),
    ]
    results: list[Entity] = []
    seen: set[tuple[str, int, int]] = set()
    for label, pattern, confidence in patterns:
        for match in re.finditer(pattern, text, flags=re.IGNORECASE):
            start, end = match.start(), match.end()
            key = (label, start, end)
            if key in seen:
                continue
            seen.add(key)
            results.append(
                Entity(
                    text=match.group(0),
                    label=label,
                    start=start,
                    end=end,
                    confidence=confidence,
                    source="regex",
                )
            )
    return sorted(results, key=lambda item: (item.start or 0, item.end or 0))


def _linguistic_input(text: str, *, code_mode: bool) -> str:
    """Keep comments/docstrings/query-like strings while masking code syntax.

    The linguistic pass is not a source-symbol extractor. For code input,
    preserve offsets but replace identifiers/operators/keywords with spaces so
    spaCy and the fallback entity regex cannot treat source declarations as
    linguistic evidence. Comments, quoted text, and template text remain
    available as bounded natural-language input.
    """
    if not code_mode:
        return text

    source_chars = list(text)
    chars = list(text)
    state = "code"
    quote = ""
    index = 0
    while index < len(chars):
        current = source_chars[index]
        next_char = source_chars[index + 1] if index + 1 < len(source_chars) else ""

        if state == "code":
            if current == "/" and next_char == "/":
                chars[index] = " " * len(current.encode("utf-8"))
                chars[index + 1] = " " * len(next_char.encode("utf-8"))
                state = "line_comment"
                index += 2
                continue
            if current == "/" and next_char == "*":
                chars[index] = " " * len(current.encode("utf-8"))
                chars[index + 1] = " " * len(next_char.encode("utf-8"))
                state = "block_comment"
                index += 2
                continue
            if current in {"'", '"', "`"}:
                quote = current
                state = "string"
                index += 1
                continue
            if current not in {"\n", "\r", "\t"}:
                # Keep the UTF-8 byte length invariant so spaCy offsets over
                # the masked input still address the original source.
                chars[index] = " " * len(current.encode("utf-8"))
            index += 1
            continue

        if state == "line_comment":
            if current in {"\n", "\r"}:
                state = "code"
            index += 1
            continue

        if state == "block_comment":
            if current == "*" and next_char == "/":
                chars[index] = " " * len(current.encode("utf-8"))
                chars[index + 1] = " " * len(next_char.encode("utf-8"))
                index += 2
                state = "code"
            else:
                index += 1
            continue

        # Quoted strings are the bounded natural-language/query lane. Keep
        # their contents and only leave the enclosing quote untouched.
        if current == "\\":
            index += 2
            continue
        if current == quote:
            state = "code"
            quote = ""
        index += 1

    return "".join(chars)


def _spacy_entities(text: str) -> list[Entity]:
    nlp = _lazy_spacy()
    if nlp is None:
        return []
    try:
        doc = nlp(text)
    except Exception:
        return []
    out: list[Entity] = []
    seen: set[tuple[str, str]] = set()
    for ent in getattr(doc, "ents", []):
        key = (ent.text.strip().lower(), ent.label_)
        if key in seen:
            continue
        seen.add(key)
        out.append(
            Entity(
                text=ent.text.strip(),
                label=ent.label_,
                start=getattr(ent, "start_char", None),
                end=getattr(ent, "end_char", None),
                confidence=0.9,
                source="spacy",
            )
        )
    return out


_grounded_extraction_error: Optional[str] = None
_grounded_provider_patched = False

# 2026-09-04 (parent-atlas-versioned-doc-intelligence DOC-10/DOC-12): live-isolated finding --
# LangExtract's QAPromptGenerator flattens prompt_description + every few-shot example into ONE
# literal "Examples\nQ: ...\nA: {...}\n\nQ: <target>\nA: " user message (no real multi-turn
# structure). ornith-1.5-9b deterministically returns {"extractions": []} for that shape -- proven
# by direct comparison against the identical task sent as a real multi-turn chat (system + per-
# example user/assistant turns + final user), which reliably succeeds. Reproduced for both the
# CONCEPT schema and the stricter DocumentationFactV1 schema; not schema-specific.
# _grounded_extraction_context lets _native_grounded_extractions()/_native_documentation_facts()
# (miniforge_nlp_sidecar_v2.py) hand the original structured `examples`/`prompt_description` to the
# build_params() patch below, which restructures the request into real multi-turn messages instead
# of relying on LangExtract's flattened text. Single global, not thread-local: this lane already
# runs at max_workers=1 (see both call sites), matching the existing _grounded_provider_patched /
# _grounded_extraction_error single-flight convention in this module.
_grounded_extraction_context: Optional[dict[str, Any]] = None


def _set_grounded_extraction_context(description: str, examples: Optional[list[Any]]) -> None:
    global _grounded_extraction_context
    _grounded_extraction_context = {"description": description, "examples": examples or []}


def _clear_grounded_extraction_context() -> None:
    global _grounded_extraction_context
    _grounded_extraction_context = None


def _example_answer_json(extractions: list[Any]) -> str:
    """Mirror QAPromptGenerator's rendered answer shape for one example, without going through
    LangExtract's own format_handler (which isn't reachable from build_params' call signature).
    Shape verified live against the strings LangExtract itself rendered: {"CLASS": text,
    "CLASS_attributes": {...}} per extraction, wrapped in {"extractions": [...]}."""

    items = []
    for extraction in extractions:
        extraction_class = getattr(extraction, "extraction_class", None)
        extraction_text = getattr(extraction, "extraction_text", None)
        attributes = getattr(extraction, "attributes", None) or {}
        if not extraction_class or not extraction_text:
            continue
        items.append({
            str(extraction_class): str(extraction_text),
            f"{extraction_class}_attributes": attributes,
        })
    return json.dumps({"extractions": items})


def _restructure_as_multiturn(prompt: str, description: str, examples: list[Any]) -> Optional[list[dict[str, str]]]:
    """Rebuild LangExtract's flattened Q/A prompt into real multi-turn chat messages for the
    current chunk. Returns None (caller keeps the flattened single-message prompt) when the
    target question can't be recovered deterministically from `prompt` -- never guesses."""

    marker = "\nQ: "
    idx = prompt.rfind(marker)
    if idx == -1:
        return None
    question = prompt[idx + len(marker):]
    for suffix in ("\nA: ", "\nA:"):
        if question.endswith(suffix):
            question = question[: -len(suffix)]
            break
    if not question.strip():
        return None
    messages = [{
        "role": "system",
        "content": "You are a helpful assistant that responds in JSON format.\n\n" + description,
    }]
    for example in examples:
        example_text = getattr(example, "text", None)
        example_extractions = getattr(example, "extractions", None) or []
        if not example_text:
            continue
        messages.append({"role": "user", "content": example_text})
        messages.append({"role": "assistant", "content": _example_answer_json(example_extractions)})
    messages.append({"role": "user", "content": question})
    return messages


def _ensure_grounded_provider_controls() -> None:
    """Pass Ornith's no-thinking template control through LangExtract.

    LangExtract's OpenAI provider forwards standard sampling kwargs but the
    llama.cpp-specific chat_template_kwargs field is not part of its current
    forwarding list. Keep this adapter local to the grounded extraction lane;
    it does not alter the general analysis or chat paths.
    """
    global _grounded_provider_patched
    if _grounded_provider_patched or not LANGEXTRACT_AVAILABLE or langextract is None:
        return
    try:
        from langextract.providers.openai import OpenAILanguageModel  # type: ignore

        original = OpenAILanguageModel._build_chat_completions_params

        def build_params(self: Any, prompt: str, config: dict[str, Any]) -> dict[str, Any]:
            params = original(self, prompt, config)
            # The OpenAI Python client rejects llama.cpp-only fields at the
            # top level; extra_body is its supported escape hatch.
            extra_body = dict(params.get("extra_body") or {})
            extra_body.setdefault("chat_template_kwargs", {"enable_thinking": False})
            extra_body.setdefault("cache_prompt", False)
            params["extra_body"] = extra_body
            response_format = params.get("response_format")
            if isinstance(response_format, dict) and response_format.get("type") == "json_schema":
                wrapper = response_format.get("json_schema") or {}
                schema = wrapper.get("schema")
                if isinstance(schema, dict):
                    # llama-server documents json_object with an embedded
                    # schema as its compatible constrained-JSON form.
                    params["response_format"] = {"type": "json_object", "schema": schema}
            ctx = _grounded_extraction_context
            if ctx is not None:
                multiturn_messages = _restructure_as_multiturn(prompt, ctx["description"], ctx["examples"])
                if multiturn_messages is not None:
                    params["messages"] = multiturn_messages
            return params

        OpenAILanguageModel._build_chat_completions_params = build_params  # type: ignore[method-assign]
        _grounded_provider_patched = True
    except Exception as exc:
        global _grounded_extraction_error
        _grounded_extraction_error = f"GROUND_PROVIDER_CONTROL_PATCH_FAILED:{type(exc).__name__}:{str(exc)[:180]}"


def _grounded_output_schema(extraction_mode: str = "concepts") -> dict[str, Any]:
    """Return a strict LangExtract envelope for the requested grounded proposal mode."""
    if extraction_mode == "relationships":
        item_schema = langextract.schema.extraction_item_schema(  # type: ignore[union-attr]
            "RELATION",
            attributes={
                "subject": {"type": "string"},
                "predicate": {"type": "string"},
                "object": {"type": "string"},
            },
            additional_properties=False,
        )
        return langextract.schema.extractions_schema(item_schema, additional_properties=False)  # type: ignore[union-attr]
    if extraction_mode not in {"concepts", "entities", "full"}:
        raise ValueError("UNSUPPORTED_GROUNDED_EXTRACTION_MODE")
    item_schema = langextract.schema.extraction_item_schema(  # type: ignore[union-attr]
        "CONCEPT",
        attributes={
            "concept_id": {"type": "string"},
            "ontology_class": {"type": "string"},
        },
        additional_properties=False,
    )
    return langextract.schema.extractions_schema(item_schema, additional_properties=False)  # type: ignore[union-attr]


def _grounded_span_probe(text: str, item: Any) -> dict[str, Any]:
    extraction_text = getattr(item, "extraction_text", None) or getattr(item, "text", None) or ""
    start_char = getattr(item, "start_char", None)
    end_char = getattr(item, "end_char", None)
    alignment_status = getattr(item, "alignment_status", None)
    source_bytes = text.encode("utf-8")
    result: dict[str, Any] = {
        "extractionText": str(extraction_text),
        "startChar": start_char if isinstance(start_char, int) and not isinstance(start_char, bool) else None,
        "endChar": end_char if isinstance(end_char, int) and not isinstance(end_char, bool) else None,
        "alignmentStatus": str(alignment_status) if alignment_status is not None else None,
        "inputSha256": hashlib.sha256(source_bytes).hexdigest(),
        "inputByteLength": len(source_bytes),
        "inputCharacterLength": len(text),
        "crCount": text.count("\r"),
        "lfCount": text.count("\n"),
        "crlfCount": text.count("\r\n"),
        "nfcState": "NORMALIZED" if unicodedata.normalize("NFC", text) == text else "NOT_NORMALIZED",
        "nfdState": "NORMALIZED" if unicodedata.normalize("NFD", text) == text else "NOT_NORMALIZED",
        "charSliceExact": False,
        "byteSliceExact": False,
        "classification": "UNRESOLVED",
    }
    if not isinstance(start_char, int) or isinstance(start_char, bool) or not isinstance(end_char, int) or isinstance(end_char, bool):
        result["rejectionReason"] = "CHAR_INTERVAL_MISSING_OR_INVALID"
        return result
    if start_char < 0 or end_char <= start_char or end_char > len(text):
        result["rejectionReason"] = "CHAR_INTERVAL_OUT_OF_BOUNDS"
        result["classification"] = "SIDECAR_OFFSET_DEFECT"
        return result

    char_slice = text[start_char:end_char]
    result["sourceSliceAtReturnedOffsets"] = char_slice
    result["charSliceExact"] = char_slice == str(extraction_text)
    byte_start = len(text[:start_char].encode("utf-8"))
    byte_end = len(text[:end_char].encode("utf-8"))
    result["startByte"] = byte_start
    result["endByte"] = byte_end
    try:
        byte_slice = source_bytes[byte_start:byte_end].decode("utf-8")
    except UnicodeDecodeError:
        byte_slice = None
    result["byteSliceExact"] = byte_slice == str(extraction_text)
    if result["charSliceExact"] and result["byteSliceExact"]:
        result["classification"] = "SOURCE_EXACT"
        return result

    newline_lf = text.replace("\r\n", "\n").replace("\r", "\n")
    newline_crlf = newline_lf.replace("\n", "\r\n")
    probes = {
        "LF_NORMALIZED": newline_lf,
        "CRLF_NORMALIZED": newline_crlf,
        "NFC_NORMALIZED": unicodedata.normalize("NFC", text),
        "NFD_NORMALIZED": unicodedata.normalize("NFD", text),
    }
    result["normalizationProbes"] = {
        name: {
            "sliceAtReturnedOffsets": candidate[start_char:end_char] if end_char <= len(candidate) else None,
            "exact": end_char <= len(candidate) and candidate[start_char:end_char] == str(extraction_text),
        }
        for name, candidate in probes.items()
    }
    exact_probes = [name for name, probe in result["normalizationProbes"].items() if probe["exact"]]
    if any(name in exact_probes for name in ("LF_NORMALIZED", "CRLF_NORMALIZED")):
        result["classification"] = "CRLF_NORMALIZATION"
    elif any(name in exact_probes for name in ("NFC_NORMALIZED", "NFD_NORMALIZED")):
        result["classification"] = "UNICODE_NORMALIZATION"
    elif str(extraction_text) and text.find(str(extraction_text)) >= 0:
        result["classification"] = "TOKEN_ALIGNMENT_DIFFERENCE"
    result["rejectionReason"] = "RETURNED_SPAN_NOT_EXACT_IN_ORIGINAL_SOURCE"
    return result


def _grounded_extractions(
    text: str,
    model_id: Optional[str] = None,
    *,
    extraction_mode: str = "concepts",
    span_diagnostics: Optional[list[dict[str, Any]]] = None,
    execution_receipt: Optional[dict[str, Any]] = None,
) -> list[dict[str, Any]]:
    global _grounded_extraction_error
    _grounded_extraction_error = None
    grounded_mode = "relationships" if extraction_mode == "relationships" else "concepts"
    source_bytes = text.encode("utf-8")
    if execution_receipt is not None:
        execution_receipt.update({
            "requested": True,
            "executorAttempted": False,
            "executorAvailable": bool(LANGEXTRACT_AVAILABLE and langextract is not None),
            "executorCompleted": False,
            "resultCount": 0,
            "rawResultCount": 0,
            "provider": "langextract",
            "providerRevision": _provider_revision(),
            "modelId": model_id or os.getenv("LANGEXTRACT_MODEL", "miniforge-nlp-sidecar"),
            "extractionMode": "relationships" if extraction_mode == "relationships" else "concepts",
            "inputChecksum": hashlib.sha256(source_bytes).hexdigest(),
            "inputByteLength": len(source_bytes),
            "inputCharacterLength": len(text),
            "crCount": text.count("\r"),
            "lfCount": text.count("\n"),
            "crlfCount": text.count("\r\n"),
            "nfcState": "NORMALIZED" if unicodedata.normalize("NFC", text) == text else "NOT_NORMALIZED",
            "nfdState": "NORMALIZED" if unicodedata.normalize("NFD", text) == text else "NOT_NORMALIZED",
            "state": "FAILED",
            "failureClass": None,
        })
    if not LANGEXTRACT_AVAILABLE or langextract is None:
        _grounded_extraction_error = "LANGEXTRACT_UNAVAILABLE"
        if execution_receipt is not None:
            execution_receipt["failureClass"] = "NOT_IMPORTABLE"
        return []
    _ensure_grounded_provider_controls()
    if _grounded_extraction_error:
        if execution_receipt is not None:
            execution_receipt["failureClass"] = "EXECUTION_ERROR"
        return []
    try:
        extract_fn = getattr(langextract, "extract", None)
        if extract_fn is None:
            _grounded_extraction_error = "LANGEXTRACT_EXTRACT_FUNCTION_UNAVAILABLE"
            if execution_receipt is not None:
                execution_receipt["failureClass"] = "NOT_IMPORTABLE"
            return []
        if execution_receipt is not None:
            execution_receipt["executorAttempted"] = True
        if grounded_mode == "relationships":
            prompt_description = (
                "Extract only binary relationships explicitly asserted in the supplied source text. "
                "Return only the required JSON envelope. Every extraction must use extraction_class RELATION; "
                "extraction_text must be the shortest complete contiguous source substring that explicitly "
                "states the relation and contains its subject, predicate, and object. Copy all three attribute "
                "values verbatim from that substring. Do not infer relationships from filenames, code symbols, "
                "external knowledge, or co-occurrence. If no such exact relation exists, return an empty array."
            )
        else:
            prompt_description = (
                "Extract only concepts explicitly present in the supplied source text for Parent Atlas. "
                "Return only the required JSON envelope. Every extraction must use extraction_class CONCEPT, "
                "extraction_text copied verbatim as one contiguous substring, and attributes containing a "
                "stable concept_id plus ontology_class. Never infer a concept from a filename, path, or summary. "
                "If no exact source span supports a concept, return an empty extractions array."
            )
        result = getattr(extract_fn, "extract", extract_fn)(  # type: ignore[misc]
            text,
            prompt_description=prompt_description,
            model_id=model_id or os.getenv("LANGEXTRACT_MODEL", "miniforge-nlp-sidecar"),
            output_schema=_grounded_output_schema(grounded_mode),
            extraction_passes=max(1, int(os.getenv("LANGEXTRACT_EXTRACTION_PASSES", "1"))),
            max_workers=max(1, int(os.getenv("LANGEXTRACT_MAX_WORKERS", "1"))),
            max_char_buffer=max(256, int(os.getenv("LANGEXTRACT_MAX_CHAR_BUFFER", "2000"))),
            temperature=float(os.getenv("LANGEXTRACT_TEMPERATURE", "0")),
            top_p=float(os.getenv("LANGEXTRACT_TOP_P", "1")),
            seed=int(os.getenv("LANGEXTRACT_SEED", "1729")),
            reasoning=False,
            enable_fuzzy_alignment=False,
            accept_match_lesser=False,
            exact_alignment_algorithm="dp",
        )
    except Exception as exc:
        _grounded_extraction_error = f"{type(exc).__name__}:{str(exc)[:240]}"
        if execution_receipt is not None:
            execution_receipt["executorAttempted"] = True
            execution_receipt["failureClass"] = "EXECUTION_ERROR"
        return []

    raw_extractions = getattr(result, "extractions", None) or []
    if execution_receipt is not None:
        execution_receipt["executorAttempted"] = True
        execution_receipt["executorCompleted"] = True
        execution_receipt["rawResultCount"] = len(raw_extractions)
    extracted: list[dict[str, Any]] = []
    rejected_relation = False
    for item in raw_extractions[:50]:
        extraction_class = getattr(item, "extraction_class", None) or getattr(item, "label", None) or "UNKNOWN"
        extraction_text = getattr(item, "extraction_text", None) or getattr(item, "text", None) or ""
        if not extraction_text:
            if span_diagnostics is not None:
                span_diagnostics.append({"classification": "UNRESOLVED", "rejectionReason": "EMPTY_EXTRACTION_TEXT"})
            continue
        attributes = getattr(item, "attributes", None) or {}
        if grounded_mode == "relationships":
            relation_values = (attributes.get("subject"), attributes.get("predicate"), attributes.get("object"))
            if str(extraction_class).upper() != "RELATION" or any(
                not isinstance(value, str) or not value.strip() or value not in str(extraction_text)
                for value in relation_values
            ):
                rejected_relation = True
                if span_diagnostics is not None:
                    span_diagnostics.append({
                        "classification": "RELATION_SHAPE_INVALID",
                        "rejectionReason": "RELATION_CLASS_AND_VERBATIM_SUBJECT_PREDICATE_OBJECT_REQUIRED",
                    })
                continue
        probe = _grounded_span_probe(text, item)
        if probe["classification"] != "SOURCE_EXACT":
            if span_diagnostics is not None:
                span_diagnostics.append(probe)
            continue
        start_char = int(probe["startChar"])
        end_char = int(probe["endChar"])
        extracted.append(
            {
                "class": str(extraction_class),
                "text": str(extraction_text),
                "start_char": start_char,
                "end_char": end_char,
                "start_byte": int(probe["startByte"]),
                "end_byte": int(probe["endByte"]),
                "attributes": attributes,
                "alignment_status": getattr(item, "alignment_status", None),
            }
        )
    if execution_receipt is not None:
        execution_receipt["resultCount"] = len(extracted)
        execution_receipt["state"] = (
            "REJECTED_SPAN_MISMATCH" if span_diagnostics and any(
                item.get("classification") != "RELATION_SHAPE_INVALID" for item in span_diagnostics
            )
            else "REJECTED_RELATION_SHAPE" if rejected_relation
            else "COMPLETED_GROUNDED" if extracted
            else "COMPLETED_EMPTY"
        )
        if execution_receipt["state"] == "REJECTED_SPAN_MISMATCH":
            execution_receipt["failureClass"] = "SPAN_REJECTION"
        elif rejected_relation:
            execution_receipt["failureClass"] = "RELATION_SHAPE_REJECTION"
    return extracted


def _grounded_source_binding_status(req: AnalyzeRequest, analyzed_text: str) -> tuple[str, str]:
    required = (req.source_ref, req.source_revision, req.workspace_revision, req.packet_key)
    if not all(isinstance(value, str) and value.strip() for value in required):
        return "INCOMPLETE", "SOURCE_PACKET_WORKSPACE_LINEAGE_REQUIRED"
    source_revision = str(req.source_revision)
    if re.fullmatch(r"sha256:[a-f0-9]{64}", source_revision) is None:
        return "INVALID_SOURCE_REVISION_FORMAT", "SOURCE_REVISION_MUST_BE_SHA256_OF_ANALYZED_BYTES"
    analyzed_revision = "sha256:" + hashlib.sha256(analyzed_text.encode("utf-8")).hexdigest()
    if source_revision != analyzed_revision:
        return "SOURCE_REVISION_MISMATCH", "ANALYZED_TEXT_BYTES_DO_NOT_MATCH_SOURCE_REVISION"
    return "SOURCE_BYTES_BOUND", ""


def _chunk_field(item: Any, *names: str) -> Any:
    if isinstance(item, dict):
        for name in names:
            if name in item and item[name] is not None:
                return item[name]
    for name in names:
        value = getattr(item, name, None)
        if value is not None:
            return value
    return None


def _provider_revision() -> str:
    """Stable per-call provenance for the analysis provider and parser stack."""
    explicit = os.getenv("NLP_SIDECAR_PROVIDER_REVISION", "parent-atlas-nlp-sidecar:analysis-v1").strip()
    parser = _package_version("ast-grep-py", "ast-grep") or "unavailable"
    # Report the tree-sitter runtime itself, not the language-pack version (the pack is reported separately).
    tree_sitter = _package_version("tree-sitter", "tree_sitter") or "unavailable"
    pack = _package_version("tree-sitter-language-pack", "tree_sitter_language_pack") or "unavailable"
    chunker = _package_version("treesitter-chunker", "tree-sitter-chunker", "chunker") or "unavailable"
    return f"{explicit}|ast-grep={parser}|tree-sitter={tree_sitter}|tree-sitter-language-pack={pack}|chunker={chunker}"


def _line_span_to_offsets(text: str, start_line: int, end_line: int) -> tuple[int, int]:
    if not text:
        return 0, 0

    lines = text.splitlines(keepends=True)
    if not lines:
        return 0, 0

    start_line = max(1, int(start_line))
    end_line = max(start_line, int(end_line))

    start_index = sum(len(line) for line in lines[: start_line - 1])
    if start_line > len(lines):
        start_index = len(text)

    end_index = sum(len(line) for line in lines[: min(end_line, len(lines))])
    if end_line >= len(lines):
        end_index = len(text)

    start_byte = len(text[:start_index].encode("utf-8"))
    end_byte = len(text[:max(start_index, end_index)].encode("utf-8"))
    return start_byte, max(start_byte, end_byte)


def _slice_utf8_bytes(text: str, start_byte: int, end_byte: int) -> str:
    """Slice source by authoritative UTF-8 byte offsets, rejecting invalid spans."""
    source_bytes = text.encode("utf-8")
    if start_byte < 0 or end_byte < start_byte or end_byte > len(source_bytes):
        raise ValueError("UTF-8 byte span is outside the source buffer")
    try:
        return source_bytes[start_byte:end_byte].decode("utf-8")
    except UnicodeDecodeError as exc:
        raise ValueError("UTF-8 byte span splits a code point") from exc


def _suffix_for_language(language: str) -> str:
    lang = language.lower()
    if lang == "svelte":
        return ".svelte"
    if lang in {"tsx", "typescriptreact"}:
        return ".tsx"
    if lang in {"javascript", "js", "mjs", "cjs"}:
        return ".js"
    if lang in {"python", "py"}:
        return ".py"
    if lang in {"rust", "rs"}:
        return ".rs"
    if lang in {"go"}:
        return ".go"
    if lang in {"html"}:
        return ".html"
    return ".ts"


def _cpp_function_declaration_chunks(text: str) -> list[Chunk]:
    if not TREE_SITTER_AVAILABLE or get_parser is None:
        return []
    try:
        source_bytes = text.encode("utf-8")
        root = get_parser("cpp").parse(source_bytes).root_node
    except Exception:
        return []

    chunks: list[Chunk] = []
    stack = [root]
    while stack:
        node = stack.pop()
        stack.extend(reversed(list(getattr(node, "named_children", []))))
        if node.type not in {"declaration", "field_declaration"}:
            continue
        declarator = node.child_by_field_name("declarator")
        if declarator is None or declarator.type != "function_declarator":
            continue
        name_node = declarator.child_by_field_name("declarator")
        while name_node is not None and name_node.type in {
            "function_declarator", "pointer_declarator", "reference_declarator", "parenthesized_declarator",
        }:
            name_node = name_node.child_by_field_name("declarator")
        if name_node is None:
            continue
        start = int(node.start_byte)
        end = int(node.end_byte)
        if end <= start:
            continue
        try:
            snippet = source_bytes[start:end].decode("utf-8").strip()
            symbol = name_node.text.decode("utf-8")
        except (UnicodeDecodeError, AttributeError):
            continue
        if not snippet or not symbol:
            continue
        chunks.append(Chunk(
            kind="function_declaration",
            text=snippet[:10_000],
            start=start,
            end=end,
            symbol=symbol,
            language="cpp",
        ))
    return chunks

_SVELTE_SNIPPET_REGEX = re.compile(
    r"\{#snippet\s+([a-zA-Z0-9_$]+)\s*(?:\(([\s\S]*?)\))?\s*\}([\s\S]*?)\{/snippet\}"
)
_SVELTE_RENDER_REGEX = re.compile(
    r"\{@render\s+([a-zA-Z0-9_$]+(?:\.[a-zA-Z0-9_$]+|\?\.)*)\s*(?:\(([\s\S]*?)\))?\s*\}"
)


def _svelte_template_chunks(text: str) -> list[Chunk]:
    chunks: list[Chunk] = []

    # 1. Snippets: {#snippet name(params)} ... {/snippet}
    for m in _SVELTE_SNIPPET_REGEX.finditer(text):
        name = m.group(1)
        params = (m.group(2) or "").strip()
        start_byte = len(text[: m.start()].encode("utf-8"))
        end_byte = len(text[: m.end()].encode("utf-8"))
        snippet_text = text[m.start() : m.end()].strip()
        if not snippet_text:
            continue
        chunks.append(
            Chunk(
                kind="snippet_statement",
                text=snippet_text[:10_000],
                start=start_byte,
                end=end_byte,
                symbol=name,
                language="svelte",
                metadata={"params": params, "construct": "svelte5_snippet"},
            )
        )

    # 2. Renders: {@render name(args)}
    for m in _SVELTE_RENDER_REGEX.finditer(text):
        name = m.group(1)
        args = (m.group(2) or "").strip()
        start_byte = len(text[: m.start()].encode("utf-8"))
        end_byte = len(text[: m.end()].encode("utf-8"))
        render_text = text[m.start() : m.end()].strip()
        if not render_text:
            continue
        chunks.append(
            Chunk(
                kind="render_statement",
                text=render_text[:10_000],
                start=start_byte,
                end=end_byte,
                symbol=name,
                language="svelte",
                metadata={"args": args, "construct": "svelte5_render"},
            )
        )

    return chunks



def _code_chunks_tree_sitter(text: str, language: str) -> list[Chunk]:
    """Chunk `text`, returning UTF-8 byte spans into `text` itself.

    treesitter-chunker reads its input with universal newlines, so with CRLF input its offsets index
    the LF form. Chunk the LF form and shift each offset back by the CRs removed before it.
    """
    if "\r\n" not in text:
        return _code_chunks_lf(text, language)
    source = text.encode("utf-8")
    pieces = source.split(b"\r\n")
    newlines: list[int] = []  # LF-form offset of every newline that had a CR
    position = 0
    for piece in pieces[:-1]:
        position += len(piece)
        newlines.append(position)
        position += 1
    chunks = _code_chunks_lf(text.replace("\r\n", "\n"), language)
    for chunk in chunks:
        chunk.start += bisect.bisect_right(newlines, chunk.start - 1) if chunk.start else 0
        # A newline at the start of the span keeps its CR outside; the end is exclusive.
        chunk.end += bisect.bisect_left(newlines, chunk.end)
        chunk.text = source[chunk.start:chunk.end].decode("utf-8", "replace").strip()[:10_000]
    return chunks


def _code_chunks_lf(text: str, language: str) -> list[Chunk]:
    # Canonical structural chunking prefers the installed treesitter-chunker package in the
    # Python sidecar. The local tree-sitter parser remains a compatibility fallback only.
    if TREESITTER_CHUNKER_AVAILABLE and TREESITTER_CHUNKER_MODULE is not None:
        chunk_file = getattr(TREESITTER_CHUNKER_MODULE, "chunk_file", None)
        if callable(chunk_file):
            temp_path: Optional[str] = None
            try:
                suffix = _suffix_for_language(language)
                with tempfile.NamedTemporaryFile(mode="w", suffix=suffix, encoding="utf-8", delete=False) as handle:
                    handle.write(text)
                    temp_path = handle.name
                try:
                    raw_chunks = chunk_file(
                        temp_path,
                        language,
                        extract_metadata=True,
                        include_retrieval_metadata=True,
                        identity_path=f"atlas-input{suffix}",
                    )
                finally:
                    if temp_path:
                        Path(temp_path).unlink(missing_ok=True)
            except TypeError:
                try:
                    raw_chunks = chunk_file(temp_path or text, language=language)
                except Exception:
                    raw_chunks = []
            except Exception:
                raw_chunks = []

            chunks: list[Chunk] = []
            for item in raw_chunks or []:
                kind = str(_chunk_field(item, "node_type", "kind", "type", "nodeType") or "fragment")
                start_line = int(_chunk_field(item, "start_line", "line_start", "startLine") or 1)
                end_line = int(_chunk_field(item, "end_line", "line_end", "endLine") or start_line)
                start_byte = _chunk_field(item, "start_byte", "byte_start", "startByte")
                end_byte = _chunk_field(item, "end_byte", "byte_end", "endByte")
                if start_byte is None or end_byte is None:
                    start_byte, end_byte = _line_span_to_offsets(text, start_line, end_line)
                else:
                    start_byte = max(0, int(start_byte))
                    end_byte = max(start_byte, int(end_byte))

                snippet = _chunk_field(item, "text", "content", "snippet")
                if snippet is None:
                    try:
                        snippet = _slice_utf8_bytes(text, start_byte, end_byte)
                    except ValueError:
                        continue
                snippet = str(snippet).strip()
                if not snippet:
                    continue

                item_metadata = dict(_chunk_field(item, "metadata") or {})
                symbol = _chunk_field(item, "symbol", "name") or item_metadata.get("symbol") or item_metadata.get("qualified_name")
                chunks.append(
                    Chunk(
                        kind=kind,
                        text=snippet[:10_000],
                        start=start_byte,
                        end=end_byte,
                        symbol=str(symbol) if symbol else None,
                        language=language,
                        metadata=item_metadata,
                    )
                )

            if chunks:
                if language.lower() == "cpp":
                    existing_spans = {(chunk.start, chunk.end) for chunk in chunks}
                    chunks.extend(
                        declaration
                        for declaration in _cpp_function_declaration_chunks(text)
                        if (declaration.start, declaration.end) not in existing_spans
                    )
                if language.lower() == "svelte":
                    existing_spans = {(chunk.start, chunk.end) for chunk in chunks}
                    chunks.extend(
                        tmpl
                        for tmpl in _svelte_template_chunks(text)
                        if (tmpl.start, tmpl.end) not in existing_spans
                    )
                return chunks

    if not TREE_SITTER_AVAILABLE and _SVELTE_GRAMMAR_LANGUAGE is None:
        return []
    try:
        parser = _get_parser_for_language(language)
        tree = parser.parse(text.encode("utf-8"))
        root = tree.root_node
    except Exception:
        return []

    chunks: list[Chunk] = []
    for node in getattr(root, "children", []):
        if not getattr(node, "is_named", True):
            continue
        start = int(getattr(node, "start_byte", 0))
        end = int(getattr(node, "end_byte", 0))
        if end <= start:
            continue
        try:
            snippet = _slice_utf8_bytes(text, start, end).strip()
        except ValueError:
            continue
        if not snippet:
            continue
        chunks.append(
            Chunk(
                kind=str(getattr(node, "type", "node")),
                text=snippet[:10_000],
                start=start,
                end=end,
                symbol=None,
                language=language,
            )
        )
    if language.lower() == "cpp":
        existing_spans = {(chunk.start, chunk.end) for chunk in chunks}
        chunks.extend(
            declaration
            for declaration in _cpp_function_declaration_chunks(text)
            if (declaration.start, declaration.end) not in existing_spans
        )
    if language.lower() == "svelte":
        existing_spans = {(chunk.start, chunk.end) for chunk in chunks}
        chunks.extend(
            tmpl
            for tmpl in _svelte_template_chunks(text)
            if (tmpl.start, tmpl.end) not in existing_spans
        )
    return chunks


def _parser_degradations(language: str) -> list[str]:
    """Warnings for parsing done without the pinned grammar. treesitter-chunker uses its own grammar either way."""
    if (language or "").strip().lower() == "svelte" and _SVELTE_GRAMMAR_LANGUAGE is None:
        return ["degraded_grammar: pinned Svelte grammar not loaded; syntax check and fallback parsing do not use it"]
    return []


def _parse_svelte_tolerant(data: bytes) -> tuple[Any, int]:
    """Parse Svelte, working around the grammar rejecting a bare `&` or `>` in page text.

    Each such byte that starts an error is swapped for `_` and the file is parsed again. Length is
    unchanged, so every byte span still indexes the original. Returns (tree, bytes swapped).
    """
    parser = _get_parser_for_language("svelte")
    buffer = bytearray(data)
    swapped = 0
    tree = parser.parse(bytes(buffer))
    while tree.root_node.has_error and swapped < 200:
        stack, offset = [tree.root_node], None
        while stack and offset is None:
            node = stack.pop()
            if node.type == "ERROR" and buffer[node.start_byte:node.start_byte + 1] in (b"&", b">"):
                offset = node.start_byte
            elif node.has_error:
                stack.extend(reversed(node.children))
        if offset is None:
            break
        buffer[offset] = ord("_")
        swapped += 1
        tree = parser.parse(bytes(buffer))
    return tree, swapped


def _syntax_diagnostics(text: str, language: str) -> list[str]:
    """Report parser recovery evidence without becoming an extraction owner."""
    if not TREE_SITTER_AVAILABLE and _SVELTE_GRAMMAR_LANGUAGE is None:
        return []
    swapped = 0
    try:
        if (language or "").strip().lower() == "svelte" and _SVELTE_GRAMMAR_LANGUAGE is not None:
            tree, swapped = _parse_svelte_tolerant(text.encode("utf-8"))
        else:
            tree = _get_parser_for_language(language).parse(text.encode("utf-8"))
        root = tree.root_node
    except Exception:
        return []

    diagnostics: list[str] = [f"degraded_grammar:svelte_bare_char_tolerated:{swapped}"] if swapped else []
    stack = [root]
    while stack:
        node = stack.pop()
        node_type = str(getattr(node, "type", ""))
        is_error = bool(getattr(node, "is_error", False)) or node_type == "ERROR"
        is_missing = bool(getattr(node, "is_missing", False))
        if is_error or is_missing:
            row, column = getattr(node, "start_point", (0, 0))
            marker = "MISSING" if is_missing else "ERROR"
            diagnostics.append(f"Tree-sitter {marker} at line {int(row) + 1}, column {int(column) + 1}: {node_type}")
        stack.extend(reversed(list(getattr(node, "children", []))))
    return diagnostics


def _fatal_structural_diagnostics(diagnostics: list[str]) -> list[str]:
    """Return diagnostics that indicate degraded structural evidence.

    Coordinate normalization notices are retained in the response for auditability,
    but they do not mean that Tree-sitter failed to parse the source.
    """
    return [
        diagnostic
        for diagnostic in diagnostics
        if not diagnostic.startswith(("CONSILIENCY_LF_BYTE_SPAN_REMAPPED", "degraded_grammar:"))
    ]


def _code_chunks_regex(text: str, language: str) -> list[Chunk]:
    lines = text.splitlines()
    chunks: list[Chunk] = []
    current: list[str] = []
    current_start = 0
    current_kind = "module"
    current_symbol: Optional[str] = None

    def flush(end_line: int) -> None:
        nonlocal current, current_start, current_kind, current_symbol
        if not current:
            return
        snippet = "\n".join(current).strip()
        if snippet:
            chunks.append(
                Chunk(
                    kind=current_kind,
                    text=snippet[:10_000],
                    start=current_start,
                    end=max(current_start, end_line),
                    symbol=current_symbol,
                    language=language,
                )
            )
        current = []
        current_symbol = None

    offset = 0
    for line in lines:
        stripped = line.strip()
        starts_new = bool(
            re.match(r"^(export\s+)?(async\s+)?function\s+[A-Za-z_][A-Za-z0-9_]*", stripped)
            or re.match(r"^(export\s+)?class\s+[A-Za-z_][A-Za-z0-9_]*", stripped)
            or re.match(r"^(export\s+)?interface\s+[A-Za-z_][A-Za-z0-9_]*", stripped)
            or re.match(r"^(export\s+)?type\s+[A-Za-z_][A-Za-z0-9_]*", stripped)
            or re.match(r"^(import|from)\b", stripped)
        )
        if starts_new and current:
            flush(offset)
        if starts_new:
            current_start = offset
            current_kind = "declaration" if not stripped.startswith("import") else "import"
            symbol_match = re.match(
                r"^(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_][A-Za-z0-9_]*)|^(?:export\s+)?class\s+([A-Za-z_][A-Za-z0-9_]*)|^(?:export\s+)?interface\s+([A-Za-z_][A-Za-z0-9_]*)|^(?:export\s+)?type\s+([A-Za-z_][A-Za-z0-9_]*)",
                stripped,
            )
            current_symbol = next((g for g in (symbol_match.groups() if symbol_match else []) if g), None)
        current.append(line)
        offset += len(line) + 1
    flush(offset)
    return chunks


# ast-grep has its own grammar registry. Only these languages are admitted to it; anything else
# (for example "svelte", which the chunker accepts) is skipped before SgRoot is called, because a
# Rust-side panic in ast-grep-py is a BaseException and is not caught by `except Exception`.
_AST_GREP_GRAMMARS: dict[str, str] = {
    "typescript": "typescript",
    "ts": "typescript",
    "javascript": "javascript",
    "js": "javascript",
    "tsx": "tsx",
    "python": "python",
    "py": "python",
}


def _ast_grep_grammar_for(language: str) -> str | None:
    return _AST_GREP_GRAMMARS.get((language or "").strip().lower())


_SVELTE_SCRIPT_RE = re.compile(r"(<script\b([^>]*)>)(.*?)(</script\s*>)", re.IGNORECASE | re.DOTALL)


def _svelte_script_view(text: str) -> tuple[str, str] | None:
    """Mask everything outside <script> blocks so ast-grep sees only script code.

    ast-grep-py has no Svelte grammar. Every character outside a script body is replaced by as many
    spaces as it has UTF-8 bytes (newlines kept), so line numbers and byte offsets in the result are
    identical to the original file. Returns (masked_text, grammar) or None when there is no script.
    """
    parts: list[str] = []
    cursor = 0
    grammar = "javascript"
    found = False
    for match in _SVELTE_SCRIPT_RE.finditer(text):
        found = True
        body_start, body_end = match.start(3), match.end(3)
        parts.append(_mask_non_script(text[cursor:body_start]))
        parts.append(text[body_start:body_end])
        cursor = body_end
        if re.search(r"""\blang\s*=\s*["']?(ts|typescript)\b""", match.group(2), re.IGNORECASE):
            grammar = "typescript"
    if not found:
        return None
    parts.append(_mask_non_script(text[cursor:]))
    return "".join(parts), grammar


def _svelte_script_spans(text: str) -> list[dict[str, object]]:
    """Exact UTF-8 byte spans of each <script> body, with independent scope and language.

    Units are explicit: byte_start/byte_end are UTF-8 byte offsets into text.encode("utf-8"); the
    regex works on str indices and every offset is converted through the encoded prefix, so astral
    characters (emoji, 2 UTF-16 units / 4 bytes) and accents (2 bytes) cannot skew them. Scope is
    "module" for `module` or `context="module"` attributes, else "instance". An empty body keeps a
    zero-length span. A script without a closing tag is not matched (malformed: no span, no guess).
    """
    spans: list[dict[str, object]] = []
    for match in _SVELTE_SCRIPT_RE.finditer(text):
        attrs = match.group(2)
        is_ts = re.search(r"""\blang\s*=\s*["']?(ts|typescript)\b""", attrs, re.IGNORECASE) is not None
        is_module = re.search(r"""(?:\bmodule\b|\bcontext\s*=\s*["']module["'])""", attrs, re.IGNORECASE) is not None
        start = len(text[: match.start(3)].encode("utf-8"))
        end = start + len(match.group(3).encode("utf-8"))
        spans.append({
            "scope": "module" if is_module else "instance",
            "grammar": "typescript" if is_ts else "javascript",
            "byte_start": start,
            "byte_end": end,
        })
    return spans


def _mask_non_script(segment: str) -> str:
    return "".join(ch if ch in "\r\n" else " " * len(ch.encode("utf-8")) for ch in segment)


_BYTE_OFFSET_CACHE: dict[str, Any] = {"text": None, "table": None}


def _byte_offset_table(text: str) -> list[int]:
    """table[i] = UTF-8 byte offset of code point i (len(text)+1 entries); cached for the last text."""
    if _BYTE_OFFSET_CACHE["text"] is not text:
        acc, table = 0, [0]
        for ch in text:
            o = ord(ch)
            acc += 1 if o < 0x80 else 2 if o < 0x800 else 3 if o < 0x10000 else 4
            table.append(acc)
        _BYTE_OFFSET_CACHE["text"], _BYTE_OFFSET_CACHE["table"] = text, table
    return _BYTE_OFFSET_CACHE["table"]


def _node_byte_span(text: str, node: object) -> dict[str, int]:
    """UTF-8 byte span of an ast-grep-py node. In this binding range().index counts code points
    (str indices), so bytes come from a cached prefix table (linear, not a re-encode per node);
    any failure yields no span."""
    try:
        rg = node.range()  # type: ignore[attr-defined]
        table = _byte_offset_table(text)
        return {"byteStart": table[rg.start.index], "byteEnd": table[rg.end.index]}
    except Exception:
        return {}


_SVELTE_RUNE_CALLS = frozenset({
    "$state", "$state.raw", "$state.snapshot", "$derived", "$derived.by",
    "$effect", "$effect.pre", "$effect.root", "$props", "$bindable", "$inspect", "$host",
})


def _svelte_rune_features(text: str) -> list[Feature]:
    """Return syntax-only Svelte rune call observations with component-relative UTF-8 spans."""
    if not AST_GREP_AVAILABLE:
        return []
    raw = text.encode("utf-8")
    features: list[Feature] = []
    seen: set[tuple[str, int, int]] = set()
    for script in _svelte_script_spans(text):
        start, end = int(script["byte_start"]), int(script["byte_end"])
        body = raw[start:end].decode("utf-8")
        try:
            root = SgRoot(body, str(script["grammar"])).root()  # type: ignore[call-arg]
            calls = [
                *root.find_all(pattern="$RUNE($$$ARGS)"),
                *root.find_all(pattern="$RUNE<$TYPE>($$$ARGS)"),
            ]
        except Exception:
            continue
        for node in calls:
            try:
                rune_node = node.get_match("RUNE")
                rune = rune_node.text().strip() if rune_node else ""
            except Exception:
                continue
            if rune not in _SVELTE_RUNE_CALLS:
                continue
            span = _node_byte_span(body, node)
            if not span:
                continue
            byte_start, byte_end = start + span["byteStart"], start + span["byteEnd"]
            key = (rune, byte_start, byte_end)
            if key in seen:
                continue
            seen.add(key)
            line = raw[:byte_start].count(b"\n") + 1
            features.append(Feature(
                kind="ast_svelte_rune_call",
                name=rune,
                description="Svelte rune call found by AST-grep; syntax observation only",
                source="ast-grep",
                lineNumber=line,
                confidence=0.92,
                rawText=node.text()[:2000],
                byteStart=byte_start,
                byteEnd=byte_end,
            ))
    features.sort(key=lambda feature: (feature.byteStart if feature.byteStart is not None else -1,
                                       feature.byteEnd if feature.byteEnd is not None else -1))
    return features


def _code_features_ast_grep(text: str, language: str) -> list[Feature]:
    if not AST_GREP_AVAILABLE:
        return []
    grammar = _ast_grep_grammar_for(language)
    if grammar is None and (language or "").strip().lower() == "svelte":
        # One view per <script>, each with its own grammar (a TS and a JS script no longer share one),
        # offsets preserved by masking everything else. Results are merged and deduped.
        spans = _svelte_script_spans(text)
        if not spans:
            return []
        raw = text.encode("utf-8")
        merged: list[Feature] = []
        seen_svelte: set[tuple[str, str, int | None, int | None]] = set()
        for sp in spans:
            start, end = int(sp["byte_start"]), int(sp["byte_end"])  # type: ignore[arg-type]
            prefix = _mask_non_script(raw[:start].decode("utf-8"))
            body = raw[start:end].decode("utf-8")
            suffix = _mask_non_script(raw[end:].decode("utf-8"))
            for feat in _code_features_ast_grep(prefix + body + suffix, str(sp["grammar"])):
                key = (feat.kind, feat.name, feat.byteStart, feat.byteEnd)
                if key not in seen_svelte:
                    seen_svelte.add(key)
                    merged.append(feat)
        merged.extend(_svelte_rune_features(text))
        return merged
    if grammar is None:
        return []
    try:
        root = SgRoot(text, grammar).root()  # type: ignore[call-arg]
    except Exception:
        return []

    patterns = [
        ("ast_function", "function $NAME($$$ARGS) { $$$BODY }", r"function\s+([A-Za-z_][A-Za-z0-9_]*)"),
        ("ast_function", "export function $NAME($$$ARGS) { $$$BODY }", r"export\s+function\s+([A-Za-z_][A-Za-z0-9_]*)"),
        ("ast_class", "class $NAME { $$$BODY }", r"class\s+([A-Za-z_][A-Za-z0-9_]*)"),
        ("ast_class", "export class $NAME { $$$BODY }", r"export\s+class\s+([A-Za-z_][A-Za-z0-9_]*)"),
        ("ast_method", "$NAME = ($$$ARGS) => $$$BODY", r"([A-Za-z_][A-Za-z0-9_]*)\s*=\s*\("),
        ("ast_method", "const $NAME = ($$$ARGS) => $$$BODY", r"const\s+([A-Za-z_][A-Za-z0-9_]*)\s*="),
        ("ast_import", "import $NAME from $$$SOURCE", r"import\s+([A-Za-z_][A-Za-z0-9_]*)\s+from\s+['\"]([^'\"]+)['\"]"),
        ("ast_import", "import { $$$NAMES } from $$$SOURCE", r"import\s+\{([^}]+)\}\s+from\s+['\"]([^'\"]+)['\"]"),
        ("ast_import", "import $$$SIDE from $$$SOURCE", r"import\s+.+?\s+from\s+['\"]([^'\"]+)['\"]"),
    ]
    features: list[Feature] = []
    seen: set[tuple[str, str, int]] = set()
    if grammar in ("typescript", "tsx", "javascript"):
        # The `class $NAME { $$$BODY }` text pattern misses `extends`, `export class`, abstract classes and
        # bodies containing `;`; the grammar's own class_declaration node covers them.
        for class_kind in ("class_declaration", "abstract_class_declaration"):
            try:
                class_nodes = root.find_all({"rule": {"kind": class_kind}})
            except Exception:
                class_nodes = []
            for node in class_nodes:
                try:
                    name_node = node.field("name")
                    class_name = name_node.text().strip()[:120] if name_node else ""
                    class_line = node.range().start.line + 1
                except Exception:
                    continue
                if len(class_name) < 2 or (kind_key := ("ast_class", class_name, class_line)) in seen:
                    continue
                seen.add(kind_key)
                features.append(
                    Feature(
                        kind="ast_class",
                        name=class_name,
                        description="ast_class extracted by ast-grep",
                        source="ast-grep",
                        lineNumber=class_line,
                        confidence=0.92,
                        rawText=node.text()[:2000],**_node_byte_span(text, node),
                    )
                )
    if grammar in ("typescript", "tsx", "javascript"):
        # Grammar-field pass: names come from the CST `name` field (valid Unicode and 1-character
        # identifiers included), not from an ASCII-only regex. Covers exported/async/generator
        # functions, interfaces, type aliases and class methods that the text patterns miss.
        for node_kind, feature_kind in (
            ("function_declaration", "ast_function"),
            ("generator_function_declaration", "ast_function"),
            ("interface_declaration", "ast_interface"),
            ("type_alias_declaration", "ast_type_alias"),
            ("method_definition", "ast_method"),
        ):
            try:
                cst_nodes = root.find_all({"rule": {"kind": node_kind}})
            except Exception:
                cst_nodes = []
            for node in cst_nodes:
                try:
                    name_node = node.field("name")
                    cst_name = name_node.text().strip()[:120] if name_node else ""
                    cst_line = node.range().start.line + 1
                except Exception:
                    continue
                if not cst_name or (cst_key := (feature_kind, cst_name, cst_line)) in seen:
                    continue
                seen.add(cst_key)
                features.append(
                    Feature(
                        kind=feature_kind,
                        name=cst_name,
                        description=f"{feature_kind} extracted by ast-grep (CST name field)",
                        source="ast-grep",
                        lineNumber=cst_line,
                        confidence=0.92,
                        rawText=node.text()[:2000],**_node_byte_span(text, node),
                    )
                )
        # Zod: SYNTACTIC matches only. `z` is not resolved to the zod package here; an import-resolved
        # check needs the TypeScript compiler and is a separate (unproven) step.
        for zod_kind, zod_pattern, name_meta in (
            ("ast_zod_schema", "const $NAME = z.$METHOD($$$ARGS)", "NAME"),
            ("ast_zod_safeparse", "$OBJ.safeParse($$$ARGS)", "OBJ"),
        ):
            try:
                zod_nodes = root.find_all(pattern=zod_pattern)
            except Exception:
                zod_nodes = []
            for node in zod_nodes:
                try:
                    captured = node.get_match(name_meta)
                    zod_name = captured.text().strip()[:120] if captured else ""
                    zod_line = node.range().start.line + 1
                except Exception:
                    continue
                if not zod_name or (zod_key := (zod_kind, zod_name, zod_line)) in seen:
                    continue
                seen.add(zod_key)
                features.append(
                    Feature(
                        kind=zod_kind,
                        name=zod_name,
                        description=f"{zod_kind}: syntactic zod match, import not type-resolved",
                        source="ast-grep",
                        lineNumber=zod_line,
                        confidence=0.6,
                        rawText=node.text()[:2000],**_node_byte_span(text, node),
                    )
                )
    for kind, pattern, name_pattern in patterns:
        try:
            matches = root.find_all(pattern=pattern)
        except Exception:
            matches = []
        for node in matches:
            try:
                line = node.range().start.line + 1
            except Exception:
                line = 1
            text_value = node.text() if hasattr(node, "text") else str(node)
            if len(text_value) < 5:
                continue
            name_match = re.search(name_pattern, text_value)
            if not name_match:
                continue
            if kind == "ast_import":
                if name_pattern.startswith("import\\s+\\{"):
                    name = ", ".join(part.strip() for part in name_match.group(1).split(",") if part.strip())
                elif "from" in text_value:
                    name = name_match.group(1) if name_match.lastindex and name_match.lastindex >= 1 else text_value
                else:
                    name = text_value.split("from", 1)[-1].strip()
            else:
                name = name_match.group(1)
            name = name.strip()[:120]
            if not name or len(name) < 2:
                continue
            if re.fullmatch(r"[\W_]+", name):
                continue
            key = (kind, name, line)
            if key in seen:
                continue
            seen.add(key)
            features.append(
                Feature(
                    kind=kind,
                    name=name or kind,
                    description=f"{kind} extracted by ast-grep",
                    source="ast-grep",
                    lineNumber=line,
                    confidence=0.92,
                    rawText=text_value[:2000],**_node_byte_span(text, node),
                )
            )
    return features


def _code_relationships(text: str) -> list[Relationship]:
    relationships: list[Relationship] = []
    for match in re.finditer(r"\bimport\s+.*?\s+from\s+['\"]([^'\"]+)['\"]", text):
        relationships.append(
            Relationship(
                subject="current-file",
                predicate="imports",
                object=match.group(1),
                confidence=0.95,
                source="regex",
            )
        )
    for match in re.finditer(r"\bextends\s+([A-Za-z_][A-Za-z0-9_]*)", text):
        relationships.append(
            Relationship(
                subject="current-file",
                predicate="extends",
                object=match.group(1),
                confidence=0.8,
                source="regex",
            )
        )
    for match in re.finditer(r"\bimplements\s+([A-Za-z_][A-Za-z0-9_]*)", text):
        relationships.append(
            Relationship(
                subject="current-file",
                predicate="implements",
                object=match.group(1),
                confidence=0.8,
                source="regex",
            )
        )
    return relationships[:100]


def _code_concepts(text: str, entities: list[Entity], chunks: list[Chunk]) -> list[str]:
    concepts: list[str] = []
    for ent in entities:
        if ent.label in {"CODE_SYMBOL", "STATUTE", "CASE"}:
            concepts.append(ent.text)
    for chunk in chunks[:20]:
        if chunk.symbol:
            concepts.append(chunk.symbol)
    words = re.findall(r"\b[A-Za-z][A-Za-z0-9_]{2,}\b", text)
    concepts.extend(words[:50])
    seen: set[str] = set()
    deduped: list[str] = []
    for concept in concepts:
        key = concept.strip().lower()
        if not key or key in seen:
            continue
        seen.add(key)
        deduped.append(concept.strip())
    return deduped[:50]


def _digest_parts(*parts: Any) -> str:
    joined = "||".join("" if part is None else str(part) for part in parts)
    return hashlib.sha256(joined.encode("utf-8")).hexdigest()


def _mint_revision_qualified_tree_node_id(
    file_path: str,
    source_revision: str,
    ast_kind: str,
    symbol_fqn: str,
    utf8_start: int,
    utf8_end: int,
) -> str:
    """Single-owner sidecar coordinate digest (canonical_authority=False)."""
    if not source_revision or source_revision == "unknown":
        raise ValueError("FAIL_CLOSED: source_revision is required for revision-qualified tree_node_id")
    raw = f"tn_v1|{file_path}|{source_revision}|{ast_kind}|{symbol_fqn}|{utf8_start}:{utf8_end}".encode("utf-8")
    return f"tn_v1_{hashlib.sha256(raw).hexdigest()[:32]}"


def strict_utf8_to_utf16_offset(source_bytes: bytes, utf8_offset: int) -> int:
    """Fails closed if utf8_offset slices inside a multi-byte UTF-8 sequence."""
    if utf8_offset < 0 or utf8_offset > len(source_bytes):
        raise ValueError(f"UTF-8 offset {utf8_offset} out of bounds (len={len(source_bytes)})")
    try:
        prefix = source_bytes[:utf8_offset].decode("utf-8", errors="strict")
    except UnicodeDecodeError as exc:
        raise ValueError(f"UTF-8 offset {utf8_offset} cuts mid-codepoint: {exc}") from exc
    return len(prefix.encode("utf-16-le")) // 2


def mint_sorted_hyperedge_id(
    source_file: str,
    source_revision: str,
    relation_kind: str,
    member_tree_node_ids: list[str],
) -> tuple[str, list[str]]:
    """Sorts member_tree_node_ids first so set membership is order-independent."""
    if not source_revision or source_revision == "unknown":
        raise ValueError("FAIL_CLOSED: source_revision is required for revision-qualified hyperedge_id")
    sorted_members = sorted(set(member_tree_node_ids))
    if len(sorted_members) < 2:
        raise ValueError("Hyperedge requires at least 2 distinct member_tree_node_ids")
    raw = f"he_v1|{source_file}|{source_revision}|{relation_kind}|{'|'.join(sorted_members)}".encode("utf-8")
    return f"he_v1_{hashlib.sha256(raw).hexdigest()[:32]}", sorted_members


def _unique_nonempty(values: list[Any]) -> list[str]:
    return list(dict.fromkeys(str(value).strip() for value in values if str(value).strip()))


def _stable_json(value: Any) -> str:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False, default=str)


def _event_hash(payload: dict[str, Any]) -> str:
    return f"evt:{hashlib.sha256(_stable_json(payload).encode('utf-8')).hexdigest()[:24]}"


def _build_ast_units(req: AnalyzeRequest, text: str, chunks: list[Chunk], language: str) -> list[AstUnit]:
    ast_units: list[AstUnit] = []
    parser_engine = "tree-sitter" if TREE_SITTER_AVAILABLE else "regex"
    parser_revision = _package_version("tree-sitter-language-pack", "tree-sitter") or "unknown"
    grammar_revision = language or "unknown"
    chunker = TREESITTER_CHUNKER_MODULE_NAME or parser_engine
    chunker_revision = _package_version("treesitter-chunker", "tree-sitter-chunker", "chunker") or "unknown"
    structural_revision = f"{chunker}-boundary-v1"
    source_ref = req.source_ref or req.document_id or "unknown"
    source_revision = req.source_revision or "unknown"

    for idx, chunk in enumerate(chunks[:50]):
        symbol = chunk.symbol or f"chunk_{idx}"
        start = max(0, int(chunk.start))
        end = max(start, int(chunk.end))
        line_start = text.encode("utf-8")[:start].count(b"\n") + 1
        line_end = line_start + max(0, chunk.text.count("\n"))
        tree_node_id = (
            _mint_revision_qualified_tree_node_id(source_ref, source_revision, chunk.kind, symbol, start, end)
            if source_revision != "unknown"
            else _digest_parts(source_ref, source_revision, symbol, start, end, idx)[:24]
        )
        ast_units.append(
            AstUnit(
                source_ref=source_ref,
                source_revision=source_revision,
                packet_key=req.packet_key,
                tree_node_id=tree_node_id,
                symbol_version_id=_digest_parts(source_ref, source_revision, symbol, structural_revision)[:24],
                language=language or "unknown",
                node_kind=chunk.kind,
                qualified_symbol=symbol,
                byte_start=start,
                byte_end=end,
                line_start=line_start,
                line_end=max(line_start, line_end),
                parent_symbol=None,
                imports=[],
                exports=[],
                calls=[],
                references=[],
                tests=[],
                comments=[],
                docstrings=[],
                parser_engine=parser_engine,
                parser_revision=parser_revision,
                grammar_revision=grammar_revision,
                chunker=chunker,
                chunker_revision=chunker_revision,
                structural_revision=structural_revision,
                content_hash=_digest_parts(chunk.kind, chunk.text, start, end, language, source_revision),
            )
        )

    if not ast_units:
        fallback_end = len(text.encode("utf-8"))
        fallback_tree_node_id = (
            _mint_revision_qualified_tree_node_id(source_ref, source_revision, "module", "fallback", 0, fallback_end)
            if source_revision != "unknown"
            else _digest_parts(source_ref, source_revision, "fallback", language)[:24]
        )
        ast_units.append(
            AstUnit(
                source_ref=source_ref,
                source_revision=source_revision,
                packet_key=req.packet_key,
                tree_node_id=fallback_tree_node_id,
                symbol_version_id=None,
                language=language or "unknown",
                node_kind="module",
                qualified_symbol=None,
                byte_start=0,
                byte_end=len(text.encode("utf-8")),
                line_start=1,
                line_end=max(1, text.count("\n") + 1),
                parent_symbol=None,
                imports=[],
                exports=[],
                calls=[],
                references=[],
                tests=[],
                comments=[],
                docstrings=[],
                parser_engine=parser_engine,
                parser_revision=parser_revision,
                grammar_revision=grammar_revision,
                chunker=chunker,
                chunker_revision=chunker_revision,
                structural_revision=structural_revision,
                content_hash=_digest_parts(text, language, source_revision),
            )
        )

    return ast_units


def _build_semantic_cards(
    req: AnalyzeRequest,
    text: str,
    ast_units: list[AstUnit],
    entities: list[Entity],
    features: list[Feature],
) -> list[SemanticCodeCard]:
    semantic_cards: list[SemanticCodeCard] = []
    lexical_facts = [feature.name for feature in features[:10]]
    linguistic_facts = [entity.text for entity in entities[:10]]
    source_ref = req.source_ref or req.document_id or "unknown"
    source_revision = req.source_revision or "unknown"

    for idx, unit in enumerate(ast_units[:20]):
        try:
            excerpt = _slice_utf8_bytes(text, unit.byte_start, unit.byte_end).strip()[:5000]
        except ValueError:
            # A malformed byte span cannot contribute source text to a derived card.
            continue
        excerpt = excerpt or unit.node_kind
        symbol = unit.qualified_symbol or unit.tree_node_id
        role = "structural-boundary" if unit.node_kind else "unknown"
        invariants = []
        if unit.calls:
            invariants.append("call-boundary-preserved")
        if unit.references:
            invariants.append("reference-boundary-preserved")
        semantic_cards.append(
            SemanticCodeCard(
                source_ref=source_ref,
                source_revision=source_revision,
                tree_node_id=unit.tree_node_id,
                symbol_version_id=unit.symbol_version_id,
                language=unit.language,
                symbol=symbol,
                kind=unit.node_kind,
                role=role,
                calls=unit.calls,
                references=unit.references,
                invariants=invariants,
                excerpt=excerpt,
                lexical_facts=lexical_facts,
                linguistic_facts=linguistic_facts,
                structural_revision=unit.structural_revision,
                semantic_card_revision="semantic-card-v1",
                semantic_revision="semantic-768-v1",
                input_hash=_digest_parts(unit.content_hash, lexical_facts, linguistic_facts, idx),
                output_hash=_digest_parts(symbol, excerpt, unit.content_hash, idx),
            )
        )

    return semantic_cards


def _build_hmm_observations(
    req: AnalyzeRequest,
    text: str,
    entities: list[Entity],
    relationships: list[Relationship],
    chunks: list[Chunk],
    semantic_cards: list[SemanticCodeCard],
) -> list[HMMObservation]:
    observations: list[HMMObservation] = []
    source_ref = req.source_ref or req.document_id or "unknown"
    source_revision = req.source_revision or "unknown"
    now = datetime.now(timezone.utc).replace(tzinfo=None).isoformat() + "Z"

    tokens: list[tuple[str, float, str]] = []
    if chunks:
        tokens.append(("STRUCTURAL_CHUNK_PRESENT", 1.0, "structural"))
    if entities:
        tokens.append(("ENTITY_EVIDENCE_FOUND", 0.8, "entity_extraction"))
    if any(rel.predicate == "imports" for rel in relationships):
        tokens.append(("IMPORT_RELATIONSHIP_FOUND", 0.7, "structural"))
    if semantic_cards:
        tokens.append(("SEMANTIC_CARD_BUILT", 0.6, "semantic"))
    if not tokens:
        tokens.append(("REPAIR_AMBIGUOUS", 0.2, "sequence"))

    for idx, (observation, weight, source_pass) in enumerate(tokens[:20]):
        if observation not in HMM_OBSERVATION_VOCABULARY_V1:
            raise ValueError(f"Observation is not in {HMM_OBSERVATION_VOCABULARY_REVISION_V1}: {observation}")
        observations.append(
            HMMObservation(
                request_id=req.document_id or req.packet_key or _digest_parts(text)[:16],
                packet_key=req.packet_key,
                source_ref=source_ref,
                source_revision=source_revision,
                position=idx,
                observation=observation,
                weight=weight,
                source_pass=source_pass,
                state_hint="TRACE" if observation.endswith("FOUND") else None,
                created_at=now,
                metadata={"entity_count": len(entities), "relationship_count": len(relationships)},
            )
        )

    return observations


def _build_event_hypergraph(
    req: AnalyzeRequest,
    text: str,
    entities: list[Entity],
    relationships: list[Relationship],
    chunks: list[Chunk],
    ast_units: list[AstUnit],
    semantic_cards: list[SemanticCodeCard],
    observations: list[HMMObservation],
    pass_results: list[AnalysisPassResult],
    control5: Optional[Control5],
    experiment_feature_matrix: Optional[ExperimentFeatureMatrix],
) -> EventHypergraphPayload:
    # Event rows carry identity/revision columns, so they must not be filled
    # from UI/request/model labels. Without the explicit lineage tuple, return
    # a typed skip instead of fabricating a packet or workspace identity.
    if not all((req.source_ref, req.source_revision, req.workspace_revision, req.packet_key)):
        return EventHypergraphPayload(
            status="SKIPPED_LINEAGE",
            warnings=["SOURCE_PACKET_WORKSPACE_LINEAGE_REQUIRED"],
        )

    source_ref = req.source_ref
    source_revision = req.source_revision
    workspace_revision = req.workspace_revision
    observed_at = datetime.now(timezone.utc).replace(tzinfo=None).isoformat() + "Z"
    packet_key = req.packet_key

    events: list[dict[str, Any]] = []

    def add_event(
        event_type: str,
        participants: list[dict[str, str]],
        evidence_refs: list[str],
        metadata: dict[str, Any],
    ) -> None:
        canonical_participants = sorted(
            participants,
            key=lambda item: (item.get("role", ""), item.get("entity_kind", ""), item.get("entity_id", "")),
        )
        canonical_evidence = _unique_nonempty(evidence_refs)
        payload = {
            "schema_version": "atlas.event.hypergraph.v1",
            "event_type": event_type,
            "source_ref": source_ref,
            "packet_key": packet_key,
            "tree_node_id": metadata.get("tree_node_id"),
            "workspace_revision": workspace_revision,
            "source_revision": source_revision,
            # A model label is not a vector representation revision. No
            # representation is recorded until an embedding receipt exists.
            "representation_revision": None,
            "producer_id": "miniforge-nlp-sidecar",
            "producer_revision": _package_version("langextract") or "sidecar-v1",
            "canonicalizer_revision": "event-canonicalizer-v1",
            "compiler_revision": "event-hypergraph-v1",
            "observed_at": observed_at,
            "evidence_refs": canonical_evidence,
            "participants": canonical_participants,
            "metadata": metadata,
        }
        events.append({**payload, "event_id": _event_hash(payload)})

    for idx, unit in enumerate(ast_units[:20]):
        participants: list[dict[str, str]] = [
            {
                "entity_id": unit.qualified_symbol or unit.tree_node_id,
                "entity_kind": "symbol" if unit.qualified_symbol else "tree_node",
                "role": "actor",
            },
            {"entity_id": packet_key, "entity_kind": "packet", "role": "packet"},
            {"entity_id": unit.parser_engine, "entity_kind": "parser", "role": "tool"},
        ]
        if unit.calls:
            participants.append({"entity_id": unit.calls[0], "entity_kind": "symbol", "role": "target"})
        if unit.references:
            participants.append({"entity_id": unit.references[0], "entity_kind": "symbol", "role": "evidence"})
        add_event(
            "call_execution" if unit.calls else "reference_link" if unit.references else "semantic_annotation",
            participants,
            [f"{unit.source_ref}#tree-node:{unit.tree_node_id}", unit.content_hash],
            {"index": idx, "tree_node_id": unit.tree_node_id, "symbol_version_id": unit.symbol_version_id},
        )

    for idx, card in enumerate(semantic_cards[:20]):
        add_event(
            "semantic_annotation",
            [
                {"entity_id": card.symbol, "entity_kind": "symbol", "role": "actor"},
                {"entity_id": packet_key, "entity_kind": "packet", "role": "packet"},
                {"entity_id": card.semantic_revision, "entity_kind": "representation", "role": "context"},
            ],
            [card.input_hash, card.output_hash],
            {"index": idx, "tree_node_id": card.tree_node_id, "symbol_version_id": card.symbol_version_id},
        )

    for idx, obs in enumerate(observations[:20]):
        add_event(
            "workflow_transition",
            [
                {"entity_id": obs.observation, "entity_kind": "observation", "role": "actor"},
                {"entity_id": packet_key, "entity_kind": "packet", "role": "packet"},
                {"entity_id": obs.source_pass, "entity_kind": "pass", "role": "trigger"},
            ],
            [obs.request_id, obs.source_ref],
            {"index": idx, "position": obs.position, "state_hint": obs.state_hint},
        )

    for idx, rel in enumerate(relationships[:20]):
        add_event(
            "tool_call" if rel.predicate == "calls" else "import_resolution" if rel.predicate == "imports" else "reference_link",
            [
                {"entity_id": rel.subject, "entity_kind": "symbol", "role": "actor"},
                {"entity_id": rel.object, "entity_kind": "symbol", "role": "target"},
                {"entity_id": packet_key, "entity_kind": "packet", "role": "packet"},
            ],
            [source_ref, rel.subject, rel.object],
            {"index": idx, "predicate": rel.predicate, "confidence": rel.confidence},
        )

    if not events:
        add_event(
            "semantic_annotation",
            [
                {"entity_id": source_ref, "entity_kind": "source_ref", "role": "actor"},
                {"entity_id": packet_key, "entity_kind": "packet", "role": "packet"},
            ],
            [source_ref],
            {"fallback": True},
        )

    ontology_event_tuples: list[dict[str, Any]] = []
    for event in events:
        for idx, participant in enumerate(event["participants"]):
            ontology_event_tuples.append(
                {
                    "tuple_id": _event_hash({"event_id": event["event_id"], "participant": participant, "index": idx}),
                    "event_id": event["event_id"],
                    "subject_id": event["event_id"],
                    "predicate": f"participant:{participant['role']}",
                    "object_id": participant["entity_id"],
                    "participant_role": participant["role"],
                    "evidence_ref": event["evidence_refs"][0] if event["evidence_refs"] else source_ref,
                    "domain_class": participant["entity_kind"],
                    "source_revision": source_revision,
                    "representation_revision": event["representation_revision"],
                    "previous_revision_id": None,
                    "supersedes_revision_id": None,
                    "generated_at": observed_at,
                }
            )

    event_types = _unique_nonempty([event["event_type"] for event in events])
    workflow_breadth = len(_unique_nonempty([packet_key, source_ref] + [event["event_id"] for event in events]))
    task_breadth = len(_unique_nonempty([result.pass_name for result in pass_results]))
    symbol_breadth = len(_unique_nonempty([unit.qualified_symbol or unit.tree_node_id for unit in ast_units] + [card.symbol for card in semantic_cards]))
    neighborhood_breadth = len(_unique_nonempty([relationship.subject for relationship in relationships] + [relationship.object for relationship in relationships]))

    event_breadth_features = {
        "packet_key": packet_key,
        "workflow_breadth": workflow_breadth,
        "task_breadth": task_breadth,
        "symbol_breadth": symbol_breadth,
        "event_type_breadth": len(event_types),
        "neighborhood_breadth": neighborhood_breadth,
        "telemetry_revision": "event-breadth-v1",
    }

    semantic_score = float((experiment_feature_matrix.dense_cosine if experiment_feature_matrix else None) or (control5.semantic_confidence if control5 else None) or 0.5)
    structural_score = float((experiment_feature_matrix.ast_match if experiment_feature_matrix else None) or (control5.structural_confidence if control5 else None) or 0.5)
    graph_score = float(
        (experiment_feature_matrix.pagerank if experiment_feature_matrix else None)
        or (experiment_feature_matrix.cheirank if experiment_feature_matrix else None)
        or (experiment_feature_matrix.community_affinity if experiment_feature_matrix else None)
        or 0.0
    )
    workflow_score = min(1.0, workflow_breadth / max(1, len(events)))
    breadth_score = min(1.0, len(event_types) / 10.0)

    recommendation_feature_rows: list[dict[str, Any]] = []
    for event in events[:8]:
        recommendation_feature_rows.append(
            {
                "event_id": event["event_id"],
                "candidate_key": event["event_id"],
                "packet_key": packet_key,
                "semantic_score": semantic_score,
                "structural_score": structural_score,
                "graph_score": graph_score,
                "workflow_score": workflow_score,
                "breadth_score": breadth_score,
                "approximation_score": 0.0,
                "utility_bias": 0.0,
                "token_cost": min(1000, len(text)),
                "latency_ms": 0.0,
                "evidence_coverage": min(1.0, len(event["evidence_refs"]) / 3.0),
                "freshness_score": 1.0,
                "feature_revision": experiment_feature_matrix.feature_revision if experiment_feature_matrix else "event-recommendation-v1",
                "graph_revision": experiment_feature_matrix.graph_revision if experiment_feature_matrix else None,
                "event_revision": "event-hypergraph-v1",
            }
        )

    recommendation_judgment: Optional[dict[str, Any]] = None
    if recommendation_feature_rows:
        row = recommendation_feature_rows[0]
        raw_score = (
            ((row["semantic_score"] + row["structural_score"] + row["graph_score"]) / 3.0) * 0.45
            + ((row["workflow_score"] + row["breadth_score"] + row["freshness_score"]) / 3.0) * 0.35
            + row["evidence_coverage"] * 0.1
            - row["approximation_score"] * 0.2
            - min(1.0, (row["token_cost"] / 10000.0) + (row["latency_ms"] / 1000.0) * 0.15)
        )
        score = max(0.0, min(1.0, round(raw_score, 6)))
        action = "skip"
        if score >= 0.82:
            action = "inspect"
        elif score >= 0.7:
            action = "test"
        elif score >= 0.58:
            action = "prefetch"
        elif score >= 0.45:
            action = "graph_expand"
        elif score >= 0.3:
            action = "document"
        recommendation_judgment = {
            "candidate_key": row["candidate_key"],
            "action": action,
            "score": score,
            "reasons": _unique_nonempty(
                [
                    "semantic evidence strong" if row["semantic_score"] >= 0.7 else None,
                    "structural evidence strong" if row["structural_score"] >= 0.7 else None,
                    "graph evidence strong" if row["graph_score"] >= 0.7 else None,
                    "workflow evidence present" if row["workflow_score"] >= 0.5 else None,
                    "evidence coverage sufficient" if row["evidence_coverage"] >= 0.5 else None,
                ]
            ),
            "policy_revision": "recommendation-policy-v1",
            "feature_revision": row["feature_revision"],
            "event_revision": row["event_revision"],
            "exact_oracle_delta": None,
            "oracle_validated": False,
            "generated_at": observed_at,
        }

    return EventHypergraphPayload(
        events=events,
        ontology_event_tuples=ontology_event_tuples,
        event_breadth_features=event_breadth_features,
        recommendation_feature_rows=recommendation_feature_rows,
        recommendation_judgment=recommendation_judgment,
    )


# ---------------------------------------------------------------------------
# Domain-classify pass (openspec/changes/parent-atlas-search-classifier-sidecar)
#
# Inference-only at request time. Training (weak-label bootstrap via the
# canonical sveltekit-frontend classifyDomainTaxonomy(), embedding via
# embeddinggemma, KMeans word-cluster fitting, MultinomialNB + LogisticRegression
# fitting) happens offline in train_domain_classifier.py and is persisted via
# joblib to DOMAIN_CLASSIFIER_CHECKPOINT_PATH. This pass never trains inline —
# it only loads a checkpoint (if one exists) and predicts.
# ---------------------------------------------------------------------------

OLLAMA_URL = os.getenv("OLLAMA_URL", "http://127.0.0.1:11434").rstrip("/")
DOMAIN_CLASSIFIER_EMBED_MODEL = os.getenv("DOMAIN_CLASSIFIER_EMBED_MODEL", "embeddinggemma:latest")
try:
    from atlas_domain_classifier_runtime import cluster_distance_features
except Exception:  # pragma: no cover - mirrors the optional classifier import policy
    cluster_distance_features = None  # type: ignore[assignment]
DOMAIN_CLASSIFIER_CHECKPOINT_PATH = Path(
    os.getenv("DOMAIN_CLASSIFIER_CHECKPOINT_PATH", "/models/domain-classifier/checkpoint.joblib")
)
EG2_ONNX_CLASSIFIER_CHECKPOINT_PATH = Path(
    os.getenv("EG2_ONNX_CLASSIFIER_CHECKPOINT_PATH", "/models/domain-classifier/eg2-onnx-checkpoint.joblib")
)
GEMMA2_ONNX_URL = os.getenv("GEMMA2_ONNX_URL", "http://127.0.0.1:8094").rstrip("/")

_eg2_onnx_checkpoint: Optional[dict[str, Any]] = None
_eg2_onnx_checkpoint_loaded = False
_eg2_onnx_checkpoint_mtime_ns: Optional[int] = None


def _resolve_eg2_model_dir() -> Path:
    env_dir = os.getenv("EG2_ONNX_MODEL_DIR")
    if env_dir and Path(env_dir).is_dir():
        return Path(env_dir)
    ws_dir = Path("/workspace/models/embeddinggemma2/onnx-q8")
    if ws_dir.is_dir():
        return ws_dir
    return Path(__file__).resolve().parents[1] / "models" / "embeddinggemma2" / "onnx-q8"


def _load_eg2_onnx_classifier_checkpoint() -> Optional[dict[str, Any]]:
    global _eg2_onnx_checkpoint, _eg2_onnx_checkpoint_loaded, _eg2_onnx_checkpoint_mtime_ns
    try:
        mtime_ns = EG2_ONNX_CLASSIFIER_CHECKPOINT_PATH.stat().st_mtime_ns
    except OSError:
        mtime_ns = None
    if _eg2_onnx_checkpoint_loaded and mtime_ns == _eg2_onnx_checkpoint_mtime_ns:
        return _eg2_onnx_checkpoint
    _eg2_onnx_checkpoint_loaded = True
    _eg2_onnx_checkpoint_mtime_ns = mtime_ns
    if not (SKLEARN_AVAILABLE and JOBLIB_AVAILABLE) or mtime_ns is None:
        _eg2_onnx_checkpoint = None
        return None
    try:
        loaded = joblib.load(EG2_ONNX_CLASSIFIER_CHECKPOINT_PATH)
    except Exception:
        _eg2_onnx_checkpoint = None
        return None
    if not isinstance(loaded, dict) or "labels" not in loaded:
        _eg2_onnx_checkpoint = None
        return None
    _eg2_onnx_checkpoint = loaded
    return _eg2_onnx_checkpoint

_domain_classifier_checkpoint: Optional[dict[str, Any]] = None
_domain_classifier_checkpoint_loaded = False
_domain_classifier_checkpoint_mtime_ns: Optional[int] = None


def _load_domain_classifier_checkpoint() -> Optional[dict[str, Any]]:
    """Lazy-load the persisted NB/LR/KMeans checkpoint. Returns None if unavailable —
    never raises, matching this file's optional-import-gated degrade pattern."""
    global _domain_classifier_checkpoint, _domain_classifier_checkpoint_loaded, _domain_classifier_checkpoint_mtime_ns
    try:
        checkpoint_mtime_ns = DOMAIN_CLASSIFIER_CHECKPOINT_PATH.stat().st_mtime_ns
    except OSError:
        checkpoint_mtime_ns = None
    if _domain_classifier_checkpoint_loaded and checkpoint_mtime_ns == _domain_classifier_checkpoint_mtime_ns:
        return _domain_classifier_checkpoint
    _domain_classifier_checkpoint_loaded = True
    _domain_classifier_checkpoint_mtime_ns = checkpoint_mtime_ns
    if not (SKLEARN_AVAILABLE and JOBLIB_AVAILABLE):
        return None
    if checkpoint_mtime_ns is None:
        _domain_classifier_checkpoint = None
        return None
    try:
        loaded = joblib.load(DOMAIN_CLASSIFIER_CHECKPOINT_PATH)
    except Exception:
        _domain_classifier_checkpoint = None
        return None
    if not isinstance(loaded, dict) or "labels" not in loaded:
        _domain_classifier_checkpoint = None
        return None
    _domain_classifier_checkpoint = loaded
    return _domain_classifier_checkpoint


try:
    from atlas_graph_runtime.ollama_embed_adapter_v1 import (
        EncoderProfile as _OllamaEncoderProfile,
        LEGACY_EMBEDDINGGEMMA_768 as _LEGACY_EMBEDDINGGEMMA_768,
        OllamaEmbedAdapterV1 as _OllamaEmbedAdapterV1,
    )
except Exception:
    _OllamaEncoderProfile = None  # type: ignore[assignment]
    _LEGACY_EMBEDDINGGEMMA_768 = None  # type: ignore[assignment]
    _OllamaEmbedAdapterV1 = None  # type: ignore[assignment]


def _legacy_classifier_embed_profile() -> Any:
    if _OllamaEncoderProfile is None:
        return None
    if DOMAIN_CLASSIFIER_EMBED_MODEL == _LEGACY_EMBEDDINGGEMMA_768.model:
        return _LEGACY_EMBEDDINGGEMMA_768
    return _OllamaEncoderProfile(
        profile_id="legacy-embeddinggemma-768",
        space_id=f"{DOMAIN_CLASSIFIER_EMBED_MODEL}-768",
        model=DOMAIN_CLASSIFIER_EMBED_MODEL,
        dimensions=768,
        supports_dimensions_param=False,
        apply_task_prefix=False,
        default_truncate=True,
        legacy_max_chars=2000,
    )


def _fetch_ollama_embeddings_batch(
    texts: list[str], *, timeout_seconds: float = 15.0
) -> tuple[list[list[float]], Optional[str]]:
    """Batch /api/embed call using the legacy-embeddinggemma-768 profile for checkpoint.joblib parity.
    Returns (vectors, structured_failure_code)."""
    cleaned = [t.strip() for t in texts if t and t.strip()]
    if not cleaned:
        return [], "EMPTY_INPUT_TEXT"
    if _OllamaEmbedAdapterV1 is not None:
        try:
            adapter = _OllamaEmbedAdapterV1(ollama_url=OLLAMA_URL, timeout_seconds=timeout_seconds)
            profile = _legacy_classifier_embed_profile()
            result = adapter.embed_batch(
                cleaned,
                profile=profile,
                truncate=True,
                require_normalized=False,
            )
            return (result.vectors, None) if result.vectors else ([], "EMBEDDING_EMPTY_RESPONSE")
        except Exception as exc:
            return [], f"EMBEDDING_TRANSPORT_FAILED:{type(exc).__name__}"
    payload = json.dumps({"model": DOMAIN_CLASSIFIER_EMBED_MODEL, "input": [t[:2000] for t in cleaned]}).encode("utf-8")
    request = urllib.request.Request(
        f"{OLLAMA_URL}/api/embed",
        data=payload,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=timeout_seconds) as response:
            body = json.loads(response.read())
    except Exception as exc:
        return [], f"EMBEDDING_TRANSPORT_FAILED:{type(exc).__name__}"
    embeddings = body.get("embeddings")
    valid = [v for v in embeddings if isinstance(v, list) and v] if isinstance(embeddings, list) else []
    return (valid, None) if valid else ([], "EMBEDDING_EMPTY_RESPONSE")


def _fetch_ollama_embedding(text: str, *, timeout_seconds: float = 10.0) -> Optional[list[float]]:
    """Real network call to the canonical /api/embed path (preserving legacy checkpoint space)."""
    vectors, _ = _fetch_ollama_embeddings_batch([text], timeout_seconds=timeout_seconds)
    return vectors[0] if vectors else None


def _chunk_text_for_clustering(text: str, max_chunks: int = 8) -> list[str]:
    """Sentence-level chunking (bounded) for word/phrase-level embedding —
    per design.md D2, avoids both spaCy word vectors (en_core_web_sm has none)
    and a new standalone embedding table by reusing the canonical embed path."""
    sentences = [s.strip() for s in re.split(r"(?<=[.!?])\s+", text) if s.strip()]
    if not sentences:
        stripped = text.strip()
        return [stripped[:500]] if stripped else []
    return sentences[:max_chunks]


def _extract_cluster_features_with_reason(
    text: str, checkpoint: dict[str, Any]
) -> tuple[Optional[dict[str, float]], Optional[str]]:
    """KMeans distance-to-centroid features over embedded text chunks with structured failure codes."""
    kmeans = checkpoint.get("kmeans")
    if kmeans is None:
        return None, "CHECKPOINT_MISSING_KMEANS"
    if np is None:
        return None, "NUMPY_UNAVAILABLE"
    if cluster_distance_features is None:
        return None, "CLUSTER_DISTANCE_IMPORT_FAILED"
    chunks = _chunk_text_for_clustering(text)
    if not chunks:
        return None, "EMPTY_INPUT_TEXT"
    embeddings, embed_err = _fetch_ollama_embeddings_batch(chunks, timeout_seconds=15.0)
    if not embeddings:
        return None, embed_err or "EMBEDDING_EMPTY_RESPONSE"
    try:
        # Preserve the checkpoint's training feature recipe; the count is the
        # successfully embedded rows, not requested chunks that failed embedding.
        return cluster_distance_features(kmeans, np.asarray(embeddings, dtype=np.float32)), None
    except Exception as exc:
        return None, f"CLUSTER_FEATURE_EXTRACTION_FAILED:{type(exc).__name__}"


def _extract_cluster_features(text: str, checkpoint: dict[str, Any]) -> Optional[dict[str, float]]:
    features, _ = _extract_cluster_features_with_reason(text, checkpoint)
    return features


def _extract_eg2_onnx_cluster_features_with_reason(
    text: str, checkpoint: dict[str, Any]
) -> tuple[Optional[dict[str, float]], Optional[str]]:
    kmeans = checkpoint.get("kmeans")
    if kmeans is None:
        return None, "EG2_CHECKPOINT_MISSING_KMEANS"
    if np is None:
        return None, "NUMPY_UNAVAILABLE"
    if cluster_distance_features is None:
        return None, "CLUSTER_DISTANCE_IMPORT_FAILED"
    try:
        from atlas_graph_runtime.eg2_onnx_adapter_v1 import Eg2OnnxClientV1, chunk_text_by_tokens
    except Exception as exc:
        return None, f"EG2_ONNX_ADAPTER_IMPORT_FAILED:{type(exc).__name__}"
    model_dir = _resolve_eg2_model_dir()
    tok_path = model_dir / "tokenizer.json"
    try:
        if tok_path.is_file():
            chunks = chunk_text_by_tokens(text, tokenizer_path=tok_path, max_tokens=256, overlap_tokens=32, max_chunks=8)
        else:
            chunks = _chunk_text_for_clustering(text)
    except Exception:
        chunks = _chunk_text_for_clustering(text)
    if not chunks:
        return None, "EMPTY_INPUT_TEXT"
    try:
        client = Eg2OnnxClientV1(base_url=GEMMA2_ONNX_URL, model_dir=model_dir, timeout_seconds=20.0)
        res = client.embed(chunks, dim=768, task_prompt_name="Classification")
        embeddings = res.vectors
    except Exception as exc:
        return None, f"EG2_ONNX_EMBED_FAILED:{type(exc).__name__}"
    if not embeddings:
        return None, "EG2_ONNX_EMPTY_RESPONSE"
    try:
        return cluster_distance_features(kmeans, np.asarray(embeddings, dtype=np.float32)), None
    except Exception as exc:
        return None, f"EG2_CLUSTER_FEATURE_EXTRACTION_FAILED:{type(exc).__name__}"


def _classify_domain_pass(
    text: str, *, encoder_profile: Optional[str] = None
) -> tuple[str, dict[str, Any], dict[str, Any], list[str]]:
    """Returns (backend, features_map, artifacts, warnings) for the classify AnalysisPassResult.
    Defaults to 'eg2-onnx-q8-mrl-768' (via :8094 ONNX, zero Ollama) when the EG2 ONNX
    checkpoint is present; 'legacy-embeddinggemma-768' remains available explicitly as
    the historical baseline."""
    requested = (encoder_profile or "").strip().lower()
    if requested in {"legacy-embeddinggemma-768", "legacy", "embeddinggemma"}:
        use_eg2 = False
    elif requested in {"eg2-onnx-q8-mrl-768", "eg2-onnx", "embeddinggemma2-onnx"}:
        use_eg2 = True
    else:
        # EG2 is the default representation. Missing EG2 artifacts fail closed below;
        # the legacy Ollama checkpoint is available only through an explicit profile.
        use_eg2 = True
    if use_eg2:
        checkpoint = _load_eg2_onnx_classifier_checkpoint()
        if checkpoint is None:
            return (
                "unavailable",
                {},
                {
                    "failureCode": "EG2_CHECKPOINT_UNAVAILABLE",
                    "encoderProfile": "eg2-onnx-q8-mrl-768",
                },
                ["no EG2 ONNX domain-classifier checkpoint present; run scripts/atlas/train-eg2-onnx-domain-classifier-v1.py"],
            )
        cluster_features, cluster_err = _extract_eg2_onnx_cluster_features_with_reason(text, checkpoint)
        active_profile = "eg2-onnx-q8-mrl-768"
    else:
        checkpoint = _load_domain_classifier_checkpoint()
        if checkpoint is None:
            return (
                "unavailable",
                {},
                {
                    "failureCode": "LEGACY_CHECKPOINT_UNAVAILABLE",
                    "encoderProfile": "legacy-embeddinggemma-768",
                },
                ["no trained domain-classifier checkpoint present; run train_domain_classifier.py"],
            )
        cluster_features, cluster_err = _extract_cluster_features_with_reason(text, checkpoint)
        active_profile = "legacy-embeddinggemma-768"

    if cluster_features is None:
        return (
            "unavailable",
            {},
            {
                "failureCode": cluster_err or "CLUSTER_FEATURE_EXTRACTION_FAILED",
                "encoderProfile": active_profile,
                "embedModel": checkpoint.get("embed_model") or DOMAIN_CLASSIFIER_EMBED_MODEL,
                "model_revision": checkpoint.get("model_revision", "unknown"),
            },
            [f"failed to compute cluster features: {cluster_err or 'UNKNOWN'}"],
        )

    labels = checkpoint.get("labels") or []
    feature_vector = np.array(
        [[
            cluster_features["cluster_mean_distance"],
            cluster_features["cluster_distance_std"],
            cluster_features["cluster_diversity"],
            cluster_features["chunk_count"],
        ]]
    )

    nb_label: Optional[str] = None
    nb_score = 0.0
    nb_probabilities: dict[str, float] = {}
    nb = checkpoint.get("nb")
    if nb is not None:
        try:
            proba = nb.predict_proba(feature_vector)[0]
            idx = int(proba.argmax())
            nb_label, nb_score = labels[idx], float(proba[idx])
            nb_probabilities = {str(class_name): float(score) for class_name, score in zip(nb.classes_, proba)}
        except Exception:
            pass

    lr_label: Optional[str] = None
    lr_score = 0.0
    lr_probabilities: dict[str, float] = {}
    lr = checkpoint.get("lr")
    if lr is not None:
        try:
            proba = lr.predict_proba(feature_vector)[0]
            idx = int(proba.argmax())
            lr_label, lr_score = labels[idx], float(proba[idx])
            lr_probabilities = {str(class_name): float(score) for class_name, score in zip(lr.classes_, proba)}
        except Exception:
            pass

    if lr_label is not None:
        backend = "sklearn-lr"
    elif nb_label is not None:
        backend = "sklearn-nb"
    else:
        backend = "unavailable"

    # These estimators are uncalibrated shadow challengers. Even agreement is only a
    # proposal until reviewed EG2 labels, held-out calibration, and a promotion receipt
    # exist. Keep all predicted labels out of the accepted `label` field.
    consensus_label = nb_label if nb_label is not None and nb_label == lr_label else None
    classification_bin = "UNKNOWN"
    # BEST-FIT-SCORE-SEMANTICS-02 (openspec/changes/parent-atlas-best-fit-score-fabric task 1.4):
    # these are real sklearn predict_proba() domain-class probabilities -- P(domain=label |
    # features) -- not a relevance/fit probability. Renamed to make that prediction task explicit
    # and to stop colliding in name with okf-fit.ts's unrelated hand-specified heuristic scores
    # (which used the exact same naive_bayes_score/logistic_regression_score names for a
    # completely different, non-ML formula). Old keys kept as deprecated compatibility aliases.
    features_map: dict[str, Any] = {
        "naive_bayes_domain_probability": nb_score,
        "logistic_regression_domain_probability": lr_score,
        # Deprecated compatibility aliases -- do not add new readers of these.
        "naive_bayes_score": nb_score,
        "logistic_regression_score": lr_score,
        **cluster_features,
    }
    artifacts: dict[str, Any] = {
        "label": None,
        "accepted_label": None,
        "consensus_label": consensus_label,
        "classification_status": "UNVALIDATED_SHADOW",
        "classification_bin": classification_bin,
        "guess_authority": "SHADOW_ONLY_UNCALIBRATED",
        "naive_bayes_label": nb_label,
        "logistic_regression_label": lr_label,
        "naive_bayes_domain_probabilities": nb_probabilities,
        "logistic_regression_domain_probabilities": lr_probabilities,
        "model_revision": checkpoint.get("model_revision", "unknown"),
        "encoderProfile": active_profile,
        "embedModel": checkpoint.get("embed_model") or DOMAIN_CLASSIFIER_EMBED_MODEL,
        "checkpointBaselineOnly": active_profile == "legacy-embeddinggemma-768",
    }
    warnings = (
        ["heads agree, but no reviewed calibration/promotion receipt exists; accepted label remains UNKNOWN"]
        if consensus_label
        else ["classifier heads did not agree; accepted label remains UNKNOWN"]
    )
    return backend, features_map, artifacts, warnings


def _build_pass_results(
    req: AnalyzeRequest,
    text: str,
    entities: list[Entity],
    relationships: list[Relationship],
    concepts: list[str],
    chunks: list[Chunk],
    features: list[Feature],
    grounded_extraction_used: bool = False,
    grounded_extraction_failure: Optional[str] = None,
) -> tuple[list[AnalysisPassResult], list[AstUnit], list[SemanticCodeCard], list[HMMObservation], Optional[Control5], Optional[ExperimentFeatureMatrix]]:
    requested = req.passes or []
    if not requested and not req.grounded_extraction_required:
        return [], [], [], [], None, None

    # Pass results are revision-qualified evidence. Do not substitute a UI
    # document label or sentinel when source authority was not supplied.
    if (
        not req.source_ref
        or not req.source_revision
        or req.source_revision.strip().lower() in {"unknown", "workspace:0"}
    ):
        return [], [], [], [], None, None

    source_ref = req.source_ref
    source_revision = req.source_revision
    now = datetime.now(timezone.utc).replace(tzinfo=None).isoformat() + "Z"
    ast_units = _build_ast_units(req, text, chunks, req.language or "unknown") if "structural" in requested else []
    semantic_cards = _build_semantic_cards(req, text, ast_units, entities, features) if "semantic" in requested else []
    observations = _build_hmm_observations(req, text, entities, relationships, chunks, semantic_cards) if "sequence" in requested else []

    pass_results: list[AnalysisPassResult] = []

    def add_pass(
        family: str,
        pass_name: str,
        backend: str,
        backend_version: str,
        device: str,
        features_map: dict[str, Any],
        artifacts: dict[str, Any],
        status: str = "succeeded",
        warnings: Optional[list[str]] = None,
    ) -> None:
        input_hash = _digest_parts(req.text, family, pass_name, req.source_ref, req.packet_key, req.model_id)
        output_hash = _digest_parts(features_map, artifacts, warnings, status)
        pass_results.append(
            AnalysisPassResult(
                request_id=req.document_id or req.packet_key or _digest_parts(req.text)[:16],
                packet_key=req.packet_key,
                source_ref=source_ref,
                source_revision=source_revision,
                workspace_revision=req.workspace_revision,
                family=family,  # type: ignore[arg-type]
                pass_name=pass_name,
                pass_revision=f"{pass_name}-v1",
                backend=backend,
                backend_version=backend_version,
                device=device,  # type: ignore[arg-type]
                input_hash=input_hash,
                output_hash=output_hash,
                started_at=now,
                completed_at=now,
                status=status,  # type: ignore[arg-type]
                features=features_map,
                artifacts=artifacts,
                evidence=[],
                warnings=warnings or [],
            )
        )

    if "structural" in requested:
        add_pass(
            "structural",
            "treesitter_chunk",
            TREESITTER_CHUNKER_MODULE_NAME or ("tree-sitter" if TREE_SITTER_AVAILABLE else "regex"),
            _package_version("treesitter-chunker", "tree-sitter-chunker", "chunker", "tree-sitter") or "unknown",
            "cpu",
            {
                "ast_units": len(ast_units),
            },
            {"ast_units": [unit.model_dump(exclude={"packet_key"}) for unit in ast_units]},
        )

    if "lexical" in requested:
        add_pass(
            "lexical",
            "lexical_terms",
            "regex",
            "v1",
            "cpu",
            {"concept_count": len(concepts)},
            {"concepts": concepts[:50]},
        )

    if "linguistic" in requested:
        linguistic_text = _linguistic_input(text, code_mode=_is_code(req.source_type, text))
        linguistic_entities = _spacy_entities(linguistic_text)
        linguistic_pos = _spacy_pos_tags(linguistic_text)
        add_pass(
            "linguistic",
            "spacy_entities",
            "spacy" if SPACY_AVAILABLE else "regex",
            _package_version("spacy") or "unknown",
            "cpu",
            {"entity_count": len(linguistic_entities)},
            {
                "entities": [entity.model_dump() for entity in linguistic_entities],
                "pos": linguistic_pos.model_dump(),
                "input_scope": "comments_docstrings_strings_query_text" if _is_code(req.source_type, text) else "full_text",
                "input_hash": hashlib.sha256(linguistic_text.encode("utf-8")).hexdigest(),
                "coordinate_source": {
                    "source_ref": source_ref,
                    "source_revision": source_revision,
                    "offset_basis": linguistic_pos.coordinate_basis,
                    "source_byte_length": len(text.encode("utf-8")),
                    "masked_input_byte_length": len(linguistic_text.encode("utf-8")),
                },
            },
        )

    if "semantic" in requested:
        add_pass(
            "semantic",
            "semantic_card",
            "semantic-card-builder",
            "semantic-card-v1",
            "cpu",
            {},
            {
                "semantic_cards": [card.model_dump() for card in semantic_cards],
                "embedding_status": "NOT_RUN",
            },
            warnings=["SEMANTIC_768_EMBEDDING_NOT_RUN"],
        )

    if "sequence" in requested:
        add_pass(
            "sequence",
            "hmm_observations",
            "observation-builder",
            HMM_OBSERVATION_VOCABULARY_REVISION_V1,
            "cpu",
            {
                "observation_count": float(len(observations)),
            },
            {
                "vocabulary_revision": HMM_OBSERVATION_VOCABULARY_REVISION_V1,
                "inference_status": "NOT_RUN",
                "observations": [obs.model_dump() for obs in observations],
            },
        )

    if "rerank" in requested:
        add_pass(
            "rerank",
            "minilm_cross_encoder",
            "sentence-transformers",
            "ms-marco-MiniLM-L6-v2",
            "cpu",
            {},
            {"todo": "reranker backend stays in the canonical TS contract for this slice"},
            status="skipped",
            warnings=["reranker backend not invoked in default NLP pass compiler"],
        )

    if req.grounded_extraction_required:
        grounded_status = "succeeded" if grounded_extraction_used else "skipped"
        add_pass(
            "grounded",
            "langextract",
            "langextract" if LANGEXTRACT_AVAILABLE else "unavailable",
            _package_version("langextract") or "unknown",
            "external",
            {},
            {"grounded_only": grounded_extraction_used},
            status=grounded_status,
            warnings=(
                []
                if grounded_extraction_used
                else [grounded_extraction_failure or "Grounded extraction did not produce an eligible result"]
            ),
        )

    if "classify" in requested:
        classify_backend, classify_features, classify_artifacts, classify_warnings = _classify_domain_pass(text)
        add_pass(
            "classify",
            "domain_classifier",
            classify_backend,
            str(classify_artifacts.get("model_revision", "unknown")),
            "cpu",
            classify_features,
            classify_artifacts,
            status="succeeded" if classify_backend != "unavailable" else "skipped",
            warnings=classify_warnings,
        )

    # Matrix/control summaries have one implementation in the shared TS
    # compiler. Python returns producer pass evidence only.
    return pass_results, ast_units, semantic_cards, observations, None, None


def _torch_summary(text: str) -> dict[str, Any]:
    if not TORCH_AVAILABLE:
        return {}
    try:
        lines = text.count("\n") + 1
        words = len(re.findall(r"\b\w+\b", text))
        tensor = torch.tensor([len(text), lines, words], dtype=torch.float32)  # type: ignore[operator]
        norm = float(torch.linalg.vector_norm(tensor).item())  # type: ignore[attr-defined]
        return {
            "tensor_stats": tensor.tolist(),
            "tensor_norm": norm,
        }
    except Exception:
        return {}


def _build_document_id(req: AnalyzeRequest) -> str:
    if req.document_id:
        return req.document_id
    if req.packet_key:
        return req.packet_key
    digest = hashlib.sha256(req.text[:512].encode("utf-8")).hexdigest()[:16]
    return f"doc-{digest}"


def _analyze(req: AnalyzeRequest) -> AnalyzeResponse:
    started = time.perf_counter()
    text = _safe_text(req.text, req.max_chars)
    document_id = _build_document_id(req)
    code_mode = _is_code(req.source_type, text)
    language = (req.language or ("typescript" if code_mode else "english")).lower()

    entities: list[Entity] = []
    relationships: list[Relationship] = []
    chunks: list[Chunk] = []
    features: list[Feature] = []
    warnings: list[str] = []

    # Default path: cheap local NLP only. LangExtract is opt-in grounded evidence.
    entities.extend(_spacy_entities(text))
    if not entities:
        entities.extend(_regex_entities(text))

    if code_mode:
        ts_chunks = _code_chunks_tree_sitter(text, language)
        warnings.extend(_parser_degradations(language))
        if not ts_chunks:
            ts_chunks = _code_chunks_regex(text, language)
            if ts_chunks:
                warnings.append("regex_fallback: tree-sitter returned no chunks; chunks are regex-derived")
        chunks.extend(ts_chunks)
        features.extend(_code_features_ast_grep(text, language))
        relationships.extend(_code_relationships(text))
        if not entities:
            entities.extend(_regex_entities(text))
    else:
        chunks.extend(
            Chunk(
                kind="paragraph",
                text=paragraph.strip()[:10_000],
                start=text.find(paragraph),
                end=text.find(paragraph) + len(paragraph),
            )
            for paragraph in re.split(r"\n\s*\n", text)
            if paragraph.strip()
        )

    if not features:
        features.extend(
            Feature(
                kind="spacy_entity",
                name=entity.text,
                description=f"{entity.label} entity",
                source="spacy",
                confidence=entity.confidence,
                rawText=entity.text,
            )
            for entity in entities[:50]
        )

    concepts = _code_concepts(text, entities, chunks) if code_mode else [entity.text for entity in entities[:50]]
    grounded_extractions: list[dict[str, Any]] = []
    grounded_span_diagnostics: list[dict[str, Any]] = []
    source_binding_status, source_binding_reason = (
        _grounded_source_binding_status(req, text)
        if req.grounded_extraction_required
        else ("NOT_REQUESTED", "")
    )
    grounded_execution_receipt: dict[str, Any] = {
        "requested": bool(req.grounded_extraction_required),
        "inputChecksum": hashlib.sha256(text.encode("utf-8")).hexdigest(),
        "inputByteLength": len(text.encode("utf-8")),
        "requestBinding": {
            "sourceRef": req.source_ref,
            "sourceRevision": req.source_revision,
            "workspaceRevision": req.workspace_revision,
            "packetKey": req.packet_key,
            "status": source_binding_status,
            "reason": source_binding_reason or None,
        },
        "executorAttempted": False,
        "executorCompleted": False,
        "resultCount": 0,
        "state": "NOT_ATTEMPTED",
    }
    grounded_used = False
    if req.grounded_extraction_required:
        if source_binding_status == "SOURCE_BYTES_BOUND":
            grounded_extractions = _grounded_extractions(
                text,
                req.model_id,
                extraction_mode=req.extraction_mode,
                span_diagnostics=grounded_span_diagnostics,
                execution_receipt=grounded_execution_receipt,
            )
            grounded_used = bool(grounded_extractions)
        else:
            grounded_execution_receipt["state"] = "UNAVAILABLE_SOURCE_BINDING"
            grounded_execution_receipt["failureClass"] = source_binding_reason
    pass_results, ast_units, semantic_cards, hmm_observations, control5, experiment_feature_matrix = _build_pass_results(
        req,
        text,
        entities,
        relationships,
        concepts,
        chunks,
        features,
        grounded_extraction_used=grounded_used,
        grounded_extraction_failure=(
            grounded_execution_receipt.get("failureClass")
            or grounded_execution_receipt.get("state")
            if req.grounded_extraction_required and not grounded_used
            else None
        ),
    )
    event_hypergraph = _build_event_hypergraph(
        req,
        text,
        entities,
        relationships,
        chunks,
        ast_units,
        semantic_cards,
        hmm_observations,
        pass_results,
        control5,
        experiment_feature_matrix,
    )
    metadata: dict[str, Any] = {
        "provider_revision": _provider_revision(),
        "source_ref": req.source_ref,
        "packet_key": req.packet_key,
        "model_id": req.model_id,
        "text_sha256": hashlib.sha256(text.encode("utf-8")).hexdigest(),
        "is_code": code_mode,
        "language": language,
        "grounded_execution": grounded_execution_receipt,
        **_torch_summary(text),
    }
    if ast_units:
        metadata["ast_unit_count"] = len(ast_units)
    if semantic_cards:
        metadata["semantic_card_count"] = len(semantic_cards)
    if hmm_observations:
        metadata["hmm_observation_count"] = len(hmm_observations)
    if req.grounded_extraction_required:
        metadata["grounded_extraction_required"] = True
        metadata["grounded_extraction_used"] = grounded_used
        metadata["grounded_span_diagnostics"] = grounded_span_diagnostics
        metadata["grounded_generation_controls"] = {
            "temperature": float(os.getenv("LANGEXTRACT_TEMPERATURE", "0")),
            "top_p": float(os.getenv("LANGEXTRACT_TOP_P", "1")),
            "seed": int(os.getenv("LANGEXTRACT_SEED", "1729")),
            "reasoning": False,
            "chat_template_kwargs": {"enable_thinking": False},
            "provider_transport_shim": "llama-chat-template-v1" if _grounded_provider_patched else None,
        }
        metadata["grounded_extractions"] = grounded_extractions
        grounded_error = getattr(sys.modules.get("miniforge_nlp_sidecar"), "_grounded_extraction_error", None)
        if grounded_error:
            metadata["grounded_extraction_error"] = str(grounded_error)[:320]

    entity_graph_metrics = _compute_entity_graph_metrics(relationships[:100])

    classification_proposal: Optional[dict[str, Any]] = None
    if CLASSIFICATION_HELPER_AVAILABLE and req.source_ref and req.source_revision:
        try:
            classification_proposal = classify_request(  # type: ignore[misc]
                ClassificationRequestV1(
                    text=text,
                    sourceRef=req.source_ref,
                    sourceRevision=req.source_revision,
                    workspaceRevision=req.workspace_revision,
                    packetKey=req.packet_key,
                    sourceNamespace=req.source_namespace,
                    treeNodeId=req.tree_node_id,
                    language=language,
                    title=req.document_id or "",
                    modelCheckpoint=os.getenv("DOMAIN_CLASSIFIER_CHECKPOINT_PATH"),
                )
            )
        except Exception as exc:
            # The proposal lane is advisory. A malformed or unqualified source
            # must not make the structural/linguistic analysis appear canonical.
            metadata["classification_proposal_error"] = f"{type(exc).__name__}:{str(exc)[:180]}"

    if warnings:
        metadata["warnings"] = warnings
    return AnalyzeResponse(
        document_id=document_id,
        provider_revision=_provider_revision(),
        source_type=req.source_type,
        extraction_mode=req.extraction_mode,
        entities=entities[:200],
        relationships=relationships[:100],
        concepts=concepts[:100],
        chunks=chunks[:100],
        features=features[:100],
        metadata=metadata,
        capabilities=_capabilities(),
        pass_results=pass_results,
        control5=control5,
        experiment_feature_matrix=experiment_feature_matrix,
        event_hypergraph=event_hypergraph,
        entity_graph_metrics=entity_graph_metrics,
        classification_proposal=classification_proposal,
        processing_time_ms=int((time.perf_counter() - started) * 1000),
    )


def _extract(req: AnalyzeRequest) -> ExtractResponse:
    analysis = _analyze(req)
    structure = {
        "chunks": [chunk.model_dump() for chunk in analysis.chunks],
        "features": [feature.model_dump() for feature in analysis.features],
        "relationships": [relationship.model_dump() for relationship in analysis.relationships],
        "concepts": analysis.concepts,
        "capabilities": analysis.capabilities,
    }
    return ExtractResponse(
        document_id=analysis.document_id,
        structure=structure,
        entities=analysis.entities,
        metadata=analysis.metadata,
        processing_time=analysis.processing_time_ms / 1000.0,
    )


def _offset_line_column(source: str, offset: int) -> tuple[int, int]:
    raw = source.encode("utf-8")
    bounded = max(0, min(int(offset), len(raw)))
    prefix = raw[:bounded].decode("utf-8", errors="ignore")
    line = prefix.count("\n") + 1
    column = len(prefix.rsplit("\n", 1)[-1])
    return line, column


def _structural_kind(node_type: str) -> str:
    lowered = node_type.lower()
    for marker, kind in (
        ("function", "function"),
        ("method", "method"),
        ("class", "class"),
        ("interface", "interface"),
        ("import", "import"),
        ("export", "export"),
        ("type", "type"),
    ):
        if marker in lowered:
            return kind
    return "fragment"


def _symbol_graph_evidence(source: str, language: str, file_path: str) -> tuple[list[AstEvidenceEdge], list[str]]:
    """Return only relationships actually emitted by chunker.symbol_graph.

    The graph is evidence-only: unresolved targets remain unresolved and never
    become synthetic Atlas symbols.
    """
    module = TREESITTER_CHUNKER_MODULE
    extractor = getattr(getattr(module, "symbol_graph", None), "extract_symbol_graph", None)
    if not callable(extractor):
        return [], ["treesitter-chunker symbol_graph API unavailable; edge evidence omitted"]

    suffix = _suffix_for_language(language)
    temp_path: Optional[str] = None
    try:
        with tempfile.NamedTemporaryFile(mode="w", suffix=suffix, encoding="utf-8", delete=False) as handle:
            handle.write(source)
            temp_path = handle.name
        graph = extractor(temp_path, language="typescript" if language.lower() in {"typescript", "tsx", "typescriptreact"} else language)
    except Exception as exc:
        return [], [f"treesitter-chunker symbol graph extraction failed: {exc}"]
    finally:
        if temp_path:
            try:
                Path(temp_path).unlink(missing_ok=True)
            except OSError:
                pass

    edges: list[AstEvidenceEdge] = []
    module_name = re.sub(r"[^A-Za-z0-9_$]+", "_", Path(file_path).stem).strip("_") or "module"
    for relationship in graph.get("relationships", []) if isinstance(graph, dict) else []:
        relation_type = str(relationship.get("type", "")).lower()
        edge_type = {"calls": "CALLS", "dependencies": "REFERENCES", "imports": "IMPORTS", "exports": "EXPORTS"}.get(relation_type)
        if edge_type is None:
            continue
        line = max(1, int(relationship.get("line", 1)))
        raw_from = str(relationship.get("from", ""))
        raw_from_name = raw_from.rsplit(":", 1)[-1] if ":" in raw_from else raw_from
        from_key = f"{module_name}:{raw_from_name}" if raw_from_name else module_name
        reference = str(relationship.get("reference", relationship.get("to", "")))
        resolved = bool(relationship.get("is_internal")) and str(relationship.get("resolution", "")).lower() == "resolved"
        edges.append(AstEvidenceEdge(
            from_evidence_key=from_key,
            to_evidence_key=reference or str(relationship.get("to", "")),
            type=edge_type,
            evidence_start_line=line,
            evidence_start_column=0,
            evidence_end_line=line,
            evidence_end_column=0,
            resolved=resolved,
            resolution=str(relationship.get("resolution")) if relationship.get("resolution") else None,
        ))
    return edges, []


_AST_LANGUAGE_EXTENSIONS: dict[str, str] = {
    ".ts": "typescript", ".tsx": "tsx", ".mts": "typescript", ".cts": "typescript",
    ".js": "javascript", ".jsx": "javascript", ".mjs": "javascript", ".cjs": "javascript",
    ".py": "python", ".pyi": "python", ".rs": "rust", ".go": "go", ".java": "java",
    ".svelte": "svelte",
    ".sql": "sql",
    ".ps1": "powershell", ".psm1": "powershell", ".psd1": "powershell",
    ".proto": "proto",
    ".sh": "bash", ".bash": "bash",
    ".yaml": "yaml", ".yml": "yaml",
    ".cmake": "cmake",
    ".lua": "lua",
    ".comp": "glsl", ".glsl": "glsl",
    ".c": "c",
    ".cc": "cpp", ".cpp": "cpp", ".cxx": "cpp", ".hh": "cpp", ".hpp": "cpp", ".cu": "cpp",
    ".toml": "toml",
}


def _resolve_ast_language(language: str, file_path: str) -> tuple[str, Optional[str]]:
    requested = language.strip().lower()
    suffix = Path(file_path).suffix.lower()
    supported = set(_AST_LANGUAGE_EXTENSIONS.values())
    if requested not in supported and requested not in {"typescriptreact", "javascriptreact"}:
        return requested, f"UnsupportedLanguageError: unsupported language '{language}' for '{file_path}'"
    extension_language = _AST_LANGUAGE_EXTENSIONS.get(suffix)
    ambiguous_c_header = suffix == ".h" and requested in {"c", "cpp"}
    if extension_language and requested not in {extension_language, "typescriptreact", "javascriptreact"}:
        return requested, f"UnsupportedLanguageError: extension '{suffix}' does not match language '{language}'"
    if suffix and suffix not in _AST_LANGUAGE_EXTENSIONS and not ambiguous_c_header:
        return requested, f"UnsupportedLanguageError: unsupported file extension '{suffix}'"
    return requested, None


def _svelte_handler_edges(source: str, file_key: str, chunks: list[AstEvidenceChunk]) -> list[AstEvidenceEdge]:
    """Edges from markup event handlers to script chunks of the same file.

    A bare name (`onclick={fn}`, `{onclick}`) is REFERENCES. A direct call inside an inline
    expression (`() => fn()`) is CALLS. Member calls, arrow parameters and names with no matching
    script chunk (for example a prop) get no edge.
    """
    if _SVELTE_GRAMMAR_LANGUAGE is None:
        return []
    targets = {c.name: c.upstream_chunk_id for c in chunks if c.name}
    data = source.encode("utf-8")
    edges: list[AstEvidenceEdge] = []
    tree, swapped = _parse_svelte_tolerant(data)
    stack = [tree.root_node]
    while stack:
        node = stack.pop()
        stack.extend(reversed(node.children))
        if node.type != "attribute":
            continue
        parts = {child.type: child for child in node.named_children}
        name_node, value = parts.get("attribute_name"), parts.get("expression")
        if name_node is None:
            continue
        if value is None:  # shorthand {onfocus}
            value = name_node
        elif not data[name_node.start_byte:name_node.end_byte].startswith(b"on"):
            continue
        raw = next((c for c in value.named_children if c.type == "svelte_raw_text"), None)
        if raw is None:
            continue
        name = data[raw.start_byte:raw.end_byte].decode("utf-8", "replace").strip()
        if value is name_node and not name.startswith("on"):
            continue
        if name in targets:
            found = [(name, "REFERENCES", raw.start_byte, raw.end_byte)]
        else:
            found = [
                (callee, "CALLS", raw.start_byte + start, raw.start_byte + end)
                for callee, start, end in _direct_calls(data[raw.start_byte:raw.end_byte])
                if callee in targets
            ]
        for target, edge_type, start, end in found:
            line, column = _offset_line_column(source, start)
            end_line, end_column = _offset_line_column(source, end)
            edges.append(AstEvidenceEdge(
                from_evidence_key=file_key, to_evidence_key=targets[target], type=edge_type,
                evidence_start_line=line, evidence_start_column=column,
                evidence_end_line=end_line, evidence_end_column=end_column,
                resolved=True, resolution="template_handler_retry" if swapped else "template_handler",
                occurrence_byte_spans=[[start, end]],
            ))
    return edges


def _direct_calls(expression: bytes) -> list[tuple[str, int, int]]:
    """(callee, start, end) for `name(...)` calls in a handler expression, skipping parameter names."""
    calls: list[tuple[str, int, int]] = []
    parameters: set[str] = set()
    stack = [_get_parser_for_language("typescript").parse(expression).root_node]
    while stack:
        node = stack.pop()
        stack.extend(reversed(node.children))
        if node.type in {"required_parameter", "optional_parameter"}:
            pattern = node.child_by_field_name("pattern")
            if pattern is not None:
                parameters.add(expression[pattern.start_byte:pattern.end_byte].decode("utf-8", "replace"))
        elif node.type == "arrow_function" and node.child_by_field_name("parameter") is not None:
            single = node.child_by_field_name("parameter")
            parameters.add(expression[single.start_byte:single.end_byte].decode("utf-8", "replace"))
        elif node.type == "call_expression":
            function = node.child_by_field_name("function")
            if function is not None and function.type == "identifier":
                name = expression[function.start_byte:function.end_byte].decode("utf-8", "replace")
                calls.append((name, function.start_byte, function.end_byte))
    return [call for call in calls if call[0] not in parameters]


def _exported_names(source: str, language: str) -> set[str] | None:
    """Names that TS, JS or Svelte source really exports. None for other languages.

    treesitter-chunker lists top-level names as exports with or without `export`, so its list is
    only trusted where this agrees.
    """
    lang = (language or "").strip().lower()
    if lang == "svelte":
        view = _svelte_script_view(source)
        if view is None:
            return set()
        source, lang = view
    if lang not in {"typescript", "ts", "tsx", "javascript", "js", "jsx", "mjs", "cjs"}:
        return None
    data = source.encode("utf-8")
    grammar = "tsx" if lang in {"tsx", "jsx"} else "typescript"
    names: set[str] = set()

    def add(node: Any) -> None:
        """A declared name, or every name bound by a destructuring pattern."""
        if node is None:
            return
        if node.type in {"identifier", "type_identifier", "shorthand_property_identifier_pattern"}:
            names.add(data[node.start_byte:node.end_byte].decode("utf-8", "replace"))
        elif node.type == "pair_pattern":
            add(node.child_by_field_name("value"))
        elif node.type in {"assignment_pattern", "object_assignment_pattern"}:
            add(node.child_by_field_name("left"))
        else:
            for child in node.named_children:
                add(child)

    stack = [_get_parser_for_language(grammar).parse(data).root_node]
    while stack:
        node = stack.pop()
        stack.extend(node.children)
        if node.type != "export_statement":
            continue
        add(node.child_by_field_name("value"))  # export default name
        declaration = node.child_by_field_name("declaration")
        if declaration is not None:
            add(declaration.child_by_field_name("name"))
            for child in declaration.named_children:
                if child.type == "variable_declarator":
                    add(child.child_by_field_name("name"))
        for clause in (c for c in node.named_children if c.type == "export_clause"):
            for specifier in clause.named_children:
                add(specifier.child_by_field_name("name"))
                add(specifier.child_by_field_name("alias"))
    return names


def _ast_evidence(req: AstChunkRequest) -> AstEvidenceResponse:
    diagnostics: list[str] = []
    language, language_error = _resolve_ast_language(req.language, req.file_path)
    if language_error:
        return AstEvidenceResponse(
            schema="atlas.ast.evidence.v1",
            engine="treesitter-chunker",
            engine_version=_package_version("treesitter-chunker", "treesitter_chunker", "tree_sitter_chunker", "chunker") or "unknown",
            language=language,
            file_path=req.file_path,
            sourceRef=req.source_ref,
            source_revision=req.source_revision,
            workspaceRevision=req.workspace_revision,
            chunks=[],
            edges=[],
            diagnostics=[language_error],
            error_tag="UnsupportedLanguageError",
            syntax_status="RECOVERED_WITH_ERRORS",
            scan_completeness="INCOMPLETE",
            scan_failure="UNSUPPORTED_LANGUAGE",
        )
    if not TREESITTER_CHUNKER_AVAILABLE:
        diagnostics.append("treesitter-chunker is unavailable; no replacement evidence was produced")
        return AstEvidenceResponse(
            schema="atlas.ast.evidence.v1",
            engine="unavailable",
            engine_version="unknown",
            language=req.language,
            file_path=req.file_path,
            sourceRef=req.source_ref,
            source_revision=req.source_revision,
            workspaceRevision=req.workspace_revision,
            chunks=[],
            edges=[],
            diagnostics=diagnostics,
            error_tag="ChunkingError",
            syntax_status="RECOVERED_WITH_ERRORS",
            scan_completeness="INCOMPLETE",
            scan_failure="PARSER_UNAVAILABLE",
        )

    scan_completeness: Literal["COMPLETE", "INCOMPLETE"] = "COMPLETE"
    scan_failure: Optional[str] = None
    try:
        chunks = _code_chunks_tree_sitter(req.source, language)
        script_view = _svelte_script_view(req.source) if language == "svelte" else None
        if script_view:
            # Masked view keeps every byte offset, so these spans index the original .svelte file.
            known = {(chunk.start, chunk.end) for chunk in chunks}
            chunks = chunks + [
                chunk for chunk in _code_chunks_tree_sitter(*script_view)
                if (chunk.start, chunk.end) not in known
            ]
    except Exception as exc:
        diagnostics.append(f"ChunkingError: treesitter-chunker extraction failed: {exc}")
        chunks = []
        scan_completeness = "INCOMPLETE"
        scan_failure = "CHUNK_EXTRACTION_FAILED"

    diagnostics.extend(_parser_degradations(language))
    diagnostics.extend(_syntax_diagnostics(req.source, language))

    engine_version = _package_version("treesitter-chunker", "treesitter_chunker", "tree_sitter_chunker", "chunker") or "unknown"
    evidence_chunks: list[AstEvidenceChunk] = []
    for chunk in chunks:
        start = max(0, int(chunk.start))
        end = max(start, int(chunk.end))
        start_line, start_column = _offset_line_column(req.source, start)
        end_line, end_column = _offset_line_column(req.source, end)
        node_type = str(chunk.kind or "fragment")
        name = str(chunk.symbol) if chunk.symbol else None
        upstream_id = _digest_parts(req.file_path, req.source_revision, node_type, name or "", start, end)
        evidence_chunks.append(
            AstEvidenceChunk(
                upstream_chunk_id=upstream_id,
                node_type=node_type,
                kind=_structural_kind(node_type),
                name=name,
                start_byte=start,
                end_byte=end,
                start_line=start_line,
                start_column=start_column,
                end_line=end_line,
                end_column=end_column,
            )
        )

    if not evidence_chunks:
        diagnostics.append("treesitter-chunker returned no structural chunks")

    edges: list[AstEvidenceEdge] = []
    normalized_file_path = req.file_path.replace(chr(92), '/')
    file_key = f"file:{normalized_file_path}"
    seen_edges: set[tuple[str, str, str, int]] = set()
    exported = _exported_names(req.source, language)
    for evidence_chunk, chunk in zip(evidence_chunks, chunks):
        metadata = chunk.metadata or {}
        symbol_key = evidence_chunk.upstream_chunk_id or file_key
        reference_names = [
            str(name)
            for field_name in ("calls", "dependencies", "imports", "exports")
            for name in metadata.get(field_name, [])
        ]
        occurrence_positions_by_name = find_occurrence_positions(
            _slice_utf8_bytes(req.source, evidence_chunk.start_byte, evidence_chunk.end_byte),
            chunk.language or language,
            list(dict.fromkeys(reference_names)),
        ) if reference_names else {}

        def absolute_occurrence_positions(name: str) -> list[list[int]]:
            return [
                list(occurrence_to_absolute_byte_position(
                    req.source,
                    evidence_chunk.start_byte,
                    row,
                    column,
                ))
                for row, column in occurrence_positions_by_name.get(name, [])
            ]

        if evidence_chunk.kind not in {"import", "export"} and evidence_chunk.name:
            candidate = (file_key, symbol_key, "DEFINES", evidence_chunk.start_line)
            if candidate not in seen_edges:
                seen_edges.add(candidate)
                edges.append(AstEvidenceEdge(
                    from_evidence_key=file_key,
                    to_evidence_key=symbol_key,
                    type="DEFINES",
                    evidence_start_line=evidence_chunk.start_line,
                    evidence_start_column=evidence_chunk.start_column,
                    evidence_end_line=evidence_chunk.end_line,
                    evidence_end_column=evidence_chunk.end_column,
                    resolved=True,
                    resolution="local_chunk",
                ))

        for import_value in metadata.get("imports", []):
            candidate = (file_key, str(import_value), "IMPORTS", evidence_chunk.start_line)
            if candidate not in seen_edges:
                seen_edges.add(candidate)
                edges.append(AstEvidenceEdge(
                    from_evidence_key=file_key,
                    to_evidence_key=str(import_value),
                    type="IMPORTS",
                    evidence_start_line=evidence_chunk.start_line,
                    evidence_start_column=evidence_chunk.start_column,
                    evidence_end_line=evidence_chunk.end_line,
                    evidence_end_column=evidence_chunk.end_column,
                    resolved=False,
                    resolution="syntax_only",
                    occurrence_positions=absolute_occurrence_positions(str(import_value)),
                ))

        for export_value in metadata.get("exports", []):
            if exported is not None and str(export_value) not in exported:
                continue
            candidate = (file_key, str(export_value), "EXPORTS", evidence_chunk.start_line)
            if candidate not in seen_edges:
                seen_edges.add(candidate)
                edges.append(AstEvidenceEdge(
                    from_evidence_key=file_key,
                    to_evidence_key=str(export_value),
                    type="EXPORTS",
                    evidence_start_line=evidence_chunk.start_line,
                    evidence_start_column=evidence_chunk.start_column,
                    evidence_end_line=evidence_chunk.end_line,
                    evidence_end_column=evidence_chunk.end_column,
                    resolved=False,
                    resolution="syntax_only",
                    occurrence_positions=absolute_occurrence_positions(str(export_value)),
                ))

        for call in metadata.get("calls", []):
            call_name = str(call)
            candidate = (symbol_key, call_name, "CALLS", evidence_chunk.start_line)
            if candidate not in seen_edges:
                seen_edges.add(candidate)
                edges.append(AstEvidenceEdge(
                    from_evidence_key=symbol_key,
                    to_evidence_key=call_name,
                    type="CALLS",
                    evidence_start_line=evidence_chunk.start_line,
                    evidence_start_column=evidence_chunk.start_column,
                    evidence_end_line=evidence_chunk.end_line,
                    evidence_end_column=evidence_chunk.end_column,
                    resolved=False,
                    resolution="unresolved_target",
                    occurrence_positions=absolute_occurrence_positions(call_name),
                ))

        for dependency in metadata.get("dependencies", []):
            dependency_name = str(dependency)
            candidate = (symbol_key, dependency_name, "REFERENCES", evidence_chunk.start_line)
            if candidate not in seen_edges:
                seen_edges.add(candidate)
                edges.append(AstEvidenceEdge(
                    from_evidence_key=symbol_key,
                    to_evidence_key=dependency_name,
                    type="REFERENCES",
                    evidence_start_line=evidence_chunk.start_line,
                    evidence_start_column=evidence_chunk.start_column,
                    evidence_end_line=evidence_chunk.end_line,
                    evidence_end_column=evidence_chunk.end_column,
                    resolved=False,
                    resolution="unresolved_target",
                    occurrence_positions=absolute_occurrence_positions(dependency_name),
                ))

    if not edges:
        fallback_edges, edge_diagnostics = _symbol_graph_evidence(req.source, language, req.file_path)
        edges.extend(fallback_edges)
        diagnostics.extend(edge_diagnostics)

    fatal_diagnostics = _fatal_structural_diagnostics(diagnostics)
    if language == "svelte":
        edges.extend(_svelte_handler_edges(req.source, file_key, evidence_chunks))

    return AstEvidenceResponse(
        schema="atlas.ast.evidence.v1",
        engine="treesitter-chunker",
        engine_version=engine_version,
        language=language,
        file_path=req.file_path,
        sourceRef=req.source_ref,
        source_revision=req.source_revision,
        workspaceRevision=req.workspace_revision,
        chunks=evidence_chunks,
        edges=edges,
        diagnostics=diagnostics,
        error_tag="ChunkingError" if fatal_diagnostics else None,
        syntax_status="RECOVERED_WITH_ERRORS" if fatal_diagnostics else "CLEAN",
        scan_completeness=scan_completeness,
        scan_failure=scan_failure,
    )


def _source_readback() -> dict[str, Any]:
    """Digest of the sidecar source file as LOADED at import, plus feature flags for the new code paths.

    Compare `loadedSha256` with the sha256 of python/miniforge_nlp_sidecar.py on disk: equal means the
    running process executes this source (restart picked it up); different means a restart is pending.
    This reads only; it does not prove anything about other modules or the container image."""
    return {
        "file": "miniforge_nlp_sidecar.py",
        "loadedSha256": _LOADED_SOURCE_SHA256,
        "classificationHelper": {
            "available": CLASSIFICATION_HELPER_AVAILABLE,
            "file": _CLASSIFICATION_HELPER_SOURCE_PATH.name if _CLASSIFICATION_HELPER_SOURCE_PATH else None,
            "sourceSha256AtImport": _CLASSIFICATION_HELPER_SOURCE_SHA256_AT_IMPORT,
        },
        "features": {
            "svelteScriptSpans": callable(globals().get("_svelte_script_spans")),
            "astNativeByteSpans": "byteStart" in Feature.model_fields,
            "cstExtraction": True,
            "svelteGrammarMounted": _SVELTE_GRAMMAR_LANGUAGE is not None,
            "svelteGrammarSha256": _SVELTE_GRAMMAR_SHA256,
            "svelteGrammarPath": _SVELTE_GRAMMAR_PATH,
        },
    }


@app.get("/health")
def health() -> dict[str, Any]:
    return {
        "status": "ok",
        "model": os.getenv("LANGEXTRACT_MODEL", "miniforge-nlp-sidecar"),
        "runtime": _runtime_info(),
        "capabilities": _capabilities(),
        "capabilityDetails": _capability_report()["capabilityDetails"],
        "imports": _module_proof(),
        "sourceReadback": _source_readback(),
        "timestamp": int(time.time() * 1000),
    }


@app.get("/capabilities")
def capabilities() -> dict[str, Any]:
    return _capability_report()


from atlas_kmeans_candidates_v1 import ClusterCandidatesRequest, cluster_candidates  # noqa: E402


@app.post("/cluster/candidates")
def cluster_candidates_route(req: ClusterCandidatesRequest) -> dict[str, Any]:
    try:
        return cluster_candidates(req)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@app.post("/ast/chunk", response_model=AstEvidenceResponse)
def ast_chunk(req: AstChunkRequest) -> AstEvidenceResponse:
    return _ast_evidence(req)


@app.post("/classify")
def classify(req: ClassificationRequestV1) -> dict[str, Any]:
    if not CLASSIFICATION_HELPER_AVAILABLE or classify_request is None:
        raise HTTPException(503, "NLP_CLASSIFICATION_HELPER_UNAVAILABLE")
    result = classify_request(req)
    if req.run_model_challenger:
        backend, features_map, artifacts, warnings = _classify_domain_pass(
            req.text, encoder_profile=req.encoder_profile
        )
        result["trainedClassifier"] = {
            "status": "SHADOW_ONLY" if backend != "unavailable" else "UNAVAILABLE",
            "backend": backend,
            "features": features_map,
            "artifacts": artifacts,
            "warnings": warnings,
            "promotionAuthorized": False,
            "canonicalAuthority": False,
            "writesPerformed": False,
        }
    else:
        result["trainedClassifier"] = {
            "status": "NOT_REQUESTED",
            "backend": None,
            "promotionAuthorized": False,
            "canonicalAuthority": False,
            "writesPerformed": False,
        }
    return result


@app.post("/analyze", response_model=AnalyzeResponse)
def analyze(req: AnalyzeRequest) -> AnalyzeResponse:
    return _analyze(req)


@app.post("/extract", response_model=ExtractResponse)
def extract(req: AnalyzeRequest) -> ExtractResponse:
    return _extract(req)


@app.post("/pos", response_model=PosTagResponse)
def pos_tag(req: PosTagRequest) -> PosTagResponse:
    return _spacy_pos_tags(_safe_text(req.text, MAX_TEXT_CHARS))


@app.post("/extract/file")
def extract_file() -> dict[str, Any]:
    return {
        "status": "unsupported",
        "message": "file extraction is not implemented in the miniforge sidecar",
    }


class ExtractWebRequestV1(BaseModel):
    """Body of /extract/web. Unknown fields are ignored, as before."""

    url: str = Field(..., min_length=8, max_length=4_096)


@app.post("/extract/web")
def extract_web(req: ExtractWebRequestV1) -> dict[str, Any]:
    from atlas_public_url_guard_v1 import BlockedUrlError

    url = req.url.strip()
    try:
        html = _fetch_html(url)
    except BlockedUrlError as exc:
        raise HTTPException(400, str(exc)) from exc
    except urllib.error.HTTPError as exc:
        raise HTTPException(exc.code, f"Failed to fetch URL: {exc.reason}") from exc
    except urllib.error.URLError as exc:
        raise HTTPException(502, f"Failed to fetch URL: {exc.reason}") from exc

    parsed = _extract_html_text(html)
    return {
        "url": url,
        "title": parsed["title"],
        "text": parsed["text"],
        "content_length": parsed["content_length"],
        "source": parsed["source"],
    }


def main() -> None:
    host = os.getenv("MINIFORGE_SIDECAR_HOST", "127.0.0.1")
    port = int(os.getenv("MINIFORGE_SIDECAR_PORT", "8095"))
    log_level = os.getenv("UVICORN_LOG_LEVEL", "info")
    # See miniforge_nlp_sidecar_oak.py's matching UVICORN_RELOAD handling for why this
    # exists — default stays off, reload=True needs an import-string target.
    reload_enabled = os.getenv("UVICORN_RELOAD", "false").strip().lower() in ("1", "true", "yes")
    if reload_enabled:
        uvicorn.run(
            "miniforge_nlp_sidecar:app",
            host=host,
            port=port,
            log_level=log_level,
            reload=True,
            reload_dirs=[os.path.dirname(os.path.abspath(__file__))],
        )
    else:
        uvicorn.run(app, host=host, port=port, log_level=log_level)


if __name__ == "__main__":  # pragma: no cover - process entrypoint
    main()
