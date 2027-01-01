#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const root = process.cwd();
const outArg = process.argv.indexOf('--output');
const outputPath = outArg >= 0 ? process.argv[outArg + 1] : '.tmp/review/parent-atlas-event-driven-owner-audit-v1.json';
const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const relative = (file) => path.relative(root, file).replaceAll('\\', '/');

const owners = [
	'sveltekit-frontend/src/lib/components/agent/OpenSpecJester.svelte',
	'sveltekit-frontend/src/routes/(app)/demos/agentic-errors/openspec-completions/+server.ts',
	'sveltekit-frontend/src/routes/(app)/demos/agentic-errors/openspec-completions/events/+server.ts',
	'sveltekit-frontend/src/lib/server/atlas/openspec-board/task-transition-events-v1.ts',
	'sveltekit-frontend/src/lib/server/atlas/openspec-board/receipt-store.ts',
	'sveltekit-frontend/src/routes/(app)/cases/[id]/crime-scene/+page.server.ts',
	'sveltekit-frontend/src/routes/api/cases/[caseId]/evidence/jobs/[jobId]/events/+server.ts',
	'sveltekit-frontend/src/lib/components/evidence/evidence-progress-event-client-v1.ts',
	'sveltekit-frontend/src/lib/server/db/schema-postgres.ts',
	'sveltekit-frontend/src/lib/server/observability/valkey-hll-sketch.ts',
	'sveltekit-frontend/src/lib/server/atlas/telemetry/atlas-hll-telemetry.ts',
	'services/atlas-gpu-8098/app.py',
	'services/topology-gpu/app.py'
].map((name) => {
	const file = path.resolve(root, name);
	const bytes = fs.readFileSync(file);
	return { path: name, sha256: sha256(bytes) };
});

function walk(directory) {
	const files = [];
	for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
		const full = path.join(directory, entry.name);
		if (entry.isDirectory()) files.push(...walk(full));
		else if (/\.(?:ts|svelte)$/.test(entry.name) && !/\.(?:spec|test)\./.test(entry.name)) files.push(full);
	}
	return files;
}
const sourceFiles = walk(path.resolve(root, 'sveltekit-frontend/src'));
function occurrences(symbol, { exclude = [] } = {}) {
	const result = [];
	for (const file of sourceFiles) {
		const rel = relative(file);
		if (exclude.includes(rel)) continue;
		const content = fs.readFileSync(file, 'utf8');
		const count = content.split(symbol).length - 1;
		if (count) result.push({ path: rel, count });
	}
	return result;
}

const packageJson = JSON.parse(fs.readFileSync(path.resolve(root, 'sveltekit-frontend/package.json'), 'utf8'));
function installedPackageVersion(name) {
	try { return JSON.parse(fs.readFileSync(path.resolve(root, 'sveltekit-frontend/node_modules', name, 'package.json'), 'utf8')).version; }
	catch { return null; }
}
const report = {
	schema: 'parent-atlas.event-driven-owner-audit.v1',
	generatedAtUtc: new Date().toISOString(),
	authority: 'OBSERVATION_ONLY',
	canonicalAuthority: false,
	databaseReadsPerformed: false,
	datastoreWritesPerformed: false,
	owners,
	runtimeFacts: {
		svelteKitVersion: installedPackageVersion('@sveltejs/kit'),
		xstateVersion: installedPackageVersion('xstate'),
		remoteQueryLiveCallSites: occurrences('query.live('),
		taskTransitionProductionCallSites: occurrences('diffOpenSpecTaskSnapshotsV1', {
			exclude: ['sveltekit-frontend/src/lib/server/atlas/openspec-board/task-transition-events-v1.ts']
		}),
		taskboardSnapshotSseCallSites: occurrences('taskboard-snapshot'),
		hllProductionCallSites: [
			...occurrences('recordSnapshotSymbolsHLL(', { exclude: ['sveltekit-frontend/src/lib/server/observability/valkey-hll-sketch.ts'] }),
			...occurrences('estimateSnapshotSymbolCoverage(', { exclude: ['sveltekit-frontend/src/lib/server/observability/valkey-hll-sketch.ts'] }),
			...occurrences('new AtlasHllTelemetryClient(', { exclude: ['sveltekit-frontend/src/lib/server/atlas/telemetry/atlas-hll-telemetry.ts'] })
		]
	},
	findings: [
		{
			owner: 'OpenSpec taskboard',
			status: 'READ_ONLY_SNAPSHOT_SSE_CONNECTED_NO_DURABLE_EVENT_LOG',
			detail: 'Jester subscribes to a change-detected SSE snapshot adapter that reuses the authenticated completion GET and retains conditional polling as fallback. The adapter re-reads the current snapshot every ten seconds; it is not a durable PostgreSQL or Valkey task-transition event producer, and the pure snapshot-diff helper remains unconnected.',
			acceptance: false
		},
		{
			owner: 'Case evidence processing',
			status: 'EXISTING_AUTHORIZED_SSE_CONNECTED',
			detail: 'Crime-scene SSR passes at most eight active jobs joined to undeleted evidence for that case. Jester uses the existing analysis-job SSE route and shared admission helper; no live case stream was observed in this audit.',
			acceptance: false
		},
		{
			owner: 'Valkey HyperLogLog',
			status: 'TELEMETRY_ONLY',
			detail: 'Existing HLL helpers estimate cardinality/coverage; no production call site was found in the SvelteKit source scan. Estimates are not exact membership, task state, authorization, or evidence.',
			acceptance: false
		},
		{
			owner: 'FastAPI services',
			status: 'COMPUTE_ENDPOINTS_ONLY_IN_SCANNED_APPS',
			detail: 'The scanned atlas-gpu-8098 and topology-gpu apps expose health and bounded compute endpoints; no task-progress tracker or SSE route was found in either app.',
			acceptance: false
		},
		{
			owner: 'SvelteKit remote functions',
			status: 'NO_QUERY_LIVE_CALL_SITE_FOUND',
			detail: 'Installed SvelteKit and XState versions are recorded. No query.live() call site was found. The taskboard now uses an authenticated snapshot SSE adapter with conditional GET fallback; case evidence jobs keep their separate authorized SSE route.',
			acceptance: false
		}
	],
	policy: 'PostgreSQL/task ledger remains authoritative; transient event delivery and HLL telemetry do not admit evidence or complete OpenSpec tasks.'
};

const output = path.resolve(root, outputPath);
fs.mkdirSync(path.dirname(output), { recursive: true });
fs.writeFileSync(output, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
console.log(JSON.stringify({ output: outputPath, owners: owners.length, sourceFilesScanned: sourceFiles.length, remoteQueryLiveCallSites: report.runtimeFacts.remoteQueryLiveCallSites.length, taskTransitionProductionCallSites: report.runtimeFacts.taskTransitionProductionCallSites.length, status: 'OBSERVATION_ONLY' }, null, 2));
