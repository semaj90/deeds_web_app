#!/usr/bin/env node
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { computeOpenSpecWorkspaceRevisionV1 } from './audit-openspec-evidence-fabric-v1.mjs';
import { blockHash, taskBlock } from './lib/wfu-metadata.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const args = process.argv.slice(2);
const option = (name, fallback) => {
	const index = args.indexOf(name);
	return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};
const inputPath = option('--input', '.tmp/review/openspec-pg18-catalog-evidence-wave35-final-plus-tests-20270101.json');
const outputPath = option('--output', '.tmp/review/crime-scene-task-owner-cst-wave35-20270101.json');
const sha256 = (bytes) => `sha256:${crypto.createHash('sha256').update(bytes).digest('hex')}`;

export const owners = [
	{ taskId: 'SCENE-02', sourcePaths: ['sveltekit-frontend/src/routes/api/cases/[id]/scene-reconstruction/jobs/+server.ts', 'sveltekit-frontend/src/lib/server/reconstruction/enqueue-scene-generation-job-v1.ts'], testPaths: ['sveltekit-frontend/src/routes/api/cases/[id]/scene-reconstruction/jobs/jobs.route.spec.ts', 'sveltekit-frontend/src/lib/server/reconstruction/enqueue-scene-generation-job-v1.spec.ts'] },
	{ taskId: 'VR-00', sourcePaths: ['sveltekit-frontend/src/lib/server/features/evidence/video/durable-video-analysis-v1.ts', 'sveltekit-frontend/src/lib/server/db/schema-postgres.ts'], testPaths: ['sveltekit-frontend/src/lib/server/features/evidence/video/reconstruction-pipeline-v1.spec.ts'] },
	{ taskId: 'MARK-02', sourcePaths: ['sveltekit-frontend/src/lib/server/scene-markers/marker-anchor-v1.ts', 'sveltekit-frontend/src/lib/server/db/schema/scene-markers.ts'], testPaths: ['sveltekit-frontend/src/lib/server/scene-markers/move-marker-mesh-asset.spec.ts', 'sveltekit-frontend/src/routes/api/cases/[id]/scenes/[sceneKey]/markers/markers-anchor-refs.route.spec.ts'] },
	{ taskId: 'E2E-04', sourcePaths: ['sveltekit-frontend/src/lib/server/features/evidence/video/durable-video-analysis-v1.ts'], testPaths: ['sveltekit-frontend/src/lib/server/features/evidence/video/__tests__/durable-video-analysis-v1.media.integration.spec.ts'] },
	{ taskId: 'E2E-05', sourcePaths: ['sveltekit-frontend/src/routes/api/evidence/[id]/frames/+server.ts', 'sveltekit-frontend/src/lib/server/evidence/video/video-frame-detection-slice-v1.ts'], testPaths: ['sveltekit-frontend/src/routes/api/evidence/[id]/frames/frames.route.spec.ts', 'sveltekit-frontend/src/lib/server/features/evidence/video/__tests__/video-ingest-service.spec.ts'] },
	{ taskId: 'LOC-PERSIST-01', sourcePaths: ['sveltekit-frontend/src/routes/api/cases/[id]/evidence/[evidenceId]/location-candidates/+server.ts'], testPaths: ['sveltekit-frontend/src/routes/api/cases/[id]/evidence/[evidenceId]/location-candidates/location-candidates.route.spec.ts'], ownerStatus: 'CANDIDATE_READ_ONLY_NO_DECISION_WRITER' },
	{ taskId: 'REG-INST-02', sourcePaths: ['sveltekit-frontend/src/lib/reconstruction/scene-placed-objects-draft-v1.ts', 'sveltekit-frontend/src/lib/server/scene-document-revisions-v1.ts'], testPaths: ['sveltekit-frontend/src/lib/reconstruction/scene-placed-objects-draft-v1.spec.ts', 'sveltekit-frontend/src/lib/server/scene-document-revisions-v1.spec.ts'] },
	{ taskId: 'SWEEP-TRIAGE-03', sourcePaths: ['sveltekit-frontend/src/routes/(app)/admin/explorer/+page.svelte'], testPaths: ['sveltekit-frontend/src/routes/(app)/admin/explorer/explorer.spec.ts'], ownerStatus: 'UI_CANDIDATE_ONLY_TRIAGE_NOT_FIXED' },
	{ taskId: 'SWEEP-TRIAGE-06', sourcePaths: [], testPaths: ['sveltekit-frontend/tests/e2e/route-sweep.spec.ts'], ownerStatus: 'TEST_HARNESS_ONLY_NO_ROUTE_OWNER_IDENTIFIED' },
	{ taskId: 'CASE-03', sourcePaths: ['sveltekit-frontend/src/lib/server/reconstruction/case-reasoning/authority-ranking-v1.ts', 'sveltekit-frontend/src/lib/server/reconstruction/case-reasoning/load-case-authority-candidates-v1.ts'], testPaths: ['sveltekit-frontend/src/lib/server/reconstruction/case-reasoning/case-research-draft-v1.spec.ts'] },
	{ taskId: 'STORYBOOK-03', sourcePaths: ['sveltekit-frontend/src/lib/server/features/evidence/evidence-revision-v1.ts', 'sveltekit-frontend/src/lib/server/features/evidence/audit/evidence-audit.ts'], testPaths: ['sveltekit-frontend/src/lib/server/features/evidence/__tests__/pose-review-postgres18.integration.spec.ts'] },
	{ taskId: 'CASE-SCENE-E2E-02b', sourcePaths: ['sveltekit-frontend/src/lib/reconstruction/scene-generation-plan-v1.ts', 'sveltekit-frontend/src/routes/api/cases/[id]/scene-reconstruction/plans/+server.ts'], testPaths: ['sveltekit-frontend/src/routes/api/cases/[id]/scene-reconstruction/plans/plans.route.spec.ts', 'sveltekit-frontend/src/lib/components/reconstruction/CaseScenePlanBuilder.audit.spec.ts'] },
	{ taskId: 'SCENE-NEED-01', sourcePaths: ['sveltekit-frontend/src/lib/server/scene-assets-v1.ts', 'sveltekit-frontend/src/routes/api/cases/[id]/scenes/[sceneId]/assets/+server.ts'], testPaths: ['sveltekit-frontend/src/lib/server/scene-assets-v1.spec.ts', 'sveltekit-frontend/src/routes/api/cases/[id]/scenes/[sceneId]/assets/assets.route.spec.ts'] },
	{ taskId: 'SCENE-NEED-03', sourcePaths: ['sveltekit-frontend/src/lib/server/reconstruction/scene-compiler.ts', 'sveltekit-frontend/src/lib/server/reconstruction/scene-forensic-primitives-v1.ts'], testPaths: ['sveltekit-frontend/src/lib/server/reconstruction/scene-forensic-primitives-v1.spec.ts'] },
	{ taskId: 'CR-05', sourcePaths: ['sveltekit-frontend/src/lib/server/db/schema/investigation.ts'], testPaths: [], ownerStatus: 'SCHEMA_CANDIDATE_ONLY_NO_DECISION_WRITER_FOUND' },
	{ taskId: 'COMP-01', sourcePaths: ['sveltekit-frontend/src/lib/server/scene-document-revisions-v1.ts', 'sveltekit-frontend/src/routes/api/cases/[id]/scenes/[sceneId]/revisions/+server.ts'], testPaths: ['sveltekit-frontend/src/lib/server/scene-document-revisions-v1.spec.ts', 'sveltekit-frontend/src/routes/api/cases/[id]/scenes/[sceneId]/revisions/revisions.pg18.integration.spec.ts'] },
	{ taskId: 'JESTER-04', sourcePaths: ['sveltekit-frontend/src/routes/(app)/demos/agentic-errors/openspec-completions/+server.ts', 'sveltekit-frontend/src/routes/(app)/demos/agentic-errors/openspec-completions/events/+server.ts'], testPaths: ['sveltekit-frontend/src/routes/(app)/demos/agentic-errors/openspec-completions/openspec-completions.spec.ts', 'sveltekit-frontend/tests/e2e/qa-jester-task-companion.spec.ts'] },
];

