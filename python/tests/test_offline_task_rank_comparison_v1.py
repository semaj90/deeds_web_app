import hashlib
import json

import pytest

from atlas_compute.offline_task_rank_comparison_v1 import compare


def test_grouped_comparison_and_receipt_refusal(tmp_path):
    source, taxonomy, audit = (tmp_path / name for name in ('source.ndjson', 'tax.ndjson', 'audit.json'))
    tasks, labels = [], []
    for group in range(12):
        ref = f'tasks-{group}.md'
        data = f'file {group}'.encode()
        (tmp_path / ref).write_bytes(data)
        sha = 'sha256:' + hashlib.sha256(data).hexdigest()
        for i in range(4):
            key = f'{group}:{i}'
            domain = 'graph' if i % 2 else 'database'
            identity = dict(taskId=key, taskRevision='r1', sourceRef=ref, sourceSha256=sha)
            tasks.append(dict(**identity, text=f'{domain} {domain} implementation {i}'))
            labels.append(dict(**identity, status='SOURCE_LINE_VERIFIED', tuples=[dict(
                subject=key, sourceRevision=sha, predicate='PROPOSED_DOMAIN', status='PROPOSAL_ONLY', object=domain)]))
    for path, rows in ((source, tasks), (taxonomy, labels)):
        path.write_text(''.join(json.dumps(r) + '\n' for r in rows), encoding='utf-8')
    audit.write_text(json.dumps(dict(inputSha256=hashlib.sha256(source.read_bytes()).hexdigest(),
                                     outputSha256=hashlib.sha256(taxonomy.read_bytes()).hexdigest())))
    report = compare(source, taxonomy, audit, tmp_path, limit=48, neighbors=3)
    assert report['sourceOverlap'] == 0
    assert report['trainSourceFiles'] + report['heldOutSourceFiles'] == 12
    assert report['heldOutRows'] > 0 and report['productionAdmission'] is False
    taxonomy.write_text('{}\n')
    with pytest.raises(ValueError, match='INPUT_RECEIPT_MISMATCH'):
        compare(source, taxonomy, audit, tmp_path, limit=48)
