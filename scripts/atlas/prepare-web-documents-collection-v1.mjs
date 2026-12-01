// Prepares the two shared web-page collections used by POST /api/library/crawl (coding and public law).
//   (default)   plan: reads Qdrant, prints what would happen, changes nothing
//   --apply     creates one collection and its payload indexes; needs WEB_COLLECTION_APPLY_AUTHORIZED=1
//   --rollback  removes one, only while it holds 0 points; needs WEB_COLLECTION_ROLLBACK_AUTHORIZED=1
// --domain coding|legal is required for apply and rollback. Public pages only: no case_id, no private evidence.
// Usage (repo root): node scripts/atlas/prepare-web-documents-collection-v1.mjs [--apply|--rollback --domain coding]
import { pathToFileURL } from 'node:url';

// Keep equal to WEB_TARGETS in sveltekit-frontend/src/routes/api/library/crawl/+server.ts.
export const COLLECTIONS = { coding: 'parent_atlas_web_documents_768_v1', legal: 'legal_web_documents_768_v1' };
export const VECTORS = { content: { size: 768, distance: 'Cosine' } };
export const PAYLOAD_INDEXES = {
	document_id: 'keyword',
	source_url: 'keyword',
	source_revision: 'keyword',
	access_scope: 'keyword',
	atlas_domain: 'keyword',
	corpus_type: 'keyword',
	jurisdiction_code: 'keyword',
	source_type: 'keyword',
	taxonomy_status: 'keyword',
	chunk_index: 'integer',
};

export async function run({ mode = 'plan', domain = 'coding', env = process.env, fetchImpl = fetch, base = env.QDRANT_URL ?? 'http://127.0.0.1:6333' } = {}) {
	const COLLECTION = COLLECTIONS[domain];
	if (!COLLECTION) throw new Error(`UNKNOWN_DOMAIN ${domain}`);
	const call = async (path, method = 'GET', body) => {
		const response = await fetchImpl(`${base}${path}`, {
			method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined,
		});
		return { status: response.status, body: await response.json().catch(() => ({})) };
	};
	const read = () => call(`/collections/${COLLECTION}`);
	const current = await read();
	if (current.status !== 200 && current.status !== 404) throw new Error(`QDRANT_READ_FAILED ${current.status}`);
	const exists = current.status === 200;
	const report = {
		collection: COLLECTION, mode, existsBefore: exists, vectors: VECTORS, payloadIndexes: PAYLOAD_INDEXES, writesPerformed: false,
	};

	if (mode === 'plan') return report;

	if (mode === 'apply') {
		if (env.WEB_COLLECTION_APPLY_AUTHORIZED !== '1') throw new Error('REFUSED: --apply needs WEB_COLLECTION_APPLY_AUTHORIZED=1');
		if (exists) throw new Error('REFUSED: collection already exists; inspect it, do not overwrite');
		const created = await call(`/collections/${COLLECTION}`, 'PUT', { vectors: VECTORS });
		if (created.status !== 200) throw new Error(`CREATE_FAILED ${created.status}`);
		report.writesPerformed = true;
		for (const [field_name, field_schema] of Object.entries(PAYLOAD_INDEXES)) {
			const indexed = await call(`/collections/${COLLECTION}/index?wait=true`, 'PUT', { field_name, field_schema });
			if (indexed.status !== 200) throw new Error(`INDEX_FAILED ${field_name} ${indexed.status}; collection exists and is empty: use --rollback`);
		}
		const after = (await read()).body.result;
		const vector = after?.config?.params?.vectors?.content;
		const missing = Object.keys(PAYLOAD_INDEXES).filter((name) => !after?.payload_schema?.[name]);
		if (vector?.size !== 768 || vector?.distance !== 'Cosine' || missing.length) {
			throw new Error(`POSTCHECK_FAILED missing=${missing.join(',')}; use --rollback`);
		}
		return { ...report, verified: true };
	}

	if (mode === 'rollback') {
		if (env.WEB_COLLECTION_ROLLBACK_AUTHORIZED !== '1') throw new Error('REFUSED: --rollback needs WEB_COLLECTION_ROLLBACK_AUTHORIZED=1');
		if (!exists) return report;
		const counted = await call(`/collections/${COLLECTION}/points/count`, 'POST', { exact: true });
		if (counted.status !== 200 || counted.body?.result?.count !== 0) {
			throw new Error('REFUSED: collection is not verifiably empty; data is archived, never deleted here');
		}
		const removed = await call(`/collections/${COLLECTION}`, 'DELETE');
		if (removed.status !== 200 || (await read()).status !== 404) throw new Error('ROLLBACK_NOT_VERIFIED');
		return { ...report, writesPerformed: true, verified: true };
	}
	throw new Error(`UNKNOWN_MODE ${mode}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	const mode = process.argv.includes('--apply') ? 'apply' : process.argv.includes('--rollback') ? 'rollback' : 'plan';
	const at = process.argv.indexOf('--domain');
	const domain = at > -1 ? process.argv[at + 1] : undefined;
	if (mode !== 'plan' && !domain) {
		console.error('REFUSED: --domain coding|legal is required');
		process.exit(1);
	}
	Promise.all((domain ? [domain] : Object.keys(COLLECTIONS)).map((d) => run({ mode, domain: d }))).then(
		(reports) => console.log(JSON.stringify(reports.map(({ payloadIndexes, vectors, ...r }) => r), null, 2)),
		(error) => { console.error(error.message); process.exit(1); },
	);
}
