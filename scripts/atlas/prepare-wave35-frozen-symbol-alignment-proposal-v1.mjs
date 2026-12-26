import pg from 'pg';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { loadRepoEnv, resolveDatabaseUrl, REPO_ROOT } from './connection-config.mjs';

const INPUT = '.tmp/review/wave35-frozen-structural-features-v2.ndjson';
const ADMISSION_RECEIPT_PATH = 'docs/reports/workspace-revision-tournament-admission-v1.json';
const admissionReceipt = JSON.parse(readFileSync(ADMISSION_RECEIPT_PATH, 'utf8'));
const receiptWorkspaceRevision = admissionReceipt.status === 'WORKSPACE_REVISION_TOURNAMENT_ADMITTED' && admissionReceipt.authority === true
  ? admissionReceipt.workspaceRevision : null;
const outputArg = process.argv[2];
const reviewRoot = resolve(REPO_ROOT, '.tmp/review');
const outputPath = outputArg ? resolve(REPO_ROOT, outputArg) : resolve(reviewRoot, 'wave35-frozen-symbol-alignment-proposal-v1.json');
const outputRelative = relative(reviewRoot, outputPath);
if (outputRelative === '' || outputRelative.startsWith('..') || isAbsolute(outputRelative)) throw Error('OUTPUT_MUST_BE_UNDER_TMP_REVIEW');
if (resolve(dirname(outputPath)) !== reviewRoot) throw Error('OUTPUT_MUST_BE_DIRECTLY_UNDER_TMP_REVIEW');

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const inputBytes = readFileSync(INPUT);
const featureRows = inputBytes.toString('utf8').split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
const declarations = featureRows.flatMap(row => (row.declarations ?? []).map(declaration => ({
  candidateOrdinal: row.ordinal,
  candidateId: row.candidateId,
  canonicalChunkId: row.canonicalId,
  sourceRef: row.sourceRef,
  sourceRevision: row.sourceRevision,
  workspaceRevision: row.workspaceRevision,
  language: row.language,
  astObservationKey: declaration.observationKey,
  declarationName: declaration.name,
  declarationKind: declaration.kind,
  declarationNodeType: declaration.nodeType,
  byteStart: declaration.byteStart,
  byteEnd: declaration.byteEnd,
  declarationSha256: declaration.sha256,
})));
if (featureRows.length !== 2048 || declarations.length !== 9097) throw Error('FROZEN_INPUT_COUNTS_CHANGED');

