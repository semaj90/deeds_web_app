import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { astDecls, compareDeclarationSpansV1 } from '../../sveltekit-frontend/src/lib/server/atlas/indexing/symbol-ace-align-v1.js';

const repoRoot = path.resolve(import.meta.dirname, '../..');
const inputPath = '.tmp/review/wave35-frozen-symbol-alignment-proposal-git-recovery-v7.json';
const proposalBytes = readFileSync(path.join(repoRoot, inputPath));
const proposal = JSON.parse(proposalBytes.toString('utf8'));
if (proposal.canonicalAuthority !== false || proposal.writesPerformed !== false || proposal.productionAdmission !== false) {
  throw new Error('INPUT_NOT_PROPOSAL_ONLY');
}
const snapshotRevision = proposal.admissionReceipt?.snapshotRevision;
if (!/^sha256:[a-f0-9]{64}$/.test(snapshotRevision ?? '')) throw new Error('SNAPSHOT_REVISION_INVALID');
const snapshotRoot = path.join(repoRoot, '.tmp/workspace-source-snapshots', snapshotRevision.slice(7));
const outputPath = path.join(repoRoot, '.tmp/review/wave35-source-parser-alignment-v5.json');
const supported = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/i;
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const candidates = proposal.unmatchedSymbolCandidateProposals.filter((row: any) => supported.test(row.sourceRef));
const byFile = new Map<string, any[]>();
for (const row of candidates) (byFile.get(row.sourceRef) ?? byFile.set(row.sourceRef, []).get(row.sourceRef)!).push(row);

