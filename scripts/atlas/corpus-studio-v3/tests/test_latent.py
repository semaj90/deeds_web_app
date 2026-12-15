import unittest
import numpy as np
import torch
from atlas_studio.latent import *
from atlas_studio.feature_lut import FeatureLUT,FIELDS,remap_matrix
class LatentTests(unittest.TestCase):
    def setUp(self): self.x=np.random.default_rng(7).normal(size=(12,768)).astype('float32')
    def test_mrl(self):
        for d in NATIVE:
            y=mrl(self.x,d); self.assertEqual(y.dtype,np.float32); self.assertEqual(y.shape,(12,d)); np.testing.assert_allclose(np.linalg.norm(y,axis=1),1,atol=1e-6)
        with self.assertRaises(ValueError): mrl(self.x,64)
    def test_reference(self):
        p=reference_manifest(self.x,'EG2_NATIVE_768','float32','bf16','sha256:'+'a'*64,'fixture'); self.assertFalse(p['training_eligible'])
        with self.assertRaises(ValueError): reference_manifest(self.x,'EG2_NATIVE_768','float16','fp32','sha256:'+'a'*64,'fixture')
        with self.assertRaises(ValueError): mrl(self.x.astype('float16'),128)
    def test_ae(self):
        torch.manual_seed(7); model=NestedAE(); x=torch.from_numpy(self.x); out=model(x)
        for d,(z,r) in out.items(): self.assertEqual(z.shape,(12,d)); self.assertEqual(r.shape,(12,768)); self.assertEqual(z.dtype,torch.float32)
        v=loss(x,out); v.backward(); self.assertTrue(torch.isfinite(v)); self.assertTrue(all(torch.isfinite(p.grad).all() for p in model.parameters()))
    def test_topk(self):
        ref=np.argsort(-(normalized(self.x[:5])@normalized(self.x).T),axis=1,kind='stable')[:,:4]
        np.testing.assert_array_equal(topk(self.x[:5],self.x,4,3),ref)
    def test_lut_collision(self):
        lut=FeatureLUT(1); row={k:None for k in FIELDS}; a=dict(row,surface='foo'); b=dict(row,surface='bar'); c=dict(a,workspace_revision='new'); lut.put(a); lut.put(b); self.assertEqual(lut.get(a)['surface'],'foo'); self.assertIsNone(lut.get(c)); self.assertFalse(lut.get(b)['canonical_authority'])
    def test_mask(self):
        v,m=remap_matrix([{'x':0,'y':None},{'y':2}],['x','y']); np.testing.assert_array_equal(m,[[True,False],[False,True]]); np.testing.assert_array_equal(v,[[0,0],[0,2]])
if __name__=='__main__': unittest.main()