const sourceCache = new Map();
const sourceValid = new Array(declarations.length).fill(false);
const sourceVerification = new Array(declarations.length);
const exportWrapperCandidates = [];
for (let i = 0; i < declarations.length; i++) {
  const row = declarations[i];
  if (!sourceCache.has(row.sourceRef)) {
    try {
      if (!row.sourceRef || row.sourceRef.includes('\\') || row.sourceRef.startsWith('/') || row.sourceRef.split('/').includes('..')) throw Error('SOURCE_PATH_INVALID');
      const path = resolve(REPO_ROOT, row.sourceRef);
      const rel = relative(REPO_ROOT, path);
      if (rel.startsWith('..') || isAbsolute(rel)) throw Error('SOURCE_PATH_OUTSIDE_REPO');
      const bytes = readFileSync(path);
      const actualSourceSha256 = `sha256:${sha(bytes)}`;
      sourceCache.set(row.sourceRef, { bytes, actualSourceSha256, sourceHashMatches: actualSourceSha256 === row.sourceRevision });
    } catch (error) {
      sourceCache.set(row.sourceRef, { bytes: null, sourceHashMatches: false, error: error.message });
    }
  }
  const source = sourceCache.get(row.sourceRef);
  let verifiedBytes = source.bytes;
  let sourceByteOrigin = source.bytes ? { kind: 'working_tree', sourceSha256: source.actualSourceSha256 } : null;
  if (source.bytes && !source.sourceHashMatches && !source.historicalBytes) {
    try {
      const commits = execFileSync('git', ['log', '--all', '--format=%H', '--', row.sourceRef], { encoding: 'utf8' })
        .split(String.fromCharCode(10)).map(commit => commit.trim()).filter(Boolean).slice(0, 256);
      for (const commit of commits) {
        const bytes = execFileSync('git', ['show', `${commit}:${row.sourceRef}`]);
        const digest = `sha256:${sha(bytes)}`;
        if (digest === row.sourceRevision) {
          source.historicalBytes = bytes;
          source.historicalCommit = commit;
          source.historicalSha256 = digest;
          break;
        }
      }
    } catch {}
  }
  if (source?.historicalBytes && `sha256:${sha(source.historicalBytes)}` === row.sourceRevision) {
    verifiedBytes = source.historicalBytes;
    sourceByteOrigin = { kind: 'git_blob', commit: source.historicalCommit, sourceSha256: source.historicalSha256 };
  }
  const validRange = Number.isSafeInteger(row.byteStart) && Number.isSafeInteger(row.byteEnd) && row.byteStart >= 0 && row.byteEnd > row.byteStart;
  sourceValid[i] = Boolean(verifiedBytes && validRange && row.byteEnd <= verifiedBytes.length && sha(verifiedBytes.subarray(row.byteStart, row.byteEnd)) === row.declarationSha256);
  if (sourceValid[i] && row.byteStart >= 7 && verifiedBytes.subarray(row.byteStart - 7, row.byteStart).toString('utf8') === 'export ') {
    exportWrapperCandidates.push({
      index: i, sourceRef: row.sourceRef, sourceRevision: row.sourceRevision,
      wrapperByteStart: row.byteStart - 7, wrapperByteEnd: row.byteEnd,
      wrapperDeclarationSha256: sha(verifiedBytes.subarray(row.byteStart - 7, row.byteEnd)),
    });
  }
  sourceVerification[i] = { sourceByteOrigin, currentSourceSha256: source?.actualSourceSha256 ?? null,
    currentSourceRevisionMatches: Boolean(source?.sourceHashMatches), historicalSourceRevisionMatches: sourceByteOrigin?.kind === 'git_blob' };
}

