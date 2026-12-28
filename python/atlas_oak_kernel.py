"""Bounded ontology kernel for the Parent Atlas NLP sidecar.

This module deliberately separates two similarly named systems:

* OAK (Ontology Access Kit / ``oaklib``) supplies deterministic ontology
  lookup, search, labels and graph traversal over an explicitly configured
  adapter.
* OaK (Ontology-as-a-Kernel, arXiv:2608.22974) supplies the architectural
  pattern: inference may only access ontology/evidence state through a frozen
  schema and a small typed function registry.

The sidecar does not make ontology assertions canonical and does not mutate
PostgreSQL, RDF, or OAK backends. Parent Atlas identity/revision owners remain
upstream. This is a shadow/read-only grounding boundary.
"""

from __future__ import annotations

import importlib.metadata
import hashlib
import json
import os
from functools import lru_cache
from typing import Any, Literal, Protocol

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field

try:
    from oaklib import get_adapter
    from oaklib.interfaces import OboGraphInterface

    OAKLIB_AVAILABLE = True
except Exception:  # pragma: no cover - reported by /oak/health
    get_adapter = None  # type: ignore[assignment]
    OboGraphInterface = object  # type: ignore[assignment,misc]
    OAKLIB_AVAILABLE = False

try:
    import psycopg
    from psycopg.rows import dict_row
except Exception:  # pragma: no cover - reported by /oak/health
    psycopg = None  # type: ignore[assignment]
    dict_row = None  # type: ignore[assignment]


OAK_PAPER_ID = "arXiv:2608.22974"
OAK_PAPER_NAME = "Ontology-as-a-Kernel"
OAK_FUNCTIONS = (
    "lookup",
    "search",
    "ancestors",
    "descendants",
)

router = APIRouter(prefix="/oak", tags=["ontology-kernel"])


class OakLookupRequest(BaseModel):
    entity_id: str = Field(min_length=1, max_length=512)
    include_aliases: bool = True


class OakSearchRequest(BaseModel):
    query: str = Field(min_length=1, max_length=512)
    limit: int = Field(default=20, ge=1, le=100)


class OakTraversalRequest(BaseModel):
    entity_id: str = Field(min_length=1, max_length=512)
    direction: Literal["ancestors", "descendants"] = "ancestors"
    predicates: list[str] = Field(default_factory=list, max_length=16)
    limit: int = Field(default=100, ge=1, le=1000)
    max_depth: int = Field(default=2, ge=1, le=4)


class OakTypedAssertionRequest(BaseModel):
    """Exact concept-relation probe; it does not judge prose or verify source spans."""

    model_config = ConfigDict(extra="forbid", strict=True)

    subject_concept_id: str = Field(alias="subject", min_length=1, max_length=512)
    predicate: Literal[
        "IS_A", "INSTANCE_OF", "ALIAS_OF", "IMPLEMENTS", "USES_SYSTEM", "CALLS",
        "FOLLOWS", "IMPROVES", "DEPENDS_ON", "PART_OF", "PRODUCES", "CONSUMES",
        "STORES_IN", "READS_FROM",
    ]
    object_concept_id: str = Field(alias="object", min_length=1, max_length=512)
    evidence_ref: str = Field(alias="evidenceRef", min_length=1, max_length=512)


class OakProfileCheckRequest(BaseModel):
    owl_checksum: str = Field(pattern=r"^[a-f0-9]{64}$")
    owl_document: str = Field(min_length=1, max_length=5_000_000)


class OwlProfileChecker(Protocol):
    def capabilities(self) -> dict[str, Any]: ...

    def check(self, *, owl_bytes: bytes, expected_checksum: str) -> dict[str, Any]: ...


class UnavailableOwlProfileChecker:
    """Default checker; never starts a subprocess or downloads an artifact."""

    def capabilities(self) -> dict[str, Any]:
        return {
            "available": False,
            "implementation": "OWLAPI_SUBPROCESS",
            "integrationOwner": "PYTHON_FASTAPI_8095",
            "parser": "OWLAPI_RDFXML",
            "reasoningPerformed": False,
            "reasonerRoute": "NONE",
            "implicitDownload": False,
            "canonicalAuthority": False,
        }

    def check(self, *, owl_bytes: bytes, expected_checksum: str) -> dict[str, Any]:
        del owl_bytes
        return {
            "schema": "atlas.oak.profile-check.v1",
            "status": "UNAVAILABLE",
            "profile": "UNKNOWN",
            "reasonerRoute": "NONE",
            "reasoningPerformed": False,
            "writesPerformed": False,
            "canonicalAuthority": False,
            "owlChecksum": expected_checksum,
            "errorCode": "OAK_PROFILE_CHECKER_NOT_CONFIGURED",
        }


