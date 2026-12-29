/**
 * Local Deep Research (LDR) Client
 *
 * Typed HTTP client for the `local-deep-research` container (port 5000).
 * Flask + SocketIO service — multi-engine research using Gemma4 + SearXNG.
 *
 * Endpoints used:
 *   POST /research/api/start        → { research_id, status }
 *   GET  /history/status/{id}       → { status, query, progress }
 *   GET  /history/api               → { status, items }
 *   POST /api/v1/quick_summary       → { summary, findings }
 * These research routes require an authenticated LDR session.
 *
 * Redis cache schema:
 *   ldr:task:{queryHash}    STRING  { taskId, startedAt }   TTL 24h
 *   ldr:result:{queryHash}  STRING  LdrResearchResult JSON  TTL 4h
 *   ldr:history:recent      ZSET    queryHash → timestamp   TTL 24h
 */

import { getRedis } from '$lib/server/redis.js';
import { ENV } from '$lib/server/env.server.js';

// ── Constants ─────────────────────────────────────────────────────────────────

import { readFileSync } from 'node:fs';
import { parse } from 'dotenv';
function localHistoryConfig(){
  if (ENV.NODE_ENV!=='development'||ENV.LDR_BASE_URL) return {};
  try {
    const config=parse(readFileSync('.env.ldr.local'));
    if (!/^http:\/\/(localhost|127\.0\.0\.1):5000\/?$/.test(config.LDR_BASE_URL??'')) return {};
    return config;
  }catch{return {}}
}
const historyConfig:Record<string,string>=localHistoryConfig();
const LDR_BASE_URL = ENV.LDR_BASE_URL || historyConfig.LDR_BASE_URL?.replace(/\/$/,'');
const LDR_ENABLED = ((ENV as unknown as Record<string,string>).LDR_ENABLED ?? historyConfig.LDR_ENABLED) !== 'false';
const username=ENV.LDR_BASE_URL?ENV.LDR_USERNAME:historyConfig.LDR_USERNAME;
const password=ENV.LDR_BASE_URL?ENV.LDR_PASSWORD:historyConfig.LDR_PASSWORD;
export const historyConfigured=!!(LDR_ENABLED && LDR_BASE_URL && username && password);
const TASK_TTL = 24 * 60 * 60; // 24h
const RESULT_TTL = 4 * 60 * 60; // 4h
const TIMEOUT_MS = 15_000;

// ── FNV-1a hash ───────────────────────────────────────────────────────────────

function fnv1a8(s: string): string {
  let h = 0x811c9dc5 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

// ── Types ─────────────────────────────────────────────────────────────────────

export interface LdrSource {
  title: string;
  url: string;
  snippet: string;
}

export interface LdrResearchResult {
  taskId: string;
  query: string;
  queryHash: string;
  status: 'completed' | 'running' | 'failed' | 'cached';
  summary: string;
  sources: LdrSource[];
  sections?: Array<{ heading: string; content: string }>;
  metadata?: Record<string, unknown>;
  completedAt: string;
  durationMs?: number;
}

export interface LdrTaskRef {
  taskId: string;
  queryHash: string;
  startedAt: string;
}

// ── Low-level HTTP helpers ────────────────────────────────────────────────────

let ldrSession: { cookie: string; csrf: string; expires: number } | null = null;
let ldrLogin: Promise<NonNullable<typeof ldrSession>> | null = null;

async function authenticatedLdrSession(): Promise<{ cookie: string; csrf: string; expires: number }> {
  if (ldrSession && ldrSession.expires > Date.now()) return ldrSession;
  if (ldrLogin) return ldrLogin;
  if (!historyConfigured || !LDR_BASE_URL) throw new Error('LDR_AUTH_NOT_CONFIGURED');
  const base = LDR_BASE_URL;
  ldrLogin = (async () => {
    const signal = () => AbortSignal.timeout(15000);
    const cookieFrom = (r: Response) => r.headers.getSetCookie().find(c => c.startsWith('session='))?.split(';')[0];
    const initial = await fetch(`${base}/auth/csrf-token`, { signal: signal() });
    let cookie = cookieFrom(initial);
    const token = await initial.json() as { csrf_token?: string };
    if (!initial.ok || !cookie || !token.csrf_token) throw new Error('LDR_CSRF_UNAVAILABLE');
    const login = await fetch(`${base}/auth/login`, {
      method: 'POST', redirect: 'manual', signal: signal(),
      headers: { Cookie: cookie, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ username: username!, password: password!, csrf_token: token.csrf_token }),
    });
    cookie = cookieFrom(login) ?? cookie;
    const check = await fetch(`${base}/api/v1/`, { headers: { Cookie: cookie }, signal: signal(), redirect: 'manual' });
    if (!check.ok || !check.headers.get('content-type')?.includes('application/json')) throw new Error('LDR_AUTH_FAILED');
    const csrfResponse = await fetch(`${base}/auth/csrf-token`, { headers: { Cookie: cookie }, signal: signal() });
    const csrf = await csrfResponse.json() as { csrf_token?: string };
    if (!csrfResponse.ok || !csrf.csrf_token) throw new Error('LDR_CSRF_UNAVAILABLE');
    return ldrSession = { cookie, csrf: csrf.csrf_token, expires: Date.now() + 10 * 60 * 1000 };
  })();
  try { return await ldrLogin; } finally { ldrLogin = null; }
}