const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)), connectionTimeoutMillis: 5000, statement_timeout: 20000 });
const registryMatches = new Map();
const exportWrapperMatches = new Map();
const candidateWorkspaceBindings = new Map();
const admissionReceiptBindings = new Map();
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const identity = (await db.query("SELECT current_database() AS database,current_setting('transaction_read_only') AS read_only")).rows[0];
  if (identity.database !== 'legal_ai_db' || identity.read_only !== 'on') throw Error('READ_ONLY_DATABASE_REQUIRED');
  for (let offset = 0; offset < declarations.length; offset += 128) {
    const batch = declarations.slice(offset, offset + 128);
    const rows = (await db.query(`SELECT x.ordinality::int AS local_ordinal,v.symbol_version_id,v.stable_symbol_id,
        v.workspace_revision AS symbol_workspace_revision,v.upstream_node_id,v.upstream_chunk_id,v.qualified_name,
        v.declaration_hash,v.producer_revision,
        ARRAY(SELECT DISTINCT b.binding_checksum FROM public.atlas_workspace_source_bindings b
          WHERE b.canonical_source_ref=v.source_ref AND b.source_revision=v.source_revision
            AND b.workspace_revision=x.j->>'workspaceRevision' AND b.repo_id='deeds-web-app'
            AND b.binding_checksum IS NOT NULL) AS candidate_workspace_binding_checksums
      FROM jsonb_array_elements($1::jsonb) WITH ORDINALITY x(j,ordinality)
      JOIN public.atlas_symbol_versions v ON v.source_ref=x.j->>'sourceRef'
        AND v.source_revision=x.j->>'sourceRevision'
        AND v.byte_start=(x.j->>'byteStart')::bigint AND v.byte_end=(x.j->>'byteEnd')::bigint
        AND v.declaration_hash IN(x.j->>'declarationSha256','sha256:'||(x.j->>'declarationSha256'))
      JOIN public.atlas_symbol_registry s ON s.stable_symbol_id=v.stable_symbol_id AND s.status='active'`, [JSON.stringify(batch)])).rows;
    for (const row of rows) {
      const index = offset + Number(row.local_ordinal) - 1;
      registryMatches.set(index, [...(registryMatches.get(index) ?? []), row]);
    }
  }
  for (let offset = 0; offset < exportWrapperCandidates.length; offset += 128) {
    const batch = exportWrapperCandidates.slice(offset, offset + 128);
    const rows = (await db.query(`SELECT x.ordinality::int AS local_ordinal,v.symbol_version_id,v.stable_symbol_id,
        v.workspace_revision AS symbol_workspace_revision,v.upstream_node_id,v.upstream_chunk_id,v.qualified_name,
        v.byte_start,v.byte_end,v.declaration_hash,v.producer_revision
      FROM jsonb_array_elements($1::jsonb) WITH ORDINALITY x(j,ordinality)
      JOIN public.atlas_symbol_versions v ON v.source_ref=x.j->>'sourceRef'
        AND v.source_revision=x.j->>'sourceRevision'
        AND v.byte_start=(x.j->>'wrapperByteStart')::bigint AND v.byte_end=(x.j->>'wrapperByteEnd')::bigint
        AND v.declaration_hash IN(x.j->>'wrapperDeclarationSha256','sha256:'||(x.j->>'wrapperDeclarationSha256'))
      JOIN public.atlas_symbol_registry s ON s.stable_symbol_id=v.stable_symbol_id AND s.status='active'`, [JSON.stringify(batch)])).rows;
    for (const row of rows) {
      const candidate = batch[Number(row.local_ordinal) - 1];
      exportWrapperMatches.set(candidate.index, [...(exportWrapperMatches.get(candidate.index) ?? []), {
        ...row, wrapperByteStart: candidate.wrapperByteStart, wrapperByteEnd: candidate.wrapperByteEnd,
        wrapperDeclarationSha256: candidate.wrapperDeclarationSha256, prefixBytes: 'export ',
      }]);
    }
  }
  const symbolKinds = new Set(['function', 'method', 'class', 'interface', 'type']);
  const unboundSymbolCandidates = declarations.map((declaration, index) => ({ declaration, index }))
    .filter(({ declaration, index }) => sourceValid[index] && symbolKinds.has(declaration.declarationKind) && !registryMatches.has(index));
  for (let offset = 0; offset < unboundSymbolCandidates.length; offset += 128) {
    const batch = unboundSymbolCandidates.slice(offset, offset + 128).map(({ declaration }) => ({
      sourceRef: declaration.sourceRef, sourceRevision: declaration.sourceRevision, workspaceRevision: declaration.workspaceRevision,
    }));
    const rows = (await db.query(`SELECT x.ordinality::int AS local_ordinal,b.source_revision,b.workspace_revision,b.content_digest,
        b.binding_checksum,b.producer_revision,b.byte_length
      FROM jsonb_array_elements($1::jsonb) WITH ORDINALITY x(j,ordinality)
      JOIN public.atlas_workspace_source_bindings b ON b.repo_id='deeds-web-app'
        AND b.canonical_source_ref=x.j->>'sourceRef' AND b.source_revision=x.j->>'sourceRevision'
        AND b.workspace_revision=x.j->>'workspaceRevision'
        AND b.content_digest=regexp_replace(x.j->>'sourceRevision','^sha256:','')`, [JSON.stringify(batch)])).rows;
    for (const row of rows) {
      const index = unboundSymbolCandidates[offset + Number(row.local_ordinal) - 1].index;
      candidateWorkspaceBindings.set(index, [...(candidateWorkspaceBindings.get(index) ?? []), row]);
    }
  }
  if (receiptWorkspaceRevision) {
    for (let offset = 0; offset < unboundSymbolCandidates.length; offset += 128) {
      const batch = unboundSymbolCandidates.slice(offset, offset + 128).map(({ declaration }) => ({
        sourceRef: declaration.sourceRef, sourceRevision: declaration.sourceRevision, workspaceRevision: receiptWorkspaceRevision,
      }));
      const rows = (await db.query(`SELECT x.ordinality::int AS local_ordinal,b.source_revision,b.workspace_revision,b.content_digest,
          b.binding_checksum,b.producer_revision,b.byte_length
        FROM jsonb_array_elements($1::jsonb) WITH ORDINALITY x(j,ordinality)
        JOIN public.atlas_workspace_source_bindings b ON b.repo_id='deeds-web-app'
          AND b.canonical_source_ref=x.j->>'sourceRef' AND b.source_revision=x.j->>'sourceRevision'
          AND b.workspace_revision=x.j->>'workspaceRevision'
          AND b.content_digest=regexp_replace(x.j->>'sourceRevision','^sha256:','')`, [JSON.stringify(batch)])).rows;
      for (const row of rows) {
        const index = unboundSymbolCandidates[offset + Number(row.local_ordinal) - 1].index;
        admissionReceiptBindings.set(index, [...(admissionReceiptBindings.get(index) ?? []), row]);
      }
    }
  }
  await db.query('ROLLBACK');
} finally {
  await db.end();
}

