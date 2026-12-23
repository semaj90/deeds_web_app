#!/usr/bin/env python3
"""Persistent IPython kernel worker with authenticated stdio host-request IPC.

Protocol (newline-delimited JSON on stdin/stdout; protocol writes go to the
original stdout fd while cell stdout/stderr are captured into StringIO):
  Host -> Worker:
    {"op": "ping", "id": "..."}
    {"op": "exec", "id": "...", "code": "..."}
    {"op": "shutdown", "id": "..."}
  Worker -> Host (during exec when host.request() is called):
    {"op": "host_request", "id": "...", "token": "...", "request": <AtlasKernelHostRequestV1>}
  Host -> Worker (reply to host_request):
    {"op": "host_response", "id": "...", "token": "...", "response": <AtlasKernelHostBridgeResponseV1>}
  Worker -> Host (completion):
    {"op": "result", "id": "...", "ok": true|false, ...}
"""

from __future__ import annotations

import contextlib
import hmac
import io
import json
import os
import reprlib
import sys
import time
import tracemalloc
import uuid
import warnings
from typing import Any, Mapping, Optional


class BoundedOutputBuffer(io.TextIOBase):
    """Capture at most the shared UTF-8 byte budget across stdout and stderr."""
    def __init__(self, budget: list[int]):
        self.budget = budget
        self.buffer = io.StringIO()
        self.overflow = False

    def write(self, value: str) -> int:
        remaining = self.budget[0]
        if len(value) > remaining:
            self.overflow = True
            raise ValueError("KERNEL_OUTPUT_BYTE_BUDGET_EXCEEDED")
        size = len(value.encode("utf-8"))
        if size > remaining:
            self.overflow = True
            raise ValueError("KERNEL_OUTPUT_BYTE_BUDGET_EXCEEDED")
        self.budget[0] -= size
        return self.buffer.write(value)

    def getvalue(self) -> str:
        return self.buffer.getvalue()

    def writable(self) -> bool:
        return True


_result_repr = reprlib.Repr()
_result_repr.maxstring = 4096
_result_repr.maxother = 4096
_result_repr.maxtuple = 32
_result_repr.maxlist = 32
_result_repr.maxdict = 32

from IPython.core.interactiveshell import InteractiveShell

from atlas_kernel_session import (
    AtlasKernelWorker,
    KernelRequest,
    KernelResponse,
    probe_kernel_runtime,
    select_execution_mode,
)


def _peak_process_memory_bytes() -> Optional[int]:
    """Return OS-reported process high-water RSS, or None when unavailable."""
    try:
        if os.name == "nt":
            import ctypes
            from ctypes import wintypes

            class PROCESS_MEMORY_COUNTERS_EX(ctypes.Structure):
                _fields_ = [
                    ("cb", wintypes.DWORD),
                    ("PageFaultCount", wintypes.DWORD),
                    ("PeakWorkingSetSize", ctypes.c_size_t),
                    ("WorkingSetSize", ctypes.c_size_t),
                    ("QuotaPeakPagedPoolUsage", ctypes.c_size_t),
                    ("QuotaPagedPoolUsage", ctypes.c_size_t),
                    ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t),
                    ("QuotaNonPagedPoolUsage", ctypes.c_size_t),
                    ("PagefileUsage", ctypes.c_size_t),
                    ("PeakPagefileUsage", ctypes.c_size_t),
                    ("PrivateUsage", ctypes.c_size_t),
                ]

            counters = PROCESS_MEMORY_COUNTERS_EX()
            counters.cb = ctypes.sizeof(counters)
            psapi = ctypes.WinDLL("psapi", use_last_error=True)
            kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
            kernel32.GetCurrentProcess.restype = wintypes.HANDLE
            psapi.GetProcessMemoryInfo.argtypes = [
                wintypes.HANDLE,
                ctypes.POINTER(PROCESS_MEMORY_COUNTERS_EX),
                wintypes.DWORD,
            ]
            psapi.GetProcessMemoryInfo.restype = wintypes.BOOL
            get_current_process = kernel32.GetCurrentProcess
            if not psapi.GetProcessMemoryInfo(get_current_process(), ctypes.byref(counters), counters.cb):
                return None
            return int(counters.PeakWorkingSetSize)
        if sys.platform.startswith("linux"):
            with open("/proc/self/status", "r", encoding="ascii") as status:
                for line in status:
                    if line.startswith("VmHWM:"):
                        return int(line.split()[1]) * 1024
            return None
        import resource
        peak = int(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss)
        return peak if sys.platform == "darwin" else peak * 1024
    except (OSError, AttributeError, ValueError, ImportError):
        return None


