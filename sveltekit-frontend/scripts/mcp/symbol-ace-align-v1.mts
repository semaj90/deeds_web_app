// Read-only: align tree-sitter (CST) and ts-morph (AST) declarations for one file,
// compare with atlas_symbol_registry, and build an UNADMITTED, HINT-only ACE v3 packet.
// Usage: tsx symbol-ace-align-v1.mts '{"file":"<repo-relative>","maxSymbols":20}'
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Node, Project } from 'ts-morph';
import pg from 'pg';
import { parseNodeTreeSitterSourceV1 } from '../../src/lib/server/atlas/indexing/node-tree-sitter-ast-provider';
import { buildAcePacketV3, verifyAcePacketV3 } from '../../../packages/parent-atlas/src/core/ace-packet-v3';
import { packBitsLsb0V1, packNibblesLowThenHighV1 } from '../../src/lib/server/atlas/synthesis/end-to-end-binary-ace-pipeline-v1';
import { loadRepoEnv, resolveDatabaseUrl } from '../../../scripts/atlas/connection-config.mjs';

const REGISTRY_CODES = ['NOT_CHECKED', 'CURRENT', 'OTHER_REVISION', 'NOT_REGISTERED', 'AMBIGUOUS', 'NOT_APPLICABLE'] as const;

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const LANGUAGES: Record<string, string> = { '.ts': 'typescript', '.tsx': 'tsx', '.js': 'javascript', '.jsx': 'jsx', '.mjs': 'javascript', '.mts': 'typescript' };
const CST_KINDS = new Set(['function_declaration', 'generator_function_declaration', 'class_declaration', 'abstract_class_declaration', 'interface_declaration', 'type_alias_declaration', 'enum_declaration', 'variable_declarator', 'method_definition']);

type Decl = { name: string; kind: string; start: number; end: number; nameStart: number; nameEnd: number; registryKind?: string | null };

function readInside(file: string) {
  const full = realpathSync(path.resolve(ROOT, file));
  const rel = path.relative(realpathSync(ROOT), full).split('\\').join('/');
  if (rel.startsWith('..') || path.isAbsolute(rel)) throw new Error('FILE_OUTSIDE_REPOSITORY');
  const language = LANGUAGES[path.extname(full).toLowerCase()];
  if (!language) throw new Error('UNSUPPORTED_EXTENSION');
  const bytes = readFileSync(full);
  if (bytes.length === 0 || bytes.length > 1_000_000) throw new Error('FILE_EMPTY_OR_TOO_LARGE');
  const decoded = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  const bom = decoded.charCodeAt(0) === 0xfeff;
  return { rel, language, text: bom ? decoded.slice(1) : decoded, bomBytes: bom ? 3 : 0, sourceRevision: `sha256:${createHash('sha256').update(bytes).digest('hex')}` };
}

function cstDecls(source: string, language: string, sourceRef: string) {
  const { tree, parserRevision, grammarRevision } = parseNodeTreeSitterSourceV1({ source, language, sourceRef });
  const out: Decl[] = [];
  const stack: any[] = [tree.rootNode];
  while (stack.length) {
    const node = stack.pop();
    // for-of/for-in bindings have no variable_declarator node; the pattern is the `left` field.
    const loopBinding = node.type === 'for_in_statement' && node.childForFieldName('kind');
    const name = loopBinding ? node.childForFieldName('left') : CST_KINDS.has(node.type) ? node.childForFieldName('name') : null;
    if (name) out.push({ name: name.text, kind: node.type, start: node.startIndex, end: node.endIndex, nameStart: name.startIndex, nameEnd: name.endIndex });
    for (let i = node.namedChildCount - 1; i >= 0; i--) stack.push(node.namedChild(i));
  }
  return { decls: out, parserRevision, grammarRevision, hasError: Boolean((tree.rootNode as any).hasError) };
}

// Kind as atlas_symbol_registry spells it; null when the registry has no kind for the declaration.
function registryKindOf(node: Node): string | null {
  if (Node.isFunctionDeclaration(node)) return 'function';
  if (Node.isClassDeclaration(node)) return 'class';
  if (Node.isInterfaceDeclaration(node)) return 'interface';
  if (Node.isTypeAliasDeclaration(node)) return 'type';
  if (Node.isEnumDeclaration(node)) return 'enum';
  if (Node.isMethodDeclaration(node)) return 'method';
  const init = Node.isVariableDeclaration(node) ? node.getInitializer() : undefined;
  return init && (Node.isArrowFunction(init) || Node.isFunctionExpression(init)) ? 'function' : null;
}

