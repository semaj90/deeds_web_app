import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  CANONICAL_PROJECTION_PREDICATES_V1,
  PROJECTION_GATE_PREDICATES_V1,
  PROMOTION_GATE_PREDICATES_V1,
  evaluateProjectionGatesV1,
  summarizeCanonicalProjectionAuditPredicatesV1,
  summarizeCanonicalProjectionAdmissionV1,
} from './canonical-projection-admission-summary-v1.mjs';

const currentAudit = JSON.parse(readFileSync(new URL('../../docs/reports/atlas-canonical-projection-fabric-audit-2026-10-16.json', import.meta.url), 'utf8'));
const auditSource = readFileSync(new URL('./audit-canonical-projection-fabric.mjs', import.meta.url), 'utf8');

test('serialized admission predicate summary reports pass and below-pass counts accurately', () => {
  const predicates = Object.fromEntries(CANONICAL_PROJECTION_PREDICATES_V1.map((gateId) => [gateId, { verdict: 'PASS' }]));
  predicates.SYMBOLS_RESOLVED = { verdict: 'PARTIAL_PROVEN' };
  predicates.SEMANTIC_OWNER_PROVEN = { verdict: 'PARTIAL_PROVEN' };
  predicates.LATENT_FAMILY_PROVEN = { verdict: 'PARTIAL_PROVEN' };
  predicates.PROJECTIONS_CHECKSUM_ALIGNED = { verdict: 'NOT_PROVEN' };
  predicates.BITFROST_KEYS_DERIVABLE = { verdict: 'NOT_PROVEN' };
  predicates.ACE_EVIDENCE_GROUNDED = { verdict: 'NOT_PROVEN' };
  const summary = summarizeCanonicalProjectionAuditPredicatesV1(predicates);
  assert.equal(summary.totalPredicateCount, 11);
  assert.equal(summary.passCount, 5);
  assert.equal(summary.belowPassCount, 6);
  assert.equal(summary.verdict, 'NOT_SAFE_TO_PROJECT');
  assert.match(summary.reason, /^6\/11 predicates below PASS:/);
  assert.match(auditSource, /summarizeCanonicalProjectionAuditPredicatesV1\(report\.predicates\)/);
});

test('current Graphify audit remains blocked by each non-PASS admission predicate', () => {
  const summary = summarizeCanonicalProjectionAdmissionV1(currentAudit);
  assert.equal(Object.keys(currentAudit.predicates).length, 11);
  assert.equal(Object.values(currentAudit.predicates).filter(({ verdict }) => verdict === 'PASS').length, 4);
  assert.equal(summary.admitted, false);
  assert.equal(summary.verdict, 'NOT_SAFE_TO_PROJECT');
  assert.deepEqual(summary.blockingPredicates.map(({ gateId }) => gateId), [
    'SYMBOLS_RESOLVED',
    'SEMANTIC_OWNER_PROVEN',
    'LATENT_FAMILY_PROVEN',
    'ORDINAL_MAP_SEALED',
    'PROJECTIONS_CHECKSUM_ALIGNED',
    'BITFROST_KEYS_DERIVABLE',
    'ACE_EVIDENCE_GROUNDED',
  ]);
});

test('fabric audit guards database reads and rolls back while keeping report output repo-local', () => {
  assert.match(auditSource, /function guardReadOnly\(sql\)/);
  assert.match(auditSource, /guardReadOnly\(sql\);[\s\S]*return client\.query\(sql, params\);/);
  assert.match(auditSource, /BEGIN TRANSACTION READ ONLY/);
  assert.match(auditSource, /await client\.query\('ROLLBACK'\)/);
  assert.match(auditSource, /ATLAS_AUDIT_REPORT_DIR_MUST_BE_WITHIN_REPOSITORY/);
  assert.match(auditSource, /summarizeCanonicalProjectionAuditPredicatesV1\(report\.predicates\)/);
});

test('missing required predicates block admission even if the overall verdict says safe', () => {
  const predicates = Object.fromEntries(
    CANONICAL_PROJECTION_PREDICATES_V1.slice(1).map((gateId) => [gateId, { verdict: 'PASS' }]),
  );
  const summary = summarizeCanonicalProjectionAdmissionV1({ overall_verdict: 'SAFE_TO_PROJECT', predicates });
  assert.equal(summary.admitted, false);
  assert.ok(summary.blockingPredicates.some(({ gateId, status }) => gateId === 'IDENTITY_ALIGNED' && status === 'MISSING'));
});

