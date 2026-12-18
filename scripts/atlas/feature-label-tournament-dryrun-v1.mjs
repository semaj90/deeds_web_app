// Read-only dry run of the feature_label tournament over an exported TSV sample.
// Usage: node scripts/atlas/feature-label-tournament-dryrun-v1.mjs <sample.tsv> <receipt.json>
// Columns: packet_key, source_ref, feature_label, domain_class, domain_confidence,
//          pagerank_score, kmeans_cluster_id, lexical_keywords ('|'-joined).
// --historical-inventory uses the local read-only PG18 inventory and requires node --import tsx.
import { readFileSync, writeFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { loadRepoEnv, resolveDatabaseUrl, REPO_ROOT } from './connection-config.mjs';
import { sourceBytesMatchRevisionV1, decodeSourceUtf8V1, isSha256SourceRevisionV1 } from './lib/source-byte-revision-v1.mjs';
import { buildIndex, tokenize } from './openspec-task-fts-index-v1.mjs';
import { FeatureLabelEvidenceRowV1Schema, FL_EVIDENCE_FEATURES_V1, FL_EVIDENCE_ABI_V1,
  signalMaskV1, evidenceRowKeyV1, evidenceRowKeyV2 } from './lib/feature-label-evidence-row-v1.mjs';
import { fileURLToPath } from 'node:url';
import { pickFeatureLabelV1, isFilenameLikeV1, proposeFunctionalLabelsV1 } from './lib/feature-label-candidate-v1.mjs';
import { readFeatureLabelRegistryV1, FEATURE_LABEL_REGISTRY_PATH } from './lib/pass2-feature-label-candidates-v1.mjs';
import { createHash } from 'node:crypto';

const registry = readFeatureLabelRegistryV1(new URL('../../' + FEATURE_LABEL_REGISTRY_PATH, import.meta.url));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

export function buildRecordsV1(tsv) {
  return tsv.split(/\r?\n/).filter((line) => line.trim() !== '').map((line) => {
    const [packet_key, source_ref, feature_label, , , , , keywords, symbols, identifiers] = line.split('\t');
    const candidates = [
      { method: 'CURRENT_FEATURE_LABEL', label: feature_label || '(empty)', score: null },
      ...proposeFunctionalLabelsV1({ SYMBOL: symbols, IDENTIFIER: identifiers, KEYWORD: keywords }, registry.entries, source_ref),
    ];
    return { packet_key, source_ref, candidates };
  });
}

export function summarizeV1(records) {
  const out = { total: records.length, rejected: 0, winners: 0, noWinner: 0, ties: 0, currentLabelFilenameLike: 0, byWinnerMethod: {}, noWinnerReasons: {} };
  for (const r of records) {
    if (isFilenameLikeV1(r.candidates[0].label, r.source_ref)) out.currentLabelFilenameLike += 1;
    const res = pickFeatureLabelV1(r);
    if (res.status === 'REJECTED') out.rejected += 1;
    else if (res.status === 'WINNER') { out.winners += 1; out.byWinnerMethod[res.method] = (out.byWinnerMethod[res.method] || 0) + 1; }
    else if (res.status === 'TIE') out.ties += 1;
    else { out.noWinner += 1; out.noWinnerReasons[res.reason] = (out.noWinnerReasons[res.reason] || 0) + 1; }
  }
  return out;
}

// Explicit historical inventory mode. Byte equality licenses a diagnostic only.
// A local snapshot cannot confer a Workstation grant or a reviewed outcome.
async function readInventory() {
  const env = loadRepoEnv();
  if (env.ATLAS_DATA_ENVIRONMENT?.trim()) throw new Error('HISTORICAL_INVENTORY_REQUIRES_UNSCOPED_PROFILE');
  const url = new URL(resolveDatabaseUrl(env));
  if (!['127.0.0.1', 'localhost'].includes(url.hostname) || url.port !== '5434' || url.pathname !== '/legal_ai_db') {
    throw new Error('HISTORICAL_INVENTORY_ENDPOINT_MISMATCH');
  }
  const { Client } = createRequire(new URL('../../sveltekit-frontend/package.json', import.meta.url))('pg');
  const client = new Client({ connectionString: url.href, connectionTimeoutMillis: 4000 });
  await client.connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await client.query("SET LOCAL statement_timeout='10s'");
    const { rows: [db] } = await client.query("SELECT current_database() AS db, current_setting('transaction_read_only') AS ro");
    if (db.db !== 'legal_ai_db' || db.ro !== 'on') throw new Error('INVENTORY_IDENTITY_INVALID');
    const { rows } = await client.query(
      "SELECT packet_key, source_ref, source_revision, workspace_revision_key FROM public.atlas_packets " +
      "WHERE source_revision ~ '^sha256:[a-f0-9]{64}$' AND workspace_revision_key ~ '^sha256:[a-f0-9]{64}$' " +
      "AND source_ref ~ '[.](ts|js|mjs|cjs|mts)$' ORDER BY md5(packet_key), packet_key COLLATE \"C\" LIMIT 3000");
    return rows;
  } finally {
    await client.query('ROLLBACK').catch(() => {});
    await client.end();
  }
}

