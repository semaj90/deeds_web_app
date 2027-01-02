#!/usr/bin/env node
/**
 * ensure-mcp-server.mjs
 *
 * Spawns trace-mcp-server.ts detached.
 * Uses the local TS loader instead of tsx so Windows startup does not depend
 * on spawning esbuild.exe.
 */

import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadRuntimeEnv } from '../src/lib/server/config/load-runtime-env.js';
import { waitForExistingTraceMcpV1 } from './trace-mcp-readiness-v1.mjs';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(scriptDir, '..');
const dotenvMode = process.env.DOTENV_LOAD_MODE ?? (process.env.NODE_ENV === 'production' ? 'process' : 'development');
loadRuntimeEnv({ cwd: projectRoot, mode: dotenvMode });

const TIMEOUT = 5000;
const STARTUP_DEADLINE_MS = 45_000;
const POLL_INTERVAL_MS = 500;
const REQUIRED_TOOLS = [
  'kag.record_agent_run',
  'kag.ingest_memory_directory',
  'runtime.simdjson_status',
  'runtime.sse_probe',
  'hypergraph.explain_activation',
  'trace.kag_search',
];

function getTraceMcpBase() {
  const host = process.env.TRACE_MCP_HOST ?? '127.0.0.1';
  const port = process.env.TRACE_MCP_PORT ?? '8788';
  return {
    host,
    port,
    base: process.env.TRACE_MCP_URL?.replace(/\/$/, '') ?? `http://${host}:${port}`,
  };
}

export async function isTraceMcpHealthy() {
  try {
    const { base } = getTraceMcpBase();
    const res = await fetch(`${base}/health`, { signal: AbortSignal.timeout(TIMEOUT) });
    if (!res.ok) return false;
    const body = await res.json();
    return body?.ok === true
      && body?.degraded === false
      && body?.dependencies?.mcp === true
      && body?.dependencies?.postgres === true
      && body?.dependencies?.redis === true;
  } catch {
    return false;
  }
}

async function describeUnhealthyListener() {
  const { base } = getTraceMcpBase();
  try {
    const res = await fetch(`${base}/health`, { signal: AbortSignal.timeout(TIMEOUT) });
    if (!res.ok) return [`/health returned HTTP ${res.status}`];
    const body = await res.json();
    const lines = ['mcp', 'postgres', 'redis']
      .filter((name) => body?.dependencies?.[name] !== true)
      .map((name) => `${name === 'redis' ? 'Redis/Valkey' : name} is down: ${body?.details?.[name]?.error ?? 'no detail reported'}`);
    if (lines.length) return [...lines, 'if these are Docker services, check that Docker Desktop is running'];
    return [`/health reports ok=${body?.ok} degraded=${body?.degraded}`];
  } catch (err) {
    return [`/health did not answer: ${err?.message ?? err}`];
  }
}

async function getTraceMcpTools() {
  try {
    const { base } = getTraceMcpBase();
    const res = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
      signal: AbortSignal.timeout(TIMEOUT),
    });
    if (!res.ok) return null;

    const raw = await res.text();
    let parsed = null;
    for (const line of raw.split('\n')) {
      if (line.startsWith('data: ')) {
        try {
          parsed = JSON.parse(line.slice(6));
          break;
        } catch {}
      }
    }
    if (!parsed) {
      try { parsed = JSON.parse(raw); } catch { return null; }
    }

    const tools = parsed?.result?.tools;
    if (!Array.isArray(tools)) return null;
    return tools.map((tool) => typeof tool?.name === 'string' ? tool.name : null).filter(Boolean);
  } catch {
    return null;
  }
}

function hasTraceMcpListener() {
  if (process.platform !== 'win32') return false;
  const { port } = getTraceMcpBase();

  try {
    const ps = spawnSync(
      'powershell',
      [
        '-NoProfile',
        '-Command',
        `$tcp = Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1; if ($tcp) { exit 0 } else { exit 1 }`,
      ],
      { stdio: 'ignore' }
    );
    return ps.status === 0;
  } catch {
    return false;
  }
}

