import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../..');
const inputPath = '.tmp/review/wave35-frozen-symbol-alignment-proposal-git-recovery-v7.json';
const inputBytes = readFileSync(path.join(root, inputPath));
const proposal = JSON.parse(inputBytes.toString('utf8'));
if (proposal.canonicalAuthority !== false || proposal.writesPerformed !== false || proposal.productionAdmission !== false) throw new Error('INPUT_NOT_PROPOSAL_ONLY');
const workspaceRevision = proposal.admissionReceipt?.workspaceRevision;
if (!/^sha256:[a-f0-9]{64}$/.test(workspaceRevision ?? '')) throw new Error('WORKSPACE_REVISION_INVALID');
const snapshotRevision = proposal.admissionReceipt?.snapshotRevision;
if (!/^sha256:[a-f0-9]{64}$/.test(snapshotRevision ?? '')) throw new Error('SNAPSHOT_REVISION_INVALID');
const snapshotRoot = path.join(root, '.tmp/workspace-source-snapshots', snapshotRevision.slice(7));
const outputPath = path.join(root, '.tmp/review/wave35-native-language-source-parser-alignment-v1.json');
const languageByExtension = new Map([['.go', 'go'], ['.cc', 'cpp'], ['.rs', 'rust']]);
const candidates = proposal.unmatchedSymbolCandidateProposals.filter((row) => languageByExtension.has(path.extname(row.sourceRef).toLowerCase()));
const byFile = new Map();
for (const row of candidates) (byFile.get(row.sourceRef) ?? byFile.set(row.sourceRef, []).get(row.sourceRef)).push(row);
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const baseUrl = 'http://127.0.0.1:8095';
const healthResponse = await fetch(`${baseUrl}/health`, { signal: AbortSignal.timeout(5000) });
if (!healthResponse.ok) throw new Error(`SIDECAR_HEALTH_HTTP_${healthResponse.status}`);
const healthText = await healthResponse.text();
if (healthText.length > 32_768) throw new Error('SIDECAR_HEALTH_RESPONSE_TOO_LARGE');
const health = JSON.parse(healthText);
const files = [];
for (const [sourceRef, rows] of byFile) {
  const absolute = path.resolve(snapshotRoot, ...sourceRef.split('/'));
  const relativeToSnapshot = path.relative(snapshotRoot, absolute);
  if (relativeToSnapshot.startsWith('..') || path.isAbsolute(relativeToSnapshot)) throw new Error('SOURCE_REF_ESCAPES_SNAPSHOT');
  let bytes;
  try { bytes = readFileSync(absolute); }
  catch { files.push({ sourceRef, status: 'SOURCE_MISSING', candidateCount: rows.length, rows: [] }); continue; }
  const sourceRevision = `sha256:${sha(bytes)}`;
  if (rows.some((row) => row.sourceRevision !== sourceRevision)) {
    files.push({ sourceRef, status: 'SOURCE_REVISION_MISMATCH', actualRevision: sourceRevision, candidateCount: rows.length, rows: [] });
    continue;
  }
  const language = languageByExtension.get(path.extname(sourceRef).toLowerCase());
  const response = await fetch(`${baseUrl}/ast/chunk`, { method: 'POST', headers: { 'content-type': 'application/json' },
    signal: AbortSignal.timeout(30_000), body: JSON.stringify({ source: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes), language,
      filePath: sourceRef, sourceRef, sourceRevision, workspaceRevision }) });
  const responseText = await response.text();
  if (responseText.length > 2 * 1024 * 1024) throw new Error('AST_RESPONSE_TOO_LARGE');
  if (!response.ok) throw new Error(`AST_HTTP_${response.status}:${sourceRef}`);
  const parsed = JSON.parse(responseText);
  if (parsed.schema !== 'atlas.ast.evidence.v1' || parsed.source_revision !== sourceRevision || parsed.source_ref !== sourceRef
      || parsed.workspace_revision !== workspaceRevision || parsed.scan_completeness !== 'COMPLETE'
      || parsed.error_tag || parsed.scan_failure) throw new Error(`AST_IDENTITY_OR_COMPLETENESS_REFUSAL:${sourceRef}`);
  for (const chunk of parsed.chunks ?? []) {
    if (!Number.isSafeInteger(chunk.start_byte) || !Number.isSafeInteger(chunk.end_byte) || chunk.start_byte < 0
        || chunk.end_byte <= chunk.start_byte || chunk.end_byte > bytes.length) throw new Error(`AST_SPAN_INVALID:${sourceRef}`);
    new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(chunk.start_byte, chunk.end_byte));
  }
  const observations = rows.map((row) => {
    if (typeof row.declarationName !== 'string' || row.declarationName.length === 0) {
      return { candidateOrdinal: row.candidateOrdinal, candidateId: row.candidateId, declarationName: row.declarationName ?? null,
        declarationKind: row.declarationKind, status: 'CANDIDATE_NAME_MISSING', candidateSpan: { startByte: row.byteStart, endByte: row.byteEnd }, parserSpans: [] };
    }
    const expectedKind = row.declarationKind.toLowerCase();
    const named = (parsed.chunks ?? []).filter((chunk) => chunk.name === row.declarationName && String(chunk.kind).toLowerCase() === expectedKind);
    const exact = named.filter((chunk) => chunk.start_byte === row.byteStart && chunk.end_byte === row.byteEnd);
    const parserSpans = named.map((chunk) => ({ nodeType: chunk.node_type, kind: chunk.kind, startByte: chunk.start_byte, endByte: chunk.end_byte,
      declarationSha256: sha(bytes.subarray(chunk.start_byte, chunk.end_byte)) }));
    const status = exact.length === 1 ? 'EXACT_SOURCE_AST_SPAN' : exact.length > 1 ? 'AMBIGUOUS_EXACT_SOURCE_AST_SPAN'
      : named.length > 1 ? 'AMBIGUOUS_SOURCE_AST_NAME_KIND' : named.length === 1 ? 'SOURCE_AST_SPAN_DIFFERENCE' : 'NO_SOURCE_AST_NAME_KIND_MATCH';
    return { candidateOrdinal: row.candidateOrdinal, candidateId: row.candidateId, declarationName: row.declarationName,
      declarationKind: row.declarationKind, candidateSpan: { startByte: row.byteStart, endByte: row.byteEnd }, status, parserSpans };
  });
  files.push({ sourceRef, language, sourceRevision, status: 'PARSER_RESPONSE_REVISION_VERIFIED', engine: parsed.engine,
    engineVersion: parsed.engine_version, syntaxStatus: parsed.syntax_status, scanCompleteness: parsed.scan_completeness,
    chunkCount: parsed.chunks?.length ?? 0, candidateCount: rows.length,
    exact: observations.filter((row) => row.status === 'EXACT_SOURCE_AST_SPAN').length,
    namedSpanDifference: observations.filter((row) => row.status === 'SOURCE_AST_SPAN_DIFFERENCE').length,
    unmatched: observations.filter((row) => row.status === 'NO_SOURCE_AST_NAME_KIND_MATCH').length,
    missingCandidateName: observations.filter((row) => row.status === 'CANDIDATE_NAME_MISSING').length, rows: observations });
}
const body = { schema: 'atlas.wave35.native-language-source-parser-alignment.v1', mode: 'READ_ONLY_PROPOSAL', inputPath,
  inputSha256: sha(inputBytes), snapshotRevision, workspaceRevision, sidecar: { baseUrl, healthStatus: health.status ?? null, healthResponseSha256: sha(Buffer.from(healthText)),
    route: 'POST /ast/chunk' }, candidateCount: candidates.length, parsedFileCount: files.filter((file) => file.status === 'PARSER_RESPONSE_REVISION_VERIFIED').length,
  counts: { exact: files.reduce((n, file) => n + (file.exact ?? 0), 0), namedSpanDifference: files.reduce((n, file) => n + (file.namedSpanDifference ?? 0), 0),
    unmatched: files.reduce((n, file) => n + (file.unmatched ?? 0), 0), missingCandidateName: files.reduce((n, file) => n + (file.missingCandidateName ?? 0), 0),
    unavailableFiles: files.filter((file) => file.status !== 'PARSER_RESPONSE_REVISION_VERIFIED').length },
  files, canonicalAuthority: false, writesPerformed: false, productionAdmission: false, trainingEligible: false };
const outputBytes = Buffer.from(`${JSON.stringify(body, null, 2)}\n`);
if (outputBytes.length > 10 * 1024 * 1024) throw new Error('RECEIPT_EXCEEDS_10_MIB');
writeFileSync(outputPath, outputBytes, { flag: 'wx' });
console.log(JSON.stringify({ output: path.relative(root, outputPath), bytes: outputBytes.length, sha256: sha(outputBytes), candidateCount: body.candidateCount,
  parsedFileCount: body.parsedFileCount, counts: body.counts, canonicalAuthority: false, writesPerformed: false, productionAdmission: false, trainingEligible: false }));
