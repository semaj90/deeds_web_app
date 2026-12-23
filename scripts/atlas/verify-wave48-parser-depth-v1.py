"""Independent source-tree readback of the diagnostic depth observations."""
import hashlib
import json
from pathlib import Path
from tree_sitter_language_pack import get_parser

ROOT = Path(__file__).resolve().parents[2]
BASE = ROOT / '.tmp/review'
sha = lambda b: hashlib.sha256(b).hexdigest()
corpus = (BASE / 'wave48-frozen-enriched-v4.ndjson').read_bytes()
features = (BASE / 'wave48-frozen-feature-diagnostic-v4.json').read_bytes()
report = json.loads((BASE / 'wave48-parser-depth-diagnostic-v1.json').read_bytes())
if report['corpusSha256'] != sha(corpus) or report['featureInputSha256'] != sha(features):
    raise ValueError('INPUT_DRIFT')
rows = {r['candidateId']: r for r in map(json.loads, corpus.splitlines())}
original = json.loads(features)['rows']
if len(report['observations']) != len(original) or len(original) != 64:
    raise ValueError('COUNT')
verified = 0
for entry, feature in zip(report['observations'], original, strict=True):
    row = rows[feature['candidateId']]
    if (entry['candidateId'] != feature['candidateId'] or entry['querySha256'] != feature['querySha256']
            or entry['ordinalEpoch'] != feature['ordinalEpoch'] or entry['previousMaskU16'] != feature['maskU16']):
        raise ValueError('FEATURE_BINDING')
    obs = entry['observation']
    expected_mask = feature['maskU16'] | (1 << 11) if obs else feature['maskU16']
    if entry['proposedMaskU16'] != expected_mask:
        raise ValueError('MASK')
    if not obs:
        continue
    path = (ROOT / row['sourceRef']).resolve()
    if not path.is_relative_to(ROOT):
        raise ValueError('PATH')
    source = path.read_bytes()
    if ('sha256:' + sha(source) != row['sourceRevision'] or row['coordinateSpace'] != 'SOURCE_UTF8_BYTES'
            or sha(source[row['startByte']:row['endByte']]) != row['contentSha256']):
        raise ValueError('SOURCE_DRIFT')
    lang = 'tsx' if path.suffix == '.tsx' else 'typescript' if path.suffix == '.ts' else 'python' if path.suffix == '.py' else 'javascript'
    root = get_parser(lang).parse(source).root_node
    stack = [(root, 0)]
    matches = []
    while stack:
        node, depth = stack.pop()
        if node.start_byte == obs['startByte'] and node.end_byte == obs['endByte'] and node.type == obs['nodeType']:
            name = node.child_by_field_name('name')
            if name and source[name.start_byte:name.end_byte].decode() == row['symbolName']:
                matches.append(depth)
        if node.start_byte <= row['startByte'] and node.end_byte >= row['endByte']:
            stack.extend((child, depth + 1) for child in node.children)
    if (root.has_error or matches != [obs['depth']] or obs['value'] != min(1, obs['depth'] / 16)
            or not obs['startByte'] <= row['startByte'] < row['endByte'] <= obs['endByte']
            or sha(source[obs['startByte']:obs['endByte']]) != obs['nodeSpanSha256']):
        raise ValueError('DEPTH_READBACK')
    verified += 1
if verified != report['availableDepth']:
    raise ValueError('COUNT')
print(json.dumps({'verifiedDepth': verified, 'rows': len(original), 'workspaceAdmitted': False}))
