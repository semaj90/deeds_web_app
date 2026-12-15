import ast
import hashlib
import importlib.metadata as md
import json
import re
from pathlib import Path
from collections import Counter

SCHEMA = 'atlas.corpus.proposal.v1'
NORMALIZER = 'atlas-studio-normalizer-v1'

def digest(data):
    return 'sha256:' + hashlib.sha256(data).hexdigest()

def _canonical_numbers(value):
    """Cross-language number rule: integral floats become ints; other floats fail closed.
    Python writes 1.0 where JS writes 1, so a non-integral float has no shared canonical form."""
    if isinstance(value, bool) or value is None or isinstance(value, (str, int)):
        return value
    if isinstance(value, float):
        if value != value or value in (float('inf'), float('-inf')):
            raise ValueError('Non-finite number')
        if value.is_integer() and abs(value) < 2**53:
            return int(value)
        raise ValueError('Non-integral float has no canonical cross-language form; use a string')
    if isinstance(value, (list, tuple)):
        return [_canonical_numbers(v) for v in value]
    if isinstance(value, dict):
        # JS Object.keys().sort() orders by UTF-16 code units; Python sorts by code points. They differ for
        # astral vs high-BMP keys, so sort explicitly by UTF-16 to match canonical-execution-json.ts.
        return {k: _canonical_numbers(value[k]) for k in sorted(value, key=lambda s: s.encode('utf-16-be', 'surrogatepass'))}
    return value

def encode(value):
    return json.dumps(_canonical_numbers(value), sort_keys=False, ensure_ascii=False, separators=(',', ':'), allow_nan=False).encode('utf-8')

def identity(value):
    return digest(encode(value))

def version(name):
    return md.version(name)

def convert(path, engine='auto'):
    """Return normalized text and converter identity. No model output is authoritative."""
    suffix = path.suffix.lower()
    if engine == 'auto':
        engine = 'html' if suffix in {'.html','.htm'} else 'docling' if suffix in {'.pdf','.docx','.pptx','.xlsx','.png','.jpg','.jpeg','.tiff'} else 'text'
    if engine == 'html':
        from bs4 import BeautifulSoup
        soup = BeautifulSoup(path.read_bytes(), 'html.parser')
        for tag in soup(['script','style','noscript','nav','footer','header']):
            tag.decompose()
        body = soup.find('main') or soup.find('article') or soup.body or soup
        return body.get_text('\n', strip=False).strip(), 'beautifulsoup4@'+version('beautifulsoup4'), None
    if engine == 'text':
        if suffix not in {'.txt','.md','.py','.ts','.js','.json','.rst','.obo','.yaml','.yml'}:
            raise ValueError('Unsupported text extension')
        return path.read_text(encoding='utf-8'), NORMALIZER, None
    if engine == 'tesseract':
        from PIL import Image
        import pytesseract
        with Image.open(path) as im:
            text = pytesseract.image_to_string(im)
        return text, 'tesseract@'+str(pytesseract.get_tesseract_version()).splitlines()[0], None
    if engine == 'docling':
        from docling.document_converter import DocumentConverter
        result = DocumentConverter().convert(path)
        if str(result.status.value) != 'success':
            raise ValueError(f'Docling did not fully succeed: {result.status}')
        return result.document.export_to_markdown(), 'docling@'+version('docling'), result.document.export_to_dict()
    raise ValueError('Unsupported engine; Granite VLM must be integrated and pinned separately')

def candidate(kind, key, value, text, start, end, revision):
    evidence = text[start:end]
    body = dict(kind=kind, key=key, value=value, evidence=evidence, start_byte=len(text[:start].encode()), end_byte=len(text[:end].encode()), normalized_revision=revision)
    return dict(body, candidate_id=identity(body), status='PROPOSED')

