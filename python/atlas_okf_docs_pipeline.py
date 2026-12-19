"""Manifest-driven /docs/.okf external documentation pipeline for Parent Atlas.

This is the execution seam that composes the existing external-doc fabric:

  manifest -> discover/fetch -> normalize -> chunk/POS/tuples -> semantic_768
           -> low-rank/PageRank/KMeans/SOM -> Qdrant -> retrieval smoke receipt

The TypeScript Parent Atlas host remains authority. Every artifact produced here
is derived/non-canonical until exact source/evidence promotion in the host.

Network and GPU stages are explicit. Unit tests can exercise manifest, UUID,
payload-index, and query-plan construction without requiring external services.
"""

from __future__ import annotations

import argparse
from dataclasses import asdict, dataclass, replace
from datetime import datetime, timezone
from hashlib import sha256
import json
import math
import os
from pathlib import Path
import re
import time
from typing import Any, Callable, Iterable, Iterator, Mapping, Sequence
from urllib.parse import quote, urlparse
from urllib.request import Request, urlopen
from uuid import NAMESPACE_URL, UUID, uuid5

import numpy as np

from atlas_doc14_span_integrity_v1 import (
    publish_validated_relation_candidates_jsonl_v1,
    validate_stanza_relation_candidate_v1,
)
from atlas_graph_runtime.doc14_relation_oak_review_v1 import build_doc14_relation_oak_review_v1
from atlas_doc_manifest import parse_manifest_json_v1
from atlas_external_docs import (
    ChunkRecord,
    _normalize_ws,
    classify_domain,
    chunk_document,
    deterministic_pagerank,
    embed_llama_server_768,
    enforce_allowed_domain,
    fetch_beautifulsoup,
    fetch_direct_markdown,
    fetch_firecrawl_v2,
    low_rank_sample_query_features,
    qdrant_points,
    stanza_observations,
    validate_okf_output_namespace,
)
from atlas_external_doc_hypergraph import build_external_doc_relation_proposal_v1
from atlas_graph_runtime.api_document_fact_v1 import extract_api_document_facts_v1
from parent_atlas_ontology.domain_mapping import admit_domain_classification
from parent_atlas_ontology.domain_tuple_bridge import build_domain_classification_signal_from_chunk


Json = dict[str, Any]


def _sha(value: str | bytes) -> str:
    raw = value if isinstance(value, bytes) else value.encode("utf-8")
    return sha256(raw).hexdigest()


def _stable(value: Any) -> str:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def _now() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def _write_utf8(path: Path, value: str) -> None:
    path.write_bytes(value.encode("utf-8"))


def _http_json(
    url: str,
    *,
    method: str = "GET",
    body: Mapping[str, Any] | None = None,
    headers: Mapping[str, str] | None = None,
    timeout_seconds: int = 60,
) -> Json:
    encoded = None if body is None else json.dumps(body).encode("utf-8")
    request_headers = {"Accept": "application/json", **dict(headers or {})}
    if encoded is not None:
        request_headers.setdefault("Content-Type", "application/json")
    request = Request(url, data=encoded, headers=request_headers, method=method)
    with urlopen(request, timeout=timeout_seconds) as response:  # noqa: S310 - configured endpoints only
        payload = response.read()
    parsed = json.loads(payload or b"{}")
    if not isinstance(parsed, dict):
        raise RuntimeError(f"JSON_OBJECT_REQUIRED:{url}")
    return parsed


def query_oak_review_for_chunks_v1(
    chunks: Sequence[ChunkRecord],
    *,
    sidecar_url: str,
    request_json: Callable[..., Json] = _http_json,
) -> tuple[dict[str, Json], dict[str, str]]:
    """Read bounded OAK label and relationship candidates for relation review.

    Calls only the sidecar's read-only proposal endpoints. Failures are returned
    per chunk so relation candidates remain published as unresolved proposals.
    """
    if not sidecar_url.startswith(("http://", "https://")):
        raise ValueError("OAK_SIDECAR_URL_INVALID")
    responses: dict[str, Json] = {}
    failures: dict[str, str] = {}
    for chunk in chunks:
        chunk_id = str(chunk.chunk_id)
        terms: list[str] = []
        seen: set[str] = set()
        for relation in chunk.ontology_tuples:
            if not isinstance(relation, Mapping):
                continue
            for key in ("subject_candidates", "object_candidates"):
                mentions = relation.get(key, [])
                if not isinstance(mentions, (list, tuple)):
                    continue
                for mention in mentions:
                    label = mention.get("text") if isinstance(mention, Mapping) else None
                    if isinstance(label, str) and label.strip():
                        normalized = label.strip()
                        folded = normalized.casefold()
                        if folded not in seen:
                            seen.add(folded)
                            terms.append(normalized)
        if not terms:
            continue
        if len(terms) > 64:
            failures[chunk_id] = "OAK_TERM_BUDGET_EXCEEDED"
            continue
        try:
            label_matches: list[Json] = []
            concepts_by_id: dict[str, Json] = {}
            first_bundle: Json | None = None
            for offset in range(0, len(terms), 16):
                response = request_json(
                    f"{sidecar_url.rstrip('/')}/ontology/oaklib/search",
                    method="POST",
                    body={"terms": terms[offset:offset + 16], "maxCandidatesPerTerm": 8},
                    timeout_seconds=15,
                )
                bundle = response.get("candidateBundle")
                if (response.get("schema") != "atlas.oaklib-label-search-response.v1"
                        or response.get("status") != "PROPOSAL_ONLY"
                        or response.get("canonicalAuthority") is not False
                        or response.get("writesPerformed") is not False
                        or not isinstance(bundle, Mapping)
                        or bundle.get("schema") != "atlas.oaklib-candidate-bundle.v1"
                        or bundle.get("canonicalAuthority") is not False):
                    raise ValueError("OAK_LABEL_RESPONSE_INVALID")
                if first_bundle is None:
                    first_bundle = dict(bundle)
                elif any(bundle.get(key) != first_bundle.get(key) for key in ("sourceSelector", "ontologyRevision", "producerRevision")):
                    raise ValueError("OAK_LABEL_REVISION_MISMATCH")
                matches = response.get("matches")
                candidate_concepts = bundle.get("concepts")
                if not isinstance(matches, list) or not isinstance(candidate_concepts, list):
                    raise ValueError("OAK_LABEL_RESPONSE_SHAPE_INVALID")
                label_matches.extend(matches)
                for concept in candidate_concepts:
                    if not isinstance(concept, Mapping) or not isinstance(concept.get("externalId"), str):
                        raise ValueError("OAK_CONCEPT_ROW_INVALID")
                    concept_id = concept["externalId"]
                    if concept_id in concepts_by_id and concepts_by_id[concept_id] != concept:
                        raise ValueError("OAK_CONCEPT_CANDIDATE_CONFLICT")
                    concepts_by_id[concept_id] = dict(concept)
            if first_bundle is None:
                continue
            if len(concepts_by_id) > 256:
                failures[chunk_id] = "OAK_CONCEPT_BUDGET_EXCEEDED"
                continue

            relation_rows: list[Json] = []
            concept_ids = sorted(concepts_by_id)
            if len(concept_ids) > 128:
                failures[chunk_id] = "OAK_RELATION_LOOKUP_BUDGET_EXCEEDED"
                continue
            for offset in range(0, len(concept_ids), 32):
                response = request_json(
                    f"{sidecar_url.rstrip('/')}/ontology/oaklib/candidates",
                    method="POST",
                    body={"external_ids": concept_ids[offset:offset + 32]},
                    timeout_seconds=15,
                )
                bundle = response.get("candidates")
                if (response.get("schema") != "atlas.oaklib-candidate-response.v1"
                        or response.get("status") != "PROPOSAL_ONLY"
                        or response.get("canonicalAuthority") is not False
                        or response.get("writesPerformed") is not False
                        or not isinstance(bundle, Mapping)
                        or bundle.get("schema") != "atlas.oaklib-candidate-bundle.v1"
                        or bundle.get("canonicalAuthority") is not False):
                    raise ValueError("OAK_RELATION_RESPONSE_INVALID")
                if any(bundle.get(key) != first_bundle.get(key) for key in ("sourceSelector", "ontologyRevision", "producerRevision")):
                    raise ValueError("OAK_RELATION_REVISION_MISMATCH")
                rows = bundle.get("relations")
                if not isinstance(rows, list):
                    raise ValueError("OAK_RELATION_ROWS_INVALID")
                relation_rows.extend(rows)
            merged_bundle = {
                **first_bundle,
                "concepts": [concepts_by_id[key] for key in sorted(concepts_by_id)],
                "relations": relation_rows,
                "canonicalAuthority": False,
            }
            responses[chunk_id] = {
                "schema": "atlas.oaklib-label-search-response.v1",
                "status": "PROPOSAL_ONLY",
                "ontologyRevision": first_bundle.get("ontologyRevision"),
                "producerRevision": first_bundle.get("producerRevision"),
                "matches": label_matches,
                "candidateBundle": merged_bundle,
                "canonicalAuthority": False,
                "writesPerformed": False,
            }
        except Exception as error:
            code = getattr(error, "code", None)
            failures[chunk_id] = f"OAK_HTTP_{code}" if isinstance(code, int) else (str(error) if isinstance(error, ValueError) else "OAK_REQUEST_FAILED")
    return responses, failures


@dataclass(frozen=True)
class SourceConfig:
    source_id: str
    source_revision: str
    title: str
    base_urls: tuple[str, ...]
    allowed_domains: tuple[str, ...]
    authority_class: str
    default_fetcher: str
    output_namespace: str
    include_paths: tuple[str, ...]
    exclude_paths: tuple[str, ...]
    maximum_pages: int
    maximum_depth: int
    follow_sitemap: bool
    pages: tuple[str, ...]
    ldr_export_files: tuple[str, ...]
    source_namespace: str | None = None
    provider: str | None = None
    product: str | None = None
    product_version: str | None = None
    version_qualification: str | None = None
    architecture: str | None = None
    language: str | None = None
    publisher: str | None = None
    unversioned_urls: tuple[str, ...] = ()
    chunk_identity_version: str = "V1"


@dataclass(frozen=True)
class PipelineManifest:
    manifest_revision: str
    workspace_revision: str
    source_snapshot_revision: str
    producer_revision: str
    output_root: str
    sources: tuple[SourceConfig, ...]
    qdrant_collection: str
    qdrant_url: str
    qdrant_api_key_env: str | None
    embedding_url: str
    embedding_model: str
    low_rank: int
    kmeans_clusters: int
    som_rows: int
    som_columns: int
    # Direct construction is still used by legacy tests and offline callers;
    # manifest loading always supplies the validated backend and prompt names.
    embedding_backend: str = "LLAMA_SERVER_LEGACY"
    embedding_document_prompt: str = "Document"
    embedding_query_prompt: str = "Retrieval-query"
    embedding_batch_size: int = 32


