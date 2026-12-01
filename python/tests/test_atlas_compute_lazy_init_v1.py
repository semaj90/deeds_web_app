"""The package facade stays usable by CPU sidecars without importing torch."""

from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path


def test_package_and_cpu_export_do_not_eagerly_import_torch() -> None:
    python_root = Path(__file__).resolve().parents[1]
    env = os.environ.copy()
    current = env.get("PYTHONPATH", "")
    env["PYTHONPATH"] = str(python_root) + (os.pathsep + current if current else "")
    code = (
        "import sys; import atlas_compute; "
        "assert 'torch' not in sys.modules; "
        "from atlas_compute import rff_transform; "
        "from atlas_compute import topk_paginator; "
        "from atlas_compute import FeatureBlock; "
        "assert FeatureBlock.__name__ == 'FeatureBlock'; "
        "assert callable(rff_transform) and callable(topk_paginator.stable_topk); "
        "assert topk_paginator.stable_topk([{'canonicalId':'x','candidateOrdinal':0,'score':0.5}], 1)['candidates'][0]['canonicalId'] == 'x'; "
        "assert 'torch' not in sys.modules"
    )
    result = subprocess.run(
        [sys.executable, "-B", "-c", code],
        cwd=python_root.parent,
        env=env,
        capture_output=True,
        text=True,
        timeout=30,
        check=False,
    )
    assert result.returncode == 0, result.stderr or result.stdout
