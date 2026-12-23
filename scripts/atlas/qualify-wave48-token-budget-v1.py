"""Qualify complete structural spans against the pinned EG2 document tokenizer."""
import hashlib
import json
from pathlib import Path
from tokenizers import Tokenizer

ROOT = Path(__file__).resolve().parents[2]
BASE = ROOT / '.tmp/review'
def sha(b):
    return hashlib.sha256(b).hexdigest()

def main():
    tokenizer_path = ROOT / 'models/embeddinggemma2/onnx-q8/tokenizer.json'
    tokenizer = Tokenizer.from_file(str(tokenizer_path))
    tokenizer.no_truncation()
    tokenizer.no_padding()
    raw = (BASE / 'wave48-structural-pool-v1.ndjson').read_bytes()
    rows = [json.loads(line) for line in raw.splitlines()]
    counts = {}
    for r in rows:
        counts[r['candidateId']] = len(tokenizer.encode('title: none | text: ' + r['text']).ids)
    report = {'schema':'atlas.eg2-token-qualification.v1','inputSha256':sha(raw),
              'tokenizerSha256':sha(tokenizer_path.read_bytes()),'maxTokens':512,
              'counts':counts,'overBudget':sum(n > 512 for n in counts.values()),'trainingEligible':False}
    with (BASE / 'wave48-token-qualification-v2.json').open('x', encoding='utf8') as out:
        json.dump(report, out, separators=(',', ':'))
    print(json.dumps({'rows':len(rows),'overBudget':report['overBudget']}))

if __name__ == '__main__':
    main()
