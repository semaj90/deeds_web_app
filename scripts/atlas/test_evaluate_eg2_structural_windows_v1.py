import importlib.util
from pathlib import Path
from types import SimpleNamespace
import unittest

spec = importlib.util.spec_from_file_location(
    "window_eval", Path(__file__).with_name("evaluate-eg2-structural-windows-v1.py")
)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class CharacterTokenizer:
    def encode(self, text, add_special_tokens=True):
        return SimpleNamespace(ids=list(text), offsets=[(i, i + 1) for i in range(len(text))])


class WindowTests(unittest.TestCase):
    def test_formatted_budget_and_coverage(self):
        text = "é🙂" * 50
        spans = module.windows(text, "x", CharacterTokenizer(), 40, 4)
        self.assertEqual(spans[0][0], 0)
        self.assertEqual(spans[-1][1], len(text))
        self.assertTrue(all(n <= 40 for _, _, n in spans))
        self.assertTrue(all(a < c <= b for (a, b, _), (c, _, _) in zip(spans, spans[1:])))

    def test_prompt_cannot_fit(self):
        with self.assertRaisesRegex(ValueError, "PROMPT_OR_TOKEN_EXCEEDS_LIMIT"):
            module.windows("x", "long" * 20, CharacterTokenizer(), 10, 0)

    def test_nested_structural_spans_and_coverage(self):
        spans = [(0, 10, 20), (1, 5, 4), (5, 9, 4)]
        self.assertEqual(module.structural_selection(spans, 5), spans[1:])
        self.assertEqual(module.structural_selection(spans, 20), spans[:1])
        self.assertEqual(module.coverage([(0, 5), (2, 7), (9, 10)]), 8)


if __name__ == "__main__":
    unittest.main()
