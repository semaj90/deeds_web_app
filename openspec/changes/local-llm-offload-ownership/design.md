# Design: Local LLM Offload Ownership (`local-llm-offload`)

## Objective & Scope Boundary

Separate stable **capability identity** (`local-llm-offload`) from volatile **model identity** (whatever `GET :8090/v1/models` observes, currently Ornith 1.5 9B) while migrating callers compatibility-preservingly.

- **In scope:** Canonical MCP capability name `local-llm-offload`, canonical tool names (`repo_report_answer`, `repo_chat`, `repo_summarize`, `repo_classify`, `repo_llm_health`) with deprecated `gemma4_*` aliases delegating to identical implementations, fail-closed `/v1/models` verification, `LocalLlmOffloadReceiptV1`, `full-system.mjs` gate `G31` fix, and direct HTTP summarization in `build-mcp-tool-registry-index.mjs`.
- **Non-goals:** Renaming the MCP process registration key (`gemma4-offload`) prior to caller census = 0, or modifying the separate `EmbeddingGemma` embeddings lane.

## Canonical Owners

- Offload MCP server: `sveltekit-frontend/scripts/mcp/gemma4-offload-mcp.mjs`.
- Health gate: `scripts/validate/full-system.mjs` (gate `G31`, parses `backends[]`).
- Registry summarizer: `scripts/atlas/build-mcp-tool-registry-index.mjs`.

## Key Decisions & Alternatives

| Decision | Choice | Alternative Rejected |
|---|---|---|
| Naming | Model-neutral `local-llm-offload` / `repo_*` tools | Renaming to `ornith-offload` (repeats stale identity on next model swap) |
| Model check | Fail closed on `/v1/models` mismatch or ambiguity | Silently selecting `data[0]` or parsing nonexistent `body.ollama` |
| Migration | Keep `gemma4_*` aliases delegating to same handlers | Breaking rename or spawning duplicate stdio server |

## Constraints & Risks

- **Compatibility key:** Keep `gemma4-offload` registration key until caller census reaches 0.
- **No Ollama chat assumption:** Ollama is not used for chat/synthesis offload.

## Verification

- Verify `repo_llm_health` emits `LocalLlmOffloadReceiptV1` with `configuredModel`/`loadedModel`/`modelMatch` and `writesPerformed: false`.
- `openspec validate local-llm-offload-ownership --type change --strict --no-interactive`.
