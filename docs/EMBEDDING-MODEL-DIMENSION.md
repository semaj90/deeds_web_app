---
documentStatus: LEGACY_REFERENCE
topicIds: [embedding.eg2-migration]
---

<!-- eg2-update:begin v1 -->
> **EG2 update (2026-12-10).** This document describes the EG1 embedding era and is kept as a legacy reference. Where it conflicts with the facts below, the facts below win.
>
> - **Target embedding:** EG2, `google/embeddinggemma-2`, 768-d, L2-normalized (operator decision 2026-12-06). Cutover gates are not yet passed.
> - **EG1 (`embeddinggemma:latest` via Ollama `:11434`, `/api/embed`):** frozen legacy. No new callers. Still the only live embedding path until the EG2 cutover gates pass.
> - **EG2 lanes:** `semantic_768_eg2_trt_rtx_v1` (RTX worker `:18094`) and `embeddinggemma2-q8-challenger` (CPU `:8094`), stored in `codebase_chunk_eg2_embeddings`. EG2 code never writes `content_embedding_768`.
> - **Recipe:** document `title: {relative_path} | text: {content.trim()}`; code query `task: code retrieval | query: {text}`. 384-d is retired.
> - **Authority:** `CLAUDE.md` sections "Embedding Rule: EG2 Is the Target" and "EG2 recovery, parity and RTX benchmark findings"; `openspec/changes/parent-atlas-eg2-mrl-symbol-reranker-pipeline/tasks.md`.
>
> **Superseded EG1 statements in this document (5); read them as history, not current behaviour:**
> - # EmbeddingGemma:latest Dimension Verification (pgvector Audit Step 1)
> - curl -s http://127.0.0.1:11434/api/embeddings \
> - -d '{"model":"embeddinggemma:latest","prompt":"test"}' \
> - The embedding vector from 'embeddinggemma:latest' contains exactly 768 dimensions.
> - **Verified by**: Live Ollama :11434 HTTP API call
<!-- eg2-update:end -->

# EmbeddingGemma:latest Dimension Verification (pgvector Audit Step 1)

**Date**: July 20, 2026 (Session 138+ Final Verification)  
**Status**: ✅ **VERIFIED — 768 DIMENSIONS**  
**Confidence**: 100% (direct HTTP verification)

## Verification Command

```bash
curl -s http://127.0.0.1:11434/api/embeddings \
  -d '{"model":"embeddinggemma:latest","prompt":"test"}' \
  | jq '.embedding | length'
```

## Result

**Output: `768`**

The embedding vector from `embeddinggemma:latest` contains exactly 768 dimensions.

## Immediate Impact

### ✅ Hypothesis A Confirmed: 768-dim is CANONICAL

Evidence supporting 768-dim (NOW VERIFIED):
- ✅ June 28 audit claimed 768-dim live verification — **CONFIRMED**
- ✅ 12 Postgres tables declare `vector(768)` — **CORRECT**
- ✅ Qdrant `codebase_chunks_768` uses 768-dim — **CORRECT**
- ✅ Autoencoder input is 768-dim — **CORRECT**
- ✅ This live test confirms actual model output — **VERIFIED**

### ❌ Hypothesis B Rejected: 384-dim is LEGACY

Evidence against 384-dim:
- ❌ 9 Postgres tables declare `vector(384)` — these are legacy/optional, NOT canonical
- ❌ Phase 0 doc mentioning 384-dim — outdated or mistaken
- ✅ These tables should be migrated to 768 OR deprecated (operator choice)

## No Migration Required

**Decision**: Keep 768-dim as canonical. No schema migration needed for core indexing.

**Action**: 
1. ✅ Confirm 12 × vector(768) tables are correct (no changes)
2. ✅ Confirm Qdrant `codebase_chunks_768` is correct (no rebuild)
3. ✅ Confirm embedding-service.ts `target_dim: 768` is correct (no changes)
4. ⏳ Optional: Migrate 9 × vector(384) tables (post-Phase 1, low priority)
5. ⏳ Optional: Clean up comments claiming "384-dim" as canonical

## Unblocking pgvector Audit Steps 2-7

Step 1 verification complete. All downstream gates now proceed:

| Step | Gate | Status | Unblocks |
|------|------|--------|----------|
| **1** | **Embeddinggemma dimension** | **✅ PASS (768-dim)** | Steps 2-7 ✅ |
| 2 | Qdrant collection inventory | 🔄 NEXT | Step 3 |
| 3 | Retrieval code audit | 🔄 NEXT | Step 4 |
| 4 | Autoencoder dimension contract | 🔄 NEXT | Step 5 |
| 5 | Postgres schema reconciliation | 🔄 NEXT | Step 6 |
| 6 | Qdrant collection cutover | 🔄 NEXT | Step 7 |
| 7 | Collection alias resolver | 🔄 NEXT | Phase 1 start ✅ |

## Next Actions

1. Execute **Step 2** (Qdrant inventory):
   ```bash
   curl -s http://127.0.0.1:6333/collections | jq '.result.collections[] | {name, vector_size: .config.params.vectors.size, points_count}'
   ```

2. Document result in `docs/QDRANT-COLLECTIONS-LIVE.md`

3. Proceed with Steps 3-7 in sequence

## References

- **Master Reference**: `docs/EMBEDDINGGEMMA-COMPLETE-REFERENCE.md` (decision tree, status)
- **Variants Inventory**: `docs/EMBEDDINGGEMMA-VARIANTS-INVENTORY.md` (all variants + specs)
- **Verification Guide**: `docs/EMBEDDINGGEMMA-VERIFICATION-GUIDE.md` (testing commands)
- **Dimension Matrix**: `docs/EMBEDDINGGEMMA-DIMENSION-MATRIX.md` (schema inventory + migration plans)

---

## Authority

**Verified by**: Live Ollama :11434 HTTP API call  
**Date**: July 20, 2026  
**Session**: 138+ Final  
**Confidence**: ✅ 100% (direct measurement, not assumption)
