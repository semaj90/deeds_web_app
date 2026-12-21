import { readFileSync, writeFileSync, realpathSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';

const sha = bytes => 'sha256:' + createHash('sha256').update(bytes).digest('hex');
const corpus = JSON.parse(readFileSync('.tmp/review/wave35-structural-corpus-v1.json', 'utf8'));
const ast = JSON.parse(readFileSync('.tmp/review/wave35-ast-canary-v1.json', 'utf8'));
const root = realpathSync('.');
const results = [];
for (const observation of ast.results.filter(r => r.status === 'SOURCE_BOUND_OBSERVATION')) {
  const row = corpus.rows.find(r => r.sourceRef === observation.sourceRef && r.sourceRevision === observation.sourceRevision);
  if (!row || results.length >= 10) continue;
  const path = realpathSync(resolve(row.sourceRef));
  const rel = relative(root, path);
  if (rel.startsWith('..') || isAbsolute(rel)) throw new Error('SOURCE_OUTSIDE_REPO');
  const bytes = readFileSync(path);
  if (bytes.length > 50000 || sha(bytes) !== row.sourceRevision) continue;
  const response = await fetch('http://127.0.0.1:8095/classify', {
    method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(15000),
    body: JSON.stringify({ text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), sourceRef: row.sourceRef,
      sourceRevision: row.sourceRevision, workspaceRevision: row.workspaceRevision, language: observation.language }),
  });
  if (!response.ok) { results.push({ sourceRef: row.sourceRef, status: 'REFUSED', httpStatus: response.status }); continue; }
  const proposal = await response.json();
  if (proposal.sourceRef !== row.sourceRef || proposal.sourceRevision !== row.sourceRevision ||
      proposal.workspaceRevision !== row.workspaceRevision || proposal.canonicalAuthority !== false ||
      proposal.writesPerformed !== false) throw new Error('CLASSIFICATION_IDENTITY_OR_AUTHORITY_MISMATCH');
  results.push({ sourceRef: row.sourceRef, sourceRevision: row.sourceRevision, workspaceRevision: row.workspaceRevision,
    status: 'PROPOSAL_ONLY', domain: proposal.domain, atlasdomCandidate: proposal.atlasdomCandidate ?? null,
    ontologyLabels: proposal.ontologyLabels, ruleMatched: proposal.signal?.ruleMatched,
    proposalChecksum: proposal.proposalChecksum, classifierRevision: proposal.signal?.classifierRevision,
    mappingRevision: proposal.signal?.mappingRevision, canonicalSymbolId: null, reviewed: false,
    entityExtraction: 'NOT_RUN' });
}
const report = { schema: 'atlas.wave35.domain-canary.v1', results, canonicalAuthority: false,
  productionAdmission: false, trainingEligible: false, writesPerformed: false };
writeFileSync('.tmp/review/wave35-domain-canary-v1.json', JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ proposals: results.filter(r => r.status === 'PROPOSAL_ONLY').length,
  mapped: results.filter(r => r.atlasdomCandidate).length, reviewed: 0 }));
