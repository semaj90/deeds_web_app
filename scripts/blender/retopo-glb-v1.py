"""Headless Blender 5.0.1 mesh decimation / retopology helper (v1).

Takes a high-poly `.obj` / `.glb` / `.gltf` / `.fbx` / `.stl` / `.ply` asset (e.g., raw TRELLIS
or courtroom scans), reduces it toward `--target-tris`, optionally adds clean Smart UV projection
if missing, exports a binary `.glb`, re-imports to verify true exported triangle/vertex counts,
and writes a SHA-256 JSON receipt.

Never modifies the input file. Uses Blender 5.0.1 API (`wm.obj_import`, no `Material.use_nodes`).

Usage:
  blender --background --python scripts/blender/retopo-glb-v1.py -- \
    --input path/to/high.obj --output .tmp/blender-retopo/low.glb \
    --target-tris 2000 --receipt .tmp/blender-retopo/receipt.json \
    [--planar-deg 0] [--merge-dist 0.0] [--box-uv]
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import sys
from pathlib import Path


def compute_decimate_ratio(tris_before: int, target_tris: int) -> float:
    """Pure helper: return Blender COLLAPSE decimate ratio in [0.005, 1.0]."""
    if tris_before <= 0 or target_tris <= 0 or target_tris >= tris_before:
        return 1.0
    return max(0.005, min(1.0, float(target_tris) / float(tris_before)))


def parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Headless Blender 5.0.1 decimation to GLB")
    parser.add_argument("--input", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--receipt", required=True, type=Path)
    parser.add_argument("--target-tris", required=True, type=int)
    parser.add_argument("--planar-deg", type=float, default=0.0)
    parser.add_argument("--merge-dist", type=float, default=0.0)
    parser.add_argument("--box-uv", action="store_true")
    parser.add_argument("--tolerance", type=float, default=1.10)
    return parser.parse_args(argv)


def _sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def _scene_mesh_stats(bpy_mod) -> tuple[int, int, int, int]:
    """Return (mesh_count, total_tris, total_verts, uv_layers)."""
    mesh_objs = [o for o in bpy_mod.context.scene.objects if o.type == "MESH"]
    total_tris = 0
    total_verts = 0
    uv_layers = 0
    depsgraph = bpy_mod.context.evaluated_depsgraph_get()
    for obj in mesh_objs:
        ev = obj.evaluated_get(depsgraph)
        me = ev.to_mesh()
        me.calc_loop_triangles()
        total_tris += len(me.loop_triangles)
        total_verts += len(me.vertices)
        uv_layers += len(me.uv_layers)
        ev.to_mesh_clear()
    return len(mesh_objs), total_tris, total_verts, uv_layers


def _import_asset(bpy_mod, src: Path) -> None:
    ext = src.suffix.lower()
    if ext == ".obj":
        bpy_mod.ops.wm.obj_import(filepath=str(src))
    elif ext in (".glb", ".gltf"):
        bpy_mod.ops.import_scene.gltf(filepath=str(src))
    elif ext == ".fbx":
        bpy_mod.ops.import_scene.fbx(filepath=str(src))
    elif ext == ".ply":
        bpy_mod.ops.wm.ply_import(filepath=str(src))
    elif ext == ".stl":
        bpy_mod.ops.wm.stl_import(filepath=str(src))
    else:
        raise ValueError(f"Unsupported 3D input extension: {ext}")


def main() -> int:
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    args = parse_args(argv)
    if args.target_tris <= 0:
        raise SystemExit("--target-tris must be positive")
    src = args.input.resolve()
    if not src.exists():
        raise SystemExit(f"Input file not found: {src}")
    out_glb = args.output.resolve()
    receipt_path = args.receipt.resolve()
    out_glb.parent.mkdir(parents=True, exist_ok=True)
    receipt_path.parent.mkdir(parents=True, exist_ok=True)

    import bpy  # type: ignore

    bpy.ops.wm.read_factory_settings(use_empty=True)
    _import_asset(bpy, src)

    mesh_objs = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    if not mesh_objs:
        raise SystemExit("Imported scene contains zero mesh objects")

    bpy.ops.object.select_all(action="DESELECT")
    for obj in mesh_objs:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = mesh_objs[0]
    if len(mesh_objs) > 1:
        bpy.ops.object.join()
    target_obj = bpy.context.view_layer.objects.active
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)

    _, tris_before, verts_before, uvs_before = _scene_mesh_stats(bpy)

    if args.merge_dist > 0.0:
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.select_all(action="SELECT")
        bpy.ops.mesh.remove_doubles(threshold=args.merge_dist)
        bpy.ops.object.mode_set(mode="OBJECT")

    if args.planar_deg > 0.0:
        plan_mod = target_obj.modifiers.new(name="AtlasPlanarDissolve", type="DECIMATE")
        plan_mod.decimate_type = "DISSOLVE"
        plan_mod.angle_limit = math.radians(args.planar_deg)
        bpy.ops.object.modifier_apply(modifier=plan_mod.name)

    _, tris_mid, _, _ = _scene_mesh_stats(bpy)
    ratio = compute_decimate_ratio(tris_mid, args.target_tris)
    if ratio < 1.0:
        dec_mod = target_obj.modifiers.new(name="AtlasCollapseDecimate", type="DECIMATE")
        dec_mod.decimate_type = "COLLAPSE"
        dec_mod.ratio = ratio
        dec_mod.use_collapse_triangulate = True
        bpy.ops.object.modifier_apply(modifier=dec_mod.name)

    if args.box_uv and len(target_obj.data.uv_layers) == 0:
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.select_all(action="SELECT")
        bpy.ops.uv.smart_project(angle_limit=math.radians(66.0), island_margin=0.02)
        bpy.ops.object.mode_set(mode="OBJECT")

    bpy.ops.object.select_all(action="DESELECT")
    target_obj.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=str(out_glb),
        export_format="GLB",
        use_selection=True,
        export_apply=True,
    )

    # Independent re-import round-trip check
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(out_glb))
    mesh_count_after, reimported_tris, reimported_verts, uvs_after = _scene_mesh_stats(bpy)

    within_budget = reimported_tris <= int(math.ceil(args.target_tris * args.tolerance))
    receipt = {
        "schema": "atlas.blender-retopo-receipt.v1",
        "blenderVersion": bpy.app.version_string,
        "inputPath": str(src),
        "inputSha256": _sha256_file(src),
        "inputBytes": src.stat().st_size,
        "outputPath": str(out_glb),
        "outputSha256": _sha256_file(out_glb),
        "outputBytes": out_glb.stat().st_size,
        "targetTris": args.target_tris,
        "tolerance": args.tolerance,
        "planarDeg": args.planar_deg,
        "mergeDist": args.merge_dist,
        "decimateRatio": round(ratio, 6),
        "trisBefore": tris_before,
        "vertsBefore": verts_before,
        "uvLayersBefore": uvs_before,
        "reimportedMeshes": mesh_count_after,
        "reimportedTris": reimported_tris,
        "reimportedVerts": reimported_verts,
        "uvLayersAfter": uvs_after,
        "reductionPct": round((1.0 - (reimported_tris / tris_before)) * 100.0, 2) if tris_before > 0 else 0.0,
        "withinBudget": within_budget,
        "pass": bool(reimported_tris > 0 and within_budget),
    }
    receipt_path.write_text(json.dumps(receipt, indent=2), encoding="utf-8")
    print(json.dumps(receipt, indent=2))
    return 0 if receipt["pass"] else 2


if __name__ == "__main__":
    raise SystemExit(main())
