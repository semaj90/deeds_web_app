#!/usr/bin/env node
/**
 * atlas-tools-mcp.mjs — Stdio MCP server exposing Atlas analysis, retrieval, and source-index tools:
 *   classify_intent         — classify prompt → intent/domain/safeNextCommand
 *   build_agentic_rag_context — score ACE packet cards against query
 *   build_recommendation    — produce structured repair/research recommendation
 *
 * Raw newline-delimited JSON-RPC 2.0 (MCP stdio transport, no SDK dependency).
 *
 * Wire in opencode.json:
 *   "atlas-tools": {
 *     "type": "local",
 *     "command": ["node", "./sveltekit-frontend/scripts/mcp/atlas-tools-mcp.mjs"],
 *     "enabled": true,
 *     "timeout": 30000
 *   }
 */

import { createInterface } from 'node:readline';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import Ajv from 'ajv';
import { z } from 'zod';
import neo4j from 'neo4j-driver';
import pg from 'pg';
import { normalizeSourceRef } from '../../../scripts/atlas/lib/normalize-source-ref.mjs';
import { loadRepoEnv, resolveDatabaseUrl } from '../../../scripts/atlas/connection-config.mjs';
import { buildGroundedRecommendationV1 } from '../../../scripts/atlas/lib/grounded-recommendation-v1.mjs';
import { lookupTaskPackets } from './ace-packet-lookup-v1.mjs';
import { selectKanbanDagPrefillAlgorithm } from './kanban-dag-algorithm-selector-v1.mjs';
import { readCapturedDocPageV1 } from '../../../scripts/atlas/lib/read-captured-doc-page-v1.mjs';

const log =(...a) => process.stderr.write('[atlas-tools] ' + a.join(' ') + '\n');

let neo4jDriver = null;
function getNeo4jDriver() {
  if (!neo4jDriver) {
    const URI = process.env.NEO4J_URI || 'neo4j://localhost:7687';
    const USER = process.env.NEO4J_USER || 'neo4j';
    const PASSWORD = process.env.NEO4J_PASSWORD || 'neo4j123';
    neo4jDriver = neo4j.driver(URI, neo4j.auth.basic(USER, PASSWORD));
  }
  return neo4jDriver;
}

process.on('exit', () => {
  if (neo4jDriver) {
    neo4jDriver.close();
  }
});

const PROTOCOL_VERSION = '2024-11-05';
const SERVER_INFO = { name: 'atlas-tools', version: '0.4.0' };
const SERVER_BUILD_REVISION = crypto.createHash('sha256')
  .update(fs.readFileSync(fileURLToPath(import.meta.url)))
  .digest('hex');
const MOCK_MODE = /^(1|true|yes)$/i.test(process.env.ATLAS_TOOLS_MOCK ?? '');

function mockGraphResult(tool, args) {
  if (tool === 'find_dependencies') {
    const target = String(args.target ?? '')
      .replace(/\\/g, '/')
      .replace(/^sveltekit-frontend\//, '');
    return {
      target,
      dependencies: [{ dep: 'mock/fixture-dependency.ts', type: 'IMPORTS' }],
      mock: true,
    };
  }
  if (tool === 'trace_database')
    return {
      query: String(args.query ?? ''),
      traces: [
        {
          file: 'mock/fixture.ts',
          table: String(args.query ?? 'fixture_table'),
          operation: 'SELECT',
        },
      ],
      mock: true,
    };
  if (tool === 'trace_tool_chain')
    return {
      tool: String(args.tool ?? ''),
      traces: [
        { file: 'mock/fixture.ts', tool: String(args.tool ?? 'fixture_tool'), type: 'CALLS' },
      ],
      mock: true,
    };
  if (tool === 'find_source_refs')
    return { query: String(args.query ?? ''), sourceRefs: ['mock/fixture.ts'], mock: true };
  if (tool === 'find_feature')
    return {
      feature: String(args.feature ?? ''),
      features: [
        {
          name: String(args.feature ?? 'fixture-feature'),
          description: 'deterministic mock feature',
        },
      ],
      mock: true,
    };
  if (tool === 'find_route')
    return {
      route: String(args.route ?? ''),
      routes: [{ path: String(args.route ?? '/mock'), type: 'mock' }],
      mock: true,
    };
  return null;
}

// ── Tool definitions ───────────────────────────────────────────────────────────

async function captureDocSite(args) {
  if (args?.site !== 'oaklib') throw new Error('CAPTURE_SITE_NOT_ALLOWLISTED');
  const maxPages = Number.isInteger(args?.maxPages) ? args.maxPages : 200;
  const root = fileURLToPath(new URL('../../../', import.meta.url));
  const { stdout } = await promisify(execFile)(
    process.platform === 'win32' ? 'py' : 'python3',
    [...(process.platform === 'win32' ? ['-3.13'] : []), 'scripts/atlas/capture-doc-site-v1.py', '--site', args.site, '--max-pages', String(maxPages)],
    { cwd: root, timeout: 600_000, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } },
  );
  return JSON.parse(stdout.trim().split(/\r?\n/).pop());
}

const TOOLS = [
  {
    name: 'inspect_postgres_backend',
    description: 'Read-only check of PostgreSQL 18 reachability, Parent Atlas source/graph tables, and graph snapshot revision readiness. Does not query Neo4j or write to PostgreSQL, Valkey, or centroid caches.',
    inputSchema: z.toJSONSchema(z.object({}).strict(), { target: 'draft-07' }),
  },
  {
    name: 'classify_intent',
    description:
      'Classify a user prompt into intent (repair/research/planning), domain ' +
      '(retrieval/graph/agent-workflow/general), subdomain, and produce a safe ' +
      'next shell command that gathers evidence without modifying any files.',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: {
          type: 'string',
          description: 'The raw user prompt or error message to classify.',
        },
        context: {
          type: 'string',
          description: 'Optional extra context: file path, error type, or phase label.',
        },
      },
      required: ['prompt'],
      additionalProperties: false,
    },
  },
  {
    name: 'build_agentic_rag_context',
    description:
      'Build query-specific context using live Atlas retrieval. If live retrieval is unavailable, returns an empty diagnostic result and no fallback evidence.',
    inputSchema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'The user query or repair goal used to score cards.',
        },
        maxCards: {
          type: 'number',
          description: 'Maximum number of cards to return (1-50). Default 20.',
        },
        domainFilter: {
          type: 'string',
          description: 'Optional domain to filter cards (e.g. "retrieval", "graph"). Omit for all.',
        },
        maxPayloadBytes: {
          type: 'number',
          description: 'Maximum serialized response budget (4096-65536). Default 24576.',
        },
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
  {
    name: 'build_recommendation',
    description:
      'Produce a structured recommendation (likely_cause, evidence, patch_targets, ' +
      'safe_next_command, do_not_do) from classified intent and RAG context. ' +
      'Use after classify_intent and build_agentic_rag_context have run.',
    inputSchema: {
      type: 'object',
      properties: {
        intent: {
          type: 'string',
          description: 'Intent from classify_intent: "repair", "research", or "planning".',
        },
        domain: {
          type: 'string',
          description: 'Domain from classify_intent (e.g. "retrieval", "graph").',
        },
        errorSummary: {
          type: 'string',
          description: 'One-sentence description of the error or question.',
        },
        evidenceLines: {
          type: 'array',
          items: {
            type: 'string',
            description:
              'One evidence item: a file:line ref, Redis key, rg match, or ACE card title.',
          },
          description:
            'Evidence items: file:line refs, Redis keys, rg matches, or ACE card titles.',
        },
        patchTargets: {
          type: 'array',
          items: { type: 'string', description: 'Relative file path that needs to change.' },
          description: 'Relative file paths that need to change. Empty array if no patch needed.',
        },
        proposedFix: {
          type: 'string',
          description: 'Optional one-line description of the proposed code change.',
        },
      },
      required: ['intent', 'domain', 'errorSummary', 'evidenceLines', 'patchTargets'],
      additionalProperties: false,
    },
  },
  {
    name: 'record_outcome',
    description:
      'Record an outcome. When a frozen temporalAlternativeSelection is supplied, persist its outcome through the SvelteKit temporal recommendation boundary to the explicitly configured loopback scratch PostgreSQL database. This does not complete a Kanban task. Calls without a temporal selection retain the legacy NDJSON/Neo4j observation behavior.',
    inputSchema: {
      type: 'object',
      properties: {
        intent: {
          type: 'string',
          description: 'The intent classified for this task (e.g. "repair_glyph_ingestion").',
        },
        tool: { type: 'string', description: 'The tool choice that was made.' },
        sourceRefs: {
          type: 'array',
          description: 'The source files or references involved in the selection.',
          items: { type: 'string', description: 'A source file path or reference key.' },
        },
        recommendationAccepted: {
          type: 'boolean',
          description: 'Whether the suggestion was accepted.',
        },
        reward: { type: 'number', description: 'The calculated reward score (0.0 to 1.0).' },
        graphVersion: {
          type: 'string',
          description: 'The version of the codebase graph (e.g., "2026-05-29").',
        },
        errorMsg: {
          type: 'string',
          description: 'Optional error description if the recommendation failed.',
        },
        temporalAlternativeSelection: {
          type: 'object',
          description: 'A complete checksum-bound atlas.temporal-alternative-boundary-result.v1 produced by the temporal selection boundary.',
          additionalProperties: true,
        },
        downstreamSuccess: { type: 'boolean', description: 'Terminal downstream result; must come from the workflow finalization owner.' },
        authoritativeOutcome: { type: 'string', description: 'Optional ActionOutcomeV1 from the authoritative action event owner.' },
        evidenceRefs: { type: 'array', items: { type: 'string' }, description: 'Evidence references to attach to the immutable outcome receipt.' },
        observedAt: { type: 'string', description: 'Stable ISO timestamp from the finalization owner; reuse unchanged on retries for receipt idempotency.' },
        producerRevision: { type: 'string', description: 'Versioned producer identity for this finalization boundary.' },
      },
      required: ['intent', 'tool', 'sourceRefs', 'recommendationAccepted', 'reward'],
      additionalProperties: false,
    },
  },
  {
    name: 'find_dependencies',
    description: 'Find source-backed dependencies (outgoing) or dependents (incoming) of a codebase file through the revision-qualified Parent Atlas graph. NetworkX traverses typed edges; PageRank only orders results.',
    inputSchema: {
      type: 'object',
      properties: {
        target: {
          type: 'string',
          description: 'Target file path (relative to sveltekit-frontend/src or absolute).',
        },
        direction: {
          type: 'string',
          enum: ['outgoing', 'incoming'],
          description: 'Traversal direction: outgoing dependencies (default) or incoming dependents.',
        },
      },
      required: ['target'],
      additionalProperties: false,
    },
  },
  {
    name: 'trace_database',
    description:
      'Search revision-bound PostgreSQL code-index chunks for database/table mentions. Returns lexical candidates only; it does not assert a USES_DB graph relation.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', minLength: 1, maxLength: 256, description: 'Table name or bounded search phrase.' },
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
  {
    name: 'trace_tool_chain',
    description: 'Trace files invoking specific tools or tools mapped in the knowledge graph.',
    inputSchema: {
      type: 'object',
      properties: {
        tool: { type: 'string', description: 'Tool name pattern to trace.' },
      },
      required: ['tool'],
      additionalProperties: false,
    },
  },
  {
    name: 'find_source_refs',
    description:
      'Resolve file paths to Atlas packet identity (packet key, feature, revision when known); plain names search SourceRef names in the knowledge graph.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'A file path, or a name pattern for SourceRef names.' },
        refs: { type: 'array', maxItems: 10, items: { type: 'string', maxLength: 1024 }, description: 'File paths to resolve (any form).' },
      },
      required: [],
      additionalProperties: false,
    },
  },
  {
    name: 'find_feature',
    description: 'Query Feature nodes mapped in the knowledge graph.',
    inputSchema: {
      type: 'object',
      properties: {
        feature: { type: 'string', description: 'Feature name pattern.' },
      },
      required: ['feature'],
      additionalProperties: false,
    },
  },
  {
    name: 'find_route',
    description: 'Query layouts or SvelteKit route endpoints mapped in the graph.',
    inputSchema: {
      type: 'object',
      properties: {
        route: { type: 'string', description: 'Route path pattern (e.g. "/api/ace").' },
      },
      required: ['route'],
      additionalProperties: false,
    },
  },
  {
    name: 'recommend_kanban_dag_prefill_algorithm',
    description:
      'Read a bounded OpenSpec cohort snapshot from TRACE/PostgreSQL and recommend a deterministic Kanban DAG prefill algorithm. ' +
      'Returns proposal-only task IDs and source references; it does not write, claim, dispatch, or mark tasks complete. ' +
      'A missing, truncated, cyclic, or out-of-cohort graph is BLOCKED.',
    inputSchema: {
      type: 'object',
      properties: {
        featureId: {
          type: 'string',
          pattern: '^(openspec:[a-z0-9][a-z0-9-]*|nextsteps:[a-z0-9][a-z0-9_.-]*)$',
          description: 'Exact Kanban cohort feature ID in the openspec: or nextsteps: namespace.',
        },
        maxPrefillTasks: {
          type: 'integer',
          minimum: 1,
          maximum: 32,
          description: 'Maximum ready task candidates to return. Defaults to 16.',
        },
      },
      required: ['featureId'],
      additionalProperties: false,
    },
  },
  {
    name: 'read_captured_doc_page',
    description: 'Read one checksum-verified local OAK documentation capture by exact URL and snapshot. Returns proposal evidence only. No network or writes.',
    inputSchema: {
      type: 'object',
      properties: {
        site: { type: 'string', enum: ['oaklib'] },
        snapshot: { type: 'string', pattern: '^\\d{8}T\\d{6}Z$' },
        url: { type: 'string', minLength: 1, maxLength: 2048 },
        maxBytes: { type: 'integer', minimum: 1, maximum: 100000 },
      },
      required: ['site', 'snapshot', 'url'],
      additionalProperties: false,
    },
  },
  {
    name: 'capture_doc_site',
    description:
      'Fetch one allowlisted documentation site and save HTML, Markdown and SHA-256 checksums under .okf/docs/<site>/snapshots/. Makes outbound HTTP requests and writes local files; no database writes. Output is LOCAL_UNADMITTED.',
    inputSchema: {
      type: 'object',
      properties: { site: { type: 'string', enum: ['oaklib'] }, maxPages: { type: 'integer', minimum: 1, maximum: 500 } },
      required: ['site'],
      additionalProperties: false,
    },
  },
  {
    name: 'gpu_vram_status',
    description:
      'Read-only GPU/VRAM status: nvidia-smi memory, llama-server :8090 /slots idle state, EG2 embedding workers (:8094 CPU, :18094 RTX), GPU lease state and the next step. Starts and stops nothing.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'gpu_request_vram_release',
    description:
      'Records an unauthenticated, request-only notice for a human to free VRAM. A caller-supplied requestId makes retries idempotent. Does NOT stop any process; a human runs the VS Code task "GPU: Prepare cuVS KMeans".',
    inputSchema: {
      type: 'object',
      properties: {
        requestId: {
          type: 'string',
          minLength: 1,
          maxLength: 128,
          description: 'Optional caller-supplied idempotency key for retrying a VRAM release request.',
        },
        reason: {
          type: 'string',
          minLength: 3,
          maxLength: 500,
          description: 'Human-readable justification describing why VRAM release is requested.',
        },
        neededMiB: {
          type: 'integer',
          minimum: 256,
          maximum: 8192,
          description: 'Requested free VRAM amount in MiB (256 to 8192) for the human operator.',
        },
      },
      required: ['reason', 'neededMiB'],
      additionalProperties: false,
    },
  },
  {
    name: 'align_symbols_ace_packet',
    description:
      'Read-only: for one repository TS/JS file, align tree-sitter CST and ts-morph AST declarations by exact name span, compare them with atlas_symbol_registry at the file sha256, recommend next actions, and return an unadmitted HINT-only ACE v3 packet. Writes nothing.',
    inputSchema: {
      type: 'object',
      properties: {
        file: { type: 'string', minLength: 1, maxLength: 512, description: 'Repo-relative source file path.' },
        maxSymbols: { type: 'integer', minimum: 1, maximum: 100, description: 'Declarations to return (default 20).' },
        registry: { type: 'boolean', description: 'Set false to skip the PostgreSQL registry read.' },
        query: { type: 'string', maxLength: 1000, description: 'Optional. Rank declarations by EG2 cosine similarity to this text (0-100%, not a probability).' },
      },
      required: ['file'],
      additionalProperties: false,
    },
  },
  {
    name: 'lookup_task_packets',
    description:
      'Read-only: find stored task context packets by exactly one of taskId (change#hash), keyword, or repo-relative file. Returns the newest packet per task with readsBasis and evidenceStatus. Packets are unadmitted proposals; MENTIONED_IN_TASK_TEXT files are unreviewed. Writes nothing.',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: { type: 'string', minLength: 1, maxLength: 256 },
        keyword: { type: 'string', minLength: 1, maxLength: 128 },
        file: { type: 'string', minLength: 1, maxLength: 512 },
        limit: { type: 'integer', minimum: 1, maximum: 20, description: 'Packets to return (default 5).' },
      },
      additionalProperties: false,
    },
  },
];

