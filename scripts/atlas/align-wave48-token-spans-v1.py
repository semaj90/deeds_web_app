"""Map local EG2 token offsets to exact proposal source spans. No inference or writes to stores."""
import hashlib
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from python.atlas_graph_runtime.eg2_onnx_adapter_v1 import DEFAULT_EG2_ONNX_DIR, _load_cached_tokenizer
from python.atlas_graph_runtime.contextual_tensor_late_chunking_v1 import resolve_token_byte_spans_v1, bind_tree_node_spans_v1

def sha(b):
    return hashlib.sha256(b).hexdigest()

source = (ROOT / '.tmp/review/wave48-task-function-integrity-v3.json').read_bytes()
rows = json.loads(source)['results']
tokenizer_path = DEFAULT_EG2_ONNX_DIR / 'tokenizer.json'
tokenizer = _load_cached_tokenizer(str(tokenizer_path.resolve()))
out = []
for row in (r for r in rows if r['classification'] == 'SOURCE_BOUND_PROPOSAL' and r['sourceRef'].endswith('.py')):
    file = (ROOT / row['sourceRef']).resolve()
    if not file.is_relative_to(ROOT): raise ValueError('SOURCE_SCOPE')
    raw = file.read_bytes()
    if 'sha256:' + sha(raw) != row['sourceRevision']: continue
    text = raw.decode('utf-8')
    declaration = row['declaration']
    a,b = declaration['byteStart'], declaration['byteEnd']
    if sha(raw[a:b]) != declaration['declarationSha256']: raise ValueError('DECLARATION_DRIFT')
    offsets = tokenizer.encode(text, add_special_tokens=False).offsets
    spans = resolve_token_byte_spans_v1(text, offsets)
    binding = bind_tree_node_spans_v1(spans, [{'tree_node_id': 'proposal:' + declaration['declarationSha256'],
        'symbol_id': row['stableSymbolId'], 'node_type': declaration['kind'], 'byte_start': a, 'byte_end': b}])[0]
    out.append({'sourceRef': row['sourceRef'], 'sourceRevision': row['sourceRevision'], 'symbolName': row['symbolName'],
        'byteStart': a, 'byteEnd': b, 'tokenIndices': binding['token_indices'],
        'declarationSha256': declaration['declarationSha256']})
    if len(out) == 10: break
report = {'schema': 'atlas.wave48.token-span-diagnostic.v1', 'inputSha256': sha(source),
  'tokenizerSha256': sha(tokenizer_path.read_bytes()), 'treeNodeIdentity': 'PROPOSAL_ONLY',
    'tokenizerRole': 'LOCAL_EG2_NOT_SERVING_CHAT', 'rows': out, 'canonicalAuthority': False, 'productionAdmission': False}
with (ROOT / '.tmp/review/wave48-token-spans-v1.json').open('x', encoding='utf8') as f: json.dump(report, f, indent=2)
print(json.dumps({'rows': len(out), 'tokenBindings': sum(len(r['tokenIndices']) for r in out)}))
