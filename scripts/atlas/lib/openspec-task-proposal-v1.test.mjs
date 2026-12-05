import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import path from 'node:path';
import {
	assignCosineCentroidsParallelV1,
	assertProposalOutputPathsV1,
	parseOpenSpecTaskFileV1,
	resolveCurrentAdmittedWorkspaceV1,
	resolveWorkboardTaskBindingV1,
	classifyUnboundChecklistRowV1,
} from './openspec-task-proposal-v1.mjs';

test('OpenSpec parser preserves UTF-8 byte spans and routes missing IDs to review', () => {
	const bytes = Buffer.from('# Header\r\n- [ ] [DOC-15] Café retrieval task\r\n- [ ] unkeyed task\n- [x] DONE-1 completed\n', 'utf8');
	const parsed = parseOpenSpecTaskFileV1({
		bytes,
		filePath: 'openspec/changes/example/tasks.md',
		changeId: 'example-change',
	});
	assert.equal(parsed.rows.length, 2);
	assert.equal(parsed.rows[0].explicitTaskId, 'example-change:DOC-15');
	assert.equal(parsed.rows[0].title, 'Café retrieval task');
	assert.equal(parsed.rows[0].utf8ByteStart, Buffer.byteLength('# Header\r\n', 'utf8'));
	assert.equal(parsed.rows[0].utf8ByteEnd, Buffer.byteLength('# Header\r\n- [ ] [DOC-15] Café retrieval task\r\n', 'utf8'));
	assert.match(parsed.rows[0].lineSha256, /^[a-f0-9]{64}$/);
	assert.match(parsed.rows[0].fileSha256, /^[a-f0-9]{64}$/);
	assert.equal(parsed.reviewQueue.length, 1);
	assert.equal(parsed.reviewQueue[0].reason, 'MISSING_EXPLICIT_TASK_ID');
	assert.equal(parsed.rows[1].explicitTaskId, null);
});

test('OpenSpec parser preserves in-progress and applied-not-promoted markers', () => {
	const bytes = Buffer.from('- [~] [DOC-2] active work\n- [!] [DOC-3] applied but not promoted\n', 'utf8');
	const parsed = parseOpenSpecTaskFileV1({ bytes, filePath: 'openspec/changes/example/tasks.md', changeId: 'example-change' });
	assert.deepEqual(parsed.rows.map((row) => [row.checkboxMarker, row.taskMarkerDisposition]), [
		['~', 'IN_PROGRESS'],
		['!', 'APPLIED_NOT_PROMOTED'],
	]);
	assert.equal(parsed.reviewQueue.length, 0);
});

test('an unbound applied-not-promoted marker is review-only, never an open-task identity', () => {
	assert.equal(classifyUnboundChecklistRowV1({ checkboxMarker: '!', matchingWorkboardRows: 0 }), 'TASK_APPLIED_NOT_PROMOTED_REQUIRES_REVIEW');
	assert.equal(classifyUnboundChecklistRowV1({ checkboxMarker: ' ', matchingWorkboardRows: 0 }), 'WORKBOARD_TASK_ROW_MISSING');
	assert.equal(classifyUnboundChecklistRowV1({ checkboxMarker: '!', matchingWorkboardRows: 2 }), 'WORKBOARD_TASK_ROW_AMBIGUOUS');
});

test('workboard join supplies its existing stable identity for unkeyed ledger rows', () => {
	const bytes = Buffer.from('- [ ] unkeyed task\n', 'utf8');
	const fileSha256 = createHash('sha256').update(bytes).digest('hex');
	const workboard = {
		schema: 'atlas.openspec.workboard.v1',
		sourceFileHashes: { 'openspec/changes/example/tasks.md': `sha256:${fileSha256}` },
		taskInventory: [{
			taskKey: 'example:1', stableKey: 'example#stable', logicalTaskKey: null,
			source: 'openspec/changes/example/tasks.md', line: 1, state: 'OPEN', blockHash: 'sha256:block',
			taskIdentity: { taskRevision: 'sha256:block', basis: 'MIGRATION_TITLE_HASH' },
		}],
	};
	assert.equal(resolveWorkboardTaskBindingV1({ workboard, sourcePath: 'openspec/changes/example/tasks.md', lineNumber: 1, fileSha256 }).status, 'BOUND_TO_CURRENT_WORKBOARD_ROW');
	assert.equal(resolveWorkboardTaskBindingV1({ workboard, sourcePath: 'openspec/changes/example/tasks.md', lineNumber: 2, fileSha256, checkboxMarker: '!' }).status, 'TASK_APPLIED_NOT_PROMOTED_REQUIRES_REVIEW');
	assert.equal(resolveWorkboardTaskBindingV1({ workboard, sourcePath: 'openspec/changes/example/tasks.md', lineNumber: 1, fileSha256: '0'.repeat(64) }).status, 'WORKBOARD_SOURCE_HASH_MISMATCH');
});

test('parallel cosine assignment preserves serial order and stable tie breaks', async () => {
	const vectors = [[1, 0], [0, 1], [0.9, 0.1], [0, 0.8]];
	const centroids = [[1, 0], [0, 1]];
	const serial = await assignCosineCentroidsParallelV1(vectors, centroids, 1);
	const parallel = await assignCosineCentroidsParallelV1(vectors, centroids, 3);
	assert.deepEqual(parallel, serial);
	assert.deepEqual(parallel, [0, 1, 0, 1]);
	assert.deepEqual(await assignCosineCentroidsParallelV1([[1, 0]], [[1, 0], [1, 0]], 2), [0]);
});

test('workspace admission is reported only for the exact current snapshot', () => {
	const admission = {
		status: 'WORKSPACE_REVISION_TOURNAMENT_ADMITTED',
		authority: true,
		workspaceRevision: 'sha256:workspace',
		snapshotRevision: 'sha256:snapshot-a',
	};
	assert.deepEqual(resolveCurrentAdmittedWorkspaceV1(admission, { snapshotRevision: 'sha256:snapshot-b' }), {
		workspaceRevision: null,
		status: 'BLOCKED_ADMISSION_SNAPSHOT_MISMATCH',
	});
	assert.deepEqual(resolveCurrentAdmittedWorkspaceV1(admission, { snapshotRevision: 'sha256:snapshot-a' }), {
		workspaceRevision: 'sha256:workspace',
		status: 'ADMITTED_SNAPSHOT_MATCH',
	});
});

test('proposal outputs must stay below local Atlas scratch', () => {
	const scratchRoot = path.resolve('.tmp/atlas');
	assert.doesNotThrow(() => assertProposalOutputPathsV1({ paths: [path.join(scratchRoot, 'run.json')], scratchRoot }));
	assert.throws(() => assertProposalOutputPathsV1({ paths: [path.resolve('docs/report.json')], scratchRoot }), /MUST_BE_BELOW_ATLAS_SCRATCH/);
});
