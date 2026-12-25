# Contextual chat implementation ledger

Read [handoff.md](handoff.md) for ownership, tests and evidence. Each section maps to the same letter in the [delta spec](specs/contextual-chat-delivery/spec.md). P0 covers the chat path, P1 adds corpus and daily operations, and P2 is independent research. Follow the dependency comments, including forward references. A fixture can support development while live prerequisites are blocked. Keep runtime acceptance open until independent readback.

## A. P0 · Runtime ownership and reproducible baselines

- [x] **CHAT-01** Trace one browser turn through UI, JSON, stream, replay, tRPC and inference with rg. List live callers, aliases, bypasses and which modes require verified context. Record checkout SHA, dirty paths and owning tests. Done 2026-12-23 (static trace, no live browser turn): `.tmp/review/contextual-chat/chat-01-20261223/caller-map.md`. <!-- wfu: depends=none -->
- [x] **CHAT-02** Resolve installed Kit and Svelte from lockfile and runtime. Build a minimal authenticated remote-function read only if supported and enabled. Record the working transport or keep the protected tRPC/route path. No major upgrade. Done 2026-12-23 (remote functions not enabled; protected tRPC and routes kept): `.tmp/review/contextual-chat/chat-02-20261223/transport.md`. <!-- wfu: depends=CHAT-01 -->
- [x] **CHAT-03** Identify the mounted Caddyfile, Compose profile, port mappings, SSE handlers, actual Protobuf services, generated clients and queue consumers. Record configured versus observed endpoints without credentials. Done 2026-12-23 (inventory; running Caddy is bound wider than configured): `.tmp/review/contextual-chat/chat-03-20261223/ingress.md`. <!-- wfu: depends=CHAT-01 -->
- [ ] **CHAT-04** Capture current Graphify owner, PostgreSQL workspace and grant readiness, DOC-13.E verdict, EG2 recipe, lexical producer, Turbo8 eligibility, active model list and props. Record unreachable dependencies as unknown with reasons. <!-- wfu: depends=CHAT-01 -->
- [ ] **CHAT-05** Define redacted correlated receipts and baseline cases for cold, warm, stale, denied and interrupted requests. Freeze latency, memory, parity and quality budgets before comparison. Include fixture versus live scope. <!-- wfu: depends=CHAT-01 -->

## B. P0 · Request identity and server providers

- [ ] **CHAT-06** Create failing contract tests for both chat routes, including malformed JSON, excessive body size, empty messages, conflicting aliases, spoofed roles, unauthenticated access and invalid topK. Preserve existing success and error keys. <!-- wfu: depends=CHAT-01,CHAT-05 -->
- [ ] **CHAT-07** Implement the common per-turn observer and strict Zod adapters after authentication. Decode the request body once. Use a server request ID, allowed message roles, bounded history and a server-derived conversation binding. <!-- wfu: depends=CHAT-06 -->
- [ ] **CHAT-08** Enforce explicit workspace, repository, source and case grants before tools, lookup or jobs. Test two actors with identical prompts, forged selectors, revoked grants and cross-case access. Assert zero downstream calls on denial. <!-- wfu: depends=CHAT-07 -->
- [ ] **CHAT-09** Compose real verified-context ports in hooks.server.ts using the existing runtime factories. Supply query, retrieval, feature snapshot, tokenizer, model, template, instruction and environment dependencies. Exercise missing-provider and partial-wiring refusal. <!-- wfu: depends=CHAT-08 -->
- [ ] **CHAT-10** Route contextual JSON, SSE and protected search.verifiedContext through the same injected service. Propagate AbortSignal. Compare refusal codes and admitted evidence digests across adapters. Remove raw tool injection and direct context bypasses. <!-- wfu: depends=CHAT-09 -->
- [ ] **CHAT-11** Preserve non-contextual chat explicitly. Migrate prompt-bearing GET callers to POST and reserve GET for scoped reads or replay. Test client compatibility, method errors, CSRF policy, private headers and log redaction. <!-- wfu: depends=CHAT-02,CHAT-10 -->