async function lookupTaskPacketsLive(args) {
  const pool = new pg.Pool({
    connectionString: resolveDatabaseUrl(loadRepoEnv()), max: 1, connectionTimeoutMillis: 3000, statement_timeout: 5000,
  });
  try {
    return await lookupTaskPackets(args, { pool });
  } finally {
    await pool.end();
  }
}

async function alignSymbolsAcePacket(args) {
  const frontend = fileURLToPath(new URL('../../', import.meta.url));
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [path.join(frontend, 'node_modules/tsx/dist/cli.mjs'), 'scripts/mcp/symbol-ace-align-v1.mts', JSON.stringify(args)],
    { cwd: frontend, timeout: 90000, maxBuffer: 4 * 1024 * 1024, windowsHide: true },
  );
  return JSON.parse(stdout.slice(stdout.indexOf('{')));
}

const postgresBackendInspectionInputV1 = z.object({}).strict();
const postgresBackendInspectionResultV1 = z.object({
  schema: z.literal('atlas.postgres-backend-inspection.v1'),
  serverBuildRevision: z.string().regex(/^[a-f0-9]{64}$/),
  status: z.enum(['READY', 'SCHEMA_INCOMPLETE', 'VERSION_MISMATCH', 'UNAVAILABLE']),
  postgres: z.object({
    reachable: z.boolean(),
    database: z.string().nullable(),
    majorVersion: z.number().int().nullable(),
    transactionReadOnly: z.boolean(),
  }).strict(),
  tables: z.object({
    workspaceSourceBindings: z.boolean(),
    codebaseChunkIndex: z.boolean(),
    graphSnapshots: z.boolean(),
    graphNodes: z.boolean(),
    graphEdges: z.boolean(),
  }).strict(),
  graphSnapshotSummary: z.object({
    status: z.enum(['NO_SNAPSHOTS', 'SUPERSEDED_OR_REJECTED_ONLY', 'NON_SUPERSEDED_PRESENT']),
    snapshotCount: z.number().int().nonnegative(),
    nonSupersededSnapshotCount: z.number().int().nonnegative(),
    revisionQualifiedSnapshotCount: z.number().int().nonnegative(),
    statuses: z.array(z.object({ status: z.string(), count: z.number().int().nonnegative(), revisionQualifiedCount: z.number().int().nonnegative() }).strict()),
    edgeTypeCountsByStatus: z.array(z.object({ status: z.string(), edgeType: z.string(), count: z.number().int().nonnegative() }).strict()),
  }).strict(),
  dependencyLookup: z.object({
    sourceIdentityBackend: z.literal('POSTGRESQL'),
    graphTraversalBackend: z.literal('LOCAL_REVISION_QUALIFIED_ARTIFACT'),
    rankingBackend: z.literal('NETWORKX_CPU'),
  }).strict(),
  otherBackends: z.object({ neo4j: z.literal('NOT_QUERIED'), valkey: z.literal('NOT_QUERIED') }).strict(),
  failure: z.string().nullable(),
  canonicalAuthority: z.literal(false),
  writesPerformed: z.literal(false),
}).strict();

export async function inspectPostgresBackend({ poolFactory } = {}) {
  let pool;
  let connected = false;
  let result = {
    schema: 'atlas.postgres-backend-inspection.v1',
    serverBuildRevision: SERVER_BUILD_REVISION,
    status: 'UNAVAILABLE',
    postgres: { reachable: false, database: null, majorVersion: null, transactionReadOnly: true },
    tables: { workspaceSourceBindings: false, codebaseChunkIndex: false, graphSnapshots: false, graphNodes: false, graphEdges: false },
    graphSnapshotSummary: {
      status: 'NO_SNAPSHOTS', snapshotCount: 0, nonSupersededSnapshotCount: 0, revisionQualifiedSnapshotCount: 0,
      statuses: [], edgeTypeCountsByStatus: [],
    },
    dependencyLookup: {
      sourceIdentityBackend: 'POSTGRESQL',
      graphTraversalBackend: 'LOCAL_REVISION_QUALIFIED_ARTIFACT',
      rankingBackend: 'NETWORKX_CPU',
    },
    otherBackends: { neo4j: 'NOT_QUERIED', valkey: 'NOT_QUERIED' },
    failure: null,
    canonicalAuthority: false,
    writesPerformed: false,
  };

  try {
    const connectionString = resolveDatabaseUrl(loadRepoEnv());
    const Pool = poolFactory ?? pg.Pool;
    pool = new Pool({ connectionString, max: 1, connectionTimeoutMillis: 3000, statement_timeout: 5000 });
    await pool.query('BEGIN READ ONLY');
    connected = true;
    const identity = (await pool.query(`
      SELECT current_database() AS database,
             current_setting('server_version_num')::int AS version_num,
             current_setting('transaction_read_only')::boolean AS transaction_read_only
    `)).rows?.[0];
    const tableRow = (await pool.query(`
      SELECT
        to_regclass('public.atlas_workspace_source_bindings') IS NOT NULL AS workspace_source_bindings,
        to_regclass('public.codebase_chunk_index') IS NOT NULL AS codebase_chunk_index,
        to_regclass('public.atlas_graph_snapshots_v2') IS NOT NULL AS graph_snapshots,
        to_regclass('public.atlas_graph_nodes_v2') IS NOT NULL AS graph_nodes,
        to_regclass('public.atlas_graph_edges_v2') IS NOT NULL AS graph_edges
    `)).rows?.[0] ?? {};
    const versionNum = Number(identity?.version_num);
    const majorVersion = Number.isFinite(versionNum) ? Math.floor(versionNum / 10000) : null;
    const tables = {
      workspaceSourceBindings: Boolean(tableRow.workspace_source_bindings),
      codebaseChunkIndex: Boolean(tableRow.codebase_chunk_index),
      graphSnapshots: Boolean(tableRow.graph_snapshots),
      graphNodes: Boolean(tableRow.graph_nodes),
      graphEdges: Boolean(tableRow.graph_edges),
    };
    const allTablesPresent = Object.values(tables).every(Boolean);
    let graphSnapshotSummary = result.graphSnapshotSummary;
    if (tables.graphSnapshots) {
      const snapshots = await pool.query(`
        SELECT status,
               count(*)::int AS count,
               count(*) FILTER (
                 WHERE graph_revision IS NOT NULL
                   AND workspace_revision IS NOT NULL
                   AND source_inventory_revision IS NOT NULL
               )::int AS revision_qualified_count
        FROM public.atlas_graph_snapshots_v2
        GROUP BY status
        ORDER BY status
      `);
      const edgeTypes = tables.graphEdges ? await pool.query(`
        SELECT s.status, e.edge_type, count(*)::int AS count
        FROM public.atlas_graph_edges_v2 e
        JOIN public.atlas_graph_snapshots_v2 s USING (snapshot_id)
        GROUP BY s.status, e.edge_type
        ORDER BY s.status, count(*) DESC, e.edge_type
        LIMIT 100
      `) : { rows: [] };
      const statuses = (snapshots.rows ?? []).map((row) => ({
        status: String(row.status ?? 'UNKNOWN'),
        count: Math.max(0, Number(row.count) || 0),
        revisionQualifiedCount: Math.max(0, Number(row.revision_qualified_count) || 0),
      }));
      const snapshotCount = statuses.reduce((sum, row) => sum + row.count, 0);
      const nonSupersededSnapshotCount = statuses
        .filter((row) => !['SUPERSEDED', 'REJECTED'].includes(row.status.toUpperCase()))
        .reduce((sum, row) => sum + row.count, 0);
      graphSnapshotSummary = {
        status: snapshotCount === 0 ? 'NO_SNAPSHOTS' : nonSupersededSnapshotCount === 0 ? 'SUPERSEDED_OR_REJECTED_ONLY' : 'NON_SUPERSEDED_PRESENT',
        snapshotCount,
        nonSupersededSnapshotCount,
        revisionQualifiedSnapshotCount: statuses.reduce((sum, row) => sum + row.revisionQualifiedCount, 0),
        statuses,
        edgeTypeCountsByStatus: (edgeTypes.rows ?? []).map((row) => ({
          status: String(row.status ?? 'UNKNOWN'),
          edgeType: String(row.edge_type ?? 'UNKNOWN'),
          count: Math.max(0, Number(row.count) || 0),
        })),
      };
    }
    result = {
      ...result,
      graphSnapshotSummary,
      status: majorVersion !== 18 ? 'VERSION_MISMATCH' : allTablesPresent ? 'READY' : 'SCHEMA_INCOMPLETE',
      postgres: {
        reachable: true,
        database: typeof identity?.database === 'string' ? identity.database : null,
        majorVersion: Number.isFinite(majorVersion) ? majorVersion : null,
        transactionReadOnly: identity?.transaction_read_only === true,
      },
      tables,
      failure: null,
    };
    if (result.postgres.transactionReadOnly !== true) result.failure = 'READ_ONLY_TRANSACTION_NOT_CONFIRMED';
    if (result.status === 'READY' && result.failure) result.status = 'SCHEMA_INCOMPLETE';
  } catch (error) {
    result.failure = typeof error?.code === 'string' ? `POSTGRES_QUERY_FAILED:${error.code}` : 'POSTGRES_UNAVAILABLE';
  } finally {
    if (connected) await pool?.query('ROLLBACK').catch(() => {});
    await pool?.end().catch(() => {});
  }

  return postgresBackendInspectionResultV1.parse(result);
}

// ── GPU status / release REQUEST (read-only + request record; never stops a process) ──
// Rule: CLAUDE.md § "Production hardening: ops.* and service-lifecycle gates".
const GPU_REQUESTS_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../.tmp/atlas/gpu-vram-release-requests.ndjson',
);

function persistGpuRequestRecord(outPath, record) {
  // This MCP process handles calls on one event loop. The synchronous read/append
  // pair makes requestId replay idempotent within that process and keeps each
  // newline-delimited record intact under concurrent tool calls.
  if (fs.existsSync(outPath)) {
    const lines = fs.readFileSync(outPath, 'utf8').split(/\r?\n/);
    for (const line of lines) {
      if (!line.trim()) continue;
      let existing;
      try {
        existing = JSON.parse(line);
      } catch {
        // Preserve historical lines; malformed lines do not match an idempotency key.
        continue;
      }
      if (existing.requestId !== record.requestId) continue;
      const sameRequest = existing.operation === record.operation &&
        existing.reason === record.reason && existing.neededMiB === record.neededMiB &&
        JSON.stringify(existing.targetScope) === JSON.stringify(record.targetScope);
      if (!sameRequest) throw new Error('GPU_REQUEST_ID_REUSED_WITH_DIFFERENT_PAYLOAD');
      return { record: existing, replayed: true };
    }
  }
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.appendFileSync(outPath, JSON.stringify(record) + '\n', 'utf8');
  return { record, replayed: false };
}

const GPU_LEASE_PATH = path.resolve(path.dirname(GPU_REQUESTS_PATH), 'gpu-vram-lease.json');
const EG2_MIN_FREE_MIB = 2500; // launch-eg2-trt-rtx-worker-v1.ps1 floor

async function isHealthy(port) {
  try {
    return (await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(2000) })).ok;
  } catch {
    return false;
  }
}

