import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';

const file = process.argv[2];
if (!file) throw Error('USAGE: node freeze-wave35-lineage-cohort-v1.mjs <replay.json>');
const sha = b => createHash('sha256').update(b).digest('hex');
const bytes = readFileSync(file);
const r = JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, ''));
if (r.schema !== 'atlas.lineage-query-replay.v1' || r.productionAdmission || r.writesPerformed ||
    !Array.isArray(r.identities) || !r.identities.length || r.identities.length > 256 ||
    r.identities.length !== r.availability.length || r.identities.length !== r.values.length ||
    r.identities.length !== r.corpusManifest?.length) throw Error('REPLAY_INVALID');
const root = realpathSync('.');
const seen = new Set();
const candidates = r.identities.map((id, ordinal) => {
  if (seen.has(id.canonicalId)) throw Error('DUPLICATE_CANDIDATE');
  seen.add(id.canonicalId);
  const manifest = r.corpusManifest[ordinal];
  if (manifest.ordinal !== ordinal || manifest.canonicalId !== id.canonicalId ||
      manifest.sourceRevision !== id.sourceRevision || manifest.workspaceRevision !== id.workspaceRevision) throw Error('ORDINAL_BINDING_MISMATCH');
  const path = realpathSync(resolve(root, manifest.sourceRef));
  const rel = relative(root, path);
  if (rel.startsWith('..') || isAbsolute(rel)) throw Error('SOURCE_OUTSIDE_WORKSPACE');
  if (id.sourceRevision !== 'sha256:' + sha(readFileSync(path))) throw Error('SOURCE_DRIFT');
  const mask = r.availability[ordinal], values = r.values[ordinal];
  if (mask.length !== 13 || values.length !== 13 || mask.some((present, i) =>
    typeof present !== 'boolean' || (present ? !Number.isFinite(values[i]) : values[i] !== null))) throw Error('FEATURE_MASK_INVALID');
  // Assigned after grouping source paths and identical source revisions.
  const split = 'UNASSIGNED';
  return { ordinal, canonicalId: id.canonicalId, sourceRef: manifest.sourceRef, sourceRevision: id.sourceRevision,
    workspaceRevision: id.workspaceRevision, split, featureMaskU16: mask.reduce((n, b, i) => n | (b ? 1 << i : 0), 0) };
});
const parent = candidates.map((_,i)=>i);
const find = i => parent[i] === i ? i : (parent[i] = find(parent[i]));
const seen = new Map();
for (const [i,c] of candidates.entries()) {
  for (const key of ['path:'+c.sourceRef,'revision:'+c.sourceRevision]) {
    if (seen.has(key)) parent[find(i)] = find(seen.get(key));
    else seen.set(key,i);
  }
}
const groups = Map.groupBy(candidates.map((_,i)=>i),find);
for (const members of groups.values()) {
  const key = members.map(i=>[candidates[i].sourceRef,candidates[i].sourceRevision].join('|')).sort().join('\n');
  const bucket = parseInt(sha(key).slice(0,8),16)%100;
  for (const i of members) candidates[i].split = bucket < 70 ? 'TRAIN' : bucket < 85 ? 'VALIDATION' : 'HELD_OUT';
}
const byPath = new Map();
for (const c of candidates) {
  const prior = byPath.get(c.sourceRef);
  if (prior && prior !== c.split) throw Error('SOURCE_FAMILY_SPLIT_LEAKAGE');
  byPath.set(c.sourceRef, c.split);
}
const manifest = { schema: 'atlas.wave35-frozen-lineage-cohort.v1', inputSha256: sha(bytes),
  featureSchemaSha256: r.featureSchemaSha256, ordinalChecksum: r.ordinalChecksum,
  candidates, candidateSetSha256: sha(JSON.stringify(candidates)), reviewedLabels: 0,
  status: 'DIAGNOSTIC_ONLY', canonicalAuthority: false, productionAdmission: false, trainingEligible: false };
console.log(JSON.stringify(manifest, null, 2));