class _HostBridgeProxy:
    """Single authenticated host.request() surface exposed in IPython user_ns."""

    def __init__(
        self,
        worker: AtlasKernelWorker,
        session_meta: Mapping[str, Any],
        skill_summaries: Optional[list[dict[str, Any]]] = None,
    ) -> None:
        self._worker = worker
        self._meta = dict(session_meta)
        self._skill_summaries = list(skill_summaries or [])

    def skills(self) -> list[dict[str, Any]]:
        """Return concise startup metadata for admitted skills (no full SKILL.md)."""
        return [dict(item) for item in self._skill_summaries]

    def load_skill(self, skill_name: str, *, dag_node_id: str) -> dict[str, Any]:
        """Progressively disclose full SKILL.md instructions only when used."""
        return self.request(
            kind="READ_ARTIFACT",
            dag_node_id=dag_node_id,
            payload={"op": "DISCLOSE_SKILL", "skillName": skill_name},
        )

    def request(
        self,
        *,
        kind: str,
        dag_node_id: str,
        canonical_ids: Optional[list[str]] = None,
        evidence_refs: Optional[list[str]] = None,
        payload: Optional[dict[str, Any]] = None,
        request_id: Optional[str] = None,
    ) -> dict[str, Any]:
        req = KernelRequest(
            request_id=request_id or f"req-{uuid.uuid4().hex[:12]}",
            kind=kind,  # type: ignore[arg-type]
            session_id=self._meta["session_id"],
            session_revision=self._meta["session_revision"],
            workspace_revision=self._meta["workspace_revision"],
            source_snapshot_revision=self._meta["source_snapshot_revision"],
            ace_graph_revision=self._meta["graph_revision"],
            workflow_id=self._meta["workflow_id"],
            workflow_revision=int(self._meta["workflow_revision"]),
            dag_node_id=dag_node_id,
            producer_revision=self._meta["producer_revision"],
            canonical_ids=list(canonical_ids or []),
            evidence_refs=list(evidence_refs or []),
            payload=dict(payload or {}),
            maximum_candidates=64,
            maximum_graph_hops=4,
            maximum_tool_calls=4,
        )
        resp: KernelResponse = self._worker.request_host(req)
        return {
            "schema": "atlas.kernel-host-response.v1",
            "requestId": resp.request_id,
            "sessionId": resp.session_id,
            "status": resp.status,
            "outputArtifactIds": resp.output_artifact_ids,
            "evidenceRefs": resp.evidence_refs,
            "receiptRefs": resp.receipt_refs,
            "childHandleId": resp.child_handle_id,
            "errorCode": resp.error_code,
            "canonicalAuthority": False,
            "graphHops": resp.graph_hops,
            "payload": resp.payload,
        }


