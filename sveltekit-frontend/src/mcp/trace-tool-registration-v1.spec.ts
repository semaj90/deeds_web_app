import { describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { registerDbInspectionTools } from './db-inspection-tools.js';
import { parseTraceBatchInputV1 } from './trace-batch-input-v1.js';
import { installTraceToolRegistrationV1, type TraceInputSchemaV1, type TraceToolHandlerV1 } from './trace-tool-registration-v1.js';

describe('TRACE registration over MCP transport', () => {
  it('discovers imported tools and preserves handler validation and observation on direct and batch paths', async () => {
    const server = new McpServer({ name: 'trace-boundary-test', version: '1' });
    const handlers = new Map<string, TraceToolHandlerV1>();
    const schemas = new Map<string, TraceInputSchemaV1>();
    const observations: string[] = [];
    installTraceToolRegistrationV1(server, (name, handler) => async (...args: unknown[]) => {
      observations.push(name);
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
      expect(observations).toEqual(['db.schema_overview', 'tools.batch_call', 'db.schema_overview', 'legacy.read']);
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
