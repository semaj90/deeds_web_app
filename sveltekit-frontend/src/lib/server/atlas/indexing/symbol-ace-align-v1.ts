// Read-only: align tree-sitter (CST) and ts-morph (AST) declarations for one file,
// compare with atlas_symbol_registry, and build an UNADMITTED, HINT-only ACE v3 packet.
// Callers supply the repository root and the registry reader; this module opens no connection.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { Node, Project, SyntaxKind } from 'ts-morph';
import { parseNodeTreeSitterSourceV1 } from './node-tree-sitter-ast-provider';
import { createEmbeddingGemma2Onnx8094ExecutorV1, EG2_VERIFIED_8094_MANIFEST_SHA256 } from '../embedding/embeddinggemma2-challenger-executor-v1.js';
import { buildAcePacketV3, verifyAcePacketV3 } from '../../../../../../packages/parent-atlas/src/core/ace-packet-v3';
import { packBitsLsb0V1, packNibblesLowThenHighV1 } from '../synthesis/end-to-end-binary-ace-pipeline-v1';

export const SYMBOL_REGISTRY_SQL = 'SELECT stable_symbol_id, canonical_name, symbol_kind, status, created_from_source_ref, created_from_source_revision FROM atlas_symbol_registry WHERE created_from_source_ref = ANY($1) LIMIT 2000';

// Historical versions that match name, kind, revision, byte span and declaration hash exactly.
export const SYMBOL_VERSIONS_SQL = `SELECT v.source_ref,v.source_revision,v.byte_start,v.byte_end,v.declaration_hash,
      v.symbol_version_id,v.stable_symbol_id,v.workspace_revision,v.producer_revision,r.canonical_name,r.symbol_kind,r.status
      FROM jsonb_array_elements($1::jsonb) x(j)
      JOIN public.atlas_symbol_versions v ON v.source_ref=x.j->>'sourceRef' AND v.source_revision=x.j->>'sourceRevision'
       AND v.byte_start=(x.j->>'startByte')::bigint AND v.byte_end=(x.j->>'endByte')::bigint
       AND regexp_replace(v.declaration_hash,'^sha256:','')=x.j->>'declarationSha256'
      JOIN public.atlas_symbol_registry r ON r.stable_symbol_id=v.stable_symbol_id
       AND r.canonical_name=x.j->>'name' AND r.symbol_kind=x.j->>'kind' AND r.status='active'
      LIMIT 2000`;

export type RegistryRead =
  | { state: 'READ'; rows: any[] }
  | { state: 'UNAVAILABLE'; rows: any[]; reason: string };

export function findRepoRoot(start: string): string {
  for (let dir = path.resolve(start); ; dir = path.dirname(dir)) {
    if (existsSync(path.join(dir, 'packages', 'parent-atlas'))) return dir;
    if (path.dirname(dir) === dir) throw new Error('REPOSITORY_ROOT_NOT_FOUND');
  }
}

