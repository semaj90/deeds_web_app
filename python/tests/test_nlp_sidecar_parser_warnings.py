import python.miniforge_nlp_sidecar as sidecar

SVELTE = '<script lang="ts">\n  function inc() { return 1; }\n</script>\n<button>{inc()}</button>\n'


def _warnings(language="svelte", text=SVELTE):
    request = sidecar.AnalyzeRequest(text=text, source_type="codebase", language=language)
    return sidecar._analyze(request).metadata.get("warnings", [])


def test_missing_pinned_svelte_grammar_is_reported_but_is_not_a_parse_failure(monkeypatch):
    monkeypatch.setattr(sidecar, "_SVELTE_GRAMMAR_LANGUAGE", None)
    notes = sidecar._parser_degradations("Svelte")
    assert notes and notes[0].startswith("degraded_grammar:")
    assert sidecar._fatal_structural_diagnostics(notes) == []
    assert any(w.startswith("degraded_grammar:") for w in _warnings())
    assert sidecar._parser_degradations("typescript") == []


def test_regex_chunks_are_reported(monkeypatch):
    monkeypatch.setattr(sidecar, "_code_chunks_tree_sitter", lambda text, language: [])
    assert any(w.startswith("regex_fallback:") for w in _warnings("typescript", "function f() {\n  return 1;\n}\n"))


def test_tree_sitter_chunks_carry_no_regex_warning(monkeypatch):
    chunk = sidecar.Chunk(kind="function_declaration", text="function f() {}", start=0, end=15, language="typescript")
    monkeypatch.setattr(sidecar, "_code_chunks_tree_sitter", lambda text, language: [chunk])
    assert _warnings("typescript", "function f() {}") == []
