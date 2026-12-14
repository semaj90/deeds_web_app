"""Focused tests for the 8095 ast-grep language guard (miniforge_nlp_sidecar._ast_grep_grammar_for).

Run from the python/ directory with the atlas-rapids-cu13 interpreter:
    python -m unittest test_ast_grep_language_dispatch -v
"""

import unittest
from unittest import mock

import miniforge_nlp_sidecar as sidecar


class AstGrepLanguageDispatchTests(unittest.TestCase):
    def test_admitted_languages_map_to_ast_grep_grammars(self):
        self.assertEqual(sidecar._ast_grep_grammar_for("typescript"), "typescript")
        self.assertEqual(sidecar._ast_grep_grammar_for("TypeScript"), "typescript")
        self.assertEqual(sidecar._ast_grep_grammar_for("ts"), "typescript")
        self.assertEqual(sidecar._ast_grep_grammar_for("javascript"), "javascript")
        self.assertEqual(sidecar._ast_grep_grammar_for("tsx"), "tsx")
        self.assertEqual(sidecar._ast_grep_grammar_for("python"), "python")

    def test_svelte_is_not_an_ast_grep_grammar_itself(self):
        self.assertIsNone(sidecar._ast_grep_grammar_for("svelte"))
        self.assertIsNone(sidecar._ast_grep_grammar_for(""))
        self.assertIsNone(sidecar._ast_grep_grammar_for(None))

    def test_unsupported_language_never_reaches_sgroot(self):
        # The guard must skip before SgRoot is called. A Rust panic inside SgRoot is a BaseException
        # and would escape the `except Exception` handler, so the call itself must not happen.
        with mock.patch.object(sidecar, "AST_GREP_AVAILABLE", True), mock.patch.object(sidecar, "SgRoot") as sg:
            features = sidecar._code_features_ast_grep("<p>no script</p>", "svelte")
            unknown = sidecar._code_features_ast_grep("x", "cobol")
        sg.assert_not_called()
        self.assertEqual(features, [])
        self.assertEqual(unknown, [])

    def test_admitted_language_passes_the_mapped_grammar(self):
        with mock.patch.object(sidecar, "AST_GREP_AVAILABLE", True), mock.patch.object(sidecar, "SgRoot") as sg:
            sg.return_value.root.return_value.find_all.return_value = []
            sidecar._code_features_ast_grep("export const x: number = 1;", "TypeScript")
        sg.assert_called_once_with("export const x: number = 1;", "typescript")


class AstCstExtractionTests(unittest.TestCase):
    SRC = (
        'import { z } from "zod";\n'
        'export async function \u00e9tape() { return 1; }\n'
        'function f() {}\n'
        'export interface Shape { a: number }\n'
        'type Id = string;\n'
        'export default class Box { go() {} }\n'
        'export abstract class Base { abstract run(): void }\n'
        'const User = z.object({ n: z.string() });\n'
        'const r = User.safeParse({});\n'
    )

    def _by_kind(self):
        out = {}
        for f in sidecar._code_features_ast_grep(self.SRC, "typescript"):
            out.setdefault(f.kind, []).append((f.name, f.lineNumber))
        return out

    def test_unicode_single_char_async_and_type_declarations(self):
        k = self._by_kind()
        names = [n for n, _ in k.get("ast_function", [])]
        self.assertIn("\u00e9tape", names)
        self.assertIn("f", names)  # single-character identifier
        self.assertEqual(k["ast_interface"], [("Shape", 4)])
        self.assertEqual(k["ast_type_alias"], [("Id", 5)])
        self.assertIn(("go", 6), k["ast_method"])
        self.assertTrue({"Box", "Base"} <= {n for n, _ in k["ast_class"]})

    def test_zod_matches_are_syntactic_and_labelled(self):
        feats = sidecar._code_features_ast_grep(self.SRC, "typescript")
        zs = [f for f in feats if f.kind in ("ast_zod_schema", "ast_zod_safeparse")]
        self.assertEqual({(f.kind, f.name, f.lineNumber) for f in zs},
                         {("ast_zod_schema", "User", 8), ("ast_zod_safeparse", "User", 9)})
        self.assertTrue(all("not type-resolved" in f.description for f in zs))


