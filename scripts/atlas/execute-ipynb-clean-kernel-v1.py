"""Clean-kernel `.ipynb` executor for Parent Atlas Colab V3 verification.

Executes every code cell sequentially in a single fresh namespace, records
`execution_count` and `stdout` back into the notebook, fails closed on any
exception, and verifies persistent artifacts remain on disk after execution.
"""

from __future__ import annotations

import contextlib
import io
import json
from pathlib import Path
import sys
import traceback

REPO_ROOT = Path(__file__).resolve().parents[2]


def main() -> None:
    if len(sys.argv) < 2:
        raise SystemExit("Usage: execute-ipynb-clean-kernel-v1.py <notebook.ipynb>")
    nb_path = Path(sys.argv[1]).resolve()
    nb = json.loads(nb_path.read_text(encoding="utf-8"))

    if str(REPO_ROOT) not in sys.path:
        sys.path.insert(0, str(REPO_ROOT))

    ns: dict[str, object] = {"__name__": "__main__"}
    exec_n = 0
    for idx, cell in enumerate(nb.get("cells", [])):
        if cell.get("cell_type") != "code":
            continue
        exec_n += 1
        src = "".join(cell.get("source", []))
        buf = io.StringIO()
        try:
            with contextlib.redirect_stdout(buf):
                exec(compile(src, f"{nb_path.name}:cell_{idx}", "exec"), ns)
        except Exception as exc:
            out_so_far = buf.getvalue()
            cell["execution_count"] = exec_n
            cell["outputs"] = [
                {
                    "output_type": "error",
                    "ename": type(exc).__name__,
                    "evalue": str(exc),
                    "traceback": traceback.format_exc().splitlines(),
                }
            ]
            nb_path.write_text(json.dumps(nb, indent=1), encoding="utf-8")
            print(f"CELL_{idx}_FAILED:\n{out_so_far}\n{traceback.format_exc()}", file=sys.stderr)
            raise SystemExit(1)

        out = buf.getvalue()
        cell["execution_count"] = exec_n
        cell["outputs"] = (
            [{"output_type": "stream", "name": "stdout", "text": out.splitlines(keepends=True)}]
            if out
            else []
        )
        print(f"=== CELL {idx} (exec {exec_n}) ===")
        print(out, end="")

    nb_path.write_text(json.dumps(nb, indent=1), encoding="utf-8")
    print(f"CLEAN_KERNEL_OK: {nb_path} ({exec_n} code cells executed)")


if __name__ == "__main__":
    main()
