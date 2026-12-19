"""Propose source-line reconciliation for stale export rows without changing task IDs."""
import hashlib
import json
import re
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DIRECTORY = ROOT / '.tmp/review/openspec-task-clusters-v2'
TASK = re.compile(r'^\s*-\s+\[([ xX])\]\s+(.+)$')


def sha(data):
    return hashlib.sha256(data).hexdigest()


def reconcile(row, lines, revision):
    matches = []
    for number, line in enumerate(lines, 1):
        match = TASK.match(line)
        if match and match[2].strip()[:320] == row['text']:
            matches.append((number, 'DONE' if match[1].lower() == 'x' else 'OPEN'))
    result = {'taskId': row['taskId'], 'oldTaskRevision': row['taskRevision'],
              'sourceRef': row['sourceRef'], 'oldSourceSha256': row['sourceSha256'],
              'currentSourceSha256': revision, 'status': 'REVIEW', 'canonicalAuthority': False}
    if len(matches) == 1:
        line, status = matches[0]
        result.update(status='UNCHANGED_LINE' if line == row['line'] else 'MOVED_LINE',
                      proposedLine=line, currentTaskStatus=status, statusChanged=status != row['status'])
    else:
        result['reason'] = 'NO_EXACT_TEXT_MATCH' if not matches else 'AMBIGUOUS_EXACT_TEXT'
        result['matchingLines'] = [line for line, _ in matches]
    return result


def main():
    raw = (ROOT / 'docs/reports/openspec-all-tasks-export-v1.ndjson').read_bytes()
    audit = json.loads((DIRECTORY / 'taxonomy-audit.json').read_text(encoding='utf8'))
    bindings = (DIRECTORY / 'taxonomy-bindings.ndjson').read_bytes()
    if sha(raw) != audit['inputSha256'] or sha(bindings) != audit['outputSha256']:
        raise ValueError('INPUT_DIGEST_MISMATCH')
    stale = {r['taskId'] for r in map(json.loads, bindings.decode().splitlines()) if r['status'] == 'SOURCE_REVISION_STALE'}
    tasks = [r for r in map(json.loads, raw.decode('utf-8-sig').splitlines()) if r['taskId'] in stale]
    cache, results = {}, []
    for row in tasks:
        path = (ROOT / row['sourceRef']).resolve()
        if not path.is_relative_to(ROOT) or not path.is_file():
            results.append({'taskId': row['taskId'], 'status': 'REVIEW', 'reason': 'SOURCE_UNAVAILABLE'})
            continue
        if path not in cache:
            data = path.read_bytes()
            cache[path] = (data.decode('utf-8-sig').splitlines(), 'sha256:' + sha(data))
        lines, revision = cache[path]
        results.append(reconcile(row, lines, revision))
    output = ''.join(json.dumps(r, ensure_ascii=False, sort_keys=True) + '\n' for r in results).encode()
    (DIRECTORY / 'stale-reconciliation.ndjson').write_bytes(output)
    report = {'schema': 'atlas.openspec-stale-reconciliation.v1', 'inputSha256': sha(raw),
              'bindingSha256': sha(bindings), 'outputSha256': sha(output), 'rows': len(results),
              'counts': dict(Counter(r['status'] for r in results)),
              'statusChanges': sum(r.get('statusChanged', False) for r in results),
              'canonicalAuthority': False, 'writesPerformed': False,
              'limitation': 'Export text is capped at 320 characters; matches require review before rebinding.'}
    (DIRECTORY / 'stale-reconciliation.json').write_text(json.dumps(report, indent=2) + '\n', encoding='utf8')
    print(json.dumps(report))


if __name__ == '__main__':
    main()
