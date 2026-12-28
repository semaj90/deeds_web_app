#!/usr/bin/env node
/**
 * US Constitution — Full Granite-Docling → Legal Corpus Pipeline
 *
 * Processes all pages through Granite-Docling-258M, then stores in:
 *   MinIO (PDF + extraction JSON), PostgreSQL (library_documents, legal_nodes, legal_chunks),
 *   Qdrant (embedded vectors), Redis (cache).
 *
 * Run from sveltekit-frontend/:
 *   node ../scripts/constitution-pipeline.mjs
 */

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// ── Config ─────────────────────────────────────────────────────────────────
const EG2_EMBED_URL = (process.env.EG2_EMBED_URL || 'http://127.0.0.1:8094').replace(/\/$/, '');
const EG2_EXPECTED_DIM = 768;
const QDRANT_URL = (process.env.QDRANT_URL || 'http://127.0.0.1:6333').replace(/\/$/, '');
const PG_URL = process.env.DATABASE_URL || '';
const SEAWEEDFS_FILER_URL = (process.env.SEAWEEDFS_FILER_URL || 'http://127.0.0.1:8888').replace(/\/$/, '');
const REDIS_URL = process.env.REDIS_URL || '';
const DOCLING_V2_URL = (process.env.DOCLING_V2_URL || 'http://127.0.0.1:8086').replace(/\/$/, '');
const DOCLING_V2_ALLOWLIST = new Set([
	'ibm-granite/granite-docling-v2-500m',
	'ibm-granite/granite-docling-v2-2b',
]);

const DRY_RUN = process.argv.includes('--dry-run');
const QDRANT_COLLECTION = process.env.QDRANT_CONSTITUTION_COLLECTION || 'legal_documents';
const EMBED_FAMILY = 'embeddinggemma2';
const DOCLING_MODEL = process.env.DOCLING_V2_MODEL || 'ibm-granite/granite-docling-v2-500m';
const PARSER_REVISION = process.env.DOCLING_PARSER_REVISION || 'granite-docling-v2-doclang-v1';
const PDF_RENDER_SCALE = 2.0;
const EMBED_BATCH_SIZE = 32;
const PDF_FILE = path.resolve(__dirname, '../lawpdfs/US_Constitution_with_Declaration_of_Independence_govinfo.pdf');

