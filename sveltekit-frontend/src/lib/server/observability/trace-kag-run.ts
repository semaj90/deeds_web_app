import { buildLangfuseSafeMetadataV1, getLangfuse } from './langfuse.js';

export interface TraceKagRunParams {
  query: string;
  selectedCards: Array<any>;
  toonHash?: string;
  mcpCalls?: Array<{
    tool: string;
    input?: any;
    output?: any;
    metadata?: Record<string, unknown>;
  }>;
  cacheHits?: Record<string, unknown> | number;
  bifrostModel?: string;
  output?: string;
  error?: any;
}

export function buildKagLangfuseTraceMetadataV1(params: Pick<TraceKagRunParams,
  'query' | 'selectedCards' | 'mcpCalls' | 'cacheHits' | 'bifrostModel' | 'error'>) {
  return buildLangfuseSafeMetadataV1({
    queryLength: Buffer.byteLength(params.query, 'utf8'),
    cardsCount: params.selectedCards.length,
    callCount: params.mcpCalls?.length ?? 0,
    cacheHits: typeof params.cacheHits === 'number' ? params.cacheHits : undefined,
    model: params.bifrostModel,
    hasError: !!params.error,
  });
}

/** Legacy export retained for callers; Langfuse receives only scalar telemetry fields. */
export function sanitizeObject(val: any): any {
  if (val instanceof Error) {
    return {
      name: val.name,
    };
  }
  return buildLangfuseSafeMetadataV1(val);
}

/**
 * Trace a KAG run (observability logging to Langfuse).
 */
export async function traceKagRun(params: TraceKagRunParams): Promise<void> {
  const langfuse = await getLangfuse();
  if (!langfuse) {
    return; // No-op when Langfuse is disabled or not configured
  }

  const {
    selectedCards,
    mcpCalls = [],
    cacheHits = 0,
    bifrostModel,
    output,
    error,
  } = params;

  try {
    const safeMetadata = buildKagLangfuseTraceMetadataV1(params);
    const trace = langfuse.trace({
      name: 'kag-run',
      tags: ['kag-run'],
      metadata: safeMetadata,
    });

    // Log the cards retrieval as a span
    const cardsSpan = trace.span({
      name: 'cards-retrieval',
      metadata: { cardsCount: selectedCards.length },
    });
    cardsSpan.end({ metadata: { cardsCount: selectedCards.length } });

    // Log MCP tool calls as individual spans
    if (mcpCalls.length > 0) {
      for (const call of mcpCalls) {
        const mcpSpan = trace.span({
          name: `mcp:${call.tool}`,
          metadata: buildLangfuseSafeMetadataV1({ toolName: call.tool, ...call.metadata }),
        });
        mcpSpan.end({
          metadata: buildLangfuseSafeMetadataV1({
            outputLength: typeof call.output === 'string' ? call.output.length : undefined,
            resultCount: Array.isArray(call.output) ? call.output.length : undefined,
          }),
        });
      }
    }

    // Log the synthesis generation using Langfuse generation trace if bifrostModel is specified
    if (bifrostModel) {
      const gen = trace.generation({
        name: 'synthesis-generation',
        model: bifrostModel,
        metadata: safeMetadata,
      });
      if (error) {
        gen.end({
          statusMessage: 'SYNTHESIS_FAILED',
          level: 'ERROR',
        });
      } else {
        gen.end({
          metadata: buildLangfuseSafeMetadataV1({ outputLength: output?.length }),
          level: 'DEFAULT',
        });
      }
    } else if (error) {
      // If error occurred but no generation trace was started, log it as an error span
      const errorSpan = trace.span({
        name: 'execution-error',
        metadata: { errorName: typeof error?.name === 'string' ? error.name : 'Error' },
      });
      errorSpan.end({
        statusMessage: 'KAG_RUN_FAILED',
        level: 'ERROR',
      });
    }
  } catch (err) {
    console.warn('[Langfuse] traceKagRun failed (non-fatal):', (err as Error).message);
  }
}