def _recrawl_source_key(source: SourceConfig) -> tuple[str, str, str | None, tuple[str, ...]]:
    """Stable manifest-side identity for comparing two versions of one source."""
    if not source.provider or not source.product or not source.base_urls:
        raise ValueError(f"DOC_RECRAWL_SOURCE_IDENTITY_INCOMPLETE:{source.source_id}")
    return (
        source.provider,
        source.product,
        source.architecture,
        tuple(sorted(source.base_urls)),
    )


def plan_manifest_recrawl_delta_v1(
    previous: PipelineManifest,
    current: PipelineManifest,
) -> Json:
    """Compare manifests without fetching or writing; removed sources are retained, never pruned."""
    previous_by_id = {source.source_id: source for source in previous.sources}
    current_by_id = {source.source_id: source for source in current.sources}
    if len(previous_by_id) != len(previous.sources) or len(current_by_id) != len(current.sources):
        raise ValueError("DOC_RECRAWL_DUPLICATE_SOURCE_ID")

    previous_by_key: dict[tuple[str, str, str | None, tuple[str, ...]], SourceConfig] = {}
    for source in previous.sources:
        key = _recrawl_source_key(source)
        if key in previous_by_key:
            raise ValueError("DOC_RECRAWL_AMBIGUOUS_PREVIOUS_SOURCE_KEY")
        previous_by_key[key] = source

    previous_matched: set[str] = set()
    entries: list[Json] = []
    selected: list[str] = []
    blockers: list[str] = []
    for source in current.sources:
        key = _recrawl_source_key(source)
        prior = previous_by_id.get(source.source_id)
        if prior is None:
            prior = previous_by_key.get(key)
        if prior is None:
            entries.append({"sourceId": source.source_id, "decision": "ADDED"})
            selected.append(source.source_id)
            continue

        previous_matched.add(prior.source_id)
        if _recrawl_source_key(prior) != key:
            blockers.append(f"SOURCE_IDENTITY_CHANGED:{source.source_id}")
            entries.append({"sourceId": source.source_id, "decision": "CONFLICT", "reason": "SOURCE_IDENTITY_CHANGED"})
            continue

        if prior.product_version != source.product_version:
            if (
                not prior.product_version
                or not source.product_version
                or prior.version_qualification not in {"EXACT_VERSION", "MAJOR_VERSION"}
                or source.version_qualification not in {"EXACT_VERSION", "MAJOR_VERSION"}
            ):
                blockers.append(f"EXPLICIT_VERSION_TRANSITION_REQUIRED:{source.source_id}")
                entries.append({"sourceId": source.source_id, "decision": "CONFLICT", "reason": "EXPLICIT_VERSION_TRANSITION_REQUIRED"})
                continue
            if source.chunk_identity_version != "V2":
                blockers.append(f"VERSIONED_CHUNK_IDENTITY_V2_REQUIRED:{source.source_id}")
                entries.append({"sourceId": source.source_id, "decision": "CONFLICT", "reason": "VERSIONED_CHUNK_IDENTITY_V2_REQUIRED"})
                continue
            entries.append({
                "sourceId": source.source_id,
                "decision": "PRODUCT_VERSION_CHANGED",
                "previousSourceId": prior.source_id,
                "fromProductVersion": prior.product_version,
                "toProductVersion": source.product_version,
                "chunkIdentityVersion": source.chunk_identity_version,
            })
            selected.append(source.source_id)
            continue

        # Same product version is not enough to infer that newly changed source scope/content
        # can safely replace admitted rows. Defer it to an explicit same-version lifecycle gate.
        changed_config = (
            prior.source_revision != source.source_revision
            or prior.pages != source.pages
            or prior.base_urls != source.base_urls
            or prior.include_paths != source.include_paths
            or prior.exclude_paths != source.exclude_paths
            or prior.maximum_depth != source.maximum_depth
            or prior.maximum_pages != source.maximum_pages
            or prior.follow_sitemap != source.follow_sitemap
            or prior.default_fetcher != source.default_fetcher
        )
        if changed_config:
            blockers.append(f"SAME_VERSION_SOURCE_CHANGE_REQUIRES_REVIEW:{source.source_id}")
            entries.append({"sourceId": source.source_id, "decision": "REVIEW", "reason": "SAME_VERSION_SOURCE_CHANGE_REQUIRES_REVIEW"})
        else:
            entries.append({"sourceId": source.source_id, "decision": "UNCHANGED"})

    removed = sorted(set(previous_by_id) - previous_matched)
    entries.extend({"sourceId": source_id, "decision": "REMOVED_RETAINED"} for source_id in removed)
    if blockers:
        selected = []
    payload: Json = {
        "schema": "atlas.external-doc-manifest-recrawl-delta.v1",
        "previousManifestRevision": previous.manifest_revision,
        "currentManifestRevision": current.manifest_revision,
        "entries": entries,
        "selectedSourceIds": selected,
        "retainedRemovedSourceIds": removed,
        "blockers": blockers,
        "canAcquire": not blockers,
        "canonicalAuthority": False,
    }
    payload["planChecksum"] = _sha(_stable(payload))
    return payload


def _sources_selected_by_recrawl_plan(
    manifest: PipelineManifest,
    prior_manifest: PipelineManifest | None,
) -> tuple[tuple[SourceConfig, ...], Json | None]:
    if prior_manifest is None:
        return manifest.sources, None
    plan = plan_manifest_recrawl_delta_v1(prior_manifest, manifest)
    if not plan["canAcquire"]:
        raise ValueError("DOC_RECRAWL_DELTA_BLOCKED:" + ",".join(plan["blockers"]))
    selected_ids = set(plan["selectedSourceIds"])
    selected_sources: list[SourceConfig] = []
    for source in manifest.sources:
        if source.source_id not in selected_ids:
            continue
        entry = next(item for item in plan["entries"] if item["sourceId"] == source.source_id)
        if entry["decision"] == "PRODUCT_VERSION_CHANGED":
            # Keep local derived artifacts from the prior product version instead of reusing
            # the source's ordinary output namespace.
            version_key = _sha(source.product_version or "")[:16]
            output_namespace = f"{source.output_namespace.rstrip('/')}/versions/{version_key}"
            validate_okf_output_namespace(output_namespace)
            source = replace(source, output_namespace=output_namespace)
        selected_sources.append(source)
    return tuple(selected_sources), plan


@dataclass(frozen=True)
class PageArtifact:
    source_id: str
    source_revision: str
    requested_url: str
    resolved_url: str
    title: str
    text: str
    fetcher: str
    raw_checksum: str
    normalized_checksum: str
    outgoing_urls: tuple[str, ...]
    metadata: Mapping[str, Any]
    retrieved_at: str | None = None


QDRANT_PAYLOAD_INDEXES: tuple[tuple[str, Any], ...] = (
    ("source_id", "keyword"),
    ("source_revision", "keyword"),
    ("provider", "keyword"),
    ("product", "keyword"),
    ("product_version", "keyword"),
    ("architecture", "keyword"),
    ("domain_class", "keyword"),
    ("ontology_classes", "keyword"),
    ("language", "keyword"),
    ("kmeans_cluster", "integer"),
    ("som_cell", "keyword"),
    ("document_checksum", "keyword"),
    ("chunk_checksum", "keyword"),
    ("producer_revision", "keyword"),
)


def deterministic_qdrant_uuid(chunk_id: str) -> str:
    """Return an RFC UUID string accepted as a Qdrant point ID.

    UUIDv5 is deterministic over the Atlas chunk identity. The chunk ID remains
    the domain identity; the UUID is only the storage projection key.
    """
    if not chunk_id:
        raise ValueError("chunk_id required")
    return str(uuid5(NAMESPACE_URL, f"atlas://external-doc/chunk/{chunk_id}"))


def is_uuid(value: str) -> bool:
    try:
        UUID(value)
        return True
    except (ValueError, AttributeError):
        return False


def _validate_output_namespace(value: str) -> None:
    """Thin compat wrapper -- the real check moved to atlas_external_docs.py
    (validate_okf_output_namespace) so atlas_doc_manifest.py's Pydantic layer
    (DOC-01) can share it without a circular import back into this module."""
    validate_okf_output_namespace(value)


def load_manifest(path: str | Path) -> PipelineManifest:
    """Load+validate a manifest JSON document, returning the dataclass every
    downstream pipeline stage already consumes.

    Validation itself lives in atlas_doc_manifest.py's Pydantic layer
    (DOC-01 / OKF-DOC-PYDANTIC-MANIFEST-01) -- this function is a thin front
    door that hands the raw file bytes straight to parse_manifest_json_v1()
    (model_validate_json -- no untyped dict passed through in between; a
    ValidationError, which subclasses ValueError, so every existing
    caller/test is unaffected) and converts the validated Pydantic model into
    the exact same SourceConfig/PipelineManifest dataclasses this function
    returned before DOC-01.
    """
    validated = parse_manifest_json_v1(Path(path).read_bytes())
    sources = tuple(
        SourceConfig(
            source_id=source.source_id,
            source_revision=source.source_revision,
            title=source.title,
            base_urls=source.base_urls,
            allowed_domains=source.allowed_domains,
            authority_class=source.authority_class,
            default_fetcher=source.default_fetcher,
            output_namespace=source.output_namespace,
            include_paths=source.include_paths,
            exclude_paths=source.exclude_paths,
            maximum_pages=source.maximum_pages,
            maximum_depth=source.maximum_depth,
            follow_sitemap=source.follow_sitemap,
            pages=source.pages,
            ldr_export_files=source.ldr_export_files,
            source_namespace=source.source_namespace,
            provider=source.provider,
            product=source.product,
            product_version=source.product_version,
            version_qualification=source.version_qualification,
            architecture=source.architecture,
            language=source.language,
            publisher=source.publisher,
            unversioned_urls=source.unversioned_urls,
            chunk_identity_version=source.chunk_identity_version,
        )
        for source in validated.sources
    )
    return PipelineManifest(
        manifest_revision=validated.manifest_revision,
        workspace_revision=validated.workspace_revision,
        source_snapshot_revision=validated.source_snapshot_revision,
        producer_revision=validated.producer_revision,
        output_root=validated.output_root,
        sources=sources,
        qdrant_collection=validated.qdrant.collection,
        qdrant_url=validated.qdrant.url,
        qdrant_api_key_env=validated.qdrant.api_key_env,
        embedding_url=validated.embedding.url,
        embedding_model=validated.embedding.model,
        low_rank=validated.features.low_rank,
        kmeans_clusters=validated.features.kmeans_clusters,
        som_rows=validated.features.som.rows,
        som_columns=validated.features.som.columns,
        embedding_backend=validated.embedding.backend,
        embedding_document_prompt=validated.embedding.document_prompt,
        embedding_query_prompt=validated.embedding.query_prompt,
        embedding_batch_size=validated.embedding.batch_size,
    )