async function ldrFetch(path: string, init?: RequestInit): Promise<Response> {
  if (!ENV.LDR_BASE_URL && path !== '/history/api?limit=20') throw new Error('LDR_HISTORY_ONLY');
  if (!LDR_BASE_URL) throw new Error('LDR_BASE_URL not configured');
  const session = await authenticatedLdrSession();
  const response = await fetch(`${LDR_BASE_URL}${path}`, {
    ...init,
    redirect: 'manual',
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Cookie: session.cookie,
      'X-CSRFToken': session.csrf,
      ...(init?.headers ?? {}),
    },
  });
  if (response.status === 401 || response.status === 302 || response.status === 403) ldrSession = null;
  if (response.status >= 300 && response.status < 400) throw new Error('LDR_AUTH_REDIRECT');
  return response;
}

// ── API calls ─────────────────────────────────────────────────────────────────

/**
 * Start a new LDR research task. Returns taskId immediately (async).
 */
export async function startLdrResearch(
  query:   string,
  opts?:   { maxIterations?: number; searchEngines?: string[] },
): Promise<LdrTaskRef | null> {
  if (!LDR_ENABLED) return null;
  try {
    const res = await ldrFetch('/research/api/start', {
      method: 'POST',
      body:   JSON.stringify({
        query,
        iterations: opts?.maxIterations ?? 3,
        search_engine: opts?.searchEngines?.[0] ?? 'searxng',
      }),
    });
    if (!res.ok) return null;
    const data = await res.json() as { research_id?: string; id?: string; status?: string };
    const taskId = data.research_id ?? data.id ?? null;
    if (!taskId) return null;

    const ref: LdrTaskRef = {
      taskId,
      queryHash: fnv1a8(query),
      startedAt: new Date().toISOString(),
    };

    // Cache task ref in Redis
    const redis = getRedis();
    await redis.set(`ldr:task:${ref.queryHash}`, JSON.stringify(ref), 'EX', TASK_TTL).catch(() => {});

    return ref;
  } catch {
    return null;
  }
}

/**
 * Poll a running LDR task. Returns null if task not found or failed.
 */
