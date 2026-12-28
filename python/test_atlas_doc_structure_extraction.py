"""Tests for extract_structured_text (parent-atlas-versioned-doc-intelligence, DOC-04).

Real HTML fixtures (no network) exercising heading/code-block/table/inline-code
preservation -- the gap the pre-DOC-04 fetch_beautifulsoup() had, where
main.get_text("\n", strip=True) flattened everything into unstructured prose,
losing exactly the structure DOC-05's chunk-level codeBlocks/apiSignatures need.
"""

from __future__ import annotations

import unittest

from atlas_external_docs import _heading_sections, chunk_document, extract_code_blocks_and_signatures, extract_structured_text


class StructuredTextExtractionTests(unittest.TestCase):
    def test_headings_become_hash_prefixed_lines_matching_chunker_regex(self) -> None:
        html = b"<html><body><main><h1>Top</h1><p>intro</p><h2>Sub</h2><p>detail</p></main></body></html>"
        _title, text, _urls = extract_structured_text(html, base_url="https://example.test/docs/")
        self.assertIn("# Top", text.splitlines())
        self.assertIn("## Sub", text.splitlines())
        # The whole point of DOC-04: _heading_sections() (the existing chunker) must
        # now actually split on real HTML headings, not just literal markdown input.
        sections = _heading_sections(text)
        self.assertEqual(len(sections), 2)
        self.assertEqual(sections[0][0], ("Top",))
        self.assertEqual(sections[1][0], ("Top", "Sub"))

    def test_code_block_language_detected_and_indentation_preserved(self) -> None:
        html = (
            b'<html><body><main><h1>T</h1>'
            b'<pre><code class="language-python">def f(x):\n'
            b"    if x:\n"
            b"        return 1\n"
            b"    return 0\n"
            b"</code></pre></main></body></html>"
        )
        _title, text, _urls = extract_structured_text(html, base_url="https://example.test/")
        self.assertIn("```python", text)
        self.assertIn("    if x:", text)
        self.assertIn("        return 1", text)

    def test_bare_language_attribute_and_copy_button_are_handled(self) -> None:
        # trpc.io: <pre language=bash title=shell>code<button class=copy-button>Copy</button></pre>
        html = (
            b'<html><body><main><h1>T</h1>'
            b'<pre language=bash title=shell class=InstallationSnippet__CodeBlock>npm install @trpc/server'
            b'<button type=button aria-label="Copy code to clipboard" class=copy-button>Copy</button></pre>'
            b'<pre language=ts><code>const a = 1;<button class=copy-button>Copy</button></code></pre>'
            b'</main></body></html>'
        )
        _title, text, _urls = extract_structured_text(html, base_url="https://example.test/")
        self.assertIn("```bash\nnpm install @trpc/server\n```", text)
        self.assertIn("```ts\nconst a = 1;\n```", text)
        self.assertNotIn("Copy", text)

    def test_docusaurus_language_label_copy_control_and_pagination_are_removed(self) -> None:
        html = (
            b'<html><body><main><article><div class="theme-doc-markdown">'
            b'<h1>Client</h1><pre class="shiki"><div class="language-id">ts</div>'
            b'<div class="code-container"><code><div class="line">const answer = 42;</div>'
            b'</code></div></pre><button class="copy-button">Copy</button>'
            b'</div><nav class="pagination-nav"><a>Previous</a><a>Next</a></nav>'
            b'</article><aside class="theme-doc-toc-desktop">On this page</aside></main></body></html>'
        )
        _title, text, _urls = extract_structured_text(html, base_url="https://trpc.io/docs/client")
        self.assertIn("```ts\nconst answer = 42;\n```", text)
        self.assertNotIn("Copy", text)
        self.assertNotIn("Previous", text)
        self.assertNotIn("On this page", text)

    def test_table_rows_serialized_pipe_delimited(self) -> None:
        html = (
            b"<html><body><main>"
            b"<table><tr><th>Arch</th><th>Supported</th></tr>"
            b"<tr><td>sm_86</td><td>yes</td></tr></table>"
            b"</main></body></html>"
        )
        _title, text, _urls = extract_structured_text(html, base_url="https://example.test/")
        self.assertIn("Arch | Supported", text)
        self.assertIn("sm_86 | yes", text)

    def test_inline_code_keeps_backticks_outside_fenced_blocks(self) -> None:
        html = b"<html><body><main><p>Call <code>foo(bar)</code> now.</p></main></body></html>"
        _title, text, _urls = extract_structured_text(html, base_url="https://example.test/")
        self.assertIn("`foo(bar)`", text)

    def test_no_double_counting_of_code_inside_pre(self) -> None:
        """Regression guard: inline <code> handling runs after <pre> extraction,
        so a <code> tag nested inside <pre> must not also get separately
        backtick-wrapped once its <pre> ancestor has already been replaced."""
        html = b"<html><body><main><pre><code>raw_block()</code></pre></main></body></html>"
        _title, text, _urls = extract_structured_text(html, base_url="https://example.test/")
        self.assertEqual(text.count("raw_block()"), 1)
        self.assertIn("```", text)
        self.assertNotIn("`raw_block()`", text)  # not backtick-wrapped a second time

    def test_relative_and_fragment_links_resolved_and_deduped(self) -> None:
        html = (
            b'<html><body><main>'
            b'<a href="/next">n</a><a href="/next#anchor">n2</a>'
            b'<a href="mailto:x@example.com">mail</a>'
            b"</main></body></html>"
        )
        _title, text, urls = extract_structured_text(html, base_url="https://docs.example.test/guide/")
        self.assertEqual(urls, ("https://docs.example.test/next",))

    def test_title_falls_back_to_hostname_when_missing(self) -> None:
        html = b"<html><body><main><p>no title</p></main></body></html>"
        title, _text, _urls = extract_structured_text(html, base_url="https://docs.example.test/x")
        self.assertEqual(title, "docs.example.test")

    def test_empty_page_produces_empty_text_not_a_crash(self) -> None:
        html = b"<html><body><main></main></body></html>"
        _title, text, _urls = extract_structured_text(html, base_url="https://example.test/")
        self.assertEqual(text, "")


