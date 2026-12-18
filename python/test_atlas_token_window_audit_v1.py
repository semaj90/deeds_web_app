import hashlib
from types import SimpleNamespace

import pytest
from atlas_token_window_audit_v1 import token_window_proposals_v1


class CharacterTokenizer:
    def encode(self, text, add_special_tokens=False):
        return SimpleNamespace(ids=list(range(len(text))),
                               offsets=[(i, i + 1) for i in range(len(text))])


def test_windows_preserve_utf8_bytes_and_prompt_budget():
    source = "aé猫bc".encode()
    windows = token_window_proposals_v1(source, CharacterTokenizer(), window=3, overlap=1,
                                        prompt="xx", token_limit=4)
    assert [(w["startByte"], w["endByte"]) for w in windows] == [(0, 6), (3, 8)]
    assert all(not w["fitsModelLimit"] for w in windows)
    assert all(w["contentSha256"] == hashlib.sha256(source[w["startByte"]:w["endByte"]]).hexdigest()
               for w in windows)


def test_invalid_source_and_overlap_refused():
    with pytest.raises(UnicodeDecodeError):
        token_window_proposals_v1(b"\xff", CharacterTokenizer(), window=3, overlap=0, prompt="")
    with pytest.raises(ValueError, match="TOKEN_WINDOW_CONFIG_INVALID"):
        token_window_proposals_v1(b"abc", CharacterTokenizer(), window=3, overlap=3, prompt="")
