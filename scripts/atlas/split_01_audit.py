#!/usr/bin/env python3
"""SPLIT-01: bounded, local, noncanonical structural audit. No datastore writes.
Run from repository root. Outputs metadata only; no source text in receipts.
"""
import argparse, bisect, collections, csv, hashlib, json, pathlib, re, subprocess, sys, urllib.request, unittest
from datetime import datetime, timezone

BASE = 'http://127.0.0.1:8095'

def sha(b): return hashlib.sha256(b).hexdigest()

def extension(p): return pathlib.PurePosixPath(p).suffix.lower() or '<none>'

def artifact(p):
    parts = p.lower().split('/')
    n = parts[-1]
    return any(x in {'node_modules','.git','.venv','venv','dist','build','cmakefiles','archive','archives','backup','backups','.tmp','vendor'} or x.startswith(('build-','cmake-build-')) for x in parts[:-1]) or n.endswith(('.pb.go','.generated.ts','.min.js')) or n.startswith(('.env','cmakeccompilerid','cmakecxxcompilerid')) or n in {'cmakeconfigurelog.yaml','package-lock.json'} or n.endswith(('.pem','.key','.pfx','.p12'))

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*a,**kw): return None
OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
def call(path, payload=None):
    req=urllib.request.Request(BASE+path, data=None if payload is None else json.dumps(payload).encode(), headers={'Content-Type':'application/json'})
    with OPENER.open(req,timeout=30) as response:
        b=response.read(32*1024*1024+1)
    if len(b)>32*1024*1024: raise ValueError('RESPONSE_LIMIT')
    return json.loads(b)

def language_map(cap):
    result={}
    for b in cap['ast']['languageBindings']:
        if b['fromNamespace']=='FILE_EXTENSION' and b['toNamespace']=='SIDECAR_LANGUAGE':
            ext=b['fromLabel'].lower(); val=b['toLabel']
            if ext in result and result[ext]!=val: raise ValueError('AMBIGUOUS_LANGUAGE_BINDING')
            result[ext]=val
    if not result: raise ValueError('MISSING_LANGUAGE_BINDINGS')
    return result

def inspect_span(raw, chunk, starts, path, count):
    a,b=chunk.get('start_byte'),chunk.get('end_byte')
    out={'start':a,'end':b,'node_type':chunk.get('node_type'),'kind':chunk.get('kind'),'has_name':bool(chunk.get('name')),'parser_chunk_id':chunk.get('upstream_chunk_id'),'canonical_chunk_id':None}
    if type(a)!=int or type(b)!=int or not 0<=a<b<=len(raw): return dict(out,status='INVALID_RANGE')
    try: text=raw[a:b].decode('utf-8','strict')
    except UnicodeDecodeError: return dict(out,status='INVALID_UTF8_BOUNDARY')
    li=bisect.bisect_right(starts,a)-1; ri=bisect.bisect_right(starts,b)-1
    left=raw[starts[li]:a]; right=raw[b:raw.find(b'\n',b) if raw.find(b'\n',b)>=0 else len(raw)]
    prefix='NONE_OR_INDENT' if not left.strip() else ('POSSIBLE_DECLARATION_MODIFIER' if re.fullmatch(rb'\s*(?:(?:export|default|declare|async|abstract|public|private|protected|static|readonly|const|let|var)\s+)+',left) else 'OTHER_CODE')
    coords=[li+1,a-starts[li],ri+1,b-starts[ri]]
    reported=[chunk.get(k) for k in ('start_line','start_column','end_line','end_column')]
    # Coordinate disagreement is a diagnostic, not an automatic span correction.
    out.update(status='VALID_SOURCE_SLICE',bytes=b-a,chunk_sha256=sha(raw[a:b]),prefix_kind=prefix,suffix_kind='WHITESPACE' if not right.strip() else 'OTHER_CODE',coordinate_match=coords==reported,actual_coordinates=coords,reported_coordinates=reported,token_count=count(path,text) if count else None,over_1600_bytes=b-a>1600)
    return out

def overlaps(spans,limit=10000):
    active=[]; totals=collections.Counter(); examples=[]; capped=False
    for x in sorted(spans,key=lambda z:(z['start'],-z['end'])):
        a,b=x['start'],x['end']; active=[y for y in active if y['end']>a]
        for y in active:
            if sum(totals.values())>=limit: return dict(counts=dict(totals),examples=examples,capped=True)
            kind='EXACT' if (a,b)==(y['start'],y['end']) else 'NESTED' if b<=y['end'] else 'CROSSING'
            totals[kind]+=1
            if len(examples)<30: examples.append({'kind':kind,'a':[y['start'],y['end']],'b':[a,b]})
        active.append(x)
    return dict(counts=dict(totals),examples=examples,capped=capped)

