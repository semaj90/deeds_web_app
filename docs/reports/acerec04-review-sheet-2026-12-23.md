# ACEREC-04 review sheet: first recommendation batch

Mark each **Verdict** with one of `useful`, `wrong`, `unsupported`, `should-have-abstained`. Nothing here is stored in the database. Raw output: `acerec03-first-batch-2026-12-23.json`.

Headings are the task text from the current workboard; 19 not found there.

## 1. ACEPKT-06 Retrieval evaluation. Recall@k and abstention on a reviewed query set, CPU reference, before any ranking uses packet hits.

- Task: `parent-atlas-workboard-feature-utility-fabric#014db13bac58e638`
- Recommendation: Advance ACEPKT-06 by producing the CPU-reference retrieval evaluation report under docs/reports: run Recall@k and abstention over the reviewed query set using the live postgres:public.ace_context_packets rows (390), before any ranking path consumes packet hits. First confirm the reviewed query set is actually defined (the task text does not name it), then compute metrics against the CPU baseline described in the atlas-directory-first-analysis frozen fixtures, and write the report with the validation command that proves the tables and index exist.
- Next check: Verify the reviewed query set exists and that Recall@k/abstention were computed on it against the CPU reference, and that no ranking code reads ace_context_packets hits in that run; then confirm the report is written to docs/reports and cites the ace_context_packets readback (row count 390).
- Targets: `docs/reports`
- Evidence: `postgres:public.ace_context_packets#L1-L15`, `docs/reports/archive/2026-11-09-error-fix-dag/sidecar-migrations.before.json#L61-L97`, `openspec/changes/parent-atlas-workboard-feature-utility-fabric/tasks.md#L741`, `docs/reports/archive/2026-12-12-package-grouping-preimage/OPENSPEC-WORKBOARD.md#L121-L131`
- **Verdict:** 
- Note: 

## 2. NS-6 Adapter integration (behind a flag). Merge the derived features into `featureVector` with basis `TEXT_DERIVED` / `HEURISTIC` only after NS-3; the canonical

- Task: `parent-atlas-workboard-feature-utility-fabric#13106ad5586974c9` (already has a stored recommendation; applying would replace it)
- Recommendation: Gate the NS-6 adapter integration behind a feature flag and merge the derived features into featureVector with basis TEXT_DERIVED / HEURISTIC only after NS-3, leaving the canonical workboard unchanged today. First confirm the adapter script (scripts/atlas/adapt-openspec-controller-to-ranker-v3.mjs) is the correct write target and that the derivation report (docs/reports/workboard-feature-derivation-v1.json) is advisory-only (canonicalAuthority=false, writesPerformed=false), then implement the flag so the merge is inert until NS-3 state is checked.
- Next check: Verify the adapter script's argv/output wiring and that the derivation report asserts advisoryOnly=true and canonicalAuthority=false, and confirm the proposal's strict split and the feature-vector spec's 'observations, not defaults' requirement are both satisfied before enabling the flag.
- Targets: `scripts/atlas/adapt-openspec-controller-to-ranker-v3.mjs`
- Evidence: `docs/reports/workboard-feature-derivation-v1.json#L1-L168`, `scripts/atlas/adapt-openspec-controller-to-ranker-v3.mjs#L1-L23`, `openspec/changes/parent-atlas-workboard-feature-utility-fabric/specs/workboard-feature-vector/spec.md#L1-L21`
- **Verdict:** 
- Note: 

## 3. ACEPKT-14 Hilbert ordering and Hamming prefilter, AVX2 and AVX-512. Reuse the `hilbert4dEncode` and `hammingRangeFilter` exports and `hamming128_avx2_msvc.cc`. 

