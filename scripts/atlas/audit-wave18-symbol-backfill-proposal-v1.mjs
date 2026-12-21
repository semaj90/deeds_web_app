import { createHash } from 'node:crypto';
import fs from 'node:fs';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
const [output] = process.argv.slice(2);
if (!/^\.tmp\/review\/[\w.-]+\.json$/.test(output ?? '')) throw Error('SCRATCH_OUTPUT_REQUIRED');
const sha = b => 'sha256:' + createHash('sha256').update(b).digest('hex');
const raw = fs.readFileSync('.tmp/atlas/wave17-symbol-qualification-v1/symbols_backfill_proposal.ndjson');
const proposed = raw.toString('utf8').trim().split('\n').map(JSON.parse);
const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)),
  options: '-c default_transaction_read_only=on -c statement_timeout=15000' });
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const identity = (await db.query("SELECT current_database() database, current_setting('transaction_read_only') read_only")).rows[0];
  if (identity.database !== 'legal_ai_db' || identity.read_only !== 'on') throw Error('DATABASE_PROFILE_MISMATCH');
  const rows = (await db.query(`SELECT chunk_id, evidence_revision, chunk_checksum, text, symbols
    FROM public.atlas_external_doc_chunks WHERE chunk_id = ANY($1::text[])`, [proposed.map(p => p.chunk_id)])).rows;
  const byId = new Map(rows.map(r => [r.chunk_id, r]));
  const findings = proposed.map(p => {
    const r = byId.get(p.chunk_id);
    const reasons = [];
    if (!r) reasons.push('CHUNK_MISSING');
    else {
      if (r.evidence_revision !== p.evidence_revision) reasons.push('EVIDENCE_REVISION_CHANGED');
      if (typeof r.text !== 'string' || typeof r.chunk_checksum !== 'string' ||
          sha(r.text) !== 'sha256:' + r.chunk_checksum.replace(/^sha256:/, '')) reasons.push('TEXT_CHECKSUM_MISMATCH');
      if (JSON.stringify(r.symbols) !== JSON.stringify(p.expected_previous_symbols)) reasons.push('PREVIOUS_SYMBOLS_CHANGED');
      if (!Array.isArray(p.symbols) || !p.symbols.length ||
          p.symbols.some(s => typeof s !== 'string' || !s.length || typeof r.text !== 'string' || !r.text.includes(s))) {
        reasons.push('EXACT_SYMBOL_TEXT_WITNESS_MISSING');
      }
    }
    return { ...p, observedSymbols: r?.symbols ?? null, sourceTextChecksum: typeof r?.text === 'string' ? sha(r.text) : null,
      blockers: [...reasons, 'OFFICIAL_SOURCE_AND_RECEIVER_REVIEW_REQUIRED'],
      disposition: reasons.length ? 'STALE_OR_INVALID' : 'REVIEW_ONLY', writeAuthorized: false };
  });
  await db.query('ROLLBACK');
  const report = { schema: 'atlas.wave18-symbol-backfill-readback.v1', identity, inputSha256: sha(raw),
    findings, reviewable: findings.filter(r => r.disposition === 'REVIEW_ONLY').length,
    writesPerformed: false, canonicalAuthority: false };
  fs.writeFileSync(output, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify({ proposed: findings.length, reviewable: report.reviewable, writesPerformed: false }));
} catch (error) {
  try { await db.query('ROLLBACK'); } catch {}
  throw error;
} finally { await db.end(); }