const splitWords = value => value.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replaceAll('_', ' ');
const revision = object => 'sha256:' + sha(JSON.stringify(object));
const extractorPath = '../../sveltekit-frontend/src/lib/server/analysis/ast-grep-extractor.ts';

export async function sampleInventory(rows) {
  const { scopeSourceRefV1 } = await import('../../sveltekit-frontend/src/lib/server/labels/feature-label-classifier-v1.ts');
  const { extractAstFeatures, extractDependencyFeatures } = await import(extractorPath);
  const excluded = {};
  const exclude = key => { excluded[key] = (excluded[key] ?? 0) + 1; };
  const packets = [];
  const root = realpathSync(REPO_ROOT);
  const seen = new Set();
  for (const identity of rows) {
    if (packets.length === 300) break;
    const ref = identity.source_ref;
    const reason = scopeSourceRefV1(ref);
    if (reason) { exclude(reason); continue; }
    if (!isSha256SourceRevisionV1(identity.workspace_revision_key) || !isSha256SourceRevisionV1(identity.source_revision)
      || !/^(ace:)?packet:[A-Za-z0-9:_.-]+$/.test(identity.packet_key)) { exclude('INVALID_IDENTITY'); continue; }
    if (seen.has(identity.packet_key)) throw new Error('DUPLICATE_PACKET_KEY');
    seen.add(identity.packet_key);
    if (!/^[^:\\]+[.](ts|js|mjs|cjs|mts)$/.test(ref) || path.isAbsolute(ref) ||
        ref.split('/').some(part => !part || part === '.' || part === '..')) { exclude('UNSAFE_SOURCE'); continue; }
    const file = path.resolve(root, ref);
    let bytes;
    try {
      if (realpathSync(file) !== file) { exclude('NONCANONICAL_PATH'); continue; }
      const stat = statSync(file);
      if (!stat.isFile() || stat.size > 256 * 1024) { exclude('OUT_OF_BOUNDS'); continue; }
      bytes = readFileSync(file);
    } catch (error) {
      if (!['ENOENT', 'ENOTDIR'].includes(error.code)) throw error;
      exclude('MISSING_FILE'); continue;
    }
    if (!sourceBytesMatchRevisionV1(bytes, identity.source_revision)) { exclude('REVISION_MISMATCH'); continue; }
    let code;
    try { code = decodeSourceUtf8V1(bytes); } catch { exclude('INVALID_UTF8'); continue; }
    const witnesses = [];
    for (const obs of [...await extractAstFeatures(code, ref), ...await extractDependencyFeatures(code)]) {
      const { byteStart, byteEnd, ruleId, name, type } = obs;
      const field = type === 'ast_import' ? 'IMPORT' : 'SYMBOL';
      // Module specifiers must be package names. Relative filenames cannot propose a label.
      if (field === 'IMPORT' && !/^(?:@[\w-]+\/)?[\w-]+$/.test(name)) continue;
      const value = field === 'IMPORT' ? name.split('/').at(-1) : (obs.captures?.method ?? name);
      if (!/^[\w$-]+$/.test(value) || !Number.isInteger(byteStart) || !Number.isInteger(byteEnd)
        || byteStart < 0 || byteEnd <= byteStart || byteEnd > bytes.length) continue;
      const span = bytes.subarray(byteStart, byteEnd);
      if (!span.includes(value)) continue;
      witnesses.push({ field, value, byteStart, byteEnd, ruleId, spanSha256: sha(span) });
    }
    packets.push({ identity, witnesses });
  }
  return { packets, excluded };
}

