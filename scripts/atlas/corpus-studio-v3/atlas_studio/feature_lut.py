"""External Atlas feature lookup, NOT the DeepSeek Engram neural module."""
import zlib
from .core import identity
import numpy as np
FIELDS=('surface','symbol_version_id','source_revision','workspace_revision','feature_id','feature_label','ontology_id','ontology_revision','tokenizer_revision')
class FeatureLUT:
    def __init__(self,buckets=2048):
        if buckets<1: raise ValueError('buckets')
        self.buckets=buckets; self.data={}
    def key(self,row):
        if set(row)!=set(FIELDS) or any(v is not None and not isinstance(v,str) for v in row.values()) or not row['surface']: raise ValueError('Invalid key')
        return tuple(row[k] for k in FIELDS)
    def put(self,row):
        key=self.key(row); bucket=zlib.crc32(row['surface'].encode())%self.buckets
        p=dict(row,availability={k:row[k] is not None for k in FIELDS},canonical_authority=False,status='PROPOSED'); p['lookup_id']=identity(p)
        self.data.setdefault(bucket,{})[key]=p
        return p
    def get(self,row):
        return self.data.get(zlib.crc32(row['surface'].encode())%self.buckets,{}).get(self.key(row))

def remap_matrix(rows,columns):
    if len(set(columns))!=len(columns): raise ValueError('Duplicate columns')
    values=np.zeros((len(rows),len(columns)),np.float32); mask=np.zeros_like(values,dtype=bool)
    for i,row in enumerate(rows):
        if set(row)-set(columns): raise ValueError('Unregistered feature')
        for j,col in enumerate(columns):
            if row.get(col) is not None:
                v=float(row[col]);
                if not np.isfinite(v) or abs(v)>np.finfo(np.float32).max: raise ValueError('Nonfinite')
                values[i,j]=v; mask[i,j]=True
    return values,mask