export async function pollLdrTask(taskId: string): Promise<LdrResearchResult | null> {
  if (!LDR_ENABLED) return null;
  try {
    const res = await ldrFetch(`/history/status/${encodeURIComponent(taskId)}`);
    if (!res.ok) return null;
    const data = await res.json() as {
      status?:    string;
      query?:     string;
      summary?:   string;
      report?:    string;
      sources?:   LdrSource[];
      sections?:  Array<{ heading: string; content: string }>;
      duration?:  number;
      error?:     string;
    };

    if (data.status !== 'completed') return null;
    // The status endpoint only reports progress. Fetch the completed report separately.
    const reportResponse = await ldrFetch(`/history/report/${encodeURIComponent(taskId)}`);
    if (!reportResponse.ok) return null;
    const report = await reportResponse.json() as { status?: string; content?: string; query?: string };
    if (report.status !== 'success' || !report.content?.trim()) return null;
    data.query = report.query ?? data.query;
    data.report = report.content;
    const resourcesResponse = await ldrFetch(`/research/api/resources/${encodeURIComponent(taskId)}`);
    if (!resourcesResponse.ok) return null;
    const resourceData = await resourcesResponse.json() as { resources?: Array<{ url?: string; title?: string }> };
    data.sources = (Array.isArray(resourceData.resources) ? resourceData.resources : [])
      .filter((r): r is { url: string; title?: string } => typeof r.url === 'string' && /^https?:\/\//i.test(r.url))
      .map(r => ({ url: r.url, title: r.title ?? r.url, snippet: '' }));

    const result: LdrResearchResult = {
      taskId,
      query:       data.query ?? '',
      queryHash:   fnv1a8(data.query ?? ''),
      status:      'completed',
      summary:     data.summary ?? data.report ?? '',
      sources:     Array.isArray(data.sources) ? data.sources : [],
      sections:    data.sections,
      metadata:    { raw: data },
      completedAt: new Date().toISOString(),
      durationMs:  data.duration,
    };

    // Cache completed result
    const redis = getRedis();
    await redis.set(`ldr:result:${result.queryHash}`, JSON.stringify(result), 'EX', RESULT_TTL).catch(() => {});

    return result;
  } catch {
    return null;
  }
}

/**
 * Search LDR history for a matching query. Returns cached result if found.
 */
export async function searchLdrHistory(query: string, options: {historyOnly?:boolean} = {}): Promise<LdrResearchResult | null> {
  if (!LDR_ENABLED) return null;
  if (options.historyOnly) return lookupCompletedHistory(query,true);

  const qHash = fnv1a8(query);
  const redis = getRedis();

  // 1. Check Redis result cache
  try {
    const cached = await redis.get(`ldr:result:${qHash}`);
    if (cached) {
      return { ...(JSON.parse(cached) as LdrResearchResult), status: 'cached' };
    }
  } catch { /* cache miss */ }

  // 2. Check running task
  try {
    const taskRefStr = await redis.get(`ldr:task:${qHash}`);
    if (taskRefStr) {
      const ref = JSON.parse(taskRefStr) as LdrTaskRef;
      const completed = await pollLdrTask(ref.taskId);
      if (completed) return completed;
    }
  } catch { /* ignore */ }

  return lookupCompletedHistory(query);
}

async function lookupCompletedHistory(query: string, strict=false): Promise<LdrResearchResult | null> {
  try {
    const res = await ldrFetch(`/history/api?limit=20`);
    if (!res.ok) throw Error('LDR_HISTORY_UNAVAILABLE');
    const data = await res.json() as { items?: Array<{
      id?: string;
      research_id?: string;
      query?: string;
      status?: string;
      summary?: string;
      sources?: LdrSource[];
    }> };

    if(strict&&!Array.isArray(data.items)) throw Error('LDR_HISTORY_SHAPE');
    const ql = query.toLowerCase();
    const match = (Array.isArray(data.items) ? data.items : []).find(r =>
      r.status === 'completed' && !!r.query?.trim() &&
      (r.query?.toLowerCase().includes(ql) || ql.includes(r.query?.toLowerCase() ?? ''))
    );

    if (!match) return null;

    const taskId = match.id ?? match.research_id ?? '';
    return {
      taskId,
      query:       match.query ?? query,
      queryHash:   fnv1a8(match.query ?? query),
      status:      'completed',
      summary:     match.summary ?? '',
      sources:     Array.isArray(match.sources) ? match.sources : [],
      completedAt: new Date().toISOString(),
    };
  } catch (err) {
    if(strict) throw err;
    return null;
  }
}

/**
 * Quick synchronous summary (LDR one-shot mode, ~5s).
 */
export async function ldrQuickSummary(query: string): Promise<string | null> {
  if (!LDR_ENABLED) return null;
  try {
    const res = await ldrFetch('/api/v1/quick_summary', {
      method: 'POST',
      body:   JSON.stringify({ query, max_results: 5 }),
    });
    if (!res.ok) return null;
    const data = await res.json() as { summary?: string };
    return data.summary?.trim() ?? null;
  } catch {
    return null;
  }
}

/**
 * Health check — returns true if LDR is reachable.
 */
export async function ldrHealthCheck(): Promise<boolean> {
  if (!LDR_ENABLED) return false;
  try {
    const res = await fetch(`${LDR_BASE_URL}/api/v1/health`, {
      signal: AbortSignal.timeout(3000),
    });
    return res.ok;
  } catch {
    return false;
  }
}