function summarizeGpuLease(lease, nowMs) {
  if (!lease) return { state: 'MISSING' };
  const expiresAt = lease.expiresAt ?? null;
  const state = lease.status !== 'GPU_LEASE_GRANTED' ? String(lease.status ?? 'INVALID')
    : Date.parse(expiresAt) > nowMs ? 'ACTIVE' : 'EXPIRED';
  return { state, owner: lease.owner ?? null, generation: lease.generation ?? null, expiresAt };
}

function eg2NextStep({ worker18094, server8090, lease, freeMiB }) {
  if (worker18094) return 'Worker is up. Run the writer, then POST :18094/shutdown and release the lease.';
  if (server8090) return 'Human: run the VS Code task "Free GPU VRAM" to stop :8090.';
  if (!(freeMiB >= EG2_MIN_FREE_MIB)) return `Free at least ${EG2_MIN_FREE_MIB} MiB of GPU memory.`;
  if (lease.state !== 'ACTIVE') return 'scripts/manage-llama-8090-vram.ps1 -Action admit-gpu -Owner eg2-trt-rtx-18094 -MinFreeMiB 2500';
  return 'scripts/atlas/launch-eg2-trt-rtx-worker-v1.ps1 -GpuLeaseOwner eg2-trt-rtx-18094';
}

export function createGpuVramHandlers({
  requestPath = GPU_REQUESTS_PATH,
  now = () => new Date(),
  makeRequestId = () => crypto.randomUUID(),
  persistRequest = (record) => persistGpuRequestRecord(requestPath, record),
  readVram = () => {
    const raw = execFileSync(
      'nvidia-smi',
      ['--query-gpu=name,memory.used,memory.total', '--format=csv,noheader,nounits'],
      { encoding: 'utf8', timeout: 5000 },
    ).trim().split(/\r?\n/)[0];
    const [name, used, total] = raw.split(',').map((v) => v.trim());
    return { name, usedMiB: Number(used), totalMiB: Number(total), freeMiB: Number(total) - Number(used) };
  },
  readSlots = async () => {
    const res = await fetch('http://127.0.0.1:8090/slots', { signal: AbortSignal.timeout(3000) });
    const slots = res.ok ? await res.json() : null;
    const list = Array.isArray(slots) ? slots : [];
    return {
      reachable: res.ok,
      slotCount: list.length,
      allSlotsIdle: list.length > 0 && list.every((s) => s.is_processing === false),
    };
  },
  testOnly = false,
  probeHealth = isHealthy,
  readLease = () => {
    try {
      return JSON.parse(fs.readFileSync(GPU_LEASE_PATH, 'utf8').replace(/^\uFEFF/, ''));
    } catch {
      return null;
    }
  },
} = {}) {
  return {
    async gpuVramStatus() {
      const out = { vram: null, llamaServer8090: null, canonicalAuthority: false, writesPerformed: false };
      try {
        out.vram = readVram();
      } catch (e) {
        out.vram = { error: `nvidia-smi unavailable: ${e.message}` };
      }
      try {
        out.llamaServer8090 = await readSlots();
      } catch (e) {
        out.llamaServer8090 = { reachable: false, error: e.message };
      }
      const [server8090, cpuWorker8094, worker18094] = await Promise.all([8090, 8094, 18094].map((port) => probeHealth(port)));
      const lease = summarizeGpuLease(readLease(), now().getTime());
      out.eg2 = {
        server8090, cpuWorker8094, rtxWorker18094: worker18094, lease, minFreeMiB: EG2_MIN_FREE_MIB,
        nextStep: eg2NextStep({ worker18094, server8090, lease, freeMiB: out.vram.freeMiB }),
      };
      out.howToFree =
        'Human only: VS Code task "GPU: Prepare cuVS KMeans" (requires idle slots). This tool never stops anything.';
      return out;
    },
    gpuRequestVramRelease(args) {
      const requestId = typeof args.requestId === 'string' && args.requestId.trim()
        ? args.requestId.trim()
        : makeRequestId();
      const record = {
        schema: 'atlas.gpu-vram-release-request.v1',
        requestId,
        requestedAt: now().toISOString(),
        actorContext: {
          actor: 'mcp-client',
          authenticated: false,
          principal: null,
          authorizationScope: 'request-only',
        },
        operation: 'request_vram_release',
        targetScope: { service: 'llama-server', port: 8090 },
        reason: String(args.reason),
        neededMiB: Number(args.neededMiB),
        status: 'PENDING_HUMAN',
        writesPerformed: true,
      };
      // Keep the production request record shape free of a test/dry-run marker.
      // The isolated test factory can opt in to an explicit fixture-only marker.
      if (testOnly) record.testOnly = true;
      const persisted = persistRequest(record);
      const storedRecord = persisted?.record ?? record;
      return {
        ...storedRecord,
        requestFile: path.relative(process.cwd(), requestPath),
        replayed: Boolean(persisted?.replayed),
        processStopped: false,
        canonicalAuthority: false,
        writesPerformed: true,
        note: 'Request record only. A human must run the VS Code task to free VRAM.',
      };
    },
  };
}

const gpuVramHandlers = createGpuVramHandlers();

async function gpuVramStatus() {
  return gpuVramHandlers.gpuVramStatus();
}

export function gpuRequestVramRelease(args, outPath = GPU_REQUESTS_PATH) {
  if (outPath === GPU_REQUESTS_PATH) return gpuVramHandlers.gpuRequestVramRelease(args);
  return createGpuVramHandlers({ requestPath: outPath }).gpuRequestVramRelease(args);
}

const toolArgumentAjv = new Ajv({ allErrors: true, strict: false });
const toolArgumentValidators = new Map(
  TOOLS.map((tool) => [tool.name, toolArgumentAjv.compile(tool.inputSchema)]),
);

export function validateToolCallArguments(name, args) {
  const validate = toolArgumentValidators.get(name);
  if (!validate) return { valid: false, errors: [`Unknown tool: ${name}`] };
  const valid = validate(args);
  return {
    valid,
    errors: valid ? [] : (validate.errors ?? []).map((error) => ({
      path: error.instancePath || '/',
      keyword: error.keyword,
      message: error.message ?? 'invalid value',
    })),
  };
}

export async function recommendKanbanDagPrefillAlgorithm(
  { featureId, maxPrefillTasks = 16 },
  { trace = callTraceTool } = {},
) {
  try {
    const snapshot = await trace('atlas.kanban_dag_snapshot', { featureId, limit: 128 });
    return selectKanbanDagPrefillAlgorithm(snapshot, { maxPrefillTasks });
  } catch (error) {
    const code = typeof error === 'object' && error !== null && 'code' in error
      ? String(error.code)
      : 'TRACE_SNAPSHOT_FAILED';
    return {
      schema: 'atlas.kanban-dag-prefill-algorithm-recommendation.v1',
      status: 'BLOCKED',
      reasonCode: /^TRACE_[A-Z0-9_]{1,80}$/.test(code) ? code : 'TRACE_SNAPSHOT_FAILED',
      featureId,
      sourceSnapshotHash: null,
      canonicalAuthority: false,
      writesPerformed: false,
    };
  }
}

// ── Tool implementations ────────────────────────────────────────────────────────

export function classifyOpenSpecEvidenceQuery(query) {
  const text = String(query ?? '').toLowerCase();
  const markers = [
    ['openspec', /\bopenspec\b/],
    ['tasks-file', /\btasks\.md\b/],
    ['workboard', /\bworkboard\b/],
    ['receipt', /\breceipts?\b/],
    ['task-id', /\btask\s+ids?\b/],
    ['dependency', /\bdependenc(?:y|ies)\b/],
    ['supersession', /\bsupersession\b/],
    ['evidence', /\bevidence\b/],
  ]
    .filter(([, pattern]) => pattern.test(text))
    .map(([name]) => name);
  const hasOpenSpecAnchor = markers.some((marker) =>
    ['openspec', 'tasks-file', 'workboard'].includes(marker)
  );
  return {
    domain: hasOpenSpecAnchor && markers.length >= 2 ? 'OPENSPEC_EVIDENCE' : null,
    markers,
    allowedCardDomains: ['openspec', 'openspec-evidence', 'workboard'],
  };
}

export function selectContextCandidates(cards, { query, domainFilter } = {}) {
  const openSpecRoute = classifyOpenSpecEvidenceQuery(query);
  const allowedDomains = openSpecRoute.domain
    ? new Set(openSpecRoute.allowedCardDomains)
    : domainFilter
      ? new Set([String(domainFilter).toLowerCase()])
      : null;
  if (!allowedDomains)
    return {
      cards,
      domain: null,
      allowedDomains: [],
      candidatesBeforeFilter: cards.length,
      candidatesAfterFilter: cards.length,
    };
  const selected = cards.filter((card) => {
    const metadataDomains = [card.domain, card.metadata?.domain, ...(card.domainTags ?? [])]
      .filter((value) => typeof value === 'string')
      .map((value) => value.toLowerCase());
    const sourceRef = String(card.sourceRef ?? '')
      .replaceAll('\\', '/')
      .toLowerCase();
    const sourceIsOpenSpec =
      /(?:^|\/)openspec\/changes\//.test(sourceRef) ||
      /(?:^|\/)openspec-evidence\//.test(sourceRef);
    return (
      metadataDomains.some((domain) => allowedDomains.has(domain)) ||
      (openSpecRoute.domain && sourceIsOpenSpec)
    );
  });
  return {
    cards: selected,
    domain: openSpecRoute.domain,
    allowedDomains: [...allowedDomains],
    markers: openSpecRoute.markers,
    candidatesBeforeFilter: cards.length,
    candidatesAfterFilter: selected.length,
  };
}

export function assessContextPacket({
  revisionStatus,
  freshnessStatus,
  admissionStatus,
  identityConflict = false,
}) {
  const rejectionReasons = [];
  if (freshnessStatus === 'EXPIRED') rejectionReasons.push('EXPIRED');
  if (
    revisionStatus === 'PARTIAL_MISSING_SOURCE_REVISION' ||
    revisionStatus === 'MISSING_SOURCE_REVISION'
  )
    rejectionReasons.push('MISSING_SOURCE_REVISION');
  if (admissionStatus !== 'ELIGIBLE_PENDING_FULL_MANIFEST_CHECK')
    rejectionReasons.push('NON_CANONICAL');
  if (identityConflict) rejectionReasons.push('IDENTITY_CONFLICT');
  if (rejectionReasons.length === 0)
    rejectionReasons.push('CONTEXT_PACKET_IS_NOT_EVIDENCE_RECEIPT');
  return { retrievalUsable: true, proofUsable: false, rejectionReasons };
}

export function computeAdmission(revisionStatus, freshnessStatus) {
  const admitted = revisionStatus === 'PRESENT' && freshnessStatus !== 'EXPIRED';
  return {
    status: admitted ? 'ADMITTED' : 'REJECTED',
    admissionStatus: admitted
      ? 'ELIGIBLE_PENDING_FULL_MANIFEST_CHECK'
      : 'NON_CANONICAL_DIAGNOSTIC_ONLY',
    rejectionReason: admitted ? null : freshnessStatus === 'EXPIRED' ? 'EXPIRED' : revisionStatus,
  };
}

export function classifyIntent({ prompt, context = '' }) {
  const text = (prompt + ' ' + context).toLowerCase();
  const openSpecRoute = classifyOpenSpecEvidenceQuery(text);

  const domain = openSpecRoute.domain
    ? 'openspec-evidence'
    : text.includes('qdrant') ||
        text.includes('embedding') ||
        text.includes('vector') ||
        text.includes('ace') ||
        text.includes('packet') ||
        text.includes('card')
      ? 'retrieval'
      : text.includes('graph') ||
          text.includes('topology') ||
          text.includes('neo4j') ||
          text.includes('cluster')
        ? 'graph'
        : text.includes('opencode') ||
            text.includes('tool') ||
            text.includes('skill') ||
            text.includes('mcp')
          ? 'agent-workflow'
          : text.includes('svelte') || text.includes('route') || text.includes('component')
            ? 'frontend'
            : text.includes('drizzle') ||
                text.includes('schema') ||
                text.includes('postgres') ||
                text.includes('migration')
              ? 'database'
              : 'general';

  const intent =
    text.includes('error') ||
    text.includes('fix') ||
    text.includes('fail') ||
    text.includes('broken') ||
    text.includes('missing')
      ? 'repair'
      : text.includes('search') ||
          text.includes('find') ||
          text.includes('why') ||
          text.includes('what') ||
          text.includes('how')
        ? 'research'
        : 'planning';

  const subdomain =
    text.includes('ace') || text.includes('rank') || text.includes('ingest')
      ? 'ace-pipeline'
      : text.includes('schema') || text.includes('zod') || text.includes('tool')
        ? 'tool-schema'
        : text.includes('redis') || text.includes('cache')
          ? 'cache'
          : text.includes('phase17') ||
              text.includes('phase18') ||
              text.includes('phase19') ||
              text.includes('lane')
            ? 'atlas-lane'
            : 'unknown';

  const safeNextCommand =
    intent === 'repair'
      ? `rg -n "error|fail|undefined|null" scripts/ingest/ src/lib/server/ace/ --type ts`
      : domain === 'retrieval'
        ? 'node scripts/ingest/cache-ace-packet.mjs --audit'
        : domain === 'openspec-evidence'
          ? 'rg -n "tasks\\.md|EvidenceReceiptV1|dependency|supersession|workboard" openspec/ sveltekit-frontend/openspec/ scripts/atlas/'
          : domain === 'graph'
            ? 'rg -n "BELONGS_TO_CLUSTER|IMPORTS|topology" src/lib/server/graph/ --type ts'
            : domain === 'agent-workflow'
              ? 'npm run smoke:opencode'
              : `rg -rn "${prompt.split(' ').slice(0, 3).join('|')}" scripts/ src/ --type ts`;

  return {
    intent,
    domain,
    routingDomain: openSpecRoute.domain,
    routingMarkers: openSpecRoute.markers,
    subdomain,
    confidence: openSpecRoute.domain ? 1 : subdomain !== 'unknown' ? 0.85 : 0.65,
    safeNextCommand,
  };
}