## C. P0 · Retrieval and admitted evidence for the prompt

- [ ] **CHAT-12** Reconcile current source selection, Graphify membership and sealing receipts against the same workspace. Demonstrate rejection of a prior revision, changed bytes and invalid UTF-8 spans. Keep live sign-off blocked while DOC-13.E is unresolved. <!-- wfu: depends=CHAT-04,CHAT-08 -->
- [ ] **CHAT-13** Bind Go Retrieval through the current SearchRuntime adapter. Verify query and candidate recipe, EG2 normalization, DEV exception scope and projection identity. Test missing Turbo8 metadata and PostgreSQL FTS mislabeled as ParadeDB. <!-- wfu: depends=CHAT-09 -->
- [ ] **CHAT-14** Join candidate IDs and ordinal map to PostgreSQL in one consistent read. Require source and representation revisions, content digest, symbol version and exact AST/CST spans where claimed. Test reordered rows, duplicates and stale hashes. <!-- wfu: depends=CHAT-13 -->
- [ ] **CHAT-15** Resolve current OpenSpec logicalTaskKey and taskRevision against the allowed workboard scope. Reject ambiguous titles, line-only aliases, modified blocks and unauthorized engineering tasks in a case conversation. <!-- wfu: depends=CHAT-14 -->
- [ ] **CHAT-16** Resolve reviewed OAK/OBO identifiers and versioned predicates. Expand bounded KAG and HyperGraphRAG memberships with roles, source spans and graph revision. Test cycles, stale edges, unreviewed aliases and absent graph support. <!-- wfu: depends=CHAT-14 -->
- [ ] **CHAT-17** Orchestrate eligible reads with a shared deadline, per-lane concurrency caps and explicit required versus optional policies. Cancel siblings on required failure. Remove unavailable optional features from the mask and expose the reason. <!-- wfu: depends=CHAT-15,CHAT-16 -->
- [ ] **CHAT-18** Rank once through the existing 13D owner. Compare bounded heap top-K against a stable reference with tied scores, fewer than K, abstention and zero candidates. Prevent duplicate votes from multiple representations. <!-- wfu: depends=CHAT-17,CHAT-39 -->
- [ ] **CHAT-19** Build revisioned ACE packets and deterministic prefill DAG receipts. Include parent digests, source links, task evidence, node checksums, token usage and truncations. Reject cycles and input drift. Replay the same frozen evidence twice. <!-- wfu: depends=CHAT-18 -->
- [ ] **CHAT-20** Budget the actual serving tokenizer across history, instructions, tools, evidence and reserved output. Drop whole optional cards first. Refuse when required citations cannot fit. Prove exact-fit and one-token-over cases. <!-- wfu: depends=CHAT-19 -->
- [ ] **CHAT-21** Require admitted features and ContextManifestV2. Consume manifest and text exactly once on the original response, verify digests and reread authority immediately before handoff. Reject JSON-cloned responses and revoked scopes. <!-- wfu: depends=CHAT-10,CHAT-20 -->

## D. P0 · SSR, CSR and ACE cache correctness

