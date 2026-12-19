import { createHash } from 'node:crypto';

// Identity of the existing Python FourHead ABI, pinned by its schema digest.
const schemaRevision = 'atlas-rank-features-v1';
const schemaSha256 = '9e8694089dfbfe2b0b7dea2ce07003148f35f24b7a679e85141362e10d2326a3';
const identityKey = r => JSON.stringify([r?.canonicalId, r?.sourceRevision, r?.workspaceRevision]);

export function bindQualifiedRankProjectionV1(rows, projection, fusedKeys) {
  const names = projection?.featureNames;
  if (projection?.featureSchemaRevision !== schemaRevision || projection?.featureSchemaSha256 !== schemaSha256
    || !Array.isArray(names) || names.length !== 13
    || createHash('sha256').update(JSON.stringify({ featureNames: names, revision: schemaRevision,
      schema: 'atlas.rank-feature-schema.v1' })).digest('hex') !== schemaSha256)
    throw new Error('MIXED_RANK_SCHEMA_INVALID');
  const { identities, values, availability } = projection;
  if (![identities, values, availability].every(a => Array.isArray(a) && a.length === rows.length))
    throw new Error('MIXED_RANK_PROJECTION_SHAPE_INVALID');
  const byIdentity = new Map();
  const ids = new Set();
  for (let i = 0; i < identities.length; i++) {
    const id = identities[i], v = values[i], m = availability[i];
    if (![id?.canonicalId, id?.sourceRevision, id?.workspaceRevision].every(x => typeof x === 'string' && x.length)
      || ids.has(id.canonicalId) || !Array.isArray(v) || v.length !== 13 || !Array.isArray(m) || m.length !== 13
      || v.some((x, j) => !Number.isFinite(x) || typeof m[j] !== 'boolean' || (!m[j] && x !== 0)))
      throw new Error('MIXED_RANK_BINDING_INVALID');
    ids.add(id.canonicalId);
    byIdentity.set(identityKey(id), { canonicalId: id.canonicalId, sourceRevision: id.sourceRevision,
      workspaceRevision: id.workspaceRevision, values: v, availability: m });
  }
  const seen = new Set();
  return rows.map(row => {
    const key = identityKey(row), bound = byIdentity.get(key);
    if (!bound || seen.has(key) || !fusedKeys.has('PACKET_CANDIDATE:' + row.canonicalId))
      throw new Error('MIXED_RANK_BINDING_INVALID');
    seen.add(key);
    return bound;
  });
}

// Coverage is diagnostic. An unverified checkpoint cannot authorize scoring.
export function assessReadonlyRankCoverageV1(rows) {
  if (!Array.isArray(rows) || !rows.length || rows.some(r => !Array.isArray(r.availability)
    || r.availability.length !== 13 || r.availability.some(v => typeof v !== 'boolean')))
    throw new Error('MIXED_RANK_COVERAGE_INVALID');
  const available = rows.reduce((sum, r) => sum + r.availability.filter(Boolean).length, 0);
  const featureCoverage = available / (rows.length * 13);
  const completeRows = rows.filter(r => r.availability.every(Boolean)).length;
  return { featureCoverage, minimumCoverage: 0.8, completeRows, eligible: false,
    reason: featureCoverage < 0.8 ? 'FEATURE_COVERAGE_BELOW_GATE' : 'REVIEWED_CHECKPOINT_REQUIRED' };
}
