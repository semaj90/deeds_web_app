# Frozen symbol/domain corpus and bounded AST pass

This is the next-step checklist for turning the current fixture into a useful, independently reviewable evaluation corpus. It is not a completion receipt. Canonical writes, training eligibility, and production readiness remain separate gates.

## Current evidence

- The deterministic fixture release is under `frozen_corpus/atlas-symbol-domain-fixture-v1/`; the last verification reported 3 candidates, 4 query cases, 4 symbols, 4 entities, 1 fixture-mapped concept, 2 unresolved concepts, and 1 arity-3+ relation. It remains `fixtureOnly`, `canonicalAuthority: false`, and `trainingEligible: false`.
- The read-only Graphify admission receipt covers 33,052 selected sources from a 33,274-source snapshot. Its scope is `TOURNAMENT_SOURCE_AUTHORITY_ONLY`; `graphifyExecutionAuthorized` and `projectionWritesAuthorized` are false. Treat the admission as immutable snapshot evidence, not current checkout authority.
- The snapshot consumer preflight previously passed for the exact 33,052 selection. It predates the latest sidecar source edit and must be rerun against the intended snapshot before any new execution.
- The live `:8095` AST response previously omitted `source_ref`; the local response model now preserves it. The sidecar was not rebuilt or restarted, so the live contract is still unverified.
- The WSL Python environment has `tree_sitter` and `tree_sitter_language_pack`, but not `treesitter_chunker` or `tree_sitter_chunker`. A focused combined run reported 21 passed / 11 failed; source-ref assertions passed after the local fix, while parser-dependent cases remain environment-limited. Do not count that run as parser-lane proof.
- EG2 embedding admission remains a different gate. The latest recorded preflight selected 0 rows; current source/workspace qualification, active scoped write grant, and worker lease are not established by the Graphify snapshot admission.

## Acceptance tasks

### A. Make the frozen corpus adversarial and label-safe

- [ ] Expand fixtures to cover TypeScript, Svelte 5 runes/snippets, Python, Go, SQL, imports/exports, overloads, aliases, duplicate symbol names, and unresolved symbols.
- [ ] Include positive and negative joins for `(repositoryId, sourceRef, sourceRevision, workspaceRevision, contentSha256, packetKey, chunkId, symbolVersionId)`; reject path-only, stale-revision, wrong-repository, ambiguous-version, and byte-span mismatch cases.
- [ ] Add ontology/entity examples with exact CURIE validation, reviewed mapping revision, proposal-vs-admitted state, and explicit unresolved `null` plus availability masks. OAK candidates alone are not labels.
- [ ] Add n-ary relation cases (arity 3+) with participant roles and exact evidence spans; keep extracted relations proposal-only until separately reviewed.
- [ ] Add query/candidate judgments for exact-symbol, semantic, lexical, AST, domain/entity, and graph/hypergraph relevance. Mark label provenance and reviewer state; no model-generated label counts as golden.
- [ ] Freeze a source-family grouped train/validation/held-out split with no repository/file-family leakage. Record row order, vocabulary, candidate ordinal map, feature revisions, and canonical manifest SHA-256.
- [ ] Preserve unavailable AST, lexical, dense, ontology, and graph features as `null` with masks; never substitute PageRank, a cluster ID, or zero for a missing score.

### B. Prove compiler and AST observations join to canonical owners

- [ ] Rebuild/deploy the `:8095` response-model fix through the documented human-controlled service lifecycle; verify `/health` runtime module hashes and one request/response identity canary first.
- [ ] Repair the fixture audit to compare request/response `sourceRef`, source/workspace revisions, path, parser completeness, and exact UTF-8 spans. Keep parser completeness distinct from source-binding/admission status.
- [ ] Run the bounded snapshot AST observer with concurrency <= 4, a <= 1 MiB source limit, and an exact snapshot/selection checksum. It writes JSONL only under `.tmp`; it does not open a Graphify execution or mutate canonical stores.
- [ ] Reconcile every observation to exactly one admitted source and canonical chunk/packet lineage. Keep syntax observations, compiler symbols, canonical symbol versions, semantic features, and tuples as distinct feature lanes.
- [ ] Produce a mismatch report for unsupported languages, oversized files, parser errors, missing identities, ambiguous joins, and invalid spans. No skipped or partial row may silently count as qualified.

### C. Implement and run the bounded AST observer safely

- [ ] Use `scripts/atlas/run-bounded-snapshot-ast-observations-v1.mjs --dry-run` to check the exact selected set and snapshot materialization.
- [ ] Before `--execute`, require a successful one-source `:8095` canary proving response identity and byte spans; execute only with the explicit observation-run environment token and the admitted immutable snapshot.
- [ ] Independently verify the JSONL count, checksum, source identities, revision echoes, chunk spans, and per-row status. This artifact is structural evidence only, not Graphify canonical authority or tuple promotion.
- [ ] Keep the actual Graphify execution lifecycle separate. The current admission explicitly withholds Graphify execution and projection writes; do not call the open/complete bridge or daily apply chain as a substitute for an AST observation run.

### D. Resume EG2 and retrieval only after their own gates pass

