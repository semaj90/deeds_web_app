"""Local advisory task organization from the existing OpenSpec NDJSON export."""
from __future__ import annotations

import argparse
import hashlib
import json
import sys
from pathlib import Path

import numpy as np
from sklearn.decomposition import TruncatedSVD
from sklearn.feature_extraction.text import ENGLISH_STOP_WORDS, TfidfVectorizer
from sklearn.preprocessing import normalize
from threadpoolctl import threadpool_limits

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'python'))
from atlas_graph_runtime.task_feature_gate_v1 import validate_task_batch_v1
from atlas_compute.unsupervised_topology_tang_pipeline_v1 import fit_kmeans_and_emeans_v1


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def organize(rows: list[dict], clusters: int = 24) -> tuple[list[dict], dict]:
    validate_task_batch_v1(rows, expected_scope='repo:deeds')
    if clusters < 2 or len(rows) < clusters:
        raise ValueError('INVALID_CLUSTER_COUNT')
    rows = sorted(rows, key=lambda r: r['taskId'])
    with threadpool_limits(limits=4):
        # Stop words affect clustering only. Original text and identity remain unchanged.
        stop = sorted(set(ENGLISH_STOP_WORDS) | {'existing', 'ensure', 'required', 'verify', 'implement', 'use', 'add', 'only', 'must'})
        vectorizer = TfidfVectorizer(ngram_range=(1, 2), max_features=6000, sublinear_tf=True, stop_words=stop)
        sparse = vectorizer.fit_transform([r['text'] for r in rows])
        if min(sparse.shape) < 3:
            raise ValueError('INSUFFICIENT_TEXT_FEATURES')
        svd = TruncatedSVD(n_components=min(64, min(sparse.shape) - 1), random_state=42)
        dense = normalize(svd.fit_transform(sparse))
        result = fit_kmeans_and_emeans_v1(dense, k=clusters, max_iter=20)
        terms = vectorizer.get_feature_names_out()
        labels = result['emeans_labels']
        nonzero = np.asarray(sparse.getnnz(axis=1) > 0)
        summaries = []
        for label in range(clusters):
            members = np.flatnonzero((labels == label) & nonzero)
            if not len(members):
                continue
            weights = np.asarray(sparse[members].mean(axis=0)).ravel()
            top = sorted(range(len(terms)), key=lambda i: (-weights[i], str(terms[i])))[:12]
            domains: dict[str, int] = {}
            for i in members:
                for domain in set(rows[i].get('proposedDomains') or []):
                    domains[domain] = domains.get(domain, 0) + 1
            summaries.append({'cluster': label, 'count': len(members),
                              'terms': [str(terms[i]) for i in top if weights[i] > 0],
                              'proposedDomainCounts': dict(sorted(domains.items()))})
        organized = [{k: r.get(k) for k in ('taskId', 'taskRevision', 'sourceRef', 'sourceSha256', 'scope', 'status', 'proposedDomains')}
                     | {'cluster': int(labels[i]) if nonzero[i] else None,
                        'kmeansCluster': int(result['kmeans_labels'][i]) if nonzero[i] else None,
                        'clusterCosine': float(dense[i] @ result['emeans_centers'][labels[i]]) if nonzero[i] else None,
                        'canonicalAuthority': False} for i, r in enumerate(rows)]
    return organized, {'schema': 'atlas.openspec-task-clusters.v1', 'algorithm': 'tfidf-svd64-existing-emeans-v1',
                       'seed': 42, 'requestedClusters': clusters, 'rows': len(rows), 'unclustered': int((~nonzero).sum()),
                       'stopWordsSha256': digest(json.dumps(stop).encode()), 'clusters': summaries,
                       'comparison': result['receipt'], 'canonicalAuthority': False, 'databaseWrites': False,
                       'taxonomyState': 'EXPORTED_HINTS_UNREVIEWED'}


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument('--input', type=Path, default=ROOT / 'docs/reports/openspec-all-tasks-export-v1.ndjson')
    parser.add_argument('--output-dir', type=Path, default=ROOT / '.tmp/review/openspec-task-clusters-v2')
    parser.add_argument('--clusters', type=int, default=24)
    args = parser.parse_args()
    raw = args.input.read_bytes()
    rows = [json.loads(line) for line in raw.decode('utf-8-sig').splitlines() if line.strip()]
    organized, summary = organize(rows, args.clusters)
    data = ''.join(json.dumps(row, ensure_ascii=False, sort_keys=True) + '\n' for row in organized).encode()
    summary.update(inputSha256=digest(raw), assignmentsSha256=digest(data))
    args.output_dir.mkdir(parents=True, exist_ok=True)
    (args.output_dir / 'assignments.ndjson').write_bytes(data)
    (args.output_dir / 'summary.json').write_text(json.dumps(summary, indent=2, ensure_ascii=False) + '\n', encoding='utf-8')
    print(json.dumps({'rows': len(rows), 'clusters': len(summary['clusters']), 'inputSha256': summary['inputSha256'],
                      'assignmentsSha256': summary['assignmentsSha256'], 'output': str(args.output_dir)}))


if __name__ == '__main__':
    main()
