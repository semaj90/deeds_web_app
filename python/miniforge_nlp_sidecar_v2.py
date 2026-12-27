#!/usr/bin/env python3
"""Parent Atlas 8095 provenance-preserving facade.

This facade intentionally reuses the existing ``miniforge_nlp_sidecar``
analysis implementation while replacing the two boundaries that were still
lossy:

* ``/ast/chunk`` passes through native Consiliency treesitter-chunker
  ``node_id``, ``file_id``, ``symbol_id``, ``chunk_id``, hierarchy and spans.
* grounded LangExtract metadata exposes native ``char_interval`` and
  ``alignment_status``.

Neither boundary creates Atlas canonical identity. GIS remains the only symbol
promotion authority. Keeping this as a facade makes rollback to the legacy
entrypoint a one-line container change while the contracts are being proven.
"""

from __future__ import annotations

import os
import hashlib
import hmac
import inspect
import json
import logging
import re
import tempfile
import time
import urllib.request
from bisect import bisect_left, bisect_right
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace
from typing import Any, Literal, Optional

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field, field_validator

import miniforge_nlp_sidecar as legacy
import atlas_external_docs as external_docs
from atlas_structural_provenance import (
    find_call_expression_byte_spans,
    find_occurrence_positions,
    normalize_langextract_extraction,
    normalize_treesitter_chunker_chunk,
    occurrence_to_absolute_position,
)
from atlas_treesitter_span_compat import resolve_chunk_byte_span
from atlas_ast_chunk_helpers_v1 import AstChunkHelperAnalysisV1, build_ast_chunk_helper_analysis_v1
from atlas_domain_candidate_helper_v1 import bind_candidate_record

_RUNTIME_MODULE_SHA256 = hashlib.sha256(Path(__file__).read_bytes()).hexdigest()
_LEGACY_MODULE_SHA256 = hashlib.sha256(Path(legacy.__file__).read_bytes()).hexdigest()
_PROCESS_STARTED_MONOTONIC_NS = str(time.monotonic_ns())
CUSTOM_ATTRIBUTES_SCHEMA = "atlas.langextract-custom-attributes.v1"
MAX_CUSTOM_ATTRIBUTES = 32
MAX_CUSTOM_ATTRIBUTE_KEY_CHARS = 80
MAX_CUSTOM_ATTRIBUTE_VALUE_CHARS = 2048
MAX_CUSTOM_ATTRIBUTES_BYTES = 8192


def _validate_custom_attributes(value: Any) -> dict[str, str | int | float | bool | None]:
    if not isinstance(value, dict) or len(value) > MAX_CUSTOM_ATTRIBUTES:
        raise ValueError("CUSTOM_ATTRIBUTES_INVALID_SHAPE")
    for key, item in value.items():
        if not isinstance(key, str) or not key or len(key) > MAX_CUSTOM_ATTRIBUTE_KEY_CHARS:
            raise ValueError("CUSTOM_ATTRIBUTES_INVALID_KEY")
        if item is not None and not isinstance(item, (str, int, float, bool)):
            raise ValueError("CUSTOM_ATTRIBUTES_VALUES_MUST_BE_SCALARS")
        if isinstance(item, str) and len(item) > MAX_CUSTOM_ATTRIBUTE_VALUE_CHARS:
            raise ValueError("CUSTOM_ATTRIBUTES_VALUE_TOO_LONG")
    try:
        encoded = json.dumps(value, ensure_ascii=False, allow_nan=False, sort_keys=True, separators=(",", ":")).encode("utf-8")
    except (TypeError, ValueError) as error:
        raise ValueError("CUSTOM_ATTRIBUTES_NOT_JSON_SAFE") from error
    if len(encoded) > MAX_CUSTOM_ATTRIBUTES_BYTES:
        raise ValueError("CUSTOM_ATTRIBUTES_TOO_LARGE")
    return value


class CstConcreteTokenSpanV1(BaseModel):
    """One concrete Tree-sitter leaf token bound to original UTF-8 source bytes."""

    node_type: str
    byte_start: int = Field(ge=0)
    byte_end: int = Field(gt=0)
    is_named: bool
    text_sha256: str = Field(pattern=r"^[a-f0-9]{64}$")


MAX_CST_TOKEN_SPANS_PER_CHUNK = 1024


class AstEvidenceChunkV2(BaseModel):
    upstream_chunk_id: Optional[str] = None
    upstream_node_id: Optional[str] = None
    upstream_file_id: Optional[str] = None
    upstream_symbol_id: Optional[str] = None
    node_type: str
    kind: str
    name: Optional[str] = None
    parent_route: list[str] = Field(default_factory=list)
    parent_context: Optional[str] = None
    signature_text: Optional[str] = None
    syntax_ancestry: list[dict[str, Any]] = Field(default_factory=list)
    cst_token_spans: list[CstConcreteTokenSpanV1] = Field(default_factory=list)
    cst_token_span_status: Literal["COMPLETE", "TRUNCATED", "UNAVAILABLE"] = "UNAVAILABLE"
    cst_parser_engine: Optional[str] = None
    cst_parser_version: Optional[str] = None
    start_byte: int
    end_byte: int
    start_line: int
    start_column: int
    end_line: int
    end_column: int
    calls: list[str] = Field(default_factory=list)
    imports: list[str] = Field(default_factory=list)
    exports: list[str] = Field(default_factory=list)


class AstParserObservationV1(BaseModel):
    schema_: Literal["atlas.ast.parser-observation.v1"] = Field(alias="schema")
    source_sha256: str = Field(pattern=r"^[a-f0-9]{64}$")
    utf8_byte_length: int = Field(ge=0)
    root_has_error: bool
    error_node_count: int = Field(ge=0)
    missing_node_count: int = Field(ge=0)


class AstChunkProvenanceBindingV1(BaseModel):
    """Fail-closed common identity for one structural chunk observation.

    ``workspace_revision`` is caller supplied, not an admission claim. A digest
    is emitted only when source bytes, source reference, workspace revision,
    native node id, parser identity, and the chunk span are all present.
    """

    schema_: Literal["atlas.ast-chunk-provenance-binding.v1"] = Field(
        default="atlas.ast-chunk-provenance-binding.v1", alias="schema"
    )
    status: Literal["BOUND_OBSERVATION", "INCOMPLETE_BINDING"]
    source_ref: Optional[str] = None
    source_revision: str
    source_sha256: str = Field(pattern=r"^[a-f0-9]{64}$")
    workspace_revision: Optional[str] = None
    workspace_revision_status: Literal["CALLER_SUPPLIED_NOT_ADMITTED", "MISSING"]
    node_id: Optional[str] = None
    parser_engine: str
    parser_version: str
    byte_start: int = Field(ge=0)
    byte_end: int = Field(gt=0)
    node_type: str
    provenance_digest: Optional[str] = Field(default=None, pattern=r"^[a-f0-9]{64}$")
    cst_parser_engine: Optional[str] = None
    cst_parser_version: Optional[str] = None
    missing_fields: list[str] = Field(default_factory=list)


class AstEvidenceResponseV2(BaseModel):
    schema_: Literal["atlas.ast.evidence.v1"] = Field(alias="schema")
    engine: str
    engine_version: str
    language: str
    file_path: str
    # Echoed caller identity for request/response correlation. This remains an
    # observation envelope, not proof of repository or workspace admission.
    source_ref: Optional[str] = None
    source_revision: str
    workspace_revision: Optional[str] = None
    chunks: list[AstEvidenceChunkV2]
    edges: list[legacy.AstEvidenceEdge] = Field(default_factory=list)
    diagnostics: list[str] = Field(default_factory=list)
    error_tag: Optional[Literal["ChunkingError", "UnsupportedLanguageError"]] = None
    syntax_status: Literal["CLEAN", "RECOVERED_WITH_ERRORS"] = "CLEAN"
    helper_analysis: Optional[AstChunkHelperAnalysisV1] = Field(default=None, alias="helperAnalysis")
    # Additive receipt (2026-10-21). PARTIAL_AST_FAILED = the AST extractor raised or was unavailable,
    # so chunks/edges are not a complete structural scan of this source. Source syntax errors are NOT
    # partial (see syntax_status). This route runs no NLP, so no NLP skip is reported here.
    scan_completeness: Literal["COMPLETE", "PARTIAL_AST_FAILED"] = "COMPLETE"
    scan_failure: Optional[str] = None
    parser_observation: Optional[AstParserObservationV1] = None
    provenance_bindings: list[AstChunkProvenanceBindingV1] = Field(default_factory=list)


def build_ast_chunk_provenance_bindings_v1(
    *,
    source_ref: Optional[str],
    source_revision: str,
    workspace_revision: Optional[str],
    parser_engine: str,
    parser_version: str,
    chunks: list[AstEvidenceChunkV2],
    source_bytes: bytes,
) -> list[AstChunkProvenanceBindingV1]:
    """Bind exact chunk observations without upgrading caller identity to authority."""

    source_sha256 = hashlib.sha256(source_bytes).hexdigest()
    source_revision_verified = source_revision.startswith("sha256:") and _source_revision_is_consistent(
        source_bytes.decode("utf-8"), source_revision
    )
    output: list[AstChunkProvenanceBindingV1] = []
    for chunk in chunks:
        span_valid = (
            0 <= chunk.start_byte < chunk.end_byte <= len(source_bytes)
            and _is_utf8_boundary(source_bytes, chunk.start_byte)
            and _is_utf8_boundary(source_bytes, chunk.end_byte)
        )
        missing: list[str] = []
        if not source_ref:
            missing.append("sourceRef")
        if not source_revision_verified:
            missing.append("verifiedSourceRevision")
        if not workspace_revision:
            missing.append("workspaceRevision")
        if not chunk.upstream_node_id:
            missing.append("nativeNodeId")
        if not parser_engine or parser_engine == "unavailable":
            missing.append("parserEngine")
        if not parser_version or parser_version == "unknown":
            missing.append("parserVersion")
        if chunk.cst_token_span_status != "UNAVAILABLE":
            if not chunk.cst_parser_engine:
                missing.append("cstParserEngine")
            if not chunk.cst_parser_version or chunk.cst_parser_version == "unknown":
                missing.append("cstParserVersion")
        if not span_valid:
            missing.append("exactUtf8Span")

        digest = None
        if not missing:
            binding_identity = {
                "schema": "atlas.ast-chunk-provenance-binding.v1",
                "sourceRef": source_ref,
                "sourceRevision": source_revision,
                "sourceSha256": source_sha256,
                "workspaceRevision": workspace_revision,
                "nodeId": chunk.upstream_node_id,
                "parserEngine": parser_engine,
                "parserVersion": parser_version,
                "cstParserEngine": chunk.cst_parser_engine,
                "cstParserVersion": chunk.cst_parser_version,
                "byteStart": chunk.start_byte,
                "byteEnd": chunk.end_byte,
                "nodeType": chunk.node_type,
                "cstTokenSpanStatus": chunk.cst_token_span_status,
                "cstTokenSpans": [
                    {
                        "nodeType": token.node_type,
                        "byteStart": token.byte_start,
                        "byteEnd": token.byte_end,
                        "isNamed": token.is_named,
                        "textSha256": token.text_sha256,
                    }
                    for token in chunk.cst_token_spans
                ],
            }
            digest = hashlib.sha256(
                json.dumps(
                    binding_identity,
                    ensure_ascii=False,
                    sort_keys=True,
                    separators=(",", ":"),
                ).encode("utf-8")
            ).hexdigest()
        output.append(AstChunkProvenanceBindingV1(
            status="BOUND_OBSERVATION" if digest else "INCOMPLETE_BINDING",
            source_ref=source_ref,
            source_revision=source_revision,
            source_sha256=source_sha256,
            workspace_revision=workspace_revision,
            workspace_revision_status=(
                "CALLER_SUPPLIED_NOT_ADMITTED" if workspace_revision else "MISSING"
            ),
            node_id=chunk.upstream_node_id,
            parser_engine=parser_engine,
            parser_version=parser_version,
            byte_start=chunk.start_byte,
            byte_end=chunk.end_byte,
            node_type=chunk.node_type,
            provenance_digest=digest,
            cst_parser_engine=chunk.cst_parser_engine,
            cst_parser_version=chunk.cst_parser_version,
            missing_fields=missing,
        ))
    return output


def _is_utf8_boundary(source_bytes: bytes, offset: int) -> bool:
    if offset < 0 or offset > len(source_bytes):
        return False
    try:
        source_bytes[:offset].decode("utf-8", errors="strict")
        source_bytes[offset:].decode("utf-8", errors="strict")
    except UnicodeDecodeError:
        return False
    return True


def validate_ast_evidence_byte_spans(chunks: list[AstEvidenceChunkV2], source_bytes: bytes) -> list[dict[str, Any]]:
    issues: list[dict[str, Any]] = []
    seen: set[tuple[str | None, int, int]] = set()
    for index, chunk in enumerate(chunks):
        start, end = chunk.start_byte, chunk.end_byte
        if start < 0 or end <= start:
            issues.append({"index": index, "code": "SPAN_INVALID"})
            continue
        if end > len(source_bytes):
            issues.append({"index": index, "code": "SPAN_OUT_OF_BOUNDS"})
            continue
        try:
            source_bytes[start:end].decode("utf-8", errors="strict")
        except UnicodeDecodeError:
            issues.append({"index": index, "code": "SPAN_NOT_UTF8_BOUNDARY"})
            continue
        key = (chunk.upstream_node_id, start, end)
        if key in seen:
            issues.append({"index": index, "code": "DUPLICATE_SPAN"})
        seen.add(key)
        for token_index, token in enumerate(chunk.cst_token_spans):
            token_start, token_end = token.byte_start, token.byte_end
            if token_start < start or token_end <= token_start or token_end > end:
                issues.append({"index": index, "tokenIndex": token_index, "code": "CST_TOKEN_OUTSIDE_CHUNK"})
                continue
            if not _is_utf8_boundary(source_bytes, token_start) or not _is_utf8_boundary(source_bytes, token_end):
                issues.append({"index": index, "tokenIndex": token_index, "code": "CST_TOKEN_NOT_UTF8_BOUNDARY"})
                continue
            token_digest = hashlib.sha256(source_bytes[token_start:token_end]).hexdigest()
            if token_digest != token.text_sha256:
                issues.append({"index": index, "tokenIndex": token_index, "code": "CST_TOKEN_DIGEST_MISMATCH"})
        if chunk.cst_token_span_status == "COMPLETE" and not chunk.cst_token_spans:
            issues.append({"index": index, "code": "CST_COMPLETE_WITHOUT_TOKENS"})
    return issues


