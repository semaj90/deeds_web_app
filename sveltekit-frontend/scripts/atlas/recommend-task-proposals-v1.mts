#!/usr/bin/env node
/**
 * Two-phase proposal-only batch recommender.
 *
 * Phase 1 is CPU-only: strict UTF-8 task/source parsing, YAML syntax/shape
 * validation, a small deterministic NLP/lexical pass, exact source spans, and
 * proposal percentages. File hashing/parsing is sharded across worker threads.
 * Phase 2 is optional and synthetic-only in this CLI. Production inference must
 * be called by the authenticated ACE owner; a Zod-valid packet is not authority.
 */
import { createHash } from 'node:crypto';
import { cpus } from 'node:os';
import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { dirname, extname, isAbsolute, relative, resolve, sep } from 'node:path';
import { access, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { z } from 'zod';
import { parse as parseYaml } from 'yaml';
import { Ajv, type ValidateFunction } from 'ajv';
import { loadOpenSpecWorkboardV1 } from '../../src/lib/server/atlas/openspec-board/workboard-contract-v1.js';
import { stripWfuComment } from '../../../scripts/atlas/lib/wfu-metadata.mjs';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SCRIPT_DIR, '../../..');
const DEFAULT_SOURCE_ROOT = resolve(REPO_ROOT, 'sveltekit-frontend/src/lib/server/atlas');
const TEXT_EXTENSIONS = new Set(['.ts', '.tsx', '.mts', '.js', '.mjs', '.py', '.go', '.rs', '.cpp', '.h', '.hpp', '.md', '.yaml', '.yml', '.json']);
const SKIP_DIRS = new Set(['node_modules', '.git', '.tmp', 'dist', 'build', 'coverage', '__pycache__']);
const MAX_FILE_BYTES = 1_000_000;
const MAX_SOURCE_FILES = 20_000;

const TaskRowSchema = z.object({
  taskId: z.string().regex(/^[A-Z]{2,12}(?:-[A-Z]{2,12})*-[0-9]{2,8}[A-Z]?$/).nullable(),
  taskIdStatus: z.enum(['DECLARED_UNVERIFIED', 'UNRESOLVED']),
  title: z.string().min(1).max(500),
  taskFile: z.string().min(1),
  taskFileSha256: z.string().regex(/^[a-f0-9]{64}$/),
  line: z.number().int().positive(),
  byteStart: z.number().int().nonnegative(),
  byteEnd: z.number().int().positive(),
  taskText: z.string().min(1),
  blockSha256: z.string().regex(/^sha256:[a-f0-9]{64}$/),
  synthetic: z.boolean(),
}).strict();

const EvidenceSchema = z.object({
  evidenceId: z.string().min(1),
  sourceRef: z.string().min(1),
  sourceSha256: z.string().regex(/^[a-f0-9]{64}$/),
  byteStart: z.number().int().nonnegative(),
  byteEnd: z.number().int().positive(),
  line: z.number().int().positive(),
  excerpt: z.string().min(1).max(1_000),
  localLexicalScore: z.number().finite().nonnegative(),
}).strict();

const ProposalSchema = z.object({
  taskId: z.string().nullable(),
  taskIdStatus: z.enum(['DECLARED_UNVERIFIED', 'WORKBOARD_IDENTITY_VERIFIED_PROPOSAL_ONLY', 'UNRESOLVED']),
  authority: z.literal('PROPOSAL_ONLY'),
  synthetic: z.boolean(),
  degradedSignals: z.array(z.enum(['pg18_bm25', 'eg2', 'graph_snapshot', 'oak_obo', 'kmeans', 'ace_admission'])),
  lexicalMode: z.literal('LOCAL_BM25_RESEARCH_ONLY'),
  proposalRankingMeaning: z.literal('RELATIVE_SHARE_OF_RETURNED_LOCAL_LEXICAL_SCORES'),
  proposals: z.array(z.object({
    rank: z.number().int().positive(),
    rankPercent: z.number().finite().min(0).max(100),
    title: z.string().min(1).max(500),
    evidence: EvidenceSchema,
  }).strict()).max(4),
  clusterId: z.null(),
  clusteringStatus: z.literal('NOT_RUN_NO_QUALIFIED_FEATURE_MATRIX'),
}).strict();

const OkfShapeSchema = z.record(z.string(), z.unknown());
const SyntheticDomainRulesSchema = z.object({
  schema: z.literal('atlas.synthetic-domain-rules.v1'),
  synthetic: z.literal(true),
  domains: z.array(z.object({ id: z.string().min(1), uint8: z.number().int().min(0).max(255) }).strict()).min(1),
}).strict();
const LlmReplySchema = z.object({
  proposals: z.array(z.object({
    evidenceId: z.string().min(1),
    title: z.string().min(1).max(500),
  }).strict()).min(1).max(4),
}).strict().superRefine((value, ctx) => {
  const ids = value.proposals.map((proposal) => proposal.evidenceId);
  if (new Set(ids).size !== ids.length) ctx.addIssue({ code: 'custom', message: 'DUPLICATE_EVIDENCE_IDS' });
});