export function buildAgenticRagContext({
  query,
  maxCards = 20,
  domainFilter,
  maxPayloadBytes = 24576,
}) {
  const queryText = String(query ?? '').slice(0, 2048);
  const payloadBudget = Math.max(4096, Math.min(65536, Number(maxPayloadBytes) || 24576));
  const root = process.cwd();
  const packetCandidates = [
    path.join(root, '.opencode', 'ace-packet.json'),
    path.join(root, 'reports', 'semantic-contracts', 'reconciliation-ace-packet.json'),
    path.join(root, 'docs', 'reports', 'semantic-contracts', 'reconciliation-ace-packet.json'),
  ];
  const packetPath = packetCandidates.find((candidate) => fs.existsSync(candidate));

  if (!packetPath) {
    return {
      ok: false,
      error: 'ACE packet not found. Run: npm run ingest:pipeline',
      safeNextCommand: 'npm run ingest:pipeline',
      cards: [],
      promptPacket: '',
      sourceRefs: [],
    };
  }

  let packet;
  try {
    packet = JSON.parse(fs.readFileSync(packetPath, 'utf8'));
  } catch (e) {
    return {
      ok: false,
      error: `Failed to parse ACE packet: ${e.message}`,
      cards: [],
      promptPacket: '',
      sourceRefs: [],
    };
  }

  const packetWorkspaceRevision = packet.workspaceRevision ?? packet.workspace_revision ?? null;
  const packetSourceRevision =
    packet.sourceRevision ??
    packet.source_revision ??
    packet.sourceArtifact?.sourceRevision ??
    null;
  const packetCreatedAt = packet.createdAt ?? packet.generatedAt ?? null;
  const packetExpiresInSeconds = Number(packet.expiresInSeconds);
  const packetExpired =
    packetCreatedAt && Number.isFinite(packetExpiresInSeconds)
      ? Date.now() > new Date(packetCreatedAt).getTime() + packetExpiresInSeconds * 1000
      : false;
  const revisionStatus = !packetWorkspaceRevision
    ? 'MISSING_WORKSPACE_REVISION'
    : !packetSourceRevision
      ? 'PARTIAL_MISSING_SOURCE_REVISION'
      : 'PRESENT';
  const freshnessStatus = packetExpired
    ? 'EXPIRED'
    : packetCreatedAt
      ? 'CURRENT_OR_UNVERIFIED'
      : 'UNKNOWN';
  const packetAdmissionStatus =
    revisionStatus === 'PRESENT' && freshnessStatus !== 'EXPIRED'
      ? 'ELIGIBLE_PENDING_FULL_MANIFEST_CHECK'
      : 'NON_CANONICAL_DIAGNOSTIC_ONLY';

  const signalSummary = {
    pagerank: packet.signalSummary?.pagerank ?? packet.pagerank ?? packet.pageRank ?? null,
    summary:
      packet.signalSummary?.summary ??
      packet.summary ??
      packet.packetSummary ??
      packet.retrievalSummary ??
      null,
    lexical: [
      ...(Array.isArray(packet.signalSummary?.lexical) ? packet.signalSummary.lexical : []),
      ...(Array.isArray(packet.lexical) ? packet.lexical : []),
      ...(Array.isArray(packet.lexicalHints) ? packet.lexicalHints : []),
      ...(Array.isArray(packet.lexicalSignals) ? packet.lexicalSignals : []),
    ]
      .filter((value) => typeof value === 'string' && value.trim())
      .slice(0, 12),
    centroid:
      packet.signalSummary?.centroid ??
      packet.centroid ??
      packet.centroidId ??
      packet.redisCentroid ??
      null,
    reranker:
      packet.signalSummary?.reranker ??
      packet.reranker ??
      packet.rerankerModel ??
      packet.rerankModel ??
      null,
    langextract:
      packet.signalSummary?.langextract ?? packet.langextract ?? packet.langextractModel ?? null,
    graph: {
      communityId: packet.communityId ?? packet.community_id ?? null,
      topology: packet.topology ?? null,
    },
  };

  let cards = [];
  if (Array.isArray(packet.cards)) {
    cards = packet.cards.filter((c) => c && c.score != null && isFinite(c.score));
  } else if (Array.isArray(packet.selectedEntities) || Array.isArray(packet.nextSteps)) {
    const selectedEntityCards = (packet.selectedEntities ?? []).map((entity, index) => ({
      title: `${entity.lane ?? 'lane'}: ${entity.status ?? 'unknown'}`,
      summary: entity.summary ?? '',
      sourceRef:
        entity.sourceRefs?.[0] ?? packet.sourceRefs?.[0] ?? packet.sourceArtifact?.sourceRef ?? '',
      domain: entity.domain ?? 'retrieval',
      score: entity.status === 'CONFLICTING' ? 1 : entity.status === 'ABSENT' ? 0.8 : 0.6,
      kind: 'selectedEntity',
      order: index,
    }));

    const nextStepCards = (packet.nextSteps ?? []).map((step, index) => ({
      title: step.title ?? step.taskId ?? 'next-step',
      summary: `priority=${step.priority ?? 'LOW'} blockedBy=${(step.blockedBy ?? []).join(', ')}`,
      sourceRef:
        step.sourceRefs?.[0] ?? packet.sourceRefs?.[0] ?? packet.sourceArtifact?.sourceRef ?? '',
      domain: 'planning',
      score: step.priority === 'CRITICAL' ? 1 : step.priority === 'HIGH' ? 0.9 : 0.75,
      kind: 'nextStep',
      order: index,
    }));

    cards = [...selectedEntityCards, ...nextStepCards];
  }

  const signalCards = [
    signalSummary.pagerank != null
      ? {
          title: 'pagerank lens',
          summary: `pagerank=${signalSummary.pagerank}`,
          sourceRef: packet.sourceRefs?.[0] ?? packet.sourceArtifact?.sourceRef ?? '',
          domain: 'topology',
          score:
            typeof signalSummary.pagerank === 'number'
              ? Math.min(1, Math.max(0, signalSummary.pagerank))
              : 0.5,
          kind: 'pagerankSignal',
        }
      : null,
    signalSummary.summary
      ? {
          title: 'summary lens',
          summary: String(signalSummary.summary),
          sourceRef: packet.sourceRefs?.[0] ?? packet.sourceArtifact?.sourceRef ?? '',
          domain: 'summary',
          score: 0.8,
          kind: 'summarySignal',
        }
      : null,
    signalSummary.lexical.length
      ? {
          title: 'lexical lens',
          summary: signalSummary.lexical.join(', '),
          sourceRef: packet.sourceRefs?.[0] ?? packet.sourceArtifact?.sourceRef ?? '',
          domain: 'lexical',
          score: 0.7,
          kind: 'lexicalSignal',
        }
      : null,
    signalSummary.centroid != null
      ? {
          title: 'centroid lens',
          summary: `centroid=${Array.isArray(signalSummary.centroid) ? '[vector]' : String(signalSummary.centroid)}`,
          sourceRef: packet.sourceRefs?.[0] ?? packet.sourceArtifact?.sourceRef ?? '',
          domain: 'routing',
          score: 0.65,
          kind: 'centroidSignal',
        }
      : null,
    signalSummary.reranker
      ? {
          title: 'reranker lens',
          summary: `reranker=${signalSummary.reranker}${signalSummary.langextract ? ` langextract=${signalSummary.langextract}` : ''}`,
          sourceRef: packet.sourceRefs?.[0] ?? packet.sourceArtifact?.sourceRef ?? '',
          domain: 'ranking',
          score: 0.75,
          kind: 'rerankerSignal',
        }
      : null,
  ].filter(Boolean);

  cards = [...cards, ...signalCards];

  const candidateCountBeforeFilter = cards.length;
  const routing = selectContextCandidates(cards, { query: queryText, domainFilter });
  cards = routing.cards;

  const cap = Math.max(1, Math.min(50, Number(maxCards) || 20));
  const queryTerms = queryText
    .toLowerCase()
    .split(/\s+/)
    .filter((t) => t.length > 2);

  cards = cards
    .map((c) => {
      const text = ((c.title ?? '') + ' ' + (c.summary ?? '')).toLowerCase();
      const overlap = queryTerms.filter((t) => text.includes(t)).length;
      return { ...c, _qs: (c.score ?? 0) + overlap * 0.05 };
    })
    .sort((a, b) => (b._qs ?? 0) - (a._qs ?? 0))
    .slice(0, cap)
    .map(({ _qs, ...c }) => c);

  cards = cards.map((card) => ({
    ...card,
    title: String(card.title ?? '').slice(0, 240),
    summary: String(card.summary ?? '').slice(0, 1000),
    sourceRef: String(card.sourceRef ?? '').slice(0, 512),
  }));

  let payloadTruncated = queryText !== String(query ?? '');
  const boundedCards = [];
  for (const card of cards) {
    const candidateCards = [...boundedCards, card];
    const candidateBytes = Buffer.byteLength(
      JSON.stringify({ query: queryText, cards: candidateCards }),
      'utf8'
    );
    if (candidateBytes > payloadBudget && boundedCards.length > 0) {
      payloadTruncated = true;
      break;
    }
    boundedCards.push(card);
  }
  if (boundedCards.length < cards.length) payloadTruncated = true;
  cards = boundedCards;

  let sourceRefs = [];
  let promptPacket = '';
  let payloadBytes = 0;
  do {
    sourceRefs = [...new Set(cards.map((c) => c.sourceRef).filter(Boolean))];
    promptPacket = [
      `[ACE CONTEXT — ${cards.length} cards, query: "${queryText}"]`,
      routing.allowedDomains.length ? `Domain filter: ${routing.allowedDomains.join(', ')}` : '',
      '',
      ...cards
        .slice(0, 10)
        .map(
          (c, i) =>
            `${i + 1}. ${c.title ?? 'Untitled'} (score: ${c.score?.toFixed(3) ?? '?'})` +
            (c.summary ? `\n   ${c.summary.slice(0, 120)}` : '') +
            (c.sourceRef ? `\n   sourceRef: ${c.sourceRef}` : '')
        ),
    ]
      .filter((l) => l !== '')
      .join('\n');
    payloadBytes = Buffer.byteLength(
      JSON.stringify({ query: queryText, signalSummary, cards, sourceRefs, promptPacket }),
      'utf8'
    );
    if (payloadBytes <= payloadBudget || cards.length === 0) break;
    cards.pop();
    payloadTruncated = true;
  } while (cards.length > 0);

  const identityConflict =
    (packet.selectedEntities ?? []).some(
      (entity) =>
        entity.status === 'CONFLICTING' &&
        /identity/i.test(String(entity.lane ?? entity.title ?? ''))
    ) ||
    signalSummary.lexical.some((value) => /PACKET_IDENTITY.*CONFLICT/i.test(value)) ||
    /PACKET_IDENTITY:\s*CONFLICTING/i.test(String(signalSummary.summary ?? ''));
  const retrievalAdmission = assessContextPacket({
    revisionStatus,
    freshnessStatus,
    admissionStatus: packetAdmissionStatus,
    identityConflict,
  });
  cards = cards.map((card) => ({
    ...card,
    retrievalUsable: true,
    proofUsable: false,
    rejectionReasons: [...retrievalAdmission.rejectionReasons],
  }));

  return {
    ok: true,
    query: queryText,
    totalCards: cards.length,
    signalSummary,
    packetAge: packetCreatedAt
      ? Math.round((Date.now() - new Date(packetCreatedAt).getTime()) / 60000) + 'min'
      : 'unknown',
    revisionStatus,
    freshnessStatus,
    // The cards come from ONE static reconciliation packet on disk, rescored against the query text; the
    // candidate set is not retrieved per query (KERNEL-REAL-01B). Say so in the result itself.
    querySpecific: false,
    candidateSetBasis: 'FIXED_PACKET_CARDS',
    contextSource: {
      kind: 'STATIC_PACKET_FILE',
      packetKind: packet.packetKind ?? null,
      packetId: packet.acePacketId ?? null,
      packetPath: path.relative(root, packetPath).replace(/\\/g, '/'),
      createdAt: packetCreatedAt,
      expiresInSeconds: Number.isFinite(packetExpiresInSeconds) ? packetExpiresInSeconds : null,
      expired: packetExpired,
      workspaceRevision: packetWorkspaceRevision,
    },
    warnings: [
      'NO_QUERY_SPECIFIC_RETRIEVAL',
      ...(packetExpired ? ['PACKET_EXPIRED'] : []),
      ...(packetSourceRevision ? [] : ['MISSING_SOURCE_REVISION']),
    ],
    admissionStatus: packetAdmissionStatus,
    retrievalAdmission,
    retrievalRouting: {
      domain: routing.domain,
      markers: routing.markers ?? [],
      allowedDomains: routing.allowedDomains,
      candidatesBeforeFilter: candidateCountBeforeFilter,
      candidatesAfterFilter: routing.candidatesAfterFilter,
      filterAppliedBeforeRanking: routing.allowedDomains.length > 0,
    },
    cards,
    sourceRefs,
    promptPacket,
    payloadTruncated,
    maxPayloadBytes: payloadBudget,
    payloadBytes,
    safeNextCommand:
      cards.length === 0 && routing.domain === 'OPENSPEC_EVIDENCE'
        ? 'rg -n "tasks\\.md|EvidenceReceiptV1|dependency|supersession|workboard" openspec/ sveltekit-frontend/openspec/ scripts/atlas/'
        : cards.length === 0
          ? 'npm run ingest:pipeline'
          : 'node scripts/ingest/cache-ace-packet.mjs --audit',
  };
}

// ── Live, query-specific context (KERNEL-PATCH-03) ────────────────────────────────────────────────
// `atlas_context` ranks live through TRACE `search.hybrid` (PostgreSQL FTS + semantic Qdrant; query-specific)
// query, unlike the static packet) and binds each hit's path to packet identity through `atlas.packet_search`.
// Candidates remain unadmitted retrieval context; proofUsable stays false even when a source revision binds.
// Any TRACE failure falls back to the labelled static packet. ATLAS_CONTEXT_LIVE=0 forces the static packet.
const TRACE_MCP_URL = process.env.ATLAS_TRACE_MCP_URL || 'http://127.0.0.1:8788/mcp';
const LIVE_CONTEXT_DISABLED = /^(0|false|no)$/i.test(process.env.ATLAS_CONTEXT_LIVE ?? '');
const LIVE_HIT_CAP = 20;
const LIVE_BIND_CONCURRENCY = 5;

function typedError(code, message) {
  return Object.assign(new Error(message ?? code), { code });
}

