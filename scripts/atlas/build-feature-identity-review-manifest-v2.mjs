import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const outputDirectory = path.join(root, '.tmp/atlas');
const digest = value => `sha256:${createHash('sha256').update(value).digest('hex')}`;
// Opt-in, bounded source review. Never overwrite the existing broader identity census.
if (process.argv.length > 2) {
  const match = /^--math-review=([a-zA-Z0-9_-]{1,96}\.json)$/.exec(process.argv[2]);
  if (!match || process.argv.length !== 3) throw Error('EXPECTED_MATH_REVIEW_FILENAME');
  await reviewMathOwners(match[1]);
  process.exit(0);
}

async function reviewMathOwners(filename) {
  const { readWorkspaceVerifiedSourceSpanV1 } = await import('../../packages/parent-atlas/src/core/exact-promotion-workspace-source-reader.ts');
  const { resolveFeatureCandidateV1 } = await import('../../sveltekit-frontend/src/lib/server/atlas/feature-resolution-adapter-v1.ts');
  const { OBSERVATION_FEATURE_SOURCE_MAP_V1 } = await import('./lib/observation-feature-registry-census-v1.mjs');
  const { snapshotBindingFetcherV1, createSourceBindingResolverV1 } = await import('./lib/source-binding-resolver-v1.mjs');
  const options = { cwd: root, encoding: 'utf8', timeout: 30000, windowsHide: true };
  const head = () => execFileSync('git', ['rev-parse', 'HEAD'], options).trim();
  const gitHead = head();
  const proof = JSON.parse(execFileSync('py', ['-3.13', 'scripts/atlas/build-wave16-rdf-spectral-proof-v1.py', '--math-owners'], options));
  const refs = [...new Set(proof.owners.map(r => r.sourceRef))];
  if (!refs.length || refs.length > 32 || proof.sparqlRows !== proof.owners.length ||
      refs.some(ref => !/^python\/[a-zA-Z0-9_/]+\.py$/.test(ref))) throw Error('MATH_OWNER_SCOPE_INVALID');
  const paths = refs.map(ref => "'" + ref + "'").join(',');
  const sql = `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
    SET LOCAL statement_timeout = '6000ms';
    SET LOCAL lock_timeout = '1000ms';
    SELECT json_build_object(
      'database', current_database(), 'version', current_setting('server_version'),
      'snapshot', pg_current_snapshot()::text, 'observedAt', transaction_timestamp(),
      'readOnly', current_setting('transaction_read_only'),
      'heads', (SELECT json_agg(h) FROM (SELECT workspace_id,base_snapshot_revision,workspace_head_revision
          FROM public.atlas_workspace_heads ORDER BY workspace_id LIMIT 16) h),
      'identityTables', json_build_object('concepts',to_regclass('public.atlas_feature_concepts'),
          'sources',to_regclass('public.atlas_feature_source_identities'),
          'crosswalk',to_regclass('public.atlas_feature_concept_crosswalk'),
          'labels',to_regclass('public.atlas_feature_labels')),
      'registryRows', (SELECT count(*) FROM public.feature_registry),
      'observations', (SELECT json_build_object('rows',count(*),'kmeans_cluster_id',count(kmeans_cluster_id),
          'som_row,som_col',count(*) FILTER (WHERE som_row IS NOT NULL AND som_col IS NOT NULL),
          'personalized_pagerank',count(personalized_pagerank)) FROM public.atlas_observation_feature_rows),
      'sourceMapRows', (SELECT count(*) FROM public.atlas_feature_map
          WHERE source_ref IN (${paths}) OR normalized_path IN (${paths})),
      'registry', (SELECT json_agg(f) FROM (SELECT feature_key,title,source_refs FROM public.feature_registry
          WHERE source_refs ?| ARRAY[${paths}] ORDER BY feature_key LIMIT 65) f),
      'bindings', (SELECT json_agg(r) FROM (SELECT canonical_source_ref,workspace_revision,source_revision,
          content_digest,byte_length,producer_revision,binding_checksum
          FROM public.atlas_workspace_source_bindings WHERE repo_id='deeds-web-app'
          AND canonical_source_ref IN (${paths}) ORDER BY canonical_source_ref,workspace_revision LIMIT 513) r)
    ); ROLLBACK;`;
  const data = JSON.parse(execFileSync('docker', ['exec', '-i', 'legal-ai-postgres', 'psql', '-XqAt',
    '-v', 'ON_ERROR_STOP=1', '-U', 'legal_admin', '-d', 'legal_ai_db'], { ...options, input: sql }));
  const { bindings: rawBindings, registry: rawRegistry, ...database } = data;
  const bindings = rawBindings ?? [], registry = rawRegistry ?? [];
  if (database.readOnly !== 'on' || bindings.length > 512 || registry.length > 64) throw Error('MATH_REVIEW_SCOPE_INVALID');
  const resolve = createSourceBindingResolverV1(snapshotBindingFetcherV1(bindings));
  const reviews = [];
  for (const owner of proof.owners) {
    const { sourceRef, sourceRevision, producerField } = owner;
    const readback = await readWorkspaceVerifiedSourceSpanV1(root, { source_ref: sourceRef,
      span_start: owner.byteStart, span_end: owner.byteEnd, expected_source_revision: sourceRevision,
      expected_span_sha256: owner.spanSha256 });
    if (readback.status !== 'SOURCE_BYTES_VERIFIED_NOT_AUTHORIZED') throw Error(readback.reason);
    const matchingBindings = [];
    const scoped = bindings.filter(b => b.canonical_source_ref === sourceRef);
    for (const row of scoped) {
      const binding = resolve({ sourceRef, workspaceRevision: row.workspace_revision });
      if (binding && binding.sourceRevision === sourceRevision && binding.byteLength === readback.sourceByteLength)
        matchingBindings.push(binding);
    }
    const hint = producerField && OBSERVATION_FEATURE_SOURCE_MAP_V1.find(f => !f.dynamic && f.producerField === producerField);
    if (producerField && !hint) throw Error('UNKNOWN_OBSERVATION_FIELD');
    const sourceRows = registry.filter(r => Array.isArray(r.source_refs) && r.source_refs.includes(sourceRef));
    const candidates = sourceRows.filter(r => hint && r.feature_key === hint.prefix).map(r => ({
      featureId: r.feature_key, featureLabel: r.title, sourceRef, sourceRevision: null, method: 'review_candidate',
    }));
    const resolution = resolveFeatureCandidateV1({ sourceRef, registryStatus: 'PRESENT', candidates });
    reviews.push({ ...owner, readback: readback.status, sourceBindingRows: scoped.length, matchingBindings,
      sourceRegistryKeys: sourceRows.map(r => r.feature_key), observationKeyHint: hint?.prefix ?? null,
      populatedProducerRows: hint ? database.observations[producerField] : null,
      resolution, canonicalFeatureId: null, workspaceAdmitted: false, mappingDecision: 'NOT_MAPPED' });
  }
  if (head() !== gitHead) throw Error('MATH_REVIEW_HEAD_CHANGED');
  const report = { schema: 'atlas.identity-review-math-evidence.v1', scope: 'MATH_HELPER_SOURCE_REVIEW',
    gitHead, database, queryChecksum: digest(sql), versions: proof.versions, sparqlRows: proof.sparqlRows,
    sources: refs.length, reviews, manifestChecksum: digest(JSON.stringify(reviews)),
    canonicalAuthority: false, canonicalIdsMinted: 0, productionWritesPerformed: 0, trainingEligible: false };
  const scratch = path.join(root, '.tmp/review');
  if (fs.realpathSync(scratch) !== path.join(fs.realpathSync(root), '.tmp/review')) throw Error('REVIEW_ROOT_INVALID');
  const output = path.join(scratch, filename);
  fs.writeFileSync(output, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify({ output, checksum: digest(fs.readFileSync(output)), sources: refs.length,
    declarations: reviews.length, matchingSources: new Set(reviews.filter(r => r.matchingBindings.length).map(r => r.sourceRef)).size,
    proposed: reviews.filter(r => r.resolution.state === 'PROPOSED').length }));
}
const query = `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '30s';
SELECT json_build_object(
  'snapshot', pg_current_snapshot()::text,
  'observedAt', transaction_timestamp(),
  'mappingRows', (SELECT coalesce(json_agg(row_to_json(m) ORDER BY feature_id, normalized_path), '[]'::json)
    FROM (SELECT feature_id, normalized_path, source_ref FROM atlas_feature_map) m),
  'productCandidates', (SELECT coalesce(json_agg(row_to_json(f) ORDER BY feature_id), '[]'::json)
    FROM (SELECT feature_id, feature_key, feature_label, domain, status, feature_revision,
      producer_revision, source_revision FROM atlas_fi_features) f)
);
ROLLBACK;`;
const captured = execFileSync('docker', ['exec', '-i', 'legal-ai-postgres', 'psql', '-XqAt',
  '-v', 'ON_ERROR_STOP=1', '-U', 'legal_admin', '-d', 'legal_ai_db'], {
  input: query, encoding: 'utf8', timeout: 45_000, maxBuffer: 16 * 1024 * 1024, windowsHide: true,
});
const census = JSON.parse(captured.trim());
const groups = new Map();
for (const row of census.mappingRows) {
  if (!row.feature_id) continue;
  if (!groups.has(row.feature_id)) groups.set(row.feature_id, []);
  groups.get(row.feature_id).push(row);
}
const records = [];
for (const [localFeatureId, occurrences] of groups) {
  const sourceRefs = [...new Set(occurrences.map(row => row.source_ref).filter(Boolean))].sort();
  if (sourceRefs.length < 2) continue;
  records.push({
    recordKind: 'MULTI_SOURCE_LOCAL_ID', localFeatureId, sourceNamespace: null,
    sourceRefCount: sourceRefs.length, sourceRefs, occurrences,
    reviewPriority: localFeatureId.includes('.') ? 'HIGH' : 'NORMAL',
    equivalenceStatus: 'UNKNOWN', canonicalFeatureId: null, mappingDecision: 'NOT_MAPPED',
    missingEvidence: ['REVIEWED_NAMESPACE', 'SOURCE_WORKSPACE_REVISION_BINDINGS', 'REVIEWED_EQUIVALENCE'],
  });
}
records.sort((left, right) => left.reviewPriority === right.reviewPriority
  ? left.localFeatureId.localeCompare(right.localFeatureId, 'en')
  : left.reviewPriority === 'HIGH' ? -1 : 1);
