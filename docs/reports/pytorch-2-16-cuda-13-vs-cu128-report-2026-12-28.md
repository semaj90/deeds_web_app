# PyTorch 2.16 & CUDA 13 Toolkit vs `cu128` — Workstation & Repo Reference

**Date:** 2026-12-28
**Branch:** `session/2026-12-16-eg2-convergence`

## Host Snapshot
- **GPU:** `NVIDIA GeForce RTX 3060 Ti` (Ampere, compute capability `8.6`, `8,192 MiB` total / `382 MiB` free at audit time)
- **NVIDIA Driver:** **`580.88`** (reported max CUDA Version: **`13.0`**)
- **Global `C:\Python313\python.exe` (3.13.5):** `torch==2.8.0+cu128` (CUDA `12.8`), `transformers==5.5.0`, `docling==2.64.0`
- **Isolated venv ready:** `C:\Users\james\.venvs\docling-v2` (`Python 3.13.5`)
- **Pinned container requirements:**
  - `docker/docling-vlm/requirements.txt`: `torch==2.12.1` (CUDA `13.0`), `transformers==5.12.1`
  - `docker/image-synthesis/requirements.txt`: `torch==2.12.1`, `transformers==5.12.1`

## Side-by-Side Comparison

| Dimension | `torch 2.8.0+cu128` (global Py3.13) | `torch 2.12.1` / `cu130` (Docker / recommended) | `torch 2.16` (`cu132` default / `cu135` proto) |
| :--- | :--- | :--- | :--- |
| **CUDA runtime bundled** | `12.8` (`nvidia-*-cu12`) | `13.0` (`nvidia-*-cu13`) | `13.2` stable default on PyPI; `13.5` prototype |
| **Host driver `580.88` (CUDA 13.0 max)** | Supported | **Exact match** | `cu132` exceeds driver's `13.0` — check minor-version compat or upgrade driver first |
| **RTX 3060 Ti (`sm_86` Ampere)** | Supported | Supported | Supported (CUDA 13.x covers `7.5` Turing → `12.0` Blackwell; drops `< 7.5`) |
| **Optimized CUDA 13 kernels / INT8 paths** | Some packages warn `"requires cu130+"` and fall back to slower PyTorch paths | Clears `cu130+` warnings & enables native CUDA 13 extensions | Includes latest `13.2` compiler bugfixes over early `13.0` toolchains |
| **Repo consistency** | Global Python 3.13 only | Matches `docker/docling-vlm` & `docker/image-synthesis` | **No** repo pins yet; untested with `transformers>=5.23.0` + `docling` |

## Safety Policy
- **Do NOT** globally upgrade `C:\Python313` or qualified RAPIDS (`:8098`), EG2 (`:8094`/`:18094`), or NLP (`:8095`) containers.
- Use `python/requirements-docling-v2.txt` inside the isolated `C:\Users\james\.venvs\docling-v2` venv only.
- Do **not** run GPU inference or V2 canary benchmarks until free VRAM exceeds the task threshold (only `382 MiB` free at audit time).

## Install Command (Isolated `docling-v2` venv only)
```powershell
$VPY = "C:\Users\james\.venvs\docling-v2\Scripts\python.exe"
& $VPY -m pip install --upgrade pip
& $VPY -m pip install --index-url https://download.pytorch.org/whl/cu130 torch==2.12.1 torchvision
& $VPY -m pip install -r python/requirements-docling-v2.txt
& $VPY -c "import torch, transformers; print('torch:', torch.__version__, 'cuda:', torch.version.cuda, 'avail:', torch.cuda.is_available(), 'tf:', transformers.__version__)"
```
