/** Apply the same explicit Zod input schema used at MCP registration. */
export function parseTraceBatchInputV1(
  schema: { safeParse: (value: unknown) => { success: boolean; data?: unknown } } | undefined,
  input: unknown,
): Record<string, unknown> | undefined {
  if (!schema) return undefined;
  const parsed = schema.safeParse(input ?? {});
  if (!parsed.success || !parsed.data || typeof parsed.data !== 'object' || Array.isArray(parsed.data)) {
    return undefined;
  }
  return parsed.data as Record<string, unknown>;
}
