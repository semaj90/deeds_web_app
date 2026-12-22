import { createHash } from 'node:crypto';
import { open } from 'node:fs/promises';
import { resolve } from 'node:path';
import { z } from 'zod';
import { canonicalSha256V1 } from '../prefill/canonical-hash-v1.js';
import { ContextManifestV2Schema, buildContextManifestV2, verifyContextManifestV2Selection } from '../graph/context-manifest-v2.js';

const common = {
  shape: z.tuple([z.number().int().positive().max(128), z.literal(768)]),
  payloadSha256: z.string().regex(/^[a-f0-9]{64}$/),
  planSha256: z.string().regex(/^[a-f0-9]{64}$/),
  workspaceRevision: z.string().regex(/^sha256:[a-f0-9]{64}$/),
  writesPerformed: z.literal(false),
  productionAdmission: z.literal(false),
};
const spectralSchema = z.object({ ...common,
  schema: z.literal('atlas.svelte-spectral-diagnostic.v1'),
  pca4: z.object({ recallAt10: z.number().min(0).max(1), explainedVarianceRatio: z.number().min(0).max(1).nullable() }),
  spectral4: z.object({ recallAt10: z.number().min(0).max(1), eigenvalues: z.array(z.number().finite()).length(4),
    residualFrobenius: z.number().finite().nonnegative() }),
});
const clusterSchema = z.object({ ...common,
  schema: z.literal('atlas.svelte-cluster-diagnostic.v1'),
  split: z.object({ unit: z.literal('source_ref'), trainRows: z.number().int().positive(), testRows: z.number().int().positive() }),
  results: z.array(z.object({ clusters: z.number().int().positive(), gmmConverged: z.boolean(),
    routingVsExactTrainCosine: z.array(z.object({ topClusters: z.number().int().positive(),
      meanRecallAt10: z.number().min(0).max(1), meanCandidateFraction: z.number().min(0).max(1) })) })).max(3),
});
const rffSchema = z.object({ ...common,
  schema: z.literal('atlas.svelte-rff-diagnostic.v1'),
  sigma: z.number().finite().positive(),
  results: z.array(z.object({ dimension: z.number().int().positive(), seed: z.number().int(),
    weightBiasSha256: z.string().regex(/^[a-f0-9]{64}$/),
    meanRbfAbsoluteError: z.number().finite().nonnegative(),
    meanRecallAt10VsCosine: z.number().min(0).max(1) })).max(12),
});
const geometry = z.object({ recallAtK: z.number().min(0).max(1),
  trustworthiness: z.number().min(0).max(1), continuity: z.number().min(0).max(1),
  normalizedStress: z.number().finite().nonnegative() });
const topologySchema = z.object({ schema: z.literal('atlas.frozen-eg2-topology-diagnostic.v1'),
  inputSha256: z.string().regex(/^[a-f0-9]{64}$/), ordinalSha256: z.string().regex(/^[a-f0-9]{64}$/),
  sampleRows: z.number().int().positive(), productionAdmission: z.literal(false), writesPerformed: z.literal(false),
  results: z.object({ pca4: geometry, spectral4: geometry, diffusion4: geometry,
    spectralResidual: z.number().finite().nonnegative(), boundaryGap: z.number().finite().nonnegative() }) });
