"""Materialize a proposed domain lane from the organizer's verified NDJSON."""
import argparse
import hashlib
import json
from pathlib import Path

import pyarrow as pa
import numpy as np


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('directory', type=Path)
    directory = parser.parse_args().directory
    report = json.loads((directory / 'organize-openspec-tasks-v1.json').read_text(encoding='utf8'))
    raw = (directory / 'openspec-tasks-organized-enriched-v1.ndjson').read_bytes()
    digest = hashlib.sha256(raw).hexdigest()
    if digest != report['clustering']['output_sha256']:
        raise ValueError('DOMAIN_EXPORT_CHECKSUM_MISMATCH')
    rows = [json.loads(line) for line in raw.splitlines()]
    vocab = report['clustering']['vocabulary']
    if len(vocab) != 9 or len(set(vocab)) != 9:
        raise ValueError('DOMAIN_VOCAB_INVALID')
    if len({row['taskId'] for row in rows}) != len(rows):
        raise ValueError('DOMAIN_TASK_ID_DUPLICATE')
    signatures = [[int(domain in row['proposedDomains']) for domain in vocab] for row in rows]
    labels = [int(row['cluster_id'].split(':')[1]) for row in rows]
    kmeans = [int(row['kmeans_cluster_id'].split(':')[1]) for row in rows]
    if any((not any(sig)) != (label == 0) or not 0 <= label <= 9 for sig, label in zip(signatures, labels)):
        raise ValueError('DOMAIN_LABEL_INVALID')
    x = np.asarray(signatures, dtype=np.float64)
    active = np.any(x != 0, axis=1)
    unit = x[active] / np.linalg.norm(x[active], axis=1, keepdims=True)
    arrays = {}
    for lane, ids in [('emeans', labels), ('kmeans', kmeans)]:
        centers = np.asarray(report['clustering'][lane + '_centers'], dtype=np.float64)
        if centers.shape != (9, 9) or not np.allclose(np.linalg.norm(centers, axis=1), 1, atol=1e-9):
            raise ValueError('DOMAIN_CENTROID_INVALID')
        indices = np.asarray(ids)[active] - 1
        raw = np.sum(unit * centers[indices], axis=1)
        penalties = (centers @ centers.T).sum(axis=1) - np.sum(centers * centers, axis=1)
        penalty = penalties[indices] / 8 * (report['clustering']['recipe']['repulsion'] if lane == 'emeans' else 0)
        exported = [r['domain_scores'][lane] for r, ok in zip(rows, active) if ok]
        for field, expected in [('rawCosine', raw), ('repulsionPenalty', penalty), ('adjustedScore', raw - penalty)]:
            if not np.allclose([r[field] for r in exported], expected, rtol=0, atol=1e-10):
                raise ValueError('DOMAIN_SCORE_PARITY_FAILED:' + lane + ':' + field)
        arrays[lane] = (centers, raw, penalty)
    ordinal_digest = hashlib.sha256(json.dumps([(r['taskId'], r['taskRevision'], r['sourceSha256'])
        for r in rows], separators=(',', ':'), ensure_ascii=False).encode()).hexdigest()
    metadata = {b'canonicalAuthority': b'false', b'recipe': b'domain-active-basis-v2',
                b'vocabulary': json.dumps(vocab).encode(), b'ordinalMapSha256': ordinal_digest.encode(),
                b'inputSha256': digest.encode(),
                b'sourceExportSha256': report['clustering']['input_sha256'].encode(),
                b'vocabularySha256': hashlib.sha256(json.dumps(vocab, separators=(',', ':')).encode()).hexdigest().encode(),
                b'scoreRevision': b'final-centroid-cosine-v1', b'maskSemantics': b'1=classified'}
    table = pa.table({'ordinal': pa.array(range(len(rows)), type=pa.uint32()),
                      'task_id': [r['taskId'] for r in rows], 'task_revision': [r['taskRevision'] for r in rows],
                      'source_sha256': [r['sourceSha256'] for r in rows],
                      'domain_signature': pa.array(signatures, type=pa.list_(pa.uint8(), 9)),
                      'emeans_cluster': pa.array(labels, type=pa.int32()),
                      'kmeans_cluster': pa.array(kmeans, type=pa.int32()),
                      'active': pa.array(active.tolist()),
                      **{lane + '_' + field: pa.array([r['domain_scores'][lane][field] for r in rows], type=pa.float64())
                         for lane in ('emeans', 'kmeans') for field in ('rawCosine', 'adjustedScore', 'repulsionPenalty')}
                      }).replace_schema_metadata(metadata)
    target = directory / 'domain-lane-v1.arrow'
    with pa.OSFile(str(target), 'wb') as sink, pa.ipc.new_stream(sink, table.schema) as writer:
        writer.write_table(table)
    with pa.memory_map(str(target), 'r') as source:
        restored = pa.ipc.open_stream(source).read_all()
        if not restored.equals(table, check_metadata=True):
            raise ValueError('DOMAIN_ARROW_PARITY_FAILED')
    active_table = table.filter(pa.array(active.tolist()))
    centers_table = pa.table({lane: pa.array(arrays[lane][0].tolist(), type=pa.list_(pa.float64(), 9))
                              for lane in ('emeans', 'kmeans')}).replace_schema_metadata(metadata)
    for name, payload in [('domain-active-v1.arrow', active_table), ('domain-centroids-v1.arrow', centers_table)]:
        destination = directory / name
        with pa.OSFile(str(destination), 'wb') as sink, pa.ipc.new_stream(sink, payload.schema) as writer:
            writer.write_table(payload)
        with pa.memory_map(str(destination), 'r') as source:
            if not pa.ipc.open_stream(source).read_all().equals(payload, check_metadata=True):
                raise ValueError('DOMAIN_ARROW_PARITY_FAILED:' + name)
    names = ['domain-lane-v1.arrow', 'domain-active-v1.arrow', 'domain-centroids-v1.arrow']
    receipt = {'schema': 'atlas.openspec-domain-array-receipt.v1', 'canonicalAuthority': False,
               'sourceExportSha256': report['clustering']['input_sha256'], 'inputSha256': digest,
               'ordinalMapSha256': ordinal_digest, 'vocabulary': vocab, 'recipe': report['clustering']['recipe'],
               'scoreRevision': 'final-centroid-cosine-v1', 'rows': len(rows), 'activeRows': int(active.sum()),
               'artifacts': [{'file': name, 'sha256': hashlib.sha256((directory / name).read_bytes()).hexdigest()}
                             for name in names]}
    (directory / 'domain-array-receipt-v1.json').write_text(json.dumps(receipt, indent=2) + '\n', encoding='utf8')
    print(json.dumps({'rows': len(rows), 'ordinalMapSha256': ordinal_digest,
                      'arrowSha256': hashlib.sha256(target.read_bytes()).hexdigest(), 'parity': 'PASS'}))


if __name__ == '__main__':
    main()
