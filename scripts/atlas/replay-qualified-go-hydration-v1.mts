import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';

// Diagnostic replay of the opt-in in-process Go response. No serving admission.
const inputPath = process.argv.find(arg => arg.startsWith('--input='))?.slice('--input='.length)
  ?? '.tmp/review/goal-go-qualified-response-v1.json';
const outputPath = process.argv.find(arg => arg.startsWith('--output='))?.slice('--output='.length)
  ?? '.tmp/review/goal-qualified-go-hydration-replay-v1.json';
const query = process.argv.find(arg => arg.startsWith('--query='))?.slice('--query='.length) ?? 'PostgreSQL';
if (!query.trim() || query.length > 300) throw Error('QUERY_INVALID');
if (!/^\.tmp\/review\/[\w.-]+\.json$/.test(outputPath)) throw Error('SCRATCH_OUTPUT_REQUIRED');
const response = JSON.parse(readFileSync(inputPath, 'utf8'));
const first = response.results?.[0];
if (!first?.source_ref || !first.source_revision || !first.workspace_revision) throw new Error('RESPONSE_SCOPE_MISSING');
process.env.DATABASE_URL = resolveDatabaseUrl(loadRepoEnv(process.env));
process.env.PGOPTIONS = '-c default_transaction_read_only=on -c statement_timeout=15000';
const { mapQualifiedGoFtsResponseV1 } = await import('../../sveltekit-frontend/src/lib/server/retrieval/retrieve-candidates.js');
const { fuseSearchRuntimeCandidates } = await import('../../sveltekit-frontend/src/lib/server/retrieval/search-runtime.js');
const { hydrateCandidatesWithProof } = await import('../../sveltekit-frontend/src/lib/server/retrieval/hydrate-candidates.js');
const { closeConnections } = await import('../../sveltekit-frontend/src/lib/server/db/client.js');
const { readRetrievedChunkLineageV1 } = await import('../../sveltekit-frontend/src/lib/server/atlas/identity/retrieved-chunk-lineage-reader-v1.js');
const { materializeCandidateOrdinalMap } = await import('../../sveltekit-frontend/src/lib/server/atlas/features/canonical-candidate-v1.js');
const { buildSearchRuntimeUniverseSelectedCandidateSetV1 } = await import('../../sveltekit-frontend/src/lib/server/atlas/retrieval/search-runtime-selected-candidate-set-v1.js');
const { buildCrossCorpusContextManifestV1 } = await import('../../sveltekit-frontend/src/lib/server/atlas/retrieval/cross-corpus-context-manifest-v1.js');
const { verifyContextManifestV2Selection } = await import('../../sveltekit-frontend/src/lib/server/atlas/graph/context-manifest-v2.js');
const { resolveTrustedWorkspaceAuthorityV1 } = await import('../../sveltekit-frontend/src/lib/server/retrieval/trusted-workspace-authority-v1.js');
const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
try {
  const scope = { workspaceRevision: first.workspace_revision,
    sourceRevisionByRef: { [first.source_ref]: first.source_revision }, scorer: 'PARADEDB_BM25' as const };
  const candidates = mapQualifiedGoFtsResponseV1(response, scope, query);
  const fused = fuseSearchRuntimeCandidates(candidates);
  const { envelopes, proof } = await hydrateCandidatesWithProof(fused, { workspaceRevision: scope.workspaceRevision,
    sourceRevision: first.source_revision });
  const rejected = proof.candidateResolutions.filter(r => r.status !== 'HYDRATED').length;
  if (!candidates.length || envelopes.length !== candidates.length || rejected || proof.canonicalJoinedCount !== candidates.length) {
    throw new Error(`HYDRATION_REJECTED:${JSON.stringify({ candidates: candidates.length, envelopes: envelopes.length, proof })}`);
  }
  const stale = fused.map(c => ({ ...c, sourceRevision: 'sha256:' + '0'.repeat(64) }));
  const negative = await hydrateCandidatesWithProof(stale, { workspaceRevision: scope.workspaceRevision });
  if (negative.envelopes.length) throw new Error('STALE_SOURCE_ACCEPTED');
  const lineage = await readRetrievedChunkLineageV1(candidates.map(c => ({ chunkRowId: c.physicalChunkRowId!,
    sourceRef: c.sourceRef, sourceRevision: c.sourceRevision!, workspaceRevision: c.workspaceRevision! })), 'deeds-web-app');
  const current = lineage.filter(row => {
    if (row.status !== 'CHUNK_REVISION_QUALIFIED' || /(^|\/)(?:\.tmp|archive|archives|backups?)(\/|$)/i.test(row.sourceRef)) return false;
    try {
      const file = realpathSync(resolve(row.sourceRef));
      const rel = relative(realpathSync(process.cwd()), file);
      return !rel.startsWith('..') && !isAbsolute(rel) && 'sha256:' + hash(readFileSync(file)) === row.sourceRevision;
    } catch { return false; }
  });
  const authority = await resolveTrustedWorkspaceAuthorityV1();
  const workspaceCurrentness = authority.status === 'TRUSTED' && authority.workspaceRevision === scope.workspaceRevision
    ? 'TRUSTED_MATCH' : 'UNPROVEN';
  let manifestChecksum: string | null = null;
  let tokenReadback: { status: string; tokens: number | null } = { status: 'UNAVAILABLE', tokens: null };
  let wholePromptReadback: { status: string; tokens: number | null; sourceBoundItems: number } =
    { status: 'UNAVAILABLE', tokens: null, sourceBoundItems: 0 };
  if (current.length) {
    const requestId = 'qualified-go-readonly-diagnostic', policy = 'qualified-go-readonly-v1';
    const scoreByChunk = new Map(response.results.map(r => [r.canonical_chunk_id, r.score]));
    const map = materializeCandidateOrdinalMap({ workspaceRevision: scope.workspaceRevision,
      candidateSnapshotRevision: 'sha256:' + hash(JSON.stringify(current.map(r => [r.chunkRowId, r.sourceRevision]))),
      producerRevision: 'qualified-go-readonly-diagnostic-v1', candidates: current.map(r => {
        if (r.status !== 'CHUNK_REVISION_QUALIFIED') throw new Error('LINEAGE_NOT_QUALIFIED');
        return { canonicalId: r.canonicalChunkId, packetKey: r.packetKey, sourceRef: r.sourceRef,
          sourceRevision: r.sourceRevision, workspaceRevision: r.workspaceRevision, treeNodeId: null,
          symbolVersionId: null, graphRevision: null, semanticRevision: null, evidenceRefs: r.evidenceRefs };
      }) });
    const universe = { universeKind: 'PACKET_CANDIDATE' as const, ordinalMap: map };
    const selection = buildSearchRuntimeUniverseSelectedCandidateSetV1({ requestId, queryDigest: hash(query),
      retrievalPolicyRevision: policy, universeMap: universe, selectedCandidates: map.candidates.map(r => ({
        candidateOrdinal: r.candidateOrdinal, canonicalId: r.canonicalId,
        packetKey: r.packetKey!, sourceRef: r.sourceRef!, sourceRevision: r.sourceRevision,
        workspaceRevision: r.workspaceRevision, score: scoreByChunk.get(r.canonicalId) ?? (() => { throw new Error('GO_SCORE_BINDING_MISSING'); })(), evidenceRefs: r.evidenceRefs })) });
    const { createSearchRuntime } = await import('../../sveltekit-frontend/src/lib/server/retrieval/search-runtime.js');
    const fusion = await createSearchRuntime({ readOnly: true }).fuseUniverseSelections({ requestId, lanes: [selection] });
    const manifest = buildCrossCorpusContextManifestV1({ query, requestId, tokenBudget: 4096, fusion,
      lanes: [{ selection, universe }], retrievalPolicyRevision: policy, acePlaybookRevision: 'qualified-go-readonly-v1' });
    verifyContextManifestV2Selection(manifest, { snapshotId: fusion.fusionChecksum, ordinalMapChecksum: fusion.fusionChecksum,
      selectedOrdinals: fusion.fused.map((_, i) => i) });
    manifestChecksum = manifest.identityChecksum;
    const env = loadRepoEnv(process.env);
    if (env.LLAMA_SERVER_URL && env.LLAMA_SERVER_MODEL) {
      const { countLlama8090TokensV1 } = await import('../../sveltekit-frontend/src/lib/server/atlas/context/task-evidence-brief-v1.js');
      try {
        const tokens = await countLlama8090TokensV1({ text: JSON.stringify(manifest), modelId: env.LLAMA_SERVER_MODEL,
          endpoint: env.LLAMA_SERVER_URL, timeoutMs: 5000 });
        tokenReadback = { status: tokens <= 4096 ? 'WITHIN_BUDGET' : 'OVER_BUDGET', tokens };
        // Hydration deliberately omits raw content. Read exact qualified rows
        // independently and bind their bytes to the current local source.
        const client = new pg.Client({ connectionString: process.env.DATABASE_URL,
          options: '-c default_transaction_read_only=on -c statement_timeout=15000' });
        let items: Array<{ id: string; text: string; relevanceScore: number; graphScore: number; evidenceQuality: number }> = [];
        try {
          await client.connect();
          await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
          const read = await client.query('SELECT id::text, chunk_id, source_ref, source_revision, workspace_revision, content, content_hash FROM codebase_chunk_index WHERE id = ANY($1::uuid[])', [current.map(r => r.chunkRowId)]);
          items = read.rows.flatMap(row => {
            const bound = current.find(r => r.status === 'CHUNK_REVISION_QUALIFIED' && r.chunkRowId === row.id &&
              r.canonicalChunkId === row.chunk_id && r.sourceRef === row.source_ref && r.sourceRevision === row.source_revision && r.workspaceRevision === row.workspace_revision);
            if (!bound || !row.content || !row.source_ref) return [];
            const prefix = `fullrepo:${row.source_ref}:`, ordinal = row.chunk_id?.startsWith(prefix) ? row.chunk_id.slice(prefix.length) : '';
            if (!/^(0|[1-9][0-9]*)$/.test(ordinal) || hash(`${row.source_ref}:${ordinal}:${row.content}`) !== row.content_hash.replace(/^sha256:/, '')) return [];
            const bytes = readFileSync(realpathSync(resolve(row.source_ref))), content = Buffer.from(row.content, 'utf8');
            const start = bytes.indexOf(content);
            if (start < 0 || bytes.indexOf(content, start + 1) >= 0 || 'sha256:' + hash(bytes) !== row.source_revision) return [];
            return [{ id: row.id, text: row.content, relevanceScore: 1 / (fused.findIndex(c => c.physicalChunkRowId === row.id) + 1), graphScore: 0, evidenceQuality: 1 }];
          });
        } finally { await client.query('ROLLBACK').catch(() => {}); await client.end(); }
        if (items.length) {
          const { selectAndValidatePromptWithTokenizerV1 } = await import('../../sveltekit-frontend/src/lib/server/atlas/context/task-evidence-brief-v1.js');
          const dispatch = await selectAndValidatePromptWithTokenizerV1({ items,
            promptPrefix: JSON.stringify(manifest), modelId: env.LLAMA_SERVER_MODEL, endpoint: env.LLAMA_SERVER_URL,
            contextWindow: 4096, generationReserve: 0, timeoutMs: 5000 });
          wholePromptReadback = { status: 'WITHIN_BUDGET', tokens: dispatch.wholePromptTokens, sourceBoundItems: items.length };
        }
      } catch (error) {
        wholePromptReadback = { status: error instanceof Error ? error.message.split(':')[0] : 'UNAVAILABLE',
          tokens: null, sourceBoundItems: 0 };
      }
    }
  }
  const report = { schema: 'atlas.qualified-go-hydration-replay.v1', readOnly: true,
    responseSha256: createHash('sha256').update(JSON.stringify(response)).digest('hex'),
    goCandidates: candidates.length, fused: fused.length, independentlyHydrated: envelopes.length,
    staleRejected: true, independentlyQualifiedLineage: lineage.filter(r => r.status === 'CHUNK_REVISION_QUALIFIED').length,
    currentSourceByteMatches: current.length, workspaceCurrentness, manifestChecksum, tokenReadback, wholePromptReadback, productionDeploymentProven: false,
    aceManifestDiagnosticProven: Boolean(manifestChecksum), productionAdmissionProven: false };
  writeFileSync(outputPath, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify(report));
} finally { await closeConnections(); }
