import { describe, expect, it } from 'vitest';
import { assemblePacketFromGrpcResponse } from './packet-assembler.js';

describe('ACP packet title identity', () => {
	it('fails closed when the response carries no packet key, whatever else it carries', () => {
		const metadata = { serviceId: 'retrieval' as const, methodName: 'Search', durationMs: 1, timestamp: new Date(0) };
		const key = `sha256:${'a'.repeat(64)}`;
		const source = { source_ref: 'fixture/source.json', feature_id: 'fixture', function_symbol: 'sample',
			source_revision: `sha256:${'c'.repeat(64)}`, som_row: 0, som_col: 0, community_id: 0, manifold_t: 0 };
		// Neither path + symbol, nor a transport id, may stand in for packet identity.
		for (const extra of [{}, { id: key }, { key }]) {
			expect(() => assemblePacketFromGrpcResponse({ ...source, ...extra }, metadata)).toThrow('Cannot extract packet_key');
		}
		expect(() => assemblePacketFromGrpcResponse({ ...source, packet_key: 'ace:packet:deadbeef' }, metadata)).toThrow();
		for (const field of ['packet_key', 'packetKey']) {
			expect(assemblePacketFromGrpcResponse({ ...source, [field]: key }, metadata))
				.toMatchObject({ packet_key: key, som_row: 0, som_col: 0, community_id: 0, manifold_t: 0 });
		}
	});
	it('keeps title_id stable when summary and semantic tags are absent', () => {
		const identity = {
			packet_key: `sha256:${'a'.repeat(64)}`,
			source_ref: 'src/lib/server/retrieval/example.ts',
			feature_id: 'feature:retrieval',
			feature_label: 'Retrieval helper',
			function_symbol: 'findCandidates',
		};
		const metadata = {
			serviceId: 'retrieval' as const,
			methodName: 'Search',
			durationMs: 1,
			timestamp: new Date('2026-10-15T00:00:00.000Z'),
		};

		const withoutSemantics = assemblePacketFromGrpcResponse(identity, metadata);
		const withSemantics = assemblePacketFromGrpcResponse({
			...identity,
			summary: 'Find source-qualified retrieval candidates.',
			semantic_tags: ['retrieval', 'candidate'],
		}, metadata);

		expect(withoutSemantics.title_id).toBe(withSemantics.title_id);
		expect(withoutSemantics.title_id).toMatch(/^title:[a-f0-9]{8}$/);
	});

	it('leaves missing feature labels unresolved instead of synthesizing a stored label', () => {
		const assembled = assemblePacketFromGrpcResponse({
			packet_key: `sha256:${'b'.repeat(64)}`,
			source_ref: 'src/lib/server/retrieval/example.ts',
			feature_id: 'retrieval.example',
		}, {
			serviceId: 'retrieval',
			methodName: 'Search',
			durationMs: 1,
			timestamp: new Date('2026-10-15T00:00:00.000Z'),
		});

		expect(assembled.feature_label).toBeNull();
		expect(assembled.title_id).toMatch(/^title:[a-f0-9]{8}$/);
	});
});
