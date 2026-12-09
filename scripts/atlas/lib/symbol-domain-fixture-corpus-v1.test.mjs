import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { matchPacketAstObservationsToCanonicalSymbolsV1 } from './packet-ast-canonical-symbol-crosswalk-v1.mjs';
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