- [ ] **CHAT-22** Render only a private authorized SSR snapshot with a revision and observation time. Hydrate once without a second fetch. Invalidate on account, case, workspace or scope change and suppress stale client responses. <!-- wfu: depends=CHAT-02,CHAT-08 -->
- [ ] **CHAT-23** Extend existing RPC and BitFrost identities for effective scope, conversation, query, task, revisions, budget and serving configuration. Test key stability, single-field changes, same text across users and absence of raw prompts. <!-- wfu: depends=CHAT-08,CHAT-05 -->
- [ ] **CHAT-24** Specify and implement the trusted fingerprint-to-artifact reference lookup. Resolve the expected digest independently of Valkey. Reject missing mappings, unbound artifacts and expired entries before reporting a hit. <!-- wfu: depends=CHAT-23 -->
- [ ] **CHAT-25** Replace hashQuery and shared temporary file reuse on the scoped stream. Verify revisioned packet schema, grant, source binding and checksum with verifyPacketChecksum enabled. Reject mutated nested content and degraded packets. <!-- wfu: depends=CHAT-24,CHAT-21 -->
- [ ] **CHAT-26** On a valid hit skip redundant compilation but regenerate current request-bound authorization and handoff. Demonstrate equal evidence and new request IDs. Rebuild when any required revision changes and refuse if authority is unavailable. <!-- wfu: depends=CHAT-25 -->
- [ ] **CHAT-27** Bound single-flight waits and TTLs, fence late publishers, recheck revision before publishing and release owned locks on abort. Test concurrent misses, outage, eviction and write failure without false hit or saved events. <!-- wfu: depends=CHAT-26 -->

## E. P0 · Durable workflow execution and cancellation

- [ ] **CHAT-28** Map existing job, outbox, event and consumer schemas. Specify legal transitions, per-job sequence uniqueness, scoped idempotency and retention. If fields are missing, prepare a reviewed additive migration and rollback on a disposable database. <!-- wfu: depends=CHAT-03,CHAT-08 -->
- [ ] **CHAT-29** Implement opt-in deferred submission. Commit job and outbox atomically before 202. Return opaque ID and authorized status and event locations. Replay identical submissions, reject conflicting digests and prove rollback on transaction failure. <!-- wfu: depends=CHAT-28 -->
- [ ] **CHAT-30** Publish through the existing RabbitMQ dispatcher with confirm and retry. Remove detached or inline execution for required chat work and replace the shared session token. Test broker downtime, duplicate delivery and process exit after commit. <!-- wfu: depends=CHAT-29 -->
- [ ] **CHAT-31** Fence attempts with a durable generation and bounded lease renewal. Persist retry budget, backoff and terminal state before acknowledgement. Crash before and after commit, reclaim expired work and reject stale worker completion. <!-- wfu: depends=CHAT-30 -->
- [ ] **CHAT-32** Rebind actor, conversation, grant and source at worker pickup and final delivery. Rehydrate through the verified owner or recompile. Never serialize a WeakMap handoff. Test revocation and revision drift during queue delay. <!-- wfu: depends=CHAT-31,CHAT-21 -->
- [ ] **CHAT-33** Authorize status, replay and cancel against the exact requested job. Persist bounded progress with UUID event identity and per-job sequence. Test Last-Event-ID exclusive resume, invalid cursors, retention gaps, revocation and resync. <!-- wfu: depends=CHAT-31 -->
- [ ] **CHAT-34** Propagate explicit durable cancellation to the worker and all children. Detach a disconnected observer without killing the job. Race completion against cancellation and prove one terminal write, one visible outcome and no late disclosure. <!-- wfu: depends=CHAT-32,CHAT-33 -->

## F. P0 · Feature matrix and native parser parity

