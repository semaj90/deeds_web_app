#!/usr/bin/env node
/** Local proposal audit. Never writes registries or grants execution. */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const requireFrontend = createRequire(path.join(root, 'sveltekit-frontend/package.json'));
const ts = requireFrontend('typescript');
const { parse: parseSvelte } = requireFrontend('svelte/compiler');
const sha = b => createHash('sha256').update(b).digest('hex');
const bare = s => String(s ?? '').replace(/^sha256:/, '');
const count = (map, key) => { map[key] = (map[key] ?? 0) + 1; };

function inspectCppFiles(refs) {
  const exe = process.platform === 'win32'
    ? path.join(process.env.APPDATA ?? '', 'npm/node_modules/@ast-grep/cli/ast-grep.exe') : 'ast-grep';
  const rule = 'id: fn\nlanguage: Cpp\nrule: {kind: function_definition}';
  const result = Object.fromEntries(refs.map(ref => [ref, { sourceRevision: 'sha256:' + sha(fs.readFileSync(path.join(root, ref))), declarations: [] }]));
  for (let i = 0; i < refs.length; i += 50) {
    const output = execFileSync(exe, ['scan', '--inline-rules', rule, '--json=stream', ...refs.slice(i, i + 50)],
      { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    for (const line of output.split(/\r?\n/).filter(Boolean)) {
      const match = JSON.parse(line), ref = match.file.replace(/\\/g, '/');
      if (!result[ref]) continue;
      const bytes = fs.readFileSync(path.join(root, ref));
      const { start, end } = match.range.byteOffset;
      if (bytes.subarray(start, end).toString('utf8') !== match.text) continue;
      const signature = match.text.split('{')[0].trim();
      const name = /([A-Za-z_]\w*(?:::[A-Za-z_]\w*)*)\s*\([^()]*\)\s*(?:const\s*)?(?:noexcept\s*)?$/.exec(signature)?.[1];
      if (!name) continue;
      result[ref].declarations.push({ name: name.split('::').at(-1), qualifiedName: name,
        kind: 'function', byteStart: start, byteEnd: end, signature: signature.slice(0, 240),
        declarationSha256: sha(bytes.subarray(start, end)), parser: 'ast-grep-cpp' });
    }
  }
  return result;
}

export function inspectTs(bytes, ref) {
  const bom = bytes.subarray(0, 3).equals(Buffer.from([239, 187, 191])) ? 3 : 0;
  const source = bytes.subarray(bom).toString('utf8');
  if (!Buffer.from(source).equals(bytes.subarray(bom))) return { error: 'INVALID_UTF8' };
  const file = ts.createSourceFile(ref, source, ts.ScriptTarget.Latest, true);
  if (file.parseDiagnostics.length) return { error: 'TS_PARSE_DIAGNOSTICS' };
  const declarations = [];
  const offset = n => bom + Buffer.byteLength(source.slice(0, n));
  function visit(node, scope) {
    let name, kind;
    if (ts.isFunctionDeclaration(node)) { name = node.name?.getText(file); kind = 'function'; }
    else if (ts.isMethodDeclaration(node)) { name = node.name.getText(file); kind = 'method'; }
    else if (ts.isClassDeclaration(node)) { name = node.name?.getText(file); kind = 'class'; }
    else if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
      name = node.name.text;
      kind = node.initializer && (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer)) ? 'function' : 'variable';
    } else if (ts.isPropertySignature(node) || ts.isPropertyDeclaration(node)) {
      name = node.name.getText(file); kind = 'field';
    } else if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) {
      name = node.name.text; kind = 'type';
    }
    if (name && kind) {
      const start = offset(node.getStart(file)), end = offset(node.end);
      const signature = kind === 'function' || kind === 'method'
        ? node.getText(file).split(/\r?\n/)[0].slice(0, 240) : null;
      declarations.push({ name, kind, qualifiedName: [...scope, name].join('.'), byteStart: start, byteEnd: end,
        declarationSha256: sha(bytes.subarray(start, end)), signature });
      if (kind === 'class' || kind === 'type' || kind === 'function' || kind === 'method') scope = [...scope, name];
    }
    ts.forEachChild(node, child => visit(child, scope));
  }
  visit(file, []);
  return { sourceRevision: 'sha256:' + sha(bytes), declarations };
}

