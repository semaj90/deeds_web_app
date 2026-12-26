"""CPU-only MRL diagnostic using the existing normalized-prefix transform."""
import hashlib
import json
from pathlib import Path
import sys
import numpy as np
import requests

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT / 'python'), str(ROOT)]
from atlas_graph_runtime.eg2_onnx_adapter_v1 import Eg2OnnxClientV1
from atlas_graph_runtime.eg2_mrl_latent_sparse_mlp_bridge_v1 import slice_and_normalize_mrl_all_v1
sys_path_dir = str(__import__("pathlib").Path(__file__).resolve().parent)
__import__("sys").path.insert(0, sys_path_dir)
from wave48_run_names import run_name  # noqa: E402

BASE = ROOT / '.tmp/review'
read = lambda p: (BASE / p).read_bytes()
sha = lambda b: hashlib.sha256(b).hexdigest()
report_raw = read(run_name('wave48-parser-depth-features-v1.json'))
report = json.loads(report_raw)
corpus = read('wave48-frozen-enriched-v4.ndjson')
queries = read('wave48-evaluation-cohorts-v4-queries.ndjson')
base = json.loads(read('wave48-frozen-feature-diagnostic-v4.json'))
if sha(corpus) != base['corpusSha256'] or sha(queries) != base['querySha256']:
    raise ValueError('INPUT_BINDING')
docs = {r['candidateId']:r for r in map(json.loads,corpus.splitlines())}
qs = {r['ordinal']:r for r in map(json.loads,queries.splitlines())}
rows = report['rowsDiagnostic']
health = requests.get('http://127.0.0.1:8094/health',timeout=10).json()
if health['providers'] != ['CPUExecutionProvider'] or health['artifact_manifest_sha256'] != base['modelManifest']:
    raise ValueError('MODEL_BINDING')
client = Eg2OnnxClientV1(base_url='http://127.0.0.1:8094',timeout_seconds=120)
def embed(texts, recipe):
    vectors = []
    for i in range(0,len(texts),4):
        result = client.embed(texts[i:i+4],task_prompt_name=recipe,
            expected_artifact_manifest_sha256=base['modelManifest'],expected_instance_id=health['instance_id'])
        if not result.all_normalized or not result.all_finite or result.truncated_count or result.tokenizer_sha256 != base['tokenizerSha256']:
            raise ValueError('EMBEDDING_BINDING')
        vectors.extend(result.vectors)
    return np.asarray(vectors,dtype=np.float32)
qvec=embed([qs[r['queryOrdinal']]['query'] for r in rows],'Retrieval')
dvec=embed([docs[r['candidateId']]['text'] for r in rows],'Document')
qviews,dviews=slice_and_normalize_mrl_all_v1(qvec),slice_and_normalize_mrl_all_v1(dvec)
observations=[]
for i,r in enumerate(rows):
    if (sha(qvec[i].astype('<f4').tobytes()) != r['queryVectorSha256'] or
            sha(dvec[i].astype('<f4').tobytes()) != r['documentVectorSha256'] or
            sha(qs[r['queryOrdinal']]['query'].encode()) != r['querySha256']):
        raise ValueError('VECTOR_DRIFT')
    values,mask=list(r['values']),r['maskU16']
    views={}
    for bit,dim in enumerate((512,256,128),start=1):
        score=float(qviews[dim][i] @ dviews[dim][i])
        if mask & (1<<bit) or not np.isfinite(score):
            raise ValueError('INVALID_MRL')
        values[bit]=score; mask |= 1<<bit
        views[str(dim)]={'querySha256':sha(qviews[dim][i].astype('<f4').tobytes()),
                         'documentSha256':sha(dviews[dim][i].astype('<f4').tobytes())}
    observations.append({'candidateId':r['candidateId'],'querySha256':r['querySha256'],
        'sourceRevision':r['sourceRevision'],'ordinalEpoch':r['ordinalEpoch'],
        'maskU16':mask,'values':values,'mrlVectorDigests':views})
result={'schema':'atlas.wave48.mrl-feature-diagnostic.v1','inputSha256':sha(report_raw),
        'modelManifest':base['modelManifest'],'tokenizerSha256':base['tokenizerSha256'],
        'transform':'slice_and_normalize_mrl_all_v1','observations':observations,
        'availableCells':sum(r['maskU16'].bit_count() for r in observations),
        'canonicalAuthority':False,'productionAdmission':False,'trainingEligible':False}
with (BASE/run_name('wave48-mrl-feature-diagnostic-v1.json')).open('x',encoding='utf8') as out:
    json.dump(result,out,indent=2);out.write('\n')
print(json.dumps({'rows':len(rows),'availableCells':result['availableCells'],'totalCells':len(rows)*13}))
