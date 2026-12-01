import type { RequestHandler } from './$types';
import type { RequestEvent } from '@sveltejs/kit';
import { json } from '@sveltejs/kit';
import { ENV } from '$lib/server/env.server.js';
import { LLAMA_SERVER_BASE_URL, LOCAL_VLM_MODEL } from '$lib/server/ai/local-llama-provider.js';
import { z } from 'zod';
import { recordSearchQuery } from '$lib/server/features/observability/index.js';
import { parseToolCalls } from '$lib/server/ai/tool-shim.js';
import { requiredA2aToolPermission } from '$lib/agent/tool-permissions.js';
import { derivePermissionGrant, hasPermission } from '$lib/server/auth/tool-authorization.js';

const agentChatSchema = z.object({
	prompt: z.string().max(10000).optional(),
	message: z.string().max(10000).optional()
}).refine(d => (d.prompt?.trim() || d.message?.trim()), {
	message: 'Either prompt or message is required'
});

/** Tool definitions — ordered by lookup priority: glossary → rag → web → ripgrep */
const AGENT_TOOLS = [
	{
		type: 'function' as const,
		function: {
			name: 'glossary_search',
			description: 'Search the legal glossary for term definitions, legal concepts, and terminology. PREFER THIS FIRST for any question asking "what is [term]?", "define [term]", meaning of legal language, statutes, or concepts before using web or RAG search.',
			parameters: {
				type: 'object',
				required: ['query'],
				properties: {
					query: { type: 'string', description: 'Legal term or concept to look up' },
					limit: { type: 'number', description: 'Max results (default: 5)' }
				}
			}
		}
	},
	{
		type: 'function' as const,
		function: {
			name: 'atlas_agentic_query',
			description: 'Classify the query and retrieve bounded Parent Atlas source references. Unadmitted candidates return a block status; raw document text is not supplied.',
			parameters: {
				type: 'object',
				required: ['query'],
				properties: {
					query: { type: 'string', description: 'User query' },
					max_cards: { type: 'number', description: 'Bounded source reference limit (1–12)' },
					domain: { type: 'string', description: 'Optional retrieval domain' }
				}
			}
		}
	},
	{
		type: 'function' as const,
		function: {
			name: 'web_search',
			description: 'Search the web for current legal information, case law, or documentation. Use only when glossary and RAG searches cannot answer the question or when up-to-date external information is needed.',
			parameters: {
				type: 'object',
				required: ['query'],
				properties: {
					query: { type: 'string', description: 'Search query' },
					searchType: {
						type: 'string',
						enum: ['general', 'stackoverflow', 'github', 'docs'],
						description: 'Type of search (default: general)'
					},
					maxResults: { type: 'number', description: 'Max results to return (default: 5)' }
				}
			}
		}
	},
	{
		type: 'function' as const,
		function: {
			name: 'ripgrep_search',
			description: 'Search the codebase or project files for patterns using regex. Use for finding specific code, evidence references, or text patterns across project files.',
			parameters: {
				type: 'object',
				required: ['pattern'],
				properties: {
					pattern: { type: 'string', description: 'Regex pattern to search for' },
					fileType: { type: 'string', description: 'File type filter (ts, svelte, md, etc.)' },
					ignoreCase: { type: 'boolean', description: 'Case-insensitive search' },
					maxResults: { type: 'number', description: 'Max matches (default: 20)' }
				}
			}
		}
	},
];

/** Unified tool result shape — all tools return this so synthesis prompt stays stable */
interface ToolResult {
	ok: boolean;
	tool: string;
	query: string;
	results: string;
	count: number;
	durationMs: number;
}

const TOOL_TIMEOUT_MS: Record<string, number> = {
	web_search: 8_000,
	ripgrep_search: 5_000,
	atlas_agentic_query: 10_000,
	glossary_search: 3_000,
};

