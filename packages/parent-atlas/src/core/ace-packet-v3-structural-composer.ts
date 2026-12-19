import { structuralExtractionReceiptSchema, type StructuralExtractionFabricResultV1 } from './structural-extraction-fabric.js';
import { createHash } from 'node:crypto';
import { buildAcePacketV3, verifyAcePacketV3, type AcePacketV3 } from './ace-packet-v3.js';

/** Bind an existing packet to independently read UTF-8 source bytes. Offsets are
 * byte offsets into the full file; this operation creates no source identity. */
export function attachVerifiedSourceBytesToAcePacketV3(input: {
  packet: unknown;
  sourceBytes: Uint8Array;
  startByte: number;
  endByte: number;
  spanSha256: string;
}): AcePacketV3 {
  const packet = verifyAcePacketV3(input.packet);
  const bytes = Buffer.from(input.sourceBytes);
  const digest = 'sha256:' + createHash('sha256').update(bytes).digest('hex');
  if (digest !== packet.identity.source_revision || digest !== packet.source.data.source_digest) {
    throw new Error('ACE3_SOURCE_BYTES_DIGEST_MISMATCH');
  }
  const { startByte, endByte } = input;
  if (!Number.isSafeInteger(startByte) || !Number.isSafeInteger(endByte)
    || startByte < 0 || endByte <= startByte || endByte > bytes.length) {
    throw new Error('ACE3_SOURCE_BYTE_SPAN_INVALID');
  }
  if ((packet.source.data.start_byte !== null && packet.source.data.start_byte !== startByte)
    || (packet.source.data.end_byte !== null && packet.source.data.end_byte !== endByte)) {
    throw new Error('ACE3_SOURCE_BYTE_SPAN_MISMATCH');
  }
  const spanDigest = createHash('sha256').update(bytes.subarray(startByte, endByte)).digest('hex');
  if (spanDigest !== input.spanSha256) throw new Error('ACE3_SOURCE_SPAN_DIGEST_MISMATCH');
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(startByte, endByte));
  } catch {
    throw new Error('ACE3_SOURCE_BYTE_SPAN_UTF8_INVALID');
  }
  const { integrity: _integrity, ...body } = packet;
  return buildAcePacketV3({
    ...body,
    source: {
      status: 'CURRENT',
      revision: digest,
      evidence_refs: [...new Set([...packet.source.evidence_refs, `${packet.identity.source_ref}#bytes=${startByte}-${endByte}`])].sort(),
      data: { ...packet.source.data, start_byte: startByte, end_byte: endByte },
    },
  });
}

/**
 * Attach already-produced, byte-grounded structural observations to an ACE v3
 * packet. This is a pure composition function: it never parses source or
 * assigns canonical tree/symbol identity. Tree-sitter chunk ids and AST-grep
 * observation ids remain evidence references only.
 */