def _page(body: str) -> bytes:
    return f"<html><body><main><h1>T</h1>{body}</main></body></html>".encode("utf-8")


def _fenced_code(text: str) -> str:
    blocks, _signatures = extract_code_blocks_and_signatures(text)
    assert len(blocks) == 1, blocks
    return blocks[0]["code"]


class CodeTokenFidelityTests(unittest.TestCase):
    """Regression guard: styling spans inside one logical source line must not introduce artificial newlines
    (the pre-fix extractor used get_text("\\n"), splitting `hnsw.iterative_scan` into three lines)."""

    def test_github_token_spans_stay_one_identifier(self) -> None:
        html = _page('<pre><code><span>hnsw</span><span>.</span><span>iterative_scan</span></code></pre>')
        _t, text, _u = extract_structured_text(html, base_url="https://example.test/")
        self.assertEqual(_fenced_code(text), "hnsw.iterative_scan")

    def test_assignment_statement_stays_one_logical_line(self) -> None:
        html = _page(
            '<div class="highlight highlight-source-sql"><pre>'
            '<span class="pl-k">SET</span> <span class="pl-k">LOCAL</span> <span>hnsw</span>.<span>iterative_scan</span> '
            '<span class="pl-k">=</span> relaxed_order;</pre></div>'
        )
        _t, text, _u = extract_structured_text(html, base_url="https://example.test/")
        self.assertEqual(_fenced_code(text), "SET LOCAL hnsw.iterative_scan = relaxed_order;")

    def test_github_highlight_source_language_is_the_language_not_the_word_source(self) -> None:
        html = _page('<div class="highlight highlight-source-sql"><pre><span>SELECT 1;</span></pre></div>')
        _t, text, _u = extract_structured_text(html, base_url="https://example.test/")
        self.assertIn("```sql\n", text)
        self.assertNotIn("```source", text)

    def test_python_indentation_is_preserved_byte_for_byte_across_spans(self) -> None:
        source = "def f(x):\n    if x:\n        return <1>\n    return 0"
        html = _page(
            '<pre><code class="language-python"><span>def</span> <span>f</span>(x):\n'
            '    <span>if</span> x:\n        <span>return</span> &lt;1&gt;\n    <span>return</span> 0</code></pre>'
        )
        _t, text, _u = extract_structured_text(html, base_url="https://example.test/")
        self.assertEqual(_fenced_code(text), source)
        self.assertIn("```python", text)

    def test_real_source_newlines_remain_separate_lines(self) -> None:
        html = _page("<pre><code><span>first_line()</span>\n<span>second_line()</span></code></pre>")
        _t, text, _u = extract_structured_text(html, base_url="https://example.test/")
        self.assertEqual(_fenced_code(text).split("\n"), ["first_line()", "second_line()"])

    def test_br_and_per_line_elements_without_newline_text_become_lines(self) -> None:
        html = _page(
            '<pre><code><span class="line"><span>a</span><span>.</span><span>b</span></span>'
            '<span class="line"><span>c()</span></span></code></pre>'
            '<pre><code>x<br>y</code></pre>'
        )
        _t, text, _u = extract_structured_text(html, base_url="https://example.test/")
        blocks, _s = extract_code_blocks_and_signatures(text)
        self.assertEqual([b["code"] for b in blocks], ["a.b\nc()", "x\ny"])

    def test_shiki_style_lines_with_newline_text_do_not_gain_blank_lines(self) -> None:
        html = _page('<pre><code><span class="line"><span>a</span></span>\n<span class="line"><span>b</span></span></code></pre>')
        _t, text, _u = extract_structured_text(html, base_url="https://example.test/")
        self.assertEqual(_fenced_code(text), "a\nb")

    def test_inline_code_retains_the_exact_identifier(self) -> None:
        html = _page("<p>Set <code>hnsw.scan_mem_multiplier</code> to raise the memory budget.</p>")
        _t, text, _u = extract_structured_text(html, base_url="https://example.test/")
        self.assertIn("`hnsw.scan_mem_multiplier`", text)

    def test_inline_code_with_nested_spans_is_not_split(self) -> None:
        html = _page("<p>Use <code><span>vector</span><span>_cosine_ops</span></code> here.</p>")
        _t, text, _u = extract_structured_text(html, base_url="https://example.test/")
        self.assertIn("`vector_cosine_ops`", text)

    def test_exact_api_identifiers_survive_into_chunks_and_signature_extraction(self) -> None:
        html = _page(
            "<pre><code><span>SET</span> <span>hnsw</span>.<span>iterative_scan</span> = <span>strict_order</span>;</code></pre>"
            "<p>Also <code>hnsw.scan_mem_multiplier</code>; index with "
            "<code>halfvec_cosine_ops</code> or <code>vector_cosine_ops</code>.</p>"
        )
        _t, text, _u = extract_structured_text(html, base_url="https://example.test/")
        chunks = chunk_document(source_id="s", source_revision="r", source_url="https://example.test/", title="T", text=text)
        joined = "\n".join(chunk.text for chunk in chunks)
        for identifier in ("hnsw.iterative_scan", "hnsw.scan_mem_multiplier", "halfvec_cosine_ops", "vector_cosine_ops"):
            self.assertIn(identifier, joined)
        block_code = [block["code"] for chunk in chunks for block in chunk.code_blocks]
        self.assertIn("SET hnsw.iterative_scan = strict_order;", block_code)