function astDecls(source: string, rel: string) {
  const project = new Project({ useInMemoryFileSystem: true, compilerOptions: { allowJs: true } });
  const file = project.createSourceFile(`/${path.basename(rel).replace(/\.m([jt]s)$/, '.$1')}`, source);
  const out: Decl[] = [];
  file.forEachDescendant((node) => {
    if (!(Node.isFunctionDeclaration(node) || Node.isClassDeclaration(node) || Node.isInterfaceDeclaration(node) || Node.isTypeAliasDeclaration(node) || Node.isEnumDeclaration(node) || Node.isVariableDeclaration(node) || Node.isMethodDeclaration(node))) return;
    const name = node.getNameNode();
    if (name) out.push({ name: name.getText(), kind: node.getKindName(), start: node.getStart(), end: node.getEnd(), nameStart: name.getStart(), nameEnd: name.getEnd(), registryKind: registryKindOf(node) });
  });
  return out;
}

async function readRegistry(refs: string[]) {
  let client: pg.Client | null = null;
  try {
    client = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv()), connectionTimeoutMillis: 3000, statement_timeout: 5000 });
    await client.connect();
    await client.query('BEGIN READ ONLY');
    const { rows } = await client.query('SELECT stable_symbol_id, canonical_name, symbol_kind, status, created_from_source_ref, created_from_source_revision FROM atlas_symbol_registry WHERE created_from_source_ref = ANY($1) LIMIT 2000', [refs]);
    await client.query('ROLLBACK');
    return { state: 'READ' as const, rows };
  } catch (error: any) {
    return { state: 'UNAVAILABLE' as const, rows: [] as any[], reason: String(error?.code ?? error?.name ?? 'ERROR') };
  } finally {
    await client?.end().catch(() => {});
  }
}

