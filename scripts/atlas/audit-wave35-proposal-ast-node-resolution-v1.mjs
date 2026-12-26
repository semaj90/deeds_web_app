import pg from 'pg';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { loadRepoEnv, resolveDatabaseUrl, REPO_ROOT } from './connection-config.mjs';

const INPUT = '.tmp/review/wave35-frozen-symbol-alignment-proposal-git-recovery-v7.json';
const reviewRoot = resolve(REPO_ROOT, '.tmp/review');
const outputName = process.argv[2] ?? 'wave35-proposal-ast-node-resolution-v4.json';
const output = resolve(reviewRoot, outputName);
const outputRel = relative(reviewRoot, output);
if (!outputName.endsWith('.json') || outputRel.startsWith('..') || isAbsolute(outputRel) || resolve(dirname(output)) !== reviewRoot) throw Error('OUTPUT_MUST_BE_DIRECTLY_UNDER_TMP_REVIEW');
const inputBytes = readFileSync(resolve(REPO_ROOT, INPUT));
const proposal = JSON.parse(inputBytes.toString('utf8'));
if (proposal.canonicalAuthority !== false || proposal.writesPerformed !== false || proposal.productionAdmission !== false) throw Error('INPUT_NOT_PROPOSAL_ONLY');
const admittedWorkspaceRevision = proposal.admissionReceipt?.workspaceRevision;
if (proposal.admissionReceipt?.status !== 'WORKSPACE_REVISION_TOURNAMENT_ADMITTED' || !/^sha256:[0-9a-f]{64}$/.test(admittedWorkspaceRevision ?? '')) throw Error('ADMITTED_WORKSPACE_RECEIPT_REQUIRED');
const rows = proposal.unmatchedSymbolCandidateProposals;
if (!Array.isArray(rows) || rows.length !== 604) throw Error('EXPECTED_604_UNMATCHED_SYMBOL_CANDIDATES');
const client = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)), connectionTimeoutMillis: 5000, statement_timeout: 20000 });
const matches = [];
const containers = [];
await client.connect();
try {
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const identity = (await client.query("SELECT current_database() AS database,current_setting('transaction_read_only') AS read_only")).rows[0];
  if (identity.database !== 'legal_ai_db' || identity.read_only !== 'on') throw Error('READ_ONLY_DATABASE_REQUIRED');
  for (let offset = 0; offset < rows.length; offset += 100) {
    const batch = rows.slice(offset, offset + 100).map((r) => ({
      sourceRef: r.sourceRef,
      sourceRevision: String(r.sourceRevision),
      byteStart: r.byteStart,
      byteEnd: r.byteEnd,
      declarationSha256: r.declarationSha256,
      declarationName: r.declarationName,
      declarationKind: r.declarationKind,
    }));
    const result = await client.query(`SELECT x.ordinality::int AS local_ordinal,
        a.tree_node_id,a.relative_path,a.source_revision,a.start_byte,a.end_byte,a.node_kind,a.qualified_symbol,
        a.normalized_node_hash,a.workspace_id,
        count(DISTINCT b.binding_checksum)::int AS admitted_binding_count,
        array_agg(DISTINCT b.binding_checksum) FILTER (WHERE b.binding_checksum IS NOT NULL) AS admitted_binding_checksums,
        array_agg(DISTINCT b.producer_revision) FILTER (WHERE b.producer_revision IS NOT NULL) AS admitted_binding_producers
      FROM jsonb_array_elements($1::jsonb) WITH ORDINALITY x(j,ordinality)
      JOIN public.atlas_ast_nodes a
        ON replace(a.relative_path,'\\','/') = regexp_replace(x.j->>'sourceRef','^sveltekit-frontend/','')
       AND a.source_revision = x.j->>'sourceRevision'
       AND a.start_byte = (x.j->>'byteStart')::bigint
       AND a.end_byte = (x.j->>'byteEnd')::bigint
      LEFT JOIN public.atlas_workspace_source_bindings b
        ON b.repo_id='deeds-web-app'
       AND b.canonical_source_ref=x.j->>'sourceRef'
       AND b.source_revision=x.j->>'sourceRevision'
       AND b.workspace_revision=$2
       AND b.content_digest=regexp_replace(x.j->>'sourceRevision','^sha256:','')
       AND b.binding_checksum IS NOT NULL
      GROUP BY x.ordinality,a.tree_node_id,a.relative_path,a.source_revision,a.start_byte,a.end_byte,a.node_kind,a.qualified_symbol,
        a.normalized_node_hash,a.workspace_id
      ORDER BY x.ordinality,a.tree_node_id`, [JSON.stringify(batch), admittedWorkspaceRevision]);
    for (const row of result.rows) matches.push({ index: offset + Number(row.local_ordinal) - 1, ...row });
  }
  const exactIndexes = new Set(matches.map((row) => row.index));
  const missingRows = rows.map((row, index) => ({ row, index })).filter(({ index }) => !exactIndexes.has(index));
  for (let offset = 0; offset < missingRows.length; offset += 100) {
    const batch = missingRows.slice(offset, offset + 100).map(({ row }) => ({ sourceRef: row.sourceRef, sourceRevision: row.sourceRevision,
      byteStart: row.byteStart, byteEnd: row.byteEnd }));
    const result = await client.query(`SELECT x.ordinality::int AS local_ordinal,
        count(a.tree_node_id)::int AS containing_count,
        array_agg(jsonb_build_object('treeNodeId',a.tree_node_id,'nodeKind',a.node_kind,'qualifiedSymbol',a.qualified_symbol,
          'startByte',a.start_byte,'endByte',a.end_byte) ORDER BY (a.end_byte-a.start_byte),a.tree_node_id)
          FILTER (WHERE a.tree_node_id IS NOT NULL) AS containing_nodes
      FROM jsonb_array_elements($1::jsonb) WITH ORDINALITY x(j,ordinality)
      LEFT JOIN public.atlas_ast_nodes a
        ON replace(a.relative_path,'\\','/') = regexp_replace(x.j->>'sourceRef','^sveltekit-frontend/','')
       AND a.source_revision = x.j->>'sourceRevision'
       AND a.start_byte <= (x.j->>'byteStart')::bigint
       AND a.end_byte >= (x.j->>'byteEnd')::bigint
       AND NOT (a.start_byte = (x.j->>'byteStart')::bigint AND a.end_byte = (x.j->>'byteEnd')::bigint)
      GROUP BY x.ordinality ORDER BY x.ordinality`, [JSON.stringify(batch)]);
    for (const row of result.rows) containers.push({ index: missingRows[offset + Number(row.local_ordinal) - 1].index,
      count: Number(row.containing_count), nodes: row.containing_nodes ?? [] });
  }
  await client.query('ROLLBACK');
} finally { await client.end(); }

