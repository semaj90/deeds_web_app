import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const source = readFileSync(resolve(process.cwd(), 'src/mcp/trace-mcp-server.ts'), 'utf8');
const start = source.indexOf("'graph.materialize_pathway'");
const end = source.indexOf("'kb.search_pathways'", start);
const materializeTool = source.slice(start, end);

describe('TRACE pathway materialization admission gate', () => {
	it('fails closed until the governed validator and writer exist', () => {
		expect(materializeTool).toContain('PATHWAY_ADMISSION_WRITER_NOT_CONFIGURED');
		expect(materializeTool).toContain('OBSERVATION_ONLY');
		expect(materializeTool).toContain('no embedding, PostgreSQL, Redis, Qdrant');
		expect(materializeTool).not.toMatch(/getOrComputeEmbedding|INSERT INTO graph_pathway_cards|pool\.query|\.set\(/i);
	});
});