type TaskRow = z.infer<typeof TaskRowSchema>;
type Evidence = z.infer<typeof EvidenceSchema>;
type CandidateLine = Omit<Evidence, 'localLexicalScore'> & { textForScoring: string };
type Cli = { taskFiles: string[]; sourceRoots: string[]; okfFiles: string[]; okfSchema: string; workboard: string; workers: number; topK: number; out: string; use8090: boolean; syntheticFixture: boolean };

function sha256(bytes: Uint8Array): string { return createHash('sha256').update(bytes).digest('hex'); }
function clampWorkers(n: number): number { return Math.max(1, Math.min(8, n, cpus().length || 1)); }
function inside(root: string, path: string): boolean {
  const rel = relative(resolve(root), resolve(path));
  return rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel));
}
function parseArgs(argv: string[]): Cli {
  const taskFiles: string[] = [], sourceRoots: string[] = [], okfFiles: string[] = [];
  let workers = clampWorkers(4), topK = 4, out = '', okfSchema = '', workboard = resolve(REPO_ROOT, 'docs/reports/openspec-workboard-v1.json'), use8090 = false, syntheticFixture = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--task-md') taskFiles.push(resolve(argv[++i] ?? ''));
    else if (arg === '--source-root') sourceRoots.push(resolve(argv[++i] ?? ''));
    else if (arg === '--okf') okfFiles.push(resolve(argv[++i] ?? ''));
    else if (arg === '--okf-schema') okfSchema = resolve(argv[++i] ?? '');
    else if (arg === '--workboard') workboard = resolve(argv[++i] ?? '');
    else if (arg === '--workers') workers = clampWorkers(Number(argv[++i]));
    else if (arg === '--top-k') topK = Number(argv[++i]);
    else if (arg === '--out') { const value = argv[++i] ?? ''; out = isAbsolute(value) ? resolve(value) : resolve(REPO_ROOT, value); }
    else if (arg === '--use-8090') use8090 = true;
    else if (arg === '--synthetic-fixture') syntheticFixture = true;
    else if (arg === '--help' || arg === '-h') {
      console.log('Usage: npx tsx scripts/atlas/recommend-task-proposals-v1.mts [--task-md PATH ...] [--workboard PATH] [--source-root PATH ...] [--okf PATH ...] [--okf-schema JSON_SCHEMA] [--workers N] [--top-k 1..4] [--out .tmp/atlas/...json] [--synthetic-fixture] [--use-8090]');
      process.exit(0);
    } else throw new Error(`UNKNOWN_ARGUMENT:${arg}`);
  }
  if (!Number.isInteger(workers) || workers < 1) throw new Error('INVALID_WORKER_COUNT');
  if (!Number.isInteger(topK) || topK < 1 || topK > 4) throw new Error('TOP_K_MUST_BE_1_TO_4');
  if (use8090 && !syntheticFixture) throw new Error('REAL_LLM_CALL_REQUIRES_AUTHENTICATED_ACE_CALLER');
  return { taskFiles, sourceRoots: sourceRoots.length ? sourceRoots : [DEFAULT_SOURCE_ROOT], okfFiles, okfSchema, workboard, workers, topK, out, use8090, syntheticFixture };
}

const WORKER_SOURCE = String.raw`
const { parentPort, workerData } = require('node:worker_threads');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const skip = new Set(['node_modules','.git','.tmp','dist','build','coverage','__pycache__']);
const allowed = new Set(['.ts','.tsx','.mts','.js','.mjs','.py','.go','.rs','.cpp','.h','.hpp','.md','.yaml','.yml','.json']);
const walk = (root) => {
  const files=[]; const stack=[root];
  while(stack.length && files.length < workerData.maxFiles) {
    const dir=stack.pop(); let entries; try { entries=fs.readdirSync(dir,{withFileTypes:true}); } catch { continue; }
    for(const e of entries) {
      if(e.isDirectory()) { if(!skip.has(e.name) && !e.name.startsWith('.venv')) stack.push(path.join(dir,e.name)); }
      else if(e.isFile() && allowed.has(path.extname(e.name).toLowerCase()) && !/(?:\.spec|\.test)\.[^.]+$/i.test(e.name)) files.push(path.join(dir,e.name));
      if(files.length >= workerData.maxFiles) break;
    }
  }
  return files;
};
const result=[];
for(const file of workerData.files) {
  let b; try { b=fs.readFileSync(file); } catch { continue; }
  if(b.length===0 || b.length>workerData.maxBytes) continue;
  let text; try { text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(b); } catch { continue; }
  const digest=crypto.createHash('sha256').update(b).digest('hex');
  let offset=0, line=0;
  for(const raw of text.split(/(?<=\n)/)) {
    line++; const rawBytes=Buffer.from(raw,'utf8'); const visible=raw.replace(/\r?\n$/,'').trim();
    if(visible.length>0 && visible.length<=1000) {
      const rel=path.relative(workerData.repoRoot,file).split(path.sep).join('/');
      const evidenceId='ev:'+digest+':'+line;
      result.push({evidenceId,sourceRef:rel+':'+line,sourceSha256:digest,byteStart:offset,byteEnd:offset+rawBytes.length,line,excerpt:visible.slice(0,1000),textForScoring:visible});
    }
    offset+=rawBytes.length;
  }
}
parentPort.postMessage(result);
`;

