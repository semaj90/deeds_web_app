"""CPU EG2 diagnostic on the frozen proposal; provisional labels only."""
import hashlib
import argparse
import json
from pathlib import Path
import sys
import time

import numpy as np
import requests

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'python'))
from atlas_graph_runtime.eg2_onnx_adapter_v1 import Eg2OnnxClientV1


def sha(b):
    return hashlib.sha256(b).hexdigest()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--output', default='.tmp/review/wave48-frozen-eg2-diagnostic-v2.json')
    parser.add_argument('--matrix-prefix', help='Optional new local artifact path prefix')
    args = parser.parse_args()
    output = ROOT / args.output
    matrix_prefix = ROOT / args.matrix_prefix if args.matrix_prefix else None
    targets = [output] + ([Path(str(matrix_prefix) + suffix) for suffix in ('.f32le', '.json')] if matrix_prefix else [])
    if any(p.exists() for p in targets):
        raise FileExistsError('OUTPUT_EXISTS')
    base = ROOT / '.tmp/review'
    raw = (base / 'wave48-frozen-enriched-v4.ndjson').read_bytes()
    manifest = json.loads((base / 'wave48-frozen-enriched-v4.json').read_bytes())
    cohort = json.loads((base / 'wave48-evaluation-cohorts-v4.json').read_bytes())
    queries_raw = (base / 'wave48-evaluation-cohorts-v4-queries.ndjson').read_bytes()
    if sha(raw) != manifest['payloadSha256'] or sha(queries_raw) != cohort['hashes']['queries'] or cohort['corpusSha256'] != sha(raw):
        raise ValueError('CORPUS_BINDING')
    rows = [json.loads(x) for x in raw.splitlines()]
    queries = [json.loads(x) for x in queries_raw.splitlines()]
    health = requests.get('http://127.0.0.1:8094/health', timeout=10).json()
    if health['providers'] != ['CPUExecutionProvider']:
        raise ValueError('CPU_ONLY')
    client = Eg2OnnxClientV1(base_url='http://127.0.0.1:8094', timeout_seconds=120)
    def embed(texts, recipe):
        result = client.embed(texts, task_prompt_name=recipe,
            expected_artifact_manifest_sha256=health['artifact_manifest_sha256'], expected_instance_id=health['instance_id'])
        if not result.all_normalized or not result.all_finite or result.truncated_count or result.tokenizer_sha256 != health['artifacts']['tokenizer_sha256']:
            raise ValueError('EMBEDDING_QUALIFICATION')
        return np.asarray(result.vectors, dtype=np.float32)
    start = time.perf_counter()
    def batch(items, recipe):
        return np.vstack([embed(items[i:i+4], recipe) for i in range(0, len(items), 4)])
    docs = batch([r['text'] for r in rows], 'Document')
    # Derived local artifact, bound to the exact ordered corpus for topology replay.
    if matrix_prefix:
        matrix_path = Path(str(matrix_prefix) + '.f32le')
        with matrix_path.open('xb') as out:
            out.write(docs.astype('<f4', copy=False).tobytes(order='C'))
        matrix_receipt = {'schema':'atlas.frozen-eg2-matrix.v1','corpusSha256':sha(raw),
            'ordinalEpoch':manifest['ordinalEpoch'],'modelManifest':health['artifact_manifest_sha256'],
            'tokenizerSha256':health['artifacts']['tokenizer_sha256'],'recipe':'Document',
            'shape':list(docs.shape),'dtype':'float32-le','matrixSha256':sha(matrix_path.read_bytes()),
            'trainingEligible':False,'productionAdmission':False}
        with Path(str(matrix_prefix) + '.json').open('x',encoding='utf8') as out:
            json.dump(matrix_receipt,out,indent=2)
    qvec = batch([q['query'] for q in queries], 'Retrieval')
    scores = qvec @ docs.T
    results = []
    for q, values in zip(queries, scores):
        top = np.argsort(-values, kind='stable')[:10]
        ids = [rows[int(i)]['candidateId'] for i in top]
        expected = set(q['expectedCandidateIds'])
        rank = next((i+1 for i, cid in enumerate(ids) if cid in expected), None)
        results.append({'ordinal':q['ordinal'], 'kind':q['queryKind'], 'top':ids,
            'reciprocalRank':1/rank if rank else 0, 'hitAt10':bool(rank) if expected else None})
    positive = [r for r in results if r['hitAt10'] is not None]
    report = {'schema':'atlas.frozen-eg2-diagnostic.v1', 'corpusSha256':sha(raw), 'querySha256':sha(queries_raw),
        'ordinalEpoch':manifest['ordinalEpoch'], 'modelManifest':health['artifact_manifest_sha256'],
        'tokenizerSha256':health['artifacts']['tokenizer_sha256'], 'recipes':['Document','Retrieval'],
        'rows':len(rows), 'queries':len(queries), 'positiveQueries':len(positive),
        'hitAt10':sum(r['hitAt10'] for r in positive)/len(positive),
        'mrrAt10':sum(r['reciprocalRank'] for r in positive)/len(positive),
        'elapsedMs':round((time.perf_counter()-start)*1000), 'results':results,
        'labelStatus':'PROVISIONAL_SOURCE_MATCH', 'negativeAbstentionMeasured':False,
        'canonicalAuthority':False, 'productionAdmission':False, 'trainingEligible':False}
    with output.open('x', encoding='utf8') as out:
        json.dump(report, out, separators=(',', ':'))
    print(json.dumps({k:report[k] for k in ('rows','queries','positiveQueries','hitAt10','mrrAt10','elapsedMs')}), flush=True)


if __name__ == '__main__':
    main()