test('any non-PASS predicate blocks admission even if the overall verdict says safe', () => {
  const predicates = Object.fromEntries(CANONICAL_PROJECTION_PREDICATES_V1.map((gateId) => [gateId, { verdict: 'PASS' }]));
  predicates.ORDINAL_MAP_SEALED = { verdict: 'NOT_PROVEN', note: 'snapshot mismatch' };
  const summary = summarizeCanonicalProjectionAdmissionV1({ overall_verdict: 'SAFE_TO_PROJECT', predicates });
  assert.equal(summary.admitted, false);
  assert.deepEqual(summary.blockingPredicates.map(({ gateId }) => gateId), ['ORDINAL_MAP_SEALED']);
});

test('all required predicates and the overall verdict must pass for admission', () => {
  const predicates = Object.fromEntries(CANONICAL_PROJECTION_PREDICATES_V1.map((gateId) => [gateId, { verdict: 'PASS' }]));
  assert.equal(summarizeCanonicalProjectionAdmissionV1({ overall_verdict: 'SAFE_TO_PROJECT', predicates }).admitted, true);
  assert.equal(summarizeCanonicalProjectionAdmissionV1({ overall_verdict: 'NOT_SAFE_TO_PROJECT', predicates }).admitted, false);
});

test('missing or malformed predicate collections fail closed', () => {
  for (const report of [{}, { overall_verdict: 'SAFE_TO_PROJECT', predicates: [] }]) {
    const summary = summarizeCanonicalProjectionAdmissionV1(report);
    assert.equal(summary.admitted, false);
    assert.ok(summary.blockingPredicates.length > 0);
  }
});

const EG2 = 'semantic_768_eg2_trt_rtx_v1';
const passing = (overrides = {}) => ({
  ...Object.fromEntries(CANONICAL_PROJECTION_PREDICATES_V1.map((gateId) => [gateId, { verdict: 'PASS' }])),
  SEMANTIC_OWNER_PROVEN: { verdict: 'PARTIAL_PROVEN', by_representation: { [EG2]: { verdict: 'PASS' }, semantic_768: { verdict: 'PARTIAL_PROVEN' } } },
  ...overrides,
});
const eg2 = { representationId: EG2, lanes: [EG2] };

test('the two gates cover every check exactly once', () => {
  assert.deepEqual([...PROJECTION_GATE_PREDICATES_V1, ...PROMOTION_GATE_PREDICATES_V1].sort(), [...CANONICAL_PROJECTION_PREDICATES_V1].sort());
});

test('promotion checks block promotion but not unpromoted projection', () => {
  for (const gateId of PROMOTION_GATE_PREDICATES_V1) {
    const result = evaluateProjectionGatesV1(passing({ [gateId]: { verdict: 'NOT_PROVEN' } }), eg2);
    assert.equal(result.mayProjectUnpromoted, true);
    assert.equal(result.mayPromote, false);
  }
  assert.equal(evaluateProjectionGatesV1(passing(), eg2).mayPromote, true);
});

test('a failed or missing projection check closes both gates', () => {
  for (const gateId of PROJECTION_GATE_PREDICATES_V1.filter((id) => id !== 'LATENT_FAMILY_PROVEN')) {
    for (const value of [undefined, {}, { verdict: 'PARTIAL_PROVEN' }]) {
      const result = evaluateProjectionGatesV1(passing({ [gateId]: value }), eg2);
      assert.equal(result.mayProjectUnpromoted, false, gateId);
      assert.equal(result.mayPromote, false, gateId);
    }
  }
  assert.equal(evaluateProjectionGatesV1(null, eg2).mayProjectUnpromoted, false);
});

test('latents are required when projected or when lanes are not declared', () => {
  const predicates = passing({ LATENT_FAMILY_PROVEN: { verdict: 'PARTIAL_PROVEN' } });
  assert.equal(evaluateProjectionGatesV1(predicates, eg2).mayProjectUnpromoted, true);
  for (const lanes of [undefined, [], [EG2, 'latent_256']]) {
    assert.equal(evaluateProjectionGatesV1(predicates, { representationId: EG2, lanes }).mayProjectUnpromoted, false);
  }
});

test('one representation never borrows proof from another', () => {
  for (const representationId of [null, 'semantic_768', 'unknown', 'toString']) {
    assert.equal(evaluateProjectionGatesV1(passing(), { representationId, lanes: [EG2] }).mayProjectUnpromoted, false);
  }
});

test('live-write admission still requires all 11 checks', () => {
  const predicates = passing({ ACE_EVIDENCE_GROUNDED: { verdict: 'NOT_PROVEN' } });
  assert.equal(evaluateProjectionGatesV1(predicates, eg2).mayProjectUnpromoted, true);
  assert.equal(summarizeCanonicalProjectionAuditPredicatesV1(predicates).verdict, 'NOT_SAFE_TO_PROJECT');
  assert.equal(summarizeCanonicalProjectionAdmissionV1({ overall_verdict: 'SAFE_TO_PROJECT', predicates }).admitted, false);
});

