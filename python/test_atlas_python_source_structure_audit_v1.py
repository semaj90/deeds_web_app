import pytest

from atlas_python_source_structure_audit_v1 import inspect


def test_python_ast_uses_utf8_byte_offsets():
    source = "# café\r\ndef résumé():\r\n    return '雪'\r\n"
    node = next(n for n in inspect(source) if n["kind"] == "FunctionDef")
    fragment = source.encode()[node["startByte"]:node["endByte"]].decode()
    assert fragment == "def résumé():\r\n    return '雪'"
    assert node["name"] == "résumé"


def test_invalid_python_is_not_syntax_evidence():
    with pytest.raises(SyntaxError):
        inspect("def broken(:\n")
