"""Produce a read-only boundary review from a separation plan and import edges."""
import argparse
import ast
import collections
import hashlib
import json
from pathlib import Path


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def main():
    p = argparse.ArgumentParser()
    p.add_argument('--plan', required=True, type=Path)
    p.add_argument('--edges', required=True, type=Path)
    p.add_argument('--out', required=True, type=Path)
    a = p.parse_args()
    root = Path(__file__).resolve().parents[2]
    out = a.out.resolve()
    if not out.is_relative_to((root / '.tmp/review').resolve()) or out.exists():
        raise ValueError('NEW_REVIEW_DIRECTORY_REQUIRED')
    receipt = json.loads((a.plan / 'receipt.json').read_text())
    manifest = a.plan / 'git-path-proposals.ndjson'
    if sha(manifest) != receipt['manifestSha256']:
        raise ValueError('MANIFEST_CHECKSUM_MISMATCH')
    rows = {r['path']: r for r in map(json.loads, manifest.open(encoding='utf8'))}
    incoming, outgoing = collections.defaultdict(set), collections.defaultdict(set)
    cross, errors = [], []
    def add(src, dst, kind):
        if src not in rows or dst not in rows or src == dst:
            return
        incoming[dst].add(src)
        outgoing[src].add(dst)
        if rows[src]['proposedOwner'] != rows[dst]['proposedOwner']:
            cross.append(dict(source=src, target=dst, kind=kind,
                              sourceOwner=rows[src]['proposedOwner'], targetOwner=rows[dst]['proposedOwner']))
    source_hashes = {}
    for edge in map(json.loads, a.edges.open(encoding='utf8')):
        src = edge['from']
        file = root / src
        if src not in source_hashes:
            source_hashes[src] = sha(file) if file.is_file() else None
        if source_hashes[src] != edge['workingSourceSha256']:
            errors.append(dict(path=src, reason='IMPORT_SOURCE_CHANGED'))
            continue
        add(src, edge['to'], 'TS_STATIC_IMPORT')
    modules = {}
    for path in rows:
        if path.startswith('python/') and path.endswith('.py'):
            module = path[len('python/'):-3].replace('/', '.')
            if module.endswith('.__init__'):
                module = module[:-9]
            modules[module] = path
    for path in rows:
        if not path.startswith('python/') or not path.endswith('.py'):
            continue
        try:
            tree = ast.parse((root / path).read_bytes(), filename=path)
        except (OSError, SyntaxError, ValueError) as exc:
            errors.append(dict(path=path, reason=type(exc).__name__))
            continue
        package = path[len('python/'):].split('/')[:-1]
        for node in ast.walk(tree):
            names = []
            if isinstance(node, ast.Import):
                names = [alias.name for alias in node.names]
            elif isinstance(node, ast.ImportFrom):
                prefix = package[:len(package) - node.level + 1] if node.level else []
                base = '.'.join(prefix + ([node.module] if node.module else []))
                names = [base] + [base + '.' + alias.name if base else alias.name for alias in node.names]
            for name in names:
                if name in modules:
                    add(path, modules[name], 'PYTHON_STATIC_IMPORT')
    out.mkdir(parents=True, exist_ok=False)
    suggestions = collections.Counter()
    with (out / 'unclassified-review.ndjson').open('x', encoding='utf8') as f:
        for path, row in rows.items():
            if row['proposedOwner'] != 'UNCLASSIFIED':
                continue
            parents = sorted(incoming[path]); children = sorted(outgoing[path])
            neighbors = sorted({rows[n]['proposedOwner'] for n in parents + children} - {'UNCLASSIFIED'})
            suggestion = 'DEPENDENCY_CONTEXT_ONLY' if neighbors else 'NO_RESOLVED_IMPORT_EVIDENCE'
            suggestions[suggestion] += 1
            f.write(json.dumps(dict(path=path, disposition=suggestion, neighboringOwners=neighbors,
                                    importers=parents[:20], imports=children[:20],
                                    importerCount=len(parents), importCount=len(children)), ensure_ascii=True) + '\n')
    with (out / 'cross-boundary-imports.ndjson').open('x', encoding='utf8') as f:
        for edge in cross:
            f.write(json.dumps(edge) + '\n')
    consumers = collections.defaultdict(list)
    for service in receipt['compose']:
        for mount in service.get('mounts', []):
            source = mount.get('source')
            if source:
                consumers[str(source)].append(dict(file=service['file'], service=service['service'],
                                                  owner=service['proposedOwner'], target=mount.get('target'),
                                                  readOnly=mount.get('read_only')))
    (out / 'compose-mount-consumers.json').write_text(json.dumps(consumers, indent=2) + '\n', encoding='utf8')
    report = dict(schema='atlas.workstation-boundary-review.v1', authority='PROPOSAL_ONLY',
                  revision=receipt['revision'], planSha256=sha(a.plan / 'receipt.json'),
                  importEdgesSha256=sha(a.edges), paths=len(rows), suggestions=dict(suggestions),
                  crossBoundaryEdges=len(cross), scanErrors=errors[:100], scanErrorCount=len(errors),
                  artifacts={p.name: sha(p) for p in out.iterdir()},
                  dockerRuntime='UNVERIFIED', physicalSeparation=False,
                  limitations=['Static imports only; aliases, dynamic imports and runtime injection may be unresolved',
                               'Compose mounts are declarations, not effective merged or live mounts',
                               'Dependency use does not establish ownership'])
    (out / 'receipt.json').write_text(json.dumps(report, indent=2) + '\n', encoding='utf8')
    print(json.dumps({k: report[k] for k in ('paths', 'suggestions', 'crossBoundaryEdges', 'scanErrorCount')}))


if __name__ == '__main__':
    main()
