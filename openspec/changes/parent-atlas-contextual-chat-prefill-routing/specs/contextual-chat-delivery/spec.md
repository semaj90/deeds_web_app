## ADDED Requirements

### Requirement: A. Runtime inventory and reproducible baseline
The implementation SHALL distinguish repository configuration, installed versions, live observations and unavailable inputs. It SHALL preserve the SvelteKit 2 baseline and the existing protected client contract.

#### Scenario: Remote functions are unavailable
- **WHEN** the locked build lacks a working server remote function or its opt-in
- **THEN** an authenticated read MUST still work through an existing route or protected tRPC
- **AND** the evidence MUST identify the selected client path without claiming remote-function support from a filename

#### Scenario: Runtime cannot be observed
- **WHEN** no current authenticated probe or receipt exists for a required service
- **THEN** the baseline MUST label that observation unknown and withhold live acceptance

### Requirement: B. One authenticated contextual turn
The server SHALL validate and bind each contextual request once at ingress, share the verified-context owner across JSON, streaming and protected RPC paths, and independently authorize all referenced data.

#### Scenario: Untrusted selectors
- **WHEN** a caller supplies a foreign case, repository, task, history or an unauthorized workspace
- **THEN** no scoped cache read, tool invocation, retrieval, queue publication or generation MAY occur
- **AND** the caller MUST receive a non-disclosing refusal

#### Scenario: Incomplete server composition
- **WHEN** a trusted actor and workspace are present but verified providers are incomplete
- **THEN** the response MUST identify the unavailable boundary without injecting raw search hits or using unverified chat

#### Scenario: Equivalent requests
- **WHEN** the same granted turn is submitted through supported adapters against frozen evidence
- **THEN** each MUST return the same evidence digest or equivalent normalized refusal, with distinct per-request observations

### Requirement: C. Evidence-qualified ACE compilation
The service SHALL join candidates by admitted identity, preserve producer and graph lineage, enforce token and retrieval budgets, and bind the final text and manifest to the authorized turn.

#### Scenario: Optional evidence fails
- **WHEN** an optional graph branch times out while required evidence remains valid
- **THEN** the system MUST record the omission, clear affected feature bits and exclude unsupported graph claims

#### Scenario: Mandatory evidence fails
- **WHEN** a required producer, feature snapshot, current source, task revision or manifest fails verification
- **THEN** contextual generation and cache publication MUST stop with a boundary-specific reason

#### Scenario: Final handoff
- **WHEN** a fresh prompt fits after whole-card trimming and authority is unchanged
- **THEN** only the admitted text MAY reach inference and every displayed source ID MUST resolve within its verified manifest
- **AND** a second consumption or a serialized copy of the immediate result MUST fail

### Requirement: D. Private rendering and revision-bound reuse
SSR and CSR SHALL share a private authorized snapshot. Reuse SHALL depend on current scope and input identity plus a separately verified artifact checksum.

#### Scenario: Warm request and account switch
- **WHEN** an admitted request repeats unchanged
- **THEN** it MUST reuse the validated artifact with a fresh grant check and request binding
- **AND** switching identity MUST clear the old client view and prevent access to the old artifact

#### Scenario: Tampered, expired or stale entry
- **WHEN** content changes under an unchanged key, the TTL expires or an input revision changes
- **THEN** the entry MUST be rejected before injection, and only a fresh authorized compile MAY replace it

#### Scenario: Concurrent requests or cache failure
- **WHEN** a lock expires during compilation or Valkey becomes unavailable
- **THEN** a stale holder MUST NOT overwrite a newer result and uncached work MUST still pass normal admission

### Requirement: E. Durable asynchronous execution
Deferred work SHALL have a committed job and outbox record, bounded retries, fenced ownership and exactly one durable terminal outcome under duplicate delivery.

#### Scenario: Retry after process failure
- **WHEN** the HTTP process exits after commit and a client retries with the same scoped key and input
- **THEN** the original job MUST remain discoverable and recoverable without a second logical job
- **AND** conflicting input MUST yield a conflict without publishing more work

#### Scenario: Reclaimed attempt
- **WHEN** a worker loses its lease and a later generation completes
- **THEN** the old generation MUST be unable to publish output, release the new lease or change the terminal state

#### Scenario: Resume and cancel
- **WHEN** a durable observer disconnects and reconnects with a valid cursor
- **THEN** only allowed events strictly after the cursor MUST be sent, or a resync MUST be required for a retention gap
- **AND** explicit authorized cancellation MUST compete atomically with success while mere detachment leaves work recoverable

