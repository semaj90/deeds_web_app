# Library Integration Audit

Generated at: 2026-12-03T03:12:41.229Z

Snapshot source: C:\Users\james\Videos\deeds-web-app\docs\reports\library-registry-2026-08-02.json

## Status Summary

- IMPORTED_UNPROVEN: 14
- MISSING: 3
- INSTALLED_UNUSED: 1

## Candidate Matrix

| Library | Ecosystem | Declared | Resolved | Installed | Imported | Invoked | Status |
|---|---|---:|---:|---|---|---|---|
| `npm:tree-sitter` | npm | 0.25.1 | 0.25.0 | yes | yes | yes | IMPORTED_UNPROVEN |
| `python:ast-grep-py` | python | — | 0.44.1 | yes | yes | yes | IMPORTED_UNPROVEN |
| `npm:ts-morph` | npm | 27.0.2 | 27.0.2 | yes | yes | yes | IMPORTED_UNPROVEN |
| `python:langextract` | python | — | 0.1.0 | yes | yes | yes | IMPORTED_UNPROVEN |
| `npm:opentelemetry` | npm | 1.9.1 | 1.9.0 | yes | yes | yes | IMPORTED_UNPROVEN |
| `npm:langfuse` | npm | — | — | no | no | no | MISSING |
| `npm:langchain` | npm | 1.5.12 | 0.3.26 | yes | yes | yes | IMPORTED_UNPROVEN |
| `npm:mastra` | npm | 1.71.0 | 0.1.26 | yes | yes | yes | IMPORTED_UNPROVEN |
| `npm:qdrant-js` | npm | 1.19.0 | 1.15.1 | yes | yes | yes | IMPORTED_UNPROVEN |
| `npm:neo4j` | npm | ^6.0.1 | — | no | yes | yes | IMPORTED_UNPROVEN |
| `npm:kafkajs` | npm | — | — | no | no | no | MISSING |
| `npm:openwiki` | system | — | — | no | no | no | MISSING |
| `python:torch` | python | — | 2.8.0+cu128 | yes | yes | yes | IMPORTED_UNPROVEN |
| `python:cupy` | python | — | — | no | yes | yes | IMPORTED_UNPROVEN |
| `python:cuvs` | python | — | — | no | yes | yes | IMPORTED_UNPROVEN |
| `python:cugraph` | python | — | — | no | yes | yes | IMPORTED_UNPROVEN |
| `python:spacy` | python | — | 3.8.14 | yes | yes | yes | IMPORTED_UNPROVEN |
| `python:deepspeed-or-llm-runtime` | system | 1.14.1 | — | no | no | no | INSTALLED_UNUSED |

## Evidence Notes

- npm:tree-sitter: sveltekit-frontend\package.json ; docs\reports\library-registry-2026-08-02.json:npm:tree-sitter@0.25.0 ; packages\semantic-contracts\src\feature-packet-v1.test.ts:23:      parserVersion: 'tree-sitter@1', ; packages\atlas-core\src\queue\topology.ts:58:  /** Read-only code inspection (OpenCode, ast-grep, tree-sitter) */
- python:ast-grep-py: docs\reports\library-registry-2026-08-02.json:pip:ast-grep-py@0.44.1 ; python\test_miniforge_nlp_sidecar_semantic_card_bytes.py:195:    monkeypatch.setattr(sidecar, "_code_features_ast_grep", lambda _text, _language: []) ; python\test_ast_grep_language_dispatch.py:1:"""Focused tests for the 8095 ast-grep language guard (miniforge_nlp_sidecar._ast_grep_grammar_for). ; python\test_ast_grep_language_dispatch.py:4:    python -m unittest test_ast_grep_language_dispatch -v
- npm:ts-morph: package.json ; docs\reports\library-registry-2026-08-02.json:npm:ts-morph@27.0.2 ; packages\parent-atlas\test\structured-value-ast.test.mjs:116:test('ts-morph semantic overlay rejects any Tree-sitter span identity drift', () => { ; packages\parent-atlas\test\structured-value-ast.test.mjs:121:    schema: 'atlas.ts-morph-semantic-enrichment.v1',
- python:langextract: docs\reports\library-registry-2026-08-02.json:pip:langextract@0.1.0 ; packages\semantic-contracts\src\ontology-proposal.ts:24:  'langextract_relation', ; scripts\build-documents-atlas.mjs:101:  'pg18', 'aio', 'tensor', 'glop', 'reranker', 'langextract', 'docker', ; scripts\bootstrap-wsl2-rapids.sh:23:# - LangExtract belongs in the CPU/native extraction lane, not this RAPIDS env
- npm:opentelemetry: sveltekit-frontend\package.json ; docs\reports\library-registry-2026-08-02.json:npm:@opentelemetry/api@1.9.0 ; sveltekit-frontend\vite.config.ts:8:import { ensureOpenTelemetry } from './src/lib/server/observability/opentelemetry.js'; ; sveltekit-frontend\vite.config.ts:151:// OBS-06: start the OpenTelemetry SDK before Vite creates the dev HTTP server, so the inbound
- npm:langfuse: scripts\graph\build-deep-relations-jsonl.mjs:40:            langfuse = new Langfuse({ ; sveltekit-frontend\scripts\smoke-langfuse-trace.mjs:21:  const trace = langfuse.trace({
- npm:langchain: packages\atlas-orchestrator\package.json ; docs\reports\library-registry-2026-08-02.json:pip:langchain@0.3.26 ; packages\atlas-orchestrator\scripts\runtime-import-smoke.mjs:14:  import('@langchain/langgraph'), ; src\lib\server\agent-control\error-fixing-graph.ts:7:import { StateGraph, GraphState, RunnableConfig } from '@langchain/langgraph';
- npm:mastra: packages\atlas-orchestrator\package.json ; docs\reports\library-registry-2026-08-02.json:npm:@mastra/core@0.1.26 ; packages\atlas-core\src\langgraph\types.ts:2: * LangGraph run types and Mastra agent contracts. ; packages\atlas-core\src\langgraph\types.ts:9: *   AgentDefinition — Contract for a Mastra reasoning worker invoked as a
- npm:qdrant-js: package.json ; docs\reports\library-registry-2026-08-02.json:npm:@qdrant/js-client-rest@1.15.1 ; packages\atlas-core\src\langgraph\worker.ts:34:import type { QdrantClient } from '@qdrant/js-client-rest'; ; packages\atlas-core\src\langgraph\example-usage.ts:13:import { QdrantClient } from '@qdrant/js-client-rest';
- npm:neo4j: package.json ; scripts\check-node.mjs:1:import neo4j from 'neo4j-driver'; ; scripts\check-gds.mjs:1:import neo4j from 'neo4j-driver'; ; scripts\atlas\apply-parent-atlas-cypher.mjs:4:import neo4j from 'neo4j-driver';
- npm:kafkajs: no evidence refs
- npm:openwiki: python\test_langchain_doc_chunking_adapter.py:113:    rows[0]["resolvedUrl"] = "https://docs.langchain.com/oss/openwiki/overview.md" ; python\atlas_contract_parity\unknown_resolution_v1.py:7:SUBJECT_KINDS = ("PACKET_IDENTITY", "FEATURE_EVIDENCE_GAP", "PINNED_DOC_GAP", "OPENWIKI_CLAIM_STALE", "ONTOLOGY_RESOLUTION_GAP", "HUMAN_REVIEW_REQUIRED")
