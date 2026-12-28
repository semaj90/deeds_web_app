"""Headless Blender 5.0.1 smoke test: UV-mapped textured room + physics metadata extras -> GLB -> re-import readback.

Run from repo root:
  & "C:/Program Files/Blender Foundation/Blender 5.0/blender.exe" --background --python scripts/blender/smoke_blender5_bsp_uv_glb.py

Writes strictly to `.tmp/blender5-smoke/` (gitignored). Zero DB writes.
Note: glTF 2.0 preserves custom `physics_weight_kg` / `static_collider` / `friction` extras for downstream
validation; it does NOT export an active rigid-body simulation engine.
"""
import json
import sys
from pathlib import Path

import bpy

OUT_DIR = Path(__file__).resolve().parents[2] / ".tmp" / "blender5-smoke"
OUT_DIR.mkdir(parents=True, exist_ok=True)
GLB_PATH = OUT_DIR / "bsp_room_uv_smoke.glb"
RECEIPT_PATH = OUT_DIR / "receipt.json"

bpy.ops.wm.read_factory_settings(use_empty=True)

# Build a deterministic 2-object BSP test scene: floor slab + UV-mapped textured crate.
bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0.0, 0.0, -0.1))
floor = bpy.context.active_object
floor.name = "bsp_floor"
floor.scale = (12.0, 12.0, 0.2)
bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
floor["physics_weight_kg"] = 0.0
floor["static_collider"] = True
floor["friction"] = 0.75
floor["illustrative"] = True

bpy.ops.mesh.primitive_cube_add(size=1.0, location=(1.5, -2.0, 0.5))
crate = bpy.context.active_object
crate.name = "bsp_crate_uv"
crate["physics_weight_kg"] = 32.5
crate["static_collider"] = False
crate["friction"] = 0.62
crate["illustrative"] = True

# Explicit Smart UV unwrap check on the crate mesh.
bpy.ops.object.select_all(action="DESELECT")
crate.select_set(True)
bpy.context.view_layer.objects.active = crate
bpy.ops.object.mode_set(mode="EDIT")
bpy.ops.mesh.select_all(action="SELECT")
bpy.ops.uv.smart_project(angle_limit=1.15, island_margin=0.02)
bpy.ops.object.mode_set(mode="OBJECT")

# Deterministic 8x8 RGBA checkerboard image packed into the material -> GLB embedded texture.
img = bpy.data.images.new("bsp_uv_checker_8x8", width=8, height=8, alpha=True)
pixels = []
for y in range(8):
    for x in range(8):
        if (x + y) % 2 == 0:
            pixels.extend([0.72, 0.35, 0.22, 1.0])
        else:
            pixels.extend([0.96, 0.94, 0.89, 1.0])
img.pixels[:] = pixels
img.pack()

mat = bpy.data.materials.new("mat_bsp_crate_uv")
mat.use_nodes = True
bsdf = mat.node_tree.nodes.get("Principled BSDF")
tex_node = mat.node_tree.nodes.new("ShaderNodeTexImage")
tex_node.image = img
mat.node_tree.links.new(bsdf.inputs["Base Color"], tex_node.outputs["Color"])
crate.data.materials.append(mat)

# Record source metrics before export.
src_stats = {}
for obj in (floor, crate):
    src_stats[obj.name] = {
        "verts": len(obj.data.vertices),
        "tris": sum(max(0, len(p.vertices) - 2) for p in obj.data.polygons),
        "uv_layers": len(obj.data.uv_layers),
        "physics_weight_kg": float(obj["physics_weight_kg"]),
        "static_collider": bool(obj["static_collider"]),
    }

bpy.ops.export_scene.gltf(
    filepath=str(GLB_PATH),
    export_format="GLB",
    export_yup=True,
    export_apply=True,
    export_extras=True,
)

# Independent readback in a completely blank scene.
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=str(GLB_PATH))

imported = {}
for obj in bpy.context.scene.objects:
    if obj.type != "MESH":
        continue
    mesh = obj.data
    imported[obj.name] = {
        "verts": len(mesh.vertices),
        "tris": sum(max(0, len(p.vertices) - 2) for p in mesh.polygons),
        "uv_layers": len(mesh.uv_layers),
        "materials": len(mesh.materials),
        "physics_weight_kg": float(obj.get("physics_weight_kg", -1.0)),
        "static_collider": bool(obj.get("static_collider", False)),
        "friction": float(obj.get("friction", -1.0)),
    }

ok = (
    set(imported.keys()) == {"bsp_floor", "bsp_crate_uv"}
    and imported["bsp_crate_uv"]["uv_layers"] >= 1
    and imported["bsp_crate_uv"]["tris"] == src_stats["bsp_crate_uv"]["tris"]
    and imported["bsp_crate_uv"]["physics_weight_kg"] == 32.5
    and imported["bsp_floor"]["static_collider"] is True
    and imported["bsp_crate_uv"]["materials"] >= 1
)

receipt = {
    "schema": "atlas.blender5-bsp-uv-glb-smoke.v1",
    "blender_version": bpy.app.version_string,
    "glb_path": str(GLB_PATH),
    "glb_bytes": GLB_PATH.stat().st_size,
    "images_after_reimport": len(bpy.data.images),
    "source": src_stats,
    "imported": imported,
    "pass": ok,
    "runtime_physics_engine": "NONE_METADATA_EXTRAS_ONLY",
}
RECEIPT_PATH.write_text(json.dumps(receipt, indent=2), encoding="utf-8")
print(json.dumps(receipt, indent=2))
sys.exit(0 if ok else 1)
