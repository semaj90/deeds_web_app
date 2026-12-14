import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SYMBOL_DOMAIN_FIXTURE_SCHEMA_V1 = 'atlas.symbol-domain-fixture-corpus.v1';
export const SYMBOL_DOMAIN_FIXTURE_ROOT_V1 = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../fixtures/atlas-symbol-domain-v1',
);
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  return `{${Object.entries(value)
    .filter(([, child]) => child !== undefined)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, child]) => `${JSON.stringify(key)}:${canonicalJson(child)}`)
    .join(',')}}`;
}

function findOccurrence(bytes, needle, occurrence = 0) {
  if (!Buffer.isBuffer(bytes) || typeof needle !== 'string' || needle.length === 0
    || !Number.isSafeInteger(occurrence) || occurrence < 0) {
    throw new Error('FIXTURE_SPAN_QUERY_INVALID');
  }
  const text = bytes.toString('utf8');
  let charOffset = -1;
  let from = 0;
  for (let index = 0; index <= occurrence; index += 1) {
    charOffset = text.indexOf(needle, from);
    if (charOffset < 0) throw new Error(`FIXTURE_SPAN_NEEDLE_NOT_FOUND:${needle}:${occurrence}`);
    from = charOffset + needle.length;
  }
  const byteStart = Buffer.byteLength(text.slice(0, charOffset), 'utf8');
  return { byteStart, byteEnd: byteStart + Buffer.byteLength(needle, 'utf8') };
}

function requireFixtureId(value, field) {
  if (typeof value !== 'string' || !value.startsWith('fixture:')) {
    throw new Error(`FIXTURE_NAMESPACE_REQUIRED:${field}`);
  }
  return value;
}