export async function callTraceTool(
  name,
  args,
  { fetchImpl = globalThis.fetch, url = TRACE_MCP_URL, timeoutMs = 12000, retries = 1, retryDelayMs = 250 } = {}
) {
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(url, {
        method: 'POST',
        signal: controller.signal,
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
      });
      const text = await response.text();
      if (!response.ok) throw typedError(`TRACE_HTTP_${response.status}`);
      // An empty event stream is how TRACE reports an internal timeout (observed: exactly ~5 s, often on a cold call).
      if (!text.trim()) throw typedError('TRACE_EMPTY_RESPONSE');
      const framed = text.match(/data:\s*(\{.*\})/s);
      const message = JSON.parse(framed ? framed[1] : text);
      if (message.error) throw typedError('TRACE_RPC_ERROR', message.error.message);
      const body = message.result?.content?.[0]?.text ?? '';
      if (message.result?.isError) throw typedError('TRACE_TOOL_ERROR', body.slice(0, 200));
      let parsed;
      try {
        parsed = JSON.parse(body);
      } catch {
        throw typedError('TRACE_UNPARSEABLE', body.slice(0, 120));
      }
      if (parsed && parsed.ok === false) throw typedError('TRACE_TOOL_ERROR', String(parsed.error ?? '').slice(0, 200));
      return parsed;
    } catch (error) {
      lastError = error.code ? error : typedError(error.name === 'AbortError' ? 'TRACE_TIMEOUT' : 'TRACE_UNREACHABLE', error.message);
    } finally {
      clearTimeout(timer);
    }
    if (attempt < retries) await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
  }
  throw lastError;
}

async function mapWithConcurrency(items, limit, worker) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const index = next;
        next += 1;
        results[index] = await worker(items[index], index);
      }
    })
  );
  return results;
}

export async function buildLiveAtlasContext(
  { query, maxCards = 20, domainFilter, maxPayloadBytes = 24576 },
  { trace = (name, args) => callTraceTool(name, args) } = {}
) {
  const queryText = String(query ?? '').slice(0, 512);
  const cap = Math.max(1, Math.min(LIVE_HIT_CAP, Number(maxCards) || LIVE_HIT_CAP));
  const payloadBudget = Math.max(4096, Math.min(65536, Number(maxPayloadBytes) || 24576));
  const raw = await trace('search.hybrid', { query: queryText, limit: cap, mode: 'hybrid' });
  const hits = Array.isArray(raw) ? raw : (raw?.results ?? raw?.hits ?? []);

  // One card per file: best score, best snippet, every chunk id kept.
  const byFile = new Map();
  for (const hit of hits) {
    const sourcePath = hit?.path ?? hit?.file_path ?? hit?.filePath;
    const display = workspaceRelativeDisplay(sourcePath);
    const canonical = canonicalWorkspaceRef(sourcePath);
    if (!canonical) continue;
    const entry = byFile.get(canonical);
    const scoreValue = hit.score ?? hit.final_score ?? hit.finalScore;
    const score = Number.isFinite(Number(scoreValue)) ? Number(scoreValue) : 0;
    if (!entry) {
      const chunkId = hit.id ?? hit.chunk_id ?? hit.chunkId ?? hit.stable_key ?? hit.stableKey;
      byFile.set(canonical, {
        canonical, display, score,
        snippet: String(hit.content ?? hit.chunk_text ?? hit.chunkText ?? hit.snippet ?? ''),
        chunkIds: chunkId ? [String(chunkId)] : [],
        retrievalSources: Array.isArray(hit.sources) ? hit.sources.filter((source) => typeof source === 'string').slice(0, 4) : [],
      });
    } else {
      const chunkId = hit.id ?? hit.chunk_id ?? hit.chunkId ?? hit.stable_key ?? hit.stableKey;
      if (chunkId) entry.chunkIds.push(String(chunkId));
      entry.retrievalSources = [...new Set([
        ...(entry.retrievalSources ?? []),
        ...(Array.isArray(hit.sources) ? hit.sources.filter((source) => typeof source === 'string').slice(0, 4) : []),
      ])].slice(0, 4);
      if (score > entry.score) Object.assign(entry, {
        score,
        snippet: String(hit.content ?? hit.chunk_text ?? hit.chunkText ?? hit.snippet ?? ''),
      });
    }
  }
  const files = [...byFile.values()].sort((a, b) => b.score - a.score || a.canonical.localeCompare(b.canonical));

  // Identity binding is best-effort per file: a lookup failure leaves that card unbound, it never fails the answer.
  const bindings = await mapWithConcurrency(files, LIVE_BIND_CONCURRENCY, async (file) => {
    try {
      const found = await trace('atlas.packet_search', { source_ref: file.display, limit: 5 });
      const matchingPackets = (found?.packets ?? []).filter((p) => canonicalWorkspaceRef(p.source_ref) === file.canonical);
      // Qdrant chunk locators (identity_lane=qdrant_chunk) are retrieval identities, not canonical source owners.
      const packets = matchingPackets.filter((p) => (p.identity_lane ?? p.identityLane) === 'canonical');
      return { packets, matchingPacketCount: matchingPackets.length, error: null };
    } catch (error) {
      return { packets: [], matchingPacketCount: 0, error: error.code ?? 'BIND_FAILED' };
    }
  });

  let cards = files.map((file, index) => {
    const { packets, matchingPacketCount, error } = bindings[index];
    const packetKeys = [...new Set(packets.map((p) => p.packet_key).filter(Boolean))];
    const identityConflictReasons = [];
    if (packetKeys.length > 1) identityConflictReasons.push('MULTIPLE_PACKET_KEYS');
    for (const [field, reason] of [
      ['source_revision', 'MULTIPLE_SOURCE_REVISIONS'],
      ['workspace_revision', 'MULTIPLE_WORKSPACE_REVISIONS'],
      ['sha256', 'MULTIPLE_CONTENT_CHECKSUMS'],
    ]) {
      const values = [...new Set(packets.map((packet) => packet[field] ?? packet[
        field.replace(/_([a-z])/g, (_match, letter) => letter.toUpperCase())
      ]).filter((value) => typeof value === 'string' && value.trim()))];
      if (values.length > 1) identityConflictReasons.push(reason);
    }
    if (packets.length > 0 && packetKeys.length === 0) identityConflictReasons.push('MISSING_PACKET_KEY');
    const identityConflict = identityConflictReasons.length > 0;
    const identityBound = packetKeys.length === 1 && !identityConflict;
    const sourceRevisionKnown = packets.length > 0 && packets.every((p) =>
      typeof (p.source_revision ?? p.sourceRevision) === 'string' &&
      (p.source_revision ?? p.sourceRevision).trim().length > 0,
    );
    const workspaceRevisionKnown = packets.length > 0 && packets.every((p) =>
      typeof (p.workspace_revision ?? p.workspaceRevision) === 'string' &&
      (p.workspace_revision ?? p.workspaceRevision).trim().length > 0,
    );
    const packetBindings = packets.map((packet) => ({
      packetKey: packet.packet_key ?? packet.packetKey ?? null,
      sourceRevision: packet.source_revision ?? packet.sourceRevision ?? null,
      workspaceRevision: packet.workspace_revision ?? packet.workspaceRevision ?? null,
      sha256: packet.sha256 ?? null,
      byteStart: packet.byte_start ?? packet.byteStart ?? null,
      byteEnd: packet.byte_end ?? packet.byteEnd ?? null,
    }));
    const rejectionReasons = [
      'NON_CANONICAL',
      ...(sourceRevisionKnown ? [] : ['MISSING_SOURCE_REVISION']),
      ...(workspaceRevisionKnown ? [] : ['MISSING_WORKSPACE_REVISION']),
      ...identityConflictReasons,
      ...(identityBound ? [] : [identityConflict ? 'IDENTITY_CONFLICT' : matchingPacketCount > 0 ? 'NO_CANONICAL_PACKET' : 'IDENTITY_UNBOUND']),
    ];
    return {
      title: file.display.slice(0, 240),
      summary: file.snippet.replace(/\s+/g, ' ').trim().slice(0, 300),
      sourceRef: file.display.slice(0, 512),
      domain: null,
      score: file.score,
      kind: 'rankedChunk',
      order: index + 1,
      chunkIds: file.chunkIds.slice(0, 5),
      packetKey: identityBound ? packetKeys[0] : null,
      packetKeys,
      packetBindings,
      matchingPacketCount,
      canonicalPacketCount: packets.length,
      featureId: packets[0]?.feature_id ?? null,
      identityBound,
      identityConflict,
      identityConflictReasons,
      identityLookupError: error,
      retrievalUsable: true,
      retrievalSources: file.retrievalSources ?? [],
      proofUsable: false,
      rejectionReasons,
    };
  });

  let payloadTruncated = queryText !== String(query ?? '');
  let sourceRefs = [];
  let promptPacket = '';
  let payloadBytes = 0;
  do {
    sourceRefs = [...new Set(cards.map((c) => c.sourceRef).filter(Boolean))];
    // Live search cards are unadmitted candidates. Do not render them as an LLM-ready ACE prompt;
    // only the canonical ContextManifest owner may produce injectable context.
    promptPacket = '';
    payloadBytes = Buffer.byteLength(JSON.stringify({ query: queryText, cards, sourceRefs, promptPacket }), 'utf8');
    if (payloadBytes <= payloadBudget || cards.length === 0) break;
    cards.pop();
    payloadTruncated = true;
  } while (cards.length > 0);

  const reasons = [...new Set(cards.flatMap((c) => c.rejectionReasons))];
  const unbound = cards.filter((c) => !c.identityBound).length;
  return {
    ok: true,
    canonicalAuthority: false,
    writesPerformed: false,
    query: queryText,
    totalCards: cards.length,
    signalSummary: { pagerank: null, summary: `Live ranked search: ${hits.length} chunk hits over ${files.length} files`, lexical: [], centroid: null, reranker: null },
    packetAge: null,
    revisionStatus: 'MISSING_SOURCE_REVISION',
    freshnessStatus: 'LIVE_QUERY',
    querySpecific: true,
    candidateSetBasis: 'LIVE_TRACE_RANKED_SEARCH',
    contextSource: {
      kind: 'TRACE_MCP_LIVE',
      rankingTool: 'search.hybrid',
      identityTool: 'atlas.packet_search',
      hitCount: hits.length,
      fileCount: files.length,
      identityBoundCount: cards.length - unbound,
    },
    warnings: [
      'UNADMITTED_RETRIEVAL_CANDIDATES',
      'MISSING_SOURCE_REVISION',
      ...(cards.length === 0 ? ['LIVE_QUERY_NO_HITS'] : []),
      ...(unbound > 0 ? ['SOME_CARDS_IDENTITY_UNBOUND'] : []),
      ...(domainFilter ? ['DOMAIN_FILTER_NOT_APPLIED'] : []),
    ],
    admissionStatus: 'UNADMITTED_RETRIEVAL_CANDIDATES',
    retrievalAdmission: { retrievalUsable: true, proofUsable: false, rejectionReasons: reasons },
    retrievalRouting: {
      domain: null,
      markers: [],
      allowedDomains: [],
      candidatesBeforeFilter: hits.length,
      candidatesAfterFilter: cards.length,
      filterAppliedBeforeRanking: false,
    },
    cards,
    sourceRefs,
    promptPacket,
    payloadTruncated,
    maxPayloadBytes: payloadBudget,
    payloadBytes,
    safeNextCommand: null,
  };
}

export async function buildAgenticRagContextLive(args, deps = {}) {
  const unavailable = (liveRetrieval) => ({
    ok: false,
    query: String(args.query ?? '').slice(0, 2048),
    totalCards: 0,
    packetAge: 'unknown',
    querySpecific: false,
    candidateSetBasis: 'NONE',
    contextSource: { kind: 'NONE' },
    cards: [],
    sourceRefs: [],
    promptPacket: '',
    liveRetrieval: { ...liveRetrieval, status: 'LIVE_RETRIEVAL_UNAVAILABLE' },
    fallbackUsed: false,
    canonicalAuthority: false,
    error: 'LIVE_RETRIEVAL_UNAVAILABLE',
    warnings: ['LIVE_RETRIEVAL_UNAVAILABLE'],
    safeNextCommand: null,
  });
  if (LIVE_CONTEXT_DISABLED || deps.disableLive) {
    return unavailable({ attempted: false, failure: 'LIVE_DISABLED' });
  }
  try {
    return { ...(await buildLiveAtlasContext(args, deps)), fallbackUsed: false };
  } catch (error) {
    return unavailable({
      attempted: true,
      failure: error.code ?? 'LIVE_FAILED',
      message: String(error.message ?? '').slice(0, 200),
    });
  }
}

export async function buildRecommendation({
  intent,
  domain,
  errorSummary,
}, deps = {}) {
  const context = await buildAgenticRagContextLive({
    query: String(errorSummary ?? '').slice(0, 2048),
    maxCards: 12,
    domainFilter: domain,
  }, deps);
  const recommendation = buildGroundedRecommendationV1({
    intent,
    domain,
    cards: context.ok === true && context.canonicalAuthority === false ? context.cards : [],
  });
  return {
    ...recommendation,
    retrievalStatus: context.ok === true ? context.admissionStatus ?? context.freshnessStatus : 'LIVE_RETRIEVAL_UNAVAILABLE',
    retrievalWarnings: Array.isArray(context.warnings) ? context.warnings : ['LIVE_RETRIEVAL_UNAVAILABLE'],
  };
}

export function assertOutcomeReceiptScratchUrl(databaseUrl) {
  if (typeof databaseUrl !== 'string' || databaseUrl.length === 0) {
    throw new Error('OUTCOME_RECEIPT_DATABASE_URL_REQUIRED');
  }
  let parsedUrl;
  try {
    parsedUrl = new URL(databaseUrl);
  } catch {
    throw new Error('OUTCOME_RECEIPT_DATABASE_URL_INVALID');
  }
  const databaseName = decodeURIComponent(parsedUrl.pathname.replace(/^\/+/, ''));
  if (
    !['127.0.0.1', 'localhost', '::1', '[::1]'].includes(parsedUrl.hostname.toLowerCase()) ||
    parsedUrl.port !== '5434' ||
    databaseName !== 'legal_ai_live_integration_scratch'
  ) {
    throw new Error('OUTCOME_RECEIPT_DATABASE_MUST_BE_LOOPBACK_SCRATCH');
  }
  return { databaseUrl: parsedUrl.toString(), databaseName };
}