async function runWorker<T>(source: string, data: unknown): Promise<T> {
  return new Promise((resolvePromise, reject) => {
    const worker = new Worker(source, { eval: true, workerData: data });
    worker.once('message', (message) => resolvePromise(message as T));
    worker.once('error', reject);
    worker.once('exit', (code) => { if (code !== 0) reject(new Error(`WORKER_EXIT_${code}`)); });
  });
}

async function enumerateSourceFiles(roots: string[]): Promise<string[]> {
  const files: string[] = [];
  for (const root of roots) {
    const resolved = resolve(root);
    if (!inside(REPO_ROOT, resolved)) throw new Error(`SOURCE_ROOT_OUTSIDE_REPOSITORY:${root}`);
    const stack = [resolved];
    while (stack.length && files.length < MAX_SOURCE_FILES) {
      const dir = stack.pop()!;
      let entries;
      try { entries = await readdir(dir, { withFileTypes: true }); } catch { continue; }
      for (const entry of entries) {
        if (entry.isDirectory()) {
          if (!SKIP_DIRS.has(entry.name) && !entry.name.startsWith('.venv')) stack.push(resolve(dir, entry.name));
        } else if (entry.isFile() && TEXT_EXTENSIONS.has(extname(entry.name).toLowerCase()) && !/(?:\.spec|\.test)\.[^.]+$/i.test(entry.name)) {
          files.push(resolve(dir, entry.name));
        }
        if (files.length >= MAX_SOURCE_FILES) break;
      }
    }
  }
  return [...new Set(files)].sort();
}

// Task files are usually small, but hashing and UTF-8 span discovery are CPU work.
// Parse them in the same bounded worker pool used by source scanning so large
// workboards do not serialize all task-file work on the coordinator thread.
const TASK_WORKER_SOURCE = String.raw`
const { parentPort, workerData } = require('node:worker_threads');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const results = [];
for (const file of workerData.files) {
  try {
    const bytes = fs.readFileSync(file);
    const decoded = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    const digest = crypto.createHash('sha256').update(bytes).digest('hex');
    const rel = path.relative(workerData.repoRoot, file).split(path.sep).join('/');
    let offset = 0;
    const rows = [];
    const rawLines = decoded.split(/(?<=\n)/);
    const logicalLines = decoded.split(/\r?\n/);
    for (const [index, rawLine] of rawLines.entries()) {
      const visible = rawLine.replace(/\r?\n$/, '');
      const match = /^\s*-\s*\[ \]\s+(.+?)\s*$/.exec(visible);
      if (match) {
        const body = match[1].trim();
        const normalizedBody = body.replace(/\*\*/g, '').replace(/^\x60/, '').trim();
        const declared = /^(?:task_id\s*[:=]\s*)?([A-Z]{2,12}(?:-[A-Z]{2,12})*-[0-9]{2,8}[A-Z]?)(?:\s*[:—-]\s*|\s+)(.+)$/i.exec(normalizedBody);
        const taskId = declared ? declared[1].toUpperCase() : null;
        const title = declared?.[2]?.trim() || body.replace(/\*\*/g, '').trim();
        const indent = (logicalLines[index] ?? '').length - (logicalLines[index] ?? '').trimStart().length;
        const block = [logicalLines[index] ?? ''];
        for (let j = index + 1; j < logicalLines.length && block.length < 60; j++) {
          const next = logicalLines[j] ?? '';
          if (next.trim() === '') { block.push(next); continue; }
          if (next.length - next.trimStart().length <= indent) break;
          block.push(next);
        }
        while (block.length && block[block.length - 1].trim() === '') block.pop();
        const blockSha256 = 'sha256:' + crypto.createHash('sha256').update(block.map((line) => line.replace(/\s+$/, '')).join('\n'), 'utf8').digest('hex');
        rows.push({ taskId, taskIdStatus: taskId ? 'DECLARED_UNVERIFIED' : 'UNRESOLVED', title: title.slice(0, 500), taskFile: rel, taskFileSha256: digest, line: index + 1, byteStart: offset, byteEnd: offset + Buffer.byteLength(rawLine, 'utf8'), taskText: body, blockSha256, synthetic: false });
      }
      offset += Buffer.byteLength(rawLine, 'utf8');
    }
    results.push({ file, rows, error: null });
  } catch (error) {
    results.push({ file, rows: [], error: error instanceof Error ? error.message : String(error) });
  }
}
parentPort.postMessage(results);
`;

async function parseTaskFilesParallel(files: string[], workers: number): Promise<{ rows: TaskRow[]; failures: Array<{ file: string; error: string }> }> {
  if (!files.length) return { rows: [], failures: [] };
  const shardSize = Math.ceil(files.length / Math.min(workers, files.length));
  const shards = Array.from({ length: Math.ceil(files.length / shardSize) }, (_, i) => files.slice(i * shardSize, (i + 1) * shardSize));
  const batches = await Promise.all(shards.map((shard) => runWorker<Array<{ file: string; rows: unknown[]; error: string | null }>>(TASK_WORKER_SOURCE, {
    files: shard,
    repoRoot: REPO_ROOT,
  })));
  const rows: TaskRow[] = [];
  const failures: Array<{ file: string; error: string }> = [];
  for (const result of batches.flat()) {
    if (result.error) {
      failures.push({ file: result.file, error: result.error });
      continue;
    }
    for (const row of result.rows) rows.push(TaskRowSchema.parse(row));
  }
  return { rows, failures };
}

