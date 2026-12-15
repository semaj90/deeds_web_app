import { buildReconciledStaticFeature5V2 } from '../../sveltekit-frontend/src/lib/server/atlas/contracts/feature-extraction-v1.js';

// Synthetic sentinels only. No source data or model state is exported.
const rows = Array.from({ length: 32 }, (_, mask) => {
  const value = (bit: number) => mask & (1 << bit) ? (bit + 1) / 8 : null;
  return buildReconciledStaticFeature5V2({
    packetKey: `fixture:${mask}`, sourceRef: `fixture://feature5/${mask}`,
    sourceRevision: 'fixture-source', workspaceRevision: 'fixture-workspace',
    representationRevision: 'fixture-representation', featureRevision: 'fixture-features',
    entropyNorm: value(0), astSignal: value(1), domainFitBase: value(2),
    authorityNorm: value(3), executionUtility: value(4), createdAt: '2026-01-01T00:00:00Z',
  });
});
process.stdout.write(JSON.stringify(rows));
