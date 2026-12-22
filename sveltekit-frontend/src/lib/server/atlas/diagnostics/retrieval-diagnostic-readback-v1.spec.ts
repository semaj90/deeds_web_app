import { describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { readRetrievalDiagnosticsV1 } from './retrieval-diagnostic-readback-v1.js';
import { canonicalSha256V1 } from '../prefill/canonical-hash-v1.js';
import { buildContextManifestV2, computeSelectedOrdinalSetChecksumV1, computeOrderedSelectionChecksumV1 } from '../graph/context-manifest-v2.js';

describe('retrieval diagnostic readback', () => {
  it('requires matching snapshot identities and refuses promoted reports', async () => {
    const root = await mkdtemp(join(tmpdir(), 'atlas-diagnostics-'));
    try {
      const dir = join(root, '.tmp/review');
      await mkdir(dir, { recursive: true });
      const common = { shape: [128,768], payloadSha256: 'a'.repeat(64), planSha256:'b'.repeat(64),
        workspaceRevision:'sha256:'+'c'.repeat(64), writesPerformed:false, productionAdmission:false };
      const spectral = { ...common, schema:'atlas.svelte-spectral-diagnostic.v1',
        pca4:{ recallAt10:0.5, explainedVarianceRatio:0.2 },
        spectral4:{ recallAt10:0.6, eigenvalues:[0.1,0.2,0.3,0.4],residualFrobenius:1e-8 } };
      const clusters = { ...common, schema:'atlas.svelte-cluster-diagnostic.v1',
        split:{unit:'source_ref',trainRows:63,testRows:65},
        results:[{clusters:4,gmmConverged:true,routingVsExactTrainCosine:[{topClusters:1,meanRecallAt10:0.5,meanCandidateFraction:0.3}]}] };
      const s = join(dir,'workstation-svelte-spectral-v4-20261218.json');
      const c = join(dir,'workstation-svelte-cluster-routing-20261218.json');
      await writeFile(s,JSON.stringify(spectral));
      await writeFile(c,JSON.stringify(clusters));
      await writeFile(join(dir,'workstation-svelte-rff-v3-20261218.json'),JSON.stringify({
        ...common,schema:'atlas.svelte-rff-diagnostic.v1',sigma:1,
        results:[{dimension:128,seed:42,weightBiasSha256:'e'.repeat(64),meanRbfAbsoluteError:0.1,meanRecallAt10VsCosine:0.5}]
      }));
      expect((await readRetrievalDiagnosticsV1(root)).status).toBe('DIAGNOSTIC_ONLY');
      expect((await readRetrievalDiagnosticsV1(root)).topology).toBeNull();
      expect((await readRetrievalDiagnosticsV1(root)).som).toBeNull();
      expect((await readRetrievalDiagnosticsV1(root)).mixed).toBeNull();
      const mixedPath = join(dir, 'goal-mixed-eg2-ace-20261219-v6.json');
      const mixed = { schema: 'atlas.mixed-lexical-readonly-replay.v1', status: 'MIXED_CODE_DOC_TASK_CONTEXT_DIAGNOSTIC',
        identity: { read_only: 'on' }, querySha256: 'a'.repeat(64), mixedManifestChecksum: 'b'.repeat(64),
        docCount: 4, taskCount: 1, code: { retrieved: 15, lineageQualified: 8, localByteVerified: 5, workspaceCurrentness: 'UNPROVEN' },
        workspaceAuthority: { status: 'UNAVAILABLE', reason: 'NO_OPERATOR_PIN' },
        eg2Canary: { matchedCitations: 1, unavailableCitations: 3, productionAdmission: false },
        diagnosticWholePromptTokenReadback: { status: 'WITHIN_BUDGET', tokens: 4033, selected: 7, rejectedCode: 0 },
        ablations: [{ name: 'all', candidateCount: 10, sharedWithAll: 10 }], productionAdmission: false, writesPerformed: false };
      await writeFile(mixedPath, JSON.stringify(mixed));
      const latestPath = join(dir, 'goal933-dense-doc-cross-context-20261221-v4.json');
      const candidates = ['doc-a', 'doc-b'];
      const trace = { scope: 'READ_ONLY_DIAGNOSTIC', queryFingerprint: 'a'.repeat(64), queryChecksum: 'b'.repeat(64),
        fusionChecksum: 'c'.repeat(64), fallbackChecksum: 'd'.repeat(64), candidateKeys: candidates, fusionElapsedMs: 1,
        independentlyReviewed: false, productionTrace: false, promotionEligible: false };
      const manifest = buildContextManifestV2({ schema: 'atlas.context-manifest.v1', requestId: 'test', snapshotId: trace.fusionChecksum,
        query: 'test', candidateBucket: 2, candidateCount: 2, tokenBudget: 4096, selectedNodeKeys: candidates,
        evidenceRefs: ['a', 'b'], producerRevision: 'test' }, {
        ordinalMapChecksum: trace.fusionChecksum, selectedOrdinalSetChecksum: computeSelectedOrdinalSetChecksumV1({
          snapshotId: trace.fusionChecksum, ordinalMapChecksum: trace.fusionChecksum, selectedOrdinals: [0, 1] }),
        orderedSelectionChecksum: computeOrderedSelectionChecksumV1({ ordinals: [0, 1], selectedNodeKeys: candidates, evidenceRefs: ['a', 'b'] }),
        evidenceRevisions: { sourceRevision: null, representationRevision: null, featureRevision: null, ontologyRevision: null,
          modelRevision: null, promptTemplateRevision: null }, retrievalPolicyRevision: 'test', acePlaybookRevision: 'test' });
      const latest = { ...mixed, status: 'MIXED_FUSION_DOC_CONTEXT_PROVEN',
        selectedUniverseKeys: candidates, selectedManifest: manifest, selectedManifestChecksum: manifest.identityChecksum,
        diagnosticTrace: trace, diagnosticTraceChecksum: canonicalSha256V1(trace),
        fallbackReceipt: { method: 'RETRIEVAL_ORDER_FALLBACK', learnedScoresUsed: false, canonicalAuthority: false, candidateKeys: candidates },
        promptSelection: { selectedIds: ['doc-a', 'doc-b'], droppedIds: [] },
        diagnosticWholePromptTokenReadback: { status: 'WITHIN_BUDGET', tokens: 2818, selected: 2, rejectedCode: 0 } };
      await writeFile(latestPath, JSON.stringify(latest));
      expect((await readRetrievalDiagnosticsV1(root)).mixed?.report.promptSelection?.selectedIds).toEqual(['doc-a', 'doc-b']);
      await writeFile(latestPath, JSON.stringify({ ...latest, promptSelection: { selectedIds: ['doc-a', 'doc-a'], droppedIds: [] } }));
      await expect(readRetrievalDiagnosticsV1(root)).rejects.toThrow();
      await writeFile(latestPath, JSON.stringify({ ...latest, selectedManifest: { ...manifest, identityChecksum: 'e'.repeat(64) } }));
      await expect(readRetrievalDiagnosticsV1(root)).rejects.toThrow();
      await writeFile(latestPath, JSON.stringify({ ...latest, selectedUniverseKeys: [...candidates].reverse() }));
      await expect(readRetrievalDiagnosticsV1(root)).rejects.toThrow();
      await rm(latestPath);
      const summaryPath = join(dir, 'goal-mixed-compiler-refs-ui-20261220-v3.json');
      const names = ['eg2_768_cos','eg2_512_cos','eg2_256_cos','eg2_128_cos','bm25_csr_norm','byte_ngram_csr_norm',
        'obo_overlap','tree_graphsage_cos','ppr_score','explicit_symbol_hit','user_term_weight_norm','ast_depth_norm','byte_span_log_norm'];
      const sourcePath = join(dir, 'goal-mixed-compiler-refs-20261220-v2.json');
      const source = JSON.stringify({ schema: 'atlas.mixed-lexical-readonly-replay.v1', identity: { read_only: 'on' },
        querySha256: 'b'.repeat(64), productionAdmission: false, writesPerformed: false, workspaceAuthority: { status: 'UNAVAILABLE' },
        rankEligibility: { eligible: false }, dagExecution: { ok: true }, treeRankDiagnostics: {}, lexicalRankFeatures: { featureNames: names,
          rows: [{ canonicalId: 'a', availability: Array(13).fill(true) }, { canonicalId: 'b', availability: Array(13).fill(true) },
            { canonicalId: 'c', availability: Array(13).fill(false) }, { canonicalId: 'd', availability: Array(13).fill(false) }] } });
      await writeFile(sourcePath, source);
      const summary = { schema: 'atlas.mixed-replay-ui-summary.v1', inputSha256: createHash('sha256').update(source).digest('hex'), querySha256: 'b'.repeat(64),
        candidates: 4, completeRows: 2, features: names.map((name, ordinal) => ({ name, ordinal, available: 2 })),
        paths: ['a','b','c','d'].map(candidateId => ({ candidateId, status: 'UNAVAILABLE', path: [] })),
        workspaceAuthority: 'UNAVAILABLE', rankEligible: false, diagnosticDagPassed: true, productionAdmission: false, writesPerformed: false };
      await writeFile(summaryPath, JSON.stringify(summary));
      expect((await readRetrievalDiagnosticsV1(root)).mixedSummary?.report.features[7].name).toBe('tree_graphsage_cos');
      await writeFile(summaryPath, JSON.stringify({ ...summary, rankEligible: true, completeRows: 0 }));
      await expect(readRetrievalDiagnosticsV1(root)).rejects.toThrow('MIXED_SUMMARY_INCONSISTENT');
      await writeFile(summaryPath, JSON.stringify({ ...summary, features: [...summary.features].reverse() }));
      await expect(readRetrievalDiagnosticsV1(root)).rejects.toThrow('MIXED_SUMMARY_INCONSISTENT');
      await writeFile(summaryPath, JSON.stringify({ ...summary, features: summary.features.map(f => ({ ...f, available: 1 })) }));
      await expect(readRetrievalDiagnosticsV1(root)).rejects.toThrow('MIXED_SUMMARY_SOURCE_MISMATCH');
      await rm(summaryPath);
      await rm(sourcePath);
      const latestMixedPath = join(dir, 'goal-mixed-eg2-ace-normalized-spans-20261220-v2.json');
      await writeFile(latestMixedPath, JSON.stringify({ ...mixed, docCount: 9 }));
      expect((await readRetrievalDiagnosticsV1(root)).mixed?.report.docCount).toBe(9);
      await writeFile(latestMixedPath, JSON.stringify({ ...mixed, productionAdmission: true }));
      await expect(readRetrievalDiagnosticsV1(root)).rejects.toThrow();
      const graphRecommendations = { status: 'ADVISORY_ONLY', executionAuthorized: false, canonicalAuthority: false,
        hmmAction: 'VERIFY_GRANT_OR_STOP', recommendations: [], tuples: [{ status: 'PROPOSAL_ONLY', canonicalAuthority: false }],
        clusterRecommendations: [{ taskId: 't', executionAuthorized: false,
          semanticObservation: { cluster: 2, kmeansCluster: 3, cosine: 0.8, authority: 'PROPOSAL_ONLY' } }] };
      await writeFile(latestMixedPath, JSON.stringify({ ...mixed, graphRecommendations }));
      expect((await readRetrievalDiagnosticsV1(root)).mixed?.report.graphRecommendations?.clusterRecommendations[0]?.semanticObservation.cluster).toBe(2);
      await writeFile(latestMixedPath, JSON.stringify({ ...mixed, graphRecommendations: { ...graphRecommendations, executionAuthorized: true } }));
      await expect(readRetrievalDiagnosticsV1(root)).rejects.toThrow();
      const diagnosticTrace = { scope: 'READ_ONLY_DIAGNOSTIC', queryFingerprint: 'a'.repeat(64), queryChecksum: 'b'.repeat(64),
        fusionChecksum: 'c'.repeat(64), fallbackChecksum: 'd'.repeat(64), candidateKeys: ['t'], fusionElapsedMs: 2,
        independentlyReviewed: false, productionTrace: false, promotionEligible: false };
      const fallbackReceipt = { method: 'RETRIEVAL_ORDER_FALLBACK', learnedScoresUsed: false, canonicalAuthority: false, candidateKeys: ['t'] };
      const traceFixture = { ...mixed, diagnosticTrace, diagnosticTraceChecksum: canonicalSha256V1(diagnosticTrace), fallbackReceipt };
      await writeFile(latestMixedPath, JSON.stringify(traceFixture));
      expect((await readRetrievalDiagnosticsV1(root)).mixed?.report.diagnosticTrace?.productionTrace).toBe(false);
      await writeFile(latestMixedPath, JSON.stringify({ ...traceFixture, diagnosticTrace: { ...diagnosticTrace, fusionElapsedMs: 3 } }));
      await expect(readRetrievalDiagnosticsV1(root)).rejects.toThrow('MIXED_DIAGNOSTIC_INCONSISTENT');
      await rm(latestMixedPath);
      expect((await readRetrievalDiagnosticsV1(root)).mixed?.report.code.localByteVerified).toBe(5);
      await writeFile(mixedPath, JSON.stringify({ ...mixed, diagnosticWholePromptTokenReadback: { ...mixed.diagnosticWholePromptTokenReadback, tokens: 4097 } }));
      await expect(readRetrievalDiagnosticsV1(root)).rejects.toThrow('MIXED_DIAGNOSTIC_INCONSISTENT');
      await writeFile(mixedPath, JSON.stringify({ ...mixed, code: { ...mixed.code, localByteVerified: 9 } }));
      await expect(readRetrievalDiagnosticsV1(root)).rejects.toThrow('MIXED_DIAGNOSTIC_INCONSISTENT');
      await writeFile(mixedPath, JSON.stringify({ ...mixed, productionAdmission: true }));
      await expect(readRetrievalDiagnosticsV1(root)).rejects.toThrow();
      await writeFile(mixedPath, JSON.stringify(mixed));
      const somPath = join(dir, 'eg2-som4-scratch-128-v1.json');
      const som = { schema: 'atlas.eg2-som4-scratch.v1', readOnly: true, canonical_authority: false,
        writes_performed: false, candidateOrdinalMapSha256: 'sha256:' + 'f'.repeat(64), count: 2,
        occupiedSomCells: 1, som: { grid_rows: 20, grid_columns: 20, quantization_error: 0.2, canonical_authority: false },
        rows: [{ candidateOrdinal: 0, somRow: 2, somCol: 3, somBmuId: 43, coord4d: [0.2, 0.3, null, null], availabilityMask: [true, true, false, false] },
          { candidateOrdinal: 1, somRow: 2, somCol: 3, somBmuId: 43 }] };
      await writeFile(somPath, JSON.stringify(som));
      expect((await readRetrievalDiagnosticsV1(root)).som?.report.cells[43]).toBe(2);
      expect((await readRetrievalDiagnosticsV1(root)).som?.report.points).toEqual([{ ordinal: 0, x: 0.2, y: 0.3, z: null, w: null }]);
      await writeFile(somPath, JSON.stringify({ ...som, rows: [som.rows[0], som.rows[0]] }));
      await expect(readRetrievalDiagnosticsV1(root)).rejects.toThrow('SOM_DIAGNOSTIC_IDENTITY_MISMATCH');
      await writeFile(somPath, JSON.stringify({ ...som, rows: [som.rows[0], { ...som.rows[1], somBmuId: 44 }] }));
      await expect(readRetrievalDiagnosticsV1(root)).rejects.toThrow('SOM_DIAGNOSTIC_IDENTITY_MISMATCH');
      await writeFile(somPath, JSON.stringify(som));
      const geometry = { recallAtK: 0.2, trustworthiness: 0.7, continuity: 0.8, normalizedStress: 0.3 };
      const topologyPath = join(dir, 'goal-frozen-eg2-topology-20261218-v1.json');
      const topology = { schema: 'atlas.frozen-eg2-topology-diagnostic.v1', inputSha256: 'a'.repeat(64),
        ordinalSha256: 'b'.repeat(64), sampleRows: 512, productionAdmission: false, writesPerformed: false,
        results: { pca4: geometry, spectral4: geometry, diffusion4: geometry, spectralResidual: 1e-8, boundaryGap: 0.1 } };
      await writeFile(topologyPath, JSON.stringify(topology));
      expect((await readRetrievalDiagnosticsV1(root)).topology?.report.sampleRows).toBe(512);
      await writeFile(topologyPath, JSON.stringify({ ...topology, productionAdmission: true }));
      await expect(readRetrievalDiagnosticsV1(root)).rejects.toThrow();
      await writeFile(topologyPath, JSON.stringify(topology));
      await writeFile(c,JSON.stringify({...clusters,payloadSha256:'d'.repeat(64)}));
      await expect(readRetrievalDiagnosticsV1(root)).rejects.toThrow('DIAGNOSTIC_SNAPSHOT_MISMATCH');
      await writeFile(c,JSON.stringify({...clusters,productionAdmission:true}));
      await expect(readRetrievalDiagnosticsV1(root)).rejects.toThrow();
    } finally { await rm(root,{recursive:true,force:true}); }
  });
});
