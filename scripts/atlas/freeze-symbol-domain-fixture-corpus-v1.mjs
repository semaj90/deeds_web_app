#!/usr/bin/env node

/**
 * Freeze the existing symbol/domain fixture as a deterministic evaluation artifact.
 * This export is intentionally not a golden-label set or QLoRA training data.
 * Default mode is read-only; --apply writes only under frozen_corpus/.
 */
import { createHash } from 'node:crypto';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  bindAstCrosswalkToSymbolDomainFixtureV1,
  buildSymbolDomainFixtureCorpusV1,
  symbolDomainFixtureManifestSha256V1,
  SYMBOL_DOMAIN_FIXTURE_ROOT_V1,
  verifySymbolDomainFixtureCorpusV1,
} from './lib/symbol-domain-fixture-corpus-v1.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const apply = process.argv.includes('--apply');
const verify = process.argv.includes('--verify');
if (apply && verify) throw new Error('FREEZE_APPLY_AND_VERIFY_ARE_MUTUALLY_EXCLUSIVE');
const astCrosswalkArg = process.argv.find((arg) => arg.startsWith('--ast-crosswalk='));

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const canonicalJson = (value) => {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  return `{${Object.entries(value).filter(([, child]) => child !== undefined)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, child]) => `${JSON.stringify(key)}:${canonicalJson(child)}`).join(',')}}`;
};
const jsonl = (rows) => Buffer.from(rows.map(canonicalJson).join('\n') + (rows.length ? '\n' : ''), 'utf8');
const digestTag = (value) => `sha256:${value}`;

const fixtureReceipt = await verifySymbolDomainFixtureCorpusV1(SYMBOL_DOMAIN_FIXTURE_ROOT_V1);
const corpus = await buildSymbolDomainFixtureCorpusV1(SYMBOL_DOMAIN_FIXTURE_ROOT_V1);
const sourceManifestSha256 = fixtureReceipt.manifestSha256;
let astCrosswalk = null;
if (astCrosswalkArg) {
  const astCrosswalkPath = path.resolve(REPO_ROOT, astCrosswalkArg.slice('--ast-crosswalk='.length));
  const astCrosswalkBytes = await readFile(astCrosswalkPath);
  const report = JSON.parse(astCrosswalkBytes.toString('utf8'));
  const reportSha256 = sha256(astCrosswalkBytes);
  astCrosswalk = bindAstCrosswalkToSymbolDomainFixtureV1(
    corpus,
    report,
    reportSha256,
    path.relative(REPO_ROOT, astCrosswalkPath).replaceAll(path.sep, '/'),
  );
}
const candidateIds = new Map(corpus.files.map((file, candidateOrdinal) => [
  file.path,
  `fixture:candidate:${String(candidateOrdinal).padStart(6, '0')}`,
]));

const candidates = [];
for (const [candidateOrdinal, file] of corpus.files.entries()) {
  const sourceBytes = await readFile(path.join(SYMBOL_DOMAIN_FIXTURE_ROOT_V1, file.path));
  if (digestTag(sha256(sourceBytes)) !== file.sourceRevision) {
    throw new Error(`FROZEN_FIXTURE_SOURCE_REVISION_MISMATCH:${file.path}`);
  }
  candidates.push({
    schema: 'atlas.frozen-symbol-domain-candidate.v1',
    candidateId: candidateIds.get(file.path),
    candidateOrdinal,
    sourceRef: file.sourceRef,
    sourceRevision: file.sourceRevision,
    workspaceRevision: file.workspaceRevision,
    contentSha256: file.contentSha256,
    contentBytes: file.contentBytes,
    contentUtf8: sourceBytes.toString('utf8'),
    path: file.path,
    repositoryId: file.repositoryId,
    relativePath: file.relativePath,
    language: file.language,
    featureLabels: file.featureLabels,
    expectedDomain: file.expectedDomain,
    domainStatus: file.domainStatus,
    classifierRevision: file.classifierRevision,
    symbols: file.symbols,
    ...(astCrosswalk ? { structuralCrosswalk: astCrosswalk.evidenceBySourceRef.get(file.sourceRef) } : {}),
    entities: file.entities,
    features: {
      semanticScore: null,
      semanticAvailable: false,
      semanticMask: 0,
      lexicalScore: null,
      lexicalAvailable: false,
      lexicalMask: 0,
      graphScore: null,
      graphAvailable: false,
      graphMask: 0,
    },
    fixtureOnly: true,
    canonicalAuthority: false,
    productionAdmission: false,
    trainingEligible: false,
  });
}

