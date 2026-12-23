import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { proposeEg2RegistryRepresentationRevisionV1 } from './lib/eg2-turbo8-projection-input-contract-v1.mjs';

const sha = bytes => 'sha256:' + createHash('sha256').update(bytes).digest('hex');
const input = readFileSync('.tmp/review/wave35-rebind-eg2-input-v1.json');
const audit = JSON.parse(readFileSync('.tmp/review/wave35-rebind-representation-v1.json', 'utf8'));
const members = JSON.parse(input).results.flatMap(r => r.members);
if (audit.inputSha256 !== sha(input) || members.length !== 33 ||
    new Set(members.map(m => m.chunkRowId)).size !== members.length ||
    audit.proposedRevision !== proposeEg2RegistryRepresentationRevisionV1(audit.registry) ||
    audit.packetRevisionBindingVerified !== false || audit.writesPerformed !== false ||
    audit.productionAdmission !== false) throw Error('REPRESENTATION_RECEIPT_INVALID');
const expected = members.map(m => ({ chunkRowId: m.chunkRowId,
  matches: m.representationId === audit.registry.representation_id &&
    m.modelRevision === audit.registry.upstream_revision && m.inputMatches === true &&
    m.vectorValid === true && m.inputTruncated === false && m.sourceRevisionMatches === true }));
if (JSON.stringify(expected) !== JSON.stringify(audit.checks) ||
    audit.matchingMembers !== expected.filter(m => m.matches).length) throw Error('MEMBER_CHECK_MISMATCH');
console.log(JSON.stringify({ schema: 'atlas.wave35.rebind-representation-readback.v1',
  members: members.length, matching: audit.matchingMembers, proposedRevision: audit.proposedRevision,
  packetRevisionBindingVerified: false, productionAdmission: false }));
