import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import {
  buildUnknownResolutionSetV1, unknownIdFromNaturalKeyV1, verifyUnknownResolutionSetV1,
  UNKNOWN_REASON_RESOLVER_TABLE_V1
} from '../../sveltekit-frontend/src/lib/server/atlas/contracts/unknown-resolution-v1.js';

const [input, expected, output] = process.argv.slice(2);
if (!/^\.tmp\/review\/[\w.-]+\.json$/.test(output ?? '')) throw Error('SCRATCH_OUTPUT_REQUIRED');
const sha = (b: Uint8Array) => 'sha256:' + createHash('sha256').update(b).digest('hex');
const bytes = readFileSync(input);
if (sha(bytes) !== expected) throw Error('INPUT_PIN_MISMATCH');
const evidence = JSON.parse(bytes.toString('utf8'));
if (evidence.schema !== 'atlas.wave18-receiver-context.v1' || evidence.canonicalAuthority !== false)
  throw Error('EVIDENCE_SCHEMA_MISMATCH');
const reasonCode = 'ONTOLOGY_RESOLUTION_UNAVAILABLE' as const;
const route = UNKNOWN_REASON_RESOLVER_TABLE_V1[reasonCode];
const rows = (evidence.results as Array<any>).filter(r =>
  r.status === 'COMPILER_OBSERVED_PROPOSAL' && r.sourceRevision && r.spanSha256 && r.declarationFileSha256
).map(r => {
  const key = ['ONTOLOGY_RESOLUTION_GAP', expected, r.sourceRef, String(r.startByte), r.spanSha256, r.docSymbol];
  return { schema: 'atlas.unknown-resolution.v1' as const, unknownId: unknownIdFromNaturalKeyV1(key),
    subjectKind: 'ONTOLOGY_RESOLUTION_GAP' as const, subjectId: r.sourceRef + '#' + r.startByte,
    snapshotRevision: expected, unknownKind: 'UNREVIEWED_API_ONTOLOGY_MAPPING',
    featureName: null, reasonCode, ...route, status: 'OPEN' as const,
    evidenceRefs: [r.sourceRevision, r.spanSha256, r.declarationFileSha256],
    resolutionRevision: null, canonicalAuthority: false as const };
});
if (!rows.length) throw Error('NO_QUALIFIED_COMPILER_OBSERVATIONS');
const set = buildUnknownResolutionSetV1({
  subjectKind: 'ONTOLOGY_RESOLUTION_GAP', snapshotRevision: expected,
  ordinalMapChecksum: null, coordinateArtifactChecksum: null, rows,
  inputChecksums: { receiverEvidence: expected }, producerRevision: 'atlas.wave18-unknown-proposals.v1'
});
verifyUnknownResolutionSetV1(set);
writeFileSync(output, JSON.stringify(set, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ output, rows: set.rowCount, checksum: set.setChecksum, writesPerformed: false }));
