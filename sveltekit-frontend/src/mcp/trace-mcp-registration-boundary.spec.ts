import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('TRACE MCP registration boundary', () => {
  it('installs the shared registry and observation wrappers before imported registries', () => {
    const source = readFileSync(resolve(process.cwd(), 'src/mcp/trace-mcp-server.ts'), 'utf8');
    const firstImportedRegistration = source.indexOf('registerNewTools(server');

    expect(firstImportedRegistration).toBeGreaterThan(-1);
    expect(source.indexOf('const toolRegistry = new Map')).toBeLessThan(firstImportedRegistration);
    expect(source.indexOf('const _origRegister = server.registerTool.bind(server)')).toBeLessThan(firstImportedRegistration);
    expect(source.indexOf('const _origTool = server.tool.bind(server)')).toBeLessThan(firstImportedRegistration);
  });

  it('limits batch execution to an explicit read-only allowlist without detached timeout races', () => {
    const source = readFileSync(resolve(process.cwd(), 'src/mcp/trace-mcp-server.ts'), 'utf8');
    const batchStart = source.indexOf("'tools.batch_call'");
    const batchEnd = source.indexOf('// ── codebase.context_for_file', batchStart);
    const batchSource = source.slice(batchStart, batchEnd);

    expect(batchSource).toContain('const BATCH_READ_ONLY_ALLOWLIST = new Set');
    expect(batchSource).toContain("'db.schema_overview'");
    expect(batchSource).toContain("'db.table_inspect'");
    expect(batchSource).toContain('!BATCH_READ_ONLY_ALLOWLIST.has(call.name)');
    expect(batchSource).toContain('parseTraceBatchInputV1(schema, call.arguments)');
    expect(batchSource).toContain('handler(parsed, extra)');
    expect(batchSource).not.toContain('Promise.race');
    expect(batchSource).not.toContain('timeoutMs');
  });

  it('does not add durable Engram observations around read-only DB inspection tools', () => {
    const source = readFileSync(resolve(process.cwd(), 'src/mcp/trace-mcp-server.ts'), 'utf8');
    const wrapperStart = source.indexOf('const wrappedHandler = async (args: any, extra: any)');
    const wrapperEnd = source.indexOf('const _origTool = server.tool.bind(server)', wrapperStart);
    const wrapperSource = source.slice(wrapperStart, wrapperEnd);

    expect(source).toContain('const NON_PERSISTENT_OBSERVABILITY_TOOLS = new Set');
    expect(wrapperSource).toContain('if (!NON_PERSISTENT_OBSERVABILITY_TOOLS.has(name))');
    expect(wrapperSource.match(/if \(!NON_PERSISTENT_OBSERVABILITY_TOOLS\.has\(name\)\)/g)).toHaveLength(2);
    const nonPersistentToolsStart = source.indexOf('const NON_PERSISTENT_OBSERVABILITY_TOOLS = new Set');
    const nonPersistentToolsEnd = source.indexOf(']);', nonPersistentToolsStart);
    const nonPersistentTools = source.slice(nonPersistentToolsStart, nonPersistentToolsEnd);
    expect(nonPersistentTools).toContain("'db.schema_overview'");
    expect(nonPersistentTools).toContain("'db.table_inspect'");
  });

  it('does not invent confidence or treat handler completion as verified utility', () => {
    const source = readFileSync(resolve(process.cwd(), 'src/mcp/trace-mcp-server.ts'), 'utf8');
    const wrapperStart = source.indexOf('const wrappedHandler = async (args: any, extra: any)');
    const wrapperEnd = source.indexOf('server.registerTool(', wrapperStart);
    const wrapperSource = source.slice(wrapperStart, wrapperEnd);

    expect(wrapperSource).toContain("observation_confidence: 'UNASSESSED'");
    expect(wrapperSource).toContain('HANDLER_RETURNED_NOT_INDEPENDENTLY_VERIFIED');
    expect(wrapperSource).toContain('HANDLER_THROWN_NOT_INDEPENDENTLY_VERIFIED');
    expect(wrapperSource).not.toContain('confidence: 0.9');
    expect(wrapperSource).not.toContain('confidence: 0.3');
  });

  it('uses the same observation wrapper for legacy and modern registrations', () => {
    const source = readFileSync(resolve(process.cwd(), 'src/mcp/trace-mcp-server.ts'), 'utf8');
    const modern = source.slice(source.indexOf('(server as any).registerTool ='), source.indexOf('const _origTool ='));
    const legacy = source.slice(source.indexOf('(server as any).tool ='), source.indexOf('registerNewTools(server'));
    expect(modern).toContain('wrapTraceToolHandler(name, handler)');
    expect(legacy).toContain('wrapTraceToolHandler(name, handler)');
    expect(modern.indexOf('_origRegister(')).toBeLessThan(modern.indexOf('toolRegistry.set('));
    expect(legacy.indexOf('(_origTool as any)(')).toBeLessThan(legacy.indexOf('toolRegistry.set('));
    expect(source).toContain('registeredToolNames: [...toolRegistry.keys()]');
  });

  it('does not persist caller-supplied markdown as an ACE candidate packet', () => {
    const source = readFileSync(resolve(process.cwd(), 'src/mcp/trace-mcp-server.ts'), 'utf8');
    const packetStart = source.indexOf('// Tool 5: build_ace_packet');
    const packetCall = source.indexOf('server.registerTool(', packetStart);
    const packetEnd = source.indexOf('server.registerTool(', packetCall + 1);
    const packetSource = source.slice(packetCall, packetEnd);

    expect(packetSource).toContain('sourceRef: z.string().min(1)');
    expect(packetSource).not.toContain('markdown: z.string()');
    expect(packetSource).not.toContain('markdown,');
    expect(packetSource).toContain('canonical ContextManifest admission');

    const workerStart = source.indexOf("job.kind === 'context.build_ace_packet'");
    const workerEnd = source.indexOf("job.kind === 'context.build_indexed_source_packet'", workerStart);
    const workerSource = source.slice(workerStart, workerEnd);
    expect(workerSource).toContain('WORKSPACE_SOURCE_REF_REQUIRED');
    expect(workerSource).not.toContain('payload.markdown');
  });
});
