import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const sha = b => createHash('sha256').update(b).digest('hex');
const root = '.tmp/review/';
const receipt = JSON.parse(readFileSync(root + 'wave35-task-feature-canary-v1.json', 'utf8'));
const membership = JSON.parse(readFileSync(root + 'wave35-frozen-packet-membership-v1.json', 'utf8'));
const dense = JSON.parse(readFileSync(root + 'wave35-task-eg2-mrl-diagnostic-v2.json', 'utf8'));
const cohort = JSON.parse(readFileSync(root + 'lineage-query-replay-v10.json', 'utf8').replace(/^\uFEFF/, ''));
const arrow = readFileSync(root + 'wave35-task-feature-canary-v1.arrow');
if (sha(arrow) !== receipt.arrowSha256 || dense.results[0].querySha256 !== receipt.querySha256 ||
    dense.results[0].workerVectorSha256 !== receipt.queryVectorSha256 ||
    cohort.ordinalChecksum !== receipt.ordinalChecksum) throw Error('FEATURE_RECEIPT_MISMATCH');
if (membership.results.length !== 64 || membership.results.some((r, i) =>
  r.canonicalId !== cohort.corpusManifest[i]?.canonicalId || r.status !== 'EXACT_MEMBERSHIP_CANDIDATE'))
  throw Error('PACKET_MEMBERSHIP_MISMATCH');
// Existing primary key is (packet_key, feature_revision). A query-scoped revision
// prevents overwriting static observations or another query's observations.
const identity = { abi: receipt.featureSchemaSha256, query: receipt.querySha256,
  queryVector: receipt.queryVectorSha256, queryModel: receipt.queryModelRevision,
  documentModel: receipt.documentModelRevision, ordinal: receipt.ordinalChecksum,
  arrow: receipt.arrowSha256, producer: 'atlas.wave35.task-feature-canary.v1' };
const featureRevision = 'sha256:' + sha(JSON.stringify(identity));
const catalogBytes = readFileSync(root + 'wave35-schema-gaps-v4.json');
const catalog = JSON.parse(catalogBytes);
if (catalog.mode !== 'READ_ONLY' || catalog.writesPerformed !== false ||
    !catalog.migration.catalogColumnsPresent || !catalog.migration.catalogConstraintPresent ||
    catalog.missingColumns.length || catalog.queryFeatureOwner !== 'atlas_observation_feature_rows')
  throw Error('QUERY_FEATURE_CATALOG_UNVERIFIED');
const report = { schema: 'atlas.wave35.query-feature-persistence-plan.v1',
  status: 'BLOCKED_STATIC_PROJECTION_MODEL_COMPATIBILITY_AND_AUTHORIZATION', target: 'public.atlas_observation_feature_rows',
  existingPrimaryKey: ['packet_key','feature_revision'], featureRevision, identity,
  candidateCount: cohort.corpusManifest.length, packetBindingsVerified: membership.results.length,
  staticProjectionBindings: membership.staticBindingCandidates,
  membershipReceiptSha256: sha(readFileSync(root + 'wave35-frozen-packet-membership-v1.json')),
  queryDocumentModelRevisionEqual: receipt.queryModelRevision === receipt.documentModelRevision,
  staticWriter: 'sveltekit-frontend/src/lib/server/atlas/materializers/observation-feature-materializer.ts',
  requiredWriterChanges: ['resolve or build qualified static ORF projections from existing source receipts',
    'revalidate packet-to-chunk membership and source receipts at write time',
    'qualify query/document model compatibility with an independently reviewed receipt',
    'use query-scoped feature_revision and compare existing input_digest on conflict',
    'write query, vector, ABI, ordinal, mask, values and provenance atomically',
    'read back exact values and reject mismatches; keep static rows unchanged'],
  catalogReceiptSha256: sha(catalogBytes), catalogColumnsPresent: true, catalogConstraintPresent: true,
  migration: 'CATALOG_PRESENT_NO_ADDITIONAL_DDL', migrationExecutionProven: false,
  writesPerformed: false, canonicalAuthority: false, productionAdmission: false };
writeFileSync(root + 'wave35-query-feature-persistence-plan-v1.json', JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ status: report.status, featureRevision, candidates: report.candidateCount }));
