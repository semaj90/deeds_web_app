export type ToolDescriptor = {
  name: string;
  description: string;
  category: string;
  inputSchema: unknown;
};

export type ToolUsage = {
  name: string;
  lastUsedAt: number;
  callCount: number;
};

export type ToolSelectionInput = {
  query: string;
  turnNumber: number;
  tools: ToolDescriptor[];
  usage: ToolUsage[];
  requestedToolNames?: string[];
  requiredCategories?: string[];
  discoveryCallsInWindow: number;
  previousToolNames?: string[];
  subagentRole?: string;
  toolBudget?: number;
  rankedToolNames?: string[];
  alwaysIncludeToolNames?: string[];
  discoveredToolNames?: string[];
};

export type ToolSelectionResult = {
  selected: ToolDescriptor[];
  hiddenToolCount: number;
  reasonByTool: Record<string, string>;
  fallbackMode: 'NONE' | 'BOOTSTRAP_ALL' | 'DISCOVERY_FALLBACK_ALL' | 'REPLAY_COMPATIBILITY';
};

export const DEFAULT_ALWAYS_INCLUDE_TOOL_NAMES = [
  'tool_search',
  'read',
  'grep',
  'glob',
  'shell',
  'edit',
  'write',
  'task',
];

const TOOL_NAME_ALIASES: Record<string, string> = {
  tool_search: 'ops.search_tools',
};

const DEFAULT_TOOL_BUDGET = 24;
const MAX_RECENT_TOOLS = 50;
const MAX_DISCOVERY_CALLS_IN_WINDOW = 2;

function normalizeToolName(name: string): string {
  const normalized = String(name ?? '').trim();
  if (!normalized) return '';
  return TOOL_NAME_ALIASES[normalized] ?? normalized;
}

function uniqueOrdered(names: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const name of names) {
    const normalized = normalizeToolName(name);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    result.push(normalized);
  }
  return result;
}

function normalizeUsage(usage: ToolUsage[], maxRecent = MAX_RECENT_TOOLS): ToolUsage[] {
  const latest = new Map<string, ToolUsage>();
  for (const entry of usage) {
    const normalized = normalizeToolName(entry.name);
    if (!normalized) continue;
    const current = latest.get(normalized);
    const next = {
      name: normalized,
      lastUsedAt: Number.isFinite(entry.lastUsedAt) ? entry.lastUsedAt : 0,
      callCount: Number.isFinite(entry.callCount) ? Math.max(0, Math.trunc(entry.callCount)) : 0,
    };
    if (!current || next.lastUsedAt > current.lastUsedAt || (next.lastUsedAt === current.lastUsedAt && next.callCount > current.callCount)) {
      latest.set(normalized, next);
    }
  }

  return [...latest.values()]
    .sort((a, b) => {
      if (b.lastUsedAt !== a.lastUsedAt) return b.lastUsedAt - a.lastUsedAt;
      if (b.callCount !== a.callCount) return b.callCount - a.callCount;
      return a.name.localeCompare(b.name);
    })
    .slice(0, Math.max(0, Math.trunc(maxRecent)));
}

function queryTokens(query: string): string[] {
  return uniqueOrdered(
    toolCatalogTermsV1(String(query ?? '')),
  );
}

// Preserve complete identifiers alongside their component words.
export function toolCatalogTermsV1(text: string): string[] {
  const identifiers = text.match(/[\p{L}\p{N}_$]+(?:\.[\p{L}\p{N}_$]+)*/gu) ?? [];
  return identifiers.flatMap(id => {
    const split = id.replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
      .replace(/([a-z0-9])([A-Z])/g, '$1 $2').split(/[\s_.$]+/);
    return uniqueOrdered([id.toLowerCase(), ...split.map(part => part.toLowerCase())].filter(part => part.length >= 2));
  });
}

/** Extract searchable schema labels without indexing arbitrary values or unbounded objects. */
export function toolSchemaTermsV1(schema: unknown): string[] {
  const labels: string[] = [];
  const seen = new Set<object>();
  let remaining = 256;
  function visit(value: unknown, depth: number): void {
    if (!value || typeof value !== 'object' || depth > 6 || remaining-- <= 0 || seen.has(value)) return;
    seen.add(value);
    if (Array.isArray(value)) {
      for (const item of value.slice(0, 32)) visit(item, depth + 1);
      return;
    }
    const node = value as Record<string, unknown>;
    if (typeof node.description === 'string') labels.push(node.description.slice(0, 512));
    if (node.properties && typeof node.properties === 'object' && !Array.isArray(node.properties)) {
      for (const [name, property] of Object.entries(node.properties).slice(0, 64)) {
        labels.push(name.slice(0, 128));
        visit(property, depth + 1);
      }
    }
    for (const key of ['items', 'anyOf', 'oneOf', 'allOf']) visit(node[key], depth + 1);
  }
  visit(schema, 0);
  return toolCatalogTermsV1(labels.join(' '));
}

