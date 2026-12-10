import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  buildSymbolDomainFixtureCorpusV1,
  SYMBOL_DOMAIN_FIXTURE_ROOT_V1,
} from './lib/symbol-domain-fixture-corpus-v1.mjs';
import { crosswalkSymbolSpansToAstChunksV1 } from './lib/symbol-domain-ast-structure-crosswalk-v1.mjs';

const outputArg = process.argv.find((arg) => arg.startsWith('--output='))?.slice('--output='.length);
const outputPath = path.resolve(outputArg ?? '.tmp/review/symbol-domain-fixture-ast-crosswalk-v1.json');
const sidecarUrl = (process.env.ATLAS_NLP_SIDECAR_URL ?? 'http://127.0.0.1:8095').replace(/\/+$/, '');
const corpus = await buildSymbolDomainFixtureCorpusV1();

const healthResponse = await fetch(`${sidecarUrl}/health`, { signal: AbortSignal.timeout(5_000) });
if (!healthResponse.ok) throw new Error(`AST_SIDECAR_HEALTH_FAILED:${healthResponse.status}`);
const health = await healthResponse.json();
if (health.status !== 'ok') throw new Error('AST_SIDECAR_NOT_READY');

const results = await Promise.all(corpus.files.map(async (file) => {
  const sourceBytes = await readFile(path.join(SYMBOL_DOMAIN_FIXTURE_ROOT_V1, file.path));
  const sourceDigest = createHash('sha256').update(sourceBytes).digest('hex');
  if (`sha256:${sourceDigest}` !== file.sourceRevision) {
    throw new Error(`FIXTURE_SOURCE_DIGEST_MISMATCH:${file.path}`);
  }
  const astResponseHttp = await fetch(`${sidecarUrl}/ast/chunk`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      source: sourceBytes.toString('utf8'),
      language: file.language,
      filePath: file.path,
      sourceRef: file.sourceRef,
      sourceRevision: file.sourceRevision,
      workspaceRevision: corpus.workspaceRevision,
    }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!astResponseHttp.ok) {
    throw new Error(`AST_CHUNK_FAILED:${file.path}:${astResponseHttp.status}:${(await astResponseHttp.text()).slice(0, 300)}`);
  }
  const astResponse = await astResponseHttp.json();
  let crosswalk = null;
  let crosswalkError = null;
  try {
    crosswalk = crosswalkSymbolSpansToAstChunksV1({
      file,
      sourceBytes,
      workspaceRevision: corpus.workspaceRevision,
      astResponse,
    });
  } catch (error) {
    crosswalkError = error.message;
  }
  return {
    status: crosswalk ? 'SOURCE_REVISION_WORKSPACE_AND_SOURCE_REF_CROSSWALKED'
      : 'BLOCKED_AST_RESPONSE_IDENTITY_MISMATCH',
    path: file.path,
    sourceRef: file.sourceRef,
    sourceRevision: file.sourceRevision,
    workspaceRevision: corpus.workspaceRevision,
    responseIdentity: {
      sourceRef: astResponse.source_ref ?? astResponse.sourceRef ?? null,
      sourceRevision: astResponse.source_revision ?? astResponse.sourceRevision ?? null,
      workspaceRevision: astResponse.workspace_revision ?? astResponse.workspaceRevision ?? null,
      filePath: astResponse.file_path ?? astResponse.filePath ?? null,
      keys: Object.keys(astResponse).sort(),
    },
    parser: crosswalk?.parser ?? {
      engine: astResponse.engine ?? null,
      engineVersion: astResponse.engine_version ?? null,
      language: astResponse.language ?? null,
    },
    scanCompleteness: astResponse.scan_completeness,
    syntaxStatus: astResponse.syntax_status,
    astNodeTypes: Array.isArray(astResponse.chunks)
      ? astResponse.chunks.map((chunk) => chunk.node_type ?? null)
      : [],
    counts: crosswalk?.counts ?? {
      symbols: file.symbols.length,
      astChunks: Array.isArray(astResponse.chunks) ? astResponse.chunks.length : null,
      structuralMatchQualification: 'BLOCKED_MISSING_OR_MISMATCHED_RESPONSE_IDENTITY',
    },
    matches: crosswalk?.matches ?? [],
    crosswalkError,
    diagnostics: astResponse.diagnostics,
    writesPerformed: false,
  };
}));

const report = {
  schema: 'atlas.symbol-domain-fixture-ast-crosswalk-report.v1',
  generatedAt: new Date().toISOString(),
  sidecar: { url: sidecarUrl, status: health.status, runtime: health.runtime ?? null },
  corpus: {
    corpusId: corpus.corpusId,
    workspaceRevision: corpus.workspaceRevision,
    fileCount: corpus.files.length,
    symbolCount: corpus.counts.symbols,
  },
  files: results,
  totals: {
    files: results.length,
    symbols: results.reduce((sum, file) => sum + (file.counts.symbols ?? 0), 0),
    structurallyCrosswalkedFiles: results.filter((file) => file.status === 'SOURCE_REVISION_WORKSPACE_AND_SOURCE_REF_CROSSWALKED').length,
    blockedFiles: results.filter((file) => file.status.startsWith('BLOCKED_')).length,
    astChunksObserved: results.reduce((sum, file) => sum + (file.astNodeTypes?.length ?? 0), 0),
    withStructuralContainer: results.reduce((sum, file) => sum + (file.counts.withStructuralContainer ?? 0), 0),
    uniqueMostSpecific: results.reduce((sum, file) => sum + (file.counts.uniqueMostSpecific ?? 0), 0),
    noStructuralContainer: results.reduce((sum, file) => sum + (file.counts.noStructuralContainer ?? 0), 0),
  },
  fixtureOnly: true,
  canonicalAuthority: false,
  productionAdmission: false,
  trainingEligible: false,
  writesPerformed: false,
};

await mkdir(path.dirname(outputPath), { recursive: true });
await writeFile(outputPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
console.log(JSON.stringify({ status: 'LIVE_FIXTURE_AST_AUDIT_COMPLETE', outputPath, totals: report.totals, writesPerformed: false }, null, 2));
