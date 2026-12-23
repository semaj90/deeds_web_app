"""Index verified local OAK captures without publishing to canonical stores."""
import hashlib
import json
from pathlib import Path
import sys
from urllib.parse import urlparse
from tokenizers import Tokenizer

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'python'))
from atlas_external_docs import chunk_document
from atlas_compute.external_doc_structural_symbols_v1 import extract_doc_symbol_proposals

SNAP = ROOT / '.okf/docs/oaklib/snapshots/20261223T173315Z'
OUT = ROOT / '.tmp/review/wave48-oak-capture-index-v3'
sha = lambda b: hashlib.sha256(b).hexdigest()
manifest_raw = (SNAP / 'manifest.json').read_bytes()
manifest = json.loads(manifest_raw)
tokenizer_path = ROOT / 'models/embeddinggemma2/onnx-q8/tokenizer.json'
tokenizer = Tokenizer.from_file(str(tokenizer_path))
OUT.mkdir(exist_ok=False)
pages, chunks, symbols, rejected = [], [], [], []
for page in manifest['pages']:
    url = page['url']
    parsed = urlparse(url)
    if parsed.scheme != 'https' or parsed.hostname != 'incatools.github.io' or not parsed.path.startswith('/ontology-access-kit/'):
        rejected.append({'url': url, 'reason': 'HOST_SCOPE'}); continue
    stem = page['file']
    if Path(stem).name != stem:
        raise ValueError('UNSAFE_CAPTURE_PATH')
    html = (SNAP / 'pages' / (stem + '.html')).read_bytes()
    raw = (SNAP / 'pages' / (stem + '.md')).read_bytes()
    if 'sha256:' + sha(html) != page['htmlSha256'] or 'sha256:' + sha(raw) != page['markdownSha256']:
        rejected.append({'url': url, 'reason': 'CAPTURE_DIGEST'}); continue
    text = raw.decode('utf8')
    if not text.strip():
        rejected.append({'url': url, 'reason': 'EMPTY_CAPTURE'}); continue
    revision = 'sha256:' + sha(raw)
    for width in (800, 400, 200, 100):
        records = chunk_document(source_id='oaklib:' + url, source_revision=revision, source_url=url,
            title=page['title'], text=text, maximum_chars=width, overlap_chars=width // 10, text_is_normalized=True)
        if all(len(tokenizer.encode(c.text, add_special_tokens=False).ids) <= 512 for c in records):
            break
    for c in records:
        span = raw[c.start_byte:c.end_byte]
        tokens = len(tokenizer.encode(c.text, add_special_tokens=False).ids)
        if span != c.text.encode() or not 0 < tokens <= 512:
            raise ValueError('CHUNK_SPAN_OR_TOKEN_LIMIT:' + url)
        chunks.append({'chunkId': c.chunk_id, 'sourceUrl': url, 'sourceRevision': revision,
                       'startByte': c.start_byte, 'endByte': c.end_byte, 'contentSha256': sha(span),
                       'headingPath': c.heading_path, 'tokens': tokens, 'text': c.text,
                       'coordinateSpace': 'CAPTURE_MARKDOWN_UTF8'})
    for symbol in extract_doc_symbol_proposals(text, sha(raw))['symbols']:
        owners = [c for c in records if c.start_byte <= symbol['startByte'] < symbol['endByte'] <= c.end_byte]
        if not owners:
            continue
        owner = min(owners, key=lambda c: (c.start_byte, c.end_byte))
        symbols.append({**symbol, 'chunkId': owner.chunk_id, 'sourceUrl': url, 'sourceRevision': revision,
                        'pageStartByte': symbol['startByte'], 'pageEndByte': symbol['endByte']})
    pages.append({'url': url, 'sourceRevision': revision, 'htmlSha256': sha(html), 'file': stem,
                  'chunks': len(records)})
if len({c['chunkId'] for c in chunks}) != len(chunks):
    raise ValueError('DUPLICATE_CHUNK')
def write(name, rows):
    data = ''.join(json.dumps(r, ensure_ascii=True) + '\n' for r in rows).encode()
    (OUT / name).write_bytes(data)
    return sha(data)
digests = {name: write(name, rows) for name, rows in [('pages.ndjson', pages), ('chunks.ndjson', chunks),
                                                     ('symbols.ndjson', symbols)]}
report = {'schema': 'atlas.wave48.oak-capture-index.v1', 'manifestSha256': sha(manifest_raw),
          'tokenizerSha256': sha(tokenizer_path.read_bytes()), 'pages': len(pages), 'chunks': len(chunks),
          'symbolProposals': len(symbols), 'maxTokens': max((c['tokens'] for c in chunks), default=0),
          'rejected': rejected, 'payloadSha256': digests, 'productVersion': manifest.get('productVersion'),
          'canonicalAuthority': False, 'productionAdmission': False, 'trainingEligible': False}
(OUT / 'receipt.json').write_text(json.dumps(report, indent=2) + '\n', encoding='utf8')
print(json.dumps({k: report[k] for k in ('pages', 'chunks', 'symbolProposals', 'maxTokens')}))
