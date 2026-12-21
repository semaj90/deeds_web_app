import { describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { registerDbInspectionTools } from './db-inspection-tools.js';
import { parseTraceBatchInputV1 } from './trace-batch-input-v1.js';
import { installTraceToolRegistrationV1, isTraceBatchReadOnlyV1, isTraceBatchAllowedV1, type TraceInputSchemaV1, type TraceToolHandlerV1, type TraceToolDescriptorV1 } from './trace-tool-registration-v1.js';
import { selectToolsForQuery } from '../lib/server/ai/tool-selection.js';

describe('TRACE registration over MCP transport', () => {
  it('requires explicit read-only annotations and rejects destructive or unknown tools', async () => {
    const server = new McpServer({ name: 'read-only-test', version: '1' });
    const descriptors = new Map<string, TraceToolDescriptorV1>();
    installTraceToolRegistrationV1(server, (_name, handler) => handler, new Map(), new Map(), descriptors);
    server.registerTool('safe', { description: 'Read', inputSchema: z.object({}), annotations: { readOnlyHint: true, destructiveHint: false } }, async () => ({ content: [] }));
    server.registerTool('unsafe', { description: 'Write', inputSchema: z.object({}), annotations: { readOnlyHint: true, destructiveHint: true } }, async () => ({ content: [] }));
    server.registerTool('unknown', { description: 'Unknown', inputSchema: z.object({}) }, async () => ({ content: [] }));
    expect(isTraceBatchReadOnlyV1(descriptors.get('safe'))).toBe(true);
    expect(isTraceBatchReadOnlyV1(descriptors.get('unsafe'))).toBe(false);
    expect(isTraceBatchReadOnlyV1(descriptors.get('unknown'))).toBe(false);
    expect(isTraceBatchReadOnlyV1(undefined)).toBe(false);
    const read = descriptors.get('safe');
    expect(isTraceBatchAllowedV1('db.table_inspect', read)).toBe(true);
    expect(isTraceBatchAllowedV1('db.schema_overview', read)).toBe(true);
    expect(isTraceBatchAllowedV1('safe', read)).toBe(false);
    expect(isTraceBatchAllowedV1('db.table_inspect', descriptors.get('unsafe'))).toBe(false);
    expect(isTraceBatchAllowedV1('db.table_inspect', undefined)).toBe(false);
    expect(isTraceBatchAllowedV1('tools.batch_call', read)).toBe(false);
    await server.close();
  });
  it('discovers registered tools outside the static catalog using their real schemas', async () => {
    const server = new McpServer({ name: 'descriptor-test', version: '1' });
    const handlers = new Map<string, TraceToolHandlerV1>();
    const schemas = new Map<string, TraceInputSchemaV1>();
    const descriptors = new Map<string, TraceToolDescriptorV1>();
    installTraceToolRegistrationV1(server, (_name, handler) => handler, handlers, schemas, descriptors);
    server.registerTool('custom.quasar_probe', { description: 'Inspect quasar calibration artifacts',
      inputSchema: z.object({ artifact: z.string() }) }, async () => ({ content: [] }));
    (server as any).tool('custom.nebula_probe', 'Inspect nebula observatory records', { record: z.string() }, async () => ({ content: [] }));
    const result = await selectToolsForQuery({ query: 'quasar calibration artifacts', topK: 1,
      registeredToolNames: [...handlers.keys()], registeredToolDescriptors: descriptors });
    expect(result.mcp_names).toEqual(['custom.quasar_probe']);
    expect(result.selection_trace.lexical_ranking).toMatchObject({
      revision: 'tool-catalog-bm25-v1', authorization_granted: false,
      scores: [{ name: 'custom.quasar_probe', exact_name_match: false }],
    });
    expect(result.selection_trace.lexical_ranking?.catalog_sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(result.selection_trace.lexical_ranking!.scores[0].score).toBeGreaterThan(0);
    expect(result.tool_defs[0]?.function.parameters).toMatchObject({ type: 'object', required: ['artifact'],
      properties: { artifact: { type: 'string' } } });
    expect((await selectToolsForQuery({ query: 'quasar', registeredToolNames: [], registeredToolDescriptors: descriptors })).mcp_names).toEqual([]);
    const legacy = await selectToolsForQuery({ query: 'nebula observatory', topK: 1,
      registeredToolNames: [...handlers.keys()], registeredToolDescriptors: descriptors });
    expect(legacy.mcp_names).toEqual(['custom.nebula_probe']);
    expect(legacy.tool_defs[0]?.function.parameters).toMatchObject({ required: ['record'] });
    await server.close();
  });
  it('discovers imported tools and preserves handler validation and observation on direct and batch paths', async () => {
    const server = new McpServer({ name: 'trace-boundary-test', version: '1' });
    const handlers = new Map<string, TraceToolHandlerV1>();
    const schemas = new Map<string, TraceInputSchemaV1>();
    const observations: string[] = [];
    installTraceToolRegistrationV1(server, (name, handler) => async (...args: unknown[]) => {
      if (name !== 'tools.batch_call') observations.push(name);
      return handler(...args);
    }, handlers, schemas);
    const queries: string[] = [];
    const pool = { connect: async () => ({
      query: async (sql: string) => { queries.push(sql); return { rows: [] }; },
      release: () => {},
    }) };
    const dispatcher = { wrap: (handler: unknown) => handler };
    registerDbInspectionTools(server, pool, dispatcher as any);
    (server as any).tool('legacy.read', 'Legacy fixture', async () => ({ content: [{ type: 'text', text: 'legacy' }] }));
    server.registerTool('tools.batch_call', { inputSchema: z.object({}) }, async () => {
      const args = parseTraceBatchInputV1(schemas.get('db.schema_overview'), {});
      if (!args) throw new Error('missing schema');
      const result = await handlers.get('db.schema_overview')!(args);
      return { content: [{ type: 'text', text: JSON.stringify(result) }] };
    });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'test', version: '1' });
    try {
      await server.connect(st);
      await client.connect(ct);
      const names = (await client.listTools()).tools.map((tool) => tool.name);
      expect(names.sort()).toEqual([...handlers.keys()].sort());
      await client.callTool({ name: 'db.schema_overview', arguments: {} });
      await client.callTool({ name: 'tools.batch_call', arguments: {} });
      await client.callTool({ name: 'legacy.read', arguments: {} });
      expect(observations).toEqual(['db.schema_overview', 'db.schema_overview', 'legacy.read']);
      expect(queries.filter((sql) => sql === 'BEGIN TRANSACTION READ ONLY')).toHaveLength(2);
      expect(parseTraceBatchInputV1(schemas.get('db.schema_overview'), { sql: 'DELETE' })).toBeUndefined();
      expect(parseTraceBatchInputV1(schemas.get('legacy.read'), {})).toBeUndefined();
      expect(handlers.has('legacy.read')).toBe(true);
    } finally {
      await client.close();
      await server.close();
    }
  });
});