// Svelte's compiler supplies separate module and instance script coordinates.
export function inspectSvelte(bytes, ref) {
  const source = bytes.toString('utf8');
  if (!Buffer.from(source).equals(bytes)) return { error: 'INVALID_UTF8' };
  let parsed;
  try { parsed = parseSvelte(source, { filename: ref, modern: true }); }
  catch { return { error: 'SVELTE_PARSE_DIAGNOSTICS' }; }
  const declarations = [];
  for (const [scope, block] of [['instance', parsed.instance], ['module', parsed.module]]) {
    if (!block) continue;
    const { start, end } = block.content;
    const prefix = Buffer.byteLength(source.slice(0, start));
    const inner = Buffer.from(source.slice(start, end));
    if (!bytes.subarray(prefix, prefix + inner.length).equals(inner)) return { error: 'SVELTE_SOURCE_MISMATCH' };
    const result = inspectTs(inner, ref + '.ts');
    if (result.error) return result;
    for (const d of result.declarations) {
      const byteStart = prefix + d.byteStart, byteEnd = prefix + d.byteEnd;
      if (sha(bytes.subarray(byteStart, byteEnd)) !== d.declarationSha256) return { error: 'SVELTE_SOURCE_MISMATCH' };
      declarations.push({ ...d, byteStart, byteEnd, scope, qualifiedName: scope + '.' + d.qualifiedName });
    }
  }
  return { sourceRevision: 'sha256:' + sha(bytes), declarations };
}

export function classifyCandidate(row, parsed, exists, taskMatches) {
  if (!taskMatches) return 'TASK_STALE_OR_CLOSED';
  if (!exists) return 'MISSING_SOURCE';
  if (!parsed || parsed.error) return parsed?.error ?? 'PARSER_UNAVAILABLE';
  const expected = row.registrySourceRevision ?? row.parsedSourceRevision;
  if (!expected || bare(expected) !== bare(parsed.sourceRevision)) return 'SOURCE_REVISION_MISMATCH';
  const named = parsed.declarations.filter(d => d.name === row.symbolName || d.qualifiedName === row.symbolName);
  const callable = named.filter(d => ['function', 'method'].includes(d.kind));
  if (!callable.length) return named.length ? 'SYMBOL_KIND_MISMATCH' : 'NAME_NOT_FOUND';
  if (callable.length !== 1) return 'AMBIGUOUS_DECLARATION';
  return 'SOURCE_BOUND_PROPOSAL';
}

export function matchesOpenTask(row, line) {
  return typeof line === 'string' && /^\s*- \[ \]\s+/.test(line) &&
    line.trim().replace(/^- \[ \]\s+/, '') === row.taskText &&
    sha(`${row.taskRef}\n${row.taskText}`) === row.taskKey;
}

