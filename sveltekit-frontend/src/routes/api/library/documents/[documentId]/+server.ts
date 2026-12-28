/**
 * GET/PUT/DELETE /api/library/documents/[documentId]
 * Single document CRUD with full metadata + versions.
 * Read: shared items, or the actor's own upload. Edit: admins for shared items, owners for their own.
 */
import { json } from '@sveltejs/kit';
import { z } from 'zod';
import type { RequestHandler } from './$types';
import { cacheControl } from '$lib/server/middleware/cache-headers.js';
import { pool } from '$lib/server/db/client';
import { isUuid } from '$lib/server/validation.js';
import { authorizeLibraryDocumentV1 } from '$lib/server/library/library-document-access-v1.js';
import {
  buildObjectStorageCompatibilityFields,
  resolveObjectStorageKey,
} from '$lib/utils/object-storage-compat.js';

const documentUpdateSchema = z.object({
	title: z.string().max(500).optional(),
	shortTitle: z.string().max(200).optional(),
	citation: z.string().max(500).optional(),
	corpusType: z.string().max(100).optional(),
	officialUrl: z.string().url().max(2000).optional(),
	effectiveDate: z.string().max(50).optional(),
	sourceConfidence: z.number().min(0).max(1).optional(),
	isOfficial: z.boolean().optional()
}).refine(obj => Object.keys(obj).length > 0, { message: 'No valid fields to update' });

export const GET: RequestHandler = async ({ params, locals }) => {
	if (!locals.user?.id) return json({ error: 'Unauthorized' }, { status: 401 });

	const { documentId } = params;
	if (!isUuid(documentId)) return json({ error: 'Invalid ID format' }, { status: 400 });

	const access = await authorizeLibraryDocumentV1({ documentId, actorId: locals.user.id });
	if (access.allowed === false) return json({ error: 'Not found' }, { status: 404 });

	const docRes = await pool.query(`
		SELECT ld.*, j.name AS jurisdiction_name, j.code AS jurisdiction_code,
		       COALESCE(nc.c, 0)::int AS node_count,
		       COALESCE(cc.c, 0)::int AS chunk_count
		FROM library_documents ld
		LEFT JOIN jurisdictions j ON j.id = ld.jurisdiction_id
		LEFT JOIN LATERAL (SELECT count(*) AS c FROM legal_nodes WHERE document_id = ld.id) nc ON true
		LEFT JOIN LATERAL (SELECT count(*) AS c FROM legal_chunks lc
		  JOIN legal_nodes ln ON ln.id = lc.legal_node_id WHERE ln.document_id = ld.id) cc ON true
		WHERE ld.id = $1
	`, [documentId]);

	if (docRes.rowCount === 0) return json({ error: 'Not found' }, { status: 404 });
	const doc = docRes.rows[0];
  const compatibilityFields = buildObjectStorageCompatibilityFields(
    resolveObjectStorageKey({
      objectStorageKey: doc.object_storage_key,
      minioKey: doc.minio_key,
    })
  );

	const versionsRes = await pool.query(`
		SELECT id, version_label, source_date, is_current, amendment_note, created_at
		FROM library_document_versions
		WHERE document_id = $1
		ORDER BY created_at DESC
	`, [documentId]);

	return json(
    {
      document: {
        id: doc.id,
        title: doc.title,
        shortTitle: doc.short_title,
        citation: doc.citation,
        jurisdiction: doc.jurisdiction_name,
        jurisdictionCode: doc.jurisdiction_code,
        corpusType: doc.corpus_type,
        sourceType: doc.source_type,
        processingStatus: doc.processing_status,
        effectiveDate: doc.effective_date,
        sourceConfidence: doc.source_confidence,
        pageCount: doc.page_count,
        isOfficial: doc.is_official,
        officialUrl: doc.official_url,
        sourceHash: doc.source_hash,
        mimeType: doc.mime_type,
        objectStorageKey: compatibilityFields.objectStorageKey,
        minioKey: compatibilityFields.minioKey,
        nodeCount: doc.node_count,
        chunkCount: doc.chunk_count,
        createdAt: doc.created_at,
      },
      versions: versionsRes.rows.map((v: Record<string, unknown>) => ({
        id: v.id,
        versionLabel: v.version_label,
        sourceDate: v.source_date,
        isCurrent: v.is_current,
        amendmentNote: v.amendment_note,
      })),
    },
    // A private upload must never enter a shared cache.
    { headers: access.scope === 'owner' ? cacheControl.private : cacheControl.long }
  );
};

export const PUT: RequestHandler = async ({ params, request, locals }) => {
	if (!locals.user?.id) return json({ error: 'Unauthorized' }, { status: 401 });

	const { documentId } = params;
	if (!isUuid(documentId)) return json({ error: 'Invalid ID format' }, { status: 400 });

	const access = await authorizeLibraryDocumentV1({ documentId, actorId: locals.user.id });
	if (access.allowed === false) return json({ error: 'Not found' }, { status: 404 });
	if (access.scope === 'shared' && locals.user.role !== 'admin') return json({ error: 'Forbidden' }, { status: 403 });

	const raw = await request.json().catch(() => null);
	const parsed = documentUpdateSchema.safeParse(raw);
	if (!parsed.success) {
		return json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' }, { status: 400 });
	}
	const body = parsed.data;

	const fields: string[] = [];
	const values: unknown[] = [];
	let idx = 1;

	const camelToSnake = (s: string) => s.replace(/[A-Z]/g, c => `_${c.toLowerCase()}`);
	for (const [key, val] of Object.entries(body)) {
		const col = camelToSnake(key);
		fields.push(`${col} = $${idx++}`);
		values.push(val);
	}

	if (fields.length === 0) return json({ error: 'No valid fields to update' }, { status: 400 });

	fields.push(`updated_at = now()`);
	values.push(documentId);

	await pool.query(
		`UPDATE library_documents SET ${fields.join(', ')} WHERE id = $${idx}`,
		values
	);

	return json({ success: true });
};

export const DELETE: RequestHandler = async ({ params, locals }) => {
	if (!locals.user?.id) return json({ error: 'Unauthorized' }, { status: 401 });
	if (locals.user.role !== 'admin') return json({ error: 'Forbidden' }, { status: 403 });

	const { documentId } = params;
	if (!isUuid(documentId)) return json({ error: 'Invalid ID format' }, { status: 400 });

	// Fail closed: no FK cascade exists, so refuse to delete a document that still owns nodes or chunks.
	const depRes = await pool.query(
		`SELECT
			(SELECT count(*)::int FROM legal_nodes WHERE document_id = $1) AS node_count,
			(SELECT count(*)::int FROM legal_chunks lc
			  JOIN legal_nodes ln ON ln.id = lc.legal_node_id
			  WHERE ln.document_id = $1) AS chunk_count`,
		[documentId]
	);
	const nodeCount = Number(depRes.rows[0]?.node_count ?? 0);
	const chunkCount = Number(depRes.rows[0]?.chunk_count ?? 0);
	if (nodeCount > 0 || chunkCount > 0) {
		return json(
			{
				error: 'Document cannot be deleted while linked legal nodes or chunks exist',
				nodeCount,
				chunkCount,
				deleted: false,
			},
			{ status: 409 }
		);
	}

	const delRes = await pool.query('DELETE FROM library_documents WHERE id = $1', [documentId]);
	if ((delRes.rowCount ?? 0) === 0) {
		return json({ error: 'Not found', deleted: false }, { status: 404 });
	}

	return json({ success: true, deleted: true });
};
