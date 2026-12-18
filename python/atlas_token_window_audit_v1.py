"""Read-only token-window proposals over exact source bytes."""
import hashlib
from typing import Any

from atlas_graph_runtime.contextual_tensor_late_chunking_v1 import resolve_token_byte_spans_v1


def token_window_proposals_v1(source: bytes, tokenizer: Any, *, window: int,
                              overlap: int, prompt: str, token_limit: int = 512) -> list[dict]:
    if window < 1 or not 0 <= overlap < window or token_limit < 1:
        raise ValueError("TOKEN_WINDOW_CONFIG_INVALID")
    text = source.decode("utf-8", errors="strict")
    encoded = tokenizer.encode(text, add_special_tokens=False)
    offsets = encoded.offsets
    if len(offsets) != len(encoded.ids) or any(not 0 <= a <= b <= len(text) for a, b in offsets):
        raise ValueError("TOKEN_WINDOW_OFFSETS_INVALID")
    spans = resolve_token_byte_spans_v1(text, offsets)
    if any(spans[i][0] > spans[i + 1][0] for i in range(len(spans) - 1)):
        raise ValueError("TOKEN_WINDOW_OFFSETS_UNORDERED")
    result = []
    for start in range(0, len(spans), window - overlap):
        end = min(start + window, len(spans))
        active = [(a, b) for a, b in spans[start:end] if b > a]
        if not active:
            continue
        a, b = active[0][0], max(v[1] for v in active)
        excerpt = source[a:b].decode("utf-8", errors="strict")
        formatted_tokens = len(tokenizer.encode(prompt + excerpt, add_special_tokens=True).ids)
        result.append({"startByte": a, "endByte": b, "tokenStart": start, "tokenEnd": end,
                       "formattedTokenCount": formatted_tokens,
                       "fitsModelLimit": formatted_tokens <= token_limit,
                       "contentSha256": hashlib.sha256(source[a:b]).hexdigest(),
                       "authority": "PROPOSAL_ONLY"})
        if end == len(spans):
            break
    return result