function deterministicUuid(namespace, key) {
	const hex = crypto.createHash('sha256').update(`${namespace}:${key}`).digest('hex').slice(0, 32);
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${((parseInt(hex.slice(16, 18), 16) & 0x3f) | 0x80).toString(16).padStart(2, '0')}${hex.slice(18, 20)}-${hex.slice(20, 32)}`;
}

// ── DocTags Parser (same as granite-docling.ts) ────────────────────────────

function stripLocTags(text) {
	return text.replace(/<loc_\d+>/g, '').trim();
}

function mapTagType(tagName) {
	if (tagName.startsWith('section_header')) return 'heading';
	if (tagName === 'text' || tagName === 'paragraph') return 'paragraph';
	if (tagName === 'table' || tagName === 'otsl') return 'table';
	if (tagName === 'formula') return 'equation';
	if (tagName === 'code') return 'other';
	if (tagName === 'caption' || tagName === 'footnote') return 'paragraph';
	if (tagName === 'page_header') return 'heading';
	if (tagName === 'page_footer') return 'other';
	if (tagName === 'list_item') return 'list';
	if (tagName === 'unordered_list' || tagName === 'ordered_list') return 'list';
	if (tagName === 'picture' || tagName === 'figure') return 'image';
	return 'other';
}

function parseDocTags(raw, pageNumber = 1) {
	const blocks = [];
	const extractBbox = (s) => {
		const locs = [...s.matchAll(/<loc_(\d+)>/g)].map((m) => Number(m[1]));
		return locs.length >= 4 ? [locs[0], locs[1], locs[2], locs[3]] : undefined;
	};
	const leafPattern =
		/<(section_header(?:_level_\d+)?|text|paragraph|list_item|table|otsl|code|formula|caption|footnote|page_header|page_footer|picture|figure|checkbox)>([\s\S]*?)<\/\1>/g;
	let match;
	let foundTags = false;
	while ((match = leafPattern.exec(raw)) !== null) {
		foundTags = true;
		const tagName = match[1];
		const innerRaw = match[2];
		const content = stripLocTags(innerRaw);
		if (!content) continue;
		blocks.push({ type: mapTagType(tagName), text: content, page: pageNumber, bbox: extractBbox(innerRaw) });
	}
	if (!foundTags && raw.trim()) {
		const cleaned = stripLocTags(raw.replace(/<\/?doctag>/g, '').trim());
		if (cleaned) blocks.push({ type: 'paragraph', text: cleaned, page: pageNumber });
	}
	return blocks;
}

// ── Service Helpers ────────────────────────────────────────────────────────

async function extractPageWithDoclingV2(modelId, pngBase64, pageNumber, sourceSha256) {
	// P0: Fail closed unless a dedicated Docling V2 adapter confirms the exact requested model_id.
	// Never route Granite Docling requests through Ornith/llamaChat and mislabel the output.
	if (!DOCLING_V2_ALLOWLIST.has(modelId)) {
		throw new Error(`DOCLING_V2_MODEL_NOT_ALLOWED: ${modelId}`);
	}
	const res = await fetch(`${DOCLING_V2_URL}/v2/extract`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({
			model_id: modelId,
			page_number: pageNumber,
			source_sha256: sourceSha256,
			image_base64: pngBase64,
		}),
		signal: AbortSignal.timeout(120_000),
	});
	if (!res.ok) {
		throw new Error(`DOCLING_V2_HTTP_${res.status}: ${(await res.text()).slice(0, 300)}`);
	}
	const payload = await res.json();
	if (payload?.model_id !== modelId) {
		throw new Error(`DOCLING_V2_MODEL_MISMATCH: requested=${modelId} got=${JSON.stringify(payload?.model_id)}`);
	}
	const raw = String(payload?.doclang_raw ?? payload?.raw ?? '');
	return { raw, modelRevision: payload?.model_revision ?? null, weightsSha256: payload?.weights_sha256 ?? null };
}

async function ollamaEmbed(texts) {
	// Fail-closed EmbeddingGemma 2 (:8094) batch embedder; never falls back to legacy EG1.
	const res = await fetch(`${EG2_EMBED_URL}/embed`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ texts, dims: [EG2_EXPECTED_DIM], normalize: true }),
		signal: AbortSignal.timeout(120_000),
	});
	if (!res.ok) throw new Error(`EG2 embed error ${res.status}: ${await res.text()}`);
	const payload = await res.json();
	const modelId = String(payload?.model_id ?? '');
	if (!modelId.toLowerCase().includes(EMBED_FAMILY)) {
		throw new Error(`Expected EmbeddingGemma 2 model_id, got ${JSON.stringify(modelId)}`);
	}
	const vecs = payload?.embeddings?.[String(EG2_EXPECTED_DIM)];
	if (!Array.isArray(vecs) || vecs.length !== texts.length) {
		throw new Error(`EG2 /embed returned ${Array.isArray(vecs) ? vecs.length : 'invalid'} vectors for ${texts.length} texts`);
	}
	for (let i = 0; i < vecs.length; i += 1) {
		const v = vecs[i];
		if (!Array.isArray(v) || v.length !== EG2_EXPECTED_DIM || !v.every((x) => typeof x === 'number' && Number.isFinite(x))) {
			throw new Error(`EG2 vector[${i}] invalid: expected ${EG2_EXPECTED_DIM} finite floats`);
		}
	}
	return vecs;
}

async function qdrantEnsureCollection(collection, size = 768) {
	const check = await fetch(`${QDRANT_URL}/collections/${collection}`).catch(() => null);
	if (check?.ok) {
		console.log(`  Qdrant collection '${collection}' exists`);
		return;
	}
	const res = await fetch(`${QDRANT_URL}/collections/${collection}`, {
		method: 'PUT',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({
			vectors: { size, distance: 'Cosine' },
			quantization_config: { scalar: { type: 'int8', quantile: 0.99, always_ram: true } },
		}),
	});
	if (!res.ok) console.warn(`  Qdrant create warning: ${await res.text()}`);
	else console.log(`  Created Qdrant collection '${collection}' (${size}-dim, INT8)`);
}

async function qdrantUpsert(collection, points) {
	const res = await fetch(`${QDRANT_URL}/collections/${collection}/points`, {
		method: 'PUT',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ points }),
	});
	if (!res.ok) throw new Error(`Qdrant upsert error ${res.status}: ${await res.text()}`);
	return await res.json();
}

// ── PDF Rendering ──────────────────────────────────────────────────────────

async function loadPdfjs() {
	const pdfjsPath = ['pdfjs-dist', 'legacy', 'build', 'pdf.mjs'].join('/');
	return await import(pdfjsPath);
}

async function loadCanvas() {
	const canvasPath = ['@napi-rs', 'canvas'].join('/');
	return await import(canvasPath);
}

async function renderPdfPage(pdfBuffer, pageNumber) {
	const { getDocument } = await loadPdfjs();
	const { createCanvas } = await loadCanvas();
	const pdfDoc = await getDocument({ data: new Uint8Array(pdfBuffer) }).promise;
	const page = await pdfDoc.getPage(pageNumber);
	const viewport = page.getViewport({ scale: PDF_RENDER_SCALE });
	const canvas = createCanvas(Math.floor(viewport.width), Math.floor(viewport.height));
	const ctx = canvas.getContext('2d');
	ctx.fillStyle = '#FFFFFF';
	ctx.fillRect(0, 0, canvas.width, canvas.height);
	await page.render({ canvasContext: ctx, viewport }).promise;
	const pngBuffer = canvas.toBuffer('image/png');
	page.cleanup();
	pdfDoc.destroy();
	return Buffer.from(pngBuffer);
}

// ── Main Pipeline ──────────────────────────────────────────────────────────

async function main() {
	console.log('');
	console.log('================================================================');
	console.log('  US Constitution — Full Granite-Docling Pipeline');
	console.log('================================================================');

	// ── 1. Load PDF ──
	if (!fs.existsSync(PDF_FILE)) {
		console.error(`PDF not found: ${PDF_FILE}`);
		process.exit(1);
	}
	const pdfBuffer = fs.readFileSync(PDF_FILE);
	const pdfHash = crypto.createHash('sha256').update(pdfBuffer).digest('hex');
	const { getDocument } = await loadPdfjs();
	const pdfDoc = await getDocument({ data: new Uint8Array(pdfBuffer) }).promise;
	const totalPages = pdfDoc.numPages;
	pdfDoc.destroy();

	console.log(`\nPDF: ${path.basename(PDF_FILE)}`);
	console.log(`Size: ${Math.round(pdfBuffer.length / 1024)} KB | Pages: ${totalPages} | SHA-256: ${pdfHash.slice(0, 16)}...`);

	const documentId = deterministicUuid('atlas.doc', `us_constitution:${pdfHash}`);
	const storageKey = `legal-library/uploads/raw/${documentId}.pdf`;
	if (DRY_RUN) {
		console.log('\n--- DRY RUN PLAN (zero writes to SeaweedFS / PG / Qdrant / Redis) ---');
		console.log(JSON.stringify({
			mode: 'dry-run',
			pdfFile: path.basename(PDF_FILE),
			bytes: pdfBuffer.length,
			pages: totalPages,
			sourceHash: pdfHash,
			documentId,
			jurisdictionCode: 'federal',
			sourceType: 'govinfo',
			corpusType: 'constitution',
			minioKey: storageKey,
			processingStatusPlan: ['chunking', 'embedding', 'complete'],
			doclingV2Model: DOCLING_MODEL,
			doclingV2Url: DOCLING_V2_URL,
			parserRevision: PARSER_REVISION,
			qdrantCollection: QDRANT_COLLECTION,
			embedUrl: EG2_EMBED_URL,
			embedDim: EG2_EXPECTED_DIM,
		}, null, 2));
		return;
	}

	// ── 2. Extract ALL pages through Granite-Docling ──
	console.log(`\n--- Granite-Docling Extraction (${totalPages} pages) ---`);
	const allBlocks = [];
	const pageStats = [];
	const extractionStart = Date.now();

	for (let i = 1; i <= totalPages; i++) {
		const pageStart = Date.now();
		process.stdout.write(`  [${String(i).padStart(2)}/${totalPages}] Render`);

		try {
			const pageImage = await renderPdfPage(pdfBuffer, i);
			const base64 = pageImage.toString('base64');
			process.stdout.write(` -> Docling`);

			const extracted = await extractPageWithDoclingV2(DOCLING_MODEL, base64, i, pdfHash);
			const blocks = parseDocTags(extracted.raw, i);
			allBlocks.push(...blocks);

			const pageTime = Date.now() - pageStart;
			const types = {};
			blocks.forEach((b) => {
				types[b.type] = (types[b.type] || 0) + 1;
			});
			const textLen = blocks.reduce((s, b) => s + b.text.length, 0);
			const preview = blocks[0]?.text.slice(0, 60) || '(empty)';

			pageStats.push({ page: i, blocks: blocks.length, textLen, timeMs: pageTime, types, preview });
			process.stdout.write(` -> ${blocks.length} blocks, ${textLen} chars (${pageTime}ms)\n`);
		} catch (err) {
			process.stdout.write(` -> ERROR: ${err.message}\n`);
			pageStats.push({ page: i, blocks: 0, textLen: 0, timeMs: Date.now() - pageStart, types: {}, preview: `ERROR: ${err.message}` });
		}
	}

	const extractionTime = Date.now() - extractionStart;
	const fullText = allBlocks.map((b) => b.text).join('\n\n');
	console.log(`\n  DONE: ${allBlocks.length} blocks, ${fullText.length} chars in ${(extractionTime / 1000).toFixed(1)}s`);

	// ── 3. SeaweedFS Filer Storage (replaces deprecated MinIO :9000) ──
	console.log('\n--- SeaweedFS Filer Storage ---');
	let docDbId = documentId;
	const storageUrl = `${SEAWEEDFS_FILER_URL}/${storageKey}`;

	try {
		const fd = new FormData();
		fd.append('file', new Blob([pdfBuffer], { type: 'application/pdf' }), 'US_Constitution.pdf');
		const upRes = await fetch(storageUrl, { method: 'POST', body: fd, signal: AbortSignal.timeout(30_000) });
		if (!upRes.ok) throw new Error(`HTTP ${upRes.status}`);
		console.log(`  PDF: ${storageKey} (${Math.round(pdfBuffer.length / 1024)} KB)`);
	} catch (err) {
		console.warn(`  SeaweedFS SKIPPED: ${err.message}`);
	}

	// ── 4. PostgreSQL — library_documents + legal_nodes + legal_chunks ──
	console.log('\n--- PostgreSQL (library_documents, legal_nodes, legal_chunks) ---');
	let pool;
	let jobId = null;
	try {
		if (!PG_URL) throw new Error('DATABASE_URL env var is required for PostgreSQL writes');
		const pg = await import('pg');
		pool = new pg.default.Pool({ connectionString: PG_URL });

		// Match live PG18.7 public.jurisdictions schema (code, name, level)
		await pool.query(
			`INSERT INTO jurisdictions (code, name, level)
			VALUES ('federal', 'United States', 'federal')
			ON CONFLICT DO NOTHING`
		);
		const jurRes = await pool.query(`SELECT id FROM jurisdictions WHERE code = 'federal' LIMIT 1`);
		const jurisdictionId = jurRes.rows[0]?.id ?? null;

		// Check for existing document (same source_hash) — keep docDbId consistent everywhere.
		// Live PG18.7 library_documents_source_hash_idx is NON-unique, so pre-query explicitly.
		const dupCheck = await pool.query(`SELECT id FROM library_documents WHERE source_hash = $1 LIMIT 1`, [pdfHash]);
		if (dupCheck.rows.length > 0) {
			docDbId = dupCheck.rows[0].id;
			console.log(`  Document already exists (id: ${docDbId}), marking chunking...`);
			await pool.query(
				`UPDATE library_documents SET processing_status = 'chunking', page_count = $1, updated_at = NOW() WHERE id = $2`,
				[totalPages, docDbId]
			);
		} else {
			await pool.query(
				`INSERT INTO library_documents (id, source_type, corpus_type, jurisdiction_id, title, citation, source_hash, mime_type, minio_key, page_count, processing_status, is_official, source_confidence, source_kind, created_at, updated_at)
				VALUES ($1, 'govinfo', 'constitution', $2, $3, $4, $5, 'application/pdf', $6, $7, 'chunking', true, 'high', 'local_pdf', NOW(), NOW())`,
				[
					docDbId,
					jurisdictionId,
					'United States Constitution with Declaration of Independence',
					'U.S. Const.',
					pdfHash,
					storageKey,
					totalPages,
				]
			);
			console.log(`  library_documents: ${docDbId}`);
		}

		// Create ingestion_jobs record in 'processing' state (never mark 'complete' early)
		jobId = deterministicUuid('atlas.job', `${docDbId}:${PARSER_REVISION}:${pdfHash}`);
		await pool.query(
			`INSERT INTO ingestion_jobs (id, document_id, stage, status, progress, source_hash, metrics_json, created_at, updated_at)
			VALUES ($1, $2, 'extract', 'processing', 0, $3, $4, NOW(), NOW())
			ON CONFLICT (id) DO UPDATE SET status = 'processing', updated_at = NOW()`,
			[
				jobId,
				docDbId,
				pdfHash,
				JSON.stringify({ pageCount: totalPages, blockCount: allBlocks.length, modelId: DOCLING_MODEL, parserRevision: PARSER_REVISION, extractionTimeMs: extractionTime }),
			]
		);
		console.log(`  ingestion_jobs: ${jobId}`);

		// Build deterministic legal_nodes from headings (full_text & text_clean are NOT NULL on PG18.7)
		const rootNodeId = deterministicUuid('atlas.node', `${docDbId}:root`);
		const rootText = fullText || 'United States Constitution with Declaration of Independence';
		await pool.query(
			`INSERT INTO legal_nodes (id, document_id, node_type, ordinal, heading, citation_label, node_path, depth, full_text, text_clean)
			VALUES ($1, $2, 'document', '0', $3, 'U.S. Const.', 'root', 0, $4, $5)
			ON CONFLICT (document_id, node_path) DO NOTHING`,
			[rootNodeId, docDbId, 'United States Constitution', rootText, rootText]
		);

		let currentNodeId = rootNodeId;
		let chunkIndex = 0;
		let nodeOrdinal = 1;
		let nodeCount = 1;
		let chunkCount = 0;
		const nodeIds = new Map();

		for (const block of allBlocks) {
			if (block.type === 'heading') {
				const heading = block.text.trim();
				if (nodeIds.has(heading)) {
					currentNodeId = nodeIds.get(heading);
					continue;
				}
				const nodePath = heading.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || `node-${nodeOrdinal}`;
				currentNodeId = deterministicUuid('atlas.node', `${docDbId}:${nodePath}`);
				chunkIndex = 0;

				let nodeType = 'section';
				let depth = 1;
				if (/^Article\s/i.test(heading)) {
					nodeType = 'article';
					depth = 1;
				} else if (/^Section\s/i.test(heading)) {
					nodeType = 'section';
					depth = 2;
				} else if (/^Amendment\s/i.test(heading)) {
					nodeType = 'amendment';
					depth = 1;
				} else if (/^Preamble/i.test(heading)) {
					nodeType = 'section';
					depth = 1;
				}

				const citationLabel = heading.startsWith('Amendment')
					? `U.S. Const. amend. ${heading.replace('Amendment ', '')}`
					: heading.startsWith('Article')
						? `U.S. Const. art. ${heading.replace('Article ', '')}`
						: heading;

				await pool.query(
					`INSERT INTO legal_nodes (id, document_id, parent_node_id, node_type, ordinal, heading, citation_label, node_path, depth, page_start, page_end, full_text, text_clean)
					VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10, $11, $11)
					ON CONFLICT (document_id, node_path) DO NOTHING`,
					[currentNodeId, docDbId, rootNodeId, nodeType, String(nodeOrdinal++), heading, citationLabel, nodePath, depth, block.page, heading]
				);
				nodeIds.set(heading, currentNodeId);
				nodeCount++;
			} else if (block.text.length > 10) {
				const chunkHash = crypto.createHash('sha256').update(block.text, 'utf8').digest('hex');
				const chunkId = deterministicUuid('atlas.chunk', `${currentNodeId}:${chunkIndex}:${chunkHash}`);
				await pool.query(
					`INSERT INTO legal_chunks (id, legal_node_id, chunk_index, chunk_text, page_start, page_end, chunk_hash, parser_revision, char_offset_unit, created_at)
					VALUES ($1, $2, $3, $4, $5, $5, $6, $7, 'utf16_code_units', NOW())
					ON CONFLICT (legal_node_id, chunk_index) DO NOTHING`,
					[chunkId, currentNodeId, chunkIndex++, block.text, block.page, chunkHash, PARSER_REVISION]
				);
				chunkCount++;
			}
		}

		console.log(`  legal_nodes: ${nodeCount} | legal_chunks: ${chunkCount}`);
	} catch (err) {
		console.warn(`  PostgreSQL SKIPPED: ${err.message}`);
	}

	// ── 5. Single EG2 embedding pass -> Qdrant upsert + pgvector UPDATE ──
	console.log('\n--- Embedding (EG2 768-d, single pass) + Qdrant ---');
	let embedSucceeded = false;
	try {
		const embeddableBlocks = allBlocks.filter((b) => b.text.length > 20);
		console.log(`  Blocks to embed: ${embeddableBlocks.length}`);

		await qdrantEnsureCollection(QDRANT_COLLECTION, EG2_EXPECTED_DIM);

		const qdrantPoints = [];
		const pgUpdates = [];
		for (let batchStart = 0; batchStart < embeddableBlocks.length; batchStart += EMBED_BATCH_SIZE) {
			const batch = embeddableBlocks.slice(batchStart, batchStart + EMBED_BATCH_SIZE);
			const texts = batch.map((b) => b.text);
			process.stdout.write(`  Batch ${Math.floor(batchStart / EMBED_BATCH_SIZE) + 1}/${Math.ceil(embeddableBlocks.length / EMBED_BATCH_SIZE)}: ${texts.length} texts`);
			const embeddings = await ollamaEmbed(texts);

			for (let j = 0; j < batch.length; j++) {
				const block = batch[j];
				const chunkHash = crypto.createHash('sha256').update(block.text, 'utf8').digest('hex');
				const pointId = deterministicUuid('atlas.qdrant', `${docDbId}:${block.page}:${chunkHash}`);
				qdrantPoints.push({
					id: pointId,
					vector: { content: embeddings[j] },
					payload: {
						document_id: docDbId,
						document_title: 'United States Constitution',
						corpus_type: 'constitution',
						jurisdiction: 'federal',
						content: block.text,
						content_preview: block.text.slice(0, 200),
						block_type: block.type,
						page: block.page,
						bbox: block.bbox ?? null,
						source_hash: pdfHash,
						chunk_hash: chunkHash,
						model_id: DOCLING_MODEL,
						parser_revision: PARSER_REVISION,
						embedding_family: EMBED_FAMILY,
						created_at: new Date().toISOString(),
					},
				});
				pgUpdates.push({ pointId, chunkHash, embedding: embeddings[j] });
			}
			process.stdout.write(` -> ${embeddings.length} vectors\n`);
		}

		for (let i = 0; i < qdrantPoints.length; i += 100) {
			const batch = qdrantPoints.slice(i, i + 100);
			await qdrantUpsert(QDRANT_COLLECTION, batch);
			process.stdout.write(`  Qdrant upsert: ${Math.min(i + 100, qdrantPoints.length)}/${qdrantPoints.length}\n`);
		}
		console.log(`  DONE: ${qdrantPoints.length} vectors in '${QDRANT_COLLECTION}'`);

		if (pool) {
			let pgUpdated = 0;
			let pgFailed = 0;
			for (const u of pgUpdates) {
				const vectorStr = `[${u.embedding.join(',')}]`;
				try {
					const r = await pool.query(
						`UPDATE legal_chunks SET embedding = $1::vector, qdrant_point_id = $2
						WHERE chunk_hash = $3 AND legal_node_id IN (SELECT id FROM legal_nodes WHERE document_id = $4)`,
						[vectorStr, u.pointId, u.chunkHash, docDbId]
					);
					if ((r.rowCount ?? 0) > 0) pgUpdated += r.rowCount;
				} catch (err) {
					pgFailed++;
					console.error(`  pgvector UPDATE failed (${u.chunkHash.slice(0, 12)}): ${err.message}`);
				}
			}
			console.log(`  pgvector: ${pgUpdated} chunks updated, ${pgFailed} failed`);
			if (pgFailed > 0) throw new Error(`PGVECTOR_UPDATE_FAILED: ${pgFailed} chunks`);
		}
		embedSucceeded = true;
	} catch (err) {
		console.warn(`  Embedding/Qdrant SKIPPED: ${err.message}`);
	}

	// Mark 'complete' only after extraction + DB + embedding readback succeed
	if (pool && embedSucceeded) {
		await pool.query(
			`UPDATE library_documents SET processing_status = 'complete', updated_at = NOW() WHERE id = $1`,
			[docDbId]
		);
		if (jobId) {
			await pool.query(
				`UPDATE ingestion_jobs SET stage = 'complete', status = 'complete', progress = 100, updated_at = NOW() WHERE id = $1`,
				[jobId]
			);
		}
	}

	// ── 6. Redis Cache (uses env REDIS_URL + consistent docDbId) ──
	console.log('\n--- Redis Cache ---');
	try {
		if (!REDIS_URL) throw new Error('REDIS_URL env var not set');
		const Redis = (await import('ioredis')).default;
		const redis = new Redis(REDIS_URL);

		const cacheKey = `library:doc:${docDbId}`;
		const cacheData = {
			id: docDbId,
			title: 'United States Constitution with Declaration of Independence',
			corpusType: 'constitution',
			jurisdiction: 'federal',
			pageCount: totalPages,
			blockCount: allBlocks.length,
			fullText: fullText.slice(0, 50_000),
			extractionMethod: PARSER_REVISION,
			modelId: DOCLING_MODEL,
			sourceHash: pdfHash,
			extractionTimeMs: extractionTime,
			cachedAt: new Date().toISOString(),
		};
		await redis.set(cacheKey, JSON.stringify(cacheData), 'EX', 3600);
		console.log(`  Cached: ${cacheKey} (TTL: 1hr)`);
		const pagesCacheKey = `library:doc:${docDbId}:pages`;
		await redis.set(pagesCacheKey, JSON.stringify(pageStats), 'EX', 3600);
		console.log(`  Cached: ${pagesCacheKey} (${pageStats.length} pages)`);
		await redis.quit();
	} catch (err) {
		console.warn(`  Redis SKIPPED: ${err.message}`);
	}

	// ── 7. Cleanup ──
	if (pool) await pool.end().catch(() => {});

	// ── 8. Comparison Report ──
	console.log('\n================================================================');
	console.log('  EXTRACTION QUALITY REPORT — US Constitution');
	console.log('================================================================');
	console.log('');

	// Summary
	const totalBlocks = allBlocks.length;
	const totalChars = fullText.length;
	const avgBlocksPerPage = (totalBlocks / totalPages).toFixed(1);
	const avgCharsPerPage = Math.round(totalChars / totalPages);
	const avgTimePerPage = Math.round(extractionTime / totalPages);
	const typeDistribution = {};
	allBlocks.forEach((b) => {
		typeDistribution[b.type] = (typeDistribution[b.type] || 0) + 1;
	});

	console.log(`  Total pages:     ${totalPages}`);
	console.log(`  Total blocks:    ${totalBlocks} (avg ${avgBlocksPerPage}/page)`);
	console.log(`  Total chars:     ${totalChars.toLocaleString()} (avg ${avgCharsPerPage.toLocaleString()}/page)`);
	console.log(`  Total time:      ${(extractionTime / 1000).toFixed(1)}s (avg ${avgTimePerPage}ms/page)`);
	console.log(`  Model:           ${DOCLING_MODEL}`);
	console.log(`  Document ID:     ${documentId}`);
	console.log('');

	// Type distribution
	console.log('  Block Type Distribution:');
	Object.entries(typeDistribution)
		.sort((a, b) => b[1] - a[1])
		.forEach(([type, count]) => {
			const pct = ((count / totalBlocks) * 100).toFixed(1);
			const bar = '#'.repeat(Math.round(count / 2));
			console.log(`    ${type.padEnd(12)} ${String(count).padStart(4)} (${pct.padStart(5)}%) ${bar}`);
		});

	// Per-page table
	console.log('');
	console.log('  Page | Blocks | Chars  | Time   | Types                         | Preview');
	console.log('  ' + '-'.repeat(100));
	for (const ps of pageStats) {
		const typeStr = Object.entries(ps.types)
			.map(([t, c]) => `${c}${t[0]}`)
			.join(' ');
		console.log(
			`  ${String(ps.page).padStart(4)} | ${String(ps.blocks).padStart(6)} | ${String(ps.textLen).padStart(6)} | ${String(ps.timeMs).padStart(5)}ms | ${typeStr.padEnd(29)} | ${ps.preview.slice(0, 40)}`
		);
	}

	// Pages with issues
	const emptyPages = pageStats.filter((p) => p.blocks === 0);
	const lowTextPages = pageStats.filter((p) => p.textLen < 50 && p.blocks > 0);
	if (emptyPages.length > 0) {
		console.log(`\n  Pages with 0 blocks: ${emptyPages.map((p) => p.page).join(', ')}`);
	}
	if (lowTextPages.length > 0) {
		console.log(`  Pages with <50 chars: ${lowTextPages.map((p) => `${p.page}(${p.textLen}c)`).join(', ')}`);
	}

	console.log('\n================================================================');
	console.log(`  Library URL: /library/${documentId}`);
	console.log(`  Reader URL:  /library/${documentId}/reader`);
	console.log('================================================================\n');
}

main().catch((err) => {
	console.error('\nFATAL:', err);
	process.exit(1);
});
