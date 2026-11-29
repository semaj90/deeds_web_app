// Read-only EmbeddingGemma 2 preparation test: serial vs worker-thread parallel on real chunks.
// No embedding, no GPU, no llama-server, no database or cache writes (one READ ONLY transaction).
// Reuses the EG2 builder's recipe owner and manifest helpers so it cannot define a second text format.
// Usage: npx tsx scripts/atlas/eg2-prep-parity-readonly-v1.mts --manifest=<eligible.ndjson>
//   --manifest-sha256=<sha256> [--limit=2000] [--workers=2,4] [--texts-out=<path>]
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { parseManifestV1, validateManifestSourceRowV1 } from './lib/eg2-reembed-batch-v1.mjs';
import { encodeRetrievalDocument } from '../../sveltekit-frontend/src/lib/server/atlas/embedding/embeddinggemma-task-representation-v1.ts';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const sha = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');

type Item = { entry: any; row: any };
type Prepared = { line: string; text: string; status: 'OK' | 'ROW_REFUSED' | 'FILE_MISSING' | 'TEXT_CHANGED' };

function prepare(items: Item[]): Prepared[] {
	const files = new Map<string, { digest: string; text: string } | null>();
	return items.map(({ entry, row }) => {
		let file = files.get(entry.relativePath);
		if (file === undefined) {
			const absolute = path.resolve(repoRoot, entry.relativePath);
			const relative = path.relative(repoRoot, absolute);
			if (relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) throw new Error(`PATH_OUTSIDE_WORKSPACE ${entry.id}`);
			try {
				const bytes = readFileSync(absolute);
				file = { digest: sha(bytes), text: bytes.toString('utf8').replace(/\r\n/g, '\n') };
			} catch {
				file = null;
			}
			files.set(entry.relativePath, file);
		}
		let status: Prepared['status'] = 'OK';
		let inputSha256 = '';
		let text = '';
		try {
			text = encodeRetrievalDocument(String(row?.content ?? ''), String(row?.relative_path ?? '')).formattedText;
			inputSha256 = sha(text);
			validateManifestSourceRowV1(entry, row, inputSha256);
		} catch {
			status = 'ROW_REFUSED';
		}
		if (status === 'OK' && !file) status = 'FILE_MISSING';
		if (status === 'OK' && !file!.text.includes(String(row.content).replace(/\r\n/g, '\n').trim())) status = 'TEXT_CHANGED';
		return { line: `${entry.id}:${inputSha256}:${file?.digest ?? 'none'}:${status}`, text, status };
	});
}

if (!isMainThread) {
	parentPort!.postMessage(prepare(workerData.items));
} else {
	await main();
}

function inWorker(items: Item[]): Promise<Prepared[]> {
	return new Promise((resolve, reject) => {
		// Worker threads do not inherit tsx's .js -> .ts resolution, so register it before importing this file.
		const tsxApi = pathToFileURL(createRequire(path.join(repoRoot, 'sveltekit-frontend', 'package.json')).resolve('tsx/esm/api')).href;
		const bootstrap = `import(${JSON.stringify(tsxApi)}).then(({ register }) => { register(); return import(${JSON.stringify(import.meta.url)}); });`;
		const worker = new Worker(bootstrap, { eval: true, workerData: { items } });
		worker.once('message', resolve);
		worker.once('error', reject);
		worker.once('exit', (code) => { if (code !== 0) reject(new Error(`WORKER_EXIT ${code}`)); });
	});
}

async function runMode(items: Item[], workers: number) {
	let peakRss = process.memoryUsage().rss;
	const sampler = setInterval(() => { peakRss = Math.max(peakRss, process.memoryUsage().rss); }, 25);
	const started = performance.now();
	let output: Prepared[];
	if (workers === 0) {
		output = prepare(items);
	} else {
		const size = Math.ceil(items.length / workers);
		const shards = Array.from({ length: workers }, (_, i) => items.slice(i * size, (i + 1) * size));
		output = (await Promise.all(shards.map(inWorker))).flat();
	}
	const ms = performance.now() - started;
	clearInterval(sampler);
	peakRss = Math.max(peakRss, process.memoryUsage().rss);
	return {
		output,
		summary: {
			workers,
			ms: Math.round(ms),
			chunksPerSecond: Math.round((items.length / ms) * 1000),
			peakRssMiB: Math.round(peakRss / 1048576),
			orderedDigest: sha(output.map((o) => o.line).join('\n')),
		},
	};
}

