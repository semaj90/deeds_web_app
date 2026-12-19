from hashlib import sha256

import pytest
from tokenizers import Tokenizer, models, pre_tokenizers

from python.atlas_graph_runtime.token_window_source_spans_v1 import token_window_source_spans_v1


def tokenizer():
    tok = Tokenizer(models.WordLevel({"[UNK]": 0}, unk_token="[UNK]"))
    tok.pre_tokenizer = pre_tokenizers.Whitespace()
    return tok


def test_unicode_crlf_and_overlap_preserve_original_bytes():
    source = "éclair\r\n東京 alpha beta gamma delta".encode()
    spans = token_window_source_spans_v1(source, tokenizer(), window_tokens=3, overlap_tokens=1, model_limit=20)
    assert spans[0]["startByte"] == 0 and spans[-1]["endByte"] == len(source)
    assert all(s["contentSha256"] == sha256(source[s["startByte"]:s["endByte"]]).hexdigest() for s in spans)
    assert all(a["endToken"] - b["startToken"] == 1 for a, b in zip(spans, spans[1:]))
    for s in spans:
        source[s["startByte"]:s["endByte"]].decode("utf-8")


def test_formatted_input_budget_and_invalid_source():
    spans = token_window_source_spans_v1(b"a b c d e", tokenizer(), window_tokens=5, overlap_tokens=0,
                                        model_limit=3, format_input=lambda s: "title " + s)
    assert all(s["inputTokenCount"] <= 3 for s in spans)
    assert [s["sourceTokenCount"] for s in spans] == [2, 2, 1]
    with pytest.raises(UnicodeDecodeError):
        token_window_source_spans_v1(b"\xff", tokenizer(), window_tokens=2, overlap_tokens=0, model_limit=3)
    with pytest.raises(ValueError, match="FORMATTED_INPUT"):
        token_window_source_spans_v1(b"a", tokenizer(), window_tokens=2, overlap_tokens=0, model_limit=1,
                                     format_input=lambda s: "one two " + s)


@pytest.mark.parametrize("size,overlap", [(0, 0), (2, 2), (2, -1)])
def test_invalid_window(size, overlap):
    with pytest.raises(ValueError, match="INVALID_WINDOW"):
        token_window_source_spans_v1(b"a", tokenizer(), window_tokens=size, overlap_tokens=overlap, model_limit=4)
