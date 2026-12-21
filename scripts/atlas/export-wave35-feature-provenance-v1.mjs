import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const sha=b=>createHash('sha256').update(b).digest('hex');
const raw=readFileSync('.tmp/review/wave35-eg2-query-diagnostic-v1.json'), p=JSON.parse(raw), q=p.projection;
const producers=['EG2_CPU_TRT_DIAGNOSTIC','EG2_MRL512_CPU_TRT_DIAGNOSTIC','EG2_MRL256_CPU_TRT_DIAGNOSTIC',
  'EG2_MRL128_CPU_TRT_DIAGNOSTIC','BM25_CSR_CPU_REFERENCE','BYTE_NGRAM_CSR_CPU','OBO','GRAPHSAGE','PPR',
  'SYMBOL_REGISTRY','WEIGHTED_QUERY_PLANNER','AST_DECLARATION','SOURCE_BYTE_SPAN'];
if(q.identities.length!==64||q.values.length!==64||q.availability.length!==64||q.featureNames.length!==13||p.observations.length!==64)
  throw Error('FEATURE_SHAPE');
const rows=q.identities.map((id,i)=>{
  const o=p.observations[i];if(id.canonicalId!==o.canonicalId||id.sourceRevision!==o.sourceRevision||
    id.workspaceRevision!==o.workspaceRevision)throw Error('ORDINAL_IDENTITY');
  let mask=0;
  const features=q.featureNames.map((name,j)=>{
    const available=q.availability[i][j];if(typeof available!=='boolean')throw Error('MASK_TYPE');
    const value=available?q.values[i][j]:null;if(available&&!Number.isFinite(value))throw Error('VALUE');
    if(available)mask|=1<<j;
    return {ordinal:j,name,available,value,producer:available?producers[j]:null,
      refusalReason:available?null:'NO_QUALIFIED_OBSERVATION',
      evidence:available?{sourceRevision:id.sourceRevision,workspaceRevision:id.workspaceRevision,
        querySha256:p.querySha256,queryVectorSha256:p.queryVectorSha256,
        inputSha256:o.inputSha256,representationId:j<4?p.documentRepresentationId:null,
        normalization:j<4?'EXISTING_EG2_MRL_V1':j===4?'COHORT_MAX':j===12?'LOG1P_DIV_10':null}:null};
  });
  return {...id,ordinal:i,featureMaskU16:mask,features};
});
const output={schema:'atlas.wave35.feature-provenance.v1',inputSha256:sha(raw),featureSchemaSha256:q.featureSchemaSha256,
  ordinalChecksum:p.ordinalChecksum,queryModelRevision:p.queryModelRevision,documentModelRevisions:p.documentModelRevisions,
  qualification:p.qualification,rows,canonicalAuthority:false,productionAdmission:false,trainingEligible:false};
const json=JSON.stringify(output,null,2)+'\n';writeFileSync('.tmp/review/wave35-feature-provenance-v1.json',json);
console.log(JSON.stringify({rows:rows.length,masks:[...new Set(rows.map(r=>'0x'+r.featureMaskU16.toString(16)))],sha256:sha(json)}));
