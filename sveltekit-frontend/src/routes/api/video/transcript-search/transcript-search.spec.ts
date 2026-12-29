// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const queryMock = vi.fn();
vi.mock('$lib/server/db/client.js', () => ({
	pool: { query: (...args: unknown[]) => queryMock(...args) },
	withCanonicalReadOnlyQueryBudget: async (_ms: number, op: () => Promise<unknown>) => op()
}));

import { GET } from './+server.js';
import {
	VIDEO_TRANSCRIPT_CANONICAL_REPRESENTATION_ID_V1,
	VIDEO_TRANSCRIPT_QDRANT_COLLECTION_V1,
	type AllowedEg2VideoRepresentationV1
} from '$lib/server/video/video-transcript-index-contract-v1.js';

const CANON_REP: AllowedEg2VideoRepresentationV1 = VIDEO_TRANSCRIPT_CANONICAL_REPRESENTATION_ID_V1;
const ADMIN_LOCALS = { user: { id: '1', role: 'admin' } };
const OWNER_LOCALS = { user: { id: '42', role: 'user' } };

describe('/api/video/transcript-search', () => {
	beforeEach(() => {
		queryMock.mockReset();
	});

	it('returns 401 with stable empty JSON when unauthenticated', async () => {
		const url = new URL('http://localhost/api/video/transcript-search?q=contract');
		const res = await GET({ url, locals: {} } as Parameters<typeof GET>[0]);
		expect(res.status).toBe(401);
		const body = await res.json();
		expect(body).toMatchObject({
			ok: false,
			query: '',
			library: null,
			representationId: null,
			qdrantCollection: VIDEO_TRANSCRIPT_QDRANT_COLLECTION_V1,
			total: 0,
			transcripts: [],
			segments: [],
			libraryChunks: []
		});
		expect(queryMock).not.toHaveBeenCalled();
	});

	it('returns 403 fail-closed when non-admin user id is not a positive integer', async () => {
		const url = new URL('http://localhost/api/video/transcript-search?q=contract');
		const res = await GET({ url, locals: { user: { id: 'not-an-int', role: 'user' } } } as Parameters<typeof GET>[0]);
		expect(res.status).toBe(403);
		expect(queryMock).not.toHaveBeenCalled();
	});

	it('scopes audio_transcripts and evidence_transcript_segments to owned cases/evidence for non-admin users', async () => {
		queryMock
			.mockResolvedValueOnce({ rows: [] })
			.mockResolvedValueOnce({ rows: [] })
			.mockResolvedValueOnce({ rows: [] });

		const url = new URL('http://localhost/api/video/transcript-search?q=alibi&limit=7');
		const res = await GET({ url, locals: OWNER_LOCALS } as Parameters<typeof GET>[0]);
		expect(res.status).toBe(200);

		const [atSql, atParams] = queryMock.mock.calls[0] as [string, unknown[]];
		expect(atSql).toContain('FROM public.cases c WHERE c.id = at.case_id AND c.user_id = $2');
		expect(atSql).toContain('at.case_id IS NULL AND EXISTS (SELECT 1 FROM public.evidence e WHERE e.id = at.evidence_id AND e.user_id = $2)');
		expect(atParams).toEqual(['alibi', 42, 7]);

		const [segSql, segParams] = queryMock.mock.calls[1] as [string, unknown[]];
		expect(segSql).toContain('FROM public.evidence e LEFT JOIN public.cases c ON c.id = e.case_id WHERE e.id = s.evidence_id');
		expect(segSql).toContain('e.case_id IS NOT NULL AND c.user_id = $2');
		expect(segSql).toContain('e.case_id IS NULL AND e.user_id = $2');
		expect(segParams).toEqual(['alibi', 42, 7]);
	});

	it('queries audio_transcripts and segments with websearch_to_tsquery and skips EG2 join when unpinned', async () => {
		queryMock
			.mockResolvedValueOnce({
				rows: [
					{
						id: '11111111-1111-4111-8111-111111111111',
						evidenceId: '22222222-2222-4222-8222-222222222222',
						caseId: null,
						language: 'en',
						duration: 120.5,
						segmentCount: 12,
						whisperModel: 'large-v3',
						library: 'lectures',
						preview: 'Constitutional due process summary...',
						rank: 0.42,
						createdAt: new Date('2026-12-28T00:00:00.000Z')
					}
				]
			})
			.mockResolvedValueOnce({ rows: [] });

		const url = new URL('http://localhost/api/video/transcript-search?q=due+process&library=lectures&limit=10');
		const res = await GET({ url, locals: ADMIN_LOCALS } as Parameters<typeof GET>[0]);
		expect(res.status).toBe(200);
		const body = await res.json();
		expect(body).toMatchObject({
			ok: true,
			query: 'due process',
			library: 'lectures',
			representationId: null,
			qdrantCollection: VIDEO_TRANSCRIPT_QDRANT_COLLECTION_V1,
			total: 1,
			segments: [],
			error: null
		});
		expect(body.transcripts[0]).toMatchObject({
			id: '11111111-1111-4111-8111-111111111111',
			library: 'lectures',
			rank: 0.42
		});

		const [atSql, atParams] = queryMock.mock.calls[0] as [string, unknown[]];
		expect(atSql).toContain("websearch_to_tsquery('english', $1)");
		expect(atSql).toContain('at.metadata @> $2::jsonb');
		expect(atParams).toEqual(['due process', JSON.stringify({ library: 'lectures' }), 10]);

		const [segSql, segParams] = queryMock.mock.calls[1] as [string, unknown[]];
		expect(segSql).not.toContain('LEFT JOIN public.video_transcript_eg2_embeddings_v1');
		expect(segSql).toContain('s.metadata_json @> $2::jsonb');
		expect(segParams).toEqual(['due process', JSON.stringify({ library: 'lectures' }), 10]);
	});

	it('joins video_transcript_eg2_embeddings_v1 strictly on the pinned representationId without exposing vectors', async () => {
		queryMock.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({
			rows: [
				{
					id: '33333333-3333-4333-8333-333333333333',
					evidenceId: '22222222-2222-4222-8222-222222222222',
					startMs: 1000,
					endMs: 4500,
					text: 'Witness confirms timeline.',
					translatedText: null,
					language: 'en',
					confidence: 0.94,
					model: 'whisper-large-v3',
					library: 'depositions',
					rank: 0.75,
					segmentKey: `vt:${'a'.repeat(64)}:1000:4500`,
					representationId: CANON_REP,
					representationRevision: `sha256:${'b'.repeat(64)}`,
					qdrantCollection: VIDEO_TRANSCRIPT_QDRANT_COLLECTION_V1,
					qdrantPointId: '44444444-4444-5444-a444-444444444444',
					projectionRevision: `sha256:${'c'.repeat(64)}`,
					payloadSchemaVersion: 'eg2-turbo8-v1',
					createdAt: '2026-12-28T12:00:00.000Z'
				}
			]
		});

		const url = new URL(
			`http://localhost/api/video/transcript-search?q=timeline&representationId=${CANON_REP}&limit=5`
		);
		const res = await GET({ url, locals: ADMIN_LOCALS } as Parameters<typeof GET>[0]);
		expect(res.status).toBe(200);
		const body = await res.json();
		expect(body.representationId).toBe(CANON_REP);
		expect(body.total).toBe(1);
		expect(body.segments[0].eg2Projection).toMatchObject({
			representationId: CANON_REP,
			qdrantCollection: VIDEO_TRANSCRIPT_QDRANT_COLLECTION_V1,
			payloadSchemaVersion: 'eg2-turbo8-v1'
		});
		expect(body.segments[0]).not.toHaveProperty('embedding_768');

		const [segSql, segParams] = queryMock.mock.calls[1] as [string, unknown[]];
		expect(segSql).toContain('LEFT JOIN public.video_transcript_eg2_embeddings_v1 eg2');
		expect(segSql).toContain('AND eg2.representation_id = $2');
		expect(segSql).not.toContain('embedding_768');
		expect(segParams).toEqual(['timeline', CANON_REP, 5]);
	});

	it('rejects unknown representationId or out-of-range limit with HTTP 400 and stable keys', async () => {
		const badRep = new URL('http://localhost/api/video/transcript-search?representationId=mixed-bad-rep');
		const res = await GET({ url: badRep, locals: ADMIN_LOCALS } as Parameters<typeof GET>[0]);
		expect(res.status).toBe(400);
		const body = await res.json();
		expect(body).toMatchObject({
			ok: false,
			query: '',
			library: null,
			representationId: null,
			qdrantCollection: VIDEO_TRANSCRIPT_QDRANT_COLLECTION_V1,
			total: 0,
			transcripts: [],
			segments: []
		});
		expect(typeof body.error).toBe('string');
		expect(queryMock).not.toHaveBeenCalled();

		const badLimit = new URL('http://localhost/api/video/transcript-search?limit=500');
		const res2 = await GET({ url: badLimit, locals: ADMIN_LOCALS } as Parameters<typeof GET>[0]);
		expect(res2.status).toBe(400);
	});

	it('returns HTTP 200 with stable empty JSON shape on internal PG failure', async () => {
		queryMock.mockRejectedValueOnce(new Error('PG_TIMEOUT_SIMULATED'));
		queryMock.mockResolvedValueOnce({ rows: [] });
		const url = new URL('http://localhost/api/video/transcript-search?q=contract');
		const res = await GET({ url, locals: ADMIN_LOCALS } as Parameters<typeof GET>[0]);
		expect(res.status).toBe(200);
		const body = await res.json();
		expect(body).toMatchObject({
			ok: false,
			query: 'contract',
			library: null,
			representationId: null,
			qdrantCollection: VIDEO_TRANSCRIPT_QDRANT_COLLECTION_V1,
			total: 0,
			transcripts: [],
			segments: []
		});
		expect(body.error).toContain('PG_TIMEOUT_SIMULATED');
	});

	it('returns video library chunks separately and filters them by library', async () => {
		queryMock
			.mockResolvedValueOnce({ rows: [] })
			.mockResolvedValueOnce({ rows: [] })
			.mockResolvedValueOnce({
				rows: [
					{
						segmentKey: 'video:0123456789ab:0-60000',
						library: 'database',
						title: 'B-Trees',
						relativePath: 'database/b-trees.webm',
						startMs: 0,
						endMs: 60000,
						text: 'A database index...',
						rank: 0.9
					}
				]
			});

		const url = new URL('http://localhost/api/video/transcript-search?q=index&library=database');
		const body = await (await GET({ url, locals: ADMIN_LOCALS } as Parameters<typeof GET>[0])).json();
		expect(body).toMatchObject({ ok: true, total: 1, transcripts: [], segments: [] });
		expect(body.libraryChunks[0]).toMatchObject({ library: 'database', startMs: 0 });

		const [sql, params] = queryMock.mock.calls[2] as [string, unknown[]];
		expect(sql).toContain('public.library_video_transcript_chunks_v1');
		expect(sql).toContain('AND library = $3');
		expect(params).toEqual(['index', 25, 'database']);
	});

	it('keeps evidence results when the library table query fails', async () => {
		queryMock
			.mockResolvedValueOnce({ rows: [] })
			.mockResolvedValueOnce({ rows: [] })
			.mockRejectedValueOnce(new Error('relation does not exist'));

		const url = new URL('http://localhost/api/video/transcript-search?q=index');
		const body = await (await GET({ url, locals: ADMIN_LOCALS } as Parameters<typeof GET>[0])).json();
		expect(body).toMatchObject({ ok: true, total: 0, libraryChunks: [], error: null });
	});
});
