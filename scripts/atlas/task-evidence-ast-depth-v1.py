"""Read-only: parser depth of the deepest declaration enclosing each task-evidence chunk (null if none).

Declaration types and depth/16 scaling come from frozen_ast_depth_observation_v1.
Usage (repo root): py -3.13 scripts/atlas/task-evidence-ast-depth-v1.py SYMBOLS.json OUT.json
"""
import collections, hashlib, importlib.util, json, pathlib, sys
from tree_sitter_language_pack import get_parser

symbols_path, out_path = sys.argv[1:3]
spec = importlib.util.spec_from_file_location('depth_owner', 'python/atlas_compute/frozen_ast_depth_observation_v1.py')
owner = importlib.util.module_from_spec(spec)
spec.loader.exec_module(owner)

LANG = {'ts': 'typescript', 'mts': 'typescript', 'js': 'javascript', 'mjs': 'javascript', 'py': 'python'}
rows = []
for r in json.load(open(symbols_path, encoding='utf-8'))['rows']:
    source = pathlib.Path(r['sourceRef']).read_bytes()
    out = {k: r[k] for k in ('chunkRowId', 'sourceRef', 'sourceRevision', 'lines')}
    out.update(astDepthNorm=None, declaration=None, reason=None)
    rows.append(out)
    if 'sha256:' + hashlib.sha256(source).hexdigest() != r['sourceRevision']:
        out['reason'] = 'SOURCE_DRIFT'
        continue
    language = LANG.get(r['sourceRef'].rsplit('.', 1)[-1])
    if not language:
        out['reason'] = 'UNSUPPORTED_LANGUAGE'
        continue
    root = get_parser(language).parse(source).root_node
    if root.has_error:
        out['reason'] = 'PARSER_ERRORS'
        continue
    # Ignore leading and trailing whitespace of the line window.
    chunk = source[r['startByte']:r['endByte']]
    start = r['startByte'] + len(chunk) - len(chunk.lstrip())
    end = r['startByte'] + len(chunk.rstrip())
    node, chain = root.descendant_for_byte_range(start, end - 1), []
    while node is not None:
        chain.append(node)
        node = node.parent
    # chain[-1] is the root, so a node's depth is its distance from the end.
    for i, node in enumerate(chain):
        depth = len(chain) - 1 - i
        kind = owner.DECLARATIONS[language].get(node.type)
        if kind and kind != 'type' and 0 < depth <= 128:
            name = node.child_by_field_name('name')
            out['astDepthNorm'] = min(1.0, depth / 16.0)
            out['declaration'] = {'kind': kind, 'depth': depth, 'startByte': node.start_byte, 'endByte': node.end_byte,
                                  'name': source[name.start_byte:name.end_byte].decode('utf-8') if name else None}
            break
    else:
        out['reason'] = 'NO_ENCLOSING_DECLARATION'

counts = {'chunks': len(rows), 'withDepth': sum(r['astDepthNorm'] is not None for r in rows),
          'nullReasons': dict(collections.Counter(r['reason'] for r in rows if r['reason']))}
with open(out_path, 'x', encoding='utf-8') as fh:
    json.dump({'schema': 'atlas.task-evidence-ast-depth.v1', 'status': 'DIAGNOSTIC_ONLY', 'writesPerformed': False,
               'counts': counts, 'rows': rows}, fh, indent=1)
print(json.dumps(counts))
for r in rows:
    if r['declaration']:
        print(r['sourceRef'], r['lines'], r['declaration']['kind'], r['declaration']['name'], r['declaration']['depth'])