const proposals = [], unmatchedDeclarations = [], ambiguousDeclarations = [], counts = { declarations: declarations.length, byteVerified: 0, exactRegistryRows: 0, uniqueContentMatches: 0,
  candidateWorkspaceBound: 0, workspaceVersionMismatch: 0, nodeIdentityMatches: 0, proposalOnly: 0, rejected: 0,
  historicalSourceBlobVerifications: sourceVerification.filter(item => item?.historicalSourceRevisionMatches).length };
const rejectedDeclarations = [];
for (let i = 0; i < declarations.length; i++) {
  if (!sourceValid[i]) {
    counts.rejected++;
    const row = declarations[i], source = sourceCache.get(row.sourceRef);
    const validRange = Number.isSafeInteger(row.byteStart) && Number.isSafeInteger(row.byteEnd) && row.byteStart >= 0 && row.byteEnd > row.byteStart;
    const reason = !source?.bytes ? (source?.error ?? 'SOURCE_BYTES_UNAVAILABLE') : !source.sourceHashMatches && !source?.historicalBytes ? 'SOURCE_REVISION_MISMATCH'
      : !validRange ? 'INVALID_BYTE_RANGE' : row.byteEnd > source.bytes.length ? 'BYTE_RANGE_OUT_OF_BOUNDS' : 'DECLARATION_SPAN_HASH_MISMATCH';
    rejectedDeclarations.push({ candidateOrdinal: row.candidateOrdinal, candidateId: row.candidateId, sourceRef: row.sourceRef,
      expectedSourceRevision: row.sourceRevision, actualSourceSha256: source?.actualSourceSha256 ?? null,
      byteStart: row.byteStart, byteEnd: row.byteEnd, declarationSha256: row.declarationSha256, reason });
    continue;
  }
  counts.byteVerified++;
  const matches = registryMatches.get(i) ?? [];
  counts.exactRegistryRows += matches.length;
  if (matches.length !== 1) {
    const bindingRows = candidateWorkspaceBindings.get(i) ?? [];
    const verifiedBindingRows = bindingRows.filter(row => row.binding_checksum && row.producer_revision
      && Number(row.byte_length) > 0 && row.source_revision === declarations[i].sourceRevision
      && row.workspace_revision === declarations[i].workspaceRevision
      && row.content_digest === declarations[i].sourceRevision.slice(7));
    const receiptBindingRows = admissionReceiptBindings.get(i) ?? [];
    const verifiedReceiptBindingRows = receiptBindingRows.filter(row => row.binding_checksum && row.producer_revision
      && Number(row.byte_length) > 0 && row.source_revision === declarations[i].sourceRevision
      && row.workspace_revision === receiptWorkspaceRevision && row.content_digest === declarations[i].sourceRevision.slice(7));
    const diagnostic = { ...declarations[i], sourceByteVerification: sourceVerification[i], exactRegistryMatchCount: matches.length,
      workspaceSourceBinding: { rows: bindingRows.length, verifiedRows: verifiedBindingRows.length,
        bindingChecksum: verifiedBindingRows.length === 1 ? verifiedBindingRows[0].binding_checksum : null,
        producerRevision: verifiedBindingRows.length === 1 ? verifiedBindingRows[0].producer_revision : null,
        byteLength: verifiedBindingRows.length === 1 ? Number(verifiedBindingRows[0].byte_length) : null,
        status: verifiedBindingRows.length === 1 ? 'EXACT_SOURCE_WORKSPACE_BINDING'
          : verifiedBindingRows.length === 0 ? 'NO_EXACT_SOURCE_WORKSPACE_BINDING' : 'AMBIGUOUS_SOURCE_WORKSPACE_BINDING' },
      admissionReceiptWorkspaceBinding: { workspaceRevision: receiptWorkspaceRevision, rows: receiptBindingRows.length,
        verifiedRows: verifiedReceiptBindingRows.length,
        bindingChecksum: verifiedReceiptBindingRows.length === 1 ? verifiedReceiptBindingRows[0].binding_checksum : null,
        producerRevision: verifiedReceiptBindingRows.length === 1 ? verifiedReceiptBindingRows[0].producer_revision : null,
        byteLength: verifiedReceiptBindingRows.length === 1 ? Number(verifiedReceiptBindingRows[0].byte_length) : null,
        status: verifiedReceiptBindingRows.length === 1 ? 'EXACT_RECEIPT_WORKSPACE_SOURCE_BINDING'
          : verifiedReceiptBindingRows.length === 0 ? 'NO_RECEIPT_WORKSPACE_SOURCE_BINDING' : 'AMBIGUOUS_RECEIPT_WORKSPACE_SOURCE_BINDING' } };
    if (matches.length === 0) {
      const wrapperRows = exportWrapperMatches.get(i) ?? [];
      unmatchedDeclarations.push({ ...diagnostic,
        reason: wrapperRows.length > 0 ? 'EXPORT_WRAPPER_BOUNDARY_MISMATCH_ONLY' : 'NO_ACTIVE_EXACT_REGISTRY_VERSION',
        exportWrapperMatchCount: wrapperRows.length,
        exportWrapperMatches: wrapperRows.map(w => ({ symbolVersionId: w.symbol_version_id, stableSymbolId: w.stable_symbol_id,
          symbolWorkspaceRevision: w.symbol_workspace_revision, wrapperByteStart: w.wrapperByteStart,
          wrapperByteEnd: w.wrapperByteEnd, wrapperDeclarationSha256: w.wrapperDeclarationSha256, prefixBytes: 'export ' })) });
    }
    else { counts.rejected++; ambiguousDeclarations.push({ ...diagnostic, matchingSymbolVersionIds: matches.map(match => match.symbol_version_id) }); }
    continue;
  }
  const match = matches[0];
  counts.uniqueContentMatches++;
  const bindingChecksums = [...new Set(match.candidate_workspace_binding_checksums ?? [])];
  const workspaceVersionMismatch = match.symbol_workspace_revision !== declarations[i].workspaceRevision;
  if (bindingChecksums.length === 1) counts.candidateWorkspaceBound++;
  if (workspaceVersionMismatch) counts.workspaceVersionMismatch++;
  const nodeIdentityMatch = Boolean(declarations[i].astObservationKey && match.upstream_node_id === declarations[i].astObservationKey);
  if (nodeIdentityMatch) counts.nodeIdentityMatches++;
  proposals.push({ ...declarations[i], sourceByteVerification: sourceVerification[i], stableSymbolId: match.stable_symbol_id, symbolVersionId: match.symbol_version_id,
    symbolWorkspaceRevision: match.symbol_workspace_revision, symbolUpstreamNodeId: match.upstream_node_id,
    symbolUpstreamChunkId: match.upstream_chunk_id, symbolQualifiedName: match.qualified_name,
    symbolProducerRevision: match.producer_revision, candidateWorkspaceBindingChecksum: bindingChecksums.length === 1 ? bindingChecksums[0] : null,
    candidateWorkspaceBindingCount: bindingChecksums.length, workspaceVersionMismatch, nodeIdentityMatch,
    treeNodeId: nodeIdentityMatch ? match.upstream_node_id : null,
    status: bindingChecksums.length === 1 ? 'PROPOSAL_ONLY_REQUIRES_WORKSPACE_VERSION_REVIEW' : 'PROPOSAL_ONLY_BINDING_AMBIGUOUS',
  });
}
counts.proposalOnly = proposals.length;
const symbolCandidateRows = unmatchedDeclarations.filter(row => ['function', 'method', 'class', 'interface', 'type'].includes(row.declarationKind));
const symbolCandidateBindingCounts = Object.fromEntries(['EXACT_SOURCE_WORKSPACE_BINDING', 'NO_EXACT_SOURCE_WORKSPACE_BINDING', 'AMBIGUOUS_SOURCE_WORKSPACE_BINDING']
  .map(status => [status, symbolCandidateRows.filter(row => row.workspaceSourceBinding?.status === status).length]));
