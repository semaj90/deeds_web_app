# Design: California codes legal corpus

Written 2026-12-26 from this change's `tasks.md`; no new decisions are made here.

## Ownership

PostgreSQL (`library_documents`, `legal_nodes`, `legal_chunks`) is truth. Search reads pgvector and PostgreSQL text search directly; the legal Qdrant collections are empty (LC-QD-01).

## Ingest

`scripts/ingest/ingest-ca-codes.mjs` is re-runnable. Changed sections are counted and never overwritten; a supersede-and-archive flow is not built (LC-DATA-01). Indexes: `sveltekit-frontend/drizzle/manual/legal_corpus_indexes.sql`.

## Embedding recipe

Corpus vectors are raw `chunk_text` with `embeddinggemma:latest`, 768-d, and queries embed raw (LC-EMBED-03). They are not comparable with EmbeddingGemma 2 vectors. EmbeddingGemma 2 vectors belong in `legal_chunks_eg2_embeddings`, which exists and is empty (2026-12-26).

## Open

The open items table in `tasks.md` is authoritative. Requirements are in `specs/california-codes-corpus/spec.md`; they restate only behaviour this design or the code already commits to.
