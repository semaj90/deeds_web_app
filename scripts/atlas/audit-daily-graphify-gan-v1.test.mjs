import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildDailyGraphifyGanAudit } from './audit-daily-graphify-gan-v1.mjs';

function makeTempRepo() {
	const dir = mkdtempSync(path.join(tmpdir(), 'daily-graphify-gan-'));
	mkdirSync(path.join(dir, 'docs/reports'), { recursive: true });
	mkdirSync(path.join(dir, 'scripts/atlas'), { recursive: true });
	return dir;
}

test('passes advisory checks when admission, checksums, revisions, and stage scripts align', async () => {
	const dir = makeTempRepo();
	try {
		writeFileSync(path.join(dir, 'scripts/atlas/stage1-ok.mjs'), 'export {};\n');
		writeFileSync(
			path.join(dir, 'scripts/atlas/daily-graphify-config.json'),
			JSON.stringify({ stages: [{ stageId: '1', script: 'scripts/atlas/stage1-ok.mjs' }] }),
		);
		writeFileSync(
			path.join(dir, 'docs/reports/workspace-revision-tournament-admission-v1.json'),
			JSON.stringify({ status: 'WORKSPACE_REVISION_TOURNAMENT_ADMITTED', workspaceRevision: 'sha256:aaa' }),
		);
		writeFileSync(
			path.join(dir, 'docs/reports/graphify-daily-workflow-receipt.json'),
			JSON.stringify({ workspaceRevision: 'sha256:aaa', outputChecksum: 'sha256:bbb', canonicalAuthority: false }),
		);
		writeFileSync(
			path.join(dir, 'docs/reports/daily-graphify-progress-v1.json'),
			JSON.stringify({ workspaceRevision: 'sha256:aaa', receiptChecksum: 'sha256:ccc', authoritative: false }),
		);

		const res = await buildDailyGraphifyGanAudit({ repoRoot: dir, checkPostgres: false });
		assert.equal(res.status, 'PASS_ADVISORY');
		assert.equal(res.violations.length, 0);
		assert.equal(res.canonicalAuthority, false);
		assert.equal(res.writesPerformed, false);
		assert.equal(res.receipts.find((r) => r.key === 'workflowReceipt')?.fileSha256?.startsWith('sha256:'), true);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test('flags missing checksum, revision mismatch, and missing config stage script', async () => {
	const dir = makeTempRepo();
	try {
		writeFileSync(
			path.join(dir, 'scripts/atlas/daily-graphify-config.json'),
			JSON.stringify({ stages: [{ stageId: '6', script: 'scripts/atlas/stage6-missing.mjs' }] }),
		);
		writeFileSync(
			path.join(dir, 'docs/reports/workspace-revision-tournament-admission-v1.json'),
			JSON.stringify({ status: 'WORKSPACE_REVISION_TOURNAMENT_ADMITTED', workspaceRevision: 'sha256:aaa' }),
		);
		writeFileSync(
			path.join(dir, 'docs/reports/graphify-daily-workflow-receipt.json'),
			JSON.stringify({ workspaceRevision: 'sha256:zzz' }),
		);

		const res = await buildDailyGraphifyGanAudit({ repoRoot: dir, checkPostgres: false });
		assert.equal(res.status, 'GAPS_DETECTED');
		const codes = new Set(res.violations.map((v) => v.code));
		assert.equal(codes.has('RECEIPT_MISSING_CHECKSUM'), true);
		assert.equal(codes.has('RECEIPT_REVISION_MISMATCH'), true);
		assert.equal(codes.has('CONFIG_STAGE_SCRIPT_MISSING'), true);
		assert.equal(res.writesPerformed, false);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
