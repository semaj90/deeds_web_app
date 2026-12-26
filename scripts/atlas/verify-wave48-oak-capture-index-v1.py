"""Independently verify OAK capture index, token counts and symbol byte spans."""
import hashlib
import json
from pathlib import Path
import sys
from tokenizers import Tokenizer

ROOT = Path(__file__).resolve().parents[2]
BASE = ROOT / '.tmp/review/wave48-oak-capture-index-v3'
SNAP = ROOT / '.okf/docs/oaklib/snapshots/20261223T173315Z'
OUTPUT = Path(sys.argv[1]) if len(sys.argv) > 1 else BASE / 'independent-readback.json'
if OUTPUT.parent.resolve() != BASE.resolve() or not OUTPUT.name.startswith('independent-readback-v') or OUTPUT.suffix != '.json':
    raise ValueError('SCRATCH_OUTPUT_REQUIRED')
sha = lambda b: hashlib.sha256(b).hexdigest()
receipt = json.loads((BASE / 'receipt.json').read_bytes())
manifest_raw = (SNAP / 'manifest.json').read_bytes()
token_path = ROOT / 'models/embeddinggemma2/onnx-q8/tokenizer.json'
if sha(manifest_raw) != receipt['manifestSha256'] or sha(token_path.read_bytes()) != receipt['tokenizerSha256']:
    raise ValueError('INPUT_BINDING')
tok = Tokenizer.from_file(str(token_path))
for name, digest in receipt['payloadSha256'].items():
    if sha((BASE / name).read_bytes()) != digest:
        raise ValueError('PAYLOAD_DIGEST')
read = lambda name: list(map(json.loads, (BASE / name).read_bytes().splitlines()))
pages, chunks, symbols = read('pages.ndjson'), read('chunks.ndjson'), read('symbols.ndjson')
manifest = {p['url']: p for p in json.loads(manifest_raw)['pages']}
texts = {}
for page in pages:
    original = manifest[page['url']]
    text = (SNAP / 'pages' / (original['file'] + '.md')).read_bytes()
    html = (SNAP / 'pages' / (original['file'] + '.html')).read_bytes()
    if ('sha256:' + sha(text) != page['sourceRevision'] or page['sourceRevision'] != original['markdownSha256']
            or 'sha256:' + sha(html) != original['htmlSha256'] or sha(html) != page['htmlSha256']):
        raise ValueError('PAGE_DIGEST')
    texts[page['url']] = text
by_id = {}
for c in chunks:
    span = texts[c['sourceUrl']][c['startByte']:c['endByte']]
    if (c['chunkId'] in by_id or span != c['text'].encode() or sha(span) != c['contentSha256']
            or len(tok.encode(c['text'], add_special_tokens=False).ids) != c['tokens'] or c['tokens'] > 512):
        raise ValueError('CHUNK_BINDING')
    by_id[c['chunkId']] = c
for s in symbols:
    chunk = by_id[s['chunkId']]
    a, b = s['pageStartByte'], s['pageEndByte']
    span = texts[s['sourceUrl']][a:b]
    if (chunk['sourceUrl'] != s['sourceUrl'] or not chunk['startByte'] <= a < b <= chunk['endByte']
            or span.decode() != s['name'] or sha(span) != s['spanSha256']):
        raise ValueError('SYMBOL_BINDING')
if (len(pages), len(chunks), len(symbols)) != (receipt['pages'], receipt['chunks'], receipt['symbolProposals']):
    raise ValueError('COUNT')
result = {'schema': 'atlas.wave48.oak-capture-readback.v1', 'pages': len(pages), 'chunks': len(chunks),
          'symbols': len(symbols), 'indexReceiptSha256': sha((BASE / 'receipt.json').read_bytes()),
          'canonicalAuthority': False, 'productionAdmission': False, 'databaseWrites': False}
with OUTPUT.open('x', encoding='utf8') as f:
    json.dump(result, f, indent=2); f.write('\n')
print(json.dumps(result))
