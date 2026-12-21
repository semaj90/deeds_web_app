import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

export type TraceToolDescriptorV1 = { description: string; inputSchema: Record<string, unknown>; readOnlyHint?: boolean; destructiveHint?: boolean };

/** An explicit read-only annotation supplements the reviewed batch allowlist. */
export function isTraceBatchReadOnlyV1(descriptor: TraceToolDescriptorV1 | undefined): boolean {
  return descriptor?.readOnlyHint === true && descriptor.destructiveHint !== true;
}

// Only reviewed bounded catalog readers may be dispatched in a batch.
export const TRACE_BATCH_READ_ONLY_ALLOWLIST_V1: ReadonlySet<string> = new Set([
  'db.schema_overview',
  'db.table_inspect',
]);

export function isTraceBatchAllowedV1(name: string, descriptor: TraceToolDescriptorV1 | undefined): boolean {
  return TRACE_BATCH_READ_ONLY_ALLOWLIST_V1.has(name) && isTraceBatchReadOnlyV1(descriptor);
}

export type TraceToolHandlerV1 = (args: Record<string, unknown>, extra?: unknown) => Promise<unknown>;
export type TraceInputSchemaV1 = {
  safeParse: (value: unknown) => { success: boolean; data?: unknown };
};

/** Install before any imported tool registries are registered. */
export function installTraceToolRegistrationV1(
  server: McpServer,
  wrap: (name: string, handler: any) => any,
  handlers: Map<string, TraceToolHandlerV1>,
  schemas: Map<string, TraceInputSchemaV1>,
  descriptors?: Map<string, TraceToolDescriptorV1>,
): void {
  const originalRegister = server.registerTool.bind(server);
  // The SDK supports both modern and overloaded legacy registration signatures.
  const mutable = server as any;
  const originalTool = mutable.tool.bind(server);
  const recordDescriptor = (name: string, description: unknown, schema: any, annotations?: { readOnlyHint?: unknown; destructiveHint?: unknown }) => {
    if (!descriptors || typeof description !== 'string' || !description.trim()) return;
    try {
      const objectSchema = schema && typeof schema.safeParse === 'function' ? schema : z.object(schema ?? {});
      descriptors.set(name, { description, inputSchema: z.toJSONSchema(objectSchema) as Record<string, unknown>,
        readOnlyHint: typeof annotations?.readOnlyHint === 'boolean' ? annotations.readOnlyHint : undefined,
        destructiveHint: typeof annotations?.destructiveHint === 'boolean' ? annotations.destructiveHint : undefined });
    } catch {
      // Non-serializable schemas cannot safely be advertised for discovery.
    }
  };
  mutable.registerTool = (name: string, options: any, handler: any) => {
    const wrapped = wrap(name, handler);
    try {
      const registered = (originalRegister as any)(name, options, wrapped);
      if (typeof handler === 'function') {
        handlers.set(name, wrapped);
        if (typeof options?.inputSchema?.safeParse === 'function') schemas.set(name, options.inputSchema);
        recordDescriptor(name, options?.description, options?.inputSchema, options?.annotations);
      }
      return registered;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message.includes('already registered')) return undefined;
      throw error;
    }
  };
  mutable.tool = (name: string, ...rest: any[]) => {
    const handler = rest[rest.length - 1];
    const wrapped = wrap(name, handler);
    const args = [...rest];
    args[args.length - 1] = wrapped;
    const registered = (originalTool as any)(name, ...args);
    if (typeof handler === 'function') {
      handlers.set(name, wrapped);
      const options = rest.slice(0, -1);
      const description = typeof options[0] === 'string' ? options.shift() : undefined;
      const shape = options[0];
      recordDescriptor(name, description, shape && typeof shape === 'object' &&
        Object.values(shape).some((value: any) => typeof value?.safeParse === 'function') ? shape : undefined);
    }
    return registered;
  };
}
