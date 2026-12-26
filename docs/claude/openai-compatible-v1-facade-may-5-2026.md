## OpenAI-Compatible v1 Facade (May 5, 2026)

OpenWebUI / Continue / Cursor / Aider can now talk to the YorHA agent brain via standard OpenAI-shape requests. Routes the request through ACE/KAG/RAG context-assembler + code-llm-index PRIOR ANSWER cache + bifrostChat cascade before returning.

**Endpoints**:
- `POST /api/v1/chat/completions` — chat, JSON or SSE (`stream:true`)
- `GET  /api/v1/models` — model list for client dropdowns

**OpenWebUI wiring**:
```
Connections → Add Provider →
  Base URL: http://localhost:5173/api/v1
  API Key:  any-non-empty-string  (real auth via session cookie)
```

Available models (`ADVERTISED_MODELS` in `src/lib/server/ai/openai-facade.ts`): `gemma4-agent`, `gemma4-raw`, `yorha-legal`, `yorha-fast`, `yorha-ldr`, `ornith-1.5-9b`. `yorha-ldr` routes to local deep research; the others resolve to the canonical local model (Ornith 1.5) via `resolveInternalModel()`. The `gemma4-*` names are legacy aliases, not Gemma4.

**YorHA-only request extensions** (ignored by stock OpenAI clients):
- `file_path` — triggers nes-arch AGENTS.md preflight + same-dir rerank boost
- `case_id` — case-scoped RAG retrieval
- `raw: true` — skip ACE entirely and call the standard Bifrost model path directly (model-layer benchmarking)

**Response includes a `yorha` block alongside `choices`** — transparency about which caches and sources fed the answer:
```json
"yorha": {
  "aceUsed": true,
  "contextChunks": 7,
  "agentsMd": true,
  "codeLlmHit": true,
  "cacheHit": "prior-answer",   // or "agents-md" or "none"
  "durationMs": 1247
}
```

**Tests**: `sveltekit-frontend/tests/openai-facade.spec.ts` — 17 tests by static count, not run here (message split, raw passthrough, cacheHit reporting, 401/400 contracts).

**Streaming and tools** (read from code 2026-12-25, not run live):
- `stream: true` — supported, but not token streaming: `streaming-cache.ts` runs the full completion (or takes a cached answer) and then sends it in chunks.
- A non-empty `tools` array, a model id containing `agent`, or a coding prompt routes to the tool-calling agent loop (`raw: true` returns before it). `/api/ai/agent` is the direct tool-loop route.

---

