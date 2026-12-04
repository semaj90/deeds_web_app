"""Six-nibble sortable scheduling key and code-identifier tokens (proposal-only helpers).

The key is a queue ordering hint. It is not chunk identity, relevance, or a domain label, and it
must never reorder or advance the EG2 index checkpoint. Standard library only.
"""
from __future__ import annotations

import re
import unicodedata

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


def _char_class(ch: str) -> str:
    cat = unicodedata.category(ch)
    if cat == "Lu":
        return "U"
    if cat in ("Ll", "Lt", "Lm", "Lo"):
        return "L"
    if cat == "Nd":
        return "D"
    return "S"


def code_identifier_tokens_unicode_v1(identifier: str) -> list[str]:
    """SK-12: Unicode-aware identifier splitter with no stop-word removal."""
    tokens: list[str] = []
    classes = [_char_class(ch) for ch in identifier]
    n = len(identifier)
    i = 0
    while i < n:
        if classes[i] == "S":
            i += 1
            continue
        j = i
        while j < n and classes[j] != "S":
            j += 1
        piece = identifier[i:j]
        p_cls = classes[i:j]
        i = j

        # Split whole piece on lower/digit -> Upper transitions, Upper+Upper -> Lower transitions,
        # and handle numeronyms (i18n, a11y, k8s), plural acronyms (IDs, DBs), and 3D/768d suffixes.
        m = len(piece)
        k = 0
        while k < m:
            # Numeronym at current position: single lower + 1-2 ASCII digits + single lower
            if (
                k + 3 <= m
                and p_cls[k] == "L"
                and p_cls[k + 1] == "D"
            ):
                d_end = k + 1
                while d_end < m and p_cls[d_end] == "D":
                    d_end += 1
                if (
                    1 <= (d_end - (k + 1)) <= 2
                    and d_end < m
                    and p_cls[d_end] == "L"
                    and (d_end + 1 == m or p_cls[d_end + 1] == "U")
                ):
                    tokens.append(piece[k : d_end + 1].lower())
                    k = d_end + 1
                    continue

            # Dimension suffix: digits followed by d/D not followed by lowercase
            if p_cls[k] == "D":
                d_end = k
                while d_end < m and p_cls[d_end] == "D":
                    d_end += 1
                if d_end < m and piece[d_end] in ("d", "D") and (d_end + 1 == m or p_cls[d_end + 1] != "L"):
                    tokens.append(piece[k : d_end + 1].lower())
                    k = d_end + 1
                    continue
                tokens.append(piece[k:d_end].lower())
                k = d_end
                continue

            # Plural acronym: 2+ ASCII uppercase + 's' not followed by lowercase
            if p_cls[k] == "U":
                u_end = k
                while u_end < m and p_cls[u_end] == "U":
                    u_end += 1
                if (u_end - k) >= 2 and u_end < m and piece[u_end] == "s" and (u_end + 1 == m or p_cls[u_end + 1] != "L"):
                    tokens.append(piece[k : u_end + 1].lower())
                    k = u_end + 1
                    continue
                # Acronym followed by TitleCase word: keep last Upper for the TitleCase word
                if (u_end - k) >= 2 and u_end < m and p_cls[u_end] == "L":
                    tokens.append(piece[k : u_end - 1].lower())
                    k = u_end - 1
                    continue
                # Single Upper or Upper run + optional lowercase + optional trailing digits
                end = u_end
                if end < m and p_cls[end] == "L":
                    while end < m and p_cls[end] == "L":
                        end += 1
                    # Keep trailing digits with word unless they start a 3D/768d dimension token
                    d_start = end
                    while end < m and p_cls[end] == "D":
                        end += 1
                    if end > d_start and end < m and piece[end] in ("d", "D") and (end + 1 == m or p_cls[end + 1] != "L"):
                        end = d_start
                elif end == u_end:
                    # Upper run + trailing digits (e.g. V2)
                    while end < m and p_cls[end] == "D":
                        end += 1
                tokens.append(piece[k:end].lower())
                k = end
                continue

            # Lowercase run + optional trailing digits (unless starting 3D/768d)
            end = k
            while end < m and p_cls[end] == "L":
                end += 1
            d_start = end
            while end < m and p_cls[end] == "D":
                end += 1
            if end > d_start and end < m and piece[end] in ("d", "D") and (end + 1 == m or p_cls[end + 1] != "L"):
                end = d_start
            tokens.append(piece[k:end].lower())
            k = end

    return tokens
