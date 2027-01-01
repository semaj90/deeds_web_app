import assert from 'node:assert/strict';
import test from 'node:test';
import { summarizeRf6PreconditionsV1 } from './rf6-preconditions-status-v1.mjs';

test('RF6 preconditions are ready only when every check passes', () => {
	assert.deepEqual(summarizeRf6PreconditionsV1({ http: true, grpc: true }), {
		status: 'RF6_SEMANTIC_VOTE_PRECONDITIONS_READY',
		failedChecks: [],
		ready: true,
	});
});

test('RF6 preconditions fail closed when any source check is false or missing', () => {
	assert.deepEqual(summarizeRf6PreconditionsV1({ http: false, grpc: true, identity: undefined }), {
		status: 'RF6_SEMANTIC_VOTE_PRECONDITIONS_INCOMPLETE',
		failedChecks: ['http', 'identity'],
		ready: false,
	});
});
