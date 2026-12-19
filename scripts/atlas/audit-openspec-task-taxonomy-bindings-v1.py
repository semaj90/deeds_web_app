"""Verify exported task source lines and emit advisory exact-vocabulary tuples."""
import hashlib
import json
import re
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DIRECTORY = ROOT / '.tmp/review/openspec-task-clusters-v2'


def sha(data):
    return hashlib.sha256(data).hexdigest()


def main():
    raw = (ROOT / 'docs/reports/openspec-all-tasks-export-v1.ndjson').read_bytes()
    assignments = (DIRECTORY / 'assignments.ndjson').read_bytes()
    summary = json.loads((DIRECTORY / 'summary.json').read_text(encoding='utf8'))
    if sha(raw) != summary['inputSha256'] or sha(assignments) != summary['assignmentsSha256']:
        raise ValueError('INPUT_DIGEST_MISMATCH')
    obo = (ROOT / '.okf/ontologies/atlas-domain-and-language-terms-v1.obo').read_bytes()
    ids = set(re.findall(r'^id: (ATLASDOM:[^\s]+)', obo.decode('utf8'), re.M))
    assigned = {r['taskId']: r for r in map(json.loads, assignments.decode('utf8').splitlines())}
    cache, results, counts, seen = {}, [], Counter(), set()
    for row in map(json.loads, raw.decode('utf-8-sig').splitlines()):
        key = row['taskId']
        if key in seen:
            raise ValueError('DUPLICATE_TASK_ID')
        seen.add(key)
        a = assigned.get(key)
        reason = None
        if not a or any(a[k] != row[k] for k in ('taskRevision', 'sourceRef', 'sourceSha256', 'scope')):
            reason = 'ASSIGNMENT_IDENTITY_MISMATCH'
        else:
            path = (ROOT / row['sourceRef']).resolve()
            if not path.is_relative_to(ROOT) or not path.is_file():
                reason = 'SOURCE_PATH_UNQUALIFIED'
            else:
                if path not in cache:
                    data = path.read_bytes()
                    cache[path] = ('sha256:' + sha(data), data.decode('utf-8-sig').splitlines())
                revision, lines = cache[path]
                line = row['line']
                match = re.match(r'^\s*-\s+\[[ xX]\]\s+(.+)$', lines[line-1]) if 1 <= line <= len(lines) else None
                if revision != row['sourceSha256']:
                    reason = 'SOURCE_REVISION_STALE'
                elif not match or match.group(1).strip()[:320] != row['text']:
                    reason = 'TASK_LINE_MISMATCH'
        if reason:
            counts[reason] += 1
            results.append({'taskId': key, 'status': reason})
            continue
        domains = sorted(set(row.get('proposedDomains') or []))
        resolved = [f'ATLASDOM:{d}' for d in domains if f'ATLASDOM:{d}' in ids]
        unresolved = [d for d in domains if f'ATLASDOM:{d}' not in ids]
        counts['SOURCE_LINE_VERIFIED'] += 1
        counts['TUPLE_PROPOSALS'] += len(resolved)
        counts['NO_EXACT_DOMAIN'] += not resolved
        results.append({'taskId': key, 'taskRevision': row['taskRevision'], 'sourceRef': row['sourceRef'],
                        'sourceSha256': row['sourceSha256'], 'line': row['line'], 'cluster': a['cluster'],
                        'status': 'SOURCE_LINE_VERIFIED', 'unresolvedDomains': unresolved,
                        'tuples': [{'subject': key, 'predicate': 'PROPOSED_DOMAIN', 'object': d,
                                    'sourceRevision': row['sourceSha256'], 'status': 'PROPOSAL_ONLY'} for d in resolved]})
    if len(seen) != len(assigned):
        raise ValueError('ASSIGNMENT_POPULATION_MISMATCH')
    output = ''.join(json.dumps(r, ensure_ascii=False, sort_keys=True) + '\n' for r in results).encode()
    (DIRECTORY / 'taxonomy-bindings.ndjson').write_bytes(output)
    report = {'schema': 'atlas.openspec-task-taxonomy-audit.v1', 'inputSha256': sha(raw),
              'assignmentsSha256': sha(assignments), 'oboSha256': sha(obo), 'outputSha256': sha(output),
              'counts': dict(counts), 'sourceFilesRead': len(cache), 'canonicalAuthority': False,
              'databaseWrites': False, 'workspaceAdmission': False}
    (DIRECTORY / 'taxonomy-audit.json').write_text(json.dumps(report, indent=2) + '\n', encoding='utf8')
    print(json.dumps(report))


if __name__ == '__main__':
    main()