const somSchema = z.object({
  schema: z.literal('atlas.eg2-som4-scratch.v1'), readOnly: z.literal(true),
  canonical_authority: z.literal(false), writes_performed: z.literal(false),
  candidateOrdinalMapSha256: z.string().regex(/^sha256:[a-f0-9]{64}$/),
  count: z.number().int().positive().max(512), occupiedSomCells: z.number().int().nonnegative(),
  som: z.object({ grid_rows: z.literal(20), grid_columns: z.literal(20),
    quantization_error: z.number().finite().nonnegative(), canonical_authority: z.literal(false) }),
  rows: z.array(z.object({ candidateOrdinal: z.number().int().nonnegative(),
    coord4d: z.tuple([z.number().finite().nullable(), z.number().finite().nullable(), z.number().finite().nullable(), z.number().finite().nullable()]).optional(),
    availabilityMask: z.tuple([z.boolean(), z.boolean(), z.boolean(), z.boolean()]).optional(),
    somRow: z.number().int().min(0).max(19), somCol: z.number().int().min(0).max(19),
    somBmuId: z.number().int().min(0).max(399) })).max(512)
}).superRefine((report, ctx) => {
  const ordinals = new Set(report.rows.map(row => row.candidateOrdinal));
  const cells = new Set(report.rows.map(row => row.somBmuId));
  if (report.rows.length !== report.count || ordinals.size !== report.count ||
      report.rows.some(row => row.candidateOrdinal >= report.count || row.somBmuId !== row.somRow * 20 + row.somCol) ||
      cells.size !== report.occupiedSomCells) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'SOM_DIAGNOSTIC_IDENTITY_MISMATCH' });
  }
});
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const featureNames = ['eg2_768_cos', 'eg2_512_cos', 'eg2_256_cos', 'eg2_128_cos', 'bm25_csr_norm',
  'byte_ngram_csr_norm', 'obo_overlap', 'tree_graphsage_cos', 'ppr_score', 'explicit_symbol_hit',
  'user_term_weight_norm', 'ast_depth_norm', 'byte_span_log_norm'] as const;