function crosswalkTasksToWorkboard(tasks: TaskRow[], loaded: Awaited<ReturnType<typeof loadOpenSpecWorkboardV1>>) {
  const workboard = loaded.workboard as typeof loaded.workboard & { sourceFileHashes?: Record<string, string> };
  const bySourceLine = new Map<string, typeof workboard.taskInventory>();
  for (const row of workboard.taskInventory) {
    const key = `${row.source}:${row.line}`;
    const matches = bySourceLine.get(key) ?? [];
    matches.push(row);
    bySourceLine.set(key, matches);
  }
  const rows = tasks.map((task) => {
    const key = `${task.taskFile}:${task.line}`;
    const matches = bySourceLine.get(key) ?? [];
    if (matches.length !== 1) return { taskFile: task.taskFile, line: task.line, taskFileSha256: `sha256:${task.taskFileSha256}`, status: matches.length ? 'AMBIGUOUS_WORKBOARD_SOURCE_LINE' : 'NO_WORKBOARD_SOURCE_LINE', workboardTaskKey: null, stableKey: null, logicalTaskKey: null };
    const matched = matches[0]!;
    const expectedFileHash = workboard.sourceFileHashes?.[task.taskFile];
    const fileHashMatches = typeof expectedFileHash === 'string' && expectedFileHash.replace(/^sha256:/, '') === task.taskFileSha256;
    const textMatches = stripWfuComment(task.taskText).trim() === matched.text;
    const blockMatches = matched.blockHash === task.blockSha256;
    const rowBound = textMatches && blockMatches && matched.state === 'OPEN';
    const current = fileHashMatches && rowBound;
    return {
      taskFile: task.taskFile,
      line: task.line,
      taskFileSha256: `sha256:${task.taskFileSha256}`,
      status: current ? 'VERIFIED_CURRENT_WORKBOARD_ROW' : rowBound ? 'ROW_BLOCK_VERIFIED_SOURCE_FILE_CHANGED' : 'WORKBOARD_ROW_MISMATCH_REVIEW',
      workboardTaskKey: rowBound ? matched.taskKey : null,
      stableKey: rowBound ? matched.stableKey : null,
      logicalTaskKey: rowBound ? matched.logicalTaskKey : null,
      taskRevision: rowBound ? matched.taskIdentity.taskRevision : null,
      planningMetadata: rowBound ? {
        priority: matched.priority,
        lane: matched.lane ?? null,
        executionState: matched.executionState,
        gateState: matched.gateState ?? null,
        mutationClass: matched.mutationClass ?? null,
        schedulerPermission: matched.schedulerPermission ?? 'NOT_SELECTED',
        dependsOn: matched.dependsOn ?? [],
        readSet: (matched as typeof matched & { readSet?: string[] | null }).readSet ?? null,
        writeSet: (matched as typeof matched & { writeSet?: string[] | null }).writeSet ?? null,
      } : null,
      workboardChecksum: loaded.revision.workboardChecksum,
      workboardGeneratedAt: loaded.revision.generatedAt,
    };
  });
  return {
    schema: 'atlas.openspec-task-workboard-crosswalk.v1',
    authority: 'IDENTITY_CROSSWALK_ONLY',
    currentRows: rows.filter((row) => row.status === 'VERIFIED_CURRENT_WORKBOARD_ROW').length,
    reviewRows: rows.length - rows.filter((row) => row.status === 'VERIFIED_CURRENT_WORKBOARD_ROW').length,
    rows,
    workboardChecksum: loaded.revision.workboardChecksum,
    workboardGeneratedAt: loaded.revision.generatedAt,
  };
}

async function listTaskFiles(files: string[]): Promise<string[]> {
  if (files.length) return [...new Set(files.map((file) => resolve(file)))].sort();
  const changes = resolve(REPO_ROOT, 'openspec/changes');
  const entries = await readdir(changes, { withFileTypes: true });
  const candidates = entries.filter((e) => e.isDirectory()).map((e) => resolve(changes, e.name, 'tasks.md'));
  const present = await Promise.all(candidates.map(async (path) => { try { await access(path); return path; } catch { return null; } }));
  return present.filter((path): path is string => path !== null).sort();
}

