"""Refine package-scoped ownership proposals from declared entrypoints and imports."""
import argparse
import collections
import hashlib
import json
import re
from pathlib import Path, PurePosixPath


def sha(data):
    return hashlib.sha256(data).hexdigest()


def targets(value):
    if isinstance(value, str):
        yield value
    elif isinstance(value, dict):
        for child in value.values():
            yield from targets(child)
    elif isinstance(value, list):
        for child in value:
            yield from targets(child)


def main():
    p = argparse.ArgumentParser()
    p.add_argument('--review', type=Path, required=True)
    p.add_argument('--out', type=Path, required=True)
    a = p.parse_args()
    receipt = json.loads((a.review / 'receipt.json').read_text(encoding='utf8'))
    source = a.review / 'ownership.ndjson'
    if sha(source.read_bytes()) != receipt['artifacts']['ownership.ndjson']:
        raise ValueError('OWNERSHIP_DIGEST_MISMATCH')
    rows = [json.loads(l) for l in source.open(encoding='utf8')]
    for row in rows:
        row['proposedOwner'] = row.get('proposedOwner', row.get('owner'))
        if not row['proposedOwner']:
            raise ValueError('OWNER_MISSING')
    paths = {r['path'] for r in rows}
    packages = {}
    for path in sorted(paths):
        if not path.startswith('packages/') or not path.endswith('/package.json'):
            continue
        try:
            data = Path(path).read_bytes()
            pkg = json.loads(data)
        except (OSError, ValueError):
            continue
        name = pkg.get('name', '')
        leaf = name.rsplit('/', 1)[-1]
        if not (leaf == 'atlas' or leaf.startswith(('atlas-', 'parent-atlas'))):
            continue
        root = str(PurePosixPath(path).parent)
        declared = sorted({v for field in ('exports', 'main', 'bin', 'types')
                           for v in targets(pkg.get(field)) if v.startswith('./')})
        resolved = []
        for v in declared:
            candidate = str(PurePosixPath(root) / v[2:])
            # Build outputs may be absent. Record declarations without claiming execution.
            resolved.append(dict(target=candidate, tracked=candidate in paths))
        packages[root] = dict(manifest=path,name=name,sha256=sha(data),entrypoints=resolved)
    # Explicit package scripts are execution declarations, not evidence that
    # their transitive dependencies belong to the declaring application.
    commands = collections.defaultdict(list)
    for manifest, prefix in [('package.json', ''), ('sveltekit-frontend/package.json', 'sveltekit-frontend/')]:
        data = Path(manifest).read_bytes()
        for name, command in json.loads(data).get('scripts', {}).items():
            if not name.startswith('atlas:') or not isinstance(command, str):
                continue
            for match in re.finditer(r'(?:^|\s)(?:\.\./)?(scripts/atlas/[\w./-]+\.(?:mjs|mts|py|cjs))(?=\s|$)', command):
                target = match.group(1)
                if target in paths:
                    commands[target].append(dict(manifest=manifest, script=name, manifestSha256=sha(data)))
    a.out.mkdir(parents=True, exist_ok=False)
    counts, changed = collections.Counter(), 0
    dest = a.out / 'ownership.ndjson'
    with dest.open('x', encoding='utf8') as out:
        for row in rows:
            path = row['path']
            root = next((r for r in packages if path.startswith(r + '/')), None)
            if root and row['proposedOwner'] == 'UNCLASSIFIED':
                row['proposedOwner'] = 'PARENT_ATLAS_CANDIDATE'
                row['reason'] = 'NAMED_PACKAGE_SCOPE_REVIEW'
                row['packageWitness'] = packages[root]['manifest']
                changed += 1
            elif path in commands and row['proposedOwner'] == 'UNCLASSIFIED':
                row['proposedOwner'] = 'PARENT_ATLAS_CANDIDATE'
                row['reason'] = 'DECLARED_ATLAS_ENTRYPOINT_REVIEW'
                row['entrypointWitnesses'] = commands[path]
                changed += 1
            counts[row['proposedOwner']] += 1
            out.write(json.dumps(row, separators=(',', ':'))+'\n')
    result = dict(schema='atlas.workstation-package-ownership.v1',authority='PROPOSAL_ONLY',
                  revision=receipt['revision'],inputSha256=sha(source.read_bytes()),
                  counts=dict(counts),updated=changed,packages=list(packages.values()),
                  artifacts={'ownership.ndjson':sha(dest.read_bytes())},
                  limitations=['Package scope is a proposal; declared entrypoints may be unbuilt',
                               'Importers do not establish ownership of dependencies'])
    (a.out / 'receipt.json').write_text(json.dumps(result, indent=2)+'\n',encoding='utf8')
    print(json.dumps(dict(updated=changed,counts=counts,packages=len(packages))))


if __name__ == '__main__':
    main()