/** Execute a tool call and return a normalised ToolResult */
async function executeTool(name: string, args: Record<string, unknown>, event: RequestEvent): Promise<ToolResult> {
	const start = Date.now();
	const query = String(args.query || args.pattern || '');
	try {
		const timeout = TOOL_TIMEOUT_MS[name] ?? 5_000;
		switch (name) {
			case 'web_search': {
				const { webSearch, formatWebSearchResults } = await import('$lib/server/agent/tools/web-search.js');
				const searchResult = await Promise.race([
					webSearch({ query, maxResults: Number(args.maxResults ?? 5), searchType: (args.searchType as 'general' | 'stackoverflow' | 'github' | 'docs') || 'general' }),
					new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), timeout))
				]);
				const typedSearch = searchResult as Awaited<ReturnType<typeof webSearch>>;
				const results = formatWebSearchResults(typedSearch);
				const searchItems = (typedSearch as unknown as Record<string, unknown>).results;
				return { ok: true, tool: name, query, results, count: Array.isArray(searchItems) ? searchItems.length : 0, durationMs: Date.now() - start };
			}
			case 'ripgrep_search': {
				const { ripgrepSearch, formatRipgrepResults } = await import('$lib/server/agent/tools/ripgrep-search.js');
				const rgResult = await Promise.race([
					ripgrepSearch({ pattern: String(args.pattern || ''), fileType: args.fileType ? String(args.fileType) : undefined, ignoreCase: Boolean(args.ignoreCase ?? false), maxResults: Number(args.maxResults ?? 20) }),
					new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), timeout))
				]);
				const typedRg = rgResult as Awaited<ReturnType<typeof ripgrepSearch>>;
				const results = formatRipgrepResults(typedRg);
				const rgMatches = (typedRg as unknown as Record<string, unknown>).matches;
				return { ok: true, tool: name, query, results, count: Array.isArray(rgMatches) ? rgMatches.length : 0, durationMs: Date.now() - start };
			}
			case 'atlas_agentic_query': {
				const permission = requiredA2aToolPermission('atlas.agentic_query');
				if (!event.locals.user || !hasPermission(derivePermissionGrant(event), permission)) {
					return { ok: false, tool: name, query, results: 'Permission denied for Parent Atlas query.', count: 0, durationMs: Date.now() - start };
				}
				await import('$lib/agent/register-tools.js');
				const { runTool } = await import('$lib/agent/tool-registry.js');
				const result = await runTool({
					name: 'atlas.agentic_query',
					arguments: { query, max_cards: args.max_cards, domain: args.domain },
				});
				return {
					ok: result.ok,
					tool: name,
					query,
					results: JSON.stringify(result.data ?? { error: result.error ?? 'Parent Atlas query unavailable' }),
					count: Number((result.data as { retrieval?: { candidateCount?: number } } | undefined)?.retrieval?.candidateCount ?? 0),
					durationMs: Date.now() - start,
				};
			}
			case 'glossary_search': {
				const { fetchGlossaryMatches } = await import('$lib/server/ace/context-assembler.js');
				const matches = await Promise.race([
					fetchGlossaryMatches(query),
					new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), timeout))
				]) as Awaited<ReturnType<typeof fetchGlossaryMatches>>;
				if (!matches || matches.length === 0)
					return { ok: true, tool: name, query, results: 'No glossary matches found for that term.', count: 0, durationMs: Date.now() - start };
				const cap = Number(args.limit ?? 5);
				const results = matches.slice(0, cap).map((m: { term: string; definition: string; category?: string; jurisdiction?: string }, i: number) => {
					const meta = [m.category, m.jurisdiction].filter(Boolean).join(' | ');
					return `${i + 1}. **${m.term}**: ${m.definition.slice(0, 300)}${meta ? ` (${meta})` : ''}`;
				}).join('\n\n');
				return { ok: true, tool: name, query, results, count: matches.length, durationMs: Date.now() - start };
			}
			default:
				return { ok: false, tool: name, query, results: `Unknown tool: ${name}`, count: 0, durationMs: Date.now() - start };
		}
	} catch (err) {
		// Tool failed — return structured error so synthesis can continue without aborting
		return { ok: false, tool: name, query, results: `[${name} failed]`, count: 0, durationMs: Date.now() - start };
	}
}

