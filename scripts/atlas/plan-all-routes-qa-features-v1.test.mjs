import { test } from 'node:test';
import assert from 'node:assert/strict';
import { expandRouteOperations, listRouteMethodsAst, routeFileSignals, routeParams } from './plan-all-routes-qa-features-v1.mjs';

const methods = (code) => listRouteMethodsAst('x/+server.ts', Buffer.from(code)).methods.map((m) => `${m.method}:${m.form}`);

test('lists every export form and ignores non-HTTP and type-only exports', () => {
  assert.deepEqual(methods(`
    export const GET: RequestHandler = async () => new Response();
    export async function POST() { return new Response(); }
    const h = () => {}; export { h as PUT };
    export { PATCH } from './other';
    export const { DELETE, OPTIONS } = makeHandlers();
    export const fallback = h;
    export const prerender = false;
    export type { HEAD } from './types';
    // export const HEAD = 1;
  `), ['GET:VARIABLE', 'POST:FUNCTION', 'PUT:EXPORT_LIST', 'PATCH:RE_EXPORT', 'DELETE:VARIABLE', 'OPTIONS:VARIABLE', 'fallback:VARIABLE']);
});

test('reports what it cannot resolve instead of guessing', () => {
  assert.deepEqual(listRouteMethodsAst('a', Buffer.from("export * from './x';")).unresolved, ['EXPORT_STAR']);
  assert.deepEqual(listRouteMethodsAst('a', Buffer.from('export const GET = (')).unresolved, ['SOURCE_PARSE_FAILED']);
});

test('file signals ignore comments and keep URLs intact', () => {
  assert.deepEqual(routeFileSignals('// db.delete( locals.user\n/* fetch( */\nconst a = 1;'), []);
  assert.deepEqual(routeFileSignals("if (!locals.user) {} await db.insert(t); fetch('http://x');"),
    ['authReference', 'dataWriteReference', 'networkReference']);
  assert.deepEqual(routeFileSignals("createHash('sha256').update(x); new Map().set(1, 2);"), []);
});

test('parses dynamic, rest and optional params; an encoded segment has none', () => {
  assert.deepEqual(routeParams('/api/a/[id]/[...rest]/[[lang=code]]'), [
    { name: 'id', rest: false, optional: false }, { name: 'rest', rest: true, optional: false }, { name: 'lang', rest: false, optional: true },
  ]);
  assert.deepEqual(routeParams('/api/agent/trace/%5BtraceId%5D'), []);
});

test('expands one file into operations that stay static-only unless a fixture spec is named', () => {
  const rows = [
    { route: '/api/a', file: 'a', proposedLabel: null, status: 'UNMAPPED' },
    { route: '/api/agent/trace/%5BtraceId%5D', file: 'b', proposedLabel: null, status: 'UNMAPPED' },
    { route: '/api/c', file: 'c', proposedLabel: null, status: 'UNMAPPED' },
  ];
  const files = { a: 'export const GET = 1; export const POST = 2;', b: 'export const GET = 1;', c: 'export const prerender = true;' };
  const { operations, unresolvedFiles } = expandRouteOperations(rows, (f) => Buffer.from(files[f]), new Map([['GET /api/a', 'a.spec.ts']]));
  assert.deepEqual(operations.map((o) => [o.operationId, o.executionPolicy]), [
    ['GET /api/a', 'STUBBED_FIXTURE_ONLY'], ['GET /api/agent/trace/%5BtraceId%5D', 'STATIC_INSPECTION_ONLY'], ['POST /api/a', 'STATIC_INSPECTION_ONLY'],
  ]);
  assert.deepEqual(operations[1].routeIssues, ['PERCENT_ENCODED_BRACKETS_IN_PATH']);
  assert.deepEqual([operations[0].taskId, operations[0].workspaceId, operations[0].featureId], [null, null, null]);
  assert.deepEqual(unresolvedFiles.map((f) => f.reasons), [['NO_HTTP_EXPORT_FOUND']]);
});
