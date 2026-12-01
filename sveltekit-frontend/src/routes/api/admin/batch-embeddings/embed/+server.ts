import { json } from '@sveltejs/kit';
import { z } from 'zod';
import type { RequestHandler } from './$types';
import { requireAdmin } from '$lib/server/auth-utils.js';
import { getRedis } from '$lib/server/redis.js';
import { embedText } from '$lib/server/embedding/embed.js';
import { requireDocumentEmbeddingV1 } from '$lib/server/workers/document-embedding-guard.js';
import { computePacketKey as computeCanonicalPacketKey } from '$lib/server/atlas/identity/packet-key-builder.js';
import { resolveCanonicalPacketKey } from '$lib/server/atlas/identity/packet-identity-resolver.js';

const embedRequestSchema = z.object({
	packetKey: z.string().max(512).optional(),
	sourceRef: z.string().max(1024).optional(),
	treeNodeId: z.string().max(512).optional(),
	titleId: z.string().max(512).optional(),
	text: z.string().min(1).max(100_000),
});

interface EmbedResponse {
	embedding: number[];
	cacheHit: boolean;
	duration: number;
}

/** The existing 768 finite, non-zero check, as a yes/no answer. */
function usableEmbedding(value: unknown): number[] | null {
	try {
		return requireDocumentEmbeddingV1(value);
	} catch {
		return null;
	}
}

export const POST: RequestHandler = async (event) => {
	requireAdmin(event);
	const { request } = event;

	const startTime = Date.now();

	try {
		const parsedBody = embedRequestSchema.safeParse(await request.json().catch(() => null));
		if (!parsedBody.success) {
			return json(
				{ embedding: [], cacheHit: false, duration: 0, error: 'Missing packetKey or sourceRef/treeNodeId/titleId or text' },
				{ status: 400 }
			);
		}
		const body = parsedBody.data;
		const packetKey = body.packetKey?.trim() ?? '';
		const sourceRef = body.sourceRef?.trim() ?? '';
		const treeNodeId = body.treeNodeId?.trim() ?? '';
		const titleId = body.titleId?.trim() ?? '';
		const structuredPacketKey = sourceRef && treeNodeId && titleId
			? computeCanonicalPacketKey(sourceRef, treeNodeId, titleId)
			: '';
		const resolvedPacketKey = packetKey
			? await resolveCanonicalPacketKey(packetKey)
			: structuredPacketKey;
		const { text } = body;

		if ((!packetKey && !sourceRef) || !resolvedPacketKey || !text) {
			return json(
				{ embedding: [], cacheHit: false, duration: 0, error: 'Missing packetKey or sourceRef/treeNodeId/titleId or text' },
				{ status: 400 }
			);
		}

		if (structuredPacketKey && packetKey && resolvedPacketKey !== structuredPacketKey) {
			return json(
				{
					embedding: [],
					cacheHit: false,
					duration: 0,
					error: 'Packet key alias does not resolve to the supplied structural identity',
				},
				{ status: 409 }
			);
		}

		// 1. Check Bitfrost L1 cache (Redis exact-match via bifrost:packet key)
		const bifrostKey = `bifrost:packet:${resolvedPacketKey}`;
		const redis = getRedis();

		let cacheHit = false;
		let embedding: number[] = [];

		try {
			const cached = await redis.get(bifrostKey);
			// An unusable cached value is ignored and recomputed.
			const hit = cached ? usableEmbedding(JSON.parse(cached)) : null;
			if (hit) {
				embedding = hit;
				cacheHit = true;
				const duration = Date.now() - startTime;
				return json({ embedding, cacheHit, duration });
			}
		} catch (e) {
			// Malformed cache or Redis down, continue to compute
		}

		// 2. Embed via canonical Ollama embeddinggemma (via embedText service)
		// embedText is pure computation — it does NOT persist to Postgres or Redis
		// itself (verified 2026-08-09); this endpoint owns both cache and canonical
		// persistence below.
		// Fail closed: no substitute vector is ever returned or cached.
		let generated: number[] | null = null;
		try {
			generated = usableEmbedding(await embedText(text.trim()));
		} catch (err) {
			console.error(`Failed to embed packet ${resolvedPacketKey}:`, err);
		}
		if (!generated) {
			return json(
				{ embedding: [], cacheHit: false, duration: Date.now() - startTime, error: 'EMBEDDING_UNAVAILABLE' },
				{ status: 503 }
			);
		}
		embedding = generated;

		const duration = Date.now() - startTime;

		// 3. Store in Bitfrost cache (Redis) with 1-hour TTL for fast re-access
		try {
			await redis.setex(bifrostKey, 3600, JSON.stringify(embedding));
		} catch (e) {
			// Non-blocking: embed succeeded even if Bitfrost cache fails
			console.warn(`Failed to cache embedding for ${resolvedPacketKey}:`, e);
		}

		// Canonical packet persistence is intentionally closed here. This route
		// does not possess a server-owned admitted execution/source binding, so it
		// must not call the nullable legacy writer or create current packet
		// authority from an embedding request alone. The strict
		// persistAdmittedSemanticPacketEmbedding() path remains the only eligible
		// writer once an authoritative producer is wired. Embeddings may still be
		// returned and cached.
		console.info(`Canonical packet persistence deferred: admitted lineage required for ${resolvedPacketKey}`);

		return json({ embedding, cacheHit, duration });
	} catch (err) {
		console.error('Embedding error:', err);
		return json(
			{ embedding: [], cacheHit: false, duration: Date.now() - startTime, error: String(err) },
			{ status: 500 }
		);
	}
};
