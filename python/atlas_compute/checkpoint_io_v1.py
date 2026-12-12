"""Safe, explicit state-dict IO for Parent Atlas learned artifacts."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import torch


def save_state_dict_safetensors(
    state_dict: dict[str, torch.Tensor], path: str | Path, *, metadata: dict[str, str]
) -> None:
    """Write tensor-only weights with a safetensors container and string metadata."""
    from safetensors.torch import save_file

    target = Path(path)
    if target.suffix != ".safetensors":
        raise ValueError("CHECKPOINT_EXTENSION_MUST_BE_SAFETENSORS")
    if not state_dict or any(not isinstance(value, torch.Tensor) for value in state_dict.values()):
        raise ValueError("CHECKPOINT_STATE_DICT_MUST_CONTAIN_TENSORS")
    tensors = {name: value.detach().to(device="cpu").contiguous() for name, value in state_dict.items()}
    target.parent.mkdir(parents=True, exist_ok=True)
    save_file(tensors, str(target), metadata=metadata)


def load_state_dict_checkpoint(path: str | Path, *, map_location: str = "cpu") -> tuple[dict[str, Any], dict[str, str]]:
    """Load safetensors by extension; retain weights_only loading for historical .pt artifacts."""
    source = Path(path)
    if source.suffix == ".safetensors":
        from safetensors.torch import load_file

        from safetensors import safe_open

        # Own the returned storage so Windows can close/remove the mmap-backed file promptly.
        state = {name: tensor.clone() for name, tensor in load_file(str(source), device=map_location).items()}
        with safe_open(str(source), framework="pt", device=map_location) as handle:
            metadata = handle.metadata() or {}
    elif source.suffix in {".pt", ".pth"}:
        state = torch.load(source, map_location=map_location, weights_only=True)
        metadata = {}
        if isinstance(state, dict) and "state_dict" in state:
            state = state["state_dict"]
    else:
        raise ValueError("CHECKPOINT_EXTENSION_UNSUPPORTED")
    if not isinstance(state, dict) or not state or any(not isinstance(value, torch.Tensor) for value in state.values()):
        raise ValueError("CHECKPOINT_STATE_DICT_INVALID")
    return state, metadata


def require_checkpoint_metadata(metadata: dict[str, str], expected: dict[str, str]) -> None:
    """Reject missing or incompatible representation metadata without coercion."""
    if any(metadata.get(key) != value for key, value in expected.items()):
        raise ValueError("CHECKPOINT_SAFETENSORS_METADATA_MISMATCH")
