// Read-only inventory of existing EmbeddingGemma 2 TensorRT-RTX evidence.
// Re-verifies every GPU insert run from its raw ONNX Runtime profile with the builder's own verifier,
// hashes the sealed artifacts, and counts stored rows per run in one READ ONLY transaction.
// No GPU, embedding, database writes or service calls. Writes one new report file (never overwrites).
// Usage (repo root): node scripts/atlas/eg2-rtx-evidence-inventory-readonly-v1.mjs --out=docs/reports/<name>.json
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { matchingProfileNamesV1, verifyGpuRunV1 } from './lib/eg2-reembed-batch-v1.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const REPRESENTATION_ID = 'semantic_768_eg2_trt_rtx_v1';
const RUN_DIR = '.tmp/review/eg2-gpu-runs';
const COMPILE_DIR = '.tmp/review/eg2-rtx-ep-context-20261127';
const MANIFEST = '.tmp/review/eg2-reembed-manifest-20261129T001042415Z/eligible.ndjson';
const CHECKPOINT = '.tmp/review/eg2-checkpoints/eg2-trt-rtx-v1.json';

const abs = (p) => path.resolve(repoRoot, p);
const rel = (p) => path.relative(repoRoot, p).split(path.sep).join('/');

async function describe(file) {
	const full = abs(file);
	if (!existsSync(full)) return { path: file, present: false };
	const hash = createHash('sha256');
	for await (const chunk of createReadStream(full)) hash.update(chunk);
	return { path: file, present: true, bytes: statSync(full).size, sha256: hash.digest('hex') };
}