const mixedSummarySchema = z.object({
  schema: z.literal('atlas.mixed-replay-ui-summary.v1'), inputSha256: digest, querySha256: digest,
  candidates: z.number().int().min(1).max(256), completeRows: z.number().int().nonnegative(),
  features: z.array(z.object({ name: z.string(), ordinal: z.number().int().nonnegative(), available: z.number().int().nonnegative() })).length(13),
  paths: z.array(z.object({ candidateId: z.string().max(512), status: z.string().max(64), path: z.array(z.string().max(160)).max(3) })).min(1).max(256),
  workspaceAuthority: z.enum(['UNAVAILABLE', 'TRUSTED']), rankEligible: z.boolean(), diagnosticDagPassed: z.boolean(),
  productionAdmission: z.literal(false), writesPerformed: z.literal(false),
}).superRefine((r, ctx) => {
  if (r.paths.length !== r.candidates || new Set(r.paths.map(p => p.candidateId)).size !== r.candidates ||
    r.completeRows > r.candidates || r.features.some((f, i) => f.ordinal !== i || f.name !== featureNames[i] || f.available > r.candidates)
    || (r.rankEligible && r.completeRows === 0)) ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'MIXED_SUMMARY_INCONSISTENT' });
});
const mixedSummarySourceSchema = z.object({ schema: z.literal('atlas.mixed-lexical-readonly-replay.v1'),
  identity: z.object({ read_only: z.literal('on') }), querySha256: digest,
  productionAdmission: z.literal(false), writesPerformed: z.literal(false),
  workspaceAuthority: z.object({ status: z.enum(['UNAVAILABLE', 'TRUSTED']) }),
  rankEligibility: z.object({ eligible: z.boolean() }), dagExecution: z.object({ ok: z.boolean() }),
  treeRankDiagnostics: z.record(z.string(), z.object({ status: z.string(), pathWitness: z.array(z.string()).nullable() })),
  lexicalRankFeatures: z.object({ featureNames: z.array(z.string()).length(13), rows: z.array(z.object({
    canonicalId: z.string(), availability: z.array(z.boolean()).length(13),
  })).min(1).max(256) }),
});
const mixedSchema = z.object({
  schema: z.literal('atlas.mixed-lexical-readonly-replay.v1'),
  status: z.enum(['MIXED_CODE_DOC_TASK_CONTEXT_DIAGNOSTIC', 'MIXED_FUSION_DOC_CONTEXT_PROVEN']),
  identity: z.object({ read_only: z.literal('on') }),
  querySha256: digest, mixedManifestChecksum: digest,
  docCount: z.number().int().nonnegative(), taskCount: z.number().int().nonnegative(),
  code: z.object({ retrieved: z.number().int().nonnegative(), lineageQualified: z.number().int().nonnegative(),
    localByteVerified: z.number().int().nonnegative(), workspaceCurrentness: z.enum(['UNPROVEN', 'TRUSTED_MATCH']),
    deployedBm25Nominations: z.number().int().nonnegative().optional(), exactSymbolNominations: z.number().int().nonnegative().optional() }),
  workspaceAuthority: z.object({ status: z.enum(['UNAVAILABLE', 'TRUSTED']), reason: z.string().nullable() }),
  eg2Canary: z.object({ matchedCitations: z.number().int().nonnegative(), unavailableCitations: z.number().int().nonnegative(),
    productionAdmission: z.literal(false) }),
  diagnosticWholePromptTokenReadback: z.object({ status: z.enum(['WITHIN_BUDGET', 'OVER_BUDGET', 'UNAVAILABLE']),
    tokens: z.number().int().nonnegative().nullable(), selected: z.number().int().nonnegative(), rejectedCode: z.number().int().nonnegative() }),
  promptSelection: z.object({ selectedIds: z.array(z.string()).max(256), droppedIds: z.array(z.string()).max(256) }).optional(),
  selectedUniverseKeys: z.array(z.string()).max(256).optional(),
  selectedManifestChecksum: digest.nullable().optional(),
  selectedManifest: ContextManifestV2Schema.nullable().optional(),
  graphRecommendations: z.object({
    status: z.literal('ADVISORY_ONLY'), executionAuthorized: z.literal(false), canonicalAuthority: z.literal(false),
    hmmAction: z.string().nullable(), recommendations: z.array(z.object({ taskId: z.string(), executionAuthorized: z.literal(false) })).max(256),
    clusterRecommendations: z.array(z.object({ taskId: z.string(), executionAuthorized: z.literal(false),
      semanticObservation: z.object({ cluster: z.number().int().nonnegative(), kmeansCluster: z.number().int().nonnegative().nullable(),
        cosine: z.number().finite().min(-1.000001).max(1.000001), authority: z.literal('PROPOSAL_ONLY') }) })).max(256),
    tuples: z.array(z.object({ status: z.literal('PROPOSAL_ONLY'), canonicalAuthority: z.literal(false) })).max(2048),
  }).optional(),
  rankEligibility: z.object({ featureCoverage: z.number().finite().min(0).max(1), minimumCoverage: z.number().finite().min(0).max(1),
    completeRows: z.number().int().nonnegative(), eligible: z.boolean(), reason: z.string() }).optional(),
  fallbackReceipt: z.object({ method: z.literal('RETRIEVAL_ORDER_FALLBACK'), learnedScoresUsed: z.literal(false),
    canonicalAuthority: z.literal(false), candidateKeys: z.array(z.string()).max(256) }).optional(),
  dagExecution: z.object({ ok: z.boolean(), degraded: z.boolean(), writesPerformed: z.literal(false), canonicalAuthority: z.literal(false),
    nodes: z.array(z.object({ nodeId: z.string(), status: z.enum(['OK', 'FAILED', 'BLOCKED', 'NO_HANDLER']) })).max(64) }).optional(),
  diagnosticTrace: z.object({ scope: z.literal('READ_ONLY_DIAGNOSTIC'), queryFingerprint: digest, queryChecksum: digest,
    fusionChecksum: digest, fallbackChecksum: digest, candidateKeys: z.array(z.string()).max(256),
    fusionElapsedMs: z.number().finite().nonnegative(), independentlyReviewed: z.literal(false),
    productionTrace: z.literal(false), promotionEligible: z.literal(false) }).optional(),
  diagnosticTraceChecksum: digest.optional(),
  ablations: z.array(z.object({ name: z.enum(['docs_only', 'docs_dense_only', 'docs_hybrid', 'tasks_only', 'code_only', 'without_code', 'all']),
    candidateCount: z.number().int().nonnegative(), sharedWithAll: z.number().int().nonnegative() })).max(7),
  productionAdmission: z.literal(false), writesPerformed: z.literal(false)
}).superRefine((r, ctx) => {
  const t = r.diagnosticWholePromptTokenReadback;
  if (r.status === 'MIXED_FUSION_DOC_CONTEXT_PROVEN' && (!r.selectedManifest || !r.selectedUniverseKeys || !r.selectedManifestChecksum)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'MIXED_SELECTED_MANIFEST_REQUIRED' });
  }
  if (r.selectedManifest) {
    try {
      const manifest = r.selectedManifest;
      const keys = r.selectedUniverseKeys;
      const candidates = r.fallbackReceipt?.candidateKeys;
      if (!keys || !candidates || !r.promptSelection || !r.diagnosticTrace ||
          r.selectedManifestChecksum !== manifest.identityChecksum ||
          buildContextManifestV2(manifest.v1, manifest.identityInput).identityChecksum !== manifest.identityChecksum ||
          manifest.v1.snapshotId !== r.diagnosticTrace.fusionChecksum ||
          manifest.identityInput.ordinalMapChecksum !== r.diagnosticTrace.fusionChecksum ||
          JSON.stringify(keys) !== JSON.stringify(manifest.v1.selectedNodeKeys) ||
          JSON.stringify([...r.promptSelection.selectedIds].sort()) !== JSON.stringify([...keys].sort())) {
        throw new Error('MIXED_SELECTED_MANIFEST_MISMATCH');
      }
      const ordinals = keys.map(key => candidates.indexOf(key));
      verifyContextManifestV2Selection(manifest, { snapshotId: manifest.v1.snapshotId,
        ordinalMapChecksum: manifest.identityInput.ordinalMapChecksum, selectedOrdinals: ordinals });
    } catch {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'MIXED_SELECTED_MANIFEST_MISMATCH' });
    }
  }
  if (r.code.localByteVerified > r.code.lineageQualified || r.code.lineageQualified > r.code.retrieved ||
      (r.promptSelection && (new Set(r.promptSelection.selectedIds).size !== r.promptSelection.selectedIds.length ||
        r.promptSelection.selectedIds.length !== t.selected || r.promptSelection.selectedIds.some(id => r.promptSelection!.droppedIds.includes(id)))) ||
      new Set(r.ablations.map(a => a.name)).size !== r.ablations.length ||
      r.ablations.some(a => a.sharedWithAll > a.candidateCount) ||
      (t.status === 'WITHIN_BUDGET' && (t.tokens === null || t.tokens > 4096)) ||
      (t.status === 'OVER_BUDGET' && (t.tokens === null || t.tokens <= 4096)) ||
      (t.status === 'UNAVAILABLE' && t.tokens !== null) ||
      (r.rankEligibility && r.rankEligibility.eligible && r.rankEligibility.featureCoverage < r.rankEligibility.minimumCoverage) ||
      (r.dagExecution && r.dagExecution.ok && r.dagExecution.nodes.some(node => node.status !== 'OK')) ||
      (r.dagExecution && new Set(r.dagExecution.nodes.map(node => node.nodeId)).size !== r.dagExecution.nodes.length) ||
      (r.fallbackReceipt && new Set(r.fallbackReceipt.candidateKeys).size !== r.fallbackReceipt.candidateKeys.length) ||
      (Boolean(r.diagnosticTrace) !== Boolean(r.diagnosticTraceChecksum)) ||
      (r.diagnosticTrace && (canonicalSha256V1(r.diagnosticTrace) !== r.diagnosticTraceChecksum ||
        JSON.stringify(r.diagnosticTrace.candidateKeys) !== JSON.stringify(r.fallbackReceipt?.candidateKeys))) ||
      (r.code.workspaceCurrentness === 'TRUSTED_MATCH' && r.workspaceAuthority.status !== 'TRUSTED')) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'MIXED_DIAGNOSTIC_INCONSISTENT' });
  }
});