const symbolCandidateAdmissionBindingCounts = Object.fromEntries(['EXACT_RECEIPT_WORKSPACE_SOURCE_BINDING', 'NO_RECEIPT_WORKSPACE_SOURCE_BINDING', 'AMBIGUOUS_RECEIPT_WORKSPACE_SOURCE_BINDING']
  .map(status => [status, symbolCandidateRows.filter(row => row.admissionReceiptWorkspaceBinding?.status === status).length]));
const report = { schema: 'atlas.wave35.frozen-symbol-alignment-proposal.v1', mode: 'PROPOSAL_ONLY', inputPath: INPUT,
  inputSha256: `sha256:${sha(inputBytes)}`, corpusRows: featureRows.length, corpusWorkspaceRevisions: [...new Set(featureRows.map(row => row.workspaceRevision))].sort(),
  admissionReceipt: { path: ADMISSION_RECEIPT_PATH, status: admissionReceipt.status, workspaceRevision: receiptWorkspaceRevision,
    snapshotRevision: admissionReceipt.snapshotRevision, generatedAt: admissionReceipt.generatedAt,
    trustedRuntimeAuthority: false, operatorPinPresentInCurrentShell: Boolean(process.env.ATLAS_ADMITTED_WORKSPACE_REVISION?.trim()) },
  historicalSourceFiles: [...new Set(declarations.filter((_, index) => sourceVerification[index]?.historicalSourceRevisionMatches).map(row => row.sourceRef))].sort(),
  counts: { ...counts, unmatchedDeclarations: unmatchedDeclarations.length,
    exportWrapperCandidateCount: exportWrapperCandidates.length,
    exportWrapperMatchedDeclarations: unmatchedDeclarations.filter(row => (row.exportWrapperMatchCount ?? 0) > 0).length,
    exportWrapperRegistryRows: [...exportWrapperMatches.values()].reduce((sum, list) => sum + list.length, 0) }, proposals,
  unmatchedKindCounts: Object.fromEntries([...new Set(unmatchedDeclarations.map(row => `${row.declarationKind ?? 'null'}/${row.declarationNodeType ?? 'null'}`))].sort()
    .map(key => [key, unmatchedDeclarations.filter(row => `${row.declarationKind ?? 'null'}/${row.declarationNodeType ?? 'null'}` === key).length])),
  symbolCandidateBindingCounts,
  symbolCandidateAdmissionBindingCounts,
  unmatchedSymbolCandidateProposals: symbolCandidateRows
    .map(row => ({ candidateOrdinal: row.candidateOrdinal, candidateId: row.candidateId, canonicalChunkId: row.canonicalChunkId,
      sourceRef: row.sourceRef, sourceRevision: row.sourceRevision, workspaceRevision: row.workspaceRevision, language: row.language,
      astObservationKey: row.astObservationKey, declarationName: row.declarationName, declarationKind: row.declarationKind,
      declarationNodeType: row.declarationNodeType, byteStart: row.byteStart, byteEnd: row.byteEnd,
      declarationSha256: row.declarationSha256, sourceByteVerification: row.sourceByteVerification,
      workspaceSourceBinding: row.workspaceSourceBinding, admissionReceiptWorkspaceBinding: row.admissionReceiptWorkspaceBinding,
      status: 'PROPOSAL_ONLY_REQUIRES_SYMBOL_AND_WORKSPACE_REVIEW' })),
  ambiguousDeclarations, rejectedDeclarations,
  writeAuthority: 'NONE', writesPerformed: false, canonicalAuthority: false, productionAdmission: false, trainingEligible: false };
report.proposalSha256 = `sha256:${sha(Buffer.from(JSON.stringify(proposals)))}`;
const outputBytes = JSON.stringify(report, null, 2) + '\n';
if (Buffer.byteLength(outputBytes, 'utf8') >= 10 * 1024 * 1024) throw Error('REPORT_EXCEEDS_10_MIB');
writeFileSync(outputPath, outputBytes, { flag: 'wx' });
console.log(JSON.stringify({ path: relative(REPO_ROOT, outputPath).replaceAll('\\', '/'), counts, proposalSha256: report.proposalSha256 }));