### Requirement: F. Typed parser and compute parity
The selected parser and compute backend SHALL preserve schema verdicts, ranked IDs, missingness and ordinal identity against the reference. Performance measurements SHALL identify the actual backend.

#### Scenario: Fragmented and invalid records
- **WHEN** NDJSON arrives split across UTF-8 code points or contains an invalid record
- **THEN** only bounded complete records MAY be parsed and native and V8 paths MUST agree on admission or explicit rejection

#### Scenario: Missing and measured zero
- **WHEN** two rows have identical zero values but only one has bit zero set
- **THEN** column zero MUST remain present only for that row through encoding, ATen masking and rendering
- **AND** a mask with bit thirteen set MUST be rejected

#### Scenario: Unsafe array shape
- **WHEN** a sparse offset exceeds nnz, the ordinal epoch mismatches or typed extent arithmetic overflows
- **THEN** validation MUST reject the input before native dispatch or GPU allocation

### Requirement: G. Native business RPC delivery
The approved caller SHALL carry a typed, bounded, revision-bound request through an actual gRPC business method and independently verify its response before use.

#### Scenario: Successful method trace
- **WHEN** a qualified fixture traverses the native client and executor
- **THEN** the method, caller, execution ID, deadline, status, packet digest and ordered result MUST reconcile with server readback and the CPU oracle

#### Scenario: Incompatible descriptor or cancelled RPC
- **WHEN** a descriptor references an unauthorized handle, a required field is missing or the deadline expires
- **THEN** the call MUST fail safely, release owned resources and produce no admitted result

### Requirement: H. Independent transport and streaming proof
The system SHALL report the negotiated browser protocol and upstream RPC independently. A contextual stream SHALL end exactly once and distinguish success, cancellation and failure.

#### Scenario: Browser transport fallback
- **WHEN** HTTP/3 succeeds on the active edge and a second run forces HTTP/2
- **THEN** both runs MUST deliver the same ordered event contract and record their actual protocols and first-event timings separately

#### Scenario: Model failure or early close
- **WHEN** the upstream returns an error, terminates mid-frame or the interactive consumer aborts
- **THEN** the application MUST close resources, stop pending inference and avoid a false success or unconfirmed saved-trace event

### Requirement: I. Corpus inventory and contextual recommendations
The existing admin studio SHALL display scoped source inventory, versioned completeness measures, supporting spans and actionable workboard references without leaking engineering evidence to ordinary case views.

#### Scenario: Comparable corpus topics
- **WHEN** a topic has three of four official pages and all other expected dimensions complete
- **THEN** the weighted score MUST be 95, duplicates MUST have no effect and a missing ontology denominator MUST suppress the overall rank

#### Scenario: Inspecting a recommendation
- **WHEN** an authorized operator filters Firecrawl for a product and opens a gap
- **THEN** the panel MUST show acquisition evidence, source status, missing units and the supporting current task or an abstention reason
- **AND** no lookup MAY start a crawl, modify a task or expose raw untrusted markup

### Requirement: J. Daily readback and offline evaluation
Daily recommendations SHALL use a versioned Graphify run and task snapshot. Offline DSPy and GEPA outputs SHALL require separate review before use.

#### Scenario: Failed refresh
- **WHEN** an overlapping or incomplete run cannot bind the current source and task set
- **THEN** the previous snapshot MUST remain visibly dated and MUST NOT qualify as current evidence

#### Scenario: Candidate policy evaluation
- **WHEN** a candidate improves a held-out score
- **THEN** its report MUST include the frozen cohort and comparison with the baseline without changing deployed policy, task completion or model weights

### Requirement: K. Integrated acceptance and recovery
Release evidence SHALL cover the real authenticated caller, independent receipt readbacks, failure injection and a rehearsed rollback.

#### Scenario: Controlled release decision
- **WHEN** any required browser, retrieval, native, cache, queue, authorization, citation or recovery check lacks current evidence
- **THEN** that check MUST remain open and release MUST NOT be reported as end-to-end verified

#### Scenario: Rollback
- **WHEN** a scoped feature is disabled after a failed check
- **THEN** ordinary chat and unrelated SSE routes MUST remain functional and unsafe contextual reuse MUST remain disabled

### Requirement: L. Optional inference comparison
An optional TensorRT-LLM comparison SHALL remain independent from the llama-server release criteria and the EG2 embedding runtime.

#### Scenario: Unsupported challenger
- **WHEN** the target cannot run the challenger within its approved memory and compatibility constraints
- **THEN** the result MUST be recorded as unsupported without switching the baseline or importing another runtime's KV state
