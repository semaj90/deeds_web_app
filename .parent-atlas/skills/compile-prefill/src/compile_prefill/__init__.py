from __future__ import annotations

from typing import Any, Mapping, Protocol, Sequence


class AtlasHostBridge(Protocol):
    async def request(self, kind: str, payload: Mapping[str, Any]) -> Mapping[str, Any]: ...


_host: AtlasHostBridge | None = None


def configure(host: AtlasHostBridge) -> None:
    """Bind the authoritative Parent Atlas host bridge for this kernel session."""
    global _host
    _host = host


async def run(
    *,
    context_manifest_checksum: str,
    model_revision: str,
    prompt_template_revision: str,
    evidence_revisions: Sequence[str],
    cache_identity: str,
    adapter_revision: str | None = None,
) -> Mapping[str, Any]:
    """Nominate a bounded prefill compilation plan through COMPILE_PREFILL."""
    if _host is None:
        raise RuntimeError("compile_prefill is not configured with an Atlas host bridge")
    if len(context_manifest_checksum) != 64:
        raise ValueError("context_manifest_checksum must be a 64-char sha256 hex digest")
    if not model_revision.strip() or not prompt_template_revision.strip() or not cache_identity.strip():
        raise ValueError("model_revision, prompt_template_revision, and cache_identity must be non-empty")
    return await _host.request(
        "COMPILE_PREFILL",
        {
            "contextManifestChecksum": context_manifest_checksum,
            "modelRevision": model_revision,
            "adapterRevision": adapter_revision,
            "promptTemplateRevision": prompt_template_revision,
            "evidenceRevisions": sorted({str(r) for r in evidence_revisions if str(r)}),
            "cacheIdentity": cache_identity,
            "canonicalWritesRequested": False,
        },
    )