const fileResults: any[] = [];
for (const [sourceRef, rows] of byFile) {
  const absolute = path.resolve(snapshotRoot, ...sourceRef.split('/'));
  const relativeToSnapshot = path.relative(snapshotRoot, absolute);
  if (relativeToSnapshot.startsWith('..') || path.isAbsolute(relativeToSnapshot)) throw new Error('SOURCE_REF_ESCAPES_SNAPSHOT');
  let bytes: Buffer;
  try { bytes = readFileSync(absolute); }
  catch { fileResults.push({ sourceRef, status: 'SOURCE_MISSING', candidateCount: rows.length, rows: [] }); continue; }
  const actualRevision = `sha256:${sha(bytes)}`;
  if (rows.some((row) => row.sourceRevision !== actualRevision)) {
    fileResults.push({ sourceRef, status: 'SOURCE_REVISION_MISMATCH', candidateCount: rows.length, actualRevision, rows: [] });
    continue;
  }
  let source: string;
  try { source = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); }
  catch { fileResults.push({ sourceRef, status: 'SOURCE_UTF8_INVALID', candidateCount: rows.length, actualRevision, rows: [] }); continue; }
  let declarations: ReturnType<typeof astDecls>;
  try { declarations = astDecls(source, sourceRef); }
  catch (error) {
    fileResults.push({ sourceRef, status: 'PARSER_ERROR', candidateCount: rows.length, actualRevision, error: String(error).slice(0, 240), rows: [] });
    continue;
  }
  const byteAt = (offset: number) => Buffer.byteLength(source.slice(0, offset), 'utf8');
  const observations = rows.map((row) => {
    if (typeof row.declarationName !== 'string' || row.declarationName.length === 0) {
      const containers = declarations.map((declaration) => ({ kind: declaration.kind, name: declaration.name,
        startByte: byteAt(declaration.start), endByte: byteAt(declaration.end) }))
        .filter((declaration) => declaration.startByte <= row.byteStart && declaration.endByte >= row.byteEnd)
        .sort((a, b) => (a.endByte - a.startByte) - (b.endByte - b.startByte));
      return { candidateOrdinal: row.candidateOrdinal, candidateId: row.candidateId, declarationName: row.declarationName ?? null,
        declarationKind: row.declarationKind, candidateSpan: { startByte: row.byteStart, endByte: row.byteEnd },
        status: 'CANDIDATE_NAME_MISSING', containingDeclarationStatus: containers.length === 1 ? 'ONE_CONTAINER'
          : containers.length > 1 ? 'MULTIPLE_CONTAINERS' : 'NO_CONTAINER',
        containingDeclarationHints: containers.slice(0, 3), parserSpans: [] };
    }
    const sameName = declarations.filter((declaration) => declaration.name === row.declarationName);
    const named = sameName.filter((declaration) => declaration.registryKind === row.declarationKind);
    const parserSpans = named.map((declaration) => {
      const startByte = byteAt(declaration.start), endByte = byteAt(declaration.end);
      const comparison = compareDeclarationSpansV1(bytes,
        { provider: 'candidate-proposal', startByte: row.byteStart, endByte: row.byteEnd },
        { provider: 'typescript-compiler', startByte, endByte });
      return { kind: declaration.kind, startByte, endByte, declarationSha256: sha(bytes.subarray(startByte, endByte)),
        spanComparison: comparison.status };
    });
    const exact = parserSpans.filter((span) => span.spanComparison === 'EXACT_SPAN_MATCH');
    const exportPrefix = parserSpans.filter((span) => span.spanComparison === 'LEADING_EXPORT_MODIFIER_BOUNDARY_VARIANT');
    const semicolon = parserSpans.filter((span) => span.spanComparison === 'TERMINAL_SEMICOLON_BOUNDARY_VARIANT');
    const status = exact.length === 1 ? 'EXACT_SOURCE_AST_SPAN'
      : exact.length > 1 ? 'AMBIGUOUS_EXACT_SOURCE_AST_SPAN'
        : named.length > 1 ? 'AMBIGUOUS_SOURCE_AST_NAME_KIND'
        : semicolon.length === 1 ? 'TERMINAL_SEMICOLON_BOUNDARY_VARIANT'
          : exportPrefix.length === 1 ? 'LEADING_EXPORT_MODIFIER_BOUNDARY_VARIANT'
              : named.length === 1 ? 'SOURCE_AST_SPAN_DIFFERENCE'
                : sameName.length > 0 ? 'DECLARATION_KIND_MISMATCH' : 'NO_SOURCE_AST_NAME_KIND_MATCH';
    return { candidateOrdinal: row.candidateOrdinal, candidateId: row.candidateId, declarationName: row.declarationName,
      declarationKind: row.declarationKind, candidateSpan: { startByte: row.byteStart, endByte: row.byteEnd }, status,
      parserSpans, kindMismatchCandidates: named.length === 0 ? sameName.map((declaration) => ({ kind: declaration.kind,
        registryKind: declaration.registryKind, startByte: byteAt(declaration.start), endByte: byteAt(declaration.end) })) : [] };
  });
  fileResults.push({ sourceRef, status: 'PARSED_SOURCE_REVISION_VERIFIED', candidateCount: rows.length, actualRevision,
    exact: observations.filter((row) => row.status === 'EXACT_SOURCE_AST_SPAN').length,
    terminalSemicolonVariant: observations.filter((row) => row.status === 'TERMINAL_SEMICOLON_BOUNDARY_VARIANT').length,
    leadingExportModifierVariant: observations.filter((row) => row.status === 'LEADING_EXPORT_MODIFIER_BOUNDARY_VARIANT').length,
    otherSpanDifference: observations.filter((row) => row.status === 'SOURCE_AST_SPAN_DIFFERENCE').length,
    declarationKindMismatch: observations.filter((row) => row.status === 'DECLARATION_KIND_MISMATCH').length,
    ambiguous: observations.filter((row) => row.status.startsWith('AMBIGUOUS')).length,
    missingCandidateName: observations.filter((row) => row.status === 'CANDIDATE_NAME_MISSING').length,
    missingNameOneContainer: observations.filter((row) => row.containingDeclarationStatus === 'ONE_CONTAINER').length,
    missingNameMultipleContainers: observations.filter((row) => row.containingDeclarationStatus === 'MULTIPLE_CONTAINERS').length,
    missingNameNoContainer: observations.filter((row) => row.containingDeclarationStatus === 'NO_CONTAINER').length,
    unmatched: observations.filter((row) => row.status === 'NO_SOURCE_AST_NAME_KIND_MATCH').length, rows: observations });
}

