import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { LEGAL_E2E_GOLDEN_JOURNEYS_V1 } from './legal-e2e-journeys-v1.ts';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');

test('LEGAL-E2E-01 defines 3 synthetic golden journeys over verified existing routes', () => {
	assert.equal(LEGAL_E2E_GOLDEN_JOURNEYS_V1.length, 3);
	const expectedStages = ['case', 'evidence_upload', 'analysis', 'cited_answer'];
	for (const journey of LEGAL_E2E_GOLDEN_JOURNEYS_V1) {
		assert.equal(journey.containsRealClientData, false);
		assert.ok(journey.syntheticCaseTitle.startsWith('[SYNTHETIC]'));
		assert.ok(journey.testNamespace.endsWith('_synthetic'));
		assert.deepEqual(
			journey.routes.map((r) => r.stage),
			expectedStages,
		);
		for (const route of journey.routes) {
			const full = path.join(REPO_ROOT, route.ownerFile);
			assert.equal(existsSync(full), true, `Missing route file: ${route.ownerFile}`);
		}
	}
});
