"""Read and validate the configured local ontology without following imports."""
from __future__ import annotations

import hashlib
import os
import re
from pathlib import Path


def read_configured_oaklib_resource_v1() -> tuple[Path, str, str]:
    root_value = os.environ.get('ATLAS_OAKLIB_ONTOLOGY_ROOT', '').strip()
    file_value = os.environ.get('ATLAS_OAKLIB_ONTOLOGY_FILE', '').strip()
    if not root_value or not file_value:
        raise ValueError('OAKLIB_SOURCE_NOT_CONFIGURED')
    try:
        root = Path(root_value).resolve(strict=True)
        relative = Path(file_value)
        if relative.is_absolute():
            raise ValueError('absolute ontology path')
        resource = (root / relative).resolve(strict=True)
        if not root.is_dir() or not resource.is_relative_to(root) or not resource.is_file():
            raise ValueError('ontology file outside configured root')
        if resource.suffix.lower() not in {'.obo', '.owl', '.rdf', '.ttl', '.ofn'}:
            raise ValueError('unsupported ontology type')
        if resource.stat().st_size > 64 * 1024 * 1024:
            raise ValueError('ontology file too large')
        source_bytes = resource.read_bytes()
        if len(source_bytes) > 64 * 1024 * 1024:
            raise ValueError('ontology file too large')
        source_text = source_bytes.decode('utf-8', errors='strict')
        if re.search(r'(?im)^\s*import\s*:|owl:imports|<[^>]*imports?\b', source_text):
            raise ValueError('ontology imports are not allowed')
        return resource, 'sha256:' + hashlib.sha256(source_bytes).hexdigest(), source_text
    except (OSError, ValueError) as exc:
        raise ValueError('OAKLIB_SOURCE_INVALID') from exc