/** POST /api/agents/chat — Agent chat with llama-server tool calling (web search + ripgrep + RAG) */
export const POST: RequestHandler = async ({ request, locals }) => {
	if (!locals.user) return json({ error: 'Unauthorized' }, { status: 401 });
	try {
		const raw = await request.json();
		const parsed = agentChatSchema.safeParse(raw);
		if (!parsed.success) {
			return json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' }, { status: 400 });
		}
		const prompt = parsed.data.prompt || parsed.data.message || '';

		recordSearchQuery({ query: prompt, pipeline: 'ace', cacheHit: false, userId: locals.user.id });

		const messages: Array<{ role: string; content: string }> = [
			{
				role: 'system',
				content: `You are an AI agent assistant for a legal investigation platform.

Tool priority order:
1. **glossary_search** — try first for legal term definitions and concepts
2. **atlas_agentic_query** — use for Parent Atlas retrieval and recommendations; it returns bounded source references and admission status, never raw retrieved text
3. **web_search** — use only for current external information when local sources are insufficient
4. **ripgrep_search** — use for specific project-code patterns

Rules:
- For definition-style questions, call glossary_search before any other tool
- If glossary returns 0 results, use atlas_agentic_query for admitted local evidence; use web_search only when current external information is needed
- Provide structured, actionable responses with citations where appropriate
- When citing tool results, include the relevance score`
			},
			{ role: 'user', content: prompt }
		];

		const toolResults: Array<ToolResult> = [];
		let toolRounds = 0;
		const MAX_TOOL_ROUNDS = 3;
		const MAX_TOTAL_TOOL_CALLS = 4;
		let totalToolCalls = 0;

		// Iterative tool calling loop
		while (toolRounds < MAX_TOOL_ROUNDS) {
			const chatRes = await fetch(`${LLAMA_SERVER_BASE_URL}/chat/completions`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					model: LOCAL_VLM_MODEL,
					messages,
					stream: false,
					tools: AGENT_TOOLS,
					temperature: 0.1,
					top_k: 20,
					top_p: 0.8,
					max_tokens: 1024,
				}),
				signal: AbortSignal.timeout(60_000)
			});

			if (!chatRes.ok) {
				return json({ error: 'Agent service unavailable' }, { status: 502 });
			}

			const data = await chatRes.json() as {
				choices?: Array<{ message?: { content?: string; tool_calls?: Array<{ function?: { name?: string; arguments?: unknown } }> } }>;
			};
			const assistantMessage = data.choices?.[0]?.message ?? {};

			// Check if LLM wants to call tools
			let toolCalls = assistantMessage.tool_calls;
			if ((!toolCalls || toolCalls.length === 0) && typeof assistantMessage.content === 'string') {
				const parsed = parseToolCalls(assistantMessage.content);
				if (parsed.length > 0) {
					toolCalls = parsed.map((tc, index) => ({
						id: `toolcall-${toolRounds + 1}-${index + 1}`,
						type: 'function' as const,
						function: {
							name: tc.tool,
							arguments: JSON.stringify(tc.args ?? {}),
						},
					}));
				}
			}
			if (!toolCalls || toolCalls.length === 0) {
				// No tool calls — return final response with trace
				return json({
					response: assistantMessage.content || '',
					toolResults,
					model: LOCAL_VLM_MODEL,
					_trace: { toolRounds, totalToolCalls, toolLatencyMs: toolResults.reduce((s, r) => s + r.durationMs, 0) }
				});
			}

			// Execute all tool calls (respecting hard cap)
			messages.push({ role: 'assistant', content: assistantMessage.content || '' });

			for (const tc of toolCalls) {
				if (totalToolCalls >= MAX_TOTAL_TOOL_CALLS) break;
				const toolName = tc.function?.name;
				const rawToolArgs = tc.function?.arguments;
				let toolArgs: Record<string, unknown> = {};
				if (typeof rawToolArgs === 'string') {
					try {
						const parsedArgs: unknown = JSON.parse(rawToolArgs);
						if (parsedArgs && typeof parsedArgs === 'object' && !Array.isArray(parsedArgs)) toolArgs = parsedArgs as Record<string, unknown>;
					} catch {
						toolArgs = {};
					}
				} else if (rawToolArgs && typeof rawToolArgs === 'object' && !Array.isArray(rawToolArgs)) {
					toolArgs = rawToolArgs as Record<string, unknown>;
				}
				if (!toolName) continue;

				const tr = await executeTool(toolName, toolArgs, { locals } as RequestEvent);
				toolResults.push(tr);
				totalToolCalls++;
				// Always append — if tool failed, structured error in results lets model synthesise gracefully
				messages.push({ role: 'tool', content: tr.results });
			}

			toolRounds++;
		}

		// Exhausted tool rounds — get final response with trace
		const finalRes = await fetch(`${LLAMA_SERVER_BASE_URL}/chat/completions`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				model: LOCAL_VLM_MODEL,
				messages,
				stream: false,
				temperature: 0.1,
				top_k: 20,
				top_p: 0.8,
				max_tokens: 1024
			}),
			signal: AbortSignal.timeout(30_000)
		});

		const finalData = finalRes.ok ? await finalRes.json() : null;
		return json({
			response: finalData?.choices?.[0]?.message?.content || 'Agent completed tool calls but could not generate a final response.',
			toolResults,
			model: LOCAL_VLM_MODEL,
			_trace: { toolRounds, totalToolCalls, toolLatencyMs: toolResults.reduce((s, r) => s + r.durationMs, 0) }
		});
	} catch (err) {
		console.error('[/api/agents/chat]', err);
		return json({ error: 'Agent chat failed' }, { status: 503 });
	}
};
