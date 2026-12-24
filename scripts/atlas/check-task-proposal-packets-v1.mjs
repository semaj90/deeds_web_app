/**
 * Validate proposal packets against their schema and write one feature row per (query task, candidate).
 * Reads an NDJSON file and writes only the --features file under .tmp/. No database or network access.
 *
 * node scripts/atlas/check-task-proposal-packets-v1.mjs <packets.ndjson> --features=<.tmp/out.ndjson>
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Ajv from 'ajv';

const HASH = { type: 'string', pattern: '^sha256:[0-9a-f]{64}$' };
const STRINGS = { type: 'array', items: { type: 'string' } };
const object = (properties) => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties });

export const PACKET_SCHEMA = object({
  schema: { const: 'atlas.task-proposal-packet.v1' },
  task_hash: HASH,
  source_ref: { type: 'string', minLength: 1 },
  source_line: { type: 'integer', minimum: 1 },
  source_revision: HASH,
  workspace_revision: { type: 'null' },
  sequence_id: { type: ['integer', 'null'] },
  task_intent: object({
    action: { type: 'string', minLength: 1 }, summary: { type: ['string', 'null'] },
    summary_reviewed: { const: false }, summary_possibly_truncated: { type: 'boolean' },
  }),
  evidence: object({ blockers: { type: 'null' }, validation_status: { const: 'NOT_VALIDATED' }, receipt_path: { type: 'null' } }),
  candidate_ids: { type: 'array', maxItems: 10, items: object({ taskHash: HASH, cosine: { type: 'number', minimum: -1.000001, maximum: 1.000001 } }) },
  proposed_dependency_ids: { type: 'array', items: object({ taskHash: HASH, statedId: { type: 'string' }, evidence: { const: 'TASK_TEXT' } }) },
  signals: object({
    keywords: { type: 'array' }, bm25_terms: STRINGS,
    ast_cst_refs: object({ files: { type: 'array' }, symbols: { type: 'array' } }),
    obo_relations: { type: 'array' },
  }),
  observed: object(Object.fromEntries(['summary', 'eg2', 'bm25', 'ast', 'obo', 'dep'].map((k) => [k, { type: 'boolean' }]))),
  dependency_verified: { const: false }, canonical_authority: { const: false },
  dispatch_authorized: { const: false }, training_eligible: { const: false },
});

const keyOf = (item) => (typeof item === 'string' ? item : JSON.stringify(item));
const shared = (a, b) => {
  const other = new Set(b.map(keyOf));
  return [...new Set(a.map(keyOf))].filter((k) => other.has(k)).length;
};

/** Candidates outside the packet set get null features and candidate_packet_observed=false, never zeros. */
export function featureRows(packets) {
  const byHash = new Map(packets.map((p) => [p.task_hash, p]));
  return packets.flatMap((query) => query.candidate_ids.map((candidate, index) => {
    const other = byHash.get(candidate.taskHash);
    const of = (read) => (other ? read(query, other) : null);
    return {
      query_task_hash: query.task_hash,
      candidate_task_hash: candidate.taskHash,
      cosine: candidate.cosine,
      cosine_rank: index + 1,
      shared_keywords: of((q, c) => shared(q.signals.keywords, c.signals.keywords)),
      shared_bm25_terms: of((q, c) => shared(q.signals.bm25_terms, c.signals.bm25_terms)),
      shared_files: of((q, c) => shared(q.signals.ast_cst_refs.files, c.signals.ast_cst_refs.files)),
      shared_symbols: of((q, c) => shared(q.signals.ast_cst_refs.symbols, c.signals.ast_cst_refs.symbols)),
      stated_dependency: query.proposed_dependency_ids.some((d) => d.taskHash === candidate.taskHash),
      candidate_packet_observed: Boolean(other),
      relevance_label: null,
    };
  }));
}

export function validatePackets(packets) {
  const check = new Ajv({ allErrors: true, allowUnionTypes: true }).compile(PACKET_SCHEMA);
  return packets.flatMap((packet, line) => (check(packet) ? [] : [{ line: line + 1, errors: check.errors.slice(0, 5) }]));
}

function main(args) {
  const input = args.find((a) => !a.startsWith('--'));
  const out = args.find((a) => a.startsWith('--features='))?.slice('--features='.length);
  if (!input || !out) throw new Error('USAGE: <packets.ndjson> --features=<.tmp/out.ndjson>');
  if (!resolve(out).startsWith(resolve('.tmp'))) throw new Error('FEATURE_OUTPUT_MUST_BE_UNDER_TMP');
  const text = readFileSync(input, 'utf8');
  const packets = text.split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const failures = validatePackets(packets);
  // Negative control: the schema has to reject a packet that claims authority.
  const rejectsAuthority = validatePackets([{ ...packets[0], canonical_authority: true }]).length === 1;
  if (failures.length || !rejectsAuthority) {
    console.error(JSON.stringify({ failures: failures.slice(0, 5), failed: failures.length, rejectsAuthority }, null, 1));
    process.exitCode = 1;
    return;
  }
  const rows = featureRows(packets);
  const body = rows.map((r) => JSON.stringify(r)).join('\n') + '\n';
  writeFileSync(out, body, { flag: 'wx' });
  const count = (test) => rows.filter(test).length;
  console.log(JSON.stringify({
    packets: packets.length, schemaFailures: 0, rejectsAuthority, featureRows: rows.length,
    candidateOutsidePacketSet: count((r) => !r.candidate_packet_observed),
    nonZero: Object.fromEntries(['shared_keywords', 'shared_bm25_terms', 'shared_files', 'shared_symbols'].map((k) => [k, count((r) => r[k] > 0)])),
    statedDependencyRows: count((r) => r.stated_dependency),
    statedDependencies: packets.reduce((n, p) => n + p.proposed_dependency_ids.length, 0),
    inputSha256: createHash('sha256').update(text).digest('hex'),
    featuresSha256: createHash('sha256').update(body).digest('hex'),
    databaseWrites: 0,
  }, null, 1));
}

main(process.argv.slice(2));