export function attachStructuralEvidenceToAcePacketV3(input: {
  packet: unknown;
  structural: StructuralExtractionFabricResultV1;
  sourceBytes?: Uint8Array;
}): AcePacketV3 {
  const packet = verifyAcePacketV3(input.packet);
  const { identity } = packet;
  const receipt = structuralExtractionReceiptSchema.parse(input.structural.receipt);
  if (receipt.source_ref !== identity.source_ref
    || receipt.workspace_revision !== identity.workspace_revision
    || receipt.source_revision !== identity.source_revision) {
    throw new Error('ACE3_STRUCTURAL_LINEAGE_IDENTITY_MISMATCH');
  }
  if (receipt.chunk_count !== input.structural.chunks.length
    || receipt.ast_grep_observation_count !== input.structural.ast_grep_observations.length
    || receipt.symbol_nomination_count !== input.structural.symbol_nominations.length
    || receipt.reference_fact_count !== input.structural.reference_facts.length
    || receipt.lsp_resolved_reference_count !== input.structural.lsp_resolved_references.length
    || receipt.canonical_identity_created) {
    throw new Error('ACE3_STRUCTURAL_RECEIPT_OUTPUT_MISMATCH');
  }


  for (const chunk of input.structural.chunks) {
    if (chunk.source_ref !== identity.source_ref) throw new Error('ACE3_STRUCTURAL_CHUNK_SOURCE_MISMATCH');
  }
  for (const observation of input.structural.ast_grep_observations) {
    if (observation.source_ref !== identity.source_ref) throw new Error('ACE3_STRUCTURAL_OBSERVATION_SOURCE_MISMATCH');
    if (observation.source_revision !== identity.source_revision) throw new Error('ACE3_STRUCTURAL_OBSERVATION_REVISION_MISMATCH');
    if (observation.extractor_revision !== receipt.ast_grep_revision) throw new Error('ACE3_STRUCTURAL_PROVIDER_REVISION_MISMATCH');
    if (observation.canonical_authority) throw new Error('ACE3_STRUCTURAL_OBSERVATION_CANNOT_OWN_IDENTITY');
  }
  for (const reference of input.structural.lsp_resolved_references) {
    if (reference.source_ref !== identity.source_ref) throw new Error('ACE3_STRUCTURAL_LSP_SOURCE_MISMATCH');
    if (reference.source_revision !== identity.source_revision || reference.workspace_revision !== identity.workspace_revision) {
      throw new Error('ACE3_STRUCTURAL_LSP_REVISION_MISMATCH');
    }
    if (reference.canonical_authority) throw new Error('ACE3_STRUCTURAL_LSP_CANNOT_OWN_IDENTITY');
  }
  for (const nomination of input.structural.symbol_nominations) {
    if (nomination.source_ref !== identity.source_ref) throw new Error('ACE3_STRUCTURAL_NOMINATION_SOURCE_MISMATCH');
    if (nomination.source_revision !== identity.source_revision || nomination.workspace_revision !== identity.workspace_revision) {
      throw new Error('ACE3_STRUCTURAL_NOMINATION_REVISION_MISMATCH');
    }
    if (nomination.identity_status !== 'nominated') throw new Error('ACE3_STRUCTURAL_NOMINATION_CANNOT_OWN_IDENTITY');
  }
  for (const fact of input.structural.reference_facts) {
    if (fact.source_ref !== identity.source_ref) throw new Error('ACE3_STRUCTURAL_FACT_SOURCE_MISMATCH');
    if (fact.source_revision !== identity.source_revision || fact.workspace_revision !== identity.workspace_revision) {
      throw new Error('ACE3_STRUCTURAL_FACT_REVISION_MISMATCH');
    }
  }
  const chunksById = new Map(input.structural.chunks.map(chunk => [chunk.upstream_chunk_id, chunk]));
  const factsById = new Map(input.structural.reference_facts.map(fact => [fact.reference_id, fact]));
  if (chunksById.size !== input.structural.chunks.length || factsById.size !== input.structural.reference_facts.length)
    throw new Error('ACE3_STRUCTURAL_DUPLICATE_ID');
  for (const nomination of input.structural.symbol_nominations) {
    const chunk = chunksById.get(nomination.upstream_chunk_id);
    if (!chunk || chunk.upstream_node_id !== nomination.upstream_node_id ||
        chunk.upstream_file_id !== nomination.upstream_file_id || chunk.byte_start !== nomination.byte_start ||
        chunk.byte_end !== nomination.byte_end || chunk.content_hash !== nomination.declaration_hash)
      throw new Error('ACE3_STRUCTURAL_NOMINATION_CHUNK_MISMATCH');
  }
  for (const fact of input.structural.reference_facts) {
    if (chunksById.get(fact.upstream_chunk_id)?.upstream_node_id !== fact.upstream_source_node_id)
      throw new Error('ACE3_STRUCTURAL_FACT_CHUNK_MISMATCH');
  }
  for (const reference of input.structural.lsp_resolved_references) {
    const fact = factsById.get(reference.reference_id);
    if (!fact || fact.reference_kind !== reference.reference_kind ||
        fact.upstream_source_node_id !== reference.source_tree_node_id)
      throw new Error('ACE3_STRUCTURAL_LSP_FACT_MISMATCH');
  }

  // Structural claims must be grounded in the same independently read bytes
  // as the packet. Empty observations can still be represented as a hint.
  const spans = [
    ...input.structural.chunks.map(c => ({ start: c.byte_start, end: c.byte_end, hash: c.content_hash })),
    ...input.structural.ast_grep_observations.map(o => ({ start: o.byte_start, end: o.byte_end, hash: o.matched_text_hash })),
    ...input.structural.symbol_nominations.map(n => ({ start: n.byte_start, end: n.byte_end, hash: n.declaration_hash })),
  ];
  if (spans.length) {
    if (!input.sourceBytes) throw new Error('ACE3_STRUCTURAL_SOURCE_BYTES_REQUIRED');
    const bytes = Buffer.from(input.sourceBytes);
    const digest = 'sha256:' + createHash('sha256').update(bytes).digest('hex');
    if (digest !== identity.source_revision || digest !== packet.source.data.source_digest)
      throw new Error('ACE3_STRUCTURAL_SOURCE_BYTES_MISMATCH');
    for (const span of spans) {
      if (!Number.isSafeInteger(span.start) || !Number.isSafeInteger(span.end)
        || span.start < 0 || span.end <= span.start || span.end > bytes.length)
        throw new Error('ACE3_STRUCTURAL_SPAN_INVALID');
      const { start_byte: packetStart, end_byte: packetEnd } = packet.source.data;
      if ((packetStart !== null && span.start < packetStart) || (packetEnd !== null && span.end > packetEnd))
        throw new Error('ACE3_STRUCTURAL_SPAN_OUTSIDE_PACKET');
      const slice = bytes.subarray(span.start, span.end);
      try { new TextDecoder('utf-8', { fatal: true }).decode(slice); }
      catch { throw new Error('ACE3_STRUCTURAL_SPAN_UTF8_INVALID'); }
      if (createHash('sha256').update(slice).digest('hex') !== span.hash.replace(/^sha256:/, ''))
        throw new Error('ACE3_STRUCTURAL_SPAN_HASH_MISMATCH');
    }
  }

  const observedSymbols = input.structural.ast_grep_observations.flatMap((observation) => {
    const name = observation.captures.name;
    if (!name) return [];
    return [{ name, kind: observation.observation_kind, byte_start: observation.byte_start, byte_end: observation.byte_end }];
  });
  const symbolsFromChunks = input.structural.chunks.flatMap((chunk) => chunk.symbol_name
    ? [{ name: chunk.symbol_name, kind: chunk.kind, byte_start: chunk.byte_start, byte_end: chunk.byte_end }]
    : []);
  const symbols = [...new Map([...symbolsFromChunks, ...observedSymbols].map((symbol) => [
    `${symbol.name}\0${symbol.kind}\0${symbol.byte_start}\0${symbol.byte_end}`,
    symbol,
  ])).values()].sort((a, b) => a.byte_start - b.byte_start || a.byte_end - b.byte_end || a.name.localeCompare(b.name));

  const hasEvidence = input.structural.chunks.length + input.structural.ast_grep_observations.length
    + input.structural.symbol_nominations.length + input.structural.reference_facts.length
    + input.structural.lsp_resolved_references.length > 0;
  const current = hasEvidence;
  const structuralEvidenceRefs = [
    ...input.structural.ast_grep_observations.map((item) => `ast-grep-observation:${item.observation_id}`),
    ...input.structural.chunks.map((item) => `treesitter-chunk:${item.upstream_chunk_id}`),
    ...input.structural.symbol_nominations.map((item) => `symbol-nomination:${item.nomination_id}`),
    ...input.structural.reference_facts.map((item) => `structural-reference:${item.reference_id}`),
    ...input.structural.lsp_resolved_references.map((item) => `lsp-resolution:${item.resolution_id}`),
  ].sort();
  const { integrity: _integrity, ...body } = packet;
  return buildAcePacketV3({
    ...body,
    structural: {
      status: current ? 'CURRENT' : 'HINT',
      revision: current ? receipt.source_revision : null,
      evidence_refs: structuralEvidenceRefs,
      data: {
        provider: [input.structural.chunks.length || input.structural.symbol_nominations.length || input.structural.reference_facts.length ? 'treesitter-chunker' : null, input.structural.ast_grep_observations.length ? 'ast-grep' : null].filter(Boolean).join('+') || null,
        provider_revision: current ? `treesitter-chunker=${receipt.chunker_revision};ast-grep=${receipt.ast_grep_revision}` : null,
        symbols,
        imports: [...new Set(input.structural.chunks.flatMap((chunk) => chunk.imports))].sort(),
        calls: [...new Set(input.structural.chunks.flatMap((chunk) => chunk.calls))].sort(),
        exports: [...new Set(input.structural.chunks.flatMap((chunk) => chunk.exports))].sort(),
        ast_grep_rule_ids: [...new Set(input.structural.ast_grep_observations.map((item) => item.rule_id))].sort(),
        structural_fact_refs: structuralEvidenceRefs,
        ...(input.structural.symbol_nominations.length ? { symbol_nominations: input.structural.symbol_nominations } : {}),
        ...(input.structural.reference_facts.length ? { reference_facts: input.structural.reference_facts } : {}),
        ...(input.structural.lsp_resolved_references.length ? { lsp_references: input.structural.lsp_resolved_references } : {}),
      },
    },
  });
}
