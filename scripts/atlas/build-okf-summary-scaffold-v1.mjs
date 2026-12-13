#!/usr/bin/env node
/**
 * Read-only .okf/ Summary Scaffold Indexer (PROPOSAL_ONLY, writesPerformed: false).
 * Indexes .okf/ files with domain_class, feature_id, Engram v2 challenger bucket,
 * key-value metadata, and live :8095 OAKLib ATLASDOM concept proposals.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { deriveDomainClass, deriveFeatureId } from './lib/topology-ontology.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const OKF_ROOT = path.join(ROOT, '.okf');
const OUT_JSON = path.join(ROOT, '.tmp', 'review', 'okf-summary-scaffold-20261213.json');
const OUT_MD = path.join(ROOT, '.tmp', 'review', 'okf-summary-scaffold-20261213.md');

const engramV2 = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/atlas/engram-domain-buckets-challenger-v2.json'), 'utf8'));

function walk(dir, acc = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, acc);
    else if (entry.isFile()) acc.push(full);
  }
  return acc;
}

const files = walk(OKF_ROOT).sort();
const domainCounts = {};
const bucketCounts = {};
const entries = [];

for (const file of files) {
  const raw = fs.readFileSync(file);
  const rel = path.relative(ROOT, file).replace(/\\/g, '/');
  const ext = path.extname(file).toLowerCase();
  const text = raw.toString('utf8');
  const okfSubdir = rel.split('/')[1] ?? 'root';
  const okfTopicDomainMap = {
    ontologies: 'ontology',
    concepts: 'ontology',
    predicates: 'ontology',
    domains: 'ontology',
    docs: 'documentation',
    runbooks: 'documentation',
    architecture: 'documentation',
    corpora: 'documentation',
    schemas: 'documentation',
    languages: 'documentation',
    indexes: 'retrieval',
    pipelines: 'agent_orchestration',
    tools: 'agent_orchestration',
    systems: 'backend',
  };
  const domainClass = okfTopicDomainMap[okfSubdir] ?? deriveDomainClass(rel);
  const featureId = deriveFeatureId(rel);
  const normDom = domainClass.trim().toLowerCase();
  const bucketIdx = normDom in engramV2.mapping ? engramV2.mapping[normDom] : null;
  const bucketLabel = bucketIdx === null ? 'UNRESOLVED' : engramV2.bucket_names[bucketIdx];

  const headings = [...text.matchAll(/^#{1,3}\s+(.+)$/gm)].slice(0, 6).map((m) => m[1].trim());
  const kvPairs = {};
  for (const m of text.matchAll(/^([a-zA-Z0-9_.-]+):\s*([^\r\n#]+)$/gm)) {
    const k = m[1].trim();
    const v = m[2].trim();
    if (!(k in kvPairs) && Object.keys(kvPairs).length < 8) kvPairs[k] = v;
  }
  const oboTerms = [...new Set([...text.matchAll(/\b(?:ATLASDOM|OBO|GO|CL):[A-Za-z0-9_.-]+\b/g)].map((m) => m[0]))].slice(0, 8);

  domainCounts[domainClass] = (domainCounts[domainClass] || 0) + 1;
  bucketCounts[bucketLabel] = (bucketCounts[bucketLabel] || 0) + 1;

  entries.push({
    relativePath: rel,
    ext,
    byteLength: raw.length,
    sha256: `sha256:${crypto.createHash('sha256').update(raw).digest('hex')}`,
    domainClass,
    featureId,
    engramV2Bucket: bucketIdx,
    engramV2BucketLabel: bucketLabel,
    headings,
    keyValuePairs: kvPairs,
    oboTerms,
    eg2Status: 'PENDING_EMBEDDING_ADMISSION',
  });
}

let oaklibProbe = { available: false, ontologyRevision: null, matches: [] };
try {
  const res = await fetch('http://127.0.0.1:8095/ontology/oaklib/search', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ terms: Object.keys(domainCounts).slice(0, 12) }),
    signal: AbortSignal.timeout(4000),
  });
  if (res.ok) {
    const json = await res.json();
    oaklibProbe = { available: true, ontologyRevision: json.ontologyRevision ?? null, matches: json.matches ?? [] };
  }
} catch {
  // :8095 optional
}

const scaffold = {
  schema: 'atlas.okf-summary-scaffold.v1',
  generatedAt: new Date().toISOString(),
  canonicalAuthority: false,
  writesPerformed: false,
  totalOkfFiles: entries.length,
  domainCounts,
  engramV2BucketCounts: bucketCounts,
  oaklibProbe,
  entries,
};

fs.mkdirSync(path.dirname(OUT_JSON), { recursive: true });
fs.writeFileSync(OUT_JSON, `${JSON.stringify(scaffold, null, 2)}\n`, 'utf8');

const mdLines = [
  '# `.okf/` Summary Scaffold (`PROPOSAL_ONLY`)',
  '',
  `- Total \`.okf/\` files: **${entries.length}**`,
  `- OAKLib \`:8095\` available: **${oaklibProbe.available}** (ontologyRevision: \`${oaklibProbe.ontologyRevision ?? 'none'}\`)`,
  `- Writes performed: **false** (ready for EG2 embedding once workspace admission is granted)`,
  '',
  '## Domain Counts',
  ...Object.entries(domainCounts).sort((a, b) => b[1] - a[1]).map(([k, v]) => `- \`${k}\`: ${v}`),
  '',
  '## Engram v2 Challenger Buckets',
  ...Object.entries(bucketCounts).sort((a, b) => b[1] - a[1]).map(([k, v]) => `- \`${k}\`: ${v}`),
  '',
  '## Sample `.okf/` Entries (first 15)',
  '| relativePath | domainClass | engramV2BucketLabel | oboTerms |',
  '|---|---|---|---|',
  ...entries.slice(0, 15).map((e) => `| \`${e.relativePath}\` | \`${e.domainClass}\` | \`${e.engramV2BucketLabel}\` | ${e.oboTerms.join(', ') || '-'} |`),
  '',
];
fs.writeFileSync(OUT_MD, mdLines.join('\n'), 'utf8');

console.log(JSON.stringify({
  schema: scaffold.schema,
  totalOkfFiles: scaffold.totalOkfFiles,
  domainCounts: scaffold.domainCounts,
  engramV2BucketCounts: scaffold.engramV2BucketCounts,
  oaklibMatches: oaklibProbe.matches.filter((m) => m.externalIds?.length > 0),
  outJson: '.tmp/review/okf-summary-scaffold-20261213.json',
  outMd: '.tmp/review/okf-summary-scaffold-20261213.md',
}, null, 2));
