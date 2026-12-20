"""Refine proposal ownership using explicit source namespaces and observed imports."""
import argparse
import collections
import hashlib
import json
from pathlib import Path


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def propose(path, owner, imported, registry):
    if owner not in ('UNCLASSIFIED', 'SHARED_REVIEW'):
        return owner, 'EXISTING_PROPOSAL'
    if path in registry:
        return registry[path], 'REGISTERED_SOURCE_REVIEW'
    # These namespaces are narrow source surfaces. Documentation, tests outside
    # them, and generic filenames remain unresolved.
    atlas = path.startswith(('sveltekit-frontend/src/lib/server/atlas/',
                             'sveltekit-frontend/src/routes/atlas/',
                             'sveltekit-frontend/src/routes/api/admin/atlas/',
                             'sveltekit-frontend/src/routes/api/admin/parents-atlas/'))
    legal = path.startswith(('sveltekit-frontend/src/lib/server/features/legal-corpus/',
                             'sveltekit-frontend/src/lib/server/cases/',
                             'sveltekit-frontend/src/routes/api/ai/legal-research/'))
    if atlas:
        return 'PARENT_ATLAS_CANDIDATE', 'ATLAS_SOURCE_NAMESPACE_WITH_IMPORT' if imported else 'ATLAS_SOURCE_NAMESPACE_REVIEW'
    if legal:
        return 'LEGAL_AI_CANDIDATE', 'LEGAL_SOURCE_NAMESPACE_WITH_IMPORT' if imported else 'LEGAL_SOURCE_NAMESPACE_REVIEW'
    return owner, 'INSUFFICIENT_OWNERSHIP_EVIDENCE' if owner == 'UNCLASSIFIED' else 'SHARED_REVIEW_RETAINED'


def main():
    p = argparse.ArgumentParser()
    p.add_argument('--base', type=Path, required=True)
    p.add_argument('--edges', type=Path, required=True)
    p.add_argument('--output', type=Path, required=True)
    a = p.parse_args()
    receipt = json.loads((a.base / 'receipt.json').read_text(encoding='utf8'))
    manifest = a.base / 'git-path-proposals.ndjson'
    if digest(manifest) != receipt['manifestSha256']:
        raise ValueError('MANIFEST_DIGEST_MISMATCH')
    rows = [json.loads(l) for l in manifest.open(encoding='utf8')]
    owners = {r['path']:r['proposedOwner'] for r in rows}
    if len(owners) != len(rows):
        raise ValueError('DUPLICATE_PATH')
    witnesses = collections.defaultdict(set)
    stale = 0
    hashes = {}
    for e in map(json.loads, a.edges.open(encoding='utf8')):
        src, dst = e['from'], e['to']
        if src not in owners or dst not in owners:
            continue
        if src not in hashes:
            f = Path(src)
            hashes[src] = digest(f) if f.is_file() else None
        if hashes[src] != e['workingSourceSha256']:
            stale += 1
            continue
        witnesses[src].add(dst)
        witnesses[dst].add(src)
    registry = {}  # Explicit reviewed source mappings can be supplied by a future owner review.
    counts, reasons = collections.Counter(), collections.Counter()
    result = []
    for r in rows:
        path = r['path']
        owner, reason = propose(path, owners[path], witnesses[path], registry)
        counts[owner] += 1
        reasons[reason] += 1
        result.append(dict(path=path, gitIndexBlob=r['gitIndexBlob'], proposedOwner=owner,
                           reason=reason, witnessPaths=sorted(witnesses[path])[:3],
                           authority='PROPOSAL_ONLY'))
    a.output.mkdir(parents=True, exist_ok=False)
    dest = a.output / 'ownership.ndjson'
    with dest.open('x', encoding='utf8', newline='\n') as f:
        for row in result:
            f.write(json.dumps(row, ensure_ascii=True, separators=(',', ':')) + '\n')
    report = dict(schema='atlas.workstation-ownership-refinement.v1', authority='PROPOSAL_ONLY',
                  revision=receipt['revision'], inputManifestSha256=digest(manifest),
                  edgesSha256=digest(a.edges), outputSha256=digest(dest), paths=len(rows),
                  counts=dict(counts), reasons=dict(reasons), staleEdgeObservations=stale,
                  limitations=['Static imports do not establish runtime ownership',
                               'Existing proposals remain subject to review',
                               'Git index identity does not attest working-tree bytes'])
    (a.output / 'receipt.json').write_text(json.dumps(report, indent=2)+'\n', encoding='utf8')
    print(json.dumps(report))


if __name__ == '__main__':
    main()
