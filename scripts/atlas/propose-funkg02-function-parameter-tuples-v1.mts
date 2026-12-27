/**
 * FUNKG-02: function -> parameter tuple PROPOSALS (file output only, no database access).
 *
 * Input is a JSONL export of `atlas_symbol_signature_extractions_v1` joined to
 * `atlas_symbol_versions`. Each row is re-checked against the current source file:
 * whole-file SHA-256, declaration span SHA-256, and a full-file TypeScript parse
 * whose parameter names must equal the stored ones. Anything else is refused and counted.
 *
 * Run from sveltekit-frontend:
 *   npx --no-install tsx ../scripts/atlas/propose-funkg02-function-parameter-tuples-v1.mts \
 *     --input=<rows.jsonl> --out=<tuples.jsonl> --receipt=<receipt.json>
 */
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { OntologyLinkedTupleV1Schema } from '../../sveltekit-frontend/src/lib/server/atlas/contracts/ontology-linked-tuple-v1.js';

const require = createRequire(import.meta.url);
const ts = require('../../sveltekit-frontend/node_modules/typescript');

const sha = (b: string | Buffer) => 'sha256:' + createHash('sha256').update(b).digest('hex');

export interface SignatureRowV1 {
  symbol_version_id: string;
  stable_symbol_id: string;
  source_ref: string;
  source_revision: string;
  workspace_revision: string;
  packet_key: string | null;
  qualified_name: string;
  byte_start: number;
  byte_end: number;
  declaration_sha256: string;
  parameters: Array<{ ordinal: number; name: string }>;
  parser_revision: string;
}

export type RefusalV1 =
  | 'SOURCE_REVISION_STALE'
  | 'SOURCE_NOT_UTF8'
  | 'DECLARATION_SPAN_MISMATCH'
  | 'FUNCTION_NOT_FOUND_IN_SPAN'
  | 'FUNCTION_AMBIGUOUS_IN_SPAN'
  | 'PARAMETERS_DISAGREE'
  | 'PARAMETER_NAME_EMPTY';

interface ParsedFunction { name: string; nameStart: number; start: number; end: number; params: Array<{ name: string; type: string | null; start: number; end: number; optional: boolean; rest: boolean; hasDefault: boolean }> }
export interface ParsedSourceV1 { bytes: Buffer; revision: string; utf8: boolean; functions: ParsedFunction[] }

/** UTF-16 string index -> UTF-8 byte offset. */
function byteOffsets(text: string): Uint32Array {
  const table = new Uint32Array(text.length + 1);
  let b = 0;
  for (let i = 0; i < text.length; i++) {
    table[i] = b;
    const c = text.charCodeAt(i);
    if (c < 0x80) b += 1;
    else if (c < 0x800) b += 2;
    else if (c >= 0xd800 && c < 0xdc00 && i + 1 < text.length) { table[++i] = b; b += 4; }
    else b += 3;
  }
  table[text.length] = b;
  return table;
}