export async function ensureTraceMcp() {
  const probeReadiness = async () => {
    if (!(await isTraceMcpHealthy())) return 'not-ready';
    const tools = await getTraceMcpTools();
    return tools && REQUIRED_TOOLS.every((tool) => tools.includes(tool)) ? 'ready' : 'not-ready';
  };

  if (hasTraceMcpListener()) {
    const readiness = await waitForExistingTraceMcpV1(probeReadiness);
    if (readiness.status === 'ready') return true;

    console.error(`[ensure-mcp-server] TRACE MCP listener stayed unhealthy or tool-incomplete for ${readiness.waitedMs}ms; refusing to terminate or replace it.`);
    for (const line of await describeUnhealthyListener()) console.error(`  - ${line}`);
    return false;
  }

  const serverEntry = path.join(projectRoot, 'src', 'mcp', 'trace-mcp-server.ts');
  if (!existsSync(serverEntry)) {
    console.error('[ensure-mcp-server] trace-mcp-server.ts not found:', serverEntry);
    return false;
  }

  const { mkdirSync, openSync, readFileSync } = await import('node:fs');
  const logDir = path.join(projectRoot, 'logs', 'trace-mcp');
  mkdirSync(logDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const errPath = path.join(logDir, `launch-${stamp}.err`);
  const outPath = path.join(logDir, `launch-${stamp}.out`);
  const errFd = openSync(errPath, 'a');
  const outFd = openSync(outPath, 'a');

  const localLoader = path.join(projectRoot, 'scripts', 'node-ts-loader.mjs');
  const localLoaderUrl = pathToFileURL(localLoader).href;
  if (!existsSync(localLoader)) {
    console.error('[ensure-mcp-server] local TS loader missing:', localLoader);
    return false;
  }

  const nodeArgs = ['--loader', localLoaderUrl, serverEntry];
  const child = spawn(process.execPath, nodeArgs, {
    detached: true,
    stdio: ['ignore', outFd, errFd],
    windowsHide: true,
    env: { ...process.env },
    cwd: projectRoot,
  });
  child.unref();

  const spawnAt = Date.now();
  const deadline = spawnAt + STARTUP_DEADLINE_MS;
  let healthyAt = null;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
    if (await isTraceMcpHealthy()) {
      healthyAt ??= Date.now();
      const tools = await getTraceMcpTools();
      if (tools && REQUIRED_TOOLS.every((tool) => tools.includes(tool))) {
        const now = Date.now();
        if (process.env.TRACE_MCP_TIMINGS === '1') {
          console.error(JSON.stringify({
            schema: 'atlas.trace-mcp-startup-timings.v1',
            healthMs: healthyAt - spawnAt,
            toolsVerifyMs: now - healthyAt,
            totalMs: now - spawnAt,
            toolCount: tools.length,
          }));
        }
        return true;
      }
    }
    if (child.exitCode !== null) {
      console.error(`[ensure-mcp-server] TRACE MCP exited code=${child.exitCode} after ${Date.now() - spawnAt}ms`);
      try {
        const tail = readFileSync(errPath, 'utf8').split('\n').slice(-15).join('\n');
        if (tail.trim()) console.error('  stderr (tail):\n  ' + tail.replace(/\n/g, '\n  '));
        console.error(`  full log: ${errPath}`);
      } catch {}
      return false;
    }
  }

  console.error(`[ensure-mcp-server] TRACE MCP server did not become healthy & tool-ready within ${STARTUP_DEADLINE_MS}ms`);
  console.error(`  stderr log: ${errPath}`);
  return false;
}

const args = process.argv.slice(2);
if (args.includes('--spawn')) {
  const ok = await ensureTraceMcp();
  process.exit(ok ? 0 : 1);
} else {
  const healthy = await isTraceMcpHealthy();
  console.log(healthy ? 'TRACE MCP server: healthy' : 'TRACE MCP server: not running');
}
