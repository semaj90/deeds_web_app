#!/usr/bin/env python3
"""Persistent Parent Atlas Python kernel worker seam.

This module is intentionally *not* the canonical workflow owner.  It models the
stateful Python/IPython side of AtlasKernelSessionV1 and exposes only read,
compute, verify, prefill-compilation, patch-proposal, and subtask-request
operations.  The TypeScript host remains responsible for credentials, workflow
state, canonical identities, mutation authorization, CAS checks, validators and
materialization.

The worker is usable as a plain Python object for tests and can be hosted inside
an IPython/ipykernel process.  Heavy libraries are imported lazily so a missing
optional analyzer produces a capability probe result rather than preventing the
kernel from starting.
"""

from __future__ import annotations

import hashlib
import importlib
import importlib.metadata
import json
import math
import os
import platform
import shutil
import subprocess
import sys
import sysconfig
import threading
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable, Literal, Mapping, MutableMapping, Optional


RequestKind = Literal[
    "READ_ARTIFACT",
    "RETRIEVE",
    "GRAPH_EVIDENCE",
    "RUN_ANALYZER",
    "VERIFY_CLAIM",
    "COMPILE_PREFILL",
    "PROPOSE_PATCH",
    "SPAWN_SUBTASK",
]


ANALYZER_IMPORTS: dict[str, tuple[str, ...]] = {
    "TREE_SITTER": ("tree_sitter",),
    "TREESITTER_CHUNKER": ("chunker", "treesitter_chunker", "tree_sitter_chunker"),
    "AST_GREP": ("ast_grep_py", "ast_grep"),
    "LANGEXTRACT": ("langextract",),
    "STANZA_POS": ("stanza",),
    "PYTORCH": ("torch",),
    "NETWORKX": ("networkx",),
    "NX_CUGRAPH": ("nx_cugraph",),
    "CUVS": ("cuvs",),
    "CUGRAPH": ("cugraph",),
}

ANALYZER_BINARIES: dict[str, tuple[str, ...]] = {
    "CODEQL": ("codeql",),
    "SOUFFLE": ("souffle",),
}


@dataclass(frozen=True)
class CapabilityProbe:
    analyzer_id: str
    available: bool
    owner_runtime: str
    package_or_binary: str
    version: Optional[str]
    detail: str


@dataclass
class KernelArtifactHandle:
    artifact_id: str
    storage_ref: str
    content_format: str
    access_mode: str
    content_checksum_sha256: str
    row_identity_checksum: Optional[str] = None


@dataclass
class KernelRequest:
    request_id: str
    kind: RequestKind
    session_id: str
    session_revision: str
    workspace_revision: str
    source_snapshot_revision: str
    ace_graph_revision: str
    analyzer_id: Optional[str] = None
    input_artifact_ids: list[str] = field(default_factory=list)
    canonical_ids: list[str] = field(default_factory=list)
    evidence_refs: list[str] = field(default_factory=list)
    claim_verification_receipt_ids: list[str] = field(default_factory=list)
    maximum_candidates: Optional[int] = None
    maximum_bytes: Optional[int] = None
    maximum_seconds: Optional[float] = None
    deterministic_required: bool = True
    mutation_intent: Literal["NONE", "PROPOSE_ONLY"] = "NONE"
    payload: dict[str, Any] = field(default_factory=dict)
    workflow_id: Optional[str] = None
    workflow_revision: Optional[int] = None
    dag_node_id: Optional[str] = None
    producer_revision: Optional[str] = None
    maximum_graph_hops: int = 0
    maximum_tool_calls: int = 0

    def to_host_request_v1(self) -> dict[str, Any]:
        """Serialize to the canonical TypeScript AtlasKernelHostRequestV1 wire shape."""
        if not self.workflow_id or self.workflow_revision is None or self.workflow_revision < 0 or not self.dag_node_id or not self.producer_revision:
            raise ValueError("KERNEL_HOST_REQUEST_BINDING_MISSING")
        max_candidates = self.maximum_candidates if self.maximum_candidates is not None else 1000
        max_output_bytes = self.maximum_bytes if self.maximum_bytes is not None else 1_048_576
        max_seconds = self.maximum_seconds if self.maximum_seconds is not None else 30.0
        if (not 1 <= max_candidates <= 1_000_000
                or not 0 <= self.maximum_graph_hops <= 64
                or not 0 <= self.maximum_tool_calls <= 256
                or not 1 <= max_output_bytes <= 8 * 1024 * 1024
                or not math.isfinite(max_seconds) or not 0 < max_seconds <= 120.0):
            raise ValueError("KERNEL_HOST_REQUEST_BUDGET_INVALID")
        deadline_ms = int((self.maximum_seconds if self.maximum_seconds is not None else 30.0) * 1000)
        return {
            "schema": "atlas.kernel-host-request.v1",
            "requestId": self.request_id,
            "sessionId": self.session_id,
            "workflowId": self.workflow_id,
            "workflowRevision": self.workflow_revision,
            "dagNodeId": self.dag_node_id,
            "kind": self.kind,
            "workspaceRevision": self.workspace_revision,
            "graphRevision": self.ace_graph_revision or None,
            "canonicalIds": list(self.canonical_ids),
            "evidenceRefs": list(self.evidence_refs),
            "payload": dict(self.payload),
            "resourceBudget": {
                "maxCandidates": max_candidates,
                "maxGraphHops": self.maximum_graph_hops,
                "maxToolCalls": self.maximum_tool_calls,
                "maxOutputBytes": max_output_bytes,
                "deadlineMs": deadline_ms,
            },
            "canonicalWritesRequested": False,
            "producerRevision": self.producer_revision,
        }


