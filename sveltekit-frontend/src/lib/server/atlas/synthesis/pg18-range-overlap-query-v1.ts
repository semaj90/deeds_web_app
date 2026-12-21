import { z } from 'zod';

/**
 * Dynamic PostgreSQL 18 range-overlap predicate builder (zero DDL changes).
 *
 * Live PG18 currently holds 0 native range-typed columns in `public.*`.
 * This helper emits parameterized, injection-safe `int4range` / `int8range`
 * overlap expressions (`&&`) against existing integer span columns.
 */

const ALLOWED_TABLES = new Set([
  'codebase_chunk_index',
  'atlas_ast_nodes',
  'atlas_ast_nodes_v2',
]);

const SAFE_IDENT_RE = /^[a-z_][a-z0-9_]*$/;

export const Pg18LineRangeQueryV1Schema = z.object({
  table: z.enum(['codebase_chunk_index', 'atlas_ast_nodes', 'atlas_ast_nodes_v2']),
  startColumn: z.string().regex(SAFE_IDENT_RE).default('line_start'),
  endColumn: z.string().regex(SAFE_IDENT_RE).default('line_end'),
  startLine: z.number().int().min(1),
  endLine: z.number().int().min(1),
  paramOffset: z.number().int().min(1).default(1),
}).strict().superRefine((v, ctx) => {
  if (v.endLine < v.startLine) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'LINE_RANGE_INVERTED', path: ['endLine'] });
  }
});

export const Pg18ByteRangeQueryV1Schema = z.object({
  table: z.enum(['codebase_chunk_index', 'atlas_ast_nodes', 'atlas_ast_nodes_v2']),
  startColumn: z.string().regex(SAFE_IDENT_RE).default('start_byte'),
  endColumn: z.string().regex(SAFE_IDENT_RE).default('end_byte'),
  startByte: z.number().int().min(0),
  endByte: z.number().int().min(1),
  paramOffset: z.number().int().min(1).default(1),
}).strict().superRefine((v, ctx) => {
  if (v.endByte <= v.startByte) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'BYTE_RANGE_EMPTY_OR_INVERTED', path: ['endByte'] });
  }
});

export interface Pg18RangePredicateV1 {
  readonly schema: 'atlas.pg18-range-predicate.v1';
  readonly table: string;
  readonly rangeType: 'int4range' | 'int8range';
  readonly bounds: '[]' | '[)';
  readonly sqlPredicate: string;
  readonly params: readonly [number, number];
  readonly ddlRequired: false;
}

export function buildPg18LineRangeOverlapV1(
  input: z.input<typeof Pg18LineRangeQueryV1Schema>,
): Pg18RangePredicateV1 {
  const parsed = Pg18LineRangeQueryV1Schema.parse(input);
  if (!ALLOWED_TABLES.has(parsed.table)) throw new Error('PG18_RANGE_TABLE_DISALLOWED');
  const p1 = `$${parsed.paramOffset}`;
  const p2 = `$${parsed.paramOffset + 1}`;
  return {
    schema: 'atlas.pg18-range-predicate.v1',
    table: parsed.table,
    rangeType: 'int4range',
    bounds: '[]',
    sqlPredicate: `(${parsed.startColumn} IS NOT NULL AND ${parsed.endColumn} IS NOT NULL AND ${parsed.endColumn} >= ${parsed.startColumn} AND int4range(${parsed.startColumn}, ${parsed.endColumn}, '[]') && int4range(${p1}::int4, ${p2}::int4, '[]'))`,
    params: [parsed.startLine, parsed.endLine],
    ddlRequired: false,
  };
}

export function buildPg18ByteRangeOverlapV1(
  input: z.input<typeof Pg18ByteRangeQueryV1Schema>,
): Pg18RangePredicateV1 {
  const parsed = Pg18ByteRangeQueryV1Schema.parse(input);
  if (!ALLOWED_TABLES.has(parsed.table)) throw new Error('PG18_RANGE_TABLE_DISALLOWED');
  const p1 = `$${parsed.paramOffset}`;
  const p2 = `$${parsed.paramOffset + 1}`;
  return {
    schema: 'atlas.pg18-range-predicate.v1',
    table: parsed.table,
    rangeType: 'int8range',
    bounds: '[)',
    sqlPredicate: `(${parsed.startColumn} IS NOT NULL AND ${parsed.endColumn} IS NOT NULL AND ${parsed.endColumn} > ${parsed.startColumn} AND int8range(${parsed.startColumn}, ${parsed.endColumn}, '[)') && int8range(${p1}::int8, ${p2}::int8, '[)'))`,
    params: [parsed.startByte, parsed.endByte],
    ddlRequired: false,
  };
}
