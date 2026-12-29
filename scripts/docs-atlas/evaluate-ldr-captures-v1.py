"""Replay frozen LDR documents and emit proposed ACE context only."""
import json
import runpy
import sys
from pathlib import Path

s = runpy.run_path(str(Path(__file__).with_name('prepare-ldr-vector-corpus.py')))
from atlas_external_docs import ChunkRecord, build_context_payload

cohort = {"docs/.okf/ldr/derived/63c2fbd5-49da-4c88-a238-e61cac106200/receipt.json":"sha256:e102cf59ba426651010dbd227f7b7122c79394f815717d9c2117e65b787c6b90","docs/.okf/ldr/derived/7cd3c326-d268-4ead-bab5-4687ad692ca3/receipt.json":"sha256:bdcf888dd7eb4865b20cbf9aa7f9ed5af921d023721dd9cf2e0019b1367a1217"}
chunks = {}
for path, expected in cohort.items():
    receipt = json.loads(Path(path).read_bytes())
    if receipt.pop('receiptChecksum') != expected or 'sha256:'+s['_sha'](s['_stable'](receipt).encode()) != expected:
        raise ValueError('RECEIPT_MISMATCH')
    captures = s['load_verified_captures']([
        'docs/.okf/ldr/manifest-ebab0307-97e2-4026-ab7e-6d08db44499b.json',
        'docs/.okf/ldr/manifest-76839544-4775-496e-9102-846ff58d3368.json'], receipt['fetcher'])
    rows = s['build_chunk_rows'](captures,1600,200)
    blob = Path(receipt['chunksJsonl']).read_bytes()
    if s['_sha'](blob) != receipt['chunksJsonlSha256'] or blob != ''.join(s['_stable'](r)+'\n' for r in rows).encode():
        raise ValueError('CHUNK_REPLAY_DRIFT')
    for row in rows:
        chunk = ChunkRecord(**{k:v for k,v in row['chunk'].items() if k in ChunkRecord.__dataclass_fields__})
        chunks[chunk.chunk_id] = chunk
if len(chunks)!=403:
    raise ValueError('COHORT_DRIFT')
if len(sys.argv)>1:
    out=Path(sys.argv[1])
    for i,packet in enumerate(json.loads((out/'selections.json').read_bytes())):
        packet['context']=build_context_payload(packet['selected'],chunks,maximum_hops=0,maximum_chunks=3)
        if len(packet['context']['chunks']) != len(packet['selected']):
            raise ValueError('INVALID_SELECTION')
        with (out/f'ace-{i}.json').open('x',encoding='utf8') as f:
            f.write(s['_stable'](packet))
print('verified',len(chunks))