@dataclass
class KernelResponse:
    request_id: str
    session_id: str
    status: Literal["ACCEPTED", "COMPLETED", "REJECTED", "FAILED"]
    output_artifact_ids: list[str] = field(default_factory=list)
    evidence_refs: list[str] = field(default_factory=list)
    receipt_refs: list[str] = field(default_factory=list)
    child_handle_id: Optional[str] = None
    error_code: Optional[str] = None
    canonical_authority: bool = False
    payload: dict[str, Any] = field(default_factory=dict)
    graph_hops: int = 0

    def as_dict(self) -> dict[str, Any]:
        return {
            "schema": "atlas.kernel-host-response.v1",
            "requestId": self.request_id,
            "sessionId": self.session_id,
            "status": self.status,
            "outputArtifactIds": self.output_artifact_ids,
            "evidenceRefs": self.evidence_refs,
            "receiptRefs": self.receipt_refs,
            "childHandleId": self.child_handle_id,
            "errorCode": self.error_code,
            "canonicalAuthority": False,
            "graphHops": self.graph_hops,
            "payload": self.payload,
        }


def _package_version(module_name: str) -> Optional[str]:
    candidates = [module_name.replace("_", "-"), module_name]
    for name in candidates:
        try:
            return importlib.metadata.version(name)
        except importlib.metadata.PackageNotFoundError:
            continue
    return None


def _probe_import(analyzer_id: str, names: tuple[str, ...]) -> CapabilityProbe:
    for name in names:
        try:
            module = importlib.import_module(name)
        except Exception:
            continue
        version = getattr(module, "__version__", None) or _package_version(name)
        return CapabilityProbe(
            analyzer_id=analyzer_id,
            available=True,
            owner_runtime="IPYTHON_KERNEL",
            package_or_binary=name,
            version=str(version) if version is not None else None,
            detail=f"import {name} succeeded",
        )
    return CapabilityProbe(
        analyzer_id=analyzer_id,
        available=False,
        owner_runtime="IPYTHON_KERNEL",
        package_or_binary=names[0],
        version=None,
        detail=f"none of {', '.join(names)} imported",
    )


def _probe_binary(analyzer_id: str, names: tuple[str, ...]) -> CapabilityProbe:
    for name in names:
        executable = shutil.which(name)
        if not executable:
            continue
        version: Optional[str] = None
        detail = executable
        try:
            completed = subprocess.run(
                [executable, "--version"],
                check=False,
                capture_output=True,
                text=True,
                timeout=5,
            )
            output = (completed.stdout or completed.stderr).strip().splitlines()
            if output:
                version = output[0][:256]
        except Exception as exc:  # pragma: no cover - environment dependent
            detail = f"{executable}: version probe failed: {exc}"
        return CapabilityProbe(
            analyzer_id=analyzer_id,
            available=True,
            owner_runtime="EXTERNAL_PROCESS",
            package_or_binary=executable,
            version=version,
            detail=detail,
        )
    return CapabilityProbe(
        analyzer_id=analyzer_id,
        available=False,
        owner_runtime="EXTERNAL_PROCESS",
        package_or_binary=names[0],
        version=None,
        detail=f"none of {', '.join(names)} found on PATH",
    )