/** Fixed report names only. The UI receives measured summaries and their byte hashes. */
export async function readRetrievalDiagnosticsV1(root = process.cwd()) {
  const dir = resolve(root, '.tmp/review');
  const read = async <T>(name: string, schema: z.ZodType<T>, maxBytes = 1024 * 1024) => {
    const file = await open(resolve(dir, name), 'r');
    try {
      const size = (await file.stat()).size;
      if (size > maxBytes) throw new Error('DIAGNOSTIC_REPORT_TOO_LARGE');
      const buffer = Buffer.alloc(size + 1);
      const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
      if (bytesRead !== size) throw new Error('DIAGNOSTIC_REPORT_CHANGED');
      const bytes = buffer.subarray(0, bytesRead);
      return { report: schema.parse(JSON.parse(bytes.toString('utf8'))),
        sha256: createHash('sha256').update(bytes).digest('hex') };
    } finally { await file.close(); }
  };
  const [spectral, clusters, rff, topology, som, mixed, mixedSummary] = await Promise.all([
    read('workstation-svelte-spectral-v4-20261218.json', spectralSchema),
    read('workstation-svelte-cluster-routing-20261218.json', clusterSchema),
    read('workstation-svelte-rff-v3-20261218.json', rffSchema),
    read('goal-frozen-eg2-topology-20261218-v1.json', topologySchema).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return null;
      throw error;
    }),
    read('eg2-som4-scratch-128-v1.json', somSchema).then(({ report, sha256 }) => {
      const cells = Array<number>(400).fill(0);
      for (const row of report.rows) cells[row.somBmuId]++;
      const points = report.rows.flatMap(row => row.coord4d && row.availabilityMask?.[0] && row.availabilityMask[1]
        && row.coord4d[0] !== null && row.coord4d[1] !== null
        ? [{ ordinal: row.candidateOrdinal, x: row.coord4d[0], y: row.coord4d[1],
          z: row.availabilityMask[2] ? row.coord4d[2] : null, w: row.availabilityMask[3] ? row.coord4d[3] : null }] : []);
      return { sha256, report: { points, count: report.count, occupiedSomCells: report.occupiedSomCells,
        candidateOrdinalMapSha256: report.candidateOrdinalMapSha256, quantizationError: report.som.quantization_error, cells } };
    }).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return null;
      throw error;
    }),
    read('goal933-dense-doc-cross-context-20261221-v4.json', mixedSchema, 4 * 1024 * 1024).catch((latestError: NodeJS.ErrnoException) => {
      if (latestError.code !== 'ENOENT') throw latestError;
      return read('goal-mixed-trace-20261220-v1.json', mixedSchema).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
      return read('goal-mixed-cluster-obo-hmm-20261220-v3.json', mixedSchema).catch((priorError: NodeJS.ErrnoException) => {
        if (priorError.code !== 'ENOENT') throw priorError;
        return read('goal-mixed-eg2-ace-normalized-spans-20261220-v2.json', mixedSchema).catch((olderError: NodeJS.ErrnoException) => {
          if (olderError.code !== 'ENOENT') throw olderError;
          return read('goal-mixed-eg2-ace-20261219-v6.json', mixedSchema).catch((legacyError: NodeJS.ErrnoException) => {
            if (legacyError.code === 'ENOENT') return null;
            throw legacyError;
          });
        });
      });
      });
    }),
    read('goal-mixed-compiler-refs-ui-20261220-v3.json', mixedSummarySchema).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return null;
      throw error;
    }),
  ]);
  if ([clusters.report, rff.report].some(report =>
      spectral.report.payloadSha256 !== report.payloadSha256 ||
      spectral.report.planSha256 !== report.planSha256 ||
      spectral.report.workspaceRevision !== report.workspaceRevision ||
      spectral.report.shape[0] !== report.shape[0])) throw new Error('DIAGNOSTIC_SNAPSHOT_MISMATCH');
  if (mixedSummary) {
    const source = await read('goal-mixed-compiler-refs-20261220-v2.json', mixedSummarySourceSchema, 4 * 1024 * 1024);
    const r = source.report, s = mixedSummary.report, rows = r.lexicalRankFeatures.rows;
    if (source.sha256 !== s.inputSha256 || r.querySha256 !== s.querySha256 || rows.length !== s.candidates
      || new Set(rows.map(row => row.canonicalId)).size !== rows.length
      || JSON.stringify(r.lexicalRankFeatures.featureNames) !== JSON.stringify(featureNames)
      || s.completeRows !== rows.filter(row => row.availability.every(Boolean)).length
      || s.workspaceAuthority !== r.workspaceAuthority.status || s.rankEligible !== r.rankEligibility.eligible
      || s.diagnosticDagPassed !== r.dagExecution.ok
      || s.paths.some((p, i) => p.candidateId !== rows[i]?.canonicalId || p.status !== (r.treeRankDiagnostics[p.candidateId]?.status ?? 'UNAVAILABLE')
        || JSON.stringify(p.path) !== JSON.stringify(r.treeRankDiagnostics[p.candidateId]?.pathWitness ?? []))
      || s.features.some((f, i) => f.available !== rows.filter(row => row.availability[i]).length))
      throw new Error('MIXED_SUMMARY_SOURCE_MISMATCH');
  }
  // This bounded EG2 cohort is independent of the Svelte snapshot above.
  return { status: 'DIAGNOSTIC_ONLY' as const, spectral, clusters, rff, topology, som, mixed, mixedSummary };
}
