import { describe, expect, it, vi } from 'vitest';
import { CAPTURED_DOC_TOOL_V1, registerCapturedDocToolsV1 } from './captured-doc-tools-v1.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createHash } from 'node:crypto';

describe('captured documentation MCP tool', () => {
  function setup() {
    const registerTool = vi.fn();
    const read = vi.fn(() => ({ schema: 'fixture' })) as any;
    registerCapturedDocToolsV1({ registerTool }, read);
    const [name, options, handler] = registerTool.mock.calls[0];
    return { name, options, handler, read };
  }
  it('registers a bounded read-only tool and forwards exact identity', async () => {
    const { name, options, handler, read } = setup();
    expect(name).toBe(CAPTURED_DOC_TOOL_V1);
    expect(options.annotations).toEqual({ readOnlyHint: true, destructiveHint: false, openWorldHint: false });
    const input = { site: 'oaklib', snapshot: '20261223T173449Z', url: 'https://incatools.github.io/ontology-access-kit/introduction.html' };
    expect(await handler(input)).toEqual({ content: [{ type: 'text', text: '{"schema":"fixture"}' }] });
    expect(read).toHaveBeenCalledWith(expect.objectContaining({ ...input, maxBytes: 24000 }));
  });
  it('rejects traversal, extra fields and oversized requests before reading', async () => {
    const { handler, read } = setup();
    const input = { site: 'oaklib', snapshot: '20261223T173449Z', url: 'https://incatools.github.io/ontology-access-kit/introduction.html' };
    for (const invalid of [{ ...input, snapshot: '../escape' }, { ...input, maxBytes: 100001 }, { ...input, path: 'secret' }])
      expect(await handler(invalid)).toMatchObject({ isError: true });
    expect(read).not.toHaveBeenCalled();
  });
  it('does not leak filesystem errors', async () => {
    const { handler, read } = setup();
    read.mockImplementation(() => { throw Error('private path'); });
    expect(await handler({ site: 'oaklib', snapshot: '20261223T173449Z', url: 'https://example.org' }))
      .toEqual({ content: [{ type: 'text', text: 'CAPTURE_UNAVAILABLE' }], isError: true });
  });
  it('returns verified local OAK bytes through MCP transport', async () => {
    const server = new McpServer({ name: 'capture-test', version: '1' });
    registerCapturedDocToolsV1(server);
    const client = new Client({ name: 'capture-test-client', version: '1' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    try {
      expect((await client.listTools()).tools.map(t => t.name)).toContain(CAPTURED_DOC_TOOL_V1);
      const response = await client.callTool({ name: CAPTURED_DOC_TOOL_V1, arguments: {
        site: 'oaklib', snapshot: '20261223T173449Z',
        url: 'https://incatools.github.io/ontology-access-kit/introduction.html',
      } });
      const block = response.content as Array<{ type: string; text: string }>;
      const page = JSON.parse(block[0].text);
      expect(page.sourceRevision).toBe('sha256:' + createHash('sha256').update(page.markdown).digest('hex'));
      expect(page.writesPerformed).toBe(false);
      expect(page.productVersion).toBeNull();
    } finally { await client.close(); await server.close(); }
  });
  it('reads a version-pinned DSPy page and refuses a different version', async () => {
    const server = new McpServer({ name: 'capture-test', version: '1' });
    registerCapturedDocToolsV1(server);
    const client = new Client({ name: 'capture-test-client', version: '1' });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    await server.connect(st); await client.connect(ct);
    const args = {site:'dspy', snapshot:'20261218T045258Z-053564a1211d', url:'https://dspy.ai/3.5.0/'};
    try {
      const result = await client.callTool({name:CAPTURED_DOC_TOOL_V1,arguments:args});
      const page = JSON.parse((result.content as Array<{text:string}>)[0].text);
      expect(page.productVersion).toBe('3.5.0');
      expect(page.sourceRevision).toBe('sha256:' + createHash('sha256').update(page.markdown).digest('hex'));
      const rejected = await client.callTool({name:CAPTURED_DOC_TOOL_V1,arguments:{...args,url:'https://dspy.ai/3.4.0/'}});
      expect(rejected.isError).toBe(true);
    } finally { await client.close(); await server.close(); }
  });
});