- Task: `parent-atlas-workboard-feature-utility-fabric#1df84d638b8270a5`
- Recommendation: Begin ACEPKT-14 by reading the existing `hammingRangeFilter`/`hilbert4dEncode` exports and `hamming128_avx2_msvc.cc` in `packages/atlas-native-core/src`, then implement a scalar oracle first. Build AVX2 and AVX-512 paths that return identical indices and distances, using 64-byte aligned rows in 4096-byte blocks (256 rows of 128-bit or 32 rows of 768-bit sign codes padded to 128 bytes) with the header kept separately. Ensure the Hilbert key only orders rows and names blocks without dropping candidates until recall is measured, and that the Hamming step only prefilters while exact cosine rescores; measure recall@k and latency against exact search before use. Confirm the `hammingRangeFilter` export already reports `avx2Capable`/`avx512fCapable` flags (visible in the binding.cc excerpt) so the new paths can be gated on runtime SIMD support.
- Next check: Verify that the scalar oracle and both AVX2/AVX-512 paths produce identical index and distance outputs on the same aligned 4096-byte block, and confirm the `hammingRangeFilter` export exposes `avx2Capable`/`avx512fCapable` booleans in `simd-bridge/cpp/binding.cc` (excerpt lines 3361-3414) so SIMD paths can be gated on runtime capability.
- Targets: `packages/atlas-native-core/src`
- Evidence: `simd-bridge/cpp/binding.cc#L3361-L3414`, `packages/atlas-native-core/src`
- **Verdict:** 
- Note: 

## 4. ACEPKT-22 MMR and measured assembly. Redundancy reduction plus a token count from the serving tokenizer, at most 4096; full vectors and arrays stay outside the 

- Task: `parent-atlas-workboard-feature-utility-fabric#23017b239a113d77`
- Recommendation: Open sveltekit-frontend/src/lib/server/ace/context-assembler.ts and locate the reader and writer schema definitions. Compare the reader's expected ACEPacket shape against the writer's produced shape to find the reported mismatch, since the task says to check that first before adding MMR and the serving-tokenizer cap. Confirm the file sha256 matches sha256:813a35af6edbe6e244d570929db5f0b8c0ab2d5b9e2315c365056d63bc1e097d before trusting the excerpt.
- Next check: Verify the reader/writer schemas agree on the ACEPacket fields (id, query_text, query_embedding, retrieved_at, candidates, total_tokens, compressed_tokens, compression_ratio, lanes_used, total_candidates_considered, cache_key, cache_ttl_seconds, cached_at, workspace_revision, source_revision) and that no field is missing or mistyped between the reader and writer.
- Targets: `sveltekit-frontend/src/lib/server/ace`
- Evidence: `sveltekit-frontend/src/lib/server/ace/context-assembler.ts#L31-L90`, `sveltekit-frontend/src/lib/server/ace/context-assembler.ts`
- **Verdict:** 
- Note: 

## 5. ACEPKT-11 Workstation metadata enrichment. Add feature, domain and topology fields to the packet from their existing owners, keeping missing values null with a 

- Task: `parent-atlas-workboard-feature-utility-fabric#2abf0a11198278be`
- Recommendation: Implement the metadata enrichment in scripts/atlas/build-task-context-packet-v1.mjs by adding feature, domain and topology fields to the packet, pulling each value from its existing owner and keeping missing values null with a presence mask (no constant default). First read the authoritative task list and the workboard-feature-vector spec to confirm which owner supplies each field and how the mask must be recorded, then wire the enrichment into the packet builder and verify against the tournament feature-row requirements.
- Next check: Confirm that every added field (feature, domain, topology) is sourced from an existing owner, that missing values are null, and that a presence mask is emitted per the spec's 'Tournament features are observations, not defaults' requirement; verify the packet builder now emits these fields and that no constant default is substituted.
- Targets: `scripts/atlas/build-task-context-packet-v1.mjs`
- Evidence: `openspec/changes/parent-atlas-workboard-feature-utility-fabric/specs/workboard-feature-vector/spec.md#L1-L38`, `openspec/changes/parent-atlas-workboard-feature-utility-fabric/tasks.md#L746`, `scripts/atlas/build-task-context-packet-v1.mjs#L1-L54`
- **Verdict:** 
- Note: 

## 6. ACEPKT-17 Multi-lane candidate fusion. Feed lexical, EG2, structural and ontology candidates through `SearchRuntime`, the single RRF owner; one vote per logical