function databaseUrl() {
	if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
	for (const envPath of [abs('.env'), abs('sveltekit-frontend/.env')]) {
		if (!existsSync(envPath)) continue;
		const line = readFileSync(envPath, 'utf8').split(/\r?\n/).find((l) => /^\s*DATABASE_URL\s*=/.test(l));
		const value = line?.slice(line.indexOf('=') + 1).trim().replace(/^["']|["']$/g, '');
		if (value) return value;
	}
	throw new Error('DATABASE_URL_MISSING');
}

async function main() {
	const out = process.argv.find((a) => a.startsWith('--out='))?.slice(6);
	if (!out) throw new Error('OUT_REQUIRED');

	const runFiles = readdirSync(abs(RUN_DIR)).filter((f) => f.endsWith('.json') && !f.endsWith('.acceptance.json')).sort();
	const runs = [];
	for (const name of runFiles) {
		const runPath = `${RUN_DIR}/${name}`;
		const run = JSON.parse(readFileSync(abs(runPath), 'utf8'));
		const file = await describe(runPath);
		const profileDir = path.dirname(path.resolve(repoRoot, run.profilePrefix));
		let profileCheck;
		let profileFile = null;
		try {
			const profiles = matchingProfileNamesV1(readdirSync(profileDir), path.basename(run.profilePrefix)).map((n) => ({
				name: n,
				bytes: readFileSync(path.join(profileDir, n)),
				mtimeMs: statSync(path.join(profileDir, n)).mtimeMs,
			}));
			const proof = verifyGpuRunV1(run, profiles);
			profileFile = rel(path.join(profileDir, proof.profileName));
			profileCheck = { verified: true, nodeEvents: proof.nodeEvents, providerEvents: proof.providerEvents, profileSha256: proof.profileSha256 };
		} catch (error) {
			profileCheck = { verified: false, reason: String(error.message) };
		}
		let acceptance = null;
		const acceptancePath = `${runPath}.acceptance.json`;
		if (existsSync(abs(acceptancePath))) {
			const record = JSON.parse(readFileSync(abs(acceptancePath), 'utf8'));
			acceptance = {
				...(await describe(acceptancePath)),
				status: record.status,
				verifiedAt: record.verifiedAt,
				runSha256Matches: record.runSha256 === file.sha256,
				profileSha256Matches: profileCheck.verified && record.proof?.profileSha256 === profileCheck.profileSha256,
			};
		}
		runs.push({
			run: name, mode: run.mode, startedAt: run.startedAt, representationId: run.representationId,
			modelRevision: run.modelRevision, manifestSha256: run.manifestSha256,
			embedRequests: run.embedRequests, insertedRows: run.insertedRows,
			file, profileFile, profileCheck, acceptance,
		});
	}

	const { Client } = createRequire(abs('sveltekit-frontend/package.json'))('pg');
	const client = new Client({ connectionString: databaseUrl() });
	await client.connect();
	const apply = runs.filter((r) => r.mode === 'APPLY').sort((a, b) => a.startedAt.localeCompare(b.startedAt));
	let totalRows;
	let unverifiedRows = [];
	try {
		await client.query('BEGIN TRANSACTION READ ONLY');
		totalRows = (await client.query('SELECT count(*)::int n FROM codebase_chunk_eg2_embeddings WHERE representation_id=$1', [REPRESENTATION_ID])).rows[0].n;
		for (const [index, run] of apply.entries()) {
			// Runs were sequential, so a run owns the rows created from its start until the next run starts.
			const end = apply[index + 1]?.startedAt ?? '2100-01-01T00:00:00Z';
			const result = await client.query(
				`SELECT source_id::text id, input_sha256 FROM codebase_chunk_eg2_embeddings
				  WHERE representation_id=$1 AND created_at >= $2::timestamptz AND created_at < $3::timestamptz ORDER BY source_id`,
				[REPRESENTATION_ID, run.startedAt, end],
			);
			run.rowsCreatedInWindow = result.rows.length;
			run.rowCountMatchesRunFile = result.rows.length === run.insertedRows;
			run.rowSetSha256 = createHash('sha256').update(result.rows.map((r) => `${r.id}:${r.input_sha256}`).join('\n')).digest('hex');
			if (!run.profileCheck.verified) unverifiedRows.push(...result.rows.map((r) => ({ sourceId: r.id, inputSha256: r.input_sha256, run: run.run })));
		}
		await client.query('ROLLBACK');
	} finally {
		await client.end();
	}

	const accepted = apply.filter((r) => r.profileCheck.verified && r.rowCountMatchesRunFile &&
		r.acceptance?.status === 'ACCEPTED' && r.acceptance.runSha256Matches && r.acceptance.profileSha256Matches);
	const gpuVerifiedRows = accepted.reduce((sum, r) => sum + r.rowsCreatedInWindow, 0);
	const attributed = apply.reduce((sum, r) => sum + r.rowsCreatedInWindow, 0);

	const artifacts = [];
	for (const file of [
		...readdirSync(abs(COMPILE_DIR)).filter((n) => statSync(abs(`${COMPILE_DIR}/${n}`)).isFile()).sort().map((n) => `${COMPILE_DIR}/${n}`),
		MANIFEST, CHECKPOINT,
		...runs.map((r) => r.profileFile).filter(Boolean),
	]) artifacts.push(await describe(file));

	const report = {
		schema: 'atlas.eg2-rtx-evidence-inventory.v1',
		generatedAt: new Date().toISOString(),
		representationId: REPRESENTATION_ID,
		summary: {
			storedRows: totalRows,
			rowsAttributedToRuns: attributed,
			rowsWithReverifiedExclusiveRtxProfile: gpuVerifiedRows,
			rowsWithoutVerifiedProfile: unverifiedRows.length,
			applyRuns: apply.length,
			acceptedAndReverifiedApplyRuns: accepted.length,
		},
		limits: [
			'Profile proof covers the worker session that served a run; it does not bind individual rows to profile events.',
			'Rows are attributed to runs by creation-time window.',
			'GPU placement is not source authority, workspace admission, retrieval quality or promotion.',
		],
		runs,
		artifacts,
		unverifiedRows,
		writesPerformed: false,
		canonicalAuthority: false,
	};
	writeFileSync(abs(out), `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' });
	console.log(JSON.stringify(report.summary));
	console.log(`artifacts present ${artifacts.filter((a) => a.present).length}/${artifacts.length}`);
	console.log(`acceptance links ok ${runs.filter((r) => r.acceptance?.runSha256Matches && r.acceptance?.profileSha256Matches).length}/${runs.filter((r) => r.acceptance).length}`);
	if (attributed !== totalRows) process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
