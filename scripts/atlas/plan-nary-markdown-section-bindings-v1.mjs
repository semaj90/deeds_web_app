import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
import { segmentMarkdownSectionsV1, segmentMarkdownIdentityV1 } from './lib/markdown-section-segmenter-v1.mjs';

const root = realpathSync(fileURLToPath(new URL('../../', import.meta.url)));
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');

// A stored chunk must occur exactly once in the captured bytes. Line numbers
// and approximate text matches cannot establish byte identity.
// Lexical triage for the historical GAP-P5 requirement. These are review hints.
export function classifyGapP5SectionV1(text) {
  if (!text?.trim()) return 'UNRESOLVED';
  const revision = /\bsource_revision\b/i.test(text);
  const embedding = /\b(?:semantic_768|content_embedding_768)\b/i.test(text);
  const backfill = /\b(?:backfill|populate|missing|NULL)\b/i.test(text);
  if (revision && embedding && backfill) return 'RELEVANT';
  if (revision || embedding) return 'AMBIGUOUS';
  return 'IRRELEVANT';
}

export function proposeMarkdownSectionsV1({ bytes, sourceRef, sourceRevision, workspaceRevision, content }) {
  if ('sha256:' + sha(bytes) !== sourceRevision) return { reason: 'SOURCE_REVISION_MISMATCH', sections: [] };
  if (!content) return { reason: 'EMPTY_CHUNK', sections: [] };
  const needle = Buffer.from(content, 'utf8');
  const start = bytes.indexOf(needle);
  if (start < 0) return { reason: 'CHUNK_BYTES_NOT_FOUND', sections: [] };
  if (bytes.indexOf(needle, start + 1) >= 0) return { reason: 'CHUNK_BYTES_AMBIGUOUS', sections: [] };
  const end = start + needle.length;
  const sections = segmentMarkdownSectionsV1({ sourceBytes: bytes, sourceRef, sourceRevision, workspaceRevision })
    .filter((s) => s.kind === 'MARKDOWN_SECTION' && s.headingPath.length && s.startByte < end && s.endByte > start)
    .map((s) => ({ ...segmentMarkdownIdentityV1(s), overlapBytes: Math.min(end, s.endByte) - Math.max(start, s.startByte),
      taskTriage: classifyGapP5SectionV1(bytes.subarray(s.startByte, s.endByte).toString('utf8')),
      evidenceKind: 'specification', taskRelation: 'REVIEW_REQUIRED' }));
  return { reason: sections.length ? 'SECTION_PROPOSALS_ONLY' : 'NO_HEADED_SECTION', startByte: start, endByte: end, sections };
}

async function main() {
  const client = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv()) });
  await client.connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await client.query("SET LOCAL statement_timeout = '30s'");
    await client.query('SET LOCAL jit = off');
    const profile = (await client.query("SELECT current_database() AS database, current_setting('transaction_read_only') AS read_only")).rows[0];
    if (profile.database !== 'legal_ai_db' || profile.read_only !== 'on') throw new Error('DB_PROFILE_MISMATCH');
    const candidateCount = Number((await client.query(`
      SELECT count(*) FROM (SELECT e.hyperedge_id FROM public.atlas_hyperedges e
        JOIN public.atlas_hyperedge_members m USING(hyperedge_id)
        WHERE e.relation_type='IMPLEMENTS_TASK_EVIDENCE'
        GROUP BY e.hyperedge_id HAVING count(*) >= 3) candidates
    `)).rows[0].count);
    const { rows } = candidateCount === 0 ? { rows: [] } : await client.query(`
      WITH scoped AS MATERIALIZED (SELECT hyperedge_id FROM public.atlas_hyperedges
        WHERE relation_type='IMPLEMENTS_TASK_EVIDENCE'),
      n AS (SELECT m.hyperedge_id FROM public.atlas_hyperedge_members m JOIN scoped USING(hyperedge_id)
        GROUP BY 1 HAVING count(*)>=3)
      SELECT e.hyperedge_id AS "edgeId", c.id::text AS "chunkId", c.relative_path AS "sourceRef",
        c.source_revision AS "sourceRevision", c.workspace_revision AS "workspaceRevision", c.content
      FROM n JOIN public.atlas_hyperedges e USING(hyperedge_id)
      JOIN public.atlas_hyperedge_members m ON m.hyperedge_id=e.hyperedge_id AND m.member_role='SourceChunk'
      JOIN public.codebase_chunk_index c ON c.id::text=m.member_id
      WHERE e.relation_type='IMPLEMENTS_TASK_EVIDENCE' AND c.relative_path LIKE '%.md'
      ORDER BY e.hyperedge_id
    `);
    const results = rows.map(({ content, ...row }) => {
      try {
        const target = realpathSync(resolve(root, row.sourceRef));
        const rel = relative(root, target);
        if (!rel || rel.startsWith('..') || isAbsolute(rel)) throw new Error('PATH_OUTSIDE_ROOT');
        return { ...row, ...proposeMarkdownSectionsV1({ ...row, content, bytes: readFileSync(target) }),
          canonicalAuthority: false };
      } catch { return { ...row, reason: 'SOURCE_READBACK_UNAVAILABLE', sections: [], canonicalAuthority: false }; }
    });
    const counts = {};
    for (const r of results) counts[r.reason] = (counts[r.reason] ?? 0) + 1;
    console.log(JSON.stringify({ schema: 'atlas.nary-markdown-section-proposals.v1', readOnly: true,
      writesPerformed: false, canonicalAuthority: false, profile, examined: results.length, counts, results }, null, 2));
  } finally { try { await client.query('ROLLBACK'); } finally { await client.end(); } }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(e.message); process.exitCode = 1; });
}
