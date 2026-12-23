# Language and parser tooling master list v1

**Status:** local inventory, `DRAFT / AUTHORITY_NONE`  
**Purpose:** navigation across the existing language profiles, Tree-sitter catalog, AST-grep routing, Svelte-specific analysis, and document/OCR tools. This file is not a parser admission policy and does not prove a runtime is installed or that a source is eligible for indexing.

## Source records

- Profiles: `.okf/languages/*.yaml` (23 YAML profiles; each parsed as YAML during this inventory).
- Grammar inventory: `.okf/languages/tree-sitter-language-pack-catalog-v1.json`, schema `atlas.okf-tree-sitter-language-catalog.v1`, package `tree-sitter-language-pack` 1.14.0, source manifest SHA-256 `fb850b3a616018ebb22f3727383ead8058751ff50351c355db9e69654871f70e`.
- The catalog contains 371 grammar IDs. Its `CANDIDATE` label records catalog presence, not successful local parsing, AST quality, Svelte 5 coverage, or production caller reachability.
- AST-grep dispatch: `scripts/atlas/ast-chunk-keyed-map-v1.mjs`; language behavior also has focused tests in `python/test_ast_grep_language_dispatch.py` and capability receipts/probes under `scripts/atlas/` and `.tmp/atlas/`.

## Profile and grammar crosswalk

| Profile | Extensions | Exact Tree-sitter catalog ID | AST-grep dispatcher |
| --- | --- | --- | --- |
| `bash.yaml` | `.sh`, `.bash` | `bash` — CANDIDATE | Not mapped here |
| `binary.yaml` | `.exe`, `.dll`, `.node`, `.so`, `.dylib`, `.o`, `.obj`, `.lib`, `.a`, `.pdb`, `.wasm`, `.pyc`, `.pyd`, `.gguf`, `.onnx`, `.pt`, `.pth`, `.bin` | None | Not applicable |
| `c.yaml` | `.c` | `c` — CANDIDATE | Not mapped here |
| `cmake.yaml` | `.cmake` | `cmake` — CANDIDATE | Not mapped here |
| `cpp.yaml` | `.cc`, `.cpp`, `.cxx`, `.hh`, `.hpp`, `.cu` | `cpp` — CANDIDATE | Not mapped here |
| `css.yaml` | `.css` | `css` — CANDIDATE | Not mapped here |
| `glsl.yaml` | `.comp`, `.glsl` | `glsl` — CANDIDATE | Not mapped here |
| `go.yaml` | `.go` | `go` — CANDIDATE | `go` |
| `html.yaml` | `.html`, `.htm` | `html` — CANDIDATE | Not mapped here |
| `java.yaml` | `.java` | `java` — CANDIDATE | `java` |
| `json.yaml` | `.json`, `.jsonc` | `json` — CANDIDATE | Not mapped here |
| `lua.yaml` | `.lua` | `lua` — CANDIDATE | Not mapped here |
| `markdown.yaml` | `.md`, `.markdown` | `markdown` — CANDIDATE | Not mapped here |
| `ndjson.yaml` | `.ndjson`, `.jsonl` | No exact `ndjson` catalog ID | Not mapped here |
| `powershell.yaml` | `.ps1`, `.psm1`, `.psd1` | `powershell` — CANDIDATE | Not mapped here |
| `proto.yaml` | `.proto` | `proto` — CANDIDATE | Not mapped here |
| `python.yaml` | `.py`, `.pyi` | `python` — CANDIDATE | `python` |
| `rust.yaml` | `.rs` | `rust` — CANDIDATE | `rust` |
| `sql.yaml` | `.sql` | `sql` — CANDIDATE | Not mapped here |
| `text.yaml` | `.txt` | No exact `text` catalog ID | Not mapped here |
| `toml.yaml` | `.toml` | `toml` — CANDIDATE | Not mapped here |
| `typescript.yaml` | `.ts`, `.tsx`, `.mts`, `.cts`, `.svelte.ts`, `.js`, `.jsx`, `.mjs`, `.cjs`, `.svelte` | `typescript` — CANDIDATE; separate `svelte` ID is also CANDIDATE | `typescript`, `tsx`, `javascript`; `.svelte` uses the pinned custom language on Linux x64 only when its artifact/config hashes validate; Windows retains the compiler path |
| `yaml.yaml` | `.yaml`, `.yml` | `yaml` — CANDIDATE | Not mapped here |

`ast-chunk-keyed-map-v1.mjs` also maps `typescript`, `tsx`, `javascript`, `python`, `rust`, `go`, and `java`. This is the capability of that dispatcher, not the complete list of languages supported by the upstream ast-grep project.

