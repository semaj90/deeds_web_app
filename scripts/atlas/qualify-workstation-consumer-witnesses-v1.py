"""Propose ownership for unresolved tests with unambiguous scoped import targets."""
import argparse
import collections
import hashlib
import json
from pathlib import Path


def sha(data):
    return hashlib.sha256(data).hexdigest()


def decide(path, targets):
    if not (path.startswith('sveltekit-frontend/tests/') or '/test' in path or '.test.' in path or '.spec.' in path):
        return None
    owners = {owner for _, owner in targets if owner in {'PARENT_ATLAS_CANDIDATE', 'LEGAL_AI_CANDIDATE'}}
    return next(iter(owners)) if len(owners) == 1 else None


def main():
    p = argparse.ArgumentParser()
    p.add_argument('--review', type=Path, required=True)
    p.add_argument('--edges', type=Path, required=True)
    p.add_argument('--out', type=Path, required=True)
    a = p.parse_args()
    receipt = json.loads((a.review / 'receipt.json').read_text(encoding='utf8'))
    source = a.review / 'ownership.ndjson'
    if sha(source.read_bytes()) != receipt['artifacts']['ownership.ndjson']:
        raise ValueError('OWNERSHIP_DIGEST_MISMATCH')
    rows = [json.loads(l) for l in source.open(encoding='utf8')]
    owners = {r['path']:r['proposedOwner'] for r in rows}
    witnesses = collections.defaultdict(set)
    hashes = {}
    stale = 0
    for edge in map(json.loads, a.edges.open(encoding='utf8')):
        src, dst = edge['from'], edge['to']
        if owners.get(src) != 'UNCLASSIFIED' or dst not in owners:
            continue
        if src not in hashes:
            f = Path(src)
            hashes[src] = sha(f.read_bytes()) if f.is_file() else None
        if hashes[src] != edge['workingSourceSha256']:
            stale += 1
            continue
        witnesses[src].add((dst, owners[dst]))
    a.out.mkdir(parents=True, exist_ok=False)
    counts, changed = collections.Counter(), 0
    dest = a.out / 'ownership.ndjson'
    with dest.open('x', encoding='utf8') as out:
        for row in rows:
            path = row['path']
            owner = decide(path, witnesses[path]) if row['proposedOwner'] == 'UNCLASSIFIED' else None
            if owner:
                row.update(proposedOwner=owner, reason='TEST_CONSUMER_REVIEW',
                           consumerWitnesses=sorted(witnesses[path])[:5], sourceSha256=hashes[path])
                changed += 1
            counts[row['proposedOwner']] += 1
            out.write(json.dumps(row, separators=(',', ':'))+'\n')
    result = dict(schema='atlas.workstation-consumer-witnesses.v1',authority='PROPOSAL_ONLY',
                  revision=receipt['revision'],inputSha256=sha(source.read_bytes()),
                  edgesSha256=sha(a.edges.read_bytes()),artifacts={'ownership.ndjson':sha(dest.read_bytes())},
                  counts=dict(counts),updated=changed,stale=stale,
                  limitation='A test may exercise shared code; ownership requires review')
    (a.out/'receipt.json').write_text(json.dumps(result,indent=2)+'\n',encoding='utf8')
    print(json.dumps(dict(counts=counts,updated=changed,stale=stale)))


if __name__ == '__main__':
    main()