class UnclosedOptionalEndTagTests(unittest.TestCase):
    """Minified specs omit </li>, </tr> and </td>; a parser that nests them repeats every later cell."""

    def test_omitted_end_tags_do_not_repeat_text(self) -> None:
        html = (
            "<html><body><main><ul><li>alpha<li>beta</ul>"
            "<table><tr><td>one<td>two<tr><td>three<td>four</table></main></body></html>"
        )
        _t, text, _u = extract_structured_text(html, base_url="https://example.test/")
        for word in ("alpha", "beta", "one", "two", "three", "four"):
            self.assertEqual(text.count(word), 1, f"{word!r} repeated in {text!r}")
        self.assertIn("one | two", text)


class ChunkTextIndentationFidelityTests(unittest.TestCase):
    """EXTERNAL_DOC_CHUNK_TEXT_INDENTATION_FIDELITY: the stored page text is the text chunk spans and content hash address."""

    CODE = "def f(x):\n    if x:\n        return 1\n\treturn 0"

    def _page_text(self) -> str:
        html = _page("<p>Intro   text  here.</p><pre><code class=\"language-python\">" + self.CODE + "</code></pre><p>After   it.</p>")
        return extract_structured_text(html, base_url="https://example.test/")[1]

    def test_normalize_ws_is_idempotent_on_extracted_text(self) -> None:
        from atlas_external_docs import _normalize_ws
        text = self._page_text()
        self.assertEqual(_normalize_ws(text), text)

    def test_normalize_ws_still_collapses_prose_and_preserves_fenced_indent(self) -> None:
        from atlas_external_docs import _normalize_ws
        out = _normalize_ws("a   b\t\tc\n```py\n    x  =  1\n\ty\n```\nd    e")
        self.assertEqual(out, "a b c\n```py\n    x  =  1\n\ty\n```\nd e")

    def test_unterminated_fence_protects_remainder(self) -> None:
        from atlas_external_docs import _normalize_ws
        self.assertEqual(_normalize_ws("p  q\n```\n  keep   this"), "p q\n```\n  keep   this")

    def test_chunks_keep_code_indentation_and_spans_slice_exact_bytes(self) -> None:
        from atlas_external_docs import _normalize_ws
        text = self._page_text()
        chunks = chunk_document(source_id="s", source_revision="r", source_url="https://example.test/", title="T", text=text)
        self.assertIn("    if x:\n        return 1", "\n".join(chunk.text for chunk in chunks))
        raw = _normalize_ws(text).encode("utf-8")
        for chunk in chunks:
            self.assertEqual(raw[chunk.start_byte:chunk.end_byte].decode("utf-8"), chunk.text)

    def test_page_content_hash_of_stored_text_equals_chunk_document_checksum(self) -> None:
        from atlas_external_docs import _sha
        text = self._page_text()
        chunks = chunk_document(source_id="s", source_revision="r", source_url="https://example.test/", title="T", text=text)
        self.assertEqual(chunks[0].document_checksum, _sha(text))