- Task: `parent-atlas-workboard-feature-utility-fabric#3a2747a0f7c404f7`
- Recommendation: Advance ACEPKT-17 by routing the multi-lane candidate fusion through SearchRuntime as the single RRF owner, feeding lexical, EG2, structural and ontology lanes with one vote per logical lane and weights evaluated against reviewed labels. First confirm the SearchRuntime surface (fuseSearchRuntimeCandidates / createProductionSearchRuntime) and the ContextSelectionPolicy weights exist in sveltekit-frontend/src/lib/server, then wire each lane to emit exactly one vote and rank via RRF rather than letting query-router short-circuit on the Redis hot packet. Mark the task in progress and keep ACEPKT-05 (NOT_CHECKED) as the blocker to resolve before claiming completion.
- Next check: Open sveltekit-frontend/src/lib/server/ace/query-router.ts and sveltekit-frontend/src/lib/server/ace/ace-ask-grounded-v1.ts to verify that every lane (lexical, EG2 dense, structural, ontology) funnels through SearchRuntime's fuseSearchRuntimeCandidates, that each lane contributes exactly one vote, and that ContextSelectionPolicy weights are evaluated against reviewed labels; then confirm no lane substitutes an alternate embedding space when the EG2 lane fails.
- Targets: `sveltekit-frontend/src/lib/server`
- Evidence: `sveltekit-frontend/src/lib/server/ace/ace-ask-grounded-v1.ts#L1-L58`, `sveltekit-frontend/src/lib/server/ace/query-router.ts#L1-L15`, `sveltekit-frontend/src/lib/server/ace/context-compiler.parent-atlas.ts#L61-L120`
- **Verdict:** 
- Note: 

## 7. NS-4 Route, don't rank. Use the checked flags as BLOCKED/APPROVAL routing inputs in WORKBOARD-TRAVERSAL-02; keep them out of the ranking until NS-3 and NS-5 pas

- Task: `parent-atlas-workboard-feature-utility-fabric#5c9da98f9a1fc036` (already has a stored recommendation; applying would replace it)
- Recommendation: Implement NS-4 in the LangGraph traversal so that the checked flags from docs/reports/workboard-feature-derivation-v1.json are consumed as BLOCKED/APPROVAL routing inputs in WORKBOARD-TRAVERSAL-02, while they are excluded from the ranking computation until NS-3 and NS-5 pass. First locate the traversal node(s) in packages/atlas-core/src/langgraph that currently read the derivation report and add a guard that routes tasks carrying BLOCKED or requiresHumanApproval/schemaRisk flags to the BLOCKED or APPROVAL branches, and only feeds non-blocked, non-approval features into the tournament ranker. Keep the ranking path unchanged so that the degenerate-feature-matrix guard (DEGENERATE_INSUFFICIENT_FEATURE_VARIANCE) and the presence-mask requirement from the workboard-feature-vector spec remain intact.
- Next check: Verify that the traversal node reads the checked flags and routes BLOCKED/requiresHumanApproval tasks to the BLOCKED/APPROVAL branches, that no BLOCKED/APPROVAL flag leaks into the ranker input, and that NS-3 (state=NOT_CHECKED) is still pending before ranking is enabled.
- Targets: `packages/atlas-core/src/langgraph`
- Evidence: `docs/reports/workboard-feature-derivation-v1.json#L1-L168`, `openspec/changes/parent-atlas-workboard-feature-utility-fabric/specs/workboard-feature-vector/spec.md#L1-L21`, `openspec/changes/parent-atlas-workboard-feature-utility-fabric/proposal.md#L1-L13`
- **Verdict:** 
- Note: 

## 8. ACEPKT-18 Ontology concepts and n-ary tuple proposals. Reuse `OntologyLinkedTupleV1` and `:8095`; no invented OBO IDs; `PROPOSAL_ONLY`. Blocked on a reviewed co

- Task: `parent-atlas-workboard-feature-utility-fabric#61eac8220e1360ec`
- Recommendation: Advance ACEPKT-18 by connecting the reviewed concept source to the obo_register_tuple_driver_v1 driver: read python/parent_atlas_ontology to confirm the obo-files:atlas-v1 bundle now yields concepts (currently 0), then wire a reviewed concept source so the driver can register PROPOSED ontology concepts and emit OntologyLinkedTupleV1 tuples using :8095 without inventing OBO IDs. Keep the change PROPOSAL_ONLY and do not enable canonical writes.
- Next check: Verify that the obo-files:atlas-v1 bundle returns at least one concept with a valid externalId and that the driver's register loop produces status 'PROPOSED' (not 'UNDEFINED_TERM') for it, confirming the concept source is reviewed and no invented OBO IDs are introduced.
- Targets: `python/parent_atlas_ontology`
- Evidence: `python/parent_atlas_ontology/obo_register_tuple_driver_v1.py#L241-L300`, `openspec/changes/parent-atlas-workboard-feature-utility-fabric/tasks.md#L769`
- **Verdict:** 
- Note: 

