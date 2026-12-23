/**
 * Read-only lookup over task context packets in ace_context_packets, by task id, keyword or file.
 * Packets are unadmitted proposals. Excerpt bytes are not re-verified here and are not returned.
 */
const filters = {
  taskId: (v) => ({ sql: 'task_id = $1', params: [v] }),
  keyword: (v) => ({ sql: 'keywords @> ARRAY[$1]::text[]', params: [v.toLowerCase()] }),
  file: (v) => ({
    sql: '(tuples @> $1::jsonb OR tuples @> $2::jsonb)',
    params: [JSON.stringify([{ object: v }]), JSON.stringify([{ subject: v }])],
  }),
};

export function buildPacketQuery(args) {
  const given = Object.keys(filters).filter((key) => args[key]);
  if (given.length !== 1) throw new Error('PACKET_LOOKUP_NEEDS_EXACTLY_ONE_OF:taskId,keyword,file');
  const { sql, params } = filters[given[0]](args[given[0]]);
  const limit = `$${params.length + 1}`;
  // A task can hold several rows. created_at is set on insert only, so "newest" means newest inserted.
  return {
    text: `
      SELECT task_id, task_revision, context_hash, context_json, rows_for_task, count(*) OVER () AS matched
        FROM (SELECT DISTINCT ON (task_id) *, count(*) OVER (PARTITION BY task_id) AS rows_for_task
                FROM ace_context_packets
               WHERE task_id IN (SELECT task_id FROM ace_context_packets WHERE task_id IS NOT NULL AND ${sql})
               ORDER BY task_id, created_at DESC, id) latest
       WHERE ${sql}
       ORDER BY created_at DESC, task_id
       LIMIT ${limit}`,
    values: [...params, args.limit ?? 5],
  };
}

export function toPacketSummary(row, { withRecommendation = false } = {}) {
  const c = row.context_json ?? {};
  return {
    taskId: row.task_id, taskRevision: row.task_revision, contextHash: row.context_hash,
    rowsForTask: Number(row.rows_for_task), sourceRef: c.sourceRef ?? null,
    readsBasis: c.readsBasis ?? 'DECLARED_WFU', evidenceStatus: c.evidenceStatus ?? null,
    reads: c.reads ?? [], writes: c.writes ?? [], mentionedReads: c.mentionedReads ?? [],
    excerpts: (c.excerpts ?? []).map((e) => ({ path: e.path, startLine: e.startLine, endLine: e.endLine, qualification: e.qualification })),
    promptTokens: c.promptTokens ?? null,
    hasRecommendation: Boolean(c.recommendation),
    ...(withRecommendation && c.recommendation ? { recommendation: c.recommendation } : {}),
  };
}

export async function lookupTaskPackets(args, { pool }) {
  const query = buildPacketQuery(args);
  const client = await pool.connect();
  try {
    await client.query('BEGIN READ ONLY');
    const { rows } = await client.query(query.text, query.values);
    return {
      matched: Number(rows[0]?.matched ?? 0),
      packets: rows.map((row) => toPacketSummary(row, { withRecommendation: Boolean(args.taskId) })),
      canonicalAuthority: false, excerptsReverified: false, writesPerformed: false,
    };
  } finally {
    await client.query('ROLLBACK').catch(() => {});
    client.release();
  }
}