class WebEvidenceRequestV1(BaseModel):
    """Bounded, read-only external evidence request for agentic repair context."""

    url: str = Field(..., min_length=8, max_length=4_096)
    provider: Literal["BEAUTIFULSOUP_HTTP", "FIRECRAWL_V2"] = "BEAUTIFULSOUP_HTTP"
    maximum_chars: int = Field(default=3_000, ge=500, le=20_000)
    overlap_chars: int = Field(default=300, ge=0, le=2_000)
    maximum_chunks: int = Field(default=10, ge=1, le=40)


class WebEvidenceResponseV1(BaseModel):
    schema_: Literal["atlas.external-web-evidence.v1"] = Field(alias="schema")
    fetcher: str
    source_url: str
    source_id: str
    source_revision: str
    title: str
    document_checksum: str
    chunks: list[dict[str, Any]]
    truncated: bool
    canonical_authority: Literal[False] = False
    writes_performed: Literal[False] = False


class OaklibCandidateRequestV1(BaseModel):
    external_ids: list[str] = Field(..., min_length=1, max_length=32)
    source_profile: Literal[
        "configured", "codebase_semantic_proposal", "atlasdom_reconciled_proposal"
    ] = Field(default="configured", alias="sourceProfile")

    model_config = {"extra": "forbid", "populate_by_name": True}


class OaklibCandidateResponseV1(BaseModel):
    schema_: Literal["atlas.oaklib-candidate-response.v1"] = Field(alias="schema")
    status: Literal["PROPOSAL_ONLY"] = "PROPOSAL_ONLY"
    ontology_revision: str = Field(alias="ontologyRevision")
    producer_revision: str = Field(alias="producerRevision")
    candidates: dict[str, Any]
    canonical_authority: Literal[False] = Field(default=False, alias="canonicalAuthority")
    writes_performed: Literal[False] = Field(default=False, alias="writesPerformed")

    model_config = {"populate_by_name": True}


class OaklibLabelSearchRequestV1(BaseModel):
    terms: list[str] = Field(..., min_length=1, max_length=16)
    max_candidates_per_term: int = Field(default=8, alias="maxCandidatesPerTerm", ge=1, le=16)
    source_profile: Literal[
        "configured", "codebase_semantic_proposal", "atlasdom_reconciled_proposal"
    ] = Field(
        default="configured", alias="sourceProfile"
    )

    model_config = {"extra": "forbid", "populate_by_name": True}


class OaklibLabelSearchResponseV1(BaseModel):
    schema_: Literal["atlas.oaklib-label-search-response.v1"] = Field(alias="schema")
    status: Literal["PROPOSAL_ONLY"] = "PROPOSAL_ONLY"
    ontology_revision: str = Field(alias="ontologyRevision")
    producer_revision: str = Field(alias="producerRevision")
    source_profile: Literal[
        "configured", "codebase_semantic_proposal", "atlasdom_reconciled_proposal"
    ] = Field(alias="sourceProfile")
    matches: list[dict[str, Any]]
    candidate_bundle: dict[str, Any] = Field(alias="candidateBundle")
    canonical_authority: Literal[False] = Field(default=False, alias="canonicalAuthority")
    writes_performed: Literal[False] = Field(default=False, alias="writesPerformed")

    model_config = {"populate_by_name": True}


@asynccontextmanager
async def lifespan(_app):
    try:
        if legacy._capabilities()["spacy_pos"]:
            legacy._spacy_pos_tags("Parent Atlas NLP sidecar startup warmup.")
    except Exception:
        logging.getLogger(__name__).exception("NLP sidecar spaCy warmup failed")
    yield


