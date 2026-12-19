"""Materialize a proposed domain lane from the organizer's verified NDJSON."""
import argparse
import hashlib
import json
from pathlib import Path

import pyarrow as pa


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
    ordinal_digest = hashlib.sha256(json.dumps([(r['taskId'], r['taskRevision'], r['sourceSha256'])
        for r in rows], separators=(',', ':'), ensure_ascii=False).encode()).hexdigest()
    metadata = {b'canonicalAuthority': b'false', b'recipe': b'domain-active-basis-v2',
                b'vocabulary': json.dumps(vocab).encode(), b'ordinalMapSha256': ordinal_digest.encode(),
                b'inputSha256': digest.encode()}
    table = pa.table({'ordinal': pa.array(range(len(rows)), type=pa.uint32()),
                      'task_id': [r['taskId'] for r in rows], 'task_revision': [r['taskRevision'] for r in rows],
                      'source_sha256': [r['sourceSha256'] for r in rows],
                      'domain_signature': pa.array(signatures, type=pa.list_(pa.uint8(), 9)),
                      'emeans_cluster': pa.array(labels, type=pa.int32()),
                      'kmeans_cluster': pa.array(kmeans, type=pa.int32()),
                      'centroid_cosine': pa.array([r['cluster_cosine'] for r in rows], type=pa.float32())
                      }).replace_schema_metadata(metadata)
    target = directory / 'domain-lane-v1.arrow'
    with pa.OSFile(str(target), 'wb') as sink, pa.ipc.new_stream(sink, table.schema) as writer:
        writer.write_table(table)
    with pa.memory_map(str(target), 'r') as source:
        restored = pa.ipc.open_stream(source).read_all()
        if not restored.equals(table, check_metadata=True):
            raise ValueError('DOMAIN_ARROW_PARITY_FAILED')
    print(json.dumps({'rows': len(rows), 'ordinalMapSha256': ordinal_digest,
                      'arrowSha256': hashlib.sha256(target.read_bytes()).hexdigest(), 'parity': 'PASS'}))


if __name__ == '__main__':
    main()
