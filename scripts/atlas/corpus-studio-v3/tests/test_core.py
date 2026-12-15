import tempfile,unittest,copy,json
from pathlib import Path
from atlas_studio.core import ingest,validate,search,digest
class Core(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory(); self.base=Path(self.tmp.name); self.store=self.base/'store'
    def tearDown(self): self.tmp.cleanup()
    def put(self,name,text):
        p=self.base/name; p.write_text(text,encoding='utf-8'); return p
    def sample(self): return ingest(self.put('a.md','é\npackage: demo\nontology: ATLASDOM:retrieval\n'),'{}'.format(self.store),'fixture')
    def test_deterministic(self): self.assertEqual(self.sample(),self.sample())
    def test_unicode(self):
        p=self.sample(); self.assertEqual(p['candidates'][0]['start_byte'],3); validate(p)
    def test_authority(self):
        p=self.sample(); p['canonical_authority']=True; self.assertRaises(ValueError,validate,p)
    def test_training_gate(self):
        p=self.sample(); p['training_eligible']=True; self.assertRaises(ValueError,validate,p)
    def test_tampered_evidence(self):
        p=self.sample(); p['candidates'][0]['evidence']='fake'; self.assertRaises(ValueError,validate,p)
    def test_tampered_text(self):
        p=self.sample(); p['normalized_text']+='x'; self.assertRaises(ValueError,validate,p)
    def test_python_ast(self):
        p=ingest(self.put('x.py','def café():\n    return "é"\n'),self.store,'fixture'); self.assertTrue(any(c['key']=='café' for c in p['candidates']));validate(p)
    def test_html(self):
        p=ingest(self.put('x.html','<main><p>package: demo</p><script>bad</script></main>'),self.store,'fixture');self.assertNotIn('bad',p['normalized_text']);self.assertIn('demo',p['normalized_text'])
    def test_empty(self): self.assertRaises(ValueError,ingest,self.put('a.md',' '),self.store,'fixture')
    def test_limit(self): self.assertRaises(ValueError,ingest,self.put('a.md','abcd'),self.store,'fixture','text',3)
    def test_search(self): self.sample(); self.assertTrue(search(self.store,'retrieval'));self.assertEqual(search(self.store,'unrelated'),[])
    def test_revision_change(self):
        p=self.sample(); q=ingest(self.put('a.md','package: changed'),self.store,'fixture');self.assertNotEqual(p['packet_id'],q['packet_id'])
if __name__=='__main__': unittest.main()
