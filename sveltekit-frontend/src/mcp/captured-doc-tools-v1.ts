import { existsSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { readCapturedDocPageV1 } from '../../../scripts/atlas/lib/read-captured-doc-page-v1.mjs';

function repositoryRoot() {
  const cwd = process.cwd();
  for (const candidate of [cwd, path.dirname(cwd)]) {
    if (existsSync(path.join(candidate, 'scripts/atlas/lib/read-captured-doc-page-v1.mjs')) &&
        existsSync(path.join(candidate, '.okf/docs/oaklib/snapshots'))) return candidate;
  }
  throw Error('CAPTURE_ROOT_UNAVAILABLE');
}
export const CAPTURED_DOC_TOOL_V1 = 'read_captured_doc_page';

type Reader = typeof readCapturedDocPageV1;
type ToolServer = {
  registerTool(name: string, options: {
    description: string; inputSchema: z.ZodObject<any>;
    annotations: { readOnlyHint: boolean; destructiveHint: boolean; openWorldHint: boolean };
  }, handler: (args: any) => Promise<unknown>): void;
};

// Only captured, checksum-verified OAK pages. No network acquisition or writes.
export function registerCapturedDocToolsV1(server: ToolServer, read: Reader = readCapturedDocPageV1) {
  const inputSchema = z.object({
    site: z.enum(['oaklib', 'dspy']),
    snapshot: z.string().regex(/^\d{8}T\d{6}Z(?:-[a-f0-9]{12})?$/),
    url: z.string().url().max(2048),
    maxBytes: z.number().int().min(1).max(100000).default(24000),
  }).strict();
  server.registerTool(CAPTURED_DOC_TOOL_V1, {
    description: 'Read an exact official OAK or DSPy 3.5.0 page from a local capture. Verifies HTML and Markdown checksums; offsets refer to captured Markdown UTF-8 bytes. No crawling or persistence.',
    inputSchema,
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  }, async (args: unknown) => {
    const parsed = inputSchema.safeParse(args);
    if (!parsed.success) return { content: [{ type: 'text', text: 'CAPTURE_INPUT_INVALID' }], isError: true };
    try {
      const page = read({ root: repositoryRoot(), ...parsed.data });
      return { content: [{ type: 'text', text: JSON.stringify(page) }] };
    } catch (error) {
      const code = error instanceof Error && /^CAPTURE_[A-Z_]+$/.test(error.message)
        ? error.message : 'CAPTURE_UNAVAILABLE';
      return { content: [{ type: 'text', text: code }], isError: true };
    }
  });
}