def get_owl_profile_checker() -> OwlProfileChecker:
    """FastAPI dependency seam for a future explicitly provisioned checker."""

    return UnavailableOwlProfileChecker()


def _oaklib_version() -> str | None:
    try:
        return importlib.metadata.version("oaklib")
    except importlib.metadata.PackageNotFoundError:
        return None


def _adapter_locator() -> str | None:
    value = os.getenv("ATLAS_OAK_ADAPTER", "").strip()
    return value or None


def _adapter_type() -> str | None:
    """Return a non-sensitive adapter kind, never the configured locator."""

    explicit = os.getenv("ATLAS_OAK_ADAPTER_TYPE", "").strip()
    if explicit:
        return explicit
    locator = _adapter_locator()
    if locator is None:
        return None
    return locator.split(":", 1)[0].lower() or "configured"


def _is_postgres_locator(locator: str | None) -> bool:
    return bool(locator and locator.lower().startswith(("postgres://", "postgresql://")))


def _adapter_fingerprint() -> str | None:
    locator = _adapter_locator()
    if locator is None:
        return None
    return hashlib.sha256(locator.encode("utf-8")).hexdigest()


@lru_cache(maxsize=1)
def _adapter() -> Any:
    locator = _adapter_locator()
    if locator is None:
        raise HTTPException(status_code=503, detail="ATLAS_OAK_ADAPTER_NOT_CONFIGURED")
    if _is_postgres_locator(locator):
        if psycopg is None or dict_row is None:
            raise HTTPException(status_code=503, detail="PSYCOPG_UNAVAILABLE")
        return AtlasPostgresOntologyAdapter(locator)
    if not OAKLIB_AVAILABLE or get_adapter is None:
        raise HTTPException(status_code=503, detail="OAKLIB_UNAVAILABLE")
    try:
        return get_adapter(locator)
    except Exception as error:
        raise HTTPException(
            status_code=503,
            detail=f"OAK_ADAPTER_LOAD_FAILED:{type(error).__name__}",
        ) from error


class AtlasPostgresOntologyAdapter:
    """Read-only OaK facade over existing Parent Atlas ontology tables."""

    def __init__(self, dsn: str) -> None:
        self.dsn = dsn

    def _query(self, sql: str, params: tuple[Any, ...] = ()) -> list[dict[str, Any]]:
        assert psycopg is not None and dict_row is not None
        try:
            with psycopg.connect(self.dsn, row_factory=dict_row, connect_timeout=5) as connection:
                with connection.cursor() as cursor:
                    cursor.execute("SET TRANSACTION READ ONLY")
                    cursor.execute("SET LOCAL statement_timeout = '5000ms'")
                    cursor.execute(sql, params)
                    return list(cursor.fetchall())
        except Exception as error:
            raise HTTPException(status_code=503, detail=f"OAK_POSTGRES_READ_FAILED:{type(error).__name__}") from error

    def label(self, entity_id: str) -> str | None:
        rows = self._query(
            "SELECT canonical_label FROM atlas_ontology_concepts WHERE concept_id = %s LIMIT 1",
            (entity_id,),
        )
        return rows[0].get("canonical_label") if rows else None

    def entity_aliases(self, entity_id: str) -> list[str]:
        rows = self._query(
            "SELECT aliases FROM atlas_ontology_concepts WHERE concept_id = %s LIMIT 1",
            (entity_id,),
        )
        return list(rows[0].get("aliases") or []) if rows else []

    def basic_search(self, query: str, limit: int) -> list[str]:
        rows = self._query(
            """
            SELECT concept_id
              FROM atlas_ontology_concepts
             WHERE canonical_label ILIKE %s
                OR EXISTS (SELECT 1 FROM unnest(aliases) alias WHERE alias ILIKE %s)
             ORDER BY concept_id
             LIMIT %s
            """,
            (f"%{query}%", f"%{query}%", limit),
        )
        return [str(row["concept_id"]) for row in rows]

    def traverse(self, entity_id: str, direction: str, limit: int, max_depth: int) -> list[dict[str, Any]]:
        next_column = "r.object_concept_id" if direction == "ancestors" else "r.subject_concept_id"
        start_column = "r.subject_concept_id" if direction == "ancestors" else "r.object_concept_id"
        sql = f"""
            WITH RECURSIVE walk(concept_id, depth, path) AS (
                SELECT %s::text, 0, ARRAY[%s::text]
                UNION ALL
                SELECT {next_column}, walk.depth + 1, walk.path || {next_column}
                  FROM walk
                  JOIN atlas_ontology_relations r ON {start_column} = walk.concept_id
                 WHERE walk.depth < %s
                   AND NOT ({next_column} = ANY(walk.path))
            )
            SELECT w.concept_id, w.depth, c.canonical_label
              FROM walk w
              LEFT JOIN atlas_ontology_concepts c ON c.concept_id = w.concept_id
             WHERE w.depth > 0
             ORDER BY w.depth, w.concept_id
             LIMIT %s
        """
        return self._query(sql, (entity_id, entity_id, max_depth, limit))

    def match_typed_assertion(self, subject: str, predicate: str, object_: str) -> list[dict[str, Any]]:
        """Return exact, bounded relation rows; caller evidence is not verified here."""
        return self._query(
            """
            SELECT relation_id::text AS relation_id, subject_concept_id, predicate,
                   object_concept_id, confidence, extractor_version
              FROM atlas_ontology_relations
             WHERE subject_concept_id = %s
               AND predicate = %s
               AND object_concept_id = %s
             ORDER BY relation_id
             LIMIT 2
            """,
            (subject, predicate, object_),
        )


