const SHA256_REVISION = /^sha256:[a-f0-9]{64}$/;
// Some grammars (notably SQL) emit a generic `statement` wrapper with the
// exact same byte range as a concrete statement node. Prefer the concrete
// syntax node when both are equally small; keep genuine concrete-node ties
// unresolved.
const GENERIC_STRUCTURAL_WRAPPER_NODE_TYPES = new Set(['statement']);

function parseSpan(value, label) {
  const start = value?.byteStart ?? value?.start_byte;
  const end = value?.byteEnd ?? value?.end_byte;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start) {
    throw new Error(`FIXTURE_AST_SPAN_INVALID:${label}`);
  }
  return { start, end };
}

/**
 * Fixture-only structural crosswalk. It joins exact fixture symbol spans to
 * source-revision-matched parser chunks. It creates no canonical symbols,
 * promotion decisions, or retrieval scores.
 */
export function crosswalkSymbolSpansToAstChunksV1({ file, sourceBytes, workspaceRevision, astResponse }) {
  if (!file || !Buffer.isBuffer(sourceBytes) || !Array.isArray(file.symbols)
    || typeof file.sourceRef !== 'string' || !file.sourceRef.startsWith('fixture://')
    || !SHA256_REVISION.test(file.sourceRevision ?? '')
    || !SHA256_REVISION.test(workspaceRevision ?? '')) {
    throw new Error('FIXTURE_AST_CROSSWALK_INPUT_INVALID');
  }
  const responseSourceRef = astResponse?.source_ref ?? astResponse?.sourceRef;
  const responseSourceRevision = astResponse?.source_revision ?? astResponse?.sourceRevision;
  const responseWorkspaceRevision = astResponse?.workspace_revision ?? astResponse?.workspaceRevision;
  const responseFilePath = astResponse?.file_path ?? astResponse?.filePath;
  if (astResponse?.schema !== 'atlas.ast.evidence.v1'
    || responseFilePath !== file.path
    || responseSourceRef !== file.sourceRef
    || responseSourceRevision !== file.sourceRevision
    || responseWorkspaceRevision !== workspaceRevision) {
    throw new Error('FIXTURE_AST_RESPONSE_IDENTITY_MISMATCH');
  }
  if (astResponse.scan_completeness !== 'COMPLETE' || astResponse.error_tag != null
    || !Array.isArray(astResponse.diagnostics) || astResponse.diagnostics.length > 0
    || !Array.isArray(astResponse.chunks)) {
    throw new Error('FIXTURE_AST_SCAN_NOT_COMPLETE');
  }

  const chunks = astResponse.chunks.map((chunk, index) => {
    const { start, end } = parseSpan(chunk, `chunk:${index}`);
    if (end > sourceBytes.length || typeof chunk.node_type !== 'string' || !chunk.node_type) {
      throw new Error(`FIXTURE_AST_CHUNK_INVALID:${index}`);
    }
    return {
      nodeType: chunk.node_type,
      kind: typeof chunk.kind === 'string' ? chunk.kind : null,
      startByte: start,
      endByte: end,
      byteLength: end - start,
    };
  });

  const matches = file.symbols.map((symbol) => {
    const span = parseSpan(symbol.evidenceSpan, `symbol:${symbol.symbolVersionId}`);
    const expectedText = symbol.name ?? symbol.needle;
    if (span.end > sourceBytes.length || typeof expectedText !== 'string'
      || !Buffer.from(expectedText, 'utf8').equals(sourceBytes.subarray(span.start, span.end))) {
      throw new Error(`FIXTURE_SYMBOL_SPAN_BYTES_MISMATCH:${symbol.symbolVersionId}`);
    }
    const containers = chunks
      .filter((chunk) => chunk.startByte <= span.start && chunk.endByte >= span.end)
      .sort((left, right) => left.byteLength - right.byteLength || left.nodeType.localeCompare(right.nodeType));
    const bestLength = containers[0]?.byteLength ?? null;
    const equallySmall = bestLength === null ? [] : containers.filter((chunk) => chunk.byteLength === bestLength);
    const concreteNodes = equallySmall.filter((chunk) => !GENERIC_STRUCTURAL_WRAPPER_NODE_TYPES.has(chunk.nodeType));
    const mostSpecific = concreteNodes.length > 0 ? concreteNodes : equallySmall;
    return {
      symbolVersionId: symbol.symbolVersionId,
      qualifiedName: symbol.qualifiedName,
      sourceRef: file.sourceRef,
      sourceRevision: file.sourceRevision,
      workspaceRevision,
      evidenceSpan: span,
      containment: containers.length === 0 ? 'NO_STRUCTURAL_CONTAINER'
        : mostSpecific.length === 1 ? 'UNIQUE_MOST_SPECIFIC_STRUCTURAL_NODE'
          : 'TIED_MOST_SPECIFIC_STRUCTURAL_NODES',
      containingNodes: containers,
      selectedStructuralNode: mostSpecific.length === 1 ? mostSpecific[0] : null,
    };
  });

  return {
    schema: 'atlas.symbol-domain-fixture-ast-crosswalk.v1',
    sourceRef: file.sourceRef,
    sourceRevision: file.sourceRevision,
    workspaceRevision,
    parser: {
      engine: astResponse.engine,
      engineVersion: astResponse.engine_version,
      language: astResponse.language,
      parserObservation: astResponse.parser_observation ?? null,
    },
    matches,
    counts: {
      symbols: matches.length,
      withStructuralContainer: matches.filter((row) => row.containingNodes.length > 0).length,
      uniqueMostSpecific: matches.filter((row) => row.containment === 'UNIQUE_MOST_SPECIFIC_STRUCTURAL_NODE').length,
      nestedOrTied: matches.filter((row) => row.containingNodes.length > 1).length,
      noStructuralContainer: matches.filter((row) => row.containingNodes.length === 0).length,
    },
    fixtureOnly: true,
    canonicalAuthority: false,
    productionAdmission: false,
    trainingEligible: false,
    writesPerformed: false,
  };
}
