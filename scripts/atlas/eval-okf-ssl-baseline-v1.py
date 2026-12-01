#!/usr/bin/env python3
"""Trials 00/05: frozen EG2 (CPU q8 on 127.0.0.1:8094) against BM25 on automatic heading -> section pairs.

The test split is never read. Pairs are unreviewed and each query has one assumed answer, so these are
diagnostic numbers for this pool, not retrieval accuracy.
"""
import argparse
import hashlib
import json
import math
import re
import sys
import urllib.request
from collections import Counter
from pathlib import Path

import numpy as np

URL = 'http://127.0.0.1:8094'
PROMPTS = {'search_result': 'task: search result | query: ', 'code_retrieval': 'task: code retrieval | query: '}


def call(path, payload=None):
    request = urllib.request.Request(URL + path, None if payload is None else json.dumps(payload).encode(), {'content-type': 'application/json'})
    with urllib.request.urlopen(request, timeout=180) as response:
        return json.load(response)


def embed(texts, batch=16):
    vectors = []
    for start in range(0, len(texts), batch):
        result = call('/embed', {'texts': texts[start:start + batch], 'dims': [768]})
        vectors.extend(result['embeddings']['768'])
    matrix = np.asarray(vectors, dtype=np.float32)
    if matrix.shape != (len(texts), 768) or not np.isfinite(matrix).all() or (np.linalg.norm(matrix, axis=1) == 0).any():
        raise SystemExit('INVALID_EMBEDDING_MATRIX')
    return matrix


def prefix(matrix, size):
    cut = matrix[:, :size]
    return cut / np.linalg.norm(cut, axis=1, keepdims=True)


def terms(text):
    return re.findall(r'[a-z0-9_]{2,}', text.lower())


def bm25(queries, documents, k1=1.2, b=0.75):
    tokenised = [Counter(terms(d)) for d in documents]
    lengths = np.array([sum(c.values()) for c in tokenised], dtype=np.float64)
    frequency = Counter(t for c in tokenised for t in c)
    scores = np.zeros((len(queries), len(documents)))
    for qi, query in enumerate(queries):
        for term in set(terms(query)):
            if term not in frequency:
                continue
            idf = math.log(1 + (len(documents) - frequency[term] + 0.5) / (frequency[term] + 0.5))
            tf = np.array([c.get(term, 0) for c in tokenised], dtype=np.float64)
            scores[qi] += idf * tf * (k1 + 1) / (tf + k1 * (1 - b + b * lengths / lengths.mean()))
    return scores


def ranks(scores):
    """Rank of the paired document (same index). Ties count against the system."""
    own = scores[np.arange(len(scores)), np.arange(len(scores))]
    return (scores >= own[:, None]).sum(axis=1)


def metrics(r, mask):
    r = r[mask]
    return {'queries': int(len(r)), 'recallAt1': round(float((r <= 1).mean()), 4), 'recallAt10': round(float((r <= 10).mean()), 4),
            'mrr': round(float((1 / r).mean()), 4)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--dataset', required=True, type=Path)
    parser.add_argument('--out', required=True, type=Path)
    args = parser.parse_args()
    if args.out.exists():
        raise SystemExit('OUTPUT_EXISTS')
    data = args.dataset.read_bytes()
    rows = [json.loads(line) for line in data.decode('utf-8').splitlines() if line.strip()]
    rows = [r for r in rows if r['split'] in ('train', 'validation')]
    health = call('/health')
    documents = [f"title: none | text: {r['positive'].strip()}" for r in rows]
    doc_vectors = embed(documents)
    splits = {'train_and_validation': np.ones(len(rows), bool), 'validation_only': np.array([r['split'] == 'validation' for r in rows])}
    results = {'bm25': {n: metrics(ranks(bm25([r['anchor'] for r in rows], [r['positive'] for r in rows])), m) for n, m in splits.items()}}
    for name, instruction in PROMPTS.items():
        query_vectors = embed([instruction + r['anchor'] for r in rows])
        full = prefix(query_vectors, 768) @ prefix(doc_vectors, 768).T
        for size in (768, 512, 256, 128):
            scores = prefix(query_vectors, size) @ prefix(doc_vectors, size).T
            results[f'{name}_{size}'] = {n: metrics(ranks(scores), m) for n, m in splits.items()}
        # 256-d picks 20 candidates, 768-d reorders them; everything else stays behind them.
        coarse = prefix(query_vectors, 256) @ prefix(doc_vectors, 256).T
        keep = np.argsort(-coarse, axis=1, kind='stable')[:, :20]
        staged = np.full_like(full, -2.0)
        np.put_along_axis(staged, keep, np.take_along_axis(full, keep, axis=1), axis=1)
        results[f'{name}_256_top20_rescore768'] = {n: metrics(ranks(staged), m) for n, m in splits.items()}
    report = {'schema': 'atlas.okf-ssl-baseline.v1', 'datasetSha256': hashlib.sha256(data).hexdigest(), 'poolDocuments': len(rows),
              'testSplitRead': False, 'embedder': {k: health.get(k) for k in ('model_id', 'providers', 'max_tokens')},
              'labels': 'automatic, unreviewed, one assumed positive per query', 'results': results,
              'relevanceQualityProven': False, 'datastoreWritesPerformed': False}
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8', newline='\n')
    print(f"pool {len(rows)}  {report['embedder']['model_id']}")
    print(f"{'system':38}" + ''.join(f'{h:>26}' for h in ('all R@1 / R@10 / MRR', 'validation R@1/R@10/MRR')))
    for name, value in results.items():
        print(f'{name:38}' + ''.join(f"{v['recallAt1']:>10.3f}{v['recallAt10']:>8.3f}{v['mrr']:>8.3f}" for v in value.values()))
    return 0


if __name__ == '__main__':
    sys.exit(main())
