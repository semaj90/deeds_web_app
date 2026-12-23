"""Materialize available query-bound observations; missing producers remain masked."""
import hashlib
import json
import math
from pathlib import Path
import sys
import numpy as np
import requests

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'python'))
sys.path.insert(0, str(ROOT))
from atlas_graph_runtime.tree_node_ppr_hmm_multihead_ranker_v1 import (
    ATLAS_RANK_FEATURE_NAMES_V1, atlas_rank_feature_schema_sha256_v1,
    assemble_13d_candidate_feature_batch_v1, plan_weighted_user_query_v1)
from atlas_graph_runtime.eg2_obo_byte_ngram_8k_upsert_pipeline_v1 import score_byte_ngrams_csr_torch_v1
from atlas_graph_runtime.eg2_onnx_adapter_v1 import Eg2OnnxClientV1


def sha(b):
    return hashlib.sha256(b).hexdigest()


def main():
    base = ROOT / '.tmp/review'
    read = lambda name: (base / name).read_bytes()
    corpus_raw = read('wave48-frozen-enriched-v4.ndjson')
    corpus = json.loads(read('wave48-frozen-enriched-v4.json'))
    qraw = read('wave48-evaluation-cohorts-v4-queries.ndjson')
    cohort = json.loads(read('wave48-evaluation-cohorts-v4.json'))
    sparse = json.loads(read('wave48-frozen-bm25-diagnostic-v2.json'))
    if sha(corpus_raw) != corpus['payloadSha256'] or sha(qraw) != cohort['hashes']['queries'] or \
            sparse['corpusSha256'] != sha(corpus_raw) or sparse['querySha256'] != sha(qraw):
        raise ValueError('INPUT_BINDING')
    rows = {r['candidateId']:r for r in map(json.loads,corpus_raw.splitlines())}
    queries = list(map(json.loads,qraw.splitlines()))
    dense = json.loads(read('wave48-frozen-eg2-diagnostic-v2.json'))
    if dense['corpusSha256'] != sha(corpus_raw) or dense['querySha256'] != sha(qraw):
        raise ValueError('DENSE_BINDING')
    health = requests.get('http://127.0.0.1:8094/health',timeout=10).json()
    if health['providers'] != ['CPUExecutionProvider'] or health['artifact_manifest_sha256'] != dense['modelManifest']:
        raise ValueError('MODEL_BINDING')
    client = Eg2OnnxClientV1(base_url='http://127.0.0.1:8094',timeout_seconds=120)
    def embed(texts, recipe):
        result=client.embed(texts,task_prompt_name=recipe,expected_artifact_manifest_sha256=dense['modelManifest'],
                            expected_instance_id=health['instance_id'])
        if not result.all_normalized or not result.all_finite or result.truncated_count or result.tokenizer_sha256 != dense['tokenizerSha256']:
            raise ValueError('EMBEDDING_QUALIFICATION')
        return np.asarray(result.vectors,dtype=np.float32)
    selected = [(q, rows[h['top'][0]]) for q,h in zip(queries[:64],sparse['results'][:64],strict=True) if h['top']]
    def batch(texts,recipe):
        return np.vstack([embed(texts[i:i+4],recipe) for i in range(0,len(texts),4)])
    qvec=batch([q['query'] for q,_ in selected],'Retrieval')
    dvec=batch([r['text'] for _,r in selected],'Document')
    cosines={(q['ordinal'],r['candidateId']):float(qvec[i] @ dvec[i]) for i,(q,r) in enumerate(selected)}
    vector_digests={q['ordinal']:(sha(qvec[i].astype('<f4').tobytes()),sha(dvec[i].astype('<f4').tobytes()))
                    for i,(q,r) in enumerate(selected)}
    observations = []
    # A bounded sample matches the existing 64-row diagnostic contract.
    for q, hit in zip(queries[:64], sparse['results'][:64], strict=True):
        if q['ordinal'] != hit['ordinal']:
            raise ValueError('QUERY_BINDING')
        selected = [rows[cid] for cid in hit['top'][:1]]
        if not selected:
            continue
        row = selected[0]
        grams = score_byte_ngrams_csr_torch_v1([row['text']], q['query'], prefer_cuda=False)['scores'][0]
        terms = plan_weighted_user_query_v1(q['query'])['weightedTerms']
        values = dict.fromkeys(ATLAS_RANK_FEATURE_NAMES_V1)
        values['eg2_768_cos'] = cosines[(q['ordinal'],row['candidateId'])]
        scores = {s['candidateId']:s['score'] for s in hit['scores']}
        maximum = max(scores.values(), default=0)
        if row['candidateId'] in scores and maximum > 0:
            values['bm25_csr_norm'] = scores[row['candidateId']] / maximum
        if row['symbolName']:
            import re
            values['explicit_symbol_hit'] = float(bool(re.search(r'(?<!\w)' + re.escape(row['symbolName']) + r'(?!\w)', q['query'])))
        values['byte_ngram_csr_norm'] = float(grams)
        values['user_term_weight_norm'] = min(1.0,sum(float(t['weight']) for t in terms if t['term'] in row['text'].lower())/6.0)
        values['byte_span_log_norm'] = min(1.0,math.log1p(row['endByte']-row['startByte'])/10.0)
        # Top-10 membership alone does not supply the BM25 score or an exact symbol producer.
        matrix, masks = assemble_13d_candidate_feature_batch_v1([values])
        mask = sum(1<<i for i, available in enumerate(masks[0]) if available)
        observations.append({'queryOrdinal':q['ordinal'],'querySha256':sha(q['query'].encode()),
            'candidateId':row['candidateId'],'sourceRevision':row['sourceRevision'],
            'sourceRef':row['sourceRef'],'contentSha256':row['contentSha256'],'candidateOrdinal':row['ordinal'],
            'queryVectorSha256':vector_digests[q['ordinal']][0],
            'documentVectorSha256':vector_digests[q['ordinal']][1],
            'ordinalEpoch':corpus['ordinalEpoch'],'maskU16':mask,'values':matrix[0].tolist(),
            'available':[name for i,name in enumerate(ATLAS_RANK_FEATURE_NAMES_V1) if mask & (1<<i)]})
    report={'schema':'atlas.frozen-query-feature-diagnostic.v1','corpusSha256':sha(corpus_raw),
        'querySha256':sha(qraw),'featureNames':ATLAS_RANK_FEATURE_NAMES_V1,
        'ordinalEpoch':corpus['ordinalEpoch'],'modelManifest':dense['modelManifest'],
        'tokenizerSha256':dense['tokenizerSha256'],'recipes':['Retrieval','Document'],
        'workspaceRevision':None,'graphRevision':None,'sparseReceiptSha256':sha(read('wave48-frozen-bm25-diagnostic-v2.json')),
        'featureSchemaSha256':atlas_rank_feature_schema_sha256_v1(),'rows':observations,
        'canonicalAuthority':False,'productionAdmission':False,'trainingEligible':False}
    with (base/'wave48-frozen-feature-diagnostic-v4.json').open('x',encoding='utf8') as out:
        json.dump(report,out,separators=(',',':'))
    print(json.dumps({'rows':len(observations),'masks':sorted(set(r['maskU16'] for r in observations))}))

if __name__ == '__main__':
    main()