def probe_kernel_runtime() -> dict[str, Any]:
    gil_enabled: Optional[bool]
    get_gil = getattr(sys, "_is_gil_enabled", None)
    if callable(get_gil):
        try:
            gil_enabled = bool(get_gil())
        except Exception:  # pragma: no cover - implementation dependent
            gil_enabled = None
    else:
        gil_enabled = None

    free_threaded = bool(sysconfig.get_config_var("Py_GIL_DISABLED"))
    try:
        ipykernel_version = importlib.metadata.version("ipykernel")
    except importlib.metadata.PackageNotFoundError:
        ipykernel_version = None

    return {
        "executable": sys.executable,
        "version": platform.python_version(),
        "implementation": platform.python_implementation(),
        "abi_flags": getattr(sys, "abiflags", ""),
        "python_abi": sysconfig.get_config_var("SOABI") or "unknown",
        "free_threaded_build": free_threaded,
        "gil_enabled": gil_enabled,
        "ipykernel_version": ipykernel_version,
    }


ExecutionMode = Literal["ISOLATED_GPU_WORKER", "PROCESS", "THREAD", "ASYNCIO"]


def select_execution_mode(
    runtime_probe: Mapping[str, Any],
    *,
    requires_gpu: bool = False,
    io_bound: bool = False,
    thread_safe_libraries: bool = False,
) -> ExecutionMode:
    """Choose execution lane from observed GIL/free-thread and GPU capability."""
    if requires_gpu:
        return "ISOLATED_GPU_WORKER"
    if io_bound:
        return "ASYNCIO"
    if (
        bool(runtime_probe.get("free_threaded_build"))
        and runtime_probe.get("gil_enabled") is False
        and thread_safe_libraries
    ):
        return "THREAD"
    return "PROCESS"


def probe_analyzers() -> list[CapabilityProbe]:
    probes = [_probe_import(analyzer_id, names) for analyzer_id, names in ANALYZER_IMPORTS.items()]
    probes.extend(_probe_binary(analyzer_id, names) for analyzer_id, names in ANALYZER_BINARIES.items())
    probes.extend([
        CapabilityProbe(
            analyzer_id="TS_MORPH",
            available=False,
            owner_runtime="TYPESCRIPT_HOST",
            package_or_binary="ts-morph",
            version=None,
            detail="host-owned analyzer; intentionally not imported into Python kernel",
        ),
        CapabilityProbe(
            analyzer_id="CUSPARSE",
            available=False,
            owner_runtime="NATIVE_LIBRARY",
            package_or_binary="cuSPARSE",
            version=None,
            detail="native CUDA library; availability is probed by the GPU executor layer",
        ),
    ])
    return sorted(probes, key=lambda probe: probe.analyzer_id)


def canonical_json_checksum(value: Any) -> str:
    encoded = json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