def main() -> int:
    ipc_token = os.environ.get("ATLAS_KERNEL_IPC_TOKEN", "")
    if len(ipc_token) < 16:
        sys.stderr.write("ATLAS_KERNEL_IPC_TOKEN_MISSING\n")
        return 2

    session_meta = {
        "session_id": os.environ["ATLAS_KERNEL_SESSION_ID"],
        "session_revision": os.environ["ATLAS_KERNEL_SESSION_REVISION"],
        "workspace_revision": os.environ["ATLAS_KERNEL_WORKSPACE_REVISION"],
        "source_snapshot_revision": os.environ.get("ATLAS_KERNEL_SNAPSHOT_REVISION", os.environ["ATLAS_KERNEL_WORKSPACE_REVISION"]),
        "graph_revision": os.environ.get("ATLAS_KERNEL_GRAPH_REVISION", ""),
        "workflow_id": os.environ["ATLAS_KERNEL_WORKFLOW_ID"],
        "workflow_revision": int(os.environ.get("ATLAS_KERNEL_WORKFLOW_REVISION", "0")),
        "producer_revision": os.environ.get("ATLAS_KERNEL_PRODUCER_REVISION", "atlas-kernel-worker-ipc.v1"),
    }

    proto_out = sys.stdout
    proto_in = sys.stdin

    def write_frame(frame: Mapping[str, Any]) -> None:
        proto_out.write(json.dumps(frame, separators=(",", ":"), ensure_ascii=False) + "\n")
        proto_out.flush()

    worker = AtlasKernelWorker(
        session_id=session_meta["session_id"],
        session_revision=session_meta["session_revision"],
        workspace_revision=session_meta["workspace_revision"],
        source_snapshot_revision=session_meta["source_snapshot_revision"],
    )

    def bridge(envelope: Mapping[str, Any]) -> Mapping[str, Any]:
        call_id = f"ipc-{uuid.uuid4().hex[:12]}"
        write_frame({
            "op": "host_request",
            "id": call_id,
            "token": ipc_token,
            "request": dict(envelope),
        })
        raw_line = proto_in.readline()
        if not raw_line:
            raise RuntimeError("KERNEL_HOST_IPC_EOF")
        reply = json.loads(raw_line)
        if reply.get("op") != "host_response" or reply.get("id") != call_id:
            raise ValueError("KERNEL_HOST_IPC_FRAME_MISMATCH")
        if not hmac.compare_digest(str(reply.get("token", "")), ipc_token):
            raise PermissionError("KERNEL_HOST_IPC_TOKEN_MISMATCH")
        response = reply.get("response")
        if not isinstance(response, Mapping):
            raise ValueError("KERNEL_HOST_IPC_RESPONSE_INVALID")
        return response

    worker.install_authenticated_host_request_bridge(bridge)

    shell = InteractiveShell()
    raw_summaries = os.environ.get("ATLAS_KERNEL_SKILL_SUMMARY_JSON", "[]")
    try:
        skill_summaries = json.loads(raw_summaries)
        if not isinstance(skill_summaries, list):
            skill_summaries = []
    except Exception:
        skill_summaries = []
    shell.user_ns["host"] = _HostBridgeProxy(worker, session_meta, skill_summaries)

    while True:
        line = proto_in.readline()
        if not line:
            break
        line = line.strip()
        if not line:
            continue
        cmd = json.loads(line)
        op = cmd.get("op")
        cmd_id = cmd.get("id")
        if op == "ping":
            import IPython
            runtime_probe = probe_kernel_runtime()
            write_frame({
                "op": "result",
                "id": cmd_id,
                "ok": True,
                "pid": os.getpid(),
                "sessionId": session_meta["session_id"],
                "sessionRevision": session_meta["session_revision"],
                "ipythonVersion": IPython.__version__,
                "runtimeProbe": runtime_probe,
                "recommendedExecutionMode": select_execution_mode(runtime_probe),
                "canonicalAuthority": False,
            })
        elif op == "exec":
            code = str(cmd.get("code", ""))
            output_limit = cmd.get("maxOutputBytes", 65536)
            if type(output_limit) is not int or not 1 <= output_limit <= 8 * 1024 * 1024:
                write_frame({"op": "result", "id": cmd_id, "ok": False, "error": "KERNEL_OUTPUT_BUDGET_INVALID"})
                continue
            output_budget = [min(output_limit, 65536)]
            out_buf = BoundedOutputBuffer(output_budget)
            err_buf = BoundedOutputBuffer(output_budget)
            wall_t0 = time.perf_counter()
            cpu_t0 = time.process_time()
            tracemalloc.start()
            process_peak_before = _peak_process_memory_bytes()
            gpu_before: Optional[int] = None
            torch_mod = sys.modules.get("torch")
            if torch_mod is not None and getattr(getattr(torch_mod, "cuda", None), "is_available", lambda: False)():
                gpu_before = int(torch_mod.cuda.memory_allocated())
            exc_type: Optional[str] = None
            captured_warnings: list[str] = []
            with warnings.catch_warnings(record=True) as wlist:
                warnings.simplefilter("always")
                with contextlib.redirect_stdout(out_buf), contextlib.redirect_stderr(err_buf):
                    res = shell.run_cell(code, store_history=True)
                for w in wlist[:32]:
                    captured_warnings.append(f"{w.category.__name__}: {str(w.message)[:256]}")
            _, peak_bytes = tracemalloc.get_traced_memory()
            tracemalloc.stop()
            wall_ms = round((time.perf_counter() - wall_t0) * 1000.0, 3)
            cpu_ms = round((time.process_time() - cpu_t0) * 1000.0, 3)
            gpu_delta: Optional[int] = None
            if gpu_before is not None and torch_mod is not None:
                gpu_delta = int(torch_mod.cuda.memory_allocated()) - gpu_before
            err_text = err_buf.getvalue()
            if res.error_in_exec is not None:
                exc_type = type(res.error_in_exec).__name__
                err_text += f"{exc_type}: {res.error_in_exec}"
            elif res.error_before_exec is not None:
                exc_type = type(res.error_before_exec).__name__
                err_text += f"{exc_type}: {res.error_before_exec}"
            stdout_str = out_buf.getvalue()[:65536]
            stderr_str = err_text[:65536]
            output_bytes = len(stdout_str.encode("utf-8")) + len(stderr_str.encode("utf-8"))
            if out_buf.overflow or err_buf.overflow:
                exc_type = "KERNEL_OUTPUT_BYTE_BUDGET_EXCEEDED"
            process_peak_after = _peak_process_memory_bytes()
            process_peak = max(
                (value for value in (process_peak_before, process_peak_after) if value is not None),
                default=None,
            )
            write_frame({
                "op": "result",
                "id": cmd_id,
                "ok": bool(res.success) and not (out_buf.overflow or err_buf.overflow),
                "stdout": stdout_str,
                "stderr": stderr_str,
                "resultRepr": _result_repr.repr(res.result)[:4096] if res.result is not None else None,
                "warnings": captured_warnings,
                "warningCount": len(wlist),
                "exceptionType": exc_type,
                "wallTimeMs": wall_ms,
                "cpuTimeMs": cpu_ms,
                "peakMemoryBytes": int(peak_bytes),
                "peakProcessMemoryBytes": process_peak,
                "gpuMemoryDeltaBytes": gpu_delta,
                "outputBytes": output_bytes,
                "graphHops": 0,
                "canonicalAuthority": False,
            })
        elif op == "shutdown":
            write_frame({"op": "result", "id": cmd_id, "ok": True, "canonicalAuthority": False})
            break
        else:
            write_frame({"op": "result", "id": cmd_id, "ok": False, "stderr": f"UNKNOWN_OP:{op}", "canonicalAuthority": False})

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
