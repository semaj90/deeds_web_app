import json
import tempfile
import unittest
from pathlib import Path
import torch
from safetensors.torch import load_file
from atlas_task_policy_gru_v1 import AtlasTaskPolicyGRU, AtlasDeepEventGRUChallenger, parse_episodes, export_weights, train_offline, Config


def rows():
    return [dict(episode_id=str(i),source_family_id=f'f{i}',split='TRAIN' if i<2 else 'HELD_OUT',
                 observations=[{'cosine':.2,'ppr':None}],success_label=i%2) for i in range(4)]

def encode(r):
    return '\n'.join(json.dumps(x) for x in r).encode()

class TestScaffold(unittest.TestCase):
    def test_deep_event_causality_and_padding_cpu(self):
        torch.manual_seed(7)
        model = AtlasDeepEventGRUChallenger(('relevance', 'domain', 'abstention', 'recommendation')).eval()
        x = torch.rand(2, 6, 64, device='cpu')
        changed = x.clone()
        changed[:, 3:] = 100
        with torch.no_grad():
            a = model(x, torch.tensor([3, 3]))
            b = model(changed, torch.tensor([3, 3]))
        self.assertEqual(len(a), 4)
        for key in a:
            torch.testing.assert_close(a[key], b[key], atol=0, rtol=0)

    def test_missing_mask(self):
        x,_=parse_episodes(encode(rows()),('cosine','ppr'),8)['TRAIN'][0]
        self.assertTrue(torch.allclose(x,torch.tensor([[.2,0.,1.,0.]])))
    def test_family_leakage(self):
        r=rows(); r[2]['source_family_id']=r[0]['source_family_id']
        with self.assertRaisesRegex(ValueError,'LEAKAGE'):
            parse_episodes(encode(r),('cosine','ppr'),8)
    def test_duplicate_identity(self):
        r=rows(); r[2]['episode_id']=r[0]['episode_id']
        with self.assertRaisesRegex(ValueError,'IDENTITY'):
            parse_episodes(encode(r),('cosine','ppr'),8)
    def test_nonfinite(self):
        r=rows(); r[0]['observations'][0]['cosine']=float('nan')
        with self.assertRaisesRegex(ValueError,'VALUE'):
            parse_episodes(encode(r),('cosine','ppr'),8)
    def test_checkpoint_roundtrip_no_training(self):
        torch.manual_seed(7); m=AtlasTaskPolicyGRU(2).eval()
        x=torch.rand(2,3,4); l=torch.tensor([1,3])
        with tempfile.TemporaryDirectory() as d:
            path=Path(d)/'fixture.safetensors'
            self.assertEqual(len(export_weights(m,path)),64)
            other=AtlasTaskPolicyGRU(2).eval(); other.load_state_dict(load_file(str(path)))
            with torch.no_grad(): torch.testing.assert_close(m(x,l),other(x,l),atol=0,rtol=0)
            with self.assertRaises(ValueError): export_weights(m,path)
    def test_padding_not_observed(self):
        m=AtlasTaskPolicyGRU(2).eval(); x=torch.rand(1,3,4); l=torch.tensor([1])
        y=x.clone(); y[:,1:,:]=100
        with torch.no_grad(): torch.testing.assert_close(m(x,l),m(y,l))
    def test_denied_gate(self):
        with tempfile.TemporaryDirectory() as d:
            p=Path(d)/'data.jsonl'; p.write_bytes(encode(rows())); out=Path(d)/'out'
            def deny(raw,config): raise PermissionError('NOT_ADMITTED')
            with self.assertRaises(PermissionError): train_offline(p,out,Config(),admit=deny)
            self.assertFalse(out.exists())

if __name__=='__main__': unittest.main()