export async function buildSymbolDomainFixtureCorpusV1(root = SYMBOL_DOMAIN_FIXTURE_ROOT_V1) {
  const definition = JSON.parse(await readFile(path.join(root, 'fixture-definition.json'), 'utf8'));
  if (definition.schema !== 'atlas.symbol-domain-fixture-definition.v1'
    || definition.fixtureOnly !== true || definition.canonicalAuthority !== false
    || definition.productionAdmission !== false || definition.trainingEligible !== false
    || !Array.isArray(definition.files) || definition.files.length === 0) {
    throw new Error('FIXTURE_DEFINITION_NOT_FIXTURE_ONLY');
  }

  if (typeof definition.ontologySourcePath !== 'string' || !definition.ontologySourcePath.startsWith('.okf/')) {
    throw new Error('FIXTURE_ONTOLOGY_SOURCE_PATH_INVALID');
  }
  const ontologyBytes = await readFile(path.join(REPO_ROOT, definition.ontologySourcePath));
  const ontologySha256 = sha256(ontologyBytes);
  if (definition.ontologyRevision !== `sha256:${ontologySha256}`) {
    throw new Error('FIXTURE_ONTOLOGY_REVISION_MISMATCH');
  }
  const ontologyText = ontologyBytes.toString('utf8');

  const files = [];
  for (const item of [...definition.files].sort((a, b) => a.path.localeCompare(b.path))) {
    if (path.isAbsolute(item.path) || item.path.split(/[\\/]/).includes('..')) {
      throw new Error(`FIXTURE_PATH_OUTSIDE_ROOT:${item.path}`);
    }
    const bytes = await readFile(path.join(root, item.path));
    const contentSha256 = sha256(bytes);
    const repositoryId = item.repositoryId ?? 'fixture-repository:atlas-symbol-domain-v1';
    const relativePath = item.relativePath ?? item.path;
    if (typeof repositoryId !== 'string' || !repositoryId.startsWith('fixture-repository:')
      || typeof relativePath !== 'string' || path.isAbsolute(relativePath)
      || relativePath.split(/[\\/]/).includes('..') || relativePath.includes('\\')) {
      throw new Error(`FIXTURE_REPOSITORY_IDENTITY_INVALID:${item.path}`);
    }
    const sourceRef = item.sourceRef ?? `fixture://atlas-symbol-domain-v1/${item.path}`;
    if (typeof sourceRef !== 'string' || !sourceRef.startsWith('fixture://')
      || files.some((file) => file.sourceRef === sourceRef
        || (file.repositoryId === repositoryId && file.relativePath === relativePath))) {
      throw new Error(`FIXTURE_SOURCE_IDENTITY_COLLISION:${item.path}`);
    }
    files.push({
      ...item,
      repositoryId,
      relativePath,
      sourceRef,
      sourceRevision: `sha256:${contentSha256}`,
      contentBytes: bytes.length,
      contentSha256,
      bytes,
    });
  }

  const workspaceRevision = `sha256:${sha256(Buffer.from(canonicalJson(files.map(({ path: filePath, repositoryId, relativePath, sourceRef, contentSha256, contentBytes }) => ({
    path: filePath,
    repositoryId,
    relativePath,
    sourceRef,
    contentSha256,
    contentBytes,
  }))), 'utf8'))}`;
  const outputFiles = [];
  const symbolCrosswalkInputs = [];
  const entities = [];
  const conceptLinks = [];

  for (const file of files) {
    const packetKey = `fixture:packet:${file.repositoryId}:${file.relativePath}`;
    const symbols = file.symbols.map((symbol, index) => {
      const span = findOccurrence(file.bytes, symbol.needle, symbol.occurrence ?? 0);
      return {
        packetKey,
        sourceRef: file.sourceRef,
        sourceRevision: file.sourceRevision,
        workspaceRevision,
        registryStatus: 'active',
        byteStart: String(span.byteStart),
        byteEnd: String(span.byteEnd),
        qualifiedName: symbol.qualifiedName,
        symbolVersionId: requireFixtureId(symbol.symbolVersionId, 'symbolVersionId'),
        stableSymbolId: requireFixtureId(symbol.stableSymbolId, 'stableSymbolId'),
        syntaxKind: symbol.syntaxKind,
        fixtureOnly: true,
        observationId: `fixture:ast-observation:${file.path}:${index}`,
        name: symbol.needle,
        span,
      };
    });
    const observations = symbols.map((symbol) => ({ observation: {
      observation_id: symbol.observationId,
      source_ref: file.sourceRef,
      source_revision: file.sourceRevision,
      canonical_authority: false,
      byte_start: symbol.span.byteStart,
      byte_end: symbol.span.byteEnd,
      captures: { name: symbol.name, syntax_kind: symbol.syntaxKind },
      fixture_only: true,
    } }));
    symbolCrosswalkInputs.push({
      packetKey,
      repositoryId: file.repositoryId,
      relativePath: file.relativePath,
      sourceRef: file.sourceRef,
      sourceRevision: file.sourceRevision,
      workspaceRevision,
      observations,
      symbols: symbols.map(({ observationId, name, span, syntaxKind, ...symbol }) => symbol),
    });

    const fileEntities = file.entities.map((entity) => {
      const span = findOccurrence(file.bytes, entity.needle, entity.occurrence ?? 0);
      return {
        ...entity,
        entityId: requireFixtureId(entity.entityId, 'entityId'),
        sourceRef: file.sourceRef,
        sourceRevision: file.sourceRevision,
        workspaceRevision,
        evidenceSpan: span,
        fixtureOnly: true,
      };
    });
    entities.push(...fileEntities);
    conceptLinks.push(...file.conceptLinks.map((link) => ({
      ...link,
      entityId: requireFixtureId(link.entityId, 'conceptLink.entityId'),
      ontologyRevision: definition.ontologyRevision,
      mappingAuthority: 'FIXTURE_ONLY',
      canonicalAuthority: false,
      fixtureOnly: true,
    })));

    outputFiles.push({
      path: file.path,
      repositoryId: file.repositoryId,
      relativePath: file.relativePath,
      sourceRef: file.sourceRef,
      language: file.language,
      sourceRevision: file.sourceRevision,
      contentBytes: file.contentBytes,
      contentSha256: file.contentSha256,
      workspaceRevision,
      packetKey,
      featureLabels: (file.featureLabels ?? []).map((label) => ({
        label,
        status: 'FIXTURE_ONLY',
        canonicalAuthority: false,
        trainingEligible: false,
      })),
      expectedDomain: file.expectedDomain,
      classifierRevision: definition.classifierRevision,
      domainStatus: 'FIXTURE_EXPECTATION',
      symbols: symbols.map(({ observationId, span, ...symbol }) => ({ ...symbol, evidenceSpan: span })),
      entities: fileEntities,
    });
  }

  const fileByPath = new Map(outputFiles.map((file) => [file.path, file]));
  const retrievalCases = (definition.retrievalCases ?? []).map((item) => {
    const expectedOutcome = item.expectedOutcome ?? 'ANSWER_FOUND';
    if (typeof item.caseId !== 'string' || !item.caseId.startsWith('fixture:')
      || typeof item.query !== 'string' || !item.query.trim()
      || !['ANSWER_FOUND', 'NO_ANSWER'].includes(expectedOutcome)
      || !Array.isArray(item.positiveSourcePaths)
      || !Array.isArray(item.hardNegativeSourcePaths)
      || !Array.isArray(item.positiveSymbolVersionIds)
      || (expectedOutcome === 'ANSWER_FOUND'
        && (item.positiveSourcePaths.length === 0 || item.positiveSymbolVersionIds.length === 0))
      || (expectedOutcome === 'NO_ANSWER'
        && (item.positiveSourcePaths.length !== 0 || item.positiveSymbolVersionIds.length !== 0))) {
      throw new Error('FIXTURE_RETRIEVAL_CASE_INVALID');
    }
    const positivePaths = [...new Set(item.positiveSourcePaths)].sort();
    const negativePaths = [...new Set(item.hardNegativeSourcePaths)].sort();
    if (positivePaths.some((filePath) => !fileByPath.has(filePath))
      || negativePaths.some((filePath) => !fileByPath.has(filePath))
      || positivePaths.some((filePath) => negativePaths.includes(filePath))) {
      throw new Error(`FIXTURE_RETRIEVAL_CASE_SOURCE_SET_INVALID:${item.caseId}`);
    }
    const positiveSymbols = new Set(positivePaths.flatMap((filePath) =>
      fileByPath.get(filePath).symbols.map((symbol) => symbol.symbolVersionId)));
    const positiveSymbolVersionIds = [...new Set(item.positiveSymbolVersionIds)].sort();
    if (positiveSymbolVersionIds.some((id) => !positiveSymbols.has(id))) {
      throw new Error(`FIXTURE_RETRIEVAL_CASE_SYMBOL_NOT_POSITIVE:${item.caseId}`);
    }
    return {
      caseId: item.caseId,
      query: item.query.trim(),
      expectedOutcome,
      positiveCandidates: positivePaths.map((filePath) => ({
        sourceRef: fileByPath.get(filePath).sourceRef,
        sourceRevision: fileByPath.get(filePath).sourceRevision,
        workspaceRevision,
        path: filePath,
        repositoryId: fileByPath.get(filePath).repositoryId,
        relativePath: fileByPath.get(filePath).relativePath,
        expectedDomain: fileByPath.get(filePath).expectedDomain,
        symbolVersionIds: fileByPath.get(filePath).symbols.map((symbol) => symbol.symbolVersionId)
          .filter((id) => positiveSymbolVersionIds.includes(id)),
      })),
      hardNegativeCandidates: negativePaths.map((filePath) => ({
        sourceRef: fileByPath.get(filePath).sourceRef,
        sourceRevision: fileByPath.get(filePath).sourceRevision,
        workspaceRevision,
        path: filePath,
        repositoryId: fileByPath.get(filePath).repositoryId,
        relativePath: fileByPath.get(filePath).relativePath,
        expectedDomain: fileByPath.get(filePath).expectedDomain,
      })),
      labelBasis: 'MANUAL_FIXTURE_EXPECTATION',
      reason: String(item.reason ?? '').slice(0, 300),
      fixtureOnly: true,
      canonicalAuthority: false,
      productionAdmission: false,
      trainingEligible: false,
      relevanceLabelStatus: 'NOT_A_REVIEWED_GOLDEN_LABEL',
      semanticScore: null,
      semanticAvailable: false,
      lexicalScore: null,
      lexicalAvailable: false,
      graphScore: null,
      graphAvailable: false,
    };
  });

  const output = {
    schema: SYMBOL_DOMAIN_FIXTURE_SCHEMA_V1,
    corpusId: definition.corpusId,
    fixtureOnly: true,
    canonicalAuthority: false,
    productionAdmission: false,
    trainingEligible: false,
    producerRevision: 'scripts/atlas/lib/symbol-domain-fixture-corpus-v1.mjs@2',
    workspaceRevision,
    classifierRevision: definition.classifierRevision,
    ontologyRevision: definition.ontologyRevision,
    ontologySource: { path: definition.ontologySourcePath, sha256: ontologySha256 },
    parserRevisions: definition.parserRevisions,
    files: outputFiles,
    entities,
    conceptLinks,
    relations: definition.relations.map((relation) => ({
      ...relation,
      relationId: requireFixtureId(relation.relationId, 'relationId'),
      fixtureOnly: true,
      canonicalAuthority: false,
    })),
    featureContract: {
      ...definition.featureContract,
      semanticMask: definition.featureContract.semanticAvailable ? 1 : 0,
      lexicalMask: definition.featureContract.lexicalAvailable ? 1 : 0,
      graphMask: definition.featureContract.graphAvailable ? 1 : 0,
      fixtureOnly: true,
    },
    symbolCrosswalkInputs,
    conceptMappingEvidence: conceptLinks.map((link) => ({
      entityId: link.entityId,
      conceptId: link.conceptId,
      candidateCurie: link.candidateCurie,
      resolutionState: link.resolutionState,
      exactTermPresentInPinnedOntology: link.conceptId === null
        ? null
        : ontologyText.split(/\r?\n/).includes(`id: ${link.conceptId}`),
      mappingAuthority: 'FIXTURE_ONLY',
      canonicalAuthority: false,
    })),
    retrievalCases,
    counts: {
      files: outputFiles.length,
      symbols: outputFiles.reduce((sum, file) => sum + file.symbols.length, 0),
      entities: entities.length,
      conceptsFixtureMapped: conceptLinks.filter((link) => link.resolutionState === 'FIXTURE_RESOLVED'
        && link.conceptId && link.candidateCurie === link.conceptId
        && ontologyText.split(/\r?\n/).includes(`id: ${link.conceptId}`)).length,
      conceptsUnresolved: conceptLinks.filter((link) => link.resolutionState === 'UNRESOLVED' && link.conceptId === null).length,
      relationsArity3Plus: definition.relations.filter((relation) => relation.participants.length >= 3).length,
      retrievalCases: retrievalCases.length,
      sameRelativePathGroups: [...new Set(outputFiles.map((file) => file.relativePath))]
        .filter((relativePath) => outputFiles.filter((file) => file.relativePath === relativePath).length > 1).length,
      noAnswerCases: retrievalCases.filter((item) => item.expectedOutcome === 'NO_ANSWER').length,
    },
  };
  return output;
}

