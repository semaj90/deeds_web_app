# Task relevance checklist v2 (PROPOSAL_ONLY)

Type one grade after each `grade:` — `2` directly answers, `1` partly relevant, `0` irrelevant.
Leave it blank if unsure. A group counts only when all its grades are filled.

## 1. agent-branch-review-fanout-ace-centroid-aug22 (train)

> 3.3 If 3.2 fails, the operator's fallback is to patch the precise optional-lane return site in the ACE context assembler (explicitly scoped narrow — "not a blanket catch around ACE", citing the assembler's existing correct fail-open behavior for cached-chunk reads as the pattern to match). Deferred until 3.2 actually runs.

**A** `sveltekit-frontend/src/lib/server/ace/neural-decoder-prefill-shadow.ts:1-60`

~~~
 * re-attaches those transient embeddings to `RAGChunk.embedding` (see
 * context-assembler.ts's `chunkContentEmbeddingMap`), so a caller with a
 * real per-candidate embedding set can pass it via `candidateEmbeddings`.
 *
 * `candidateEmbeddings` is OPTIONAL and additive -- omitting it preserves
 * the original query-only behavior exactly (still the only mode the one
 * caller with no embedded candidates, the Parent Atlas preflight branch,
 * can honestly use). Passing it does NOT by itself upgrade any
 * `feature_presence.latent256` value on the manifest -- the caller must
 * still explicitly derive and set that from the actual `candidateEmbeddings`
 * count it sent versus `manifest.selected_packet_keys.length`, and only
 * after confirming `cacheStatus` is `HIT`/`MISS` (the decoder actually
~~~

grade:  <!-- 1 3be0a6beb454 -->

**B** `sveltekit-frontend/src/lib/server/atlas/board/task-proof-line-v1.spec.ts:1-60`

~~~
  type CanonicalReceiptRecordV1,
  type ReceiptLookupResultV1,
} from '../cache/receipt-dictionary-v1';
import { projectTaskProofLineV1, type TaskProofLineInputV1 } from './task-proof-line-v1';
import workboardFixture from './task-proof-workboard-snapshot-v1.fixture.json';

const REV = 'sha256:' + 'a'.repeat(64);
const OLD = 'sha256:' + 'b'.repeat(64);

// Real rows from docs/reports/openspec-workboard-v1.json (generatedAt 2026-11-12T00:45:10Z).
const REAL_OPEN = {
  stableKey: 'agent-branch-review-fanout-ace-centroid-aug22#16f4feb094087a07',
~~~

grade:  <!-- 1 676a9d675f9a -->

**C** `scripts/atlas/lib/audit-feature-runtime-wiring-v1.mjs:51-82`

~~~
    check('ACE_ASSEMBLER_CACHE_READ',hasCacheRead(aceAssembler)?'CACHE_READ_REFERENCE_PRESENT':'NO_CACHE_READ_PATH_IN_ASSEMBLER','Static sca
    check('PRODUCTION_ACE_PROMPT_CACHE',hasCacheRead(productionAce)&&contains(productionAce,'aceTopologicalKagKey')?'SOURCE_PATH_PRESENT':'N
    check('PRODUCTION_ACE_CACHE_REVISION_BINDING',hasCompleteRevisionBinding?'REVISION_FIELDS_PRESENT':hasSourceWorkspaceBinding&&hasGraphRe
    check('LEGACY_ACE_CARD_REVISION_BINDING',contains(legacyAceQueryRouter,'source_revision')&&contains(legacyAceQueryRouter,'workspace_revi
    check('PRODUCTION_ACE_CALLER',contains(productionAceCaller,'assembleACEContext')&&contains(productionAceCaller,'buildACEPromptCached')?'
    check('CENTROID_HINT_TO_ACE_EVIDENCE', 'NOT_ESTABLISHED','Production ACE prompt caching is distinct from centroid-cache candidate hints;
    check('ORCHESTRATOR_VALKEY_TO_ACE',!orchestratorReadsCache&&contains(orchestrator,'Valkey')&&contains(orchestrator,'ace.addCandidate(')?
    check('ONTOLOGY_ADMISSION','NOT_ESTABLISHED','Static source census cannot establish persisted admitted tuple','Use independent canonical
    check('MANIFEST_READBACK','NOT_ESTABLISHED','Static source census cannot establish receipt identity','Recompute canonical checksum with 
    check('ORNITH_MANIFEST_RECEIPT','NOT_ESTABLISHED','No model receipt independently read back','Bind actual model/prompt revisions and man
  ];
  return {schema:'atlas.feature-runtime-wiring-audit.v1',authority:'SOURCE_CENSUS_ONLY',checks,allLiveProven:false,writesPerformed:false};
~~~

grade:  <!-- 1 708f10758629 -->

**D** `scripts/atlas/audit-gemma4-callsites.mjs:51-110`

~~~

  return callsites;
}

function categorizeCallsite(site) {
  const code = site.code.toLowerCase();
  const file = site.file.toLowerCase();
  const desc = site.description.toLowerCase();

  // Essential: Final summaries, ACE context synthesis
  if (code.includes('final') || code.includes('summary') || code.includes('synthesis')) {
    if (file.includes('ace') || file.includes('context-assembler')) {
~~~

grade:  <!-- 1 b5c5068643d2 -->

**E** `sveltekit-frontend/scripts/atlas/audit-openspec-portfolio-v1.mjs:101-160`

~~~
    queueClass: 'ACTIVE_DEPENDENCY',
    currentGateRefs: ['ROUTE-IMPORT-RUNTIME-CONTRACT-01'],
    mayGenerateNewWork: true,
    supersededBy: null,
    note: 'REGRESSED_AFTER_PROOF: historical Redis lazy-import repair remains valid, but the current 27-failure route run exposes an import-
  },
  'agent-branch-review-fanout-ace-centroid-aug22': {
    queueClass: 'ACTIVE_DEPENDENCY',
    currentGateRefs: ['CONV-2'],
    mayGenerateNewWork: true,
    supersededBy: null,
    note: 'PARTIALLY_STALE / SPLIT_TRUTH: fanout-proof-db-readiness is closed by current evidence; ace-centroid-alignment remains an operato
~~~

grade:  <!-- 1 c8ddfa89f8b1 -->

**F** `sveltekit-frontend/src/lib/server/wiki/wiki-gap-analyzer.ts:151-210`

~~~
			'The Postgres table could serve as a durable fallback but no backfill pipeline populates it from tsgo diagnostics.',
		patch:
			'Wire tsgo-diagnostics-to-jsonb.mjs output into an error_fingerprints INSERT batch. ' +
			'Add a backfill script: scripts/wiki/backfill-error-fingerprints.mjs that reads ' +
			'scratch/audits/tsgo-diagnostics.json → upserts into error_fingerprints → warms Redis. ' +
			'Then fix gap_ace_001 so ACE actually reads this data.',
		affectedFiles: [
			'src/lib/server/db/schema-postgres.ts',
			'src/lib/server/ace/error-fingerprint.ts',
			'src/lib/server/ace/multi-lane-retrieval.ts',
			'scripts/tsgo-diagnostics-to-jsonb.mjs',
		],
~~~

grade:  <!-- 1 d8f937f24842 -->

**G** `sveltekit-frontend/src/lib/server/ollama.ts:851-910`

~~~
type BifrostChatOptions = {
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  /** @deprecated Semantic cache admission is disabled until server-owned context is available. */
  cacheKey?: string;
  /** @deprecated Semantic cache admission is disabled until server-owned context is available. */
  entityTags?: string[];
  tools?: ReadonlyArray<unknown>;
  toolChoice?: string | object;
  lane?: Hypergraph.AgentLane;
  /** Valkey/Redis client for centroid compression (optional, graceful fallback if null) */
~~~

grade:  <!-- 1 e00abe944bf4 -->

**H** `sveltekit-frontend/src/lib/server/atlas/board/task-proof-line-v1.snapshot.spec.ts:51-74`

~~~
  it('keeps the real unresolved workboard task unresolved', () => {
    expect(workboardFixture.unresolvedTask.stableKey).toBe('agent-branch-review-fanout-ace-centroid-aug22#16f4feb094087a07');
    const result = projectTaskProofLineV1({
      task: workboardFixture.unresolvedTask,
      mapping: null,
      receipts: [],
      currentSourceRevision: revision,
      blockHashGroupSize: 1,
      completionGrant: true,
      featureLabel: null,
    });
    expect(result).toMatchObject({ status: 'UNRESOLVED_TASK_MAPPING', completionAuthorized: false, receiptIds: [] });
~~~

grade:  <!-- 1 e1ca5f9a8176 -->

**I** `sveltekit-frontend/src/lib/server/wiki/wiki-gap-analyzer.ts:101-160`

~~~
		title: 'ace:topk writer/reader key namespace is shared but ownership unclear',
		severity: 'HIGH',
		type: 'cache_read_without_write' as GapType,
		summary:
			'context-assembler.ts writes ace:topk:{queryHash}:embeddinggemma:768 at line 2184. ' +
			'multi-lane-retrieval.ts reads the same key pattern in runAceCacheLane(). ' +
			'There is no canonical constant or import binding the two — if either changes the key format, the cache silently stops working.',
		why:
			'A format drift (e.g. model name change, hash length change) would cause 100% cache miss ' +
			'with no error, only silent latency regression. ' +
			'The key pattern is copy-pasted in two places with no shared constant.',
		patch:
~~~

grade:  <!-- 1 fa410f1411b6 -->

**J** `sveltekit-frontend/scripts/startup-plan.mjs:151-210`

~~~
`.trim();

// ── next actions ──────────────────────────────────────────────────────────────

const NEXT_ACTIONS = [
  { priority: 'P0', title: 'A1-A3: Add clusterContext to ACEContext + inject in context-assembler', detail: 'src/lib/server/ace/types.ts: ad
  { priority: 'P0', title: 'B1: Add 3 MCP tools to trace-mcp-server.ts', detail: 'Add: (1) graph.expand_neighborhood — Neo4j IMPORTS neighbo
  { priority: 'P0', title: 'B2: Extend Gemma4 agent tool allowlist for new MCP tools', detail: 'In gemma4-agent.ts: add expand_neighborhood,
  { priority: 'P1', title: 'C1: Add getGlyphContextForFiles() to glyph-atlas-builder.ts', detail: 'Pure read function: given file paths, ret
  { priority: 'P1', title: 'C2: Add glyph_cluster lane 7 to multi-lane-retrieval.ts', detail: 'Lane reads cluster summaries from glyph-atlas
  { priority: 'P1', title: 'Run extract-code-relations + mirror to Neo4j', detail: 'Docker up → npm run relation:extract (writes 11,388 edge
  { priority: 'P1', title: 'D: Chain build-codebase-relationships after relation:extract', detail: 'In extract-code-relations.mjs or package
~~~

grade:  <!-- 1 fff9ac0aeaa9 -->

## 2. atlas-directory-first-analysis-v1 (train)

> 1.1 Map inventory, directory summary/features, AST/LSP, symbol/graph, retrieval/ACE, embedding, GPU, artifact-cache, and WAL/outbox stages to their current OpenSpec and code owners; record overlaps and prerequisites.

**A** `scripts/atlas/build-master-toc-v2.mjs:401-460`

~~~
  '| Tracked directory count | Unique parent-path prefixes derived from `git ls-files` at a stated revision. | Counts versioned paths only; 
  '| Ignored directory | A path excluded by Git ignore rules; verify an exact path with `git check-ignore -v`. | Ignore status does not mean
  '| Directory inventory | A bounded census of paths, file counts, bytes, extensions, tracked/ignored state, and declared exclusions. | `scr
  '| Directory role map / card | Derived labeling such as `source`, `tests`, `migrations`, `generated_reports`, `build_cache`, or `binary_ar
  '| Directory relevance | Evidence-weighted assessment using tracked source, imports/callers, tests, runtime/deployment references, ownersh
  '| Dev / test / production classification | Role inferred from explicit package scripts, service manifests, runtime callers, deployment co
  '| Generated graph / ignored JSON | A derived snapshot or cache with a producer, input revision, digest, freshness, and known consumers. |
  '| Directory LUT | Proposed lookup from directory identity/path to derived directory metadata or candidates. | `atlas_directories` is sche
  '| OpenSpec ledger vs. workboard | `tasks.md` records task claims and evidence; the generated workboard summarizes them for navigation. | 
  '',
  'Directory audit owners and evidence: `scripts/atlas/audit-ignored-directories.mjs`, `scripts/atlas/audit-hidden-directory-kanban.mjs`, `o
  '',
~~~

grade:  <!-- 2 2b7b217a36bd -->

**B** `scripts/atlas/lib/agentic-repair-evidence-readiness-v1.mjs:1-60`

~~~
 *
 * Read-only helper for scripts/atlas/run-agentic-error-fixing-v1.mjs.
 * Not a new retrieval, AST, LSP, model, or mutation owner.
 * Accepts a manifest of already-produced receipts, never fabricates them.
 *
 * TODO(P0): bind frozen DIR-INDEX-01/02 source membership and exact byte-spans.
 * TODO(P0): bind existing ast-grep + Tree-sitter/CST + ts-morph/LSP symbol owners.
 * TODO(P0): bind CandidateOrdinalMapV1 and same-revision ContextManifestV1.
 * TODO(P0): bind LangExtract / 8095 exact byte-grounded extraction + task/evidence receipts.
 * TODO(P1): inventory actual safetensors/XGBoost/MLP/cross-encoder checkpoint manifests.
 * TODO(P1): add actual query-first recall evaluation (not supplied-set reranking).
 * TODO(P1): compare EmbeddingGemma native MRL vs learned latent as distinct families.
~~~

grade:  <!-- 2 302ea002ef2b -->

**C** `scripts/atlas/document-governance-use-need-overlay-v1.mjs:51-110`

~~~

// Pipeline stages, in pipeline order. Capability IDs point at existing owners
// in docs/architecture/runtime-ownership-registry.json. The fourth field marks
// a genuine owner gap even where a neighboring capability is registered; it
// does not describe runtime or data readiness.
const STAGES = [
  ['eg2_chunking_embedding', ['source_chunk_preparation', 'eg2_embedding_execution', 'eg2_semantic_768'], /embeddinggemma|\beg2\b|semantic_7
  ['ast_grep_extraction', ['ast_structural_extraction', 'structural_extraction', 'symbol_identity'], /ast-grep|ast_grep|tree-sitter|treesitt
  ['keyword_lexical_search', ['lexical_exact'], /\bbm25\b|tsvector|pg_search|paradedb|\bfts\b|pg_trgm|ripgrep|lexical/gi],
  ['semantic_index_search', ['eg2_semantic_768', 'semantic_retrieval'], /pgvector|\bhnsw\b|qdrant|turbovec|\bann\b|dense search|vector searc
  ['kmeans_som_clustering', ['kmeans_som_clustering'], /k-?means|\bsom\b|self-organizing|cluster(ing)?\b|centroid|cuvs/gi],
  ['graph_analysis_passes', ['graph_analysis', 'ontology_resolution'], /pagerank|cheirank|neo4j|networkx|cugraph|louvain|graphsage|hypergrap
~~~

grade:  <!-- 2 63e0fab586ec -->

**D** `sveltekit-frontend/src/lib/server/atlas/semantic-signal-routing.ts:351-410`

~~~
// CTX-PREAGENT-01 first slice: which server-side stages run BEFORE the model's first step. Pure and deterministic; no I/O, no model call.
// Only stages with an existing owner are listed; OKF/CENTROID/BITFROST_PREWARM are deferred until their callers are wired.
export type PreAgentStageV1 =
  | 'QUERY_ANALYSIS'
  | 'CACHE_LOOKUP'
  | 'LEXICAL'
  | 'AST'
  | 'AST_STRUCTURAL_REFINE'
  | 'MEMORY_PRIOR'
  | 'SEMANTIC_ROUTE'
  | 'GRAPH_EXPANSION'
  | 'ACE_PACKET_ASSEMBLY'
~~~

grade:  <!-- 2 8d52afc9ab31 -->

**E** `scripts/atlas/build-master-toc.mjs:351-410`

~~~
  '>   - Querying or indexing with `embeddinggemma2` destroys pgvector/Qdrant cosine retrieval across the existing corpus.',
  '>   - `embeddinggemma2` is strictly forbidden unless an atomic database-wide re-embedding migration is executed.',
  '',
  '## Code Capability Knowledge and Agentic DAG Retrieval',
  '',
  '- [Code-symbol semantic retrieval](architecture/code-symbol-semantic-retrieval-v1.md) — typed, source-grounded symbol evidence and existi
  '- [Repo-local capability-card contract](.okf/indexes/code-capability-knowledge-v1.yaml) — design-only `spec.card_kind` projections; canon
  '- [CODE-KNOW-01..18](../openspec/changes/parent-atlas-compiler-semantic-graph-resolution/tasks.md) — open schema, evidence, transport, an
  '',
  '## NLP Grounding, Classification, and Retrieval Context',
  '',
  '> Navigation across existing owners; this is not a new registry or an admission claim. Domain/class labels, topics, extracted entities/co
~~~

grade:  <!-- 2 8dfb479a5fb8 -->

**F** `scripts/atlas/audit-parent-atlas-concept-fabric-v1.mjs:1-60`

~~~
    'ContextManifest', 'prefill', 'ace-packet-cache.ts',
  ],
  cacheAndResidency: [
    'valkey-client.ts', 'semantic-valkey.ts', 'bitfrost', 'ace-context-pack-cache.ts',
    'centroid', 'warm-startup',
  ],
  dagAndSynthesis: [
    'mastra-workflow-compiler.ts', 'parameterArtifact', 'parameter-artifact',
    'llama-server-provider.ts', 'analysis_pass_results', 'langextract-tool.ts',
  ],
  languageResolution: [
    'lsp', 'ts-morph', 'tree-sitter', 'ast-grep', 'language-provider',
~~~

grade:  <!-- 2 a933a2fed1e4 -->

**G** `sveltekit-frontend/tests/e2e/repo-directory-summary-ace.e2e.spec.ts:201-260`

~~~
      packet: firstPacket,
      cacheIdentity: {
        cacheKind: 'ACE_PACKET',
        artifactKind: 'ace_packet_v3',
        workspaceRevision,
        sourceRevision: firstPacket.identity.source_revision,
        packetRevision: firstPacket.identity.packet_revision,
        representationId: firstPacket.identity.representation_id,
        representationRevision: 'embedding-revision:missing-from-fixture',
        candidateSnapshotRevision: ordinalMap.candidateSnapshotRevision,
        ordinalMapChecksum: ordinalMap.ordinalMapChecksum,
        graphRevision,
~~~

grade:  <!-- 2 e15b5cac47b6 -->

**H** `scripts/atlas/build-master-toc-v2.mjs:351-410`

~~~
  '| Term | Meaning | Owner / safe interpretation |',
  '| --- | --- | --- |',
  '| Physical directory count | Directories present on disk, including untracked and ignored trees, under the stated root and traversal poli
  '| Tracked directory count | Unique parent-path prefixes derived from `git ls-files` at a stated revision. | Counts versioned paths only; 
  '| Ignored directory | A path excluded by Git ignore rules; verify an exact path with `git check-ignore -v`. | Ignore status does not mean
  '| Directory inventory | A bounded census of paths, file counts, bytes, extensions, tracked/ignored state, and declared exclusions. | `scr
  '| Directory role map / card | Derived labeling such as `source`, `tests`, `migrations`, `generated_reports`, `build_cache`, or `binary_ar
  '| Directory relevance | Evidence-weighted assessment using tracked source, imports/callers, tests, runtime/deployment references, ownersh
  '| Dev / test / production classification | Role inferred from explicit package scripts, service manifests, runtime callers, deployment co
  '| Generated graph / ignored JSON | A derived snapshot or cache with a producer, input revision, digest, freshness, and known consumers. |
  '| Directory LUT | Proposed lookup from directory identity/path to derived directory metadata or candidates. | `atlas_directories` is sche
  '| OpenSpec ledger vs. workboard | `tasks.md` records task claims and evidence; the generated workboard summarizes them for navigation. | 
~~~

grade:  <!-- 2 e342d0fef338 -->

**I** `scripts/atlas/lib/openspec-program-plan-v1.mjs:1-60`

~~~
export const PROGRAM_DOMAINS = [
  ['CONTROL_PLANE', 'Control plane and ownership', 'M0', 'CONTROL_PLANE', 'CROSS_CORPUS_CONTROL', /workboard|openspec|manual-migration|branc
  ['SOURCE_AUTHORITY', 'Source authority and lineage', 'M0', 'LINEAGE', 'CODEBASE_PACKET', /retrieval-lineage|gate2-chunk-lineage|graphify-r
  ['PACKET_INGESTION', 'Packet identity and canonical ingestion', 'M0', 'AUTHORITY', 'CODEBASE_PACKET', /code-ingestion|canonical-directory|
  ['COMPILER_SYMBOLS', 'Compiler, AST, and symbol identity', 'M0', 'AUTHORITY', 'CODEBASE_PACKET', /compiler-semantic-graph|graph-validation
  ['CODE_RETRIEVAL', 'Codebase retrieval', 'M1', 'CODE_RETRIEVAL', 'CODEBASE_PACKET', /retrieval-executor-compatibility|retrieval-logic-conv
  ['EXTERNAL_DOCS', 'External-document corpus', 'M1', 'DOC_RETRIEVAL', 'EXTERNAL_DOCUMENT', /deep-research-ingestion|document-governance|ver
  ['ONTOLOGY_OKF', 'Ontology and OKF knowledge layers', 'M1', 'CODE_RETRIEVAL', 'CROSS_CORPUS_CONTROL', /okf-knowledge|ontology|grounded-kno
  ['GRAPH_RETRIEVAL', 'Graph analysis and retrieval', 'M1', 'CODE_RETRIEVAL', 'CODEBASE_PACKET', /graph-analysis|graph-retrieval|graph-runti
  ['PROJECTION_EXECUTORS', 'Graph and vector projections', 'M4', 'PROJECTION', 'CODEBASE_PACKET', /qdrant-structural|gpu-graph-vector|topolo
  ['FEATURE_CONTEXT', 'Candidate features and context evidence', 'M2', 'FEATURE_CONTEXT', 'CODEBASE_PACKET', /candidate-feature|atlas-featur
  ['RANKING_RECOMMENDATION', 'Ranking and recommendations', 'M5', 'LEARNING', 'CODEBASE_PACKET', /best-fit-score|compute-rank-cache|xgboost-
~~~

grade:  <!-- 2 e737ea14e4e0 -->

**J** `scripts/atlas/audit-parent-atlas-concept-fabric-v1.mjs:101-160`

~~~
      observations: '8095 Tree-sitter, AST-grep, bounded NLP/LangExtract adapters',
      denseRepresentation: 'EmbeddingGemma semantic_768',
      retrievalExecution: 'Go Retrieval/SearchRuntime with Postgres/Qdrant/GPU projections',
      graphProjection: 'Neo4j persistence plus NetworkX JSON interchange/CPU oracle',
      contextAssembly: 'ACE ContextManifest and token-aware packers',
      residency: 'BitFrost/Valkey revision- and checksum-addressed cache',
    synthesis: 'llama-server :8090, observed model selected by runtime policy',
    },
    existingPipelineOwners: {
      externalDocsAcquisition: 'scripts/docs-atlas/crawl-okf-dev-docs.mts (Firecrawl -> BeautifulSoup/fetch fallback; Zod-validated records)
      docsCodeExtraction: 'scripts/docs-atlas/index-okf-dev-corpus.mjs (ts-morph + ast-grep; rebuildable symbol artifact)',
      directoryGraphStream: 'scripts/atlas/daily-graphify-directory-stream.mjs (manifest-bound graph stream; read-only receipt mode)',
~~~

grade:  <!-- 2 f38d9bec6e11 -->

## 3. atlas-feature-intelligence (train)

> **FI-TITLE-ADDRESS-01** Reconcile `title_id` semantics before designing a compact domain/title LUT. Existing terminology is ambiguous: the title generator calls its value an identity, while the binary-registry plan uses it as a semantic grouping key. Neither makes it canonical packet identity; `packet_key` remains distinct. Preserve existing consumers; audit the live schema, writers, and joins first. Any new taxonomy-derived compact value must have a distinct, revisioned address name and LUT/checksum, and must resolve to canonical packet identity rather than replacing `packet_key` or `sourceRevision`. No packed-ID registry or cache is admitted by this task.

**A** `sveltekit-frontend/src/lib/server/db/packet-topology-envelope.ts:1-60`

~~~
export const PacketTopologyEnvelopeSchema = z.object({
  // canonical identity (immutable)
  packet_id: z.string().uuid('Postgres row UUID (internal only)'),
  packet_ulid: z.string().optional().describe('Sortable event ID for replay ordering'),
  packet_key: z.string()
    .regex(/^sha256:[a-f0-9]{64}$|^[a-f0-9]{64}$/)
    .describe('Cross-system join key for cache, mirrors, and RPC'),

  // semantic grouping (derived from summary, immutable after first set)
  title_id: z.string().min(1).describe('Semantic grouping key from summary meaning'),
  feature_id: z.string().min(1).describe('Feature layer identifier (immutable)'),
  source_ref: z.string().min(1).describe('File path or source reference (immutable)'),
~~~

grade:  <!-- 3 2ba0899adf7a -->

**B** `sveltekit-frontend/src/lib/server/retrieval/identity-resolution.ts:51-110`

~~~
/**
 * RF-IDENTITY-SEMANTICS-02 (contract correction, additive on top of the `status` broadening
 * above). This adds the two pieces that broadening `ResolvedIdentity.status` alone doesn't cover:
 *
 * 1. `canonical_chunk_id` as its own CANONICAL tier -- consumed only when the caller supplies it
 *    from proven packet<->chunk ProjectionRegistryV1/lineage hydration (e.g. a
 *    `PacketChunkMembershipV1` row read live from Postgres). This resolver NEVER reconstructs one
 *    from a hash, source path, AST range, Qdrant point ID, or file grouping -- if the caller
 *    doesn't have a hydrated value, it must leave the field absent rather than guess.
 * 2. Hash-domain qualification for `content_hash`: a bare content hash is evidence, not proven
 *    identity, unless the caller also supplies a `HashContractV1` (hashAlgorithm + hashDomain +
 *    producerRevision) proving this hash domain is known and safe for exact-projection dedup.
~~~

grade:  <!-- 3 606d4dc73cac -->

**C** `sveltekit-frontend/src/lib/server/atlas/identity/packet-key-builder.ts:1-60`

~~~
 * question has an explicit answer. Until then, downstream consumers should
 * resolve packet_key via `packet-identity-resolver.ts::resolveCanonicalPacketKey()`
 * rather than assuming either scheme.
 */

import { createHash } from 'crypto';

/**
 * Compute packet_key from canonical lineage chain.
 *
 * Derivation:
 *   source_ref (file path) + tree_node_id (structural AST identity) + title_id (semantic grouping)
~~~

grade:  <!-- 3 69add5511178 -->

**D** `scripts/atlas/audit-registry-writer-ownership-v2.mjs:101-160`

~~~
    mode: 'READ_ONLY',
    writesPerformed: false,
    safeToBackfill: false,
    acceptance: {
      liveParityRequired: true,
      exactlyOneCanonicalWriterOrIntentionalNonOverlappingOwners: false,
      activeWritersPreserveCanonicalIdentity: false,
      activeWritersRevisionQualified: false,
      noSilentIdentitySynthesis: false,
    },
    liveParity: census,
    canonicalInvariant: 'atlas_packets.packet_key == atlas_packet_registry.packet_key; registry is an admitted projection/index, not an iden
~~~

grade:  <!-- 3 929dd80e2bc7 -->

**E** `scripts/atlas/audit-packet-write-revision-contract-v1.mjs:51-110`

~~~
    missingLive: columns.filter((column) => !colNames.has(column)),
  });
  const columnClassification = {
    HARD_CANONICAL: classifyColumns(['packet_key', 'source_ref', 'source_revision', 'workspace_revision']),
    STRUCTURAL_IDENTITY: classifyColumns(['tree_node_id', 'symbol_version_id']),
    DERIVED_CLASSIFICATION: classifyColumns(['feature_id', 'feature_label', 'title_id', 'domain_class']),
  };

  const sourceRevisionSchemaFinding = sourceRevisionExists
    ? {
        title: 'source_revision EXISTS in the live atlas_packets table, but caller adoption is incomplete',
        detail: 'A direct information_schema.columns query confirms source_revision exists live alongside workspace_revision, representation
~~~

grade:  <!-- 3 a325a5ff5874 -->

**F** `scripts/atlas/audit-packet-write-revision-contract-v1.mjs:101-160`

~~~
      ...census.rows[0],
      interpretation: 'distinct_workspace_revisions=1 across 61,718 rows means every row shares the identical workspace_revision value (the 
    },
    packetKeyIdentitySemantics: sourceRevisionExists ? 'UNPROVEN' : 'LOGICAL_STABLE_ACROSS_REVISIONS_BY_NECESSITY',
    packetKeyIdentitySemanticsReasoning: sourceRevisionExists
      ? 'source_revision exists live, so the schema prerequisite for revision-qualified packet evidence is present. The packet_key uniquenes
      : 'With no source_revision column and a live UNIQUE(packet_key) constraint, the schema currently permits at most ONE row per packet_ke
    columnClassification,
    nextFindings: [
      'toolIdentityRecover accepts source_ref/feature_id as required input but never uses them -- resolve whether this is a bug (should comp
      sourceRevisionExists
        ? 'source_revision exists live; prove that the canonical writer supplies it from exact admitted source evidence and that all current
~~~

grade:  <!-- 3 a93fee3ceae9 -->

**G** `sveltekit-frontend/src/lib/server/ace/title-id-generator.ts:1-60`

~~~
 * Generates stable semantic titles for canonical packets.
 * title_id is stable per packet_key + generator version.
 * Summary mutations do NOT change title_id.
 * Rerank scores do NOT change title_id.
 *
 * Evidence priority (in order):
 *   1. Existing feature_label (highest priority)
 *   2. Symbol name (function/class/type name)
 *   3. Exported identifier
 *   4. Domain + symbol kind (e.g., "auth handler", "cache layer")
 *   5. Summary keywords (skip generic first words)
 *   6. Source filename fallback
~~~

grade:  <!-- 3 bdc05cce6034 -->

**H** `sveltekit-frontend/drizzle/0104_packet_lineage_ulid_title.sql:1-44`

~~~
-- Purpose: Preserve canonical packet UUID identity while adding sortable lineage and title grouping fields.
-- Notes:
--   - packet_id remains the canonical UUID primary key.
--   - packet_ulid is optional and sortable, useful for workflow/order lookups.
--   - title_id is a semantic grouping key derived from summaries, not a primary key.
--   - canonical_source_ref is the normalized lineage anchor for joins and audit paths.
--
-- This migration is additive and idempotent. It does not rewrite existing data.

BEGIN;

ALTER TABLE public.atlas_packets
~~~

grade:  <!-- 3 d3cbd8c15e55 -->

**I** `sveltekit-frontend/src/lib/server/acp/packet-assembler.ts:151-210`

~~~
): Partial<PacketMetadata> | null {
  const summary = response.summary ?? null;
  const domain_class = response.domain_class ?? response.domainClass ?? null;
  const semantic_tags = response.semantic_tags ?? response.semanticTags ?? [];

  if (!summary && !domain_class && semantic_tags.length === 0) {
    return null; // No semantics extracted
  }

  // Always regenerate title_id through the canonical generator — never forward gRPC passthrough values.
  // This ensures every packet written via ACP uses the same derivation as the promotion enrichment path.
  const title_id = generateTitleIdentity(packetKey, { featureLabel: _featureLabel }).titleId;
~~~

grade:  <!-- 3 e5c7b86fb1c4 -->

**J** `scripts/atlas/audit-observation-feature-row-contract.mjs:51-86`

~~~
      primaryKey: 'candidate_id + workspace_revision',
      includes: ['candidate_id', 'row_ordinal', 'row_identity_checksum', 'registry_revision', 'feature_row_checksum', 'semantic_768'],
      semanticVector: true,
      matchesDrizzleSchema: hasAll(drizzle, ["text('candidate_id')", "text('row_ordinal')", "vector('semantic_768'"] ),
      matchesRepository: hasAll(repository, ['candidate_id', 'row_ordinal', 'semantic_768']),
      conflict: 'same table name, incompatible primary key and column contract',
    },
  },
  consumers: {
    drizzleSchema: files.drizzle,
    sveltekitMaterializer: files.materializer,
    parentAtlasRepository: files.repository,
~~~

grade:  <!-- 3 e8f2156bce53 -->

## 4. case-investigation-layer (train)

> 1.4 Rename `_DRAFT` files once no further change is expected, and update the registry entries to match. Not renamed yet, deliberately, so registry and file names stay aligned.

**A** `sveltekit-frontend/src/lib/server/atlas/contracts/routing-registry-v1.ts:1-60`

~~~
 * Rules (frozen):
 *   - A code is a ROUTING KEY ONLY. The canonical meaning is the name in the owning vocabulary; a code never becomes
 *     identity, never replaces `packet_key`/`source_ref`, and is never persisted without its vocabularyId + revision.
 *   - Codes are scoped PER VOCABULARY. `search_contract.lane` code 2 and `cognitive_router.lane` code 2 are unrelated;
 *     there is deliberately no cross-vocabulary mapping here (that is a separate, reviewed decision).
 *   - Code 0 is reserved (UNSPECIFIED) and is never a valid route. Valid codes are integers 1..255 (uint8-safe).
 *   - APPEND-ONLY: a code is never reused or renumbered. A removed or renamed source member keeps its code with
 *     `deprecated: true`; a new source member gets the next unused code. The drift-guard spec enforces both directions
 *     against the real source enums, so any source change fails loudly instead of silently shifting routing.
 * Pure data and lookups: reads nothing, writes nothing, owns no identity.
 */
export const ROUTING_REGISTRY_SCHEMA_V1 = 'atlas.routing-registry.v1' as const;
~~~

grade:  <!-- 4 075eec29358c -->

**B** `scripts/atlas/audit-mcp-compatibility-callers-v1.mjs:1-60`

~~~
/**
 * Read-only census of MCP compatibility callers.
 *
 * Reuses the existing revisioned registry manifest and identifies source
 * references that may depend on canonical names, legacy aliases, or private
 * dispatch paths before any registration change is considered.
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
~~~

grade:  <!-- 4 0977b90fefa0 -->

**C** `scripts/atlas/census-trace-tool-counts-v1.mjs:1-60`

~~~
  const TRACE_STATIC_DECLARATIONS = new Set(registerToolNameMatches.map((m) => m[1]));
  if (TRACE_STATIC_DECLARATIONS.size !== traceFile.counts.uniqueRegisterToolNames) {
    throw new Error(`TRACE_CENSUS_NAME_EXTRACTION_COUNT_MISMATCH:${TRACE_STATIC_DECLARATIONS.size}:${traceFile.counts.uniqueRegisterToolName
  }
  // registerTool()-based servers: listing and dispatch are the same call, so
  // TRACE_HANDLER_IMPLEMENTATIONS trivially equals TRACE_STATIC_DECLARATIONS by construction --
  // stated explicitly here rather than invented as a separate measurement, per this script's
  // own upstream note ("LISTED_WITHOUT_HANDLER / HANDLER_WITHOUT_LISTING cannot occur for these
  // entries by construction").
  const TRACE_HANDLER_IMPLEMENTATIONS = TRACE_STATIC_DECLARATIONS;

  const manifestLayerEntries = Object.values(registryIndex.by_layer ?? {}).flat();
~~~

grade:  <!-- 4 2e174ba37bd5 -->

**D** `scripts/tests/test-agent-investigate.mjs:51-110`

~~~
			'drizzle/0002_flaky_midnight.sql',
			'ALTER TABLE RENAME',
			'schema-postgres.ts',
			'70+ tables',
			'additive-only'
		]
	},
	ml: {
		name: 'Training Dataset Inventory',
		query: 'How many training datasets exist, what is our multimodal status, and what infrastructure is missing?',
		expectedTools: ['find_files', 'analyze_file', 'web_search'],
		expectedFindings: [
~~~

grade:  <!-- 4 345233064ce3 -->

**E** `scripts/atlas/audit-source-ref-convergence.mjs:201-260`

~~~
} else {
  console.warn('[5/5] DATABASE_URL not set, skipping Atlas check');
  results.forEach(f => finalResults.push({ ...f, atlasHit: null }));
}
console.log(`[5/5] Atlas: ${atlasHits} hits / ${atlasMisses} misses (Atlas packets use task refs not file refs — low hit rate is expected)`)

// ── Report ────────────────────────────────────────────────────────────────────

const neo4jHashed = sample.filter(f => f.neo4jHash).length;
const neo4jCanonicalMatch = sample.filter(f => f.neo4jCanonical === f.canonical).length;

// Files that miss Qdrant but have karpathy (should be re-indexed)
~~~

grade:  <!-- 4 3d9e1c1a7dc5 -->

**F** `sveltekit-frontend/scripts/tests/fix-phantom-icons.mjs:1-60`

~~~
/**
 * Batch-rename phantom Lucide icon names across the codebase.
 * These icons were renamed in @iconify-json/lucide v1.2.93.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const srcDir = path.resolve(__dirname, '../src');

// Old name → New name mapping
~~~

grade:  <!-- 4 3f33e9ee8f78 -->

**G** `scripts/atlas/feature-organization-planner.mjs:251-300`

~~~
  md += `## Next Steps (operator approval required)
1. Review this proposal end-to-end
2. For each \`high\`-confidence group: approve the consolidation
3. For each \`medium\`/\`low\`-confidence group: review individual files, refine table/path signals, re-run
4. Once approved per-group, generate the actual \`git mv\` patch (not yet implemented — separate script)
5. Update all import paths after moves
6. Re-run \`graphify:full\` to verify topology is unchanged

## Constraints
- **No moves without operator approval** — this is a plan, not an action
- Each move requires updating imports across consumer files (use AST-aware rewriter)
- SvelteKit route files (\`+page.svelte\`, \`+server.ts\`, \`+layout.svelte\`) must stay in \`src/routes/\` — feature consolidation applies 
~~~

grade:  <!-- 4 bfd2b3a31dd4 -->

**H** `scripts/atlas/audit-mcp-compatibility-callers-v1.mjs:51-110`

~~~
      const match = classifyLine(line, toolNames);
      if (match) references.push({ file: relative(file), line: index + 1, ...match });
    });
  }
  const byRole = Object.fromEntries([...new Set(references.map((item) => item.role))].sort().map((role) => [role, references.filter((item) =
  const byCompatibility = Object.fromEntries([...new Set(references.map((item) => item.compatibility))].sort().map((kind) => [kind, referenc
  const body = {
    schema: 'atlas.mcp-compatibility-callers.v1',
    registryPath: relative(REGISTRY),
    registryRevision,
    scannedRoots: ROOTS.map(relative),
    scannedFileCount: files.length,
~~~

grade:  <!-- 4 c7090931eafd -->

**I** `scripts/atlas/audit-stale-migration-provenance-v1.mjs:51-110`

~~~
    ['INSERT', /\bINSERT\s+INTO\b/gi],
    ['UPDATE', /\bUPDATE\b/gi],
    ['DELETE', /\bDELETE\s+FROM\b/gi],
    ['COMMENT', /\bCOMMENT\s+ON\b/gi],
    ['GRANT', /\bGRANT\b/gi],
    ['DO_BLOCK', /\bDO\s+\$\$/gi],
  ];
  return Object.fromEntries(patterns.map(([name, regex]) => [name, [...executableSql.matchAll(regex)].length]));
};

const rows = input.rows.map((observed) => {
  const sourceRef = `sveltekit-frontend/drizzle/${observed.file}`;
~~~

grade:  <!-- 4 f3f886a4878d -->

**J** `sveltekit-frontend/scripts/opencode/temporal-task-registry.mjs:201-260`

~~~
      title: 'task_semantic_packets manual SQL mirror drift',
      description: 'Manual SQL mirror drift should stay in sync with the live Postgres contract mirror.',
      severity: 'MEDIUM',
      evidence_refs: [EVIDENCE_FILES.postgresMirrors],
      feature_id: 'postgres-contract',
      stable_key: 'postgres-contract:task_semantic_packets_manual_sql_mirror_drift',
    },
    {
      source: 'report:feature-registry-overlay',
      finding_kind: 'audit',
      title: 'Feature Registry reconciliation',
      description: 'Root overlay and app registry are not semantically aligned and need an explicit reconcile lane.',
~~~

grade:  <!-- 4 fb57c359ed3b -->

## 5. courtroom-upload-story-pipeline (train)

> STORAGE-01f Migrate the 10 readers of `SEAWEED_S3_BUCKET`, including `scripts/atlas/lib/seaweed-artifact-store.mjs`, before retiring the shared variable.

**A** `sveltekit-frontend/src/routes/api/storage/upload/+server.ts:1-60`

~~~
/**
 * src/routes/api/storage/upload/+server.ts
 *
 * Dedicated SeaweedFS S3 multi-bucket streaming upload route.
 * Routes files to purpose-specific buckets with strict contract assertions:
 *   - legal-evidence (original evidence)
 *   - atlas-artifacts (derived artifacts, backups, scene binaries)
 *   - legal-corpus (primary legal corpus)
 *   - federal-law (statutes, CFR, SCOTUS, Circuit cases)
 *   - state-law (state statutes, appellate/supreme records)
 *   - local-law (municipal ordinances, county codes)
 *
~~~

grade:  <!-- 5 1427285f6167 -->

**B** `sveltekit-frontend/src/lib/server/storage/storage-buckets.spec.ts:1-60`

~~~
	EVIDENCE_BUCKET,
	FEDERAL_LAW_BUCKET,
	LEGAL_CORPUS_BUCKET,
	LOCAL_LAW_BUCKET,
	PARENT_ATLAS_CORPUS_BUCKET,
	resolveStorageBuckets,
	STATE_LAW_BUCKET
} from './storage-buckets.js';

describe('resolveStorageBuckets', () => {
	it('defaults buckets to their dedicated purpose names', () => {
		const b = resolveStorageBuckets({ SEAWEED_S3_BUCKET: 'custom-general' });
~~~

grade:  <!-- 5 3254574a6810 -->

**C** `sveltekit-frontend/src/lib/server/storage/storage-buckets.ts:1-60`

~~~
/**
 * Purpose-specific SeaweedFS bucket resolution.
 *
 * - evidence: original legal uploads. Read by the document processor, which accepts only legal-evidence.
 * - parentAtlasCorpus: public coding/workstation source captures; never private legal evidence.
 * - artifacts: derived assets (Atlas backups, XGBoost artifacts, scene binaries).
 * - legalCorpus: primary general legal corpus repository.
 * - federalLaw: federal statutory, regulatory, and supreme court case law.
 * - stateLaw: state-level statutes, codes, and appellate/supreme court records.
 * - localLaw: municipal ordinances, county codes, and local jurisdiction rules.
 *
 * The shared SEAWEED_S3_BUCKET variable is no longer the evidence default. Its other readers
~~~

grade:  <!-- 5 345c26e78155 -->

**D** `scripts/atlas/lib/seaweed-artifact-store.mjs:1-60`

~~~
 * config to standalone scripts, this file's config loading (not its S3 calls)
 * is what should be replaced.
 *
 * Built 2026-09-09 after docs/reports/xgboost-features.csv (101,708 rows) was
 * destroyed by an --apply re-run with no backup and no way to recover it —
 * see openspec/changes/parent-atlas-best-fit-score-fabric/tasks.md for the
 * incident record. Bucket: atlas-artifacts (created live via the filer this
 * same session; distinct from "legal-evidence" case-evidence storage and the
 * pre-existing, unwired "atlas-web-sources" bucket).
 *
 * Usage (as a library):
 *   import { backupArtifact, restoreArtifact } from './lib/seaweed-artifact-store.mjs';
~~~

grade:  <!-- 5 403973a439bc -->

**E** `sveltekit-frontend/src/lib/server/services/knowledge-search/MinioKnowledgeStore.ts:1-60`

~~~
  accessKey: ENV.SEAWEED_ACCESS_KEY ?? ENV.MINIO_ACCESS_KEY,
  secretKey: ENV.SEAWEED_SECRET_KEY ?? ENV.MINIO_SECRET_KEY,
  bucket: process.env?.SEAWEED_S3_BUCKET ?? process.env?.MINIO_BUCKET ?? 'knowledge-docs',
  region: process.env?.SEAWEED_S3_REGION ?? process.env?.MINIO_REGION ?? 'us-east-1'
};

// Maximum content size before chunking (100KB)
const MAX_CHUNK_SIZE = 100 * 1024;

/**
 * Legacy MinIO-compatible Knowledge Store
 * Handles full document content storage in SeaweedFS through the S3-compatible interface
~~~

grade:  <!-- 5 43d9e9786d40 -->

**F** `sveltekit-frontend/src/lib/server/storage/storage-buckets.spec.ts:51-110`

~~~
	});

	it('rejects duplicate buckets across purposes', () => {
		expect(() =>
			resolveStorageBuckets({
				SEAWEED_EVIDENCE_BUCKET: 'shared-bucket',
				SEAWEED_LEGAL_CORPUS_BUCKET: 'shared-bucket'
			})
		).toThrow(/STORAGE_BUCKET_COLLISION/);
	});

	it('rejects sharing Parent Atlas captures with public-law or private evidence buckets', () => {
~~~

grade:  <!-- 5 8c30307f0d80 -->

**G** `sveltekit-frontend/src/lib/server/minio-client.ts:51-110`

~~~
    return true;
  } catch (err) {
    console.warn(`[object-storage] deleteFile failed: ${bucketName}/${objectName}`, err);
    return false;
  }
}

const BUCKET = ENV.MINIO_EVIDENCE_BUCKET;
const AI_CHAT_IMAGES_BUCKET = process.env.SEAWEED_S3_BUCKET ?? process.env.MINIO_AI_CHAT_IMAGES_BUCKET ?? 'ai-chat-images';

/**
 * Upload evidence file from FormData for AI chat
~~~

grade:  <!-- 5 a9e3add7b9b8 -->

**H** `packages/parent-atlas/test/external-doc-cold-runtime.test.mjs:51-110`

~~~
    ttl_seconds: 600,
    queued_at_epoch_ms: 10,
  });
}

test('upload is content addressed and hydration verifies exact bytes', async () => {
  const store = new MemoryStore();
  const bytes = new TextEncoder().encode('# Qdrant\n\nBM25 uses IDF.');
  const artifact = await uploadContentAddressedExternalArtifact({
    store,
    endpointId: 'seaweed-local',
    bucket: 'atlas-docs',
~~~

grade:  <!-- 5 b540dcfa4b00 -->

**I** `scripts/atlas/lib/seaweed-artifact-store.mjs:101-133`

~~~
  const [cmd, a1, a2] = process.argv.slice(2);
  if (cmd === 'backup') {
    const result = await backupArtifact(a1, a2);
    console.log(JSON.stringify(result, null, 2));
  } else if (cmd === 'restore') {
    const result = await restoreArtifact(a1, a2);
    console.log(JSON.stringify(result, null, 2));
  } else if (cmd === 'list') {
    const result = await listArtifacts(a1 ?? '');
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.error('Usage: seaweed-artifact-store.mjs <backup|restore|list> ...');
~~~

grade:  <!-- 5 c3d1c440e1d7 -->

**J** `sveltekit-frontend/src/lib/server/storage/seaweed.ts:1-60`

~~~
});

export const seaweedBucket = ENV.SEAWEED_S3_BUCKET;

function requireSeaweedBucket(bucket?: string): string {
  const resolved = bucket ?? seaweedBucket;
  if (!resolved) throw new Error("SEAWEED_S3_BUCKET is not configured");
  return resolved;
}

/**
 * Upload a file to SeaweedFS S3.
~~~

grade:  <!-- 5 e8dd70d6a0a7 -->

## 6. crime-scene-reconstruction (train)

> SCENE-01 Explicit case action: add **Set the scene** to the authorized evidence board. The user selects evidence for the scene; the action is accepted only after case ownership and evidence-to-case membership checks. Opening or uploading evidence alone does not start reconstruction. Evidence retains its original `caseId` and bytes.

**A** `sveltekit-frontend/src/routes/(app)/cases/[id]/board/board-page-server-auth.spec.ts:1-60`

~~~
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	getAuthorizedCase: vi.fn(),
	getFromMemoryCache: vi.fn(),
	setCache: vi.fn(),
	evidenceFindMany: vi.fn(),
	canvasFindFirst: vi.fn(),
	connectionsFindMany: vi.fn(),
	loadSceneSnapshot: vi.fn(),
	loadBoardDossierContext: vi.fn(),
}));
~~~

grade:  <!-- 6 0e679e57536f -->

**B** `sveltekit-frontend/src/routes/(app)/cases/[id]/crime-scene/+page.svelte:51-110`

~~~
		</p>
	</header>

	<nav class="case-actions" aria-label="Case scene actions">
		<a class="case-action primary" href={`/cases/${encodeURIComponent(data.caseId)}/evidence/upload`}>Upload evidence</a>
		<a class="case-action" href={`/cases/${encodeURIComponent(data.caseId)}/board`}>Open evidence board</a>
		<a class="case-action" href={`/cases/${encodeURIComponent(data.caseId)}/board?view=detective`}>Place and save evidence marker</a>
	</nav>

	{#key data.caseId}
		<CaseScenePlanBuilder caseId={data.caseId} caseSceneIntake={data.caseSceneIntake} evidenceItems={data.availableEvidence}
			setSceneRequest={data.setSceneRequest} setSceneRequestError={data.setSceneRequestError}
~~~

grade:  <!-- 6 2098ba2f3ac6 -->

**C** `sveltekit-frontend/src/lib/server/features/evidence/video/reconstruction-review-gate-v1.ts:51-110`

~~~
export function applyReconstructionReviewActionV1(
	review: ReconstructionReviewV1,
	rawAction: unknown,
	context: ReconstructionReviewContextV1,
): ReconstructionReviewV1 {
	const parsed = reconstructionReviewActionV1Schema.safeParse(rawAction);
	if (!parsed.success) throw new ReconstructionReviewErrorV1('INVALID_ACTION');
	const action = parsed.data;
	if (!Number.isSafeInteger(context.reviewerUserId) || context.reviewerUserId <= 0) throw new ReconstructionReviewErrorV1('REVIEWER_REQUIRED'
	if (context.reviewerAuthorizedForCase !== true) throw new ReconstructionReviewErrorV1('NOT_AUTHORIZED');
	if (action.manifestSha256 !== review.manifestSha256) throw new ReconstructionReviewErrorV1('WRONG_PROPOSAL');
	// Rejecting or revoking stays possible after the source changes; admitting does not.
~~~

grade:  <!-- 6 387e40a5cc5f -->

**D** `sveltekit-frontend/src/lib/server/reconstruction/crime-scene-schema.ts:251-310`

~~~
  case_id:     z.string().optional(),
  title:       z.string().min(1),
  duration_s:  z.number().min(1).max(60),
  aesthetic:   z.enum(AESTHETIC_PRESETS).default('ps1'),
  environment: EnvironmentSchema,
  actors:      z.array(ActorSchema).min(1),
  events:      z.array(SceneIntentEventSchema).min(1),
  evidence_links: z.array(EvidenceLinkSchema).default([]),
  annotations: z.array(AnnotationSchema).default([]),
  disclaimer:  z.string().default('Demonstrative reconstruction — not original footage'),
});
export type SceneIntent = z.infer<typeof SceneIntentSchema>;
~~~

grade:  <!-- 6 74428438a8a5 -->

**E** `sveltekit-frontend/src/lib/server/features/evidence/video/reconstruction-pipeline-v1.spec.ts:151-200`

~~~
		expect(() => verifyReconstructionSceneManifestV1({ ...manifest, caseId: evidenceId })).toThrow(/checksum/);
	});

	it('rejects records from another run or uncited frames', () => {
		const { plan, samples, tracks } = pipeline();
		expect(() => buildReconstructionSceneManifestV1({ caseId, analysisRevision: 'other', plan, samples, tracks })).toThrow(/another source/);
		expect(() => buildReconstructionSceneManifestV1({ caseId, analysisRevision, plan, samples: samples.slice(0, 1), tracks })).toThrow(/sample
	});
});

describe('VR-08 review gate', () => {
	const context = { reviewerUserId: 7, reviewerAuthorizedForCase: true, currentSourceRevision: rev, decidedAt: '2026-12-25T00:00:00.000Z' };
~~~

grade:  <!-- 6 be3c28b8a7fc -->

**F** `sveltekit-frontend/src/lib/server/features/evidence/video/reconstruction-review-gate-v1.ts:1-60`

~~~
/**
 * VR-08 investigator review gate. A proposal is admitted only by an explicit reviewer action bound
 * to the exact manifest hash and source revision. The client sends an action only; the server
 * supplies the reviewer, the time and the current source revision. State is replayed from history,
 * so a supplied "status" field is never trusted. Persistence is not implemented here.
 */
import { z } from 'zod';
import { reconstructionRevisionSchema } from './reconstruction-common-v1.js';
import { verifyReconstructionSceneManifestV1 } from './reconstruction-scene-manifest-v1.js';

export type ReconstructionReviewStatusV1 = 'PROPOSED' | 'IN_REVIEW' | 'ACCEPTED_FOR_SCENE_PROPOSAL' | 'REJECTED';

~~~

grade:  <!-- 6 ecfbbc6e50f2 -->

**G** `sveltekit-frontend/src/lib/server/reconstruction/resolve-scene-generation-plan-v1.spec.ts:1-60`

~~~
		expect(plan.events[0]?.clock.clockId).toBe(`evidence:${evidenceId}`);
	});

	it('rejects cross-case, stale scene, stale source, deleted and unselected evidence', () => {
		expect(() => resolveSceneGenerationPlanReferencesV1({ ...base, caseId: '66666666-6666-4666-8666-666666666666' })).toThrow('PLAN_CASE_SCOPE
		expect(() => resolveSceneGenerationPlanReferencesV1({ ...base, currentSceneRevision: 4 })).toThrow('SCENE_REVISION_STALE');
		expect(() => resolveSceneGenerationPlanReferencesV1({ ...base, evidenceRows: [{ ...base.evidenceRows[0], hash: `sha256:${'d'.repeat(64)}` 
		expect(() => resolveSceneGenerationPlanReferencesV1({ ...base, evidenceRows: [{ ...base.evidenceRows[0], deletedAt: '2026-01-01T00:00:00Z'
		expect(() => resolveSceneGenerationPlanReferencesV1({ ...base, evidenceRows: [] })).toThrow('SOURCE_MEMBERSHIP_MISMATCH');
	});

	it('requires the current canonical accepted observation decision and fails closed for unowned narrative review', () => {
~~~

grade:  <!-- 6 ed778a4745b1 -->

**H** `sveltekit-frontend/src/routes/(app)/cases/[id]/board/board-page-server-auth.spec.ts:51-110`

~~~
		const { load } = await import('./+page.server.js');
		const result = await load({ params: { id: CASE_ID }, locals: { user: { id: 2 } } } as never);

		expect(result).toMatchObject({ caseId: CASE_ID, initialState: null, evidence: [], connections: [], loadError: null, sceneSnapshot: null, d
		expect(mocks.getAuthorizedCase).toHaveBeenCalledWith(CASE_ID, 2);
		expect(mocks.getFromMemoryCache).not.toHaveBeenCalled();
		expect(mocks.evidenceFindMany).not.toHaveBeenCalled();
		expect(mocks.canvasFindFirst).not.toHaveBeenCalled();
		expect(mocks.loadBoardDossierContext).not.toHaveBeenCalled();
	});

	it('checks case membership before returning a user-scoped cache hit', async () => {
~~~

grade:  <!-- 6 ee7b6ef376b6 -->

**I** `sveltekit-frontend/src/routes/(app)/cases/[id]/board/+page.server.ts:101-158`

~~~
      loadError: 'Could not load this case’s evidence board. Try again in a moment.'
    };
  }
}

/**
 * Board load: the cached/core board data plus a fresh, authorized scene snapshot for the Noir view.
 * The snapshot is never cached, so a saved marker move is visible on the next load.
 */
export const load: PageServerLoad = async (event) => {
	const caseId = event.params.id;
	const numericUserId = Number(event.locals.user?.id);
~~~

grade:  <!-- 6 f9186f70a6e6 -->

**J** `sveltekit-frontend/tests/e2e/evidence-upload-scene-placement.spec.ts:1-60`

~~~
	await expect(page).toHaveURL(boardPath);
	await expect(page.locator('canvas.three-crime-canvas')).toHaveCount(0);

	await page.getByRole('button', { name: 'DETECTIVE', exact: true }).click();
	const placement = page.getByRole('region', { name: 'Place evidence marker' });
	await expect(page.locator('canvas.three-crime-canvas')).toBeVisible();
	await expect(placement.getByLabel('Exhibit')).toHaveValue(evidenceId!);
	await expect(placement.getByRole('button', { name: 'Save marker' })).toBeDisabled();
});

test('an accepted upload keeps its exhibit link and reaches explicit scene placement', async ({ page }, testInfo) => {
	const boardPath = `/cases/${caseId}/board`;
~~~

grade:  <!-- 6 fd7b95fa4ef1 -->

## 7. deep-audit-code-gates-aug22 (train)

> 1.1 Exclude `scripts/api-cleanup/` (whole directory, ~2,558 stale route-file backups), `llama-cpp-turboquant-gemma4/`, `tools/agentic-research/`, `scripts/phase104-backups/`, `granite-docling-258M/` from the indexer's file inventory (`npm run index:codebase:fast` / `graphify:daily`) so raw gate counts aren't inflated by vendor/backup noise. Confirm no other backup-shaped directories exist via `find . -iname '*backup*' -maxdepth 4 -type d`.

**A** `sveltekit-frontend/src/lib/server/ai/ollama-chat-callers.guard.spec.ts:1-60`

~~~
// caption-screenshots-gemma4.mjs moved to the vision-capable llama-server 2026-10-04. The list is now empty; keep the ratchet.
const KNOWN_OLLAMA_CHAT_CALLERS: string[] = [
];

function findCallers(): string[] {
	let files: string[] = [];
	try {
		files = execFileSync('rg', [
			'--files', '--hidden',
			'-g', '!**/node_modules/**', '-g', '!**/.svelte-kit/**',
			'-g', '!**/static/**', '-g', '!**/archive/**', '-g', '!**/api-cleanup/**',
			'-g', '!**/phase104-backups/**',
~~~

grade:  <!-- 7 5731517f3411 -->

**B** `scripts/atlas/build-ast-topology-dry-run.mjs:1-60`

~~~
#!/usr/bin/env node
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(process.cwd());
const OUT_DIR = path.join(ROOT, '.tmp');
const GLOB_PATHS = ['src', 'sveltekit-frontend', 'scripts'];
// Exclude noisy backup/archive/generated folders to avoid polluting unresolved imports
const EXCLUDE_PATTERNS = [
  'scripts/api-cleanup/reports',
  'sveltekit-frontend/scripts/phase104-backups',
~~~

grade:  <!-- 7 7168f8ca300e -->

**C** `scripts/atlas/audit-whole-codebase-index-scope.mjs:51-110`

~~~
  'crates',
  'mcp-server-mcp',
  'gsd_archives',
  'memory',
  'llama-cpp-turboquant-gemma4',
  'neschrom97',
  'target',
  '.vscode',
  'screenshots',
  'obsidian-vault',
  'docs_readme',
  'phase104-backups',
~~~

grade:  <!-- 7 7c6417e9dc6d -->

**D** `scripts/atlas/audit-graphify-ast-scope.mjs:1-60`

~~~
  return [key, rest.join('=') || 'true'];
}));
const input = path.resolve(ROOT, args.get('input') || '.tmp/atlas/graphify-file-index-v1/packets.jsonl');
const output = path.resolve(ROOT, args.get('out') || 'docs/reports/graphify-ast-scope-v1.json');
const sourceExtensions = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.mts', '.cts', '.svelte', '.py', '.go', '.rs', '.sql']);
const excludedSegments = new Set([
  '.git', 'node_modules', 'target', 'dist', 'build', 'coverage', 'logs',
  'archive', 'backups', '.tmp', '.python311', '.venv', '.venv_turbovec', 'site-packages',
  '.docker-build', '.svelte-error-fixes-backup', 'phase104-backups', 'scratch',
]);
const excludedPrefixes = new Set(
  String(args.get('exclude-prefixes') || '')
~~~

grade:  <!-- 7 7ccc2af2178b -->

**E** `sveltekit-frontend/scripts/index-codebase-fast.mjs:301-360`

~~~
  // file-count checkpoint, found via slow-file instrumentation — Python
  // virtualenvs (root-level .venv/.venv-cu130/.venv-gemma4, and nested ones
  // like tools/agentic-research/.venv/) vendor third-party npm packages under
  // site-packages (e.g. Patchright/Playwright's browser-recorder UI bundle).
  // One such minified 313KB JS asset
  // (site-packages/patchright/driver/package/lib/vite/recorder/assets/
  // codeMirrorModule-*.js) took 18+ SECONDS to run this script's ~20 regexes
  // against — not a hang, just genuinely catastrophic regex cost against a
  // single huge minified blob that was never meant to be scanned as source.
  '.venv', 'venv', '.venv-cu130', '.venv-gemma4', 'site-packages',
  // Generated report/snapshot/worktree dirs (docs/reports & >10 MiB JSON enforced via index-codebase-fast-contract-v1)
  'graphify', '.claude',
~~~

grade:  <!-- 7 9bdaf4f78401 -->

**F** `sveltekit-frontend/scripts/codebase-semantic-indexer.ts:101-160`

~~~
const DEFAULT_IGNORE_PATTERNS = [
  'node_modules', '.svelte-kit', 'build', 'dist', '.git',
  'deeds_labs', 'phase104-backups', 'scripts/tests/screenshots',
  '.cache', '.tmp', 'logs', 'coverage', '.qdrant',
  '.venv', '.venv-py313-backup',
  'granite-docling-258M',
  '__pycache__', '.pytest_cache',
  'static', // WASM/ONNX/model binaries — not source code
];
const IGNORE_PATTERNS = customExcludes.length > 0 ? customExcludes : DEFAULT_IGNORE_PATTERNS;

const MAX_FILE_SIZE = 500_000; // 500KB max per file (schema-postgres.ts is 216KB)
~~~

grade:  <!-- 7 b7d1465a66de -->

**G** `scripts/atlas/audit-qdrant-noise.mjs:1-60`

~~~
#!/usr/bin/env node
/**
 * audit-qdrant-noise.mjs
 *
 * Phase B of Parent Atlas cleanup: dry-run scan of Qdrant codebase_chunks_768
 * to identify "noise" points — chunks derived from build artifacts, vendored
 * dependencies, temp dirs, and generated output that have no value in the
 * codebase intelligence index.
 *
 * Noise patterns (path must match ANY of these to be classified noisy):
 *   .venv/              Python virtualenv
 *   node_modules/       Node.js dependencies
~~~

grade:  <!-- 7 d0cb7bd58bfb -->

**H** `scripts/atlas/discover-hidden-artifacts.mjs:1-60`

~~~
const VERBOSE = process.argv.includes('--verbose');

// ============================================================================
// ARTIFACT SCANNING
// ============================================================================

function inferDirectoryFromArtifactKey(key) {
  // Try to extract directory hints from artifact key/path
  // Examples:
  //   - "src_lib_server_ai" → "src/lib/server/ai"
  //   - "scripts_atlas" → "scripts/atlas"
  //   - "phase104_backups_src" → "phase104-backups/src"
~~~

grade:  <!-- 7 f107c8afe3b2 -->

**I** `sveltekit-frontend/scripts/codebase-semantic-indexer.ts:51-110`

~~~
// ─── File Extensions ─────────────────────────────────────────────────────────
const CODE_EXTENSIONS = new Set([
  '.ts', '.svelte', '.js', '.mjs', '.mts', '.json', '.css',
  '.go', '.py', '.sql', '.proto', '.wgsl', '.md', '.txt',
]);

const DEFAULT_IGNORE_PATTERNS = [
  'node_modules', '.svelte-kit', 'build', 'dist', '.git',
  'deeds_labs', 'phase104-backups', 'scripts/tests/screenshots',
  '.cache', '.tmp', 'logs', 'coverage', '.qdrant',
  '.venv', '.venv-py313-backup',
  'granite-docling-258M',
~~~

grade:  <!-- 7 f517dc64fa8e -->

**J** `scripts/atlas/preview-indexable-source-manifest-v1.mjs:1-60`

~~~
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const args = process.argv.slice(2);
const value = (name, fallback) => args.find((arg) => arg.startsWith(`${name}=`))?.slice(name.length + 1) ?? fallback;
const limit = Math.max(1, Number.parseInt(value('--limit', '128'), 10) || 128);
const outputDir = path.resolve(ROOT, value('--output-dir', '.tmp/atlas/indexable-source-manifest-v1'));
const outputPath = path.join(outputDir, 'manifest.jsonl');
const reportPath = path.join(ROOT, 'docs/reports/indexable-source-manifest-v1.json');
const maxBytes = 64 * 1024 * 1024;
const excluded = new Set(['.git', 'node_modules', '.svelte-kit', 'dist', 'build', '.next', '.vite', '.venv', '.venv-cu130', '.venv-gemma4', 
~~~

grade:  <!-- 7 f64f0bfe6a1c -->

## 8. e2e-error-intelligence-kanban (train)

> **SERVER-ID-02** (OPEN, operator) — Restart `dev:gpu` so the real manifest is written. The current

**A** `scripts/startup/phase-c-dual-summarization-startup.mjs:1-60`

~~~
 *
 * Phase C startup orchestrator: Summarize all 58K indexed packets using dual llama-server.
 *
 * Stages:
 * 1. Verify dual llama-server endpoints (:8090 Gemma4, :8091 validation)
 * 2. Run graphify:summarize:dual-llm to batch-summarize packets
 * 3. Queue GPU training (KMeans SOM 20x20 + AE) to Postgres jobs table
 * 4. Report: summaries written, embedding quality, training jobs queued
 *
 * Failure modes:
 * - If :8090 or :8091 unavailable → exit with warning (operator must restart servers)
 * - If Postgres unavailable → exit with error
~~~

grade:  <!-- 8 050a093dba9d -->

**B** `scripts/atlas/audit-docker-reproducibility-v1.mjs:251-310`

~~~
  tagPinnedOnlyBaseCount: containers.reduce((n, c) => n + c.baseImages.filter((b) => b.inheritedFromStage === null && b.pinStatus === 'TAG_P
  buildArgSubstitutedBaseCount: containers.reduce((n, c) => n + c.baseImages.filter((b) => b.inheritedFromStage === null && b.pinStatus === 
  pythonManifestCount: pythonManifests.length,
  exactManifestCount: pythonManifests.filter((m) => m.status === 'EXACT_DIRECT_REQUIREMENTS').length,
  structuredReviewManifestCount: pythonManifests.filter((m) => m.status === 'PYPROJECT_REQUIRES_STRUCTURED_REVIEW').length,
  looseManifestCount: pythonManifests.filter((m) => m.status === 'LOOSE_OR_RANGE_REQUIREMENTS').length,
  containerScopedManifestCount: pythonManifests.filter((m) => m.containerScoped).length,
  containerScopedLooseManifestCount: pythonManifests.filter((m) => m.containerScoped && m.status === 'LOOSE_OR_RANGE_REQUIREMENTS').length,
  removalScriptCount: removalScripts.length,
  testOrEvalCleanupScriptCount: removalScripts.filter((s) => s.operationClass === 'TEST_OR_EVAL_CLEANUP').length,
  operatorLifecycleCleanupScriptCount: removalScripts.filter((s) => s.operationClass === 'OPERATOR_LIFECYCLE_CLEANUP').length,
  engineBuildOrRestartCleanupScriptCount: removalScripts.filter((s) => s.operationClass === 'ENGINE_BUILD_OR_RESTART_CLEANUP').length,
~~~

grade:  <!-- 8 0ef81ea98a81 -->

**C** `sveltekit-frontend/scripts/startup/dev-gpu-runtime.mjs:701-760`

~~~
      await fetch(`http://127.0.0.1:${fixedVitePort}/`, { signal: AbortSignal.timeout(3000) });
      answering = true;
    } catch {
      answering = false;
    }
    if (answering) {
      console.log(`[dev:gpu] ✅ Dev server already running on :${fixedVitePort}; not starting a second instance.`);
      console.log(`[dev:gpu]    Open http://localhost:${fixedVitePort}. To restart, stop the owning node process and rerun.`);
      process.exit(0);
    }
    console.error(`[dev:gpu] ❌ :${fixedVitePort} is open but not answering HTTP. dev:gpu keeps Vite on :${fixedVitePort} and will not fall b
    console.error(`[dev:gpu]    Find the owner: netstat -ano | findstr :${fixedVitePort}   then stop that process and rerun.`);
~~~

grade:  <!-- 8 34baaedf5800 -->

**D** `sveltekit-frontend/drizzle/manual/20261119_qa_error_intelligence_v1.sql:1-60`

~~~
-- 2026-11-19 — QA error intelligence (openspec: e2e-error-intelligence-kanban, task QA-DB-01).
-- STATUS: DRAFT. NOT APPLIED to legal_ai_db. Rehearsal only, in a transaction that ends in ROLLBACK.
-- Not in drizzle/meta/_journal.json; applied by hand only after explicit operator approval.
--
-- Tables:
--   qa_runs    one Playwright run (revision, verified server identity, totals)
--   qa_issues  one row per fingerprint (deduplicated defect); disposition kept separate from task state
--   qa_events  raw occurrences; append-only, each tied to one run and one fingerprint
--
-- kanban_task_id is plain text until the task table identity is confirmed (QA-TASK-LINK-01).
-- The partial unique index enforces one active task per issue at the database level.

~~~

grade:  <!-- 8 4ae2e8629311 -->

**E** `scripts/atlas/audit-parent-atlas-mcp-agentic-workflow-v1.mjs:51-90`

~~~
  { name: 'atlas.kanban_dag_prefill_recommendation', declared: 'READ', handler: 'Bounded snapshot and recommendation only; never claims, dis
  { name: 'recommend_kanban_dag_prefill_algorithm', declared: 'READ', handler: 'Separate atlas-tools MCP server; bounded snapshot proposal, 
  { name: 'classify_intent / build_recommendation', declared: 'READ', handler: 'Intent classification plus bounded live retrieval to ground 
  { name: 'record_outcome', declared: 'WRITE', handler: 'Can persist outcome records to the explicitly guarded loopback PostgreSQL scratch t
  { name: 'gpu_vram_status', declared: 'READ', handler: 'Reads nvidia-smi and llama-server slots; does not stop services. Live runtime statu
  { name: 'gpu_request_vram_release', declared: 'WRITE', handler: 'Writes an idempotent request record to a local file; does not stop a proc
  { name: 'GPU compute tools (ops.gpu_topk / ops.gpu_pagerank / ops.gpu_attention)', declared: 'WRITE in registry', handler: 'Compute may us
  { name: 'trace.system_health', declared: 'READ', handler: 'Source marks rerank optional and topology_search required; deployed behavior st
];

const report = {
  schema: 'atlas.parent-atlas-mcp-agentic-workflow-review.v1',
~~~

grade:  <!-- 8 6bdda89076f2 -->

**F** `sveltekit-frontend/src/lib/server/atlas/cache/centroid-descriptor-valkey-v1.spec.ts:151-192`

~~~
				descriptors: [descriptor],
				ttlSeconds: 600,
				authorization: { authorized: false, authorizedBy: '', scope: '' },
			}),
		).rejects.toThrow('CENTROID_DESCRIPTOR_WRITE_UNAUTHORIZED');

		const written = await writeAuthorizedCentroidDescriptorsWithReadbackV1({
			client: store,
			manifest: currentManifest,
			descriptors: [descriptor],
			ttlSeconds: 600,
			authorization: { authorized: true, authorizedBy: 'operator:acepkt12', scope: 'centroid_descriptor' },
~~~

grade:  <!-- 8 8d75886a0e04 -->

**G** `sveltekit-frontend/scripts/startup/dev-gpu-runtime.mjs:551-610`

~~~
 *
 * Was previously written to REPO_ROOT/openspec/changes/ (fixed 2026-09-08) --
 * openspec/changes/ is reserved for real change-proposal directories, and 5
 * of these diagnostic .txt files had accumulated there directly, polluting a
 * cross-tree OpenSpec duplication sweep with non-change clutter. logs/startup/
 * is already gitignored (see .gitignore) and matches this repo's existing
 * "Bounded Output for VS Code Chat" convention for diagnostic artifacts.
 */
function writeStartupFailureReport(details) {
  const dir = path.join(FRONTEND_ROOT, 'logs', 'startup');
  mkdirSync(dir, { recursive: true });
  const reportPath = path.join(dir, `gpu-startup-failure-${Date.now()}.txt`);
~~~

grade:  <!-- 8 c4467c3131f7 -->

**H** `scripts/atlas/verify-obj-threejs-multi-bvh-rag-flow-v1.mjs:551-596`

~~~
        id: 'GAP-03-VALKEY-CENTROID-RECONCILIATION',
        severity: 'LOW',
        title: 'Centroid cache keys have three coexisting shapes in codebase (ace:centroid:*, centroid:feature:*, and gpu:autoencoder:centro
        description: 'ace-bitfrost-cache-identity-v1.ts and centroid-artifact-v1.ts define durable CentroidArtifactV1 with cryptographic che
        remediation: 'Promote centroid-artifact-v1.ts as the single canonical centroid schema and register an alias lookup bridge in SearchR
      },
      {
        id: 'GAP-04-PORT-5173-DEV-SERVER-SOCKET-STALL',
        severity: 'OPERATIONAL',
        title: 'Background Node.js dev server on port 5173 entered CloseWait socket hang, requiring headless in-memory Playwright execution'
        description: 'A pre-existing Node.js process (PID 320) holding port 5173 had accumulated CloseWait sockets, blocking new HTTP GET re
        remediation: 'Restart the dev server process cleanly (human operator task) and ensure Playwright tests use dynamic ephemeral ports o
~~~

grade:  <!-- 8 cd295a6cd83b -->

**I** `scripts/atlas/audit-parent-atlas-mcp-agentic-workflow-v1.mjs:1-60`

~~~
  { name: 'atlas.keyword_corpus_search', declared: 'READ', handler: 'Searches schema-validated .okf keyword corpus; reference-only output, n
  { name: 'atlas.materialize_feature_evidence_tuples', declared: 'READ', handler: 'Bounded canonical-source read and proposal materializatio
  { name: 'atlas.graph.pagerank', declared: 'READ', handler: 'Authorized graph-projection read; returned ranks do not establish canonical id
  { name: 'atlas.backend_info / atlas.exact_topk_oracle / atlas.parity_report / atlas.simdjson_tensor_metrics', declared: 'READ', handler: '
  { name: 'atlas.kanban_dag_prefill_recommendation', declared: 'READ', handler: 'Bounded snapshot and recommendation only; never claims, dis
  { name: 'recommend_kanban_dag_prefill_algorithm', declared: 'READ', handler: 'Separate atlas-tools MCP server; bounded snapshot proposal, 
  { name: 'classify_intent / build_recommendation', declared: 'READ', handler: 'Intent classification plus bounded live retrieval to ground 
  { name: 'record_outcome', declared: 'WRITE', handler: 'Can persist outcome records to the explicitly guarded loopback PostgreSQL scratch t
  { name: 'gpu_vram_status', declared: 'READ', handler: 'Reads nvidia-smi and llama-server slots; does not stop services. Live runtime statu
  { name: 'gpu_request_vram_release', declared: 'WRITE', handler: 'Writes an idempotent request record to a local file; does not stop a proc
  { name: 'GPU compute tools (ops.gpu_topk / ops.gpu_pagerank / ops.gpu_attention)', declared: 'WRITE in registry', handler: 'Compute may us
  { name: 'trace.system_health', declared: 'READ', handler: 'Source marks rerank optional and topology_search required; deployed behavior st
~~~

grade:  <!-- 8 f4b254ffc69e -->

**J** `scripts/atlas/triage-openspec-tasks-v1.py:51-110`

~~~
        for k in (
            "migration",
            "drizzle-kit",
            "postgres",
            "live db schema",
            "drizzle schema",
            "5434",
            "seaweedfs",
            "8333",
            "docker",
            "restart",
            "operator",
~~~

grade:  <!-- 8 f9bf2b775751 -->

## 9. evidence-analysis-bdd-pipeline (train)

> 5.1 Route `upload_pipeline` video jobs through a source-revision-checked processor without creating a second legacy `evidence_items` record.

**A** `sveltekit-frontend/src/routes/api/video/analysis/[evidenceId]/+server.ts:1-60`

~~~
import { db } from '$lib/server/db/client';
import { analysisJobs, audioTranscripts, evidence as canonicalEvidence, whisperSegments } from '$lib/server/db/schema-postgres.js';
import {
	cases,
	evidenceItems,
	evidenceMediaAssets,
	evidenceFrames,
	evidenceTranscriptSegments
} from '$lib/server/db/schema/index.js';
import { EvidenceCaseNotFoundError, requireOwnedEvidenceCaseV1 } from '$lib/server/evidence-case-admission-v1.js';
import { buildCanonicalVideoAnalysisReadModelV1, buildVideoAnalysisReadModelV1 } from '$lib/server/features/evidence/video/video-analysis-re
import { formatEvidenceSourceRevisionV1 } from '$lib/server/evidence-source-revision-v1.js';
~~~

grade:  <!-- 9 322e815ac733 -->

**B** `sveltekit-frontend/src/lib/server/evidence/evidence-embedding-e2e.spec.ts:451-510`

~~~
    const metadata = {
      evidenceId: EVIDENCE_ID,
      caseId: null,
      objectKey: 'evidence/fixture/verified-upload.pdf',
      sourceSha256: sourceRevision,
      fileName: 'verified-upload.pdf',
      contentType: 'application/pdf',
      uploadedBy: 1,
    };
    await pool.query(
      `INSERT INTO analysis_jobs (id, evidence_id, case_id, job_type, status, result)
       VALUES ($1, $2, NULL, 'upload_pipeline', 'queued', $3::jsonb)`,
~~~

grade:  <!-- 9 4f45992c43b2 -->

**C** `sveltekit-frontend/src/lib/server/features/evidence/video/__tests__/video-ingest-service.spec.ts:151-210`

~~~
	it('admitVideoEvidenceV1 non-blocking admission inserts into public.evidence and enqueues upload_pipeline', async () => {
		mocks.enqueueJob.mockResolvedValueOnce('job-uuid-1234');

		const result = await admitVideoEvidenceV1({
			caseId: CASE_ID,
			file: makeUploadFile('traffic-cam.mp4', 'raw surveillance footage bytes'),
			title: 'Traffic Cam North',
		}, '12');

		expect(result.ok).toBe(true);
		expect(result.status).toBe('queued');
		expect(result.sourceRevision).toMatch(/^sha256:[a-f0-9]{64}$/);
~~~

grade:  <!-- 9 6d38ff041d2a -->

**D** `sveltekit-frontend/src/lib/server/evidence/evidence-live-upload-smoke.spec.ts:101-128`

~~~
      );
      expect(jobQuery.rows).toHaveLength(1);
      const jobRow = jobQuery.rows[0];
      expect(jobRow.evidence_id).toBe(evidenceId);
      expect(jobRow.job_type).toBe('upload_pipeline');
      expect(jobRow.status).toBe('queued');
      expect(jobRow.progress).toBe('0');

      // Verify PersistedPayloadEnvelope structure inside result
      const envelope = jobRow.result as Record<string, unknown>;
      expect(envelope.validatorTag).toBe('protocol/PersistedPayloadEnvelope@v1');
      expect(envelope.source).toBe('analysis_jobs');
~~~

grade:  <!-- 9 773db61b6a24 -->

**E** `sveltekit-frontend/src/lib/server/evidence/evidence-embedding-e2e.spec.ts:501-560`

~~~
      sourceSha256: sourceRevision,
      fileName: 'verified-upload.pdf',
      contentType: 'application/pdf',
      uploadedBy: 1,
    };
    await pool.query(
      `INSERT INTO analysis_jobs (id, evidence_id, case_id, job_type, status, result)
       VALUES ($1, $2, NULL, 'upload_pipeline', 'queued', $3::jsonb)`,
      [ANALYSIS_JOB_ID, EVIDENCE_ID, JSON.stringify(metadata)],
    );
    const executor = {
      execute: async (query: SQL) => {
~~~

grade:  <!-- 9 8943706d6c77 -->

**F** `sveltekit-frontend/tests/bdd/media-analysis-durable-pipeline.spec.ts:51-110`

~~~

test.describe('Feature: Process admitted media through the durable evidence pipeline', () => {
	test.beforeEach(async ({ page }) => {
		await page.route('**/api/analytics/**', (route) => route.fulfill({ status: 204, body: '' }));
		await page.route('**/api/errors/client-report', (route) => route.fulfill({ status: 204, body: '' }));
		await page.goto('/cases');
		await page.waitForLoadState('domcontentloaded');
	});

	// Scenario 1.1: Admission records verified source before analysis starts
	test('Scenario: Admission records verified source before analysis starts', async ({ page }) => {
		const uploadReceipt = {
~~~

grade:  <!-- 9 9232069506f1 -->

**G** `sveltekit-frontend/src/routes/(app)/evidence/+page.server.ts:251-310`

~~~
              evidenceId: created.id,
              caseId: caseId ?? null,
              objectKey: objectName,
              sourceSha256: sourceRevision,
              fileName: safeFileName,
              contentType: file.type,
              uploadedBy: actorId,
            },
            'upload_pipeline'
          ),
        } satisfies NewAnalysisJob;

~~~

grade:  <!-- 9 a749a17ad96b -->

**H** `sveltekit-frontend/src/lib/server/analysis/worker.ts:301-360`

~~~

const stageConfig: Record<string, AnalysisStageConfig> = {
	scene_palette: {
		gate: entityGate, concurrency: 1, family: 'structural',
		passName: 'scene_palette', passRevision: 'scene-palette-pack-v1',
		backend: 'native-ts', backendVersion: ANALYSIS_WORKER_REVISION, device: 'cpu',
		run: async (evidenceId, metadata, jobId) => {
			const { executeScenePaletteJobV1 } = await import('./scene-palette-job-v1.js');
			return executeScenePaletteJobV1(evidenceId, metadata, jobId);
		},
	},
	upload_pipeline: {
~~~

grade:  <!-- 9 b69ad43a798b -->

**I** `sveltekit-frontend/tests/bdd/media-analysis-durable-pipeline.spec.ts:1-60`

~~~
 * Feature: Process admitted media through the durable evidence pipeline
 *
 * Implements the 18 Gherkin scenarios declared in:
 * sveltekit-frontend/tests/bdd/features/media-analysis-durable-pipeline.feature
 *
 * Core Guarantees Verified:
 * 1. Admission records verified source before analysis starts.
 * 2. Repeating admission request with idempotency key does not duplicate evidence or jobs.
 * 3. Cross-case upload rejected before storage or processing.
 * 4. Worker rechecks authorization and source revision when claiming job.
 * 5. Media probe has bounded time and handles malformed input.
 * 6. Silent video skips audio extraction and continues visual analysis.
~~~

grade:  <!-- 9 ed42bf4589df -->

**J** `sveltekit-frontend/src/routes/api/video/analysis/[evidenceId]/+server.ts:51-110`

~~~
			progressPct: Number.isFinite(progressPct) ? progressPct : 0,
			startedAt: job.startedAt ? job.startedAt.toISOString() : null,
			createdAt: job.createdAt.toISOString(),
		};
	} catch (error) {
		console.warn('[VideoAnalysisAPI] Upload job lookup failed; omitting ETA:', error);
		return null;
	}
}

/**
 * The legacy evidence_items table is declared in Drizzle but absent from legal_ai_db.
~~~

grade:  <!-- 9 fb5ee2578bd6 -->

## 10. evidence-relief-source-bound-annotations (train)

> 1.1 Trace the current modal depth URL to its authenticated route and define the canonical manifest fields without adding a parallel route.

**A** `sveltekit-frontend/src/routes/(app)/cases/[id]/board/relief/+page.svelte:1-60`

~~~
	const selected = $derived(data.items.find((i: { id: string }) => i.id === selectedId) ?? data.items.find((i: { depthUrl: string | null }) =
	const withDepth = $derived(data.items.filter((i: { depthUrl: string | null }) => i.depthUrl).length);
</script>

<svelte:head><title>Relief Demo · Evidence Board</title></svelte:head>

<main class="page">
	<header>
		<a class="back" href={`/cases/${data.caseId}/board`}>← Evidence board</a>
		<h1><Icon name="yorha-evidence" size={22} /> Relief demo</h1>
		<p>
			Textured 2.5D view of this case's image evidence. Shown only where a depth map is bound to the same source file
~~~

grade:  <!-- 10 522460859c30 -->

**B** `sveltekit-frontend/src/routes/(app)/cases/[id]/board/relief/+page.server.ts:1-60`

~~~
		const items: ReliefItem[] = rows
			.filter((r) => /^image\//i.test(r.mimeType ?? r.fileType ?? ''))
			.map((r) => {
				const analysis = (r.aiAnalysis ?? {}) as Record<string, any>;
				const depthRev = (analysis.depthAnalysis as { sourceRevision?: string } | undefined)?.sourceRevision;
				const rev = typeof r.hash === 'string' ? (r.hash.startsWith('sha256:') ? r.hash : `sha256:${r.hash}`) : null;
				const bound = Boolean(depthRev && depthRev === rev);
				const id = encodeURIComponent(r.id);
				return {
					id: r.id,
					title: r.title || 'Untitled evidence',
					imageUrl: `/api/evidence/${id}/download?inline=1&caseId=${encodeURIComponent(caseId)}`,
~~~

grade:  <!-- 10 64e93666b0eb -->

**C** `sveltekit-frontend/tests/e2e/evidence-3d-modal-markers.spec.ts:51-110`

~~~
	await expect(dialog.locator('.e3d-stage')).toHaveAttribute('data-status', 'ready', { timeout: 30_000 });
	await expect(dialog.getByRole('application', { name: /Interactive source-bound depth relief/i })).toBeVisible();
	await expect(dialog.locator('.e3d-msg')).toHaveCount(0);
	return dialog;
}

test('3D relief modal: honest depth label, targeted marker delete, slider, close/reopen', async ({ page }) => {
	test.skip(!process.env.RELIEF_TEST_CASE_ID, 'Set RELIEF_TEST_CASE_ID to an authorized case with image evidence');
	const errors: string[] = [];
	page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
	page.on('console', (m) => { if (m.type() === 'error') errors.push(`console.error: ${m.text()} @ ${m.location().url}`); });

~~~

grade:  <!-- 10 663f6aece817 -->

**D** `sveltekit-frontend/src/lib/components/evidence/Evidence3DModal.svelte:101-160`

~~~
		if (!dialog.open) dialog.show();
	});

	async function saveReliefMesh(glb: ArrayBuffer, metrics: { vertexCount: number; triangleCount: number; segmentMasks: ReliefSegmentMask[] })
		if (!sceneSaveEligible || !caseId || !evidenceId || !sourceRevision) throw new Error('A verified source revision and stored depth map are 
		sceneBusy = 'save';
		sceneStatus = 'Saving source-bound mesh…';
		try {
			const sceneId = await evidenceSceneIdV1(caseId, evidenceId);
			const prior = await fetchSceneRevisionV1({ caseId, sceneId });
			const binding = { evidenceId, sourceRevision };
			const priorBindings = (prior?.manifest.evidenceBindings ?? []).filter((entry) => entry.evidenceId !== evidenceId);
~~~

grade:  <!-- 10 7504f5b5fb64 -->

**E** `sveltekit-frontend/src/lib/components/evidence/Evidence3DModal.svelte:701-760`

~~~
								{#if chatStatus === 'thinking' || chatStatus === 'streaming' || assistantSending}<p class="e3d-context-wait" role="status">Reviewing
							</div>
							<form class="e3d-context-form" onsubmit={(event) => { event.preventDefault(); void askAssistant(); }}>
								<textarea bind:value={assistantDraft} rows="2" placeholder="Ask about this exhibit…" aria-label="Ask the case assistant" onkeydown={
								<button class="e3d-btn" type="submit" disabled={!assistantDraft.trim() || assistantSending || chatStatus !== 'idle'}>Send</button>
							</form>
							<p class="e3d-context-note">Assistant replies are proposals. Accepting one records the reply, exact source revision, and review statu
						{/if}
					</aside>
				{/if}
				{#if effectiveUrl}
					{#key `${effectiveUrl}:${depthUrl ?? ''}`}
~~~

grade:  <!-- 10 78e55097eab7 -->

**F** `sveltekit-frontend/playwright.evidence-findings.config.ts:1-25`

~~~
import { defineConfig, devices } from '@playwright/test';

/**
 * Explicitly opt-in, authenticated evidence review acceptance test.
 * No global setup, seeding, upload, or cleanup runs from this config.
 */
export default defineConfig({
	testDir: './tests/e2e',
	testMatch: 'evidence-findings-source-context.spec.ts',
	fullyParallel: false,
	workers: 1,
	retries: 0,
~~~

grade:  <!-- 10 7cdf81db21e6 -->

**G** `sveltekit-frontend/playwright.evidence-live.config.ts:1-23`

~~~

export default defineConfig({
	testDir: './tests/e2e',
	testMatch: 'evidence-relief-live-e2e.spec.ts',
	fullyParallel: false,
	workers: 1,
	timeout: 60_000,
	outputDir: './test-results/evidence-relief-live',
	preserveOutput: 'always',
	reporter: 'list',
	use: {
		baseURL: process.env.RELIEF_LIVE_BASE_URL ?? 'http://127.0.0.1:5173',
~~~

grade:  <!-- 10 bfa257463b6c -->

**H** `sveltekit-frontend/tests/e2e/evidence-3d-modal-markers.spec.ts:1-60`

~~~
	await expect(card, 'needs an image evidence card on the board').toBeVisible({ timeout: 30_000 });
	await card.click();
	await page.getByRole('button', { name: /3D Relief View/i }).click();
	const dialog = page.locator('.e3d-content');
	await expect(dialog).toBeVisible({ timeout: 30_000 });
	await expect(dialog.locator('.e3d-stage')).toHaveAttribute('data-status', 'ready', { timeout: 30_000 });
	await expect(dialog.getByRole('application', { name: /Interactive source-bound depth relief/i })).toBeVisible();
	await expect(dialog.locator('.e3d-msg')).toHaveCount(0);
	return dialog;
}

test('3D relief modal: honest depth label, targeted marker delete, slider, close/reopen', async ({ page }) => {
~~~

grade:  <!-- 10 d51ec5114656 -->

**I** `sveltekit-frontend/src/lib/components/evidence/EvidenceViewModal.svelte:501-560`

~~~
	});
	let placeholderFailedFor = $state<string | null>(null);
	let previewUrl = $derived.by(() => {
		const previewCaseId = doc?.caseId ?? doc?.case_id ?? caseId;
		if (!evidenceId || !previewCaseId) return null;
		const query = new URLSearchParams({ inline: '1', caseId: previewCaseId });
		return `/api/evidence/${encodeURIComponent(evidenceId)}/download?${query}`;
	});
	let reliefImageUrl = $derived(previewUrl && reliefSourceRevision && /^sha256:[a-f0-9]{64}$/.test(reliefSourceRevision)
		? `${previewUrl}&sourceRevision=${encodeURIComponent(reliefSourceRevision)}`
		: previewUrl);
	let depthMapUrl = $derived.by(() => {
~~~

grade:  <!-- 10 d5eb91550353 -->

**J** `sveltekit-frontend/tests/e2e/evidence-relief-actions-diagnostic.spec.ts:51-110`

~~~
				title: 'Fixture image evidence',
				fileName: 'fixture.png',
				fileType: 'image/png',
				mimeType: 'image/png',
				hash: `sha256:${'a'.repeat(64)}`,
				aiAnalysis: { depthAnalysis: { sourceRevision: `sha256:${'a'.repeat(64)}`, depthMapUrl: 'seaweed://fixture/evidence/sample-depth.png' } 
			}),
		});
	});

	await page.route(/\/api\/cases\/[^/]+\/canvas$/, async (route) => {
		if (route.request().method() !== 'POST') return route.continue();
~~~

grade:  <!-- 10 f5bfdbaacaa7 -->

## 11. feature-label-semantic-derivation (train)

> Migration owner reviews the source-local identity semantics and the future evidence needed to link a label to a reviewed global concept.

**A** `scripts/atlas/rehearse-feature-identity-pg18-v1.mjs:51-110`

~~~
  const expectRejected = async (sql, code) => {
    await client.query('SAVEPOINT rejection');
    let observed;
    try { await client.query(sql); } catch (error) { observed = error.code; }
    await client.query('ROLLBACK TO SAVEPOINT rejection');
    await client.query('RELEASE SAVEPOINT rejection');
    if (observed !== code) throw new Error(`EXPECTED_SQLSTATE:${code}:GOT:${observed ?? 'ACCEPTED'}`);
  };
  await expectRejected("UPDATE atlas_feature_concepts SET canonical_feature_id = 'fixture:changed'", '23514');
  await expectRejected("INSERT INTO atlas_feature_concept_crosswalk(source_namespace,local_feature_id,canonical_feature_id,crosswalk_status)
  await expectRejected("INSERT INTO atlas_feature_labels(canonical_feature_id,feature_label,label_source,label_status) VALUES ('fixture:conc
  checks.push('IMMUTABLE_ID_AND_REVIEW_EVIDENCE_GUARDS');
~~~

grade:  <!-- 11 041a61fb9682 -->

**B** `sveltekit-frontend/src/lib/server/db/schema/atlas-feature-labels.ts:1-49`

~~~
import { sql } from 'drizzle-orm';
import { atlasFeatureConcepts } from './atlas-feature-identity.js';

/**
 * Versioned feature label registry. Mirrors drizzle/manual/20261021_feature_identity_v2.sql.
 *
 * DRAFT: the SQL is not applied. This file is not exported from any schema index, so drizzle-kit
 * does not see it until the migration is approved and this file is wired in.
 *
 * - canonical_feature_id references the proposed atlas_feature_concepts owner.
 * - Rows are append-only revisions. The current approved label is the view atlas_feature_labels_current
 *   (latest REVIEWED-or-WITHDRAWN decision per canonical concept), not a column here.
~~~

grade:  <!-- 11 15a90343c9f2 -->

**C** `scripts/atlas/prove-feature-identity-v2-disposable.mjs:51-110`

~~~
  rejects('unreviewed approval rejected', `INSERT INTO atlas_feature_concepts(canonical_feature_id,concept_status) VALUES ('fixture:bad','AP
  rejects('label orphan rejected', `INSERT INTO atlas_feature_labels(canonical_feature_id,feature_label,label_source) VALUES ('fixture:missi
  rejects('review without reviewer rejected', `INSERT INTO atlas_feature_labels(canonical_feature_id,label_revision,feature_label,label_sour
  rejects('populated rollback refused', rollback, /ROLLBACK_REFUSED/);
  check('failed rollback preserves records', 'SELECT count(*) FROM atlas_feature_concepts;', '1');
  sql('TRUNCATE atlas_feature_labels, atlas_feature_concept_crosswalk, atlas_feature_source_identities, atlas_feature_concepts;');
  sql(rollback);
  check('empty rollback removes schema', "SELECT to_regclass('public.atlas_feature_concepts') IS NULL AND to_regclass('public.atlas_feature_
  const receipt = {
    schema: 'atlas.feature-identity-v2-disposable.v1', observedAt: new Date().toISOString(),
    status: 'DISPOSABLE_READBACK_PROVEN_NOT_APPLIED', image, version, storage: 'TMPFS',
    migrationPath, migrationChecksum: digest(migration), rollbackPath, rollbackChecksum: digest(rollback),
~~~

grade:  <!-- 11 17c0b1d86f01 -->

**D** `sveltekit-frontend/drizzle/manual/20261021_feature_identity_v2.sql:101-160`

~~~
  CONSTRAINT atlas_feature_labels_reviewed_consistent CHECK (
    label_status NOT IN ('REVIEWED', 'WITHDRAWN') OR (reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL)
  ),
  CONSTRAINT atlas_feature_labels_evidence_is_array CHECK (jsonb_typeof(evidence_refs) = 'array'),
  CONSTRAINT atlas_feature_labels_reviewed_evidence CHECK (
    label_status <> 'REVIEWED' OR jsonb_array_length(evidence_refs) > 0
  )
);

-- 6. Indexes for the current-decision lookups.
CREATE INDEX IF NOT EXISTS atlas_feature_concept_crosswalk_current_idx
  ON atlas_feature_concept_crosswalk (source_namespace, local_feature_id, crosswalk_revision DESC)
~~~

grade:  <!-- 11 3341b865bec1 -->

**E** `sveltekit-frontend/src/lib/server/atlas/feature-labels/feature-labels.contract.test.ts:51-110`

~~~
  it('defines the current approved label from the latest REVIEWED or WITHDRAWN decision', () => {
    expect(MIGRATION).toContain('CREATE OR REPLACE VIEW atlas_feature_labels_current AS');
    expect(MIGRATION).toContain('SELECT DISTINCT ON (canonical_feature_id)');
    expect(MIGRATION).toContain("WHERE label_status IN ('REVIEWED', 'WITHDRAWN')");
    expect(MIGRATION).toContain('ORDER BY canonical_feature_id, label_revision DESC');
    expect(MIGRATION).toContain("WHERE latest_decision.label_status = 'REVIEWED'");
  });

  it('guards canonical and composite identity keys against in-place mutation', () => {
    expect(MIGRATION).toContain('CREATE OR REPLACE FUNCTION atlas_feature_identity_v2_guard_immutable_keys()');
    expect(MIGRATION).toContain('ATLAS_FEATURE_CONCEPT_ID_IMMUTABLE');
    expect(MIGRATION).toContain('ATLAS_FEATURE_SOURCE_IDENTITY_IMMUTABLE');
~~~

grade:  <!-- 11 59bcda791789 -->

**F** `sveltekit-frontend/src/lib/server/atlas/feature-labels/feature-labels.contract.test.ts:1-60`

~~~
import { getTableConfig } from 'drizzle-orm/pg-core';
import { atlasFeatureLabels } from '../../db/schema/atlas-feature-labels.js';
import { atlasFeatureConcepts, atlasFeatureSourceIdentities, atlasFeatureConceptCrosswalk } from '../../db/schema/atlas-feature-identity.js'

const ROOT = resolve(__dirname, '../../../../..');
const MIGRATION = readFileSync(resolve(ROOT, 'drizzle/manual/20261021_feature_identity_v2.sql'), 'utf8');
const ROLLBACK = readFileSync(resolve(ROOT, 'drizzle/manual/20261021_feature_identity_v2.rollback.sql'), 'utf8');
const DRIZZLE = readFileSync(resolve(ROOT, 'src/lib/server/db/schema/atlas-feature-labels.ts'), 'utf8');

const EXPECTED_COLUMNS = [
  'canonical_feature_id', 'label_revision', 'feature_label', 'community_id', 'domain_class', 'capability',
  'concept_id', 'label_source', 'label_status', 'evidence_refs', 'reviewed_by', 'reviewed_at',
~~~

grade:  <!-- 11 7bec9656186b -->

**G** `sveltekit-frontend/drizzle/manual/20261020_atlas_feature_labels_v1.sql:1-60`

~~~
-- indexes. It drops nothing and writes no rows.
--
-- Ownership (verified live 2026-10-20):
--   * atlas_feature_labels.feature_id references atlas_features(feature_id), the existing
--     source-local feature identity owner defined by 20260716_atlas_knowledge_layer.sql.
--     atlas_feature_labels does not reference canonical_feature_concepts: that registry is the
--     separate reviewed target of atlas_feature_crosswalk, not the owner of local feature_id.
--   * atlas_feature_map (4,748 rows), atlas_feature_aliases and atlas_feature_evidence keep their
--     own roles. No feature_label column is added to any mapping table.
--   * atlas_feature_recommendation_index is derived and never a source of approved labels.
--
-- Lifecycle semantics (explicit, so no transition is inferred from revision order alone):
~~~

grade:  <!-- 11 9728ce777b25 -->

**H** `scripts/atlas/rehearse-feature-identity-pg18-v1.mjs:101-137`

~~~
    await client.query('RELEASE SAVEPOINT rejection');
    if (observed !== code) throw new Error(`EXPECTED_SQLSTATE:${code}:GOT:${observed ?? 'ACCEPTED'}`);
  };
  await expectRejected("UPDATE atlas_feature_concepts SET canonical_feature_id = 'fixture:changed'", '23514');
  await expectRejected("INSERT INTO atlas_feature_concept_crosswalk(source_namespace,local_feature_id,canonical_feature_id,crosswalk_status)
  await expectRejected("INSERT INTO atlas_feature_labels(canonical_feature_id,feature_label,label_source,label_status) VALUES ('fixture:conc
  checks.push('IMMUTABLE_ID_AND_REVIEW_EVIDENCE_GUARDS');
  await client.query(`INSERT INTO atlas_feature_concept_crosswalk(source_namespace,local_feature_id,crosswalk_revision,canonical_feature_id,
    VALUES ('fixture','local',1,'fixture:concept','REVIEWED','fixture:source','source:1','workspace:1','["fixture:evidence"]','fixture:revie
           ('fixture','local',2,'fixture:concept','WITHDRAWN','fixture:source','source:1','workspace:1','[]','fixture:reviewer',now())`);
  const current = await client.query('SELECT * FROM atlas_feature_concept_crosswalk_current');
  if (current.rowCount !== 0) throw new Error('WITHDRAWN_CROSSWALK_VISIBLE');
~~~

grade:  <!-- 11 bec988867db4 -->

**I** `sveltekit-frontend/drizzle/manual/20261021_feature_identity_v2.sql:151-210`

~~~
    canonical_feature_id, label_revision, feature_label, community_id, domain_class, capability, concept_id,
    label_source, reviewed_by, reviewed_at, label_status
  FROM atlas_feature_labels
  WHERE label_status IN ('REVIEWED', 'WITHDRAWN')
  ORDER BY canonical_feature_id, label_revision DESC
) latest_decision
WHERE latest_decision.label_status = 'REVIEWED';

-- 8. updated_at maintenance on every table with a mutable lifecycle.
CREATE OR REPLACE FUNCTION atlas_feature_identity_v2_guard_immutable_keys() RETURNS trigger AS $$
BEGIN
  -- Reviewed decisions are historical evidence. Record a new revision to change them.
~~~

grade:  <!-- 11 e2c374abcdc4 -->

**J** `sveltekit-frontend/drizzle/manual/20261020_canonical_feature_concepts_v1.sql:1-60`

~~~
--     This draft does not reuse it.
--   * atlas_feature_map feature_id values are source-local: 319 of 3,151 span several source refs,
--     and 225 are bare legacy names. Their meaning depends on the source namespace.
--   * Therefore: a canonical concept is minted only by review, and a source-local definition maps to
--     a canonical concept only through a reviewed crosswalk row. Nothing is inferred from a shared
--     local feature_id.
--
-- Layers:
--   canonical_feature_concepts        canonical_feature_id (global concept identity)
--   atlas_feature_crosswalk           (source_namespace, local_feature_id, crosswalk_revision) -> canonical_feature_id
--   atlas_feature_labels (other file) (feature_id, label_revision) -> versioned label;
--     feature_id references atlas_features, while concept_id remains a separate ontology link.
~~~

grade:  <!-- 11 e5e6c255eb49 -->

## 12. frontend-component-palette-analyzer (train)

> 1.1 Identify the existing YorHa theme-token source and record its exact path/revision; keep palette output unresolved if no single owner is established.

**A** `sveltekit-frontend/src/lib/server/ace/style-adapter.ts:1-60`

~~~
	systemPrefix: string;
	citationStyle: 'bluebook' | 'informal' | 'academic' | 'none';
	analysisDepth: 'brief' | 'standard' | 'thorough';
}

const PERSONAS: Record<LegalPersona, StyleConfig> = {
	neutral: {
		persona: 'neutral',
		label: 'Neutral Analyst',
		description: 'Balanced, objective legal analysis',
		systemPrefix:
			'You are YorHA, a neutral legal AI analyst. Provide balanced, objective analysis ' +
~~~

grade:  <!-- 12 281161c3f513 -->

**B** `sveltekit-frontend/src/lib/server/ace/style-adapter.ts:51-110`

~~~
		label: 'Defense Focus',
		description: 'Identify defenses, weaknesses in opposing arguments',
		systemPrefix:
			'You are YorHA in defense analysis mode. Focus on identifying viable defenses, ' +
			'procedural issues, evidentiary weaknesses, and constitutional protections. Challenge ' +
			'assumptions in the prosecution/plaintiff case, identify burden-of-proof gaps, and ' +
			'suggest motions or objections. Cite favorable precedents and distinguish unfavorable ones.',
		citationStyle: 'bluebook',
		analysisDepth: 'thorough'
	},
	'plain-language': {
		persona: 'plain-language',
~~~

grade:  <!-- 12 3f0a1bf4e4da -->

**C** `sveltekit-frontend/src/lib/stores/theme.svelte.ts:1-60`

~~~
/**
 * Unified Theme Store — Single Source of Truth
 * All theme state flows through here. No other component should
 * independently read/write localStorage('theme') or set data-theme.
 */

import {
  type ThemeId,
  type ThemeSettings,
  type Density,
  type BorderStyle,
  DEFAULT_THEME_SETTINGS,
~~~

grade:  <!-- 12 4fa3863a3b73 -->

**D** `scripts/atlas/audit-parent-atlas-mcp-agentic-workflow-v1.mjs:51-90`

~~~
    traceInvocationPersistence: 'Tools registered after the registerTool monkey-patch record observations in Engram (PostgreSQL-backed path)
    operatorToken: { finding: 'The verifier rejects missing/short tokens and an unconfigured secret, then compares SHA-256 digests with timi
    viterbi: 'No registered/callable Viterbi routing tool was established by this bounded source audit. Keep Viterbi as a challenger.',
    liveToolList: 'NOT_RUN; static registration does not prove deployed process availability or loaded-source revision.',
    workflow: 'Tool discovery and preflight exist. Evidence materialization, retrieval, recommendation, verification, and mutation are disti
    dependencyReferences: { priorReportedWorkboardTasks: 4077, unique: 7, ambiguous: 2, unresolved: 9, status: 'REVIEW_REQUIRED; no edges in
  },
  openGates: [
    'TRACE token configured and positive/negative live comparison verified by operator without exposing the secret.',
    'TRACE operator restart and live system_health response for optional rerank behavior.',
    'Resolve any generated-registry discrepancy against the current tool owner and actual side effects.',
    'Provide task-bound criterion evidence, exact verification command/result receipts, and dependency mappings before computing a total per
~~~

grade:  <!-- 12 6bdda89076f2 -->

**E** `scripts/atlas/lib/audit-feature-runtime-wiring-v1.mjs:51-82`

~~~
    check('FEATURE_DECOMPOSITION',src('featureDictionary')?'FILE_PRESENT':'BLOCKED','Feature proposal dictionary','Connect proposal IDs to a
    check('FEATURE_TOPFILES_BRIDGE',src('featureBridge')?'FILE_PRESENT_NOT_WIRED':'BLOCKED','TopFiles bridge','Use existing ranking owner an
    check('ORF_ROW_READER_OWNER',src('orfRowReader')?'OWNER_PRESENT':'BLOCKED','Persisted ORF exact-gate reader file presence','Inspect its 
    check('ORF_ROW_READER_PRODUCTION_CALLER',contains(src('provider'),'readOrfRowsForCandidateMapV1')||contains(src('workflow'),'readOrfRows
    check('CENTROID_CROSSWALK',src('centroidCrosswalk')?'FILE_PRESENT_DIAGNOSTIC_ONLY':'BLOCKED','Centroid exemplars may only route','Do not
    check('ACE_ASSEMBLER_CACHE_READ',hasCacheRead(aceAssembler)?'CACHE_READ_REFERENCE_PRESENT':'NO_CACHE_READ_PATH_IN_ASSEMBLER','Static sca
    check('PRODUCTION_ACE_PROMPT_CACHE',hasCacheRead(productionAce)&&contains(productionAce,'aceTopologicalKagKey')?'SOURCE_PATH_PRESENT':'N
    check('PRODUCTION_ACE_CACHE_REVISION_BINDING',hasCompleteRevisionBinding?'REVISION_FIELDS_PRESENT':hasSourceWorkspaceBinding&&hasGraphRe
    check('LEGACY_ACE_CARD_REVISION_BINDING',contains(legacyAceQueryRouter,'source_revision')&&contains(legacyAceQueryRouter,'workspace_revi
    check('PRODUCTION_ACE_CALLER',contains(productionAceCaller,'assembleACEContext')&&contains(productionAceCaller,'buildACEPromptCached')?'
    check('CENTROID_HINT_TO_ACE_EVIDENCE', 'NOT_ESTABLISHED','Production ACE prompt caching is distinct from centroid-cache candidate hints;
    check('ORCHESTRATOR_VALKEY_TO_ACE',!orchestratorReadsCache&&contains(orchestrator,'Valkey')&&contains(orchestrator,'ace.addCandidate(')?
~~~

grade:  <!-- 12 708f10758629 -->

**F** `sveltekit-frontend/src/lib/server/document-processor.ts:1-60`

~~~
  chunks: ExtractedChunk[];
  /** Granite-Docling structured blocks if available */
  doclingBlocks?: Record<string, unknown>[];
  /** Embedding vectors per chunk (same order as chunks[]) */
  embeddings?: number[][];
  /** Which extraction method succeeded */
  extractionMethod: string;
  /** Whether VLM was used */
  usedVlm: boolean;
  /** PNG embedded legal metadata (if .png file with embedded YorHA data) */
  pngLegalMetadata?: Record<string, unknown>;
  /** Observe-only routing plan (exact EG2 tokens). Does not change chunking or embedding. */
~~~

grade:  <!-- 12 83cf5e9a805d -->

**G** `sveltekit-frontend/src/lib/ai/prompts.ts:1-60`

~~~
 * import named constants from here rather than inlining strings. This makes
 * prompt iteration auditable and enables A/B testing via ab-test.ts (Layer 1.3).
 *
 * Naming convention:
 *   SYSTEM_*  → role/persona prompts for `role: 'system'` messages
 *   TASK_*    → task-specific instruction fragments (appended to a system prompt)
 *   FORMAT_*  → output-format instructions appended to any prompt
 */

// ─── Core personas ────────────────────────────────────────────────────────────

/** Default YorHA legal assistant persona — used by ACE/context-assembler. */
~~~

grade:  <!-- 12 c3d8cbbe0018 -->

**H** `sveltekit-frontend/src/lib/server/queue/action-single-flight-v1.ts:151-210`

~~~
 * Persist the immutable successful output only if this worker still owns the
 * exact current fencing token. The lease row is locked through receipt insert,
 * so a replacement worker cannot increment the token concurrently with a stale
 * completion. Lease liveness is evaluated by the same PostgreSQL clock that
 * owns the lease timestamps, avoiding app/DB clock-skew decisions.
 *
 * If an earlier delivery already completed the same ActionKey, return that
 * existing immutable receipt instead of recomputing or overwriting it.
 */
export async function completeActionWork(opts: {
  actionKey: string;
  leaseOwner: string;
~~~

grade:  <!-- 12 c91aaa026012 -->

**I** `sveltekit-frontend/src/lib/server/queue/action-single-flight-v1.ts:201-258`

~~~
      if (existingAfterLock) return existingAfterLock;
      throw new Error(
        `STALE_ACTION_FENCE: ActionKey ${opts.actionKey} is no longer owned by ` +
          `${opts.leaseOwner} at fencing token ${opts.fencingToken}`,
      );
    }

    const inserted = await tx.execute<ReceiptRow>(sql`
      INSERT INTO workflow_action_receipts (
        action_key,
        fencing_token,
        output_artifact_address,
~~~

grade:  <!-- 12 ef1619a6c03d -->

**J** `scripts/atlas/audit-mapreduce-primary-corpus-postgres-v1.mjs:251-291`

~~~
	},
	policy: {
		ftsOrFuzzySearchUsedAsIdentity: false,
		pathAliasesInferred: false,
		contentHashUsedAsIdentity: false,
		databaseTransaction: 'READ ONLY; ROLLBACK',
		databaseWrites: 0,
		projectionWrites: 0
	},
	nextGate: 'USE_EXISTING_ADMITTED_NAMESPACE_AND_SOURCE_REF_OWNER_FOR_ANY_NON-EXACT_PATH_CANDIDATE; OTHERWISE KEEP_UNRESOLVED'
};
mkdirSync(dirname(outputPath), { recursive: true });
~~~

grade:  <!-- 12 f067accd40b3 -->

## 13. legal-corpus-california-codes (train)

> SEARCH-OWNER-01 CORRECTION (2026-10-18, read-only census): prior two-caller inventory is incomplete. `rrf-fuse.ts::reciprocalRankFusion` already delegates score aggregation to `fusion-core-v1.ts::fuseContributionsV1`; it retains distinct weighted-lane, identity-normalization and provenance behavior. The legal `search-fused` route (dense/sparse weights 0.6/0.4) and MCP `marco_rerank_chunks` (six caller-supplied weighted signals) are not interchangeable SearchRuntime requests. Additional local RRF helpers exist in admin Parents Atlas, admin Atlas query, query-router-4x4 and ACE context assembly. No route-level apples-to-apples replay was run; keep migration gated. Census: `docs/reports/search-fusion-owner-census-20261018.md`.

**A** `sveltekit-frontend/src/lib/server/retrieval/__tests__/fusion-core-v1.test.ts:1-60`

~~~
 * RF7-CONTRACT-PARITY-01 (rf7-contract-parity-01.test.ts) already used. This does NOT wire either
 * caller to the core (that's RF7-06/RF7-07, still gated on a live replay proof) — it proves the
 * core reproduces both callers' real RRF math on the scenarios where they agree, and explicitly
 * documents (not hides) the two confirmed divergences (weighting, tie-break) that a migration
 * would need to handle at the call site, not inside this core.
 */

import { describe, expect, it } from 'vitest';
import { fuseSearchRuntimeCandidates, type Candidate } from '../search-runtime.js';
import { reciprocalRankFusion } from '../rrf-fuse.js';
import {
  projectSearchRuntimeCandidatesToContributions,
~~~

grade:  <!-- 13 10eeff887b78 -->

**B** `sveltekit-frontend/src/lib/server/retrieval/fusion-core-v1.ts:1-60`

~~~
 * FusionCoreV1 — RF7-05, the shared canonical RRF aggregation core.
 *
 * Per `openspec/changes/parent-atlas-retrieval-fusion-reachability/tasks.md`'s
 * `RF7-02/03/04 results` entry (2026-09-06): RF7-04's differential parity fixtures
 * (`__tests__/rf7-contract-parity-01.test.ts`) confirmed two real semantic divergences between
 * `SearchRuntime.fuseSearchRuntimeCandidates` and `rrf-fuse.ts::reciprocalRankFusion` that a shared
 * core must design for explicitly rather than silently default away:
 *
 *   1. Weighting: SearchRuntime has no per-lane weighting concept (every lane contributes
 *      uniformly); rrf-fuse.ts supports an explicit per-lane weight. `FusionContributionV1.weight`
 *      already carries this — SearchRuntime's adapter emits `weight: 1` for every contribution,
 *      rrf-fuse.ts's adapter passes the caller-supplied weight through. This core does not invent
~~~

grade:  <!-- 13 36606d754621 -->

**C** `sveltekit-frontend/src/lib/server/retrieval/__tests__/rf7-09-bounded-live-replay.test.ts:1-60`

~~~
// @vitest-environment node
/**
 * RF7-09 — bounded LIVE replay (real Qdrant-sourced packetKey identities, not synthetic
 * fixtures), the prerequisite RF7-05/06/07 (production delegation to FusionCoreV1) is explicitly
 * gated behind. Requires a live Qdrant at QDRANT_URL (default 127.0.0.1:6333); skips gracefully
 * if unreachable rather than failing CI on an infra dependency.
 *
 * Scope: proves FusionCoreV1's fuseContributionsV1() numerically reproduces
 * rrf-fuse.ts::reciprocalRankFusion()'s real fusionScore on REAL production identity data for
 * the unweighted, no-tie case -- the scenario RF7-04's synthetic fixtures already predicted
 * would agree. Does NOT claim agreement for the two confirmed divergent scenarios (per-lane
 * weighting, tie-break) -- those remain real, documented differences a migration must design for
~~~

grade:  <!-- 13 3e9b560e32d9 -->

**D** `sveltekit-frontend/src/lib/server/retrieval/__tests__/rf7-09-bounded-live-replay.test.ts:51-106`

~~~
    // real-world shape this replay needs.
    const distinctByPacketKey = new Map<string, RealPoint>();
    for (const p of realPoints) if (!distinctByPacketKey.has(p.packetKey)) distinctByPacketKey.set(p.packetKey, p);
    const distinct = [...distinctByPacketKey.values()].slice(0, 10);
    expect(distinct.length).toBeGreaterThanOrEqual(5); // real data must actually have enough distinct identities to be meaningful

    const hits = distinct.map((p, index) => ({ packetKey: p.packetKey, rank: index + 1 }));
    const lanes = [{ lane: 'dense_768', hits }];

    const real = reciprocalRankFusion(lanes, {}, 60, 50);
    const contributions = projectRrfLanesToContributions(lanes);
    const fused = fuseContributionsV1(contributions);
~~~

grade:  <!-- 13 91e402499d3d -->

**E** `scripts/atlas/classify-rrf-callers-v1.mjs:101-160`

~~~
  'sveltekit-frontend/src/lib/server/retrieval/service.ts:455': ['LEGACY_COMPATIBILITY', 'File-level review confirms this is the legacy serv
  'sveltekit-frontend/src/lib/server/retrieval/types.ts:20': ['FEATURE_ONLY', 'RRF_WEIGHTS_BY_LANE_KIND type/constant definition only, not a
  'sveltekit-frontend/src/lib/server/retrieval/unified-orchestrator.ts:190': ['LEGACY_COMPATIBILITY', 'Own local RRF_LANE_WEIGHTS definition
  'sveltekit-frontend/src/lib/server/retrieval/unified-orchestrator.ts:535': ['LEGACY_COMPATIBILITY', 'Same module, own laneContribution com
  'sveltekit-frontend/src/lib/server/retrieval/unified-orchestrator.ts:552': ['LEGACY_COMPATIBILITY', 'Same module, dense_vector lane contri
  'sveltekit-frontend/src/lib/server/retrieval/unified-orchestrator.ts:564': ['LEGACY_COMPATIBILITY', 'TurboVec is retained as executor meta
  'sveltekit-frontend/src/lib/server/retrieval/unified-orchestrator.ts:594': ['LEGACY_COMPATIBILITY', 'Baseline flags this EXPLICIT_CANDIDAT
  'sveltekit-frontend/src/lib/server/retrieval/unified-orchestrator.ts:610': ['LEGACY_COMPATIBILITY', 'combineRRFLanes receives buildRrfLane
  'sveltekit-frontend/src/mcp/tools/repair_tools.ts:554': ['FEATURE_ONLY', 'MCP repair-tools feature calling rrf-fuse.ts\'s shared rrfFuse u
  'sveltekit-frontend/src/routes/api/admin/atlas/query/+server.ts:407': ['FEATURE_ONLY', 'Admin API route feature calling rrfFuse.'],
  'sveltekit-frontend/src/routes/api/admin/parents-atlas/actions/+server.ts:105': ['FEATURE_ONLY', 'Admin API route feature calling rrfFuse.
  'sveltekit-frontend/src/routes/api/rag/search-fused/+server.ts:124': ['FEATURE_ONLY', 'RAG search API route feature calling rrfFuse.recipr
~~~

grade:  <!-- 13 adbf788c74d5 -->

**F** `sveltekit-frontend/src/lib/server/retrieval/rrf-fuse.ts:101-160`

~~~
 * invariants without pretending this older envelope is already equivalent to
 * SearchRuntime Candidate:
 *   - one LOGICAL lane contributes at most one RRF vote per resolved identity;
 *   - dense_384/dense_768/TurboVec/Qdrant/cuVS/CAGRA aliases collapse to one
 *     semantic logical lane, preserving executor hits only as provenance;
 *   - distinct explicitly supplied canonical chunks remain distinct;
 *   - noncanonical identities remain lane/local-id scoped and observable.
 *
 * Full RF7 delegation remains separate because this function still supports
 * legacy weights and topology/authority/dispatcher lane vocabularies.
 */
export function reciprocalRankFusion(
~~~

grade:  <!-- 13 c60a00e0fa18 -->

**G** `sveltekit-frontend/src/lib/server/retrieval/__tests__/fusion-core-v1.test.ts:51-110`

~~~
    // Real rrf-fuse.ts: 1/(60+1) + 1/(60+2). Core: same sum via bestPerLane -> byCanonicalId.
    expect(fusedP1.fusionScore).toBeCloseTo(realP1.fusionScore, 12);
    expect(fusedP1.laneVotes).toHaveLength(2);
  });

  it('one-vote-per-lane: two hits in the SAME lane for one canonicalId only count the stronger one', () => {
    // Matches rrf-fuse.ts's "representative wins" semantics and SearchRuntime's RF6-SEMANTIC-VOTE-01
    // invariant -- multiple same-lane contributions for one identity must not sum.
    const contributions = projectRrfLanesToContributions([
      { lane: 'dense_768', hits: [{ packetKey: 'p1', rank: 1 }, { packetKey: 'p1', rank: 3 }] },
    ]);
    const fused = fuseContributionsV1(contributions);
~~~

grade:  <!-- 13 ca4f5f907ca6 -->

**H** `scripts/atlas/run-rrf-bounded-caller-replay-v1.mts:1-60`

~~~
];
const weightedLegacy = reciprocalRankFusion(weightedLanes, { dense_768: 0.75, bm42: 0.25 }, 60, 10);
const weightedCore = fuseContributionsV1(projectRrfLanesToContributions(weightedLanes), { k: 60 });
const weightedLegacyScores = new Map(weightedLegacy.map((candidate) => [candidate.packetKey, candidate.fusionScore]));
const weightedArithmeticEqual = weightedCore.every((candidate) => Math.abs((weightedLegacyScores.get(candidate.canonicalId) ?? NaN) - candid
const report = {
  schema: 'atlas.rrf-bounded-caller-replay.v1', generatedAt: new Date().toISOString(), mode: 'READ_ONLY',
  status: rankOrderEqual ? 'CALLER_REPLAY_ORDER_MATCH_PARTIAL' : 'CALLER_REPLAY_ORDER_MISMATCH',
  proofLevel: 'FIXTURE_PROVEN', authority: false, migrationAuthorized: false, writesPerformed: false, workspaceRevision: null,
  callers: [
    { caller: 'rrf-fuse.ts::reciprocalRankFusion', owner: 'LEGACY_COMPATIBILITY', weightPolicy: 'explicit unit weights', outputChecksum: che
    { caller: 'search-runtime.ts::fuseSearchRuntimeCandidates', owner: 'SearchRuntime', weightPolicy: 'canonical unweighted RRF', outputChec
~~~

grade:  <!-- 13 d35cf1fd81f9 -->

**I** `sveltekit-frontend/src/lib/server/retrieval/fusion-core-v1.ts:51-110`

~~~
 * Aggregates neutral `FusionContributionV1` rows into fused candidates using literature-standard
 * RRF: `contribution = weight / (k + rank)`, one vote per (canonicalId, logicalLane) pair (the
 * strongest contribution within a lane wins; weaker same-lane contributions for the same
 * canonicalId are dropped, never summed — this is the "one-vote-per-lane" invariant both existing
 * callers already independently enforce), summed across all lanes a canonicalId appears in.
 *
 * `k` defaults to `FUSION_CORE_RRF_K` (60, the literature-standard constant both existing callers
 * use) and is exposed only so tests can probe behavior at other values — production callers must
 * never override it silently; per this repo's RF7 invariant, `k=60` is load-bearing and must be
 * preserved verbatim through any future migration.
 *
 * Contributions with an empty `canonicalId` are dropped (they carry no identity to fuse on) —
~~~

grade:  <!-- 13 e17b79928ef7 -->

**J** `sveltekit-frontend/src/lib/server/retrieval/rrf-fuse.ts:151-210`

~~~
  // backend-local id, so they cannot cross-lane merge by accident.
  //
  // RF7-06: the cross-lane SUM itself is delegated to FusionCoreV1's fuseContributionsV1()
  // rather than accumulated by hand here. Each logicalGroup is already exactly one
  // (identityKey, logicalLaneName) winner (Phase 1 above resolved which executor hit
  // represents that lane), so projecting one FusionContributionV1 per group and letting
  // fuseContributionsV1 recompute `weight / (k + rank)` per group reproduces
  // group.representativeContribution's own formula bit-for-bit (same k, same rank, same
  // weight) before summing across lanes -- proven equivalent for the real-data case by
  // RF7-09's live replay, and true by construction for the weighted/multi-lane cases RF7-09
  // did not exercise, since fuseContributionsV1's "one vote per (canonicalId, logicalLane)"
  // step is a no-op here (this loop never emits two contributions for the same
~~~

grade:  <!-- 13 e6bf633ec19c -->

## 14. local-llm-offload-ownership (train)

> **Still open**: no exhaustive prose-level sweep of every `docs/` markdown file was done (only the executable-reference pattern above) — narrative docs that merely *mention* "gemma4-offload" by name were not touched, consistent with proposal.md's non-goal of not rewriting historical material. Non-`docs/`, non-`src/`, non-`scripts/` surfaces (e.g. any config outside the two `.mcp.json` files already checked) remain unswept. This is what still blocks Phase 4 (alias removal) with full confidence.

**A** `sveltekit-frontend/scripts/validate/full-system.mjs:1101-1160`

~~~
  { id: 'G29', tier: 0, name: 'drizzle:destructive-pending', fn: G29, fatal: false },

  // T1 — local-llm-offload MCP server (Claude Code/OpenCode -> local llama-server routing;
  // registered under the compatibility key "gemma4-offload", see LOCAL-LLM-OFFLOAD-OWNERSHIP-01).
  { id: 'G30', tier: 1, name: 'mcp:local-llm-offload-handshake', fn: G30, fatal: false },
  { id: 'G31', tier: 1, name: 'mcp:local-llm-offload-roundtrip', fn: G31, fatal: false },

  // T0 — db-inspection-tools.ts must contain zero write verbs (Phase B).
  { id: 'G33', tier: 0, name: 'mcp:db-inspection-readonly',  fn: G33, fatal: true  },

  // T0 — no z.record(<single-arg>) in MCP tool schemas (zod 4 requires 2 args).
  { id: 'G34', tier: 0, name: 'mcp:zod-record-two-arg',      fn: G34, fatal: true  },
~~~

grade:  <!-- 14 12a11d5449ed -->

**B** `scripts/atlas/audit-mutation-site-census-v1.mjs:1-60`

~~~
 * that enclosing function) is then checked by targeted, function-NAME-scoped
 * rg search — not file/module-name search, which is what produced this
 * session's two false positives. Every reachability claim in the receipt
 * cites the exact caller file; nothing is inferred from cooccurrence.
 *
 * CANDIDATE_FILES is the union of every file this session's manual
 * investigation and the two Drizzle-writer sweeps (INSERT/UPDATE literal-SQL
 * grep, then `.insert|update(atlasPackets)` ORM grep) surfaced as touching
 * atlas_packets or atlas_packet_registry from live application code
 * (sveltekit-frontend/src). Standalone scripts/ candidates from the v1 gate
 * are NOT re-audited here at AST granularity -- they remain classified by
 * the v1 receipt's heuristic (package.json / cron-chain reachability), which
~~~

grade:  <!-- 14 2b292245e867 -->

**C** `scripts/atlas/build-mcp-tool-registry-index.mjs:1-60`

~~~
 *
 * Builds a ranked Parent Atlas markdown index from:
 *   - docs/reports/mcp-tool-ontology.json
 *   - docs/reports/mcp-tool-manifest-packets.json
 *
 * The report is intentionally read-only. It summarizes the live TRACE tool
 * surface and the static MCP / gRPC manifest surface into one navigable index.
 *
 * Optional local-LLM summarization (repo_summarize, canonical tool of the
 * local-llm-offload MCP -- currently Ornith 1.5 9B on llama-server :8090; the
 * script filename/process key stays "gemma4-offload-mcp.mjs" as a temporary
 * compatibility alias, see LOCAL-LLM-OFFLOAD-OWNERSHIP-01) is used when that
~~~

grade:  <!-- 14 2b6584f0cb55 -->

**D** `sveltekit-frontend/scripts/validate/full-system.mjs:901-960`

~~~
    }
    return pass(`${pending.length} pending, no destructive ops`);
  }
  return warn(`${findings.length} destructive op(s) in undocumented pending SQL: ${findings.slice(0, 3).join(' | ')}${findings.length > 3 ? 
}

/**
 * G30 — local-llm-offload MCP stdio server: spawn + initialize handshake.
 *
 * Boots `scripts/mcp/gemma4-offload-mcp.mjs` (canonical capability identity
 * is "local-llm-offload"; the filename and process registration key are a
 * temporary compatibility alias, see LOCAL-LLM-OFFLOAD-OWNERSHIP-01) as a
~~~

grade:  <!-- 14 30e2f3a78377 -->

**E** `scripts/atlas/audit-tasks-md-evidence-links-v1.mjs:1-60`

~~~
#!/usr/bin/env node
/**
 * Interim, read-only evidence-link spot check for a tasks.md file (validation
 * record item 44 -- "all completed items above have linked reports, not
 * merely code existence"). Run as an interim check, not a final checkoff:
 * the validation record's own checkbox stays unchecked until a full pass is
 * done deliberately, per operator instruction.
 *
 * Groups each `- [x] TASK-ID —` bullet with its full indented continuation
 * text (up to the next top-level `- [ ]`/`- [x]` bullet or a blank line
 * followed by a heading), then checks whether that full block cites at
 * least one of: a docs/reports/*.json path, a source file path in backticks
~~~

grade:  <!-- 14 3520d38d7389 -->

**F** `sveltekit-frontend/scripts/mcp/gemma4-offload-mcp.mjs:1-60`

~~~
//   GET  /health
//   POST /v1/chat/completions
//
// Model identity is deliberately NOT hardcoded here — the launcher/runtime
// contract owns which model is loaded (currently Ornith 1.5 9B on :8090; was
// Gemma4 historically, will change again). This file's job is capability
// routing (repo-audit-only, bounded, evidence-grounded), not model selection.
// See LOCAL-LLM-OFFLOAD-OWNERSHIP-01 for the naming migration this file is
// mid-way through: canonical MCP capability identity is "local-llm-offload";
// "gemma4-offload" (this filename, the process registration key, and the
// gemma4_* tool names below) is a temporary compatibility alias, not the
// source of truth for what model is running.
~~~

grade:  <!-- 14 4697058dd7a0 -->

**G** `sveltekit-frontend/scripts/mcp/gemma4-offload-mcp.mjs:351-410`

~~~

// ── tool implementations ──────────────────────────────────────────────
//
// Canonical capability identity: local-llm-offload. Canonical tool names:
//   repo_report_answer, repo_chat, repo_summarize, repo_classify, repo_llm_health
// Deprecated compatibility aliases (kept until caller census = 0, per
// LOCAL-LLM-OFFLOAD-OWNERSHIP-01 phase 4):
//   gemma4_chat -> repo_chat
//   gemma4_summarize -> repo_summarize
//   gemma4_classify -> repo_classify
//   gemma4_health -> repo_llm_health
// Every alias below delegates to the exact same implementation as its
~~~

grade:  <!-- 14 7046b072359d -->

**H** `sveltekit-frontend/scripts/index-codebase-fast.mjs:301-360`

~~~
  '.svelte-error-fixes-backup', 'qdrant-windows', 'vscode-extension',
  // 2026-08-09: docker build context (48.5K files, no source) + untracked sites/
  // mirror (18.9K files) — neither is codebase source; walking them added
  // 10+ min of noise to every refresh and polluted the graph with non-source nodes.
  'docker', 'sites',
  // 2026-08-09: neschrom97/cards/ alone is 8,170 non-source JSON packet/card
  // data artifacts (NES/CHR97 cards, not code) — same class of noise as
  // .opencode/cards/ (already excluded via .opencode above).
  'neschrom97',
  // 2026-08-09: THE ACTUAL ROOT CAUSE of the multi-minute "stall" at a fixed
  // file-count checkpoint, found via slow-file instrumentation — Python
  // virtualenvs (root-level .venv/.venv-cu130/.venv-gemma4, and nested ones
~~~

grade:  <!-- 14 9bdaf4f78401 -->

**I** `scripts/atlas/audit-tasks-md-evidence-links-v2.mjs:1-60`

~~~
/**
 * Task-ID-aware evidence-link checker for a tasks.md file (validation record
 * item "All completed items above have linked reports, not merely code
 * existence"). Supersedes audit-tasks-md-evidence-links-v1.mjs's task-ID
 * detection ONLY -- v1 is left in place unmodified (archive-not-delete
 * convention; other callers may still reference it) and this is a new,
 * additive file, not an edit to it.
 *
 * v1's block parser grouped every `- [x] <first-word>` bullet as a "task ID",
 * so generic prose bullets ("Classify the ten live...", "Keep source
 * lineage...") and bare numbered-list items ("13 Re-run the cohort audit...")
 * were counted as unevidenced task IDs even though they were never meant to
~~~

grade:  <!-- 14 dbdffda9c62e -->

**J** `sveltekit-frontend/scripts/synth/run-loop.mjs:1-60`

~~~
/**
 * run-loop.mjs — Gemma4 ⇄ MCP synthesis loop (Phase C)
 *
 * Orchestrates the 5-lane retrieval+synthesis pipeline:
 *
 *   Lane 1  Retrieval         TRACE MCP (kag_search, expand_neighborhood, …)
 *   Lane 2  Graph analysis    Neo4j-backed PageRank + topology lookups via TRACE
 *   Lane 3  Rerank + KAG      gemma4-offload reranks; web_search fallback
 *   Lane 4  Synthesis         single Gemma4 shot → markdown brief
 *   Lane 5  Handoff           file path printed for Claude Code to read
 *
 * Each lane writes its artifact to scratch/synthesis-runs/<ts>/<lane>.json
~~~

grade:  <!-- 14 de659cffbec3 -->

## 15. manual-migration-reconciliation (train)

> Register the selected feature-registry owner in the sidecar/journal decision record only after the migration baseline and schema shape are approved.

**A** `scripts/atlas/audit-packet-chunk-lineage-migration-owner-v1.mjs:251-310`

~~~
else if (sidecarEntry && text(sidecarEntry.status) === 'applied') ownerClassification = 'MANUAL_SIDECAR_OWNER_REGISTERED_APPLIED';
else if (journalMatches.length > 0) ownerClassification = 'JOURNAL_OWNER_CONFLICT_REVIEW';

const blockers = [];
if (!migrationSql) blockers.push('MIGRATION_SQL_MISSING');
if (!prerequisitesPresent) blockers.push('PREREQUISITE_RELATION_MISSING');
if (!writerContractPresent) blockers.push('WRITER_CONTRACT_MISSING');
if (!dryCanaryPresent) blockers.push('CANARY_HARNESS_MISSING');
if (journalMatches.length > 0) blockers.push('JOURNAL_OWNER_CONFLICT');
if (!sidecarEntry) blockers.push('SIDECAR_MANIFEST_REGISTRATION_MISSING');
if (live.drizzleLedger.relationPresent && Number(live.drizzleLedger.rowCount ?? 0) === 0) blockers.push('LIVE_DRIZZLE_LEDGER_EMPTY');
if (historicalProofClaimsApply && !live.relationPresent) blockers.push('HISTORICAL_APPLY_PROOF_CONFLICTS_WITH_CURRENT_LIVE_SCHEMA');
~~~

grade:  <!-- 15 09ff51bababa -->

**B** `scripts/atlas/audit-stale-migration-provenance-v1.mjs:101-160`

~~~
    executionHistory,
    migrationRegistration: {
      journalTag,
      exactJournalTagPresent: journalTags.has(journalTag),
      sidecarStatus: registryStatus,
      appliedBy: registryEntry?.appliedBy ?? null,
      appliedAt: registryEntry?.appliedAt ?? null,
    },
    reviewDisposition: observed.label === 'NO_OBJECTS_PARSED'
      ? 'SQL_SOURCE_HASHED_BUT_TARGET_NAMES_NOT_EXTRACTED_MANUAL_SOURCE_REVIEW_REQUIRED'
      : observed.label === 'PARTIAL'
        ? 'PARTIAL_OBJECT_PRESENCE_ONLY_CATALOG_IDENTITY_AND_DEFINITION_PARITY_UNVERIFIED'
~~~

grade:  <!-- 15 253829475817 -->

**C** `sveltekit-frontend/scripts/validate/full-system.mjs:851-910`

~~~
  // and the newer `server.registerTool(...)` shape; count both.
  const toolCount = (src.match(/server\.(?:tool|registerTool)\(/g) ?? []).length;
  if (toolCount < 2) return fail(`only ${toolCount} tool registrations — expected ≥2 (db.schema_overview, db.table_inspect)`);

  return pass(`${toolCount} tools, 0 write verbs`);
}

/**
 * G29 — destructive-SQL detector for pending Drizzle migrations.
 *
 * `drizzle-kit migrate` will happily run a DROP TABLE that wipes prod data
 * if it lands in a numbered SQL file. This gate scans every migration in
~~~

grade:  <!-- 15 493493fb1740 -->

**D** `scripts/atlas/audit-atlas-migration-owners.mjs:51-110`

~~~
    table: 'feature_registry',
    sourceKind: 'journal_chain',
    sql: [
      'drizzle/0024_nebulous_mongoose.sql',
      'drizzle/0025_yellow_tony_stark.sql',
    ],
    manifestSql: ['drizzle/0024_nebulous_mongoose.sql'],
    // The journaled owner is the 0024 base table plus the 0025 additions.
    // The October draft is a consolidated snapshot of that resulting shape;
    // the May proposal is a separate, incompatible hierarchy proposal.
    competingSql: ['drizzle/manual/proposed_20260530_task_semantic_packets.sql'],
    drizzle: ['src/lib/server/db/schema/feature-registry.ts'],
~~~

grade:  <!-- 15 5416556229ae -->

**E** `scripts/atlas/audit-atlas-migration-owners.mjs:101-160`

~~~
      'idx_svg_glyphs_source_ref',
      'idx_svg_glyphs_glyph_id',
      'idx_svg_glyphs_glyph_type',
    ],
  },
  // TypeScript declaration with no DDL owner anywhere in drizzle/.
  {
    id: 'feature_registry_vectors',
    table: 'feature_registry_vectors',
    sourceKind: 'drizzle_declaration',
    sql: [],
    drizzle: ['src/lib/server/db/schema/feature-registry-vectors.ts'],
~~~

grade:  <!-- 15 696ed2d61d93 -->

**F** `scripts/atlas/audit-packet-chunk-lineage-migration-owner-v1.mjs:301-360`

~~~
} else if (ownerClassification === 'MANUAL_SIDECAR_OWNER_REGISTERED_UNAPPLIED' && !live.relationPresent) {
  status = 'MIGRATION_OWNER_REGISTERED_APPLY_STILL_GATED';
  firstBlocker = blockers.find((value) => value !== 'SIDECAR_MANIFEST_REGISTRATION_MISSING') ?? 'EXPLICIT_OPERATOR_APPLY_AUTHORIZATION_REQUI
  nextGate = 'PACKET-CHUNK-LINEAGE-DISPOSABLE-MIGRATION-PROOF-02';
} else if (live.relationPresent && liveShape.missingColumns.length === 0 && liveShape.missingConstraints.length === 0 && liveShape.missingIn
  status = 'LIVE_RELATION_SHAPE_ALIGNED_OWNER_RECONCILIATION_REQUIRED';
  firstBlocker = !sidecarEntry ? 'SIDECAR_MANIFEST_REGISTRATION_MISSING' : null;
  nextGate = 'CURRENT-EXECUTION-LINEAGE-CLOSURE-02';
}

const report = {
  schema: 'atlas.packet-chunk-lineage-migration-owner.v1',
~~~

grade:  <!-- 15 8a3eae61757a -->

**G** `scripts/atlas/plan-migration-baseline-decision-v1.mjs:1-60`

~~~
 * This consumes existing inventory/owner receipts and records an explicit
 * review baseline. It never changes a migration ledger, schema, or SQL file.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const reportPath = path.join(root, 'docs/reports/migration-baseline-decision-v1.json');
const inputPaths = {
  inventory: path.join(root, 'docs/reports/migration-inventory-classification-v1.json'),
  owner: path.join(root, 'docs/reports/feature-registry-owner-decision-v1.json'),
~~~

grade:  <!-- 15 922eab14e350 -->

**H** `scripts/atlas/feature-registry-baseline-gate.mjs:1-60`

~~~
  const liveAbsent = owner.live?.tablePresent === false;
  const ledgerUnreconciled = owner.live?.migrationLedgersReconciled === false;
  const status = disposableProven && liveAbsent && ledgerUnreconciled && missingRegistration
    ? 'BASELINE_PROVEN_LIVE_APPLY_BLOCKED'
    : 'BASELINE_REVIEW_REQUIRED';
  const report = {
    schema: 'atlas.feature-registry-baseline-admission.v1',
    updatedAt: new Date().toISOString(),
    status,
    evidence: {
      disposablePostgres: { status: disposable.status, report: path.relative(root, paths.disposable).replaceAll('\\', '/') },
      ownerDecision: { status: owner.status, report: path.relative(root, paths.owner).replaceAll('\\', '/') },
~~~

grade:  <!-- 15 b0ba89f18576 -->

**I** `scripts/atlas/plan-migration-baseline-decision-v1.mjs:51-110`

~~~
        action: 'ROW_BY_ROW_OWNER_RECONCILIATION_REQUIRED',
      },
    },
    canonicalOwnerDecision: {
      featureRegistry: {
        status: owner.status,
        candidate: owner.canonicalOwnerCandidate ?? null,
        applyDecision: owner.applyDecision ?? 'BLOCKED_UNTIL_BASELINE_APPROVAL',
        live: owner.live ?? null,
        competingDefinitions: owner.competingDefinitions ?? [],
      },
      migrationLedger: {
~~~

grade:  <!-- 15 db6bb120ad54 -->

**J** `sveltekit-frontend/drizzle/manual/20261013_feature_registry_DRAFT.sql:1-38`

~~~
-- DRAFT — NOT APPLIED. For review only.
-- Purpose: create public.feature_registry, which the Drizzle schema declares
-- (src/lib/server/db/schema/feature-registry.ts) but PostgreSQL 18.4 legal_ai_db does not have
-- (postgres-contract-mirrors audit 2026-10-14: LIVE_TABLE_MISSING, 15 columns and 1 index).
--
-- Not included, on purpose:
--   * atlas_workspace_events, atlas_workspace_event_participants, atlas_workspace_heads.
--     Owner: drizzle/manual/20260916_workspace_event_head_v1.sql (planned_sidecar). That file
--     requires a migration-owner review and a disposable Postgres readback canary before apply.
--     Duplicating its DDL here would create a second owner.
--   * feature_tasks and agent_progress_log (same schema file; not reported by the audit).
--
~~~

grade:  <!-- 15 f6186df86053 -->

## 16. parent-atlas-ace-bitfrost-cache-correctness (train)

> Consume qualified descriptors through the existing ACE/BitFrost residency owner only after its source/representation/graph/device gates pass. This containment is not production residency, cross-model cache reuse, or repository-wide cache qualification. Source-revision writes remain deferred under the post-P20 rule.

**A** `scripts/atlas/reconcile-promotion-critical-owners-v1.mjs:101-160`

~~~
    competitors: [
      ['parent-atlas-ace-bitfrost-cache-correctness', ROLE.CACHE, 'Cache/prefill correctness supports ACE but does not own source/context tr
      ['parent-atlas-ace-radix-residency', ROLE.CACHE, 'Residency/radix ordering is derived hot-state behavior.'],
      ['parent-atlas-neural-prefill-encoder', ROLE.COMPATIBILITY_LAYER, 'Prefill consumes ContextManifest identity; it must not replace ACE/
    ],
    blockingIfOwnerMissing: true,
    reason: 'ACE coordinates context admission but is not canonical source storage.',
  },
  {
    resource: 'BITFROST_RESIDENCY_CACHE',
    selectedOwnerChange: 'parent-atlas-ace-rlm-bitfrost-integration',
    selectedOwnerArtifact: 'BitFrost/Valkey revision-qualified hot residency/cache',
~~~

grade:  <!-- 16 4f90713fcd4d -->

**B** `sveltekit-frontend/src/lib/server/atlas/residency/packet-glyph-v1.ts:1-60`

~~~
 * Owner Per Capability" governance rule — do not add a competing owner without
 * updating this table and the governing OpenSpec change):
 *
 * | Primitive              | Owns                                                        |
 * |-------------------------|--------------------------------------------------------------|
 * | CUB (radix sort/partition/compact) | BitFrost cache/tensor-materialization reorganization — required oracle baseline for ACE-RADIX-01 |
 * | cuTile                  | Challenger only, gated behind CUB — never introduced merely to have a custom kernel |
 * | cuBLASLt                | Dense candidate scoring / batched projection linear algebra (NOT ACE ranking) |
 * | cuGraph                 | PageRank/PPR/Leiden/BFS/SSSP (existing NetworkX↔cuGraph parity pipeline) |
 * | cuVS                    | ANN semantic search (exact + CAGRA) — existing retrieval lane |
 * | ACE/BitFrost             | Admission, residency, cache-tier promotion policy — sole legitimate consumer of ResidencySortKeyV1/PacketGly
 * | SOM                     | Experimental representation/routing only — never retrieval truth |
~~~

grade:  <!-- 16 67514ce2b410 -->

**C** `scripts/atlas/test-ace-gpu-tile-synthesis.mjs:101-160`

~~~
      ];
    })(),
  ]);

  assert.equal(ordinalMappings.size, 2);
  assert.equal(typedAdjacency.length, 1);
  assert.equal(featureSlices.buffer.length, 1536);

  // 5. Enforce BitFrost Token FSM Slot Transitions and Procedural Cache Keying
  const fsm = new BitFrostTokenFsmManagerV1({ tokenBudget: 1024 });

  // Verify procedural cache key: (model_name, artifact_checksum, representation_revision)
~~~

grade:  <!-- 16 6c6995619ab5 -->

**D** `sveltekit-frontend/scripts/atlas/verify-bitfrost-valkey-live-v1.mts:1-60`

~~~
/**
 * Real Valkey verification for the existing BitFrost cache owner.
 *
 * Default mode is read-only: reports eviction policy, memory ceiling, DB key count,
 * and bounded counts for the existing BitFrost packet/heat namespaces.
 * --smoke-write writes one revisioned synthetic ACE fixture through the production
 * BitFrost writer, reads it back through the production reader, and gives it a short TTL.
 * --lru-test is restricted to an explicitly configured, empty loopback test instance
 * on a non-default port. It never changes server configuration or touches shared :6379.
 */
import { Redis } from 'ioredis';
import { createHash, randomUUID } from 'node:crypto';
~~~

grade:  <!-- 16 7a00f6e1a1d6 -->

**E** `sveltekit-frontend/src/lib/server/atlas/cache/bitfrost-residency-warming-v1.ts:1-60`

~~~
 * repo's existing owner-composition discipline (BitFrost is a cache, not a
 * retrieval executor).
 */

import type { Redis } from 'ioredis';
import {
  admitCachedAcePacketV3,
  aceCacheExpectationV3Schema,
  verifyAcePacketV3,
  type AceCacheExpectationV3,
  type AcePacketV3,
} from '@deeds/parent-atlas';
~~~

grade:  <!-- 16 7e03a5665dfc -->

**F** `sveltekit-frontend/src/lib/server/atlas/cache/bitfrost-token-fsm-v1.ts:651-676`

~~~
}

/**
 * Enforces procedural memory boundaries: FSM token states, residency descriptors,
 * and context plans are cached in BitFrost/Valkey keyed by (model_name, artifact_checksum, representation_revision).
 * Strictly guarantees that no hidden thoughts, KV cache tensors, or raw prompt buffers are persisted.
 */
export function buildBitFrostProceduralDescriptorV1(
  input: BitFrostProceduralKeyInputV1
): BitFrostProceduralDescriptorV1 {
  return {
    schema: 'atlas.bitfrost-procedural-descriptor.v1',
~~~

grade:  <!-- 16 82b275aa5df3 -->

**G** `scripts/atlas/reconcile-promotion-critical-owners-v2.mjs:401-460`

~~~
    { changeId: 'parent-atlas-neural-prefill-encoder', classification: ROLE.COMPATIBILITY_LAYER },
    { changeId: 'parent-atlas-ace-bitfrost-cache-correctness', classification: ROLE.CACHE },
  ],
  evidenceRefs: ['docs/reports/ace-live-dry-input-readiness-v2.json'],
  blocksPromotion: false,
  blockers: [aceFinding?.firstBlockingInvariant],
});

addResource({
  resource: 'BITFROST_RESIDENCY_CACHE',
  coordinationChange: 'parent-atlas-ace-rlm-bitfrost-integration',
  canonicalOwnerArtifact: 'BitFrost/Valkey revision-qualified cache/residency state only',
~~~

grade:  <!-- 16 8d7f2fad8680 -->

**H** `scripts/atlas/build-retrieval-executor-compatibility-workboard-v1.mjs:101-160`

~~~
    role: 'analyze-this coordinator and cross-lane compatibility receipts',
    state: 'WIRED',
    promotion: 'BLOCKED_BY_LINEAGE',
    evidence: [
      'docs/reports/analyze-this-adapters-v1.json',
      'sveltekit-frontend/src/lib/server/retrieval/analyze-this-coordinator.ts',
    ],
    blocker: 'CURRENT_SOURCE_AUTHORITY',
  },
  {
    owner: 'parent-atlas-ace-bitfrost-cache-correctness',
    role: 'revisioned ACE/BitFrost metadata cache boundary',
~~~

grade:  <!-- 16 8fb5c6b306e5 -->

**I** `scripts/atlas/prove-bitfrost-invalidation-owner-v1.mjs:201-260`

~~~
          reason: 'Uses the correct, confirmed-live key shape (bifrostKey.semantic.packet/feature) via a proper shared constructor -- but ha
        },
        'cache/atlas-reward-cache.ts::invalidateBitfrostPacket': {
          classification: 'CANONICAL_OWNER (invalidator, NEW this gate)',
          realCallers: ['the 4 DELEGATE call sites above, post-fix'],
          liveReachable: 'same reachability as its callers (none of the 4 delegates are currently triggered by a live production Postgres-mu
          keyShape: ['bifrost:sem:packet:{packet_key}', 'bitfrost:summary:packet:v1:{packet_key}', 'bifrost:sem:feature:{feature_id} (when f
        },
        'cache/cache-invalidation.ts (checkAndInvalidate + friends)': {
          classification: 'COMPATIBILITY (unrelated concern, flagged not fixed)',
          realCallers: 'not audited in this gate',
          reason: 'Digest-based schema/model-level invalidation, a different concern than packet-level BitFrost invalidation. Also uses a no
~~~

grade:  <!-- 16 cdbf73c338ec -->

**J** `scripts/atlas/audit-parent-atlas-concept-fabric-v1.mjs:101-160`

~~~
    canonicalOwnerSummary: {
      sourceAndIdentity: 'PostgreSQL packet/chunk/source-revision tables',
      observations: '8095 Tree-sitter, AST-grep, bounded NLP/LangExtract adapters',
      denseRepresentation: 'EmbeddingGemma semantic_768',
      retrievalExecution: 'Go Retrieval/SearchRuntime with Postgres/Qdrant/GPU projections',
      graphProjection: 'Neo4j persistence plus NetworkX JSON interchange/CPU oracle',
      contextAssembly: 'ACE ContextManifest and token-aware packers',
      residency: 'BitFrost/Valkey revision- and checksum-addressed cache',
    synthesis: 'llama-server :8090, observed model selected by runtime policy',
    },
    existingPipelineOwners: {
      externalDocsAcquisition: 'scripts/docs-atlas/crawl-okf-dev-docs.mts (Firecrawl -> BeautifulSoup/fetch fallback; Zod-validated records)
~~~

grade:  <!-- 16 f38d9bec6e11 -->

## 17. parent-atlas-ace-rlm-bitfrost-integration (train)

> ACE-FEATURE-SOURCE-QUERY-01 after the production bridge and feature contracts pass, consume query/candidate features through that same adapter and replay manifest identity, ordinal membership, and missing/stale input rejection. Do not create another SearchRuntime, feature store, or ContextManifest compiler.

**A** `experiments/atlas-helper-proofs/agentic_integration_gates.py:1-52`

~~~
"""Fail-closed integration handoff contracts; NO production service calls.

TODO(real owner): attach real SourceExecution, SymbolRegistry, OaK, SearchRuntime,
ContextManifest and durable DAG adapters only after tests and approvals.
"""
from hashlib import sha256
import json

def _digest(value):
    return "sha256:"+sha256(json.dumps(value,sort_keys=True,separators=(",",":"),allow_nan=False).encode()).hexdigest()

def lineage_handoff(membership, parser_state, ast_match):
~~~

grade:  <!-- 17 0580f2101b6b -->

**B** `sveltekit-frontend/src/lib/server/atlas/retrieval/query-adaptive-feature-compiler.ts:51-110`

~~~
  features: QueryAdaptiveFeatureRowV1['features'];
  evidenceRefs?: string[];
}

export type SearchRuntimeQasFeatureResolver = (
  candidate: SearchRuntimeQasCandidate,
) => SearchRuntimeQasFeatureContext | null | undefined;

export interface SearchRuntimeQasAdapterRejection {
  packetKey: string;
  reason:
    | 'MISSING_CANONICAL_ID'
~~~

grade:  <!-- 17 341137951491 -->

**C** `sveltekit-frontend/src/lib/server/atlas/retrieval/search-runtime-adapter.ts:1-60`

~~~
  type SearchRuntimeQasAsyncFeatureSources,
} from './search-runtime-qas-feature-resolver.js';
import {
  materializeCandidateFeatureSnapshotWithOrdinalMapFromQasRowsV1,
  type CandidateFeatureLaneV1,
} from '../features/retrieval-router-to-candidate-feature-snapshot-v1.js';
import { produceCandidateFeatureMatrixFromSnapshotV1 } from '../orchestration/atlas-pipeline-stage-contracts-v1.js';
import {
  buildAceContextManifestAdmissionV1,
  retrievalCacheIdentityFromAceManifestV1,
} from '../context/ace-context-manifest-admission-v1.js';
import { buildAceTopRetrievalQueryHash } from '$lib/server/cache/ace-top-retrieval-cache.js';
~~~

grade:  <!-- 17 3ce710945fb3 -->

**D** `sveltekit-frontend/scripts/atlas/ace-feature-source-owner-live-proof-v1.mts:151-210`

~~~

  const missingCount = ownerCensus.filter((e) => e.status === 'MISSING').length;
  const status = resolverOutcome.threw && missingCount > 0
    ? 'STATIC_OWNER_SURFACE_PROVEN_LIVE_CANDIDATES_BOUND_FEATURE_CONTEXT_OWNER_MISSING'
    : 'ACE_FEATURE_SOURCE_OWNER_UNEXPECTED_STATE';

  const report = {
    schema: 'atlas.ace-feature-source-owner-live-proof.v1',
    generatedAt: new Date().toISOString(),
    status,
    summary: 'The ACE production-source composition boundary (createSearchRuntimeAceProductionSourceAdapterV1 -> createSearchRuntimeAceResol
    searchRuntimeSearchWriteSideEffectFinding: 'SearchRuntime.search() (src/lib/server/retrieval/search-runtime.ts) always calls recordPromo
~~~

grade:  <!-- 17 4807e99cf2c5 -->

**E** `scripts/atlas/reconcile-promotion-critical-owners-v1.mjs:101-160`

~~~
      ['parent-atlas-neural-prefill-encoder', ROLE.COMPATIBILITY_LAYER, 'Prefill consumes ContextManifest identity; it must not replace ACE/
    ],
    blockingIfOwnerMissing: true,
    reason: 'ACE coordinates context admission but is not canonical source storage.',
  },
  {
    resource: 'BITFROST_RESIDENCY_CACHE',
    selectedOwnerChange: 'parent-atlas-ace-rlm-bitfrost-integration',
    selectedOwnerArtifact: 'BitFrost/Valkey revision-qualified hot residency/cache',
    selectedOwnerRole: ROLE.CACHE,
    competitors: [
      ['parent-atlas-ace-bitfrost-cache-correctness', ROLE.COMPATIBILITY_LAYER, 'Cache correctness/change ledger; selected runtime remains c
~~~

grade:  <!-- 17 4f90713fcd4d -->

**F** `scripts/atlas/audit-qas-owner.mjs:51-110`

~~~
  generatedAt: new Date().toISOString(),
  status: 'OWNER_AUDIT_PARTIAL',
  canonicalQasOwner: owners.qasSampler.owner,
  bundleReference: exists('parent-atlas-qas-bundle') ? 'REFERENCE_ONLY' : 'NOT_PRESENT',
  owners,
  missingRequired: [
    'revision-qualified QAS candidate feature input',
    'live CandidateFeatureMatrixRowV1 producer invocation',
    'exact SearchRuntime promotion adapter and recall baseline',
    'SOM/domain route binding',
    'QAS receipt to existing Kanban recommendation linkage',
    'ContextManifest/ExecutionReceipt linkage',
~~~

grade:  <!-- 17 8eadcf5cecb6 -->

**G** `sveltekit-frontend/scripts/atlas/ace-feature-source-owner-live-proof-v1.mts:1-60`

~~~
// ACE-FEATURE-SOURCE-OWNER-01 (parent-atlas-retrieval-lineage-dag-convergence).
//
// Read-only owner census + bounded composition canary for the ACE production-source boundary.
// This script does NOT invent a new SearchRuntime, CandidateOrdinal owner, or feature-context
// owner. It composes only pre-existing, already-implemented functions:
//   materializeCandidateOrdinalMap (canonical-candidate-v1.ts)
//   createSearchRuntimeAceProductionSourceAdapterV1 (search-runtime-ace-production-source-adapter-v1.ts)
//
// IMPORTANT deviation from a literal "call SearchRuntime.search()" canary, recorded as a finding
// below rather than silently worked around: SearchRuntime.search() (src/lib/server/retrieval/
// search-runtime.ts) is NOT read-only -- it unconditionally fires recordPromotionIntent() (writes
// to the promotion outbox table) and logExposureEvents() (writes to the recommendation ledger) as
~~~

grade:  <!-- 17 a4148bb3614b -->

**H** `sveltekit-frontend/src/lib/server/ace/context-compiler.parent-atlas.ts:201-260`

~~~
  feature_id?: string;
  source_refs?: string[];
  candidates: ContextCandidate[];
  policy: ContextSelectionPolicy;
  now?: Date;
  rlm_trace_id?: string;
  rlm_depth?: number;
  rlm_subcalls?: number;
  rlm_cache_hits?: number;
  rlm_cache_misses?: number;
  ace_playbook_revision?: string;
  ordinal_map_checksum?: string;
~~~

grade:  <!-- 17 ac16123c1e14 -->

**I** `scripts/atlas/lib/audit-feature-runtime-wiring-v1.mjs:1-60`

~~~
    check('LIVE_CACHE_HINT_PROVIDER', /cachedPacketHints\s*:/.test(workflow??'') || /centroidCandidateHint\s*:/.test(workflow??'') ? 'CALLSI
    check('ROUTE_ACE_MANIFEST_PATH', contains(route,'contextManifestShadow') && contains(workflow,'adapter.searchWithAceManifest(') ? 'SOURC
    check('CANONICAL_PROFILE_PROVIDER',src('provider')?'FILE_PRESENT_NOT_AUTHENTICATED':'BLOCKED','Local provider file presence only','Bind 
    check('FEATURE_DECOMPOSITION',src('featureDictionary')?'FILE_PRESENT':'BLOCKED','Feature proposal dictionary','Connect proposal IDs to a
    check('FEATURE_TOPFILES_BRIDGE',src('featureBridge')?'FILE_PRESENT_NOT_WIRED':'BLOCKED','TopFiles bridge','Use existing ranking owner an
    check('ORF_ROW_READER_OWNER',src('orfRowReader')?'OWNER_PRESENT':'BLOCKED','Persisted ORF exact-gate reader file presence','Inspect its 
    check('ORF_ROW_READER_PRODUCTION_CALLER',contains(src('provider'),'readOrfRowsForCandidateMapV1')||contains(src('workflow'),'readOrfRows
    check('CENTROID_CROSSWALK',src('centroidCrosswalk')?'FILE_PRESENT_DIAGNOSTIC_ONLY':'BLOCKED','Centroid exemplars may only route','Do not
    check('ACE_ASSEMBLER_CACHE_READ',hasCacheRead(aceAssembler)?'CACHE_READ_REFERENCE_PRESENT':'NO_CACHE_READ_PATH_IN_ASSEMBLER','Static sca
    check('PRODUCTION_ACE_PROMPT_CACHE',hasCacheRead(productionAce)&&contains(productionAce,'aceTopologicalKagKey')?'SOURCE_PATH_PRESENT':'N
    check('PRODUCTION_ACE_CACHE_REVISION_BINDING',hasCompleteRevisionBinding?'REVISION_FIELDS_PRESENT':hasSourceWorkspaceBinding&&hasGraphRe
    check('LEGACY_ACE_CARD_REVISION_BINDING',contains(legacyAceQueryRouter,'source_revision')&&contains(legacyAceQueryRouter,'workspace_revi
~~~

grade:  <!-- 17 dc258379e986 -->

**J** `sveltekit-frontend/src/lib/server/ace/context-compiler.parent-atlas.ts:151-210`

~~~
  rlm_cache_misses?: number;
  ace_playbook_revision?: string;
  /**
   * Additive: per-representation-family evidence presence for this manifest.
   * Absent for callers that haven't opted in yet. Never inferred by the
   * compiler itself from candidate content -- callers pass what they actually
   * know (e.g. whether latent_256 hydration succeeded for these candidates).
   */
  feature_presence?: Record<string, FeaturePresenceState>;
  /** Additive V2 identity envelope; absent for legacy candidates without revisions. */
  identity?: {
    candidate_ordinal_set_checksum: string;
~~~

grade:  <!-- 17 f92f0434a95c -->

## 18. parent-atlas-adaptive-backprop-hll-monitoring (train)

> AWM-00-01 Freeze the worktree change record: `{sourceRef, prior_source_revision, current_source_revision, detected_at, detector}`. Detector is byte hash only.

**A** `scripts/atlas/lib/packet-workspace-rebind-proposal-v1.test.mjs:1-60`

~~~
    {writesPerformed:true},{writesPerformed:undefined}]) {
    assert.throws(()=>indexFrozenMembershipsV1({...doc,...change}),/INTEGRITY_FAILED/);
  }
});
test('exact UTF-8 source still conflicts with a populated prior workspace',()=>{
  const source = Buffer.from('αβ\r\nx');
  const sourceRevision='sha256:'+sha(source);
  const expected={id:'1',sourceRef:'src/a',chunkId:'fullrepo:src/a:0',sourceRevision,storedWorkspace:'old',targetWorkspace:'new'};
  const chunk={id:'1',relative_path:'src/a',source_ref:'src/a',chunk_id:expected.chunkId,content:'β\nx',
    source_revision:sourceRevision,workspace_revision:'old',content_hash:sha('src/a:0:β\nx'),file_content_hash:sha(source)};
  const binding={canonical_source_ref:'src/a',workspace_revision:'new',source_revision:sourceRevision,
    byte_length:source.length,content_digest:sha(source),producer_revision:'v1',path_count:1,
~~~

grade:  <!-- 18 1f848219a305 -->

**B** `scripts/atlas/plan-openspec-task-revision-sync-v1.mjs:101-160`

~~~
        && record.canonicalTaskKey !== canonicalTaskKey);
      rows.push({
        canonicalTaskKey,
        sourceRef: current.sourceRef,
        disposition: 'NEW_TASK_REVISION_1',
        taskRevision: 1,
        claimHash: current.normalizedClaimHash,
        identityKind: identityKindOf(current),
        authorityScope: current.authorityScope,
        changeId: current.changeId,
        possibleDerivedIdentityDrift: derivedDriftCandidates.length > 0,
        possiblePriorKeys: derivedDriftCandidates.map((record) => record.canonicalTaskKey),
~~~

grade:  <!-- 18 3d4e54c5ef0d -->

**C** `scripts/atlas/lib/packet-source-revision-repair-v1.mjs:351-410`

~~~
export const ADMISSION_SHARD_SCHEMA = 'atlas.packet-admission-shard.v1';
export const ADMISSION_CLASSES = Object.freeze([
  'ADMISSION_READY', 'WORKSPACE_BINDING_MISSING', 'REVISION_MISMATCH', 'SOURCE_BYTES_CHANGED',
  'IDENTITY_COLLISION', 'PACKET_NOW_EXISTS', 'OUT_OF_SCOPE',
]);
const PRODUCER_STATUS_TO_ADMISSION = Object.freeze({
  MISSING_PACKET: 'ADMISSION_READY',
  UNQUALIFIED_BINDING: 'WORKSPACE_BINDING_MISSING',
  REVISION_MISMATCH: 'REVISION_MISMATCH',
  SOURCE_BYTES_MISSING: 'SOURCE_BYTES_CHANGED',
  SOURCE_MEMBERSHIP_DIGEST_MISSING: 'SOURCE_BYTES_CHANGED',
  ADMITTED_SNAPSHOT_BYTES_DIFFER_FROM_CURRENT_WORKTREE: 'SOURCE_BYTES_CHANGED',
~~~

grade:  <!-- 18 5e45db08cab0 -->

**D** `sveltekit-frontend/src/lib/server/atlas/agentic/hermes-adaptive-pipeline-v1.spec.ts:1-60`

~~~
  buildAceContextPacketV1,
  executeHermesAgentStepV1,
  sanitizeContentViaNesLut,
} from './hermes-adaptive-pipeline-v1.js';
import type { AuthoritativeLeaseStateV1, WorktreeStreamHeadV1 } from '../workspace/kanban-workspace-event-bridge-v1.js';
import type { RawCandidateFunctionInputV1 } from '../ranking/ranked-function-receipt-v1.js';
import type { FmRank4ModelArtifactV1 } from '../ranking/fm-ranker-v1.js';
import { AST_DEFINED, SOURCE_PROVEN } from '../contracts/symbol-evidence-v1.js';

describe('Hermes Agentic Loop & Adaptive Backprop Pipeline V1', () => {
  const dummySha = 'sha256:' + 'a'.repeat(64);
  const workspaceRevision = 'sha256:' + 'b'.repeat(64);
~~~

grade:  <!-- 18 6c1b430eb940 -->

**E** `scripts/atlas/audit-knowledge-source-snapshot-live-v1.mjs:51-110`

~~~
    byteLength: Number(row.byteLength),
  }))
  .filter((row) => row.sourceRef && validRevision(row.sourceRevision) && /^[0-9a-f]{64}$/.test(row.sourceContentChecksum));

const registryRows = Array.isArray(registry.bindings)
  ? registry.bindings
  : (Array.isArray(registry.rows) ? registry.rows : []);
const observedRegistry = new Map();
for (const row of registryRows) {
  const sourceRef = normalizeRef(row.sourceRef ?? row.source_ref);
  const sourceRevision = String(row.sourceRevision ?? row.code_source_revision ?? row.currentSourceRevision ?? '');
  const sourceContentChecksum = normalizeDigest(row.sourceContentChecksum ?? row.content_hash ?? row.currentContentDigest);
~~~

grade:  <!-- 18 82514a89ebe6 -->

**F** `packages/parent-atlas/src/core/ace-agentic-admission-v1.ts:101-154`

~~~
  argument_validators: Record<string, z.ZodTypeAny>;
  policy: { allow_write: boolean; allowed_tools?: string[] };
  /** revision observed NOW by the caller (re-read); only consulted for WRITE tools */
  current_source_revision?: string | null;
}): ToolAdmissionResultV1 {
  const proposal = toolProposalV1Schema.parse(input.proposal);
  const registryChecksum = buildToolRegistryChecksumV1(input.registry.entries);
  const base = { tool_name: proposal.tool_name, registry_checksum: registryChecksum };
  const fail = (stage: ToolAdmissionStageV1, code: string, access: 'READ' | 'WRITE' | null = null, args: string | null = null): ToolAdmissio
  if (registryChecksum !== input.registry.checksum) return fail('REGISTRY', 'REGISTRY_CHECKSUM_MISMATCH');
  const entry = input.registry.entries.find((e) => e.name === proposal.tool_name);
  if (!entry) return fail('REGISTRY', 'TOOL_NOT_IN_REGISTRY');
~~~

grade:  <!-- 18 9e934c5a00bd -->

**G** `packages/parent-atlas/test/ace-packet-v3-admission.test.mjs:101-128`

~~~
  assert.equal(admit(edit()).code, 'WRITE_NOT_ALLOWED');
  const w = { policy: { allow_write: true } };
  assert.equal(admit(edit({ planned_source_revision: null }), { ...w, current_source_revision: 'src-r1' }).code, 'PLANNED_REVISION_MISSING')
  assert.equal(admit(edit(), { ...w }).code, 'CURRENT_REVISION_UNKNOWN');
  assert.equal(admit(edit(), { ...w, current_source_revision: 'src-r2' }).code, 'PATCH_STALE');
  const ok = admit(edit(), { ...w, current_source_revision: 'src-r1' });
  assert.equal(ok.admitted, true);
  assert.match(ok.arguments_checksum, /^sha256:[0-9a-f]{64}$/);
});

test('execution receipts: no success claim without evidence', () => {
  const base = { tool_name: 'code.edit_file', access: 'WRITE', arguments_checksum: sha('a'), registry_checksum: sha('b'), outcome: 'SUCCESS'
~~~

grade:  <!-- 18 a51117b88c1f -->

**H** `python/tests/test_eg2_obo_byte_ngram_8k_upsert_pipeline_v1.py:101-160`

~~~
        "symbolVersionId": "symbol-version:fixture-qdrant-query",
        "packetKey": records[0]["packetKey"],
        "sourceRef": records[0]["sourceRef"],
        "workspaceRevision": records[0]["workspaceRevision"],
        "symbolName": symbol_name.decode("ascii"),
        "symbolKind": "function",
        "provider": "AST_GREP",
        "producerRevision": "ast-grep:napi-fixture-v1",
        "sourceRevision": records[0]["sourceRevision"],
        "contentSha256": records[0]["contentSha256"],
        "byteStart": symbol_start,
        "byteEnd": symbol_start + len(symbol_name),
~~~

grade:  <!-- 18 b1ba15391676 -->

**I** `scripts/atlas/audit-symbol-registry-worktree-freshness-v1.mjs:1-60`

~~~
#!/usr/bin/env node
/**
 * FG-PASS-1 (openspec/changes/parent-atlas-document-governance-master-index/tasks.md):
 * read-only freshness census of the existing symbol registry (atlas_symbol_versions)
 * against the current worktree bytes. It does not extract, nominate or write symbols.
 *
 * Per registered source_ref: hash the current file bytes (sha256 over exact bytes,
 * BOM included) and compare with the stored source_revision. Namespace is never
 * guessed: a `src/...` ref is checked at the repo root and under sveltekit-frontend/,
 * and is CURRENT only if exactly one candidate's bytes match.
 *
 * Writes only a JSON report under .tmp/review/ (exclusive create). No DB writes.
~~~

grade:  <!-- 18 c9902d677958 -->

**J** `scripts/atlas/prove-task-bound-symbol-span-v1.mjs:51-110`

~~~
  const reportPath = path.resolve(ROOT, process.argv[2] ?? DEFAULT_REPORT);
  const report = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
  const sourceBytes = fs.readFileSync(path.join(ROOT, report.source.sourceRef));
  const result = verifyTaskBoundSymbolSpanV1(report, sourceBytes);
  const census = buildPortfolioCensus(ROOT);
  const task = census.tasks.filter((candidate) => candidate.changeId === 'parent-atlas-retrieval-lineage-dag-convergence' && candidate.taskT
  if (task.length !== 1) throw new Error(`TASK_CLAIM_CARDINALITY_INVALID:${task.length}`);
  const taskRecord = task[0];
  const identity = recoverOpenSpecTaskIdentitiesV1(census).mappings.find((mapping) => mapping.sourceRef === taskRecord.taskRef);
  if (!identity?.canonicalKeyAdmitted || !identity.canonicalTaskKey) throw new Error('TASK_CANONICAL_IDENTITY_NOT_ADMITTED');

  const runId = `${Date.now()}-${census.source.workspaceRevision.slice(7, 19)}`;
~~~

grade:  <!-- 18 da3939336e60 -->

## 19. parent-atlas-adaptive-dag-fabric (train)

> NATS-EVENT-01 JetStream `PARENT_ATLAS_EVENTS` shadow event stream (`atlas.workflow.requested/action.started/action.completed/action.failed`, `atlas.receipt.created`, `atlas.artifact.created`, `atlas.validation.{passed,failed}`), carrying `WorkflowActionEventV1` bodies, for admin UI / auditing / agent observability only. **No job execution** goes through JetStream initially — this is Option B from spec.md, and only after RabbitMQ's own work-dispatch role (Option A) is stable. Do not start this before DAG-CONTRACT-01 through DAG-REPLAY-01 are real and proven; introducing a second broker before the first contract is even defined is the exact anti-pattern this change exists to avoid. **Current classification (2026-09-23): OPTIONAL_OBSERVABILITY_FOLLOWUP; not an execution dependency.** Correction to the prior blocker note: Compose defines NATS in the `full` profile and `legal-ai-nats` is running with JetStream enabled. Read-only monitoring reports 0 streams, 0 consumers, 0 stored messages, and 0 live connections. NATS client code also exists for other Core NATS subjects; that does not establish a `PARENT_ATLAS_EVENTS` producer/consumer. RabbitMQ remains the work-dispatch owner; PostgreSQL `workflow_events`/outbox remains durable event authority; the existing Valkey stream is explicitly transport-only. Therefore NATS is an optional observability/replay projection, not a DAG execution prerequisite. Keep this checkbox open: no stream or event bridge was provisioned, and enabling one requires a separately bounded operator decision. The legacy spec's `WorkQueue` retention wording is not reconciled with independent replay/audit consumers; settle that before configuration. No jobs may be dispatched through JetStream here. Evidence: `docs/reports/adaptive-dag-nats-event-ownership-v1.json`.

**A** `scripts/atlas/build-production-hardening-topk-v1.mjs:101-160`

~~~
    action: 'Refresh repository admission, execution authority, immutable snapshot hash semantics, and topology/source-revision readback. Th
    evidence: [
      ['packages/parent-atlas/src/core/graphify-daily-preflight-v1.ts', 1, 'Read-only Graphify planner owner.'],
      ['packages/parent-atlas/src/core/graph-snapshot-v2.ts', 1, 'Snapshot/revision contract owner.'],
      ['.tmp/atlas/active-goal-proof-report-20261030.md', 1, 'Current local proof ledger; verify latest gate section.'],
      ['C:/Users/james/.codex/attachments/93bdece9-5cc1-4ef6-9bc4-42de9f763ca5/Pasted text.txt', 7, 'Historical projection verdict: NOT_SAFE
    ],
    gate: 'Exact current repository/snapshot/source bindings and independently verified readback; no seed/export before approval.'
  },
  {
    list: 'atlas', id: 'PA-00', score: 98, effort: 'S', risk: 'CRITICAL',
    title: 'Separate local Compose credentials from any deployable profile',
~~~

grade:  <!-- 19 1edc3e60ed75 -->

**B** `sveltekit-frontend/scripts/atlas/dispatcher-worker-runtime.mts:1-60`

~~~
 *               emulation, and remains meaningful in real (Linux/
 *               container) deployments too.
 *
 * Single-instance lock: LOCAL-DEV SAFETY NET ONLY, not a distributed
 * singleton guarantee. RabbitMQ's competing-consumers pattern already
 * makes running N of this worker safe and often desirable for horizontal
 * scaling (prefetch(1) fair-dispatch is already set in
 * rabbitmq-identity-listener.ts). This lock exists only to stop
 * accidentally launching two copies from the SAME checkout during dev —
 * it does nothing across two checkouts, two containers, WSL vs Windows,
 * or two machines. If this worker's contract ever requires an actual
 * single global consumer, that needs a PostgreSQL advisory lock or a
~~~

grade:  <!-- 19 46de0f7a9fa6 -->

**C** `sveltekit-frontend/src/lib/server/atlas/workflow/context-tool-dag-contracts.ts:451-510`

~~~
    mutationRequested: node.kind === 'MCP_TOOL_CALL' && !node.readOnly,
    validationRequired: node.requiresValidation,
  });
}

// ── WORKFLOW-ACTION-SCHEMA-OWNER-01: canonical adapter ─────────────────────────
//
// This local WorkflowActionEventV1 stays the DAG-execution-facing type (canonicalIds,
// toolName, mutationRequested, validationRequired). It no longer independently claims the
// 'atlas.workflow-action.v1' schema identity as its own contract -- that identity is owned
// by `workflowActionEventSchema` in `@deeds/parent-atlas/core/workflow-action-event`. These
// two functions are the explicit adapter boundary, per design.md Decision 2. Note:
~~~

grade:  <!-- 19 52c7f644fe96 -->

**D** `scripts/atlas/audit-parent-atlas-mcp-agentic-workflow-v1.mjs:51-90`

~~~
  { name: 'atlas.kanban_dag_prefill_recommendation', declared: 'READ', handler: 'Bounded snapshot and recommendation only; never claims, dis
  { name: 'recommend_kanban_dag_prefill_algorithm', declared: 'READ', handler: 'Separate atlas-tools MCP server; bounded snapshot proposal, 
  { name: 'classify_intent / build_recommendation', declared: 'READ', handler: 'Intent classification plus bounded live retrieval to ground 
  { name: 'record_outcome', declared: 'WRITE', handler: 'Can persist outcome records to the explicitly guarded loopback PostgreSQL scratch t
  { name: 'gpu_vram_status', declared: 'READ', handler: 'Reads nvidia-smi and llama-server slots; does not stop services. Live runtime statu
  { name: 'gpu_request_vram_release', declared: 'WRITE', handler: 'Writes an idempotent request record to a local file; does not stop a proc
  { name: 'GPU compute tools (ops.gpu_topk / ops.gpu_pagerank / ops.gpu_attention)', declared: 'WRITE in registry', handler: 'Compute may us
  { name: 'trace.system_health', declared: 'READ', handler: 'Source marks rerank optional and topology_search required; deployed behavior st
];

const report = {
  schema: 'atlas.parent-atlas-mcp-agentic-workflow-review.v1',
~~~

grade:  <!-- 19 6bdda89076f2 -->

**E** `scripts/atlas/lib/openspec-program-plan-v1.mjs:51-110`

~~~
  { domain: 'NEO4J_CUGRAPH', authorityKind: 'PROJECTION', authorityRole: 'PROJECTION', canonicalOwner: 'PostgreSQL canonical rows', represen
  { domain: 'ACE_BITFROST_VALKEY', authorityKind: 'CACHE_RESIDENCY', authorityRole: 'CACHE', canonicalOwner: 'PostgreSQL canonical rows', re
  { domain: 'NATS_RABBITMQ_GRPC', authorityKind: 'TRANSPORT', authorityRole: 'TRANSPORT', canonicalOwner: 'PostgreSQL control state', repres
  { domain: 'ORNITH', authorityKind: 'SYNTHESIS_EXECUTOR', authorityRole: 'EXECUTOR', canonicalOwner: 'evidence envelope / context manifest'
];

export const EVENT_OWNERSHIP_RULES = [
  { eventType: 'WorkCommand', rule: 'REQUESTS_MUTATION_BUT_CANNOT_PROVE_MUTATION' },
  { eventType: 'IntegrationEvent', rule: 'ANNOUNCES_COMMITTED_CANONICAL_CHANGE_BUT_CANNOT_CREATE_TRUTH' },
  { eventType: 'FailureObservation', rule: 'RECORDS_EVIDENCE_BUT_CANNOT_RETRY_AUTONOMOUSLY' },
  { eventType: 'RecommendationSignal', rule: 'NEVER_CHANGES_POLICY' },
  { eventType: 'PolicyDecisionReceipt', rule: 'RECORDS_EXPLICIT_DECISION' },
~~~

grade:  <!-- 19 78d3ea893dd4 -->

**F** `scripts/atlas/build-production-hardening-topk-v1.mjs:151-210`

~~~
      ['docs/architecture/parent-atlas-workstation-compute-fabric.md', 1, 'Existing compute ownership architecture.'],
      ['simd-bridge/cpp/CMakeLists.txt', 1, 'Native bridge build owner; confirm path exists before relying on it.'],
      ['sveltekit-frontend/src/mcp/server.ts', 1, 'Application MCP host integration.']
    ],
    gate: 'Named operation contract, versioned schema, bounded resource budget, parity test and owner.'
  },
  {
    list: 'atlas', id: 'PA-08', score: 80, effort: 'S', risk: 'MEDIUM',
    title: 'Wire reusable Parent Atlas policy into the app through adapters, not bidirectional source mirrors',
    action: 'Keep canonical reusable contracts in `packages/parent-atlas`; import the package from SvelteKit and add app-owned adapters/test
    evidence: [
      ['packages/parent-atlas/src/core/agentic-workflow-control-plane.ts', 613, 'Control-plane projection is a typed package owner and perfo
~~~

grade:  <!-- 19 9b52bd7baba1 -->

**G** `scripts/atlas/lib/openspec-program-plan-v1.mjs:101-160`

~~~
  { plane: 'CONTROL_STATE', owner: 'PostgreSQL', status: 'CANONICAL_CONTROL_STATE' },
  { plane: 'COMMAND_DISPATCH', owner: 'RabbitMQ', status: 'ONLY_WHERE_ACTUALLY_WIRED' },
  { plane: 'OBSERVABILITY_SHADOW_EVENTS', owner: 'NATS / JetStream', status: 'NON_AUTHORITATIVE' },
  { plane: 'HOT_RESIDENCY_LEASES', owner: 'Valkey / BitFrost / ACE', status: 'DISPOSABLE_DERIVED_STATE' },
  { plane: 'BATCH_REPRESENTATION', owner: 'Arrow / mmap', status: 'DERIVED_ARTIFACT' },
  { plane: 'SIDECAR_TRANSPORT', owner: 'gRPC / Protobuf', status: 'TRANSPORT_ONLY' },
];

export const PROGRAM_GATE_REQUIREMENTS = {
  SOURCE_AUTHORITY: ['SOURCE_AUTHORITY_PROVEN'], PACKET_INGESTION: ['PACKET_LINEAGE_PROVEN'],
  COMPILER_SYMBOLS: ['PACKET_LINEAGE_PROVEN'], CODE_RETRIEVAL: ['CANONICAL_CODE_RETRIEVAL'],
  EXTERNAL_DOCS: ['EXTERNAL_DOC_CANONICAL_ROWS'], LDR_VALIDATION: ['LDR_LOCAL_FIRST'],
~~~

grade:  <!-- 19 9f189ede8cab -->

**H** `scripts/atlas/audit-agentic-receipt-owner-v1.mjs:51-110`

~~~
    id: 'LIVE_POSTGRES_READBACK',
    status: 'DEFERRED_OPERATOR_RUNTIME_GATE',
    path: 'docs/reports/agentic-receipt-owner-audit-v1.json',
    evidence: 'This audit is repository-only; live insert/readback requires an explicitly authorized runtime proof.',
  },
];

const report = {
  schema: 'atlas.agentic-receipt-owner-audit.v1',
  generatedAt: new Date().toISOString(),
  purpose: 'Reconcile the existing agent-work receipt owner with the governed error-agent and LangGraph boundaries.',
  authority: {
~~~

grade:  <!-- 19 b107f3cd6920 -->

**I** `sveltekit-frontend/scripts/atlas/audit-openspec-portfolio-v1.mjs:101-160`

~~~
    mayGenerateNewWork: true,
    supersededBy: null,
    note: 'PARTIALLY_STALE / SPLIT_TRUTH: fanout-proof-db-readiness is closed by current evidence; ace-centroid-alignment remains an operato
  },
  'codereview-inference-wiring-followup-aug22': {
    queueClass: 'ACTIVE_DEPENDENCY',
    currentGateRefs: ['CONV-2'],
    mayGenerateNewWork: true,
    supersededBy: null,
    note: 'Two historical targets are superseded: fetchStreamedChatCompletion refactor and the original target shape. Retain only the shared
  },
  'parent-atlas-best-fit-score-fabric': {
~~~

grade:  <!-- 19 c8ddfa89f8b1 -->

**J** `scripts/atlas/reconcile-promotion-critical-owners-v2.mjs:351-410`

~~~
  coordinationChange: 'parent-atlas-code-ingestion-pipeline',
  canonicalOwnerArtifact: 'Graphify producer/materializer lifecycle under PostgreSQL source/workspace authority',
  ownershipStatus: changeExists(portfolio, 'parent-atlas-code-ingestion-pipeline') ? OWNERSHIP.RESOLVED : OWNERSHIP.UNRESOLVED,
  evidenceStatus: graphifyEvidenceStatus,
  competingChanges: [
    { changeId: 'parent-atlas-graphify-recovery-proof-ladder', classification: ROLE.COMPATIBILITY_LAYER },
    { changeId: 'ace-hyperrag-chr97-graphify-audit', classification: ROLE.TEST_ONLY },
    { changeId: 'parent-atlas-graph-analysis-contract', classification: ROLE.DERIVED_PROJECTION },
  ],
  evidenceRefs: [promotion?.graphifyExecution?.receiptPath, 'docs/reports/current-graphify-snapshot-authority-v1.json'],
  blocksPromotion: graphifyEvidenceStatus !== EVIDENCE.PROVEN,
  blockers: [!terminalGraphifyMatches ? (promotion?.graphifyExecution?.blocker ?? 'CURRENT_GRAPHIFY_EXECUTION_NOT_ADMITTED') : null],
~~~

grade:  <!-- 19 dd73420eb978 -->

## 20. parent-atlas-agent-framework-integration-hardening (train)

> 1.1 Audit the current ACP, A2A, MCP, LangChain/LangGraph, Deep Agents, Mastra, Hermes, OpenWiki, Kanban, Paperclip, and Studio owners; record present/absent/configured/registered/live status without starting services or dispatching agents.

**A** `scripts/atlas/audit-okf-library-ownership.mjs:1-60`

~~~
  ['Deep Agents', /deep[-_ ]?agents|deepagents/i],
  ['LangChain', /langchain/i],
  ['LangGraph', /langgraph/i],
  ['OpenWiki', /openwiki/i],
  ['Neo4j GDS', /neo4j|graphdatascience|gds./i],
  ['cuGraph', /cugraph/i],
  ['cuVS', /cuvs/i],
  ['TurboVec', /turbovec|turboquant/i],
  ['PyTorch', /torch|pytorch|libtorch/i],
  ['Langfuse', /langfuse/i],
  ['OpenTelemetry', /opentelemetry|opentelemetry/i],
  ['Mastra', /mastra/i],
~~~

grade:  <!-- 20 051e5a54a7e3 -->

**B** `scripts/atlas/audit-okf-runtime-ownership.mjs:1-60`

~~~
  { id: 'postgres', label: 'PostgreSQL canonical storage', role: 'CANONICAL_OWNER', anchors: ['sveltekit-frontend/src/lib/server/db/schema-p
  { id: 'pgvector', label: 'pgvector', role: 'PROJECTION_OWNER', anchors: [], pattern: /pgvector|vector\s*\(/i },
  { id: 'postgres-aio', label: 'PostgreSQL AIO', role: 'RUNTIME_EXECUTOR', anchors: [], pattern: /async_io|io_method|pg_aios|postgresql.*aio
  { id: 'bitmap-index', label: 'Bitmap/table indexing', role: 'RUNTIME_EXECUTOR', anchors: [], pattern: /bitmap|bitset|allowlist|slot.?mask/
  { id: 'pytorch', label: 'PyTorch/LibTorch', role: 'RUNTIME_EXECUTOR', anchors: ['sveltekit-frontend/src/lib/server/atlas/tensors'], patter
  { id: 'qdrant', label: 'Qdrant', role: 'PROJECTION_OWNER', anchors: [], pattern: /qdrant/i },
  { id: 'neo4j-gds', label: 'Neo4j GDS/graphdatascience', role: 'RUNTIME_EXECUTOR', anchors: [], pattern: /neo4j|graphdatascience|gds\./i },
  { id: 'valkey', label: 'Valkey/Redis cache', role: 'CACHE', anchors: [], pattern: /valkey|redis/i },
  { id: 'langchain', label: 'LangChain', role: 'OPTIONAL_INTEGRATION', anchors: [], pattern: /langchain/i },
  { id: 'deep-agents', label: 'Deep Agents', role: 'OPTIONAL_INTEGRATION', anchors: [], pattern: /deep[-_ ]?agents|deepagents/i },
  { id: 'langgraph', label: 'LangGraph', role: 'OPTIONAL_INTEGRATION', anchors: [], pattern: /langgraph/i },
  { id: 'openwiki', label: 'OpenWiki', role: 'OPTIONAL_INTEGRATION', anchors: [], pattern: /openwiki/i },
~~~

grade:  <!-- 20 07f74aa2fd76 -->

**C** `sveltekit-frontend/scripts/atlas/plan-parent-atlas-next-steps-v5.mts:801-860`

~~~
			minIdleMs: config.idlePromptMinIdleMs,
			cooldownMs: config.idlePromptCooldownMs,
			contextTokenSoftLimit: config.contextTokenSoftLimit,
			contextTokenHardLimit: config.contextTokenHardLimit,
		},
	};
}

async function inspectApiCallingAwareness(config: Config) {
	const hits = await rg(
		config,
		'tool_call|function call|function_call|A2A|ACP|MCP|trpc|tRPC|Mastra|LangGraph|Deep Agents|Promise\\.all|p-limit|concurrency|semaphore|Abor
~~~

grade:  <!-- 20 0e7f8f9cd521 -->

**D** `scripts/atlas/audit-wave35-agent-framework-owners-v1.mjs:1-24`

~~~
    installed: existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')).version : null };
});
const paths = [
  packageRoot + '/src/tools/verified-context-tool.ts',
  packageRoot + '/src/models/prompt-plan-agent.ts',
  'sveltekit-frontend/src/lib/server/atlas/atlas-mastra-adapter.ts',
  'sveltekit-frontend/src/lib/server/atlas/workspace/lineage-review-graph-v1.ts',
  'scripts/atlas/okf-openwiki-deep-agent-probe-v1.mjs',
];
const report = { schema: 'atlas.wave35.agent-framework-owners.v1', packages,
  owners: paths.map(path => ({ path, sha256: sha(readFileSync(path)) })),
  note: 'Installed package versions and source presence only. Live MCP and authorized dispatch require separate proof.',
~~~

grade:  <!-- 20 3dd745084b41 -->

**E** `packages/atlas-orchestrator/scripts/runtime-import-smoke.mjs:1-40`

~~~
#!/usr/bin/env node
import assert from 'node:assert/strict';

const [major, minor] = process.versions.node.split('.').map(Number);
assert.ok(major > 22 || (major === 22 && minor >= 22), `Node >=22.22.0 required by the resolved runtime graph; got ${process.version}`);

const [mastra, durable, postgres, redis, deepAgents, langchain, langgraph] = await Promise.all([
  import('@mastra/core/mastra'),
  import('@mastra/core/agent/durable'),
  import('@mastra/pg'),
  import('@mastra/redis'),
  import('deepagents'),
~~~

grade:  <!-- 20 89fdc634102c -->

**F** `scripts/atlas/build-wave17-obo-kv-linked-list-alignment-v1.py:51-110`

~~~
    ("compiler", "ATLASDOM:compiler"),
)

# Existing real agent/tool owners in this repository
AGENT_TOOL_REGISTRY: dict[str, dict[str, Any]] = {
    "deepAgent": {
        "owner": "scripts/atlas/okf-openwiki-deep-agent-probe-v1.mjs",
        "factory": "packages/atlas-orchestrator (createDeepAgent)",
        "tools": ["okf_list_files", "okf_read_file", "openwiki_list_pages", "openwiki_read_page"],
        "liveStatus": "LIVE_DEFERRED_8090_DOWN",
    },
    "langchainTool": {
~~~

grade:  <!-- 20 9f57bee3fff8 -->

**G** `scripts/atlas/library-integration-audit.mjs:101-160`

~~~
    packageNames: ['langchain', '@langchain/core', '@langchain/langgraph'],
    importPatterns: ['from langchain', 'import langchain', '@langchain/'],
    invocationPatterns: ['new ChatPromptTemplate', 'new StateGraph', 'new RunnableLambda'],
    runtimeEndpoint: null,
    claimed: true,
  },
  {
    libraryId: 'npm:mastra',
    ecosystem: 'npm',
    packageNames: ['mastra', '@mastra/core'],
    importPatterns: ['mastra', '@mastra/'],
    invocationPatterns: ['createWorkflow(', 'createAgent(', 'new Mastra('],
~~~

grade:  <!-- 20 b0d24ff32e9d -->

**H** `sveltekit-frontend/scripts/atlas/plan-parent-atlas-next-steps-v5.mts:1951-2010`

~~~
			'Create one ApiCallCoordinator with semaphore, timeout, retry classification, idempotency receipts, and OTel spans for ACP/A2A/MCP calls.
			[
				'Do not use Promise.all for dependent writes',
				'Do not retry non-idempotent mutations without a receipt',
				'Do not hide partial failures',
			],
		),
	);

	const orchestrationOwnerKnown =
		apiCallingAudit.trpcHits.length > 0 ||
		apiCallingAudit.mastraHits.length > 0 ||
~~~

grade:  <!-- 20 b7d7180bb0d2 -->

**I** `scripts/atlas/audit-okf-library-ownership.mjs:101-160`

~~~
  policy: {
    canonicalTruth: ['Postgres', 'Graphify identity/revision owners'],
    projectionsOrExecutors: ['Qdrant', 'Neo4j GDS', 'cuVS', 'PyTorch', 'pgvector'],
    cache: ['Valkey'],
    orchestrationOrDocumentation: ['LangChain', 'Deep Agents', 'LangGraph', 'OpenWiki', 'Kanban recommendations'],
    noLiveMutations: true,
  },
  gaps: results.filter((item) => ['MISSING', 'NOT_PROVEN', 'INSTALLED_UNUSED', 'IMPORTED_UNPROVEN'].includes(item.classification)).map((item
};

const lines = [
  '# Parent Atlas OKF library ownership audit',
~~~

grade:  <!-- 20 c0f6127f5833 -->

**J** `scripts/atlas/audit-okf-runtime-ownership.mjs:51-110`

~~~
  schema: 'atlas.okf.runtime-ownership.v1',
  generatedAt: new Date().toISOString(),
  status: 'PROVEN_READ_ONLY_AUDIT',
  filesScanned: records.length,
  policy: {
    canonicalTruth: ['PostgreSQL', 'Graphify identity/revision owners'],
    derivedOrProjection: ['FeatureMatrixRowV1', 'CandidateFeatureMatrix', 'pgvector', 'Qdrant'],
    executors: ['PyTorch/LibTorch', 'Neo4j GDS', 'PostgreSQL AIO', 'bitmap/table indexes'],
    optionalOrchestration: ['LangChain', 'Deep Agents', 'LangGraph'],
    documentationSurface: ['OpenWiki'],
    cache: ['Valkey'],
    noLiveMutations: true,
~~~

grade:  <!-- 20 d6b896b2f07f -->

## 21. parent-atlas-agentic-completion (train)

> **AGENT-09 — Tournament reuse.** Complete the existing graph-retrieval-proof three-candidate seam; do not create a second tournament owner. **Partial, reverified 2026-09-23:** the existing planner replayed three fixture candidates twice with an identical canonical checksum (`.tmp/atlas/patch-tournament-replay-20260923T035721Z.json`); focused planner spec passed 5/5. This proves deterministic fixture planning only. The owner audit still reports candidate generation and isolated worktree static/focused execution as `MISSING_OR_NOT_WIRED`; no live three-candidate seam, candidate checks, or worker-produced ACE packet is proven. Keep open until an admitted source frame and separately authorized isolated candidate execution are available.

**A** `scripts/atlas/audit-patch-tournament-owner-v1.mjs:51-110`

~~~
  ),
  owner(
    'CANDIDATE_GENERATION',
    fixtureWorkerProven ? 'FIXTURE_PROVEN_LIVE_DEFERRED' : 'MISSING_OR_NOT_WIRED',
    'scripts/atlas/run-patch-tournament-worktree-fixture-v1.mts',
    fixtureWorkerProven
      ? 'Fixture worker generates exactly three isolated candidates and feeds the existing planner; live source-frame admission remains unpr
      : 'Planner consumes injected candidates; no current owner was found that generates exactly three isolated repair candidates for one li
    'ADMITTED_SOURCE_FRAME_AND_AUTHORIZED_LIVE_WORKTREE_EXECUTION',
  ),
  owner(
    'STATIC_AND_FOCUSED_EXECUTION',
~~~

grade:  <!-- 21 0733f7e28f77 -->

**B** `sveltekit-frontend/src/lib/server/atlas/agentic/agentic-workboard-runner-v1.execution-verification.spec.ts:1-60`

~~~
		runId: 'run-1',
		workspaceId: 'ws-1',
		workspaceRevision: WS,
		candidateSourceRevision: SRC,
		baseBranch: 'main',
		patchDigest: PATCH,
		compileErrorDigest: 'f'.repeat(64),
		acePacketChecksum: ACE,
		touchedFiles: ['src/a.ts'],
		checks: [
			{ kind: 'static', name: 'tsc', commandIdentity: '1'.repeat(64), passed: true, evidenceRef: 'receipt-tsc', evidenceVerified: true },
			{ kind: 'focused_test', name: 'vitest', commandIdentity: '2'.repeat(64), passed: true, evidenceRef: 'receipt-vitest', evidenceVerified: t
~~~

grade:  <!-- 21 248dd0a064b7 -->

**C** `scripts/atlas/audit-parent-atlas-utility-helper-readiness-v1.mjs:101-160`

~~~
    evidence: nlp ? '.tmp/atlas-nlp-analysis-smoke-v1.json' : null,
    checks: nlp?.checks ? {
      pythonSidecarTests: nlp.checks.pythonSidecarTests?.passed === true,
      ontologyAdmission: nlp.checks.ontologyAdmission?.passed === true,
      okfPydanticFixture: nlp.checks.okfPydanticFixture?.status ?? 'UNKNOWN',
      hmmAgenticError: nlp.checks.hmmAgenticError?.status ?? 'UNKNOWN',
      hmmTestSignal: nlp.checks.hmmAgenticError?.testSignal?.status ?? 'UNKNOWN'
    } : null
  },
  { id: 'DOMAIN_TAXONOMY', owner: 'V5 capability census', ...cap('TOPIC_CONCEPT_DOMAIN_TAXONOMY') },
  { id: 'AST_GRAPHIFY_RELATIONS', owner: 'V5 capability census', ...cap('GRAPHIFY_RELATIONS') },
  { id: 'ACE_PACKET', owner: 'V5 capability census', ...cap('ACE_PACKET_V1') },
~~~

grade:  <!-- 21 2c7cbe6d5a89 -->

**D** `scripts/atlas/run-patch-tournament-worktree-fixture-v1.mts:101-160`

~~~
    candidateCount: executedCandidates.length,
    candidateExecution: executedCandidates,
    tournament: plan,
    outcomeReceipts: outcomes.map((o) => ({ executionId: o.executionId, candidateId: o.candidateId, outcome: o.outcome, rank: o.rank, review
    expectations,
    expectationsMet: Object.values(expectations).every(Boolean),
    dbRehearsal,
    cleanup: { keepWorktrees, fixtureRoot, cleanedUp: !keepWorktrees },
    nextGate: 'ADMITTED_SOURCE_FRAME_AND_AUTHORIZED_LIVE_WORKTREE_EXECUTION',
    likely_cause: 'The existing tournament planner had deterministic fixture replay but no isolated candidate worker seam.',
    evidence: ['temporary Git repository', 'three isolated worktrees', 'source revision readback', 'static checks', 'focused test results', 
    patch_targets: ['scripts/atlas/run-patch-tournament-worktree-fixture-v1.mts', 'sveltekit-frontend/src/lib/server/agent/patch-tournament.
~~~

grade:  <!-- 21 3eab6865dc1a -->

**E** `scripts/atlas/audit-patch-tournament-owner-v1.mjs:151-197`

~~~
  openSpecAlignment: {
    change: 'parent-atlas-agentic-completion',
    task: 'AGENT-09',
    status: 'OPEN',
    ownerChange: 'parent-atlas-graph-retrieval-proof',
    relatedTaskEvidence: graphProofTasks,
    disposition: fixtureWorkerProven
      ? 'Reuse the existing PatchTournament planner and fixture worker; live execution remains gated on admitted source lineage, authorizati
      : 'Reuse the existing PatchTournament planner and add only the missing isolated worker seam after authority and approval prerequisites
  },
  retryPolicy: 'Do not retry live tournament execution until candidate generation, isolated worktree execution, and human approval receipts 
  checksum: null,
~~~

grade:  <!-- 21 ae710d60ccd6 -->

**F** `scripts/atlas/audit-agentic-receipt-owner-v1.mjs:51-110`

~~~
      ? 'PRESENT_ADDITIVE_SCHEMA'
      : 'MISSING',
    path: 'sveltekit-frontend/drizzle/manual/20260903_outcome_receipt_identity_additive_v1.sql',
    evidence: 'Existing additive receipt identity migration is the schema owner; no tournament-specific table is introduced.',
  },
  {
    id: 'PERSISTENCE_TEST',
    status: exists('sveltekit-frontend/src/lib/server/ai/error-agent/execution-receipt-agent-work-persistence.integration.spec.ts')
      ? 'PROVEN_INJECTED_STORE_REPLAY_CONFLICT'
      : 'MISSING',
    path: 'sveltekit-frontend/src/lib/server/ai/error-agent/execution-receipt-agent-work-persistence.integration.spec.ts',
    evidence: 'Focused test proves insert acknowledgement, identical replay, and checksum conflict with an injected store.',
~~~

grade:  <!-- 21 b107f3cd6920 -->

**G** `scripts/atlas/run-patch-tournament-replay-v1.mts:1-47`

~~~
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPatchTournamentPlan } from '../../sveltekit-frontend/src/lib/server/agent/patch-tournament.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const REPORT = resolve(ROOT, process.env.ATLAS_TOURNAMENT_REPLAY_REPORT ?? 'docs/reports/patch-tournament-replay-v1.json');
const fixtureRevision = 'fixture-only-unbound-workspace-revision';
const fixture = {
  objective: 'bounded replay fixture', workspaceId: 'fixture-workspace', workspaceRevision: fixtureRevision,
  baseBranch: 'fixture-base', compileError: 'fixture compile error',
  candidates: [
    { candidateId: 'candidate-a', runId: 'fixture-run-a', sourceRevision: 'fixture-source-revision-1', patchDigest: 'sha256:aaaaaaaaaaaaaaaa
~~~

grade:  <!-- 21 cededbc535bb -->

**H** `scripts/atlas/run-patch-tournament-worktree-fixture-v1.mts:151-170`

~~~
    cleanup: { keepWorktrees, fixtureRoot, cleanedUp: !keepWorktrees },
    nextGate: 'ADMITTED_SOURCE_FRAME_AND_AUTHORIZED_LIVE_WORKTREE_EXECUTION',
    likely_cause: 'The existing tournament planner had deterministic fixture replay but no isolated candidate worker seam.',
    evidence: ['temporary Git repository', 'three isolated worktrees', 'source revision readback', 'static checks', 'focused test results', 
    patch_targets: ['scripts/atlas/run-patch-tournament-worktree-fixture-v1.mts', 'sveltekit-frontend/src/lib/server/agent/patch-tournament.
    safe_next_command: 'npx tsx scripts/atlas/run-patch-tournament-worktree-fixture-v1.mts',
    smoke_command: 'npx tsx scripts/atlas/run-patch-tournament-worktree-fixture-v1.mts && node -e "const r=require(\'docs/reports/patch-tour
    report_path: 'docs/reports/patch-tournament-worktree-fixture-v1.json',
  };
  mkdirSync(dirname(reportPath), { recursive: true });
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log(JSON.stringify({ schema: report.schema, status: report.status, proofLevel: report.proofLevel, candidateCount: report.candidate
~~~

grade:  <!-- 21 d441565304bd -->

**I** `scripts/atlas/plan-patch-tournament-worktree-seam-v1.mjs:51-110`

~~~
    schemaRegistry: 'sveltekit-frontend/src/lib/server/ace/atlas-tool-registry.ts',
    executionWorker: null,
    worktreeLeaseOwner: 'sveltekit-frontend/src/lib/server/workflows/worktree-lease-adapter.ts',
  },
  request: { ...seamIdentity, seamDigest },
  candidateCount: candidateSlots.length,
  candidateSlots,
  requiredBeforePlannerInvocation: [
    'candidate patch content and patchDigest for each slot',
    'immutable source revision readback for each candidate',
    'isolated worktree path and branch readback for each candidate',
    'static checks and focused tests for each surviving candidate',
~~~

grade:  <!-- 21 ddcb252ef499 -->

**J** `scripts/atlas/record-agentic-completion-agent-09-fixture-receipt-v1.mjs:1-60`

~~~
if (!task) throw new Error('AGENT_09_TASK_MISSING');
const fixture = JSON.parse(fs.readFileSync(fixtureReportPath, 'utf8'));
const receipt = buildEvidenceReceiptV1({
  schema: 'atlas.evidence-receipt.v1',
  evidenceId: 'receipt:parent-atlas-agentic-completion:AGENT-09:fixture-worktree-v1',
  evidenceType: 'EXECUTION',
  changeId: task.changeId,
  taskId: task.taskId,
  claim: 'The existing PatchTournament planner has a bounded three-candidate isolated-worktree fixture worker with source readback, static c
  gitCommit: census.source.gitCommit,
  workspaceRevision: census.source.workspaceRevision,
  sourceRevision: checksumFile(path.join(root, task.tasksPath)),
~~~

grade:  <!-- 21 e3654c5f00fb -->

## 22. parent-atlas-agentic-file-compiler (train)

> AFC-KW-04 Aho-Corasick bulk recognizer — DEFERRED (explicitly, per the review itself).

**A** `scripts/atlas/build-feature-label-obo-proposals-v1.py:51-110`

~~~
        "format-version: 1.2",
        "ontology: atlas-feature-label-terms-v1-proposal",
        "remark: Proposal-only feature_label -> ATLASFEAT CURIE vocabulary generated from feature-label-obo-taxonomy-v1.yaml; canonical_auth
        "",
    ]
    total_keywords = 0
    for idx, e in enumerate(entries):
        label = e["feature_label"]
        curie = e["proposed_curie"]
        parent = e["parent_curie"]
        if label in seen_labels:
            raise ValueError(f"DUPLICATE_FEATURE_LABEL:{label}")
~~~

grade:  <!-- 22 190e22fd8d17 -->

**B** `sveltekit-frontend/src/mcp/afc-radix-shadow-tools.ts:51-110`

~~~
const TRUSTED_APPROVAL_MANIFEST_SHA256: string | null = null;
const sha256 = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');
const stable = (value: unknown): string => {
	if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
	if (value && typeof value === 'object') return `{${Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).
	return JSON.stringify(value) ?? 'null';
};

function sourceRevision() {
	const sourceFiles = [
		'sveltekit-frontend/src/mcp/afc-radix-shadow-tools.ts',
		'sveltekit-frontend/src/lib/server/atlas/agentic-file-compiler/radix-shadow-v1.ts',
~~~

grade:  <!-- 22 1fd851a4f7f1 -->

**C** `sveltekit-frontend/src/lib/server/atlas/agentic-file-compiler/index-exports.spec.ts:1-38`

~~~
import { describe, expect, it } from 'vitest';
import * as afc from './index.js';

/**
 * AFC-ROUTING-PROMOTE-01 (option A): the owner-verified v1 helper-routing contracts are part of the stable
 * AFC index. The isolated routing-review-v2 candidate must NOT leak into it.
 */
describe('agentic-file-compiler index: promoted helper-routing contracts', () => {
	it('exports the verified v1 registry, snapshot, keyword and eligibility contracts', () => {
		for (const name of [
			'HELPER_REGISTRY_V1', 'assertHelperRegistryV1', 'HelperRegistryV1Schema',
			'buildHelperCapabilitySnapshotV1', 'assertHelperCapabilitySnapshotV1',
~~~

grade:  <!-- 22 5bbe5fad5805 -->

**D** `scripts/atlas/build-afc-keyword-vocabulary-v1.mts:1-60`

~~~
 *   npx tsx scripts/atlas/build-afc-keyword-vocabulary-v1.mts            dry-run: build + validate, write nothing
 *   npx tsx scripts/atlas/build-afc-keyword-vocabulary-v1.mts --write     also write the immutable artifact (create-only)
 *
 * The revision is deterministic: afc-keyword-vocabulary:tax-v<version(s)>:<first 12 hex of sha256(seeds)>.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
import { buildKeywordVocabularyV1, assertKeywordVocabularyV1 } from '../../sveltekit-frontend/src/lib/server/atlas/agentic-file-compiler/voc
~~~

grade:  <!-- 22 7c0862078a97 -->

**E** `scripts/atlas/build-feature-label-obo-proposals-v1.py:201-260`

~~~
            "pfb1BitIndex": bit_idx,
            "matchedKeywords": matched,
            "score": len(matched),
            "recommendationHint": e["recommendation_hint"],
            "status": "PROPOSAL_ONLY",
        })

    hits.sort(key=lambda h: (-h["score"], h["pfb1BitIndex"]))
    roaring_bytes = pack_pfb1_roaring64_container_v1(pfb1_mask)
    return {
        "schema": "atlas.nlp8095-feature-label-keyword-match.v1",
        "matcherEngine": "aho_corasick_word_boundary_v1",
~~~

grade:  <!-- 22 b4761580e502 -->

**F** `scripts/atlas/afc-radix-shadow-v1.mts:1-46`

~~~
#!/usr/bin/env node
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { runAfcRadixShadowV1 } from '../../sveltekit-frontend/src/lib/server/atlas/agentic-file-compiler/radix-shadow-v1.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const args = new Map(process.argv.slice(2).filter((arg) => arg.startsWith('--')).map((arg) => {
  const separator = arg.indexOf('=');
  return separator < 0 ? [arg.slice(2), ''] : [arg.slice(2, separator), arg.slice(separator + 1)];
~~~

grade:  <!-- 22 b6af86cbd81d -->

**G** `sveltekit-frontend/src/mcp/afc-radix-shadow-tools.ts:1-60`

~~~
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { runAfcRadixShadowV1, type AfcRadixShadowInputV1 } from '$lib/server/atlas/agentic-file-compiler/radix-shadow-v1.js';
import { HELPER_REGISTRY_V1 } from '$lib/server/atlas/agentic-file-compiler/helper-registry-v1.js';
import { assertKeywordVocabularyV1, KeywordVocabularyV1Schema } from '$lib/server/atlas/agentic-file-compiler/vocabulary-v1.js';
import { TAXONOMY_SOURCE_V1 } from '$lib/server/atlas/agentic-file-compiler/taxonomy-scope-v1.js';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
~~~

grade:  <!-- 22 f64f1d42b537 -->

**H** `scripts/atlas/verify-wfu09-ns9-explicit-dependencies-v1.mjs:101-160`

~~~
    sourceRef: 'openspec/changes/parent-atlas-retrieval-logic-convergence/tasks.md',
    expectedDependencyIds: ['CACHE-FABRIC-02'],
    expectedDependencyLogicalKeys: ['parent-atlas-retrieval-logic-convergence:CACHE-FABRIC-02'],
  },
  {
    logicalTaskKey: 'atlas-feature-intelligence:PACKET-ROUTING-INDEX-01',
    sourceRef: 'openspec/changes/atlas-feature-intelligence/tasks.md',
    expectedDependencyIds: ['FI-TITLE-ADDRESS-01'],
    expectedDependencyLogicalKeys: ['atlas-feature-intelligence:FI-TITLE-ADDRESS-01'],
  },
  {
    logicalTaskKey: 'parent-atlas-agentic-file-compiler:AFC-E2E-02',
~~~

grade:  <!-- 22 f74a946e89d0 -->

**I** `sveltekit-frontend/src/lib/server/atlas/agentic-file-compiler/keyword-recognition-v2.ts:1-60`

~~~
 * helper-registry-v2.ts (a concurrent write landed a different
 * implementation on the original `keyword-recognition-v1.ts` path).
 *
 * EXACT-ONLY keyword recognition. Deliberately no radix/prefix lookup yet
 * (AFC-KW-03, deferred per the reviewed design -- "prove the contract
 * before adding prefix lookup"). No camelCase/snake_case/kebab-case
 * normalization yet either (AFC-KW-02, deferred) -- this is plain
 * whitespace tokenization + lowercase, the simplest possible exact match,
 * so the contract itself can be proven first.
 */

export const KEYWORD_RECOGNITION_SCHEMA = 'atlas.keyword-recognition.v1' as const;
~~~

grade:  <!-- 22 fa6a6dce7495 -->

**J** `sveltekit-frontend/src/lib/server/atlas/agentic-file-compiler/index.ts:1-26`

~~~
export * from './workflow-spec-builder.js';
export * from './mastra-workflow-compiler.js';
export * from './mastra-snapshot-bridge.js';
export * from './search-runtime-policy.js';
export * from './file-mutation-guard.js';
export * from './workflow-action-event-adapter.js';
export * from './workflow-action-event-writer.js';
export * from './validation-barrier.js';
export * from './invalidation-plan.js';
export * from './model-route-map.js';
// AFC-ROUTING-PROMOTE-01 (option A, 2026-11-02): the owner-verified v1 helper-routing contracts.
// The isolated routing-review-v2 candidate is NOT exported (design record; see tasks.md).
~~~

grade:  <!-- 22 feae245d77d1 -->

## 23. parent-atlas-agentic-repair-bundle-integration (train)

> Obtain the actual bundle and place it in a temporary integration area (e.g. `deeds_labs/staging/agentic-repair-bundle/`), **not** over any canonical path. Confirmed via `Glob` this session: none of the bundle's named files (`observe-error.mts`, `repair-state-hmm.mts`, `localize-symbols.mts`, `build-repair-context.mts`, `verify-repair.mts`, `record-repair-episode.mts`, `rrf.ts`, `rff.ts`, `networkx_pagerank_oracle.py`, `cugraph_pagerank_parity.py`, `cuvs_exact_knn.py`, `retrieval_ablation.py`, `repair_eval.py`) exist anywhere in this repo yet.

**A** `python/graph_snapshot_parity_networkx_oracle.py:1-60`

~~~
calls above (number_weakly_connected_components, pagerank,
louvain_communities — all three confirmed in RAPIDS' nx-cugraph
supported-algorithms list) through the nx-cugraph GPU backend via
NetworkX's own backend= kwarg, instead of writing a third parity harness.
This is a genuinely different comparison axis than
graph_snapshot_parity_cugraph_oracle.py: that script hand-builds a
cuDF-native cugraph.Graph directly (production-path performance, resident
VRAM reuse across algorithms); this flag instead proves "the exact same
NetworkX-API script, zero code changes, backend-swapped" — nx-cugraph's own
stated value proposition. Requires the RAPIDS WSL2 env (same
atlas-rapids-cu13 environment the cuGraph oracle needs) — plain NetworkX
has no nx-cugraph installed and --backend cugraph will raise ImportError
~~~

grade:  <!-- 23 0e0ebe9e9188 -->

**B** `scripts/atlas/prove-pagerank-networkx-neo4j-parity.py:1-60`

~~~
"""
Prove PageRank parity between NetworkX (CPU correctness oracle) and Neo4j GDS
(persisted canonical projection) on a small, deterministic, stable-identity
fixture — per the operator's PageRank/BM25/BM42 architecture spec, §5
("Required PageRank parity test") and §13 ("Immediate bounded implementation").

Scope, explicitly bounded:
- 6-node, 5-edge directed weighted fixture (same topology as the spec's own
  example: parser -> chunker -> retrieval -> synthesis <- validation,
  synthesis -> recommendation).
- Compares NetworkX vs Neo4j GDS only. cuGraph is skipped — confirmed NOT
  importable in either Windows Python or WSL this session (GS1.31) — and the
~~~

grade:  <!-- 23 226c3e8c00ec -->

**C** `sveltekit-frontend/scripts/atlas/plan-parent-atlas-next-steps.mts:1901-1960`

~~~
			'bounded canonical retrieval receipt',
			'exact-source ACE sample',
			'OKF generated-staging validation',
			'POS/token-classification exact-offset fixture',
			'OTel per-lane trace routing smoke',
			'Qdrant gRPC list/read smoke',
			'DAG logger coalescing and transition-barrier flush smoke',
		],
		weeklyManual: [
			'cuVS exact vs Qdrant HNSW parity',
			'XGBoost and neural reranker ablation',
			'cuGraph/NetworkX parity',
~~~

grade:  <!-- 23 2688c9e90115 -->

**D** `sveltekit-frontend/scripts/atlas/plan-parent-atlas-next-steps-v5.mts:1601-1660`

~~~
				'VRAM fit documented',
			],
			'Run exact semantic_768 parity before any CAGRA build.',
			['Do not run CAGRA before exact oracle parity'],
		),
	);


	const okfReady =
		okfAudit.exists &&
		okfAudit.files.length > 0 &&
		okfAudit.errorCount === 0;
~~~

grade:  <!-- 23 33f49dcedc9e -->

**E** `python/atlas_fanout_graph_alignment_v1.py:51-110`

~~~
    ("cugraph", "CUGRAPH", "cuGraph = PageRank/BFS"),
    ("simdjson", "SIMDJSON_CPU_SIMD", "simdjson is CPU SIMD, not GPU"),
    ("ace_packet", "SIMDJSON_CPU_SIMD", None),
    ("context_manifest", "SIMDJSON_CPU_SIMD", None),
    ("mcp", "SIMDJSON_CPU_SIMD", None),
    ("bitfrost", "SIMT_CUB_CUTILE", "CUB radix is a backend under ACE/BitFrost residency"),
]
LANE_KNOWN_STATE = {  # quoted from root CLAUDE.md; not re-measured here
    "CUVS": "CAGRA recall measured on semantic_768; run_cuvs_soft_kmeans fails on cuvs 26.6 until pairwise_distance is wrapped with cp.asarr
    "CUGRAPH": "NetworkX<->cuGraph PageRank+Louvain parity PASS on the 162,234-node snapshot (docs/reports/graph-snapshot-parity/receipt.jso
    "RTX_CUBLASLT_LIBTORCH": "tensorrt_bridge.node cu130 loads on RTX 3060 Ti sm_86; no parity/latency/VRAM proof exists for removal (LIBTOR
    "RAPIDS_CUML_CUDF": "no owner confirmed by this script; every edge to it is an unverified proposal",
~~~

grade:  <!-- 23 3f5779d1eb79 -->

**F** `sveltekit-frontend/scripts/atlas/plan-parent-atlas-next-steps.mts:1401-1460`

~~~
				'VRAM fit documented',
			],
			'Run exact semantic_768 parity before any CAGRA build.',
			['Do not run CAGRA before exact oracle parity'],
		),
	);


	const okfReady =
		okfAudit.exists &&
		okfAudit.files.length > 0 &&
		okfAudit.errorCount === 0;
~~~

grade:  <!-- 23 9fee2cea9b34 -->

**G** `sveltekit-frontend/src/lib/server/atlas/execution/executor-policy-v1.ts:101-160`

~~~
		operation: 'pagerank',
		canonicalExecutor: 'neo4j',
		oracleExecutors: ['networkx'],
		challengerExecutors: ['cugraph'],
		forbiddenExecutors: ['cuvs_exact', 'cagra'],
	},
	{
		dataStructure: 'graph_topology',
		operation: 'personalized_pagerank',
		canonicalExecutor: 'neo4j',
		oracleExecutors: ['networkx'],
		challengerExecutors: ['cugraph'],
~~~

grade:  <!-- 23 bb6c542ac74a -->

**H** `python/atlas_fanout_graph_alignment_v1.py:1-60`

~~~
from parent_atlas_pagerank_reference import WeightedEdge, pagerank as reference_pagerank  # noqa: E402

SCHEMA = "atlas.fanout-graph-alignment.v1"
STAGE_ORDER = ["CLASSIFICATION", "ROUTING", "FEATURE_EXTRACTION", "EXPANSION", "PROMOTION", "CACHE"]
STAGE_ORDER_BASIS = "operator plan: classify -> route -> seeds -> expand -> promote -> ACE/cache (illustrative, not observed)"

# Capability -> accelerator lane. `basis` quotes the standing repo rule it comes from; None = no repo
# rule found, so the edge is an UNVERIFIED_PROPOSAL. Parsing, FTS, CRUD and joins are CPU work by rule.
LANES = {
    "CUVS": "cuVS ANN and KMeans executor (WSL atlas-rapids-cu13)",
    "CUGRAPH": "cuGraph PageRank/BFS (parity oracle: NetworkX)",
    "RTX_CUBLASLT_LIBTORCH": "cuBLASLt / LibTorch dense scoring via tensorrt_bridge.node",
~~~

grade:  <!-- 23 cfcba1e4bff6 -->

**I** `sveltekit-frontend/scripts/atlas/promote-cugraph-pagerank-parity.mts:1-60`

~~~
 * Promotes the Aug-12 2026 cuGraph/NetworkX parity oracle's per-node PageRank output into
 * `atlas_graph_authority_scores` / `atlas_graph_authority_runs` as a new, independently-tracked
 * run — WITHOUT touching or superseding the existing runs in that table.
 *
 * Context (openspec/changes/parent-atlas-graph-analysis-contract/tasks.md, 2026-08-29 patches):
 * - The oracle pipeline (python/graph_snapshot_parity_cugraph_oracle.py +
 *   graph_snapshot_parity_networkx_oracle.py) already ran successfully on 2026-08-12 with
 *   independent cross-backend confirmation (pagerankCorrelation=1, maxDelta=4.9e-9) — see
 *   sveltekit-frontend/docs/reports/graph-snapshot-parity/receipt.json.
 * - Its per-node scores sat unpromoted in cugraph-scores.ndjson.
 * - `atlas_graph_authority_scores_v2`'s existing run, despite matching the same graph revision
 *   hash, was live-cross-checked this session and found to DISAGREE with the oracle at the top of
~~~

grade:  <!-- 23 d394e3542a1b -->

**J** `scripts/atlas/build-master-toc-v2.mjs:351-410`

~~~
  '| `EmbeddingGemma` (Ollama) | Canonical 768-D dense embedding provider on port 11434. Approved models: `embeddinggemma:latest` (GPU) & `e
  '| AST / structural search | Abstract syntax tree observations describe parsed program structure and source spans; they are distinct from 
  '| Top cosine similarity | Order normalized vectors by descending cosine similarity (equivalently ascending cosine distance when defined a
  '| Inverse candidate LUT | A derived reverse lookup from an exact identity key or `(packetKey, sourceRef, sourceRevision)` tuple to an ord
  '| Qdrant snapshot / upsert | Snapshot captures collection state; upsert replaces point state for an ID. | Rebuild from qualified canonica
  '| Hash map / dictionary | In-memory key/value lookup. | Cache/lookup only; not durable identity, uniqueness, or admission. |',
  '| Bag-of-words / n-gram | Sparse term counts / adjacent token-or-character features. | Lexical feature representations with versioned tok
  '| Tuple / graph | Typed record / nodes and typed edges. | Graph projections require evidence-bound edge admission; similarity is not onto
  '| Matrix / tensor / GEMM / cuBLAS | Dense numeric arrays and GPU matrix multiplication. | Numeric execution only; dtype/layout/revision a
  '| `rg` / `sed` | Ripgrep search / stream editing. | Source-navigation utilities, not parsers or canonical indexers. |',
  '| RAPIDS / cuVS / cuGraph | GPU data processing / vector search / graph analytics libraries. | Optional executors over frozen qualified i
  '| NetworkX | Python graph construction and algorithms, used here as a CPU reference/parity oracle. | Compare against the same frozen, sou
~~~

grade:  <!-- 23 e342d0fef338 -->

## 24. parent-atlas-agentic-repair-fabric (train)

> Live repair execution, live Go Retrieval adoption, live OAK availability, and ContextManifest/PromptPlan route adoption remain separate gates. The fixture proof must not be promoted to a production repair claim. **Read-only boundary probe (2026-10-01):** Go Retrieval `:8100/health` returned `healthy` / `READY_FULL` with PostgreSQL, Qdrant, and embedding service connected. OAK `:8095/oak/health` returned available in `READ_ONLY_SHADOW` mode with `canonicalAuthority=false`; a bounded `/oak/search` for `postgresql` returned zero matches. These establish service health only, not task/evidence resolution, route adoption, or repair execution. The existing `/api/atlas/mastra-agent` source route validates ContextManifest/PromptPlan bindings, but no live request or repair tool dispatch was performed. Keep this task open until independent route/readback receipts exist; no source, database, cache, graph, or checkbox mutation was performed for this probe.

**A** `scripts/atlas/build-production-hardening-topk-v1.mjs:101-160`

~~~
  },
  {
    list: 'atlas', id: 'PA-01', score: 100, effort: 'M', risk: 'BLOCKING',
    title: 'Keep Graphify projection blocked until G7/G8 receipts are current',
    action: 'Refresh repository admission, execution authority, immutable snapshot hash semantics, and topology/source-revision readback. Th
    evidence: [
      ['packages/parent-atlas/src/core/graphify-daily-preflight-v1.ts', 1, 'Read-only Graphify planner owner.'],
      ['packages/parent-atlas/src/core/graph-snapshot-v2.ts', 1, 'Snapshot/revision contract owner.'],
      ['.tmp/atlas/active-goal-proof-report-20261030.md', 1, 'Current local proof ledger; verify latest gate section.'],
      ['C:/Users/james/.codex/attachments/93bdece9-5cc1-4ef6-9bc4-42de9f763ca5/Pasted text.txt', 7, 'Historical projection verdict: NOT_SAFE
    ],
    gate: 'Exact current repository/snapshot/source bindings and independently verified readback; no seed/export before approval.'
~~~

grade:  <!-- 24 1edc3e60ed75 -->

**B** `scripts/atlas/build-master-toc-v2.mjs:251-310`

~~~
  'Query classification and explicit keyword suggestions',
  '  → SearchRuntime candidate generation and one-vote-per-logical-lane fusion',
  '  → PostgreSQL identity/revision/evidence qualification',
  '  → optional graph neighborhood and aligned feature matrix',
  '  → advisory PCA/SVD, clustering, or MLP ranking',
  '  → ACE cards and ContextManifest admission/token budget',
  '  → compiled prompt → Ornith synthesis/tool proposal → validated outcome receipt',
  '```',
  '',
  'This is a composition target, not a claim that the complete live path is proven. EmbeddingGemma supplies the dense embedding lane; Ornith
  '',
  '**Current graph-compute evidence:** `parent-atlas-ontology-kernel/tasks.md` records NetworkX/cuGraph PageRank parity on the 18-edge Svelt
~~~

grade:  <!-- 24 415de68b767b -->

**C** `sveltekit-frontend/src/lib/server/atlas/atlas-mastra-adapter.ts:1-60`

~~~
import { z } from 'zod';
import { refuseVerifiedContextV1, verifyVerifiedContextMastraReadbackV1, VerifiedContextRequestV1Schema, VerifiedContextResponseV1Schema, ty

// The frontend deliberately keeps this local tool seam until a real Mastra
// runtime is proven compatible with the PostgreSQL/Drizzle ownership model.
// The isolated @deeds/atlas-orchestrator workspace declares @mastra/core 1.71.0.
// Mastra's own storage packages (@mastra/pg, @mastra/redis) would create a second
// persistence owner beside Drizzle/PostgreSQL and Valkey, so they stay unwired.
// This shim preserves the call shape (id/description/inputSchema/outputSchema/
// execute) so the seven tool definitions remain callable, while making no
// claim that Mastra's agent loop, workflow runtime, or snapshot persistence is
// live. AFC-14/AFC-15 must remain open until a compatible runtime is proven.
~~~

grade:  <!-- 24 64139d01490f -->

**D** `scripts/atlas/audit-parent-atlas-mcp-agentic-workflow-v1.mjs:51-90`

~~~
  findings: {
    fixerPatternStoreClassification: 'CONFIRMED_DISCREPANCY: generated docs/reports/mcp-tool-registry-index.json says permissions=read_only 
    traceInvocationPersistence: 'Tools registered after the registerTool monkey-patch record observations in Engram (PostgreSQL-backed path)
    operatorToken: { finding: 'The verifier rejects missing/short tokens and an unconfigured secret, then compares SHA-256 digests with timi
    viterbi: 'No registered/callable Viterbi routing tool was established by this bounded source audit. Keep Viterbi as a challenger.',
    liveToolList: 'NOT_RUN; static registration does not prove deployed process availability or loaded-source revision.',
    workflow: 'Tool discovery and preflight exist. Evidence materialization, retrieval, recommendation, verification, and mutation are disti
    dependencyReferences: { priorReportedWorkboardTasks: 4077, unique: 7, ambiguous: 2, unresolved: 9, status: 'REVIEW_REQUIRED; no edges in
  },
  openGates: [
    'TRACE token configured and positive/negative live comparison verified by operator without exposing the secret.',
    'TRACE operator restart and live system_health response for optional rerank behavior.',
~~~

grade:  <!-- 24 6bdda89076f2 -->

**E** `.codex/hooks/parent-atlas-validation-context.mjs:1-27`

~~~
  process.exit(0);
}

const prompt = typeof event.prompt === 'string' ? event.prompt : '';
const relevant = /parent\s*atlas|\batlas\b|\btrace\s*mcp\b|\bgan\b|phase\s*85|backfill|embedding|retrieval|cache|provenance|promotion|eviden
if (!relevant) process.exit(0);

const reminders = [
  'Parent Atlas evidence workflow: the existing `atlas-tools` MCP exposes `classify_intent`, `build_agentic_rag_context`, `find_source_refs`
  'GAN proof status must distinguish CREATED, WIRED, PROVEN, and DONE. Record the exact command, exact observed output, report/artifact path
  'Embedding backfill admission: do not retry `--apply` while source/workspace revisions, target-column reconciliation, or embedding-model/p
  'Do not let retrieval or a passing test mark OpenSpec tasks complete. Do not persist hidden reasoning, KV cache, or tensors. Keep PostgreS
~~~

grade:  <!-- 24 86a05cf2a899 -->

**F** `scripts/atlas/audit-openspec-capability-progress-v1.mjs:51-110`

~~~
    readiness: 'Contract and fixture replay are proven; live canonical prefill and cache promotion remain downstream of lineage and freeze.'
  },
  {
    id: 'dag_synthesis',
    label: 'DAG synthesis, HyperGraphRAG and agentic execution',
    terms: ['dag', 'execution-pipeline', 'synthesis', 'orchestration', 'agentic', 'hypergraph', 'hyperrag', 'promptplan'],
    progression: ['qualified evidence', 'retrieval plan', 'CandidateOrdinal cohort', 'ContextManifest', 'PromptPlan', 'bounded synthesis rec
    readiness: 'Planning and deterministic fixture DAGs are available; live synthesis must consume canonicalized ACE context only.',
  },
  {
    id: 'acp_a2a_mcp',
    label: 'ACP, A2A, MCP and tool transport',
~~~

grade:  <!-- 24 b327c60ce555 -->

**G** `scripts/atlas/build-production-hardening-topk-v1.mjs:51-110`

~~~
      ['docker-compose.yml', 1, 'Compose service definition is the source for the host/container port mapping; inspect the RabbitMQ service 
      ['sveltekit-frontend/src/lib/server/config/load-runtime-env.js', 1, 'Runtime environment precedence owner.']
    ],
    gate: 'Credential-safe connection proof from the same process/network namespace as the caller.'
  },
  {
    list: 'atlas', id: 'PA-01', score: 100, effort: 'M', risk: 'BLOCKING',
    title: 'Keep Graphify projection blocked until G7/G8 receipts are current',
    action: 'Refresh repository admission, execution authority, immutable snapshot hash semantics, and topology/source-revision readback. Th
    evidence: [
      ['packages/parent-atlas/src/core/graphify-daily-preflight-v1.ts', 1, 'Read-only Graphify planner owner.'],
      ['packages/parent-atlas/src/core/graph-snapshot-v2.ts', 1, 'Snapshot/revision contract owner.'],
~~~

grade:  <!-- 24 c5c362266f5e -->

**H** `scripts/atlas/build-master-toc-v2.mjs:351-410`

~~~
  '| Naive Bayes / logistic regression / XGBoost / MLP | Supervised classification or ranking from labeled query-candidate examples. | Requi
  '| HMM / query intent | Models sequential or intent state to select tools, budgets, or retrieval lanes. | Routing only; it does not establ
  '| Did-you-mean / keyword suggestions | Offers lexical alternatives for a query. | Keep suggestions explicit and user-visible; do not sile
  '| Neo4j / NetworkX / cuGraph | Neo4j is a relationship projection; NetworkX can serve as a CPU reference; cuGraph is an optional GPU exec
  '| Trilinear / tricubic interpolation | Interpolates values on a defined regular grid or qualified topology. | Not a generic embedding ran
  '| Tang-inspired low-rank sampling | Samples a low-rank approximation under a specified data-access model. | Not drop-in Top-K; qualify l2
  '| Quaternion / QVM | Quaternion algebra can represent rotations; QVM provides math and interoperability utilities. | Atlas embeddings are
  '| Node-API / native bridge | Stabilizes the Node-facing addon ABI across supported Node versions. | Does not stabilize LibTorch, CUDA, Te
  '| MLP / probability output | A learned model can score a fixed candidate pool. | Sigmoid/softmax scores are not automatically calibrated;
  '| AlphaGo / TabFM research analogies | External research can suggest evaluation methods or experiments. | AlphaGo self-play is not Atlas 
  '',
  'These methods are separate experiment stages: candidate generation → deterministic fusion → optional feature/reranking challengers → sour
~~~

grade:  <!-- 24 e342d0fef338 -->

**I** `scripts/atlas/prove-p11-primeagent-ornith-rlm-e2e-v1.mts:401-460`

~~~
      patchPlan: `OPTION[prime_ornith_handoff]: execute RG_EXACT_SEARCH on ${primaryEntry.canonicalId} with <rlm_call label="${primaryEntry.
      validationPlan: 'Verify replayResult.finalState === COMPLETE and writesPerformed === false.',
      evidenceRefs: ordered.flatMap((e) => [e.sourceRef, e.canonicalId]),
    },
    contextManifest
  );

  const receipt = {
    schema: 'atlas.p11-primeagent-ornith-rlm-e2e-receipt.v1',
    status: 'FIXTURE_ONLY',
    proofScope: 'FIXTURE_REPLAY_AND_CONTRACT_PROOF',
    liveProductionProven: false,
~~~

grade:  <!-- 24 f59445406abe -->

**J** `scripts/atlas/prove-agentic-repair-fabric-v2.mjs:51-93`

~~~
  open: [
    'Live Go Retrieval is reachable, but sampled results lack chunk_id/source_revision lineage and remain non-promotable.',
    'Live OAK transport is reachable in READ_ONLY_SHADOW mode, but the bounded fixture returned no ontology matches.',
    'Repair execution remains approval-gated; the TS2345 fixture is plan-only.',
    'Canonical source/symbol/ontology authority remains upstream of promotion.',
  ],
  outputTail: output.slice(-2000),
};
body.receiptChecksum = `sha256:${createHash('sha256').update(JSON.stringify(body), 'utf8').digest('hex')}`;
mkdirSync(join(root, 'docs/reports'), { recursive: true });
writeFileSync(reportPath, `${JSON.stringify(body, null, 2)}\n`, 'utf8');
console.log(JSON.stringify({ status: body.proven ? 'AGENTIC_REPAIR_FABRIC_V2_PROVEN' : 'AGENTIC_REPAIR_FABRIC_V2_REVIEW_REQUIRED', passedFil
~~~

grade:  <!-- 24 fdbf8b35bffd -->

## 25. parent-atlas-analysis-pass-ornith-adapter (held_out)

> 3.3 **Stopping here per this task's own instruction — this needs an operator decision, not unauthorized build work.** Open questions for the operator, not assumed: (a) which bigram writer is canonical — `search/engram-bigram.ts` (currently the only one actually invoked) or `ai/engram-memory.ts` (richer BMU/SOM-cell linkage, currently unused) — and should the other be archived per this repo's archive-not-delete convention; (b) what event in the real pipeline should count as "a validated lesson" worth calling `recordWorkflowMemory` for (e.g. a `graphify_runs` completion with zero hard-fail gates? an accepted agentic fix with passing tests?) — this is a product/architecture decision, not a wiring gap; (c) whether the standalone `scripts/atlas/sync-engram-memory.mjs` lesson-sync path should be retired, reconciled into the same schema as `EngramWorkflowMemory`, or left as a genuinely separate capability (it syncs workspace/cluster/feature-level memories, not per-query workflow lessons — plausibly a different logical capability that only *looks* like a duplicate because of the shared `ace:engram:` prefix and `workflow_lesson` string). Do not build a fix for any of these until the operator picks a direction.

**A** `sveltekit-frontend/src/lib/server/ai/engram-memory.ts:51-110`

~~~
    `ace:engram:vec64:${filePath}`,
    Array.from(vec).join(','),
    'EX',
    QUERY_TTL
  );
  return true;
}

/**
 * Return DYM suggestions for a query using two sources:
 *   1. Bigram transitions — what users queried AFTER this exact query
 *   2. BMU spatial locality — what other queries landed in the same SOM cell
~~~

grade:  <!-- 25 19b47a2b80be -->

**B** `sveltekit-frontend/tests/intent-ranker.spec.ts:1-60`

~~~
      // Mock Engram Adapter for this case
      const mockEngramAdapter: LocalEngramMemoryAdapter = {
        getRoutingHints: async (query: string) => ({
          queryHash: `hash:${query}`,
          didYouMean: tc.expectedDidYouMean[0],
          priorQueries: tc.expectedDidYouMean,
          bmuHints: [],
          clusterHints: [],
          workflowMemories: tc.expectedCards.map((card) => ({
            memoryType: 'workflow_lesson',
            summary: card,
            featureKeys: [card],
~~~

grade:  <!-- 25 3d7761716f93 -->

**C** `sveltekit-frontend/src/lib/server/memory/local-engram-memory-adapter.ts:1-60`

~~~
import { getRedis } from '$lib/server/redis.js';
import { hashQuery, recordEngramTransition, getDidYouMeanFromEngram } from '$lib/server/ai/engram-memory.js';

export type EngramWorkflowMemory = {
  memoryType: 'retrieval_lesson' | 'debug_lesson' | 'workflow_lesson';
  summary: string;
  featureKeys: string[];
  clusters: string[];
  taskKeys?: string[];
  sourceRefs: string[];
  accepted: boolean;
  testsPassed: boolean;
~~~

grade:  <!-- 25 414ab81fee0f -->

**D** `sveltekit-frontend/src/lib/server/search/engram-bigram.ts:51-110`

~~~
// ── Read path ─────────────────────────────────────────────────────────────────

export interface EngramSuggestion {
  suggestion: string;
  /** Normalised 0–1: 1 - exp(-freq/5) — smooth exponential, no hard saturation */
  score:      number;
  hitCount:   number;
  source:     'engram';
}

/**
 * Look up next-query suggestions for `query` from the bigram engram index.
~~~

grade:  <!-- 25 421de79912c0 -->

**E** `sveltekit-frontend/src/lib/server/ai/engram-memory.ts:1-60`

~~~
 *   - Records the current query text by hash
 *   - Links prev → current as a bigram transition (sorted set, score = frequency)
 *   - Links current query to its SOM BMU cell (for spatial DYM)
 *
 * Redis keys:
 *   ace:engram:query:{hash16}      STRING  — original query text (TTL 7d)
 *   ace:engram:bigram:{prevHash}   ZSET    — next-query hashes, score = frequency
 *   ace:engram:bmu:{row}:{col}     ZSET    — query hashes near this BMU, score = visits
 *   ace:engram:query-bmu:{hash16}  STRING  — "row:col" of the query's BMU (TTL 7d)
 */

import { qHash, recordEngramTransition as recordCanonicalEngramTransition } from '$lib/server/search/engram-bigram.js';
~~~

grade:  <!-- 25 7fcd4f303bd5 -->

**F** `sveltekit-frontend/src/lib/server/atlas/indexing/graphify-source-inventory-writer-v2.ts:651-710`

~~~
// Nothing anywhere in this repo ever transitions a row to 'COMPLETED' — confirmed via
// `scripts/atlas/audit-graphify-lifecycle-owner-v1.mjs` (`transitionPrimitiveExists: false`)
// and a repo-wide grep. LINEAGE-01 explicitly gates on a completed `graphify_runs` row
// ("the current Graphify run is still RUNNING with no completion receipt"), so this was a
// genuine missing primitive, not a stylistic gap. This function is that primitive: it closes
// exactly one RUNNING row by run_id, with the same fail-closed + independent-readback
// discipline as the writer above. It intentionally does NOT decide which row to close, nor
// open new rows — wiring it into the live graphify:daily fanout chain (which does not
// currently open a graphify_runs row at all, since it never calls the writer above) is a
// separate, distinct piece of work: that chain would first need a resolved
// WorkspaceRevisionRecordV1, which is itself gated behind LINEAGE-01's own still-open
// namespace/revision authority work. Do not force that wiring here to avoid recreating the
~~~

grade:  <!-- 25 89eb236494bc -->

**G** `sveltekit-frontend/tests/unit/local-engram-memory-adapter.test.ts:51-88`

~~~
    expect(engramMemoryModule.recordEngramTransition).toHaveBeenCalledWith(
      mockRedis,
      expect.objectContaining({ currentQuery: 'test', somRow: 1, somCol: 2 })
    );
  });

  it('rejects memories containing forbidden thinking-token fields', async () => {
    const badMemory: any = {
      summary: 'lesson with hiddenThoughts',
      memoryType: 'workflow_lesson',
      hiddenThoughts: 'I am thinking...',
      accepted: true,
~~~

grade:  <!-- 25 8e5d50c6b8a8 -->

**H** `sveltekit-frontend/src/lib/server/memory/local-engram-memory-adapter.ts:51-110`

~~~
    const queryHash = hashQuery(query);
    
    // 1. Get Did-You-Mean suggestions (Bigram/BMU)
    const suggestions = await getDidYouMeanFromEngram(redis, query, 5).catch(() => []);
    
    // 2. Get BMU hint
    const bmuKey = await redis.get(`ace:engram:query-bmu:${queryHash}`).catch(() => null);
    
    // 3. Get Hot Workflow Memories (Validated lessons)
    // In this phase, we look for memories tagged with current query context or generic hot lessons
    const workflowJson = await redis.get(`ace:engram:workflow:hot:${queryHash}`).catch(() => null);
    const workflowMemories: EngramWorkflowMemory[] = workflowJson ? JSON.parse(workflowJson) : [];
~~~

grade:  <!-- 25 999cb04adb49 -->

**I** `scripts/atlas/sync-engram-memory.mjs:101-160`

~~~
if (WRITE) console.log(`Successfully synced ${writes.length} engram memories to Redis in ${elapsed}s.`);

const report = {
  repo: config.repoName,
  runId: EFFECTIVE_RUN_ID,
  generatedAt: new Date().toISOString(),
  dryRun: !WRITE,
  health,
  routeCount: routeSummary(routeMap).total,
  workspaceCount: workspaceCounts.size,
  clusterCount: clusterCounts.size,
  featureCount: featureCounts.size,
~~~

grade:  <!-- 25 a665a361a91d -->

**J** `scripts/atlas/sync-engram-memory.mjs:51-110`

~~~
const topClusters = topEntries(clusterCounts, 10);
const topFeatures = topEntries(featureCounts, 10);

for (const { key: workspace } of topWorkspaces.slice(0, 3)) {
  candidates.push(sanitizePayload({
    id: `engram:${workspace}`,
    repo: config.repoName,
    workspace,
    memory_type: 'workflow_lesson',
    summary: `Workspace ${workspace} hot context lesson`,
    content: `Top files and routes for ${workspace}`,
    accepted: true,
~~~

grade:  <!-- 25 c5ede2a30def -->

## 26. parent-atlas-ast-summary-lineage-pipeline (held_out)

> 0.1 Confirm the `:8095` `/ast/chunk` route is the only chunker owner: `rg -n "ast/chunk" python sveltekit-frontend/src scripts`.

**A** `sveltekit-frontend/src/lib/server/ai/parent-atlas-workstation-domain-classifier.ts:1-60`

~~~
/**
 * Parent Atlas Workstation Domain Classifier
 *
 * Copied-and-adapted from `code-intel-service.ts`'s TreeChunker + AST-grep + OKF
 * domain-classification + embedding + Qdrant + Redis-centroid pipeline
 * (see `sveltekit-frontend/src/lib/server/ai/code-intel-service.ts` lines ~324-1060).
 * That pipeline classifies source into AUTH/DATA/API/UI/SHARED (generic web-app domains).
 * This module classifies into the Parent Atlas Workstation lane taxonomy instead
 * (identity, export/storage, graph, telemetry, embedding, ontology, transport, compiler,
 * runtime/training — see `parent-atlas-workstation-todo.md` section headers, which are
 * the ground truth this taxonomy was derived from).
 *
~~~

grade:  <!-- 26 087ae77154f9 -->

**B** `sveltekit-frontend/src/lib/server/atlas/indexing/graphify-structural-materializer.spec.ts:1-60`

~~~
        provider: 'treesitter-chunker-8095',
        status,
        diagnostics: status === 'PROVEN' ? [] : ['Tree-sitter ERROR at line 1'],
        evidence: {
          schema: 'atlas.ast.evidence.v1', engine: 'treesitter-chunker', engine_version: 'test', language: 'typescript', file_path: input.so
          chunks: [{
            upstream_chunk_id: native ? 'chunk-1' : undefined,
            upstream_node_id: native ? 'node-1' : undefined,
            upstream_file_id: native ? 'file-1' : undefined,
            upstream_symbol_id: native ? 'symbol-1' : undefined,
            node_type: 'function_declaration', kind: 'function', name: 'example',
            parent_route: ['module', 'example'], parent_context: 'module',
~~~

grade:  <!-- 26 09ba8a2bc47b -->

**C** `scripts/atlas/parent-atlas-gates-v1.mjs:101-124`

~~~
    { httpOk: nlp.ok, tree_sitter: caps.tree_sitter ?? null, ast_grep: caps.ast_grep ?? null, spacy: caps.spacy ?? null },
    'Structural NLP capabilities must be present on :8095.');
}

// Lineage alignment: sample Qdrant chunk_ids against the halfvec and vec768 columns
gate('GATE-ALIGN-01', 'lineage', 'FAIL',
  { note: 'Qdrant codebase_chunks_768 sample (2026-10-12): 1,302 of 1,312 chunk_ids map to content_embedding (halfvec); none to content_embe
  'Owner conflict between columns is unresolved; cannot be a PASS until one owner is recorded.');

const summary = gates.reduce((acc, g) => ((acc[g.status] = (acc[g.status] || 0) + 1), acc), {});
const receipt = {
  schema: 'atlas.gates.v1',
~~~

grade:  <!-- 26 0e19f83d8acc -->

**D** `python/test_atlas_structural_provenance.py:51-110`

~~~
        alignment_status=None,
        attributes={},
    ))
    assert result["grounded"] is False
    assert result["char_interval"] is None


# --- find_occurrence_positions (CSGR-3, 2026-08-29) ---
# Regression test for the real live finding: treesitter-chunker's flat name-string lists made
# every AstEvidenceEdge inside one chunk inherit the SAME chunk-level position — 94.8% of
# unresolved_target edges shared a position with a sibling in the live corpus (see
# openspec/changes/parent-atlas-compiler-semantic-graph-resolution/tasks.md). These cases are the
~~~

grade:  <!-- 26 0ec0344f6f79 -->

**E** `packages/parent-atlas/test/structural-extraction.test.mjs:1-60`

~~~
    ast_grep_observations: [],
    langextract_observations: [],
    ...overrides,
  };
}

test('treesitter-chunker IDs remain upstream provenance and do not mint canonical Atlas IDs', () => {
  const result = compileStructuralExtractionFabric(baseInput({
    ast_grep_observations: [{
      observation_id: 'astg-1',
      rule_id: 'sveltekit-patch-route',
      source_ref: 'src/routes/api/cases/[id]/+server.ts',
~~~

grade:  <!-- 26 75108de00173 -->

**F** `sveltekit-frontend/src/lib/server/trpc/routers/ast-sidecar.ts:1-60`

~~~
/**
 * tRPC-facing boundary for the Python NLP sidecar (miniforge_nlp_sidecar_v2.py,
 * Docker port 8095) — Consiliency treesitter-chunker structural evidence.
 *
 * This does not create a second HTTP client to the sidecar: it wraps the
 * existing create8095AstProvider()/createMiniforgeNlpSidecarClient() from
 * graphify-structural-materializer.ts / miniforge-nlp-sidecar.ts, the same
 * client the AST corpus parity proof (scripts/atlas/prove-node-tree-sitter-
 * corpus-parity-v2.mts) and Graphify indexing already use. tRPC's role here
 * is purely the typed contract boundary for SvelteKit route/client callers —
 * the Python leg underneath remains HTTP+JSON (tRPC has no native
 * cross-language type inference into a non-TypeScript server; the Zod
~~~

grade:  <!-- 26 75bafd107447 -->

**G** `sveltekit-frontend/src/lib/server/atlas/indexing/graphify-symbol-writer-v1.spec.ts:51-110`

~~~
        upstream_node_id: 'node-method',
        upstream_file_id: 'file-native',
        upstream_symbol_id: 'symbol-method',
        upstream_chunk_id: 'chunk-method',
        source_ref: sourceRef,
        language: 'typescript',
        node_type: 'method_definition',
        kind: 'method',
        symbol_name: 'run',
        parent_route: ['module', 'Example'],
        parent_context: 'Example',
        byte_start: 24,
~~~

grade:  <!-- 26 7967530e0997 -->

**H** `scripts/atlas/runtime-ownership-gap-proposals-v1.mjs:51-110`

~~~
    [
      ['sveltekit-frontend/src/lib/server/ai/openai-facade.ts', 'runChatCompletion', 'CANONICAL_OWNER', 'Imported by routes/api/v1/chat/comp
      ['sveltekit-frontend/src/routes/api/v1/chat/completions/+server.ts', 'POST', 'ADAPTER', 'HTTP surface.'],
    ]],
  ['materializer', 'UNRESOLVED',
    'Two different jobs that share the export name materializePacket: ace-materializer projects validated packets to Qdrant/Redis mirrors; p
    [
      ['sveltekit-frontend/src/lib/server/ace/ace-materializer.ts', 'materializePacket', 'EXPERIMENT', 'Mirror projection writer (Qdrant + b
      ['sveltekit-frontend/src/lib/server/acp/packet-materializer-pipeline.ts', 'materializePacket', 'EXPERIMENT', 'Postgres-first 5-step tr
    ]],
  ['indexing', 'PROPOSED_OWNER',
    'Analyzed 2026-12-10 from docs/reports/semantic-768-writer-ownership-followup-20261003.json (18 writers, verdict OWNER_NOT_PROVEN; it pr
~~~

grade:  <!-- 26 b2827d406b83 -->

**I** `python/miniforge_nlp_sidecar.py:701-760`

~~~
        json.dumps(language_pairs, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    ).hexdigest()
    return {
        "service": "parent-atlas-compute-sidecar",
        "ast": {
            "engine": "treesitter-chunker" if TREESITTER_CHUNKER_AVAILABLE else "unavailable",
            "available": TREESITTER_CHUNKER_AVAILABLE,
            "xref": TREESITTER_CHUNKER_AVAILABLE,
            "repositoryProcessing": TREESITTER_CHUNKER_AVAILABLE,
            "languageVocabularies": [
                {
                    "sourceOwner": "python/miniforge_nlp_sidecar.py::_AST_LANGUAGE_EXTENSIONS",
~~~

grade:  <!-- 26 c9f590a6a66b -->

**J** `sveltekit-frontend/src/lib/server/atlas/indexing/graphify-structural-projection-pipeline-v1.spec.ts:1-60`

~~~
    evidence: {
      schema: 'atlas.ast.evidence.v1',
      engine: 'treesitter-chunker',
      engine_version: 'test',
      language: 'typescript',
      file_path: sourceRef,
      source_revision: sourceRevision,
      chunks: [{
        upstream_node_id: 'node-patch',
        upstream_file_id: 'file-route',
        upstream_symbol_id: 'symbol-patch',
        upstream_chunk_id: 'chunk-patch',
~~~

grade:  <!-- 26 e8217ec2c39b -->

## 27. parent-atlas-best-fit-score-fabric (held_out)

> 3.6c XGBOOST-OBJECTIVE-COMPARE-01 remains open. Added the read-only comparison gate `scripts/atlas/compare-xgboost-objectives-v1.py` and ran it against the two existing, immutable candidates. Both reports share dataset revision `f40d36559bfcd65b`, the same feature-schema state, finite aggregate/per-trace metrics, and 42 overlapping traces, but they do **not** represent one frozen validation cohort: 144 trace IDs are unique to each report and validation rows differ (`19,844` vs `20,199`). The audit therefore emits `BLOCKED_NON_IDENTICAL_VALIDATION_COHORT`, keeps `promotionAllowed=false`, and records overlap metrics only as diagnostics (rank-minus-regression delta `0.0` on all three metrics). Report: `docs/reports/xgboost-objective-compare-v1.json`. To close this task, persist one deterministic train/validation split and rerun both objectives against that exact cohort; do not select an objective or promote either artifact from the current reports.

**A** `scripts/atlas/compare-xgboost-objectives-v1.py:101-160`

~~~
            },
        }
        overlap_metrics["deltaRankMinusRegression"] = {
            key: overlap_metrics["rankNdcg"][key] - overlap_metrics["regression"][key] for key in METRICS
        }

    return {
        "schema": "parent-atlas-xgboost-objective-comparison-v1",
        "status": status,
        "promotionAllowed": False,
        "writesPerformed": False,
        "comparisonBasis": "same frozen validation trace cohort, not aggregate metrics alone",
~~~

grade:  <!-- 27 0697c4302ea2 -->

**B** `scripts/atlas/compare-route05-mlp-vs-xgboost-v1.py:1-60`

~~~
"""ROUTE-04 / ROUTE-05: MLP vs XGBoost comparison on reviewed EG2 features.

Consumes only a reviewed, frozen v2 dataset with EG2 lineage and independent labels.
The feature producer emits no labels; `diagnosticScore` and the legacy
`observable_reward` are never training targets. Runs group-held-out evaluation for
PyTorch MLP and XGBoost on the exact same split, and writes
`docs/reports/route05-mlp-vs-xgboost-comparison-v1.json` (`canonicalAuthority=False`).
"""

from __future__ import annotations

import csv
~~~

grade:  <!-- 27 3f622db6f7e7 -->

**C** `scripts/atlas/train-xgboost-reranker.py:451-510`

~~~
        print(f'Feature matrix: {X.shape[0]:,} × {X.shape[1]} | label range [{y.min():.3f}, {y.max():.3f}]')
        print(f'Positive labels (>0): {(y > 0).sum():,} ({100*(y>0).mean():.1f}%)')
        print(f'Unique trace IDs:     {len(set(groups)):,}')
        X_train, y_train, groups_train, X_val, y_val, groups_val = train_val_split(X, y, groups)

    print(f'\nTrain: {X_train.shape[0]:,} rows ({len(set(groups_train))} traces)')
    print(f'Val:   {X_val.shape[0]:,} rows ({len(set(groups_val))} traces)')

    # 3.6b — save to the immutable, content-addressed candidate path FIRST (always). The
    # canonical models/xgboost-reranker.ubj (or lgbm-reranker.txt) is touched only afterward,
    # and only when --promote was passed explicitly.
    slug = 'lightgbm' if args.lightgbm else objective_slug(args.objective)
~~~

grade:  <!-- 27 5e151aee73f5 -->

**D** `sveltekit-frontend/src/lib/server/retrieval/xgboost-promotion-policy-v1.spec.ts:1-59`

~~~
			deterministicReplay: false,
		}));
		expect(result).toEqual({
			status: 'BLOCKED',
			promotionAllowed: false,
			failedChecks: ['FEATURE_SCHEMA_MISMATCH', 'NON_DETERMINISTIC_REPLAY'],
		});
	});

	it('rejects tampered policy receipts and invalid promotion flags', () => {
		const policy = buildXgboostPromotionPolicyV1(base);
		expect(() => verifyXgboostPromotionPolicyV1({ ...policy, modelRevision: 'sha256:other' })).toThrow(/CHECKSUM/);
~~~

grade:  <!-- 27 60ab759c5443 -->

**E** `sveltekit-frontend/src/lib/server/retrieval/xgboost-promotion-policy-v1.ts:51-77`

~~~
		policy = verifyXgboostPromotionPolicyV1(value);
	} catch {
		return { status: 'BLOCKED', promotionAllowed: false, failedChecks: ['POLICY_INVALID'] };
	}

	const checks = [
		['CANDIDATE_SET_MISMATCH', policy.candidateSetIdentical],
		['FEATURE_SCHEMA_MISMATCH', policy.featureSchemaMatched],
		['PREDICTION_COUNT_MISMATCH', policy.predictionCountMatched],
		['NON_FINITE_PREDICTION', policy.finitePredictions],
		['NON_DETERMINISTIC_REPLAY', policy.deterministicReplay],
		['STATISTICALLY_CREDIBLE_REGRESSION', policy.noStatisticallyCredibleRegression],
~~~

grade:  <!-- 27 6bf50ce89e71 -->

**F** `scripts/atlas/audit-dspy-gepa-subprompts-v1.mjs:51-110`

~~~
    title: 'Human-reviewed program promotion',
    status: 'OPEN',
    evidence: ['packages/parent-atlas/src/core/agentic-workflow-control-plane.ts'],
    next: 'Require review, held-out proof, hard-gate non-regression, and an immutable promotion receipt.'
  },
];

const report = {
  schema: 'atlas.dspy-gepa-subprompt-audit.v1',
  generatedAt: new Date().toISOString(),
  timestampMethod: 'AUDIT_EXECUTION_TIME',
  scope: 'repository-read-only',
~~~

grade:  <!-- 27 762a25ffab7c -->

**G** `scripts/atlas/train-xgboost-reranker.py:201-260`

~~~
        label_field=LABEL_COL,
    )
    group_labels = [dataset.qid_labels[i] for i in dataset.qid]
    return dataset.X, dataset.y, dataset.qid, group_labels


def evaluate_ranking(model, X_val, y_val, val_groups: list[str]):
    """Group val rows by trace_id, rank by predicted score, compute NDCG@5, NDCG@10, MRR@10 —
    the same three metrics regardless of training objective (XGBOOST-OBJECTIVE-METRIC-ALIGNMENT-01
    'final ranking evaluation' set), so a reg:squarederror run and a rank:ndcg run are judged on
    identical criteria. Also returns PER-TRACE metrics (not just the aggregate average) so a
    future objective comparison can inspect whether a challenger's aggregate gain comes from
~~~

grade:  <!-- 27 820a64a040dc -->

**H** `scripts/atlas/compare-xgboost-objectives-v1.py:51-110`

~~~

    checks = {
        "objectivesPresent": True,
        "datasetRevisionMatched": regression.get("dataset_revision") == ranking.get("dataset_revision"),
        "featureSchemaRevisionMatched": regression.get("feature_schema_revision") == ranking.get("feature_schema_revision"),
        "validationTraceSetMatched": not only_reg and not only_rank,
        "validationRowCountMatched": regression.get("val_rows") == ranking.get("val_rows"),
        "perTraceCandidateCountsMatched": all(
            reg_traces[trace_id].get("n_candidates") == rank_traces[trace_id].get("n_candidates")
            for trace_id in common
        ),
        "finiteAggregateMetrics": all(
~~~

grade:  <!-- 27 992738720cdf -->

**I** `scripts/atlas/audit-packet-write-revision-contract-v1.mjs:101-160`

~~~
    schema: 'atlas.packet-write-revision-contract.v1',
    generatedAt: new Date().toISOString(),
    mode: 'READ_ONLY',
    writesPerformed: false,
    gate: 'PACKET_WRITE_REVISION_CONTRACT_01',
    primaryQuestion: 'Can semantic-packet-writer.ts::persistCanonicalSemanticPacketEmbedding and mcp-tool-implementations.ts::toolIdentityRe
    primaryAnswer: overlapExists
      ? 'YES -- overlapping identity columns found, see identityColumnsWrittenByToolIdentityRecover'
      : 'NO, not currently -- verified by direct source read of both functions (twice, in the prior PACKET_REGISTRY_WRITER_OWNERSHIP_01/01B 
    correctionToOperatorPremise: 'The operator brief (quoting an external pasted log) states toolIdentityRecover "can overwrite identity rel
    identityColumnsWrittenBySemanticPacketWriter: identityColumnsWrittenBySemanticWriter,
    toolIdentityRecoverActualWriteColumns,
~~~

grade:  <!-- 27 a93fee3ceae9 -->

**J** `sveltekit-frontend/src/lib/server/retrieval/xgboost-promotion-policy-v1.ts:1-60`

~~~
	 policyRevision: z.literal(XGBOOST_PROMOTION_POLICY_REVISION_V1),
	 candidateSetIdentical: z.boolean(),
	 featureSchemaMatched: z.boolean(),
	 predictionCountMatched: z.boolean(),
	 finitePredictions: z.boolean(),
	 deterministicReplay: z.boolean(),
	 primaryMetric: z.literal('NDCG_AT_10'),
	 noStatisticallyCredibleRegression: z.boolean(),
	 modelRevision: z.string().trim().min(1),
	 datasetRevision: z.string().trim().min(1),
	 /** A policy receipt can never promote a model by itself. */
	 automaticPromotion: z.literal(false),
~~~

grade:  <!-- 27 c21fd6ca7122 -->

## 28. parent-atlas-branch-merge-consolidation-aug20 (held_out)

> 2.7 Reconcile the 3 SQL migration templates against the live schema (explicitly deferred — needs operator review per Drizzle Safety Rule)

**A** `sveltekit-frontend/scripts/atlas/audit-openspec-portfolio-v1.mjs:251-310`

~~~
    mayGenerateNewWork: false,
    supersededBy: null,
    note: 'COMPLETE (8/8). No new work.',
  },
  'parent-atlas-unified-symbol-ranking': {
    queueClass: 'FROZEN_REFERENCE',
    currentGateRefs: [],
    mayGenerateNewWork: false,
    supersededBy: null,
    note: 'COMPLETE (17/17). No new work.',
  },
  'parent-atlas-branch-merge-consolidation-aug20': {
~~~

grade:  <!-- 28 24fcd20236a7 -->

**B** `sveltekit-frontend/drizzle/manual/20260912_error_embedding_768.sql:1-41`

~~~
-- Migrates codebase_chunk_index.error_embedding from vector(384) to halfvec(768),
-- matching the canonical embeddinggemma output dimension already used by
-- signature_embedding and content_embedding on this same table.
--
-- Pre-migration state (verified live 2026-09-12): 0/55853 rows populated. The
-- existing idx_codebase_chunk_index_error_embedding_hnsw index uses vector_cosine_ops,
-- which is NOT compatible with halfvec -- it must be dropped and recreated with
-- halfvec_cosine_ops (matching idx_codebase_chunk_latent_256_hnsw's convention on
-- this same table), not just widened in place.
--
-- Per this repo's Drizzle Safety Rule, this file is proposed SQL only -- it is NOT
-- applied by this change. A human must review and run it manually (task 1.3).
~~~

grade:  <!-- 28 5a105ac3deba -->

**C** `.claude/hooks/pretooluse-deny.mjs:1-60`

~~~
// ── Deny patterns ──────────────────────────────────────────────────
//
// Each entry: { tool match, body match (regex), reason }.
// Match against tool first; if names match, test the body regex.
// First match wins.

const RULES = [
  // ── Bash deny-list ──
  { tool: 'Bash', re: /\bnpm\s+run\s+db:push\b/i,
    reason: 'npm run db:push uses drizzle-kit push which can DROP tables. Use drizzle-kit migrate after writing a migration. See drizzle-sch
  { tool: 'Bash', re: /\bdrizzle-kit\s+push\b/i,
    reason: 'drizzle-kit push can silently drop tables not in schema (kg_nodes incident). Use drizzle-kit migrate. See CLAUDE.md "Database M
~~~

grade:  <!-- 28 672623882986 -->

**D** `sveltekit-frontend/drizzle/manual/20260912_latent_128_columns.sql:1-42`

~~~
-- This migration builds the actual latent_128 data only, decoupled from the
-- unbuilt atlas_representations registry bookkeeping.
--
-- latent_128 is a deterministic SLICE_FIRST_N + L2-renormalize view of the already-computed
-- latent_256 column (an autoencoder output) -- NOT a new training run, NOT a slice of the raw
-- 768d embedding (that would be MRL truncation, a different, already-distinct mechanism per
-- this repo's Embedding Dimensions Policy hard rule). Two lanes, matching the two latent_256
-- columns already live:
--   latent_256                 -> latent_128                 (content_embedding's lane)
--   error_embedding_latent_256 -> error_embedding_latent_128 (error_embedding's lane, this change)
--
-- Per this repo's Drizzle Safety Rule, this file is proposed SQL only -- it is NOT applied by
~~~

grade:  <!-- 28 6b5a6eb7c266 -->

**E** `scripts/atlas/triage-openspec-ready-tasks-v2.py:1-60`

~~~
    r"^(operator decision|owner decision|human[- ]?authori[sz]|operator[- ]?authori[sz]|decision required|"
    r"requires? (an )?(explicit )?(operator|human)|migration owner reviews)|"
    r"\b(owner decision:|operator decision:|explicit operator authorization|human-reviewed retain/reject|"
    r"ask the (operator|user)|operator decision, not (wired|fixed)|run only with an explicitly authorized)\b",
    I,
)
DEFER_STRONG = re.compile(
    r"^(explicitly deferred|deferred\b)|\b(deferred this session|deferred to\b|deferred;|remains? (deferred|blocked)|waiting (on|for)|blocke
    I,
)
WORK_VERB = re.compile(
    r"^(implement|add|build|create|wire|prove|run|verify|write|fix|replace|compare|generate|define|extend|document|record|migrate|reconcile|
~~~

grade:  <!-- 28 741548305c51 -->

**F** `scripts/atlas/audit-postgres-contract-mirrors.mjs:401-460`

~~~
    const nonImplicit = liveIndexDiff.onlyInB.filter((indexName) => !isImplicitIndexName(indexName));
    return nonImplicit.length === 0 ? 'IGNORE_IMPLICIT_INDEX' : 'ADD_DRIZZLE_MIRROR';
  }
  if (liveIndexDiff.onlyInA.length || liveIndexDiff.onlyInB.length) {
    return 'NEEDS_REVIEW';
  }

  return null;
}

function classifyTable({ schema, manual, live, tableName, staticIdentityFields, isView: isViewSpec }) {
  const staticColumns = mergeSources([schema, manual].filter(Boolean)).columns;
~~~

grade:  <!-- 28 93873a499802 -->

**G** `sveltekit-frontend/drizzle/manual/20260904b_external_doc_chunks_byte_spans_v1.sql:1-20`

~~~
-- parent-atlas-versioned-doc-intelligence (DOC-05 byte-safe span alignment): adds
-- start_byte/end_byte as the authoritative evidence span on atlas_external_doc_chunks
-- (20260904_external_doc_intelligence_v1.sql), matching this repo's other canonical
-- chunk contract -- CanonicalChunkV1 in
-- parent-atlas-canonical-directory-ingestion-fabric/design.md, which uses
-- startByte/endByte over exact UTF-8 bytes, not start_char/end_char over Python
-- string indices. start_char/end_char (already on the table) remain as secondary,
-- diagnostic-only convenience fields -- never the identity/evidence-span authority.
--
-- Additive only (ALTER ... ADD COLUMN IF NOT EXISTS), per the Drizzle Safety Rule:
-- never rewrite an already-applied migration file, add a new one instead.

~~~

grade:  <!-- 28 95b898a9d5b1 -->

**H** `sveltekit-frontend/drizzle/manual/20260915_atlas_packets_summary_metadata_columns.sql:1-60`

~~~
-- MIGRATION_PENDING and its coverage query fails live with
-- `column "summary" does not exist` -- root-caused precisely (not assumed) to two separate,
-- independent gaps:
--
-- 1. `atlas_packets` already HAS `summary` and `summary_hash` (both `text`, confirmed live via
--    information_schema.columns) -- but is genuinely MISSING the other 5 columns the audit
--    script checks for: `summary_model`, `summary_backend`, `summary_version`,
--    `summary_generated_at`, `summary_metadata`.
-- 2. `parent_atlas_documents` is NOT a real table -- it is a VIEW over `atlas_packets`
--    (see drizzle/manual/parent_atlas_documents_view_widen.sql), and that view's SELECT list
--    does not expose ANY summary-related column, including the 2 that already exist. This is
--    why the audit script's query against `parent_atlas_documents` fails with
~~~

grade:  <!-- 28 abb635c865a1 -->

**I** `scripts/atlas/audit-agentic-receipt-owner-v1.mjs:51-110`

~~~
  {
    id: 'LIVE_POSTGRES_READBACK',
    status: 'DEFERRED_OPERATOR_RUNTIME_GATE',
    path: 'docs/reports/agentic-receipt-owner-audit-v1.json',
    evidence: 'This audit is repository-only; live insert/readback requires an explicitly authorized runtime proof.',
  },
];

const report = {
  schema: 'atlas.agentic-receipt-owner-audit.v1',
  generatedAt: new Date().toISOString(),
  purpose: 'Reconcile the existing agent-work receipt owner with the governed error-agent and LangGraph boundaries.',
~~~

grade:  <!-- 28 b107f3cd6920 -->

**J** `scripts/atlas/triage-openspec-ready-tasks-v1.py:1-60`

~~~
    for line in open(f, "rb"):
        if line.strip():
            d = parser.parse(line).as_dict()
            if d["taskKey"] in want:
                full[d["taskKey"]] = d

I = re.I
HUMAN = re.compile(r"\b(human|operator|owner|user)[- ]?(authori[sz]|approv|decision|review|grant|rotat|run|own)|operator-owned|requires? (an
DEFER = re.compile(r"\b(deferred|defer until|out of scope|not started until|after phase 20|do not (run|start|proceed)|remains? (deferred|blo
STATUS = re.compile(r"(\d[\d,]*\s*/\s*\d[\d,]*|\b\d[\d,.]*\s*%|\bcurrent(ly)?\b.{0,60}\b(is|are|was|reports?)\b|\b(verified|measured|observe
NOTE_START = re.compile(r"^(DEC|NOTE|STATUS|CORRECTION|RESULT|FINDING|OBSERVED|RECEIPT|PARTIAL|DONE|CLOSED|SUPERSEDED)\b", I)
VERB = re.compile(r"^(implement|add|build|create|wire|prove|run|verify|write|fix|replace|compare|generate|define|extend|document|record|keep
~~~

grade:  <!-- 28 ffcc16f45aaf -->

## 29. parent-atlas-candidate-feature-execution-fabric (held_out)

> QUERY-FEATURE-05 only after baseline value is established, evaluate lexical KMeans as a routing challenger; freeze corpus, seed, metric, and recall baseline. clusterId never grants eligibility or another retrieval vote.

**A** `python/atlas_graph_runtime/polars_145d_fusion_reranker_v1.py:201-260`

~~~
    Organizes shard routing only; never grants domain authority or a retrieval vote.
    """
    arr = np.asarray(vectors, dtype=np.float32)
    if arr.ndim != 2 or arr.shape[0] < 2:
        raise ValueError("KMEANS_EXPECTED_2D_NONEMPTY")
    if not np.isfinite(arr).all():
        raise ValueError("KMEANS_NON_FINITE_INPUT")
    k = max(1, min(int(num_clusters), arr.shape[0]))
    norms = np.linalg.norm(arr, axis=1, keepdims=True)
    unit = arr / np.maximum(norms, 1e-12)

    rng = np.random.default_rng(seed)
~~~

grade:  <!-- 29 23f6e1e56264 -->

**B** `sveltekit-frontend/src/routes/api/admin/atlas/synthesize/+server.ts:401-460`

~~~
        hydrated: graphFeatures.size,
        errors: graphFeatureErrors,
      },
      retrievalPlan: {
        sourceFreshness: 'source_ref + trusted snapshot sha256 + git_mutation_provenance; no fabricated source_revision',
        dense: 'codebase_chunks_768 (persisted EmbeddingGemma native semantic_768, cosine)',
        exactDense: shouldRunExactSemantic ? 'cuVS brute_force cosine v2 over bounded non-stale semantic_768 rows' : null,
        routing: 'latent_64 autoencoder + KMeans is routing-only and requires its own revision receipt before use',
        lexical: 'PostgreSQL atlas_packets FTS via websearch_to_tsquery + ts_rank_cd',
        queryGraph: shouldRunQueryPpr ? 'resident cuGraph personalized PageRank over the requested graphRevision' : null,
        bm42: 'bm42 (384-dim legacy) experimental challenger only',
        fallback: gpuBudget.executionTarget === 'qdrant' ? 'qdrant' : null,
~~~

grade:  <!-- 29 48029fa91157 -->

**C** `sveltekit-frontend/src/lib/server/atlas/retrieval/recommendation-smoke.spec.ts:1-43`

~~~
import { describe, expect, it } from 'vitest';
import { ACPRecommendationPacketSchema, evaluateTaskPromotion } from '../contracts/recommendation.js';
import { parseRgJsonLines, planKMeansRouting, validateTreeNodeIdentities } from './candidate-foundation.js';

describe('Atlas recommendation fixed smoke', () => {
  it('keeps lexical evidence and global ANN active before bounded ACP task promotion', () => {
    const queryId = 'query:cluster-routing';
    validateTreeNodeIdentities([
      { packetKey: 'packet:score-clusters', treeNodeId: 'tree:src/retrieval/clusters.ts:scoreAllClusters', sourceRef: 'src/retrieval/cluster
      { packetKey: 'packet:router', treeNodeId: 'tree:src/retrieval/router.ts:retrievalRouter', sourceRef: 'src/retrieval/router.ts', corpus
      { packetKey: 'packet:workflow-code-node', treeNodeId: 'tree:src/recommendations/workflow.ts:recommendationWorkflow', sourceRef: 'src/r
    ]);
~~~

grade:  <!-- 29 783040815942 -->

**D** `python/atlas_graph_runtime/real_graph_sage_fusion_v3.py:1301-1360`

~~~
    summary = {}
    for name in (baseline_lane, challenger_lane):
        summary[name] = {metric: float(np.mean([r['lanes'][name]['metrics'][metric] for r in scored])) if scored else None
                         for metric in ('mrr', 'recallAtKSplitTotal', 'ndcgAtK', 'precisionAtK', 'mapAtKSplitTotal')}
        summary[name]['emptyAnswerNominations'] = sum(r['lanes'][name]['returned'] == 0 for r in scored)
        summary[name]['unjudgedAtK'] = sum(r['lanes'][name]['unjudgedAtK'] for r in results)
        summary[name]['judgedAtK'] = sum(r['lanes'][name]['judgedAtK'] for r in results)
    return {'schema': 'atlas.retrieval-lane-comparison.v1', 'k': k, 'queries': results, 'summary': summary,
            'fixtureOnly': fixture, 'fixtureManifestSha256': fixture_manifest_sha256,
            'queryNdcgDelta': paired_query_bootstrap_v1(
                [r['lanes'][baseline_lane]['metrics']['ndcgAtK'] for r in scored],
                [r['lanes'][challenger_lane]['metrics']['ndcgAtK'] for r in scored], seed=seed) if scored else None,
~~~

grade:  <!-- 29 7b5bd8a9d0b9 -->

**E** `scripts/atlas/build-retrieval-executor-compatibility-workboard-v1.mjs:51-110`

~~~
    owner: 'parent-atlas-candidate-feature-execution-fabric',
    role: 'candidate ordinal and feature matrix execution',
    state: 'PROVEN_FIXTURE_ONLY',
    promotion: 'BLOCKED_BY_LINEAGE',
    evidence: ['docs/reports/candidate-feature-matrix-v1.json'],
    blocker: 'CANDIDATE_ORDINAL_ELIGIBILITY',
  },
  {
    owner: 'parent-atlas-gpu-runtime-abi-alignment',
    role: 'GPU executor capability and ABI proofs',
    state: 'WIRED',
    promotion: 'CHALLENGER_ONLY',
~~~

grade:  <!-- 29 8f7a6303740e -->

**F** `sveltekit-frontend/scripts/atlas/kmeans-chunk-cluster.py:1-60`

~~~
  mbk-spherical-semantic768-k{K}-v1

Elbow matrix (all three runs must complete before selecting baseline):
  k=64   inertia=23927.1  EVALUATION_CANDIDATE
  k=128  inertia=22457.3  ROUTING_BASELINE (engineering selection, not proven elbow)
  k=256  inertia=21118.5  EVALUATION_CANDIDATE (gain from 128→256 is 5.96%, nearly same as 64→128)

Selection rationale for k=128 as ROUTING_BASELINE:
  - k=256 improves inertia by only 5.96% more vs k=128's 6.14% gain from k=64
  - k=128 halves centroid/routing cardinality relative to k=256
  - Decisive metric is retrieval quality, not inertia alone
  - Evaluate: global ANN recall@20 vs cluster-routed recall@20 before enabling routing
~~~

grade:  <!-- 29 c59d6c00b423 -->

**G** `scripts/atlas/reconcile-promotion-critical-owners-v1.mjs:51-110`

~~~
      ['parent-atlas-candidate-feature-execution-fabric', ROLE.DERIVED_PROJECTION, 'Candidate ordinals/features are derived from canonical p
      ['add-packet-ontology-registry', ROLE.UNRESOLVED, 'Proposes packet schema ownership while its portfolio entry has no evidence; require
    ],
    blockingIfOwnerMissing: true,
    reason: 'Canonical packet/chunk identity must remain PostgreSQL-owned and must not be minted by graph/vector/feature layers.',
  },
  {
    resource: 'SEMANTIC_768_CONTRACT',
    selectedOwnerChange: 'parent-atlas-semantic-768-canonical-contract',
    selectedOwnerArtifact: 'semantic_768 canonical representation contract + Postgres exact vector lineage',
    competitors: [
      ['parent-atlas-semantic-512-canonicalization', ROLE.CHALLENGER, '512/MRL and latent routing views are derived/challenger representatio
~~~

grade:  <!-- 29 d843d8a8b77b -->

**H** `packages/parent-atlas-core/src/schemas/turbovec-contract.ts:51-83`

~~~
    rotationSeed: TURBOVEC_ROTATION_SEED,
    packedBytesRef: input.packedBytesRef ?? buildTurboVecPackedRef(input.chunkId),
    clusterId: input.clusterId,
    manifold4: input.manifold4,
    sourceRef: input.sourceRef,
  };
}

// -- Runtime contract for the :8791 HTTP ANN sidecar (derived prefilter, never a retrieval vote) --
export const TurboVecRepresentationSchema = z.enum([
  'embeddinggemma_mrl128_l2_4bit_v1',
  'embeddinggemma_mrl64_l2_4bit_v1', // lower tier: recall@50 0.858 vs 0.946 at 128-d (50-query probe)
~~~

grade:  <!-- 29 d869995c5d90 -->

**I** `scripts/atlas/build-master-toc-v2.mjs:351-410`

~~~
  '',
  '| Method / owner | What it does | Boundary and proof requirement |',
  '| --- | --- | --- |',
  '| Candidate generation: lexical, AST, dense KNN | Finds a bounded candidate set from names, text, syntax, or vector similarity. | SearchR
  '| PCA / truncated SVD | Unsupervised low-rank projection or approximation of a frozen feature/vector matrix. | A representation challenge
  '| K-Means / SOM | Unsupervised clustering or topology over qualified numeric features. | Can propose routing or neighborhood features; cl
  '| Naive Bayes / logistic regression / XGBoost / MLP | Supervised classification or ranking from labeled query-candidate examples. | Requi
  '| HMM / query intent | Models sequential or intent state to select tools, budgets, or retrieval lanes. | Routing only; it does not establ
  '| Did-you-mean / keyword suggestions | Offers lexical alternatives for a query. | Keep suggestions explicit and user-visible; do not sile
  '| Neo4j / NetworkX / cuGraph | Neo4j is a relationship projection; NetworkX can serve as a CPU reference; cuGraph is an optional GPU exec
  '| Trilinear / tricubic interpolation | Interpolates values on a defined regular grid or qualified topology. | Not a generic embedding ran
  '| Tang-inspired low-rank sampling | Samples a low-rank approximation under a specified data-access model. | Not drop-in Top-K; qualify l2
~~~

grade:  <!-- 29 e342d0fef338 -->

**J** `scripts/atlas/lib/frozen-symbol-lexical-structural-eval-v1.mjs:1-60`

~~~
  const first = hits.indexOf(1);
  return { precision: count / k, recall: count / positives.size, averagePrecision: ap / Math.min(k, positives.size),
    ndcg: dcg / ideal, reciprocalRank: first < 0 ? 0 : 1 / (first + 1) };
}

// Paired query-level resampling preserves the same query cohort for both lanes.
export function pairedRankingIntervalV1(pairs, { samples = 2000, seed = 42 } = {}) {
  if (!Array.isArray(pairs) || !Number.isSafeInteger(samples) || samples < 100 || samples > 100000
    || !Number.isSafeInteger(seed) || seed < 0 || seed > 0xffffffff) throw Error('PAIRED_METRIC_INPUT_INVALID');
  if (!pairs.length) return null;
  const seen = new Set();
  const deltas = pairs.map(({ caseId, baseline, challenger }) => {
~~~

grade:  <!-- 29 fdad67a03297 -->

## 30. parent-atlas-canonical-directory-ingestion-fabric (held_out)

> **DIR-INDEX-04B** Add or align a weighted lexical `tsvector` using path, heading, symbol name, body, tags, and admitted concept labels with a GIN index.

**A** `sveltekit-frontend/drizzle/manual/legal_corpus_indexes.sql:1-56`

~~~

-- Vector (canonical semantic_768, cosine; same params as codebase_chunk_index HNSW)
CREATE INDEX IF NOT EXISTS legal_chunks_embedding_hnsw
  ON legal_chunks USING hnsw (embedding vector_cosine_ops)
  WITH (m = 16, ef_construction = 200);

-- Joins / lookups
CREATE INDEX IF NOT EXISTS legal_nodes_document_idx ON legal_nodes (document_id);
CREATE INDEX IF NOT EXISTS legal_nodes_parent_idx ON legal_nodes (parent_node_id) WHERE parent_node_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS legal_nodes_citation_idx ON legal_nodes (citation_label) WHERE citation_label IS NOT NULL;
CREATE INDEX IF NOT EXISTS legal_nodes_citation_trgm ON legal_nodes USING gin (citation_label gin_trgm_ops) WHERE citation_label IS NOT NULL
CREATE UNIQUE INDEX IF NOT EXISTS legal_nodes_doc_path_uniq ON legal_nodes (document_id, node_path);
~~~

grade:  <!-- 30 089782be8439 -->

**B** `sveltekit-frontend/drizzle/0019_bm25_search_vector.sql:1-60`

~~~
-- Step 1: Add PostgreSQL tsvector column for lexical search
-- Uses trigger-maintained column (maintains on INSERT/UPDATE)
-- Weighted field tokenization: relative_path (A), symbol (A), summary (B), content (C), semantic_tags (B)
-- This enables ts_rank / websearch_to_tsquery ranking
-- Fallback: trigram (ILIKE) remains as explicit fallback
--
-- NAMING NOTE (added 2026-08-26, not a rename -- docs/comments only, see
-- parent-atlas-workstation-todo.md's 2026-08-23/26 session handoffs):
-- despite the "bm25" name below, this is PostgreSQL's native tsvector/GIN
-- full-text search, NOT true BM25 ranking. The pg_search extension is not
-- installed (confirmed live via `SELECT extname FROM pg_extension`,
-- 2026-08-26 -- only plpgsql/pg_trgm/pgcrypto/vector). Classify as
~~~

grade:  <!-- 30 15ef8412a58f -->

**C** `atlas-openspec-awareness-v2/scripts/atlas/lib/lane-taxonomy-v2.mjs:1-28`

~~~
export const LANE_RULES_V2 = [
  ['IDENTITY_AUTHORITY', /\b(identity|lineage|workspace[_ -]?revision|source[_ -]?revision|packet[_ -]?revision|packetrevisionowner|canonica
  ['DIRECTORY_INDEXING', /\b(directory|dir-index|path|heading|body|tag\/concept|materialize admitted chunks|changed source bytes|lod[0-9])\b
  ['AST_SYMBOL', /\b(ast|cst|tree[_ -]?node|tree[- ]?sitter|symbol|source span|chunk lineage)\b/i],
  ['SEMANTIC_ANN', /\b(semantic_?768|embedding|qdrant|cuvs|cagra|ann|knn|dense|rerank|vector point)\b/i],
  ['LEXICAL_SEARCH', /\b(lexical|fts|trigram|bm42|keyword|ripgrep|exact path|exact symbol)\b/i],
  ['GRAPH_TOPOLOGY', /\b(graphify|pagerank|ppr|topology|neo4j|cugraph|hypergraph|graph ordinal)\b/i],
  ['RETRIEVAL_FUSION', /\b(rrf|fusion|searchruntime|candidate fusion|one vote|lane vote)\b/i],
  ['PREFILL_CONTEXT', /\b(contextmanifest|promptplan|prefill|candidate cohort|candidate freeze|token budget|synthesis)\b/i],
  ['ACE_BITFROST_CACHE', /\b(ace|bitfrost|valkey|redis|cache|residency|bucket warm|kv cache|llama|ornith|prefix cache)\b/i],
  ['AGENT_PROTOCOLS', /\b(acp|acpx|a2a|mcp|grpc|rabbitmq|transport|agent adapter|workflow transport)\b/i],
  ['HITL_LEARNING', /\b(human[- ]?in[- ]?the[- ]?loop|human feedback|approval|preference|reinforcement|rlhf|reward model|pytorch|teacher coh
~~~

grade:  <!-- 30 5f546bff6750 -->

**D** `scripts/atlas/lib/lane-taxonomy-v2.mjs:1-28`

~~~
export const LANE_RULES_V2 = [
  ['IDENTITY_AUTHORITY', /\b(identity|lineage|workspace[_ -]?revision|source[_ -]?revision|packet[_ -]?revision|packetrevisionowner|canonica
  ['DIRECTORY_INDEXING', /\b(directory|dir-index|path|heading|body|tag\/concept|materialize admitted chunks|changed source bytes|lod[0-9])\b
  ['AST_SYMBOL', /\b(ast|cst|tree[_ -]?node|tree[- ]?sitter|symbol|source span|chunk lineage)\b/i],
  ['SEMANTIC_ANN', /\b(semantic_?768|embedding|qdrant|cuvs|cagra|ann|knn|dense|rerank|vector point)\b/i],
  ['LEXICAL_SEARCH', /\b(lexical|fts|trigram|bm42|keyword|ripgrep|exact path|exact symbol)\b/i],
  ['GRAPH_TOPOLOGY', /\b(graphify|pagerank|ppr|topology|neo4j|cugraph|hypergraph|graph ordinal)\b/i],
  ['RETRIEVAL_FUSION', /\b(rrf|fusion|searchruntime|candidate fusion|one vote|lane vote)\b/i],
  ['PREFILL_CONTEXT', /\b(contextmanifest|promptplan|prefill|candidate cohort|candidate freeze|token budget|synthesis)\b/i],
  ['ACE_BITFROST_CACHE', /\b(ace|bitfrost|valkey|redis|cache|residency|bucket warm|kv cache|llama|ornith|prefix cache)\b/i],
  ['AGENT_PROTOCOLS', /\b(acp|acpx|a2a|mcp|grpc|rabbitmq|transport|agent adapter|workflow transport)\b/i],
  ['HITL_LEARNING', /\b(human[- ]?in[- ]?the[- ]?loop|human feedback|approval|preference|reinforcement|rlhf|reward model|pytorch|teacher coh
~~~

grade:  <!-- 30 5f546bff6750 -->

**E** `drizzle/manual/0053_parent_atlas_recovery_spine.sql:101-156`

~~~

CREATE INDEX IF NOT EXISTS idx_atlas_packets_vectors_gin_pathops
  ON atlas_packets USING gin (vectors jsonb_path_ops);

CREATE INDEX IF NOT EXISTS idx_atlas_packets_concept_ids
  ON atlas_packets USING gin (concept_ids);

CREATE INDEX IF NOT EXISTS idx_atlas_packets_tags
  ON atlas_packets USING gin (tags);

CREATE INDEX IF NOT EXISTS idx_atlas_packets_summary_fts
  ON atlas_packets USING gin (to_tsvector('english', coalesce(summary, '')));
~~~

grade:  <!-- 30 6f3c3ca25536 -->

**F** `sveltekit-frontend/src/lib/server/db/schema/external-doc-intelligence.ts:51-110`

~~~
			sql`to_tsvector('english', coalesce("text", ''))`,
		),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
	},
	(table) => [
		unique('atlas_external_doc_chunks_chunk_id_uq').on(table.chunkId),
		unique('atlas_external_doc_chunks_evidence_revision_uq').on(table.evidenceRevision),
		index('aedc_page_id_ordinal').on(table.pageId, table.ordinal),
		index('aedc_fts_gin').using('gin', table.searchVector),
		index('aedc_domain_tags_gin').using('gin', table.domainTags),
		index('aedc_symbols_gin').using('gin', table.symbols),
		index('aedc_heading_path_gin').using('gin', table.headingPath),
~~~

grade:  <!-- 30 8b4cc2aa28d4 -->

**G** `sveltekit-frontend/drizzle/manual/20260506_code_retrieval_chunks.sql:1-60`

~~~
  topo_class       TEXT,
  manifold4_x      DOUBLE PRECISION,
  manifold4_y      DOUBLE PRECISION,
  manifold4_z      DOUBLE PRECISION,
  manifold4_w      DOUBLE PRECISION,
  graph_authority_score DOUBLE PRECISION DEFAULT 0,
  embedding        vector(768),
  search_vector    tsvector GENERATED ALWAYS AS (
    setweight(to_tsvector('simple', coalesce(file_path,    '')), 'A') ||
    setweight(to_tsvector('simple', coalesce(symbol_name,  '')), 'A') ||
    setweight(to_tsvector('simple', coalesce(symbol_kind,  '')), 'B') ||
    setweight(to_tsvector('simple', coalesce(tags,         '')), 'B') ||
~~~

grade:  <!-- 30 8bbbbf81a11d -->

**H** `sveltekit-frontend/scripts/atlas/phase-1b-postgres-bm25-index.mjs:51-110`

~~~
    }

    proof.stats.tsvector_column_created = true;
    console.log(`  ✓ tsvector column created (weighted: symbol A, feature_id B, content C)`);
  } catch (err) {
    console.warn(`  ⚠ Could not create tsvector column: ${err.message}`);
    proof.stats.errors++;
  }
}

/**
 * Phase 2: Create GIN index on tsvector
~~~

grade:  <!-- 30 ca3aa4ae91b3 -->

**I** `sveltekit-frontend/drizzle/manual/20260904_external_doc_intelligence_v1.sql:51-110`

~~~
  symbols               TEXT[] NOT NULL DEFAULT '{}',  -- doc<->code mutual index (DOC-13)
  concept_ids           TEXT[] NOT NULL DEFAULT '{}',
  chunk_checksum        TEXT NOT NULL,                 -- sha256 of chunk text
  evidence_revision     TEXT NOT NULL,                 -- DocCoordinateV1.evidence_revision (chunk-level)
  content_embedding     vector(768),                   -- semantic_768; NULL until DOC-07 runs
  qdrant_point_id       TEXT,                           -- mirror pointer; NULL until DOC-08 projects it
  -- array_to_string() is STABLE (not IMMUTABLE) on this Postgres version -- confirmed live via
  -- `SELECT provolatile FROM pg_proc WHERE proname = 'array_to_string'` returning 's', not 'i' --
  -- so it cannot appear in a GENERATED ALWAYS ... STORED expression (Postgres requires every
  -- function in a generated column to be IMMUTABLE). heading_path/api_signatures/domain_tags are
  -- structured metadata, not prose, so they're indexed separately as GIN array-containment filters
  -- (below) rather than folded into this tsvector; the generated column covers prose only.
~~~

grade:  <!-- 30 ccac242e179c -->

**J** `packages/parent-atlas-runtime/src/adapters/postgres-fts.adapter.ts:1-60`

~~~
/**
 * PostgreSQL lexical adapter — full-text search recall stage
 *
 * Canonical owner (renamed 2026-08-26 from postgres-bm25.adapter.ts — see
 * that file for the compatibility re-export and openspec/changes/
 * parent-atlas-neural-prefill-encoder/tasks.md's DBCTX-01/BM25 cleanup
 * entries for the naming rationale). Executes PostgreSQL native
 * tsvector/GIN full-text search (ts_rank_cd cover-density ranking) against
 * codebase_chunk_index as the first recall stage in the Parent Atlas
 * retrieval pipeline.
 *
 * Runtime status: POSTGRES_FTS_ADAPTER / LIVE_QUERY_PROVEN — this is a real
~~~

grade:  <!-- 30 d82310c10680 -->

## 31. parent-atlas-chunk-index-whole-file-hash (held_out)

> [workstation-p12; DEFERRED_UNTIL_POST_P20] Apply and readback. Refused by the guard `EXPLICIT_SEMANTIC_768_BACKFILL_AUTHORIZATION_REQUIRED`; needs `ATLAS_AUTHORIZE_SEMANTIC_768_BACKFILL=1` from the operator. Expected readback: 9 rows with the digest above.

**A** `sveltekit-frontend/scripts/atlas/backfill-codebase-chunk-embeddings.mjs:401-459`

~~~
    log('INFO', `Mode: ${DRY_RUN ? 'DRY-RUN' : 'APPLY'}`);

    if (APPLY && process.env.ATLAS_AUTHORIZE_SEMANTIC_768_BACKFILL !== '1') {
      throw new Error('EXPLICIT_SEMANTIC_768_BACKFILL_AUTHORIZATION_REQUIRED');
    }

    if (APPLY) {
      throw new Error(
        'SEMANTIC_768_LINEAGE_GATE_BLOCKED: this full-corpus writer does not consume a frozen exact-revision input manifest or emit independ
      );
    }

~~~

grade:  <!-- 31 3a6315a5e410 -->

**B** `scripts/atlas/backfill-graphify-file-embeddings-768.mjs:251-310`

~~~
  }
  const proof = readback.rows[0];
  if (proof.dimensions !== 768) throw new Error(`SEMANTIC_WRITE_READBACK_DIMENSION_MISMATCH:${row.id}:${proof.dimensions}`);
  if (proof.embedding_model !== UPSTREAM_MODEL_ID) throw new Error(`SEMANTIC_WRITE_READBACK_MODEL_MISMATCH:${row.id}`);
  if (proof.embedding_version !== expectedEmbeddingVersion) throw new Error(`SEMANTIC_WRITE_READBACK_VERSION_MISMATCH:${row.id}`);
  return proof;
}

async function main() {
  const started = Date.now();
  if (APPLY && process.env.ATLAS_AUTHORIZE_SEMANTIC_768_BACKFILL !== '1') {
    throw new Error('EXPLICIT_SEMANTIC_768_BACKFILL_AUTHORIZATION_REQUIRED');
~~~

grade:  <!-- 31 44a8f133f2c9 -->

**C** `sveltekit-frontend/scripts/atlas/backfill-codebase-chunk-embeddings.mjs:351-410`

~~~

async function main() {
  try {
    log('INFO', `Mode: ${DRY_RUN ? 'DRY-RUN' : 'APPLY'}`);

    if (APPLY && process.env.ATLAS_AUTHORIZE_SEMANTIC_768_BACKFILL !== '1') {
      throw new Error('EXPLICIT_SEMANTIC_768_BACKFILL_AUTHORIZATION_REQUIRED');
    }

    if (APPLY) {
      throw new Error(
        'SEMANTIC_768_LINEAGE_GATE_BLOCKED: this full-corpus writer does not consume a frozen exact-revision input manifest or emit independ
~~~

grade:  <!-- 31 563d49e44a33 -->

**D** `scripts/atlas/parent-atlas-semantic-768-backfill.mjs:51-110`

~~~
    resume: flags.has('resume'),
    maxPackets: parsePositiveInteger('max-packets', args.get('max-packets'), 5000),
    batchSize: parsePositiveInteger('batch-size', args.get('batch-size'), 32),
    concurrency: parsePositiveInteger('concurrency', args.get('concurrency'), 1),
    workerId: args.get('worker-id') ?? `semantic-768-${process.pid}-${Date.now()}`,
  };
}

const options = parseArgs(process.argv.slice(2));

if (options.apply && process.env.ATLAS_AUTHORIZE_SEMANTIC_768_BACKFILL !== '1') {
  throw new Error('EXPLICIT_SEMANTIC_768_BACKFILL_AUTHORIZATION_REQUIRED');
~~~

grade:  <!-- 31 5fc2c28385d3 -->

**E** `scripts/atlas/test-semantic-writer-lineage-guard-v1.mjs:1-57`

~~~
});

test('canonical semantic writer rechecks identity at update and independently reads it back', () => {
  assert.match(writer, /SEMANTIC_WRITE_CANONICAL_GUARD_REJECTED/);
  assert.match(writer, /readbackCanonicalSemanticRow/);
  assert.match(writer, /SEMANTIC_WRITE_READBACK_IDENTITY_MISMATCH/);
  assert.match(writer, /vector_dims\(c\.content_embedding::vector\)/);
  assert.match(writer, /PASS_CANONICAL_LINEAGE_READBACK/);
});

test('semantic writer remains explicit-apply and does not write Qdrant', () => {
  assert.match(writer, /ATLAS_AUTHORIZE_SEMANTIC_768_BACKFILL/);
~~~

grade:  <!-- 31 6b36cc6e62f3 -->

**F** `scripts/atlas/index-full-repo-for-search.mjs:1001-1060`

~~~
async function main() {
  if (
    argv.some((argument) => argument === '--file' || argument.startsWith('--file=')) &&
    !FILE_ARG
  ) {
    throw new Error('INDEX_FILE_TARGET_REQUIRED');
  }
  if (APPLY && LEXICAL_INSERT_ONLY && process.env.ATLAS_AUTHORIZE_LEXICAL_CHUNK_INSERT !== '1') {
    throw new Error('EXPLICIT_LEXICAL_CHUNK_INSERT_AUTHORIZATION_REQUIRED');
  }
  if (APPLY && !LEXICAL_INSERT_ONLY && process.env.ATLAS_AUTHORIZE_SEMANTIC_768_BACKFILL !== '1') {
    throw new Error('EXPLICIT_SEMANTIC_768_BACKFILL_AUTHORIZATION_REQUIRED');
~~~

grade:  <!-- 31 6c87db9fcc24 -->

**G** `scripts/atlas/apply-lineage-qualified-semantic-768-backfill-v1.mjs:101-160`

~~~
async function main() {
  if (process.env.ATLAS_AUTHORIZE_SEMANTIC_768_BACKFILL !== '1') throw new Error('EXPLICIT_SEMANTIC_768_BACKFILL_AUTHORIZATION_REQUIRED');
  assertSemanticWriterProvenanceReady();
  const map = JSON.parse(await fs.readFile(mapPath, 'utf8'));
  const candidates = Array.isArray(map.candidates) ? map.candidates : [];
  if (candidates.length !== 15) throw new Error(`FROZEN_CANARY_COUNT_REQUIRED:expected=15:actual=${candidates.length}`);
  const pool = new pg.Pool({ connectionString: resolveDatabaseUrl(env), max: 2, application_name: 'atlas-lineage-semantic-768-apply' });
  const report = { schema: 'atlas.lineage-qualified-semantic-768-backfill-apply.v1', generatedAt: new Date().toISOString(), authorization: {
  try {
    const ids = candidates.map((candidate) => candidate.evidenceRefs?.find((ref) => ref.startsWith('postgres:atlas_packets:'))?.split(':').p
    const result = await pool.query(`SELECT cci.id::text AS id, cci.source_ref, cci.content_hash, cci.relative_path, cci.symbol, cci.kind, c
    const bySource = new Map(result.rows.map((row) => [clean(row.source_ref), row]));
~~~

grade:  <!-- 31 9e42b7d32546 -->

**H** `scripts/atlas/apply-lineage-qualified-semantic-768-backfill-v1.mjs:51-110`

~~~
  // from content hashes, no tokenizer/input/vector provenance receipt is persisted,
  // and Qdrant point upsert can replace unspecified named vectors/payload. Keep the
  // writer disabled until those contracts and independent readbacks are implemented.
  throw new Error(
    'SEMANTIC_768_APPLY_BLOCKED:CANONICAL_WRITER_PROVENANCE_INCOMPLETE:' +
      ' immutable model/tokenizer identity, durable per-row input/vector lineage, ' +
      'and non-destructive Qdrant update/readback are required',
  );
}

async function main() {
  if (process.env.ATLAS_AUTHORIZE_SEMANTIC_768_BACKFILL !== '1') throw new Error('EXPLICIT_SEMANTIC_768_BACKFILL_AUTHORIZATION_REQUIRED');
~~~

grade:  <!-- 31 d7ca3080842d -->

**I** `scripts/atlas/test-reconcile-semantic-768-physical-owner-v1.mjs:1-60`

~~~
const workspaceRevision = row.workspace_revision;
const sourceRevision = row.source_revision;
const modelRevision = upstreamRevision;
const representationRevision = bindingChecksum;
if (!APPLY) throw new Error('--apply required');
if (process.env.ATLAS_AUTHORIZE_SEMANTIC_768_BACKFILL !== '1') throw new Error('EXPLICIT_SEMANTIC_768_BACKFILL_AUTHORIZATION_REQUIRED');
if (vector.length !== 768) throw new Error('bad');
await client.query(
  "UPDATE public.codebase_chunk_index c SET content_embedding = $1::halfvec(768) WHERE c.id=$2 AND EXISTS (SELECT 1 FROM atlas_packet_chunk_
  []
);
const readback = await client.query(
~~~

grade:  <!-- 31 dd1aa0c7b124 -->

**J** `scripts/atlas/audit-semantic-768-writer-ownership-v1.mjs:101-160`

~~~
  const guarded = /WHERE[\s\S]{0,2400}(source_revision|sourceRevision)[\s\S]{0,2400}(workspace_revision|workspaceRevision)/i.test(source)
    || /EXISTS\s*\([\s\S]{0,2400}(source_revision|sourceRevision)[\s\S]{0,2400}(workspace_revision|workspaceRevision)/i.test(source);
  const canonicalLineageQualified = /atlas_packet_chunk_lineage/i.test(source)
    && /canonical_chunk_id|canonicalChunkId/i.test(source)
    && /packet_key|packetKey/i.test(source)
    && /revision_status\s*=\s*['"]PROVEN['"]/i.test(source);
  const independentReadback = /readback/i.test(source)
    && /vector_dims\s*\(|dimensions/i.test(source)
    && /embedding_version|representationRevision/i.test(source);
  const dryRun = /dry[-_ ]?run|read[-_ ]only|DRY_RUN/i.test(source);
  const entrypoint = /package\.json$|startup|route|worker|daemon|index-stream/i.test(relative);
  const explicitApply = /--apply|\bAPPLY\b|ATLAS_AUTHORIZE_SEMANTIC_768_BACKFILL|EXPLICIT_SEMANTIC_768_BACKFILL_AUTHORIZATION_REQUIRED/i.tes
~~~

grade:  <!-- 31 fb0158a153fa -->

## 32. parent-atlas-code-ingestion-pipeline (held_out)

> **GPH-05** Ownership proof — enumerate AST/symbol extraction paths and establish the sole canonical production owner, identity/revision semantics, consumers, persistence, fallback, and lifecycle evidence. 2026-09-24 read-only result: `GPH_05_OWNER_PARTIAL`; see `docs/reports/ast-ownership-gph05-v1.md`. No lifecycle or runtime behavior changed.

**A** `scripts/atlas/build-master-toc-v2.mjs:401-460`

~~~
  '| Tracked directory count | Unique parent-path prefixes derived from `git ls-files` at a stated revision. | Counts versioned paths only; 
  '| Ignored directory | A path excluded by Git ignore rules; verify an exact path with `git check-ignore -v`. | Ignore status does not mean
  '| Directory inventory | A bounded census of paths, file counts, bytes, extensions, tracked/ignored state, and declared exclusions. | `scr
  '| Directory role map / card | Derived labeling such as `source`, `tests`, `migrations`, `generated_reports`, `build_cache`, or `binary_ar
  '| Directory relevance | Evidence-weighted assessment using tracked source, imports/callers, tests, runtime/deployment references, ownersh
  '| Dev / test / production classification | Role inferred from explicit package scripts, service manifests, runtime callers, deployment co
  '| Generated graph / ignored JSON | A derived snapshot or cache with a producer, input revision, digest, freshness, and known consumers. |
  '| Directory LUT | Proposed lookup from directory identity/path to derived directory metadata or candidates. | `atlas_directories` is sche
  '| OpenSpec ledger vs. workboard | `tasks.md` records task claims and evidence; the generated workboard summarizes them for navigation. | 
  '',
  'Directory audit owners and evidence: `scripts/atlas/audit-ignored-directories.mjs`, `scripts/atlas/audit-hidden-directory-kanban.mjs`, `o
  '',
~~~

grade:  <!-- 32 2b7b217a36bd -->

**B** `scripts/atlas/build-retrieval-executor-compatibility-workboard-v1.mjs:1-60`

~~~
const ownerRows = [
  {
    owner: 'parent-atlas-retrieval-lineage-dag-convergence',
    role: 'canonical workspace/source/execution/packet lineage',
    state: 'WIRED',
    promotion: 'BLOCKED',
    evidence: ['docs/reports/current-lineage-closure-v1.json', 'docs/reports/current-graphify-execution-owner-resolution-v1.json'],
    blocker: lineage?.firstFailureBoundary ?? 'EXECUTION_SOURCE_AUTHORITY',
  },
  {
    owner: 'parent-atlas-code-ingestion-pipeline',
    role: 'Tree-sitter and ast-grep structural evidence',
~~~

grade:  <!-- 32 2d21667729d2 -->

**C** `sveltekit-frontend/scripts/atlas/prove-graphify-structural-persistence-readback.mts:101-145`

~~~
    await writeFile(OUT, `${JSON.stringify(proof, null, 2)}\n`, 'utf8');
    console.log(JSON.stringify(proof, null, 2));

    // Block only when the storage/readback surface itself is broken or polluted.
    // Revision-owner blocking is an expected proof state and exits zero so GPH-18
    // can establish persistence ownership without pretending canonical writes are ready.
    if (
      proof.status === 'PERSISTENCE_OWNER_NOT_READY'
      || proof.status === 'PERSISTENCE_OWNER_IDENTIFIED_READBACK_FAILED'
      || proof.status === 'PERSISTENCE_OWNER_IDENTIFIED_PSEUDOREVISION_DETECTED'
    ) {
      process.exitCode = 2;
~~~

grade:  <!-- 32 5ff8f434ca73 -->

**D** `scripts/atlas/audit-symbol-revision-forward-qualification-v1.mjs:101-126`

~~~
  evidenceClass: 'STATIC_REACHABILITY_SCAN_PLUS_FIXTURES (not a live writer run)',
  historicalBaseline: { registryWorkspacePlaceholders: 10220, registryGitRevisionRows: 90, versionWorkspacePlaceholders: 200, versionGitRevi
  schemaConstraint: { registryRevisionNullable: false, registrySkeletonWithoutRevisionRepresentable: false, unqualifiedRegistryAdmissionPoli
  writers: { discovered: rows.length, canonical: canonicalWriters.length, guarded: canonicalWriters.filter((w) => w.guarded).length, nonAuth
  matrix: rows,
  aliasWriters: { finding: 'atlas_symbol_aliases is inserted only by the package mutation owner, co-transactionally with registry and versio
  packageCallerAudit: { owner: OWNER, callers: callers.map((c) => ({ writer: c.writer, guarded: c.guarded })), sourcePatched: false, distPat
  findings: [
    'symbol-reconciliation-writer-v1.mts sets nomination.source_revision = the WORKSPACE revision (and its built-in default revision differs
    'prove-feature-intelligence-database.mjs inserts `proof://database` / `proof-src-r1` fixture rows but has no COMMIT and always ROLLBACKs
    'prove-vitest-evidence.mjs and prove-live-schema-introspection.mjs call promoteNomination on the test-case and schema-object registries,
  ],
~~~

grade:  <!-- 32 8ae321d9ca6c -->

**E** `scripts/atlas/build-retrieval-executor-compatibility-workboard-v1.mjs:51-110`

~~~
  {
    owner: 'parent-atlas-code-ingestion-pipeline',
    role: 'Tree-sitter and ast-grep structural evidence',
    state: 'PROVEN_FIXTURE_ONLY',
    promotion: 'BLOCKED_BY_LINEAGE',
    evidence: ['docs/reports/structural-observations-v1.json'],
    blocker: 'CURRENT_SOURCE_REVISION_ADMISSION',
  },
  {
    owner: 'atlas-retrieval-reconciliation',
    role: 'logical lane normalization and retrieval reconciliation',
    state: 'PROVEN_CONTRACT',
~~~

grade:  <!-- 32 8f7a6303740e -->

**F** `sveltekit-frontend/scripts/atlas/prove-graphify-structural-batch-integration.mts:101-153`

~~~
const outputMd = resolve(repoRoot, 'docs/reports/graphify-structural-integration-proof.md');
await mkdir(dirname(outputJson), { recursive: true });
await writeFile(outputJson, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
await writeFile(outputMd, [
  '# Graphify structural production-integration proof',
  '',
  `- status: **${report.status}**`,
  `- mode: ${report.mode}`,
  `- GPH-14R revision semantics fail-closed: ${promotionBlockedWithoutRevisionAuthority ? 'PASS' : 'FAIL'}`,
  `- GPH-15 parse-failure isolation: ${malformedIsolated ? 'PASS' : 'FAIL'}`,
  `- GPH-16 delta orchestration: ${incrementalOrchestration ? 'PASS' : 'FAIL'}`,
  `- canonical source_revision authority: ${revisionAuthorityProven ? 'PROVEN' : 'UNPROVEN (expected in current EMB3A state)'}`,
~~~

grade:  <!-- 32 b54ec8597ff0 -->

**G** `scripts/atlas/build-production-hardening-topk-v1.mjs:51-110`

~~~
    evidence: [
      ['docker-compose.yml', 1, 'Compose service definition is the source for the host/container port mapping; inspect the RabbitMQ service 
      ['sveltekit-frontend/src/lib/server/config/load-runtime-env.js', 1, 'Runtime environment precedence owner.']
    ],
    gate: 'Credential-safe connection proof from the same process/network namespace as the caller.'
  },
  {
    list: 'atlas', id: 'PA-01', score: 100, effort: 'M', risk: 'BLOCKING',
    title: 'Keep Graphify projection blocked until G7/G8 receipts are current',
    action: 'Refresh repository admission, execution authority, immutable snapshot hash semantics, and topology/source-revision readback. Th
    evidence: [
      ['packages/parent-atlas/src/core/graphify-daily-preflight-v1.ts', 1, 'Read-only Graphify planner owner.'],
~~~

grade:  <!-- 32 c5c362266f5e -->

**H** `scripts/atlas/prove-gpu-runtime-ownership.mjs:51-98`

~~~
    astOwner: 'miniforge-nlp-sidecar:8095',
    gpuComputeOwner: 'atlas_rapids_sidecar:8098',
    cagraProduction: 'QUARANTINED',
  },
};

mkdirSync(reportDir, { recursive: true });
writeFileSync(jsonPath, `${JSON.stringify(report, null, 2)}\n`);
writeFileSync(mdPath, [
  '# GPU/runtime ownership proof', '',
  `- status: **${report.status}**`,
  '- AST extraction: `miniforge-nlp-sidecar:8095`',
~~~

grade:  <!-- 32 c8c038fa09ef -->

**I** `scripts/atlas/reconcile-promotion-critical-owners-v2.mjs:351-410`

~~~
addResource({
  resource: 'GRAPHIFY_PROMOTION_BOUNDARY',
  coordinationChange: 'parent-atlas-code-ingestion-pipeline',
  canonicalOwnerArtifact: 'Graphify producer/materializer lifecycle under PostgreSQL source/workspace authority',
  ownershipStatus: changeExists(portfolio, 'parent-atlas-code-ingestion-pipeline') ? OWNERSHIP.RESOLVED : OWNERSHIP.UNRESOLVED,
  evidenceStatus: graphifyEvidenceStatus,
  competingChanges: [
    { changeId: 'parent-atlas-graphify-recovery-proof-ladder', classification: ROLE.COMPATIBILITY_LAYER },
    { changeId: 'ace-hyperrag-chr97-graphify-audit', classification: ROLE.TEST_ONLY },
    { changeId: 'parent-atlas-graph-analysis-contract', classification: ROLE.DERIVED_PROJECTION },
  ],
  evidenceRefs: [promotion?.graphifyExecution?.receiptPath, 'docs/reports/current-graphify-snapshot-authority-v1.json'],
~~~

grade:  <!-- 32 dd73420eb978 -->

**J** `scripts/atlas/reconcile-promotion-critical-owners-v2.mjs:251-310`

~~~
  competingChanges: [
    { changeId: 'parent-atlas-code-ingestion-pipeline', classification: ROLE.COMPATIBILITY_LAYER },
    { changeId: 'parent-atlas-graph-retrieval-proof', classification: ROLE.COMPATIBILITY_LAYER },
    { changeId: 'parent-atlas-topology-representation-admission', classification: ROLE.UNRESOLVED },
  ],
  competingArtifacts: [
    { artifact: 'graphify_symbols', classification: ROLE.COMPATIBILITY_LAYER, reason: 'Current promotion gate checks this surface, but lates
    { artifact: 'atlas_symbol_registry / atlas_symbol_versions', classification: ROLE.UNRESOLVED, reason: 'Populated candidate owner, but la
    { artifact: 'pending atlas_representations migration', classification: ROLE.UNRESOLVED, reason: 'Schema candidate is not applied and the
  ],
  evidenceRefs: [relative(paths.aceLedger), 'docs/reports/parent-atlas-promotion-gates-v1.json'],
  blocksPromotion: symbolOwnershipStatus !== OWNERSHIP.RESOLVED || symbolEvidenceStatus !== EVIDENCE.PROVEN,
~~~

grade:  <!-- 32 ff4b15c490ba -->

## 33. parent-atlas-code-intel-e2e (held_out)

> **SOURCE-SYMBOL-AUTHORITY-01** — Close current-source → symbol-version ownership. Foundation gate; every other gate below depends on this resolving cleanly. Before implementing: audit `atlas_source_refs`, `atlas_symbol_versions`, and whatever currently claims "current source revision" authority — this repo's own workboard already flags this join as incomplete.

**A** `scripts/atlas/plan-symbol-revision-placeholder-repair-preview-v1.mjs:1-60`

~~~
#!/usr/bin/env node
/**
 * S01-10C (re-spec, supersedes the lighter first pass at docs/reports/symbol-revision-repair-preview-v1.json) —
 * complete, deterministically-classified historical repair preview for every atlas_symbol_versions row (479) and every
 * atlas_symbol_registry row (10,504). READ ONLY: two REPEATABLE READ, READ ONLY transactions (before/after row-count +
 * checksum fence); zero writes anywhere except the receipt files.
 *
 * Source of authority: the frozen S01-07 sealed cohort ONLY (workspaceId + admitted workspaceRevision from
 * docs/reports/current-source-authority-cohort-v1.json), proven via an exact atlas_workspace_source_bindings row whose
 * source_revision === sha256:content_digest. Never: current working-tree contents, latest/HEAD, a Git commit id, path-only
 * substitution, "closest" revision, fuzzy matching. Live working-tree drift is diagnostic only; it never changes eligibility.
 *
~~~

grade:  <!-- 33 25fc9ed07834 -->

**B** `scripts/atlas/plan-symbol-revision-placeholder-repair-preview-v1.mjs:151-210`

~~~
  inputAuthority: { s07Receipt: 'docs/reports/current-source-authority-cohort-v1.json', s07Status: cohort.status, workspaceId: ADMITTED_WORK
  baseline: { ...live, baselineDrift, versionArithmeticHolds },
  versionClassificationCounts, registryClassificationCounts, registryRevisionShapeCounts,
  exactRepairCandidates, blockedCandidates,
  reconciliation,
  excludedSurfaces: {
    upstreamFileId: 'remains NULL on every version row; blocked on S01-08 STABLE_FILE_ID_OWNER_MISSING; not touched by this preview',
    treeNodeCardinality: '22 shared upstream_node_id values attach to more than one stable symbol; untouched, separate S01-09C occurrence-ca
    packetChunkLinkage: 'packet_key / candidate_ordinal on atlas_symbol_versions untouched',
    stableFileIdentity: 'no stableFileId introduced or referenced; graphify UUIDv4 ids are not stableFileId',
    reconciliationWriterForwardBindingDefect: 'RECONCILIATION_SOURCE_BINDING_REQUIRED -- symbol-reconciliation-writer-v1.mts (S01-10B) sets 
    registrySkeletonSchemaGate: 'CASE B remains in force: atlas_symbol_registry cannot represent a revision-less canonical skeleton (created
~~~

grade:  <!-- 33 31e18f7b91e9 -->

**C** `sveltekit-frontend/src/lib/server/atlas/indexing/symbol-canonical-writer-owner-v1.spec.ts:1-60`

~~~
// SYMBOL-WRITER-OWNER-01 bounded regression guard. Fails if a new, unclassified direct writer
// to atlas_symbol_registry/atlas_symbol_versions appears, or if a second writer shows up
// alongside the known canonical owner -- both real risks this census exists to catch.
//
// SOURCE-SYMBOL-AUTHORITY-01 audit (2026-09-27) found this guard itself had 3 real bugs, all
// fixed below, verified against a live audit (scripts/atlas/audit-symbol-producer-ownership-v1.mjs
// + audit-symbol-revision-producer-census-v1.mts, both read-only, both re-run live this session):
//   1. Search scope only covered sveltekit-frontend/scripts, missing repo-root scripts/atlas/ --
//      the exact directory where the real bypass writers live.
//   2. The regex required a bare "INSERT INTO atlas_symbol_..." with no schema prefix, missing
//      `INSERT INTO public.atlas_symbol_registry` (apply-current-tree-bound-symbol-registry-canary-v1.mjs).
//   3. The .spec.ts exclusion didn't also exclude .test.mjs, so a fixture file whose OWN test body
~~~

grade:  <!-- 33 59b449845124 -->

**D** `scripts/atlas/audit-canonical-projection-fabric.mjs:201-260`

~~~
      verdict: !admittedWorkspaceRevision ? 'NOT_PROVEN' : 'PARTIAL_PROVEN',
      note: 'Table-wide packet counts are diagnostic only. PASS is computed below against packet rows in the sealed admitted repo:root works
    };

    // ── Predicate 3: SYMBOLS_RESOLVED ──
    console.log('[fabric-audit] 5/11 SYMBOLS_RESOLVED');
    let graphifySymbolsRowCount = null;
    if (existing.has('graphify_symbols')) {
      const { rows } = await q(`SELECT COUNT(*)::int AS n FROM graphify_symbols;`);
      graphifySymbolsRowCount = rows[0].n;
    }
    // Additive (2026-09-13): atlas_symbol_registry/atlas_symbol_versions are what
~~~

grade:  <!-- 33 7b82ebf4bf29 -->

**E** `scripts/atlas/smoke-graphify-symbol-lane-v1.mjs:1-60`

~~~
#!/usr/bin/env node
/**
 * End-to-end smoke test for the Graphify symbol extraction lane:
 *
 *   graphify_files --(graphify-symbol-extractor-v1.mts)--> graphify_symbols
 *     --(symbol-reconciliation-writer-v1.mts)--> atlas_symbol_registry / atlas_symbol_versions
 *
 * This is the FIRST live exercise of symbol-reconciliation-writer-v1.mts's `GROUNDED` code path
 * (previously proven only by code review, since the real admitted workspace revision has zero
 * bindings). Deliberately isolated: creates a synthetic, clearly-namespaced test workspace
 * revision and its own atlas_workspace_source_bindings rows, targeting a handful of REAL files
 * already registered in atlas_source_refs (so the bindings FK is satisfiable) -- never touches
~~~

grade:  <!-- 33 940c6b397558 -->

**F** `scripts/atlas/audit-canonical-projection-fabric.mjs:351-410`

~~~
        symbol_row_count: symbolRowCount,
        coverage_ratio: coverageRatio,
        full_coverage: fullCoverage,
      },
      verdict: symbolsResolvedVerdict,
      note: !existing.has('graphify_symbols')
        ? 'graphify_symbols does not exist live. No canonical SymbolVersionV1 registry exists; atlas_tree_nodes/atlas_ast_nodes are provisio
        : symbolsResolvedVerdict === 'PASS'
          ? 'Every extractor-supported source ref in the admitted revision has an exact code_source_revision Graphify observation marked PRO
          : nominationResolutionClean
            ? `Nomination resolution is clean (${nominationCount}/${nominationCount} resolved, 0 unresolved, 0 ambiguous), but extractor pop
            : `Nomination resolution is not clean or no matching receipt exists for the current admitted revision (${admittedWorkspaceRevisi
~~~

grade:  <!-- 33 acdf89dd5033 -->

**G** `scripts/atlas/freeze-symbol-revision-placeholder-repair-manifest-v1.mjs:1-60`

~~~
const previewChecksum = 'sha256:' + crypto.createHash('sha256').update(previewBody).digest('hex');
const ADMITTED_WORKSPACE_REVISION = preview.inputAuthority.admittedWorkspaceRevision;
const cohort = JSON.parse(fs.readFileSync(path.join(root, 'docs/reports/current-source-authority-cohort-v1.json'), 'utf8'));
const cohortBody = fs.readFileSync(path.join(root, 'docs/reports/current-source-authority-cohort-v1.json'), 'utf8');
const sealedCohortChecksum = 'sha256:' + crypto.createHash('sha256').update(cohortBody).digest('hex');
if (cohort.status !== 'CURRENT_SOURCE_AUTHORITY_PROVEN') { console.error('S01-07 cohort is not PROVEN'); process.exit(2); }

const DATABASE_URL = resolveDatabaseUrl(loadRepoEnv(process.env));
const pool = new pg.Pool({ connectionString: DATABASE_URL, max: 2 });
try {
  const bad = (await pool.query(`SELECT symbol_version_id, stable_symbol_id, source_ref, source_revision, workspace_revision FROM atlas_symb
  const refs = [...new Set(bad.map((r) => r.source_ref).filter(Boolean))];
~~~

grade:  <!-- 33 b3c0150b82d6 -->

**H** `sveltekit-frontend/scripts/atlas/symbol-promoted-unknown-audit-v1.mjs:101-160`

~~~
    console.log(
      USE_LIVE_SIDECAR
        ? `Resolving ${files.length} known-registered files via LIVE SIDECAR chunks (unfiltered, can genuinely be UNKNOWN) against atlas_sym
        : `Resolving ${files.length} files (corpus UNION known-registered) via tree-sitter observations against atlas_symbol_versions...`,
    );
    for (const relPath of files) {
      const absPath = path.join(REPO_ROOT, relPath);
      if (!existsSync(absPath)) {
        filesFailed += 1;
        continue;
      }
      const sourceRevision = sourceRevisionForFile(absPath);
~~~

grade:  <!-- 33 d54c52b03b02 -->

**I** `scripts/atlas/audit-symbol-tree-node-occurrence-cardinality-v1.mjs:1-60`

~~~
           count(*) FILTER (WHERE source_revision !~ '^sha256:[0-9a-f]{64}$')::int AS unqualified,
           count(DISTINCT producer_revision) AS producerRevisionCount, array_agg(DISTINCT producer_revision) AS producerRevisions
    FROM atlas_symbol_versions
    WHERE upstream_node_id IN (SELECT upstream_node_id FROM atlas_symbol_versions WHERE upstream_node_id IS NOT NULL GROUP BY upstream_node_

  const allBadRowsCount = (await pool.query(`SELECT count(*)::int AS n FROM atlas_symbol_versions WHERE source_revision !~ '^sha256:[0-9a-f]
  const unrepairedRowsFullyInsideSharedGroups = affectedRows.unqualified === allBadRowsCount;

  // Cross-check against the source-evidence table this repo already uses for nomination provenance: was the current, on-disk
  // AST-grep nominations JSONL the origin of these 285 materializer rows? A negative match here is itself evidence that
  // this population was produced by an input file that has since been regenerated (superseded), not a live-reproducible source.
  const nominationsPath = path.join(root, '.tmp/atlas/graphify-file-index-v1/ast-symbol-nominations.jsonl');
~~~

grade:  <!-- 33 e137943c28ad -->

**J** `scripts/atlas/reconcile-promotion-critical-owners-v2.mjs:251-310`

~~~
  coordinationChange: 'parent-atlas-ace-rlm-bitfrost-integration',
  canonicalOwnerArtifact: 'UNRESOLVED: one current-revision symbol/version/representation registry must be selected after writer/reader/migr
  ownershipStatus: symbolOwnershipStatus,
  evidenceStatus: symbolEvidenceStatus,
  competingChanges: [
    { changeId: 'parent-atlas-code-ingestion-pipeline', classification: ROLE.COMPATIBILITY_LAYER },
    { changeId: 'parent-atlas-graph-retrieval-proof', classification: ROLE.COMPATIBILITY_LAYER },
    { changeId: 'parent-atlas-topology-representation-admission', classification: ROLE.UNRESOLVED },
  ],
  competingArtifacts: [
    { artifact: 'graphify_symbols', classification: ROLE.COMPATIBILITY_LAYER, reason: 'Current promotion gate checks this surface, but lates
    { artifact: 'atlas_symbol_registry / atlas_symbol_versions', classification: ROLE.UNRESOLVED, reason: 'Populated candidate owner, but la
~~~

grade:  <!-- 33 ff4b15c490ba -->

## 34. parent-atlas-compiler-semantic-graph-resolution (held_out)

> Join `syntax_only` `REFERENCES` edges back to their sibling `IMPORTS` edge to classify the 658 `UNKNOWN_SPECIFIER` cases properly.

**A** `python/miniforge_nlp_sidecar.py:4251-4310`

~~~
            if candidate not in seen_edges:
                seen_edges.add(candidate)
                edges.append(AstEvidenceEdge(
                    from_evidence_key=file_key,
                    to_evidence_key=str(import_value),
                    type="IMPORTS",
                    evidence_start_line=evidence_chunk.start_line,
                    evidence_start_column=evidence_chunk.start_column,
                    evidence_end_line=evidence_chunk.end_line,
                    evidence_end_column=evidence_chunk.end_column,
                    resolved=False,
                    resolution="syntax_only",
~~~

grade:  <!-- 34 2e800fbf7c67 -->

**B** `scripts/atlas/lib/compiler-semantic-resolver-v1.mjs:301-325`

~~~
  };
}

/**
 * Classifies an unresolved `syntax_only` import specifier WITHOUT spawning any LSP server. A
 * `node:*` builtin or a declared package.json dependency is a correct terminal state
 * (EXTERNAL_MODULE), not a gap — callers should run this before deciding whether an edge needs
 * resolveDefinition() at all.
 */
export function classifyModuleSpecifier(specifier, { packageJsonDependencies = new Set() } = {}) {
  const trimmed = String(specifier ?? '').trim();
  if (!trimmed) return 'UNKNOWN_SPECIFIER';
~~~

grade:  <!-- 34 3b381396d3c2 -->

**C** `sveltekit-frontend/src/lib/server/atlas/indexing/graphify-edge-eligibility-v1.spec.ts:201-260`

~~~

  it('classifies exact built-ins separately and never admits them as graph endpoints', () => {
    const edge = { src: 'src-fn', dst: 'Array', type: 'REFERENCES', weight: 1 };
    const source = chunk({ upstream_node_id: 'src-fn', source_ref: 'src/caller.ts', symbol_name: 'caller' });
    const report = classifyRawStructuralEdgesV1([fileInput({
      chunks: [source], edges: [edge], nominations: [nomination({ nodeId: 'src-fn', sourceRef: 'src/caller.ts', name: 'caller' })],
    })]);

    expect(report.edges[0]).toMatchObject({ status: 'BUILTIN_REFERENCE', resolution: 'REJECTED' });
    expect(report.edges[0].target).toMatchObject({ qualifiedKind: 'BUILTIN', qualifiedName: 'builtin:Array' });
    expect(report.failureBuckets.BUILTIN_REFERENCE).toBe(1);
  });
~~~

grade:  <!-- 34 3d547b044874 -->

**D** `sveltekit-frontend/src/lib/server/atlas/indexing/node-tree-sitter-ast-provider.ts:301-360`

~~~
function collectEdges(chunks: AtlasStructuralEvidenceChunk[], sourceRef: string): AtlasStructuralEvidenceEdge[] {
  const fileKey = fileEvidenceKey(sourceRef);
  const edges: AtlasStructuralEvidenceEdge[] = [];

  for (const chunk of chunks) {
    const sourceKey = chunk.kind === 'FILE' || !chunk.name ? fileKey : localEvidenceKey(chunk);

    if (chunk.kind !== 'IMPORT' && chunk.kind !== 'EXPORT' && chunk.name) {
      edges.push(edgeFor(fileKey, localEvidenceKey(chunk), 'DEFINES', chunk, true, 'local_node'));
    }
    for (const value of chunk.imports) {
      edges.push(edgeFor(fileKey, value, 'IMPORTS', chunk, false, 'syntax_only'));
~~~

grade:  <!-- 34 415aed0e588b -->

**E** `python/miniforge_nlp_sidecar_v2.py:1851-1910`

~~~
        if chunk_names:
            try:
                chunk_text = source_utf8_bytes[chunk.start_byte:chunk.end_byte].decode("utf-8")
                chunk_language = script_languages.get((chunk.start_byte, chunk.end_byte), language)
                occurrence_map = find_occurrence_positions(chunk_text, chunk_language, chunk_names)
                call_span_map = find_call_expression_byte_spans(chunk_text, chunk_language, chunk.calls)
            except Exception:
                occurrence_map = {}
                call_span_map = {}
        for value in chunk.imports:
            add_edge(file_key, value, "IMPORTS", chunk, resolved=False, resolution="syntax_only", occurrence_map=occurrence_map)
        for value in chunk.exports:
~~~

grade:  <!-- 34 83a4f4454586 -->

**F** `scripts/atlas/plan-current-structural-edge-resolution-v1.mjs:101-160`

~~~
async function main() {
  const artifact = JSON.parse(fs.readFileSync(inputPath, 'utf8'));
  const unresolvedEdges = Array.isArray(artifact.unresolvedEdges) ? artifact.unresolvedEdges : [];

  const syntaxOnlyEdges = unresolvedEdges.filter((e) => e.resolution === 'syntax_only');
  const unresolvedTargetEdges = unresolvedEdges.filter((e) => e.resolution === 'unresolved_target');
  const dependencySet = readDependencySet();

  // --- syntax_only: classify by specifier, no LSP call, full set (cheap). ---
  //
  // Two real bugs found and fixed here (2026-08-29, full-corpus run against real data, not
  // assumed): both explain the entire "658 UNKNOWN_SPECIFIER" figure from the prior pass.
~~~

grade:  <!-- 34 aa9343e5b2b5 -->

**G** `scripts/atlas/extract-live-tree-imports-v1.mjs:1-60`

~~~
#!/usr/bin/env node
/**
 * Extracts IMPORTS edges directly from the CURRENT live source tree -- read-only, no Neo4j or
 * Postgres writes. Built specifically to unblock the structural-proxy golden-set methodology
 * already chosen in openspec/changes/parent-atlas-graph-analysis-contract/tasks.md, whose prior
 * attempt found the existing Neo4j IMPORTS edges point into a deleted
 * .claude/worktrees/agent-a38668f2/... path -- stale relative to the actual repo tree.
 *
 * This script avoids that failure mode structurally: every edge is verified by resolving the
 * import specifier to a real file that exists on disk RIGHT NOW, not read back from a graph that
 * could have drifted. An edge that doesn't resolve to a real file is dropped, not guessed at.
 *
~~~

grade:  <!-- 34 c624c290ac42 -->

**H** `scripts/atlas/plan-current-structural-edge-resolution-v1.mjs:201-260`

~~~
  let requestCount = 0;
  const requestDurationsMs = [];
  const startedAt = Date.now();
  const concurrency = Math.max(1, Math.min(8, Number(process.env.ATLAS_CSGR2_CONCURRENCY ?? 4)));
  const timeoutMs = Math.max(250, Math.min(15000, Number(process.env.ATLAS_CSGR2_TIMEOUT_MS ?? 5000)));

  // Position-confidence tagging (2026-08-29) — found live that 94.8% of unresolved_target edges
  // (9,226/9,730) share their evidenceStartLine/Column with at least one sibling edge: the
  // upstream sidecar marks the ENCLOSING scope's start for many CALLS/REFERENCES it can't pin to
  // a leaf token, not the individual occurrence's own position. When such a shared position
  // resolves, the SAME result gets stamped onto every sibling edge — correct for at most one of
  // them, unverified for the rest. See openspec/changes/parent-atlas-compiler-semantic-graph-resolution
~~~

grade:  <!-- 34 c6430c9902ee -->

**I** `sveltekit-frontend/src/lib/server/atlas/operations/atlas-operation-runtime-v1.spec.ts:1-60`

~~~
describe('executeAtlasOperationV1 AST evidence forwarding', () => {
	it('preserves sidecar structural edges in the read-only operation result', async () => {
		const edge: AtlasStructuralEvidence['edges'][number] = {
			from_evidence_key: 'file:src/a.ts',
			to_evidence_key: 'import:src/b.ts',
			type: 'IMPORTS',
			evidence_start_line: 1,
			evidence_start_column: 0,
			evidence_end_line: 1,
			evidence_end_column: 20,
			resolved: false,
			resolution: 'syntax_only',
~~~

grade:  <!-- 34 d1723b5463c8 -->

**J** `python/atlas_structural_provenance.py:151-210`

~~~
    )


# ---------------------------------------------------------------------------
# Per-occurrence position resolution (CSGR-3, 2026-08-29)
#
# treesitter-chunker's `chunk.calls`/`imports`/`exports`/dependencies are flat name-string
# lists with no per-occurrence position — every AstEvidenceEdge built from them currently
# inherits the whole chunk's own start_line/start_column (see miniforge_nlp_sidecar_v2.py's
# add_edge()). For a chunk containing multiple calls/references, this stamps the SAME position
# onto every one of them — found live via openspec/changes/parent-atlas-compiler-semantic-graph-resolution
# tasks.md's "94.8% of unresolved_target edges share a position with a sibling" finding.
~~~

grade:  <!-- 34 d421e8ab3d44 -->

## 35. parent-atlas-compute-rank-cache-eval-dspy-gepa (held_out)

> Emit stage receipts from daily Graphify without making cache state canonical truth.

**A** `python/parent_atlas_dspy_repair.py:1-60`

~~~
#!/usr/bin/env python3
"""DSPy/GEPA bridge for Parent Atlas repair-program optimization.

DSPy owns prompt/program structure. GEPA optimizes that program against a
receipt-derived metric. Neither component owns retrieval truth, graph truth,
or canonical evidence identity.

The module is import-safe when DSPy is not installed so repository tests can
validate the metric and data contracts without forcing GPU/LLM dependencies.
"""

from __future__ import annotations
~~~

grade:  <!-- 35 3a1c22881699 -->

**B** `scripts/atlas/lib/graphify-daily-stage-receipts-v1.mjs:1-32`

~~~

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  }
  return value;
}
const digest = value => 'sha256:' + createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');

// Observations describe the producer report. They confer no cache reuse or source authority.
export function buildGraphifyDailyStageReceiptsV1(report) {
~~~

grade:  <!-- 35 5bb161e5837c -->

**C** `scripts/atlas/parent-atlas-health-check.mts:851-910`

~~~
			graph.fresh
				? `Graph artifact age ${graph.ageMinutes} minutes is within the ${config.graphMaxAgeMinutes}-minute threshold.`
				: graph.exists
					? `Graph artifact is stale at ${graph.ageMinutes} minutes.`
					: 'Graph artifact is missing.',
			graph.fresh
				? 'Keep freshness as a daily health gate.'
				: 'Isolate code-graph refresh from optional SOM/topology stages and publish stage receipts.',
			{
				evidence: graphifyBlocked
					? [
							'Repository contains trainSOM and/or atlas_topology_eval_times references associated with the known failure boundary.',
~~~

grade:  <!-- 35 67841f214df0 -->

**D** `sveltekit-frontend/drizzle/manual/20261018_atlas_learned_artifact_admission_v1.sql:1-48`

~~~
-- Parent Atlas learned-artifact admission registry v1 (additive, registry only, canonical=false).
-- One row per (kind, name, checksum): which learned artifact (logistic head, low-rank basis, policy/value net,
-- PPO policy, GEPA prompt set, procedural-memory snapshot, XGBoost model) may be loaded, from which VERIFIED
-- training evidence, evaluated against which run, under which revisions, and in which admission state.
-- It stores REFERENCES (tensor artifact / model weights ids, checksums) only: never weights, hidden reasoning,
-- KV cache or tensor snapshots. SHADOW is the default; CHALLENGER/PROMOTED need evaluation evidence and stored
-- weights, and trained kinds also need the digest of the verified receipt set they were trained on.
CREATE TABLE IF NOT EXISTS atlas_learned_artifact_admission_v1 (
  admission_id                uuid        NOT NULL DEFAULT uuidv7() PRIMARY KEY,
  artifact_kind               text        NOT NULL CHECK (artifact_kind IN (
                                'logistic_head','low_rank_basis','policy_value_net','ppo_policy',
                                'gepa_prompt_set','procedural_memory_snapshot','xgboost_model')),
~~~

grade:  <!-- 35 6e56aa3abe81 -->

**E** `scripts/atlas/audit-dspy-gepa-subprompts-v1.mjs:51-110`

~~~
    id: 'GEPA-HELDOUT-01',
    title: 'Held-out evaluation isolation',
    status: 'OPEN',
    evidence: ['openspec/changes/parent-atlas-compute-rank-cache-eval-dspy-gepa/tasks.md'],
    next: 'Freeze train/validation/test IDs and forbid held-out observations from feeding optimization.'
  },
  {
    id: 'OAK-JUDGE-01',
    title: 'Execution receipt to judge feedback',
    status: 'PARTIAL',
    evidence: ['packages/parent-atlas/src/core/oak-judge-feedback-v1.ts', 'python/parent_atlas_dspy_repair.py'],
    next: 'Connect real bounded execution receipts to a repair suggestion; never auto-promote a kernel or program.'
~~~

grade:  <!-- 35 762a25ffab7c -->

**F** `packages/parent-atlas/test/agentic-workflow-control-plane.test.mjs:301-360`

~~~
      canonical_authority: false,
      producer_revision: 'test:v1',
    }),
    /Graphify mutating\/index APPLY stages require validation receipts/,
  );
});

test('Studio projection carries cards and A2A tasks without becoming a state owner', () => {
  const eventValue = event();
  const card = workflowEventToTaskBoardCard({ event: eventValue, title: 'Validated structured-value proof' });
  const task = workflowEventToA2aTask({ event: eventValue, task_id: 'a2a-task:studio', context_id: 'a2a-context:studio', producer_revision: 
  const projection = buildParentAtlasStudioWorkflowProjection({
~~~

grade:  <!-- 35 8702aff52d41 -->

**G** `sveltekit-frontend/src/lib/server/atlas/agentic/agentic-workboard-runner-v1.ts:1-60`

~~~
/**
 * Parent Atlas Agentic Workboard & ACE-Subprompt-FSM Runner (v1)
 *
 * Wires together:
 * 1. Daily Graphify Kanban ACE Context Packet (`atlas.kanban-ace-packet.v1`)
 * 2. MEM-05 GPU Residency Budget Guard (`admitGpuResidencyLeaseV1`)
 * 3. SUBPROMPT-CONTRACT-01 (`SubpromptRequestBoundaryV1` + `validateSubpromptResponseAgainstRequestV1`)
 * 4. AGENT-FSM-01 (`acceptAgentPlanV1` + `assertAgentActionAllowedAfterPlanAcceptanceV1`)
 *
 * Invariants:
 * - Never mutates Kanban tables or auto-promotes task status (`canonicalAuthority: false`).
 * - Rejects unallowed evidence/task citations and GPU OOM-risk leases before execution.
~~~

grade:  <!-- 35 910e7e326b93 -->

**H** `scripts/atlas/lib/graphify-daily-stage-receipts-v1.test.mjs:1-18`

~~~
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildGraphifyDailyStageReceiptsV1 as build } from './graphify-daily-stage-receipts-v1.mjs';

const report = () => ({ runId: 'run-1', repositoryRevision: 'revision-1',
  stages: { snapshot: { status: 'PROVEN', totalFiles: 2 }, semantic: { status: 'PARTIAL' } } });
test('binds observations to run, revision and content without authorizing cache reuse', () => {
  const receipts = build(report());
  assert.equal(receipts.length, 2);
  assert.ok(receipts.every(r => !r.canonicalAuthority && !r.cacheReuseAuthorized && !r.writesPerformed));
  const changed = report(); changed.stages.snapshot.totalFiles++;
  assert.notEqual(build(changed)[1].receiptChecksum, receipts[1].receiptChecksum);
~~~

grade:  <!-- 35 a39ed86f8347 -->

**I** `sveltekit-frontend/src/lib/server/atlas/agentic/oak-gepa-heldout-gate-v1.ts:1-60`

~~~
/**
 * Parent Atlas OaK Judge, GEPA Held-Out Isolation & Promotion Gate (v1)
 *
 * Implements:
 * - GEPA-HELDOUT-01: Frozen train/validation/held-out split with zero leakage
 *   and single-evaluation enforcement per candidate checksum.
 * - OAK-JUDGE-01: Maps bounded execution receipts (svelte-check, Vitest,
 *   atlas.retrieval-admission.v1, live DSPy) to structured judge feedback.
 * - PROMOTION-01: Requires held-out non-regression, hard gates passing, and
 *   explicit human approval before emitting an immutable promotion receipt.
 */

~~~

grade:  <!-- 35 ab7cc3aa8592 -->

**J** `sveltekit-frontend/src/lib/server/atlas/agentic/agent-control-plane-v1.ts:151-210`

~~~
}

/**
 * Input envelope for DSPy/GEPA shadow optimization.
 *
 * It consumes sealed LearningOutcome/validator references. It cannot update a
 * prompt program, model, policy LUT, task state, or canonical evidence.
 */
export const GepaShadowInputV1Schema = z.object({
  schema: z.literal('atlas.gepa-shadow-input.v1'),
  promptProgramRevision: z.string().min(1),
  heldOutEvalRevision: z.string().min(1),
~~~

grade:  <!-- 35 c553d1303ff4 -->

## 36. parent-atlas-deep-research-ingestion (held_out)

> DISCOVERY-04B live handoff readback — exercise the existing acquisition and DOC-06A owners against one bounded, self-cleaning database fixture, then record the actual receipt proving fetch/extraction lineage, normalized content hash, exact byte spans, page version readback, and ordered chunk checksum readback. This requires a real DOC-06A admission write; no live admission was run without a separately bounded authorization. No direct Qdrant/Neo4j/cache projection is allowed.

**A** `scripts/atlas/validate-tooling-doc-admission-envelopes-v1.mts:101-151`

~~~
const r1ChunkIds = fs.existsSync(path.join(ROOT, 'docs/.okf/trpc-firecrawl-r1/chunks.jsonl')) ? new Set(jsonl(path.join(ROOT, 'docs/.okf/trp
const leakedFromSuperseded = envelopes.flatMap((e) => e.chunks).filter((c: any) => r1ChunkIds.has(c.chunkId)).length;
check('superseded Firecrawl tRPC corpus is excluded', fs.existsSync(r1Marker) && JSON.parse(fs.readFileSync(r1Marker, 'utf8')).status === 'S
check('foreign concurrent artifacts are excluded', EXCLUDED.slice(1).every((x) => !JSON.stringify(envelopes).includes(x)), EXCLUDED.slice(1)
const handoff: any = validateExternalDocAdmissionHandoff(envelopes);
check('existing admission validator accepts the envelopes', handoff.result === 'EXTERNAL_DOC_ADMISSION_HANDOFF_READY', String(handoff.result

const pass = checks.every((c) => c.pass);
const report = { schema: 'atlas.semantic-doc-02-tooling-doc-envelope-gate.v1', generatedAt: new Date().toISOString(), result: pass ? 'SEMANT
  pages: envelopes.length, chunks: total, canonicalAuthority: false, writes: { postgres: 0, qdrant: 0, valkey: 0, neo4j: 0 }, embeddingPerfo
  next: 'operator review -> explicit authorization -> tiny canonical admission canary -> readback -> semantic_768 population (separate gates
fs.writeFileSync(process.env.REPORT_PATH ?? path.join(ROOT, 'docs/reports/semantic-doc-02-tooling-doc-envelope-gate-v1.json'), JSON.stringif
~~~

grade:  <!-- 36 006f31ef80c5 -->

**B** `sveltekit-frontend/scripts/atlas/run-external-doc-admission-v1.mts:1-60`

~~~
#!/usr/bin/env node
/**
 * Real canonical admission of the pinned external-doc corpus: every envelope -> admitExternalDocPage (its own transaction per page, checksu
 * readback before COMMIT) -> whole-corpus readback (counts, identity, checksum, byte length, FTS) -> receipt.
 *
 * DEFAULT = DRY RUN (validates handoff, prints counts, no DB connection). `--plan` = READ-ONLY live classification of every page (ALREADY_A
 * `--apply` needs env ATLAS_DOC_ADMISSION_AUTHORIZED=I_AUTHORIZE_CANONICAL_ADMISSION and is RESUMABLE: pages that already equal their envel
 * only MISSING pages are admitted through the existing writer, and any CONFLICT aborts before a single write. A crash after page N is there
 * No embeddings, no :8081, no Qdrant/Valkey/Neo4j, no Graphify.
 * Run from sveltekit-frontend/:  npx tsx scripts/atlas/run-external-doc-admission-v1.mts [--apply]
 * Pilot: --envelopes <one-page-json> --normalized-page <markdown> [--plan --query <term>].
 * Pilot --apply additionally requires --query and ATLAS_DOC_STAGING_DATABASE_URL.
~~~

grade:  <!-- 36 190273a0ec36 -->

**C** `scripts/atlas/plan-reindex-manifest-cross-schema-v1.mjs:351-410`

~~~
          stage: 'BOUNDED_CANARY',
          owner: 'PostgreSQL guarded writer',
          prerequisite: 'sealed snapshot and explicit authorization',
          action: 'apply tiny guarded batch with independent readback',
          status: 'BLOCKED',
          promotionCondition: 'zero identity/revision/hash drift after commit',
        },
        {
          stage: 'PROJECTION_FANOUT',
          owner: 'Qdrant, Neo4j, cuVS/cuGraph, Valkey consumers',
          prerequisite: 'successful canonical canary and receipt',
          action: 'publish revision-qualified derived projections and invalidate stale cache',
~~~

grade:  <!-- 36 33abb0a4e117 -->

**D** `python/atlas_external_docs.py:101-160`

~~~
    # DOC-05 byte-safe span alignment (operator direction): start_char/end_char
    # are character offsets into the normalized text -- NOT safe as the
    # authoritative evidence span for non-ASCII content, and inconsistent with
    # this repo's other canonical chunk contract (CanonicalChunkV1 in
    # parent-atlas-canonical-directory-ingestion-fabric/design.md, which uses
    # startByte/endByte over exact UTF-8 bytes). start_byte/end_byte are now
    # the authoritative span (UTF-8 byte offsets into the normalized text,
    # encoded); start_char/end_char remain as secondary, diagnostic-only
    # convenience fields -- never the identity/evidence-span authority.
    # Defaulted to 0 (not required) so the three existing direct ChunkRecord(...)
    # test fixtures that predate this field are unaffected; chunk_document()
    # (the real production constructor) always populates real values.
~~~

grade:  <!-- 36 3ebc1b2d1d76 -->

**E** `sveltekit-frontend/src/lib/server/retrieval/search-acquisition-routing-v1.ts:1-60`

~~~
/**
 * DISCOVERY-03 (parent-atlas-deep-research-ingestion): routes selected
 * SearchSnapshotV1 result URLs toward the existing acquisition owner
 * (`acquisition-writer.ts`'s `requestAcquisition()`), without calling it.
 *
 * This module is a pure, bounded ELIGIBLE/REJECTED classifier over a
 * snapshot's ordered results. It reuses this repo's existing SSRF/allowlist
 * check (`validateExternalUrl`, `security/url-validator.ts`) rather than
 * inventing a second one -- confirmed via audit that `conditional-fetch.ts`
 * (the real network-fetch layer, `acquisition-worker.ts`'s dependency)
 * already reuses the same function per-redirect-hop, so this module's
 * pre-fetch classification stays consistent with the actual fetch-time gate.
~~~

grade:  <!-- 36 5ba330423875 -->

**F** `scripts/atlas/build-external-doc-admission-envelopes-v1.py:1-60`

~~~
#!/usr/bin/env python3
"""DOC-06A handoff dry run: manifest -> FetchResult -> native page DocCoordinateV1 -> chunks -> admission envelopes.

Thin caller of the EXISTING owners (atlas_doc_manifest / atlas_external_docs / atlas_okf_docs_pipeline /
atlas_doc_coordinate). It is not a fetcher and never writes Postgres/Qdrant/Valkey/Neo4j.

  --acquire   bounded network fetch of the manifest's pages via the pipeline's own _fetch_single +
              compile_chunks + write_source_artifacts (acquisition/normalization only, no embedding).
  (default)   offline: rebuild chunks from the saved raw pages with the pipeline's own NATIVE page coordinate and emit
              the ExternalDocAdmissionInputV1-shaped envelopes plus a bounded receipt.

Identity (EXTERNAL_DOC_CHUNK_EVIDENCE_IDENTITY_01): one page-level DocCoordinateV1 per page (built by
~~~

grade:  <!-- 36 9b7c37e7fc05 -->

**G** `sveltekit-frontend/scripts/atlas/run-external-doc-admission-v1.mts:151-210`

~~~
				pages: plan.pages,
				writerCalls: 0,
				currentFullCorpusReplay,
				partialFixture: { result: 'PROVEN_BY_FOCUSED_TEST', expectedPages: ['A', 'B', 'C'], initial: ['A:ALREADY_ADMITTED_EXACT', 'B:ALREADY_ADM
				crashResumeFixture: { result: 'PROVEN_BY_FOCUSED_TEST', firstRunCommitted: ['A', 'B'], crashBefore: 'C', resumedSkipped: ['A', 'B'], res
				conflictFixtures: ['wrong page evidence revision', 'missing child chunk', 'extra child chunk', 'wrong child checksum', 'wrong child span
				supersession: { supported: false, followup: 'EXTERNAL_DOC_CORPUS_SUPERSESSION_01' },
				result,
				writes: { postgres: 0, qdrant: 0, valkey: 0, neo4j: 0, graphify: 0 },
			};
			writeFileSync(RESUMABILITY_RECEIPT, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
			console.log(JSON.stringify({ mode: 'PLAN_READ_ONLY', expected, liveBefore, classification: report.classification, writerCalls: 0, current
~~~

grade:  <!-- 36 9bf31d8d8fc6 -->

**H** `scripts/atlas/build-master-toc-v2.mjs:351-410`

~~~
  '| `semantic_768` | The canonical 768-dimensional dense representation in PostgreSQL (`codebase_chunk_eg2_embeddings` for active EG2 FP32;
  '| `KMeans 768` | GPU (RAPIDS cuVS) or CPU clustering operating on 768-dimensional dense semantic vectors. | Unsupervised topology over `s
  '| `EmbeddingGemma` (Ollama) | Canonical 768-D dense embedding provider on port 11434. Approved models: `embeddinggemma:latest` (GPU) & `e
  '| AST / structural search | Abstract syntax tree observations describe parsed program structure and source spans; they are distinct from 
  '| Top cosine similarity | Order normalized vectors by descending cosine similarity (equivalently ascending cosine distance when defined a
  '| Inverse candidate LUT | A derived reverse lookup from an exact identity key or `(packetKey, sourceRef, sourceRevision)` tuple to an ord
  '| Qdrant snapshot / upsert | Snapshot captures collection state; upsert replaces point state for an ID. | Rebuild from qualified canonica
  '| Hash map / dictionary | In-memory key/value lookup. | Cache/lookup only; not durable identity, uniqueness, or admission. |',
  '| Bag-of-words / n-gram | Sparse term counts / adjacent token-or-character features. | Lexical feature representations with versioned tok
  '| Tuple / graph | Typed record / nodes and typed edges. | Graph projections require evidence-bound edge admission; similarity is not onto
  '| Matrix / tensor / GEMM / cuBLAS | Dense numeric arrays and GPU matrix multiplication. | Numeric execution only; dtype/layout/revision a
  '| `rg` / `sed` | Ripgrep search / stream editing. | Source-navigation utilities, not parsers or canonical indexers. |',
~~~

grade:  <!-- 36 e342d0fef338 -->

**I** `scripts/atlas/build-master-toc-v2.mjs:301-360`

~~~
  '| `BM25` | Term-frequency/inverse-document-frequency ranking. | The compatibility-named `bm25-search.ts` path uses PostgreSQL FTS (`tsvec
  '| `pgvector` (768-D) | PostgreSQL vector types/operators and approximate-neighbor index (`HNSW`) storing 768-D vectors in `codebase_chunk
  '| `semantic_768` | The canonical 768-dimensional dense representation in PostgreSQL (`codebase_chunk_eg2_embeddings` for active EG2 FP32;
  '| `KMeans 768` | GPU (RAPIDS cuVS) or CPU clustering operating on 768-dimensional dense semantic vectors. | Unsupervised topology over `s
  '| `EmbeddingGemma` (Ollama) | Canonical 768-D dense embedding provider on port 11434. Approved models: `embeddinggemma:latest` (GPU) & `e
  '| AST / structural search | Abstract syntax tree observations describe parsed program structure and source spans; they are distinct from 
  '| Top cosine similarity | Order normalized vectors by descending cosine similarity (equivalently ascending cosine distance when defined a
  '| Inverse candidate LUT | A derived reverse lookup from an exact identity key or `(packetKey, sourceRef, sourceRevision)` tuple to an ord
  '| Qdrant snapshot / upsert | Snapshot captures collection state; upsert replaces point state for an ID. | Rebuild from qualified canonica
  '| Hash map / dictionary | In-memory key/value lookup. | Cache/lookup only; not durable identity, uniqueness, or admission. |',
  '| Bag-of-words / n-gram | Sparse term counts / adjacent token-or-character features. | Lexical feature representations with versioned tok
  '| Tuple / graph | Typed record / nodes and typed edges. | Graph projections require evidence-bound edge admission; similarity is not onto
~~~

grade:  <!-- 36 e97dd740c97c -->

**J** `scripts/atlas/audit-parent-atlas-concept-fabric-v1.mjs:101-160`

~~~
      sourceAndIdentity: 'PostgreSQL packet/chunk/source-revision tables',
      observations: '8095 Tree-sitter, AST-grep, bounded NLP/LangExtract adapters',
      denseRepresentation: 'EmbeddingGemma semantic_768',
      retrievalExecution: 'Go Retrieval/SearchRuntime with Postgres/Qdrant/GPU projections',
      graphProjection: 'Neo4j persistence plus NetworkX JSON interchange/CPU oracle',
      contextAssembly: 'ACE ContextManifest and token-aware packers',
      residency: 'BitFrost/Valkey revision- and checksum-addressed cache',
    synthesis: 'llama-server :8090, observed model selected by runtime policy',
    },
    existingPipelineOwners: {
      externalDocsAcquisition: 'scripts/docs-atlas/crawl-okf-dev-docs.mts (Firecrawl -> BeautifulSoup/fetch fallback; Zod-validated records)
      docsCodeExtraction: 'scripts/docs-atlas/index-okf-dev-corpus.mjs (ts-morph + ast-grep; rebuildable symbol artifact)',
~~~

grade:  <!-- 36 f38d9bec6e11 -->