class SvelteMixedGrammarDispatchTests(unittest.TestCase):
    def test_ts_and_js_scripts_use_their_own_grammar_and_keep_original_bytes(self):
        src = ('<script lang="ts">\ninterface Shape { a: number }\nexport function tsFn(x: number): number { return x; }\n</script>\n'
               '<h1>\u00e9 \U0001F600</h1>\n<script module>\nexport function jsFn(a) { return a; }\n</script>\n')
        feats = sidecar._code_features_ast_grep(src, "svelte")
        names = {(f.kind, f.name) for f in feats}
        self.assertIn(("ast_interface", "Shape"), names)  # TS-only syntax parsed with the TS grammar
        self.assertIn(("ast_function", "tsFn"), names)
        self.assertIn(("ast_function", "jsFn"), names)
        raw = src.encode()
        for f in feats:
            self.assertIn(f.name, raw[f.byteStart:f.byteEnd].decode("utf-8"))

    def test_no_script_or_unclosed_script_yields_nothing(self):
        self.assertEqual(sidecar._code_features_ast_grep("<p>{#if a}x{/if}</p>", "svelte"), [])
        self.assertEqual(sidecar._code_features_ast_grep("<script>\nfunction q() {}\n", "svelte"), [])

    def test_svelte_rune_calls_have_exact_component_byte_spans(self):
        src = ('<h1>caf\u00e9 \U0001f680</h1>\n<script lang="ts">\n'
               'let label = $derived(data.label);\n'
               'let state = $state({ count: 0 });\n'
               'const example = "$effect(() => {})"; // $props()\n'
               '$effect(() => console.log(label));\n</script>')
        features = [f for f in sidecar._code_features_ast_grep(src, "svelte")
                    if f.kind == "ast_svelte_rune_call"]
        raw = src.encode("utf-8")
        self.assertEqual([f.name for f in features], ["$derived", "$state", "$effect"])
        for feature in features:
            self.assertEqual(raw[feature.byteStart:feature.byteEnd].decode("utf-8"), feature.rawText)
            self.assertIn(feature.name, feature.rawText)
        derived = features[0]
        self.assertEqual(derived.byteStart, raw.index(b"$derived"))
        self.assertEqual(derived.lineNumber, 3)

    def test_rune_observations_are_syntax_only_and_allowlisted(self):
        src = ('<script>\nlet value = $state(1);\n'
               'let arbitrary = $unknown(2);\n</script>')
        features = [f for f in sidecar._code_features_ast_grep(src, "svelte")
                    if f.kind == "ast_svelte_rune_call"]
        self.assertEqual([f.name for f in features], ["$state"])
        self.assertTrue(all("syntax observation only" in f.description for f in features))

    def test_generic_rune_calls_keep_the_type_arguments_and_exact_span(self):
        src = ('<script lang="ts">\n'
               'let selected = $state<string | null>(null);\n'
               'let rows = $state<Array<{ id: string }>>([]);\n'
               '</script>')
        features = [f for f in sidecar._code_features_ast_grep(src, "svelte")
                    if f.kind == "ast_svelte_rune_call"]
        raw = src.encode("utf-8")
        self.assertEqual([f.name for f in features], ["$state", "$state"])
        self.assertEqual(features[0].rawText, "$state<string | null>(null)")
        self.assertEqual(features[1].rawText, "$state<Array<{ id: string }>>([])")
        for feature in features:
            self.assertEqual(raw[feature.byteStart:feature.byteEnd].decode("utf-8"), feature.rawText)


