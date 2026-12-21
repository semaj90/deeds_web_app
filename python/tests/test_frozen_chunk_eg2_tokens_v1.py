import importlib.util
from pathlib import Path

import pytest
from tokenizers import Tokenizer, models, pre_tokenizers

spec = importlib.util.spec_from_file_location(
    "frozen_chunk_tokens", Path(__file__).resolve().parents[2] / "scripts/atlas/measure-frozen-chunk-eg2-tokens-v1.py"
)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


def test_windows_preserve_utf8_and_overlap():
    tok = Tokenizer(models.WordLevel({"[UNK]": 0, "café": 1, "one": 2, "two": 3, "three": 4}, unk_token="[UNK]"))
    tok.pre_tokenizer = pre_tokenizers.Whitespace()
    text = " café one two three "
    windows = module.model_windows(text, tok, 2, 1)
    raw = text.encode()
    assert len(windows) == 3
    assert windows[0][0] == 0 and windows[-1][1] == len(raw)
    assert all(raw[a:b].decode() for a, b, _, _ in windows)
    assert windows[1][2] == windows[0][3] - 1
    with pytest.raises(ValueError, match="INVALID_WINDOW"):
        module.model_windows(text, tok, 2, 2)


def test_window_audit_rejects_hidden_tokenizer_limits_and_preserves_whitespace():
    tok = Tokenizer(models.WordLevel({"[UNK]": 0}, unk_token="[UNK]"))
    tok.pre_tokenizer = pre_tokenizers.Whitespace()
    assert module.model_windows(" \r\n ", tok, 8, 0) == [(0, 4, 0, 0)]
    tok.enable_truncation(max_length=2)
    with pytest.raises(ValueError, match="UNBOUNDED_OR_TRUNCATED_TOKENIZER_REQUIRED"):
        module.model_windows("one two three", tok, 8, 0)
    tok.no_truncation()
    tok.enable_padding(length=8)
    with pytest.raises(ValueError, match="UNBOUNDED_OR_TRUNCATED_TOKENIZER_REQUIRED"):
        module.model_windows("one", tok, 8, 0)


def test_exported_windows_are_independently_remeasured():
    tok = Tokenizer(models.WordLevel({"[UNK]": 0}, unk_token="[UNK]"))
    tok.pre_tokenizer = pre_tokenizers.Whitespace()
    parent = {"candidateId": "p", "candidateOrdinal": 0, "contentUtf8": "café 猫\n" * 50,
              "sourceRef": "src/example.ts", "sourceRevision": "s", "workspaceRevision": "w"}
    windows = {"schema": "atlas.frozen-eg2-token-windows.v1", "releaseManifestSha256": "r",
               "tokenizerSha256": "t", "variants": module.model_window_variants([parent], tok)}
    assert module.verify_model_windows(windows, [parent], tok, "r", "t")["variantsVerified"] == 12
    chunk = windows["variants"][0]["chunks"][0]
    chunk["inputTokens"] += 1
    with pytest.raises(ValueError, match="WINDOW_REMEASUREMENT_MISMATCH"):
        module.verify_model_windows(windows, [parent], tok, "r", "t")
    chunk["inputTokens"] -= 1
    with pytest.raises(ValueError, match="WINDOW_AUTHORITY_MISMATCH"):
        module.verify_model_windows(windows, [parent], tok, "r", "other")


def test_measure_rejects_changed_source():
    tok = Tokenizer(models.WordLevel({"[UNK]": 0}, unk_token="[UNK]"))
    parent = {"candidateId": "p", "contentUtf8": "abc", "sourceRef": "p.ts",
              "sourceRevision": "s", "workspaceRevision": "w"}
    chunk = {**parent, "candidateId": "c", "parentCandidateId": "p",
             "byteStart": 0, "byteEnd": 3, "contentSha256": "bad"}
    with pytest.raises(ValueError, match="CHUNK_DIGEST_MISMATCH"):
        module.measure({"chunkingAblations": {"variants": [{"variant": "v", "chunkIdentityMap": [chunk]}]}},
                       [parent], tok, 512)


def test_recipe_budget_and_complete_source_coverage():
    tokenizer_path = Path(__file__).resolve().parents[2] / "models/embeddinggemma2/onnx-q8/tokenizer.json"
    if not tokenizer_path.exists():
        pytest.skip("Pinned local EG2 tokenizer unavailable")
    tok = Tokenizer.from_file(str(tokenizer_path))
    tok.no_truncation()
    tok.no_padding()
    text = ("café 😀 你好\r\nparseSourceRevision(value); " * 30).strip()
    parent = {"candidateId": "p", "candidateOrdinal": 0, "contentUtf8": text,
              "sourceRef": "src/example.ts", "sourceRevision": "s", "workspaceRevision": "w"}
    variants = module.model_window_variants([parent], tok)
    raw = text.encode()
    for variant in variants:
        width = int(variant["variant"].split("-")[3])
        chunks = variant["chunks"]
        assert chunks[0]["byteStart"] == 0 and chunks[-1]["byteEnd"] == len(raw)
        assert all(a["byteEnd"] >= b["byteStart"] for a, b in zip(chunks, chunks[1:]))
        for chunk in chunks:
            body = raw[chunk["byteStart"]:chunk["byteEnd"]].decode()
            rendered = f"title: src/example.ts | text: {body.strip()}"
            assert chunk["inputTokens"] == len(tok.encode(rendered).ids) <= width
            assert chunk["inputSha256"] == module.digest(rendered.encode())