for (const candidate of census.productCandidates) {
  records.push({ recordKind: 'PRODUCT_FEATURE_CANDIDATE', candidate,
    equivalenceStatus: 'UNKNOWN', canonicalFeatureId: null, mappingDecision: 'NOT_MAPPED' });
}
const manifest = records.map(record => JSON.stringify(record)).join('\n') + '\n';
const summary = {
  schema: 'atlas.identity-review-manifest.v2', observedAt: census.observedAt, databaseSnapshot: census.snapshot,
  query, queryChecksum: digest(query), inputChecksum: digest(JSON.stringify(census)),
  mappingRows: census.mappingRows.length,
  multiSourceIdsCovered: records.filter(record => record.recordKind === 'MULTI_SOURCE_LOCAL_ID').length,
  dottedIdsPrioritized: records.filter(record => record.reviewPriority === 'HIGH').length,
  productCandidatesCovered: census.productCandidates.length,
  sourceReferencesCompleteWithinSnapshot: true,
  manifestChecksum: digest(manifest), autoMappedCount: 0, canonicalIdsMinted: 0,
  canonicalAuthority: false, productionWritesPerformed: 0,
};
fs.mkdirSync(outputDirectory, { recursive: true });
fs.writeFileSync(path.join(outputDirectory, 'identity-review-census-input-v2.json'), JSON.stringify(census) + '\n');
fs.writeFileSync(path.join(outputDirectory, 'identity-review-manifest-v2.jsonl'), manifest);
fs.writeFileSync(path.join(outputDirectory, 'identity-review-manifest-summary-v2.json'), JSON.stringify(summary, null, 2) + '\n');
console.log(JSON.stringify({ ...summary, query: undefined }));