## Svelte 5: current local split

- There is **no `.okf/languages/svelte.yaml`** in the checked language-profile directory. `.svelte` and `.svelte.ts` are included in `typescript.yaml`, whose display name groups TypeScript, JavaScript, and Svelte.
- The Tree-sitter catalog has a `svelte` grammar ID marked `CANDIDATE`. A separate tracked folder, `packages/atlas-svelte-grammar/`, pins and locally builds the Svelte-owned fork; this was missed in the first inventory pass.
- The shared diagnostic dispatcher now maps `.svelte` to the custom grammar only on Linux x64 after checking the pinned ast-grep version, grammar lock, shared-library SHA-256, and config SHA-256. `python/test_ast_grep_language_dispatch.py` still correctly describes the separate 8095 sidecar guard, which does not load this custom grammar. The repo's older October probe records the prior built-in-parser limitation. A separate probe mapping `.svelte` to HTML found template syntax gaps, so HTML is not a safe full-component substitute.
- `packages/atlas-svelte-grammar/grammar.lock.json` pins `sveltejs/tree-sitter-svelte` at `e36b60c145a4fd52a29e8b40a75174638d61f170` and records hashes for both `dist/linux-x64/tree-sitter-svelte-e36b60c.so` and `dist/win32-x64/tree-sitter-svelte.dll`. `sgconfig.linux.yml` and `sgconfig.windows.yml` register it as custom language `svelte`. Checked 2026-12-22: both builds reported the same `ERROR` lines on 1,032 `.svelte` files; `svelte/compiler` stays the syntax authority.
- The package README reports a WSL grammar check with 10/10 element-count agreement, but excludes `svelte:*` nodes and leaves status `PARTIAL`. The custom config is now selected by the shared dispatcher on matching Linux x64 only. The shared dispatcher does not yet select the Windows DLL. Dispatcher receipts retain `filePath` plus the exact source-byte revision but leave canonical `sourceRef` and `workspaceRevision` null until a verified source-binding receipt is wired; these observations are not qualified recommendation evidence or symbol-registry entries. A bounded dispatcher smoke on the checked-in fixture verified three rule matches and the pinned hashes; the same receipt recorded the existing 8095 sidecar's `UPSTREAM_CHUNK_ID_INVALID` at chunk 2, so the complete dispatcher run remains partial.
- The only current code caller found is `scripts/atlas/audit-indexed-source-providers-v1.mjs` through `scripts/atlas/lib/indexed-source-ast-grep-v1.mjs`; it is an audit runner, not the live ACE or task-recommendation route. Its wrapper has a source digest but no workspace binding, so it cannot promote these observations into the recommendation path.
- The frontend lockfile separately pins `svelte-language-server` 0.18.3, `tree-sitter-typescript` 0.23.2, and `web-tree-sitter` 0.26.11; it does not pin the Svelte grammar as an npm package. The user-provided GitHub compare link reports the Svelte-owned fork's `main` branch 14 commits ahead of upstream `master`; its README labels the fork work in progress.
- A second, distinct candidate is Rust crate `tree-sitter-svelte-next` 0.1.1, published 2026-02-11. OpenSpec 6.M57 records an ephemeral-container comparison: queries compiled and all 13 source digests/UTF-8 ranges passed, but exact `if` extents were only 150/162 with 12 conflicts; its verdict was `PARSE_PASS_EXTENT_PARITY_PARTIAL`, with no integration.
- Existing Svelte analysis owners include `scripts/graphify/lib/svelte-ast-extractor.mjs` (uses `svelte/compiler`), `scripts/graphify/stages/stage1-structural-extract.py` (calls that extractor), compiler-based `scripts/atlas/lib/svelte-template-chunks-v1.mjs` and `svelte-template-references-v1.mjs`, plus read-only LSP probes. The OpenSpec ledger records a prior 937-file Svelte corpus parse with 0 parse errors and 41,947 references with 0 span mismatches; that historical report does not prove current production symbol admission.
- Do not merge the compiler AST, AST-grep HTML/script probe, Tree-sitter candidate grammar, and LSP symbols into one claim of full Svelte coverage. They are separate parser/analysis lanes and require byte-span and revision checks before becoming evidence.
- The repository has `.tmp/atlas/svelte5-ast-grep-probe-20261027-v1.json` and `.tmp/atlas/svelte5-ast-grep-html-grammar-probe-20261027-v1.json`; these are diagnostic probes, not proof of production caller reachability. The October probes do not test the pinned fork package.

## Python schemas, HTML extraction, and Firecrawl

