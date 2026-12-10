import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { matchPacketAstObservationsToCanonicalSymbolsV1 } from './packet-ast-canonical-symbol-crosswalk-v1.mjs';
import { crosswalkSymbolSpansToAstChunksV1 } from './symbol-domain-ast-structure-crosswalk-v1.mjs';
import {
  buildSymbolDomainFixtureCorpusV1,
  SYMBOL_DOMAIN_FIXTURE_ROOT_V1,
  verifySymbolDomainFixtureCorpusV1,
} from './symbol-domain-fixture-corpus-v1.mjs';

test('checksummed fixture corpus is deterministic and explicitly non-canonical', async () => {
  const first = await verifySymbolDomainFixtureCorpusV1();
  const second = await verifySymbolDomainFixtureCorpusV1();
  assert.deepEqual(first, second);
  assert.equal(first.status, 'FIXTURE_MANIFEST_VERIFIED');
  assert.equal(first.canonicalAuthority, false);
  assert.equal(first.productionAdmission, false);
  assert.equal(first.trainingEligible, false);
  assert.equal(first.writesPerformed, false);
  assert.equal(first.counts.files, 3);
  assert.equal(first.counts.symbols, 4);
  assert.equal(first.counts.retrievalCases, 4);
});

test('fixture AST observations crosswalk one-to-one to fixture-namespaced symbol versions', async () => {
  const corpus = await buildSymbolDomainFixtureCorpusV1();
  for (const input of corpus.symbolCrosswalkInputs) {
    const result = matchPacketAstObservationsToCanonicalSymbolsV1(input);
    assert.equal(result.exactOneToOne, true, input.sourceRef);
    assert.equal(result.matches.length, input.symbols.length, input.sourceRef);
    assert.ok(result.matches.every((match) => match.symbolVersionId.startsWith('fixture:')));
  }
});

test('stale workspace revisions fail the symbol crosswalk instead of producing identity', async () => {
  const corpus = await buildSymbolDomainFixtureCorpusV1();
  const [input] = corpus.symbolCrosswalkInputs;
  const result = matchPacketAstObservationsToCanonicalSymbolsV1({
    ...input,
    workspaceRevision: `sha256:${'f'.repeat(64)}`,
  });
  assert.equal(result.matches.length, 0);
  assert.equal(result.unmatched.length, input.observations.length);
  assert.equal(result.exactOneToOne, false);
});

test('fixture crosswalk rejects ambiguous, inactive, wrong-source, and span-mismatched symbol evidence', async () => {
  const corpus = await buildSymbolDomainFixtureCorpusV1();
  const input = corpus.symbolCrosswalkInputs[0];

  const ambiguous = matchPacketAstObservationsToCanonicalSymbolsV1({
    ...input,
    symbols: [...input.symbols, {
      ...input.symbols[0],
      symbolVersionId: 'fixture:symbol-version:ambiguous-copy',
    }],
  });
  assert.equal(ambiguous.matches.length, 0);
  assert.equal(ambiguous.ambiguous.length, 1);

  const inactive = matchPacketAstObservationsToCanonicalSymbolsV1({
    ...input,
    symbols: [{ ...input.symbols[0], registryStatus: 'inactive' }],
  });
  assert.equal(inactive.matches.length, 0);
  assert.equal(inactive.unmatched.length, 1);

  const wrongSource = matchPacketAstObservationsToCanonicalSymbolsV1({
    ...input,
    symbols: [{ ...input.symbols[0], sourceRef: 'fixture://another-repository/retry_policy.py' }],
  });
  assert.equal(wrongSource.matches.length, 0);
  assert.equal(wrongSource.invalidSymbols.length, 1);

  const spanMismatch = matchPacketAstObservationsToCanonicalSymbolsV1({
    ...input,
    observations: [{
      observation: {
        ...input.observations[0].observation,
        byte_start: input.observations[0].observation.byte_start + 1,
      },
    }],
  });
  assert.equal(spanMismatch.matches.length, 0);
  assert.equal(spanMismatch.unmatched.length, 1);
  assert.equal(spanMismatch.exactOneToOne, false);
});