export function parseSourceV1(sourceRef: string, bytes: Buffer): ParsedSourceV1 {
  const text = bytes.toString('utf8');
  const utf8 = Buffer.from(text, 'utf8').equals(bytes);
  const functions: ParsedFunction[] = [];
  if (utf8) {
    const kind = sourceRef.endsWith('.tsx') ? ts.ScriptKind.TSX : /\.(js|mjs)$/.test(sourceRef) ? ts.ScriptKind.JS : ts.ScriptKind.TS;
    const sf = ts.createSourceFile(sourceRef, text, ts.ScriptTarget.Latest, true, kind);
    const at = byteOffsets(text);
    const visit = (node: any) => {
      if (ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node) || ts.isArrowFunction(node) || ts.isFunctionExpression(node)) {
        const parent = node.parent;
        const named = node.name ?? (parent && (ts.isVariableDeclaration(parent) || ts.isPropertyAssignment(parent) || ts.isPropertyDeclaration(parent)) ? parent.name : undefined);
        // Declarations without a body are overload signatures, not implementations.
        if (named && node.body) {
          functions.push({
            name: named.getText(sf),
            nameStart: at[named.getStart(sf)],
            start: at[node.getStart(sf)],
            end: at[node.getEnd()],
            params: node.parameters.map((p: any) => ({
              name: p.name.getText(sf),
              type: p.type ? p.type.getText(sf) : null,
              start: at[p.getStart(sf)],
              end: at[p.getEnd()],
              optional: Boolean(p.questionToken),
              rest: Boolean(p.dotDotDotToken),
              hasDefault: Boolean(p.initializer),
            })),
          });
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  return { bytes, revision: sha(bytes), utf8, functions };
}

export function proposeParameterTuplesV1(row: SignatureRowV1, source: ParsedSourceV1, producerRevision: string) {
  const refuse = (reason: RefusalV1) => ({ refused: reason, tuples: [] });
  if (source.revision !== row.source_revision) return refuse('SOURCE_REVISION_STALE');
  if (!source.utf8) return refuse('SOURCE_NOT_UTF8');
  const { byte_start: from, byte_end: to } = row;
  if (!(from >= 0 && to > from && to <= source.bytes.length) || sha(source.bytes.subarray(from, to)) !== row.declaration_sha256) {
    return refuse('DECLARATION_SPAN_MISMATCH');
  }
  const simpleName = row.qualified_name.split(/[.#]/).pop();
  const matches = source.functions.filter((f) =>
    f.name === simpleName && f.end <= to && f.end > from && f.nameStart < to && (f.nameStart >= from || f.start >= from));
  if (matches.length === 0) return refuse('FUNCTION_NOT_FOUND_IN_SPAN');
  if (matches.length > 1) return refuse('FUNCTION_AMBIGUOUS_IN_SPAN');
  const fn = matches[0];
  const stored = [...row.parameters].sort((a, b) => a.ordinal - b.ordinal).map((p) => p.name);
  if (JSON.stringify(stored) !== JSON.stringify(fn.params.map((p) => p.name))) return refuse('PARAMETERS_DISAGREE');

  if (fn.params.some((p) => p.name.length === 0)) return refuse('PARAMETER_NAME_EMPTY');

  const tuples = fn.params.map((p, ordinal) => {
    const spanSha = sha(source.bytes.subarray(p.start, p.end));
    const identity = JSON.stringify([row.source_ref, row.source_revision, row.stable_symbol_id, ordinal, p.start, p.end]);
    return OntologyLinkedTupleV1Schema.parse({
      tupleId: 'proposal:' + sha(identity),
      schemaVersion: 'ontology-linked-tuple.v1',
      ...(row.packet_key ? { packetKey: row.packet_key } : {}),
      sourceRef: row.source_ref,
      surfaceText: p.name,
      label: 'has_parameter',
      labelKind: 'tag',
      labelSource: 'ast_parser',
      ontologyIds: [],
      conceptIds: [],
      participants: [
        { entityId: row.stable_symbol_id, entityKind: 'ast_symbol', role: 'symbol', label: row.qualified_name },
        { entityId: `${row.source_ref}@${row.source_revision}:${p.start}-${p.end}`, entityKind: 'tree_node', role: 'input', label: p.name },
        // Raw declared type text, not a resolved type or concept.
        ...(p.type ? [{ entityId: `type-text:${sha(p.type)}`, entityKind: 'semantic_concept', role: 'context', label: p.type }] : []),
      ],
      evidenceRefs: [spanSha, row.declaration_sha256, row.symbol_version_id],
      relationRevision: 'funkg02.has_parameter.v1',
      evidenceSpan: { sourceRef: row.source_ref, start: p.start, end: p.end },
      confidence: 0,
      evidenceState: 'GATED',
      lifecycle: 'OBSERVED',
      provenance: {
        sourceTables: ['atlas_symbol_signature_extractions_v1', 'atlas_symbol_versions'],
        labelerVersion: null,
        taggerVersion: row.parser_revision,
        ontologyVersion: null,
        nlpVersion: null,
        sourceRevision: row.source_revision,
        workspaceRevision: row.workspace_revision,
        evidenceSpanChecksum: spanSha,
        producerId: 'funkg02-function-parameter-proposal-v1',
        producerRevision,
        inputDigest: sha(identity),
      },
    });
  });
  return { refused: null, tuples };
}

function main() {
  const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  const [input, out, receipt] = [arg('input'), arg('out'), arg('receipt')];
  if (!input || !out || !receipt) throw new Error('USAGE: --input=rows.jsonl --out=tuples.jsonl --receipt=receipt.json');
  const script = fileURLToPath(import.meta.url);
  const root = realpathSync(path.resolve(path.dirname(script), '../..'));
  const producerRevision = sha(readFileSync(script));
  const inputBytes = readFileSync(input);
  const rows: SignatureRowV1[] = inputBytes.toString('utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const cache = new Map<string, ParsedSourceV1 | null>();
  const refused: Record<string, number> = {};
  const seen = new Set<string>();
  const lines: string[] = [];
  let rowsAccepted = 0;
  let duplicates = 0;
  let typed = 0;
  for (const row of rows) {
    let source = cache.get(row.source_ref);
    if (source === undefined) {
      source = null;
      try {
        const full = realpathSync(path.resolve(root, row.source_ref));
        const rel = path.relative(root, full);
        if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) source = parseSourceV1(row.source_ref, readFileSync(full));
      } catch { /* counted below */ }
      cache.set(row.source_ref, source);
    }
    if (!source) { refused.SOURCE_UNREADABLE = (refused.SOURCE_UNREADABLE ?? 0) + 1; continue; }
    const result = proposeParameterTuplesV1(row, source, producerRevision);
    if (result.refused) { refused[result.refused] = (refused[result.refused] ?? 0) + 1; continue; }
    rowsAccepted++;
    for (const tuple of result.tuples) {
      if (seen.has(tuple.tupleId)) { duplicates++; continue; }
      seen.add(tuple.tupleId);
      if (tuple.participants.length === 3) typed++;
      lines.push(JSON.stringify(tuple));
    }
  }
  const body = lines.join('\n') + (lines.length ? '\n' : '');
  writeFileSync(out, body, { flag: 'wx' });
  const summary = {
    schema: 'atlas.funkg02.function-parameter-tuples.v1',
    inputSha256: sha(inputBytes), outputSha256: sha(body), producerRevision,
    rowsRead: rows.length, rowsAccepted, refused,
    tuples: lines.length, tuplesWithDeclaredType: typed, duplicatesSkipped: duplicates,
    qualification: 'PROPOSAL_ONLY', reviewed: false, workspaceRevisionAdmitted: false,
    canonicalAuthority: false, productionAdmission: false, trainingEligible: false, databaseWrites: false,
  };
  writeFileSync(receipt, JSON.stringify(summary, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify(summary));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