const queries = corpus.retrievalCases.map((item) => ({
  schema: 'atlas.frozen-symbol-domain-query.v1',
  caseId: item.caseId,
  query: item.query,
  expectedOutcome: item.expectedOutcome,
  positiveCandidateIds: item.positiveCandidates.map((candidate) => candidateIds.get(candidate.path)),
  hardNegativeCandidateIds: item.hardNegativeCandidates.map((candidate) => candidateIds.get(candidate.path)),
  positiveCandidates: item.positiveCandidates,
  hardNegativeCandidates: item.hardNegativeCandidates,
  labelBasis: item.labelBasis,
  relevanceLabelStatus: item.relevanceLabelStatus,
  reason: item.reason,
  semanticScore: null,
  semanticAvailable: false,
  lexicalScore: null,
  lexicalAvailable: false,
  graphScore: null,
  graphAvailable: false,
  fixtureOnly: true,
  canonicalAuthority: false,
  productionAdmission: false,
  trainingEligible: false,
}));

const entitiesById = new Map(corpus.entities.map((entity) => [entity.entityId, entity]));
const relations = corpus.relations.map((relation) => ({
  schema: 'atlas.frozen-symbol-domain-relation.v1',
  ...relation,
  participants: relation.participants.map((participant) => {
    const entity = entitiesById.get(participant.entityId);
    if (!entity) throw new Error(`FROZEN_RELATION_PARTICIPANT_NOT_FOUND:${participant.entityId}`);
    return {
      ...participant,
      evidence: {
        sourceRef: entity.sourceRef,
        sourceRevision: entity.sourceRevision,
        workspaceRevision: entity.workspaceRevision,
        evidenceSpan: entity.evidenceSpan,
      },
    };
  }),
  evidenceState: relation.evidenceState ?? 'GATED',
  fixtureOnly: true,
  canonicalAuthority: false,
  productionAdmission: false,
  trainingEligible: false,
}));

const artifacts = {
  'candidates.jsonl': jsonl(candidates),
  'queries.jsonl': jsonl(queries),
  'relations.jsonl': jsonl(relations),
};
const corpusRevision = corpus.workspaceRevision.replace(/^sha256:/, '');
const crosswalkPathSuffix = astCrosswalk ? `-ast-${astCrosswalk.reportSha256}` : '';
const releaseRelativePath = `frozen_corpus/atlas-symbol-domain-fixture-v1/workspace-${corpusRevision}/definition-${sourceManifestSha256}${crosswalkPathSuffix}`;
const releaseRoot = path.resolve(REPO_ROOT, releaseRelativePath);
const files = Object.fromEntries(Object.entries(artifacts).map(([name, bytes]) => [name, {
  sha256: sha256(bytes),
  bytes: bytes.length,
}]).sort(([left], [right]) => left.localeCompare(right)));
const releaseManifest = {
  schema: 'atlas.frozen-evaluation-corpus-release.v1',
  releaseId: `atlas-symbol-domain-fixture-v1:${corpus.workspaceRevision}:${sourceManifestSha256}`,
  sourceFixtureManifest: 'fixtures/atlas-symbol-domain-v1/manifest.json',
  sourceFixtureManifestSha256: sourceManifestSha256,
  workspaceRevision: corpus.workspaceRevision,
  ontologyRevision: corpus.ontologyRevision,
  classifierRevision: corpus.classifierRevision,
  parserRevisions: corpus.parserRevisions,
  ...(astCrosswalk ? { structuralCrosswalk: {
    schema: astCrosswalk.schema,
    reportPath: astCrosswalk.reportPath,
    reportSha256: astCrosswalk.reportSha256,
    workspaceRevision: astCrosswalk.workspaceRevision,
    fileCount: astCrosswalk.fileCount,
    symbolCount: astCrosswalk.symbolCount,
    structurallyCrosswalkedFiles: astCrosswalk.structurallyCrosswalkedFiles,
    blockedFiles: astCrosswalk.blockedFiles,
  } } : {}),
  corpusSplit: 'FIXTURE_ONLY_NO_TRAIN_DEV_TEST_SPLIT',
  counts: {
    candidates: candidates.length,
    queryCases: queries.length,
    relations: relations.length,
    symbols: corpus.counts.symbols,
    entities: corpus.counts.entities,
    fixtureMappedConcepts: corpus.counts.conceptsFixtureMapped,
    unresolvedConcepts: corpus.counts.conceptsUnresolved,
    arity3PlusRelations: corpus.counts.relationsArity3Plus,
  },
  labels: {
    basis: 'MANUAL_FIXTURE_EXPECTATION',
    status: 'NOT_A_REVIEWED_GOLDEN_LABEL_SET',
    trainingEligible: false,
  },
  authority: {
    canonicalAuthority: false,
    productionAdmission: false,
    qloraExportEligible: false,
  },
  featurePolicy: 'unavailable_scores_are_null_with_zero_masks',
  artifacts: files,
};
const manifestBytes = Buffer.from(`${canonicalJson(releaseManifest)}\n`, 'utf8');
const manifestSha256 = sha256(manifestBytes);