test('domain expectations, entity spans, unresolved concepts, and n-ary proposals remain distinct', async () => {
  const corpus = await buildSymbolDomainFixtureCorpusV1();
  assert.deepEqual(new Set(corpus.files.map((file) => file.expectedDomain)), new Set(['backend', 'frontend']));
  assert.ok(corpus.files.every((file) => file.domainStatus === 'FIXTURE_EXPECTATION'));
  for (const entity of corpus.entities) {
    const file = corpus.files.find((candidate) => candidate.sourceRef === entity.sourceRef);
    const bytes = await readFile(path.join(SYMBOL_DOMAIN_FIXTURE_ROOT_V1, file.path));
    assert.equal(bytes.subarray(entity.evidenceSpan.byteStart, entity.evidenceSpan.byteEnd).toString('utf8'), entity.needle);
    assert.equal(entity.fixtureOnly, true);
  }
  assert.equal(corpus.conceptLinks.length, 3);
  assert.equal(corpus.counts.conceptsFixtureMapped, 1);
  assert.equal(corpus.conceptLinks.filter((link) => link.conceptId === null && link.resolutionState === 'UNRESOLVED').length, 2);
  const pythonConcept = corpus.conceptMappingEvidence.find((link) => link.conceptId === 'ATLASLANG:python');
  assert.equal(pythonConcept.exactTermPresentInPinnedOntology, true);
  assert.equal(pythonConcept.mappingAuthority, 'FIXTURE_ONLY');
  assert.equal(pythonConcept.canonicalAuthority, false);
  assert.equal(corpus.relations.length, 1);
  assert.equal(corpus.relations[0].lifecycle, 'PROPOSED');
  assert.equal(corpus.relations[0].participants.length, 3);
  assert.equal(corpus.counts.relationsArity3Plus, 1);
});

test('unavailable production retrieval signals remain null with zero masks', async () => {
  const corpus = await buildSymbolDomainFixtureCorpusV1();
  assert.equal(corpus.featureContract.semanticScore, null);
  assert.equal(corpus.featureContract.semanticMask, 0);
  assert.equal(corpus.featureContract.lexicalScore, null);
  assert.equal(corpus.featureContract.lexicalMask, 0);
  assert.equal(corpus.featureContract.graphScores, null);
  assert.equal(corpus.featureContract.graphMask, 0);
  assert.equal(corpus.featureContract.fixtureValuesAreTrainingLabels, false);
});

test('frozen retrieval cases bind positives and hard negatives to the fixture workspace only', async () => {
  const corpus = await buildSymbolDomainFixtureCorpusV1();
  assert.equal(corpus.retrievalCases.length, 4);
  for (const retrievalCase of corpus.retrievalCases) {
    assert.equal(retrievalCase.fixtureOnly, true);
    assert.equal(retrievalCase.canonicalAuthority, false);
    assert.equal(retrievalCase.productionAdmission, false);
    assert.equal(retrievalCase.trainingEligible, false);
    assert.equal(retrievalCase.relevanceLabelStatus, 'NOT_A_REVIEWED_GOLDEN_LABEL');
    assert.ok(retrievalCase.positiveCandidates.length > 0);
    assert.ok(retrievalCase.hardNegativeCandidates.length > 0);
    assert.ok([...retrievalCase.positiveCandidates, ...retrievalCase.hardNegativeCandidates]
      .every((candidate) => candidate.workspaceRevision === corpus.workspaceRevision
        && candidate.sourceRef.startsWith('fixture://atlas-symbol-domain-v1/')));
    const positivePaths = new Set(retrievalCase.positiveCandidates.map((candidate) => candidate.path));
    assert.ok(retrievalCase.hardNegativeCandidates.every((candidate) => !positivePaths.has(candidate.path)));
    assert.equal(retrievalCase.semanticScore, null);
    assert.equal(retrievalCase.semanticAvailable, false);
    assert.equal(retrievalCase.lexicalScore, null);
    assert.equal(retrievalCase.lexicalAvailable, false);
    assert.equal(retrievalCase.graphScore, null);
    assert.equal(retrievalCase.graphAvailable, false);
  }
  const callerCase = corpus.retrievalCases.find((item) => item.caseId === 'fixture:retrieval:caller-to-declaration');
  assert.deepEqual(callerCase.positiveCandidates.map((item) => item.path), [
    'svelte/RetryPanel.svelte',
    'typescript/jobs.ts',
  ]);
  assert.equal(callerCase.hardNegativeCandidates[0].path, 'python/retry_policy.py');
});