## 9. ACEPKT-15 Documentation corpus to symbol alignment. Recover the `.okf` manifest and capture recipes, verify chunk byte spans against source bytes, then propose 

- Task: `parent-atlas-workboard-feature-utility-fabric#6d8c3cb32f5df5f9`
- Recommendation: Re-read docs/.okf/dev/manifest.json in full to recover the manifest structure and enumerate the capture recipes it defines, then locate the recipe that maps source documents to chunk byte spans so those spans can be verified against the actual source bytes before proposing PROPOSAL_ONLY symbol annotations for unannotated chunks.
- Next check: Confirm the manifest lists a recipe whose byte-span fields match the source files' actual byte ranges, and that any chunk lacking a symbol annotation is eligible for a PROPOSAL_ONLY annotation.
- Targets: `docs/.okf/dev/manifest.json`
- Evidence: `docs/.okf/dev/manifest.json`, `docs/.okf/dev/manifest.json#L661-L720`
- **Verdict:** 
- Note: 

## 10. ACEPKT-05 EG2 vectors for packets. Embed packet text with the EG2 task prefixes, stamped with representation and model revision. Decide the storage owner first;

- Task: `parent-atlas-workboard-feature-utility-fabric#6e2a7de0d2b38b05`
- Recommendation: Confirm that ace_context_packets is the storage owner for EG2 packet embeddings by verifying the table already carries the required stamped columns (model, task_id, task_revision, keywords, tuples) and that no separate second packet table is introduced. Then implement ACEPKT-05 so the embedding step prefixes packet text with the EG2 task prefixes and stamps representation and model revision into ace_context_packets, keeping it advisory/shadow per the proposal. First decide storage owner = ace_context_packets (not a second table), then build the embed path against it.
- Next check: Re-read postgres:public.ace_context_packets#L1-L15 to confirm the columns model, task_id, task_revision, keywords, and tuples exist and that row count 390 is the single packet table, and check tasks.md#L740 for the ACEPKT-05 storage-owner decision; only proceed once ace_context_packets is confirmed as the sole owner and no second packet table is referenced.
- Targets: `ace_context_packets`
- Evidence: `postgres:public.ace_context_packets#L1-L15`, `openspec/changes/parent-atlas-workboard-feature-utility-fabric/proposal.md#L1-L20`, `openspec/changes/parent-atlas-workboard-feature-utility-fabric/tasks.md#L740`
- **Verdict:** 
- Note: 

## 11. ACEPKT-09 Tree-sitter CST / AST tuple helper. Reuse the `:8095` CST/ast-grep readers and `symbol-ace-align-v1.ts`; emit `PROPOSAL_ONLY` tuples with `source_ref`

- Task: `parent-atlas-workboard-feature-utility-fabric#7132ec2c7de3c741`
- Recommendation: Begin ACEPKT-09 by reusing the existing :8095 CST/ast-grep readers and the `symbol-ace-align-v1.ts` module already present in `sveltekit-frontend/src/lib/server/atlas/indexing/`, which already parses tree-sitter (CST) and ts-morph (AST) declarations, masks Svelte `<script>` blocks, and builds an UNADMITTED, HINT-only (`PROPOSAL_ONLY`) ACE v3 packet via `buildAcePacketV3`. Wire that module to emit `PROPOSAL_ONLY` tuples carrying `source_ref`, source revision, grammar version, and UTF-8 byte span, writing results to `scripts/atlas`, and ensure no second parser owner is introduced.
- Next check: Confirm the implementation reuses `parseNodeTreeSitterSourceV1` and `buildAcePacketV3`/`verifyAcePacketV3` from the cited module, that emitted tuples are `PROPOSAL_ONLY` with the required fields, that output lands in `scripts/atlas`, and that no additional parser owner is added.
- Targets: `scripts/atlas`
- Evidence: `sveltekit-frontend/src/lib/server/atlas/indexing/symbol-ace-align-v1.ts`, `sveltekit-frontend/src/lib/server/atlas/indexing/symbol-ace-align-v1.ts#L1-L45`
- **Verdict:** 
- Note: 

