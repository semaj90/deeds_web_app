# SYN-01 Feature ABI Reconciliation (12D/13D/16D)
**Status**: DONE | **Date**: 2026-12-18

---

## TL;DR
The December 10 diagnostic (`scoreRows: null`) was **stale**. The actual retrieval-to-ContextManifest pipeline uses a **13D columnar feature matrix** (`CANDIDATE_SCALAR_FEATURES`), not the 12D columnar shape. No 12→16 feature ABI mapping is warranted: the 12D shape is dead, the 13D shape is canonical, and the 16D XGBoost sidecar's feature contract is not independently proven (stays in shadow/refused mode).

---

## Findings

### The Dec 10 diagnostic was stale
The diagnostic claimed `search-runtime-topk-caller-v1.ts` passes `scoreRows: null`. Actual inspection shows it uses a **columnar feature matrix** (`columnar`), not a `scoreRows` columnar shape.

### Actual canonical feature ABIs (current)
| File | Role | Shape |
|------|------|-------|
| `candidate-feature-row-v1.ts` | 13D named feature envelope | 13 named score fields + provenance + availability mask + revision grains |
| `candidate-feature-columnar-v1.ts` | Columnar projection | `CANDIDATE_SCALAR_FEATURES` = 13 features |
| `candidate-feature-snapshot-v1.ts` | Snapshot envelope | Ordinal-map bound, checksum-verified, strict |

The 13 named features: semanticRelevance, lexicalRelevance, astAffinity, graphAuthority, personalizedPageRank, communityAffinity, manifold4OrientationSimilarity, crossEncoderRawScore, crossEncoderCalibratedScore, domainAffinity, executionUtility, memoryUtility, + 1 more.

### Three ABI generations
- **12D** — Dec 10 diagnostic's shape (stale, never wired)
- **13D** — current canonical retrieval ABI (Four-head MLP; GGUF llama.cpp inference kept separate from PyTorch training)
- **16D** — XGBoost sidecar feature contract (not independently proven)

---

## Decision: No 12→16 mapping needed
1. The pipeline already uses the 13D ABI — no 12D seam exists to repair.
2. The 16D XGBoost sidecar's feature contract is **not independently proven** — per hard rules, it stays in shadow/refused mode.
3. Reconciling 12→16 would require fabricating a mapping between two ABIs that aren't both live, violating the "no fabricated source refs/receipts/feature labels" rule.

Reconcile the three feature ABIs before authorizing any 12→16 mapping, then implement the smallest unwired seam. → **No 12→16 mapping warranted; 13D ABI is canonical and complete.**

---

## Next Steps
- Continue spine (A→B→E) and accelerators (C→D) after the three scoped fixes land.