test('a declared representation is admitted for live writes on its own proof only', () => {
	const eg2 = 'semantic_768_eg2_trt_rtx_v1';
	const perRepresentation = { verdict: 'NOT_PROVEN', by_representation: { [eg2]: { verdict: 'PASS' }, semantic_768: { verdict: 'NOT_PROVEN' } } };
	const predicates = {
		...Object.fromEntries(CANONICAL_PROJECTION_PREDICATES_V1.map((gateId) => [gateId, { verdict: 'PASS' }])),
		SEMANTIC_OWNER_PROVEN: perRepresentation, PROJECTIONS_CHECKSUM_ALIGNED: perRepresentation,
		BITFROST_KEYS_DERIVABLE: perRepresentation, ACE_EVIDENCE_GROUNDED: perRepresentation,
	};
	const report = { overall_verdict: 'NOT_SAFE_TO_PROJECT', predicates };
	const admit = (representationId, lanes = [representationId], source = report) => summarizeCanonicalProjectionAdmissionV1(source, { representationId, lanes });
	assert.equal(admit(eg2).admitted, true);
	assert.equal(admit('semantic_768').admitted, false);
	assert.equal(admit('unknown_representation').admitted, false);
	assert.equal(summarizeCanonicalProjectionAdmissionV1(report).admitted, false, 'undeclared callers still need every check');
	for (const gateId of CANONICAL_PROJECTION_PREDICATES_V1) {
		if (gateId === 'LATENT_FAMILY_PROVEN') continue;
		const { [gateId]: _removed, ...rest } = predicates;
		const result = admit(eg2, [eg2], { ...report, predicates: rest });
		assert.equal(result.admitted, false, gateId);
		assert.deepEqual(result.blockingPredicates.map((entry) => entry.gateId), [gateId]);
	}
	const noLatent = { ...report, predicates: { ...predicates, LATENT_FAMILY_PROVEN: { verdict: 'NOT_PROVEN' } } };
	assert.equal(admit(eg2, [eg2], noLatent).admitted, true);
	assert.equal(admit(eg2, [eg2, 'latent_256'], noLatent).admitted, false);
	assert.equal(admit(eg2, null, noLatent).admitted, false);
});

test('EG1 and EG2 are judged separately, but a shared failure blocks both', () => {
	const EG1 = 'semantic_768';
	const EG2 = 'semantic_768_eg2_trt_rtx_v1';
	const PER_REPRESENTATION = ['SEMANTIC_OWNER_PROVEN', 'PROJECTIONS_CHECKSUM_ALIGNED', 'BITFROST_KEYS_DERIVABLE', 'ACE_EVIDENCE_GROUNDED'];
	const build = (passing, sharedFailure = null) => ({
		overall_verdict: 'NOT_SAFE_TO_PROJECT',
		predicates: Object.fromEntries(CANONICAL_PROJECTION_PREDICATES_V1.map((gateId) => {
			if (gateId === sharedFailure) return [gateId, { verdict: 'NOT_PROVEN' }];
			if (!PER_REPRESENTATION.includes(gateId)) return [gateId, { verdict: 'PASS' }];
			return [gateId, { verdict: 'NOT_PROVEN', by_representation: Object.fromEntries([EG1, EG2].map((id) => [id, { verdict: passing.includes(id) ? 'PASS' : 'NOT_PROVEN' }])) }];
		})),
	});
	const admitted = (report, representationId) => summarizeCanonicalProjectionAdmissionV1(report, { representationId, lanes: [representationId] }).admitted;

	assert.deepEqual([EG1, EG2].map((id) => admitted(build([EG2]), id)), [false, true], 'unqualified EG1 does not block EG2');
	assert.deepEqual([EG1, EG2].map((id) => admitted(build([EG1]), id)), [true, false], 'EG2 never borrows EG1 proof');
	assert.deepEqual([EG1, EG2].map((id) => admitted(build([EG1, EG2]), id)), [true, true]);

	const shared = CANONICAL_PROJECTION_PREDICATES_V1.filter((gateId) => !PER_REPRESENTATION.includes(gateId) && gateId !== 'LATENT_FAMILY_PROVEN');
	assert.equal(shared.length, 6);
	for (const gateId of shared) {
		for (const id of [EG1, EG2]) assert.equal(admitted(build([EG1, EG2], gateId), id), false, `${gateId} must block ${id}`);
	}
});