## 12. ACEPKT-19 Numerical observations. CPU-first cosine over eligible rows only (select rows, do not zero them), finite and zero-norm checks, missing values masked; 

- Task: `parent-atlas-workboard-feature-utility-fabric#8251528ef2bb7f22`
- Recommendation: Begin ACEPKT-19 by locating the CPU-first cosine implementation in packages/atlas-core/src and confirming it operates over eligible rows only (select rows, do not zero them), applies finite and zero-norm checks, and masks missing values. Verify that the 13D ABI remains unchanged and that no centroid, cache, or policy flags were added to it. Since the task depends on ACEPKT-05 (state=NOT_CHECKED), first confirm ACEPKT-05's completion status before proceeding.
- Next check: Open packages/atlas-core/src and inspect the cosine/numerical-observations code path for row selection semantics, finite/zero-norm guards, and missing-value masking; then diff the 13D ABI against its baseline to ensure no centroid/cache/policy flags were introduced.
- Targets: `packages/atlas-core/src`
- Evidence: `packages/atlas-core/src`, `openspec/changes/parent-atlas-workboard-feature-utility-fabric/tasks.md#L770`
- **Verdict:** 
- Note: 

## 13. ACEPKT-16 API signatures and parameters. Read `parameter_names`, `parameter_types`, `return_types` from `atlas_symbol_versions` at a matching source revision; m

- Task: `parent-atlas-workboard-feature-utility-fabric#879986618d1fef5e`
- Recommendation: Confirm the read claim by citing the file excerpt that shows symbol-ace-align-v1.ts defines SYMBOL_REGISTRY_SQL and SYMBOL_VERSIONS_SQL (which read from atlas_symbol_registry/atlas_symbol_versions) and states it opens no connection, then record that the task's 'reads ... at a matching source revision' assertion is supported by the excerpt rather than by live measurement.
- Next check: Re-open the same file excerpt (sha256:4cf42559b5f4d54c07f5147766f85d8275f963e137a2d1d1c2b660d7f726fb69) and verify the SQL constants and the 'this module opens no connection' comment are still present, so the claim is anchored to a specific revision.
- Targets: `sveltekit-frontend/src/lib/server/atlas/indexing/symbol-ace-align-v1.ts`
- Evidence: `sveltekit-frontend/src/lib/server/atlas/indexing/symbol-ace-align-v1.ts#L1-L45`
- **Verdict:** 
- Note: 

## 14. ACEPKT-12 4096 alignment for Valkey descriptors and centroids. The operator confirmed (2026-12-23) 4096 bytes per descriptor, not the 4096-token ACE budget. Mea

- Task: `parent-atlas-workboard-feature-utility-fabric#ad19be12f20b822c`
- Recommendation: Advance ACEPKT-12 by confirming the operator's 4096-bytes-per-descriptor measurement against the ace-packet-v3 schema, which explicitly stores embeddings as referenced digests (input digest + embedding digest) rather than inlined vectors, and keeps request-local material (retrieval scores, ContextManifest, PromptPlan, tool proposals, repair plans) out of the durable packet. Since no KV cache, token state, or raw vectors are persisted in Valkey and cache writes require authorization with readback, the next concrete action is to (1) measure the actual serialized size of a descriptor and its checksummed body, (2) verify that Valkey only holds the sealed, normalized event/packet JSON (not raw vectors), and (3) confirm the authorization gate on cache writes and the readback path. This resolves the 4096-token-vs-4096-byte ambiguity by grounding it in the schema's reference-not-inline rule and the checksum+identity freshness model.
- Next check: Re-read ace-packet-v3.ts (L1-L58) to confirm the 'vectors are referenced (ordinal/point id), never inlined; centroids are references, not copies' and 'request-local material is NOT part of the durable packet' rules, then measure the serialized descriptor size and inspect the Valkey payload to prove it contains only sealed JSON (checksum + identity), no raw vectors, KV cache, or token state, and that cache writes are gated by authorization with readback.
- Targets: `packages/parent-atlas/src/core`
- Evidence: `packages/parent-atlas/src/core/ace-packet-v3.ts#L1-L58`, `packages/parent-atlas/src/core/temporal-action-ledger.ts#L361-L420`
- **Verdict:** 
- Note: 