export async function alignSymbols(input: { file: string; maxSymbols?: number; registry?: boolean }) {
  const source = readInside(input.file);
  const max = Math.min(Math.max(Math.trunc(input.maxSymbols ?? 20), 1), 100);
  const byteAt = (i: number) => source.bomBytes + Buffer.byteLength(source.text.slice(0, i), 'utf8');
  const cst = cstDecls(source.text, source.language, source.rel);
  const ast = astDecls(source.text, source.rel);
  // Frontend-relative refs are the one explicit alternate namespace; no fuzzy matching.
  const refs = [...new Set([source.rel, source.rel.replace(/^sveltekit-frontend\//, '')])];
  const registry = input.registry === false ? { state: 'SKIPPED' as const, rows: [] as any[] } : await readRegistry(refs);
  const key = (d: Decl) => `${d.nameStart}:${d.nameEnd}:${d.name}`;
  const astByKey = new Map(ast.map((d) => [key(d), d]));
  const cstKeys = new Set(cst.decls.map(key));
  const ordered = [...cst.decls, ...ast.filter((d) => !cstKeys.has(key(d)))].sort((a, b) => a.nameStart - b.nameStart);

  const symbols = ordered.slice(0, max).map((d) => {
    const inCst = cstKeys.has(key(d));
    const other = astByKey.get(key(d));
    const alignment = inCst && other ? 'ALIGNED' : inCst ? 'CST_ONLY' : 'AST_ONLY';
    const registryKind = other?.registryKind ?? d.registryKind ?? null;
    const named = registry.rows.filter((r) => r.canonical_name === d.name && r.symbol_kind === registryKind);
    const current = named.filter((r) => r.created_from_source_revision === source.sourceRevision);
    const registryState = registry.state !== 'READ' ? 'NOT_CHECKED' : inCst && other && !registryKind ? 'NOT_APPLICABLE' : current.length === 1 ? 'CURRENT' : current.length > 1 ? 'AMBIGUOUS' : named.length ? 'OTHER_REVISION' : 'NOT_REGISTERED';
    const recommendation = alignment !== 'ALIGNED' ? 'REVIEW_PARSER_MISMATCH'
      : registryState === 'CURRENT' || registryState === 'NOT_APPLICABLE' ? 'NO_ACTION'
      : registryState === 'NOT_REGISTERED' ? 'NOMINATE_SYMBOL'
      : registryState === 'OTHER_REVISION' ? 'REQUALIFY_REVISION'
      : registryState === 'AMBIGUOUS' ? 'RESOLVE_DUPLICATE_IDS' : 'CHECK_REGISTRY';
    return {
      name: d.name, cstKind: inCst ? d.kind : null, astKind: inCst ? (other?.kind ?? null) : d.kind,
      nameStartByte: byteAt(d.nameStart), nameEndByte: byteAt(d.nameEnd),
      startByte: byteAt(d.start), endByte: byteAt(d.end),
      fullSpanEqual: other && inCst ? other.start === d.start && other.end === d.end : null,
      alignment, registryKind, registryState, stableSymbolIds: current.map((r) => r.stable_symbol_id), recommendation,
    };
  });

  // Response-local ordinals (index in `symbols`); not a CandidateOrdinal and not identity.
  const hex = (values: Buffer) => values.toString('hex');
  const ordinalMasks = {
    count: symbols.length,
    bitOrder: 'LSB0', nibbleOrder: 'LOW_THEN_HIGH',
    ordinalMapChecksum: `sha256:${createHash('sha256').update(JSON.stringify([source.sourceRevision, symbols.map((s) => [s.name, s.nameStartByte, s.nameEndByte])])).digest('hex')}`,
    alignedHex: hex(packBitsLsb0V1(symbols.map((s) => s.alignment === 'ALIGNED'))),
    needsActionHex: hex(packBitsLsb0V1(symbols.map((s) => s.recommendation !== 'NO_ACTION'))),
    registryStateNibblesHex: hex(packNibblesLowThenHighV1(symbols.map((s) => REGISTRY_CODES.indexOf(s.registryState as typeof REGISTRY_CODES[number])))),
    registryStateCodes: REGISTRY_CODES,
  };

  const F = 'fixture:not-admitted';
  const packetKey = `fixture:symbol-align:${source.sourceRevision.slice(7, 19)}`;
  const evidence = symbols.filter((s) => s.alignment === 'ALIGNED').map((s) => `${source.rel}#bytes=${s.nameStartByte}-${s.nameEndByte}@${source.sourceRevision}`);
  const pending = <T,>(data: T) => ({ status: 'PENDING' as const, revision: null, evidence_refs: [] as string[], data });
  const hint = <T,>(data: T) => ({ status: 'HINT' as const, revision: source.sourceRevision, evidence_refs: evidence, data });
  let acePacket: ReturnType<typeof buildAcePacketV3> | null = null;
  if (evidence.length) {
    acePacket = buildAcePacketV3({
      base: { packet_revision: F, producer_revision: F, hypergraph: null, envelope: { packet_key: packetKey, source_ref: source.rel, canonical_source_ref: source.rel, source_revision: source.sourceRevision } },
      identity: { packet_key: packetKey, source_ref: source.rel, workspace_revision: F, source_revision: source.sourceRevision, packet_revision: F, producer_revision: F, representation_id: 'none', representation_revision: null, feature_revision: null, graph_revision: null, symbol_version_id: null, tree_node_id: null },
      source: hint({ language: source.language, source_digest: source.sourceRevision, start_byte: null, end_byte: null, ast_state: cst.hasError ? 'PARSE_FAILED' : 'LINEAGE_UNQUALIFIED' }),
      semantic: pending({ summary: pending({ text: null, input_digest: null, model_revision: null }), embedding: pending({ model: null, dimension: null, input_digest: null, embedding_digest: null, vector_ref: null }), keywords: symbols.map((s) => s.name), entities: [], concept_ids: [], domain_class: null }),
      topology: pending({ community_id: null, pagerank: null, som: null, kmeans_cluster: null, centroid_refs: [] }),
      residency: pending({ tier: 'COLD', lod: 'descriptor', utility: null, prefetch_reasons: [], cache_identity_checksum: null }),
      evidence: hint({ refs: evidence, contradictions: [], stale_refs: [] }),
    } as any);
    verifyAcePacketV3(acePacket);
  }

  return {
    schema: 'atlas.symbol-ace-alignment.v1', canonicalAuthority: false, writesPerformed: false, admitted: false,
    sourceRef: source.rel, sourceRevision: source.sourceRevision, language: source.language,
    parserRevision: cst.parserRevision, grammarRevision: cst.grammarRevision, cstHasError: cst.hasError,
    registry: { state: registry.state, matchedRefs: refs, rows: registry.rows.length },
    totalDeclarations: ordered.length, returned: symbols.length, symbols, ordinalMasks, acePacket,
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  alignSymbols(JSON.parse(process.argv[2] ?? '{}'))
    .then((result) => process.stdout.write(JSON.stringify(result)))
    .catch((error) => { process.stderr.write(String(error?.message ?? error).slice(0, 500)); process.exitCode = 1; });
}
