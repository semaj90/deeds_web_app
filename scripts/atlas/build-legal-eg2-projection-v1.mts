// Builds side-by-side EG2 collections for the two legal search collections. Old collections are only read.
//   (default)  plan: counts eligible points; no model call, no writes
//   --embed    also embeds with the CPU EG2 service on :8094 and checks the vectors; no writes
//   --apply    also creates the new collections and upserts; needs LEGAL_EG2_APPLY_AUTHORIZED=1
// Only points with text AND a case_id are eligible. The text used is full_text, else content_preview (recorded
// per point; a preview is not the whole document). Output holds ids and counts, never text.
// Usage (repo root): npx --prefix sveltekit-frontend tsx scripts/atlas/build-legal-eg2-projection-v1.mts
import { createHash } from 'node:crypto';
import { EG2_VERIFIED_8094_MANIFEST_SHA256, createEmbeddingGemma2Onnx8094ExecutorV1 } from '../../sveltekit-frontend/src/lib/server/atlas/embedding/embeddinggemma2-challenger-executor-v1.ts';
import { encodeRetrievalDocument } from '../../sveltekit-frontend/src/lib/server/atlas/embedding/embeddinggemma-task-representation-v1.ts';
import { isValidEmbeddingVectorV1 } from './lib/embedding-input-guard-v1.mjs';

// Keep these two names equal to src/lib/server/ml/recommendation-eg2-lane.ts.
const REPRESENTATION_ID = 'legal_semantic_768_eg2_q8_doc_v1';
const PAIRS = [['legal_documents', 'legal_documents_eg2_768_v1'], ['evidence_items', 'evidence_items_eg2_768_v1']] as const;
const QDRANT = process.env.QDRANT_URL ?? 'http://127.0.0.1:6333';
const apply = process.argv.includes('--apply');
const embed = apply || process.argv.includes('--embed');
if (apply && process.env.LEGAL_EG2_APPLY_AUTHORIZED !== '1') throw new Error('REFUSED: --apply needs LEGAL_EG2_APPLY_AUTHORIZED=1');

async function qdrant(path: string, method = 'GET', body?: unknown) {
	const response = await fetch(`${QDRANT}${path}`, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(60_000) });
	return { status: response.status, body: (await response.json()) as any };
}

const executor = createEmbeddingGemma2Onnx8094ExecutorV1({ artifactManifestSha256: EG2_VERIFIED_8094_MANIFEST_SHA256 });
const report: any = { schema: 'atlas.legal-eg2-projection.v1', mode: apply ? 'APPLY' : embed ? 'EMBED_ONLY' : 'PLAN', representationId: REPRESENTATION_ID, collections: [], writesPerformed: false };

for (const [source, target] of PAIRS) {
	const points: any[] = [];
	let offset: unknown = null;
	do {
		const page = await qdrant(`/collections/${source}/points/scroll`, 'POST', { limit: 256, with_payload: true, ...(offset ? { offset } : {}) });
		if (page.status !== 200) throw new Error(`SCROLL_FAILED ${source} ${page.status}`);
		points.push(...page.body.result.points);
		offset = page.body.result.next_page_offset;
	} while (offset);

	const counts = { total: points.length, eligible: 0, noText: 0, noCase: 0, fromPreview: 0, embedded: 0, invalidVector: 0, upserted: 0 };
	const upserts: any[] = [];
	for (const point of points) {
		const payload = point.payload ?? {};
		const full = String(payload.full_text ?? '').trim();
		const text = full || String(payload.content_preview ?? '').trim();
		if (!text) { counts.noText++; continue; }
		if (!payload.case_id) { counts.noCase++; continue; }
		counts.eligible++;
		if (!full) counts.fromPreview++;
		if (!embed) continue;
		const formatted = encodeRetrievalDocument(text, String(payload.title ?? '') || null);
		const result = await executor.embedNative768(formatted.formattedText);
		const vector = Array.from(result.vector as ArrayLike<number>);
		if (!isValidEmbeddingVectorV1(vector, 768)) { counts.invalidVector++; continue; }
		counts.embedded++;
		upserts.push({ id: point.id, vector: { content: vector }, payload: {
			case_id: payload.case_id, title: payload.title ?? null, source_collection: source, representation_id: REPRESENTATION_ID,
			model_revision: result.modelRevision, text_field: full ? 'full_text' : 'content_preview',
			input_sha256: createHash('sha256').update(formatted.formattedText, 'utf8').digest('hex'),
		} });
	}

	if (apply && upserts.length) {
		if (counts.invalidVector) throw new Error(`REFUSED: invalid vectors in ${source}`);
		const existing = await qdrant(`/collections/${target}`);
		if (existing.status === 404) {
			const created = await qdrant(`/collections/${target}`, 'PUT', { vectors: { content: { size: 768, distance: 'Cosine' } } });
			if (created.status !== 200) throw new Error(`CREATE_FAILED ${target} ${created.status}`);
		}
		const written = await qdrant(`/collections/${target}/points?wait=true`, 'PUT', { points: upserts });
		if (written.status !== 200) throw new Error(`UPSERT_FAILED ${target} ${written.status}`);
		const readback = await qdrant(`/collections/${target}/points`, 'POST', { ids: upserts.map((u) => u.id), with_payload: ['input_sha256'] });
		const stored = new Map(readback.body.result.map((p: any) => [String(p.id), p.payload.input_sha256]));
		if (upserts.some((u) => stored.get(String(u.id)) !== u.payload.input_sha256)) throw new Error(`READBACK_MISMATCH ${target}`);
		counts.upserted = upserts.length;
		report.writesPerformed = true;
	}
	report.collections.push({ source, target, counts });
}
console.log(JSON.stringify(report, null, 2));
