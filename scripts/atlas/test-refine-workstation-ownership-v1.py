import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location(
    'ownership', Path(__file__).with_name('refine-workstation-ownership-v1.py'))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class OwnershipTests(unittest.TestCase):
    def test_atlas_namespace_is_only_a_proposal(self):
        owner, reason = module.propose('sveltekit-frontend/src/lib/server/atlas/a.ts',
                                       'SHARED_REVIEW', {'consumer'}, {})
        self.assertEqual(owner, 'PARENT_ATLAS_CANDIDATE')
        self.assertIn('WITH_IMPORT', reason)

    def test_generic_import_does_not_establish_ownership(self):
        self.assertEqual(module.propose('docs/shared.md', 'UNCLASSIFIED', {'atlas'}, {})[0],
                         'UNCLASSIFIED')

    def test_legal_namespace_is_separate(self):
        self.assertEqual(module.propose('sveltekit-frontend/src/lib/server/cases/a.ts',
                                        'SHARED_REVIEW', set(), {})[0], 'LEGAL_AI_CANDIDATE')

    def test_existing_archive_is_preserved(self):
        self.assertEqual(module.propose('sveltekit-frontend/src/lib/server/atlas/a.ts',
                                        'ARCHIVE_REVIEW', {'consumer'}, {})[0], 'ARCHIVE_REVIEW')


if __name__ == '__main__':
    unittest.main()