- [ ] **CHAT-35** Inventory real simdjson, typed NDJSON, accelerator and CPU entry points. Freeze fixtures for Unicode, CRLF, fragmented records, malformed input, oversized records, duplicate keys, integer precision and empty arrays. <!-- wfu: depends=CHAT-01,CHAT-05 -->
- [ ] **CHAT-36** Compare native and V8 parsed values and schema verdicts. Enforce one duplicate-key and large-integer policy. Reject malformed input without permissive retry. Force addon absence and verify the reported fallback backend. <!-- wfu: depends=CHAT-35 -->
- [ ] **CHAT-37** Connect the parser selector to the shared chat path and bounded evidence batches. Parse complete records only, cap bytes before allocation and isolate sensitive payloads from process caches. Benchmark small and large batches before enabling native dispatch. <!-- wfu: depends=CHAT-36,CHAT-07 -->
- [ ] **CHAT-38** Freeze cross-language golden rows for atlas-rank-features-v1, ordinal epoch and map digest. Check row-major dimensions, explicit byte order and strides. Include 0x0000, 0x1FFF, measured zero, bit 13 rejection and nonfinite inputs. <!-- wfu: depends=CHAT-35 -->
- [ ] **CHAT-39** Implement the CPU reference for N×13 presence masks and N×1 row eligibility. Compare boolean expansion, little-endian U16 round trip, denominator handling and ordinal ties. Reject accidental 5D substitution. <!-- wfu: depends=CHAT-38 -->
- [ ] **CHAT-40** Validate CSR and hypergraph incidence arrays before dispatch. Compare against relational tuples on empty rows, duplicate roles, self-loops and disconnected nodes. Reject offset overflow, mismatched nnz and invalid members. <!-- wfu: depends=CHAT-38 -->
- [ ] **CHAT-41** Feed contiguous typed views to the existing ATen helper. Test buffer lifetimes, dtype conversion, cancellation and CPU parity. Gate optional CUDA or FP16 use on measured error, rank agreement, memory and latency within the frozen budgets. <!-- wfu: depends=CHAT-39,CHAT-40 -->
- [ ] **CHAT-42** Compare end-to-end native versus reference results on the same payload. Report actual parser, CPU ISA, dtype and device, parse and transfer cost, p50/p95, peak memory and deterministic fallback on unsupported targets. <!-- wfu: depends=CHAT-37,CHAT-41 -->

## G. P0 · Native RPC ownership and Protobuf delivery

- [ ] **CHAT-43** Map the existing AtlasCustomRpcPacketV1 registry, optional LUT, lineage, operation, caller, IDs and digests to an existing business method. Document unsupported operations and limit this caller to authorized read-only work. <!-- wfu: depends=CHAT-03,CHAT-38 -->
- [ ] **CHAT-44** Version the minimum Protobuf delta, reserve retired tags and regenerate only participating clients and servers using pinned tools. Test old/new readers, unknown fields, optional presence, 64-bit precision and compatible error mapping. <!-- wfu: depends=CHAT-43 -->
- [ ] **CHAT-45** Bound control-message sizes and validate bulk Arrow or mmap descriptors by authorized handle, digest, length, byte order, shape and lifetime. Reject arbitrary paths, truncated buffers, overflow and stale references. <!-- wfu: depends=CHAT-44,CHAT-40 -->
- [ ] **CHAT-46** Connect the existing SIMD producer to the prefill executor via the selected native gRPC method. Compare server readback to the independent CPU packet and ordinal digest. A Health RPC cannot pass this task. <!-- wfu: depends=CHAT-45,CHAT-19 -->
- [ ] **CHAT-47** Propagate authenticated request metadata, deadline and cancellation across the chosen Go, Python or native adapters. Test unavailable service, deadline exceeded, invalid replies, backpressure and resource release without replaying mutations. <!-- wfu: depends=CHAT-46 -->

## H. P0 · Streaming through Caddy and transport ownership

