"""Generate a 3-tier LOD chain (NEAR / MID / FAR) from one root 3D asset via headless Blender 5.0.1.

Reuses `scripts/blender/retopo-glb-v1.py` as the single decimation/re-import owner so every
LOD shares the same `rootSha256` and carries an independent SHA-256 + triangle-budget receipt.

Usage:
  py -3.13 scripts/blender/build-lod-chain-v1.py \
    --input sveltekit-frontend/static/models/courtroom/half_angel_half_demon_jester.obj \
    --out-dir .tmp/blender-lod/jester \
    --blender "C:\\Program Files\\Blender Foundation\\Blender 5.0\\blender.exe" \
    --near 1100 --mid 400 --far 136
"""
from __future__ import annotations

import argparse
import hashlib
import json
import subprocess
from pathlib import Path

DEFAULT_BLENDER = Path(r"C:\Program Files\Blender Foundation\Blender 5.0\blender.exe")
RETOPO_SCRIPT = Path(__file__).with_name("retopo-glb-v1.py")


def build_lod_specs(near: int, mid: int, far: int) -> list[dict[str, object]]:
    """Return validated descending LOD specifications (lod0=near, lod1=mid, lod2=far)."""
    if near <= 0 or mid <= 0 or far <= 0:
        raise ValueError("LOD triangle budgets must be positive integers")
    if not (near >= mid >= far):
        raise ValueError(f"LOD budgets must be descending: near({near}) >= mid({mid}) >= far({far})")
    return [
        {"tier": "lod0", "label": "NEAR", "targetTris": near, "switchDistanceM": 0.0},
        {"tier": "lod1", "label": "MID", "targetTris": mid, "switchDistanceM": 12.0},
        {"tier": "lod2", "label": "FAR", "targetTris": far, "switchDistanceM": 28.0},
    ]


def _sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    p = argparse.ArgumentParser(description="Build NEAR/MID/FAR GLB LOD chain from one root mesh")
    p.add_argument("--input", required=True, type=Path)
    p.add_argument("--out-dir", required=True, type=Path)
    p.add_argument("--blender", type=Path, default=DEFAULT_BLENDER)
    p.add_argument("--near", type=int, default=1100)
    p.add_argument("--mid", type=int, default=400)
    p.add_argument("--far", type=int, default=260)
    p.add_argument("--planar-deg", type=float, default=3.0)
    p.add_argument("--mid-merge-dist", type=float, default=0.0, help="Optional vertex weld distance for MID (lod1) only")
    p.add_argument("--far-merge-dist", type=float, default=0.0, help="Optional vertex weld distance for FAR (lod2) only")
    p.add_argument("--far-remesh-voxel", action="store_true", help="Fuse multi-shell meshes into one watertight silhouette for FAR (lod2) via VOXEL Remesh before collapse decimate (strips UVs/weights)")
    p.add_argument("--far-voxel-size-ratio", type=float, default=0.015, help="Voxel size relative to bbox diagonal for FAR (lod2)")
    p.add_argument("--box-uv", action="store_true")
    return p.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    src = args.input.resolve()
    out_dir = args.out_dir.resolve()
    blender = args.blender.resolve()
    if not src.exists():
        raise SystemExit(f"Input not found: {src}")
    if not blender.exists():
        raise SystemExit(f"Blender executable not found: {blender}")
    if not RETOPO_SCRIPT.exists():
        raise SystemExit(f"Missing retopo owner script: {RETOPO_SCRIPT}")

    specs = build_lod_specs(args.near, args.mid, args.far)
    out_dir.mkdir(parents=True, exist_ok=True)
    stem = src.stem
    root_sha256 = _sha256_file(src)
    tiers = []
    all_pass = True

    for spec in specs:
        tier = str(spec["tier"])
        target = int(spec["targetTris"])  # type: ignore[arg-type]
        out_glb = out_dir / f"{stem}-{tier}.glb"
        receipt_path = out_dir / f"{stem}-{tier}-receipt.json"
        tier_merge_dist = (
            args.mid_merge_dist
            if tier == "lod1"
            else args.far_merge_dist
            if tier == "lod2"
            else 0.0
        )
        cmd = [
            str(blender),
            "--background",
            "--python",
            str(RETOPO_SCRIPT),
            "--",
            "--input", str(src),
            "--output", str(out_glb),
            "--target-tris", str(target),
            "--planar-deg", str(args.planar_deg),
            "--merge-dist", str(tier_merge_dist),
            "--receipt", str(receipt_path),
        ]
        if tier == "lod2" and args.far_remesh_voxel:
            cmd.extend(["--remesh-voxel", "--voxel-size-ratio", str(args.far_voxel_size_ratio)])
        if args.box_uv:
            cmd.append("--box-uv")
        proc = subprocess.run(cmd, check=False, capture_output=True, text=True)
        if not receipt_path.exists():
            raise SystemExit(f"LOD {tier} failed (rc={proc.returncode}): {proc.stderr[-500:]}")
        receipt = json.loads(receipt_path.read_text(encoding="utf-8"))
        all_pass = all_pass and bool(receipt.get("pass"))
        tiers.append({
            **spec,
            "glbPath": str(out_glb),
            "glbSha256": receipt["outputSha256"],
            "glbBytes": receipt["outputBytes"],
            "reimportedTris": receipt["reimportedTris"],
            "uvLayersAfter": receipt["uvLayersAfter"],
            "reductionPct": receipt["reductionPct"],
            "withinBudget": receipt["withinBudget"],
            "remeshVoxel": bool(receipt.get("remeshVoxel", False)),
            "uvsAndWeightsStripped": bool(receipt.get("uvsAndWeightsStripped", False)),
            "pass": receipt["pass"],
            "receiptPath": str(receipt_path),
        })

    manifest = {
        "schema": "atlas.lod-chain-manifest.v1",
        "rootPath": str(src),
        "rootSha256": root_sha256,
        "rootBytes": src.stat().st_size,
        "tierCount": len(tiers),
        "allPass": all_pass,
        "tiers": tiers,
    }
    manifest_path = out_dir / f"{stem}-lod-manifest.json"
    manifest_path.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(json.dumps(manifest, indent=2))
    return 0 if all_pass else 2


if __name__ == "__main__":
    raise SystemExit(main())
