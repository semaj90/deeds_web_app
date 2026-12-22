"""Extract source-bound Python declaration proposals from the frozen corpus."""
import ast
import hashlib
import json
from pathlib import Path

root = Path.cwd().resolve()
review = root / '.tmp/review'
def sha(b):
    return hashlib.sha256(b).hexdigest()

raw = (review / 'wave35-structural-corpus-v1.json').read_bytes()
corpus = json.loads(raw)
canonical = json.dumps(corpus['rows'], ensure_ascii=False, separators=(',', ':')).encode()
if sha(canonical) != corpus['rowsSha256']:
    raise ValueError('CORPUS_CHECKSUM')
results, rejected, cache = [], [], {}
for row in corpus['rows']:
    if not row['sourceRef'].endswith('.py'):
        continue
    path = (root / row['sourceRef']).resolve()
    if not path.is_relative_to(root):
        raise ValueError('SOURCE_SCOPE')
    if path not in cache:
        data = path.read_bytes()
        try:
            text = data.decode('utf-8-sig')
            # AST columns are UTF-8 byte offsets. Keep the BOM in the byte origin.
            bom = 3 if data.startswith(bytes.fromhex('efbbbf')) else 0
            lines = data.splitlines(keepends=True)
            offsets = [0]
            for line in lines:
                offsets.append(offsets[-1] + len(line))
            tree = ast.parse(text, filename=row['sourceRef'])
            declarations = []
            def visit(node, scope):
                next_scope = scope
                if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                    start = offsets[node.lineno - 1] + node.col_offset + (bom if node.lineno == 1 else 0)
                    end = offsets[node.end_lineno - 1] + node.end_col_offset + (bom if node.end_lineno == 1 else 0)
                    if not 0 <= start < end <= len(data):
                        raise ValueError('AST_SPAN')
                    name = '.'.join([*scope, node.name])
                    declarations.append({'name': name, 'kind': type(node).__name__,
                        'byteStart': start, 'byteEnd': end, 'sha256': sha(data[start:end])})
                    next_scope = [*scope, node.name]
                for child in ast.iter_child_nodes(node):
                    visit(child, next_scope)
            visit(tree, [])
            cache[path] = (data, declarations)
        except (SyntaxError, UnicodeError, ValueError) as exc:
            cache[path] = (data, None)
    data, declarations = cache[path]
    if 'sha256:' + sha(data) != row['sourceRevision'] or sha(data[row['byteStart']:row['byteEnd']]) != row['contentSha256']:
        raise ValueError('SOURCE_DRIFT')
    if declarations is None:
        rejected.append({'candidateId': row['canonicalId'], 'reason': 'PYTHON_PARSE_FAILED'})
        continue
    overlap = [d for d in declarations if d['byteStart'] < row['byteEnd'] and d['byteEnd'] > row['byteStart']]
    results.append({'candidateId': row['canonicalId'], 'sourceRef': row['sourceRef'],
        'sourceRevision': row['sourceRevision'], 'workspaceRevision': row['workspaceRevision'],
        'declarations': overlap, 'canonicalSymbolId': None, 'symbolVersionId': None})
report = {'schema': 'atlas.wave35.python-symbol-proposals.v1', 'corpusSha256': sha(raw), 'results': results,
    'rejected': rejected, 'canonicalAuthority': False, 'productionAdmission': False}
(review / 'wave35-python-symbol-proposals-v1.json').write_text(json.dumps(report, indent=2, ensure_ascii=False)+'\n', encoding='utf8')
print(json.dumps({'rows': len(results), 'declarations': sum(len(r['declarations']) for r in results),
                  'rejected': len(rejected)}))
