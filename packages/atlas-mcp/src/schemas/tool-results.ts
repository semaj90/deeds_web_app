import { z } from 'zod';
import { AtlasEvidenceSchema, type AtlasEvidence } from './evidence.js';

export const AtlasToolResultSchema = <T extends z.ZodTypeAny>(dataSchema: T) =>
  z.object({
    ok: z.boolean(),
    data: dataSchema,
    evidence: AtlasEvidenceSchema,
  });

export interface AtlasToolResult<T> {
  ok: boolean;
  data: T;
  evidence: AtlasEvidence;
}

export interface McpToolResponse<T> {
  [key: string]: unknown;
  isError?: boolean;
  structuredContent: AtlasToolResult<T>;
  content: Array<{ type: 'text'; text: string }>;
}

/**
 * Wraps every tool result in the mandatory AtlasEvidence envelope and provides
 * both structuredContent and concise JSON text content for MCP compatibility.
 */
export function buildToolResponse<T>(
  ok: boolean,
  data: T,
  evidence: AtlasEvidence,
  isError = false
): McpToolResponse<T> {
  const payload: AtlasToolResult<T> = {
    ok,
    data,
    evidence,
  };
  return {
    isError,
    structuredContent: payload,
    content: [
      {
        type: 'text',
        text: JSON.stringify(payload, null, 2),
      },
    ],
  };
}