def candidates(text, rev, suffix):
    rows=[]
    # Python AST supplies actual syntactic spans, not verified package availability.
    if suffix == '.py':
        tree=ast.parse(text)
        lines=text.splitlines(keepends=True)
        starts=[0]
        for line in lines: starts.append(starts[-1]+len(line))
        for node in ast.walk(tree):
            if isinstance(node,(ast.FunctionDef,ast.AsyncFunctionDef,ast.ClassDef)):
                # AST column offsets are UTF-8 bytes, not Python character offsets.
                s=starts[node.lineno-1]+len(lines[node.lineno-1].encode()[:node.col_offset].decode())
                e=starts[node.end_lineno-1]+len(lines[node.end_lineno-1].encode()[:node.end_col_offset].decode())
                rows.append(candidate('python_syntax',node.name,type(node).__name__,text,s,e,rev))
    patterns=[('documented_callable',r'(?m)^[ \t]*(?:async\s+)?(?:def|function)\s+([A-Za-z_]\w*)\s*\([^\n]*\)'),('documented_import',r'(?m)^[ \t]*(?:from\s+([\w.]+)\s+import\s+[^\n]+|import\s+([\w.]+))'),('key_value',r'(?m)^([A-Za-z_][\w.-]{1,63})\s*[:=]\s*([^\n]{1,200})$'),('ontology_mention',r'\b(?:ATLASDOM|ATLASPLAT|ATLASFEAT):[A-Za-z0-9_.-]+\b')]
    for kind,pattern in patterns:
        for m in re.finditer(pattern,text):
            key=next((g for g in m.groups() if g),m.group())
            val=m.group(2) if kind=='key_value' else m.group()
            rows.append(candidate(kind,key,val,text,m.start(),m.end(),rev))
    return rows

def validate(packet):
    text=packet['normalized_text']; raw=text.encode(); rev=digest(raw)
    if packet['normalized_revision']!=rev: raise ValueError('Normalized hash mismatch')
    if packet['schema']!=SCHEMA or packet['canonical_authority'] is not False or packet['admission']!='LOCAL_UNADMITTED': raise ValueError('Invalid authority')
    if packet['training_eligible'] is not False: raise ValueError('Training gate')
    for row in packet['candidates']:
        s,e=row['start_byte'],row['end_byte']
        if not 0<=s<e<=len(raw) or raw[s:e].decode()!=row['evidence'] or row['normalized_revision']!=rev: raise ValueError('Bad evidence span')
        if row['status']!='PROPOSED' or identity({k:v for k,v in row.items() if k not in {'candidate_id','status'}})!=row['candidate_id']: raise ValueError('Candidate identity/authority')
    if identity({k:v for k,v in packet.items() if k!='packet_id'})!=packet['packet_id']: raise ValueError('Packet identity mismatch')
    return packet

def immutable_write(path, data):
    path.parent.mkdir(parents=True,exist_ok=True)
    try:
        with path.open('xb') as f: f.write(data)
    except FileExistsError:
        if path.read_bytes()!=data: raise ValueError('Immutable object collision')

def ingest(path, root, source, engine='auto', max_bytes=20_000_000):
    path=Path(path); root=Path(root)
    if path.stat().st_size>max_bytes: raise ValueError('Source byte limit exceeded; no truncation')
    raw=path.read_bytes(); raw_rev=digest(raw)
    # Convert the captured bytes, not a changing original file.
    saved=root/'raw'/ (raw_rev[7:]+path.suffix.lower())
    immutable_write(saved,raw)
    text,converter,layout=convert(saved,engine)
    if not text.strip(): raise ValueError('Empty conversion; review required')
    if len(text.encode())>max_bytes: raise ValueError('Normalized byte limit exceeded')
    rev=digest(text.encode())
    packet=dict(schema=SCHEMA,source=source,raw_revision=raw_rev,normalized_revision=rev,converter=converter,normalized_text=text,layout=layout,candidates=candidates(text,rev,path.suffix.lower()),canonical_authority=False,admission='LOCAL_UNADMITTED',training_eligible=False)
    packet['packet_id']=identity(packet)
    validate(packet)
    immutable_write(root/'packets'/ (packet['packet_id'][7:]+'.json'),encode(packet))
    return packet

def search(root, query, limit=20):
    terms=set(re.findall(r'\w+',query.lower())); results=[]
    if not terms: return results
    for path in sorted((Path(root)/'packets').glob('*.json')):
        p=validate(json.loads(path.read_text(encoding='utf-8')))
        for c in p['candidates']:
            words=Counter(re.findall(r'\w+', (c['key']+' '+c['evidence']).lower()))
            score=sum(min(words[t],3) for t in terms)+3*sum(t in c['key'].lower().split('.') for t in terms)
            if score: results.append(dict(score=score,packet_id=p['packet_id'],source=p['source'],candidate=c))
    return sorted(results,key=lambda x:(-x['score'],x['candidate']['candidate_id']))[:limit]
