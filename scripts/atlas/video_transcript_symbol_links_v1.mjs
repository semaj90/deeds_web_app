/**
 * Propose transcript-chunk ↔ code-chunk pairs from symbol names said out loud ("use state" → useState).
 *
 * Read-only on PostgreSQL. Writes a review CSV with an EMPTY label column, and a receipt JSON.
 * A pair is a proposal: a shared name is not a reviewed link and not a training label.
 * The sheet is never overwritten, so labels typed into it are safe.
 *
 * Usage: node scripts/atlas/video_transcript_symbol_links_v1.mjs --sheet <file.csv> [--pairs 100]
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tokenizeIdentifier } from './lib/lexical-entity-derivation.mjs';

const MAX_WORDS = 4;
const MAX_FILES_PER_TERM = 15; // a name defined in more files than this says little about any one of them
const MAX_TERM_SHARE = 0.02; // a phrase in more than 2% of transcript chunks is ordinary speech

/** Compound names only: single words ("load", "server") match ordinary speech. */
export function termKey(name) {
	const tokens = tokenizeIdentifier(name);
	const key = tokens.join('');
	return tokens.length >= 2 && key.length >= 8 && /^[a-z0-9]+$/.test(key) ? key : null;
}

export function spokenTerms(text, vocabulary) {
	const words = text.toLowerCase().match(/[a-z0-9]+/g) ?? [];
	const found = new Map(); // key -> index of the first word
	for (let i = 0; i < words.length; i++) {
		let joined = '';
		for (let n = 0; n < MAX_WORDS && i + n < words.length; n++) {
			joined += words[i + n];
			if (vocabulary.has(joined) && !found.has(joined)) found.set(joined, i);
		}
	}
	return found;
}

/** rows: {id, source_ref, line_start, ast_symbols:[{kind,name}], excerpt} */
export function buildVocabulary(rows) {
	const vocabulary = new Map(); // key -> {files:Set, hits:[{row, name}]}
	for (const row of rows) {
		for (const symbol of Array.isArray(row.ast_symbols) ? row.ast_symbols : []) {
			if (symbol?.kind === 'import' || typeof symbol?.name !== 'string') continue;
			const key = termKey(symbol.name);
			if (!key) continue;
			const entry = vocabulary.get(key) ?? { files: new Set(), hits: [] };
			entry.files.add(row.source_ref);
			entry.hits.push({ row, name: symbol.name });
			vocabulary.set(key, entry);
		}
	}
	for (const [key, entry] of vocabulary) if (entry.files.size > MAX_FILES_PER_TERM) vocabulary.delete(key);
	return vocabulary;
}

export function proposePairs(chunks, vocabulary, limit) {
	const spoken = chunks.map((chunk) => spokenTerms(chunk.transcript_text, vocabulary));
	const frequency = new Map();
	for (const found of spoken) for (const key of found.keys()) frequency.set(key, (frequency.get(key) ?? 0) + 1);
	const cap = Math.max(1, Math.floor(chunks.length * MAX_TERM_SHARE));

	const candidates = [];
	chunks.forEach((chunk, index) => {
		const byCodeChunk = new Map();
		for (const [key, wordIndex] of spoken[index]) {
			if (frequency.get(key) > cap) continue;
			const weight = Math.log(chunks.length / frequency.get(key)) / vocabulary.get(key).files.size;
			for (const { row, name } of vocabulary.get(key).hits) {
				const pair = byCodeChunk.get(row.id) ?? { chunk, row, terms: new Map(), names: new Set(), score: 0, wordIndex };
				if (!pair.terms.has(key)) pair.score += weight;
				pair.terms.set(key, frequency.get(key));
				pair.names.add(name);
				byCodeChunk.set(row.id, pair);
			}
		}
		const best = [...byCodeChunk.values()].sort(
			(a, b) => b.terms.size - a.terms.size || b.score - a.score || String(a.row.id).localeCompare(String(b.row.id)),
		)[0];
		if (best) candidates.push(best);
	});

	candidates.sort((a, b) => b.terms.size - a.terms.size || b.score - a.score || a.chunk.segment_key.localeCompare(b.chunk.segment_key));
	const perTerm = new Map();
	const perVideo = new Map();
	const picked = [];
	for (const pair of candidates) {
		if (picked.length >= limit) break;
		const terms = [...pair.terms.keys()];
		if ((perVideo.get(pair.chunk.title) ?? 0) >= 2 || terms.every((key) => (perTerm.get(key) ?? 0) >= 3)) continue;
		perVideo.set(pair.chunk.title, (perVideo.get(pair.chunk.title) ?? 0) + 1);
		for (const key of terms) perTerm.set(key, (perTerm.get(key) ?? 0) + 1);
		picked.push(pair);
	}
	return { picked, candidates: candidates.length };
}

