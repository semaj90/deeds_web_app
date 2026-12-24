"""Compare bounded Tesseract OCR to the revision-bound PDF text layer."""
import hashlib
import json
from pathlib import Path
import re
import subprocess
import time
from collections import Counter
import fitz

ROOT = Path(__file__).resolve().parents[2]
BASE = ROOT / '.tmp/review/wave48-postgresql-local-index-v1'
PDF = ROOT / 'docs/.okf/dev/raw/postgresql-pgvector/postgresql_18_A4.pdf'
sha = lambda b: hashlib.sha256(b).hexdigest()
receipt = json.loads((BASE / 'receipt.json').read_bytes())
if sha(PDF.read_bytes()) != receipt['sourceSha256']:
    raise ValueError('PDF_REVISION')
page_bytes = (BASE / 'pages.ndjson').read_bytes()
if sha(page_bytes) != receipt['pagePayloadSha256']:
    raise ValueError('PAGE_PAYLOAD')
pages = {p['page']: p for p in map(json.loads, page_bytes.splitlines())}
selected = sorted({1, len(pages) // 2, len(pages), 497, 557, 1850})
def words(text):
    return Counter(re.findall(r'\w+', text.casefold()))

results = []
with fitz.open(PDF) as doc:
    for number in selected:
        page = doc[number - 1]
        original = page.get_text(sort=True).strip()
        if original != pages[number]['text'] or sha(original.encode()) != pages[number]['sha256']:
            raise ValueError('PAGE_SOURCE')
        png = page.get_pixmap(matrix=fitz.Matrix(2, 2), alpha=False).tobytes('png')
        start = time.perf_counter()
        run = subprocess.run(['tesseract', 'stdin', 'stdout', '-l', 'eng'], input=png,
                             capture_output=True, timeout=60, check=True)
        ocr = run.stdout.decode('utf8')
        a, b = words(original), words(ocr)
        common = sum((a & b).values())
        precision = common / sum(b.values()) if b else None
        recall = common / sum(a.values()) if a else None
        results.append({'page': number, 'textSha256': sha(original.encode()), 'ocrSha256': sha(run.stdout),
                        'textWords': sum(a.values()), 'ocrWords': sum(b.values()),
                        'wordMultisetPrecision': precision, 'wordMultisetRecall': recall,
                        'elapsedMs': (time.perf_counter()-start)*1000})
report = {'schema': 'atlas.wave48.pdf-ocr-canary.v1', 'sourceSha256': receipt['sourceSha256'],
          'engine': subprocess.check_output(['tesseract', '--version'], stderr=subprocess.STDOUT).decode().splitlines()[0],
          'pages': results, 'interpretation': 'Sample word overlap only; text layer is the source for existing byte spans.',
          'canonicalAuthority': False, 'databaseWrites': False}
with (ROOT / '.tmp/review/wave48-postgres-ocr-canary-v2.json').open('x', encoding='utf8') as f:
    json.dump(report, f, indent=2); f.write('\n')
print(json.dumps(report))