export function scoreToolsByQueryV1(query: string, tools: ToolDescriptor[], limit = tools.length): Array<{
  tool: ToolDescriptor; score: number; exactNameMatch: boolean;
}> {
  const tokens = queryTokens(query);
  const documents = tools.map(tool => {
    const terms = [...toolCatalogTermsV1(`${tool.name} ${tool.category} ${tool.description ?? ''}`),
      ...toolSchemaTermsV1(tool.inputSchema)];
    const frequencies = new Map<string, number>();
    for (const term of terms) frequencies.set(term, (frequencies.get(term) ?? 0) + 1);
    return { tool, frequencies, length: terms.length };
  });
  const averageLength = documents.reduce((sum, doc) => sum + doc.length, 0) / (documents.length || 1) || 1;
  const idf = new Map(tokens.map(term => {
    const df = documents.filter(doc => doc.frequencies.has(term)).length;
    return [term, Math.log(1 + (documents.length - df + 0.5) / (df + 0.5))] as const;
  }));
  const exactName = normalizeToolName(query).toLowerCase();
  return documents.map(({ tool, frequencies, length }) => {
    let score = tool.name.toLowerCase() === exactName ? 1000 : 0;
    for (const term of tokens) {
      const tf = frequencies.get(term) ?? 0;
      if (tf) score += (idf.get(term) ?? 0) * tf * 2.2 / (tf + 1.2 * (0.25 + 0.75 * length / averageLength));
    }
    return { tool, score, exactNameMatch: tool.name.toLowerCase() === exactName };
  })
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (a.tool.name !== b.tool.name) return a.tool.name.localeCompare(b.tool.name);
      return a.tool.category.localeCompare(b.tool.category);
    })
    .slice(0, Math.max(0, Math.trunc(limit)));
}

export function rankToolsByQuery(query: string, tools: ToolDescriptor[], limit = tools.length): ToolDescriptor[] {
  return scoreToolsByQueryV1(query, tools, limit).map(({ tool }) => tool);
}

function toolMap(tools: ToolDescriptor[]): Map<string, ToolDescriptor> {
  return new Map(tools.map((tool) => [normalizeToolName(tool.name), tool] as const));
}

function selectByNames(
  selectedNames: string[],
  catalog: Map<string, ToolDescriptor>,
  selected: ToolDescriptor[],
  reasons: Record<string, string>,
  reason: string,
  budget: number,
): number {
  let remaining = budget;
  if (remaining <= 0) return 0;
  for (const name of selectedNames) {
    if (remaining <= 0) break;
    const normalized = normalizeToolName(name);
    if (!normalized || selected.some((tool) => tool.name === normalized)) continue;
    const descriptor = catalog.get(normalized);
    if (!descriptor) continue;
    selected.push(descriptor);
    reasons[descriptor.name] = reason;
    remaining -= 1;
  }
  return remaining;
}

export function selectToolDescriptors(input: ToolSelectionInput): ToolSelectionResult {
  const budget = Math.max(1, Math.trunc(input.toolBudget ?? DEFAULT_TOOL_BUDGET));
  const catalog = toolMap(input.tools);
  const selected: ToolDescriptor[] = [];
  const reasonByTool: Record<string, string> = {};

  const alwaysInclude = uniqueOrdered([
    ...(input.alwaysIncludeToolNames ?? DEFAULT_ALWAYS_INCLUDE_TOOL_NAMES),
  ]);
  const explicitRequested = uniqueOrdered(input.requestedToolNames ?? []);
  const replayTools = uniqueOrdered(input.previousToolNames ?? []);
  const roleRequired = uniqueOrdered(input.requiredCategories ?? []).flatMap((category) =>
    input.tools.filter((tool) => tool.category === category).map((tool) => tool.name),
  );
  const discoveredTools = uniqueOrdered(input.discoveredToolNames ?? []);
  const recentTools = normalizeUsage(input.usage).map((usage) => usage.name);
  const rankedTools = uniqueOrdered(input.rankedToolNames ?? rankToolsByQuery(input.query, input.tools, budget * 2).map((tool) => tool.name));

  let fallbackMode: ToolSelectionResult['fallbackMode'] = 'NONE';
  let remaining = budget;

  if (input.turnNumber <= 3 && input.tools.length > budget) {
    fallbackMode = 'BOOTSTRAP_ALL';
  } else if (input.discoveryCallsInWindow >= MAX_DISCOVERY_CALLS_IN_WINDOW) {
    fallbackMode = 'DISCOVERY_FALLBACK_ALL';
  } else if (replayTools.length > 0) {
    fallbackMode = 'REPLAY_COMPATIBILITY';
  }

  remaining = selectByNames(replayTools, catalog, selected, reasonByTool, 'replay_compatibility', remaining);
  remaining = selectByNames(explicitRequested, catalog, selected, reasonByTool, 'explicit_request', remaining);
  remaining = selectByNames(alwaysInclude, catalog, selected, reasonByTool, 'always_include', remaining);
  remaining = selectByNames(roleRequired, catalog, selected, reasonByTool, 'role_required', remaining);
  remaining = selectByNames(discoveredTools, catalog, selected, reasonByTool, 'discovered', remaining);
  remaining = selectByNames(recentTools, catalog, selected, reasonByTool, 'recent_usage', remaining);
  remaining = selectByNames(rankedTools, catalog, selected, reasonByTool, 'query_ranked', remaining);

  if (remaining > 0) {
    for (const tool of input.tools) {
      if (selected.some((entry) => entry.name === tool.name)) continue;
      selected.push(tool);
      reasonByTool[tool.name] = 'budget_fill';
      remaining -= 1;
      if (remaining <= 0) break;
    }
  }

  return {
    selected,
    hiddenToolCount: Math.max(0, input.tools.length - selected.length),
    reasonByTool,
    fallbackMode,
  };
}

export function normalizeRecentToolUsage(usage: ToolUsage[], maxRecent = MAX_RECENT_TOOLS): ToolUsage[] {
  return normalizeUsage(usage, maxRecent);
}