class AtlasKernelWorker:
    """Stateful kernel-side dispatcher with a persistent Python namespace."""

    def __init__(
        self,
        *,
        session_id: str,
        session_revision: str,
        workspace_revision: str,
        source_snapshot_revision: str,
    ) -> None:
        self.session_id = session_id
        self.session_revision = session_revision
        self.workspace_revision = workspace_revision
        self.source_snapshot_revision = source_snapshot_revision
        self.namespace: MutableMapping[str, Any] = {}
        self.artifacts: dict[str, KernelArtifactHandle] = {}
        self._handlers: dict[RequestKind, Callable[[KernelRequest], KernelResponse]] = {}
        self._host_request_bridge: Optional[Callable[[Mapping[str, Any]], Mapping[str, Any]]] = None
        self._lock = threading.RLock()

    def install_authenticated_host_request_bridge(
        self,
        bridge: Callable[[Mapping[str, Any]], Mapping[str, Any]],
    ) -> None:
        """Install the single TypeScript-owned host bridge for this worker.

        Authentication is supplied by the host-owned callback/transport. This
        Python seam deliberately accepts no bearer token and is not a sandbox;
        the production adapter must bind the callback to an authenticated,
        session-scoped channel before installing it.
        """
        if not callable(bridge):
            raise TypeError("KERNEL_HOST_BRIDGE_NOT_CALLABLE")
        with self._lock:
            if self._host_request_bridge is not None:
                raise RuntimeError("KERNEL_HOST_BRIDGE_ALREADY_INSTALLED")
            self._host_request_bridge = bridge

    def request_host(self, request: KernelRequest) -> KernelResponse:
        """Forward one bounded, revision-checked request to the host bridge."""
        with self._lock:
            error = self._validate_request(request)
            if error:
                return KernelResponse(
                    request_id=request.request_id,
                    session_id=self.session_id,
                    status="REJECTED",
                    error_code=error,
                )
            bridge = self._host_request_bridge
            if bridge is None:
                return KernelResponse(
                    request_id=request.request_id,
                    session_id=self.session_id,
                    status="REJECTED",
                    error_code="KERNEL_HOST_BRIDGE_NOT_INSTALLED",
                )
        bridge_kinds = {
            "READ_ARTIFACT",
            "RETRIEVE",
            "GRAPH_EVIDENCE",
            "RUN_ANALYZER",
            "VERIFY_CLAIM",
            "COMPILE_PREFILL",
            "PROPOSE_PATCH",
            "SPAWN_SUBTASK",
        }
        if request.kind not in bridge_kinds:
            return KernelResponse(request_id=request.request_id, session_id=self.session_id, status="REJECTED",
                                  error_code="KERNEL_HOST_REQUEST_KIND_UNSUPPORTED")
        if not request.workflow_id or request.workflow_revision is None or not request.dag_node_id or not request.producer_revision:
            return KernelResponse(request_id=request.request_id, session_id=self.session_id, status="REJECTED",
                                  error_code="KERNEL_HOST_REQUEST_BINDING_MISSING")
        maximum_candidates = request.maximum_candidates if request.maximum_candidates is not None else 1000
        maximum_bytes = request.maximum_bytes if request.maximum_bytes is not None else 1_048_576
        maximum_seconds = request.maximum_seconds if request.maximum_seconds is not None else 30.0
        deadline_ms = int(maximum_seconds * 1000)
        if (not 1 <= maximum_candidates <= 1_000_000
                or not 0 <= request.maximum_graph_hops <= 64
                or not 0 <= request.maximum_tool_calls <= 256
                or not 1 <= maximum_bytes <= 8 * 1024 * 1024
                or not 1 <= deadline_ms <= 120_000):
            return KernelResponse(request_id=request.request_id, session_id=self.session_id, status="REJECTED",
                                  error_code="KERNEL_HOST_REQUEST_BUDGET_INVALID")
        envelope = request.to_host_request_v1()
        encoded = json.dumps(envelope, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
        byte_limit = min(maximum_bytes, 1_048_576)
        if len(encoded) > byte_limit:
            return KernelResponse(
                request_id=request.request_id,
                session_id=self.session_id,
                status="REJECTED",
                error_code="KERNEL_HOST_REQUEST_BYTE_BUDGET_EXCEEDED",
            )
        try:
            # Never hold the worker state lock over host IPC; callbacks can block.
            raw = bridge(envelope)
            if not isinstance(raw, Mapping):
                raise ValueError("KERNEL_HOST_RESPONSE_NOT_OBJECT")
            if raw.get("schema") != "atlas.kernel-host-response.v1":
                raise ValueError("KERNEL_HOST_RESPONSE_SCHEMA_MISMATCH")
            required_fields = {"schema", "requestId", "sessionId", "status", "outputArtifactIds", "evidenceRefs",
                               "receiptRefs", "childHandleId", "errorCode", "canonicalAuthority", "graphHops", "payload"}
            if set(raw) != required_fields:
                raise ValueError("KERNEL_HOST_RESPONSE_FIELD_SET_INVALID")
            req_id = raw.get("requestId")
            sess_id = raw.get("sessionId")
            if req_id != request.request_id or sess_id != self.session_id:
                raise ValueError("KERNEL_HOST_RESPONSE_IDENTITY_MISMATCH")
            canon_auth = raw.get("canonicalAuthority")
            if canon_auth is not False:
                raise ValueError("KERNEL_HOST_RESPONSE_AUTHORITY_INVALID")
            status = raw.get("status")
            if not isinstance(status, str) or status not in {"ACCEPTED", "COMPLETED", "REJECTED", "FAILED"}:
                raise ValueError("KERNEL_HOST_RESPONSE_STATUS_INVALID")
            out_ids = raw.get("outputArtifactIds")
            ev_refs = raw.get("evidenceRefs")
            rcpt_refs = raw.get("receiptRefs")
            if any(not isinstance(seq, list) or len(seq) > 4096 or not all(isinstance(item, str) for item in seq) for seq in (out_ids, ev_refs, rcpt_refs)):
                raise ValueError("KERNEL_HOST_RESPONSE_LIST_FIELD_INVALID")
            payload = raw.get("payload", {})
            if not isinstance(payload, Mapping):
                raise ValueError("KERNEL_HOST_RESPONSE_PAYLOAD_INVALID")
            response_bytes = len(json.dumps(raw, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8"))
            if response_bytes > maximum_bytes:
                raise ValueError("KERNEL_HOST_RESPONSE_BYTE_BUDGET_EXCEEDED")
            if raw.get("childHandleId") is not None and not isinstance(raw.get("childHandleId"), str):
                raise ValueError("KERNEL_HOST_RESPONSE_CHILD_HANDLE_INVALID")
            if raw.get("errorCode") is not None and not isinstance(raw.get("errorCode"), str):
                raise ValueError("KERNEL_HOST_RESPONSE_ERROR_CODE_INVALID")
            return KernelResponse(
                request_id=request.request_id,
                session_id=self.session_id,
                status=status,
                output_artifact_ids=list(out_ids),
                evidence_refs=list(ev_refs),
                receipt_refs=list(rcpt_refs),
                child_handle_id=raw.get("childHandleId"),
                error_code=raw.get("errorCode"),
                canonical_authority=False,
                payload=dict(payload),
                graph_hops=int(raw.get("graphHops", 0) or 0),
            )
        except Exception as exc:
            return KernelResponse(
                request_id=request.request_id,
                session_id=self.session_id,
                status="REJECTED",
                error_code=f"KERNEL_HOST_BRIDGE_RESPONSE_INVALID:{type(exc).__name__}",
            )

    def register_artifact(self, artifact: KernelArtifactHandle) -> None:
        with self._lock:
            self.artifacts[artifact.artifact_id] = artifact

    def register_handler(self, kind: RequestKind, handler: Callable[[KernelRequest], KernelResponse]) -> None:
        with self._lock:
            self._handlers[kind] = handler

    def _validate_request(self, request: KernelRequest) -> Optional[str]:
        if request.session_id != self.session_id or request.session_revision != self.session_revision:
            return "KERNEL_SESSION_REVISION_MISMATCH"
        if request.workspace_revision != self.workspace_revision:
            return "KERNEL_WORKSPACE_REVISION_MISMATCH"
        if request.source_snapshot_revision != self.source_snapshot_revision:
            return "KERNEL_SOURCE_SNAPSHOT_REVISION_MISMATCH"
        if request.kind == "PROPOSE_PATCH":
            if request.mutation_intent != "PROPOSE_ONLY":
                return "KERNEL_PATCH_MUTATION_INTENT_INVALID"
            if not request.claim_verification_receipt_ids:
                return "KERNEL_PATCH_REQUIRES_VERIFIED_CLAIM"
        elif request.mutation_intent != "NONE":
            return "KERNEL_CANONICAL_MUTATION_FORBIDDEN"
        unknown = sorted(set(request.input_artifact_ids) - set(self.artifacts))
        if unknown:
            return f"KERNEL_UNKNOWN_ARTIFACT:{unknown[0]}"
        return None

    def dispatch(self, request: KernelRequest) -> KernelResponse:
        with self._lock:
            error = self._validate_request(request)
            if error:
                return KernelResponse(
                    request_id=request.request_id,
                    session_id=self.session_id,
                    status="REJECTED",
                    error_code=error,
                )
            handler = self._handlers.get(request.kind)
            if handler is None:
                return KernelResponse(
                    request_id=request.request_id,
                    session_id=self.session_id,
                    status="REJECTED",
                    error_code=f"KERNEL_HANDLER_NOT_REGISTERED:{request.kind}",
                )
            try:
                response = handler(request)
            except Exception as exc:
                return KernelResponse(
                    request_id=request.request_id,
                    session_id=self.session_id,
                    status="FAILED",
                    error_code=f"KERNEL_HANDLER_FAILED:{type(exc).__name__}",
                    payload={"message": str(exc)[:2048]},
                )
            response.canonical_authority = False
            return response

    def execute_python(self, source: str, *, namespace_key: Optional[str] = None) -> Any:
        """Execute trusted host-admitted Python in the persistent namespace.

        This is deliberately a low-level kernel primitive, not a security
        sandbox.  The TypeScript host must decide which code is admitted.  It
        cannot directly create canonical Atlas state because no mutation bridge
        is exposed here.
        """
        with self._lock:
            code = compile(source, "<atlas-kernel>", "exec")
            exec(code, self.namespace, self.namespace)
            if namespace_key is None:
                return None
            return self.namespace.get(namespace_key)


def build_runtime_manifest() -> dict[str, Any]:
    return {
        "schema": "atlas.kernel-runtime-probe.v1",
        "python_runtime": probe_kernel_runtime(),
        "capabilities": [probe.__dict__ for probe in probe_analyzers()],
        "pid": os.getpid(),
        "canonical_authority": False,
    }


if __name__ == "__main__":
    print(json.dumps(build_runtime_manifest(), sort_keys=True, indent=2))
