"""Shared source-reference formatting for byte-bound local OKF artifacts."""
from __future__ import annotations

from pathlib import Path


def workspace_source_ref_v1(source_path: str | Path, *, source_root: str | Path) -> str:
    """Return the chunk planner's workspace:<path-relative-to-scan-root> form.

    The value is a locator only. It does not establish workspace admission,
    canonical identity, or permission to read or write the referenced source.
    """
    resolved_root = Path(source_root).resolve(strict=True)
    resolved_source = Path(source_path).resolve(strict=True)
    try:
        relative = resolved_source.relative_to(resolved_root)
    except ValueError as exc:
        raise ValueError("SOURCE_PATH_OUTSIDE_SCAN_ROOT") from exc
    if not relative.parts or any(part in {"", ".", ".."} for part in relative.parts):
        raise ValueError("SOURCE_RELATIVE_PATH_INVALID")
    return f"workspace:{relative.as_posix()}"
