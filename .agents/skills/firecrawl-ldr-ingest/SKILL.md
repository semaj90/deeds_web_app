---
name: firecrawl-ldr-ingest
description: Bounded Firecrawl V2, BeautifulSoup (lxml) + Pydantic capture, LDR :5000 staging, EG2 768-d embedding, PG 18.7 upsert, Qdrant content projection, and daily Graphify gate workflow.
---

# Firecrawl + BeautifulSoup + LDR `:5000` Ingest Pipeline

Use existing repo owners. Do **not** build duplicate crawlers, vector writers, or rankers.

## Canonical Authority Flow

```text
LDR :5000 (live, auth-gated HTTP 302) / SearXNG :8889
  -> Firecrawl V2 / BeautifulSoup (lxml) capture
     • sveltekit-frontend/src/lib/server/atlas/docs/firecrawl-v2-capture.ts
     • scripts/docs-atlas/capture-ldr-okf.mjs
     • scripts/atlas/validate-okf-beautifulsoup-pydantic-v1.py (BeautifulSoupCaptureV1)
  -> Staged local artifacts (non-canonical, gitignored)
     • Public documentation captures in docs/.okf/ldr/raw/<runId>/ with docs/.okf/ldr/manifest-<runId>.json. Earlier flat captures remain readable. Keep private research history in LDR.
     • Local proposals in docs/.okf/ldr/derived/<runId>/chunks.jsonl and receipt.json
     • Full W3C/WHATWG spec captures, shards & dry-run receipts: data/doc-ingest-pipeline/ (w3c-specs/, ldr-captures/, ldr-vector-corpus/{cpu_q8,trt_rtx}/, receipts/)
  -> Chunking + fail-closed EG2 768-d embedding
     • scripts/docs-atlas/prepare-ldr-vector-corpus.py (reuses python/atlas_external_docs.py)
     • CPU Q8 (:8094, ddb234314f...) vs TRT-RTX (:18094, ca64164a...) — NEVER mix in one representation_id
  -> Admitted PG 18.7 (:5434) canonical write (after review)
     • atlas_external_doc_pages (rawHtmlSha256 / normalizedTextSha256 + revisions)
     • atlas_external_doc_chunks (UTF-8 byte spans + content_embedding_768)
  -> Rebuildable projections (only after PG readback)
     • Qdrant :6333 (vector key: "content", pinned workspace_revision)
     • Daily Graphify check (separate admission gate — never auto-promotes)
  -> SearchRuntime single RRF owner -> ACE ContextManifest
```

## Ownership Boundaries (Mandatory)

- **`:8095` (`miniforge-nlp-sidecar`, CPU-only):** Tree-sitter CST, AST-grep, `lxml==6.1.3`, `oaklib 0.7.4`. It does **not** train or promote `safetensors` model weights.
- **`safetensors` / training artifacts:** Stored only in separately authorized training-artifact registries with immutable SHA-256, held-out eval, rollback metadata, and promotion receipt (never mixed into live ACE/Valkey session state).
- **`simdjson` alignment:** Reuse `pysimdjson` (Python) and `tensorrt_bridge.node` (Node) for fast JSON parsing; never write ad-hoc stdlib SIMD wrappers.
- **LDR staging rule:** Manifests (`atlas.okf.ldr.documentation-capture.v1`) must declare `canonicalAuthority: false`, `datastoreWrites: false`, and SHA-256 `checksum` per capture.
- **No direct raw-hit injection:** Always pass retrieved hits through `SearchRuntime` → `ACE` `ContextManifest`, never raw to an LLM.
- **CPU EG2 staging** uses `--embedding-url http://127.0.0.1:8094 --embedding-model embeddinggemma2` with explicit `--embed --write-artifacts`. Require worker, artifact, instance, tokenizer, formatted input and normalization checks. Refuse truncation. The challenger never authorizes an upsert.
- **Daily checks** run `node scripts/startup/run-graphify-daily-startup.mjs --ldr-check-only` for bounded history readback and separate capture checks. If revisions conflict, select reviewed comma-separated manifest filenames with `GRAPHIFY_LDR_MANIFESTS`. Daily startup archives advisory receipts in `.tmp/atlas/graphify-ldr/`. Set `GRAPHIFY_LDR_CHECK=0` to skip this optional stage. No recrawl, research launch, embedding, upsert or graph admission occurs during the check.

## Verification Commands

```powershell
# LDR live health/auth check
curl.exe -s -o NUL -w "ldr_5000:%{http_code}\n" --max-time 2 http://127.0.0.1:5000/

# Staging helper unit tests
py -3.13 -m pytest scripts/docs-atlas/test_prepare_ldr_vector_corpus.py -q

# Boundary validator
py -3.13 -m pytest python/test_atlas_doc_structure_extraction.py -q
```

## OpenCode Skill Contract Fields
Report `likely_cause`, `evidence`, `patch_targets`, `safe_next_command`, `smoke_command`, and `report_path` after every run.
