"""Offline draft knowledge export. No ontology or database admission."""
import json, re
from pathlib import Path
from urllib.parse import quote
from rdflib import Graph, Namespace, URIRef, Literal, RDF, RDFS, OWL
from .core import digest, identity, encode, validate, immutable_write
A=Namespace('urn:atlas:studio:draft:')
PROV=Namespace('http://www.w3.org/ns/prov#')

def read_fixture_obo(path):
    # Deliberately restricted fixture parser; real OBO/OWL must use OAK.
    raw=Path(path).read_bytes(); terms={}; row=None
    def finish(r):
        if r is None: return
        if 'id' not in r or 'name' not in r or r['id'] in terms: raise ValueError('Invalid or duplicate term')
        terms[r['id']]=r
    for line in raw.decode().splitlines():
        line=line.strip()
        if not line or line.startswith('!'): continue
        if line=='[Term]': finish(row); row={'synonyms':[]}; continue
        if line.startswith('['): raise ValueError('Fixture parser supports Term only')
        if row is None: continue
        k,sep,v=line.partition(': ')
        if k in ('id','name'):
            if k in row: raise ValueError('Duplicate field')
            row[k]=v
        elif k=='synonym':
            m=re.fullmatch(r'"([^"\\]+)" EXACT \[\]',v)
            if not m: raise ValueError('Unsupported synonym')
            row['synonyms'].append(m.group(1))
        else: raise ValueError('Unsupported OBO field; use OAK for real ontologies')
    finish(row)
    if not terms or any(not re.fullmatch(r'ATLASDRAFT:\d+',k) for k in terms): raise ValueError('Fixture vocabulary only')
    return digest(raw),terms

def propose(store, obo):
    root=Path(store); revision,terms=read_fixture_obo(obo); observations=[]; mappings=[]
    for path in sorted((root/'packets').glob('*.json')):
        p=validate(json.loads(path.read_text(encoding='utf8')))
        raw=list((root/'raw').glob(p['raw_revision'][7:]+'.*'))
        if not raw or any(digest(f.read_bytes())!=p['raw_revision'] for f in raw): raise ValueError('Raw evidence unavailable')
        for c in p['candidates']:
            if c['kind'] not in {'python_syntax','documented_callable'}: continue
            obs={'packet_id':p['packet_id'],'candidate_id':c['candidate_id'],'source':p['source'],'raw_revision':p['raw_revision'],'normalized_revision':p['normalized_revision'],'start_byte':c['start_byte'],'end_byte':c['end_byte'],'symbol_observation':c['key'],'evidence':c['evidence'],'symbol_version_id':None,'workspace_revision':None,'feature_label':None,'canonical_authority':False}
            obs['observation_id']=identity(obs); observations.append(obs)
            text=re.sub(r'[_-]',' ',c['evidence'].casefold())
            for curie,t in sorted(terms.items()):
                hits=[label for label in [t['name'],*t['synonyms']] if re.search(r'(?<!\w)'+re.escape(label.casefold())+r'(?!\w)',text)]
                if hits:
                    m={'observation_id':obs['observation_id'],'concept_id':curie,'ontology_revision':revision,'matched_surface':hits[0],'method':'literal_mention_only','status':'PROPOSED','canonical_authority':False}; m['mapping_id']=identity(m); mappings.append(m)
    result={'schema':'atlas.studio.knowledge.v1','ontology_revision':revision,'observations':observations,'mappings':mappings,'canonical_authority':False,'training_eligible':False}; result['manifest_id']=identity(result); return result,terms

def graph(result,terms):
    g=Graph(); g.bind('atlasdraft',A); g.bind('prov',PROV)
    for t in ['FunctionObservation','MappingProposal']: g.add((A[t],RDF.type,OWL.Class))
    for curie,t in sorted(terms.items()):
        u=A['concept:'+quote(curie,safe='')]; g.add((u,RDF.type,OWL.Class)); g.add((u,RDFS.label,Literal(t['name'])))
    for o in result['observations']:
        u=A[o['observation_id']]; g.add((u,RDF.type,A.FunctionObservation)); g.add((u,RDFS.label,Literal(o['symbol_observation'])))
        for prop,key in [('normalizedRevision','normalized_revision'),('byteStart','start_byte'),('byteEnd','end_byte'),('canonicalAuthority','canonical_authority')]: g.add((u,A[prop],Literal(o[key])))
        g.add((u,PROV.wasDerivedFrom,A[o['packet_id']]))
    for m in result['mappings']:
        u=A[m['mapping_id']]; g.add((u,RDF.type,A.MappingProposal)); g.add((u,A.observation,A[m['observation_id']])); g.add((u,A.concept,A['concept:'+quote(m['concept_id'],safe='')]))
        for prop,key in [('ontologyRevision','ontology_revision'),('status','status'),('canonicalAuthority','canonical_authority')]: g.add((u,A[prop],Literal(m[key])))
    return g

def export(store,obo,output,shapes=None):
    result,terms=propose(store,obo); g=graph(result,terms)
    if shapes:
        from pyshacl import validate as shacl_validate
        ok,_,report=shacl_validate(g,shacl_graph=Graph().parse(shapes,format='turtle'),inference='none')
        if not ok: raise ValueError(report)
    output=Path(output); immutable_write(output/'knowledge.json',encode(result))
    # Sort N-Triples for repeatability; no anonymous nodes in this graph.
    triples='\n'.join(sorted(line for line in g.serialize(format='nt').splitlines() if line.strip()))+'\n'
    immutable_write(output/'knowledge.nt',triples.encode()); return result
