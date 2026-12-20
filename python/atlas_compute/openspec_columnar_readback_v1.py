"""Read-only parity check for a pinned OpenSpec domain Parquet projection."""
import argparse
import hashlib
import json
import math
from pathlib import Path

import pyarrow.parquet as pq


def sha(data):
    return hashlib.sha256(data).hexdigest()


def verify_columnar(parquet_path, receipt_path, receipt_sha, source_path, selected):
    receipt_bytes = Path(receipt_path).read_bytes()
    if sha(receipt_bytes) != receipt_sha:
        raise ValueError('COLUMNAR_RECEIPT_CHECKSUM_MISMATCH')
    receipt = json.loads(receipt_bytes)
    if receipt.get('schema') != 'atlas.typed-domain-columnar-bench.v1' or receipt.get('canonical_authority') is not False:
        raise ValueError('COLUMNAR_RECEIPT_SCOPE_INVALID')
    data = Path(parquet_path).read_bytes()
    digest = sha(data)
    if not any(item['sha256'] == digest for item in receipt['results']):
        raise ValueError('COLUMNAR_PAYLOAD_CHECKSUM_MISMATCH')
    raw = Path(source_path).read_bytes()
    if sha(raw) != receipt['source_ndjson_sha256']:
        raise ValueError('COLUMNAR_SOURCE_CHECKSUM_MISMATCH')
    import pyarrow as pa
    table = pq.read_table(pa.BufferReader(data))
    metadata = table.schema.metadata or {}
    if metadata.get(b'ordinalMapSha256', b'').decode() != receipt['ordinal_map_sha256']:
        raise ValueError('COLUMNAR_ORDINAL_MAP_MISMATCH')
    source = [json.loads(line) for line in raw.splitlines()]
    rows = table.to_pylist()
    if len(rows) != len(source) or len(rows) != receipt['rows']:
        raise ValueError('COLUMNAR_POPULATION_MISMATCH')
    identities = []
    found = {}
    wanted = set(selected)
    if len(wanted) != len(selected):
        raise ValueError('COLUMNAR_DUPLICATE_SELECTION')
    vocab = json.loads(metadata[b'vocabulary'])
    if len(vocab) != 9 or len(set(vocab)) != 9 or not all(isinstance(v, str) for v in vocab):
        raise ValueError('COLUMNAR_VOCABULARY_INVALID')
    seen = set()
    for i, (row, original) in enumerate(zip(rows, source)):
        identity = [original['taskId'], original['taskRevision'], original['sourceSha256']]
        if not all(isinstance(v, str) and v for v in identity) or identity[0] in seen:
            raise ValueError('COLUMNAR_SOURCE_IDENTITY_INVALID')
        seen.add(identity[0])
        if [row['task_id'], row['task_revision'], row['source_sha256']] != identity or row['ordinal'] != i:
            raise ValueError('COLUMNAR_ROW_IDENTITY_MISMATCH')
        signature = [int(domain in original['proposedDomains']) for domain in vocab]
        if row['domain_signature'] != signature or row['active'] != any(signature):
            raise ValueError('COLUMNAR_SIGNATURE_MISMATCH')
        for lane in ('emeans', 'kmeans'):
            cluster_key = 'cluster_id' if lane == 'emeans' else 'kmeans_cluster_id'
            cluster = original[cluster_key]
            prefix = 'em:' if lane == 'emeans' else 'km:'
            if not isinstance(cluster, str) or not cluster.startswith(prefix) or not cluster[3:].isdigit():
                raise ValueError('COLUMNAR_CLUSTER_INVALID')
            if row[f'{lane}_cluster'] != int(cluster[3:]) or not 0 <= int(cluster[3:]) <= 9:
                raise ValueError('COLUMNAR_CLUSTER_MISMATCH')
            for field in ('rawCosine', 'adjustedScore', 'repulsionPenalty'):
                value = row[f'{lane}_{field}']
                expected = original['domain_scores'][lane][field]
                if value != expected or (value is not None and not math.isfinite(value)):
                    raise ValueError('COLUMNAR_SCORE_MISMATCH')
        identities.append(identity)
        if row['task_id'] in wanted:
            found[row['task_id']] = {'ordinal': i, 'taskRevision': row['task_revision'],
                                    'sourceSha256': row['source_sha256'], 'active': row['active'],
                                    'emeansCluster': row['emeans_cluster'], 'rawCosine': row['emeans_rawCosine']}
    encoded = json.dumps(identities, separators=(',', ':'), ensure_ascii=False).encode()
    if sha(encoded) != receipt['ordinal_map_sha256'] or len(found) != len(wanted):
        raise ValueError('COLUMNAR_SELECTION_OR_MAP_MISMATCH')
    if sum(row['active'] for row in rows) != receipt['active']:
        raise ValueError('COLUMNAR_ACTIVE_COUNT_MISMATCH')
    return {'schema': 'atlas.openspec-columnar-readback.v1', 'status': 'VERIFIED_PROPOSAL_ONLY',
            'payloadSha256': digest, 'receiptSha256': receipt_sha, 'ordinalMapSha256': receipt['ordinal_map_sha256'],
            'rows': len(rows), 'selected': found, 'canonicalAuthority': False}


def main():
    parser = argparse.ArgumentParser()
    for name in ('parquet', 'receipt', 'receipt-sha256', 'source'):
        parser.add_argument('--' + name, required=True)
    args = parser.parse_args()
    import sys
    selected = json.load(sys.stdin)
    print(json.dumps(verify_columnar(args.parquet, args.receipt, args.receipt_sha256, args.source, selected)))


if __name__ == '__main__':
    main()
