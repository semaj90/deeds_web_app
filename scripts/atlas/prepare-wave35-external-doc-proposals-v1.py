"""Extract source-bound documentation observations using the existing signature owner."""
import hashlib
import json
import re
from pathlib import Path
from atlas_external_docs import extract_code_blocks_and_signatures

root = Path('.tmp/review')
source = (root / 'wave35-external-doc-source-v1.json').read_bytes()
data = json.loads(source)
sha = lambda b: hashlib.sha256(b).hexdigest()
rows = []
for ordinal, row in enumerate(data['rows']):
    text = row['text']
    if sha(text.encode()) != row['chunk_checksum'].removeprefix('sha256:'):
        raise ValueError('CHUNK_DIGEST_MISMATCH')
    _, signatures = extract_code_blocks_and_signatures(text)
    observations = []
    for signature in signatures:
        positions = [m.start() for m in re.finditer(re.escape(signature), text)]
        if len(positions) != 1:
            continue
        start = positions[0]
        match = re.search(r'([A-Za-z_][\w.]*)\s*\(', signature)
        observations.append({'signature': signature, 'symbolMention': match.group(1) if match else None,
                             'chunkByteStart': len(text[:start].encode()),
                             'chunkByteEnd': len(text[:start + len(signature)].encode()),
                             'kind': 'DOCUMENTATION_OBSERVATION'})
    rows.append({'ordinal': ordinal, 'chunkId': row['chunk_id'], 'chunkChecksum': row['chunk_checksum'],
                 'chunkEvidenceRevision': row['evidence_revision'], 'pageEvidenceRevision': row['page_revision'],
                 'pageHash': row['page_hash'], 'url': row['url'], 'productVersion': row['product_version'],
                 'embeddingPresent': row['embedding_present'], 'observations': observations,
                 'conceptIds': None, 'domainTags': None, 'status': 'PROPOSAL_ONLY'})
report = {'schema': 'atlas.wave35.external-doc-proposals.v1', 'sourceSha256': sha(source),
          'rows': rows, 'canonicalAuthority': False, 'productionAdmission': False, 'trainingEligible': False}
output = (json.dumps(report, ensure_ascii=False, indent=2) + '\n').encode()
(root / 'wave35-external-doc-proposals-v1.json').write_bytes(output)
print(json.dumps({'rows': len(rows), 'withSignatures': sum(bool(r['observations']) for r in rows),
                  'observations': sum(len(r['observations']) for r in rows), 'sha256': sha(output)}))
