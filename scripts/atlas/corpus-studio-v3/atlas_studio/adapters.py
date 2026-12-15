"""Optional explicit operator-run discovery and ontology candidate helpers."""
import json
import os
import urllib.request
from urllib.parse import urlsplit
from pathlib import Path
from .core import encode, digest, immutable_write, version

def firecrawl_map(url, output, limit=500):
    """Map only. No auto-fetch, no canonical admission. Operator CLI only."""
    if urlsplit(url).scheme not in {'http','https'} or not urlsplit(url).hostname: raise ValueError('Invalid source URL')
    if not 1<=limit<=5000: raise ValueError('Invalid limit')
    base=os.environ.get('FIRECRAWL_API_URL','https://api.firecrawl.dev').rstrip('/')
    headers={'Content-Type':'application/json'}
    if os.environ.get('FIRECRAWL_API_KEY'): headers['Authorization']='Bearer '+os.environ['FIRECRAWL_API_KEY']
    req=urllib.request.Request(base+'/v2/map',data=encode({'url':url,'limit':limit}),headers=headers,method='POST')
    with urllib.request.urlopen(req,timeout=60) as response:
        raw=response.read(10_000_001)
    if len(raw)>10_000_000: raise ValueError('Map response too large')
    result=json.loads(raw)
    if result.get('success') is not True or not isinstance(result.get('links'),list): raise ValueError('Map response rejected')
    artifact={'source':url,'producer':'firecrawl-v2-map','raw_response_revision':digest(raw),'links':result['links'],'canonical_authority':False,'admission':'LOCAL_UNADMITTED'}
    immutable_write(Path(output),encode(artifact)); return artifact

def oak_lookup(obo, curie):
    """Resolve explicit CURIE only; a label is not an approved mapping."""
    from oaklib import get_adapter
    path=Path(obo).resolve(); before=digest(path.read_bytes())
    adapter=get_adapter('pronto:'+str(path))
    label=adapter.label(curie)
    if digest(path.read_bytes())!=before: raise ValueError('Ontology changed during lookup')
    return {'curie':curie,'label':label,'ontology_revision':before,'producer':'oaklib@'+version('oaklib'),'status':'PROPOSED' if label else 'UNRESOLVED','canonical_authority':False}
