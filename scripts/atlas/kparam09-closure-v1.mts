#!/usr/bin/env -S npx tsx
/** KPARAM-09 evidence closure: ontology canary, hypergraph comparison, currentness facts, ACE packet. Read-only. */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { recognizeConceptV1, type ConceptV1 } from '../../sveltekit-frontend/src/lib/server/atlas/taxonomy/entity-concept-taxonomy-v1.js';
// @ts-ignore plain module
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUT = path.join(ROOT, 'docs/reports/kparam09-evidence-closure-2026-12-24');
const pg = createRequire(path.join(ROOT, 'package.json'))('pg');
const arrow = createRequire(path.join(ROOT, 'sveltekit-frontend/package.json'))('apache-arrow');
const json = (file: string) => JSON.parse(readFileSync(path.join(ROOT, file), 'utf8'));
const sha = (value: unknown) => 'sha256:' + createHash('sha256').update(JSON.stringify(value)).digest('hex');
const save = (name: string, value: unknown) => writeFileSync(path.join(OUT, name), typeof value === 'string' ? value : JSON.stringify(value, null, 1) + '\n');

const pool = new pg.Pool({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)), max: 1, options: '-c default_transaction_read_only=on -c statement_timeout=60s' });
const rows = async (sql: string, p: unknown[] = []): Promise<any[]> => (await pool.query(sql, p)).rows;