async function recordOutcome(args) {
  const {
    intent,
    tool,
    sourceRefs,
    recommendationAccepted,
    reward,
    graphVersion = null,
    errorMsg = null,
  } = args;
  if (MOCK_MODE) {
    return {
      ok: true,
      id: 'mock-outcome',
      syncedToNeo4j: false,
      mock: true,
      sourceRefs: sourceRefs ?? [],
    };
  }

  if (args.temporalAlternativeSelection !== undefined) {
    if (typeof args.downstreamSuccess !== 'boolean' || !args.producerRevision || !args.observedAt) {
      throw new Error('TEMPORAL_OUTCOME_FINALIZATION_FIELDS_REQUIRED');
    }
    const observedAt = new Date(args.observedAt);
    if (!Number.isFinite(observedAt.getTime()) || observedAt.toISOString() !== args.observedAt) {
      throw new Error('TEMPORAL_OUTCOME_OBSERVED_AT_MUST_BE_CANONICAL_ISO');
    }
    const databaseUrl = process.env.ATLAS_OUTCOME_RECEIPT_DATABASE_URL;
    if (!databaseUrl) {
      throw new Error('OUTCOME_RECEIPT_DATABASE_URL_REQUIRED: configure an explicit loopback *_scratch PostgreSQL URL.');
    }
    const { databaseUrl: validatedDatabaseUrl, databaseName } = assertOutcomeReceiptScratchUrl(databaseUrl);

    const pool = new pg.Pool({ connectionString: validatedDatabaseUrl, max: 1, connectionTimeoutMillis: 5000 });
    try {
      const identity = (await pool.query("SELECT current_database() AS database_name, current_setting('server_version_num')::int AS server_version_num")).rows[0];
      if (identity?.database_name !== databaseName || Number(identity?.server_version_num) < 180000) {
        throw new Error('OUTCOME_RECEIPT_DATABASE_IDENTITY_OR_VERSION_MISMATCH');
      }
      const { register } = await import('tsx/esm/api');
      register();
      const boundary = await import('../../src/lib/server/atlas/temporal/temporal-recommendation-outcome-boundary.ts');
      const persisted = await boundary.persistTemporalRecommendationOutcomeFromPostgres({
        selection: args.temporalAlternativeSelection,
        downstream_success: args.downstreamSuccess,
        outcome: args.authoritativeOutcome ?? null,
        evidence_refs: args.evidenceRefs ?? [],
        observed_at: args.observedAt,
        producer_revision: args.producerRevision,
      }, { pool });
      return {
        ok: true,
        id: persisted.receipt.recommendation_id,
        persistedToPostgres: true,
        database: identity.database_name,
        postgresMajor: Math.floor(Number(identity.server_version_num) / 10000),
        appendReceipt: persisted.append_receipt,
        canonicalAuthority: false,
        kanbanTaskCompleted: false,
        writesPerformed: true,
      };
    } finally {
      await pool.end();
    }
  }

  const outcomeRecord = {
    id: crypto.randomUUID(),
    intent,
    tool,
    sourceRefs,
    recommendationAccepted,
    reward,
    graphVersion,
    errorMsg,
    timestamp: new Date().toISOString(),
  };

  // 1. Write to local NDJSON ledger
  const ledgerDir = path.join(process.cwd(), '.opencode');
  if (!fs.existsSync(ledgerDir)) {
    fs.mkdirSync(ledgerDir, { recursive: true });
  }
  const ledgerPath = path.join(ledgerDir, 'outcome-ledger.ndjson');
  fs.appendFileSync(ledgerPath, JSON.stringify(outcomeRecord) + '\n');
  log(`Logged outcome to ${ledgerPath}`);

  // 2. Sync to Neo4j
  let syncedToNeo4j = false;
  try {
    const driver = getNeo4jDriver();
    const session = driver.session();
    try {
      // MERGE Intent
      await session.run(
        `MERGE (i:Intent { name: $intent })
           ON CREATE SET i.created_at = datetime()
           SET i.updated_at = datetime()`,
        { intent }
      );

      // MERGE Tool
      await session.run(
        `MERGE (t:Tool { name: $tool })
           ON CREATE SET t.created_at = datetime()
           SET t.updated_at = datetime()`,
        { tool }
      );

      // Link Intent -> Tool
      await session.run(
        `MATCH (i:Intent { name: $intent })
           MATCH (t:Tool { name: $tool })
           MERGE (i)-[r:RESOLVED_BY]->(t)
           SET r.recommendationAccepted = $recommendationAccepted,
               r.reward = $reward,
               r.updated_at = datetime()`,
        { intent, tool, recommendationAccepted, reward }
      );

      // CREATE Outcome
      await session.run(
        `CREATE (o:Outcome {
             id: $outcomeId,
             reward: $reward,
             recommendationAccepted: $recommendationAccepted,
             graphVersion: $graphVersion,
             timestamp: datetime()
           })`,
        { outcomeId: outcomeRecord.id, reward, recommendationAccepted, graphVersion }
      );

      // Connect SourceRefs / CodebaseFiles
      for (const ref of sourceRefs) {
        const normalizedRef = ref.replace(/\\/g, '/').replace(/^sveltekit-frontend\//, '');

        const fileCheck = await session.run(
          `MATCH (f:CodebaseFile { filePath: $normalizedRef }) RETURN f`,
          { normalizedRef }
        );

        if (fileCheck.records.length > 0) {
          await session.run(
            `MATCH (t:Tool { name: $tool })
               MATCH (f:CodebaseFile { filePath: $normalizedRef })
               MATCH (o:Outcome { id: $outcomeId })
               MERGE (t)-[r1:USED]->(f)
               SET r1.updated_at = datetime()
               MERGE (f)-[r2:PRODUCED]->(o)
               SET r2.updated_at = datetime()`,
            { tool, normalizedRef, outcomeId: outcomeRecord.id }
          );
        } else {
          await session.run(
            `MERGE (s:SourceRef { name: $ref })
               ON CREATE SET s.created_at = datetime()
               SET s.updated_at = datetime()
               WITH s
               MATCH (t:Tool { name: $tool })
               MATCH (o:Outcome { id: $outcomeId })
               MERGE (t)-[r1:USED]->(s)
               SET r1.updated_at = datetime()
               MERGE (s)-[r2:PRODUCED]->(o)
               SET r2.updated_at = datetime()`,
            { tool, ref, outcomeId: outcomeRecord.id }
          );
        }
      }
      syncedToNeo4j = true;
    } finally {
      await session.close();
    }
  } catch (err) {
    log(`Warning: Failed to sync outcome to Neo4j: ${err.message}`);
  }

  return { ok: true, id: outcomeRecord.id, syncedToNeo4j };
}

function diagnosticProvenance(tool, subject) {
  return {
    provenance: {
      tool,
      authority: 'neo4j_projection',
      graphRevision: null,
      evidenceRefs: [],
      status: 'UNRESOLVED',
      subject: subject ?? null,
    },
    canonicalAuthority: false,
    writesPerformed: false,
  };
}

// CodebaseFile nodes live in two key families (see KERNEL-REAL-01A in the lane-consolidation tasks.md):
// `path` (indexed, workspace-relative, carries IMPORTS) and `filePath` (absolute or
// `sveltekit-frontend/`-prefixed, carries CALLS). One canonical workspace-relative key is resolved
// to the stored form of each family; the normalizer is the shared scripts/atlas/lib one.
const WORKSPACE_ABS_ROOT = path
  .resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
  .replace(/\\/g, '/');
const DEPENDENCY_ROW_CAP = 500;

// The shared normalizer strips a drive letter and a leading `deeds-web-app/` or `sveltekit-frontend/`
// but not an absolute `Users/<name>/.../deeds-web-app/` prefix, so that prefix is stripped here first.
// `display` keeps the file's own case (the indexed `path` property is case-preserved);
// `canonical` is the shared normalizer's lowercase workspace-relative form.
function workspaceRelativeDisplay(raw) {
  return String(raw ?? '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^file:\/+/i, '')
    .replace(/^[A-Za-z]:\/+/, '')
    .replace(/[?#].*$/, '')
    .replace(/^\.\/+/, '')
    .replace(/^(?:.*?\/)?deeds-web-app\//i, '')
    .replace(/^sveltekit-frontend\//i, '')
    .replace(/\/+/g, '/')
    .replace(/^\/+/, '');
}

export function canonicalWorkspaceRef(raw) {
  return normalizeSourceRef(workspaceRelativeDisplay(raw));
}

export function buildCodebaseFileLookupKeys(target, workspaceAbsRoot = WORKSPACE_ABS_ROOT) {
  const display = workspaceRelativeDisplay(target);
  const canonical = normalizeSourceRef(display);
  if (!canonical) return null;
  const absPrefix = `${workspaceAbsRoot}/sveltekit-frontend/`;
  return {
    canonical,
    pathKeys: [...new Set([display, canonical])],
    filePathKeys: [...new Set([`sveltekit-frontend/${display}`, `${absPrefix}${display}`])],
    lowerFilePathKeys: [`sveltekit-frontend/${canonical}`, `${absPrefix}${canonical}`.toLowerCase()],
  };
}

export function collapseDependencyRows(rows) {
  const seen = new Map();
  for (const row of rows) {
    if (!row.type) continue; // OPTIONAL MATCH with no outgoing edge
    const depRaw = row.depPath ?? row.depFilePath ?? row.depSourceRef ?? null;
    const depCanonical = depRaw ? canonicalWorkspaceRef(depRaw) : null;
    const key = `${row.type}|${depCanonical ?? row.depName ?? ''}|${row.depKind ?? ''}`;
    const entry = seen.get(key);
    if (entry) {
      entry.viaFlaggedDuplicate = entry.viaFlaggedDuplicate && Boolean(row.flagged);
      continue;
    }
    seen.set(key, {
      dep: depRaw,
      depCanonical,
      depKind: row.depKind ?? null,
      depName: row.depName ?? null,
      type: row.type,
      viaFlaggedDuplicate: Boolean(row.flagged),
    });
  }
  return [...seen.values()];
}

const DEPENDENCY_GRAPH_DEFAULT = path.join(WORKSPACE_ABS_ROOT, 'docs/reports/current-structural-graph-artifact-v2');
const DEPENDENCY_RESOLVER_SCRIPT = path.join(WORKSPACE_ABS_ROOT, 'python/atlas_graph_runtime/dependency_lookup_cli_v1.py');
const DEPENDENCY_SOURCE_INDEX_SQL = `
  SELECT DISTINCT b.canonical_source_ref AS source_ref,
         c.relative_path,
         c.file_content_hash,
         b.content_digest,
         b.source_revision,
         b.workspace_revision
  FROM atlas_workspace_source_bindings b
  JOIN codebase_chunk_index c
    ON c.source_ref = b.canonical_source_ref
    OR c.relative_path = b.canonical_source_ref
    OR c.relative_path = 'sveltekit-frontend/' || b.canonical_source_ref
  WHERE b.repo_id = 'deeds-web-app'
    AND lower(b.canonical_source_ref) = lower($1)
  LIMIT 501
`;

function normalizeSha256(value) {
  const text = String(value ?? '').trim().toLowerCase().replace(/^sha256:/, '');
  return /^[0-9a-f]{64}$/.test(text) ? `sha256:${text}` : null;
}

async function readCanonicalSourceIdentity(target, keys, { poolFactory } = {}) {
  const display = workspaceRelativeDisplay(target);
  const candidates = [
    path.resolve(WORKSPACE_ABS_ROOT, display),
    path.resolve(WORKSPACE_ABS_ROOT, 'sveltekit-frontend', display),
  ];
  const absolutePath = candidates.find((candidate) => {
    const rel = path.relative(WORKSPACE_ABS_ROOT, candidate);
    return rel && !rel.startsWith('..') && !path.isAbsolute(rel) && fs.existsSync(candidate) && fs.statSync(candidate).isFile();
  });
  if (!absolutePath) return { ok: false, failure: 'SOURCE_FILE_NOT_FOUND' };
  const currentHash = `sha256:${crypto.createHash('sha256').update(fs.readFileSync(absolutePath)).digest('hex')}`;

  let connectionString;
  try {
    connectionString = resolveDatabaseUrl(loadRepoEnv());
  } catch {
    return { ok: false, failure: 'CANONICAL_SOURCE_INDEX_UNAVAILABLE' };
  }
  const Pool = poolFactory ?? pg.Pool;
  const pool = new Pool({ connectionString, max: 1, connectionTimeoutMillis: 4000, statement_timeout: 5000 });
  try {
    const result = await pool.query(DEPENDENCY_SOURCE_INDEX_SQL, [keys.canonical]);
    const matching = (result.rows ?? []).filter((row) =>
      canonicalWorkspaceRef(row.source_ref) === keys.canonical
      && normalizeSha256(row.file_content_hash) === currentHash
      && normalizeSha256(row.content_digest) === currentHash
      && normalizeSha256(row.source_revision) === currentHash
    );
    if (matching.length === 0) return { ok: false, failure: 'SOURCE_NOT_INDEXED' };
    const identities = new Map();
    for (const row of matching) {
      const sourceRevision = normalizeSha256(row.source_revision);
      const workspaceRevision = normalizeSha256(row.workspace_revision);
      if (!sourceRevision || !workspaceRevision) continue;
      identities.set(`${sourceRevision}|${workspaceRevision}`, {
        sourceRef: keys.canonical,
        sourceRevision,
        workspaceRevision,
        fileContentHash: currentHash,
      });
    }
    if (identities.size === 0) return { ok: false, failure: 'SOURCE_REVISION_UNAVAILABLE' };
    if (identities.size > 1) return { ok: false, failure: 'SOURCE_INDEX_REVISION_CONFLICT' };
    const identity = [...identities.values()][0];
    if (identity.sourceRevision !== currentHash) return { ok: false, failure: 'SOURCE_REVISION_MISMATCH' };
    return { ok: true, identity };
  } catch {
    return { ok: false, failure: 'CANONICAL_SOURCE_INDEX_READ_FAILED' };
  } finally {
    await pool.end().catch(() => {});
  }
}

function runDependencyGraphResolver(request, { pythonExecutable = process.env.ATLAS_GRAPH_PYTHON || process.env.PYTHON || 'python' } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(pythonExecutable, [DEPENDENCY_RESOLVER_SCRIPT], { cwd: WORKSPACE_ABS_ROOT, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => child.kill(), 15000);
    child.stdout.setEncoding('utf8').on('data', (chunk) => { stdout += chunk; if (stdout.length > 1_000_000) child.kill(); });
    child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; if (stderr.length > 32_000) stderr = stderr.slice(-32_000); });
    child.on('error', () => { clearTimeout(timer); reject(Object.assign(new Error('ATLAS_GRAPH_PYTHON_UNAVAILABLE'), { code: 'ATLAS_GRAPH_PYTHON_UNAVAILABLE' })); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) return reject(Object.assign(new Error(stderr.slice(0, 500) || 'ATLAS_GRAPH_RESOLVER_FAILED'), { code: 'ATLAS_GRAPH_RESOLVER_FAILED' }));
      try { resolve(JSON.parse(stdout)); }
      catch { reject(Object.assign(new Error('ATLAS_GRAPH_RESOLVER_INVALID_RESPONSE'), { code: 'ATLAS_GRAPH_RESOLVER_INVALID_RESPONSE' })); }
    });
    child.stdin.end(JSON.stringify({ ...request, artifactDir: process.env.ATLAS_DEPENDENCY_GRAPH_ARTIFACT_DIR || DEPENDENCY_GRAPH_DEFAULT, maxResults: DEPENDENCY_ROW_CAP }));
  });
}

function dependencyLookupEnvelope(target, keys, failure, graph = {}) {
  return {
    target: keys?.canonical ?? String(target ?? ''),
    dependencies: [],
    lookup: { canonical: keys?.canonical ?? null, phase: 'atlas-graph', nodesMatched: [], failure, truncated: false, rowCap: DEPENDENCY_ROW_CAP },
    provenance: {
      tool: 'find_dependencies',
      authority: 'atlas_typed_graph_projection',
      graphRevision: graph.graphRevision ?? null,
      evidenceRefs: [],
      status: 'UNRESOLVED',
      subject: keys?.canonical ?? String(target ?? ''),
    },
    canonicalAuthority: false,
    writesPerformed: false,
  };
}

export async function findDependencies(
  { target, direction },
  { sourceIndexResolver = readCanonicalSourceIdentity, graphResolver = runDependencyGraphResolver } = {},
) {
  if (MOCK_MODE) return mockGraphResult('find_dependencies', { target });
  const keys = buildCodebaseFileLookupKeys(target);
  if (!keys) return dependencyLookupEnvelope(target, null, 'EMPTY_TARGET');
  let indexed;
  try {
    indexed = await sourceIndexResolver(target, keys);
  } catch {
    return dependencyLookupEnvelope(target, keys, 'CANONICAL_SOURCE_INDEX_READ_FAILED');
  }
  if (!indexed?.ok || !indexed.identity) return dependencyLookupEnvelope(target, keys, indexed?.failure || 'SOURCE_INDEX_LOOKUP_FAILED');
  let graph;
  try {
    graph = await graphResolver({
      target: keys.canonical,
      sourceIdentity: indexed.identity,
      ...(direction ? { direction } : {}),
    });
  } catch (error) {
    return dependencyLookupEnvelope(target, keys, error?.code || 'ATLAS_GRAPH_RESOLVER_FAILED');
  }
  if (!graph || typeof graph !== 'object') return dependencyLookupEnvelope(target, keys, 'ATLAS_GRAPH_RESOLVER_INVALID_RESPONSE');
  const graphFailure = typeof graph.failure === 'string' ? graph.failure : graph.failure == null ? null : 'ATLAS_GRAPH_RESOLVER_INVALID_RESPONSE';
  if (!graphFailure && (
    normalizeSha256(graph.graphRevision) == null
    || normalizeSha256(graph.sourceRevision) !== indexed.identity.sourceRevision
    || normalizeSha256(graph.workspaceRevision) !== indexed.identity.workspaceRevision
    || graph.canonicalAuthority !== false
    || graph.writesPerformed !== false
    || !Array.isArray(graph.dependencies)
    || graph.dependencies.some((row) => !row || !['IMPORTS', 'CALLS', 'REFERENCES', 'EXTENDS', 'DEPENDS_ON'].includes(row.type)
      || !Array.isArray(row.evidenceRefs) || row.evidenceRefs.length === 0)
  )) return dependencyLookupEnvelope(target, keys, 'ATLAS_GRAPH_RESOLVER_RESPONSE_UNQUALIFIED', graph);
  const dependencies = Array.isArray(graph.dependencies) ? graph.dependencies.slice(0, DEPENDENCY_ROW_CAP) : [];
  const failure = graphFailure;
  return {
    ...dependencyLookupEnvelope(target, keys, failure, graph),
    dependencies,
    lookup: {
      canonical: keys.canonical,
      phase: 'atlas-graph',
      nodesMatched: Array.isArray(graph.nodesMatched) ? graph.nodesMatched : [],
      failure,
      truncated: Boolean(graph.truncated) || (graph.dependencies?.length ?? 0) > DEPENDENCY_ROW_CAP,
      rowCap: DEPENDENCY_ROW_CAP,
    },
    provenance: {
      tool: 'find_dependencies',
      authority: 'atlas_typed_graph_projection',
      graphRevision: graph.graphRevision ?? null,
      evidenceRefs: Array.isArray(graph.evidenceRefs) ? graph.evidenceRefs : [],
      status: failure ? 'UNRESOLVED' : 'REVISION_QUALIFIED_DERIVED',
      subject: keys.canonical,
      sourceRevision: graph.sourceRevision ?? indexed.identity.sourceRevision,
      workspaceRevision: graph.workspaceRevision ?? indexed.identity.workspaceRevision,
      pageRankBackend: graph.pageRank?.backend ?? null,
    },
    canonicalAuthority: false,
    writesPerformed: false,
  };
}

const DATABASE_TRACE_ROW_CAP = 50;
const DATABASE_TRACE_FILE_BYTE_CAP = 2 * 1024 * 1024;
const DATABASE_TRACE_TOTAL_FILE_BYTE_CAP = 16 * 1024 * 1024;
const DATABASE_TRACE_SQL = `
  WITH q AS (SELECT plainto_tsquery('simple', $1) AS tsq),
  candidate_chunks AS MATERIALIZED (
    SELECT c.source_ref, c.chunk_id, c.relative_path, c.symbol, c.kind,
           c.line_start, c.line_end, c.file_content_hash,
           ts_rank_cd(c.search_vector, q.tsq, 32)::float8 AS score
    FROM public.codebase_chunk_index c
    CROSS JOIN q
    WHERE numnode(q.tsq) > 0 AND c.search_vector @@ q.tsq
    ORDER BY score DESC, c.source_ref, c.chunk_id
    LIMIT 1001
  ),
  candidate_binding_rows AS MATERIALIZED (
    SELECT b.*, c.chunk_id, c.relative_path, c.symbol, c.kind,
           c.line_start, c.line_end, c.file_content_hash, c.score
    FROM candidate_chunks c
    JOIN LATERAL (
      SELECT b.*
      FROM public.atlas_workspace_source_bindings b
      WHERE b.repo_id = 'deeds-web-app'
        AND b.canonical_source_ref = c.source_ref
      UNION
      SELECT b.*
      FROM public.atlas_workspace_source_bindings b
      WHERE b.repo_id = 'deeds-web-app'
        AND b.canonical_source_ref = c.relative_path
      UNION
      SELECT b.*
      FROM public.atlas_workspace_source_bindings b
      WHERE b.repo_id = 'deeds-web-app'
        AND c.relative_path LIKE 'sveltekit-frontend/%'
        AND b.canonical_source_ref = substring(c.relative_path FROM char_length('sveltekit-frontend/') + 1)
    ) b ON true
  ),
  latest_observation AS (
    SELECT lower(canonical_source_ref) AS ref_key, max(observed_at) AS observed_at
    FROM candidate_binding_rows
    GROUP BY lower(canonical_source_ref)
  ),
  latest_binding_rows AS (
    SELECT b.*
    FROM candidate_binding_rows b
    JOIN latest_observation l
      ON lower(b.canonical_source_ref) = l.ref_key
     AND b.observed_at = l.observed_at
  ),
  binding_revision_counts AS (
    SELECT lower(canonical_source_ref) AS ref_key,
           count(DISTINCT source_revision) AS source_revision_count,
           count(DISTINCT workspace_revision) AS workspace_revision_count
    FROM latest_binding_rows
    GROUP BY lower(canonical_source_ref)
  ),
  current_binding_ids AS (
    SELECT DISTINCT ON (lower(b.canonical_source_ref))
           b.canonical_source_ref, b.source_revision, b.workspace_revision,
           b.content_digest, b.observed_at
    FROM latest_binding_rows b
    JOIN binding_revision_counts r ON lower(b.canonical_source_ref) = r.ref_key
    WHERE r.source_revision_count = 1 AND r.workspace_revision_count = 1
    ORDER BY lower(b.canonical_source_ref), b.source_manifest_ordinal
  ),
  current_candidates AS (
    SELECT c.*
    FROM candidate_binding_rows c
    JOIN current_binding_ids b
      ON lower(c.canonical_source_ref) = lower(b.canonical_source_ref)
     AND c.source_revision = b.source_revision
     AND c.workspace_revision = b.workspace_revision
     AND c.content_digest = b.content_digest
     AND c.observed_at = b.observed_at
  )
  SELECT b.canonical_source_ref AS source_ref,
         b.chunk_id,
         b.relative_path,
         b.symbol,
         b.kind,
         b.line_start,
         b.line_end,
         b.file_content_hash,
         b.content_digest,
         b.source_revision,
         b.workspace_revision,
         b.observed_at AS binding_observed_at,
         b.score
  FROM current_candidates b
  ORDER BY b.score DESC, b.canonical_source_ref, b.chunk_id
  LIMIT 201
`;

function currentWorkspaceFileSha256(sourceRef, relativePath, { maxFileBytes = DATABASE_TRACE_FILE_BYTE_CAP } = {}) {
  const root = fs.realpathSync(WORKSPACE_ABS_ROOT);
  const refs = [workspaceRelativeDisplay(sourceRef), workspaceRelativeDisplay(relativePath)].filter(Boolean);
  const candidates = refs.flatMap((ref) => [path.resolve(root, ref), path.resolve(root, 'sveltekit-frontend', ref)]);
  for (const candidate of [...new Set(candidates)]) {
    const relative = path.relative(root, candidate);
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative) || !fs.existsSync(candidate)) continue;
    try {
      const real = fs.realpathSync(candidate);
      const realRelative = path.relative(root, real);
      if (!realRelative || realRelative.startsWith('..') || path.isAbsolute(realRelative)) continue;
      const stat = fs.statSync(real);
      if (!stat.isFile() || stat.size > maxFileBytes) continue;
      return {
        sha256: `sha256:${crypto.createHash('sha256').update(fs.readFileSync(real)).digest('hex')}`,
        byteLength: stat.size,
      };
    } catch {
      continue;
    }
  }
  return null;
}

