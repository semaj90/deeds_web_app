import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createNaryFactProposalV1 } from './nary-fact-proposal-v1.js';
import { naryProposalToBridgeFactV1 } from './nary-fact-bridge-adapter-v1.js';

const golden = JSON.parse(
  readFileSync(resolve(process.cwd(), '../python/tests/fixtures/nary_fact_proposal_golden_v1.json'), 'utf8'),
);

describe('naryProposalToBridgeFactV1', () => {
  it('reproduces the golden checksum shared with the Python bridge', () => {
    expect(createNaryFactProposalV1(golden.input).proposalChecksum).toBe(golden.proposal.proposalChecksum);
  });
  it('maps an ADMITTED proposal to the snake_case bridge fact', () => {
    const fact = naryProposalToBridgeFactV1(golden.proposal);
    expect(fact.fact_id).toBe(`nary:${golden.proposal.proposalChecksum}`);
    expect(fact.participant_ids).toEqual(golden.proposal.participants.map((p: any) => p.canonicalId));
    expect(fact.participant_roles.length).toBe(fact.participant_ids.length);
  });
  it('rejects a tampered proposal', () => {
    expect(() => naryProposalToBridgeFactV1({ ...golden.proposal, predicate: 'OTHER' })).toThrow('NARY_BRIDGE_CHECKSUM_MISMATCH');
  });
  it('rejects a non-ADMITTED proposal', () => {
    const p = createNaryFactProposalV1({ ...golden.input, admission: 'PROPOSED' });
    expect(() => naryProposalToBridgeFactV1(p)).toThrow('NARY_BRIDGE_NOT_ADMITTED:PROPOSED');
  });
});