async function validateOkf(files: string[], schemaPath: string): Promise<Array<{ path: string; sha256: string; status: string; keys: string[] }>> {
  let validate: ValidateFunction | null = null;
  if (schemaPath) {
    if (!inside(REPO_ROOT, schemaPath)) throw new Error(`OKF_SCHEMA_OUTSIDE_REPOSITORY:${schemaPath}`);
    const schemaBytes = await readFile(schemaPath);
    const schema = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(schemaBytes));
    validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
  }
  const result = [];
  for (const file of files) {
    if (!inside(REPO_ROOT, file)) throw new Error(`OKF_OUTSIDE_REPOSITORY:${file}`);
    const bytes = await readFile(file);
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    const parsed: unknown = file.toLowerCase().endsWith('.json') ? JSON.parse(text) : parseYaml(text);
    const object = OkfShapeSchema.parse(parsed);
    if (validate && !validate(object)) throw new Error(`OKF_SCHEMA_VALIDATION_FAILED:${file}:${JSON.stringify(validate.errors ?? [])}`);
    result.push({ path: relative(REPO_ROOT, file).split(sep).join('/'), sha256: sha256(bytes), status: validate ? 'YAML_JSON_AND_SUPPLIED_JSON_SCHEMA_VALIDATED' : 'SYNTAX_AND_TOP_LEVEL_OBJECT_VALIDATED_ONLY', keys: Object.keys(object).sort() });
  }
  return result;
}

function tokens(text: string): string[] {
  return (text.toLocaleLowerCase('en-US').normalize('NFKC').match(/[\p{L}\p{N}_]{2,}/gu) ?? []).filter((t) => t.length <= 64);
}
type Bm25Corpus = { documentCount: number; averageLength: number; documentLengths: Uint32Array; postings: Map<string, Array<{ index: number; termFrequency: number }>> };
function buildBm25Corpus(docs: string[]): Bm25Corpus {
  const postings = new Map<string, Array<{ index: number; termFrequency: number }>>();
  const documentLengths = new Uint32Array(docs.length);
  let totalLength = 0;
  for (const [index, doc] of docs.entries()) {
    const frequencies = new Map<string, number>();
    for (const term of tokens(doc)) frequencies.set(term, (frequencies.get(term) ?? 0) + 1);
    let length = 0;
    for (const [term, termFrequency] of frequencies) {
      length += termFrequency;
      const posting = postings.get(term) ?? [];
      posting.push({ index, termFrequency });
      postings.set(term, posting);
    }
    documentLengths[index] = length;
    totalLength += length;
  }
  return { documentCount: docs.length, averageLength: docs.length ? totalLength / docs.length : 0, documentLengths, postings };
}
function bm25(query: string, corpus: Bm25Corpus): number[] {
  const queryTerms = tokens(query);
  const scores = new Float64Array(corpus.documentCount);
  if (!queryTerms.length || !corpus.documentCount) return Array.from(scores);
  for (const term of queryTerms) {
    const posting = corpus.postings.get(term);
    if (!posting?.length) continue;
    const idf = Math.log(1 + (corpus.documentCount - posting.length + 0.5) / (posting.length + 0.5));
    for (const { index, termFrequency } of posting) {
      const length = corpus.documentLengths[index] ?? 0;
      scores[index] += idf * ((termFrequency * 2.5) / (termFrequency + 1.5 * (0.25 + 0.75 * length / Math.max(1, corpus.averageLength))));
    }
  }
  let max = 0;
  for (const score of scores) if (score > max) max = score;
  return Array.from(scores, (score) => max > 0 ? score / max : 0);
}

