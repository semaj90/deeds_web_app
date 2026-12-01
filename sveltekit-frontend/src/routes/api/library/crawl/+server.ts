/**
 * POST /api/library/crawl
 *
 * Crawl one or more URLs → chunk → embed → upsert into library corpus (Qdrant +
 * library_documents DB rows).  Mirrors the PDF ingestion pipeline but for web content.
 *
 * corpusType 'docs'  → stored with schema-safe source_type='upload' and
 *                       source_kind='web_docs' + corpus_type='treatise'
 *                       (dev docs, API references — separated from legal corpus)
 * corpusType 'legal' → stored with corpus_type='statute'/'regulation'/etc.
 *
 * Uses existing /api/web/crawl proxy (langextract → fallback) for extraction,
 * then chunks + embeds exactly like ingestion-worker.ts.
 */

import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { z } from 'zod';
import { randomUUID, createHash } from 'crypto';
import { pool } from '$lib/server/db/client';
import { getFile, getMinioClient } from '$lib/server/minio-client.js';
import { generateEmbeddings } from '$lib/server/grpc/embedding-client.js';
import { qdrant } from '$lib/server/vector/qdrant-manager.js';
import { validateExternalUrl } from '$lib/server/security/url-validator.js';
import {
	classifyWebEvidenceProposalV1,
	fetchWebEvidenceFromSidecar,
} from '$lib/server/ldr/web-evidence-sidecar-client.js';

// ── Schema ────────────────────────────────────────────────────────────────────

const crawlSchema = z.object({
	urls: z.array(z.string().url()).min(1).max(20),
	corpusType: z
		.enum(['constitution', 'statute', 'regulation', 'bill', 'case', 'glossary', 'treatise', 'other', 'docs'])
		.default('treatise'),
	jurisdiction: z.string().max(50).default('federal'),
	/** When true, skip URLs whose source_hash is already in DB */
	skipDuplicates: z.boolean().default(true),
	provider: z.enum(['beautifulsoup', 'firecrawl']).default('beautifulsoup'),
});

// Two separate domains. corpusType 'docs' is Parent Atlas coding material; everything else is public law.
// Private case evidence (bucket legal-evidence, collection legal_documents) is never written here.
// Collections come from scripts/atlas/prepare-web-documents-collection-v1.mjs; while missing, writes accept 0
// points and the page fails. Buckets are never created by this route.
const WEB_TARGETS = {
	coding: { domain: 'parent_atlas_coding', bucket: 'parent-atlas-corpus', collection: 'parent_atlas_web_documents_768_v1' },
	legal: { domain: 'legal_public_law', bucket: 'legal-corpus', collection: 'legal_web_documents_768_v1' },
} as const;
const CHUNK_MAX_CHARS = 1200;
const EMBED_BATCH     = 16;

// ── Simple paragraph chunker (shared logic with ingest-codebase-docs) ─────────

function chunkText(text: string): Array<{ text: string; index: number }> {
	const paragraphs = text.split(/\n\n+/);
	const chunks: Array<{ text: string; index: number }> = [];
	let idx = 0;
	let current = '';

	for (const para of paragraphs) {
		if ((current + para).length > CHUNK_MAX_CHARS && current.length > 0) {
			if (current.trim().length > 30) chunks.push({ text: current.trim(), index: idx++ });
			current = para;
		} else {
			current += (current ? '\n\n' : '') + para;
		}
	}
	if (current.trim().length > 30) chunks.push({ text: current.trim(), index: idx });
	return chunks;
}

// Legacy DB columns still say `minio_key`, but this route is SeaweedFS-first:
// store a SeaweedFS/S3-compatible object key here until the schema is renamed.
function buildWebSeaweedObjectKey(hash: string, url: string): string {
	const hostname = new URL(url).hostname.replace(/[^a-zA-Z0-9.-]+/g, '-');
	return `web-crawl/${hostname}/${hash}.txt`;
}

// ── Jurisdiction lookup (cached per request) ──────────────────────────────────

async function getJurisdictionId(code: string): Promise<number | null> {
	const res = await pool.query(`SELECT id FROM jurisdictions WHERE code = $1 LIMIT 1`, [code]);
	return res.rows[0]?.id ?? null;
}

// ── Main handler ──────────────────────────────────────────────────────────────