def _embed_manifest_texts_v1(
    manifest: PipelineManifest,
    texts: Sequence[str],
    *,
    purpose: str,
    maximum_chars: int = 1600,
) -> tuple[np.ndarray, Json]:
    """Embed a bounded document/query batch using its manifest-pinned owner.

    EG2 requests use the existing :8094 ONNX adapter and its task-specific
    prompts. The legacy llama-server route remains available only to manifests
    that explicitly validate as LLAMA_SERVER_LEGACY.
    """
    if purpose not in {"document", "query"}:
        raise ValueError("EMBEDDING_PURPOSE_INVALID")
    if not texts:
        raise ValueError("EMBEDDING_TEXTS_REQUIRED")
    if maximum_chars < 1:
        raise ValueError("EMBEDDING_MAXIMUM_CHARS_INVALID")
    if manifest.embedding_backend == "LLAMA_SERVER_LEGACY":
        vectors = np.asarray(embed_llama_server_768(
            texts,
            base_url=manifest.embedding_url,
            model=manifest.embedding_model,
            max_chars_per_request=maximum_chars,
        ), dtype=np.float32)
        if vectors.shape != (len(texts), 768) or not np.isfinite(vectors).all():
            raise ValueError("LEGACY_EMBEDDING_OUTPUT_INVALID")
        return vectors, {
            "backend": "LLAMA_SERVER_LEGACY",
            "model": manifest.embedding_model,
            "prompt_name": None,
            "profile": "legacy-768",
            "dimensions": 768,
            "rows": len(texts),
            "batches": 1,
            "input_text_sha256": _sha(_stable(list(texts))),
        }
    if manifest.embedding_backend != "EG2_ONNX":
        raise ValueError("EMBEDDING_BACKEND_UNSUPPORTED")

    from atlas_graph_runtime.eg2_onnx_adapter_v1 import Eg2OnnxClientV1, load_task_prompts

    prompt_name = (
        manifest.embedding_document_prompt if purpose == "document" else manifest.embedding_query_prompt
    )
    if prompt_name not in load_task_prompts():
        raise ValueError(f"EG2_PROMPT_NOT_IN_MODEL_CONFIG:{prompt_name}")
    if any(len(text) > maximum_chars for text in texts):
        raise ValueError("EG2_INPUT_TEXT_EXCEEDS_CONFIGURED_LIMIT")
    batch_size = manifest.embedding_batch_size
    if not 1 <= batch_size <= 128:
        raise ValueError("EG2_BATCH_SIZE_OUT_OF_RANGE")
    client = Eg2OnnxClientV1(base_url=manifest.embedding_url)
    health = client.health()
    if health.get("status") != "ok" or health.get("model_id") != manifest.embedding_model:
        raise ValueError("EG2_HEALTH_IDENTITY_NOT_READY")
    artifact_digest = health.get("artifact_manifest_sha256")
    tokenizer_digest = (health.get("artifacts") or {}).get("tokenizer_sha256")
    instance_id = health.get("instance_id")
    if not isinstance(artifact_digest, str) or re.fullmatch(r"[0-9a-f]{64}", artifact_digest) is None:
        raise ValueError("EG2_HEALTH_ARTIFACT_FINGERPRINT_MISSING")
    if not isinstance(tokenizer_digest, str) or re.fullmatch(r"[0-9a-f]{64}", tokenizer_digest) is None:
        raise ValueError("EG2_HEALTH_TOKENIZER_FINGERPRINT_MISSING")
    if not isinstance(instance_id, str) or not instance_id.strip():
        raise ValueError("EG2_HEALTH_INSTANCE_ID_MISSING")
    batches: list[np.ndarray] = []
    input_hashes: list[str] = []
    profile: str | None = None
    providers: tuple[str, ...] | None = None
    for start in range(0, len(texts), batch_size):
        batch = texts[start : start + batch_size]
        result = client.embed(
            batch,
            dim=768,
            task_prompt_name=prompt_name,
            require_normalized=True,
            expected_artifact_manifest_sha256=artifact_digest,
            expected_instance_id=instance_id,
        )
        if result.schema != "atlas.eg2-onnx-embed.v1":
            raise ValueError("EG2_RESULT_SCHEMA_MISMATCH")
        if result.model_id != manifest.embedding_model:
            raise ValueError("EG2_MODEL_ID_MISMATCH")
        if result.dimensions != 768 or len(result.vectors) != len(batch):
            raise ValueError("EG2_RESULT_SHAPE_MISMATCH")
        if result.encoder_profile != "eg2-onnx-q8-mrl-768":
            raise ValueError("EG2_ENCODER_PROFILE_MISMATCH")
        if not result.all_finite or not result.all_normalized:
            raise ValueError("EG2_RESULT_NUMERICAL_QUALIFICATION_FAILED")
        if result.artifact_manifest_sha256 != artifact_digest or result.tokenizer_sha256 != tokenizer_digest:
            raise ValueError("EG2_ARTIFACT_FINGERPRINT_CHANGED")
        if result.instance_id != instance_id or result.truncated_count != 0:
            raise ValueError("EG2_WORKER_OR_TRUNCATION_MISMATCH")
        if len(result.input_sha256) != len(batch) or any(
            not isinstance(digest, str) or re.fullmatch(r"[0-9a-f]{64}", digest) is None
            for digest in result.input_sha256
        ):
            raise ValueError("EG2_INPUT_DIGEST_READBACK_INVALID")
        input_hashes.extend(result.input_sha256)
        matrix = np.asarray(result.vectors, dtype=np.float32)
        if matrix.shape != (len(batch), 768) or not np.isfinite(matrix).all():
            raise ValueError("EG2_RESULT_ARRAY_INVALID")
        norms = np.linalg.norm(matrix, axis=1)
        if not np.allclose(norms, 1.0, atol=1e-2, rtol=0.0):
            raise ValueError("EG2_RESULT_NORMALIZATION_FAILED")
        batches.append(matrix)
        if profile is None:
            profile = result.encoder_profile
        elif result.encoder_profile != profile:
            raise ValueError("EG2_ENCODER_PROFILE_CHANGED_WITHIN_BATCH")
        if providers is None:
            providers = result.execution_providers
        elif result.execution_providers != providers:
            raise ValueError("EG2_EXECUTION_PROVIDER_CHANGED_WITHIN_BATCH")
    combined = np.concatenate(batches, axis=0)
    return combined, {
        "backend": "EG2_ONNX",
        "model": manifest.embedding_model,
        "prompt_name": prompt_name,
        "profile": profile,
        "dimensions": 768,
        "rows": len(texts),
        "batches": len(batches),
        "normalized": True,
        "input_text_sha256": _sha(_stable(list(texts))),
        "input_sha256": input_hashes,
        "artifact_manifest_sha256": artifact_digest,
        "tokenizer_sha256": tokenizer_digest,
        "worker_instance_id": instance_id,
        "execution_providers": list(providers or ()),
    }


def iter_eg2_document_proposals_v1(
    manifest: PipelineManifest, chunks: Iterable[ChunkRecord], *,
    expected_artifact_sha256: str, expected_tokenizer_sha256: str,
    batch_size: int = 4, maximum_chars: int = 1600,
) -> Iterator[tuple[list[Json], np.ndarray]]:
    """Stream experimental, noncanonical document proposals with transient vectors."""
    if manifest.embedding_backend != "EG2_ONNX" or not 1 <= batch_size <= 4:
        raise ValueError("EG2_STREAM_PROFILE_INVALID")
    if not all(isinstance(v, str) and re.fullmatch(r"[0-9a-f]{64}", v)
               for v in (expected_artifact_sha256, expected_tokenizer_sha256)):
        raise ValueError("EG2_STREAM_PINS_REQUIRED")
    from itertools import islice

    iterator = iter(chunks)
    offset = 0
    while batch := list(islice(iterator, batch_size)):
        if any(not c.chunk_id or not c.source_id or not c.source_revision or
               not c.document_checksum or not c.text or c.end_char <= c.start_char
               or not c.chunk_evidence_revision or c.start_byte < 0
               or c.end_byte - c.start_byte != len(c.text.encode("utf-8")) for c in batch):
            raise ValueError("EG2_STREAM_CHUNK_LINEAGE_INVALID")
        if len({c.chunk_id for c in batch}) != len(batch):
            raise ValueError("EG2_STREAM_DUPLICATE_CHUNK")
        vectors, recipe = _embed_manifest_texts_v1(
            manifest, [c.text for c in batch], purpose="document", maximum_chars=maximum_chars)
        if (recipe.get("artifact_manifest_sha256") != expected_artifact_sha256 or
                recipe.get("tokenizer_sha256") != expected_tokenizer_sha256):
            raise ValueError("EG2_STREAM_FINGERPRINT_MISMATCH")
        if vectors.shape != (len(batch), 768) or not np.isfinite(vectors).all():
            raise ValueError("EG2_STREAM_VECTOR_INVALID")
        input_hashes = recipe.get("input_sha256")
        if not isinstance(input_hashes, list) or len(input_hashes) != len(batch) or any(
            not isinstance(digest, str) or re.fullmatch(r"[0-9a-f]{64}", digest) is None
            for digest in input_hashes
        ):
            raise ValueError("EG2_STREAM_INPUT_DIGESTS_REQUIRED")
        proposals = [{
            "schema": "atlas.external-eg2-stream-proposal.v1",
            "stream_ordinal": offset + i, "chunk_id": c.chunk_id, "source_id": c.source_id,
            "source_revision": c.source_revision, "document_checksum": c.document_checksum,
            "chunk_evidence_revision": c.chunk_evidence_revision,
            "start_char": c.start_char, "end_char": c.end_char,
            "start_byte": c.start_byte, "end_byte": c.end_byte,
            "input_text_sha256": _sha(c.text),
            "embedding_input_sha256": input_hashes[i],
            "vector_f32le_sha256": sha256(vectors[i].astype("<f4", copy=False).tobytes()).hexdigest(),
            "embedding_recipe": recipe, "canonical_authority": False,
            "projection_admitted": False, "datastore_writes": False,
        } for i, c in enumerate(batch)]
        yield proposals, vectors
        offset += len(batch)


def read_ldr_export_urls(path: str | Path, *, allowed_domains: Sequence[str]) -> tuple[str, ...]:
    """Read URLs from an authenticated LDR result exported by the host.

    The existing /api/ldr/research endpoint is auth-guarded. This pipeline does
    not bypass that guard; the host or MCP layer exports the result and this
    function consumes only its source URLs as discovery nominations.
    """
    payload = json.loads(Path(path).read_text(encoding="utf-8"))
    result = payload.get("result", payload)
    sources = result.get("sources") or [] if isinstance(result, dict) else []
    urls: set[str] = set()
    for source in sources:
        if not isinstance(source, dict) or not source.get("url"):
            continue
        url = str(source["url"])
        try:
            enforce_allowed_domain(url, allowed_domains)
        except ValueError:
            continue
        urls.add(url)
    return tuple(sorted(urls))


