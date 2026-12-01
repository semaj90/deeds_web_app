// Read-only end-to-end path probe: query -> exact PostgreSQL EG2 search -> exact source bytes ->
// AST by byte range (stored nodes for the same bytes, else a live parse of those bytes) -> symbol registry
// -> one file-level import hop resolved by explicit path rules -> citation of source and target.
// Query vectors come from the CPU q8 service on :8094 and are compared with RTX-made document vectors,
// so ranking here shows wiring, not retrieval quality. No GPU, no database or cache writes.
// Usage (repo root): npx tsx scripts/atlas/probe-eg2-ast-path-readonly-v1.mts --out=<new.json> [--k=5] [--ast-covered-only] "query" ...
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { encodeCodeRetrievalQuery } from '../../sveltekit-frontend/src/lib/server/atlas/embedding/embeddinggemma-task-representation-v1.ts';
import { assertCompleteAstScan, fetchSourceObservationJsonV1 } from './lib/source-observation-http-v1.mjs';
import { sha256Hex, spanProblem } from './lib/structural-chunk-units-v1.mjs';
import { requireNonEmptyEmbeddingTextV1, isValidEmbeddingVectorV1 } from './lib/embedding-input-guard-v1.mjs';

const require = createRequire(path.resolve('sveltekit-frontend/package.json'));
const { Client } = require('pg');
const argv = process.argv.slice(2);
const option = (name: string) => argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const queries = argv.filter((a) => !a.startsWith('--'));
const out = option('out');
const k = Number(option('k') ?? 5);
const astCoveredOnly = argv.includes('--ast-covered-only');
const representationId = option('representation-id') ?? 'semantic_768_eg2_trt_rtx_v1';
if (!out || !queries.length || !(k >= 1 && k <= 20)) throw new Error('usage: --out=<new.json> [--k=1..20] "query" ...');

const hex = (value: unknown) => String(value ?? '').replace(/^sha256:/, '');
const SIDECAR = 'http://127.0.0.1:8095';
const EMBED = 'http://127.0.0.1:8094';
const post = async (url: string, body: unknown) => (await fetchSourceObservationJsonV1(url, {
	method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(60_000),
}))!.body;
const languages = new Map<string, string>(
	(await (await fetch(`${SIDECAR}/capabilities`, { signal: AbortSignal.timeout(10_000) })).json()).ast.languageBindings
		.filter((b: any) => b.fromNamespace === 'FILE_EXTENSION' && b.toNamespace === 'SIDECAR_LANGUAGE')
		.map((b: any) => [b.fromLabel, b.toLabel]),
);

/** Byte span of a stored chunk in the current file, only when it occurs exactly once. */
function uniqueSpan(bytes: Buffer, content: string): [number, number] | null {
	const lf = content.replace(/\r\n/g, '\n');
	for (const variant of [content, lf.replace(/\n/g, '\r\n'), lf]) {
		const needle = Buffer.from(variant, 'utf8');
		const first = bytes.indexOf(needle);
		if (first >= 0 && bytes.indexOf(needle, first + 1) < 0) return [first, first + needle.length];
	}
	return null;
}

/** Explicit rules only: relative specifiers and SvelteKit's `$lib` alias. No fuzzy or basename matching. */
function resolveImport(fromPath: string, specifier: string): string | null {
	let base: string;
	if (specifier.startsWith('./') || specifier.startsWith('../')) base = path.posix.join(path.posix.dirname(fromPath), specifier);
	else if (specifier.startsWith('$lib/')) base = `sveltekit-frontend/src/lib/${specifier.slice(5)}`;
	else return null;
	if (base.startsWith('..')) return null;
	const swapped = base.replace(/\.(m?)js$/, '.$1ts');
	for (const candidate of [base, swapped, `${base}.ts`, `${base}.mts`, `${base}.mjs`, `${base}.js`, `${base}.svelte`, `${base}/index.ts`, `${base}/index.js`]) {
		if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
	}
	return null;
}

