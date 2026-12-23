import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const sha = b => createHash('sha256').update(b).digest('hex');
const codeBytes = readFileSync('models/som/som_20x20_codebook.json');
const latentBytes = readFileSync('models/autoencoder/autoencoder_latent_index.json');
const cohortBytes = readFileSync('.tmp/review/wave35-topology-frozen-v2-qualified/manifest.json');
const code = JSON.parse(codeBytes), latent = JSON.parse(latentBytes), cohort = JSON.parse(cohortBytes);
if (code.grid_width !== 20 || code.grid_height !== 20 || code.latent_dim !== 64 ||
    code.codebook.length !== 400 || latent.output_dim !== 64 || cohort.dimensions !== 768 || cohort.rows.length !== 2048)
  throw Error('UNEXPECTED_ARTIFACT_SHAPE');
for (const cell of code.codebook) if (!Array.isArray(cell.bmu) || cell.bmu.length !== 64 || !cell.bmu.every(Number.isFinite))
  throw Error('INVALID_CODEBOOK');
const bySource = new Map();
for (const [id, row] of Object.entries(latent.index)) {
  if (!Array.isArray(row.latent_64) || row.latent_64.length !== 64 || !row.latent_64.every(Number.isFinite) ||
      row.canonical === false || row.payload_unmatched === true || row.skip_write === true) continue;
  for (const source of new Set([row.source_ref, row.canonical_source_ref].filter(Boolean))) {
    const entries = bySource.get(source) ?? []; entries.push(id); bySource.set(source, entries);
  }
}
const matches = cohort.rows.map(r => ({ candidateId: r.candidateId, sourceRef: r.sourceRef,
  sourceRevision: r.sourceRevision, matchingLegacyEntries: bySource.get(r.sourceRef)?.length ?? 0,
  revisionVerified: false, representationVerified: false }));
const report = { schema: 'atlas.wave35.som-compatibility.v1', status: 'BLOCKED_REPRESENTATION_BINDING',
  codebookSha256: sha(codeBytes), latentIndexSha256: sha(latentBytes), cohortSha256: sha(cohortBytes),
  codebook: { grid: [20, 20], dimensions: 64, backend: code.training_backend },
  latent: { model: latent.model, inputDimensions: latent.input_dim, outputDimensions: latent.output_dim },
  cohort: { rows: matches.length, dimensions: 768, sourcePathMatches: matches.filter(r => r.matchingLegacyEntries > 0).length,
    ambiguousPaths: matches.filter(r => r.matchingLegacyEntries > 1).length },
  blockers: ['CODEBOOK_LATENT_MODEL_REVISION_UNBOUND', 'SOURCE_PATH_MATCH_DOES_NOT_VERIFY_SOURCE_BYTES',
    'NO_VERIFIED_768_TO_LATENT_TRANSFORM_FOR_COHORT'], matches,
  assignmentsProduced: false, trainingPerformed: false, productionAdmission: false, writesPerformed: false };
writeFileSync('.tmp/review/wave35-som-compatibility-v1.json', JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ status: report.status, cohort: report.cohort }));
