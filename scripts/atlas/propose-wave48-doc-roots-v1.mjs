import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

// Official roots are acquisition proposals. Versions and capture receipts remain unbound.
const roots = [
  ['cuvs-cpp','https://docs.nvidia.com/cuvs/api-reference/cpp-api-documentation'],
  ['clang-ast','https://clang.llvm.org/docs/LibASTMatchers.html'],
  ['tree-sitter','https://tree-sitter.github.io/tree-sitter/using-parsers/'],
  ['pytorch-aten','https://docs.pytorch.org/cppdocs/api/aten/index.html'],
  ['scipy-svd','https://docs.scipy.org/doc/scipy/reference/generated/scipy.sparse.linalg.svds.html'],
  ['scipy-eigsh','https://docs.scipy.org/doc/scipy/tutorial/arpack.html'],
  ['umap','https://umap-learn.readthedocs.io/en/latest/basic_usage.html'],
];
const sha = b => createHash('sha256').update(b).digest('hex');
const raw = readFileSync('docs/.okf/dev/manifest.json');
const manifest = JSON.parse(raw);
const entries = roots.map(([topic,url]) => {
  const host = new URL(url).hostname;
  const matches = manifest.sources.filter(s => (s.pages ?? []).some(p => {
    try {return new URL(p).hostname === host;} catch {return false;}
  }));
  return {topic,url,officialHost:host,registeredHostMatches:matches.map(s=>s.source_id),
    version:null,captureChecksum:null,status:'PROPOSAL_ONLY',
    next:'Verify installed version and existing local capture before acquisition'};
});
const report = {schema:'atlas.wave48.doc-root-proposal.v1',manifestSha256:sha(raw),
  entries,acquisitionPolicy:{maxPages:5,concurrency:2,paidRequestsAuthorized:false},
  canonicalAuthority:false,productionAdmission:false,trainingEligible:false,writesPerformed:false};
writeFileSync('.tmp/review/wave48-doc-root-proposal-v1.json',JSON.stringify(report,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({entries:entries.length,manifestSha256:report.manifestSha256}));
