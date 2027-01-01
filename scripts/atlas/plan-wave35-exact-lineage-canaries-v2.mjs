import pg from 'pg';
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import { loadRepoEnv, resolveDatabaseUrl, REPO_ROOT } from './connection-config.mjs';
import { verifyExactLineageCanaryMemberV1 } from './lib/packet-workspace-rebind-proposal-v1.mjs';
import { resolveUniqueExactSourcePathV1 } from './lib/exact-source-path-resolution-v1.mjs';

const workspace = process.argv[2], repo = process.argv[3];
if (!/^sha256:[a-f0-9]{64}$/.test(workspace ?? '') || !repo) throw Error('WORKSPACE_AND_REPO_REQUIRED');
const output = process.argv[4] ?? '.tmp/review/wave35-exact-lineage-canaries-v2.json';
const sha = b => 'sha256:' + createHash('sha256').update(b).digest('hex');
const normalizeDigest = value => typeof value === 'string' ? value.replace(/^sha256:/i, '').toLowerCase() : '';
const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)),
  connectionTimeoutMillis: 5000, statement_timeout: 20000 });
const proposals = [], rejected = [];
try {
  await db.connect();
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const database = (await db.query(`SELECT current_database() AS database, current_user AS role,
    current_schema() AS schema, current_setting('search_path') AS search_path,
    current_setting('transaction_read_only') AS read_only, version()`)).rows[0];
  const preflight = (await db.query(`WITH scoped AS MATERIALIZED (
    SELECT p.packet_key, p.source_ref, p.source_revision, p.workspace_revision_key, p.lineage_binding_checksum
    FROM public.atlas_packets p WHERE p.workspace_revision_key=$1
  ) SELECT count(*)::int AS packets_at_workspace_revision,
      count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM public.atlas_packet_chunk_lineage l
        WHERE l.packet_key=s.packet_key))::int AS packets_without_lineage,
      count(*) FILTER (WHERE nullif(btrim(s.packet_key), '') IS NULL)::int AS rows_without_packet_key,
      count(*) FILTER (WHERE EXISTS (SELECT 1 FROM public.atlas_workspace_source_bindings b
        WHERE b.repo_id=$2 AND b.canonical_source_ref=s.source_ref AND b.source_revision=s.source_revision
          AND b.workspace_revision=s.workspace_revision_key AND b.binding_checksum IS NOT NULL))::int AS packets_with_exact_workspace_binding,
      count(*) FILTER (WHERE EXISTS (SELECT 1 FROM public.atlas_workspace_source_bindings b
        JOIN public.codebase_chunk_index c ON c.source_ref=b.canonical_source_ref
          AND c.source_revision=b.source_revision AND c.workspace_revision=b.workspace_revision
        WHERE b.repo_id=$2 AND b.canonical_source_ref=s.source_ref AND b.source_revision=s.source_revision
          AND b.workspace_revision=s.workspace_revision_key AND b.binding_checksum IS NOT NULL
        AND c.lineage_binding_checksum=s.lineage_binding_checksum))::int AS packets_with_matching_chunk_binding,
      count(*) FILTER (WHERE EXISTS (SELECT 1 FROM public.codebase_chunk_index c
        WHERE c.source_ref=s.source_ref AND c.source_revision=s.source_revision))::int AS packets_with_source_revision_chunks,
      count(*) FILTER (WHERE EXISTS (SELECT 1 FROM public.codebase_chunk_index c
        WHERE c.source_ref=s.source_ref AND c.source_revision=s.source_revision
          AND c.lineage_binding_checksum=s.lineage_binding_checksum))::int AS packets_with_source_revision_checksum_match,
      count(*) FILTER (WHERE coalesce(s.lineage_binding_checksum,'') <> '')::int AS packets_with_packet_binding_checksum,
      (SELECT count(*)::int FROM public.atlas_workspace_source_bindings b
        WHERE b.repo_id=$2 AND b.workspace_revision=$1) AS workspace_source_bindings,
      (SELECT count(*)::int FROM public.codebase_chunk_index c
        WHERE c.workspace_revision=$1) AS code_chunks_at_workspace_revision
    FROM scoped s`, [workspace, repo])).rows[0];
  // Each missing-membership packet is counted once, using its furthest exact identity match.
  const dispositions = (await db.query(`WITH scoped AS MATERIALIZED (
    SELECT p.packet_key, p.source_ref, p.source_revision, p.workspace_revision_key, p.lineage_binding_checksum
    FROM public.atlas_packets p WHERE p.workspace_revision_key = $1
      AND NOT EXISTS (SELECT 1 FROM public.atlas_packet_chunk_lineage l WHERE l.packet_key = p.packet_key)
  ), classified AS (
    SELECT CASE
      WHEN nullif(btrim(s.packet_key), '') IS NULL THEN 'PACKET_KEY_MISSING'
      WHEN s.source_ref IS NULL OR s.source_revision IS NULL THEN 'PACKET_SOURCE_IDENTITY_MISSING'
      WHEN b.binding_count = 0 THEN 'EXACT_SOURCE_BINDING_MISSING'
      WHEN b.binding_count <> 1 THEN 'SOURCE_BINDING_AMBIGUOUS'
      WHEN NOT EXISTS (SELECT 1 FROM public.codebase_chunk_index c WHERE c.source_ref = s.source_ref)
        THEN 'CHUNK_SOURCE_ABSENT'
      WHEN NOT c.exact_source THEN 'CHUNK_SOURCE_REVISION_MISMATCH'
      WHEN NOT c.exact_workspace THEN 'CHUNK_WORKSPACE_REVISION_MISMATCH'
      WHEN NOT c.exact_checksum THEN 'CHUNK_BINDING_CHECKSUM_MISMATCH'
      ELSE 'CHUNK_BINDING_MATCH_REQUIRES_PRODUCER_READBACK'
    END AS disposition
    FROM scoped s
    CROSS JOIN LATERAL (
      SELECT count(*) AS binding_count FROM public.atlas_workspace_source_bindings b
      WHERE b.repo_id = $2 AND b.canonical_source_ref = s.source_ref
        AND b.source_revision = s.source_revision AND b.workspace_revision = s.workspace_revision_key
        AND b.binding_checksum IS NOT NULL
    ) b
    CROSS JOIN LATERAL (
      SELECT count(*) > 0 AS exact_source,
        coalesce(bool_or(c.workspace_revision = s.workspace_revision_key), false) AS exact_workspace,
        coalesce(bool_or(c.workspace_revision = s.workspace_revision_key
          AND c.lineage_binding_checksum = s.lineage_binding_checksum), false) AS exact_checksum
      FROM public.codebase_chunk_index c WHERE c.source_ref = s.source_ref AND c.source_revision = s.source_revision
    ) c
  ) SELECT disposition, count(*)::int AS packets FROM classified GROUP BY disposition ORDER BY disposition`,
  [workspace, repo])).rows;
  if (dispositions.reduce((total, row) => total + row.packets, 0) !== preflight.packets_without_lineage) {
    throw new Error('LINEAGE_DISPOSITION_ACCOUNTING_MISMATCH');
  }
  // Bound complete packet memberships before fetching content. Small packets
  // avoid the historical first-packet fanout exhausting the canary budget.
  const rows = (await db.query(`WITH eligible AS MATERIALIZED (
    SELECT p.packet_key, p.source_ref, p.source_revision, p.workspace_revision_key,
      p.workspace_id, p.content_hash, p.lineage_binding_checksum, p.lineage_producer_revision AS packet_producer_revision
    FROM public.atlas_packets p
    WHERE p.workspace_revision_key=$1 AND NOT EXISTS (
      SELECT 1 FROM public.atlas_packet_chunk_lineage l WHERE l.packet_key=p.packet_key)
    AND nullif(btrim(p.packet_key), '') IS NOT NULL
    AND EXISTS (SELECT 1 FROM public.atlas_workspace_source_bindings b
      WHERE b.canonical_source_ref=p.source_ref AND b.source_revision=p.source_revision
        AND b.workspace_revision=p.workspace_revision_key AND b.repo_id=$2 AND b.binding_checksum IS NOT NULL)
  ), bounded AS MATERIALIZED (
    SELECT p.packet_key FROM eligible p JOIN public.codebase_chunk_index c
      ON c.source_ref=p.source_ref AND c.source_revision=p.source_revision
        AND c.workspace_revision=p.workspace_revision_key
    GROUP BY p.packet_key HAVING count(*) BETWEEN 1 AND 64
    ORDER BY count(*),p.packet_key LIMIT 128
  )
  SELECT p.*, c.id AS chunk_row_id,c.chunk_id,c.content,c.content_hash AS chunk_hash,
    c.source_ref AS chunk_source_ref,c.source_revision AS chunk_source_revision,c.workspace_revision AS chunk_workspace_revision,
    c.relative_path,c.file_content_hash,c.representation_revision,
    c.lineage_binding_checksum AS chunk_binding_checksum,c.lineage_producer_revision AS chunk_producer_revision,
    c.metadata->'source_span' AS source_span,c.metadata->>'extraction_recipe_revision' AS extraction_recipe_revision,
    b.binding_checksum,b.content_digest,b.producer_revision,b.byte_length
  FROM bounded k JOIN eligible p USING(packet_key)
  JOIN public.codebase_chunk_index c ON c.source_ref=p.source_ref AND c.source_revision=p.source_revision
    AND c.workspace_revision=p.workspace_revision_key
  JOIN public.atlas_workspace_source_bindings b ON b.canonical_source_ref=p.source_ref
    AND b.source_revision=p.source_revision AND b.workspace_revision=p.workspace_revision_key AND b.repo_id=$2
  ORDER BY p.packet_key,c.chunk_id LIMIT 1025`, [workspace, repo])).rows;
  if (rows.length > 1024) throw Error('MEMBERSHIP_BOUND');
  const root = realpathSync(REPO_ROOT);
  const packetSources = (await db.query(`SELECT p.source_ref, p.source_revision,
      b.content_digest, count(DISTINCT p.packet_key)::int AS packet_count
    FROM public.atlas_packets p
    JOIN public.atlas_workspace_source_bindings b ON b.canonical_source_ref=p.source_ref
      AND b.source_revision=p.source_revision AND b.workspace_revision=p.workspace_revision_key
      AND b.repo_id=$2 AND b.binding_checksum IS NOT NULL
    WHERE p.workspace_revision_key=$1 AND NOT EXISTS (
      SELECT 1 FROM public.atlas_packet_chunk_lineage l WHERE l.packet_key=p.packet_key)
      AND nullif(btrim(p.packet_key), '') IS NOT NULL
    GROUP BY p.source_ref,p.source_revision,b.content_digest
    ORDER BY p.source_ref,p.source_revision LIMIT 2048`, [workspace, repo])).rows;
  const sourceVerification = { uniqueSourceBindings: packetSources.length,
    sourceRevisionMatches: 0, bindingContentDigestMatches: 0, exactLocalSourceBytes: 0,
    sourceBytesMissing: 0, sourceBytesDrifted: 0, revisionBindingDigestDisagreements: 0,
    invalidSourcePaths: 0, ambiguousLocalPaths: 0, exactSourceRefs: [], examples: [], issueExamples: [] };
  const recordSourceIssue = (issue) => {
    if (sourceVerification.issueExamples.length < 24) sourceVerification.issueExamples.push(issue);
  };
  for (const source of packetSources) {
    const sourceRef = source.source_ref;
    if (!sourceRef || sourceRef.includes('\\') || sourceRef.split('/').includes('..') ||
        sourceRef.startsWith('/') || /^[A-Za-z]:/.test(sourceRef)) {
      sourceVerification.invalidSourcePaths++;
      recordSourceIssue({ sourceRef, packetCount: source.packet_count, status: 'INVALID_SOURCE_PATH' });
      continue;
    }
    const matches = [];
    for (const prefix of ['', 'sveltekit-frontend']) {
      try {
        const path = realpathSync(resolve(root, prefix, sourceRef));
        const rel = relative(root, path);
        if (rel.startsWith('..') || isAbsolute(rel) || matches.some(m => m.path === path)) continue;
        matches.push({ path, bytes: readFileSync(path) });
      } catch { /* A missing or unreadable source is classified below. */ }
    }
    if (!matches.length) {
      sourceVerification.sourceBytesMissing++;
      recordSourceIssue({ sourceRef, packetCount: source.packet_count, status: 'SOURCE_BYTES_MISSING' });
      continue;
    }
    if (matches.length > 1) {
      const resolution = resolveUniqueExactSourcePathV1(matches, source.source_revision, source.content_digest);
      if (resolution.status === 'UNIQUE_EXACT_SOURCE') {
        matches.splice(0, matches.length, resolution.candidate);
      }
    }
    if (matches.length !== 1) {
      sourceVerification.ambiguousLocalPaths++;
      if (sourceVerification.examples.length < 12) sourceVerification.examples.push({
        sourceRef, packetCount: source.packet_count,
        localCandidates: matches.map(m => relative(root, m.path).replaceAll('\\', '/')),
        status: 'AMBIGUOUS_LOCAL_PATH', exactDigestMatchCount: resolveUniqueExactSourcePathV1(matches, source.source_revision, source.content_digest).exactMatches
      });
      recordSourceIssue({ sourceRef, packetCount: source.packet_count,
        localCandidates: matches.map(m => relative(root, m.path).replaceAll('\\', '/')),
        exactDigestMatchCount: resolveUniqueExactSourcePathV1(matches, source.source_revision, source.content_digest).exactMatches,
        status: 'AMBIGUOUS_LOCAL_PATH' });
      continue;
    }
    const digest = sha(matches[0].bytes);
    const digestHex = normalizeDigest(digest);
    const sourceRevisionMatches = digestHex === normalizeDigest(source.source_revision);
    const bindingContentDigestMatches = digestHex === normalizeDigest(source.content_digest);
    if (sourceRevisionMatches) sourceVerification.sourceRevisionMatches++;
    if (bindingContentDigestMatches) sourceVerification.bindingContentDigestMatches++;
    if (normalizeDigest(source.source_revision) !== normalizeDigest(source.content_digest)) sourceVerification.revisionBindingDigestDisagreements++;
    if (sourceRevisionMatches && bindingContentDigestMatches) {
      sourceVerification.exactLocalSourceBytes++;
      sourceVerification.exactSourceRefs.push({
        sourceRef,
        resolvedPath: relative(root, matches[0].path).replaceAll('\\', '/'),
        sourceRevision: source.source_revision,
        packetCount: source.packet_count
      });
      if (sourceVerification.examples.length < 12) sourceVerification.examples.push({
        sourceRef, sourceRevision: source.source_revision, packetCount: source.packet_count,
        status: 'EXACT_SOURCE_BYTES'
      });
    } else if (sourceRevisionMatches) {
      const issue = {
        sourceRef, sourceRevision: source.source_revision, bindingContentDigest: source.content_digest,
        observedDigest: digest, packetCount: source.packet_count,
        status: 'SOURCE_REVISION_MATCH_BINDING_DIGEST_MISMATCH'
      };
      recordSourceIssue(issue);
      if (sourceVerification.examples.length < 12) sourceVerification.examples.push(issue);
    } else if (bindingContentDigestMatches) {
      const issue = {
        sourceRef, sourceRevision: source.source_revision, bindingContentDigest: source.content_digest,
        observedDigest: digest, packetCount: source.packet_count,
        status: 'BINDING_DIGEST_MATCH_SOURCE_REVISION_MISMATCH'
      };
      recordSourceIssue(issue);
      if (sourceVerification.examples.length < 12) sourceVerification.examples.push(issue);
    } else {
      sourceVerification.sourceBytesDrifted++;
      const issue = {
        sourceRef, sourceRevision: source.source_revision, observedDigest: digest,
        packetCount: source.packet_count, status: 'SOURCE_BYTES_DRIFTED'
      };
      recordSourceIssue(issue);
      if (sourceVerification.examples.length < 12) sourceVerification.examples.push(issue);
    }
  }
  for (const [packetKey, members] of Map.groupBy(rows, r => r.packet_key)) {
    if (proposals.length === 8) break;
    const p = members[0];
    try {
      if (!p.workspace_id || !p.binding_checksum || !p.producer_revision || !p.lineage_binding_checksum ||
          p.content_digest?.replace(/^sha256:/, '') !== p.source_revision?.replace(/^sha256:/, '') ||
          new Set(members.map(m => m.chunk_row_id)).size !== members.length ||
          new Set(members.map(m => m.chunk_id)).size !== members.length) throw Error('BINDING_INVALID');
      if (!p.source_ref || p.source_ref.includes('\\') || p.source_ref.split('/').includes('..') ||
          p.source_ref.startsWith('/') || /^[A-Za-z]:/.test(p.source_ref)) throw Error('PATH_INVALID');
      const matches = [];
      for (const prefix of ['', 'sveltekit-frontend']) {
        try {
          const path = realpathSync(resolve(root, prefix, p.source_ref)), rel = relative(root, path);
          if (rel.startsWith('..') || isAbsolute(rel)) continue;
          const bytes = readFileSync(path);
          if (sha(bytes) === p.source_revision && !matches.some(m => m.path === path)) matches.push({ path, bytes });
        } catch { /* Candidate path may not exist. */ }
      }
      if (matches.length !== 1) throw Error('SOURCE_REVISION_NOT_UNIQUELY_RESOLVED');
      const { bytes, path } = matches[0];
      const verified = members.map(chunk => verifyExactLineageCanaryMemberV1({ repo, packet: p, chunk, sourceBytes: bytes }));
      proposals.push({ packetKey, expectedOldMembershipCount: 0, expectedPacketHash: p.content_hash,
        sourceRef: p.source_ref, sourcePath: relative(root, path).replaceAll('\\', '/'),
        sourceRevision: p.source_revision, workspaceRevision: workspace, workspaceBindingChecksum: p.binding_checksum,
        lineageBindingChecksum: p.lineage_binding_checksum, members: verified, requiresCanonicalProducerValidation: true });
    } catch (e) { rejected.push({ packetKey, reason: e.message }); }
  }
  await db.query('ROLLBACK');
  const report = { schema: 'atlas.wave35.exact-lineage-canaries.v2', mode: 'PROPOSAL_ONLY', workspace, repo, database,
    preflight, dispositions, sourceVerification, proposals, rejected,
    proposalChecksum: sha(JSON.stringify(proposals)), scannedPackets: proposals.length + rejected.length,
    expectedNew: 'Canonical materializer validation and separate approval required', writesPerformed: false,
    canonicalAuthority: false, productionAdmission: false, trainingEligible: false };
  writeFileSync(output, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify({ proposals: proposals.length, rejected: rejected.length, checksum: report.proposalChecksum }));
} finally { await db.end(); }