export const POST: RequestHandler = async ({ request, locals }) => {
	if (!locals.user?.id) return json({ error: 'Unauthorized' }, { status: 401 });

	const raw = await request.json().catch(() => null);
	const parsed = crawlSchema.safeParse(raw);
	if (!parsed.success)
		return json({ error: parsed.error.issues[0]?.message }, { status: 400 });

	const { urls, corpusType, jurisdiction, skipDuplicates, provider } = parsed.data;

	// SSRF check every URL
	for (const url of urls) {
		const check = validateExternalUrl(url);
		if (!check.valid) return json({ error: `SSRF: ${url} — ${check.error}` }, { status: 400 });
	}

	const target = corpusType === 'docs' ? WEB_TARGETS.coding : WEB_TARGETS.legal;
	const jurisdictionId = await getJurisdictionId(jurisdiction);

	const result = {
		created: 0,
		skipped: 0,
		failed:  0,
		items: [] as Array<{
			url: string;
			status: 'created' | 'skipped' | 'failed';
			documentId?: string;
			chunks?: number;
			sourceRevision?: string;
			provider?: string;
			taxonomyStatus?: 'PROPOSAL_ONLY' | 'UNAVAILABLE';
			error?: string;
		}>,
	};

	for (const url of urls) {
		let documentId: string | undefined;
		try {
			// 1. Fetch through 8095 /evidence/web, which returns a content-derived source revision.
			// Overlap 0 so the joined chunks do not repeat text. No unversioned fallback.
			const crawled = await fetchWebEvidenceFromSidecar(url, {
				maximumChunks: 40,
				maximumChars: 20_000,
				overlapChars: 0,
				provider,
			});
			if (!crawled) throw new Error('Web evidence unavailable from the parser service');
			if (crawled.truncated) throw new Error('Page too long to capture completely');

			const text  = (crawled.text ?? '').trim();
			const title = (crawled.title || new URL(url).hostname) + ' — ' + new URL(url).pathname;
			if (text.length < 50) throw new Error('Extracted text too short');
			const taxonomyProposal = await classifyWebEvidenceProposalV1({
				url: crawled.url,
				title,
				text,
				sourceRevision: crawled.sourceRevision,
			});

			const hash = createHash('sha256').update(text).digest('hex');
			const objectStorageKey = buildWebSeaweedObjectKey(hash, url);

			// 2. Dedup
			if (skipDuplicates) {
				const existing = await pool.query(
					// A failed earlier attempt must not block a retry.
					`SELECT id FROM library_documents WHERE source_hash = $1 AND processing_status = 'complete' AND source_kind = $2 LIMIT 1`,
					[hash, corpusType === 'docs' ? 'web_docs' : 'web_legal']
				);
				if (existing.rows[0]) {
					result.skipped++;
					result.items.push({ url, status: 'skipped', documentId: existing.rows[0].id });
					continue;
				}
			}

			// Store the captured text and read it back before any row points at it. The key is content-addressed,
			// so a retry rewrites the same bytes. This is the parsed text, not the original HTML.
			// uploadFile()/putObject() create missing buckets, so use the client directly.
			const storage = getMinioClient();
			if (!(await storage.bucketExists(target.bucket))) {
				throw new Error(`Storage bucket ${target.bucket} does not exist`);
			}
			const body = Buffer.from(text, 'utf8');
			await storage.putObject(target.bucket, objectStorageKey, body, body.length, {
				'Content-Type': 'text/plain; charset=utf-8',
			});
			const stored = await getFile(target.bucket, objectStorageKey);
			if (createHash('sha256').update(stored).digest('hex') !== hash) {
				throw new Error('Stored page text failed readback verification');
			}

			documentId = randomUUID();
			const versionId  = randomUUID();
			const rootNodeId = randomUUID();
			const dbCorpus   = corpusType === 'docs' ? 'treatise' : corpusType;

			// 3. library_documents row
			await pool.query(
				`INSERT INTO library_documents
				   (id, source_type, corpus_type, jurisdiction_id, title, short_title,
				    source_hash, official_url, minio_key, minio_key_normalized, mime_type,
				    source_kind, is_official, fetched_at, processing_status, created_at, updated_at)
				 VALUES ($1, 'upload', $2, $3, $4, $5, $6, $7, $8, $9, 'text/plain', $10, false, now(), 'queued', now(), now())
				 ON CONFLICT (id) DO NOTHING`,
				[
					documentId,
					dbCorpus,
					jurisdictionId,
					title,
					title.slice(0, 80),
					hash,
					url,
					objectStorageKey,
					objectStorageKey,
					corpusType === 'docs' ? 'web_docs' : 'web_legal',
				]
			);

			// 4. Version + root node
			await pool.query(
				`INSERT INTO library_document_versions (id, document_id, version_label, source_date, is_current)
				 VALUES ($1, $2, $3, now(), true) ON CONFLICT DO NOTHING`,
				[versionId, documentId, crawled.sourceRevision]
			);
			await pool.query(
				`INSERT INTO legal_nodes
				   (id, document_id, version_id, parent_node_id, node_type, heading,
				    citation_label, node_path, depth, full_text, text_clean, tags_json)
				 VALUES ($1, $2, $3, NULL, 'document', $4, NULL, 'root', 0, $5, $5, $6::jsonb)
				 ON CONFLICT DO NOTHING`,
				[
					rootNodeId,
					documentId,
					versionId,
					title,
					text.slice(0, 100_000),
					JSON.stringify({
						sourceRevision: crawled.sourceRevision,
						provider: crawled.provider,
						classification: taxonomyProposal,
						canonicalAuthority: false,
					}),
				]
			);

			// 5. Chunk + insert legal_chunks
			const chunks = chunkText(text);
			if (!chunks.length) throw new Error('No searchable chunks produced');
			const chunkRows: Array<{ id: string; text: string; index: number }> = [];
			for (const c of chunks) {
				const chunkId = randomUUID();
				chunkRows.push({ id: chunkId, text: c.text, index: c.index });
				await pool.query(
					`INSERT INTO legal_chunks
					   (id, legal_node_id, chunk_index, chunk_text, token_count, char_start, char_end)
					 VALUES ($1, $2, $3, $4, $5, 0, 0)
					 ON CONFLICT (legal_node_id, chunk_index) DO NOTHING`,
					[chunkId, rootNodeId, c.index, c.text, Math.ceil(c.text.length / 4)]
				);
			}

			// 6. Embed + Qdrant upsert
			for (let i = 0; i < chunkRows.length; i += EMBED_BATCH) {
				const batch = chunkRows.slice(i, i + EMBED_BATCH);
				try {
					const { vectors } = await generateEmbeddings(batch.map((c) => c.text.slice(0, 1024)));
					if (!Array.isArray(vectors) || vectors.length !== batch.length) {
						throw new Error('Embedding batch returned an incomplete vector set');
					}
					const points = batch.map((c, j) => {
						const vector = vectors[j];
						if (!Array.isArray(vector) || vector.length !== 768 || !vector.every(Number.isFinite)) {
							throw new Error(`Embedding vector ${j} must contain 768 finite values`);
						}
						return { c, v: vector };
					});

					if (points.length > 0) {
						// batchUpsert logs failed batches instead of throwing, so check what it accepted.
						const written = await qdrant.batchUpsert({
							collection: target.collection,
							points: points.map(({ c, v }) => ({
								id: c.id,
								vector: { content: v },
								payload: {
									document_id: documentId,
									title,
									chunk_text: c.text,
									node_id: rootNodeId,
									chunk_index: c.index,
									jurisdiction_code: jurisdiction,
									corpus_type: dbCorpus,
									source_url: url,
									source_type: corpusType === 'docs' ? 'dev-docs' : 'web',
										access_scope: 'shared_public',
										atlas_domain: target.domain,
									source_revision: crawled.sourceRevision,
									document_checksum: crawled.documentChecksum,
									acquisition_provider: crawled.provider,
									domain_proposal: taxonomyProposal?.domain ?? null,
									ontology_label_proposals: taxonomyProposal?.ontologyLabels ?? [],
									taxonomy_mapping_revision: taxonomyProposal?.mappingRevision ?? null,
								taxonomy_status: taxonomyProposal ? 'PROPOSAL_ONLY' : 'UNAVAILABLE',
									canonical_authority: false,
								},
							})),
							batchSize: 100,
						});
						if (written?.totalUpserted !== points.length) {
							throw new Error(`Search index accepted ${written?.totalUpserted ?? 0} of ${points.length} chunks`);
						}
						for (const { c, v } of points) {
							await pool.query(`UPDATE legal_chunks SET embedding = $1 WHERE id = $2`, [
								`[${v.join(',')}]`,
								c.id,
							]);
						}
					}
				} catch (embedErr) {
					throw new Error(`Embedding failed: ${embedErr instanceof Error ? embedErr.message : String(embedErr)}`);
				}
			}

			// 7. Mark complete
			await pool.query(
				`UPDATE library_documents SET processing_status = 'complete', updated_at = now() WHERE id = $1`,
				[documentId]
			);

			result.created++;
			result.items.push({
				url: crawled.url,
				status: 'created',
				documentId,
				chunks: chunkRows.length,
				sourceRevision: crawled.sourceRevision,
				provider: crawled.provider,
				taxonomyStatus: taxonomyProposal ? 'PROPOSAL_ONLY' : 'UNAVAILABLE',
			});
		} catch (err) {
			console.error(`[library/crawl] failed for ${url}:`, err);
			if (documentId) {
				await pool.query(
					`UPDATE library_documents SET processing_status = 'failed', updated_at = now() WHERE id = $1`,
					[documentId],
				).catch(() => undefined);
			}
			result.failed++;
			result.items.push({
				url,
				status: 'failed',
				error: err instanceof Error ? err.message.slice(0, 300) : 'Crawl failed',
			});
		}
	}

	return json({
		success: true,
		...result,
		totalUrls: urls.length,
		corpusType,
	});
};