## 15. NS-5 Decision + outcome logging. Reuse `kanban_task_events` (empty, R12) to log recommendation, decision and outcome per task; without outcomes no ranking claim

- Task: `parent-atlas-workboard-feature-utility-fabric#bcb31f00f82187a1` (already has a stored recommendation; applying would replace it)
- Recommendation: Do not implement the NS-5 recommendation/decision/outcome logging against kanban_task_events as originally planned. The live table already records outcomes via completed/failed events (6,145 rows), and the spec explicitly forbids fabricating observations and forbids challengers from writing execution state. Instead, redirect the work to real feature production and the topic/domain/index helpers that feed the tournament, per the proposal's stated direction. If a recommendation/decision/outcome payload is still required, add a new dedicated payload key rather than reusing existing event types, and confirm the exact key names with the authoritative tasks.md before coding.
- Next check: Open openspec/changes/parent-atlas-workboard-feature-utility-fabric/tasks.md#L194 to read the 'Review outcomes' correction and confirm whether a recommendation/decision/outcome payload key is defined; then verify against postgres:public.kanban_task_events#L1-L18 that completed/failed events already carry outcomes and that no recommendation/decision key exists.
- Targets: `kanban_task_events`
- Evidence: `openspec/changes/parent-atlas-workboard-feature-utility-fabric/tasks.md#L194`, `postgres:public.kanban_task_events#L1-L18`, `openspec/changes/parent-atlas-workboard-feature-utility-fabric/proposal.md#L1-L20`, `openspec/changes/parent-atlas-workboard-feature-utility-fabric/specs/workboard-feature-vector/spec.md#L1-L38`
- **Verdict:** 
- Note: 

## 16. ACEPKT-10 Symbol summary. A bounded summary per parsed symbol, stamped with source revision, model and prompt revision; derived only, never identity.

- Task: `parent-atlas-workboard-feature-utility-fabric#be4cd5a6cca13dc5`
- Recommendation: Verify that scripts/atlas derives the ACEPKT-10 symbol summary (bounded, source-revision/model/prompt-revision stamped, derived-not-identity) rather than asserting it as stored identity. Inspect the atlas implementation for a per-symbol bounded summary function that stamps provenance from the parse and never persists the summary as canonical state, and confirm it is gated on the reviewed=false row for scripts/atlas. If the summary is absent or implemented as identity, flag the gap against the requirement and defer to the tasks.md review-outcomes section for the authoritative correction.
- Next check: Locate the symbol-summary code path in scripts/atlas and confirm it computes a bounded summary per parsed symbol, stamps source revision/model/prompt revision, and is derived-only (no identity write); then cross-check tasks.md#L745 review-outcomes for the ACEPKT-10 correction and the spec.md requirement that tournament features are observations not defaults.
- Targets: `scripts/atlas`
- Evidence: `scripts/atlas`, `openspec/changes/parent-atlas-workboard-feature-utility-fabric/tasks.md#L745`, `openspec/changes/parent-atlas-workboard-feature-utility-fabric/specs/workboard-feature-vector/spec.md#L1-L38`
- **Verdict:** 
- Note: 

## 17. ACEPKT-07 Prompt context assembly caller. Give `context-assembler.ts` and `context-loader.ts` a real caller through the existing ContextManifest path; neither h