- [ ] **CHAT-48** Reconcile active and alternate gateway profiles with env.server.ts, Compose, dev launchers and Vite ports. Validate proxy config, origin, TLS, TCP/UDP, admin protections and fallback. Verify the active file before editing it. <!-- wfu: depends=CHAT-03,CHAT-11 -->
- [ ] **CHAT-49** Resolve llama-server model identity and context from live properties and models. Bind synthesis revision to the plan. Verify scoped lease ownership and cleanup on success, refusal, timeout, upstream non-2xx and disconnect. <!-- wfu: depends=CHAT-10,CHAT-21 -->
- [ ] **CHAT-50** Implement bounded SSE framing across split UTF-8 and multi-line data. Translate provider terminal markers once, redact errors and close on empty or broken upstream. Emit trace.saved only with its persisted ID after acknowledgement. <!-- wfu: depends=CHAT-49 -->
- [ ] **CHAT-51** Integrate interactive abort and durable replay in CSR. Test slow readers, byte caps, retry intervals, heartbeat expiry, navigation and repeated reconnect. Never retry the prompt to reconnect to job progress. <!-- wfu: depends=CHAT-50,CHAT-33 -->
- [ ] **CHAT-52** Capture direct and proxied first-event timing and abort propagation on actual shallow and nested paths. Verify HTTP/3 negotiation over UDP and a forced HTTP/2 fallback separately. Confirm upstream gRPC independently. <!-- wfu: depends=CHAT-48,CHAT-51 -->

## I. P1 · Document coverage and contextual recommendations

- [ ] **CHAT-53** Extend the shared contextual assistant with page scope, accessible keyboard controls, citations, task IDs, refusal and degraded states. Test case and admin isolation across hydration, mobile layout, focus return and logout. <!-- wfu: depends=CHAT-22,CHAT-15 -->
- [ ] **CHAT-54** Extend the existing admin docs snapshot and search with per-provider receipts, URL, product pin, capture time, revision, freshness and chunk counts. Require admin before reads. Distinguish Firecrawl, other capture methods and reference-only files. <!-- wfu: depends=CHAT-22,CHAT-04 -->
- [ ] **CHAT-55** Define reviewed expected inventories for DSPy, GEPA and OAK by release and audit window. Deduplicate canonical pages and expose missing, stale, unversioned and inaccessible entries. Keep EG1 availability separate from EG2 qualification. <!-- wfu: depends=CHAT-54 -->
- [ ] **CHAT-56** Implement the eight-dimension coverage formula in design.md. Return counts, exclusions, unknown weight and nullable total. Test 95/100, equal-score order, zero denominator, duplicate pages, unavailable database and unknown ontology coverage. <!-- wfu: depends=CHAT-55 -->
- [ ] **CHAT-57** Render topic filters, completeness rank, denominator drill-down and missing-source actions in DocCorpusPanel. Verify authorized SSR, CSR refresh, stable errors and accessible empty states. Do not start a crawl from a page read. <!-- wfu: depends=CHAT-56,CHAT-53 -->
- [ ] **CHAT-58** Show evidence-linked recommendations, pipeline stages, labeled graph roles and a 13-column matrix with hex masks. Verify negative scores, missing versus zero, table fallback, untrusted labels and citation-to-span navigation. <!-- wfu: depends=CHAT-53,CHAT-51,CHAT-18 -->
- [ ] **CHAT-59** Link recommendations to existing Kanban logical IDs, revisions, dependencies and reasons for abstention. Surface current versus stale evidence. Verify no task, source or training mutations on display. <!-- wfu: depends=CHAT-57,CHAT-58,CHAT-16 -->

## J. P1 · Daily Graphify refresh and offline evaluation

- [ ] **CHAT-60** Locate the current daily Graphify scheduler and workboard reader. Bind run owner, workspace, corpus, ontology and task snapshot to one daily receipt. Refuse overlapping runs and stale owner claims without modifying task checkboxes. <!-- wfu: depends=CHAT-15,CHAT-54 -->
- [ ] **CHAT-61** Publish an immutable scoped refresh with atomic latest pointer and revision invalidation through existing owners. Simulate retry, partial failure and next-day changes. Keep the last good view visibly dated during outages. <!-- wfu: depends=CHAT-60,CHAT-56,CHAT-27 -->
- [ ] **CHAT-62** Export only reviewed, permitted recommendation examples for offline DSPy/GEPA. Split by related source and task families, compare citation accuracy, abstention and ranking against a held-out baseline. Record versions and rollback without automatic promotion. <!-- wfu: depends=CHAT-61,CHAT-59 -->

