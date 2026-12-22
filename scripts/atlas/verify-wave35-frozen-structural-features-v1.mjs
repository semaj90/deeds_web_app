import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';

const sha = b => createHash('sha256').update(b).digest('hex');
const receipt = JSON.parse(readFileSync('.tmp/review/wave35-frozen-structural-features-v2-receipt.json','utf8'));
const raw = readFileSync('.tmp/review/wave35-frozen-structural-features-v2.ndjson');
const corpusBytes = readFileSync('.tmp/review/wave35-structural-corpus-v1.json');
const corpus = JSON.parse(corpusBytes), root = realpathSync('.');
if (sha(raw)!==receipt.ndjsonSha256 || sha(corpusBytes)!==receipt.inputSha256) throw Error('ARTIFACT_CHECKSUM');
const lines = raw.toString('utf8').trimEnd().split('\n');
if (lines.length !== corpus.rows.length) throw Error('ROW_COUNT');
let declarations=0, relations=0, domain=0, sections=0, invalidEdges=0;
for (let i=0;i<lines.length;i++) {
  const r=JSON.parse(lines[i]), c=corpus.rows[i], path=realpathSync(resolve(root,c.sourceRef)), rel=relative(root,path);
  if (rel.startsWith('..')||isAbsolute(rel)) throw Error('SOURCE_SCOPE');
  const bytes=readFileSync(path);
  if (r.ordinal!==i || r.candidateId!==c.rowId || r.canonicalId!==c.canonicalId || r.sourceRef!==c.sourceRef ||
      r.sourceRevision!==c.sourceRevision || r.workspaceRevision!==c.workspaceRevision ||
      'sha256:'+sha(bytes)!==c.sourceRevision || r.byteStart!==c.byteStart || r.byteEnd!==c.byteEnd ||
      sha(bytes.subarray(c.byteStart,c.byteEnd))!==c.contentSha256 || r.contentSha256!==c.contentSha256 ||
      r.featureMaskU16!==0x1000 || r.observations.length!==1 || r.observations[0].ordinal!==12 ||
      Math.abs(r.observations[0].value-Math.min(1,Math.log1p(c.byteEnd-c.byteStart)/10))>1e-12 ||
      r.canonicalSymbolId!==null || r.symbolVersionId!==null) throw Error('ROW_BINDING');
  for (const d of r.declarations) {
    if (!Number.isSafeInteger(d.byteStart)||!Number.isSafeInteger(d.byteEnd)||d.byteStart<0||d.byteEnd>bytes.length||
        d.byteEnd<=d.byteStart||sha(bytes.subarray(d.byteStart,d.byteEnd))!==d.sha256) throw Error('DECLARATION_SPAN');
    new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(d.byteStart,d.byteEnd));
  }
  for (const s of r.sections) if (s.startByte<0||s.endByte>bytes.length||s.endByte<=s.startByte||
    sha(bytes.subarray(s.startByte,s.endByte))!==s.textChecksum) throw Error('SECTION_SPAN');
  declarations+=r.declarations.length; relations+=r.relations.length; sections+=r.sections.length; domain+=Number(Boolean(r.domain));
  invalidEdges+=r.relations.filter(e=>!e.endpointsObserved).length;
}
// Negative control: a changed source byte must fail the content identity check.
const first=corpus.rows[0], changed=Buffer.from(readFileSync(resolve(root,first.sourceRef)));
changed[0]^=1;
if ('sha256:'+sha(changed)===first.sourceRevision) throw Error('NEGATIVE_CONTROL_FAILED');
const result={schema:'atlas.wave35.structural-feature-readback.v1',status:'PASS',scope:'LOCAL_SOURCE_AND_PROPOSAL_BINDINGS',
  rows:lines.length,declarations,relations,unresolvedEndpointObservations:invalidEdges,sections,domainProposals:domain,
  canonicalSymbols:0,negativeControl:'SOURCE_DRIFT_REJECTED',inputSha256:sha(raw),canonicalAuthority:false,
  productionAdmission:false,trainingEligible:false};
writeFileSync('.tmp/review/wave35-structural-feature-readback-v1.json',JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify(result));
