#!/usr/bin/env node
/**
 * One cheat sheet per open task in an OpenSpec tasks.md: summary, keywords, dependencies, similar tasks and
 * signature outlines of the TS/JS files the task names (Python and Svelte files are not outlined).
 * Reads PostgreSQL in a READ ONLY transaction; writes only .tmp/atlas/task-cheat-sheets/. Proposals, not authority.
 *
 *   node scripts/atlas/build-task-cheat-sheet-v1.mjs openspec/changes/<change>/tasks.md
 *
 * Summaries are matched by a hash of the current task block, so an edited task gets none rather than a stale one.
 * Kanban edges are matched by source line, which drifts when the file is edited. Similar tasks share keywords;
 * that is not a dependency.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { blockHash, taskBlock } from './lib/wfu-metadata.mjs';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const appRequire = createRequire(path.join(ROOT, 'sveltekit-frontend', 'package.json'));
const { z } = appRequire('zod');
const ts = appRequire('typescript');
// A task ID has a hyphen and a digit; encoding and hash names that look like one are excluded.
const ID = /\b(?!(?:SHA|UTF|AES|ISO|RFC|CUDA|FP|INT)-)(?=[A-Z0-9-]*\d)[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+(?![\w-])/;
const STOP = new Set('the and for with that this from not only are was its into per task tasks must should before after done run read add use new one'.split(' '));

export const cheatSheet = z.object({
  id: z.string().nullable(),
  line: z.number().int().positive(),
  taskHash: z.string().regex(/^sha256:[0-9a-f]{64}$/),
  title: z.string().min(1),
  summary: z.string().nullable(),
  keywords: z.array(z.string()),
  keywordSource: z.enum(['stored-summary', 'task-text']),
  files: z.array(z.string()),
  dependsOn: z.array(z.object({ id: z.string(), open: z.boolean().nullable() })),
  kanbanParents: z.array(z.string()),
  similar: z.array(z.object({ line: z.number(), id: z.string().nullable(), shared: z.array(z.string()), score: z.number().min(0).max(1) })),
}).strict();

/** Checkbox tasks in file order, with the IDs each one says it depends on. */
export function parseTasks(markdown) {
  const lines = markdown.split(/\r?\n/);
  return lines.flatMap((text, index) => {
    const box = text.match(/^\s*[-*] \[([ xX])\]\s+(.*)$/);
    if (!box) return [];
    const block = taskBlock(lines, index);
    const id = box[2].slice(0, 60).match(ID)?.[0] ?? null;
    const clauses = [...block.join(' ').matchAll(/\b(?:depends?(?: on)?|blocked (?:on|by)|requires)\b:?([^.;)]*)/gi)];
    // "LOG07-C ... Depends on B" means LOG07-B: a lone capital is a sibling of a letter-suffixed ID.
    const prefix = id?.match(/^(.+-)[A-Z]$/)?.[1];
    const siblings = (clause) => (prefix ? (clause.match(/(?<![\w-])[A-Z](?![\w-])/g) ?? []).map((letter) => `${prefix}${letter}`) : []);
    const dependsOn = [...new Set(clauses.flatMap((c) => [...(c[1].match(new RegExp(ID.source, 'g')) ?? []), ...siblings(c[1])]))].filter((d) => d !== id);
    return [{ line: index + 1, open: box[1] === ' ', id, title: box[2].replaceAll('*', '').slice(0, 160), taskHash: blockHash(block), text: block.join(' '), dependsOn }];
  });
}

export const words = (text) => [...new Set(text.toLowerCase().match(/[a-z][a-z0-9_]{2,}/g) ?? [])].filter((w) => !STOP.has(w));

/** Jaccard overlap of keyword words, best first. */
export function similarTasks(card, others, limit = 3) {
  const own = new Set(words(card.keywords.join(' ')));
  return others.filter((o) => o.line !== card.line).map((o) => {
    const theirs = words(o.keywords.join(' '));
    const shared = theirs.filter((w) => own.has(w));
    return { line: o.line, id: o.id, shared: shared.slice(0, 6), score: shared.length ? Number((shared.length / (own.size + theirs.length - shared.length)).toFixed(3)) : 0 };
  }).filter((s) => s.shared.length >= 2).sort((a, b) => b.score - a.score).slice(0, limit);
}

