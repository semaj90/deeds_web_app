import importlib.util
from pathlib import Path


SCRIPT = Path(__file__).resolve().parents[2] / "scripts/atlas/upsert-wave48-pg18-pdf-to-postgres-v1.py"
SPEC = importlib.util.spec_from_file_location("wave48_pdf_upsert", SCRIPT)
MODULE = importlib.util.module_from_spec(SPEC)
assert SPEC.loader is not None
SPEC.loader.exec_module(MODULE)


def test_byte_offsets_are_converted_to_utf8_character_offsets():
    text = "Aé東京Z"
    assert MODULE.byte_offset_to_char_index(text, len("Aé".encode("utf-8"))) == 2
    assert MODULE.byte_offset_to_char_index(text, len("Aé東".encode("utf-8"))) == 3


def test_byte_offset_inside_multibyte_codepoint_is_rejected():
    text = "AéZ"
    try:
        MODULE.byte_offset_to_char_index(text, 2)
    except ValueError as error:
        assert str(error) == "BYTE_OFFSET_NOT_UTF8_BOUNDARY"
    else:
        raise AssertionError("expected invalid UTF-8 byte boundary refusal")