def _label(adapter: Any, entity_id: str) -> str | None:
    try:
        return adapter.label(entity_id)
    except Exception:
        return None


def _checksum(value: Any) -> str:
    payload = json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


@router.get("/health")
def oak_health() -> dict[str, Any]:
    return {
        "schema": "atlas.oak.health.v1",
        "available": OAKLIB_AVAILABLE,
        "oaklibVersion": _oaklib_version(),
        "adapterConfigured": _adapter_locator() is not None,
        "adapterType": _adapter_type(),
        "adapterFingerprint": _adapter_fingerprint(),
        "mode": "READ_ONLY_SHADOW",
        "canonicalAuthority": False,
        "paper": {
            "name": OAK_PAPER_NAME,
            "id": OAK_PAPER_ID,
        },
        "frozenFunctions": list(OAK_FUNCTIONS),
    }


@router.get("/kernel")
def oak_kernel() -> dict[str, Any]:
    """Describe the frozen sidecar kernel without touching ontology state."""

    return {
        "schema": "atlas.oak.kernel.v1",
        "kernelRevision": "oak-kernel-v1",
        "schemaPolicy": "EXPLICIT_ADAPTER_READ_ONLY",
        "functions": list(OAK_FUNCTIONS),
        "mutationsAllowed": False,
        "llmOntologyWritesAllowed": False,
        "canonicalAuthority": False,
    }


@router.get("/profile")
def oak_profile_status() -> dict[str, Any]:
    """Expose the Python-owned OWLAPI profile boundary without invoking it."""

    return {
        "schema": "atlas.oak.profile-status.v1",
        "adapterOwner": "python-fastapi-8095",
        "ontologyAccess": "oaklib",
        "profileChecker": "owlapi",
        "parser": "owlapi-rdfxml",
        "status": "UNAVAILABLE",
        "detectedProfile": "UNKNOWN",
        "reasonerRoute": "NONE",
        "reasoningPerformed": False,
        "implicitDownload": False,
        "canonicalAuthority": False,
    }


@router.get("/profile-check/capabilities")
def oak_profile_check_capabilities(checker: OwlProfileChecker = Depends(get_owl_profile_checker)) -> dict[str, Any]:
    return {"schema": "atlas.oak.profile-check-capabilities.v1", **checker.capabilities()}


@router.post("/profile-check")
def oak_profile_check(request: OakProfileCheckRequest, checker: OwlProfileChecker = Depends(get_owl_profile_checker)) -> dict[str, Any]:
    """Run the injected checker; the default implementation fails closed."""

    response = checker.check(owl_bytes=request.owl_document.encode("utf-8"), expected_checksum=request.owl_checksum)
    return {**response, "inputChecksum": _checksum(request.model_dump())}


@router.post("/lookup")
def oak_lookup(request: OakLookupRequest) -> dict[str, Any]:
    adapter = _adapter()
    label = adapter.label(request.entity_id)
    provenance = {}
    if not label and isinstance(adapter, AtlasPostgresOntologyAdapter) and request.entity_id.startswith("ATLASDOM:"):
        from parent_atlas_ontology.oaklib_resource_v1 import read_configured_oaklib_resource_v1
        from parent_atlas_ontology.oaklib_external_adapter import load_oaklib_candidate_bundle_v1
        try:
            path, revision, text = read_configured_oaklib_resource_v1()
            if text.splitlines().count("id: " + request.entity_id) == 1:
                bundle = load_oaklib_candidate_bundle_v1(
                    resource_selector=str(path), subjects=[request.entity_id], ontology_revision=revision,
                    source_selector="atlas-local-ontology")
                match = next((c for c in bundle.concepts if c.externalId == request.entity_id and c.label), None)
                if match and read_configured_oaklib_resource_v1()[1] == revision:
                    label = match.label
                    provenance = dict(status="PROPOSAL_ONLY", labelSource="configured-obo",
                                      ontologyRevision=revision, candidateId=match.candidateId)
        except (ValueError, RuntimeError, OSError):
            pass
    aliases: list[str] = []
    if request.include_aliases:
        try:
            aliases = list(adapter.entity_aliases(request.entity_id) or [])[:100]
        except Exception:
            aliases = []
    response = {
        "schema": "atlas.oak.lookup.v1",
        "entityId": request.entity_id,
        "label": label,
        **provenance,
        "aliases": aliases,
        "canonicalAuthority": False,
    }
    return {**response, "inputChecksum": _checksum(request.model_dump()), "outputChecksum": _checksum(response)}


