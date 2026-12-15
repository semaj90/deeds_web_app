"""Held-out geometric diagnostic. Not an IsoQuant implementation or production feature writer."""
import numpy as np
from sklearn.decomposition import PCA
from sklearn.manifold import trustworthiness
from .core import identity

def _fixed(v, places=9):
    """Receipt identity input: non-integral floats become fixed-decimal strings (shared cross-language form)."""
    if isinstance(v, float) and not v.is_integer(): return format(v, f'.{places}f')
    if isinstance(v, dict): return {k: _fixed(x, places) for k, x in v.items()}
    if isinstance(v, (list, tuple)): return [_fixed(x, places) for x in v]
    return v

def unit(x):
    n=np.linalg.norm(x,axis=1,keepdims=True)
    if not np.isfinite(x).all() or (n<=1e-12).any(): raise ValueError('Nonfinite or zero row')
    return x/n

def quaternion_blocks(x,seed=41):
    if x.ndim!=2 or x.shape[1]%4: raise ValueError('Four-aligned dimensions required')
    rng=np.random.default_rng(seed); q=unit(rng.normal(size=(x.shape[1]//4,4))); a,b,c,d=q.T
    R=np.stack([a,-b,-c,-d,b,a,-d,c,c,d,a,-b,d,-c,b,a],axis=1).reshape(-1,4,4)
    return np.einsum('bij,nbj->nbi',R,x.reshape(len(x),-1,4)).reshape(x.shape)

def quantize(x,bits=4):
    if bits not in (3,4,8): raise ValueError('Unsupported bits')
    levels=2**(bits-1)-1; s=np.maximum(np.max(np.abs(x),axis=1,keepdims=True),1e-12)/levels
    return np.clip(np.rint(x/s),-levels,levels)*s

def recall(ref,actual):
    return float(np.mean([len(set(a)&set(b))/len(a) for a,b in zip(ref,actual)]))

def rank(q,g,k): return np.argsort(-(q@g.T),axis=1,kind='stable')[:,:k]

def som(fit,held,side,seed):
    rng=np.random.default_rng(seed); grid=np.indices((side,side)).reshape(2,-1).T
    weights=fit[rng.choice(len(fit),len(grid),replace=True)].copy()
    for t in range(10*len(fit)):
        row=fit[rng.integers(len(fit))]; bmu=np.argmin(((weights-row)**2).sum(1)); frac=t/(10*len(fit)); radius=max(.6,side/3*(1-frac)); h=np.exp(-((grid-grid[bmu])**2).sum(1)/(2*radius**2)); weights+=(.35*(1-frac)+.03)*h[:,None]*(row-weights)
    dist=((held[:,None,:]-weights[None,:,:])**2).sum(2); order=np.argsort(dist,axis=1,kind='stable')[:,:2]; counts=np.bincount(order[:,0],minlength=len(grid)); prob=counts[counts>0]/len(held)
    return {'side':side,'cells':len(grid),'occupied':int((counts>0).sum()),'dead_cell_fraction':float((counts==0).mean()),'quantization_error':float(np.sqrt(dist[np.arange(len(held)),order[:,0]]).mean()),'topographic_error_4_neighbor':float((np.abs(grid[order[:,0]]-grid[order[:,1]]).sum(1)!=1).mean()),'effective_cells':float(np.exp(-(prob*np.log(prob)).sum()))}

def evaluate(fit,held,seed=41):
    fit=unit(np.asarray(fit,dtype=float)); held=unit(np.asarray(held,dtype=float))
    if len(fit)<32 or len(held)<12 or fit.shape[1]!=held.shape[1] or fit.shape[1]%4: raise ValueError('Need >=32 fit, >=12 held and matched four-aligned dims')
    k=min(10,len(fit)); ref=rank(held,fit,k); model=PCA(n_components=4,svd_solver='full').fit(fit); fp=model.transform(fit); hp=model.transform(held)
    # Euclidean distance in centered PCA coordinates; cosine baseline on normalized source.
    pidx=np.argsort(((hp[:,None,:]-fp[None,:,:])**2).sum(2),axis=1)[:,:k]
    rf=quaternion_blocks(fit,seed); rh=quaternion_blocks(held,seed)
    result={'schema':'atlas.topology.diagnostic.v1','authority':'DIAGNOSTIC_ONLY','scorer_abi_changed':False,'seed':seed,'fit_rows':len(fit),'heldout_rows':len(held),'source_dims':fit.shape[1],'k':k,'pca4':{'explained_variance':float(model.explained_variance_ratio_.sum()),'recall_at_k':recall(ref,pidx),'trustworthiness':float(trustworthiness(held,hp,n_neighbors=min(5,(len(held)-1)//2)))},'rotation':{'max_norm_drift':float(np.max(np.abs(np.linalg.norm(rf,axis=1)-1))),'unquantized_recall_at_k':recall(ref,rank(rh,rf,k)),'plain_int4_recall_at_k':recall(ref,rank(unit(quantize(held)),unit(quantize(fit)),k)),'rotated_int4_recall_at_k':recall(ref,rank(unit(quantize(rh)),unit(quantize(rf)),k))},'som_4d':[som(fp,hp,s,seed) for s in (4,8,12)]}; result['receipt_id']=identity(_fixed(result)); return result

def synthetic():
    rng=np.random.default_rng(41); centers=rng.normal(size=(8,32)); labels=rng.integers(0,8,size=384); data=centers[labels]+rng.normal(scale=.7,size=(384,32)); return evaluate(data[:256],data[256:])