function databaseUrl(): string {
	if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
	const line = readFileSync('.env', 'utf8').split(/\r?\n/).find((l) => l.startsWith('DATABASE_URL='));
	if (!line) throw new Error('DATABASE_URL_MISSING');
	return line.slice('DATABASE_URL='.length).trim().replace(/^(["'])(.*)\1$/, '$2');
}

async function walk(client: any, hit: any) {
	const result: any = { relativePath: hit.relative_path, sourceId: hit.source_id, similarity: Number((1 - hit.distance).toFixed(4)), stages: {} };
	const stop = (stage: string, reason: string) => { result.stages[stage] = reason; result.stoppedAt = stage; return result; };

	const chunk = (await client.query('SELECT content, file_content_hash, source_revision FROM codebase_chunk_index WHERE id::text = $1', [hit.source_id])).rows[0];
	if (!chunk) return stop('chunk', 'CHUNK_ROW_MISSING');
	let bytes: Buffer;
	try { bytes = readFileSync(hit.relative_path); } catch { return stop('source', 'FILE_MISSING'); }
	const fileHash = sha256Hex(bytes);
	if (fileHash !== hex(chunk.file_content_hash)) return stop('source', 'FILE_CHANGED_SINCE_INDEXING');
	const span = uniqueSpan(bytes, chunk.content);
	if (!span) return stop('source', 'CHUNK_SPAN_NOT_UNIQUE_IN_FILE');
	const text = bytes.toString('utf8');
	if (spanProblem(bytes, text, ...span)) return stop('source', String(spanProblem(bytes, text, ...span)));
	result.stages.source = 'EXACT_BYTES';
	result.citation = { sourceRevision: `sha256:${fileHash}`, byteStart: span[0], byteEnd: span[1], chunkSha256: sha256Hex(bytes.subarray(...span)) };

	const language = languages.get(path.extname(hit.relative_path).toLowerCase());
	let parsed: any = null;
	let parseProblem = language ? null : 'NO_PARSER_FOR_TYPE';
	if (language) {
		try {
			parsed = await post(`${SIDECAR}/ast/chunk`, { source: text, language, filePath: hit.relative_path, sourceRevision: `sha256:${fileHash}` });
			assertCompleteAstScan(parsed);
			if (parsed.parser_observation?.source_sha256 !== fileHash) throw new Error('PARSER_SOURCE_HASH_MISMATCH');
			// COMPLETE alone can hide dropped spans, so a recovered parse is not used.
			if (parsed.syntax_status !== 'CLEAN') throw new Error('PARSER_SYNTAX_NOT_CLEAN');
		} catch (error: any) { parsed = null; parseProblem = String(error.message).slice(0, 80); }
	}

	const nodes = (await client.query(
		`SELECT DISTINCT ON (start_byte, end_byte, node_kind) tree_node_id, node_kind, qualified_symbol, start_byte, end_byte
		   FROM atlas_ast_nodes
		  WHERE relative_path = $1 AND replace(source_content_hash, 'sha256:', '') = $2 AND superseded_by IS NULL
		    AND start_byte < $4 AND end_byte > $3
		  ORDER BY start_byte, end_byte, node_kind, updated_at DESC`,
		[hit.relative_path, fileHash, span[0], span[1]])).rows;
	let origin = 'STORED_AST';
	if (!nodes.length && parsed) {
		origin = 'LIVE_PARSE';
		for (const c of parsed.chunks) {
			if (c.start_byte < span[1] && c.end_byte > span[0]) nodes.push({ qualified_symbol: c.name, start_byte: c.start_byte, end_byte: c.end_byte });
		}
	}
	if (!nodes.length) {
		result.stages.ast = parseProblem ?? 'NO_AST_NODE_IN_RANGE';
	} else {
		const bad = nodes.filter((n: any) => spanProblem(bytes, text, Number(n.start_byte), Number(n.end_byte))).length;
		const contained = nodes.filter((n: any) => Number(n.start_byte) >= span[0] && Number(n.end_byte) <= span[1]);
		const enclosing = nodes.filter((n: any) => n.qualified_symbol).filter((n: any) => Number(n.start_byte) <= span[0] && Number(n.end_byte) >= span[1])
			.sort((a: any, b: any) => (a.end_byte - a.start_byte) - (b.end_byte - b.start_byte))[0];
		result.stages.ast = bad ? 'AST_SPANS_INVALID' : `${origin}_BY_BYTES`;
		result.ast = {
			overlapping: nodes.length, containedInChunk: contained.length, invalidSpans: bad,
			enclosingSymbol: enclosing?.qualified_symbol ?? null,
			containedSymbols: [...new Set(contained.map((n: any) => n.qualified_symbol).filter(Boolean))].slice(0, 8),
		};
	}

	const names = [result.ast?.enclosingSymbol, ...(result.ast?.containedSymbols ?? [])].filter(Boolean);
	if (!names.length) {
		result.stages.symbol = 'NO_SYMBOL_TO_LOOK_UP';
	} else {
		const symbols = (await client.query(
			`SELECT stable_symbol_id, canonical_qualified_name, replace(created_from_source_revision, 'sha256:', '') AS rev
			   FROM atlas_symbol_registry WHERE status = 'active' AND created_from_source_ref = $1 AND canonical_qualified_name = ANY($2)`,
			[hit.relative_path, names])).rows;
		const exact = symbols.filter((s: any) => s.rev === fileHash);
		result.stages.symbol = exact.length ? 'REGISTRY_MATCH_SAME_REVISION' : symbols.length ? 'REGISTRY_MATCH_OTHER_REVISION_ONLY' : 'NOT_IN_REGISTRY';
		result.symbols = exact.slice(0, 8).map((s: any) => ({ stableSymbolId: s.stable_symbol_id, name: s.canonical_qualified_name }));
	}

	if (!parsed) return stop('hop', parseProblem ?? 'NO_PARSE');
	const specifiers = new Set<string>();
	// Only text inside parser-reported import chunks, so commented-out or quoted code is not followed.
	for (const c of parsed.chunks) {
		if (c.kind !== 'import') continue;
		const found = bytes.subarray(c.start_byte, c.end_byte).toString('utf8').match(/(?:from\s+|^import\s+|import\(\s*)['"]([^'"]+)['"]/);
		if (found) specifiers.add(found[1]);
	}
	const targets: any[] = [];
	for (const specifier of specifiers) {
		const target = resolveImport(hit.relative_path, specifier);
		if (target) targets.push({ specifier, path: target, sourceRevision: `sha256:${sha256Hex(readFileSync(target))}` });
	}
	result.hop = { relation: 'FILE_IMPORTS', rule: 'relative-or-$lib', specifiers: specifiers.size, resolved: targets.length, targets: targets.slice(0, 8) };
	result.stages.hop = targets.length ? 'RESOLVED_FILE_IMPORT' : specifiers.size ? 'IMPORTS_NOT_RESOLVABLE_BY_RULES' : 'NO_IMPORT_STATEMENT_FOUND';
	return result;
}

const client = new Client({ connectionString: databaseUrl() });
await client.connect();
const report: any = {
	schema: 'atlas.eg2-ast-path-probe.v1', createdAt: new Date().toISOString(), representationId,
	queryEmbedder: 'cpu-q8 :8094 (documents were embedded on the RTX recipe; cross-runtime)', astCoveredOnly,
	canonicalAuthority: false, datastoreWritesPerformed: false, retrievalQualityProven: false, queries: [],
};
try {
	await client.query('BEGIN TRANSACTION READ ONLY');
	await client.query("SET LOCAL statement_timeout = '120s'");
	// Exact search: the probe must not depend on an approximate index.
	await client.query('SET LOCAL enable_indexscan = off');
	await client.query('SET LOCAL enable_bitmapscan = off');
	const eligible = astCoveredOnly
		? (await client.query(
			`WITH e AS MATERIALIZED (SELECT x.source_id::text AS id, c.relative_path, replace(c.file_content_hash, 'sha256:', '') AS h
			   FROM codebase_chunk_eg2_embeddings x JOIN codebase_chunk_index c ON c.id::text = x.source_id::text WHERE x.representation_id = $1),
			 a AS MATERIALIZED (SELECT DISTINCT relative_path, replace(source_content_hash, 'sha256:', '') AS h FROM atlas_ast_nodes)
			 SELECT e.id FROM e JOIN a USING (relative_path, h)`, [representationId])).rows.map((r: any) => r.id)
		: null;
	report.eligibleRows = eligible?.length ?? null;
	await client.query('SET LOCAL enable_indexscan = off');
	for (const query of queries) {
		requireNonEmptyEmbeddingTextV1(query, 'query');
		const embedded = await post(`${EMBED}/embed`, { texts: [encodeCodeRetrievalQuery(query).formattedText], dims: [768] });
		const vector = embedded.embeddings?.['768']?.[0];
		if (!isValidEmbeddingVectorV1(vector, 768)) throw new Error('QUERY_VECTOR_INVALID');
		report.queryEmbedderModelId = embedded.model_id;
		const hits = (await client.query(
			`SELECT source_id::text AS source_id, relative_path, (embedding <=> $1::halfvec) AS distance
			   FROM codebase_chunk_eg2_embeddings
			  WHERE representation_id = $2 AND ($3::text[] IS NULL OR source_id::text = ANY($3))
			  ORDER BY distance, source_id LIMIT $4`,
			[`[${vector.join(',')}]`, representationId, eligible, k])).rows;
		const walked: any[] = [];
		for (const hit of hits) walked.push(await walk(client, hit));
		report.queries.push({ query, hits: walked });
	}
} finally {
	await client.query('ROLLBACK').catch(() => {});
	await client.end();
}

const tally: Record<string, Record<string, number>> = {};
for (const hit of report.queries.flatMap((q: any) => q.hits)) {
	for (const [stage, status] of Object.entries(hit.stages) as [string, string][]) {
		(tally[stage] ??= {})[status] = (tally[stage][status] ?? 0) + 1;
	}
}
report.tally = tally;
mkdirSync(path.dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ eligibleRows: report.eligibleRows, tally }, null, 2));
for (const q of report.queries) {
	console.log(`\n${q.query}`);
	for (const h of q.hits) console.log(`  ${h.similarity} ${h.relativePath} | ${Object.values(h.stages).join(' > ')}${h.symbols?.length ? ` | ${h.symbols[0].name}` : ''}`);
}
