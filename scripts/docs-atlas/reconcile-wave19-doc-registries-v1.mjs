import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';

const sha = data => 'sha256:' + createHash('sha256').update(data).digest('hex');
const files = ['docs/.okf/dev/master-doc-taxonomy-index-v1.json',
  'docs/.okf/dev/manifest.json', 'docs/.okf/dev/library-docs-manifest-v1.json'];
const output = resolve(process.argv[2] ?? '');
if (dirname(output) !== resolve('.tmp/review')) throw new Error('REVIEW_OUTPUT_REQUIRED');
const inventories = files.map(file => {
  const bytes = readFileSync(file);
  const doc = JSON.parse(bytes);
  return { file, checksum: sha(bytes), sources: doc.sources.map(s => {
    const urls = (s.urls ?? s.pages ?? []).map(u => {
      if (typeof u !== 'string') throw new Error('INVALID_SOURCE_URL');
      const url = new URL(u);
      if (url.protocol !== 'https:' || url.username || url.password) throw new Error('UNSAFE_SOURCE_URL');
      url.hash = '';
      return url.href;
    });
    return { id: String(s.sourceId ?? s.source_id ?? s.id).toLowerCase(),
      hosts: [...new Set(urls.map(u => new URL(u).hostname))].sort(),
      urls: [...new Set(urls)].sort(), packages: s.packages ?? [],
      installedVersion: s.installedVersion ?? null, sourceRevision: s.sourceRevision ?? null };
  }) };
});
const hosts = new Map();
const identities = [];
for (let i = 0; i < inventories.length; i++) for (let j = i + 1; j < inventories.length; j++) {
  for (const a of inventories[i].sources) for (const b of inventories[j].sources) {
    const commonUrls = a.urls.filter(url => b.urls.includes(url));
    const commonPackages = a.packages.map(p => typeof p === 'string' ? p : p.package)
      .filter(p => p && b.packages.some(q => (typeof q === 'string' ? q : q.package) === p));
    if (a.id !== b.id && !commonUrls.length && !commonPackages.length) continue;
    const versionConflict = !!(a.installedVersion && b.installedVersion && a.installedVersion !== b.installedVersion);
    identities.push({ left: [inventories[i].file, a.id], right: [inventories[j].file, b.id],
      commonUrls, commonPackages, versionConflict,
      status: versionConflict ? 'VERSION_CONFLICT' : 'IDENTITY_CANDIDATE_REVIEW_REQUIRED' });
  }
}
for (const inventory of inventories) for (const s of inventory.sources) for (const host of s.hosts) {
  const list = hosts.get(host) ?? [];
  list.push({ inventory: inventory.file, id: s.id, installedVersion: s.installedVersion });
  hosts.set(host, list);
}
const report = { schema: 'atlas.wave19-doc-registry-reconciliation.v1',
  inventories: inventories.map(({ file, checksum, sources }) => ({ file, checksum, count: sources.length })),
  sharedHostCandidates: [...hosts].filter(([,v]) => new Set(v.map(x => x.inventory)).size > 1)
    .sort(([a],[b]) => a.localeCompare(b)).map(([host, candidates]) => ({ host, candidates,
      status: 'IDENTITY_REVIEW_REQUIRED' })),
  identityCandidates: identities,
  historicalTechnologyAudit: '42 technology roots; historical substring audit, not directly comparable',
  canonicalAuthority: false, writesPerformed: false };
writeFileSync(output, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ inventories: report.inventories, sharedHosts: report.sharedHostCandidates.length }));