def child_plan(raw, parent, spans, path, count, cap):
    # Only propose non-overlapping existing child spans. No fabricated AST nodes.
    a,b=parent['start'],parent['end']
    kids=sorted((s for s in spans if a<=s['start']<s['end']<=b and (a,b)!=(s['start'],s['end'])),key=lambda s:(s['start'],-s['end']))
    selected=[]; cursor=a
    for s in kids:
        if s['start']>=cursor and s['token_count'] is not None and s['token_count']<=cap:
            selected.append([s['start'],s['end']]); cursor=s['end']
    gaps=[]; cursor=a
    for x,y in selected:
        if raw[cursor:x].strip(): gaps.append([cursor,x])
        cursor=y
    if raw[cursor:b].strip(): gaps.append([cursor,b])
    return {'status':'CHILD_CANDIDATES_NEED_REVIEW' if selected else 'NO_FITTING_CHILD_SPANS','child_spans':selected,'non_whitespace_uncovered':gaps,'complete_partition_proven':False}

def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--root',type=pathlib.Path,default=pathlib.Path.cwd()); ap.add_argument('--review',type=pathlib.Path,required=True)
    ap.add_argument('--out',type=pathlib.Path,required=True); ap.add_argument('--per-type',type=int,default=8); ap.add_argument('--max-files',type=int,default=120)
    ap.add_argument('--extra-ext',action='append',default=[],help='Explicitly sample additional tracked extensions, e.g. .proto')
    ap.add_argument('--tokenizer',type=pathlib.Path); ap.add_argument('--tokenizer-sha256'); ap.add_argument('--token-cap',type=int,default=512)
    args=ap.parse_args(); root=args.root.resolve()
    if not (1<=args.per_type<=20 and 1<=args.max_files<=240 and 1<=args.token_cap<=8192): ap.error('limits outside bounded audit range')
    if args.out.exists(): ap.error('output exists; choose a new receipt path')
    if bool(args.tokenizer)!=bool(args.tokenizer_sha256): ap.error('tokenizer path and expected SHA-256 must be supplied together')
    count=None; tok_hash=None
    if args.tokenizer:
        from tokenizers import Tokenizer
        tok_hash=sha(args.tokenizer.read_bytes())
        if tok_hash!=args.tokenizer_sha256.removeprefix('sha256:').lower(): raise ValueError('TOKENIZER_HASH_MISMATCH')
        tok=Tokenizer.from_file(str(args.tokenizer)); tok.no_truncation(); tok.no_padding()
        def count(p,t): return len(tok.encode(f'title: {p or "none"} | text: {t.strip()}').ids)
    tracked=set(subprocess.check_output(['git','-C',str(root),'ls-files','-z']).decode('utf-8','strict').rstrip('\0').split('\0')); tracked.discard('')
    with args.review.open(encoding='utf-8-sig',newline='') as f: rows=list(csv.DictReader(f))
    paths={r['relative_path'].replace('\\','/') for r in rows}
    cap=call('/capabilities'); mapping=language_map(cap)
    inventory=collections.Counter(extension(p) for p in tracked)
    chosen=[]; bytype=collections.defaultdict(list)
    for p in paths: bytype[extension(p)].append(p)
    for e in args.extra_ext:
        bytype[e.lower()].extend(p for p in tracked if extension(p)==e.lower())
    for ext, ps in sorted(bytype.items(),key=lambda x:(x[0] not in {'.ts','.tsx','.js','.jsx','.mjs','.mts','.cjs','.cts'},x[0])):
        # Excluded and unmapped types are accounted for in the inventory.
        chosen.extend(sorted({p for p in ps if p in tracked and not artifact(p)},key=lambda p:sha(p.encode()))[:args.per_type])
    reports=[]
    for p in chosen[:args.max_files]:
        rec={'path':p,'extension':extension(p),'language':mapping.get(extension(p))}; reports.append(rec)
        if not rec['language']: rec['status']='UNMAPPED_EXTENSION'; continue
        try:
            target=(root/p).resolve(); target.relative_to(root)
            if not target.is_file() or (root/p).is_symlink(): raise ValueError('UNSAFE_OR_MISSING_SOURCE')
            if target.stat().st_size>512*1024: raise ValueError('SOURCE_SIZE_LIMIT')
            raw=target.read_bytes(); source=raw.decode('utf-8','strict')
            if not source or '\0' in source or source.startswith('\ufeff'): raise ValueError('EMPTY_BINARY_OR_BOM_SOURCE')
            # Basic local guard, not a comprehensive secret scanner.
            if re.search(r'-----BEGIN [A-Z ]*PRIVATE KEY-----|(?i:api[_-]?key|password|secret)\s*[:=]\s*[\"\'][^\"\'\n]{12,}[\"\']',source): raise ValueError('POSSIBLE_SECRET')
            rev='sha256:'+sha(raw); rec.update(source_revision=rev,crlf=raw.count(b'\r\n'),byte_length=len(raw))
            response=call('/ast/chunk',{'source':source,'language':rec['language'],'filePath':p,'sourceRef':p,'sourceRevision':rev})
            if target.read_bytes()!=raw: raise ValueError('SOURCE_CHANGED_DURING_SCAN')
            if response.get('schema')!='atlas.ast.evidence.v1' or response.get('source_revision')!=rev or response.get('file_path')!=p or response.get('language')!=rec['language']: raise ValueError('PARSER_IDENTITY_MISMATCH')
            rec.update(scan_completeness=response.get('scan_completeness'),syntax_status=response.get('syntax_status'),scan_failure=response.get('scan_failure'),engine=response.get('engine'),engine_version=response.get('engine_version'))
            chunks=response.get('chunks')
            if not isinstance(chunks,list) or len(chunks)>5000: raise ValueError('INVALID_CHUNK_LIST')
            starts=[0]+[i+1 for i,c in enumerate(raw) if c==10]
            spans=[inspect_span(raw,c,starts,p,count) for c in chunks]
            good=[s for s in spans if s['status']=='VALID_SOURCE_SLICE']
            rec['overlaps']=overlaps(good); rec['chunks']=spans
            for s in good:
                if s['token_count'] is not None and s['token_count']>args.token_cap: s['oversized_child_plan']=child_plan(raw,s,good,p,count,args.token_cap)
            rec['status']='AUDITED' if response.get('scan_completeness')=='COMPLETE' and response.get('syntax_status')=='CLEAN' and chunks and len(good)==len(chunks) else 'INCOMPLETE_OR_INVALID'
        except Exception as e: rec['status']='BLOCKED'; rec['error_type']=type(e).__name__; rec['reason']=str(e) if isinstance(e,ValueError) and re.fullmatch('[A-Z_]+',str(e)) else 'INSPECT_LOCAL_FAILURE'
    spans=[s for r in reports for s in r.get('chunks',[])]; good=[s for s in spans if s['status']=='VALID_SOURCE_SLICE']
    report={'schema':'atlas.split-01.audit.v1','created_at':datetime.now(timezone.utc).isoformat(),'canonicalAuthority':False,'datastoreWritesPerformed':False,'admissionProven':False,'parser_text_echo_available':False,'review_sha256':sha(args.review.read_bytes()),'tokenizer_sha256':tok_hash,'token_recipe':'eg-doc-title-text-v1','token_cap':args.token_cap,'token_budget_status':'MEASURED_WITH_OPERATOR_PIN' if count else 'BLOCKED_NO_PINNED_TOKENIZER','inventory':[{ 'extension':e,'tracked_count':n,'sidecar_mapping':mapping.get(e),'sampled_count':sum(r['extension']==e for r in reports)} for e,n in sorted(inventory.items())], 'summary':{'files':len(reports),'file_status':dict(collections.Counter(r['status'] for r in reports)),'chunks':len(spans),'valid_source_slices':len(good),'named':sum(s['has_name'] for s in good),'coordinate_mismatch':sum(not s['coordinate_match'] for s in good),'over_token_cap':sum(s['token_count'] is not None and s['token_count']>args.token_cap for s in good),'token_count_unavailable':sum(s['token_count'] is None for s in good),'prefix_kinds':dict(collections.Counter(s['prefix_kind'] for s in good))},'files':reports,'promotion_status':'NOT_AUTHORIZED'}
    args.out.parent.mkdir(parents=True,exist_ok=True)
    with args.out.open('x',encoding='utf-8') as f: json.dump(report,f,indent=2)
    print(json.dumps(report['summary'],indent=2)); print('Receipt:',args.out)