const grouped = new Map();
for (const row of matches) (grouped.get(row.index) ?? grouped.set(row.index, []).get(row.index)).push(row);
const containerByIndex = new Map(containers.map((row) => [row.index, row]));
const exact = [...grouped.entries()].map(([index, nodes]) => ({ proposalIndex: index, candidateOrdinal: rows[index].candidateOrdinal, candidateId: rows[index].candidateId,
  sourceRef: rows[index].sourceRef, sourceRevision: rows[index].sourceRevision, byteStart: rows[index].byteStart, byteEnd: rows[index].byteEnd,
    declarationSha256: rows[index].declarationSha256, declarationName: rows[index].declarationName, declarationKind: rows[index].declarationKind,
    nodes: nodes.map(({ tree_node_id, relative_path, source_revision, start_byte, end_byte, node_kind, qualified_symbol, normalized_node_hash, workspace_id }) =>
    ({ treeNodeId: tree_node_id, relativePath: relative_path, sourceRevision: source_revision, byteStart: Number(start_byte), byteEnd: Number(end_byte), nodeKind: node_kind,
      qualifiedSymbol: qualified_symbol, normalizedNodeHash: normalized_node_hash, workspaceId: workspace_id,
      admittedBindingCount: Number(nodes[0].admitted_binding_count), admittedBindingChecksums: nodes[0].admitted_binding_checksums ?? [],
      admittedBindingProducers: nodes[0].admitted_binding_producers ?? [] })),
  status: nodes.length !== 1 ? 'AMBIGUOUS_AST_NODE_MATCH' : nodes[0].qualified_symbol !== rows[index].declarationName || nodes[0].node_kind !== rows[index].declarationKind
    ? 'AST_NODE_NAME_OR_KIND_MISMATCH' : Number(nodes[0].admitted_binding_count) === 1
    ? 'EXACT_AST_NODE_AND_WORKSPACE_BINDING_PROPOSAL' : 'EXACT_AST_NODE_WITHOUT_UNIQUE_ADMITTED_BINDING' }));
