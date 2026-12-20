import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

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
): void {
  const originalRegister = server.registerTool.bind(server);
  // The SDK supports both modern and overloaded legacy registration signatures.
  const mutable = server as any;
  const originalTool = mutable.tool.bind(server);
  mutable.registerTool = (name: string, options: any, handler: any) => {
    const wrapped = wrap(name, handler);
    try {
      const registered = (originalRegister as any)(name, options, wrapped);
      if (typeof handler === 'function') {
        handlers.set(name, wrapped);
        if (typeof options?.inputSchema?.safeParse === 'function') schemas.set(name, options.inputSchema);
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
    if (typeof handler === 'function') handlers.set(name, wrapped);
    return registered;
  };
}
