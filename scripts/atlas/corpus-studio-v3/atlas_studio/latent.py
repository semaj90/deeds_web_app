"""FP32 latent challenger. No real-corpus trainer or production admission."""
import numpy as np
import torch
from torch import nn
from torch.nn import functional as F
from .core import identity
NATIVE=(768,512,256,128)
LATENT=(256,128,64,32,16,4)

def normalized(x):
    x=np.asarray(x)
    if x.dtype != np.float32 or x.ndim!=2 or not np.isfinite(x).all():
        raise ValueError('Require finite FP32 matrix')
    n=np.linalg.norm(x,axis=1,keepdims=True)
    if not np.isfinite(n).all() or (n<=1e-12).any(): raise ValueError('Invalid norms')
    return x/n

def mrl(x,dim):
    if dim not in NATIVE or x.ndim!=2 or x.shape[1]!=768: raise ValueError('Native EG2 dimension contract')
    normalized(x) # also validate entire source matrix
    return normalized(x[:,:dim])

def reference_manifest(x,source_representation,storage_dtype,execution_dtype,source_hash,model_revision):
    if x.shape[1]!=768 or storage_dtype!='float32' or x.dtype!=np.float32 or source_representation!='EG2_NATIVE_768':
        raise ValueError('No halfvec or learned latent reference promotion')
    normalized(x)
    if not source_hash.startswith('sha256:') or len(source_hash)!=71 or not model_revision or not execution_dtype:
        raise ValueError('Missing representation provenance')
    from .core import digest
    p=dict(source_representation=source_representation,storage_dtype=storage_dtype,execution_dtype=execution_dtype,normalization_dtype='float32',source_hash=source_hash,model_revision=model_revision,matrix_hash=digest(np.ascontiguousarray(x,dtype='<f4').tobytes()),rows=len(x),authority='UNVERIFIED_PROPOSAL',training_eligible=False)
    return dict(p,manifest_id=identity(p))

class NestedAE(nn.Module):
    """Separate learned bottlenecks; NOT a prefix-based EG2 MRL transform."""
    def __init__(self):
        super().__init__(); self.stem=nn.Sequential(nn.Linear(768,512),nn.LayerNorm(512),nn.GELU())
        self.enc=nn.ModuleDict(); self.dec=nn.ModuleDict(); last=512
        for d in LATENT:
            self.enc[str(d)]=nn.Sequential(nn.Linear(last,d),nn.LayerNorm(d),nn.GELU()); self.dec[str(d)]=nn.Sequential(nn.Linear(d,256),nn.GELU(),nn.Linear(256,768)); last=d
        self.float()
    def forward(self,x):
        if x.dtype!=torch.float32 or x.ndim!=2 or x.shape[1]!=768 or not torch.isfinite(x).all() or (x.norm(dim=1)<=1e-12).any(): raise ValueError('Require finite FP32 768D inputs')
        if any(p.dtype!=torch.float32 for p in self.parameters()): raise ValueError('Require FP32 weights')
        x=F.normalize(x,dim=-1); h=self.stem(x); out={}
        for d in LATENT:
            h=self.enc[str(d)](h); out[d]=(F.normalize(h,dim=-1),F.normalize(self.dec[str(d)](h),dim=-1))
        return out

def loss(x,outputs):
    x=F.normalize(x,dim=-1); ref=x@x.T
    return sum(F.mse_loss(r,x)*768+(1-(r*x).sum(-1)).mean()+F.mse_loss(z@z.T,ref) for z,r in outputs.values())/len(outputs)

def topk(q,g,k,tile=512):
    """Bound score matrix by tile, with stable index tie-breaking."""
    q=normalized(q); g=normalized(g)
    if q.shape[1]!=g.shape[1] or not 0<k<=len(g) or tile<1: raise ValueError('Invalid topk')
    chunks=[]
    for start in range(0,len(q),tile):
        batch=q[start:start+tile]; scores=np.empty((len(batch),0),np.float32); ids=np.empty((len(batch),0),np.int64)
        for j in range(0,len(g),tile):
            s=batch@g[j:j+tile].T; i=np.broadcast_to(np.arange(j,j+s.shape[1]),s.shape)
            scores=np.concatenate((scores,s),1); ids=np.concatenate((ids,i),1)
            order=np.lexsort((ids,-scores),axis=1)[:,:k]; scores=np.take_along_axis(scores,order,1); ids=np.take_along_axis(ids,order,1)
        chunks.append(ids)
    return np.concatenate(chunks,0)