| Capability | Existing owner and observed use | Boundary |
| --- | --- | --- |
| Python request/response schemas | `python/miniforge_nlp_sidecar.py` imports Pydantic `BaseModel`/`Field` for FastAPI request and response contracts. | Schema validation for service payloads; not source identity or admission by itself. |
| HTML parsing | The same sidecar imports BeautifulSoup optionally and uses `html.parser`; `python/atlas_external_docs.py` owns the external-doc normalization called by the DSPy corpus capture. Existing DSPy snapshots show this path has already produced normalized page artifacts. | This is an existing working path, not a missing library. Parsing/normalization alone does not qualify source identity or byte spans. |
| DSPy docs capture | `scripts/atlas/capture-dspy-doc-corpus-v1.py` calls Firecrawl Map v2 using bounded `urllib`, then fetches in-scope pages itself and normalizes through `atlas_external_docs`. `.okf/docs/dspy/corpus.json` names `FIRECRAWL_MAP_PLUS_BEAUTIFULSOUP_HTTP`. | This is Map for URL discovery plus direct HTTP page retrieval, not a Firecrawl full crawl. It writes local `.okf` snapshot artifacts; receipts describe them as unadmitted and no datastore writes. |
| Other Firecrawl callers | Existing SvelteKit code includes `atlas/docs/firecrawl-v2-capture.ts`, `features/observability/unified-research-query.ts`, `retrieval/youtube-transcript.ts`, and legacy `ldr/web-search-client.ts`. | Callers use different SDK/API versions; inventory does not assert they are one ingestion pipeline. |
| Codex Firecrawl connection | This Codex session exposes `mcp__firecrawl` tools including search, map, scrape, crawl, parse, agent, and status operations. | Connected tool integration, separate from a repository dependency or a local Codex skill file. Firecrawl also exposes its own searchable skill library; that is not the same as an installed repo skill. |

## Agentic task-to-evidence path: existing owners

| Stage | Existing owner | Integration boundary |
| --- | --- | --- |
| Task intent and lane weights | `scripts/atlas/adaptive-intent-retrieval-controller-v1.mts` | Deterministic intent classes and weights over available lanes; heuristic routing, not learned confidence. |
| Symbol and task recommendations | `sveltekit-frontend/src/lib/server/atlas/retrieval/agentic-patch-recommendation-pipeline-v1.ts` | Accepts `symbolQueries`, calls `resolve_symbol` and `search_symbols`, and asks SearchRuntime for fused candidates. AST and symbol results are advisory enrichments; they do not add another RRF vote. It checks source bindings/spans before making cited candidate outputs. |
| Prefill lookup/packing | `sveltekit-frontend/src/lib/server/atlas/prefill/retrieval-dag-prefill-lut-v1.ts` | Existing revision/budget-oriented LUT for DAG prefill; use it to order and pack qualified evidence, not to invent source identity or predictive confidence. |
| Canonical symbol identity | Existing symbol identity qualification, identity audit, symbol projection/writer, and package-level symbol registry contracts under `sveltekit-frontend/src/lib/server/atlas/identity/`, `.../indexing/`, and `packages/parent-atlas/`. | Svelte grammar nodes must enter these existing identity and source-binding owners. A parser node/name is only a candidate; do not mint a canonical `symbolVersionId` from syntax alone. |
| Documentation discovery | `sveltekit-frontend/llms.txt`, `sveltekit-frontend/static/llms.txt`, and two `.okf/docs/dspy/.../indexes/llms.txt` artifacts exist. | These are documentation-navigation inputs, not an `llms.txt`-driven code-symbol registry or source authority. No new per-request llms.txt helper was found in the searched Atlas owners. |

### Fit scores (engineering judgment, not measured model accuracy)

- **Svelte grammar as a structural syntax lane:** 88/100. It can add Svelte-aware node kinds and custom ast-grep queries to complement the compiler AST.
- **Ready for production wiring today:** 42/100. The Linux grammar build and custom-language config exist, but the shared dispatcher still returns `null` for Svelte, the Windows DLL is absent, and the fixture report remains `PARTIAL`.
- **Use the grammar directly as dense similarity or a task-success predictor:** 12/100. A grammar can extract structure; it cannot supply semantic embeddings, relevance judgments, calibrated probabilities, or recommendations on its own.
- **Use existing RLM/DSPy owners to improve the handoff:** 76/100 for bounded query decomposition and offline prompt evaluation. Keep online tool use read-only and bounded; optimize prompts offline against reviewed, source-family-separated examples. Do not let an RLM or DSPy run promote a prompt, ranker, or grammar.

### Recommended integration order