- Task: `parent-atlas-workboard-feature-utility-fabric#c190aaeed7aaad15`
- Recommendation: Wire a real caller into the existing ContextManifest path by having context-assembler.ts and context-loader.ts produce a ContextManifest (via buildContextManifestFromACE) that is consumed by the live retrieval flow, rather than leaving them as library-only modules. First confirm the exact exported shape of buildContextManifestFromACE and the ContextManifest type from ace-context-manifest.spec.ts, then identify the single live caller (phase110-end-to-end-retrieval-flow.ts) referenced in context-assembler.ts and add a call site that assembles ACE context, builds the manifest, and feeds it downstream. Keep the change scoped to the ace directory and preserve the selectTopCandidatesV1 sort fix so truncation no longer drops low-scoring candidates.
- Next check: Verify that the new caller path constructs a ContextManifest with retrieved_candidates and selected_packet_keys populated end-to-end, and that a unit test asserting buildContextManifestFromACE produces zero candidates on empty ACE context still passes while a populated-ACE test shows non-empty retrieved_candidates and prompt_packets.
- Targets: `sveltekit-frontend/src/lib/server/ace`
- Evidence: `sveltekit-frontend/src/lib/server/ace/context-assembler.ts#L61-L120`, `sveltekit-frontend/src/lib/server/agent/context-loader.ts#L91-L150`, `sveltekit-frontend/src/lib/server/ace/ace-context-manifest.spec.ts#L31-L55`
- **Verdict:** 
- Note: 

## 18. NS-3 Precision check. Hand-label ~50 tasks for `requiresHumanApproval`, `schemaRisk`, `productionRisk`, `externalDependencyRisk`; record precision/recall before

- Task: `parent-atlas-workboard-feature-utility-fabric#ce28a3f61ea163af` (already has a stored recommendation; applying would replace it)
- Recommendation: Begin NS-3 by hand-labeling ~50 tasks for the four risk features (requiresHumanApproval, schemaRisk, productionRisk, externalDependencyRisk) and record precision/recall before any use, as required for TOURNAMENT-04. Anchor the labeling rubric on the authoritative tasks.md 'Review outcomes' section (which corrected the plan against the repo) and on the spec.md requirement that tournament features are observations, not fabricated defaults. Use the current derivation report excerpt as the baseline: note that all four risk features are marked present with value 0 and basis 'HEURISTIC', which is exactly the unverified state NS-3 must validate. Cross-check each heuristic-derived value against ground truth from tasks.md before trusting the report.
- Next check: Re-open docs/reports/workboard-feature-derivation-v1.json#L89886-L89963 after labeling and confirm that the four risk features for parent-atlas-workboard-feature-utility-fabric:192 are no longer basis 'HEURISTIC' with value 0, but instead reflect hand-verified observations; also verify the report's precision/recall figures for the 50-task sample match the recorded labels.
- Targets: `docs/reports/workboard-feature-derivation-v1.json`
- Evidence: `docs/reports/workboard-feature-derivation-v1.json#L89886-L89963`, `openspec/changes/parent-atlas-workboard-feature-utility-fabric/tasks.md#L192`, `openspec/changes/parent-atlas-workboard-feature-utility-fabric/specs/workboard-feature-vector/spec.md#L1-L38`
- **Verdict:** 
- Note: 

## 19. ACEPKT-08 RTX acceleration (deferred). GPU embedding and similarity for packet retrieval, only after ACEPKT-06 gives a CPU baseline; needs a GPU lease and CPU/G

- Task: `parent-atlas-workboard-feature-utility-fabric#ea6951ed8d8d93cf`
- Recommendation: Do not unblock or start RTX acceleration for ACEPKT-08 yet. The report explicitly states RTX/TensorRT-RTX remains NOT_INSTALLED_OR_PROVEN and that the CPU ONNX reference must be preserved, and the task itself is deferred pending ACEPKT-06's CPU baseline plus a GPU lease and CPU/GPU parity. Next, read the authoritative OpenSpec tasks file to confirm ACEPKT-06's current state (it is NOT_CHECKED) and any gating on ACEPKT-08, and verify there is no GPU lease or parity evidence before any GPU work is authorized.
- Next check: Open openspec/changes/parent-atlas-workboard-feature-utility-fabric/tasks.md#L743 and confirm ACEPKT-06's state and whether ACEPKT-08 is gated on it; also confirm no GPU lease or CPU/GPU parity evidence exists, which would still block RTX work.
- Targets: `docs/reports`
- Evidence: `openspec/changes/parent-atlas-workboard-feature-utility-fabric/tasks.md#L743`, `docs/reports/agentic-error-fixing-commands-helpers-acp-a2a-kanban-v1.md#L1-L23`
- **Verdict:** 
- Note: 
