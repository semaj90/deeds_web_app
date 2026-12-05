import { describe, expect, it } from 'vitest';
import { buildAtlasRouterTraceMetadataV1, buildLangfuseSafeMetadataV1 } from './langfuse.js';

describe('buildLangfuseSafeMetadataV1', () => {
	it('keeps allowlisted scalar telemetry and drops prompts, outputs, IDs, and nested payloads', () => {
		const metadata = buildLangfuseSafeMetadataV1({
			model: 'gemma4-legal-iq4xs-direct.gguf',
			prompt: 'private legal narrative',
			query: 'private search query',
			output: 'private model answer',
			packetUuid: 'packet-secret',
			promptTokens: 32,
			chainOfThought: 'private reasoning',
			tensor: [1, 2, 3],
			toolInput: { sourceText: 'private source body' },
		});

		expect(metadata).toEqual({ model: 'gemma4-legal-iq4xs-direct.gguf', promptTokens: 32 });
		expect(JSON.stringify(metadata)).not.toMatch(/private|packet-secret|tensor|chainOfThought/);
	});
});

describe('buildAtlasRouterTraceMetadataV1', () => {
	it('keeps router traces metadata-only and drops query, packet, and lane payload text', () => {
		const metadata = buildAtlasRouterTraceMetadataV1({
			query: 'private task prompt containing source text',
			queryHash: `sha256:${'a'.repeat(64)}`,
			featureId: 'ATLASDOM:retrieval',
			cacheHit: false,
			cacheTier: 'postgres-fallback',
			durationMs: 12,
			routeLanes: [
				{ name: 'qdrant-fallback', hit: true, latency_ms: 4, metadata: { prompt: 'must not escape' } },
				{ name: 'private-source-path', hit: true, latency_ms: 1, metadata: { source: 'must not escape' } },
			],
		});

		expect(metadata).toEqual({
			queryHash: 'a'.repeat(64),
			queryLength: Buffer.byteLength('private task prompt containing source text', 'utf8'),
			featureId: 'ATLASDOM:retrieval',
			cacheHit: false,
			cacheTier: 'postgres-fallback',
			reward: null,
			sourceRefCount: 0,
			durationMs: 12,
			routeLanes: [{ name: 'qdrant-fallback', hit: true, latencyMs: 4 }],
		});
		expect(JSON.stringify(metadata)).not.toContain('private task prompt');
		expect(JSON.stringify(metadata)).not.toContain('must not escape');
	});

	it('omits untrusted query hashes and non-identifier feature labels', () => {
		const metadata = buildAtlasRouterTraceMetadataV1({
			query: 'x',
			queryHash: 'raw query must not be used as a hash',
			featureId: 'prompt text with spaces',
			cacheHit: true,
			cacheTier: 'none',
			durationMs: 0,
		});

		expect(metadata.queryHash).toBeNull();
		expect(metadata.featureId).toBeNull();
	});
});
