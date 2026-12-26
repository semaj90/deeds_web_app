## tsconfig Services Status (Updated April 7, 2026)

`src/lib/services/` is **un-excluded and fully type-checked** — 35 files across 3 subdirectories, **0 errors**.

Previously 312+ corrupted files were blanket-excluded. After archival and cleanup, only 35 clean files remain:
- **Root**: 7 files (api-client, couchdb-client, qdrant-client, tts, voice-commands, rag/source validation)
- **error-analysis/**: 17 files (DecisionEngine, FixSynthesizer, GRPOPolicy, KAGTraverser, etc.)
- **knowledge-search/**: 11 files (ACPToolRegistry, KnowledgeSearcher, KnowledgeIndexer, stores, etc.)

All 35 are actively imported by routes, components, or server modules (25 external consumers, 12 dynamic imports).

---