1. Reuse `packages/atlas-svelte-grammar/grammar.lock.json` and the platform config; add no duplicate grammar fork or symbol registry.
2. **Dispatcher wiring implemented (Linux x64 only):** `scripts/atlas/ast-chunk-keyed-map-v1.mjs` loads the custom-language config only when the pinned library, config, and ast-grep version validate. Keep the compiler-AST chunk/reference owners for exact template spans; on Windows, retain the compiler path until the pinned DLL exists. Observations carry grammar/parser revisions, source-byte revision, exact matched byte range, and an observation checksum.
3. Resolve each extracted candidate through the existing source-binding and symbol identity owners, carrying repository/file locator, canonical `sourceRef`, source/workspace revisions, exact UTF-8 byte range, and parser/grammar revision. Abstain when any binding is missing.
4. Send only qualified structural and symbol observations into the existing agentic patch recommendation pipeline. Let SearchRuntime remain the single fusion/ranking owner; keep AST/symbol structural evidence at one advisory lane and retain explicit null masks for unavailable dense/BM25 lanes.
5. Rank eligible OpenSpec task candidates using the existing intent controller, SearchRuntime rank, verified symbol/span overlap, and prerequisites. Report rank or relative share separately from calibrated success confidence; leave confidence null until judged outcomes support calibration.
6. Use bounded RLM decomposition online only for authorized read-only searches. Use DSPy MIPRO/GEPA offline to compare handoff prompts on reviewed tasks with source-family held-out evaluation; no self-promotion.

## OCR binary

- Repo code and reports reference `C:\Program Files\Tesseract-OCR\tesseract.exe`; `python/atlas_keyframe_analysis_v1.py` uses that as its default, and `scripts/atlas/validate-crawled-okf-docs-v1.mjs` probes it.
- This checkout has the executable at that machine-wide path and reports version `5.5.0.20241111` when invoked. The inventory did **not** find a checked-in `tesseract.exe` in the scoped source/tool directories; treat it as an installed workstation dependency, not a vendored repo binary. A historical October report also records the same version, so re-check the executable when producing a current OCR receipt.
- OCR output is extracted text with its own provenance; it does not replace the original image/PDF bytes or establish page/source admission.

## Gaps and safe next work

1. Decide whether Svelte deserves a first-class profile distinct from the TypeScript profile. If added, define it against the existing profile schema and an actual selected parser owner; do not imply ast-grep supports it.
2. Pin the Svelte parser/grammar repository, version or commit, license, Svelte 5 fixture corpus, parser ABI, and byte-span parity. The Tree-sitter catalog's `CANDIDATE` entry is not enough.
3. Keep TypeScript/JavaScript AST-grep routing separate from Svelte compiler/LSP evidence. Build the crosswalk only through current source bindings and exact bytes.
4. Record Firecrawl's direct Map/HTTP capture, the connected Codex Firecrawl MCP tools, and app callers as separate routes with separate receipts and secret handling.
5. Verify OCR path/version/language packs in the execution environment that produces each receipt; do not embed or copy the workstation executable into source artifacts by assumption.

## Verification notes

- Parsed all 23 `.okf/languages/*.yaml` files with PyYAML 6.0.3 and matched their language IDs to the 371-entry Tree-sitter catalog.
- Inspected the AST-grep dispatcher and its Svelte sidecar guard, the Svelte compiler extractor, the frontend lockfile, the DSPy capture configuration, and the local Tesseract executable version.
- Dispatcher smoke command: `AST_GREP_BIN=/home/james/.local/bin/ast-grep node scripts/atlas/ast-chunk-keyed-map-v1.mjs packages/atlas-svelte-grammar/fixtures/svelte5-fixture.svelte` from WSL2. The custom parser stage recorded `PIN_VERIFIED` and 3 exact-range observations; the overall receipt remained failed because the separate 8095 sidecar rejected an upstream chunk ID at index 2. Receipt: `.tmp/atlas/ast-chunk-keyed-map-v4-2026-12-06T07-21-35-874Z-svelte5-fixture.svelte.json`.
- Adversarial platform probe ran the same fixture through native Windows Node. It recorded `astGrepRuntime.status=SKIPPED` with `pinned Svelte grammar unavailable for win32-x64`; no Linux `.so` was passed to Windows. Receipt: `.tmp/atlas/ast-chunk-keyed-map-v4-2026-12-06T07-22-53-506Z-svelte5-fixture.svelte.json`. Its overall exit was also 1 for the independent 8095 chunk-ID rejection.
- `node --check scripts/atlas/ast-chunk-keyed-map-v1.mjs` and `git diff --check` passed. This changed a local diagnostic dispatcher and this inventory only; no canonical source bindings, recommendation records, DB rows, embeddings, or model artifacts were written.

