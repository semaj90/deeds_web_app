from hashlib import sha256
import pytest
from atlas_compute.external_doc_structural_symbols_v1 import extract_doc_symbol_proposals


def test_parser_spans_are_utf8_and_not_prose():
    text = "猫 mentions fake()\n\n```python\ndef example():\n    pass\n```"
    result = extract_doc_symbol_proposals(text, sha256(text.encode()).hexdigest())
    assert [s["name"] for s in result["symbols"]] == ["example"]
    symbol = result["symbols"][0]
    assert text.encode()[symbol["startByte"]:symbol["endByte"]] == b"example"
    assert symbol["status"] == "PROPOSED"


def test_digest_mismatch_refuses():
    with pytest.raises(ValueError, match="DOC_CONTENT_DIGEST_MISMATCH"):
        extract_doc_symbol_proposals("text", "wrong")


def test_unknown_language_is_not_guessed():
    text = "```unknown\nfoo()\n```"
    result = extract_doc_symbol_proposals(text, sha256(text.encode()).hexdigest())
    assert result == {"symbols": [], "skipped": ["LANGUAGE_UNSUPPORTED"]}


def test_sql_table_name_is_a_parser_observation():
    text = "```sql\nCREATE TABLE accounts (id integer);\n```"
    result = extract_doc_symbol_proposals(text, sha256(text.encode()).hexdigest())
    assert [(s["name"], s["kind"]) for s in result["symbols"]] == [("accounts", "create_table")]


def test_repeated_fences_keep_distinct_spans():
    block = "```python\ndef f(): pass\n```"
    text = block + "\n" + block
    result = extract_doc_symbol_proposals(text, sha256(text.encode()).hexdigest())
    assert len(result["symbols"]) == 2
    assert result["symbols"][0]["startByte"] < result["symbols"][1]["startByte"]
