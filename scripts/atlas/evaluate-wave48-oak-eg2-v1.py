"""Bounded CPU EG2/BM25/RRF comparison on source-bound OAK documentation."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import sys
import time
os.environ['CUDA_VISIBLE_DEVICES'] = ''
ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT / 'python'), str(ROOT)]
import numpy as np
from atlas_graph_runtime.eg2_onnx_adapter_v1 import Eg2OnnxClientV1
BASE = ROOT / '.tmp/review/wave48-oak-capture-index-v3'
sha = lambda b: hashlib.sha256(b).hexdigest()
receipt_raw = (BASE / 'receipt.json').read_bytes()
receipt = json.loads(receipt_raw)
raw = (BASE / 'chunks.ndjson').read_bytes()
if sha(raw) != receipt['payloadSha256']['chunks.ndjson']:
    raise ValueError('CORPUS_DIGEST')
all_chunks = list(map(json.loads, raw.splitlines()))
# Include all introduction chunks, then a deterministic page-diverse sample.
intro = [c for c in all_chunks if c['sourceUrl'].endswith('/introduction.html')]
others = sorted((c for c in all_chunks if c not in intro), key=lambda c: sha(c['chunkId'].encode()))
seen, sample = set(), []
for c in others:
    if c['sourceUrl'] not in seen:
        seen.add(c['sourceUrl']); sample.append(c)
    if len(sample) == 128 - len(intro):
        break
chunks = intro + sample
if len(chunks) != 128 or any(sha(c['text'].encode()) != c['contentSha256'] for c in chunks):
    raise ValueError('SAMPLE_BINDING')
queries = [
    ('How do I create an OAK adapter and use basic_search for a T cell?', ['basic_search', 'get_adapter']),
    ('How does outgoing_relationship_map return ontology relationships?', ['outgoing_relationship_map']),
    ('How do OAK interfaces support graph traversal?', ['Graph Traversal']),
    ('How do I run a basic command line ontology lookup with runoak?', ['runoak']),
]
spec = importlib.util.spec_from_file_location('bm25_reference', ROOT / 'scripts/atlas/eval-okf-ssl-baseline-v1.py')
baseline = importlib.util.module_from_spec(spec); spec.loader.exec_module(baseline)
client = Eg2OnnxClientV1(base_url='http://127.0.0.1:8094', timeout_seconds=120)
health = client.health()
if health['providers'] != ['CPUExecutionProvider'] or health['artifacts']['tokenizer_sha256'] != receipt['tokenizerSha256']:
    raise ValueError('CPU_MODEL_BINDING')
def embed(texts, recipe):
    out = []
    for i in range(0, len(texts), 4):
        r = client.embed(texts[i:i+4], task_prompt_name=recipe,
            expected_artifact_manifest_sha256=health['artifact_manifest_sha256'], expected_instance_id=health['instance_id'])
        if not r.all_normalized or not r.all_finite or r.truncated_count or r.tokenizer_sha256 != receipt['tokenizerSha256']:
            raise ValueError('VECTOR_BINDING')
        out.extend(r.vectors)
    return np.asarray(out, dtype='<f4')
start = time.perf_counter()
q = embed([q for q, _ in queries], 'Retrieval')
d = embed([c['text'] for c in chunks], 'Document')
dense = q @ d.T
lexical = baseline.bm25([q for q, _ in queries], [c['text'] for c in chunks])
def order(scores):
    return sorted(range(len(chunks)), key=lambda i: (-float(scores[i]), chunks[i]['chunkId']))
def metrics(ranking, anchors):
    relevant = {i for i, c in enumerate(chunks) if all(a.casefold() in c['text'].casefold() for a in anchors)}
    hits = [int(i in relevant) for i in ranking[:10]]
    dcg = sum(h / np.log2(i+2) for i, h in enumerate(hits))
    ideal = sum(1 / np.log2(i+2) for i in range(min(10, len(relevant))))
    return {'relevantWeak': len(relevant), 'recallAt10': sum(hits)/len(relevant) if relevant else None,
            'ndcgAt10': float(dcg/ideal) if ideal else None}
results = []
for j, (query, anchors) in enumerate(queries):
    a, b = order(dense[j]), order(lexical[j])
    fusion = np.zeros(len(chunks))
    for ranks in (a, b):
        for rank, i in enumerate(ranks, 1):
            fusion[i] += 1 / (60 + rank)
    rankings = {'eg2': a, 'bm25': b, 'rrf': order(fusion)}
    results.append({'query': query, 'anchors': anchors, 'metrics': {k: metrics(v, anchors) for k,v in rankings.items()},
                    'top': {k: [{'chunkId': chunks[i]['chunkId'], 'sourceUrl': chunks[i]['sourceUrl'],
                                'score': float(dense[j,i]) if k == 'eg2' else float(lexical[j,i]) if k == 'bm25' else float(fusion[i])}
                               for i in v[:10]] for k,v in rankings.items()}})
report = {'schema': 'atlas.wave48.oak-eg2-evaluation.v1', 'indexReceiptSha256': sha(receipt_raw),
          'sampleIds': [c['chunkId'] for c in chunks], 'artifactManifestSha256': health['artifact_manifest_sha256'],
          'queryVectorSha256': sha(q.tobytes()), 'documentVectorSha256': sha(d.tobytes()),
          'elapsedMs': (time.perf_counter()-start)*1000, 'results': results, 'labelStatus': 'WEAK_LITERAL_ANCHORS',
          'canonicalAuthority': False, 'productionAdmission': False, 'trainingEligible': False}
with (BASE / 'eg2-evaluation-v1.json').open('x', encoding='utf8') as f:
    json.dump(report, f, indent=2); f.write('\n')
print(json.dumps({'sample': len(chunks), 'elapsedMs': report['elapsedMs'], 'metrics': [r['metrics'] for r in results]}))