export function symbolDomainFixtureManifestSha256V1(manifest) {
  return sha256(Buffer.from(canonicalJson(manifest), 'utf8'));
}

export function bindAstCrosswalkToSymbolDomainFixtureV1(corpus, report, reportSha256, reportPath) {
  if (typeof reportSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(reportSha256)
    || typeof reportPath !== 'string' || !reportPath.trim()) {
    throw new Error('FROZEN_AST_CROSSWALK_RECEIPT_IDENTITY_INVALID');
  }
  if (report?.schema !== 'atlas.symbol-domain-fixture-ast-crosswalk-report.v1'
    || report.corpus?.workspaceRevision !== corpus.workspaceRevision
    || report.fixtureOnly !== true || report.canonicalAuthority !== false
    || report.productionAdmission !== false || report.trainingEligible !== false
    || report.writesPerformed !== false
    || report.totals?.files !== corpus.files.length
    || report.totals?.symbols !== corpus.counts.symbols
    || report.totals?.structurallyCrosswalkedFiles !== corpus.files.length
    || report.totals?.blockedFiles !== 0) {
    throw new Error('FROZEN_AST_CROSSWALK_REPORT_SCOPE_INVALID');
  }
  const reportBySourceRef = new Map();
  for (const entry of report.files ?? []) {
    if (!entry || typeof entry.sourceRef !== 'string' || reportBySourceRef.has(entry.sourceRef)) {
      throw new Error('FROZEN_AST_CROSSWALK_DUPLICATE_SOURCE');
    }
    reportBySourceRef.set(entry.sourceRef, entry);
  }
  const evidenceBySourceRef = new Map();
  for (const file of corpus.files) {
    const entry = reportBySourceRef.get(file.sourceRef);
    if (!entry || entry.status !== 'SOURCE_REVISION_WORKSPACE_AND_SOURCE_REF_CROSSWALKED'
      || entry.sourceRevision !== file.sourceRevision
      || entry.workspaceRevision !== corpus.workspaceRevision
      || entry.path !== file.path
      || entry.scanCompleteness !== 'COMPLETE' || entry.syntaxStatus !== 'CLEAN'
      || entry.crosswalkError !== null
      || entry.counts?.symbols !== file.symbols.length
      || entry.counts?.uniqueMostSpecific !== file.symbols.length
      || entry.counts?.noStructuralContainer !== 0
      || !entry.parser?.engine || !entry.parser?.engineVersion) {
      throw new Error(`FROZEN_AST_CROSSWALK_FILE_INVALID:${file.sourceRef}`);
    }
    const expectedSymbols = new Map(file.symbols.map((symbol) => [symbol.symbolVersionId, symbol]));
    const matches = entry.matches ?? [];
    if (matches.length !== expectedSymbols.size) throw new Error(`FROZEN_AST_CROSSWALK_SYMBOL_COUNT_MISMATCH:${file.sourceRef}`);
    for (const match of matches) {
      const expected = expectedSymbols.get(match.symbolVersionId);
      if (!expected || match.sourceRef !== file.sourceRef || match.sourceRevision !== file.sourceRevision
        || match.workspaceRevision !== corpus.workspaceRevision
        || match.qualifiedName !== expected.qualifiedName
        || match.evidenceSpan?.start !== expected.evidenceSpan.byteStart
        || match.evidenceSpan?.end !== expected.evidenceSpan.byteEnd
        || match.containment !== 'UNIQUE_MOST_SPECIFIC_STRUCTURAL_NODE'
        || !Array.isArray(match.containingNodes) || match.containingNodes.length === 0) {
        throw new Error(`FROZEN_AST_CROSSWALK_SYMBOL_BINDING_INVALID:${file.sourceRef}`);
      }
      expectedSymbols.delete(match.symbolVersionId);
    }
    if (expectedSymbols.size !== 0) throw new Error(`FROZEN_AST_CROSSWALK_SYMBOLS_MISSING:${file.sourceRef}`);
    evidenceBySourceRef.set(file.sourceRef, {
      parser: entry.parser,
      scanCompleteness: entry.scanCompleteness,
      syntaxStatus: entry.syntaxStatus,
      counts: entry.counts,
      matches: matches.map((match) => ({
        symbolVersionId: match.symbolVersionId,
        qualifiedName: match.qualifiedName,
        evidenceSpan: match.evidenceSpan,
        containment: match.containment,
        containingNodes: match.containingNodes,
      })),
    });
  }
  if (reportBySourceRef.size !== corpus.files.length) throw new Error('FROZEN_AST_CROSSWALK_UNEXPECTED_SOURCE');
  return {
    reportPath,
    reportSha256,
    schema: report.schema,
    workspaceRevision: corpus.workspaceRevision,
    fileCount: report.totals.files,
    symbolCount: report.totals.symbols,
    structurallyCrosswalkedFiles: report.totals.structurallyCrosswalkedFiles,
    blockedFiles: report.totals.blockedFiles,
    evidenceBySourceRef,
  };
}

export async function verifySymbolDomainFixtureCorpusV1(root = SYMBOL_DOMAIN_FIXTURE_ROOT_V1) {
  const manifest = await buildSymbolDomainFixtureCorpusV1(root);
  const actual = JSON.parse(await readFile(path.join(root, 'manifest.json'), 'utf8'));
  const detached = (await readFile(path.join(root, 'manifest.sha256'), 'utf8')).trim().split(/\s+/, 1)[0];
  const expectedDigest = symbolDomainFixtureManifestSha256V1(actual);
  if (actual.schema !== SYMBOL_DOMAIN_FIXTURE_SCHEMA_V1
    || expectedDigest !== detached
    || canonicalJson(actual) !== canonicalJson(manifest)) {
    throw new Error('SYMBOL_DOMAIN_FIXTURE_MANIFEST_DRIFT');
  }
  return {
    status: 'FIXTURE_MANIFEST_VERIFIED',
    manifestSha256: expectedDigest,
    workspaceRevision: manifest.workspaceRevision,
    counts: manifest.counts,
    canonicalAuthority: false,
    productionAdmission: false,
    trainingEligible: false,
    writesPerformed: false,
  };
}
