"""Read-only Python Warning & Package Drift Audit Logger (v1).

Captures live import/runtime warnings and `pip check` diagnostics across Python
environments and writes a structured receipt to `.tmp/review/python-package-and-warning-log-v1.json`.
"""

from __future__ import annotations

from datetime import datetime, timezone
from hashlib import sha256
import importlib
import importlib.metadata as md
import json
from pathlib import Path
import subprocess
import sys

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from python.atlas_graph_runtime.warning_and_package_logger_v1 import (
    capture_and_structure_warnings_v1,
    parse_pip_check_output_v1,
)


def _run_pip_check(py_exe: Path) -> dict:
    proc = subprocess.run(
        [str(py_exe), "-m", "pip", "check"],
        capture_output=True,
        text=True,
        check=False,
    )
    parsed = parse_pip_check_output_v1(proc.stdout, proc.stderr)
    return {
        "pythonExecutable": str(py_exe),
        "exitCode": int(proc.returncode),
        **parsed,
    }


def main() -> None:
    with capture_and_structure_warnings_v1() as warning_report:
        for mod_name in (
            "torch",
            "onnx",
            "onnxruntime",
            "fastapi",
            "python.atlas_gemma_rank_service",
        ):
            importlib.import_module(mod_name)
        import torch

        _ = torch.sparse_csr_tensor(
            torch.tensor([0, 1], dtype=torch.int64),
            torch.tensor([0], dtype=torch.int64),
            torch.tensor([1.0], dtype=torch.float32),
            size=(1, 2),
        )

    installed = {d.metadata["Name"].lower(): d.version for d in md.distributions() if d.metadata.get("Name")}
    tracked_pkgs = [
        "torch",
        "numpy",
        "transformers",
        "sentence-transformers",
        "peft",
        "safetensors",
        "onnx",
        "onnxscript",
        "onnxruntime",
        "fastapi",
        "starlette",
        "uvicorn",
        "anyio",
        "pydantic",
        "mcp",
        "fastmcp",
    ]
    versions = {p: installed.get(p, "N/A") for p in tracked_pkgs}

    pip_checks = [_run_pip_check(Path(sys.executable))]
    eg2_venv_py = REPO_ROOT / ".venv-eg2-gpu" / "Scripts" / "python.exe"
    if eg2_venv_py.exists():
        pip_checks.append(_run_pip_check(eg2_venv_py))

    payload = {
        "schema": "atlas.python-package-and-warning-log.v1",
        "generatedAtUtc": datetime.now(timezone.utc).isoformat(),
        "writesPerformedToEnvs": False,
        "resolvedVersions": versions,
        "runtimeWarnings": warning_report,
        "pipChecks": pip_checks,
        "safeRemediationNotes": [
            "Do NOT downgrade transformers 5.5.0 (needed for Gemma4TextConfig/Gemma4ForCausalLM) or blindly upgrade torch 2.8.0+cu128.",
            "Keep .venv-eg2-gpu isolated (0 pip check conflicts).",
            "fastapi 0.104.1 / starlette / uvicorn 0.24.0 / h11 0.14.0 in user site-packages can be upgraded in an isolated service venv if FastAPI/MCP HTTP serving is upgraded.",
        ],
    }

    out_path = REPO_ROOT / ".tmp" / "review" / "python-package-and-warning-log-v1.json"
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    digest = "sha256:" + sha256(out_path.read_bytes()).hexdigest()
    print("WARNING_LOG_WRITTEN:", out_path)
    print("WARNING_LOG_SHA256:", digest)
    print("SUMMARY:", json.dumps({
        "capturedWarnings": warning_report["totalCaptured"],
        "uniqueWarnings": warning_report["uniqueCount"],
        "pipConflictsMain": pip_checks[0]["conflictCount"],
        "pipConflictsEg2Venv": pip_checks[1]["conflictCount"] if len(pip_checks) > 1 else None,
    }))


if __name__ == "__main__":
    main()
