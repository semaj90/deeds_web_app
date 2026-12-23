"""Read-only Python declaration evidence for the Wave 48 candidate audit."""
import ast
import hashlib
import json
import sys
from pathlib import Path


def inspect(root, ref):
    path = (root / ref).resolve()
    if not path.is_relative_to(root) or not path.is_file():
        return {'error': 'SOURCE_UNAVAILABLE'}
    data = path.read_bytes()
    if len(data) > 2_000_000:
        return {'error': 'SOURCE_TOO_LARGE'}
    bom = 3 if data.startswith(b'\xef\xbb\xbf') else 0
    lines = data.splitlines(keepends=True)
    offsets = [0]
    for line in lines:
        offsets.append(offsets[-1] + len(line))
    try:
        tree = ast.parse(data.decode('utf-8-sig'), filename=ref)
    except (SyntaxError, UnicodeError, ValueError):
        return {'error': 'PYTHON_PARSE_FAILED'}
    declarations = []

    def visit(node, scope):
        next_scope = scope
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            start = offsets[node.lineno - 1] + node.col_offset + (bom if node.lineno == 1 else 0)
            end = offsets[node.end_lineno - 1] + node.end_col_offset + (bom if node.end_lineno == 1 else 0)
            if not 0 <= start < end <= len(data):
                raise ValueError('INVALID_SPAN')
            kind = 'class' if isinstance(node, ast.ClassDef) else 'method' if scope and scope[-1][1] == 'class' else 'function'
            declarations.append({'name': node.name, 'qualifiedName': '.'.join([*(s[0] for s in scope), node.name]),
                'kind': kind, 'byteStart': start, 'byteEnd': end,
                'declarationSha256': hashlib.sha256(data[start:end]).hexdigest(),
                'signature': f'{node.name}({ast.unparse(node.args)})' +
                    (f' -> {ast.unparse(node.returns)}' if node.returns else '') if not isinstance(node, ast.ClassDef) else None})
            next_scope = [*scope, (node.name, kind)]
        for child in ast.iter_child_nodes(node):
            visit(child, next_scope)

    visit(tree, [])
    return {'sourceRevision': 'sha256:' + hashlib.sha256(data).hexdigest(), 'declarations': declarations}


if __name__ == '__main__':
    request = json.load(sys.stdin)
    root = Path(request['root']).resolve()
    json.dump({ref: inspect(root, ref) for ref in request['refs']}, sys.stdout, ensure_ascii=True)
