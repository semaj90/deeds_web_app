import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from 'zod';
import { runRgSearchAtlas } from '../lib/server/rg-atlas/run.js';
import { rgSearchAtlasOptionsSchema } from '../lib/server/rg-atlas/types.js';
import type { DispatcherMiddleware } from './dispatcher-middleware.js';
import { generateSessionId, createToolWithDispatcher } from './dispatcher-tool-integration.js';

const rgSearchAtlasToolInputSchema = rgSearchAtlasOptionsSchema.omit({ persist: true }).extend({
  mode: z.enum(['standard','top10_cheirank_diagnostic']).optional()
}).strict();

/**
 * Register RG-Atlas search tools.
 */
export function registerRgAtlasTools(server: McpServer, dispatcherMiddleware?: DispatcherMiddleware) {
  const sessionId_rg_atlas_search = generateSessionId();

  server.registerTool(
    'kb.rg_atlas_search',
    {
      description: 'Run an advisory repository search. The top10_cheirank_diagnostic mode aligns source symbols and reports historical graph coverage. Results require separate evidence admission.',
      inputSchema: rgSearchAtlasToolInputSchema
    },
    createToolWithDispatcher(
      dispatcherMiddleware,
      'kb.rg_atlas_search',
      sessionId_rg_atlas_search,
      async (opts) => {
        try {
          const { mode, ...search } = rgSearchAtlasToolInputSchema.parse(opts);
          if (mode === 'top10_cheirank_diagnostic') {
            if (Object.keys(search).some(key => key !== 'query'))
              throw Error('TOP10_DIAGNOSTIC_ACCEPTS_QUERY_ONLY');
            const { readTop10CheirankToolV1 } = await import('../lib/server/atlas/retrieval/top10-cheirank-tool-v1.js');
            const result = await readTop10CheirankToolV1(search.query);
            return { content: [{ type: 'text' as const, text: JSON.stringify(result) }] };
          }
          const result = await runRgSearchAtlas({ ...(search as any), persist: false });
          return {
            content: [{
              type: 'text' as const,
              text: JSON.stringify({
                runId: result.runId,
                hitCount: result.hits.length,
                topHits: result.hits.slice(0, 5).map(h => ({
                  path: h.filePath,
                  line: h.lineNumber,
                  score: h.scores.final,
                  snippet: h.snippet?.substring(0, 500)
                })),
                diagnostics: result.diagnostics
              }, null, 2)
            }]
          };
        } catch (err) {
          return {
            content: [{ type: 'text' as const, text: `RG-Atlas search failed: ${err instanceof Error ? err.message : String(err)}` }],
            isError: true
          };
        }
      }
    ,
    'READ_ONLY'
    )
  );
}
