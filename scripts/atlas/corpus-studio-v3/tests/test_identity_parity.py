import json, shutil, subprocess, tempfile, unittest
from pathlib import Path
from atlas_studio.core import identity

NODE = shutil.which('node')
HERE = Path(__file__).parent
FIXTURE = {'b': 'é x', 'a': [1, 2, None], 'c': {'z': True, 'y': '﻿bom'}, 'n': 1.0, 'big': 10**15, 'emoji': '\U0001F600'}

class IdentityParity(unittest.TestCase):
    def test_python_node_agree(self):
        if not NODE: self.skipTest('node not on PATH')
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / 'fixture.json'
            # Node cannot represent 1.0 distinctly, so the fixture file carries the integral form.
            p.write_text(json.dumps(dict(FIXTURE, n=1), ensure_ascii=False), encoding='utf-8')
            out = subprocess.run([NODE, str(HERE / 'identity_parity.js'), str(p)], capture_output=True, text=True, check=True).stdout.strip()
        self.assertEqual(identity(FIXTURE), out)

    def test_astral_key_order_matches_js(self):
        # U+FF5E sorts before U+1F600 by code point but after it by UTF-16 code unit (JS .sort()).
        if not NODE: self.skipTest('node not on PATH')
        fx = {'～': 1, '\U0001F600': 2, 'a': 3}
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / 'fixture.json'
            p.write_text(json.dumps(fx, ensure_ascii=False), encoding='utf-8')
            out = subprocess.run([NODE, str(HERE / 'identity_parity.js'), str(p)], capture_output=True, text=True, check=True).stdout.strip()
        self.assertEqual(identity(fx), out)

    def test_integral_float_equals_int(self):
        self.assertEqual(identity({'n': 1.0}), identity({'n': 1}))

    def test_non_integral_float_fails_closed(self):
        with self.assertRaises(ValueError): identity({'n': 2.5})

    def test_nan_fails_closed(self):
        with self.assertRaises(ValueError): identity({'n': float('nan')})

if __name__ == '__main__':
    unittest.main()
