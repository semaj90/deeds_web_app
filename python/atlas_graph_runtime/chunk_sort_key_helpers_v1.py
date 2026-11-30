"""Six-nibble sortable scheduling key and code-identifier tokens (proposal-only helpers).

The key is a queue ordering hint. It is not chunk identity, relevance, or a domain label, and it
must never reorder or advance the EG2 index checkpoint. Standard library only.
"""
from __future__ import annotations

import re

SORT_KEY_LAYOUT_REVISION_V1 = "atlas.chunk-sort-key.v1-proposed"
# Highest nibble first, so ordinary ascending integer order sorts by priority, then domain, ...
SORT_KEY_FIELDS_V1 = ("priority", "domain", "language", "kind", "length", "obo_count")
# Code 0 means unresolved in every dictionary. Priority 0 means unset and is never runnable.
# Language codes are PROPOSED; changing any mapping requires a new layout revision.
LANGUAGE_CODES_V1 = {
    "typescript": 1, "javascript": 2, "svelte": 3, "python": 4, "go": 5, "rust": 6, "cpp": 7,
    "sql": 8, "markdown": 9, "json": 10, "yaml": 11, "powershell": 12, "shell": 13, "other": 15,
}
LANGUAGE_ALIASES_V1 = {
    "ts": "typescript", "tsx": "typescript", "mts": "typescript", "cts": "typescript",
    "js": "javascript", "jsx": "javascript", "mjs": "javascript", "cjs": "javascript",
    "py": "python", "rs": "rust", "c++": "cpp", "cc": "cpp", "h": "cpp", "hpp": "cpp",
    "md": "markdown", "yml": "yaml", "ps1": "powershell", "sh": "shell", "bash": "shell",
}
LENGTH_BUCKET_UPPER_BOUNDS_V1 = (64, 128, 192, 256, 320, 384, 448, 512, 1024, 8192)

_IDENTIFIER_PART = re.compile(
    r"[A-Z]{2,}s(?![a-z])"                      # plural acronym: IDs, DBs
    r"|\d+[Dd](?![a-z])"                        # dimension suffix: 3D, 768d
    r"|[A-Z]+(?=[A-Z][a-z]|[^A-Za-z0-9]|$)"
    r"|[A-Z]?[a-z]+(?:\d+(?![a-z\d]|D(?![a-z])))?"  # digits stay with a word unless they start 3D
    r"|[A-Z]+\d*"
    r"|\d+"
)
_NUMERONYM = re.compile(r"[a-z]\d{1,2}[a-z]")   # i18n, a11y, k8s stay whole


def pack_sort_key_v1(**fields: int) -> int:
    if set(fields) != set(SORT_KEY_FIELDS_V1):
        raise ValueError("SORT_KEY_FIELDS_MISMATCH")
    key = 0
    for name in SORT_KEY_FIELDS_V1:
        value = fields[name]
        if type(value) is not int or not 0 <= value <= 15:
            raise ValueError(f"SORT_KEY_FIELD_OUT_OF_RANGE:{name}")
        key = (key << 4) | value
    return key


def unpack_sort_key_v1(key: int) -> dict[str, int]:
    if type(key) is not int or not 0 <= key <= 0xFFFFFF:
        raise ValueError("SORT_KEY_OUT_OF_RANGE")
    return {name: (key >> (4 * (5 - index))) & 0xF for index, name in enumerate(SORT_KEY_FIELDS_V1)}


def pack_sortable_record_u64_v1(sort_key: int, source_ordinal: int) -> int:
    """Pack a 24-bit feature key and 32-bit frozen-source ordinal into an unsigned sortable word.

    The key occupies the high 32 bits and the ordinal the low 32 bits, so numeric order is
    `(sort_key, source_ordinal)`. This is an ordering projection only; it does not grant identity,
    source authority, priority, or queue admission.
    """
    if type(sort_key) is not int or not 0 <= sort_key <= 0xFFFFFF:
        raise ValueError("SORT_KEY_OUT_OF_RANGE")
    if type(source_ordinal) is not int or not 0 <= source_ordinal <= 0xFFFFFFFF:
        raise ValueError("SOURCE_ORDINAL_OUT_OF_RANGE")
    return (sort_key << 32) | source_ordinal


def unpack_sortable_record_u64_v1(record: int) -> tuple[int, int]:
    if type(record) is not int or not 0 <= record <= 0xFFFFFFFFFFFFFFFF:
        raise ValueError("SORTABLE_RECORD_OUT_OF_RANGE")
    return (record >> 32, record & 0xFFFFFFFF)


def encode_sortable_records_u64be_v1(records: list[tuple[int, int]]) -> bytes:
    """Emit lexicographically sortable big-endian records, rejecting duplicate ordinals."""
    packed = [pack_sortable_record_u64_v1(key, ordinal) for key, ordinal in records]
    ordinals = [ordinal for _, ordinal in records]
    if len(ordinals) != len(set(ordinals)):
        raise ValueError("SORTABLE_RECORD_DUPLICATE_SOURCE_ORDINAL")
    packed.sort()
    return b"".join(record.to_bytes(8, "big", signed=False) for record in packed)


def is_runnable_key_v1(key: int) -> bool:
    return unpack_sort_key_v1(key)["priority"] != 0


def language_code_v1(language: str | None) -> int:
    value = (language or "").strip().lower()
    if not value:
        return 0
    value = LANGUAGE_ALIASES_V1.get(value, value)
    return LANGUAGE_CODES_V1.get(value, LANGUAGE_CODES_V1["other"])


def length_bucket_v1(token_count: int | None) -> int:
    if token_count is None or token_count <= 0:
        return 0
    for code, upper in enumerate(LENGTH_BUCKET_UPPER_BOUNDS_V1, start=1):
        if token_count <= upper:
            return code
    raise ValueError("TOKEN_COUNT_ABOVE_MODEL_PROFILE")


def code_identifier_tokens_v1(identifier: str) -> list[str]:
    """Lower-case word parts of a camelCase / PascalCase / snake_case / dotted identifier.

    Derived search features only: the original identifier and source text stay unchanged.
    """
    tokens: list[str] = []
    for piece in re.split(r"[^A-Za-z0-9]+", identifier):
        parts = [piece] if _NUMERONYM.fullmatch(piece) else _IDENTIFIER_PART.findall(piece)
        tokens.extend(part.lower() for part in parts)
    return tokens