// ---- 1. ontology candidate resolution (exact matches only) ----
const domains = await rows('SELECT group_id, group_label, examples FROM atlas_domain_ontology ORDER BY group_id');
const domainConcepts: ConceptV1[] = domains.map((d) => ({
  schema: 'atlas.concept.v1', conceptId: `domain:${d.group_id}`, conceptKey: d.group_id, namespace: 'atlas-domain-ontology', label: d.group_label,
  aliases: [d.group_id, ...(d.examples ?? [])].map((x: string) => x.trim()).filter(Boolean), description: null,
  taxonomyRevision: sha(domains), definitionEvidenceRefs: [`atlas_domain_ontology:${d.group_id}`], producerRevision: 'kparam09-closure:v1',
}));
const oboConcepts: ConceptV1[] = [];
for (const file of ['atlas-codebase-semantic-terms-v1.obo', 'atlas-domain-and-language-terms-v1.obo', 'atlas-domain-taxonomy-v1.obo']) {
  const text = readFileSync(path.join(ROOT, '.okf/ontologies', file), 'utf8');
  for (const block of text.split(/^\[/m).filter((b) => b.startsWith('Term]'))) {
    const id = block.match(/^id:\s*(\S+)/m)?.[1];
    const name = block.match(/^name:\s*(.+)$/m)?.[1]?.trim();
    if (!id || !name || /^is_obsolete:\s*true/m.test(block)) continue;
    oboConcepts.push({ schema: 'atlas.concept.v1', conceptId: id, conceptKey: id, namespace: `obo:${file}`, label: name,
      aliases: [...block.matchAll(/^synonym:\s*"([^"]+)"/gm)].map((m) => m[1]), description: null,
      taxonomyRevision: sha(text), definitionEvidenceRefs: [`.okf/ontologies/${file}#${id}`], producerRevision: 'kparam09-closure:v1' });
  }
}
// Operator-approved domain aliases, read from the existing resolver so there is one list.
const resolverSource = readFileSync(path.join(ROOT, 'scripts/atlas/resolve-domain-tuples-exact-v1.mjs'), 'utf8');
const ALIAS_T1: Record<string, string> = Object.fromEntries(
  [...(resolverSource.match(/const ALIAS_T1 = \{([^}]*)\}/)?.[1] ?? '').matchAll(/['"]?([\w-]+)['"]?:\s*'([^']+)'/g)].map((m) => [m[1], m[2]]));
const NOT_A_CONCEPT = new Set(['', 'error', 'unknown', 'unclassified', 'general', 'generic', 'misc', 'other', 'none', 'null', 'undefined']);

function resolve(predicate: string, term: string) {
  if (NOT_A_CONCEPT.has(term.trim().toLowerCase())) return { outcome: 'REJECTED', reason: 'PLACEHOLDER_OR_SENTINEL', candidates: [] as string[] };
  const lookup = (concepts: ConceptV1[], t: string) => recognizeConceptV1({
    observation: { schema: 'atlas.term-observation.v1', observationId: sha([predicate, t]), term: t, normalizedTerm: t.toLowerCase(), kind: 'domain_label',
      sourceRef: null, sourceRevision: 'unavailable', evidenceRefs: ['feature_ontology_tuples'], producer: 'kparam09-closure', producerRevision: 'v1', confidence: 1, canonicalAuthority: false },
    concepts, conceptRegistryRevision: sha(concepts.map((c) => c.conceptId)), resolverRevision: 'kparam09-closure:v1',
  }).candidateConceptIds;
  const isDomain = predicate === 'CLASSIFIED_AS' || predicate === 'BELONGS_TO_DOMAIN';
  let candidates = isDomain ? lookup(domainConcepts, ALIAS_T1[term] ?? term) : [];
  let source = 'atlas_domain_ontology';
  if (!candidates.length) { candidates = lookup(oboConcepts, term); source = 'okf_obo_files'; }
  if (candidates.length === 1) return { outcome: 'QUALIFIED', source, candidates };
  if (candidates.length > 1) return { outcome: 'AMBIGUOUS', source, candidates };
  return { outcome: 'ABSTAINED', reason: 'NO_EXACT_MATCH', candidates };
}
const termOf = (r: any) => r.predicate === 'USES_CONCEPT' ? String(r.object_value?.concept ?? r.object_id.replace(/^concept:/, '')) : r.object_id.replace(/^(domain|feature):/, '');

const latestBinding = (await rows('SELECT workspace_revision, count(*)::int n, max(observed_at) "observedAt" FROM atlas_workspace_source_bindings GROUP BY 1 ORDER BY 3 DESC LIMIT 1'))[0];
const canary: any[] = [];
for (const predicate of ['CLASSIFIED_AS', 'BELONGS_TO_DOMAIN', 'IMPLEMENTS_FEATURE', 'USES_CONCEPT']) {
  for (const r of await rows(`SELECT id, source_ref, predicate, object_id, object_value, evidence FROM feature_ontology_tuples WHERE predicate=$1 ORDER BY md5(id::text) LIMIT 8`, [predicate])) {
    const term = termOf(r);
    const symbols = (await rows(`SELECT count(*)::int n FROM atlas_symbol_registry WHERE canonical_name=$1 AND status='active'`, [term]))[0].n;
    const bound = (await rows('SELECT source_revision FROM atlas_workspace_source_bindings WHERE workspace_revision=$1 AND canonical_source_ref=$2 LIMIT 2', [latestBinding.workspace_revision, r.source_ref]));
    canary.push({ tupleId: r.id, predicate, term, sourceRef: r.source_ref, ...resolve(predicate, term), exactActiveSymbolMatches: symbols,
      sourceInLatestBindings: bound.length === 1, admissible: false,
      admissionBlockers: ['NO_SOURCE_REVISION_ON_TUPLE', 'NO_EVIDENCE_SPAN'], authority: 'PROPOSAL_ONLY' });
  }
}
const population: Record<string, any> = {};
for (const r of await rows(`SELECT predicate, object_id, CASE WHEN predicate='USES_CONCEPT' THEN object_value->>'concept' END concept, count(*)::int n FROM feature_ontology_tuples GROUP BY 1,2,3`)) {
  const p = (population[r.predicate] ??= { distinctTerms: 0, tuples: 0, QUALIFIED: 0, AMBIGUOUS: 0, REJECTED: 0, ABSTAINED: 0 });
  p.distinctTerms++; p.tuples += r.n; p[resolve(r.predicate, termOf({ ...r, object_value: { concept: r.concept ?? undefined } })).outcome] += r.n;
}

// ---- 2. hypergraph: statistics, then SQL versus an in-memory CSR ----
const degree = (await rows(`WITH d AS (SELECT member_id, count(*) c FROM atlas_hyperedge_members GROUP BY 1)
  SELECT count(*)::int members, sum(c)::int memberships, percentile_disc(0.5) WITHIN GROUP (ORDER BY c)::int p50, percentile_disc(0.99) WITHIN GROUP (ORDER BY c)::int p99, max(c)::int max,
  (sum(c) FILTER (WHERE c > 100))::int "membershipsInHubs" FROM d`))[0];
const statistics = await rows(`SELECT tablename, attname, n_distinct, null_frac, cardinality(most_common_freqs::text::float8[]) mcvs, most_common_freqs::text::float8[] freqs FROM pg_stats WHERE tablename='atlas_hyperedge_members' AND attname IN ('member_id','hyperedge_id')`);
for (const s of statistics) { s.topFrequency = s.freqs?.[0] ?? null; s.mcvTotal = s.freqs?.reduce((a: number, b: number) => a + b, 0) ?? null; delete s.freqs; }
const indexes = (await rows(`SELECT pg_get_indexdef(indexrelid) d FROM pg_index WHERE indrelid='atlas_hyperedge_members'::regclass`)).map((r) => r.d);
const extended = (await rows(`SELECT count(*)::int n FROM pg_statistic_ext WHERE stxrelid='atlas_hyperedge_members'::regclass`))[0].n;
const lineage = (await rows(`SELECT count(*)::int edges, count(*) FILTER (WHERE source_revision ~ '^sha256:[0-9a-f]{64}$')::int "withSourceRevision" FROM atlas_hyperedges`))[0];

const keys = (await rows('SELECT member_id k FROM atlas_hyperedge_members ORDER BY md5(member_id) LIMIT 512')).map((r) => r.k);
global.gc?.();
const before = process.memoryUsage();
let t0 = performance.now();
const all = await rows('SELECT member_id, hyperedge_id::text hyperedge_id FROM atlas_hyperedge_members ORDER BY member_id');
const table = arrow.tableFromArrays({ member_id: all.map((r) => r.member_id), hyperedge_id: all.map((r) => r.hyperedge_id) });
const edgeIds: string[] = [], edgeOrdinal = new Map<string, number>(), memberSpan = new Map<string, [number, number]>();
const columnMember = table.getChild('member_id'), columnEdge = table.getChild('hyperedge_id');
const targets = new Int32Array(table.numRows);
for (let i = 0; i < table.numRows; i++) {
  const m = columnMember.get(i), e = columnEdge.get(i);
  let o = edgeOrdinal.get(e);
  if (o === undefined) { o = edgeIds.push(e) - 1; edgeOrdinal.set(e, o); }
  targets[i] = o;
  const span = memberSpan.get(m);
  if (span) span[1] = i + 1; else memberSpan.set(m, [i, i + 1]);
}
const buildMs = performance.now() - t0;
const after = process.memoryUsage();
const comparison: any[] = [];
for (const size of [1, 8, 32, 128, 512]) {
  const batch = keys.slice(0, size), sqlMs: number[] = [], csrMs: number[] = [];
  let sqlSet: string[] = [], csrSet: string[] = [];
  for (let rep = 0; rep < 10; rep++) {
    t0 = performance.now();
    sqlSet = (await rows('SELECT DISTINCT hyperedge_id::text id FROM atlas_hyperedge_members WHERE member_id = ANY($1::text[])', [batch])).map((r) => r.id);
    sqlMs.push(performance.now() - t0);
    t0 = performance.now();
    const hit = new Set<number>();
    for (const key of batch) { const span = memberSpan.get(key); if (span) for (let i = span[0]; i < span[1]; i++) hit.add(targets[i]); }
    csrSet = [...hit].map((o) => edgeIds[o]);
    csrMs.push(performance.now() - t0);
  }
  const p50 = (a: number[]) => Number([...a].sort((x, y) => x - y)[4].toFixed(3));
  comparison.push({ size, sqlRoundTripMsP50: p50(sqlMs), csrLookupMsP50: p50(csrMs), edges: sqlSet.length,
    identical: sqlSet.length === csrSet.length && sha(sqlSet.sort()) === sha(csrSet.sort()) });
}
const csr = { rows: table.numRows, members: memberSpan.size, edges: edgeIds.length, loadAndBuildMs: Math.round(buildMs),
  rssGrowthMB: Math.round((after.rss - before.rss) / 1e6), heapAndExternalGrowthMB: Math.round((after.heapUsed + after.arrayBuffers - before.heapUsed - before.arrayBuffers) / 1e6),
  memoryNote: 'one sample of growth after load, not a true peak; includes the driver row objects not yet collected', targetsBytes: targets.byteLength };

// ---- 3. statistics, projection queue, currentness ----
const activity = (await rows(`SELECT current_database() db, system_identifier::text "systemIdentifier", current_setting('data_directory') "dataDirectory", current_setting('track_counts') "trackCounts",
  pg_postmaster_start_time() started, (SELECT stats_reset FROM pg_stat_database WHERE datname=current_database()) "statsReset",
  (SELECT count(*)::int FROM pg_stat_user_tables WHERE last_analyze IS NOT NULL OR last_autoanalyze IS NOT NULL) "tablesAnalyzedSinceStart",
  (SELECT installed_version FROM pg_available_extensions WHERE name='pg_stat_statements') "pgStatStatements", current_setting('shared_preload_libraries') "preload"
  FROM pg_control_system()`))[0];
const queue = (await rows(`SELECT (SELECT count(*)::int FROM atlas_projection_outbox) "projectionOutbox", (SELECT count(*)::int FROM outbox_events) "outboxEvents", (SELECT count(*)::int FROM outbox_events WHERE published_at IS NOT NULL) "outboxEventsPublished"`))[0];
const authority = await rows('SELECT workspace_revision, authority_state, selected_at, selection_receipt FROM graphify_execution_authority ORDER BY coalesce(selected_at, imported_at) DESC');
const executionsForLatest = (await rows('SELECT count(*)::int n FROM graphify_executions WHERE workspace_revision=$1', [latestBinding.workspace_revision]))[0].n;
await pool.end();

// ---- 4. review cards for the 19 recommendations (no verdicts) ----
const batch = json('docs/reports/acerec03-first-batch-2026-12-23.json');
const tasks = new Map<string, any>(json('docs/reports/openspec-workboard-v1.json').taskInventory.map((t: any) => [t.stableKey, t]));
const stored = new Set(['bcb31f00f82187a1', 'ce28a3f61ea163af', '5c9da98f9a1fc036', '13106ad5586974c9']);
const cards = batch.packets.map((p: any, i: number) => {
  const task = tasks.get(p.taskId), rec = p.recommendation, targetsList: string[] = rec.targetCandidates;
  const hash = p.taskId.split('#')[1];
  const risk = targetsList.some((t) => !t.includes('/')) ? 'DATABASE_TABLE_TARGET'
    : targetsList.some((t) => /src\/|simd-bridge|^python/.test(t)) ? 'RUNTIME_CODE_TARGET'
    : targetsList.some((t) => t.startsWith('scripts/')) ? 'SCRIPT_TARGET' : 'REPORT_OR_DOCS_TARGET';
  const dependencies = (task?.declared?.dependsOn ?? []).map((d: string) => {
    const dep = [...tasks.values()].find((t) => t.change === task.change && t.text.replace(/^\*\*/, '').startsWith(d + ' '));
    return `${d} (${dep?.state ?? 'state not found'})`;
  });
  return { recommendationId: `ACEREC-03#${i + 1}:${hash}`, taskId: p.taskId, task: task?.text ?? null, owner: targetsList, evidence: rec.evidenceRefs,
    proposedChange: rec.recommendation, dependencies, risk, proposedCheck: rec.nextValidationStep, hasStoredRecommendation: stored.has(hash),
    requiredApproval: `ACEREC-04 verdict; then ACEREC-05 database-write approval${stored.has(hash) ? ' (would replace a stored recommendation)' : ''}`, verdict: null };
});
save('acerec04-review-cards.md', ['# ACEREC-04 review cards (19)', '',
  'Record verdicts in `../acerec04-review-sheet-2026-12-23.md`. None is filled in here. Risk is derived from the target paths only. "Acceptance" is the check the recommender proposed, read it against the task text.', '',
  ...cards.flatMap((c: any) => [`## ${c.recommendationId}`, '', `- Task: ${c.task}`, `- Owner targets: ${c.owner.map((o: string) => `\`${o}\``).join(', ')}`,
    `- Proposed change: ${c.proposedChange}`, `- Evidence: ${c.evidence.map((e: string) => `\`${e}\``).join(', ')}`,
    `- Dependencies: ${c.dependencies.join(', ') || 'none declared'}`, `- Risk: ${c.risk}`, `- Acceptance (proposed): ${c.proposedCheck}`, `- Approval: ${c.requiredApproval}`, ''])].join('\n'));

// ---- 5. ACE recommendation packet ----
const audit = json('docs/reports/kparam09-evidence-closure-2026-12-24/evidence.json');
const query = (id: string) => audit.queries.find((q: any) => q.id === id);
const overlapBytes = audit.overlaps.filter((o: any) => o.kind === 'LEADING_PREFIX').reduce((a: number, o: any) => a + o.coveredBytes, 0);
const recommend = (id: string, rank: string, queryId: string | null, proposed: string, approval: string, blockers: string[], extraRefs: string[] = []) => {
  const q = queryId ? query(queryId) : null, last = q?.batches.at(-1);
  return { id, rank, classification: 'UNTESTED_HYPOTHESIS', sqlOwner: q?.owner ?? null, ownerFidelity: q?.fidelity ?? null, queryDigest: q ? 'sha256:' + q.sqlSha256 : null,
    measured: last ? { batch: last.size, executionMs: last.executionMs, planningMs: last.planningMs, rootRows: last.rootRows, maxQError: last.maxQError } : null,
    proposed, approvalRequired: approval, blockers,
    featurePresenceMask: { state: 'NOT_EVALUATED', reason: 'no candidate feature row is involved; no 13D values are invented' },
    ontologyAdmission: 'NOT_ADMITTED', hmmState: 'NOT_EVALUATED',
    evidenceRefs: ['docs/reports/kparam09-evidence-closure-2026-12-24/evidence.json' + (queryId ? `#queries/${queryId}` : '#overlaps'), ...extraRefs] };
};
const recommendations = [
  recommend('projection-outbox-producer-and-consumer', 'P0', null, 'Decide an owner to produce and deliver atlas_projection_outbox; today nothing delivers it', 'DESIGN_DECISION', ['No consumer found'], ['closure.json#projection']),
  recommend('ontology-tuple-lineage', 'P0', null, 'Regenerate tuples with source revision and evidence span before any concept admission', 'EXPLICIT_DB_WRITE_APPROVAL', ['Producer records only source and join_method'], ['closure.json#ontology']),
  recommend('graphify-currentness', 'P0', null, 'Admit an execution for the latest binding revision through the existing authority flow', 'OPERATOR_ADMISSION', ['No execution for latest bindings'], ['closure.json#currentness']),
  recommend('symbol-registry-source-ref-index', 'P1', 'symbol.registry_by_file', 'Test a 3 MB index on atlas_symbol_registry(created_from_source_ref)', 'EXPLICIT_DDL_APPROVAL', ['Never built or timed']),
  recommend('atlas-packets-duplicate-index', 'P1', null, 'Test dropping idx_atlas_packets_packet_key (5.3 MB duplicate of a unique index)', 'EXPLICIT_DDL_APPROVAL', ['Dependencies and usage not re-verified over a representative window']),
  recommend('leading-prefix-overlaps', 'P2', null, `Review ${audit.overlaps.length - 1} leading-prefix overlaps (${(overlapBytes / 1e6).toFixed(1)} MB)`, 'EXPLICIT_DDL_APPROVAL', ['Activity counters cover only the time since restart']),
  recommend('hypergraph-member-statistics', 'P2', 'hypergraph.hydration_join_exact', 'Test a higher statistics target on atlas_hyperedge_members.member_id, then re-measure Q-error', 'EXPLICIT_DDL_AND_ANALYZE_APPROVAL', ['ALTER TABLE and ANALYZE were not run']),
];
const closure = {
  schema: 'atlas.kparam09-closure.v1', authority: 'PROPOSAL_ONLY', status: 'PARTIAL', writesPerformed: false, generatedAt: new Date().toISOString(),
  sourceAuthority: { postgres: activity.systemIdentifier, latestBinding, executionsForLatestBinding: executionsForLatest, state: executionsForLatest ? 'REVIEW' : 'CURRENTNESS_UNRESOLVED' },
  recommendations, ontology: { canonicalRegistry: { domainConcepts: domains.length, oboTerms: oboConcepts.length }, t1Aliases: Object.keys(ALIAS_T1).length, canaryCounts: canary.reduce((a: any, c) => ((a[c.outcome] = (a[c.outcome] ?? 0) + 1), a), {}), population, canary },
  hypergraph: { degree, statistics, extendedStatistics: extended, indexes, lineage, csr, comparison }, statistics: activity, projection: queue,
  currentness: { latestBinding, authority, executionsForLatestBinding: executionsForLatest },
};
save('closure.json', closure);
console.log(JSON.stringify({ canary: closure.ontology.canaryCounts, symbolHits: canary.filter((c) => c.exactActiveSymbolMatches).length, bound: canary.filter((c) => c.sourceInLatestBindings).length,
  obo: oboConcepts.length, alias: Object.keys(ALIAS_T1).length, population, degree, statistics, extended, indexes: indexes.length, lineage, csr, comparison, activity, queue, latestBinding, executionsForLatest, cards: cards.length, risks: cards.map((c: any) => c.risk).join(' ') }));
