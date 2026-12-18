import pytest

from atlas_sql_source_structure_audit_v1 import inspect


def test_sql_cst_byte_ranges():
    pytest.importorskip("tree_sitter_language_pack")
    source = "-- café\nSELECT name FROM items;"
    nodes = inspect(source)
    assert any(n["kind"] == "select" and
               source.encode()[n["startByte"]:n["endByte"]].decode().startswith("SELECT")
               for n in nodes)
