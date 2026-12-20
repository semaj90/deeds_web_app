import importlib.util
from pathlib import Path
import unittest


def load(name):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).with_name(name + '.py'))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


consumer = load('qualify-workstation-consumer-witnesses-v1')
docs = load('qualify-workstation-document-owners-v1')


class WitnessTests(unittest.TestCase):
    def test_mixed_consumers_abstain(self):
        self.assertIsNone(consumer.decide('tests/a.test.ts', [
            ('a', 'PARENT_ATLAS_CANDIDATE'), ('b', 'LEGAL_AI_CANDIDATE')]))

    def test_non_test_does_not_inherit_dependency_owner(self):
        self.assertIsNone(consumer.decide('src/a.ts', [('b', 'PARENT_ATLAS_CANDIDATE')]))

    def test_document_requires_explicit_owner(self):
        self.assertIsNone(docs.declared_owner(b'# Parent Atlas\n', '.md'))
        self.assertEqual(docs.declared_owner(b'owner: parent-atlas\n', '.yaml'), 'PARENT_ATLAS_CANDIDATE')

    def test_unknown_document_owner_abstains(self):
        self.assertIsNone(docs.declared_owner(b'owner: unknown\n', '.yaml'))


if __name__ == '__main__':
    unittest.main()
