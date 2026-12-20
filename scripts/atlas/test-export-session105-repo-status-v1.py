import importlib.util
from pathlib import Path
import tempfile
import unittest

spec = importlib.util.spec_from_file_location(
    'export', Path(__file__).with_name('export-session105-repo-status-v1.py'))
export = importlib.util.module_from_spec(spec)
spec.loader.exec_module(export)


class SourceVerificationTests(unittest.TestCase):
    def test_exact_bytes_and_substitution(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d).resolve()
            (root/'source.ts').write_bytes('é\r\n'.encode())
            digest = export.sha((root/'source.ts').read_bytes())
            self.assertIsNone(export.verify_source(root, 'source.ts', digest)[1])
            (root/'source.ts').write_bytes(b'changed')
            self.assertEqual(export.verify_source(root, 'source.ts', digest)[1], 'SOURCE_DIGEST_MISMATCH')

    def test_outside_root_refused(self):
        with tempfile.TemporaryDirectory() as d:
            self.assertEqual(export.verify_source(Path(d).resolve(), '../outside', None)[1],
                             'SOURCE_UNAVAILABLE')


if __name__ == '__main__':
    unittest.main()