const parserOwnerPath = 'sveltekit-frontend/src/lib/server/atlas/indexing/symbol-ace-align-v1.ts';
const auditScriptPath = 'scripts/atlas/audit-wave35-source-parser-alignment-v1.mts';
const totalCandidateCount = proposal.unmatchedSymbolCandidateProposals.length;
const body = { schema: 'atlas.wave35.source-parser-alignment.v5', mode: 'READ_ONLY_PROPOSAL', inputPath,
  inputSha256: sha(proposalBytes), snapshotRevision, totalCandidateCount, supportedCandidateCount: candidates.length,
  notHandledByThisOwnerCount: totalCandidateCount - candidates.length,
  sourceRevisionVerifiedCandidateCount: fileResults.filter((row) => row.status === 'PARSED_SOURCE_REVISION_VERIFIED').reduce((n, row) => n + row.candidateCount, 0),
  parsedFileCount: fileResults.filter((row) => row.status === 'PARSED_SOURCE_REVISION_VERIFIED').length,
  producerFiles: { parserOwnerPath, parserOwnerSha256: sha(readFileSync(path.join(repoRoot, parserOwnerPath))),
    auditScriptPath, auditScriptSha256: sha(readFileSync(path.join(repoRoot, auditScriptPath))) },
  limitations: ['Source-parser observations do not establish stored atlas_ast_nodes identity or canonical symbol admission.',
    'Only JavaScript/TypeScript candidates supported by this owner are processed; Python, Go, C/C++, and Rust candidates remain unprocessed here.',
    'Containing declarations for nameless candidates are hints and are not identity matches.'],
  counts: { exact: fileResults.reduce((n, row) => n + (row.exact ?? 0), 0), terminalSemicolonVariant: fileResults.reduce((n, row) => n + (row.terminalSemicolonVariant ?? 0), 0),
    leadingExportModifierVariant: fileResults.reduce((n, row) => n + (row.leadingExportModifierVariant ?? 0), 0),
    otherSpanDifference: fileResults.reduce((n, row) => n + (row.otherSpanDifference ?? 0), 0),
    declarationKindMismatch: fileResults.reduce((n, row) => n + (row.declarationKindMismatch ?? 0), 0),
    ambiguous: fileResults.reduce((n, row) => n + (row.ambiguous ?? 0), 0), unmatched: fileResults.reduce((n, row) => n + (row.unmatched ?? 0), 0),
    missingNameOneContainer: fileResults.reduce((n, row) => n + (row.missingNameOneContainer ?? 0), 0),
    missingNameMultipleContainers: fileResults.reduce((n, row) => n + (row.missingNameMultipleContainers ?? 0), 0),
    missingNameNoContainer: fileResults.reduce((n, row) => n + (row.missingNameNoContainer ?? 0), 0),
    missingCandidateName: fileResults.reduce((n, row) => n + (row.missingCandidateName ?? 0), 0),
    unavailableFiles: fileResults.filter((row) => row.status !== 'PARSED_SOURCE_REVISION_VERIFIED').length },
  files: fileResults, canonicalAuthority: false, writesPerformed: false, productionAdmission: false, trainingEligible: false };
const outputBytes = Buffer.from(`${JSON.stringify(body, null, 2)}\n`);
if (outputBytes.length > 10 * 1024 * 1024) throw new Error('RECEIPT_EXCEEDS_10_MIB');
writeFileSync(outputPath, outputBytes, { flag: 'wx' });
console.log(JSON.stringify({ output: path.relative(repoRoot, outputPath), bytes: outputBytes.length, sha256: sha(outputBytes),
  supportedCandidateCount: body.supportedCandidateCount, parsedFileCount: body.parsedFileCount, counts: body.counts,
  canonicalAuthority: false, writesPerformed: false, productionAdmission: false, trainingEligible: false }));
