import { z } from 'zod';

/** Client input for the legacy streaming route; cache identity is server-owned. */
export const aceStreamRequestV1Schema = z.object({
  query: z.string().trim().min(1).max(16_000),
  workspaceId: z.string().uuid().optional(),
}).strict();

export type AceStreamRequestV1 = z.infer<typeof aceStreamRequestV1Schema>;