def _firecrawl_auth(api_key: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"}


def build_firecrawl_crawl_v2_request(source: SourceConfig) -> Json:
    """Build the bounded Firecrawl request from the canonical source manifest."""
    if not source.base_urls:
        raise ValueError("FIRECRAWL_SOURCE_BASE_URL_REQUIRED")
    return {
        "url": source.base_urls[0],
        "includePaths": list(source.include_paths),
        "excludePaths": list(source.exclude_paths),
        "maxDiscoveryDepth": source.maximum_depth,
        "limit": source.maximum_pages,
        # Firecrawl v2 replaced the v1 ignoreSitemap boolean with this enum.
        "sitemap": "include" if source.follow_sitemap else "skip",
        "crawlEntireDomain": False,
        "allowExternalLinks": False,
        "allowSubdomains": False,
        "ignoreRobotsTxt": False,
        "scrapeOptions": {
            "formats": ["markdown"],
            "onlyMainContent": True,
            "removeBase64Images": True,
            "blockAds": True,
        },
    }


def firecrawl_crawl_v2(
    source: SourceConfig,
    *,
    api_key: str,
    poll_seconds: float = 2.0,
    maximum_wait_seconds: int = 600,
) -> tuple[PageArtifact, ...]:
    """Run a bounded Firecrawl v2 crawl and return normalized page artifacts."""
    root_url = source.base_urls[0]
    body = build_firecrawl_crawl_v2_request(source)
    submitted = _http_json(
        "https://api.firecrawl.dev/v2/crawl",
        method="POST",
        body=body,
        headers=_firecrawl_auth(api_key),
    )
    crawl_id = submitted.get("id")
    if not crawl_id:
        raise RuntimeError(f"FIRECRAWL_CRAWL_ID_MISSING:{submitted}")
    deadline = time.monotonic() + maximum_wait_seconds
    status: Json = {}
    while time.monotonic() < deadline:
        status = _http_json(
            f"https://api.firecrawl.dev/v2/crawl/{quote(str(crawl_id))}",
            headers=_firecrawl_auth(api_key),
        )
        state = str(status.get("status") or "")
        if state == "completed":
            break
        if state == "failed":
            raise RuntimeError(f"FIRECRAWL_CRAWL_FAILED:{crawl_id}")
        time.sleep(poll_seconds)
    else:
        raise TimeoutError(f"FIRECRAWL_CRAWL_TIMEOUT:{crawl_id}")

    pages: list[Json] = list(status.get("data") or [])
    next_url = status.get("next")
    while next_url:
        page = _http_json(str(next_url), headers=_firecrawl_auth(api_key))
        pages.extend(page.get("data") or [])
        next_url = page.get("next")
        if len(pages) >= source.maximum_pages:
            pages = pages[: source.maximum_pages]
            break

    artifacts: list[PageArtifact] = []
    for item in pages:
        if not isinstance(item, dict):
            continue
        metadata = item.get("metadata") or {}
        resolved = str(metadata.get("sourceURL") or metadata.get("url") or root_url)
        try:
            enforce_allowed_domain(resolved, source.allowed_domains)
        except ValueError:
            continue
        markdown = str(item.get("markdown") or "").strip()
        if not markdown:
            continue
        links = []
        for link in item.get("links") or []:
            try:
                enforce_allowed_domain(str(link), source.allowed_domains)
            except ValueError:
                continue
            links.append(str(link).split("#", 1)[0])
        artifacts.append(PageArtifact(
            source_id=source.source_id,
            source_revision=source.source_revision,
            requested_url=root_url,
            resolved_url=resolved,
            title=str(metadata.get("title") or urlparse(resolved).netloc),
            text=markdown,
            fetcher="FIRECRAWL_V2",
            raw_checksum=_sha(_stable(item)),
            normalized_checksum=_sha(markdown),
            outgoing_urls=tuple(sorted(set(links))),
            metadata={**metadata, "crawl_id": str(crawl_id)},
        ))
    return tuple(artifacts)


def _fetch_single(source: SourceConfig, url: str) -> PageArtifact:
    enforce_allowed_domain(url, source.allowed_domains)
    if source.default_fetcher == "FIRECRAWL_V2":
        api_key = os.environ.get("FIRECRAWL_API_KEY")
        if not api_key:
            raise RuntimeError("FIRECRAWL_API_KEY_REQUIRED")
        fetched = fetch_firecrawl_v2(url, api_key=api_key)
    elif source.default_fetcher == "DIRECT_MARKDOWN":
        fetched = fetch_direct_markdown(url)
    else:
        fetched = fetch_beautifulsoup(url)
    enforce_allowed_domain(fetched.resolved_url, source.allowed_domains)
    return PageArtifact(
        source_id=source.source_id,
        source_revision=source.source_revision,
        requested_url=url,
        resolved_url=fetched.resolved_url,
        title=fetched.title,
        text=fetched.markdown,
        fetcher=fetched.fetcher,
        raw_checksum=fetched.raw_checksum,
        normalized_checksum=fetched.normalized_checksum,
        outgoing_urls=fetched.outgoing_urls,
        metadata=fetched.metadata,
        retrieved_at=_now(),
    )


def discover_and_fetch(source: SourceConfig) -> tuple[PageArtifact, ...]:
    nominated: set[str] = set(source.pages or source.base_urls)
    for export in source.ldr_export_files:
        nominated.update(read_ldr_export_urls(export, allowed_domains=source.allowed_domains))
    if source.default_fetcher == "FIRECRAWL_CRAWL":
        api_key = os.environ.get("FIRECRAWL_API_KEY")
        if not api_key:
            raise RuntimeError("FIRECRAWL_API_KEY_REQUIRED")
        return firecrawl_crawl_v2(source, api_key=api_key)
    artifacts: list[PageArtifact] = []
    for url in sorted(nominated)[: source.maximum_pages]:
        artifacts.append(_fetch_single(source, url))
    return tuple(artifacts)


def make_stanza_pipeline(*, language: str = "en") -> Any:
    try:
        import stanza
    except ImportError as exc:  # pragma: no cover - environment dependent
        raise RuntimeError("stanza is required when --stanza is enabled") from exc
    return stanza.Pipeline(lang=language, processors="tokenize,pos,lemma,depparse", use_gpu=True, verbose=False)


def build_page_coordinate(source: SourceConfig, page: PageArtifact) -> Any:
    """ONE page-level DocCoordinateV1 for a fetched page/version, built natively from the manifest source and the
    page's normalized text. content_hash is the hash of the SAME normalized text the chunk byte spans address
    (chunk_document's whole-document normalization). Returns None when the source declares no provider/product."""
    if not (source.provider and source.product):
        return None
    from atlas_doc_coordinate import build_doc_coordinate
    from atlas_external_docs import _normalize_ws

    qualification = source.version_qualification or "CURRENT_UPSTREAM"
    if page.requested_url in source.unversioned_urls or page.resolved_url in source.unversioned_urls:
        qualification = "UNVERSIONED"
    if qualification in ("EXACT_VERSION", "MAJOR_VERSION"):
        if not source.product_version:
            raise ValueError(f"DOC_COORDINATE_PRODUCT_VERSION_REQUIRED:{source.source_id}")
        product_version = source.product_version
    else:  # never fabricate an exact version for a live/current page
        product_version = f"{qualification}@{(page.retrieved_at or '')[:10] or 'undated'}"
    return build_doc_coordinate(
        provider=source.provider, product=source.product, product_version=product_version, url=page.resolved_url,
        content_hash=_sha(_normalize_ws(page.text)), architecture=source.architecture, language=source.language,
    )


def compile_chunks(
    pages: Sequence[PageArtifact],
    *,
    stanza_pipeline: Any | None,
    stanza_model_revision: str,
    maximum_chars: int,
    overlap_chars: int,
    coordinate_for: Callable[[PageArtifact], Any] | None = None,
    chunk_identity_version: str = "V1",
) -> tuple[ChunkRecord, ...]:
    chunks: list[ChunkRecord] = []
    for page in pages:
        nlp = None
        if stanza_pipeline is not None:
            nlp = lambda text, pipeline=stanza_pipeline: stanza_observations(
                text,
                pipeline=pipeline,
                model_revision=stanza_model_revision,
            )
        chunks.extend(chunk_document(
            source_id=page.source_id,
            source_revision=page.source_revision,
            source_url=page.resolved_url,
            title=page.title,
            text=page.text,
            maximum_chars=maximum_chars,
            overlap_chars=overlap_chars,
            nlp=nlp,
            doc_coordinate=coordinate_for(page) if coordinate_for else None,
            chunk_identity_version=chunk_identity_version,
        ))
    return tuple(chunks)


def preview_domain_ontology_admission(
    chunks: Sequence[ChunkRecord],
    *,
    source_namespace: str | None,
    ontology_revision: str | None,
    classification_revision: str,
    mapping_revision_value: str,
) -> Json:
    """Read-only OKF classifier admission preview; never persists or projects."""

    if not source_namespace:
        return {
            "schema": "atlas.okf-domain-ontology-admission-preview.v1",
            "status": "SOURCE_NAMESPACE_UNPROVEN",
            "chunkCount": len(chunks), "signalCount": 0, "admittedCount": 0,
            "rejectedCount": 0, "writesPerformed": False, "canonicalAuthority": False,
        }
    if not ontology_revision:
        return {
            "schema": "atlas.okf-domain-ontology-admission-preview.v1",
            "status": "ONTOLOGY_REVISION_UNPROVEN",
            "chunkCount": len(chunks), "signalCount": 0, "admittedCount": 0,
            "rejectedCount": 0, "writesPerformed": False, "canonicalAuthority": False,
        }

    statuses: list[str] = []
    evidence_refs: list[str] = []
    for chunk in chunks:
        signal = build_domain_classification_signal_from_chunk(
            domain_label=chunk.domain_class,
            confidence=1.0,
            classification_revision=classification_revision,
            mapping_revision_value=mapping_revision_value,
            ontology_revision=ontology_revision,
            source_namespace=source_namespace,
            source_revision=chunk.source_revision,
            chunk_id=chunk.chunk_id,
            start_char=chunk.start_char,
            end_char=chunk.end_char,
        )
        admission = admit_domain_classification(signal.domainLabel, confidence=signal.confidence)
        statuses.append(admission.status)
        evidence_refs.extend(signal.evidenceRefs)
    admitted = sum(status == "ADMITTED" for status in statuses)
    return {
        "schema": "atlas.okf-domain-ontology-admission-preview.v1",
        "status": "PREVIEW_PROVEN" if all(status == "ADMITTED" for status in statuses) else "PARTIAL",
        "chunkCount": len(chunks), "signalCount": len(statuses),
        "admittedCount": admitted, "rejectedCount": len(statuses) - admitted,
        "statusCounts": {status: statuses.count(status) for status in sorted(set(statuses))},
        "evidenceRefCount": len(set(evidence_refs)),
        "writesPerformed": False, "canonicalAuthority": False,
    }


def compute_page_rank_features(pages: Sequence[PageArtifact], chunks: Sequence[ChunkRecord]) -> tuple[dict[str, Json], Json]:
    urls = tuple(sorted({page.resolved_url for page in pages}))
    url_set = set(urls)
    edges: list[tuple[str, str]] = []
    for page in pages:
        for target in page.outgoing_urls:
            if target in url_set:
                edges.append((page.resolved_url, target))
    scores, receipt = deterministic_pagerank(urls, edges)
    rows: dict[str, Json] = {}
    for chunk in chunks:
        rows[chunk.chunk_id] = {"pagerank": float(scores.get(chunk.source_url, 0.0))}
    return rows, receipt


def compute_low_rank_features(embeddings: np.ndarray, chunks: Sequence[ChunkRecord], *, rank: int) -> tuple[dict[str, Json], Json]:
    probabilities, receipt = low_rank_sample_query_features(embeddings, rank=rank)
    rows = {
        chunk.chunk_id: {
            "low_rank_rank": int(receipt["rank"]),
            "tang_sampling_weight": float(probabilities[index]),
        }
        for index, chunk in enumerate(chunks)
    }
    return rows, receipt


def compute_cluster_features(
    embeddings: np.ndarray,
    chunks: Sequence[ChunkRecord],
    *,
    n_clusters: int,
    som_rows: int,
    som_columns: int,
) -> tuple[dict[str, Json], Json]:
    """Invoke the existing Parent Atlas cuVS KMeans and deterministic SOM."""
    from atlas_compute.cluster_softmax import run_cuvs_soft_kmeans
    from atlas_compute.som import train_deterministic_som

    clusters = min(n_clusters, len(chunks))
    labels, _centroids, probabilities, kmeans_receipt = run_cuvs_soft_kmeans(
        embeddings,
        n_clusters=clusters,
        input_normalization="l2_row",
        streaming_batch_size=max(1, min(8192, len(chunks))),
    )
    coordinates, _codebook, som_receipt = train_deterministic_som(
        embeddings,
        grid_rows=som_rows,
        grid_columns=som_columns,
    )
    coords = np.asarray(coordinates.detach().cpu().numpy() if hasattr(coordinates, "detach") else coordinates, dtype=np.int64)
    rows: dict[str, Json] = {}
    for index, chunk in enumerate(chunks):
        label = int(labels[index])
        rows[chunk.chunk_id] = {
            "kmeans_cluster": label,
            "kmeans_probability": float(probabilities[index, label]),
            "som_row": int(coords[index, 0]),
            "som_column": int(coords[index, 1]),
            "som_cell": f"{int(coords[index, 0])}:{int(coords[index, 1])}",
        }
    return rows, {
        "schema": "atlas.external-doc-cluster-receipt.v1",
        "kmeans": kmeans_receipt.to_dict(),
        "som": som_receipt.to_dict(),
        "canonical_authority": False,
    }


def merge_feature_rows(*feature_sets: Mapping[str, Mapping[str, Any]]) -> dict[str, Json]:
    result: dict[str, Json] = {}
    for feature_set in feature_sets:
        for chunk_id, values in feature_set.items():
            result.setdefault(chunk_id, {}).update(values)
    return result


def build_qdrant_points(
    chunks: Sequence[ChunkRecord],
    embeddings: np.ndarray,
    *,
    feature_rows: Mapping[str, Mapping[str, Any]],
    producer_revision: str,
    embedding_recipe: Mapping[str, Any] | None = None,
) -> list[Json]:
    points = qdrant_points(
        chunks,
        embeddings,
        feature_rows=feature_rows,
        producer_revision=producer_revision,
    )
    for chunk, point in zip(chunks, points, strict=True):
        point["id"] = deterministic_qdrant_uuid(chunk.chunk_id)
        point["payload"]["qdrant_point_id"] = point["id"]
        point["payload"]["qdrant_point_id_is_canonical"] = False
        point["payload"].setdefault("language", "en")
        if embedding_recipe is not None:
            point["payload"]["embedding_recipe"] = dict(embedding_recipe)
        coordinate = chunk.doc_coordinate
        if coordinate is not None:
            coordinate_payload = (
                coordinate.to_json_dict()
                if callable(getattr(coordinate, "to_json_dict", None))
                else coordinate
            )
            if not isinstance(coordinate_payload, Mapping):
                raise ValueError("DOC_COORDINATE_PAYLOAD_INVALID")
            for field_name in ("provider", "product", "product_version", "architecture", "language", "evidence_revision"):
                value = coordinate_payload.get(field_name)
                if isinstance(value, str) and value.strip():
                    target_name = "document_evidence_revision" if field_name == "evidence_revision" else field_name
                    point["payload"][target_name] = value
    return points


def qdrant_headers(manifest: PipelineManifest) -> dict[str, str]:
    headers = {"Content-Type": "application/json"}
    if manifest.qdrant_api_key_env:
        api_key = os.environ.get(manifest.qdrant_api_key_env)
        if api_key:
            headers["api-key"] = api_key
    return headers


def qdrant_upsert(manifest: PipelineManifest, points: Sequence[Json], *, batch_size: int = 128) -> Json:
    receipts: list[Json] = []
    base = manifest.qdrant_url.rstrip("/")
    collection = quote(manifest.qdrant_collection, safe="")
    for start in range(0, len(points), batch_size):
        batch = list(points[start : start + batch_size])
        response = _http_json(
            f"{base}/collections/{collection}/points?wait=true",
            method="PUT",
            body={"points": batch},
            headers=qdrant_headers(manifest),
        )
        receipts.append(response)
    return {
        "schema": "atlas.external-doc-qdrant-upsert-receipt.v1",
        "collection": manifest.qdrant_collection,
        "points": len(points),
        "batches": len(receipts),
        "response_checksum": _sha(_stable(receipts)),
        "canonical_authority": False,
    }


def qdrant_payload_index_requests(manifest: PipelineManifest) -> tuple[tuple[str, Json], ...]:
    base = manifest.qdrant_url.rstrip("/")
    collection = quote(manifest.qdrant_collection, safe="")
    return tuple(
        (
            f"{base}/collections/{collection}/index?wait=true",
            {"field_name": field_name, "field_schema": field_schema},
        )
        for field_name, field_schema in QDRANT_PAYLOAD_INDEXES
    )


def qdrant_ensure_payload_indexes(manifest: PipelineManifest) -> Json:
    results = []
    for url, body in qdrant_payload_index_requests(manifest):
        results.append(_http_json(url, method="PUT", body=body, headers=qdrant_headers(manifest)))
    return {
        "schema": "atlas.external-doc-payload-index-receipt.v1",
        "collection": manifest.qdrant_collection,
        "fields": [field for field, _schema in QDRANT_PAYLOAD_INDEXES],
        "response_checksum": _sha(_stable(results)),
        "canonical_authority": False,
    }


def qdrant_query_body(
    query_vector: Sequence[float],
    *,
    prefetch_k: int,
    exact_refine_k: int,
    source_revision: str | None = None,
    domain_class: str | None = None,
    provider: str | None = None,
    product: str | None = None,
    product_version: str | None = None,
    architecture: str | None = None,
) -> Json:
    if exact_refine_k <= 0 or prefetch_k < exact_refine_k:
        raise ValueError("INVALID_QDRANT_REFINEMENT_LIMITS")
    query = list(float(value) for value in query_vector)
    if len(query) != 768:
        raise ValueError("QUERY_VECTOR_MUST_BE_768D")
    if (product_version or architecture) and not product:
        raise ValueError("PRODUCT_REQUIRED_FOR_VERSION_OR_ARCHITECTURE_FILTER")
    must = []
    if source_revision:
        must.append({"key": "source_revision", "match": {"value": source_revision}})
    if domain_class:
        must.append({"key": "domain_class", "match": {"value": domain_class}})
    for field_name, value in (
        ("provider", provider),
        ("product", product),
        ("product_version", product_version),
        ("architecture", architecture),
    ):
        if value:
            must.append({"key": field_name, "match": {"value": value}})
    query_filter = {"must": must} if must else None
    body: Json = {
        "prefetch": {
            "query": query,
            "limit": prefetch_k,
            "params": {"quantization": {"ignore": False, "rescore": False}},
        },
        "query": query,
        "limit": exact_refine_k,
        "params": {"quantization": {"ignore": False, "rescore": True, "oversampling": 2.0}},
        "with_payload": True,
        "with_vector": False,
    }
    if query_filter:
        body["prefetch"]["filter"] = query_filter
        body["filter"] = query_filter
    return body


def qdrant_smoke_query(
    manifest: PipelineManifest,
    query_vector: Sequence[float],
    *,
    prefetch_k: int = 64,
    exact_refine_k: int = 8,
    source_revision: str | None = None,
    domain_class: str | None = None,
    provider: str | None = None,
    product: str | None = None,
    product_version: str | None = None,
    architecture: str | None = None,
) -> Json:
    base = manifest.qdrant_url.rstrip("/")
    collection = quote(manifest.qdrant_collection, safe="")
    body = qdrant_query_body(
        query_vector,
        prefetch_k=prefetch_k,
        exact_refine_k=exact_refine_k,
        source_revision=source_revision,
        domain_class=domain_class,
        provider=provider,
        product=product,
        product_version=product_version,
        architecture=architecture,
    )
    response = _http_json(
        f"{base}/collections/{collection}/points/query",
        method="POST",
        body=body,
        headers=qdrant_headers(manifest),
    )
    result = response.get("result")
    points = result.get("points") if isinstance(result, dict) else None
    if not isinstance(points, list):
        points = result if isinstance(result, list) else []
    proposal_hits = _external_doc_proposal_hits_v1(points)
    return {
        "schema": "atlas.external-doc-retrieval-smoke-receipt.v1",
        "collection": manifest.qdrant_collection,
        "prefetch_k": prefetch_k,
        "exact_refine_k": exact_refine_k,
        "filters": {
            key: value for key, value in {
                "source_revision": source_revision,
                "domain_class": domain_class,
                "provider": provider,
                "product": product,
                "product_version": product_version,
                "architecture": architecture,
            }.items() if value is not None
        },
        "result_count": len(points),
        "result_ids": [str(point.get("id")) for point in points if isinstance(point, dict)],
        "proposal_hits": proposal_hits,
        "proposal_only": True,
        "response_checksum": _sha(_stable(response)),
        "canonical_authority": False,
        "writes_performed": False,
    }


def _external_doc_proposal_hits_v1(points: Sequence[Any]) -> list[Json]:
    """Validate and expose indexed Qdrant hit identity without claiming source authority.

    The chunk checksum and byte span prove consistency with the stored payload
    only. Independent source-page readback remains the citation authority.
    """
    hits: list[Json] = []
    for rank, point in enumerate(points, start=1):
        if not isinstance(point, Mapping):
            raise ValueError(f"QDRANT_PROPOSAL_POINT_INVALID:{rank}")
        payload = point.get("payload")
        if not isinstance(payload, Mapping):
            raise ValueError(f"QDRANT_PROPOSAL_PAYLOAD_MISSING:{rank}")
        score = point.get("score")
        if isinstance(score, bool) or not isinstance(score, (int, float)) or not math.isfinite(float(score)):
            raise ValueError(f"QDRANT_PROPOSAL_SCORE_INVALID:{rank}")
        text = payload.get("text")
        start_byte = payload.get("start_byte")
        end_byte = payload.get("end_byte")
        if not isinstance(text, str) or not text:
            raise ValueError(f"QDRANT_PROPOSAL_TEXT_MISSING:{rank}")
        if type(start_byte) is not int or type(end_byte) is not int or start_byte < 0 or end_byte <= start_byte:
            raise ValueError(f"QDRANT_PROPOSAL_BYTE_SPAN_INVALID:{rank}")
        if len(text.encode("utf-8")) != end_byte - start_byte:
            raise ValueError(f"QDRANT_PROPOSAL_BYTE_LENGTH_MISMATCH:{rank}")
        chunk_checksum = payload.get("chunk_checksum")
        if not isinstance(chunk_checksum, str) or chunk_checksum != _sha(text):
            raise ValueError(f"QDRANT_PROPOSAL_CHUNK_CHECKSUM_MISMATCH:{rank}")
        source_url = payload.get("source_url")
        parsed_url = urlparse(source_url) if isinstance(source_url, str) else None
        if parsed_url is None or parsed_url.scheme not in {"http", "https"} or not parsed_url.netloc:
            raise ValueError(f"QDRANT_PROPOSAL_SOURCE_URL_INVALID:{rank}")
        required = ("chunk_id", "source_id", "source_revision", "document_checksum")
        if any(not isinstance(payload.get(key), str) or not payload[key].strip() for key in required):
            raise ValueError(f"QDRANT_PROPOSAL_IDENTITY_INCOMPLETE:{rank}")
        point_id = point.get("id")
        if not isinstance(point_id, (str, int)) or isinstance(point_id, bool):
            raise ValueError(f"QDRANT_PROJECTION_POINT_ID_INVALID:{rank}")
        hits.append({
            "rank": rank,
            "score": float(score),
            "projection_point_id": str(point_id),
            "chunk_id": payload["chunk_id"],
            "source_id": payload["source_id"],
            "source_revision": payload["source_revision"],
            "source_url": source_url,
            "document_checksum": payload["document_checksum"],
            "chunk_checksum": chunk_checksum,
            "source_byte_span": {"start": start_byte, "end": end_byte},
            "text": text,
            "authority": "PROPOSAL_ONLY",
            "evidence_qualification": "INDEX_PAYLOAD_ONLY",
        })
    return hits


def qdrant_query_only(
    manifest: PipelineManifest,
    query: str,
    *,
    maximum_chars: int = 1600,
    provider: str | None = None,
    product: str | None = None,
    product_version: str | None = None,
    architecture: str | None = None,
) -> Json:
    """Embed one bounded query and perform a read-only Qdrant lookup without crawling or upserting."""
    normalized_query = query.strip()
    if not normalized_query:
        raise ValueError("QUERY_REQUIRED")
    query_vectors, embedding_recipe = _embed_manifest_texts_v1(
        manifest, [normalized_query], purpose="query", maximum_chars=maximum_chars,
    )
    embedding = query_vectors[0]
    result = qdrant_smoke_query(
        manifest,
        embedding,
        provider=provider,
        product=product,
        product_version=product_version,
        architecture=architecture,
    )
    return {
        "schema": "atlas.external-doc-query-only-receipt.v1",
        "status": "EXECUTED_READ_ONLY",
        "query_sha256": _sha(normalized_query),
        "embedding_model": manifest.embedding_model,
        "embedding_backend": embedding_recipe["backend"],
        "embedding_prompt_name": embedding_recipe["prompt_name"],
        "embedding_recipe": embedding_recipe,
        "embedding_dimension": int(embedding.shape[0]),
        "embedding_sha256": _sha(np.ascontiguousarray(embedding, dtype=np.float32).tobytes()),
        "retrieval": result,
        "canonical_authority": False,
        "writes_performed": False,
    }


def _safe_filename(url: str) -> str:
    parsed = urlparse(url)
    raw = f"{parsed.netloc}{parsed.path}".strip("/") or parsed.netloc
    slug = re.sub(r"[^A-Za-z0-9._-]+", "-", raw).strip("-")[:160]
    return slug or _sha(url)[:16]


def write_source_artifacts(
    root: Path,
    source: SourceConfig,
    pages: Sequence[PageArtifact],
    chunks: Sequence[ChunkRecord],
    *,
    workspace_revision: str | None = None,
    oak_responses_by_chunk: Mapping[str, Mapping[str, Any]] | None = None,
    oak_review_failures_by_chunk: Mapping[str, str] | None = None,
) -> Json:
    source_root = root / source.output_namespace
    raw_root = source_root / "raw"
    raw_root.mkdir(parents=True, exist_ok=True)
    page_receipts = []
    normalized_page_readbacks: dict[tuple[str, str, str], Json] = {}
    for page in pages:
        name = _safe_filename(page.resolved_url)
        markdown_path = raw_root / f"{name}.md"
        normalized_path = raw_root / f"{name}.{_sha(page.resolved_url)[:12]}.normalized.md"
        normalized_text = _normalize_ws(page.text)
        receipt_path = raw_root / f"{name}.json"
        _write_utf8(markdown_path, page.text)
        _write_utf8(normalized_path, normalized_text)
        normalized_bytes = normalized_path.read_bytes()
        normalized_checksum = _sha(normalized_bytes)
        if not re.fullmatch(r"[0-9a-f]{64}", page.normalized_checksum or ""):
            raise ValueError("CAPTURE_READBACK_SHA256_REQUIRED")
        if normalized_checksum != page.normalized_checksum:
            raise ValueError("NORMALIZED_CAPTURE_READBACK_CHECKSUM_MISMATCH")
        page_identity = (page.source_id, page.source_revision, page.resolved_url)
        prior_readback = normalized_page_readbacks.get(page_identity)
        if prior_readback is not None and prior_readback["content_sha256"] != normalized_checksum:
            raise ValueError("NORMALIZED_CAPTURE_IDENTITY_COLLISION")
        normalized_page_readbacks[page_identity] = {
            "source_id": page.source_id,
            "source_revision": page.source_revision,
            "source_url": page.resolved_url,
            "content_sha256": normalized_checksum,
            "content_bytes": normalized_bytes,
            "normalized_path": str(normalized_path),
        }
        receipt = {
            **asdict(page),
            "text": None,
            "markdown_path": str(markdown_path),
            "normalized_markdown_path": str(normalized_path),
            "normalized_artifact_checksum": normalized_checksum,
            "fetched_at": page.retrieved_at or _now(),
            "canonical_authority": False,
        }
        _write_utf8(receipt_path, json.dumps(receipt, indent=2, sort_keys=True) + "\n")
        page_receipts.append(receipt)
    chunks_path = source_root / "chunks.jsonl"
    chunks_bytes = "".join(
        json.dumps(chunk.to_dict(), sort_keys=True, ensure_ascii=False) + "\n"
        for chunk in chunks
    )
    _write_utf8(chunks_path, chunks_bytes)
    # Re-read each proposed evidence span from the exact normalized page bytes
    # before writing a batch artifact.  This is a local integrity check only:
    # it does not admit ontology IDs or authorize a Graphify/cache write.
    pages_by_identity = normalized_page_readbacks
    relation_candidate_rows: list[Json] = []
    api_document_fact_rows: list[Json] = []
    for chunk in chunks:
        page_readback = pages_by_identity.get((chunk.source_id, chunk.source_revision, chunk.source_url))
        page_bytes = page_readback.get("content_bytes") if page_readback is not None else None
        chunk_readback_valid = False
        if (
            isinstance(page_bytes, bytes)
            and page_readback is not None
            and chunk.document_checksum == page_readback.get("content_sha256")
            and 0 <= chunk.start_byte < chunk.end_byte <= len(page_bytes)
        ):
            try:
                chunk_readback_valid = (
                    page_bytes[chunk.start_byte:chunk.end_byte].decode("utf-8", errors="strict") == chunk.text
                    and _sha(page_bytes) == chunk.document_checksum
                )
            except UnicodeDecodeError:
                chunk_readback_valid = False
        if chunk.api_signatures:
            if not chunk_readback_valid:
                api_document_fact_rows.append({
                    "schema": "atlas.external-doc-api-fact-record.v1",
                    "source_id": chunk.source_id,
                    "source_revision": chunk.source_revision,
                    "chunk_id": chunk.chunk_id,
                    "chunk_checksum": _sha(chunk.text),
                    "status": "BLOCKED_CHUNK_SOURCE_READBACK_MISMATCH",
                    "facts": [],
                    "canonical_authority": False,
                })
            else:
                try:
                    facts = extract_api_document_facts_v1(
                        document_id=chunk.source_id,
                        chunk_id=chunk.chunk_id,
                        source_url=chunk.source_url,
                        source_revision=chunk.source_revision,
                        markdown_text=chunk.text,
                        heading=" / ".join(chunk.heading_path),
                        expected_content_sha256=f"sha256:{_sha(chunk.text)}",
                        extractor_revision="api-document-fact-v1|external-doc-chunk-v1",
                    )
                except ValueError as error:
                    api_document_fact_rows.append({
                        "schema": "atlas.external-doc-api-fact-record.v1",
                        "source_id": chunk.source_id,
                        "source_revision": chunk.source_revision,
                        "chunk_id": chunk.chunk_id,
                        "chunk_checksum": _sha(chunk.text),
                        "status": str(error),
                        "facts": [],
                        "canonical_authority": False,
                    })
                else:
                    api_document_fact_rows.append({
                        "schema": "atlas.external-doc-api-fact-record.v1",
                        "source_id": chunk.source_id,
                        "source_revision": chunk.source_revision,
                        "chunk_id": chunk.chunk_id,
                        "chunk_checksum": _sha(chunk.text),
                        "status": "PENDING_ONTOLOGY_REVIEW",
                        "facts": facts,
                        "canonical_authority": False,
                    })
        for relation in chunk.ontology_tuples:
            try:
                evidence_validation = validate_stanza_relation_candidate_v1(
                    relation=relation,
                    source_readback=page_readback or {},
                    chunk=chunk.to_dict(),
                )
                validation, reason = evidence_validation["status"], ""
            except ValueError as error:
                validation, reason = "REJECTED", str(error)
            row = {
                "schema": "atlas.external-doc-relation-candidate.v1",
                "source_namespace": source.source_namespace,
                "source_id": chunk.source_id,
                "source_revision": chunk.source_revision,
                "chunk_id": chunk.chunk_id,
                "chunk_checksum": _sha(chunk.text),
                "chunk_evidence_revision": chunk.chunk_evidence_revision,
                "candidate": relation,
                "span_validation": validation,
                "validation_reason": reason,
                "canonical_authority": False,
                "admission_state": "PROPOSAL_ONLY" if validation == "SPAN_READBACK_VERIFIED" else validation,
                "hypergraph_proposal": None,
                "ontology_mapping_status": "UNMAPPED_REVIEW_REQUIRED",
                "proposal_bridge_status": "EVIDENCE_NOT_VERIFIED",
            }
            if validation == "SPAN_READBACK_VERIFIED" and workspace_revision:
                try:
                    proposal = build_external_doc_relation_proposal_v1(
                        candidate_row=row,
                        chunk=chunk.to_dict(),
                        source_readback=page_readback or {},
                        workspace_revision=workspace_revision,
                    )
                    row["hypergraph_proposal"] = proposal.to_dict()
                    row["proposal_bridge_status"] = "PROPOSAL_BUILT_UNMAPPED"
                except (TypeError, ValueError) as error:
                    row["proposal_bridge_status"] = str(error) or "PROPOSAL_BRIDGE_REJECTED"
            elif validation == "SPAN_READBACK_VERIFIED":
                row["proposal_bridge_status"] = "WORKSPACE_REVISION_UNPROVEN"
            relation_candidate_rows.append(row)
    relation_candidates_path = source_root / "relation-candidates.jsonl"
    chunks_by_id: dict[str, Json] = {}
    for chunk in chunks:
        if chunk.chunk_id in chunks_by_id:
            raise ValueError("RELATION_CANDIDATE_CHUNK_ID_DUPLICATE")
        chunks_by_id[chunk.chunk_id] = chunk.to_dict()
    relation_candidate_publication = publish_validated_relation_candidates_jsonl_v1(
        path=relation_candidates_path,
        rows=relation_candidate_rows,
        sources_by_identity=pages_by_identity,
        chunks_by_id=chunks_by_id,
    )
    relation_candidates_readback = relation_candidates_path.read_bytes()
    oak_review_path: Path | None = None
    oak_review_rows: list[Json] = []
    if oak_responses_by_chunk is not None:
        for row in relation_candidate_rows:
            if row.get("span_validation") != "SPAN_READBACK_VERIFIED":
                continue
            chunk_id = str(row.get("chunk_id") or "")
            chunk = chunks_by_id.get(chunk_id)
            relation = row.get("candidate")
            source_key = (str(row.get("source_id") or ""), str(row.get("source_revision") or ""), str(chunk.get("source_url") or "") if chunk else "")
            source_readback = pages_by_identity.get(source_key)
            response = oak_responses_by_chunk.get(chunk_id)
            if not isinstance(relation, Mapping) or not isinstance(chunk, Mapping) or not isinstance(source_readback, Mapping):
                oak_review_rows.append({"schema": "atlas.doc14-relation-oak-review-record.v1", "chunkId": chunk_id, "status": "SOURCE_BINDING_MISSING", "canonicalAuthority": False, "writesPerformed": False})
                continue
            if not isinstance(response, Mapping):
                failure = (oak_review_failures_by_chunk or {}).get(chunk_id)
                oak_review_rows.append({"schema": "atlas.doc14-relation-oak-review-record.v1", "chunkId": chunk_id, "status": "OAK_QUERY_FAILED" if failure else "OAK_RESPONSE_NOT_SUPPLIED", "failure": failure, "canonicalAuthority": False, "writesPerformed": False})
                continue
            try:
                oak_review_rows.append(build_doc14_relation_oak_review_v1(
                    relation=relation,
                    source_readback=source_readback,
                    chunk=chunk,
                    oak_response=response,
                ))
            except ValueError as error:
                oak_review_rows.append({"schema": "atlas.doc14-relation-oak-review-record.v1", "chunkId": chunk_id, "status": "REJECTED_OAK_RESPONSE", "failure": str(error), "canonicalAuthority": False, "writesPerformed": False})
        oak_review_path = source_root / "relation-oak-review.jsonl"
        oak_review_bytes = "".join(json.dumps(row, sort_keys=True, ensure_ascii=False) + "\n" for row in oak_review_rows).encode("utf-8")
        _write_utf8(oak_review_path, oak_review_bytes.decode("utf-8"))
        if oak_review_path.read_bytes() != oak_review_bytes:
            raise RuntimeError("DOC14_OAK_REVIEW_ARTIFACT_READBACK_MISMATCH")
    api_document_facts_path = source_root / "api-document-facts.jsonl"
    api_document_facts_bytes = "".join(
        json.dumps(row, sort_keys=True, ensure_ascii=False) + "\n"
        for row in api_document_fact_rows
    )
    _write_utf8(api_document_facts_path, api_document_facts_bytes)
    api_document_facts_readback = api_document_facts_path.read_bytes()
    if api_document_facts_readback != api_document_facts_bytes.encode("utf-8"):
        raise RuntimeError("API_DOCUMENT_FACT_ARTIFACT_READBACK_MISMATCH")
    return {
        "source_id": source.source_id,
        "source_namespace": source.source_namespace,
        "pages": len(pages),
        "chunks": len(chunks),
        "chunks_path": str(chunks_path),
        "relation_candidates_path": str(relation_candidates_path),
        "relation_candidate_count": len(relation_candidate_rows),
        "relation_candidate_bound_count": sum(row["span_validation"] == "SPAN_READBACK_VERIFIED" for row in relation_candidate_rows),
        "relation_candidate_unbound_count": sum(row["span_validation"] == "UNBOUND_EVIDENCE" for row in relation_candidate_rows),
        "relation_candidate_rejected_count": sum(row["span_validation"] == "REJECTED" for row in relation_candidate_rows),
        "relation_proposal_bridged_count": sum(row["proposal_bridge_status"] == "PROPOSAL_BUILT_UNMAPPED" for row in relation_candidate_rows),
        "relation_proposal_bridge_blocked_count": sum(row["span_validation"] == "SPAN_READBACK_VERIFIED" and row["proposal_bridge_status"] != "PROPOSAL_BUILT_UNMAPPED" for row in relation_candidate_rows),
        "relation_candidates_checksum": _sha(relation_candidates_readback),
        "relation_candidate_publication": relation_candidate_publication,
        "relation_oak_review_path": str(oak_review_path) if oak_review_path else None,
        "relation_oak_review_count": len(oak_review_rows),
        "relation_oak_review_checksum": _sha(oak_review_path.read_bytes()) if oak_review_path else None,
        "relation_oak_review_admission_count": 0,
        "api_document_facts_path": str(api_document_facts_path),
        "api_document_fact_record_count": len(api_document_fact_rows),
        "api_document_fact_pending_count": sum(row["status"] == "PENDING_ONTOLOGY_REVIEW" for row in api_document_fact_rows),
        "api_document_fact_blocked_count": sum(row["status"] != "PENDING_ONTOLOGY_REVIEW" for row in api_document_fact_rows),
        "api_document_facts_checksum": _sha(api_document_facts_readback),
        "page_receipt_checksum": _sha(_stable(page_receipts)),
    }


def build_knowledge_stage_receipts_v1(
    *, manifest_revision: str, workspace_revision: str, producer_revision: str,
    stages: Mapping[str, Mapping[str, Any]],
) -> list[Json]:
    """Bind observed pipeline outputs to their existing manifest identities."""
    if not all((manifest_revision, workspace_revision, producer_revision)):
        raise ValueError("KNOWLEDGE_STAGE_IDENTITY_REQUIRED")
    receipts = []
    for stage, observation in stages.items():
        status = observation.get("status")
        if status not in {"PROVEN", "PARTIAL", "SKIPPED", "FAILED", "BLOCKED"}:
            raise ValueError("KNOWLEDGE_STAGE_STATUS_INVALID")
        body = {
            "schema": "atlas.knowledge-stage-observation.v1",
            "manifest_revision": manifest_revision, "workspace_revision": workspace_revision,
            "producer_revision": producer_revision, "stage": stage, "status": status,
            "observation_checksum": _sha(_stable(observation)),
            "canonical_authority": False, "cache_reuse_authorized": False,
        }
        receipts.append({**body, "receipt_checksum": _sha(_stable(body))})
    return receipts


def run_pipeline(
    manifest: PipelineManifest,
    *,
    prior_manifest: PipelineManifest | None = None,
    enable_stanza: bool,
    enable_clusters: bool,
    write_qdrant: bool,
    smoke_query: str | None,
    acquire_only: bool = False,
    maximum_chars: int = 1600,
    overlap_chars: int = 200,
    oak_review: bool = False,
    oak_sidecar_url: str | None = None,
    smoke_provider: str | None = None,
    smoke_product: str | None = None,
    smoke_product_version: str | None = None,
    smoke_architecture: str | None = None,
) -> Json:
    if oak_review and not oak_sidecar_url:
        raise ValueError("OAK_REVIEW_REQUIRES_EXPLICIT_SIDECAR_URL")
    selected_sources, recrawl_plan = _sources_selected_by_recrawl_plan(manifest, prior_manifest)
    if not selected_sources:
        return {
            "schema": "atlas.okf-docs-pipeline-receipt.v1",
            "status": "NO_MANIFEST_DELTA",
            "manifest_revision": manifest.manifest_revision,
            "source_receipts": [],
            "page_count": 0,
            "chunk_count": 0,
            "recrawl_delta": recrawl_plan,
            "canonical_authority": False,
            "writes_performed": False,
        }
    root = Path(manifest.output_root).resolve()
    stanza_pipeline = make_stanza_pipeline() if enable_stanza else None
    all_pages: list[PageArtifact] = []
    all_chunks: list[ChunkRecord] = []
    source_receipts: list[Json] = []
    for source in selected_sources:
        pages = discover_and_fetch(source)
        chunks = compile_chunks(
            pages,
            stanza_pipeline=stanza_pipeline,
            stanza_model_revision="stanza-en-default",
            maximum_chars=maximum_chars,
            overlap_chars=overlap_chars,
            coordinate_for=lambda page, source=source: build_page_coordinate(source, page),
            chunk_identity_version=source.chunk_identity_version,
        )
        all_pages.extend(pages)
        all_chunks.extend(chunks)
        oak_responses: dict[str, Json] | None = None
        oak_failures: dict[str, str] | None = None
        if oak_review:
            oak_responses, oak_failures = query_oak_review_for_chunks_v1(
                chunks, sidecar_url=str(oak_sidecar_url),
            )
        source_receipts.append(write_source_artifacts(
            root,
            source,
            pages,
            chunks,
            workspace_revision=manifest.workspace_revision,
            oak_responses_by_chunk=oak_responses,
            oak_review_failures_by_chunk=oak_failures,
        ))

    if not all_chunks:
        raise RuntimeError("NO_EXTERNAL_DOC_CHUNKS")
    if acquire_only:
        receipt = {
            "schema": "atlas.okf-docs-pipeline-receipt.v1",
            "status": "ACQUISITION_ONLY",
            "manifest_revision": manifest.manifest_revision,
            "workspace_revision": manifest.workspace_revision,
            "source_snapshot_revision": manifest.source_snapshot_revision,
            "producer_revision": manifest.producer_revision,
            "source_receipts": source_receipts,
            "page_count": len(all_pages),
            "chunk_count": len(all_chunks),
            "embedding_performed": False,
            "qdrant": {"write": False},
            "canonical_authority": False,
            "local_artifacts_written": True,
            "external_projection_writes": False,
            "writes_performed": True,
        }
        if recrawl_plan is not None:
            receipt["recrawl_delta"] = recrawl_plan
        receipt["stage_observations"] = build_knowledge_stage_receipts_v1(
            manifest_revision=manifest.manifest_revision, workspace_revision=manifest.workspace_revision,
            producer_revision=manifest.producer_revision, stages={
                "extraction": {"status": "PROVEN", "pages": len(all_pages),
                               "source_receipts_checksum": _sha(_stable(source_receipts))},
                "chunking": {"status": "PROVEN", "chunks": len(all_chunks),
                             "chunk_set_checksum": _sha(_stable([c.chunk_id for c in all_chunks]))},
                "embedding": {"status": "SKIPPED"}, "projection": {"status": "SKIPPED"},
                "verification": {"status": "SKIPPED"},
            })
        receipt["receipt_checksum"] = _sha(_stable(receipt))
        receipt_root = root / "docs/.okf"
        receipt_root.mkdir(parents=True, exist_ok=True)
        receipt_path = receipt_root / f"pipeline-receipt-{manifest.manifest_revision}.json"
        _write_utf8(receipt_path, json.dumps(receipt, indent=2, sort_keys=True) + "\n")
        return receipt

    embeddings, embedding_recipe = _embed_manifest_texts_v1(
        manifest, [chunk.text for chunk in all_chunks], purpose="document", maximum_chars=maximum_chars,
    )
    page_features, pagerank_receipt = compute_page_rank_features(all_pages, all_chunks)
    low_rank_features, low_rank_receipt = compute_low_rank_features(embeddings, all_chunks, rank=manifest.low_rank)
    cluster_features: dict[str, Json] = {}
    cluster_receipt: Json | None = None
    if enable_clusters:
        cluster_features, cluster_receipt = compute_cluster_features(
            embeddings,
            all_chunks,
            n_clusters=manifest.kmeans_clusters,
            som_rows=manifest.som_rows,
            som_columns=manifest.som_columns,
        )
    features = merge_feature_rows(page_features, low_rank_features, cluster_features)
    points = build_qdrant_points(
        all_chunks,
        embeddings,
        feature_rows=features,
        producer_revision=manifest.producer_revision,
        embedding_recipe=embedding_recipe,
    )

    qdrant_receipts: Json = {"write": False}
    if write_qdrant:
        qdrant_receipts = {
            "write": True,
            "indexes": qdrant_ensure_payload_indexes(manifest),
            "upsert": qdrant_upsert(manifest, points),
        }

    smoke_receipt = None
    if smoke_query:
        query_vectors, query_embedding_recipe = _embed_manifest_texts_v1(
            manifest, [smoke_query], purpose="query", maximum_chars=maximum_chars,
        )
        query_embedding = query_vectors[0]
        smoke_receipt = qdrant_smoke_query(
            manifest,
            query_embedding,
            provider=smoke_provider,
            product=smoke_product,
            product_version=smoke_product_version,
            architecture=smoke_architecture,
        )

    receipt = {
        "schema": "atlas.okf-docs-pipeline-receipt.v1",
        "manifest_revision": manifest.manifest_revision,
        "workspace_revision": manifest.workspace_revision,
        "source_snapshot_revision": manifest.source_snapshot_revision,
        "producer_revision": manifest.producer_revision,
        "source_receipts": source_receipts,
        "page_count": len(all_pages),
        "chunk_count": len(all_chunks),
        "embedding_shape": list(embeddings.shape),
        "embedding_checksum": _sha(np.ascontiguousarray(embeddings).tobytes()),
        "embedding_recipe": embedding_recipe,
        "pagerank_receipt": pagerank_receipt,
        "low_rank_receipt": low_rank_receipt,
        "cluster_receipt": cluster_receipt,
        "qdrant": qdrant_receipts,
        "smoke": smoke_receipt,
        "canonical_authority": False,
    }
    if smoke_query:
        receipt["smoke_embedding_recipe"] = query_embedding_recipe
    receipt["stage_observations"] = build_knowledge_stage_receipts_v1(
        manifest_revision=manifest.manifest_revision, workspace_revision=manifest.workspace_revision,
        producer_revision=manifest.producer_revision, stages={
            "extraction": {"status": "PROVEN", "pages": len(all_pages),
                           "source_receipts_checksum": _sha(_stable(source_receipts))},
            "chunking": {"status": "PROVEN", "chunks": len(all_chunks),
                         "chunk_set_checksum": _sha(_stable([c.chunk_id for c in all_chunks]))},
            "embedding": {"status": "PROVEN", "checksum": receipt["embedding_checksum"],
                          "recipe": embedding_recipe},
            "projection": {"status": "PARTIAL" if write_qdrant else "SKIPPED", "result": qdrant_receipts},
            "verification": {"status": "PARTIAL" if smoke_receipt else "SKIPPED", "result": smoke_receipt},
        })
    if recrawl_plan is not None:
        receipt["recrawl_delta"] = recrawl_plan
    receipt["receipt_checksum"] = _sha(_stable(receipt))
    receipt_root = root / "docs/.okf"
    receipt_root.mkdir(parents=True, exist_ok=True)
    receipt_path = receipt_root / f"pipeline-receipt-{manifest.manifest_revision}.json"
    _write_utf8(receipt_path, json.dumps(receipt, indent=2, sort_keys=True) + "\n")
    return receipt


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Compile /docs/.okf external documentation into Parent Atlas retrieval artifacts")
    parser.add_argument("--manifest", required=True)
    parser.add_argument("--prior-manifest", help="Compare against a prior manifest and process only safe source additions/version changes")
    parser.add_argument("--plan-only", action="store_true", help="Print a read-only manifest delta plan; do not fetch or write artifacts")
    parser.add_argument("--acquire-only", action="store_true", help="Fetch, normalize, cite, and chunk locally; do not embed, rank, or project")
    parser.add_argument("--stanza", action="store_true", help="Run Stanza POS/lemma/dependency extraction")
    parser.add_argument("--oak-review", action="store_true", help="Query the explicitly supplied read-only OAK sidecar for review suggestions and existing ontology relations")
    parser.add_argument("--oak-sidecar-url", help="Explicit base URL for the read-only OAK sidecar; required with --oak-review")
    parser.add_argument("--clusters", action="store_true", help="Run existing cuVS KMeans + deterministic SOM stages")
    parser.add_argument("--write-qdrant", action="store_true", help="Create payload indexes and upsert the manifest-selected derived collection")
    parser.add_argument("--smoke-query")
    parser.add_argument("--query-only", action="store_true", help="Run one read-only filtered Qdrant query without crawling or writing the collection; requires --smoke-query")
    parser.add_argument("--smoke-provider")
    parser.add_argument("--smoke-product")
    parser.add_argument("--smoke-product-version")
    parser.add_argument("--smoke-architecture")
    parser.add_argument("--maximum-chars", type=int, default=1600)
    parser.add_argument("--overlap-chars", type=int, default=200)
    args = parser.parse_args(argv)

    manifest = load_manifest(args.manifest)
    if args.query_only:
        if not args.smoke_query:
            parser.error("--query-only requires --smoke-query")
        if (args.prior_manifest or args.plan_only or args.acquire_only or args.stanza or args.clusters
                or args.write_qdrant or args.oak_review or args.oak_sidecar_url):
            parser.error("--query-only cannot be combined with crawl, extraction, projection, or OAK flags")
        if (args.smoke_product_version or args.smoke_architecture) and not args.smoke_product:
            parser.error("--smoke-product is required with --smoke-product-version or --smoke-architecture")
        receipt = qdrant_query_only(
            manifest,
            args.smoke_query,
            maximum_chars=args.maximum_chars,
            provider=args.smoke_provider,
            product=args.smoke_product,
            product_version=args.smoke_product_version,
            architecture=args.smoke_architecture,
        )
        print(json.dumps(receipt, indent=2, sort_keys=True))
        return 0
    prior_manifest = load_manifest(args.prior_manifest) if args.prior_manifest else None
    if args.plan_only:
        if prior_manifest is None:
            parser.error("--plan-only requires --prior-manifest")
        if (args.stanza or args.clusters or args.write_qdrant or args.smoke_query
                or args.smoke_provider or args.smoke_product or args.smoke_product_version or args.smoke_architecture):
            parser.error("--plan-only cannot be combined with execution/projection flags")
        plan = plan_manifest_recrawl_delta_v1(prior_manifest, manifest)
        print(json.dumps(plan, indent=2, sort_keys=True))
        return 0 if plan["canAcquire"] else 2
    if args.acquire_only and (args.stanza or args.clusters or args.write_qdrant or args.smoke_query
                              or args.smoke_provider or args.smoke_product or args.smoke_product_version
                              or args.smoke_architecture or args.oak_review or args.oak_sidecar_url):
        parser.error("--acquire-only cannot be combined with extraction, OAK review, clustering, projection, or smoke-query flags")
    if args.oak_review and not args.oak_sidecar_url:
        parser.error("--oak-review requires --oak-sidecar-url")
    if not args.oak_review and args.oak_sidecar_url:
        parser.error("--oak-sidecar-url requires --oak-review")
    if any((args.smoke_provider, args.smoke_product, args.smoke_product_version, args.smoke_architecture)) and not args.smoke_query:
        parser.error("documentation smoke filters require --smoke-query")
    if (args.smoke_product_version or args.smoke_architecture) and not args.smoke_product:
        parser.error("--smoke-product is required with --smoke-product-version or --smoke-architecture")
    receipt = run_pipeline(
        manifest,
        prior_manifest=prior_manifest,
        enable_stanza=args.stanza,
        enable_clusters=args.clusters,
        write_qdrant=args.write_qdrant,
        smoke_query=args.smoke_query,
        acquire_only=args.acquire_only,
        maximum_chars=args.maximum_chars,
        overlap_chars=args.overlap_chars,
        oak_review=args.oak_review,
        oak_sidecar_url=args.oak_sidecar_url,
        smoke_provider=args.smoke_provider,
        smoke_product=args.smoke_product,
        smoke_product_version=args.smoke_product_version,
        smoke_architecture=args.smoke_architecture,
    )
    print(json.dumps(receipt, indent=2, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
