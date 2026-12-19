"""Read-only, source-verified classification canary for local cluster assignments."""
import argparse
import hashlib
import json
import re
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def sha(data):
    return 'sha256:' + hashlib.sha256(data).hexdigest()


def verify_source(row, root):
    path = (root / row['sourceRef']).resolve()
    if not path.is_relative_to(root.resolve()) or not path.is_file():
        raise ValueError('SOURCE_PATH_UNQUALIFIED')
    raw = path.read_bytes()
    if sha(raw) != row['sourceSha256']:
        raise ValueError('SOURCE_REVISION_STALE')
    lines = raw.decode('utf-8-sig').splitlines()
    line = row['line']
    match = re.match(r'^\s*-\s+\[[ xX]\]\s+(.+)$', lines[line - 1]) if 1 <= line <= len(lines) else None
    if not match or match.group(1).strip()[:320] != row['text']:
        raise ValueError('TASK_LINE_MISMATCH')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--endpoint', default='http://127.0.0.1:8095/classify')
    parser.add_argument('--per-cluster', type=int, default=2)
    args = parser.parse_args()
    if not 1 <= args.per_cluster <= 5:
        raise ValueError('CANARY_BOUND_INVALID')
    directory = ROOT / '.tmp/review/openspec-task-clusters-v2'
    raw = (ROOT / 'docs/reports/openspec-all-tasks-export-v1.ndjson').read_bytes()
    summary = json.loads((directory / 'summary.json').read_text(encoding='utf-8'))
    assignments = (directory / 'assignments.ndjson').read_bytes()
    if sha(raw) != 'sha256:' + summary['inputSha256'] or sha(assignments) != 'sha256:' + summary['assignmentsSha256']:
        raise ValueError('CLUSTER_INPUT_DIGEST_MISMATCH')
    tasks = {r['taskId']: r for r in map(json.loads, raw.decode('utf-8-sig').splitlines())}
    counts, results = {}, []
    for a in map(json.loads, assignments.decode().splitlines()):
        cluster = a['cluster']
        if cluster is None:
            continue
        if counts.get(cluster, 0) >= args.per_cluster:
            continue
        counts[cluster] = counts.get(cluster, 0) + 1
        task = tasks[a['taskId']]
        if any(task[k] != a[k] for k in ('taskRevision', 'sourceRef', 'sourceSha256', 'scope')):
            raise ValueError('ASSIGNMENT_IDENTITY_MISMATCH')
        result = {'taskId': task['taskId'], 'taskRevision': task['taskRevision'], 'cluster': cluster,
                  'sourceRef': task['sourceRef'], 'sourceSha256': task['sourceSha256']}
        try:
            verify_source(task, ROOT)
        except (ValueError, UnicodeError) as exc:
            results.append(result | {'status': 'SOURCE_REJECTED', 'reason': str(exc)})
            continue
        payload = {'text': task['text'], 'sourceRef': task['sourceRef'], 'sourceRevision': task['sourceSha256'],
                   'sourceNamespace': 'openspec'}
        req = urllib.request.Request(args.endpoint, data=json.dumps(payload).encode(), headers={'Content-Type': 'application/json'})
        with urllib.request.urlopen(req, timeout=20) as response:
            proposal = json.load(response)
        if proposal.get('sourceRef') != task['sourceRef'] or proposal.get('sourceRevision') != task['sourceSha256']:
            raise ValueError('CLASSIFIER_SOURCE_MISMATCH')
        if proposal.get('canonicalAuthority') is not False or proposal.get('writesPerformed') is not False:
            raise ValueError('CLASSIFIER_AUTHORITY_UNEXPECTED')
        results.append(result | {'status': 'PROPOSAL_ONLY', 'domain': proposal.get('domain'),
                                 'atlasdomCandidate': proposal.get('atlasdomCandidate'),
                                 'tupleProposal': proposal.get('linkedTupleProposal'),
                                 'proposalChecksum': proposal.get('proposalChecksum')})
    report = {'schema': 'atlas.openspec-cluster-classification-canary.v1', 'inputSha256': sha(raw),
              'assignmentsSha256': sha(assignments), 'results': results, 'canonicalAuthority': False, 'databaseWrites': False}
    output = directory / 'classification-canary.json'
    output.write_text(json.dumps(report, indent=2, ensure_ascii=False) + '\n', encoding='utf-8')
    print(json.dumps({'results': len(results), 'sourceRejected': sum(r['status'] == 'SOURCE_REJECTED' for r in results),
                      'output': str(output), 'sha256': sha(output.read_bytes())}))


if __name__ == '__main__':
    main()