const body = { schema: 'atlas.wave35-proposal-ast-node-resolution.v1', mode: 'READ_ONLY_PROPOSAL', inputPath: INPUT,
  inputSha256: createHash('sha256').update(inputBytes).digest('hex'), candidateCount: rows.length, exactSpanNodeMatches: exact.length,
  ambiguousMatches: exact.filter((r) => r.nodes.length > 1).length, noMatch: rows.length - exact.length,
  admittedWorkspaceRevision, trustedRuntimeAuthority: proposal.admissionReceipt.trustedRuntimeAuthority === true,
  operatorPinPresentInCurrentShell: proposal.admissionReceipt.operatorPinPresentInCurrentShell === true,
  exactNodeAndSingleBinding: exact.filter((r) => r.status === 'EXACT_AST_NODE_AND_WORKSPACE_BINDING_PROPOSAL').length,
  exactNodeMissingOrAmbiguousBinding: exact.filter((r) => r.status === 'EXACT_AST_NODE_WITHOUT_UNIQUE_ADMITTED_BINDING').length,
  exactNodeNameOrKindMismatch: exact.filter((r) => r.status === 'AST_NODE_NAME_OR_KIND_MISMATCH').length,
  astGenerationColumnPresent: false,
  containingNodeCountsForExactNodeMisses: {
    unique: containers.filter((row) => row.count === 1).length,
    ambiguous: containers.filter((row) => row.count > 1).length,
    none: containers.filter((row) => row.count === 0).length,
    rows: containers.map((row) => ({ candidateOrdinal: rows[row.index].candidateOrdinal, candidateId: rows[row.index].candidateId,
      sourceRef: rows[row.index].sourceRef, byteStart: rows[row.index].byteStart, byteEnd: rows[row.index].byteEnd, count: row.count, nodes: row.nodes })),
  },
  matches: exact, canonicalAuthority: false, writesPerformed: false, productionAdmission: false, trainingEligible: false };
const digest = createHash('sha256').update(JSON.stringify(body)).digest('hex');
const receipt = { ...body, proposalSha256: `sha256:${digest}` };
const bytes = Buffer.from(`${JSON.stringify(receipt, null, 2)}\n`);
if (bytes.length > 10 * 1024 * 1024) throw Error('RECEIPT_EXCEEDS_10_MIB');
writeFileSync(output, bytes, { flag: 'wx' });
console.log(JSON.stringify({ output: relative(REPO_ROOT, output), bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), candidateCount: rows.length,
  exactSpanNodeMatches: receipt.exactSpanNodeMatches, exactNodeAndSingleBinding: receipt.exactNodeAndSingleBinding,
  exactNodeMissingOrAmbiguousBinding: receipt.exactNodeMissingOrAmbiguousBinding, exactNodeNameOrKindMismatch: receipt.exactNodeNameOrKindMismatch,
  containingNodeCountsForExactNodeMisses: { unique: receipt.containingNodeCountsForExactNodeMisses.unique,
    ambiguous: receipt.containingNodeCountsForExactNodeMisses.ambiguous, none: receipt.containingNodeCountsForExactNodeMisses.none },
  ambiguousMatches: receipt.ambiguousMatches, noMatch: receipt.noMatch,
  trustedRuntimeAuthority: receipt.trustedRuntimeAuthority, operatorPinPresentInCurrentShell: receipt.operatorPinPresentInCurrentShell,
  astGenerationColumnPresent: receipt.astGenerationColumnPresent,
  canonicalAuthority: false, writesPerformed: false, productionAdmission: false, trainingEligible: false }, null, 2));