function deterministicProposals(task: TaskRow, candidates: CandidateLine[], corpus: Bm25Corpus, topK: number, identity: ReturnType<typeof crosswalkTasksToWorkboard>['rows'][number] | null): z.infer<typeof ProposalSchema> {
  const identityBound = identity?.status === 'VERIFIED_CURRENT_WORKBOARD_ROW' || identity?.status === 'ROW_BLOCK_VERIFIED_SOURCE_FILE_CHANGED';
  const proposalTaskId = task.taskId ?? (identityBound ? identity?.logicalTaskKey ?? identity?.stableKey ?? null : null);
  const proposalTaskIdStatus = task.taskId ? 'DECLARED_UNVERIFIED' : proposalTaskId ? 'WORKBOARD_IDENTITY_VERIFIED_PROPOSAL_ONLY' : 'UNRESOLVED';
  const scores = proposalTaskId ? bm25(task.taskText, corpus) : [];
  const ranked = candidates.map((candidate, index) => ({ candidate, score: scores[index] }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || a.candidate.sourceRef.localeCompare(b.candidate.sourceRef, 'en'))
    .slice(0, topK);
  const denominator = ranked.reduce((sum, item) => sum + item.score, 0);
  const proposals = ranked.map((item, index) => ({
    rank: index + 1,
    rankPercent: denominator > 0 ? Number((item.score / denominator * 100).toFixed(1)) : 0,
    title: item.candidate.excerpt,
    evidence: EvidenceSchema.parse({ evidenceId: item.candidate.evidenceId, sourceRef: item.candidate.sourceRef, sourceSha256: item.candidate.sourceSha256, byteStart: item.candidate.byteStart, byteEnd: item.candidate.byteEnd, line: item.candidate.line, excerpt: item.candidate.excerpt, localLexicalScore: Number(item.score.toFixed(8)) }),
  }));
  return ProposalSchema.parse({
    taskId: proposalTaskId, taskIdStatus: proposalTaskIdStatus, authority: 'PROPOSAL_ONLY', synthetic: task.synthetic,
    degradedSignals: ['pg18_bm25', 'eg2', 'graph_snapshot', 'oak_obo', 'kmeans', 'ace_admission'],
    lexicalMode: 'LOCAL_BM25_RESEARCH_ONLY',
    proposalRankingMeaning: 'RELATIVE_SHARE_OF_RETURNED_LOCAL_LEXICAL_SCORES',
    proposals, clusterId: null, clusteringStatus: 'NOT_RUN_NO_QUALIFIED_FEATURE_MATRIX',
  });
}

function syntheticInput(): { tasks: TaskRow[]; candidates: CandidateLine[]; okf: Array<{ path: string; sha256: string; status: string; keys: string[] }> } {
  const taskLines = [
    '- [ ] SYNTH-001: Add revision-bound candidate ordinal validation for retrieval packets',
    '- [ ] SYNTH-002: Add deterministic task grouping for bounded retrieval batches',
    '- [ ] SYNTH-003: Add YAML taxonomy validation for proposal-only domain hints',
    '- [ ] SYNTH-004: Add exact evidence span checksum verification to context assembly',
  ].join('\n') + '\n';
  const taskBytes = Buffer.from(taskLines, 'utf8'), taskHash = sha256(taskBytes);
  let offset = 0;
  const tasks: TaskRow[] = taskLines.split(/(?<=\n)/).map((line, index) => {
    const body = line.replace(/\r?\n$/, '').replace(/^\s*-\s*\[ \]\s+/, '');
    const id = /^([A-Z]{2,12}(?:-[A-Z]{2,12})*-[0-9]{2,8}[A-Z]?)/.exec(body)?.[1] ?? null;
    const title = body.replace(/^[A-Z]{2,12}(?:-[A-Z]{2,12})*-[0-9]{2,8}[A-Z]?:\s*/, '');
    const row = TaskRowSchema.parse({ taskId: id, taskIdStatus: id ? 'DECLARED_UNVERIFIED' : 'UNRESOLVED', title, taskFile: 'fixture://openspec/tasks.md', taskFileSha256: taskHash, line: index + 1, byteStart: offset, byteEnd: offset + Buffer.byteLength(line), taskText: body, blockSha256: `sha256:${sha256(Buffer.from(line.replace(/\r?\n$/, ''), 'utf8'))}`, synthetic: true });
    offset += Buffer.byteLength(line);
    return row;
  });
  const snippets = [
    ['ordinal-map.ts', 'Validate candidate ordinal maps against workspace revision, representation revision, source revision, and vector checksum.'],
    ['batch-grouper.ts', 'Group retrieval tasks by module and dependency boundaries while preserving original relevance rank.'],
    ['taxonomy.okf.yaml', 'Validate YAML taxonomy identifiers and keep uint8 domain values lossless in proposal records.'],
    ['context-span.ts', 'Verify exact evidence byte ranges, source digest, UTF-8 boundaries, and context packet checksum.'],
    ['gpu-lease.ts', 'Require an active process-bound GPU lease before CUDA or cuTile execution.'],
  ];
  const candidates = snippets.map(([name, content], index) => {
    const bytes = Buffer.from(content + '\n', 'utf8'), digest = sha256(bytes);
    return { evidenceId: `ev:${digest}:${index + 1}`, sourceRef: `fixture://src/${name}:1`, sourceSha256: digest, byteStart: 0, byteEnd: bytes.length, line: 1, excerpt: content, textForScoring: content };
  });
  const okfObject = { schema: 'atlas.synthetic-domain-rules.v1', synthetic: true, domains: [{ id: 'retrieval', uint8: 16 }, { id: 'graph', uint8: 14 }] };
  const yamlText = `schema: ${okfObject.schema}\nsynthetic: true\ndomains:\n  - id: retrieval\n    uint8: 16\n  - id: graph\n    uint8: 14\n`;
  const parsed = SyntheticDomainRulesSchema.parse(parseYaml(yamlText));
  const okf = [{ path: 'fixture://.okf/domain-rules.yaml', sha256: sha256(Buffer.from(yamlText)), status: `SYNTHETIC_YAML_VALIDATED:${String(parsed.schema)}`, keys: Object.keys(parsed).sort() }];
  return { tasks, candidates, okf };
}

async function call8090Synthetic(packet: unknown): Promise<z.infer<typeof LlmReplySchema>> {
  const baseUrl = process.env.ATLAS_LLAMA_SERVER_URL ?? 'http://127.0.0.1:8090';
  const fetchJson = async (url: string, init?: RequestInit) => {
    const response = await fetch(url, { ...init, signal: AbortSignal.timeout(5_000) });
    if (!response.ok) throw new Error(`LLAMA_HTTP_${response.status}:${url}`);
    return response.json() as Promise<any>;
  };
  const slots = await fetchJson(`${baseUrl}/slots`);
  if (!Array.isArray(slots) || slots.length === 0 || !slots.every((slot: any) => slot?.busy === false || slot?.is_processing === false)) {
    throw new Error('LLAMA_SLOT_IDLE_STATE_NOT_PROVEN');
  }
  const modelList = await fetchJson(`${baseUrl}/v1/models`);
  const model = modelList?.data?.[0]?.id;
  if (typeof model !== 'string' || !model) throw new Error('LLAMA_MODEL_ID_UNRESOLVED');
  const prompt = JSON.stringify(packet);
  const tokenized = await fetchJson(`${baseUrl}/tokenize`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ content: prompt, add_special: false }) });
  if (!Array.isArray(tokenized?.tokens) || tokenized.tokens.length > 8192) throw new Error('LLAMA_TOKENIZER_RESPONSE_INVALID_OR_OVER_BUDGET');
  const response = await fetchJson(`${baseUrl}/v1/chat/completions`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model, temperature: 0, max_tokens: 1200, response_format: { type: 'json_object' }, messages: [
      { role: 'system', content: 'Return JSON only: {"proposals":[{"evidenceId":"...","title":"..."}]}. Select 1-4 supplied evidence IDs and paraphrase their actionable content. Do not invent IDs, citations, percentages, task identity, authority, or completion.' },
      { role: 'user', content: prompt },
    ] }),
  });
  const content = response?.choices?.[0]?.message?.content;
  if (typeof content !== 'string') throw new Error('LLAMA_RESPONSE_CONTENT_MISSING');
  return LlmReplySchema.parse(JSON.parse(content));
}

