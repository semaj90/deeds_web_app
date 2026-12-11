## Context

Parent Atlas Workstation and Legal-AI share code in this repository and are intended to have separate runtime/data profiles. All four inspected root/frontend `.env` files currently target `127.0.0.1:5434/legal_ai_db`. That port is published by Compose project `deeds-web-app`, service `postgres`, container `legal-ai-postgres`; its `legal_ai_db` catalog contains both Parent Atlas tables (including `codebase_chunk_index`, `codebase_chunk_eg2_embeddings`, and `atlas_packets`) and legal-document tables. The live catalog has pgvector (`vector` 0.8.3). Therefore the Compose/container/database names do not establish which application profile owns the configured connection or prove that its data is exclusive to Legal-AI. The host `:5432` listener is a separate `postgres.exe`; a passwordless read-only catalog attempt was refused, so its database and extensions remain unknown. The operator reports `:5434` is the current port in use; honor that as the configured target while keeping environment ownership unresolved until a non-secret runtime identity descriptor proves it.

The retrieval code already has a code-oriented `CandidateOrdinalMapV1` and `CandidateFeatureSnapshotV1`. External documentation has a separate, citation-readback-backed `ExternalDocCandidateOrdinalMapV1` that intentionally does not invent a workspace revision or code packet identity. That document map is not accepted by the shared feature snapshot, and its typed Qdrant port has no production SearchRuntime caller. The frozen documentation vectors use an EG1 recipe; equal 768D dimensions do not make them query-compatible with EG2.

## Goals / Non-Goals

**Goals:**

- Keep Legal-AI and Parent Atlas Workstation stores, credentials, runtime identities, corpora, and write authority independently scoped.
- Reuse the existing SearchRuntime as the only fusion owner and the existing ContextManifest/ACE citation path.
- Allow code and external-document candidates to share an ordinal/feature transport only through a discriminated corpus identity with corpus-appropriate revisions and evidence.
- Preserve exact document citation readback and code source/workspace binding as separate provenance rules.
- Keep the currently verified 852-row external-document projection isolated from EG2 until a compatible query recipe is qualified.

**Non-Goals:**

- Splitting the monorepo or moving data between Legal-AI and Workstation databases during this convergence change.
- Installing `vectorscale`, `timescaledb`, another vector store, or a second retrieval/fusion service. pgvector is already present in the verified `:5434` database.
- Creating a generic identity by fabricating workspace revisions, concatenating identifiers without a typed discriminator, or treating Qdrant point IDs, browser slots, URLs, file paths, tensor pointers, or transport offsets as canonical identity.
- Adding WebGL/Ammo.js rendering, browser NVMe storage, or a 256-slot renderer registry to the retrieval protocol. Those are separate UI/runtime concerns and cannot carry authority or candidate identity.

## Decisions

1. **Keep one repository and explicit runtime boundaries.** Shared libraries remain in the monorepo where they have real cross-environment callers. Runtime configuration must select a named environment profile and expose a non-secret identity descriptor; a Workstation request must fail closed if only the Legal-AI profile is configured. OpenSpec tasks stay under their existing owning changes and are labeled by runtime/corpus scope instead of creating a parallel master registry.

2. **Keep PostgreSQL canonical within each verified runtime profile.** The configured `legal_ai_db` has pgvector; the same catalog contains both Parent Atlas and legal-domain tables, so do not describe it as a Legal-AI-only store. `vectorscale` (pgvectorscale) and `timescaledb` are separate extensions and were not available in that image. Their absence is not a pgvector outage and does not justify a migration. The separate `:5432` endpoint remains unclassified until an authenticated, read-only identity check is available.

3. **Version the existing candidate envelope with a corpus discriminator.** Extend the existing ordinal-map/feature-snapshot owner rather than adding another registry. Candidate identity is a discriminated union: code candidates carry repository, packet/chunk, workspace/source revisions and source spans as available; external documents carry corpus, page/chunk IDs, source and evidence revisions, citation authority and byte spans. A shared snapshot must bind its universe kind, ordinal-map checksum, row identities, feature revision, and representation/query recipe. It must not require a synthetic `workspaceRevision` for documents or collapse their evidence-revision grain.

4. **Keep ranking compatibility separate from identity compatibility.** A document may be identity-qualified for citation while its dense query recipe remains unqualified. Each corpus lane must declare its logical lane and query/document representation recipe. SearchRuntime may fuse only compatible, admitted lane results, counts one vote per logical lane, and retains the corpus discriminator through deduplication and ACE selection. The separate EG1 documentation embedding cannot consume an EG2 query vector solely because both have 768 dimensions.

5. **Use readback before promotion.** The document provider must retain the existing independent PostgreSQL citation readback. The code provider must retain its source/workspace and embedding receipts. SearchRuntime-to-ACE integration stays shadow/read-only until an end-to-end replay proves map checksum, identity, revision, score, citation, and selected-ordinal parity. No cache write or model training is implied by a successful replay.

## Risks / Trade-offs

- [Changing a code-only snapshot can affect many consumers] → Introduce a backward-compatible versioned discriminated envelope, inventory callers first, and keep the current code-only schema accepted until all required callers migrate.
- [Combining corpora can accidentally collide identities or retrieval votes] → Use a typed `(corpusKind, canonicalResourceId)` identity, corpus-scoped source revisions, and explicit logical-lane ownership; never key equality on a bare path or Qdrant point ID.
- [A valid document citation may still have incompatible dense query semantics] → Keep identity/citation admission separate from representation admission and refuse dense ranking until a matching query recipe and parity receipt exist.
- [A port may point at the wrong environment] → Bind profile name, database identity, corpus scope, and build revision in a non-secret runtime descriptor; test that profile selection never silently falls back.

## Migration Plan

1. Treat `:5434/legal_ai_db` as the currently configured connection used by root/frontend `.env*`, with environment ownership unresolved; keep `:5432` separate and unknown. Determine whether the configured connection is the Workstation profile or a shared database through an explicit runtime profile and non-secret identity descriptor, without printing credentials.
2. Inventory candidate-map and feature-snapshot consumers, then add corpus-discriminated variants to the current owners with compatibility tests for existing code and task-card universes.
3. Adapt the external-document readback producer to emit the shared versioned ordinal/feature envelope while preserving document-specific citation proof and null code-only features.
4. Add a production caller through the existing SearchRuntime adapter. Keep external documents on a separately qualified query recipe and retain one fusion owner.
5. Run bounded frozen-candidate replay and independent PG/Qdrant readback. Enable serving only after identity, recipe, ranking, and ACE citation checks pass.

Rollback leaves the existing code-candidate map and document-specific ContextManifest path intact; disable the new cross-corpus adapter and continue serving each qualified corpus through its existing path. No canonical rows or existing vectors need deletion or rewriting.

## Open Questions

- Which authenticated configuration owner names the Parent Atlas Workstation PostgreSQL profile, and what database identity does it resolve to?
- Which approved query encoder and recipe should serve the frozen EG1 documentation vectors, if any? Until answered by a registered recipe and evaluation receipt, semantic cross-corpus retrieval remains disabled.
- Which existing feature schema/version should carry document-specific null masks without changing the established 13D code-ranker ABI?
- Which production request path should invoke external-document retrieval before ACE assembly while retaining SearchRuntime as the sole fusion owner?
