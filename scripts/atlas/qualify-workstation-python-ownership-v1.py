"""Inspect Python imports and explicit package/registry witnesses without importing code."""
import argparse
import ast
import collections
import hashlib
import json
from pathlib import Path, PurePosixPath


def sha(data):
    return hashlib.sha256(data).hexdigest()


def registry_paths(value):
    if isinstance(value, dict):
        if value.get('classification') == 'CANONICAL_OWNER' and isinstance(value.get('path'), str):
            yield value['path']
        for child in value.values():
            yield from registry_paths(child)
    elif isinstance(value, list):
        for child in value:
            yield from registry_paths(child)


def imports(tree, module, package):
    def visit(node, context):
        if isinstance(node, ast.If) and (
            isinstance(node.test, ast.Name) and node.test.id == 'TYPE_CHECKING' or
            isinstance(node.test, ast.Attribute) and node.test.attr == 'TYPE_CHECKING'):
            for child in node.body:
                yield from visit(child, 'TYPE_ONLY')
            for child in node.orelse:
                yield from visit(child, context)
            return
        if isinstance(node, (ast.Import, ast.ImportFrom)):
            if isinstance(node, ast.Import):
                names = [a.name for a in node.names]
            else:
                prefix = package[:len(package)-node.level+1] if node.level else []
                base = '.'.join(prefix + ([node.module] if node.module else []))
                names = [base + '.' + a.name if base else a.name for a in node.names] + [base]
            for name in names:
                if name:
                    yield name, context, node.lineno
        for child in ast.iter_child_nodes(node):
            yield from visit(child, context)
    yield from visit(tree, 'RUNTIME')


def main():
    p = argparse.ArgumentParser()
    p.add_argument('--review', type=Path, required=True)
    p.add_argument('--out', type=Path, required=True)
    a = p.parse_args()
    receipt = json.loads((a.review / 'receipt.json').read_text(encoding='utf8'))
    source = a.review / 'ownership.ndjson'
    if sha(source.read_bytes()) != receipt['outputSha256']:
        raise ValueError('OWNERSHIP_DIGEST_MISMATCH')
    rows = [json.loads(l) for l in source.open(encoding='utf8')]
    registry_bytes = Path('docs/architecture/runtime-ownership-registry.json').read_bytes()
    registered = set(registry_paths(json.loads(registry_bytes)))
    paths = {r['path'] for r in rows}
    modules = {}
    for path in paths:
        if path.startswith('python/') and path.endswith('.py'):
            name = path[7:-3].replace('/', '.')
            modules[name.removesuffix('.__init__')] = path
    a.out.mkdir(parents=True, exist_ok=False)
    counts, errors, incoming = collections.Counter(), [], collections.defaultdict(set)
    edges = a.out / 'python-imports.ndjson'
    with edges.open('x', encoding='utf8') as out:
        for module, path in sorted(modules.items()):
            try:
                data = Path(path).read_bytes()
                tree = ast.parse(data, filename=path)
            except (OSError, SyntaxError, ValueError) as exc:
                errors.append(dict(path=path, error=type(exc).__name__))
                continue
            package = module.split('.') if path.endswith('/__init__.py') else module.split('.')[:-1]
            for name, kind, line in imports(tree, module, package):
                target = modules.get(name)
                if not target or target == path:
                    continue
                if '/test' in path or PurePosixPath(path).name.startswith('test_'):
                    kind = 'TEST'
                counts[kind] += 1
                incoming[target].add(path)
                out.write(json.dumps(dict(source=path,target=target,kind=kind,line=line,
                                          sourceSha256=sha(data)))+'\n')
    updates = 0
    dest = a.out / 'ownership.ndjson'
    owners = collections.Counter()
    with dest.open('x', encoding='utf8') as out:
        for row in rows:
            path = row['path']
            if row['proposedOwner'] == 'UNCLASSIFIED' and path in registered:
                if path.startswith(('python/atlas_', 'python/atlas/', 'python/atlas_compute/',
                                    'python/atlas_graph_runtime/', 'scripts/atlas/')):
                    row['proposedOwner'] = 'PARENT_ATLAS_CANDIDATE'
                    row['reason'] = 'REGISTERED_ATLAS_SOURCE_REVIEW'
                    updates += 1
            if path in incoming:
                row['pythonImporterCount'] = len(incoming[path])
                row['pythonImporterWitnesses'] = sorted(incoming[path])[:3]
            owners[row['proposedOwner']] += 1
            out.write(json.dumps(row, separators=(',', ':'))+'\n')
    result = dict(schema='atlas.workstation-python-ownership.v1',authority='PROPOSAL_ONLY',
                  revision=receipt['revision'],inputSha256=sha(source.read_bytes()),
                  registrySha256=sha(registry_bytes),counts=dict(owners),imports=dict(counts),
                  modules=len(modules),updated=updates,errors=errors,
                  artifacts={f.name:sha(f.read_bytes()) for f in (edges,dest)},
                  limitations=['Static imports do not establish runtime ownership',
                               'External imports, dynamic loading and non-python roots unresolved'])
    (a.out / 'receipt.json').write_text(json.dumps(result,indent=2)+'\n',encoding='utf8')
    print(json.dumps(result))


if __name__ == '__main__':
    main()