async function main(): Promise<number> {
  const cli = parseArgs(process.argv.slice(2));
  let tasks: TaskRow[], candidates: CandidateLine[], okf: Array<{ path: string; sha256: string; status: string; keys: string[] }>;
  let taskIdentityCrosswalk: ReturnType<typeof crosswalkTasksToWorkboard> | null = null;
  if (cli.syntheticFixture) {
    const fixture = syntheticInput(); tasks = fixture.tasks; candidates = fixture.candidates; okf = fixture.okf;
  } else {
    const taskFiles = await listTaskFiles(cli.taskFiles);
    for (const file of taskFiles) if (!inside(REPO_ROOT, file)) throw new Error(`TASK_FILE_OUTSIDE_REPOSITORY:${file}`);
    const parsedTasks = await parseTaskFilesParallel(taskFiles, cli.workers);
    tasks = parsedTasks.rows;
    if (parsedTasks.failures.length) throw new Error(`TASK_FILE_READ_OR_UTF8_FAILURE:${JSON.stringify(parsedTasks.failures.slice(0, 20))}`);
    taskIdentityCrosswalk = crosswalkTasksToWorkboard(tasks, await loadOpenSpecWorkboardV1(cli.workboard));
    okf = await validateOkf(cli.okfFiles, cli.okfSchema);
    const files = await enumerateSourceFiles(cli.sourceRoots);
    const shardSize = Math.ceil(files.length / cli.workers);
    const shards = Array.from({ length: Math.min(cli.workers, Math.max(1, files.length)) }, (_, i) => files.slice(i * shardSize, (i + 1) * shardSize));
    const scanned = await Promise.all(shards.map((shard) => runWorker<CandidateLine[]>(WORKER_SOURCE, { files: shard, repoRoot: REPO_ROOT, maxBytes: MAX_FILE_BYTES, maxFiles: MAX_SOURCE_FILES })));
    candidates = scanned.flat();
  }

  const duplicateIds = new Set<string>();
  const firstSeen = new Set<string>();
  tasks = tasks.map((task) => {
    if (task.taskId && firstSeen.has(task.taskId)) duplicateIds.add(task.taskId);
    if (task.taskId) firstSeen.add(task.taskId);
    return task;
  }).map((task) => duplicateIds.has(task.taskId ?? '') ? { ...task, taskId: null, taskIdStatus: 'UNRESOLVED' as const } : task);

  const identityBySourceLine = new Map(taskIdentityCrosswalk?.rows.map((row) => [`${row.taskFile}:${row.line}`, row]) ?? []);
  const lexicalCorpus = buildBm25Corpus(candidates.map((candidate) => candidate.textForScoring));
  const taskOutputs = tasks.map((task) => {
    const workboardIdentity = identityBySourceLine.get(`${task.taskFile}:${task.line}`) ?? null;
    return { task, workboardIdentity, result: deterministicProposals(task, candidates, lexicalCorpus, cli.topK, workboardIdentity) };
  });
  if (cli.use8090) {
    for (const item of taskOutputs) {
      // Synthetic-only packet: real retrieval/context must be assembled and admitted by ACE.
      const syntheticPacket = { schema: 'atlas.synthetic-proposal-context.v1', synthetic: true, task: item.task, proposalCandidates: item.result.proposals.map((p) => ({ evidenceId: p.evidence.evidenceId, sourceRef: p.evidence.sourceRef, excerpt: p.evidence.excerpt })), authority: 'PROPOSAL_ONLY' };
      const llm = await call8090Synthetic(syntheticPacket);
      const allowed = new Map(item.result.proposals.map((p) => [p.evidence.evidenceId, p]));
      const titles = new Map<string, string>();
      for (const proposal of llm.proposals) {
        if (!allowed.has(proposal.evidenceId)) throw new Error(`LLAMA_CITED_UNKNOWN_EVIDENCE:${proposal.evidenceId}`);
        titles.set(proposal.evidenceId, proposal.title);
      }
      // Keep deterministic lexical rank and percentages; the model may only rephrase cited titles.
      item.result.proposals = item.result.proposals.map((proposal) => ({
        ...proposal,
        title: titles.get(proposal.evidence.evidenceId) ?? proposal.title,
      }));
      ProposalSchema.parse(item.result);
    }
  }

  const unresolved = taskOutputs.filter(({ result }) => !result.taskId);
  const declaredIdMissingCount = tasks.filter((task) => !task.taskId).length;
  const artifact = {
    schema: 'atlas.task-proposal-batch.v1', createdAt: new Date().toISOString(),
    authority: 'PROPOSAL_ONLY', canonicalAuthority: false, dispatchAuthorized: false,
    synthetic: cli.syntheticFixture, phase1: { cpuOnly: true, workers: cli.workers, sourceFilesScanned: cli.syntheticFixture ? 0 : undefined, candidateLines: candidates.length, lexicalMode: 'LOCAL_BM25_RESEARCH_ONLY', pg18FtsUsed: false, eg2Used: false, graphSnapshotUsed: false, oakDefinitionLookupUsed: false, kmeansUsed: false, clusteringStatus: 'NOT_RUN_NO_QUALIFIED_FEATURE_MATRIX', workboardCrosswalk: taskIdentityCrosswalk ? { status: 'READ_ONLY_EXACT_SOURCE_LINE_AND_HASH_CHECK', verifiedRows: taskIdentityCrosswalk.currentRows, reviewRows: taskIdentityCrosswalk.reviewRows, workboardChecksum: taskIdentityCrosswalk.workboardChecksum, workboardGeneratedAt: taskIdentityCrosswalk.workboardGeneratedAt } : { status: 'NOT_RUN_SYNTHETIC_FIXTURE' } },
    phase2: { requested: cli.use8090, status: cli.use8090 ? 'SYNTHETIC_ONLY_COMPLETED_IF_ENDPOINT_AVAILABLE' : 'NOT_RUN', realTaskInference: false, note: 'Real inference must be invoked by the authenticated ACE owner with an admitted ContextManifestV2.' },
    okfValidation: okf, taskCount: tasks.length, unresolvedTaskCount: unresolved.length, declaredIdMissingCount,
    reviewQueue: unresolved.map(({ task }) => ({ reason: 'TASK_ID_MISSING_AMBIGUOUS_OR_DUPLICATE', taskFile: task.taskFile, line: task.line, taskFileSha256: task.taskFileSha256, byteStart: task.byteStart, byteEnd: task.byteEnd, text: task.taskText })),
    taskIdentityCrosswalk,
    results: taskOutputs.map(({ task, workboardIdentity, result }) => ({ task, workboardIdentity, ...result })),
    sideEffects: { postgresWrites: 0, qdrantWrites: 0, graphWrites: 0, cacheWrites: 0, gpuKernels: 0, taskDispatches: 0, sourceMutations: 0 },
  };
  const output = JSON.stringify(artifact, null, 2) + '\n';
  if (cli.out) {
    const scratch = resolve(REPO_ROOT, '.tmp/atlas');
    if (!inside(scratch, cli.out)) throw new Error('OUTPUT_MUST_BE_UNDER_REPO_TMP_ATLAS');
    await mkdir(dirname(cli.out), { recursive: true });
    try { await writeFile(cli.out, output, { encoding: 'utf8', flag: 'wx' }); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new Error(`OUTPUT_EXISTS_REFUSING_OVERWRITE:${cli.out}`); throw error; }
  }
  for (const { task, workboardIdentity: identity, result } of taskOutputs) {
    const planning = identity?.planningMetadata;
    console.log(`[TASK: ${result.taskId ?? 'UNRESOLVED'}] ${task.title} | ${result.taskIdStatus} | ${identity?.status ?? 'SYNTHETIC_NO_WORKBOARD_CROSSWALK'} | priority=${planning?.priority ?? 'n/a'} gate=${planning?.gateState ?? 'n/a'} scheduler=${planning?.schedulerPermission ?? 'n/a'} | PROPOSAL_ONLY${task.synthetic ? ' | SYNTHETIC' : ''}`);
    console.log(`Signals: local lexical only; PG18 FTS=unavailable EG2=unavailable Graph=unavailable OBO=not queried KMeans=not run`);
    if (!result.proposals.length) console.log('  No positive lexical matches; route to review.');
    for (const proposal of result.proposals) console.log(`  ${proposal.rank}. [${proposal.rankPercent.toFixed(1)}% relative] ${proposal.title}\n     ${proposal.evidence.sourceRef} bytes ${proposal.evidence.byteStart}-${proposal.evidence.byteEnd} sha256:${proposal.evidence.sourceSha256}`);
  }
  console.log(`BATCH_RECEIPT tasks=${tasks.length} unresolved=${unresolved.length} declaredIdMissing=${declaredIdMissingCount} candidates=${candidates.length} proposalOnly=true output=${cli.out || 'stdout'}`);
  return unresolved.length === tasks.length && tasks.length > 0 ? 2 : 0;
}

main().then((code) => { process.exitCode = code; }).catch((error) => { console.error(`BLOCKED:${error instanceof Error ? error.message : String(error)}`); process.exitCode = 1; });