async function verifyExistingRelease() {
  const actualManifest = await readFile(path.join(releaseRoot, 'manifest.json'));
  if (!actualManifest.equals(manifestBytes)) throw new Error('FROZEN_CORPUS_MANIFEST_DRIFT');
  const actualManifestDigest = (await readFile(path.join(releaseRoot, 'manifest.sha256'), 'utf8')).trim().split(/\s+/, 1)[0];
  if (actualManifestDigest !== manifestSha256) throw new Error('FROZEN_CORPUS_MANIFEST_CHECKSUM_MISMATCH');
  for (const [name, bytes] of Object.entries(artifacts)) {
    const actual = await readFile(path.join(releaseRoot, name));
    if (!actual.equals(bytes)) throw new Error(`FROZEN_CORPUS_ARTIFACT_DRIFT:${name}`);
  }
}

if (verify) {
  await verifyExistingRelease();
  console.log(JSON.stringify({
    status: 'FROZEN_EVALUATION_CORPUS_VERIFIED',
    releasePath: releaseRelativePath,
    manifestSha256,
    counts: releaseManifest.counts,
    trainingEligible: false,
    canonicalAuthority: false,
    writesPerformed: false,
  }, null, 2));
} else if (apply) {
  try {
    await access(releaseRoot);
    await verifyExistingRelease();
    console.log(JSON.stringify({
      status: 'FROZEN_EVALUATION_CORPUS_ALREADY_EXISTS_UNCHANGED',
      releasePath: releaseRelativePath,
      manifestSha256,
      counts: releaseManifest.counts,
      trainingEligible: false,
      canonicalAuthority: false,
      writesPerformed: false,
    }, null, 2));
    process.exit(0);
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {
      // First creation only. Existing releases are never overwritten.
    } else {
      throw error;
    }
  }
  await mkdir(path.dirname(releaseRoot), { recursive: true });
  await mkdir(releaseRoot);
  for (const [name, bytes] of Object.entries(artifacts)) {
    await writeFile(path.join(releaseRoot, name), bytes);
  }
  await writeFile(path.join(releaseRoot, 'manifest.json'), manifestBytes);
  await writeFile(path.join(releaseRoot, 'manifest.sha256'), `${manifestSha256}  manifest.json\n`);
  console.log(JSON.stringify({
    status: 'FROZEN_EVALUATION_CORPUS_CREATED',
    releasePath: releaseRelativePath,
    manifestSha256,
    counts: releaseManifest.counts,
    trainingEligible: false,
    canonicalAuthority: false,
    writesPerformed: true,
  }, null, 2));
} else {
  console.log(JSON.stringify({
    status: 'FROZEN_EVALUATION_CORPUS_DRY_RUN',
    releasePath: releaseRelativePath,
    manifestSha256,
    artifacts: files,
    counts: releaseManifest.counts,
    trainingEligible: false,
    writesPerformed: false,
  }, null, 2));
}