function main() {
  const input = path.join(root, '.tmp/atlas/task-function-candidates-v1.jsonl');
  const bytes = fs.readFileSync(input);
  const rows = bytes.toString('utf8').split(/\r?\n/).filter(Boolean).map(JSON.parse);
  const safeFile = ref => {
    try {
      const full = fs.realpathSync(path.resolve(root, ref));
      const rel = path.relative(root, full);
      return rel && !rel.startsWith('..') && !path.isAbsolute(rel) && fs.statSync(full).isFile() ? full : null;
    } catch { return null; }
  };
  const refs = [...new Set(rows.map(r => r.sourceRef).filter(ref => /\.py$/i.test(ref) && safeFile(ref)))];
  const python = JSON.parse(execFileSync(process.platform === 'win32' ? 'py' : 'python3',
    [...(process.platform === 'win32' ? ['-3.13'] : []), '-B', path.join(root, 'scripts/atlas/audit-wave48-task-function-source-v1.py')],
    { input: JSON.stringify({ root, refs }), encoding: 'utf8', maxBuffer: 128 * 1024 * 1024 }));
  const cppRefs = [...new Set(rows.map(r => r.sourceRef).filter(ref => /\.(?:cpp|cc|cxx|cu|hpp)$/i.test(ref) && safeFile(ref)))];
  const cpp = inspectCppFiles(cppRefs);
  const goRefs = [...new Set(rows.map(r => r.sourceRef).filter(ref => /\.go$/i.test(ref) && safeFile(ref)))];
  const go = goRefs.length ? JSON.parse(execFileSync('go', ['run', path.join(root, 'scripts/atlas/inspect-wave48-go-declarations-v1.go')],
    { cwd: root, input: JSON.stringify({ root, refs: goRefs }), encoding: 'utf8', maxBuffer: 128 * 1024 * 1024 })) : {};
  const cache = new Map(Object.entries({ ...python, ...cpp, ...go })), tasks = new Map(), counts = {}, evidenceCounts = {};
  const results = rows.map(row => {
    const source = safeFile(row.sourceRef);
    if (source && !cache.has(row.sourceRef) && /\.(?:ts|tsx|js|jsx|mjs|mts)$/i.test(row.sourceRef)) {
      const data = fs.readFileSync(source);
      cache.set(row.sourceRef, data.length <= 2_000_000 ? inspectTs(data, row.sourceRef) : { error: 'SOURCE_TOO_LARGE' });
    }
    if (source && !cache.has(row.sourceRef) && /\.svelte$/i.test(row.sourceRef)) {
      const data = fs.readFileSync(source);
      cache.set(row.sourceRef, data.length <= 2_000_000 ? inspectSvelte(data, row.sourceRef) : { error: 'SOURCE_TOO_LARGE' });
    }
    if (!tasks.has(row.taskRef)) {
      const file = safeFile(row.taskRef);
      tasks.set(row.taskRef, file ? fs.readFileSync(file, 'utf8').split(/\r?\n/) : []);
    }
    const line = tasks.get(row.taskRef)[row.taskLine - 1];
    const taskMatches = matchesOpenTask(row, line);
    const parsed = cache.get(row.sourceRef);
    const classification = classifyCandidate(row, parsed, !!source, taskMatches);
    count(counts, classification); count(evidenceCounts, row.evidence);
    const declarations = classification === 'SOURCE_BOUND_PROPOSAL'
      ? parsed.declarations.filter(d => (d.name === row.symbolName || d.qualifiedName === row.symbolName) && ['function', 'method'].includes(d.kind)) : [];
    return { taskKey: row.taskKey, taskRef: row.taskRef, taskLine: row.taskLine, sourceRef: row.sourceRef,
      symbolName: row.symbolName, stableSymbolId: row.stableSymbolId, evidence: row.evidence,
      classification, sourceRevision: parsed?.sourceRevision ?? null, declaration: declarations[0] ?? null,
      executor: null, reviewed: false, status: 'PROPOSAL_ONLY' };
  });
  const report = { schema: 'atlas.wave48.task-function-integrity.v1', inputSha256: sha(bytes),
    rows: rows.length, tasks: new Set(rows.map(r => r.taskKey)).size, counts, evidenceCounts,
    canonicalAuthority: false, productionAdmission: false, trainingEligible: false, results };
  const outputName = process.argv[2] ?? 'wave48-task-function-integrity-v3.json';
  if (!/^wave48-task-function-integrity-v\d+\.json$/.test(outputName)) throw Error('OUTPUT_NAME_INVALID');
  const out = path.join(root, '.tmp/review', outputName);
  fs.writeFileSync(out, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify({ rows: report.rows, tasks: report.tasks, counts, evidenceCounts, out: path.relative(root, out) }));
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