// Blank everything outside <script> blocks, one space per UTF-16 unit, so offsets stay those of the file.
export function maskSvelteScripts(text: string) {
  const blank = (part: string) => part.replace(/[^\r\n]/g, ' ');
  const tag = /<!--[\s\S]*?-->|<script\b((?:[^>"']|"[^"]*"|'[^']*')*)>([\s\S]*?)<\/script\s*>/g;
  let code = '';
  let done = 0;
  let typescript = false;
  for (let m = tag.exec(text); m; m = tag.exec(text)) {
    if (m[2] === undefined) continue; // HTML comment
    const bodyStart = m.index + m[0].indexOf('>', '<script'.length + m[1].length) + 1;
    code += blank(text.slice(done, bodyStart)) + m[2];
    done = bodyStart + m[2].length;
    typescript ||= /\blang\s*=\s*["']?(ts|typescript)\b/.test(m[1]);
  }
  return { code: code + blank(text.slice(done)), language: typescript ? 'typescript' : 'javascript' };
}

const REGISTRY_CODES = ['NOT_CHECKED', 'CURRENT', 'OTHER_REVISION', 'NOT_REGISTERED', 'AMBIGUOUS', 'NOT_APPLICABLE'] as const;

const LANGUAGES: Record<string, string> = { '.ts': 'typescript', '.tsx': 'tsx', '.js': 'javascript', '.jsx': 'jsx', '.mjs': 'javascript', '.mts': 'typescript', '.svelte': 'svelte' };
const CST_KINDS = new Set(['function_declaration', 'generator_function_declaration', 'class_declaration', 'abstract_class_declaration', 'interface_declaration', 'type_alias_declaration', 'enum_declaration', 'variable_declarator', 'method_definition', 'method_signature']);

type Decl = { name: string; kind: string; start: number; end: number; nameStart: number; nameEnd: number; registryKind?: string | null };

export function readInside(root: string, file: string) {
  const full = realpathSync(path.resolve(root, file));
  const rel = path.relative(realpathSync(root), full).split('\\').join('/');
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
  if (Node.isMethodDeclaration(node) || Node.isMethodSignature(node) || Node.isConstructorDeclaration(node)) return 'method';
  const init = Node.isVariableDeclaration(node) ? node.getInitializer() : undefined;
  return init && (Node.isArrowFunction(init) || Node.isFunctionExpression(init)) ? 'function' : null;
}

export function astDecls(source: string, rel: string) {
  const project = new Project({ useInMemoryFileSystem: true, compilerOptions: { allowJs: true } });
  const file = project.createSourceFile(`/${path.basename(rel).replace(/\.m([jt]s)$/, '.$1')}`, source);
  const out: Decl[] = [];
  file.forEachDescendant((node) => {
    if (!(Node.isFunctionDeclaration(node) || Node.isClassDeclaration(node) || Node.isInterfaceDeclaration(node) || Node.isTypeAliasDeclaration(node) || Node.isEnumDeclaration(node) || Node.isVariableDeclaration(node) || Node.isMethodDeclaration(node) || Node.isMethodSignature(node) || Node.isConstructorDeclaration(node))) return;
    const name = Node.isConstructorDeclaration(node) ? node.getFirstChildByKind(SyntaxKind.ConstructorKeyword) : node.getNameNode();
    if (name) out.push({ name: name.getText(), kind: node.getKindName(), start: node.getStart(), end: node.getEnd(), nameStart: name.getStart(), nameEnd: name.getEnd(), registryKind: registryKindOf(node) });
  });
  return out;
}

export type DeclarationSpanV1 = { provider: string; startByte: number; endByte: number };
export type DeclarationSpanComparisonV1 = {
  status: 'EXACT_SPAN_MATCH' | 'LEADING_EXPORT_MODIFIER_BOUNDARY_VARIANT' | 'TERMINAL_SEMICOLON_BOUNDARY_VARIANT' | 'SPAN_BOUNDARY_DIFFERENCE';
  left: DeclarationSpanV1 & { spanSha256: string; byteLength: number };
  right: DeclarationSpanV1 & { spanSha256: string; byteLength: number };
  canonicalSpanSelected: false;
};

/**
 * Compare parser-owned declaration spans without selecting a canonical boundary.
 * Coordinates are UTF-8 byte offsets into the same frozen source bytes.
 */
export function compareDeclarationSpansV1(sourceBytes: Uint8Array, left: DeclarationSpanV1, right: DeclarationSpanV1): DeclarationSpanComparisonV1 {
  const source = Buffer.from(sourceBytes);
  const describe = (span: DeclarationSpanV1) => {
    if (!span.provider || !Number.isInteger(span.startByte) || !Number.isInteger(span.endByte)
      || span.startByte < 0 || span.endByte <= span.startByte || span.endByte > source.length) {
      throw new Error('DECLARATION_SPAN_OUT_OF_BOUNDS');
    }
    const bytes = source.subarray(span.startByte, span.endByte);
    // Reject offsets that split a UTF-8 code point rather than hashing ambiguous slices.
    try { new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
    catch { throw new Error('DECLARATION_SPAN_NOT_UTF8_ALIGNED'); }
    return { ...span, spanSha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length };
  };
  const a = describe(left);
  const b = describe(right);
  let status: DeclarationSpanComparisonV1['status'] = 'SPAN_BOUNDARY_DIFFERENCE';
  if (a.startByte === b.startByte && a.endByte === b.endByte && a.spanSha256 === b.spanSha256) {
    status = 'EXACT_SPAN_MATCH';
  } else {
    const shorterEnd = Math.min(a.endByte, b.endByte);
    const longerEnd = Math.max(a.endByte, b.endByte);
    if (a.startByte === b.startByte && longerEnd === shorterEnd + 1 && source[shorterEnd] === 0x3b) {
      status = 'TERMINAL_SEMICOLON_BOUNDARY_VARIANT';
    } else if (a.endByte === b.endByte && a.startByte !== b.startByte) {
      const prefixStart = Math.min(a.startByte, b.startByte);
      const prefixEnd = Math.max(a.startByte, b.startByte);
      const prefix = source.subarray(prefixStart, prefixEnd).toString('utf8');
      if (prefix === 'export ' || prefix === 'export default ') status = 'LEADING_EXPORT_MODIFIER_BOUNDARY_VARIANT';
    }
  }
  return { status, left: a, right: b, canonicalSpanSelected: false };
}

type OrdinalSymbol = { name: string; nameStartByte: number; nameEndByte: number; alignment: string; recommendation: string; registryState: string };

// Response-local ordinals (index in `symbols`); not a CandidateOrdinal and not identity.
export function encodeOrdinalMasksV1(sourceRevision: string, symbols: readonly OrdinalSymbol[]) {
  const codes = symbols.map((s) => {
    const code = REGISTRY_CODES.indexOf(s.registryState as typeof REGISTRY_CODES[number]);
    if (code < 0) throw new Error(`ORDINAL_MASK_UNKNOWN_STATE:${s.registryState}`);
    return code;
  });
  return {
    count: symbols.length,
    bitOrder: 'LSB0' as const, nibbleOrder: 'LOW_THEN_HIGH' as const,
    ordinalMapChecksum: `sha256:${createHash('sha256').update(JSON.stringify([sourceRevision, symbols.map((s) => [s.name, s.nameStartByte, s.nameEndByte])])).digest('hex')}`,
    alignedHex: packBitsLsb0V1(symbols.map((s) => s.alignment === 'ALIGNED')).toString('hex'),
    needsActionHex: packBitsLsb0V1(symbols.map((s) => s.recommendation !== 'NO_ACTION')).toString('hex'),
    registryStateNibblesHex: packNibblesLowThenHighV1(codes).toString('hex'),
    registryStateCodes: REGISTRY_CODES,
  };
}

export type OrdinalMasksV1 = ReturnType<typeof encodeOrdinalMasksV1>;

function hexBytes(hex: string, length: number) {
  if (hex.length !== length * 2 || !/^[0-9a-f]*$/.test(hex)) throw new Error('ORDINAL_MASK_INVALID_HEX');
  return Buffer.from(hex, 'hex');
}

// Strict reader: input must be exactly what the packers emit, so dirty tail bits and nibbles are refused.
export function decodeOrdinalMasksV1(masks: OrdinalMasksV1) {
  const { count } = masks;
  if (!Number.isSafeInteger(count) || count < 0) throw new Error('ORDINAL_MASK_INVALID_COUNT');
  if (masks.bitOrder !== 'LSB0' || masks.nibbleOrder !== 'LOW_THEN_HIGH') throw new Error('ORDINAL_MASK_UNSUPPORTED_ORDER');
  const bits = (hex: string) => {
    const bytes = hexBytes(hex, Math.ceil(count / 8));
    const out = Array.from({ length: count }, (_, i) => (bytes[i >> 3]! & (1 << (i & 7))) !== 0);
    if (!packBitsLsb0V1(out).equals(bytes)) throw new Error('ORDINAL_MASK_DIRTY_TAIL');
    return out;
  };
  const nibbles = hexBytes(masks.registryStateNibblesHex, Math.ceil(count / 2));
  const codes = Array.from({ length: count }, (_, i) => (i & 1 ? nibbles[i >> 1]! >> 4 : nibbles[i >> 1]! & 15));
  if (!packNibblesLowThenHighV1(codes).equals(nibbles)) throw new Error('ORDINAL_MASK_DIRTY_TAIL');
  const registryState = codes.map((code) => {
    const name = REGISTRY_CODES[code];
    if (!name) throw new Error(`ORDINAL_MASK_UNKNOWN_STATE:${code}`);
    return name;
  });
  return { aligned: bits(masks.alignedHex), needsAction: bits(masks.needsActionHex), registryState };
}

// Call before any AND/OR/XOR/popcount across two mask sets.
export function assertSameOrdinalMapV1(left: OrdinalMasksV1, right: OrdinalMasksV1) {
  if (left.ordinalMapChecksum !== right.ordinalMapChecksum || left.count !== right.count) throw new Error('ORDINAL_MAP_MISMATCH');
}

export type EmbedTexts = (texts: string[]) => Promise<{ modelId: string; vectors: number[][]; truncated: number | null }>;

// EG2 CPU worker only. Query and declarations must come from one model; nothing is stored.
const embedViaEg2Cpu: EmbedTexts = async (texts) => {
  // The native embedding response does not report truncation.
  const out = { modelId: '', vectors: [] as number[][], truncated: null as number | null };
  const signal = AbortSignal.timeout(90_000);
  const executor = createEmbeddingGemma2Onnx8094ExecutorV1({
    endpoint: process.env.EG2_CPU_URL,
    artifactManifestSha256: EG2_VERIFIED_8094_MANIFEST_SHA256,
    fetchImpl: (url, init) => fetch(url, { ...init, signal })
  });
  for (const text of texts) {
    const result = await executor.embedNative768(text);
    if (out.modelId && out.modelId !== result.modelRevision) throw new Error('EG2_MODEL_DRIFT');
    out.modelId = result.modelRevision;
    out.vectors.push(Array.from(result.vector));
  }
  return out;
};

// null rather than 0 when a vector cannot support a cosine.
export function cosineSimilarityV1(a: number[] | undefined, b: number[] | undefined): number | null {
  if (!a || !b || !a.length || a.length !== b.length) return null;
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { dot += a[i]! * b[i]!; na += a[i]! * a[i]!; nb += b[i]! * b[i]!; }
  const value = dot / Math.sqrt(na * nb);
  return Number.isFinite(value) ? Math.min(1, Math.max(-1, value)) : null;
}

export async function alignSymbols(
  input: { file: string; maxSymbols?: number; registry?: boolean; query?: string },
  deps: { root: string; readRegistry: (refs: string[]) => Promise<RegistryRead>;
    readVersions?: (candidates: Array<{ sourceRef: string; sourceRevision: string; name: string;
      kind: string; startByte: number; endByte: number; declarationSha256: string }>) => Promise<RegistryRead>;
    embedTexts?: EmbedTexts },
) {
  const source = readInside(deps.root, input.file);
  const svelte = source.language === 'svelte' ? maskSvelteScripts(source.text) : null;
  const code = svelte?.code ?? source.text;
  const codeLanguage = svelte?.language ?? source.language;
  const max = Math.min(Math.max(Math.trunc(input.maxSymbols ?? 20), 1), 100);
  const byteAt = (i: number) => source.bomBytes + Buffer.byteLength(source.text.slice(0, i), 'utf8');
  const cst = cstDecls(code, codeLanguage, source.rel);
  const ast = astDecls(code, svelte ? source.rel.replace(/\.svelte$/, '.ts') : source.rel);
  // Frontend-relative refs are the one explicit alternate namespace; no fuzzy matching.
  const refs = [...new Set([source.rel, source.rel.replace(/^sveltekit-frontend\//, '')])];
  const read = input.registry === false ? { state: 'SKIPPED' as const, rows: [] as any[] } : await deps.readRegistry(refs);
  // The bounded query cannot establish absence or uniqueness if it reaches its cap.
  const registry = read.state === 'READ' && read.rows.length >= 2000
    ? { state: 'UNAVAILABLE' as const, rows: [] as any[], reason: 'REGISTRY_LIMIT_REACHED' } : read;
  const key = (d: Decl) => `${d.nameStart}:${d.nameEnd}:${d.name}`;
  const astByKey = new Map(ast.map((d) => [key(d), d]));
  const cstKeys = new Set(cst.decls.map(key));
  const ordered = [...cst.decls, ...ast.filter((d) => !cstKeys.has(key(d)))].sort((a, b) => a.nameStart - b.nameStart);
  const bytes = Buffer.concat([source.bomBytes ? Buffer.from([0xef, 0xbb, 0xbf]) : Buffer.alloc(0), Buffer.from(source.text)]);

  const symbols = ordered.slice(0, max).map((d) => {
    const inCst = cstKeys.has(key(d));
    const other = astByKey.get(key(d));
    const alignment = inCst && other ? 'ALIGNED' : inCst ? 'CST_ONLY' : 'AST_ONLY';
    const registryKind = other?.registryKind ?? d.registryKind ?? null;
    const named = registry.rows.filter((r) => r.status === 'active' && refs.includes(r.created_from_source_ref)
      && r.canonical_name === d.name && r.symbol_kind === registryKind);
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
      spanComparison: other && inCst ? compareDeclarationSpansV1(bytes, {
        provider: 'tree-sitter', startByte: byteAt(d.start), endByte: byteAt(d.end),
      }, {
        provider: 'typescript-compiler', startByte: byteAt(other.start), endByte: byteAt(other.end),
      }) : null,
      alignment, registryKind, registryState, stableSymbolIds: current.map((r) => r.stable_symbol_id), recommendation,
    };
  });

  // Version evidence is independent of registry creation metadata and workspace admission.
  // Stored version spans include `export`, as the ts-morph span does; the tree-sitter node does not.
  const versionInputs = symbols.flatMap((s, i) => {
    const declared = astByKey.get(key(ordered[i]!));
    if (s.alignment !== 'ALIGNED' || !s.registryKind || !declared) return [];
    const startByte = byteAt(declared.start), endByte = byteAt(declared.end);
    return [{ sourceRef: source.rel, sourceRevision: source.sourceRevision, name: s.name,
      kind: s.registryKind, startByte, endByte,
      declarationSha256: createHash('sha256').update(bytes.subarray(startByte, endByte)).digest('hex') }];
  });
  const versions = input.registry === false || !deps.readVersions || registry.state !== 'READ'
    ? { state: 'SKIPPED' as const, rows: [] as any[] } : await deps.readVersions(versionInputs);
  const versionEvidence = versionInputs.map(c => {
    const matches = versions.state === 'READ' && versions.rows.length < 2000
      ? versions.rows.filter(r => r.source_ref === c.sourceRef && r.source_revision === c.sourceRevision
        && Number(r.byte_start) === c.startByte && Number(r.byte_end) === c.endByte
        && String(r.declaration_hash).replace(/^sha256:/, '') === c.declarationSha256
        && r.canonical_name === c.name && r.symbol_kind === c.kind && r.status === 'active') : [];
    return { name: c.name, startByte: c.startByte, endByte: c.endByte, declarationSha256: c.declarationSha256,
      state: versions.state !== 'READ' || versions.rows.length >= 2000 ? 'NOT_CHECKED'
        : matches.length === 1 ? 'EXACT_HISTORICAL_VERSION' : matches.length > 1 ? 'AMBIGUOUS' : 'NO_EXACT_VERSION',
      matches: matches.map(r => ({ stableSymbolId: r.stable_symbol_id, symbolVersionId: r.symbol_version_id,
        workspaceRevision: r.workspace_revision, producerRevision: r.producer_revision })),
      workspaceAdmitted: false };
  });
  const ordinalMasks = encodeOrdinalMasksV1(source.sourceRevision, symbols);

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

  // Ranking is a separate list: `symbols` stays in source order because the ordinal masks index it.
  const query = input.query?.trim().slice(0, 1000);
  let similarity: Record<string, unknown> = { state: 'NOT_REQUESTED' };
  let ranking: Array<{ rank: number; ordinal: number; name: string; percent: number | null; cosine: number | null }> = [];
  if (query && symbols.length) {
    try {
      const texts = [`task: code retrieval | query: ${query}`, ...symbols.map((_, i) =>
        `title: ${source.rel} | text: ${source.text.slice(ordered[i]!.start, ordered[i]!.end).trim()}`.slice(0, 8000))];
      const { modelId, vectors, truncated } = await (deps.embedTexts ?? embedViaEg2Cpu)(texts);
      if (vectors.length !== texts.length) throw new Error('EMBEDDING_COUNT_MISMATCH');
      ranking = symbols.map((s, ordinal) => {
        const cosine = cosineSimilarityV1(vectors[0], vectors[ordinal + 1]);
        return { ordinal, name: s.name, cosine, percent: cosine === null ? null : Math.round((cosine + 1) * 500) / 10 };
      }).sort((a, b) => (b.cosine ?? -2) - (a.cosine ?? -2) || a.ordinal - b.ordinal).map((r, i) => ({ rank: i + 1, ...r }));
      similarity = { state: 'COMPUTED', modelId, percentRevision: 'cosine-half-shift-v1', truncatedInputs: truncated,
        note: 'Similarity, not confidence or probability.' };
    } catch (error) {
      similarity = { state: 'UNAVAILABLE', reason: String((error as Error)?.message ?? error).slice(0, 120) };
    }
  }

  return {
    schema: 'atlas.symbol-ace-alignment.v1', canonicalAuthority: false, writesPerformed: false, admitted: false,
    sourceRef: source.rel, sourceRevision: source.sourceRevision, language: source.language,
    parserRevision: cst.parserRevision, grammarRevision: cst.grammarRevision, cstHasError: cst.hasError,
    registry: { state: registry.state, matchedRefs: refs, rows: registry.rows.length },
    totalDeclarations: ordered.length, returned: symbols.length, symbols, ordinalMasks, versionEvidence, similarity, ranking, acePacket,
  };
}
