import { createHash } from 'node:crypto';

const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const nonempty = (v) => typeof v === 'string' && v.trim().length > 0;
const revision = (v) => typeof v === 'string' && /^sha256:[a-f0-9]{64}$/i.test(v);

// Coverage is a structural audit. It cannot establish source or graph admission.
export function auditFrozenSymbolCoverageV1(manifest, bytes) {
  if (manifest?.schema !== 'atlas.frozen-symbol-oak-corpus-manifest.v1'
    || String(manifest.artifacts?.ndjsonSha256 ?? '').replace(/^sha256:/i, '').toLowerCase() !== digest(bytes)) {
    throw new Error('FROZEN_SYMBOL_CORPUS_DIGEST_MISMATCH');
  }
  const rows = bytes.toString('utf8').split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
  if (rows.length !== manifest.rowCount) throw new Error('FROZEN_SYMBOL_CORPUS_COUNT_MISMATCH');
  const counts = { rows: rows.length, missingSymbolVersion: 0, missingSourceRevision: 0,
    missingPacket: 0, invalidSpan: 0, unknownDomain: 0, missingConceptEvidence: 0,
    missingWorkspaceRevision: 0, duplicateSymbolVersion: 0 };
  const domains = Object.create(null);
  const splits = Object.create(null);
  const reasons = [];
  const versions = new Set();
  const familySplits = new Map();
  const sourceSplits = new Map();
  for (const row of rows) {
    if (row.schema !== 'atlas.frozen-symbol-oak-row.v1') throw new Error('FROZEN_SYMBOL_ROW_SCHEMA_INVALID');
    const issues = [];
    const flag = (key) => { counts[key]++; issues.push(key); };
    if (!nonempty(row.symbol_version_id)) flag('missingSymbolVersion');
    else if (versions.has(row.symbol_version_id)) flag('duplicateSymbolVersion');
    else versions.add(row.symbol_version_id);
    if (!revision(row.source_revision)) flag('missingSourceRevision');
    if (!nonempty(row.packet_key)) flag('missingPacket');
    const start = Number(row.byte_start), end = Number(row.byte_end);
    if (row.byte_start == null || row.byte_end == null || !Number.isSafeInteger(start)
      || !Number.isSafeInteger(end) || start < 0 || end <= start) flag('invalidSpan');
    const domain = nonempty(row.domain_class) ? row.domain_class : 'UNKNOWN';
    if (domain.toUpperCase() === 'UNKNOWN') flag('unknownDomain');
    domains[domain] = (domains[domain] ?? 0) + 1;
    // A filename-derived feature ID is not reviewed concept evidence.
    if (!Array.isArray(row.concept_refs) || row.concept_refs.length === 0) flag('missingConceptEvidence');
    if (!revision(row.workspace_revision)) flag('missingWorkspaceRevision');
    if (!['train', 'val', 'eval'].includes(row.split)) throw new Error('FROZEN_SYMBOL_SPLIT_INVALID');
    splits[row.split] = (splits[row.split] ?? 0) + 1;
    for (const [map, key] of [[familySplits, row.source_family], [sourceSplits, row.source_ref]]) {
      if (!nonempty(key)) throw new Error('FROZEN_SYMBOL_GROUP_ID_MISSING');
      if (map.has(key) && map.get(key) !== row.split) throw new Error('FROZEN_SYMBOL_SPLIT_LEAKAGE');
      map.set(key, row.split);
    }
    if (issues.length) reasons.push({ stableSymbolId: row.stable_symbol_id ?? null, issues });
  }
  return { schema: 'atlas.frozen-symbol-coverage-audit.v1', inputSha256: digest(bytes), counts,
    domains, splits, affectedRows: reasons.length, reasons, canonicalAuthority: false,
    productionAdmission: false, trainingEligible: false };
}
