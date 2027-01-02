"""Headless Blender 5.0 script compiling an original Jester proxy head GLB with 5 facial shape keys.

Shape keys match `sveltekit-frontend/src/lib/reconstruction/facial-morph-driver-v1.ts`:
  - blinkLeft
  - blinkRight
  - mouthOpen
  - smile
  - browRaise

Usage:
  & "C:\\Program Files\\Blender Foundation\\Blender 5.0\\blender.exe" --background --factory-startup ^
    --python scripts/blender/compile_jester_morph_glb_v1.py -- ^
    --output sveltekit-frontend/static/parent-atlas/jester-morph-v1/jester-head.glb
"""
from __future__ import annotations

import sys
from pathlib import Path

import bpy


def _parse_output() -> Path:
    argv = sys.argv
    args = argv[argv.index("--") + 1 :] if "--" in argv else []
    if "--output" in args:
        return Path(args[args.index("--output") + 1])
    return Path("sveltekit-frontend/static/parent-atlas/jester-morph-v1/jester-head.glb")


def main() -> None:
    output = _parse_output()
    bpy.ops.wm.read_factory_settings(use_empty=True)

    # Create stylized low-poly Jester proxy head (16x12 UV sphere, ~180 verts)
    bpy.ops.mesh.primitive_uv_sphere_add(segments=16, ring_count=12, radius=0.16, location=(0.0, 0.0, 0.0))
    head = bpy.context.active_object
    head.name = "jester_head"
    head["atlas_source_mesh"] = "jester_head"
    head["atlas_provenance"] = "DEMONSTRATIVE_ONLY"

    # Assign a warm demonstrative material
    mat = bpy.data.materials.new(name="jester_skin_v1")
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf is not None:
        bsdf.inputs["Base Color"].default_value = (0.85, 0.72, 0.62, 1.0)
        bsdf.inputs["Roughness"].default_value = 0.65
    head.data.materials.append(mat)

    # Basis shape key (rest pose)
    basis = head.shape_key_add(name="Basis", from_mix=False)
    coords = [v.co.copy() for v in basis.data]

    def add_key(name: str, delta_fn) -> None:
        key = head.shape_key_add(name=name, from_mix=False)
        for i, co in enumerate(coords):
            dx, dy, dz = delta_fn(co.x, co.y, co.z)
            key.data[i].co.x = co.x + dx
            key.data[i].co.y = co.y + dy
            key.data[i].co.z = co.z + dz
        key.value = 0.0

    # Blender coordinates: +X right, -Y forward (front of face), +Z up
    add_key("blinkLeft", lambda x, y, z: (0.0, 0.0, -0.018) if (y < -0.08 and x < -0.02 and z > 0.01 and z < 0.09) else (0.0, 0.0, 0.0))
    add_key("blinkRight", lambda x, y, z: (0.0, 0.0, -0.018) if (y < -0.08 and x > 0.02 and z > 0.01 and z < 0.09) else (0.0, 0.0, 0.0))
    add_key("mouthOpen", lambda x, y, z: (0.0, -0.008, -0.028) if (y < -0.08 and abs(x) < 0.07 and z < -0.03 and z > -0.11) else (0.0, 0.0, 0.0))
    add_key("smile", lambda x, y, z: (0.012 * (1.0 if x > 0 else -1.0), -0.004, 0.018) if (y < -0.07 and abs(x) > 0.02 and abs(x) < 0.11 and z < -0.01 and z > -0.09) else (0.0, 0.0, 0.0))
    add_key("browRaise", lambda x, y, z: (0.0, 0.0, 0.020) if (y < -0.07 and abs(x) < 0.10 and z > 0.06 and z < 0.13) else (0.0, 0.0, 0.0))

    output.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=str(output),
        export_format="GLB",
        export_apply=False,
        export_morph=True,
        export_morph_normal=True,
        export_yup=True,
    )
    print(f"EXPORTED_JESTER_MORPH_GLB: {output} ({output.stat().st_size} bytes, {len(head.data.shape_keys.key_blocks) - 1} shape keys)")


if __name__ == "__main__":
    main()