export function evaluateInventory({ packets, excluded }) {
  if (packets.length > 300) throw new Error('INVENTORY_LIMIT_EXCEEDED');
  if (new Set(packets.map(p => p.identity.packet_key)).size !== packets.length) throw new Error('DUPLICATE_PACKET_KEY');
  const workspaces = new Set(packets.map(p => p.identity.workspace_revision_key));
  if (workspaces.size > 1) throw new Error('MIXED_WORKSPACE_REVISIONS');
  const producer = Object.fromEntries(['./feature-label-tournament-dryrun-v1.mjs', './lib/feature-label-candidate-v1.mjs',
    './lib/pass2-feature-label-candidates-v1.mjs', './lib/feature-label-evidence-row-v1.mjs', './openspec-task-fts-index-v1.mjs',
    extractorPath, '../../sveltekit-frontend/src/lib/server/labels/feature-label-classifier-v1.ts']
    .map(file => [file, sha(readFileSync(new URL(file, import.meta.url)))]));
  const sampleRevision = revision(packets);
  const registrySha256 = sha(registry.bytes);
  const featureRevision = revision({ sampleRevision, producer, registrySha256 });
  const index = buildIndex(packets.map(({ identity, witnesses }) => ({
    id: identity.packet_key, text: witnesses.map(w => splitWords(w.value)).join(' '),
  })));
  // Lexical support is correlated with the AST witnesses. Record it for
  // evaluation without giving those observations another vote.
  const aliases = new Map();
  function support(alias, packetKey) {
    if (!tokenize(splitWords(alias)).length) return null;
    if (!aliases.has(alias)) aliases.set(alias, new Map(index.search(splitWords(alias), packets.length).map(h => [h.id, h.score])));
    const raw = aliases.get(alias).get(packetKey) ?? 0;
    return raw / (1 + raw);
  }
  const missing = Object.fromEntries(FL_EVIDENCE_FEATURES_V1.map(k => [k, 0]));
  const stats = { packets: packets.length, multiCandidate: 0, winners: 0, ties: 0, noCandidate: 0, evidenceRows: 0, missing };
  const results = packets.map(({ identity, witnesses }) => {
    const { packet_key, source_ref, source_revision } = identity;
    const values = field => witnesses.filter(w => w.field === field).map(w => w.value).join('|');
    const fields = { SYMBOL: values('SYMBOL'), IMPORT: values('IMPORT') };
    const candidates = proposeFunctionalLabelsV1(fields, registry.entries, source_ref);
    const result = candidates.length ? pickFeatureLabelV1({ packet_key, source_ref, candidates })
      : { status: 'NO_WINNER', reason: 'NO_MATCHING_ALIAS', confidence: null, topK: [] };
    if (result.status === 'REJECTED') throw new Error('INVALID_TOURNAMENT_CANDIDATES');
    if (candidates.length > 1) stats.multiCandidate++;
    if (result.status === 'WINNER') stats.winners++;
    else if (result.status === 'TIE') stats.ties++;
    else stats.noCandidate++;
    const evidence = [];
    for (const field of ['SYMBOL', 'IMPORT']) {
      if (!fields[field]) continue;
      for (const candidate of proposeFunctionalLabelsV1({ [field]: fields[field] }, registry.entries, source_ref)) {
        const features = Object.fromEntries(FL_EVIDENCE_FEATURES_V1.map(k => [k, null]));
        features[field === 'SYMBOL' ? 'ast_symbol_support' : 'import_support'] = candidate.score;
        const scores = candidate.witnesses.map(w => support(w.alias, packet_key)).filter(v => v !== null);
        if (scores.length) features.bm25_phrase = Math.max(...scores);
        const null_reasons = {};
        for (const name of FL_EVIDENCE_FEATURES_V1) if (features[name] === null) {
          missing[name]++;
          null_reasons[name] = ['ast_symbol_support', 'import_support'].includes(name) ? 'NOT_APPLICABLE'
            : name === 'bm25_phrase' ? 'SOURCE_EMPTY' : 'NOT_ADMITTED';
        }
        const row = FeatureLabelEvidenceRowV1Schema.parse({
          abi: FL_EVIDENCE_ABI_V1, packet_key, source_ref, source_revision, feature_revision: featureRevision,
          candidate_method: field === 'SYMBOL' ? 'AST_SYMBOL' : 'IMPORT', candidate_label: candidate.label, features, null_reasons,
        });
        evidence.push({ row, key: evidenceRowKeyV1(row), identityKeyV2: evidenceRowKeyV2(row), mask: signalMaskV1(features), matches: candidate.witnesses });
        stats.evidenceRows++;
      }
    }
    return { identity, witnesses, result, evidence };
  });
  return {
    schema: 'atlas.feature-label-inventory-preview.v1', historicalWorkspaceRevision: packets[0]?.identity.workspace_revision_key ?? null,
    sampleRevision, featureRevision, registrySha256, producer, excluded, stats,
    sampling: 'First 300 in MD5 packet-key order after scope, file size and exact byte checks. Scan cap 3000 JS/TS rows.',
    lexical: 'Max matching alias token BM25 over observed declarations and package imports, x/(1+x). Diagnostic only.',
    canonicalAuthority: false, trainingEligible: false, writesPerformed: false, admitted: false, results,
  };
}

