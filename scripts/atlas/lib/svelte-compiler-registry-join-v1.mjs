import { createHash } from 'node:crypto';
import { resolveQualifiedSymbolSpanV1 } from './qualified-exact-symbol-hit-v1.mjs';

// Compiler observations remain proposals until the registry and source agree.
export function joinSvelteCompilerRegistryV1({ document, observation, symbols }) {
  const bytes = document.sourceBytes;
  const digest = 'sha256:' + createHash('sha256').update(bytes).digest('hex');
  if (!Buffer.isBuffer(bytes) || digest !== document.sourceRevision || observation.sourceSha256 !== digest ||
      observation.sourceRevision !== digest || observation.workspaceRevision !== document.workspaceRevision ||
      observation.sourceRef !== document.sourceRef || observation.outcome !== 'ANALYZED') throw Error('SVELTE_COMPILER_SOURCE_MISMATCH');
  const declarations = new Map();
  const observations = observation.observations ?? [];
  const valid = o => Number.isSafeInteger(o.startByte) && Number.isSafeInteger(o.endByte) && o.startByte >= 0 &&
    o.endByte > o.startByte && o.endByte <= bytes.length && bytes.subarray(o.startByte, o.endByte).equals(Buffer.from(o.name));
  for (const o of observations) {
    if (!valid(o)) throw Error('SVELTE_COMPILER_SPAN_MISMATCH');
    if (o.declarationName && o.symbolFound) {
      const key = `${o.startByte}:${o.endByte}`;
      if (declarations.has(key)) throw Error('SVELTE_COMPILER_DECLARATION_AMBIGUOUS');
      declarations.set(key, o);
    }
  }
  const joined = [];
  const used = new Set();
  for (const symbol of symbols) {
    const name = symbol.qualified_name?.split(/::|\.|#/).at(-1);
    if (!name) continue;
    const span = resolveQualifiedSymbolSpanV1(document, symbol, symbol.qualified_name);
    if (!span) continue;
    const matches = [...declarations.values()].filter(o => o.name === name && o.startByte >= span.startByte && o.endByte <= span.endByte);
    if (matches.length !== 1) continue;
    const declaration = matches[0];
    const key = `${declaration.startByte}:${declaration.endByte}`;
    if (used.has(key)) throw Error('SVELTE_REGISTRY_DECLARATION_AMBIGUOUS');
    used.add(key);
    const references = observations.filter(o => !o.declarationName && o.symbolFound &&
      o.localDeclarationSpans?.length === 1 && o.localDeclarationSpans[0].name === name &&
      o.localDeclarationSpans[0].startByte === declaration.startByte && o.localDeclarationSpans[0].endByte === declaration.endByte)
      .map(o => ({ startByte: o.startByte, endByte: o.endByte }));
    joined.push({ symbolVersionId: symbol.symbol_version_id, packetKey: symbol.packet_key ?? null,
      qualifiedName: symbol.qualified_name, declarationSpan: span, identifierSpan: {
        startByte: declaration.startByte, endByte: declaration.endByte }, references });
  }
  return { joined, canonicalAuthority: false, writesPerformed: false };
}