function databaseUrl(): string {
	if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
	for (const envPath of [path.join(repoRoot, '.env'), path.join(repoRoot, 'sveltekit-frontend', '.env')]) {
		try {
			const line = readFileSync(envPath, 'utf8').split(/\r?\n/).find((l) => /^\s*DATABASE_URL\s*=/.test(l));
			const value = line?.slice(line.indexOf('=') + 1).trim().replace(/^["']|["']$/g, '');
			if (value) return value;
		} catch { /* try the next env file */ }
	}
	throw new Error('DATABASE_URL_MISSING');
}

async function main() {
	const flag = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
	const limit = Number(flag('limit') ?? 2000);
	const workerCounts = (flag('workers') ?? '2,4').split(',').map(Number);
	if (workerCounts.some((n) => !Number.isInteger(n) || n < 1 || n > 8)) throw new Error('WORKERS_MUST_BE_1_TO_8');
	const manifest = parseManifestV1(readFileSync(path.resolve(repoRoot, flag('manifest')!)), {
		expectedSha256: flag('manifest-sha256'),
		limit,
	});

	const { Client } = createRequire(path.join(repoRoot, 'sveltekit-frontend', 'package.json'))('pg');
	const client = new Client({ connectionString: databaseUrl() });
	await client.connect();
	let rows: Map<string, any>;
	const pgStarted = performance.now();
	try {
		await client.query('BEGIN TRANSACTION READ ONLY');
		const result = await client.query(
			'SELECT id::text AS id, relative_path, content_hash, content FROM codebase_chunk_index WHERE id = ANY($1::uuid[])',
			[manifest.entries.map((e: any) => e.id)],
		);
		rows = new Map(result.rows.map((r: any) => [r.id, r]));
		await client.query('ROLLBACK');
	} finally {
		await client.end();
	}
	const pgReadMs = Math.round(performance.now() - pgStarted);
	const items: Item[] = manifest.entries.map((entry: any) => ({ entry, row: rows.get(entry.id) }));

	await runMode(items, 0); // warm the OS file cache so later modes are comparable
	const plan = [0, ...workerCounts, 0];
	const runs: Awaited<ReturnType<typeof runMode>>['summary'][] = [];
	let first: Prepared[] | null = null;
	for (const workers of plan) {
		const { output, summary } = await runMode(items, workers);
		first ??= output;
		runs.push(summary);
	}

	const statusCounts: Record<string, number> = {};
	for (const o of first!) statusCounts[o.status] = (statusCounts[o.status] ?? 0) + 1;
	const textsOut = flag('texts-out');
	if (textsOut) writeFileSync(textsOut, first!.map((o) => JSON.stringify(o.text)).join('\n'), { flag: 'wx' });

	const receipt = {
		schema: 'atlas.eg2-prep-parity-readonly.v1',
		startedAt: new Date().toISOString(),
		manifestSha256: manifest.manifestSha256,
		chunks: items.length,
		uniqueIds: new Set(items.map((i) => i.entry.id)).size,
		uniqueInputSha256: new Set(items.map((i) => i.entry.inputSha256)).size,
		pgReadMs,
		statusCounts,
		runs,
		identicalAcrossModes: new Set(runs.map((r) => r.orderedDigest)).size === 1,
		fileCache: 'warm (one discarded serial pass first); cold-disk speed not measured',
		writesPerformed: false,
		embeddingsPerformed: false,
		canonicalAuthority: false,
	};
	const directory = path.join(repoRoot, '.tmp', 'review');
	mkdirSync(directory, { recursive: true });
	const receiptPath = path.join(directory, `eg2-prep-parity-${Date.now()}.json`);
	writeFileSync(receiptPath, JSON.stringify(receipt, null, 2), { flag: 'wx' });
	console.log(JSON.stringify(receipt, null, 2));
	console.log(`receipt: ${path.relative(repoRoot, receiptPath)}`);
	if (!receipt.identicalAcrossModes) process.exitCode = 1;
}