/** Backticked TS/JS paths in the task text that match exactly one repository file by path suffix. */
export function namedFiles(text, tracked, limit = 3) {
  const names = [...text.matchAll(/`([\w./()[\]+@-]+\.(?:ts|mts|mjs|js))(?::\d+(?:-\d+)?)?`/g)].map((m) => m[1].replace(/^\.\//, ''));
  return [...new Set(names.flatMap((name) => {
    const hits = tracked.filter((f) => f === name || f.endsWith(`/${name}`));
    return hits.length === 1 ? hits : [];
  }))].slice(0, limit);
}

/** One line per top-level declaration and class member: its head without the body, then its line range. */
export function outline(source, fileName, limit = 60) {
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true);
  const line = (position) => sf.getLineAndCharacterOfPosition(position).line + 1;
  const entry = (node, body) => {
    const head = source.slice(node.getStart(sf), body ? body.getStart(sf) : node.end).split('\n').map((l) => l.trim()).join(' ').trim();
    return `${head.length > 160 ? `${head.slice(0, 160)}…` : head} // ${line(node.getStart(sf))}-${line(node.end)}`;
  };
  const rows = sf.statements.flatMap((node) => {
    if (ts.isImportDeclaration(node)) return [];
    if (ts.isFunctionDeclaration(node)) return [entry(node, node.body)];
    if (ts.isClassDeclaration(node)) return [entry(node, null).replace(/\s*\{.*\/\/ /, ' // '), ...node.members.map((m) => `  ${entry(m, m.body)}`)];
    if (ts.isVariableStatement(node) || ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) || ts.isEnumDeclaration(node)) return [entry(node, null)];
    return [];
  });
  return rows.length > limit ? [...rows.slice(0, limit), `… ${rows.length - limit} more declarations`] : rows;
}

export function buildSheets(tasks, summaries, parents, tracked = []) {
  const stateOf = new Map(tasks.filter((t) => t.id).map((t) => [t.id, t.open]));
  const cards = tasks.filter((t) => t.open).map((t) => {
    const stored = summaries.get(t.taskHash);
    return {
      id: t.id, line: t.line, taskHash: t.taskHash, title: t.title,
      summary: stored?.summary_text ?? null,
      keywords: stored?.keywords?.length ? stored.keywords : words(t.text).slice(0, 12),
      keywordSource: stored?.keywords?.length ? 'stored-summary' : 'task-text',
      dependsOn: t.dependsOn.map((id) => ({ id, open: stateOf.get(id) ?? null })),
      kanbanParents: parents.get(t.line) ?? [],
      files: namedFiles(t.text, tracked),
    };
  });
  return cards.map((card) => cheatSheet.parse({ ...card, similar: similarTasks(card, cards) }));
}

const markdown = (changeId, sheets, outlines) => [`# ${changeId}: ${sheets.length} open tasks`, '', ...sheets.flatMap((s) => [
  `## ${s.id ?? 'no id'} (line ${s.line})`,
  s.title,
  ...(s.summary ? [`- Summary: ${s.summary.replace(/\s+/g, ' ')}`] : ['- Summary: none for the current text']),
  `- Keywords (${s.keywordSource}): ${s.keywords.join(', ')}`,
  `- Depends on: ${s.dependsOn.map((d) => `${d.id} (${d.open === null ? 'not in this file' : d.open ? 'open' : 'done'})`).join(', ') || 'none stated'}`,
  ...(s.kanbanParents.length ? [`- Kanban parents (line match): ${s.kanbanParents.join(', ')}`] : []),
  ...(s.files.length ? [`- Files (outlines at the end): ${s.files.join(', ')}`] : []),
  `- Similar: ${s.similar.map((x) => `${x.id ?? `line ${x.line}`} [${x.shared.join(' ')}]`).join('; ') || 'none'}`,
  '',
]), ...Object.entries(outlines).flatMap(([name, rows]) => [`## File ${name}`, '```', ...rows, '```', ''])].join('\n');

async function main(file) {
  if (!file) throw new Error('USAGE: build-task-cheat-sheet-v1.mjs <tasks.md>');
  const relative = path.relative(ROOT, path.resolve(ROOT, file)).replaceAll('\\', '/');
  const changeId = path.basename(path.dirname(relative));
  const tasks = parseTasks(readFileSync(path.join(ROOT, relative), 'utf8'));
  const { default: pg } = await import('pg');
  const client = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)), statement_timeout: 30000 });
  await client.connect();
  let summaries; let edges;
  try {
    await client.query('BEGIN TRANSACTION READ ONLY');
    summaries = (await client.query(
      `SELECT DISTINCT ON (task_hash) task_hash, summary_text, keywords FROM openspec_task_summary_v1
        WHERE task_hash = ANY($1) ORDER BY task_hash, created_at DESC`, [tasks.map((t) => t.taskHash)])).rows;
    edges = (await client.query(
      `SELECT ref, d.parent_task_id FROM kanban_tasks k
         CROSS JOIN LATERAL jsonb_array_elements_text(k.source_refs) AS ref
         JOIN kanban_task_dependencies d ON d.child_task_id = k.task_id
        WHERE jsonb_typeof(k.source_refs) = 'array' AND starts_with(ref, $1)`, [`${relative}#L`])).rows;
    await client.query('COMMIT');
  } finally {
    await client.end();
  }
  const parents = new Map();
  for (const e of edges) {
    const line = Number(e.ref.split('#L')[1]);
    parents.set(line, [...new Set([...(parents.get(line) ?? []), e.parent_task_id])]);
  }
  const tracked = execFileSync('git', ['ls-files', '-co', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }).split('\n').filter(Boolean);
  const sheets = buildSheets(tasks, new Map(summaries.map((s) => [s.task_hash, s])), parents, tracked);
  const outlines = Object.fromEntries([...new Set(sheets.flatMap((s) => s.files))].sort().flatMap((name) => {
    const at = path.join(ROOT, name);
    return existsSync(at) ? [[name, outline(readFileSync(at, 'utf8'), name)]] : [];
  }));
  const out = path.join(ROOT, '.tmp', 'atlas', 'task-cheat-sheets');
  mkdirSync(out, { recursive: true });
  writeFileSync(path.join(out, `${changeId}.json`), JSON.stringify({ schema: 'atlas.task-cheat-sheet.v1', canonicalAuthority: false, source: relative, sheets, outlines }, null, 2));
  writeFileSync(path.join(out, `${changeId}.md`), markdown(changeId, sheets, outlines));
  const count = (f) => sheets.filter(f).length;
  console.log(`open=${sheets.length} withStoredSummary=${count((s) => s.summary)} withStatedDependency=${count((s) => s.dependsOn.length)} withKanbanParent=${count((s) => s.kanbanParents.length)} withSimilar=${count((s) => s.similar.length)} withFiles=${count((s) => s.files.length)} outlinedFiles=${Object.keys(outlines).length}`);
  console.log(path.join(out, `${changeId}.md`));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main(process.argv[2]);