class Tests(unittest.TestCase):
    def test_utf8(self):
        r='é\nexport function f() {}\n'.encode(); starts=[0]+[i+1 for i,c in enumerate(r) if c==10]; a=r.index(b'function'); b=r.index(b'}')+1
        s=inspect_span(r,{'start_byte':a,'end_byte':b,'start_line':2,'start_column':7,'end_line':2,'end_column':22},starts,'x.ts',None)
        self.assertEqual(s['prefix_kind'],'POSSIBLE_DECLARATION_MODIFIER'); self.assertEqual(inspect_span(r,{'start_byte':1,'end_byte':2},starts,'x.ts',None)['status'],'INVALID_UTF8_BOUNDARY')
    def test_overlap(self):
        self.assertEqual(overlaps([{'start':0,'end':10},{'start':1,'end':3},{'start':5,'end':12}])['counts'],{'NESTED':1,'CROSSING':1})
    def test_child_gaps(self):
        p={'start':0,'end':5}; s={'start':1,'end':4,'token_count':2}; self.assertEqual(child_plan(b'abcde',p,[p,s],'x',None,3)['non_whitespace_uncovered'],[[0,1],[4,5]])
    def test_map(self):
        self.assertEqual(language_map({'ast':{'languageBindings':[{'fromNamespace':'FILE_EXTENSION','toNamespace':'SIDECAR_LANGUAGE','fromLabel':'.hpp','toLabel':'cpp'}]}}),{'.hpp':'cpp'})
    def test_artifact(self): self.assertTrue(artifact('x/build-clangd/CMakeFiles/a.c')); self.assertTrue(artifact('x/a.pb.go')); self.assertFalse(artifact('x/a.proto'))

if __name__=='__main__':
    if sys.argv[1:]==['--self-test']: unittest.main(argv=[sys.argv[0]])
    else: main()
