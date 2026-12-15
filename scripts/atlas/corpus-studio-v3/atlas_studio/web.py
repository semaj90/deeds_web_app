from pathlib import Path
import json
from fastapi import FastAPI, Query
from fastapi.responses import HTMLResponse
from .core import search, validate

PAGE='''<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Atlas Corpus Studio</title><style>
body{font:16px system-ui;background:#101822;color:#e7edf4;max-width:1040px;margin:48px auto;padding:0 20px}h1{font-size:32px}small{color:#a2b3c4}section{background:#1a2634;border:1px solid #334457;padding:20px;border-radius:12px;margin:18px 0}input,button{font:inherit;padding:12px;border-radius:8px}input{width:min(65%,580px);background:#0e1620;color:white;border:1px solid #65768a}button{background:#a9d9ce;border:0;color:#112a25;cursor:pointer}pre{white-space:pre-wrap;overflow-wrap:anywhere;color:#c8d9e9}article{border-top:1px solid #334457;padding:16px 0}strong{color:#a9d9ce}</style><body><small>PARENT ATLAS / LOCAL PROPOSAL WORKSPACE</small><h1>Corpus Intelligence Studio</h1><p>Inspect frozen evidence and discover candidate functions, keys and ontology mentions. No canonical writes or training.</p><section><strong id="status">Loading inventory…</strong><p id="details"></p></section><section><label for="q">Search extracted candidates</label><p><input id="q" placeholder="e.g. retrieve or ontology"><button id="go">Search</button></p><div id="results" aria-live="polite"></div></section><script>
const el=id=>document.getElementById(id); async function inv(){try{let r=await fetch('/inventory');if(!r.ok)throw Error('Inventory rejected');let j=await r.json();el('status').textContent=j.packets+' proposal packets';el('details').textContent=j.candidates+' candidates · LOCAL_UNADMITTED · training disabled'}catch(e){el('status').textContent=e.message}}async function find(){let box=el('results');box.replaceChildren();try{let r=await fetch('/search?q='+encodeURIComponent(el('q').value));if(!r.ok)throw Error('Search rejected');let rows=await r.json();if(!rows.length)box.textContent='No matching candidates';for(let row of rows){let a=document.createElement('article'),h=document.createElement('strong'),m=document.createElement('p'),p=document.createElement('pre');h.textContent=row.candidate.key+' · '+row.candidate.kind;m.textContent=row.source+' | bytes '+row.candidate.start_byte+'–'+row.candidate.end_byte+' | lexical score '+row.score;p.textContent=row.candidate.evidence;a.append(h,m,p);box.append(a)}}catch(e){box.textContent=e.message}}el('go').onclick=find;el('q').onkeydown=e=>{if(e.key==='Enter')find()};inv();</script></body></html>'''

def create_app(root):
    app=FastAPI(title='Atlas Corpus Studio',docs_url=None,redoc_url=None)
    @app.get('/',response_class=HTMLResponse)
    def home(): return PAGE
    @app.get('/inventory')
    def inventory():
        packets=[validate(json.loads(f.read_text(encoding='utf-8'))) for f in (Path(root)/'packets').glob('*.json')]
        return {'packets':len(packets),'candidates':sum(len(p['candidates']) for p in packets),'canonical_authority':False}
    @app.get('/search')
    def query(q:str=Query(max_length=256),limit:int=Query(20,ge=1,le=100)):
        return search(root,q,limit)
    return app