export async function traceDatabase({ query }, { poolFactory, sourceFileHashResolver = currentWorkspaceFileSha256 } = {}) {
  const normalizedQuery = String(query ?? '').trim().slice(0, 256);
  const base = {
    schema: 'atlas.database-trace-candidates.v1',
    query: normalizedQuery,
    traces: [],
    lookup: { backend: 'POSTGRESQL_CODE_INDEX_FTS', status: 'UNRESOLVED', rowCap: DATABASE_TRACE_ROW_CAP, truncated: false, failure: null },
    provenance: { tool: 'trace_database', authority: 'postgresql_source_index', graphRevision: null, evidenceRefs: [], status: 'UNRESOLVED', subject: normalizedQuery },
    canonicalAuthority: false,
    writesPerformed: false,
  };
  if (!normalizedQuery) return { ...base, lookup: { ...base.lookup, failure: 'EMPTY_QUERY' } };
  if (MOCK_MODE) return { ...base, lookup: { ...base.lookup, status: 'MOCK_DISABLED' }, provenance: { ...base.provenance, authority: 'none' } };

  let pool;
  let transactionStarted = false;
  try {
    const connectionString = resolveDatabaseUrl(loadRepoEnv());
    const Pool = poolFactory ?? pg.Pool;
    pool = new Pool({ connectionString, max: 1, connectionTimeoutMillis: 4000, statement_timeout: 5000 });
    await pool.query('BEGIN READ ONLY');
    transactionStarted = true;
    const result = await pool.query(DATABASE_TRACE_SQL, [normalizedQuery]);
    const hashBySource = new Map();
    let hashedBytes = 0;
    const qualifiedRows = [];
    for (const row of result.rows ?? []) {
      const fileHash = normalizeSha256(row.file_content_hash);
      const digest = normalizeSha256(row.content_digest);
      const sourceRevision = normalizeSha256(row.source_revision);
      const workspaceRevision = normalizeSha256(row.workspace_revision);
      if (!(fileHash && digest && sourceRevision && fileHash === digest && digest === sourceRevision && workspaceRevision)) continue;
      const sourceKey = canonicalWorkspaceRef(row.source_ref);
      if (!hashBySource.has(sourceKey)) {
        const remainingBudget = DATABASE_TRACE_TOTAL_FILE_BYTE_CAP - hashedBytes;
        if (remainingBudget <= 0) hashBySource.set(sourceKey, null);
        else {
          let currentFile = null;
          try {
            currentFile = sourceFileHashResolver(row.source_ref, row.relative_path, {
              maxFileBytes: Math.min(DATABASE_TRACE_FILE_BYTE_CAP, remainingBudget),
            });
          } catch { currentFile = null; }
          const actualHash = currentFile && typeof currentFile === 'object' ? currentFile.sha256 : currentFile;
          const byteLength = currentFile && typeof currentFile === 'object' ? Number(currentFile.byteLength) : 0;
          if (Number.isSafeInteger(byteLength) && byteLength > remainingBudget) hashBySource.set(sourceKey, null);
          else {
            if (Number.isSafeInteger(byteLength) && byteLength > 0) hashedBytes += byteLength;
            hashBySource.set(sourceKey, normalizeSha256(actualHash));
          }
        }
      }
      if (hashBySource.get(sourceKey) !== sourceRevision) continue;
      qualifiedRows.push(row);
    }
    const traces = qualifiedRows.slice(0, DATABASE_TRACE_ROW_CAP).map((row) => ({
      sourceRef: canonicalWorkspaceRef(row.source_ref),
      chunkId: row.chunk_id ?? null,
      relativePath: row.relative_path ?? null,
      symbol: row.symbol ?? null,
      kind: row.kind ?? null,
      lineStart: Number.isInteger(row.line_start) ? row.line_start : null,
      lineEnd: Number.isInteger(row.line_end) ? row.line_end : null,
      sourceRevision: normalizeSha256(row.source_revision),
      workspaceRevision: normalizeSha256(row.workspace_revision),
      bindingObservedAt: row.binding_observed_at instanceof Date ? row.binding_observed_at.toISOString() : row.binding_observed_at ?? null,
      score: Number.isFinite(Number(row.score)) ? Number(row.score) : 0,
      relationStatus: 'LEXICAL_MENTION_CANDIDATE',
    }));
    return {
      ...base,
      traces,
      lookup: {
        ...base.lookup,
        status: traces.length > 0 ? 'CANDIDATES_FOUND' : 'NO_MATCH',
        truncated: qualifiedRows.length > DATABASE_TRACE_ROW_CAP,
        unqualifiedRows: (result.rows?.length ?? 0) - qualifiedRows.length,
        currentWorkspaceBytesHashed: hashedBytes,
      },
      provenance: {
        ...base.provenance,
        status: traces.length > 0 ? 'REVISION_BOUND_CANDIDATES' : 'NO_MATCH',
        evidenceRefs: traces.flatMap((row) => row.chunkId ? [`${row.sourceRef}#${row.chunkId}`] : []),
      },
    };
  } catch (error) {
    return { ...base, lookup: { ...base.lookup, failure: typeof error?.code === 'string' ? `POSTGRES_QUERY_FAILED:${error.code}` : 'POSTGRES_LOOKUP_FAILED' } };
  } finally {
    if (transactionStarted) await pool?.query('ROLLBACK').catch(() => {});
    await pool?.end().catch(() => {});
  }
}