class SvelteScriptSpanTests(unittest.TestCase):
    def _readback(self, src):
        raw = src.encode("utf-8")
        out = sidecar._svelte_script_spans(src)
        for sp in out:
            body = raw[sp["byte_start"]:sp["byte_end"]].decode("utf-8")  # must be valid UTF-8 boundaries
            self.assertNotIn("</script", body.lower())
        return out, raw

    def test_emoji_accents_and_scope_language(self):
        src = ('<script lang="ts">\nconst a = "\U0001F600 caf\u00e9";\n</script>\n<h1>\u6771\u4eac \U0001F680</h1>\n'
               '<script context="module">\nexport const m = 1;\n</script>\n<script>\nlet j = 2;\n</script>')
        out, raw = self._readback(src)
        self.assertEqual([(o["scope"], o["grammar"]) for o in out],
                         [("instance", "typescript"), ("module", "javascript"), ("instance", "javascript")])
        self.assertIn("\U0001F600 caf\u00e9", raw[out[0]["byte_start"]:out[0]["byte_end"]].decode())
        self.assertIn("export const m", raw[out[1]["byte_start"]:out[1]["byte_end"]].decode())
        # byte offsets differ from str offsets here (non-ASCII before the 2nd script)
        self.assertNotEqual(out[1]["byte_start"], src.index("\nexport const m"))

    def test_crlf_empty_and_module_attribute(self):
        src = "<script module>\r\nexport const a = 1;\r\n</script>\r\n<script></script>"
        out, raw = self._readback(src)
        self.assertEqual(out[0]["scope"], "module")
        self.assertTrue(raw[out[0]["byte_start"]:out[0]["byte_end"]].startswith(b"\r\n"))
        self.assertEqual(out[1]["byte_start"], out[1]["byte_end"])

    def test_malformed_component_yields_no_span_for_unclosed_script(self):
        self.assertEqual(sidecar._svelte_script_spans("<script>\nlet a = 1;\n<p>x</p>"), [])
        self.assertEqual(sidecar._svelte_script_spans("<p>{#if a}no script{/if}</p>"), [])

    def test_spans_agree_with_masked_view_bytes(self):
        src = '<p>\u00e9\U0001F600</p>\n<script lang="ts">\nlet q = 1;\n</script>\n'
        masked, _ = sidecar._svelte_script_view(src)
        raw, mraw = src.encode(), masked.encode()
        self.assertEqual(len(raw), len(mraw))
        sp = sidecar._svelte_script_spans(src)[0]
        self.assertEqual(raw[sp["byte_start"]:sp["byte_end"]], mraw[sp["byte_start"]:sp["byte_end"]])


class SvelteScriptViewTests(unittest.TestCase):
    SRC = ('<script lang="ts">\n  import { z } from "zod";\n  export function fe() { return "\u00e9"; }\n</script>\n'
           '<p>{a > b} \u6771\u4eac</p>\n<script module>\n  import w from "wmod";\n</script>\n')

    def test_masked_view_preserves_length_lines_and_bytes(self):
        masked, grammar = sidecar._svelte_script_view(self.SRC)
        self.assertEqual(grammar, "typescript")
        self.assertEqual(len(masked.encode("utf-8")), len(self.SRC.encode("utf-8")))
        self.assertEqual(masked.count("\n"), self.SRC.count("\n"))
        self.assertNotIn("<p>", masked)
        self.assertNotIn("\u6771", masked)
        self.assertIn("export function fe()", masked)
        self.assertIn("import w from", masked)

    def test_no_script_block_yields_none(self):
        self.assertIsNone(sidecar._svelte_script_view("<p>hi</p>"))

    def test_plain_script_uses_javascript(self):
        self.assertEqual(sidecar._svelte_script_view("<script>let a = 1;</script>")[1], "javascript")

    @unittest.skipUnless(sidecar.AST_GREP_AVAILABLE, "ast-grep-py not installed")
    def test_real_extraction_from_svelte_keeps_original_line_numbers(self):
        features = sidecar._code_features_ast_grep(self.SRC, "svelte")
        by_name = {(f.kind, f.name): f.lineNumber for f in features}
        self.assertEqual(by_name.get(("ast_function", "fe")), 3)
        self.assertEqual(by_name.get(("ast_import", "wmod")), 7)
        self.assertEqual(by_name.get(("ast_import", "zod")), 2)


class AstClassExtractionTests(unittest.TestCase):
    @unittest.skipUnless(sidecar.AST_GREP_AVAILABLE, "ast-grep-py not installed")
    def test_class_forms_the_text_pattern_missed_are_extracted(self):
        src = ("export class Kay extends Base { x = 1; }\nclass Zed {}\nabstract class Quux { }\n"
               "export default class Dee { y = 2 }\nclass Zz { x = 1; }\n")
        got = {(f.name, f.lineNumber) for f in sidecar._code_features_ast_grep(src, "typescript") if f.kind == "ast_class"}
        self.assertEqual(got, {("Kay", 1), ("Zed", 2), ("Quux", 3), ("Dee", 4), ("Zz", 5)})

    @unittest.skipUnless(sidecar.AST_GREP_AVAILABLE, "ast-grep-py not installed")
    def test_no_duplicate_class_features(self):
        feats = sidecar._code_features_ast_grep("class Zed {}\n", "typescript")
        self.assertEqual([f.name for f in feats if f.kind == "ast_class"], ["Zed"])


if __name__ == "__main__":
    unittest.main()