async function main() {
  const [inPath, outPath] = process.argv.slice(2);
  if (!inPath || !outPath) {
    console.error('usage: feature-label-tournament-dryrun-v1.mjs <sample.tsv> <receipt.json>');
    process.exit(2);
  }
  if (inPath === '--historical-inventory') {
    const rows = await readInventory();
    const preview = { profile: 'legacy-unscoped', database: 'legal_ai_db', ...evaluateInventory(await sampleInventory(rows)) };
    const receipt = { ...preview, receiptRevision: revision(preview) };
    writeFileSync(outPath, JSON.stringify(receipt, null, 2), { flag: 'wx' });
    console.log(JSON.stringify({ ...receipt.stats, excluded: receipt.excluded, receiptRevision: receipt.receiptRevision }));
    return;
  }
  const tsv = readFileSync(inPath, 'utf8');
  const records = buildRecordsV1(tsv);
  const receipt = {
    schema: 'atlas.feature-label-tournament-dryrun.v2',
    registrySha256: sha(registry.bytes), inputSha256: sha(tsv),
    trainingEligible: false, canonicalAuthority: false, writesPerformed: false,
    authority: 'DRY_RUN_ONLY_NO_CANONICAL_WRITE',
    input: inPath,
    summary: summarizeV1(records),
    results: records.map((r) => ({ packet_key: r.packet_key, source_ref: r.source_ref, result: pickFeatureLabelV1(r) })),
  };
  writeFileSync(outPath, JSON.stringify(receipt, null, 2), { flag: 'wx' });
  console.log(JSON.stringify(receipt.summary, null, 2));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main();
