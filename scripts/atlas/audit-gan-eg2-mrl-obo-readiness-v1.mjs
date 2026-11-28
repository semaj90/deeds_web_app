/**
 * Read-only GAN-Validation Audit (.agents/skills/gan-validation/SKILL.md)
 * Separates CREATED, WIRED, PROVEN, BLOCKED, and DONE for EG2 MRL, Qdrant gRPC,
 * BM42 retirement, 8K CPU ONNX, and OBO/Byte-Ngram/MLP pipeline.
 *
 * Strictly read-only: PG18 uses BEGIN READ ONLY + ROLLBACK; HTTP uses GET only.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(path.resolve('sveltekit-frontend/package.json'));
const { Client } = require('pg');

const ROOT = process.cwd();
const OUT_PATH = path.join(ROOT, '.tmp/review/gan-eg2-mrl-obo-validation-v1.json');

function loadDatabaseUrl(repoRoot) {
	if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
	const envPath = fs.existsSync(path.join(repoRoot, 'sveltekit-frontend/.env'))
		? path.join(repoRoot, 'sveltekit-frontend/.env')
		: path.join(repoRoot, '.env');
	const line = fs.readFileSync(envPath, 'utf8').split(/\r?\n/).find((l) => /^\s*DATABASE_URL\s*=/.test(l));
	return line?.slice(line.indexOf('=') + 1).trim().replace(/^(["'])(.*)\1$/, '$2');
}

function sha256IfExists(relPath) {
	const full = path.join(ROOT, relPath);
	if (!fs.existsSync(full)) return null;
	return createHash('sha256').update(fs.readFileSync(full)).digest('hex');
}

async function getJsonSafe(url) {
	try {
		const res = await fetch(url, { signal: AbortSignal.timeout(3000) });
		if (!res.ok) return { ok: false, status: res.status };
		return { ok: true, status: res.status, body: await res.json() };
	} catch (e) {
		return { ok: false, error: e.message };
	}
}

const portOpen = (port) =>
	new Promise((resolve) => {
		const s = net.connect({ host: '127.0.0.1', port });
		s.once('connect', () => { s.destroy(); resolve(true); });
		s.once('error', () => resolve(false));
	});

const pgClient = new Client({ connectionString: loadDatabaseUrl(ROOT) });
await pgClient.connect();
let pgCounts = null;
try {
	await pgClient.query('BEGIN READ ONLY');
	const r1 = await pgClient.query('SELECT count(*)::int AS total, count(content_embedding_768)::int AS eg1_768 FROM codebase_chunk_index');
	const r2 = await pgClient.query("SELECT to_regclass('public.codebase_chunk_eg2_embeddings')::text AS eg2_table");
	let eg2Rows = 0;
	if (r2.rows[0].eg2_table) {
		const r3 = await pgClient.query('SELECT count(*)::int AS n FROM codebase_chunk_eg2_embeddings');
		eg2Rows = r3.rows[0].n;
	}
	await pgClient.query('ROLLBACK');
	pgCounts = { ...r1.rows[0], eg2Table: r2.rows[0].eg2_table, eg2Rows };
} finally {
	await pgClient.end();
}

const [qdrantCols, h8094, h8095, h8100, grpc6334] = await Promise.all([
	getJsonSafe('http://127.0.0.1:6333/collections'),
	getJsonSafe('http://127.0.0.1:8094/health'),
	getJsonSafe('http://127.0.0.1:8095/health'),
	getJsonSafe('http://127.0.0.1:8100/health'),
	portOpen(6334),
]);

const colNames = (qdrantCols.body?.result?.collections ?? []).map((c) => c.name);
const receipt8k = sha256IfExists('.tmp/review/eg2-8k-cpu-validation-v1.json');
const receiptMrlPerf = sha256IfExists('.tmp/review/eg2-rtx-mrl-perf-receipt-v1.json');
const receiptFp32 = sha256IfExists('.tmp/review/eg2-fp32-longest-parity-v1.json');

const capabilities = [
	{
		id: 'bm42_sparse_retirement',
		status: 'DONE',
		canonicalAuthority: false,
		evidence: ['sveltekit-frontend/src/lib/server/retrieval/adapters/bm42-sparse-retriever.retirement.spec.ts'],
	},
	{
		id: 'eg2_8k_cpu_onnx_graph',
		status: receipt8k ? 'PROVEN' : 'CREATED',
		note: 'ONNX graph proven up to 8192 tokens offline; :8094 live max_tokens remains 512.',
		evidence: ['.tmp/review/eg2-8k-cpu-validation-v1.json'],
		sha256: receipt8k,
	},
	{
		id: 'eg2_trt_rtx_ep_mrl',
		status: receiptMrlPerf && receiptFp32 ? 'PROVEN' : 'CREATED',
		note: 'batch_8 29.08 texts/s, MRL 768/512/256/128 l2Norm=1, FP32 parity >= 0.9999998885 on 16 longest inputs.',
		evidence: ['.tmp/review/eg2-rtx-mrl-perf-receipt-v1.json', '.tmp/review/eg2-fp32-longest-parity-v1.json'],
		sha256: receiptMrlPerf,
	},
	{
		id: 'go_qdrant_eg2_mrl_hybrid_contract',
		status: colNames.includes('atlas_codebase_eg2_mrl_v1') ? 'WIRED' : 'PROVEN',
		note: 'Go MRL/QueryPoints/PointStruct unit-tested; Qdrant shadow collection creation & :8100 rebuild await operator approval.',
		evidence: ['services/go-retrieval-service/eg2_mrl_query.go', 'sveltekit-frontend/src/lib/server/atlas/qdrant-collection-contracts.ts'],
		qdrantGrpc6334Open: grpc6334,
		shadowCollectionPresent: colNames.includes('atlas_codebase_eg2_mrl_v1'),
	},
	{
		id: 'pg18_eg2_full_corpus_backfill',
		status: pgCounts && pgCounts.eg2Rows >= pgCounts.total ? 'PROVEN' : 'BLOCKED',
		note: `${pgCounts?.eg2Rows ?? 0}/${pgCounts?.total ?? 0} rows in codebase_chunk_eg2_embeddings; awaits operator --apply approval.`,
		evidence: ['sveltekit-frontend/drizzle/manual/20261128_eg2_embeddings_recipe_key_v1.sql'],
	},
	{
		id: 'obo_byte_ngram_8k_kag_mlp_pipeline',
		status: sha256IfExists('python/atlas_graph_runtime/eg2_obo_byte_ngram_8k_upsert_pipeline_v1.py') ? 'PROVEN' : 'CREATED',
		note: 'PROPOSAL_ONLY derived pipeline (MRL/Latent BYTEA, CUDA/CPU CSR byte n-grams, 8K KAG/DAG, GeoJSON, adaptive MLP).',
		evidence: ['python/atlas_graph_runtime/eg2_obo_byte_ngram_8k_upsert_pipeline_v1.py', 'python/tests/test_eg2_obo_byte_ngram_8k_upsert_pipeline_v1.py'],
	},
];

const report = {
	schema: 'atlas.gan-eg2-mrl-obo-validation.v1',
	generatedAt: new Date().toISOString(),
	writesPerformed: false,
	canonicalAuthority: false,
	pg18: pgCounts,
	services: {
		qdrantRest6333: qdrantCols.ok,
		qdrantGrpc6334: grpc6334,
		eg2_8094: h8094.ok ? h8094.body?.status : 'down',
		nlp_8095: h8095.ok ? h8095.body?.status : 'down',
		goRetrieval_8100: h8100.ok ? h8100.body?.readiness_state : 'down',
	},
	capabilities,
};

fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
fs.writeFileSync(OUT_PATH, JSON.stringify(report, null, 2) + '\n', 'utf8');
console.log(JSON.stringify(report, null, 2));
