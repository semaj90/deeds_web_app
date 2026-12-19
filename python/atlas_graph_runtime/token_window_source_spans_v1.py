"""Diagnostic token windows over original UTF-8 bytes, without decoding token IDs."""
from __future__ import annotations

from hashlib import sha256
from typing import Any, Callable

from python.atlas_graph_runtime.contextual_tensor_late_chunking_v1 import resolve_token_byte_spans_v1


def token_window_source_spans_v1(
    source: bytes,
    tokenizer: Any,
    *,
    window_tokens: int,
    overlap_tokens: int,
    model_limit: int,
    format_input: Callable[[str], str] = lambda text: text,
) -> list[dict[str, Any]]:
    """Return exact source slices. Count formatted inputs including special tokens."""
    if window_tokens <= 0 or not 0 <= overlap_tokens < window_tokens or model_limit <= 0:
        raise ValueError("INVALID_WINDOW_CONFIGURATION")
    text = source.decode("utf-8", errors="strict")
    if not text:
        return []
    encoding = tokenizer.encode(text, add_special_tokens=False)
    offsets = list(encoding.offsets)
    if not offsets:
        raise ValueError("SOURCE_WITHOUT_TOKEN_OFFSETS")
    if any(not (0 <= a < b <= len(text)) for a, b in offsets):
        raise ValueError("INVALID_TOKEN_OFFSETS")
    if any(offsets[i][0] < offsets[i - 1][0] or offsets[i][1] < offsets[i - 1][1]
           for i in range(1, len(offsets))):
        raise ValueError("NON_MONOTONIC_TOKEN_OFFSETS")
    # A tokenizer may emit several tokens for the same Unicode character.
    boundaries = {0, len(offsets)}
    boundaries.update(i for i in range(1, len(offsets)) if offsets[i - 1][1] <= offsets[i][0])
    byte_offsets = resolve_token_byte_spans_v1(text, [(a, b) for a, b in offsets])
    result = []
    start = 0
    while start < len(offsets):
        end = min(start + window_tokens, len(offsets))
        while end > start and end not in boundaries:
            end -= 1
        while end > start:
            byte_start = 0 if start == 0 else (
                byte_offsets[start - 1][1] if overlap_tokens == 0 else byte_offsets[start][0]
            )
            byte_end = len(source) if end == len(offsets) else byte_offsets[end - 1][1]
            chunk = source[byte_start:byte_end].decode("utf-8", errors="strict")
            prepared = format_input(chunk)
            input_count = len(tokenizer.encode(prepared, add_special_tokens=True).ids)
            if input_count <= model_limit:
                break
            end -= 1
            while end > start and end not in boundaries:
                end -= 1
        if end <= start:
            raise ValueError("FORMATTED_INPUT_EXCEEDS_MODEL_LIMIT")
        result.append({
            "startByte": byte_start, "endByte": byte_end,
            "startToken": start, "endToken": end, "sourceTokenCount": end - start,
            "inputTokenCount": input_count, "contentSha256": sha256(source[byte_start:byte_end]).hexdigest(),
            "inputSha256": sha256(prepared.encode("utf-8")).hexdigest(),
        })
        if end == len(offsets):
            break
        next_start = max(start + 1, end - overlap_tokens)
        while next_start < end and next_start not in boundaries:
            next_start += 1
        start = next_start
    return result
