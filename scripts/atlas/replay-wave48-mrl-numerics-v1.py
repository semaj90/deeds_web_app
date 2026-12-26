"""Recompute frozen MRL diagnostics on CPU and check exact vector identities."""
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
prior_raw = read(run_name('wave48-parser-depth-features-v1.json'))
prior = json.loads(prior_raw)
report_raw = read(run_name('wave48-mrl-feature-diagnostic-v1.json'))
report = json.loads(report_raw)
base = json.loads(read('wave48-frozen-feature-diagnostic-v4.json'))
corpus = read('wave48-frozen-enriched-v4.ndjson')
queries = read('wave48-evaluation-cohorts-v4-queries.ndjson')
if report['inputSha256'] != sha(prior_raw) or sha(corpus) != base['corpusSha256'] or sha(queries) != base['querySha256']:
    raise ValueError('INPUT_BINDING')
docs = {r['candidateId']:r for r in map(json.loads,corpus.splitlines())}
qs = {r['ordinal']:r for r in map(json.loads,queries.splitlines())}
health = requests.get('http://127.0.0.1:8094/health',timeout=10).json()
if health['providers'] != ['CPUExecutionProvider'] or health['artifact_manifest_sha256'] != report['modelManifest']:
    raise ValueError('MODEL_BINDING')
client = Eg2OnnxClientV1(base_url='http://127.0.0.1:8094',timeout_seconds=120)
max_error = 0.0
for start in range(0,64,4):
    rows = prior['rowsDiagnostic'][start:start+4]
    vectors = []
    for texts,recipe in (([qs[r['queryOrdinal']]['query'] for r in rows],'Retrieval'),
                         ([docs[r['candidateId']]['text'] for r in rows],'Document')):
        result = client.embed(texts,task_prompt_name=recipe,expected_artifact_manifest_sha256=report['modelManifest'],
                              expected_instance_id=health['instance_id'])
        if not result.all_normalized or not result.all_finite or result.truncated_count or result.tokenizer_sha256 != report['tokenizerSha256']:
            raise ValueError('EMBEDDING_BINDING')
        vectors.append(np.asarray(result.vectors,dtype=np.float32))
    q,d = vectors
    qviews,dviews = slice_and_normalize_mrl_all_v1(q),slice_and_normalize_mrl_all_v1(d)
    for i,r in enumerate(rows):
        observed = report['observations'][start+i]
        if (sha(q[i].astype('<f4').tobytes()) != r['queryVectorSha256'] or
                sha(d[i].astype('<f4').tobytes()) != r['documentVectorSha256'] or observed['candidateId'] != r['candidateId']):
            raise ValueError('BASE_VECTOR_BINDING')
        for bit,dim in enumerate((512,256,128),start=1):
            digest = observed['mrlVectorDigests'][str(dim)]
            if (sha(qviews[dim][i].astype('<f4').tobytes()) != digest['querySha256'] or
                    sha(dviews[dim][i].astype('<f4').tobytes()) != digest['documentSha256']):
                raise ValueError('MRL_VECTOR_BINDING')
            error = abs(float(qviews[dim][i] @ dviews[dim][i])-observed['values'][bit])
            max_error = max(max_error,error)
            if error > 1e-6:
                raise ValueError('COSINE_DRIFT')
receipt = {'schema':'atlas.wave48.mrl-numeric-readback.v1','reportSha256':sha(report_raw),'rows':64,
           'verifiedScores':192,'maxAbsoluteError':max_error,'workspaceAdmission':False,'canonicalWrites':False}
with (BASE/run_name('wave48-mrl-numeric-readback-v1.json')).open('x',encoding='utf8') as out:
    json.dump(receipt,out,indent=2);out.write('\n')
print(json.dumps(receipt))
