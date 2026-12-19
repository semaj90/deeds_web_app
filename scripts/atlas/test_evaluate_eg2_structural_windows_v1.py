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

    def test_structural_residual_preserves_unicode_and_oversize_source(self):
        raw = ("é🙂" * 30 + " function x() {} " + "尾" * 30).encode()
        a = len(("é🙂" * 30 + " ").encode())
        b = a + len("function x() {}".encode())
        pieces = module.structural_with_residual(raw, [(0, len(raw), 999), (a, b, 999)],
                                                  "x", CharacterTokenizer(), 40, 4)
        self.assertTrue(any(kind == "structural" for _, _, _, kind in pieces))
        self.assertEqual(module.coverage([(x, y) for x, y, _, _ in pieces]), len(raw))
        self.assertTrue(all(n <= 40 for _, _, n, _ in pieces))
        for x, y, _, _ in pieces:
            raw[x:y].decode("utf-8", "strict")

    def test_structural_residual_rejects_split_utf8(self):
        with self.assertRaises(UnicodeError):
            module.structural_with_residual("éx".encode(), [(1, 2, 1)], "x", CharacterTokenizer(), 40)

    def test_parent_child_prefers_fitting_leaves_and_preserves_crossing_roots(self):
        nodes, leaves = module.structural_hierarchy(
            [(0, 100, 90), (1, 20, 19), (21, 40, 19), (35, 110, 75)], 40
        )
        self.assertEqual([n["parent"] for n in nodes], [None, 0, 0, None])
        self.assertEqual(leaves, [(1, 20, 19), (21, 40, 19)])

    def test_parent_child_residual_covers_unselected_parent(self):
        raw = ("é" * 50).encode()
        _, leaves = module.structural_hierarchy([(0, 100, 70), (10, 20, 5)], 40)
        pieces = module.structural_with_residual(raw, leaves, "x", CharacterTokenizer(), 40)
        self.assertEqual(module.coverage([(a, b) for a, b, _, _ in pieces]), len(raw))


if __name__ == "__main__":
    unittest.main()