app = FastAPI(
    title="Parent Atlas NLP Sidecar",
    version="2.0.0",
    description="Provenance-preserving Consiliency + LangExtract facade over the Atlas NLP sidecar",
    lifespan=lifespan,
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def operator_auth_middleware(request: Request, call_next):
    """Layer-1 HTTP auth guard: active whenever ATLAS_NLP_OPERATOR_TOKEN is configured."""
    expected_token = (os.getenv("ATLAS_NLP_OPERATOR_TOKEN") or "").strip()
    if expected_token and request.url.path not in ("/health", "/capabilities"):
        auth_header = request.headers.get("authorization", "")
        prefix = "Bearer "
        supplied = auth_header[len(prefix):].strip() if auth_header.startswith(prefix) else ""
        if not supplied or not hmac.compare_digest(supplied, expected_token):
            from fastapi.responses import JSONResponse
            return JSONResponse(
                status_code=401,
                content={
                    "error": "NLP_SIDECAR_UNAUTHORIZED",
                    "detail": "Missing or invalid operator bearer token.",
                    "canonicalAuthority": False,
                },
            )
    return await call_next(request)


@app.middleware("http")
async def request_timer(request: Request, call_next):
    started = time.perf_counter()
    response = await call_next(request)
    duration_ms = int((time.perf_counter() - started) * 1000)
    response.headers["x-nlp-sidecar-ms"] = str(duration_ms)
    response.headers["x-nlp-sidecar-request-id"] = request.headers.get("x-request-id", "")
    response.headers["x-atlas-sidecar-contract"] = "provenance-v2"
    return response


def _probe_live_llama_server_model_v1(
    base_url: str | None = None,
    *,
    timeout_s: float = 0.75,
) -> dict[str, Any]:
    """Dynamically discover the active model loaded on llama-server :8090 (/v1/models).

    Works with Ornith 1.5, Gemma 4, or any OpenAI-compatible llama-server model without
    relying on a stale container env var. Never mutates state.
    """
    raw_base = (
        base_url
        or os.getenv("LANGEXTRACT_BASE_URL")
        or os.getenv("LLAMA_SERVER_URL")
        or "http://host.docker.internal:8090/v1"
    ).rstrip("/")
    models_url = f"{raw_base}/models" if raw_base.endswith("/v1") else f"{raw_base}/v1/models"
    configured_env = os.getenv("LANGEXTRACT_MODEL_ID") or os.getenv("LANGEXTRACT_MODEL")
    if os.getenv("ATLAS_NLP_LIVE_MODEL_DISCOVERY", "1") == "0":
        return {
            "status": "DISCOVERY_DISABLED",
            "modelsUrl": models_url,
            "liveModelId": None,
            "configuredModelEnv": configured_env,
        }
    try:
        req = urllib.request.Request(models_url, method="GET")
        with urllib.request.urlopen(req, timeout=timeout_s) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
        data = payload.get("data") or []
        live_id = str(data[0]["id"]) if data and isinstance(data[0], dict) and data[0].get("id") else None
        return {
            "status": "LIVE_DISCOVERED" if live_id else "EMPTY_MODEL_LIST",
            "modelsUrl": models_url,
            "liveModelId": live_id,
            "configuredModelEnv": configured_env,
        }
    except Exception as exc:  # noqa: BLE001
        return {
            "status": "LLAMA_SERVER_UNREACHABLE",
            "modelsUrl": models_url,
            "liveModelId": None,
            "configuredModelEnv": configured_env,
            "error": f"{type(exc).__name__}: {str(exc)[:160]}",
        }


def _resolve_active_llama_model_id_v1(explicit_model_id: str | None = None) -> str:
    if explicit_model_id and str(explicit_model_id).strip():
        return str(explicit_model_id).strip()
    probe = _probe_live_llama_server_model_v1()
    if probe.get("liveModelId"):
        return str(probe["liveModelId"])
    return (
        os.getenv("LANGEXTRACT_MODEL_ID")
        or os.getenv("LANGEXTRACT_MODEL")
        or "miniforge-nlp-sidecar"
    )


def _configured_oaklib_resource() -> tuple[Path, str]:
    from parent_atlas_ontology.oaklib_resource_v1 import read_configured_oaklib_resource_v1
    try:
        resource, revision, _ = read_configured_oaklib_resource_v1()
    except ValueError as exc:
        logging.getLogger(__name__).warning("Configured OAKLIB source refused: %s", type(exc).__name__)
        raise HTTPException(status_code=503, detail=str(exc)) from None

    return resource, revision


def _load_oaklib_candidates(
    *, resource_selector: str, subjects: list[str], ontology_revision: str, producer_revision: str
) -> dict[str, Any]:
    from parent_atlas_ontology.oaklib_external_adapter import load_oaklib_candidate_bundle_v1

    return load_oaklib_candidate_bundle_v1(
        resource_selector=resource_selector,
        source_selector="atlas-local-ontology",
        subjects=subjects,
        ontology_revision=ontology_revision,
        producer_revision=producer_revision,
    ).to_dict()


def _search_oaklib_labels(
    *, resource_selector: str, terms: list[str], ontology_revision: str,
    producer_revision: str, max_candidates_per_term: int,
    source_selector: str = "atlas-local-ontology",
) -> dict[str, Any]:
    from parent_atlas_ontology.oaklib_external_adapter import load_oaklib_label_candidates_v1

    return load_oaklib_label_candidates_v1(
        resource_selector=resource_selector,
        source_selector=source_selector,
        terms=terms,
        ontology_revision=ontology_revision,
        producer_revision=producer_revision,
        max_candidates_per_term=max_candidates_per_term,
    )


def _search_reconciled_atlasdom_proposal(
    *, terms: list[str], max_candidates_per_term: int
) -> tuple[dict[str, Any], str, str]:
    """Search the existing duplicate-resolved OBO register as a proposal.

    The configured ontology profile remains byte-for-byte independent. This
    named profile composes the existing register owner and OAK candidate
    adapter; it does not create canonical concepts or persist tuple proposals.
    """
    from parent_atlas_ontology.obo_register_tuple_driver_v1 import run as build_register
    from parent_atlas_ontology import oaklib_external_adapter

    configured_resource, _ = _configured_oaklib_resource()
    if (
        configured_resource.parent.name != "ontologies"
        or configured_resource.parent.parent.name != ".okf"
        or len(configured_resource.parents) < 3
    ):
        raise ValueError("OAKLIB_RECONCILED_PROFILE_ROOT_INVALID")
    repository_root = configured_resource.parents[2]
    receipt = build_register(
        datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        repo_root=repository_root,
    )
    register = receipt["register"]
    adapter_source_sha256 = hashlib.sha256(
        Path(oaklib_external_adapter.__file__).read_bytes()
    ).hexdigest()
    producer_material = "\n".join([
        receipt["producerRevision"],
        f"sidecar:sha256:{_RUNTIME_MODULE_SHA256}",
        f"oaklib-adapter:sha256:{adapter_source_sha256}",
    ])
    producer_revision = "atlasdom-reconciled-oak-search-v1:sha256:" + hashlib.sha256(
        producer_material.encode("utf-8")
    ).hexdigest()

    class RegisterSearchAdapter:
        def label(self, entity_id: str) -> str | None:
            entry = register.get(entity_id)
            return entry.get("label") if entry else None

        def definition(self, entity_id: str) -> str | None:
            entry = register.get(entity_id)
            return entry.get("definition") if entry else None

        def relationships(self, subjects):
            return iter(())

        def basic_search(self, search_term: str, config=None):
            needle = search_term.casefold()
            return (
                term_id
                for term_id, entry in sorted(register.items())
                if needle in str(entry.get("label") or "").casefold()
                or any(
                    needle in str(alias.get("text") or "").casefold()
                    for alias in entry.get("synonyms", [])
                )
            )

    source_selector = "atlas-obo-register-reconciled-proposal"
    result = oaklib_external_adapter.search_oaklib_label_candidates_v1(
        RegisterSearchAdapter(),
        terms=terms,
        source_selector=source_selector,
        ontology_revision=receipt["ontologyRevision"],
        producer_revision=producer_revision,
        max_candidates_per_term=max_candidates_per_term,
    )
    predicate_by_scope = {
        "EXACT": "oio:hasExactSynonym",
        "NARROW": "oio:hasNarrowSynonym",
        "BROAD": "oio:hasBroadSynonym",
        "RELATED": "oio:hasRelatedSynonym",
    }
    for candidate in result.get("concepts", []):
        term_id = candidate.get("externalId")
        entry = register.get(term_id, {})
        candidate["aliasRelationships"] = [
            {
                "predicate": predicate_by_scope.get(alias.get("scope"), "oio:hasRelatedSynonym"),
                "text": alias.get("text"),
                "scope": alias.get("scope"),
            }
            for alias in entry.get("synonyms", [])
        ]
        candidate["labelSource"] = entry.get("sourceFile")
    return result, receipt["ontologyRevision"], producer_revision


def _native_grounded_extractions(
    text: str,
    model_id: Optional[str] = None,
    *,
    extraction_mode: str = "concepts",
    span_diagnostics: Optional[list[dict[str, Any]]] = None,
    execution_receipt: Optional[dict[str, Any]] = None,
) -> list[dict[str, Any]]:
    """Run LangExtract and retain its actual grounding/alignment metadata."""

    legacy._grounded_extraction_error = None
    source_bytes = text.encode('utf-8')
    if execution_receipt is not None:
        execution_receipt.update({
            'requested': True,
            'executorAttempted': False,
            'executorAvailable': bool(legacy.LANGEXTRACT_AVAILABLE and legacy.langextract is not None),
            'executorCompleted': False,
            'resultCount': 0,
            'rawResultCount': 0,
            'provider': 'langextract',
            'providerRevision': legacy._provider_revision(),
            'modelId': model_id or os.getenv('LANGEXTRACT_MODEL', 'miniforge-nlp-sidecar'),
            'extractionMode': 'relationships' if extraction_mode == 'relationships' else 'concepts',
            'inputChecksum': hashlib.sha256(source_bytes).hexdigest(),
            'inputByteLength': len(source_bytes),
            'inputCharacterLength': len(text),
            'state': 'FAILED',
            'failureClass': None,
        })

    def finish(state: str, failure_class: Optional[str] = None) -> None:
        if execution_receipt is not None:
            execution_receipt['resultCount'] = len(extracted)
            execution_receipt['state'] = state
            execution_receipt['failureClass'] = failure_class

    extracted: list[dict[str, Any]] = []
    if not legacy.LANGEXTRACT_AVAILABLE or legacy.langextract is None:
        legacy._grounded_extraction_error = "LANGEXTRACT_UNAVAILABLE"
        finish('FAILED', 'NOT_IMPORTABLE')
        return []
    try:
        # The v2 facade is the active container entrypoint. Reuse the proven
        # provider shim so schema/no-thinking/cache controls reach llama.cpp.
        legacy._ensure_grounded_provider_controls()
        extract_fn = getattr(legacy.langextract, "extract", None)
        if extract_fn is None:
            legacy._grounded_extraction_error = "LANGEXTRACT_EXTRACT_FUNCTION_UNAVAILABLE"
            finish('FAILED', 'NOT_IMPORTABLE')
            return []
        data_module = getattr(legacy.langextract, "data", None)
        example_data = getattr(data_module, "ExampleData", None)
        extraction_type = getattr(data_module, "Extraction", None)
        grounded_mode = 'relationships' if extraction_mode == 'relationships' else 'concepts'
        if grounded_mode == 'relationships':
            prompt_description = (
                "Extract only binary relationships explicitly asserted in the supplied source text. "
                "Return only the required JSON envelope. Every extraction must use extraction_class RELATION; "
                "extraction_text must be the shortest complete contiguous source substring that explicitly "
                "states the relation and contains its subject, predicate, and object. Copy all three attribute "
                "values verbatim from that substring. Do not infer relationships from filenames, code symbols, "
                "external knowledge, or co-occurrence. If no exact relation exists, return an empty extractions array."
            )
        else:
            prompt_description = "Extract grounded evidence for Parent Atlas. Return exact source-backed spans only."
        examples = None
        if example_data is not None and extraction_type is not None:
            if grounded_mode == 'relationships':
                examples = [
                    example_data(
                        text="This module uses PostgreSQL for persistence.",
                        extractions=[
                            extraction_type(
                                extraction_class="RELATION",
                                extraction_text="This module uses PostgreSQL for persistence.",
                                attributes={
                                    "subject": "This module",
                                    "predicate": "uses",
                                    "object": "PostgreSQL for persistence",
                                },
                            )
                        ],
                    )
                ]
            else:
                examples = [
                    example_data(
                        text="This module uses PostgreSQL for persistence.",
                        extractions=[
                            extraction_type(
                                extraction_class="CONCEPT",
                                extraction_text="PostgreSQL",
                                attributes={"concept_id": "DATABASE"},
                            )
                        ],
                    )
                ]
        selected_model = _resolve_active_llama_model_id_v1(model_id)
        extraction_max_tokens = int(os.getenv("LANGEXTRACT_MAX_TOKENS", "256"))
        extraction_reasoning_budget = int(os.getenv("LANGEXTRACT_REASONING_BUDGET", "0"))
        factory = getattr(legacy.langextract, "factory", None)
        model_config_type = getattr(factory, "ModelConfig", None)
        extract_kwargs: dict[str, Any] = {
            "text_or_documents": text,
            "prompt_description": prompt_description,
            "examples": examples,
            "extraction_passes": 1,
            "max_workers": 1,
            "max_char_buffer": 2000,
            "temperature": 0.0,
        }
        if model_config_type is not None:
            from langextract.providers.schemas.openai import OpenAISchema  # type: ignore

            extract_kwargs["config"] = model_config_type(
                model_id=selected_model,
                provider="openai",
                provider_kwargs={
                    "api_key": os.getenv("LANGEXTRACT_API_KEY", "local"),
                    "base_url": os.getenv("LANGEXTRACT_BASE_URL", "http://host.docker.internal:8090/v1"),
                    # NOTE: OpenAILanguageModel._build_chat_completions_params() reads
                    # config['max_output_tokens'], not 'max_tokens' -- confirmed by reading
                    # langextract's provider source directly (2026-09-04 DOC-10 investigation).
                    # The old 'max_tokens' key was silently dropped on every call; the request
                    # went out with no token limit at all rather than the intended cap.
                    "max_output_tokens": extraction_max_tokens,
                    "reasoning_format": "none",
                    "reasoning_budget": extraction_reasoning_budget,
                    "chat_template_kwargs": {"enable_thinking": False},
                    "seed": 1729,
                    "top_p": 1.0,
                    "reasoning_effort": "none",
                    "cache_prompt": False,
                    "openai_schema": OpenAISchema(
                        legacy._grounded_output_schema(grounded_mode),
                        schema_name=f"atlas_grounded_{grounded_mode}_v1",
                        strict=True,
                        from_output_schema=True,
                    ),
                },
            )
        else:
            extract_kwargs["model_id"] = selected_model
            extract_kwargs["model_url"] = os.getenv("LANGEXTRACT_BASE_URL", "http://host.docker.internal:8090/v1")
        # 2026-09-04 DOC-10/DOC-12 finding: LangExtract flattens prompt_description + examples
        # into one literal "Q:/A:" text block, which ornith-1.5-9b fails to extract from
        # reliably (verified live, both schemas). Hand the structured examples/description to
        # legacy's build_params() patch so it rebuilds a real multi-turn request instead.
        try:
            legacy._set_grounded_extraction_context(extract_kwargs["prompt_description"], examples)
            if execution_receipt is not None:
                execution_receipt['executorAttempted'] = True
            result = getattr(extract_fn, "extract", extract_fn)(**extract_kwargs)
        finally:
            legacy._clear_grounded_extraction_context()
    except Exception as error:
        # Preserve a redacted diagnostic in the response metadata. The old
        # behavior returned an empty list, making provider/runtime failures
        # indistinguishable from a valid zero-extraction result.
        legacy._grounded_extraction_error = f"{type(error).__name__}: {str(error)[:240]}"
        finish('FAILED', 'EXECUTION_ERROR')
        return []

    raw_extractions = getattr(result, "extractions", None) or []
    if execution_receipt is not None:
        execution_receipt['executorCompleted'] = True
        execution_receipt['rawResultCount'] = len(raw_extractions)
    rejected_span = False
    rejected_relation = False
    for item in raw_extractions[:50]:
        normalized = normalize_langextract_extraction(item)
        interval = normalized.get("char_interval")
        if not normalized.get("extraction_text") or interval is None:
            continue
        start_pos = int(interval["start_pos"])
        end_pos = int(interval["end_pos"])
        if start_pos < 0 or end_pos <= start_pos or end_pos > len(text):
            rejected_span = True
            if span_diagnostics is not None:
                span_diagnostics.append({"classification": "SIDECAR_OFFSET_DEFECT", "rejectionReason": "CHAR_INTERVAL_OUT_OF_BOUNDS", "startChar": start_pos, "endChar": end_pos})
            continue
        probe_item = SimpleNamespace(
            extraction_text=normalized['extraction_text'],
            start_char=start_pos,
            end_char=end_pos,
            alignment_status=normalized.get('alignment_status'),
        )
        probe = legacy._grounded_span_probe(text, probe_item)
        if probe['classification'] != 'SOURCE_EXACT':
            rejected_span = True
            if span_diagnostics is not None:
                span_diagnostics.append(probe)
            continue
        attributes = normalized.get('attributes') or {}
        if grounded_mode == 'relationships':
            relation_values = (attributes.get('subject'), attributes.get('predicate'), attributes.get('object'))
            if normalized['extraction_class'].upper() != 'RELATION' or any(
                not isinstance(value, str) or not value.strip() or value not in normalized['extraction_text']
                for value in relation_values
            ):
                rejected_relation = True
                if span_diagnostics is not None:
                    span_diagnostics.append({
                        'classification': 'RELATION_SHAPE_INVALID',
                        'rejectionReason': 'RELATION_CLASS_AND_VERBATIM_SUBJECT_PREDICATE_OBJECT_REQUIRED',
                    })
                continue
        extracted.append(
            {
                # Compatibility aliases retained while current callers migrate.
                "class": normalized["extraction_class"],
                "text": normalized["extraction_text"],
                "start_char": start_pos,
                "end_char": end_pos,
                "start_byte": int(probe['startByte']),
                "end_byte": int(probe['endByte']),
                # Native LangExtract grounding contract.
                "extraction_class": normalized["extraction_class"],
                "extraction_text": normalized["extraction_text"],
                "char_interval": interval,
                "alignment_status": normalized.get("alignment_status"),
                "grounded": True,
                "attributes": attributes,
            }
        )
    finish(
        'REJECTED_SPAN_MISMATCH' if rejected_span else 'REJECTED_RELATION_SHAPE' if rejected_relation else 'COMPLETED_GROUNDED' if extracted else 'COMPLETED_EMPTY',
        'SPAN_REJECTION' if rejected_span else 'RELATION_SHAPE_REJECTION' if rejected_relation else None,
    )
    return extracted


# The existing _analyze() resolves this global at call time, so the facade can
# upgrade grounding without duplicating the rest of the NLP feature compiler.
legacy._grounded_extractions = _native_grounded_extractions


# DOC-10/DOC-12 (parent-atlas-versioned-doc-intelligence): design.md's DocumentationFactV1 --
# genuinely semantic material only (capability, constraint, deprecation, supported-architecture
# claims, performance recommendations, incompatibility, migration advice), never structure a
# deterministic parser already extracts exactly (headings, code fences, function signatures --
# those are atlas_external_docs.py's DOC-04/DOC-05 job, not this one's). A sibling of
# _native_grounded_extractions() above, mirroring its exact pattern (OpenAISchema strict JSON
# schema, host.docker.internal base_url, few-shot examples, legacy._ensure_grounded_provider_controls()
# reuse for the Ornith no-thinking/no-cache_prompt provider patch) -- deliberately NOT a second
# process/module, so that process-global patch is never silently missed.
_DOCUMENTATION_FACT_PROMPT = (
    "Extract only genuinely semantic documentation claims explicitly present in the supplied "
    "source text for Parent Atlas: capability, constraint, deprecation, supported-architecture "
    "claims, performance recommendations, incompatibility, or migration advice. Do not extract "
    "structure a deterministic parser already handles exactly (headings, code fences, function "
    "signatures, tables). For each claim, return extraction_class DOCUMENTATION_FACT with "
    "extraction_text copied verbatim as one contiguous substring that is the exact evidence span, "
    "For ordinary claims use extraction_class DOCUMENTATION_FACT with attributes subject, predicate, "
    "object, statement and confidence. For versioned API guidance use extraction_class API_RULE with "
    "attributes apiSymbol, versionRange, condition, recommendation, parameterName, expectedValue and "
    "confidence. Never infer a claim not explicitly stated in the text. If no "
    "exact source span supports a claim, return an empty extractions array."
)


def _documentation_fact_output_schema() -> dict[str, Any]:
    item_schema = legacy.langextract.schema.extraction_item_schema(  # type: ignore[union-attr]
        "DOCUMENTATION_FACT",
        attributes={
            "subject": {"type": "string"},
            "predicate": {"type": "string"},
            "object": {"type": "string"},
            "statement": {"type": "string"},
            "confidence": {"type": "number"},
            "customAttributes": {
                "type": "object",
                "additionalProperties": {"type": ["string", "number", "boolean", "null"]},
            },
        },
        additional_properties=False,
    )
    return legacy.langextract.schema.extractions_schema(item_schema, additional_properties=False)  # type: ignore[union-attr]


def _documentation_output_schema() -> dict[str, Any]:
    """One LangExtract envelope containing fact and API-rule item shapes."""

    fact = legacy.langextract.schema.extraction_item_schema(
        "DOCUMENTATION_FACT",
        attributes={
            "subject": {"type": "string"},
            "predicate": {"type": "string"},
            "object": {"type": "string"},
            "statement": {"type": "string"},
            "confidence": {"type": "number"},
            "customAttributes": {
                "type": "object",
                "additionalProperties": {"type": ["string", "number", "boolean", "null"]},
            },
        },
        additional_properties=False,
    )
    rule = legacy.langextract.schema.extraction_item_schema(
        "API_RULE",
        attributes={
            "apiSymbol": {"type": "string"},
            "versionRange": {"type": "string"},
            "condition": {"type": "string"},
            "recommendation": {"type": "string"},
            "parameterName": {"type": ["string", "null"]},
            "expectedValue": {"type": ["string", "null"]},
            "confidence": {"type": "number"},
            "customAttributes": {
                "type": "object",
                "additionalProperties": {"type": ["string", "number", "boolean", "null"]},
            },
        },
        additional_properties=False,
    )
    return legacy.langextract.schema.extractions_schema(fact, rule, additional_properties=False)  # type: ignore[union-attr]


def _native_documentation_facts(text: str, model_id: Optional[str] = None) -> list[dict[str, Any]]:
    """Same provider/grounding machinery as _native_grounded_extractions(), a different
    prompt/schema/output shape, and -- unlike that function -- an explicit exact-match span
    check: design.md requires exact alignment before a fuzzy fallback would even be considered,
    and DocumentationFactV1's evidenceText is meant to be verbatim-quotable, unlike CONCEPT's
    looser grounding tolerance."""

    legacy._grounded_extraction_error = None
    if not legacy.LANGEXTRACT_AVAILABLE or legacy.langextract is None:
        legacy._grounded_extraction_error = "LANGEXTRACT_UNAVAILABLE"
        return []
    try:
        legacy._ensure_grounded_provider_controls()
        extract_fn = getattr(legacy.langextract, "extract", None)
        if extract_fn is None:
            legacy._grounded_extraction_error = "LANGEXTRACT_EXTRACT_FUNCTION_UNAVAILABLE"
            return []
        data_module = getattr(legacy.langextract, "data", None)
        example_data = getattr(data_module, "ExampleData", None)
        extraction_type = getattr(data_module, "Extraction", None)
        examples = None
        if example_data is not None and extraction_type is not None:
            examples = [
                example_data(
                    text="CUDA Tile IR requires sm_86 or later architecture.",
                    extractions=[
                        extraction_type(
                            extraction_class="DOCUMENTATION_FACT",
                            extraction_text="CUDA Tile IR requires sm_86 or later architecture.",
                            attributes={
                            "subject": "CUDA Tile IR",
                            "predicate": "requires",
                            "object": "sm_86 or later architecture",
                            "statement": "CUDA Tile IR requires sm_86 or later architecture.",
                            "confidence": 0.95,
                            },
                        )
                    ],
                ),
                example_data(
                    text="In version 2.0, use Graph.from_cudf_edgelist with renumber=true.",
                    extractions=[
                        extraction_type(
                            extraction_class="API_RULE",
                            extraction_text="In version 2.0, use Graph.from_cudf_edgelist with renumber=true.",
                            attributes={
                                "apiSymbol": "Graph.from_cudf_edgelist",
                                "versionRange": "2.0",
                                "condition": "version 2.0",
                                "recommendation": "use Graph.from_cudf_edgelist with renumber=true",
                                "parameterName": "renumber",
                                "expectedValue": "true",
                                "confidence": 0.95,
                            },
                        )
                    ],
                ),
            ]
        selected_model = _resolve_active_llama_model_id_v1(model_id)
        extraction_max_tokens = int(os.getenv("LANGEXTRACT_MAX_TOKENS", "256"))
        extraction_reasoning_budget = int(os.getenv("LANGEXTRACT_REASONING_BUDGET", "0"))
        factory = getattr(legacy.langextract, "factory", None)
        model_config_type = getattr(factory, "ModelConfig", None)
        extract_kwargs: dict[str, Any] = {
            "text_or_documents": text,
            "prompt_description": _DOCUMENTATION_FACT_PROMPT,
            "examples": examples,
            # ModelConfig alone leaves LangExtract in its example-derived
            # schema path. The explicit envelope is required for the live
            # OpenAI-compatible llama-server provider.
            "output_schema": _documentation_output_schema(),
            "extraction_passes": 1,
            "max_workers": 1,
            "max_char_buffer": 2000,
            "temperature": 0.0,
        }
        if model_config_type is not None:
            from langextract.providers.schemas.openai import OpenAISchema  # type: ignore

            extract_kwargs["config"] = model_config_type(
                model_id=selected_model,
                provider="openai",
                provider_kwargs={
                    "api_key": os.getenv("LANGEXTRACT_API_KEY", "local"),
                    "base_url": os.getenv("LANGEXTRACT_BASE_URL", "http://host.docker.internal:8090/v1"),
                    # NOTE: OpenAILanguageModel._build_chat_completions_params() reads
                    # config['max_output_tokens'], not 'max_tokens' -- confirmed by reading
                    # langextract's provider source directly (2026-09-04 DOC-10 investigation).
                    # The old 'max_tokens' key was silently dropped on every call; the request
                    # went out with no token limit at all rather than the intended cap.
                    "max_output_tokens": extraction_max_tokens,
                    "reasoning_format": "none",
                    "reasoning_budget": extraction_reasoning_budget,
                    "chat_template_kwargs": {"enable_thinking": False},
                    "seed": 1729,
                    "top_p": 1.0,
                    "reasoning_effort": "none",
                    "cache_prompt": False,
                },
            )
        else:
            extract_kwargs["model_id"] = selected_model
            extract_kwargs["model_url"] = os.getenv("LANGEXTRACT_BASE_URL", "http://host.docker.internal:8090/v1")
        # See the matching comment in _native_grounded_extractions() above: same multi-turn fix.
        try:
            legacy._set_grounded_extraction_context(extract_kwargs["prompt_description"], examples)
            result = getattr(extract_fn, "extract", extract_fn)(**extract_kwargs)
        finally:
            legacy._clear_grounded_extraction_context()
    except Exception as error:
        legacy._grounded_extraction_error = f"{type(error).__name__}: {str(error)[:240]}"
        return []

    extracted: list[dict[str, Any]] = []
    for item in (getattr(result, "extractions", None) or [])[:50]:
        normalized = normalize_langextract_extraction(item)
        interval = normalized.get("char_interval")
        extraction_text = normalized.get("extraction_text")
        if not extraction_text or interval is None:
            continue
        start_pos = int(interval["start_pos"])
        end_pos = int(interval["end_pos"])
        if start_pos < 0 or end_pos <= start_pos or end_pos > len(text):
            continue
        # Explicit exact-match check (see docstring) -- normalize_langextract_extraction()
        # alone doesn't enforce this for every alignment_status; DocumentationFactV1 requires it.
        if text[start_pos:end_pos] != str(extraction_text):
            continue
        attributes = normalized.get("attributes") or {}
        extraction_class = str(normalized.get("extraction_class") or "DOCUMENTATION_FACT").upper()
        subject = str(attributes.get("subject") or "").strip()
        predicate = str(attributes.get("predicate") or "").strip()
        obj = str(attributes.get("object") or "").strip()
        api_symbol = str(attributes.get("apiSymbol") or attributes.get("api_symbol") or "").strip()
        if extraction_class == "API_RULE" and not api_symbol:
            continue
        if extraction_class != "API_RULE" and (not subject or not predicate or not obj):
            continue
        try:
            confidence = float(attributes.get("confidence", 0.0))
        except (TypeError, ValueError):
            confidence = 0.0
        confidence = max(0.0, min(1.0, confidence))
        try:
            custom_attributes = _validate_custom_attributes(attributes.get("customAttributes") or {})
        except ValueError:
            continue
        extracted.append({
            "extraction_class": extraction_class,
            "subject": subject,
            "predicate": predicate,
            "object": obj,
            "statement": str(attributes.get("statement") or "").strip(),
            "evidence_text": str(extraction_text),
            "start_char": start_pos,
            "end_char": end_pos,
            "start_byte": len(text[:start_pos].encode("utf-8")),
            "end_byte": len(text[:end_pos].encode("utf-8")),
            "confidence": confidence,
            "custom_attributes": custom_attributes,
            "api_symbol": api_symbol,
            "version_range": str(attributes.get("versionRange") or attributes.get("version_range") or "").strip(),
            "condition": str(attributes.get("condition") or "").strip(),
            "recommendation": str(attributes.get("recommendation") or "").strip(),
            "parameter_name": attributes.get("parameterName", attributes.get("parameter_name")),
            "expected_value": attributes.get("expectedValue", attributes.get("expected_value")),
        })
    return extracted


class DocumentationFactRequestV1(BaseModel):
    """Input to /extract/documentation-facts. sourceUrl/sourceRevision/productVersion bind
    the caller's DocCoordinateV1 identity through -- this route never invents identity."""

    text: str = Field(..., min_length=1, max_length=200_000)
    source_url: str = Field(..., alias="sourceUrl", min_length=1)
    source_revision: str = Field(..., alias="sourceRevision", min_length=1)
    product_version: str = Field(default="", alias="productVersion")
    model_id: Optional[str] = None

    model_config = {"populate_by_name": True}


class DocumentationFactV1(BaseModel):
    """design.md's DocumentationFactV1 -- source-grounded, never canonical on its own."""

    schema_: str = Field(default="atlas.documentation-fact.v1", alias="schema")
    subject: str
    predicate: str
    object: str
    statement: str
    evidence_text: str = Field(alias="evidenceText")
    source_url: str = Field(alias="sourceUrl")
    source_revision: str = Field(alias="sourceRevision")
    start_char: int = Field(alias="startChar")
    end_char: int = Field(alias="endChar")
    start_byte: int = Field(alias="startByte", ge=0)
    end_byte: int = Field(alias="endByte", ge=1)
    alignment_status: Literal["MATCH_EXACT", "MATCH_FUZZY", "MATCH_LESSER"] = Field(
        default="MATCH_EXACT", alias="alignmentStatus"
    )
    product_version: str = Field(alias="productVersion")
    confidence: float = Field(ge=0.0, le=1.0)
    extraction_method: str = Field(default="LANGEXTRACT_OPENAI_COMPATIBLE", alias="extractionMethod")
    custom_attributes_version: Literal["atlas.langextract-custom-attributes.v1"] = Field(
        default=CUSTOM_ATTRIBUTES_SCHEMA, alias="customAttributesVersion"
    )
    custom_attributes: dict[str, str | int | float | bool | None] = Field(
        default_factory=dict, alias="customAttributes"
    )
    canonical_authority: bool = Field(default=False, alias="canonicalAuthority")

    @field_validator("custom_attributes")
    @classmethod
    def validate_custom_attributes(cls, value: Any) -> dict[str, str | int | float | bool | None]:
        return _validate_custom_attributes(value)

    model_config = {"populate_by_name": True}


class ApiRuleV1(BaseModel):
    """Source-grounded documentation-to-code guidance; never canonical by itself."""

    schema_: str = Field(default="atlas.api-rule.v1", alias="schema")
    api_symbol: str = Field(alias="apiSymbol")
    version_range: str = Field(alias="versionRange")
    condition: str
    recommendation: str
    parameter_name: Optional[str] = Field(default=None, alias="parameterName")
    expected_value: Optional[str] = Field(default=None, alias="expectedValue")
    evidence_span: dict[str, Any] = Field(alias="evidenceSpan")
    confidence: float = Field(ge=0.0, le=1.0)
    custom_attributes_version: Literal["atlas.langextract-custom-attributes.v1"] = Field(default=CUSTOM_ATTRIBUTES_SCHEMA, alias="customAttributesVersion")
    custom_attributes: dict[str, str | int | float | bool | None] = Field(default_factory=dict, alias="customAttributes")

    @field_validator("custom_attributes")
    @classmethod
    def validate_custom_attributes(cls, value: Any) -> dict[str, str | int | float | bool | None]:
        return _validate_custom_attributes(value)

    canonical_authority: bool = Field(default=False, alias="canonicalAuthority")

    model_config = {"populate_by_name": True}


class DocumentationFactResponseV1(BaseModel):
    facts: list[DocumentationFactV1]
    api_rules: list[ApiRuleV1] = Field(default_factory=list, alias="apiRules")
    model_id: Optional[str] = Field(default=None, alias="modelId")
    provider: str = "openai-compatible"
    producer_revision: str = Field(default="", alias="producerRevision")
    input_hash: str = Field(default="", alias="inputHash")
    output_hash: str = Field(default="", alias="outputHash")
    generation_controls: dict[str, Any] = Field(default_factory=dict, alias="generationControls")
    alignment_summary: dict[str, int] = Field(default_factory=dict, alias="alignmentSummary")
    canonical_authority: bool = Field(default=False, alias="canonicalAuthority")
    error: Optional[str] = None

    model_config = {"populate_by_name": True}


def _utf8_span(source: str, start_char: int, end_char: int) -> tuple[int, int] | None:
    """Return an exact UTF-8 byte span for a Python character interval."""

    if start_char < 0 or end_char <= start_char or end_char > len(source):
        return None
    start_byte = len(source[:start_char].encode("utf-8"))
    end_byte = len(source[:end_char].encode("utf-8"))
    source_bytes = source.encode("utf-8")
    if source_bytes[start_byte:end_byte].decode("utf-8") != source[start_char:end_char]:
        return None
    return start_byte, end_byte


def _source_revision_is_consistent(source: str, source_revision: str) -> bool:
    """Verify revisions when they use the repository's explicit SHA-256 form.

    Other revision authorities are preserved, but cannot be recomputed by this
    sidecar because it has no registry lookup; they remain caller-owned.
    """

    if source_revision.startswith("sha256:"):
        return source_revision == f"sha256:{hashlib.sha256(source.encode('utf-8')).hexdigest()}"
    return bool(source_revision.strip())


def _line_span_to_utf8_byte_offsets(source: str, start_line: int, end_line: int) -> tuple[int, int]:
    """Convert the legacy character-based line fallback into UTF-8 offsets."""

    char_start, char_end = legacy._line_span_to_offsets(source, start_line, end_line)
    return (
        len(source[:char_start].encode("utf-8")),
        len(source[:char_end].encode("utf-8")),
    )


def _structural_symbol_name(value: Any) -> str | None:
    """Keep declaration identifiers while excluding module/string labels."""

    if value is None:
        return None
    name = str(value).strip()
    if not name or name == "<anonymous>":
        return None
    if len(name) >= 2 and name[0] in {"'", '"', "`"} and name[-1] == name[0]:
        return None
    if name[0] in {"{", "["}:
        return None
    return name


# treesitter-chunker's own `kind` field for a `variable_declarator`/similar
# declarator node is a generic "fragment" label -- it does not inspect the
# initializer, so `const handleError = (...) => {...}` and
# `const handleError = 5` both report the same raw kind. This mirrors the
# semantic check the challenger AST provider (node-tree-sitter-challenger)
# already performs by inspecting the declarator's value node, without
# requiring a second full tree-sitter parse: it inspects the declarator's own
# already-known byte span text for a function-valued initializer.
_FUNCTION_INITIALIZER_RE = re.compile(
    r"=\s*(?:export\s+)?(?:async\s+)?(?:function\b|\([^()]*\)\s*(?::[^={]+)?\s*=>|[A-Za-z_$][\w$]*\s*=>)"
)
_DECLARATOR_NODE_TYPES = frozenset({"variable_declarator", "lexical_declaration", "variable_declaration"})


def _declarator_kind_override(node_type: str, span_text: str) -> str | None:
    """Return 'function_declarator' when a declarator's initializer is a
    function/arrow-function, so `_structural_kind()`'s substring match on
    'function' classifies it correctly. Returns None (no override) for
    anything that isn't a declarator node or doesn't match the pattern --
    never downgrades an already-specific node_type."""

    if node_type not in _DECLARATOR_NODE_TYPES:
        return None
    if _FUNCTION_INITIALIZER_RE.search(span_text):
        return "function_declarator"
    return None


def _syntax_signature_and_ancestry(
    source_bytes: bytes,
    node_index: dict[str, tuple[list[int], list[Any]]],
    node_type: str,
    start_byte: int,
    end_byte: int,
    name: str | None,
) -> tuple[str | None, list[dict[str, Any]]]:
    indexed = node_index.get(node_type)
    if indexed is None:
        return None, []
    starts, candidates = indexed
    matches = []
    candidate_index = bisect_left(starts, start_byte)
    while candidate_index < len(candidates) and starts[candidate_index] <= end_byte:
        node = candidates[candidate_index]
        if int(getattr(node, "end_byte", -1)) <= end_byte:
            name_node = node.child_by_field_name("name") if hasattr(node, "child_by_field_name") else None
            observed_name = source_bytes[name_node.start_byte:name_node.end_byte].decode("utf-8") if name_node else None
            if name is None or observed_name == name:
                matches.append(node)
        candidate_index += 1
    if len(matches) != 1:
        return None, []

    node = matches[0]
    body = node.child_by_field_name("body") if hasattr(node, "child_by_field_name") else None
    if body is None and node_type in _DECLARATOR_NODE_TYPES:
        descendants = list(getattr(node, "children", []))
        while descendants and body is None:
            child = descendants.pop()
            if str(getattr(child, "type", "")) in {"arrow_function", "function_expression", "function"}:
                body = child.child_by_field_name("body") if hasattr(child, "child_by_field_name") else None
            descendants.extend(reversed(list(getattr(child, "children", []))))
    signature_text = None
    if body is not None and node.start_byte <= body.start_byte <= node.end_byte:
        signature_text = source_bytes[node.start_byte:body.start_byte].decode("utf-8")

    ancestors = []
    ancestor = getattr(node, "parent", None)
    while ancestor is not None and getattr(ancestor, "parent", None) is not None:
        ancestors.append({
            "node_type": str(ancestor.type),
            "start_byte": int(ancestor.start_byte),
            "end_byte": int(ancestor.end_byte),
        })
        ancestor = ancestor.parent
    ancestors.reverse()
    return signature_text, ancestors


def _index_syntax_nodes(root: Any) -> dict[str, tuple[list[int], list[Any]]]:
    nodes_by_type: dict[str, list[Any]] = {}
    stack = [root]
    while stack:
        node = stack.pop()
        nodes_by_type.setdefault(str(getattr(node, "type", "")), []).append(node)
        stack.extend(reversed(list(getattr(node, "children", []))))
    indexed: dict[str, tuple[list[int], list[Any]]] = {}
    for node_type, nodes in nodes_by_type.items():
        nodes.sort(key=lambda node: (int(getattr(node, "start_byte", -1)), int(getattr(node, "end_byte", -1))))
        indexed[node_type] = ([int(node.start_byte) for node in nodes], nodes)
    return indexed


def _cst_concrete_token_spans_v1(
    source_bytes: bytes,
    node_index: dict[str, tuple[list[int], list[Any]]],
    node_type: str,
    start_byte: int,
    end_byte: int,
    name: str | None,
) -> tuple[list[CstConcreteTokenSpanV1], Literal["COMPLETE", "TRUNCATED", "UNAVAILABLE"]]:
    """Return concrete leaf spans only when an exact Tree-sitter node matches.

    The node is selected by parser node type and original byte span, with a
    name check when the parser exposes a name field. AST-derived labels alone
    never create CST tokens. Output is capped per chunk and explicitly marked
    TRUNCATED when the cap is reached.
    """

    indexed = node_index.get(node_type)
    if indexed is None:
        return [], "UNAVAILABLE"
    starts, candidates = indexed
    matches = []
    candidate_index = bisect_left(starts, start_byte)
    while candidate_index < len(candidates) and starts[candidate_index] == start_byte:
        node = candidates[candidate_index]
        if int(getattr(node, "end_byte", -1)) == end_byte:
            name_node = node.child_by_field_name("name") if hasattr(node, "child_by_field_name") else None
            observed_name = source_bytes[name_node.start_byte:name_node.end_byte].decode("utf-8") if name_node else None
            if name is None or observed_name == name:
                matches.append(node)
        candidate_index += 1
    if len(matches) != 1:
        return [], "UNAVAILABLE"

    spans: list[CstConcreteTokenSpanV1] = []
    stack = [matches[0]]
    truncated = False
    while stack:
        node = stack.pop()
        children = list(getattr(node, "children", []))
        if children:
            stack.extend(reversed(children))
            continue
        token_start = int(getattr(node, "start_byte", -1))
        token_end = int(getattr(node, "end_byte", -1))
        if token_start < start_byte or token_end <= token_start or token_end > end_byte:
            continue
        if not _is_utf8_boundary(source_bytes, token_start) or not _is_utf8_boundary(source_bytes, token_end):
            continue
        if len(spans) >= MAX_CST_TOKEN_SPANS_PER_CHUNK:
            truncated = True
            break
        spans.append(CstConcreteTokenSpanV1(
            node_type=str(getattr(node, "type", "")),
            byte_start=token_start,
            byte_end=token_end,
            is_named=bool(getattr(node, "is_named", False)),
            text_sha256=hashlib.sha256(source_bytes[token_start:token_end]).hexdigest(),
        ))
    return spans, "TRUNCATED" if truncated else "COMPLETE"


def _parser_observation(root: Any, indexed: dict[str, tuple[list[int], list[Any]]], source_bytes: bytes) -> Optional[AstParserObservationV1]:
    if root is None or not isinstance(getattr(root, "has_error", None), bool) or not indexed:
        return None
    missing_count = 0
    for _, nodes in indexed.values():
        for node in nodes:
            missing = getattr(node, "is_missing", None)
            if not isinstance(missing, bool):
                return None
            missing_count += int(missing)
    return AstParserObservationV1(
        schema="atlas.ast.parser-observation.v1",
        source_sha256=hashlib.sha256(source_bytes).hexdigest(),
        utf8_byte_length=len(source_bytes),
        root_has_error=root.has_error,
        error_node_count=len(indexed.get("ERROR", ([], []))[1]),
        missing_node_count=missing_count,
    )


def _byte_offset_line_column(source_bytes: bytes, line_starts: list[int], offset: int) -> tuple[int, int]:
    bounded = max(0, min(int(offset), len(source_bytes)))
    line_index = bisect_right(line_starts, bounded) - 1
    column = len(source_bytes[line_starts[line_index]:bounded].decode("utf-8", errors="ignore"))
    return line_index + 1, column


def _raw_chunk_file(source: str, language: str, file_path: str) -> tuple[list[Any], bool]:
    """Return raw chunks plus whether logical identity_path was honored.

    The temporary parser input is written as exact UTF-8 bytes. This is
    intentional: Consiliency/Tree-sitter spans are byte coordinates, so text
    mode newline translation (notably CRLF -> LF on Windows) would make the
    returned offsets refer to bytes different from the request source.

    If an older treesitter-chunker API rejects ``identity_path`` we may still
    return structural evidence for search/diagnostics, but the response is
    explicitly degraded so Graphify cannot allow GIS promotion from potentially
    tempfile-affine upstream IDs.
    """

    module = legacy.TREESITTER_CHUNKER_MODULE
    chunk_file = getattr(module, "chunk_file", None) if module is not None else None
    if not callable(chunk_file):
        return [], False

    suffix_map = {
        "tsx": ".tsx",
        "typescriptreact": ".tsx",
        "typescript": ".ts",
        "javascript": ".js",
        "javascriptreact": ".jsx",
        "python": ".py",
        "rust": ".rs",
        "go": ".go",
        "java": ".java",
    }
    suffix = suffix_map.get(language.lower(), Path(file_path).suffix or ".txt")
    temp_path: Optional[str] = None
    try:
        with tempfile.NamedTemporaryFile(mode="wb", suffix=suffix, delete=False) as handle:
            handle.write(source.encode("utf-8"))
            temp_path = handle.name
        try:
            return (
                list(
                    chunk_file(
                        temp_path,
                        language,
                        extract_metadata=True,
                        include_retrieval_metadata=True,
                        # Logical repository path is required for stable upstream
                        # identities; tempfile path must never be treated as proof.
                        identity_path=file_path,
                    )
                    or []
                ),
                True,
            )
        except TypeError:
            return list(chunk_file(temp_path, language=language) or []), False
    finally:
        if temp_path:
            Path(temp_path).unlink(missing_ok=True)


def _raw_chunk_content_bytes(raw: Any) -> bytes | None:
    value = raw.get("content") if isinstance(raw, dict) else getattr(raw, "content", None)
    if value is None:
        value = raw.get("text") if isinstance(raw, dict) else getattr(raw, "text", None)
    if value is None:
        metadata = raw.get("metadata") if isinstance(raw, dict) else getattr(raw, "metadata", None)
        if isinstance(metadata, dict):
            value = metadata.get("content", metadata.get("text"))
    if isinstance(value, bytes):
        return value
    if isinstance(value, str):
        return value.encode("utf-8")
    return None


def _span_line_range(source_bytes: bytes, start: int, end: int) -> tuple[int, int]:
    start_line = source_bytes[:start].count(b"\n") + 1
    body = source_bytes[start:end].rstrip(b"\r\n")
    return start_line, start_line + body.count(b"\n")


def _span_matches_original(
    source_bytes: bytes,
    start: int,
    end: int,
    *,
    content_bytes: bytes | None,
    reported_start_line: int | None,
    reported_end_line: int | None,
    allow_lf_normalized_content: bool = False,
) -> bool:
    if start < 0 or end < start or end > len(source_bytes):
        return False
    if content_bytes is not None:
        source_slice = source_bytes[start:end]
        if source_slice != content_bytes and allow_lf_normalized_content:
            source_slice = source_slice.replace(b"\r\n", b"\n")
        if source_slice != content_bytes:
            return False
    if reported_start_line is not None or reported_end_line is not None:
        actual_start_line, actual_end_line = _span_line_range(source_bytes, start, end)
        if reported_start_line is not None and actual_start_line != reported_start_line:
            return False
        if reported_end_line is not None and actual_end_line != reported_end_line:
            terminal_newline_line_convention = (
                reported_end_line == actual_end_line + 1
                and end == len(source_bytes)
                and source_bytes[start:end].endswith(b"\n")
                and content_bytes is not None
                and source_bytes[start:end] == content_bytes
            )
            if not terminal_newline_line_convention:
                return False
    return True


def _lf_boundary_to_original_map(source_bytes: bytes) -> list[int]:
    """Map LF-normalized byte boundaries back to exact original boundaries."""

    mapping = [0]
    original_index = 0
    while original_index < len(source_bytes):
        if source_bytes[original_index:original_index + 2] == b"\r\n":
            original_index += 2
        else:
            original_index += 1
        mapping.append(original_index)
    return mapping


def _resolve_original_chunk_span(
    source: str,
    start: int,
    end: int,
    *,
    content_bytes: bytes | None,
    reported_start_line: int | None,
    reported_end_line: int | None,
) -> tuple[int, int, str | None] | None:
    """Validate a native span, or conditionally repair LF offsets onto CRLF bytes.

    ``start``/``end`` may already be original-byte coordinates produced by an
    upstream LF-relative remap (see ``resolve_chunk_byte_span``), in which case
    the byte slice only matches ``content_bytes`` after CRLF->LF normalization.
    ``allow_lf_normalized_content=True`` here is a strict superset of an exact
    match (a slice with no CRLF normalizes to itself), so this never accepts a
    span an exact-match check would have rejected -- it only additionally
    accepts an already-remapped span, avoiding a second, incorrect LF-relative
    reinterpretation of coordinates that are no longer LF-relative.
    """

    source_bytes = source.encode("utf-8")
    if _span_matches_original(
        source_bytes,
        start,
        end,
        content_bytes=content_bytes,
        reported_start_line=reported_start_line,
        reported_end_line=reported_end_line,
        allow_lf_normalized_content=True,
    ):
        return start, end, None

    if b"\r\n" not in source_bytes:
        return None

    normalized_bytes = source_bytes.replace(b"\r\n", b"\n")
    if start < 0 or end < start or end > len(normalized_bytes):
        return None

    boundary_map = _lf_boundary_to_original_map(source_bytes)
    if end >= len(boundary_map):
        return None
    remapped_start = boundary_map[start]
    remapped_end = boundary_map[end]
    if (remapped_start, remapped_end) == (start, end):
        return None
    if not _span_matches_original(
        source_bytes,
        remapped_start,
        remapped_end,
        content_bytes=content_bytes,
        reported_start_line=reported_start_line,
        reported_end_line=reported_end_line,
        allow_lf_normalized_content=True,
    ):
        return None
    return remapped_start, remapped_end, "CONSILIENCY_LF_OFFSET_REMAP"


def _diagnostics_have_errors(diagnostics: list[str]) -> bool:
    return bool(legacy._fatal_structural_diagnostics(diagnostics))


def _cpp_include_chunks(source: str) -> list[dict[str, Any]]:
    if not legacy.TREE_SITTER_AVAILABLE or legacy.get_parser is None:
        return []
    try:
        source_bytes = source.encode("utf-8")
        root = legacy.get_parser("cpp").parse(source_bytes).root_node
    except Exception:
        return []

    chunks: list[dict[str, Any]] = []
    stack = [root]
    while stack:
        node = stack.pop()
        stack.extend(reversed(list(getattr(node, "named_children", []))))
        if getattr(node, "type", None) != "preproc_include":
            continue
        path_node = node.child_by_field_name("path")
        if path_node is None:
            continue
        start = int(node.start_byte)
        end = int(node.end_byte)
        try:
            path_value = source_bytes[int(path_node.start_byte):int(path_node.end_byte)].decode("utf-8")
            content = source_bytes[start:end]
        except (UnicodeDecodeError, ValueError):
            continue
        if path_node.type == "string_literal" and len(path_value) >= 2 and path_value[0] == '"' and path_value[-1] == '"':
            specifier = path_value[1:-1]
        elif path_node.type == "system_lib_string" and len(path_value) >= 2 and path_value[0] == "<" and path_value[-1] == ">":
            specifier = path_value[1:-1]
        else:
            continue
        if not specifier or end <= start:
            continue
        chunks.append({
            "node_type": "preproc_include",
            "byte_start": start,
            "byte_end": end,
            "content": content,
            "metadata": {"imports": [specifier]},
        })
    return chunks


def _native_ast_evidence(req: legacy.AstChunkRequest) -> AstEvidenceResponseV2:
    diagnostics: list[str] = []
    language, language_error = legacy._resolve_ast_language(req.language, req.file_path)
    engine_version = legacy._package_version(
        "treesitter-chunker",
        "treesitter_chunker",
        "tree_sitter_chunker",
        "chunker",
    ) or "unknown"
    response_engine = "treesitter-chunker"
    response_engine_version = engine_version
    used_tree_sitter_fallback = False

    if language_error:
        return AstEvidenceResponseV2(
            schema="atlas.ast.evidence.v1",
            engine="treesitter-chunker",
            engine_version=engine_version,
            language=language,
            file_path=req.file_path,
            source_ref=req.source_ref,
            source_revision=req.source_revision,
            workspace_revision=req.workspace_revision,
            chunks=[],
            diagnostics=[language_error],
            error_tag="UnsupportedLanguageError",
            syntax_status="RECOVERED_WITH_ERRORS",
            # Fail closed: an unsupported language is an incomplete scan, never a complete empty one.
            scan_completeness="PARTIAL_AST_FAILED",
            scan_failure=language_error,
        )

    if not legacy.TREESITTER_CHUNKER_AVAILABLE:
        return AstEvidenceResponseV2(
            schema="atlas.ast.evidence.v1",
            engine="unavailable",
            engine_version="unknown",
            language=language,
            file_path=req.file_path,
            source_ref=req.source_ref,
            source_revision=req.source_revision,
            workspace_revision=req.workspace_revision,
            chunks=[],
            diagnostics=["treesitter-chunker is unavailable; no replacement evidence was produced"],
            error_tag="ChunkingError",
            syntax_status="RECOVERED_WITH_ERRORS",
            scan_completeness="PARTIAL_AST_FAILED",
            scan_failure="treesitter-chunker unavailable",
        )

    identity_path_preserved = False
    scan_failure: Optional[str] = None
    try:
        raw_chunks, identity_path_preserved = _raw_chunk_file(req.source, language, req.file_path)
    except Exception as exc:
        raw_chunks = []
        scan_failure = f"{type(exc).__name__}: {exc}"
        diagnostics.append(f"ChunkingError: treesitter-chunker extraction failed: {exc}")

    if language == "cpp":
        existing_include_spans = {
            (normalized.get("byte_start"), normalized.get("byte_end"), specifier)
            for raw in raw_chunks
            for normalized in [normalize_treesitter_chunker_chunk(raw)]
            for specifier in normalized.get("imports", [])
        }
        for include_chunk in _cpp_include_chunks(req.source):
            normalized = normalize_treesitter_chunker_chunk(include_chunk)
            for specifier in normalized.get("imports", []):
                key = (normalized.get("byte_start"), normalized.get("byte_end"), specifier)
                if key not in existing_include_spans:
                    raw_chunks.append(include_chunk)
                    existing_include_spans.add(key)

    if language == "cpp":
        existing_spans = {
            (int(normalized.get("byte_start")), int(normalized.get("byte_end")), normalized.get("name"))
            for raw in raw_chunks
            for normalized in [normalize_treesitter_chunker_chunk(raw)]
            if normalized.get("byte_start") is not None
            and normalized.get("byte_end") is not None
        }
        for declaration in legacy._cpp_function_declaration_chunks(req.source):
            key = (int(declaration.start), int(declaration.end), declaration.symbol)
            if key in existing_spans:
                continue
            raw_chunks.append({
                "node_type": "function_declaration",
                "name": declaration.symbol,
                "byte_start": int(declaration.start),
                "byte_end": int(declaration.end),
                "content": req.source.encode("utf-8")[declaration.start:declaration.end],
                "calls": [],
                "imports": [],
                "exports": [],
                "dependencies": [],
            })
            existing_spans.add(key)
    if language == "svelte":
        existing_spans = {
            (int(normalized.get("byte_start")), int(normalized.get("byte_end")), normalized.get("name"))
            for raw in raw_chunks
            for normalized in [normalize_treesitter_chunker_chunk(raw)]
            if normalized.get("byte_start") is not None
            and normalized.get("byte_end") is not None
        }
        file_id_hex = hashlib.sha1(req.file_path.replace("\\", "/").encode("utf-8")).hexdigest()
        for template_chunk in legacy._svelte_template_chunks(req.source):
            key = (int(template_chunk.start), int(template_chunk.end), template_chunk.symbol)
            if key in existing_spans:
                continue
            chunk_seed = (
                f"{req.file_path.replace(chr(92), '/')}|{template_chunk.kind}|"
                f"{template_chunk.symbol or ''}|{int(template_chunk.start)}:{int(template_chunk.end)}"
            )
            chunk_id_hex = hashlib.sha1(chunk_seed.encode("utf-8")).hexdigest()
            raw_chunks.append({
                "chunk_id": chunk_id_hex,
                "node_id": chunk_id_hex,
                "file_id": file_id_hex,
                "node_type": template_chunk.kind,
                "name": template_chunk.symbol,
                "byte_start": int(template_chunk.start),
                "byte_end": int(template_chunk.end),
                "content": req.source.encode("utf-8")[template_chunk.start:template_chunk.end],
                "calls": [],
                "imports": [],
                "exports": [],
                "dependencies": [],
                "metadata": template_chunk.metadata,
            })
            existing_spans.add(key)

    # Svelte script blocks: the chunker returns only `script_element`. Chunk the masked script
    # view, which keeps every byte offset, so these spans index the original .svelte file.
    script_languages: dict[tuple[int, int], str] = {}
    script_view = legacy._svelte_script_view(req.source) if language == "svelte" else None
    if script_view:
        known = set()
        for raw in raw_chunks:
            normalized = normalize_treesitter_chunker_chunk(raw)
            known.add((normalized.get("byte_start"), normalized.get("byte_end")))
        source_utf8 = req.source.encode("utf-8")
        normalized_path = req.file_path.replace("\\", "/")
        file_id_hex = hashlib.sha1(normalized_path.encode("utf-8")).hexdigest()
        try:
            script_chunks = legacy._code_chunks_tree_sitter(*script_view)
        except Exception as exc:
            script_chunks = []
            diagnostics.append(f"ChunkingError: svelte script extraction failed: {exc}")
        for script_chunk in script_chunks:
            start, end = int(script_chunk.start), int(script_chunk.end)
            if (start, end) in known:
                continue
            known.add((start, end))
            script_languages[(start, end)] = script_view[1]
            seed = f"{normalized_path}|{script_chunk.kind}|{script_chunk.symbol or ''}|{start}:{end}"
            chunk_id_hex = hashlib.sha1(seed.encode("utf-8")).hexdigest()
            metadata = script_chunk.metadata or {}
            raw_chunks.append({
                "chunk_id": chunk_id_hex,
                "node_id": chunk_id_hex,
                "file_id": file_id_hex,
                "node_type": script_chunk.kind,
                "name": script_chunk.symbol,
                "byte_start": start,
                "byte_end": end,
                "content": source_utf8[start:end],
                **{key: list(metadata.get(key) or []) for key in ("calls", "imports", "exports", "dependencies")},
            })

    if raw_chunks and not identity_path_preserved:
        diagnostics.append(
            "CONSILIENCY_IDENTITY_PATH_UNPROVEN: chunker API rejected identity_path; upstream IDs may be tempfile-affine and are not promotable"
        )

    source_bytes = req.source.encode("utf-8")
    line_starts = [0]
    line_starts.extend(index + 1 for index, byte in enumerate(source_bytes) if byte == 0x0A)
    diagnostics.extend(legacy._parser_degradations(language))
    diagnostics.extend(legacy._syntax_diagnostics(req.source, language))
    syntax_root = None
    syntax_node_index: dict[str, tuple[list[int], list[Any]]] = {}
    if legacy.TREE_SITTER_AVAILABLE and legacy.get_parser is not None:
        try:
            syntax_root = legacy.get_parser(language).parse(source_bytes).root_node
            syntax_node_index = _index_syntax_nodes(syntax_root)
        except Exception:
            diagnostics.append("Tree-sitter signature and ancestry extraction unavailable")
    if not raw_chunks and syntax_root is not None and not legacy._fatal_structural_diagnostics(diagnostics):
        used_tree_sitter_fallback = True
        response_engine = "tree-sitter-language-pack"
        response_engine_version = legacy._package_version(
            "tree-sitter-language-pack",
            "tree_sitter_language_pack",
        ) or "unknown"
        for node in getattr(syntax_root, "children", []):
            if not getattr(node, "is_named", True):
                continue
            start = int(getattr(node, "start_byte", -1))
            end = int(getattr(node, "end_byte", -1))
            if start < 0 or end <= start or end > len(source_bytes):
                continue
            raw_chunks.append({
                "node_type": str(getattr(node, "type", "node")),
                "byte_start": start,
                "byte_end": end,
                "content": source_bytes[start:end],
            })
        if used_tree_sitter_fallback and not raw_chunks:
            diagnostics.append("Tree-sitter fallback produced no named root nodes")
            scan_failure = scan_failure or "NO_STRUCTURAL_CHUNKS"
    evidence_chunks: list[AstEvidenceChunkV2] = []
    dependencies_by_chunk: list[list[str]] = []
    cst_parser_engine = "tree-sitter-language-pack" if syntax_root is not None else None
    cst_parser_version = (
        legacy._package_version("tree-sitter-language-pack", "tree_sitter_language_pack")
        if syntax_root is not None
        else None
    )

    for raw in raw_chunks:
        normalized = normalize_treesitter_chunker_chunk(raw)
        start = normalized.get("byte_start")
        end = normalized.get("byte_end")
        start_line = normalized.get("start_line")
        end_line = normalized.get("end_line")
        if start is None or end is None:
            if start_line is None or end_line is None:
                diagnostics.append("ChunkingError: chunk missing both byte and line spans")
                continue
            start, end = _line_span_to_utf8_byte_offsets(req.source, int(start_line), int(end_line))
        else:
            span = resolve_chunk_byte_span(req.source, raw, int(start), int(end))
            if span.mode == "INVALID":
                diagnostics.append(
                    "ChunkingError: explicit treesitter-chunker byte span does not match original UTF-8 bytes or LF-compatibility mapping"
                )
                continue
            if span.mode == "LF_COMPAT_REMAPPED":
                diagnostics.append(
                    "CONSILIENCY_LF_BYTE_SPAN_REMAPPED: explicit chunk span was LF-relative and was mapped back to original UTF-8 bytes"
                )
            start, end = span.start_byte, span.end_byte
            resolved_span = _resolve_original_chunk_span(
                req.source,
                int(start),
                int(end),
                content_bytes=_raw_chunk_content_bytes(raw),
                reported_start_line=int(start_line) if start_line is not None else None,
                reported_end_line=int(end_line) if end_line is not None else None,
            )
            if resolved_span is None:
                identity = normalized.get("upstream_chunk_id") or normalized.get("upstream_node_id") or normalized.get("name") or "unknown"
                diagnostics.append(
                    f"ChunkingError: CONSILIENCY_BYTE_SPAN_INVALID:{identity}: explicit byte span does not reproduce original request bytes"
                )
                continue
            start, end, repair = resolved_span
            if repair is not None:
                identity = normalized.get("upstream_chunk_id") or normalized.get("upstream_node_id") or normalized.get("name") or "unknown"
                diagnostics.append(f"{repair}:{identity}:{int(normalized.get('byte_start'))}-{int(normalized.get('byte_end'))}->{start}-{end}")

        start = max(0, int(start))
        end = max(start, int(end))
        start_row, start_column = _byte_offset_line_column(source_bytes, line_starts, start)
        end_row, end_column = _byte_offset_line_column(source_bytes, line_starts, end)
        node_type = str(normalized.get("node_type") or "fragment")
        span_text = source_bytes[start:end].decode("utf-8", errors="ignore")
        kind_node_type = _declarator_kind_override(node_type, span_text) or node_type
        if node_type == "preproc_include":
            kind_node_type = "import_directive"
        signature_text, syntax_ancestry = (None, [])
        if syntax_root is not None:
            signature_text, syntax_ancestry = _syntax_signature_and_ancestry(
                source_bytes,
                syntax_node_index,
                node_type,
                start,
                end,
                _structural_symbol_name(normalized.get("name")),
            )
        cst_token_spans, cst_token_span_status = _cst_concrete_token_spans_v1(
            source_bytes,
            syntax_node_index,
            node_type,
            start,
            end,
            _structural_symbol_name(normalized.get("name")),
        ) if syntax_root is not None and cst_parser_version not in (None, "unknown") else ([], "UNAVAILABLE")

        evidence_chunks.append(
            AstEvidenceChunkV2(
                upstream_chunk_id=normalized.get("upstream_chunk_id"),
                upstream_node_id=normalized.get("upstream_node_id"),
                upstream_file_id=normalized.get("upstream_file_id"),
                upstream_symbol_id=normalized.get("upstream_symbol_id"),
                node_type=node_type,
                kind=legacy._structural_kind(kind_node_type),
                name=_structural_symbol_name(normalized.get("name")),
                parent_route=list(normalized.get("parent_route") or []),
                parent_context=normalized.get("parent_context"),
                signature_text=signature_text,
                syntax_ancestry=syntax_ancestry,
                cst_token_spans=cst_token_spans,
                cst_token_span_status=cst_token_span_status,
                cst_parser_engine=cst_parser_engine if cst_token_span_status != "UNAVAILABLE" else None,
                cst_parser_version=cst_parser_version if cst_token_span_status != "UNAVAILABLE" else None,
                start_byte=start,
                end_byte=end,
                start_line=start_row,
                start_column=start_column,
                end_line=end_row,
                end_column=end_column,
                calls=list(normalized.get("calls") or []),
                imports=list(normalized.get("imports") or []),
                exports=list(normalized.get("exports") or []),
            )
        )
        dependencies_by_chunk.append(list(normalized.get("dependencies") or []))

    if not evidence_chunks:
        if not used_tree_sitter_fallback:
            diagnostics.append("treesitter-chunker returned no structural chunks")
            scan_failure = scan_failure or "NO_STRUCTURAL_CHUNKS"

    edges: list[legacy.AstEvidenceEdge] = []
    seen_edges: set[tuple[str, str, str, int]] = set()
    file_key = next((chunk.upstream_file_id for chunk in evidence_chunks if chunk.upstream_file_id), None)
    if not file_key:
        file_key = "file:" + req.file_path.replace("\\", "/")

    def add_edge(
        source_key: str,
        target_key: str,
        edge_type: Literal["DEFINES", "IMPORTS", "EXPORTS", "CALLS", "REFERENCES"],
        chunk: AstEvidenceChunkV2,
        *,
        resolved: bool,
        resolution: str,
        occurrence_map: dict[str, list[tuple[int, int]]] | None = None,
        occurrence_byte_spans: dict[str, list[tuple[int, int]]] | None = None,
    ) -> None:
        candidate = (source_key, target_key, edge_type, chunk.start_line)
        if candidate in seen_edges:
            return
        seen_edges.add(candidate)
        # CSGR-3 (2026-08-29): additive only — evidence_start_line/column below remain the
        # chunk's own boundary, unchanged, exactly as before. occurrence_positions is a NEW
        # optional field carrying every real per-occurrence position found by re-parsing this
        # chunk, converted to file-absolute. None when not computed or the name genuinely wasn't
        # found by the re-parse (a real possibility — e.g. a call inside a nested chunk that
        # this chunk's own text doesn't include); never raises.
        occurrence_positions: list[list[int]] | None = None
        if occurrence_map is not None:
            raw_positions = occurrence_map.get(target_key)
            if raw_positions:
                occurrence_positions = [
                    list(occurrence_to_absolute_position(chunk.start_line, chunk.start_column, row, column))
                    for row, column in raw_positions
                ]
        edges.append(
            legacy.AstEvidenceEdge(
                from_evidence_key=source_key,
                to_evidence_key=target_key,
                type=edge_type,
                evidence_start_line=chunk.start_line,
                evidence_start_column=chunk.start_column,
                evidence_end_line=chunk.end_line,
                evidence_end_column=chunk.end_column,
                resolved=resolved,
                resolution=resolution,
                occurrence_positions=occurrence_positions,
                occurrence_byte_spans=(
                    [[chunk.start_byte + start, chunk.start_byte + end] for start, end in occurrence_byte_spans.get(target_key, [])]
                    if occurrence_byte_spans is not None and edge_type == "CALLS"
                    else None
                ),
            )
        )

    source_utf8_bytes = req.source.encode("utf-8")
    # treesitter-chunker lists top-level names as exports with or without `export`.
    exported = legacy._exported_names(req.source, language)
    for index, chunk in enumerate(evidence_chunks):
        structural_key = chunk.upstream_symbol_id or chunk.upstream_node_id or chunk.upstream_chunk_id
        if structural_key and chunk.kind not in {"import", "export"} and chunk.name:
            add_edge(file_key, structural_key, "DEFINES", chunk, resolved=True, resolution="native_chunk")
        source_key = structural_key or file_key
        chunk_deps = dependencies_by_chunk[index] if index < len(dependencies_by_chunk) else []
        # One re-parse per chunk (not per edge) — batches every name this chunk needs into a
        # single find_occurrence_positions() call. Never raises: an unsupported language or parse
        # failure yields an empty map, and every add_edge() call below degrades to
        # occurrence_positions=None exactly as it did before this change.
        chunk_names = [*chunk.imports, *chunk.exports, *chunk.calls, *chunk_deps]
        occurrence_map: dict[str, list[tuple[int, int]]] = {}
        call_span_map: dict[str, list[tuple[int, int]]] = {}
        if chunk_names:
            try:
                chunk_text = source_utf8_bytes[chunk.start_byte:chunk.end_byte].decode("utf-8")
                chunk_language = script_languages.get((chunk.start_byte, chunk.end_byte), language)
                occurrence_map = find_occurrence_positions(chunk_text, chunk_language, chunk_names)
                call_span_map = find_call_expression_byte_spans(chunk_text, chunk_language, chunk.calls)
            except Exception:
                occurrence_map = {}
                call_span_map = {}
        for value in chunk.imports:
            add_edge(file_key, value, "IMPORTS", chunk, resolved=False, resolution="syntax_only", occurrence_map=occurrence_map)
        for value in chunk.exports:
            if exported is not None and value not in exported:
                continue
            add_edge(file_key, value, "EXPORTS", chunk, resolved=False, resolution="syntax_only", occurrence_map=occurrence_map)
        for value in chunk.calls:
            add_edge(
                source_key, value, "CALLS", chunk,
                resolved=False,
                resolution="unresolved_target",
                occurrence_map=occurrence_map,
                occurrence_byte_spans=call_span_map,
            )
        for value in chunk_deps:
            add_edge(source_key, value, "REFERENCES", chunk, resolved=False, resolution="unresolved_target", occurrence_map=occurrence_map)

    if not edges:
        fallback_edges, edge_diagnostics = legacy._symbol_graph_evidence(req.source, language, req.file_path)
        edges.extend(fallback_edges)
        diagnostics.extend(edge_diagnostics)

    if language == "svelte":
        edges.extend(legacy._svelte_handler_edges(req.source, file_key, evidence_chunks))

    span_issues = validate_ast_evidence_byte_spans(evidence_chunks, req.source.encode("utf-8"))
    if span_issues:
        diagnostics.append(f"ChunkingError: AST_SPAN_VALIDATION_FAILED:{span_issues[:8]}")

    fatal_diagnostics = legacy._fatal_structural_diagnostics(diagnostics)
    return AstEvidenceResponseV2(
        schema="atlas.ast.evidence.v1",
        engine=response_engine,
        engine_version=response_engine_version,
        language=language,
        file_path=req.file_path,
        source_ref=req.source_ref,
        source_revision=req.source_revision,
        workspace_revision=req.workspace_revision,
        chunks=evidence_chunks,
        edges=edges,
        diagnostics=diagnostics,
        error_tag="ChunkingError" if fatal_diagnostics else None,
        syntax_status="RECOVERED_WITH_ERRORS" if fatal_diagnostics else "CLEAN",
        scan_completeness="PARTIAL_AST_FAILED" if scan_failure else "COMPLETE",
        scan_failure=scan_failure,
        parser_observation=_parser_observation(syntax_root, syntax_node_index, source_bytes),
        provenance_bindings=build_ast_chunk_provenance_bindings_v1(
            source_ref=req.source_ref,
            source_revision=req.source_revision,
            workspace_revision=req.workspace_revision,
            parser_engine=response_engine,
            parser_version=response_engine_version,
            chunks=evidence_chunks,
            source_bytes=source_bytes,
        ),
    )


@app.get("/health")
def health() -> dict[str, Any]:
    result = dict(legacy.health())
    result["contract"] = "provenance-v2"
    result["processId"] = os.getpid()
    result["processStartedMonotonicNs"] = _PROCESS_STARTED_MONOTONIC_NS
    live_llama = _probe_live_llama_server_model_v1()
    result["configuredModelEnv"] = live_llama.get("configuredModelEnv") or result.get("model")
    result["liveLlamaServer"] = live_llama
    if live_llama.get("liveModelId"):
        result["model"] = live_llama["liveModelId"]
    result["authMiddlewareConfigured"] = bool((os.getenv("ATLAS_NLP_OPERATOR_TOKEN") or "").strip())
    try:
        _oak_resource, oak_revision = _configured_oaklib_resource()
        result["oaklibSource"] = {
            "status": "SOURCE_CONFIGURED",
            "ontologyRevision": oak_revision,
            "canonicalAuthority": False,
        }
    except HTTPException as exc:
        result["oaklibSource"] = {
            "status": str(exc.detail),
            "ontologyRevision": None,
            "canonicalAuthority": False,
        }
    grounded_parameters = inspect.signature(_native_grounded_extractions).parameters
    result["runtimeSourceBindings"] = {
        "modules": {
            "miniforge_nlp_sidecar_v2": f"sha256:{_RUNTIME_MODULE_SHA256}",
            "miniforge_nlp_sidecar": f"sha256:{_LEGACY_MODULE_SHA256}",
        },
        "groundedExtractionAdapter": {
            "acceptsSpanDiagnostics": "span_diagnostics" in grounded_parameters,
            "acceptsExecutionReceipt": "execution_receipt" in grounded_parameters,
        },
    }
    return result


@app.post("/ontology/oaklib/candidates", response_model=OaklibCandidateResponseV1)
def oaklib_candidates(req: OaklibCandidateRequestV1) -> OaklibCandidateResponseV1:
    subjects = [value.strip() for value in req.external_ids]
    if any(not value or len(value) > 256 or any(ord(char) < 32 for char in value) for value in subjects):
        raise HTTPException(status_code=422, detail="OAKLIB_EXTERNAL_ID_INVALID")
    if len(set(subjects)) != len(subjects):
        raise HTTPException(status_code=422, detail="OAKLIB_EXTERNAL_IDS_DUPLICATED")

    producer_revision = f"miniforge-nlp-sidecar-v2:sha256:{_RUNTIME_MODULE_SHA256}"
    try:
        if req.source_profile == "atlasdom_reconciled_proposal":
            raise HTTPException(status_code=422, detail="OAKLIB_PROFILE_CANDIDATE_LOOKUP_UNSUPPORTED")
        if req.source_profile == "configured":
            resource, ontology_revision = _configured_oaklib_resource()
            candidates = _load_oaklib_candidates(
                resource_selector=str(resource), subjects=subjects,
                ontology_revision=ontology_revision, producer_revision=producer_revision,
            )
        else:
            from parent_atlas_ontology.oaklib_resource_v1 import read_oaklib_proposal_profile_v1
            from parent_atlas_ontology.oaklib_external_adapter import load_oaklib_candidate_bundle_v1
            resource, ontology_revision, _ = read_oaklib_proposal_profile_v1(req.source_profile)
            candidates = load_oaklib_candidate_bundle_v1(
                resource_selector=str(resource), subjects=subjects,
                source_selector="atlas-codebase-semantic-proposal",
                ontology_revision=ontology_revision, producer_revision=producer_revision,
            ).to_dict()
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from None
    except ImportError:
        raise HTTPException(status_code=503, detail="OAKLIB_DEPENDENCY_UNAVAILABLE") from None
    except Exception as exc:
        logging.getLogger(__name__).warning("OAKLIB candidate read failed: %s", type(exc).__name__)
        raise HTTPException(status_code=503, detail="OAKLIB_CANDIDATE_READ_UNAVAILABLE") from None

    return OaklibCandidateResponseV1(
        schema="atlas.oaklib-candidate-response.v1",
        status="PROPOSAL_ONLY",
        ontology_revision=ontology_revision,
        producer_revision=producer_revision,
        candidates=candidates,
        canonical_authority=False,
        writes_performed=False,
    )


@app.post("/ontology/oaklib/search", response_model=OaklibLabelSearchResponseV1)
def oaklib_label_search(req: OaklibLabelSearchRequestV1) -> OaklibLabelSearchResponseV1:
    terms = [value.strip() for value in req.terms]
    if any(not value or len(value) > 256 or any(ord(char) < 32 for char in value) for value in terms):
        raise HTTPException(status_code=422, detail="OAKLIB_SEARCH_TERM_INVALID")

    if req.source_profile == "configured":
        resource, ontology_revision = _configured_oaklib_resource()
        source_selector = "atlas-local-ontology"
    elif req.source_profile == "atlasdom_reconciled_proposal":
        try:
            result, ontology_revision, producer_revision = _search_reconciled_atlasdom_proposal(
                terms=terms,
                max_candidates_per_term=req.max_candidates_per_term,
            )
        except Exception as exc:
            logging.getLogger(__name__).warning(
                "Reconciled ATLASDOM proposal search refused: %s", type(exc).__name__
            )
            raise HTTPException(status_code=503, detail="OAKLIB_RECONCILED_PROPOSAL_UNAVAILABLE") from None
        source_selector = "atlas-obo-register-reconciled-proposal"
        producer_revision = result.get("producerRevision", producer_revision)
    else:
        from parent_atlas_ontology.oaklib_resource_v1 import read_oaklib_proposal_profile_v1

        try:
            resource, ontology_revision, _ = read_oaklib_proposal_profile_v1(req.source_profile)
        except ValueError as exc:
            logging.getLogger(__name__).warning("OAKLIB proposal profile refused: %s", type(exc).__name__)
            raise HTTPException(status_code=503, detail=str(exc)) from None
        source_selector = "atlas-codebase-semantic-proposal"
    if req.source_profile != "atlasdom_reconciled_proposal":
        producer_revision = f"miniforge-nlp-sidecar-v2:sha256:{_RUNTIME_MODULE_SHA256}"
        try:
            result = _search_oaklib_labels(
                resource_selector=str(resource),
                terms=terms,
                ontology_revision=ontology_revision,
                producer_revision=producer_revision,
                max_candidates_per_term=req.max_candidates_per_term,
                source_selector=source_selector,
            )
        except ImportError:
            raise HTTPException(status_code=503, detail="OAKLIB_DEPENDENCY_UNAVAILABLE") from None
        except Exception as exc:
            logging.getLogger(__name__).warning("OAKLIB label search refused: %s", type(exc).__name__)
            raise HTTPException(status_code=503, detail="OAKLIB_LABEL_SEARCH_UNAVAILABLE") from None

    matches = result.pop("matches", [])
    return OaklibLabelSearchResponseV1(
        schema="atlas.oaklib-label-search-response.v1",
        status="PROPOSAL_ONLY",
        ontology_revision=ontology_revision,
        producer_revision=producer_revision,
        source_profile=req.source_profile,
        matches=matches,
        candidate_bundle=result,
        canonical_authority=False,
        writes_performed=False,
    )


class DomainCandidateBindRequestV1(BaseModel):
    schema_: Optional[str] = Field(default=None, alias="schema")
    packetKey: Optional[str] = None
    sourceRef: str = Field(min_length=1)
    sourceRevision: Optional[str] = None
    featureLabel: Optional[str] = None
    textEvidence: str = ""
    selectionSignalDomain: Optional[str] = None

    model_config = {"populate_by_name": True}


class DomainCandidateBindResponseV1(BaseModel):
    schema_: Literal["atlas.domain-calibration-bound-candidate.v1"] = Field(
        alias="schema", default="atlas.domain-calibration-bound-candidate.v1"
    )
    candidate: dict[str, Any]
    canonical_authority: Literal[False] = Field(default=False, alias="canonicalAuthority")
    writes_performed: Literal[False] = Field(default=False, alias="writesPerformed")

    model_config = {"populate_by_name": True}


@app.post("/domain/candidate/bind", response_model=DomainCandidateBindResponseV1)
def bind_domain_candidate(req: DomainCandidateBindRequestV1) -> DomainCandidateBindResponseV1:
    workspace_root = Path(os.getenv("WORKSPACE_ROOT", "."))
    bound = bind_candidate_record(req.model_dump(by_alias=True), workspace_root)
    return DomainCandidateBindResponseV1(
        candidate=bound,
        canonical_authority=False,
        writes_performed=False,
    )


@app.get("/capabilities")
def capabilities() -> dict[str, Any]:
    result = dict(legacy.capabilities())
    result["structuralProvenance"] = {
        "nativeConsiliencyIds": True,
        "identityPathRequiredForPromotion": True,
        "langextractCharInterval": True,
        "langextractAlignmentStatus": True,
        "canonicalIdentityAuthority": False,
    }
    result["domainCandidateBinding"] = {
        "endpoint": "/domain/candidate/bind",
        "helper": "atlas_domain_candidate_helper_v1",
        "status": "AVAILABLE",
        "schema": "atlas.domain-calibration-example.v1",
        "sourceRevisionRequired": True,
        "canonicalAuthority": False,
        "writesPerformed": False,
    }
    result["ontologyCandidateResolution"] = {
        "endpoint": "/ontology/oaklib/candidates",
        "status": "OPTIONAL_LOCAL_SOURCE_REQUIRED",
        "requestSchema": "atlas.oaklib-candidate-request.v1",
        "responseSchema": "atlas.oaklib-candidate-response.v1",
        "proposalOnly": True,
        "canonicalAuthority": False,
        "writesPerformed": False,
    }
    result["ontologyLabelSearch"] = {
        "endpoint": "/ontology/oaklib/search",
        "status": "OPTIONAL_LOCAL_SOURCE_REQUIRED",
        "requestSchema": "atlas.oaklib-label-search-request.v1",
        "responseSchema": "atlas.oaklib-label-search-response.v1",
        "proposalOnly": True,
        "canonicalAuthority": False,
        "writesPerformed": False,
        "sourceProfiles": {
            "configured": {
                "selector": "atlas-local-ontology",
                "authority": "PROPOSAL_ONLY",
            },
            "codebase_semantic_proposal": {
                "selector": "atlas-codebase-semantic-proposal",
                "resource": "atlas-codebase-semantic-terms-v1.obo",
                "sourceAuthority": "UNREVIEWED_PROPOSAL",
                "canonicalAuthority": False,
                "writesPerformed": False,
            },
            "atlasdom_reconciled_proposal": {
                "selector": "atlas-obo-register-reconciled-proposal",
                "resource": "existing three-source OBO register owner",
                "sourceAuthority": "PROPOSAL_ONLY",
                "canonicalAuthority": False,
                "writesPerformed": False,
                "synonymPolicy": "taxonomy label wins; alternate duplicate label is RELATED",
            },
        },
    }
    return result


@app.post("/ast/chunk", response_model=AstEvidenceResponseV2)
def ast_chunk(
    req: legacy.AstChunkRequest,
    include_helpers: bool = Query(False, alias="includeHelpers"),
    include_tensor_features: bool = Query(False, alias="includeTensorFeatures"),
    max_helper_chunks: int = Query(256, alias="maxHelperChunks", ge=1, le=512),
) -> AstEvidenceResponseV2:
    if not _source_revision_is_consistent(req.source, req.source_revision):
        raise HTTPException(status_code=422, detail="SOURCE_REVISION_MISMATCH")
    response = _native_ast_evidence(req)
    if include_helpers or include_tensor_features:
        response.helper_analysis = build_ast_chunk_helper_analysis_v1(
            source=req.source,
            file_path=req.file_path,
            language=req.language,
            source_ref=req.source_ref,
            source_revision=req.source_revision,
            workspace_revision=req.workspace_revision,
            chunks=response.chunks,
            include_tensor_features=include_tensor_features,
            max_chunks=max_helper_chunks,
        )
    return response


@app.post("/analyze", response_model=legacy.AnalyzeResponse)
def analyze(req: legacy.AnalyzeRequest) -> legacy.AnalyzeResponse:
    return legacy._analyze(req)


@app.post("/classify")
def classify(req: legacy.ClassificationRequestV1) -> dict[str, Any]:
    """Expose the existing read-only classification proposal through the v2 facade."""
    return legacy.classify(req)


@app.post("/cluster/candidates")
def cluster_candidates(req: legacy.ClusterCandidatesRequest) -> dict[str, Any]:
    """Expose the read-only KMeans candidate helper through the v2 facade."""
    return legacy.cluster_candidates_route(req)


@app.post("/extract", response_model=legacy.ExtractResponse)
def extract(req: legacy.AnalyzeRequest) -> legacy.ExtractResponse:
    return legacy._extract(req)


@app.post("/pos", response_model=legacy.PosTagResponse)
def pos_tag(req: legacy.PosTagRequest) -> legacy.PosTagResponse:
    return legacy._spacy_pos_tags(legacy._safe_text(req.text, legacy.MAX_TEXT_CHARS))


@app.post("/extract/documentation-facts", response_model=DocumentationFactResponseV1)
def extract_documentation_facts(req: DocumentationFactRequestV1) -> DocumentationFactResponseV1:
    if not _source_revision_is_consistent(req.text, req.source_revision):
        raise HTTPException(status_code=422, detail="SOURCE_REVISION_MISMATCH")
    raw = _native_documentation_facts(req.text, model_id=req.model_id)
    facts: list[DocumentationFactV1] = []
    api_rules: list[ApiRuleV1] = []
    alignment_summary: dict[str, int] = {}
    for item in raw:
        byte_span = _utf8_span(req.text, item["start_char"], item["end_char"])
        if byte_span is None or byte_span != (item["start_byte"], item["end_byte"]):
            continue
        # Count only items that actually end up in facts/api_rules below -- counting here,
        # before the API_RULE required-field check, over-counted alignmentSummary.MATCH_EXACT
        # for items that get silently dropped by that check (found by code review 2026-09-04).
        if item.get("extraction_class") == "API_RULE":
            if not item.get("version_range") or not item.get("condition") or not item.get("recommendation"):
                continue
            alignment_summary["MATCH_EXACT"] = alignment_summary.get("MATCH_EXACT", 0) + 1
            api_rules.append(ApiRuleV1(
                apiSymbol=item["api_symbol"],
                versionRange=item["version_range"],
                condition=item["condition"],
                recommendation=item["recommendation"],
                parameterName=item.get("parameter_name") or None,
                expectedValue=item.get("expected_value") or None,
                evidenceSpan={
                    "sourceRevision": req.source_revision,
                    "startChar": item["start_char"],
                    "endChar": item["end_char"],
                    "startByte": item["start_byte"],
                    "endByte": item["end_byte"],
                    "alignmentStatus": "MATCH_EXACT",
                },
                confidence=item["confidence"],
                customAttributes=item.get("custom_attributes", {}),
            ))
            continue
        alignment_summary["MATCH_EXACT"] = alignment_summary.get("MATCH_EXACT", 0) + 1
        facts.append(DocumentationFactV1(
            subject=item["subject"],
            predicate=item["predicate"],
            object=item["object"],
            statement=item["statement"],
            evidenceText=item["evidence_text"],
            sourceUrl=req.source_url,
            sourceRevision=req.source_revision,
            startChar=item["start_char"],
            endChar=item["end_char"],
            startByte=item["start_byte"],
            endByte=item["end_byte"],
            productVersion=req.product_version,
            confidence=item["confidence"],
            customAttributes=item.get("custom_attributes", {}),
        ))
    selected_model = req.model_id or os.getenv("LANGEXTRACT_MODEL", "miniforge-nlp-sidecar")
    normalized_output = {"facts": [fact.model_dump(by_alias=True) for fact in facts], "apiRules": [rule.model_dump(by_alias=True) for rule in api_rules]}
    return DocumentationFactResponseV1(
        facts=facts,
        apiRules=api_rules,
        modelId=selected_model,
        producerRevision=legacy._provider_revision(),
        inputHash=hashlib.sha256(req.text.encode("utf-8")).hexdigest(),
        outputHash=hashlib.sha256(json.dumps(normalized_output, sort_keys=True, separators=(",", ":")).encode("utf-8")).hexdigest(),
        generationControls={
            "temperature": 0.0,
            "top_p": 1.0,
            "seed": 1729,
            "enable_thinking": False,
            "cache_prompt": False,
        },
        alignmentSummary=alignment_summary,
        canonicalAuthority=False,
        error=legacy._grounded_extraction_error,
    )


@app.post("/extract/file")
def extract_file() -> dict[str, Any]:
    return legacy.extract_file()


@app.post("/extract/web")
def extract_web(req: legacy.ExtractWebRequestV1) -> dict[str, Any]:
    return legacy.extract_web(req)


@app.post("/evidence/web", response_model=WebEvidenceResponseV1)
def web_evidence(req: WebEvidenceRequestV1) -> WebEvidenceResponseV1:
    """Fetch and type external documentation for bounded agent context.

    BeautifulSoup is the default local provider. Firecrawl is opt-in and only
    available when FIRECRAWL_API_KEY is explicitly configured. Neither provider
    writes to Atlas stores or creates canonical identity.
    """
    from urllib.parse import urlparse

    parsed = urlparse(req.url)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        raise HTTPException(400, "WEB_EVIDENCE_URL_INVALID")

    try:
        if req.provider == "FIRECRAWL_V2":
            api_key = os.getenv("FIRECRAWL_API_KEY", "").strip()
            if not api_key:
                raise HTTPException(503, "FIRECRAWL_NOT_CONFIGURED")
            fetched = external_docs.fetch_firecrawl_v2(req.url, api_key=api_key)
        else:
            fetched = external_docs.fetch_beautifulsoup(req.url)

        source_id = external_docs._sha(fetched.resolved_url)[:32]
        source_revision = f"sha256:{fetched.normalized_checksum}"
        chunks = external_docs.chunk_document(
            source_id=source_id,
            source_revision=source_revision,
            source_url=fetched.resolved_url,
            title=fetched.title,
            text=fetched.markdown,
            maximum_chars=req.maximum_chars,
            overlap_chars=req.overlap_chars,
        )
        bounded = chunks[: req.maximum_chunks]
        return WebEvidenceResponseV1(
            schema="atlas.external-web-evidence.v1",
            fetcher=fetched.fetcher,
            source_url=fetched.resolved_url,
            source_id=source_id,
            source_revision=source_revision,
            title=fetched.title,
            document_checksum=fetched.normalized_checksum,
            chunks=[chunk.to_dict() for chunk in bounded],
            truncated=len(chunks) > len(bounded),
        )
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(502, f"WEB_EVIDENCE_FETCH_FAILED:{type(exc).__name__}") from exc


def main() -> None:
    import uvicorn

    host = os.getenv("MINIFORGE_SIDECAR_HOST", "127.0.0.1")
    port = int(os.getenv("MINIFORGE_SIDECAR_PORT", "8095"))
    uvicorn.run(app, host=host, port=port, log_level=os.getenv("UVICORN_LOG_LEVEL", "info"))


if __name__ == "__main__":
    main()