@router.post("/search")
def oak_search(request: OakSearchRequest) -> dict[str, Any]:
    adapter = _adapter()
    try:
        raw = adapter.basic_search(request.query, request.limit) if isinstance(adapter, AtlasPostgresOntologyAdapter) else adapter.basic_search(request.query)
        ids = list(raw or [])[: request.limit]
    except Exception as error:
        raise HTTPException(
            status_code=422,
            detail=f"OAK_SEARCH_UNSUPPORTED:{type(error).__name__}",
        ) from error
    response = {
        "schema": "atlas.oak.search.v1",
        "query": request.query,
        "matches": [
            {"entityId": entity_id, "label": _label(adapter, entity_id)}
            for entity_id in ids
        ],
        "canonicalAuthority": False,
    }
    return {**response, "inputChecksum": _checksum(request.model_dump()), "outputChecksum": _checksum(response)}


@router.post("/traverse")
def oak_traverse(request: OakTraversalRequest) -> dict[str, Any]:
    adapter = _adapter()
    if isinstance(adapter, AtlasPostgresOntologyAdapter):
        rows = adapter.traverse(request.entity_id, request.direction, request.limit, request.max_depth)
        nodes = [{"entityId": str(row["concept_id"]), "label": row.get("canonical_label"), "depth": int(row["depth"])} for row in rows]
    elif isinstance(adapter, OboGraphInterface):
        kwargs: dict[str, Any] = {}
        if request.predicates:
            kwargs["predicates"] = request.predicates
        try:
            traversal = (
                adapter.ancestors(request.entity_id, **kwargs)
                if request.direction == "ancestors"
                else adapter.descendants(request.entity_id, **kwargs)
            )
            ids = list(traversal or [])[: request.limit]
        except Exception as error:
            raise HTTPException(
                status_code=422,
                detail=f"OAK_TRAVERSAL_FAILED:{type(error).__name__}",
            ) from error
        nodes = [{"entityId": entity_id, "label": _label(adapter, entity_id)} for entity_id in ids]
    else:
        raise HTTPException(status_code=422, detail="OAK_GRAPH_INTERFACE_UNSUPPORTED")
    response = {
        "schema": "atlas.oak.traversal.v1",
        "entityId": request.entity_id,
        "direction": request.direction,
        "predicates": request.predicates,
        "maxDepth": request.max_depth,
        "nodes": nodes,
        "canonicalAuthority": False,
    }
    return {**response, "inputChecksum": _checksum(request.model_dump()), "outputChecksum": _checksum(response)}


@router.post("/assertion/check")
def oak_check_typed_assertion(request: OakTypedAssertionRequest) -> dict[str, Any]:
    """Check one exact ontology triple without converting it into prose support."""
    adapter = _adapter()
    if not isinstance(adapter, AtlasPostgresOntologyAdapter):
        raise HTTPException(status_code=503, detail="OAK_TYPED_ASSERTION_POSTGRES_ADAPTER_REQUIRED")
    rows = adapter.match_typed_assertion(
        request.subject_concept_id, request.predicate, request.object_concept_id
    )
    status = "NOT_FOUND" if not rows else "MATCHED" if len(rows) == 1 else "AMBIGUOUS"
    response = {
        "schema": "atlas.oak.typed-assertion-check.v1",
        "status": status,
        "assertion": {
            "subject": request.subject_concept_id,
            "predicate": request.predicate,
            "object": request.object_concept_id,
            "evidenceRef": request.evidence_ref,
        },
        "matchedRelation": rows[0] if len(rows) == 1 else None,
        "sourceSpanVerification": "NOT_PERFORMED",
        "canonicalAuthority": False,
        "writesPerformed": False,
    }
    return {
        **response,
        "inputChecksum": _checksum(request.model_dump(by_alias=True)),
        "outputChecksum": _checksum(response),
    }
