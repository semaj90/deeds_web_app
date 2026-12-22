import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const artifact = path => ({ path, sha256: sha(readFileSync(path)) });
const cas = JSON.parse(readFileSync('.tmp/review/wave35-lineage-cas-v5.json', 'utf8').replace(/^\uFEFF/, ''));
const report = {
  schema: 'atlas.wave35.operator-approval-requests.v1',
  status: 'REQUESTS_ONLY', authorized: false, writesPerformed: false,
  requests: [
    { operation: 'QUERY_FEATURE_SCHEMA_MIGRATION', status: 'REVIEW_REQUIRED',
      owner: 'public.atlas_observation_feature_rows',
      up: artifact('.tmp/review/wave35-feature-observations-proposed-up.sql'),
      down: artifact('.tmp/review/wave35-feature-observations-proposed-down.sql'),
      preconditions: ['Recheck live schema and migration journal', 'Review query-scoped feature revision and producer contract',
        'Approve backup and rollback preservation of any new observations'],
      rollback: 'Review exported observations before running the separate down proposal' },
    { operation: 'LINEAGE_CAS', status: cas.proposals.length === 8 ? 'REVIEW_REQUIRED' : 'BLOCKED',
      artifact: artifact('.tmp/review/wave35-lineage-cas-v5.json'),
      proposedRows: cas.proposals.length, requiredRows: 8,
      preconditions: ['Verify exact source bytes and canonical producer checksum', 'Review expected old and new identity sets',
        'Obtain separate authorization for scoped transaction and independent readback'],
      rollback: 'Prepare identity-set-specific rollback with canonical producer and trigger review before authorization' },
    { operation: 'CANONICAL_FEATURE_OR_PROJECTION_WRITES', status: 'BLOCKED',
      preconditions: ['Qualify query, source, workspace, representation, ordinal and producer receipts',
        'Review scoped payload and rollback before separate approval'] },
    { operation: 'REVIEWED_CORPUS_AND_TRAINING', status: 'BLOCKED',
      preconditions: ['Obtain independently reviewed labels and leakage-free held-out evaluation',
        'Approve training separately from corpus preparation'] },
  ],
  canonicalAuthority: false, productionAdmission: false, trainingEligible: false,
};
console.log(JSON.stringify(report, null, 2));
