"""Read-only comparison of a bounded public code sample. Never infer legal effect."""
import argparse
import hashlib
import json
import re
import runpy
import subprocess
import zipfile
from collections import Counter, defaultdict
from pathlib import Path

import pyarrow as pa
import pyarrow.parquet as pq


def digest(data):
    return hashlib.sha256(data).hexdigest()


def spans(text):
    data = text.encode()
    starts = [0] + [m.start() for m in re.finditer(rb'(?m)^\s*\([A-Za-z0-9]+\)', data) if m.start()]
    for start, end in zip(starts, starts[1:] + [len(data)]):
        chunk = data[start:end]
        yield dict(start=start, end=end, sha256=digest(chunk), text=chunk.decode())


def compare(archive, out):
    out.mkdir(parents=True, exist_ok=False)
    helper = Path(__file__).parents[1] / 'ingest/extract-ca-codes-pubinfo.py'
    parser = runpy.run_path(str(helper))
    with archive.open('rb') as stream:
        revision = hashlib.file_digest(stream, 'sha256').hexdigest()
    sql = """BEGIN READ ONLY;
    SET LOCAL statement_timeout='15s';
    WITH pool AS (SELECT id, full_text, tags_json AS tags,
        count(*) OVER (PARTITION BY tags_json->>'law_code', tags_json->>'section_num') AS copies
        FROM public.legal_nodes WHERE node_type='section'
        AND tags_json->>'law_code' IN ('CIV','PEN','HSC','WIC','EVID')),
    sample AS (SELECT *,row_number() OVER (PARTITION BY tags->>'law_code'
        ORDER BY (tags->>'op_statutes'='2025') DESC NULLS LAST, tags->>'section_num') AS n
        FROM pool WHERE copies=1 AND full_text IS NOT NULL)
    SELECT row_to_json(sample) FROM sample WHERE n<=24 ORDER BY tags->>'law_code',n;
    ROLLBACK;"""
    raw = subprocess.check_output(['docker','exec','legal-ai-postgres','psql','-XqAt',
        '-v','ON_ERROR_STOP=1','-U','legal_admin','-d','legal_ai_db','-c',sql])
    current = [json.loads(line) for line in raw.splitlines()]
    def key(tags):
        code = tags['law_code']
        return code, parser['section_number'](code,tags['section_num'])
    wanted = {key(row['tags']) for row in current}
    versions = defaultdict(list)
    results = []
    with zipfile.ZipFile(archive) as z:
        with (out/'members.jsonl').open('x',encoding='utf8') as log:
            for m in z.infolist():
                print(json.dumps([m.filename,m.file_size,m.compress_size,m.date_time,m.CRC]),file=log)
        tables = [n for n in z.namelist() if n.endswith('.dat')]
        with z.open('LAW_SECTION_TBL.dat') as f:
            for line in f:
                parts = line.decode().rstrip('\n').split('\t')
                if len(parts)!=len(parser['COLS']):
                    raise ValueError('unexpected law table layout')
                row = dict(zip(parser['COLS'],map(parser['cell'],parts)))
                if row['active_flag']=='Y' and row['content_lob'] and key(row) in wanted:
                    versions[key(row)].append(row)
        for record in current:
            tags = record['tags']
            code, section = key(tags)
            matches = versions[code,section]
            result = dict(code=code, section=section, node=str(record['id']), historicalCandidates=len(matches),
                          status='AMBIGUOUS' if matches else 'NO_MATCH', authority='PROPOSAL_ONLY')
            if len(matches)==1:
                before = matches[0]
                xml = z.read(before['content_lob'])
                a,b = parser['to_text'](xml.decode()),record['full_text']
                same = digest(xml)==tags.get('sha256')
                status = ('TEXT_EQUAL' if a==b else 'WHITESPACE_ONLY' if a.split()==b.split()
                          else 'PARSER_OR_STORAGE' if same else 'SOURCE_OR_PARSER_UNRESOLVED')
                result.update(status=status,member=before['content_lob'],beforeXml=digest(xml),
                    afterXmlClaim=tags.get('sha256'),beforeRevision=digest(a.encode()),afterRevision=digest(b.encode()),
                    beforeHistory=before['history'],afterHistory=tags.get('history'),
                    beforeSpans=list(spans(a)),afterSpans=list(spans(b)))
            results.append(result)
    with (out/'comparison.jsonl').open('x',encoding='utf8') as f:
        for item in results:
            print(json.dumps(item,ensure_ascii=False),file=f)
    pq.write_table(pa.Table.from_pylist([{k:r.get(k) for k in sorted(set().union(*results))} for r in results]),out/'comparison.parquet')
    report = dict(archiveSha256=revision, parserSha256=digest(helper.read_bytes()),tables=tables,
        sample=len(results),counts=dict(Counter(r['status'] for r in results)),readbackSha256=digest(raw),
        authority='PROPOSAL_ONLY',effectiveAt=None, files={p.name:digest(p.read_bytes()) for p in out.iterdir()})
    (out/'manifest.json').write_text(json.dumps(report,indent=2))
    print(report['counts'],revision)


if __name__=='__main__':
    cli=argparse.ArgumentParser()
    cli.add_argument('archive',type=Path)
    cli.add_argument('out',type=Path)
    compare(**vars(cli.parse_args()))
