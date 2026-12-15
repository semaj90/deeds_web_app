import argparse,json
from pathlib import Path
from .core import ingest,search,validate

def main():
    p=argparse.ArgumentParser(); p.add_argument('--store',default='studio-data'); s=p.add_subparsers(dest='cmd',required=True)
    i=s.add_parser('ingest'); i.add_argument('paths',nargs='+'); i.add_argument('--source'); i.add_argument('--engine',choices=['auto','text','html','tesseract','docling'],default='auto')
    q=s.add_parser('search'); q.add_argument('query'); q.add_argument('--limit',type=int,default=20)
    s.add_parser('verify'); m=s.add_parser('map'); m.add_argument('url'); m.add_argument('output'); m.add_argument('--limit',type=int,default=500); o=s.add_parser('oak-lookup'); o.add_argument('obo'); o.add_argument('curie'); w=s.add_parser('serve'); w.add_argument('--port',type=int,default=8112)
    a=p.parse_args()
    if a.cmd=='ingest':
        if a.source and len(a.paths)!=1: p.error('--source requires one input')
        for x in a.paths:
            r=ingest(x,a.store,a.source or Path(x).resolve().as_uri(),a.engine); print(json.dumps({'packet_id':r['packet_id'],'candidates':len(r['candidates']),'admission':r['admission']}))
    elif a.cmd=='search': print(json.dumps(search(a.store,a.query,a.limit),ensure_ascii=False,indent=2))
    elif a.cmd=='verify':
        files=list((Path(a.store)/'packets').glob('*.json'))
        if not files: raise SystemExit('No packets to verify')
        for f in files:
            packet=validate(json.loads(f.read_text(encoding='utf-8')))
            from .core import digest
            raw_candidates=list((Path(a.store)/'raw').glob(packet['raw_revision'][7:]+'.*'))
            if not raw_candidates or any(digest(r.read_bytes())!=packet['raw_revision'] for r in raw_candidates): raise ValueError('Missing or corrupt raw object')
        print(f'Verified {len(files)} proposal packets and raw objects')
    elif a.cmd=='map':
        from .adapters import firecrawl_map
        r=firecrawl_map(a.url,a.output,a.limit); print(json.dumps({'links':len(r['links']),'admission':r['admission']}))
    elif a.cmd=='oak-lookup':
        from .adapters import oak_lookup
        print(json.dumps(oak_lookup(a.obo,a.curie),ensure_ascii=False))
    else:
        import uvicorn
        from .web import create_app
        uvicorn.run(create_app(a.store),host='127.0.0.1',port=a.port)
if __name__=='__main__': main()
