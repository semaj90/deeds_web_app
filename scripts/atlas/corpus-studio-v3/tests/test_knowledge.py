import tempfile,unittest,json
from pathlib import Path
import numpy as np
from atlas_studio.core import ingest
from atlas_studio.knowledge import export,read_fixture_obo,A
from atlas_studio.topology import quaternion_blocks,evaluate,synthetic
from rdflib import Graph,RDF
class KnowledgeTests(unittest.TestCase):
 def test_proposal_only(self):
    with tempfile.TemporaryDirectory() as d:
     root=Path(d); ingest(Path('examples/semantic.py'),root/'store','fixture'); r=export(root/'store','ontology/capabilities.obo',root/'out'); self.assertTrue(r['mappings']); self.assertFalse(r['training_eligible']); self.assertTrue(all(o['symbol_version_id'] is None for o in r['observations'])); g=Graph().parse(root/'out/knowledge.nt',format='nt'); self.assertTrue(list(g.subjects(RDF.type,A.MappingProposal))); self.assertEqual(r,export(root/'store','ontology/capabilities.obo',root/'out'))
 def test_raw_corruption(self):
    with tempfile.TemporaryDirectory() as d:
     root=Path(d); ingest(Path('examples/semantic.py'),root/'store','fixture'); next((root/'store/raw').iterdir()).write_bytes(b'bad'); self.assertRaises(ValueError,export,root/'store','ontology/capabilities.obo',root/'out')
 def test_duplicate(self):
    with tempfile.TemporaryDirectory() as d:
     p=Path(d)/'x.obo'; p.write_text('[Term]\nid: ATLASDRAFT:1\nname: x\n[Term]\nid: ATLASDRAFT:1\nname: y'); self.assertRaises(ValueError,read_fixture_obo,p)
 def test_rotation(self):
    x=np.random.default_rng(1).normal(size=(20,32)); r=quaternion_blocks(x); np.testing.assert_allclose(x@x.T,r@r.T,atol=1e-10)
 def test_bad_vectors(self): self.assertRaises(ValueError,evaluate,np.zeros((32,8)),np.ones((12,8)))
 def test_receipt(self):
    r=synthetic(); self.assertEqual(r['rotation']['unquantized_recall_at_k'],1); self.assertFalse(r['scorer_abi_changed']); self.assertEqual(r['authority'],'DIAGNOSTIC_ONLY'); self.assertTrue(all(s['occupied']<=s['cells'] for s in r['som_4d']))