test('8095 structural spans can enrich fixture symbols without claiming identity or authority', async () => {
  const corpus = await buildSymbolDomainFixtureCorpusV1();
  const sourceFile = corpus.files.find((file) => file.path === 'typescript/jobs.ts');
  const sourceBytes = await readFile(path.join(SYMBOL_DOMAIN_FIXTURE_ROOT_V1, sourceFile.path));
  const crosswalk = crosswalkSymbolSpansToAstChunksV1({
    file: sourceFile,
    sourceBytes,
    workspaceRevision: corpus.workspaceRevision,
    astResponse: {
      schema: 'atlas.ast.evidence.v1',
      engine: 'treesitter-chunker',
      engine_version: '4.0.0',
      language: 'typescript',
      file_path: sourceFile.path,
      source_ref: sourceFile.sourceRef,
      source_revision: sourceFile.sourceRevision,
      workspace_revision: corpus.workspaceRevision,
      scan_completeness: 'COMPLETE',
      diagnostics: [],
      chunks: [
        { node_type: 'export_statement', kind: 'export', start_byte: 0, end_byte: sourceBytes.length },
        { node_type: 'function_declaration', kind: 'function', start_byte: 7, end_byte: sourceBytes.length },
      ],
    },
  });
  assert.equal(crosswalk.counts.symbols, 1);
  assert.equal(crosswalk.counts.withStructuralContainer, 1);
  assert.equal(crosswalk.counts.nestedOrTied, 1);
  assert.equal(crosswalk.matches[0].selectedStructuralNode.nodeType, 'function_declaration');
  assert.equal(crosswalk.canonicalAuthority, false);
  assert.equal(crosswalk.productionAdmission, false);
  assert.equal(crosswalk.trainingEligible, false);
});

test('structural crosswalk refuses stale workspace/source and incomplete parser receipts', async () => {
  const corpus = await buildSymbolDomainFixtureCorpusV1();
  const sourceFile = corpus.files[0];
  const sourceBytes = await readFile(path.join(SYMBOL_DOMAIN_FIXTURE_ROOT_V1, sourceFile.path));
  const astResponse = {
    schema: 'atlas.ast.evidence.v1',
    engine: 'treesitter-chunker',
    engine_version: '4.0.0',
    language: 'python',
    file_path: sourceFile.path,
    source_ref: sourceFile.sourceRef,
    source_revision: sourceFile.sourceRevision,
    workspace_revision: corpus.workspaceRevision,
    scan_completeness: 'COMPLETE',
    diagnostics: [],
    chunks: [{ node_type: 'function_definition', kind: 'function', start_byte: 0, end_byte: sourceBytes.length }],
  };
  assert.throws(() => crosswalkSymbolSpansToAstChunksV1({
    file: sourceFile,
    sourceBytes,
    workspaceRevision: `sha256:${'f'.repeat(64)}`,
    astResponse,
  }), /FIXTURE_AST_RESPONSE_IDENTITY_MISMATCH/);
  assert.throws(() => crosswalkSymbolSpansToAstChunksV1({
    file: sourceFile,
    sourceBytes,
    workspaceRevision: corpus.workspaceRevision,
    astResponse: { ...astResponse, scan_completeness: 'PARTIAL_AST_FAILED' },
  }), /FIXTURE_AST_SCAN_NOT_COMPLETE/);
  assert.throws(() => crosswalkSymbolSpansToAstChunksV1({
    file: sourceFile,
    sourceBytes,
    workspaceRevision: corpus.workspaceRevision,
    astResponse: { ...astResponse, source_revision: `sha256:${'a'.repeat(64)}` },
  }), /FIXTURE_AST_RESPONSE_IDENTITY_MISMATCH/);
  assert.throws(() => crosswalkSymbolSpansToAstChunksV1({
    file: sourceFile,
    sourceBytes,
    workspaceRevision: corpus.workspaceRevision,
    astResponse: { ...astResponse, source_ref: 'fixture://wrong/source.py' },
  }), /FIXTURE_AST_RESPONSE_IDENTITY_MISMATCH/);
});