async function traceToolChain({ tool }) {
  if (MOCK_MODE) return mockGraphResult('trace_tool_chain', { tool });
  const driver = getNeo4jDriver();
  const session = driver.session();
  try {
    const res = await session.run(
      `MATCH (f:CodebaseFile)-[r:USES_TOOL]->(t:Tool)
       WHERE t.name CONTAINS $tool
       RETURN f.filePath as file, t.name as tool, r.type as type`,
      { tool }
    );
    const traces = res.records.map((r) => ({
      file: r.get('file'),
      tool: r.get('tool'),
      type: r.get('type'),
    }));
    return { tool, traces, ...diagnosticProvenance('trace_tool_chain', tool) };
  } finally {
    await session.close();
  }
}

// ── Inspect: resolve inputs to packet identity (KERNEL-PATCH-04) ──────────────────────────────────
// Path-like inputs resolve through TRACE `atlas.packet_search` (the canonical `atlas_packets` identity); plain
// names keep the legacy Neo4j SourceRef name search. Identity only: this never returns source content, and a
// packet-key lookup is reported as unsupported rather than guessed (`atlas.packet_search` has no key parameter).
const INSPECT_REF_CAP = 10;

export function classifyInspectRef(value) {
  const text = String(value ?? '').trim();
  if (!text) return 'EMPTY';
  if (/^(?:ace:)?packet:[0-9a-f]{6,}$/i.test(text)) return 'PACKET_KEY';
  if (/[\\/]/.test(text) || /\.[A-Za-z0-9]{1,8}$/.test(text)) return 'PATH';
  return 'NAME';
}

function packetIdentityView(packet) {
  return {
    packetKey: packet.packet_key ?? null,
    sourceRef: packet.source_ref ?? null,
    featureId: packet.feature_id ?? null,
    featureLabel: packet.feature_label ?? null,
    conceptIds: Array.isArray(packet.concept_ids) ? packet.concept_ids.slice(0, 16) : null,
    summary: typeof packet.summary === 'string' ? packet.summary.replace(/\s+/g, ' ').trim().slice(0, 300) : null,
    sha256: packet.sha256 ?? null,
    sourceRevision: packet.source_revision ?? packet.sourceRevision ?? null,
    workspaceRevision: packet.workspace_revision ?? packet.workspaceRevision ?? null,
    byteStart: packet.byte_start ?? null,
    byteEnd: packet.byte_end ?? null,
    identityLane: packet.identity_lane ?? null,
  };
}

export async function findSourceRefs({ query, refs } = {}, { trace = (name, args) => callTraceTool(name, args), driver } = {}) {
  if (MOCK_MODE) return mockGraphResult('find_source_refs', { query });
  const requested = [
    ...new Set(
      [...(Array.isArray(refs) ? refs : []), ...(query ? [query] : [])].map((value) => String(value).trim()).filter(Boolean)
    ),
  ];
  const inputs = requested.slice(0, INSPECT_REF_CAP);
  const truncatedInputs = requested.length - inputs.length;
  const base = { query: query ?? null, refs: Array.isArray(refs) ? refs : [], canonicalAuthority: false, writesPerformed: false };
  if (inputs.length === 0) {
    return {
      ...base,
      sourceRefs: [],
      inspected: [],
      lookup: { requested: 0, truncatedInputs: 0, failure: 'EMPTY_INSPECT_INPUT' },
      provenance: { tool: 'find_source_refs', authority: 'none', graphRevision: null, evidenceRefs: [], status: 'UNRESOLVED', subject: null },
    };
  }

  const inspected = await mapWithConcurrency(inputs, 5, async (input) => {
    const kind = classifyInspectRef(input);
    if (kind === 'PACKET_KEY') {
      return { ref: input, kind, status: 'UNSUPPORTED_REF_KIND', packets: [], packetKeys: [], failure: 'PACKET_KEY_LOOKUP_NOT_AVAILABLE' };
    }
    if (kind === 'NAME') return { ref: input, kind, status: 'NAME_SEARCH', packets: [], packetKeys: [], failure: null };
    const canonical = canonicalWorkspaceRef(input);
    try {
      const found = await trace('atlas.packet_search', { source_ref: workspaceRelativeDisplay(input), limit: 5 });
      const packets = (found?.packets ?? []).filter((p) => canonicalWorkspaceRef(p.source_ref) === canonical).map(packetIdentityView);
      const packetKeys = [...new Set(packets.map((p) => p.packetKey).filter(Boolean))];
      const identityConflictReasons = [];
      if (packetKeys.length > 1) identityConflictReasons.push('MULTIPLE_PACKET_KEYS');
      for (const [field, reason] of [
        ['sourceRevision', 'MULTIPLE_SOURCE_REVISIONS'],
        ['workspaceRevision', 'MULTIPLE_WORKSPACE_REVISIONS'],
        ['sha256', 'MULTIPLE_CONTENT_CHECKSUMS'],
      ]) {
        const values = [...new Set(packets.map((packet) => packet[field]).filter((value) => typeof value === 'string' && value.trim()))];
        if (values.length > 1) identityConflictReasons.push(reason);
      }
      const status = packets.length === 0 ? 'NO_PACKET' : identityConflictReasons.length === 0 && packetKeys.length === 1 ? 'IDENTITY_BOUND' : 'IDENTITY_CONFLICT';
      return { ref: input, kind, canonical, status, packets, packetKeys, identityConflictReasons, failure: null };
    } catch (error) {
      return { ref: input, kind, canonical, status: 'LOOKUP_FAILED', packets: [], packetKeys: [], failure: error.code ?? 'LOOKUP_FAILED' };
    }
  });

  const names = inspected.filter((item) => item.kind === 'NAME');
  const sourceRefs = [];
  let nameFailure = null;
  if (names.length > 0) {
    const session = (driver ?? getNeo4jDriver()).session();
    try {
      for (const item of names) {
        const res = await session.run(`MATCH (s:SourceRef) WHERE s.name CONTAINS $query RETURN s.name as name`, { query: item.ref });
        const matches = res.records.map((r) => r.get('name'));
        item.status = matches.length > 0 ? 'NAME_MATCHED' : 'NAME_NO_MATCH';
        item.matchCount = matches.length;
        sourceRefs.push(...matches);
      }
    } catch (error) {
      nameFailure = 'NEO4J_LOOKUP_FAILED';
      for (const item of names) item.status = 'LOOKUP_FAILED';
    } finally {
      await session.close();
    }
  }

  const pathItems = inspected.filter((item) => item.kind === 'PATH');
  const allBound = pathItems.length > 0 && pathItems.every((item) => item.status === 'IDENTITY_BOUND');
  const allRevisioned = allBound && pathItems.every((item) => item.packets.every((p) =>
    typeof p.sourceRevision === 'string' && p.sourceRevision.trim() &&
    typeof p.workspaceRevision === 'string' && p.workspaceRevision.trim()
  ));
  return {
    ...base,
    sourceRefs: [...new Set(sourceRefs)],
    inspected,
    lookup: { requested: inputs.length, truncatedInputs, nameFailure },
    provenance: {
      tool: 'find_source_refs',
      authority: pathItems.length > 0 ? 'atlas_packets_via_trace' : 'neo4j_projection',
      graphRevision: null,
      evidenceRefs: [],
      status: allRevisioned ? 'IDENTITY_BOUND_REVISION_QUALIFIED' : allBound ? 'IDENTITY_BOUND_REVISION_UNQUALIFIED' : 'UNRESOLVED',
      subject: inputs.join(', ').slice(0, 200),
    },
  };
}

async function findFeature({ feature }) {
  if (MOCK_MODE) return mockGraphResult('find_feature', { feature });
  const driver = getNeo4jDriver();
  const session = driver.session();
  try {
    const res = await session.run(
      `MATCH (f:Feature) WHERE f.name CONTAINS $feature
       RETURN f.name as name, f.description as description`,
      { feature }
    );
    const features = res.records.map((r) => ({
      name: r.get('name'),
      description: r.get('description'),
    }));
    return { feature, features, ...diagnosticProvenance('find_feature', feature) };
  } finally {
    await session.close();
  }
}

async function findRoute({ route }) {
  if (MOCK_MODE) return mockGraphResult('find_route', { route });
  const driver = getNeo4jDriver();
  const session = driver.session();
  try {
    const res = await session.run(
      `MATCH (r:Route) WHERE r.path CONTAINS $route
       RETURN r.path as path, r.type as type`,
      { route }
    );
    const routes = res.records.map((r) => ({ path: r.get('path'), type: r.get('type') }));
    return { route, routes, ...diagnosticProvenance('find_route', route) };
  } finally {
    await session.close();
  }
}

// ── JSON-RPC dispatch ──────────────────────────────────────────────────────────

export async function dispatch(method, params, id) {
  if (method === 'initialize') {
    return {
      protocolVersion: PROTOCOL_VERSION,
      serverInfo: SERVER_INFO,
      capabilities: { tools: {} },
    };
  }
  if (method === 'notifications/initialized') return null;
  if (method === 'tools/list') {
    return { tools: TOOLS };
  }
  if (method === 'tools/call') {
    const { name, arguments: args = {} } = params ?? {};
    try {
      const validation = validateToolCallArguments(name, args);
      if (!validation.valid) {
        throw new Error(`Invalid arguments for ${name}: ${JSON.stringify(validation.errors)}`);
      }
      let result;
      if (name === 'inspect_postgres_backend') {
        postgresBackendInspectionInputV1.parse(args);
        result = await inspectPostgresBackend();
      }
      else if (name === 'classify_intent') result = classifyIntent(args);
      else if (name === 'build_agentic_rag_context') result = await buildAgenticRagContextLive(args);
      else if (name === 'build_recommendation') result = await buildRecommendation(args);
      else if (name === 'record_outcome') result = await recordOutcome(args);
      else if (name === 'find_dependencies') result = await findDependencies(args);
      else if (name === 'trace_database') result = await traceDatabase(args);
      else if (name === 'trace_tool_chain') result = await traceToolChain(args);
      else if (name === 'find_source_refs') result = await findSourceRefs(args);
      else if (name === 'find_feature') result = await findFeature(args);
      else if (name === 'find_route') result = await findRoute(args);
      else if (name === 'recommend_kanban_dag_prefill_algorithm') result = await recommendKanbanDagPrefillAlgorithm(args);
      else if (name === 'capture_doc_site') result = await captureDocSite(args);
      else if (name === 'read_captured_doc_page') result = readCapturedDocPageV1({
        ...args, root: fileURLToPath(new URL('../../../', import.meta.url)),
      });
      else if (name === 'gpu_vram_status') result = await gpuVramStatus();
      else if (name === 'gpu_request_vram_release') result = gpuRequestVramRelease(args);
      else if (name === 'align_symbols_ace_packet') result = await alignSymbolsAcePacket(args);
      else if (name === 'lookup_task_packets') result = await lookupTaskPacketsLive(args);
      else throw new Error(`Unknown tool: ${name}`);
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
    } catch (e) {
      return {
        content: [{ type: 'text', text: JSON.stringify({ error: e.message }) }],
        isError: true,
      };
    }
  }
  throw Object.assign(new Error(`Method not found: ${method}`), { code: -32601 });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // ── Stdio loop ─────────────────────────────────────────────────────────────────

  const rl = createInterface({ input: process.stdin, terminal: false });

  let pendingOperations = 0;
  let isClosed = false;

  function shutdown() {
    log('Stdin closed and operations complete, shutting down...');
    if (neo4jDriver) {
      neo4jDriver
        .close()
        .then(() => {
          process.exit(0);
        })
        .catch(() => {
          process.exit(0);
        });
    } else {
      process.exit(0);
    }
  }

  rl.on('line', async (line) => {
    if (!line.trim()) return;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      return;
    }

    const { method, params, id } = msg;
    const isNotif = id === undefined || id === null;

    pendingOperations++;
    try {
      const result = await dispatch(method, params, id);
      if (isNotif || result === null) return;
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n');
    } catch (e) {
      if (isNotif) return;
      process.stdout.write(
        JSON.stringify({
          jsonrpc: '2.0',
          id,
          error: { code: e.code ?? -32603, message: e.message },
        }) + '\n'
      );
    } finally {
      pendingOperations--;
      if (isClosed && pendingOperations === 0) {
        shutdown();
      }
    }
  });

  rl.on('close', () => {
    isClosed = true;
    if (pendingOperations === 0) {
      shutdown();
    }
  });

  log(
    'atlas-tools MCP ready (intent, RAG context, recommendations, Kanban DAG prefill, outcomes, PostgreSQL source search, and graph diagnostics)'
  );
}
