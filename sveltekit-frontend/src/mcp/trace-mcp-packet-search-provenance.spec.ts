import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const source = readFileSync(resolve(process.cwd(), 'src/mcp/trace-mcp-server.ts'), 'utf8');

describe('TRACE MCP packet-search provenance', () => {
	const packetSearch = source.slice(source.indexOf("'atlas.packet_search'"), source.indexOf("'atlas.procedural_sequence_search'"));
	const denseDocs = source.slice(
		source.indexOf("if (input.scope === 'DOCS')"),
		source.indexOf('const {\n        feature_id', source.indexOf("if (input.scope === 'DOCS')")),
	);

	it('returns source and workspace revisions with the exact stored byte-span metadata', () => {
		expect(packetSearch).toMatch(/byte_start, byte_end, sha256, source_revision, workspace_revision, metadata/);
		expect(packetSearch).toContain('BEGIN READ ONLY');
	});

	it('keeps DOCS dense MCP responses candidate-only until task-bound ACE readback', () => {
		expect(denseDocs).toContain('buildDenseDocCandidateDiscoveryV1(response.hits)');
		expect(denseDocs).toContain("contextRequired: 'TASK_BOUND_ACE_READBACK'");
		expect(denseDocs).toContain('sourceTextIncluded: false');
		expect(denseDocs).toContain('const { hits: _rawHits, ...searchReceipt } = response');
		expect(denseDocs).toContain('buildExternalDocTaskContextV1({');
		expect(denseDocs).toContain('input.task_ref');
	});
});