- [ ] Refresh exact EG2 inventory and source/workspace bindings; preserve existing qualified rows and checkpoints.
- [ ] Obtain an active source-scoped write grant and valid GPU lease through the existing owners; run the existing persistent-parent batch path and independent PG18 readback.
- [ ] Qualify the EG2 Qdrant projection with exact packet/chunk lineage, source bindings, representation/model revisions, and independent readback. Matching counts alone are insufficient.
- [ ] Prove EG2 query execution through Go Retrieval and SearchRuntime on a bounded, frozen candidate set; keep one dense vote and one lexical vote.
- [ ] Evaluate AST/symbol/tuple and bounded PageRank/hypergraph features as distinct masked reranker inputs against deterministic baseline on reviewed held-out judgments.
- [ ] Route the selected evidence through the existing ACE ContextManifest path, then verify task/revision-bound recommendations and independently checked repair outcomes before any QLoRA export.
- [ ] Keep BM42 retired. Compare any true BM25 challenger with native FTS on the same queries and candidate universe; SearchRuntime owns one lexical vote and one fusion pass.

### E. Close the downstream analytics lanes in order

- [ ] Classifier/sorter: prove inputs and outputs from PostgreSQL receipts; preserve frozen candidate ordinals and feature masks.
- [ ] Multi-hop linker: emit bounded Neo4j traversal receipts with exact graph revision and participant identities; no topology result promotes a fact.
- [ ] KNN/top-k: compare exact pgvector oracle results with the Qdrant mirror on the same qualified candidates, representation, and query vectors.
- [ ] KMeans/SOM 20x20: treat clusters and coordinates as routing/topology features only; bind outputs to a frozen matrix and revision.
- [ ] Query fanout/fusion: prove the max-3 independent-read cap, lane deduplication, and one-vote-per-logical-lane behavior.
- [ ] Rust/TurboVec sidecar: prove JSONL parse/pack and deterministic CPU-reference parity; keep it a helper, not a storage owner.
- [ ] Leave `ae:train` blocked until the frozen corpus has reviewed labels, source-family splits, qualified features, and independent evaluation receipts.

## First blocker and safe commands

The first blocker for a 33,052-source AST observation pass is the live `:8095` identity echo: the authorized one-source canary returned matching schema, source revision, workspace revision, and file path, but omitted `source_ref`. The runner refused before writing JSONL. Source-level response modeling is fixed locally, but the running service has not been rebuilt. The frozen snapshot admission does not authorize canonical Graphify or projection writes.

```powershell
node --check scripts/atlas/run-bounded-snapshot-ast-observations-v1.mjs
node scripts/atlas/run-bounded-snapshot-ast-observations-v1.mjs --dry-run
```

After the service owner is deployed and its one-source canary passes:

```powershell
$env:ATLAS_AUTHORIZE_SNAPSHOT_AST_OBSERVATION_RUN='AUTHORIZE_ADMITTED_SNAPSHOT_AST_OBSERVATION_RUN_V1'
node scripts/atlas/run-bounded-snapshot-ast-observations-v1.mjs --execute --limit=33052 --concurrency=2
```

The second command is proposal-only AST observation output under `.tmp`. It does not authorize or perform EG2 embedding writes, Graphify canonical execution, Qdrant/Neo4j projection, ontology promotion, or QLoRA export.

## Work completed in this follow-up

- Added `scripts/atlas/run-bounded-snapshot-ast-observations-v1.mjs`. It binds to the admitted snapshot and selection checksums, verifies every selected snapshot file by SHA-256 and byte length, caps concurrency at 4 and source size at 1 MiB, requires an identity/span canary before bulk requests, streams JSONL to `.tmp`, and never writes to a datastore. Dry-run is default; execution requires a separate explicit observation-run token.
- Full dry-run result: `SNAPSHOT_AST_RUN_PREFLIGHT_READY`; selected **33,052**, eligible **32,442**, unsupported languages **526**, oversized sources **84**; 33,052 source bytes matched the immutable snapshot manifest. Receipt: `.tmp/review/snapshot-ast-observations-preflight-20261209.json`. No sidecar requests were sent.
- Three-source runner smoke also returned `SNAPSHOT_AST_RUN_PREFLIGHT_READY`. An adversarial report path outside `.tmp` was refused with `REPORT_PATHS_MUST_REMAIN_UNDER_REPOSITORY_TMP` before reading or writing a report.
- The authorized one-source live canary was retried for diagnosis; the detailed response showed `sourceRefMatch: false` while schema/source/workspace revisions/path matched. It wrote no JSONL/report and did not start the remaining 32,441 eligible requests.
- Fixed the local `AstEvidenceResponseV2` model to retain the `source_ref` echo and added focused response/schema assertions. Focused tests: **2 passed, 13 deselected**. The broader two-file run was **21 passed / 11 failed** in WSL because its Python environment lacks `treesitter_chunker`; parser-dependent failures are not treated as passing evidence. The running `:8095` service was not rebuilt/restarted.
- Re-verified the frozen fixture release: manifest SHA-256 `11ba62d62dbbe7c87849def7e72d30b42443b811ea1b0431a9f5480fcaefbcb4`; it remains fixture-only and not training-eligible.