const video = 'sveltekit-frontend/src/lib/server/features/evidence/video/';
const entryFor = id => owners.find(entry => entry.taskId === id);
entryFor('VR-00').sourcePaths.push(video + 'reconstruction-source-identity-v1.ts');
entryFor('E2E-04').testPaths.push(video + '__tests__/durable-video-analysis-v1.spec.ts');
entryFor('E2E-05').testPaths.push('sveltekit-frontend/src/lib/server/evidence/video/video-frame-detection-slice-v1.spec.ts');
entryFor('STORYBOOK-03').sourcePaths.push(video + 'video-storybook-coverage-v1.ts');
entryFor('STORYBOOK-03').testPaths.push(video + 'video-storybook-coverage-v1.spec.ts');

async function main() {
	const inputBytes = fs.readFileSync(path.resolve(root, inputPath));
	const census = JSON.parse(inputBytes.toString('utf8'));
	if (census.schema !== 'atlas.openspec-pg18-task-catalog-reconciliation.v3' || census.database?.transaction_read_only !== true) {
		throw new Error('CURRENT_READ_ONLY_PG18_CENSUS_REQUIRED');
	}
	const baseUrl = (process.env.ATLAS_AST_URL ?? 'http://127.0.0.1:8095').replace(/\/$/, '');
	const ledger = 'legal/openspec/changes/crime-scene-reconstruction/tasks.md';
	const cohort = census.taskEvidence.filter(row => row.tasksPath === ledger);
	const currentRows = new Map(cohort.map(row => [row.taskId, row]));
	if (currentRows.size !== owners.length || currentRows.size !== cohort.length) throw new Error('INVALID_COHORT');
	const verify = () => {
		const bytes = fs.readFileSync(path.join(root, ledger));
		if (computeOpenSpecWorkspaceRevisionV1(root) !== census.workspaceContentRevision || sha256(bytes) !== census.sourceFiles[ledger]) throw new Error('STALE_LEDGER');
		const lines = bytes.toString('utf8').split(/\r?\n/);
		for (const row of cohort) {
			const i = row.currentTask?.line - 1;
			if (row.currentTaskMatches !== 1 || row.currentTaskRef !== ledger + '#L' + (i + 1)
				|| lines[i]?.match(/^\s*- \[[ x~]\]\s+([^\s:]+)/)?.[1] !== row.taskId
				|| blockHash(taskBlock(lines, i)) !== row.currentTaskBlockHash) throw new Error('TASK_IDENTITY_MISMATCH:' + row.taskId);
		}
	};
	verify();
	const previousFile = option('--reuse', null);
	const previousBytes = previousFile && fs.readFileSync(path.resolve(root, previousFile));
	const previous = previousBytes && JSON.parse(previousBytes);
	const reusable = new Map();
	if (previous) {
		if (sha256(previousBytes) !== option('--reuse-sha256', '') || previous.schema !== 'atlas.crime-scene-task-owner-cst-audit.v1'
			|| previous.workspaceRevision !== census.workspaceContentRevision || previous.parserEndpoint !== baseUrl
			|| previous.canonicalAuthority !== false) throw new Error('UNBOUND_PARSER_CACHE');
		for (const result of previous.results) for (const owner of result.owners) {
			if (owner.status === 'CST_PARSED' && owner.sourceRevision === owner.sha256 && owner.workspaceRevision === previous.workspaceRevision
				&& owner.syntaxStatus === 'CLEAN' && owner.scanCompleteness === 'COMPLETE') reusable.set(owner.path, owner);
		}
	}
	const results = [];
	for (const entry of owners) {
		const task = currentRows.get(entry.taskId);
		if (!task) throw new Error(`CURRENT_TASK_NOT_IN_CENSUS:${entry.taskId}`);
		const parsedOwners = [];
		for (const relativePath of entry.sourcePaths) {
			const absolutePath = path.resolve(root, relativePath);
			if (!absolutePath.startsWith(`${root}${path.sep}`) || !fs.existsSync(absolutePath)) {
				parsedOwners.push({ path: relativePath, status: 'MISSING' });
				continue;
			}
			const sourceBytes = fs.readFileSync(absolutePath);
			const source = sourceBytes.toString('utf8');
			const sourceRevision = sha256(sourceBytes);
			const cached = reusable.get(relativePath);
			if (cached?.sha256 === sourceRevision) {
				parsedOwners.push({ ...cached, reusedParserObservation: true });
				continue;
			}
			console.log('Parsing', relativePath);
			const language = path.extname(relativePath) === '.svelte' ? 'svelte' : 'typescript';
			const response = await fetch(`${baseUrl}/ast/chunk`, {
				signal: AbortSignal.timeout(180000),
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					source,
					language,
					filePath: relativePath,
					sourceRevision,
					workspaceRevision: census.workspaceContentRevision,
					sourceRef: relativePath,
				}),
			});
			const parsed = await response.json();
			if (!response.ok || parsed.schema !== 'atlas.ast.evidence.v1') {
				parsedOwners.push({ path: relativePath, sha256: sourceRevision, status: 'PARSER_ERROR', httpStatus: response.status, errorTag: parsed.error_tag ?? null });
				continue;
			}
			if (parsed.source_revision !== sourceRevision || parsed.workspace_revision !== census.workspaceContentRevision)
				throw new Error('PARSER_REVISION_MISMATCH:' + relativePath);
			parsedOwners.push({
				path: relativePath,
				sha256: sourceRevision,
				status: parsed.syntax_status === 'CLEAN' && parsed.scan_completeness === 'COMPLETE' ? 'CST_PARSED' : 'CST_PARTIAL',
				engine: parsed.engine,
				engineVersion: parsed.engine_version,
				language: parsed.language,
				sourceRevision: parsed.source_revision,
				workspaceRevision: parsed.workspace_revision,
				syntaxStatus: parsed.syntax_status,
				scanCompleteness: parsed.scan_completeness,
				chunkCount: parsed.chunks?.length ?? 0,
				symbols: [...new Set((parsed.chunks ?? []).map((chunk) => chunk.name).filter(Boolean))].slice(0, 80),
				exports: [...new Set((parsed.chunks ?? []).flatMap((chunk) => chunk.exports ?? []))].slice(0, 80),
			});
		}
		const existingTests = (entry.testPaths ?? []).map((relativePath) => ({
			path: relativePath,
			status: fs.existsSync(path.resolve(root, relativePath)) ? 'PRESENT_NOT_RUN_BY_THIS_AUDIT' : 'MISSING',
			sha256: fs.existsSync(path.resolve(root, relativePath)) ? sha256(fs.readFileSync(path.resolve(root, relativePath))) : null,
		}));
		results.push({
			taskId: entry.taskId,
			currentTaskRef: task.currentTaskRef,
			currentTaskBlockSha256: task.currentTaskBlockHash,
			pg18Objects: task.objects.map(({ kind, table, name, present, observedRows }) => ({ kind, table, name, present, observedRows })),
			ownerStatus: entry.ownerStatus ?? (parsedOwners.some((owner) => owner.status === 'CST_PARSED') ? 'OWNER_CANDIDATES_CST_PARSED' : 'NO_CURRENT_OWNER_MATCH_FOUND'),
			owners: parsedOwners,
			testCandidates: existingTests,
			taskCompletionAuthority: false,
		});
	}
	verify();
	for (const row of results) for (const file of [...row.owners, ...row.testCandidates]) {
		if (file.sha256 && sha256(fs.readFileSync(path.resolve(root, file.path))) !== file.sha256) throw new Error('SOURCE_CHANGED:' + file.path);
	}
	const report = {
		schema: 'atlas.crime-scene-task-owner-cst-audit.v1',
		generatedAtUtc: new Date().toISOString(),
		input: inputPath,
		inputSha256: sha256(inputBytes),
		workspaceRevision: census.workspaceContentRevision,
		pg18ReadOnly: true,
		parserEndpoint: baseUrl,
		parserReuse: previous ? { path: previousFile, sha256: sha256(previousBytes) } : null,
		graphifyAuthority: 'NOT_USED_STALE_PER_OBJECTIVE',
		resultCount: results.length,
		cstParsedOwnerCount: results.filter((row) => row.owners.some((owner) => owner.status === 'CST_PARSED')).length,
		ownerGapCount: results.filter((row) => row.ownerStatus.includes('NO_CURRENT') || row.ownerStatus.includes('NO_') || row.ownerStatus.includes('ONLY')).length,
		canonicalAuthority: false,
		taskCompletionAuthority: false,
		writesPerformed: false,
		results,
	};
	const output = path.resolve(root, outputPath);
	if (!output.startsWith(`${root}${path.sep}`)) throw new Error('OUTPUT_PATH_OUTSIDE_WORKSPACE');
	fs.mkdirSync(path.dirname(output), { recursive: true });
	fs.writeFileSync(output, `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' });
	console.log(JSON.stringify({ status: 'OWNER_CST_AUDIT_WRITTEN', output: path.relative(root, output).replaceAll('\\', '/'), outputSha256: sha256(fs.readFileSync(output)), resultCount: results.length, cstParsedOwnerCount: report.cstParsedOwnerCount, ownerGapCount: report.ownerGapCount, workspaceRevision: report.workspaceRevision }, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))
	main().catch((error) => { console.error(error.stack ?? error); process.exitCode = 1; });