const cell = (value) => {
	const text = String(value ?? '').replace(/\s+/g, ' ').trim();
	return `"${(/^[=+\-@]/.test(text) ? `'${text}` : text).replace(/"/g, '""')}"`; // no spreadsheet formulas
};

async function main() {
	const argument = (name, fallback) => {
		const i = process.argv.indexOf(name);
		return i > -1 ? process.argv[i + 1] : fallback;
	};
	const sheet = argument('--sheet');
	if (!sheet) throw new Error('--sheet <file.csv> is required');
	const limit = Number(argument('--pairs', '100'));

	const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
	const url =
		process.env.DATABASE_URL ??
		readFileSync(resolve(root, '.env'), 'utf8').match(/^DATABASE_URL=["']?([^"'\r\n]+)/m)?.[1];
	if (!url) throw new Error('DATABASE_URL is not set');

	const { default: pg } = await import('pg');
	const client = new pg.Client({ connectionString: url });
	await client.connect();
	let chunks, rows;
	try {
		await client.query('SET default_transaction_read_only = on');
		chunks = (await client.query(
			'SELECT segment_key, library, title, start_ms, transcript_text FROM public.library_video_transcript_chunks_v1 ORDER BY segment_key',
		)).rows;
		rows = (await client.query(
			`SELECT id::text AS id, source_ref, line_start, ast_symbols, left(content, 500) AS excerpt
			   FROM public.codebase_chunk_index
			  WHERE ast_symbols::text NOT IN ('[]', '{}', 'null', '')
			    AND source_ref ~* $1 AND source_ref !~* $2
			  ORDER BY source_ref, line_start, id`,
			[String.raw`\.(ts|js|mjs|mts|svelte|py|go|rs|cpp|cc|h)$`, String.raw`(backup|\.docker-build|archive|node_modules|\.spec\.|\.test\.)`],
		)).rows;
	} finally {
		await client.end();
	}

	const vocabulary = buildVocabulary(rows);
	const { picked, candidates } = proposePairs(chunks, vocabulary, limit);

	const header = 'pair_id,label,library,video,start_seconds,matched_names,said,source_ref,line,code';
	const lines = picked.map((pair, i) => {
		const words = pair.chunk.transcript_text.split(/\s+/);
		const said = words.slice(Math.max(0, pair.wordIndex - 25), pair.wordIndex + 40).join(' ');
		return [i + 1, '', pair.chunk.library, pair.chunk.title, Math.floor(pair.chunk.start_ms / 1000),
			[...pair.names].slice(0, 6).join(' '), said, pair.row.source_ref, pair.row.line_start, pair.row.excerpt]
			.map(cell).join(',');
	});
	mkdirSync(dirname(resolve(sheet)), { recursive: true });
	writeFileSync(sheet, `${[header, ...lines].join('\n')}\n`, { flag: 'wx' });

	const receipt = {
		writesPerformed: false, pairsAre: 'PROPOSALS_NOT_REVIEWED', transcriptChunks: chunks.length,
		codeChunks: rows.length, terms: vocabulary.size, transcriptChunksWithAMatch: candidates,
		sheetRows: picked.length, sheetRowsWithTwoOrMoreTerms: picked.filter((p) => p.terms.size > 1).length, sheet,
	};
	writeFileSync(`${sheet}.receipt.json`, JSON.stringify(receipt, null, 2));
	console.log(JSON.stringify(receipt, null, 2));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
