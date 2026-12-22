import { readFileSync, writeFileSync, realpathSync } from 'node:fs';
import { resolve, relative, isAbsolute, extname } from 'node:path';
import { createHash } from 'node:crypto';
import { bindMixedStructuralObservationV1 } from './lib/mixed-structural-observation-v1.mjs';
const sha = b => createHash('sha256').update(b).digest('hex');
const raw = readFileSync('.tmp/review/lineage-query-replay-v10.json');
const cohort = JSON.parse(raw.toString().replace(/^\uFEFF/, ''));
if (cohort.corpusManifest.length !== 64) throw Error('COHORT_SCOPE');
const root = realpathSync('.'), cache = new Map(), rows = [];
const languages = { '.ts':'typescript', '.tsx':'tsx', '.js':'javascript', '.mjs':'javascript', '.py':'python', '.go':'go', '.rs':'rust' };
for (const m of cohort.corpusManifest) {
  const path = realpathSync(resolve(root,m.sourceRef)), rel = relative(root,path);
  if (rel.startsWith('..') || isAbsolute(rel)) throw Error('SOURCE_SCOPE');
  const bytes = readFileSync(path);
  if ('sha256:' + sha(bytes) !== m.sourceRevision || sha(bytes.subarray(m.byteStart,m.byteEnd)) !== m.contentSha256) throw Error('SOURCE_DRIFT');
  const language = languages[extname(path).toLowerCase()];
  let binding = null, reason = null;
  if (!language || bytes.length > 50000) reason = 'LANGUAGE_OR_SIZE_UNSUPPORTED';
  else {
    const key = JSON.stringify([m.sourceRef,m.sourceRevision,m.workspaceRevision]);
    if (!cache.has(key)) {
      const response = await fetch('http://127.0.0.1:8095/ast/chunk', { method:'POST', headers:{'content-type':'application/json'},
        body:JSON.stringify({ source:new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes), language,
          filePath:m.sourceRef, sourceRef:m.sourceRef, sourceRevision:m.sourceRevision, workspaceRevision:m.workspaceRevision }),
        signal:AbortSignal.timeout(15000) });
      if (!response.ok) throw Error('AST_HTTP_' + response.status);
      cache.set(key,await response.json());
    }
    const response = cache.get(key);
    if (response.syntax_status && response.syntax_status !== 'CLEAN' || response.scan_completeness !== 'COMPLETE' || response.error_tag)
      reason = 'AST_INCOMPLETE_OR_SYNTAX_ERROR';
    else {
      binding = bindMixedStructuralObservationV1({ ...m, sourceBytes:bytes },response);
      const enclosing = binding.graphObservation.nodes.filter(n => ['class','interface','method','function','struct','enum','trait'].includes(n.node_type)
        && n.depth > 0 && n.depth <= 128 && n.byte_start <= m.byteStart && n.byte_end >= m.byteEnd);
      if (!enclosing.length) reason = 'NO_ENCLOSING_DECLARATION';
    }
  }
  rows.push({canonicalId:m.canonicalId,sourceRef:m.sourceRef,sourceRevision:m.sourceRevision,workspaceRevision:m.workspaceRevision,
    contentSha256:m.contentSha256, candidateSpan:{startByte:m.byteStart,endByte:m.byteEnd},
    observationChecksum:binding?.observationChecksum ?? null, graphObservation:binding?.graphObservation ?? null, reason });
}
const report = { schema:'atlas.wave35.triage-ast-observations.v1', cohortSha256:sha(raw), ordinalChecksum:cohort.ordinalChecksum,
  rows, sourceFilesParsed:cache.size, qualifiedDepth:rows.filter(r=>!r.reason).length, canonicalAuthority:false, productionAdmission:false };
writeFileSync('.tmp/review/wave35-triage-ast-observations-v1.json',JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({rows:rows.length,sourceFilesParsed:cache.size,qualifiedDepth:report.qualifiedDepth}));
