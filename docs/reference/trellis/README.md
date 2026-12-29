# TRELLIS.2 reference (2026-12-28)

Tasks: GUIDE3D-01 and GUIDE3D-02 in `legal/openspec/changes/crime-scene-reconstruction/tasks.md`. Nothing installed or run.

## Video

- File: `C:\Users\james\Documents\Run Trellis 2 on 4GB VRAM in ComfyUI – Free Image to 3D AI (Low-End PC).webm` (5:37)
- Transcript: `transcript.md` (Whisper `base`, unreviewed)

### On screen (read from frames)

| Item | Seen |
|---|---|
| Installer | `ComfyUI-Easy-Install` (GitHub `Tavris1/ComfyUI-Easy-Install`), Windows |
| Add-ons | `Trellis2` and `Trellis2 GGUF` (both "requires Torch 2.8.0+cu128"), model downloader scripts |
| Model | `microsoft/TRELLIS.2-4B`, `flash_attn`, `low_vram` true, `keep_models_loaded` false |
| Settings | sparse structure resolution 32, shape resolution 512, input image max 1024 |
| GPU used in the demo | Task Manager shows **12 GB** dedicated GPU memory |
| Inputs | Single objects (fantasy swords) on plain backgrounds |

- 4 GB claim: **partly shown**. Task Manager reads 3.8 and 3.9 of 12.0 GB during the run (shared memory 0.2 GB), 1.1 GB between stages; the author says it stays under 4 GB. These are snapshots on a 12 GB card, not a measured peak, so it was never forced to fit in 4 GB.
- The author reports about 5 minutes per image and a 15–16 GB model download.
- Caution: the checkpoint downloader is a `.bat` from a shared Google Drive, and Windows flags it "Unknown Publisher". Read it before running, or download from the official model page instead.

## Licences (not legal advice)

| Part | Terms | Paid work |
|---|---|---|
| TRELLIS.2 code and model | MIT | Allowed |
| nvdiffrast | Nvidia Source Code License §3.3: "research or evaluation purposes only and not for any direct or indirect monetary gain". Says nothing about outputs | **Not allowed** |
| nvdiffrec | Its own licence, not read | Unknown |
| DINOv3 | Royalty-free, no non-commercial limit. §1.b.v bars ITAR and trade-control-prohibited uses, naming military, nuclear, espionage and "guns or illegal weapons" | Allowed within those limits |
| trellis.cpp | MIT for the repo. README mentions neither nvdiffrast nor nvdiffrec | Licence of its converted DINOv3 weights is not stated |

- The DINOv3 text on Meta's site (14 Aug 2025) requires showing "Built with DINOv3"; the GitHub `LICENSE.md` (19 Aug 2025) has no such clause.
- Not checked: whether the ComfyUI `Trellis2` add-on installs nvdiffrast, and Hugging Face access terms.

## Sources

- <https://github.com/microsoft/TRELLIS.2> (24 GB minimum, tested on Linux only)
- <https://github.com/pwilkin/trellis.cpp>
- <https://github.com/NVlabs/nvdiffrast/blob/main/LICENSE.txt>
- <https://ai.meta.com/resources/models-and-libraries/dinov3-license/>
- <https://github.com/facebookresearch/dinov3/blob/main/LICENSE.md>
