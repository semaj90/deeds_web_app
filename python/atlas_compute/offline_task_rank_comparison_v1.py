"""Bounded source-grouped CPU comparison on proposed OpenSpec domain labels.

Labels are silver proposals, never reviewed ground truth. No stores are written.
"""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path

from .offline_task_tiers_v1 import canonical, file_sha, records


def compare(source, taxonomy, audit, workspace, *, limit=2000, neighbors=12, seed=42):
    import numpy as np
    from scipy import sparse
    from sklearn.feature_extraction.text import TfidfVectorizer
    from sklearn.preprocessing import normalize
    from .sparse_spectral_labels_v1 import solve_sparse_spectral_labels_v1

    if not 10 <= limit <= 5000 or not 1 <= neighbors <= 32:
        raise ValueError('COMPARISON_BOUNDS_INVALID')
    receipt = json.loads(Path(audit).read_text(encoding='utf-8-sig'))
    source_sha, tax_sha = file_sha(source), file_sha(taxonomy)
    if receipt.get('inputSha256') != source_sha or receipt.get('outputSha256') != tax_sha:
        raise ValueError('INPUT_RECEIPT_MISMATCH')
    root = Path(workspace).resolve(strict=True)
    hashes, tasks = {}, {}
    for r in records(source):
        if r['taskId'] in tasks:
            raise ValueError('DUPLICATE_TASK_ID')
        tasks[r['taskId']] = r
    candidates = []
    seen = set()
    for r in records(taxonomy):
        key = r['taskId']
        if key in seen:
            raise ValueError('DUPLICATE_TAXONOMY_ID')
        seen.add(key)
        t = tasks.get(key)
        if (not t or r.get('status') != 'SOURCE_LINE_VERIFIED' or
                any(r.get(k) != t.get(k) for k in ('taskRevision', 'sourceRef', 'sourceSha256'))):
            continue
        ref = r['sourceRef']
        if ref not in hashes:
            path = (root / ref).resolve()
            if not path.is_relative_to(root):
                raise ValueError('SOURCE_OUTSIDE_WORKSPACE')
            hashes[ref] = file_sha(path) if path.is_file() else None
        if hashes[ref] != r['sourceSha256'].removeprefix('sha256:'):
            continue
        labels = sorted({p['object'] for p in r.get('tuples', [])
                         if p.get('subject') == key and p.get('sourceRevision') == r['sourceSha256']
                         and p.get('predicate') == 'PROPOSED_DOMAIN' and p.get('status') == 'PROPOSAL_ONLY'})
        if len(labels) == 1 and isinstance(t.get('text'), str) and t['text'].strip():
            candidates.append((key, ref, r['sourceSha256'], t['text'], labels[0]))
    # Stable bounded sample independent of file enumeration order.
    candidates.sort(key=lambda r: hashlib.sha256(f'{seed}:{r[0]}'.encode()).digest())
    rows = candidates[:limit]
    if len(rows) < 10:
        raise ValueError('INSUFFICIENT_CURRENT_SINGLE_LABEL_ROWS')
    refs = [r[1] for r in rows]
    held = np.array([int.from_bytes(hashlib.sha256(f'{seed}:{ref}'.encode()).digest()[:4], 'big') % 4 == 0
                     for ref in refs])
    classes = sorted({r[4] for r, h in zip(rows, held) if not h})
    lookup = {c: i for i, c in enumerate(classes)}
    truth = np.array([lookup.get(r[4], -1) for r in rows])
    if not held.any() or len(classes) < 2:
        raise ValueError('INSUFFICIENT_GROUPED_SPLIT')
    x = TfidfVectorizer(ngram_range=(1, 2), max_features=20000, sublinear_tf=True).fit_transform([r[3] for r in rows])
    # Transductive graph uses text only. Exclude all same-source edges.
    ii, jj, vv = [], [], []
    for start in range(0, len(rows), 64):
        sim = (x[start:start + 64] @ x.T).toarray()
        for offset, scores in enumerate(sim):
            i = start + offset
            scores[np.array([ref == refs[i] for ref in refs])] = 0
            order = np.argsort(-scores, kind='stable')[:neighbors]
            for j in order:
                if scores[j] > 0:
                    ii.append(i); jj.append(int(j)); vv.append(float(scores[j]))
    a = sparse.csr_matrix((vv, (ii, jj)), shape=(len(rows), len(rows)))
    a = a.maximum(a.T)
    seed_labels = np.where(held, -1, truth).astype(np.int64)
    ordinal_sha = hashlib.sha256(canonical([r[:3] for r in rows]).encode()).hexdigest()
    diff = solve_sparse_spectral_labels_v1(a, seed_labels, ordinal_checksum=ordinal_sha,
                                          graph_revision='diagnostic:' + tax_sha)
    centroids = normalize(sparse.vstack([sparse.csr_matrix(x[seed_labels == c].mean(axis=0))
                                        for c in range(len(classes))]))
    centroid_scores = (x[held] @ centroids.T).toarray()
    held_indices = np.flatnonzero(held)

    def metrics(scores, available):
        rr, hit1, hit3, evaluated, unknown = [], 0, 0, 0, 0
        for pos, i in enumerate(held_indices):
            if truth[i] < 0:
                unknown += 1
                continue
            evaluated += 1
            if not available[pos]:
                rr.append(0.0)
                continue
            order = np.argsort(-scores[pos], kind='stable')
            rank = int(np.flatnonzero(order == truth[i])[0]) + 1
            rr.append(1 / rank); hit1 += rank == 1; hit3 += rank <= 3
        return dict(evaluated=evaluated, unseenClass=unknown, coverage=float(np.mean(available)),
                    top1=hit1 / evaluated if evaluated else None, top3=hit3 / evaluated if evaluated else None,
                    mrr=float(np.mean(rr)) if rr else None)

    return dict(schema='atlas.offline-task-rank-comparison.v1', authority='PROPOSAL_ONLY',
                labelAuthority='SILVER_PROPOSED_DOMAIN', backend='CPU', sourceSha256=source_sha,
                taxonomySha256=tax_sha, ordinalMapSha256=ordinal_sha, seed=seed, rows=len(rows),
                trainRows=int((~held).sum()), heldOutRows=int(held.sum()),
                trainSourceFiles=len({r for r, h in zip(refs, held) if not h}),
                heldOutSourceFiles=len({r for r, h in zip(refs, held) if h}), sourceOverlap=0,
                graphNnz=a.nnz, neighbors=neighbors, residual=diff['residual'],
                centroid=metrics(centroid_scores, np.max(centroid_scores, axis=1) > 0),
                diffusion=metrics(diff['probabilities'][held], diff['available'][held]),
                gpu='NOT_REQUESTED', productionAdmission=False)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    for name in ('source', 'taxonomy', 'audit', 'workspace', 'output'):
        p.add_argument('--' + name, required=True)
    p.add_argument('--limit', type=int, default=2000)
    p.add_argument('--neighbors', type=int, default=12)
    args = p.parse_args()
    report = compare(args.source, args.taxonomy, args.audit, args.workspace, limit=args.limit, neighbors=args.neighbors)
    with Path(args.output).open('x', encoding='utf-8', newline='\n') as out:
        out.write(canonical(report) + '\n')
    print(canonical(report))


if __name__ == '__main__':
    main()