## K. P0 · Integrated workflow execution and recovery

- [ ] **CHAT-63** Drive an authenticated browser turn over Caddy through real retrieval, graph, ACE, business RPC and inference. Repeat on a warm cache and force a revision miss. Compare receipts, citation membership and actual calls saved. <!-- wfu: depends=CHAT-12,CHAT-27,CHAT-34,CHAT-42,CHAT-47,CHAT-52 -->
- [ ] **CHAT-64** Exercise denial before cache lookup, cross-user replay, mid-stream revocation, overlapping requests, cache corruption, broker interruption, worker restart and model timeout. Assert no unauthorized frames, stranded leases or duplicate durable effects. <!-- wfu: depends=CHAT-63 -->
- [ ] **CHAT-65** Verify one DSPy, GEPA or OAK gap from the admin panel through chat to its authorized source and current Kanban task. Refresh the daily snapshot and prove the old result cannot masquerade as current. <!-- wfu: depends=CHAT-63,CHAT-61,CHAT-59 -->
- [ ] **CHAT-66** Rehearse rollback in a controlled environment. Disable the scoped path, drain or cancel owned jobs, isolate old cache keys, restore prior safe routing and confirm ordinary chat and unrelated SSE clients still work. <!-- wfu: depends=CHAT-64,CHAT-65 -->
- [ ] **CHAT-67** Reconcile all acceptance cases, independent readbacks, commands, timings and remaining blockers in a redacted report. Validate the OpenSpec change and workboard again. Keep each unsupported live claim open. <!-- wfu: depends=CHAT-66,CHAT-62 -->

## L. P2 · Optional inference benchmark

- [ ] **CHAT-68** Compare TensorRT-LLM only on a supported, separately authorized target with the same workload, tokenizer, budget and quality checks. Record unsupported hardware explicitly. Keep llama-server as baseline and prohibit cross-runtime KV reuse. <!-- wfu: depends=CHAT-63 -->

## Chain review 2026-12-25 (keywords, prefill DAG, KAG, autocomplete, extraction)

One sample query through the live services, no database writes. Findings below are from that run only.

- [x] **CHAT-REV-01** Load the dependencies declared in task text into `kanban_task_dependencies`, same change only. Applied 128 links in 11 changes (96 in this one); this cohort went from 0 dependencies and 1 layer to 21 layers with CHAT-04 and CHAT-05 ready. Script `.tmp/atlas/add-stated-dependencies-20261225.mjs` (local, gitignored); not rerun automatically when a `tasks.md` changes.
- [ ] **CHAT-REV-02** Give the dependency load a tracked owner under `scripts/atlas/`, and audit the line-order links written by `populate-kanban-dag-dependencies-v1.mjs` before trusting order in other changes. <!-- wfu: depends=CHAT-REV-01 -->
- [ ] **CHAT-REV-03** Restore Ornith on `:8090` (human task `⚡ TurboQuant: Start`) and check the model name `:8095` uses; it reports a Gemma 4 GGUF.
- [ ] **CHAT-REV-04** Treat a non-empty `error` from `:8095/extract/documentation-facts` as a failure in every caller; it returned HTTP 200 with `facts: []` and `Connection error`. <!-- wfu: depends=CHAT-REV-03 -->
- [ ] **CHAT-REV-05** Improve `:8095/step1/query-intent` symbol and keyword picking with the existing symbol registry; the sample returned domain `general` and no symbols.
- [ ] **CHAT-REV-06** Build task and code autocomplete from stored `openspec_task_summary_v1.keywords`, filtering generic words such as `chat` and `build`. No code or task autocomplete was found.
- [ ] **CHAT-REV-07** KAG neighbors: the strict lookup reads `atlas_packet_incidence` (migration `20261003` not applied) and needs `packet:<uuid>` keys (0 of 61,718 packets). Decide the key format, then admit keys, create the table and fill it. Each write needs approval.
