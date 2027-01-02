"""Bake a synthetic 8-direction sprite set through the installed Pixel Art Rendering add-on.

Run with Blender 5.0.1:
  blender --background street_fixture.blend --python bake_snes_pixel_sprites_v1.py -- \
    --source-object car-red --output-dir .tmp/pixel-addon-sprites

The source .blend is read-only. The script writes only PNG sprites and a checksum manifest.
"""
import addon_utils
import argparse
import hashlib
import json
import math
from pathlib import Path
import sys

import bpy
from mathutils import Vector


ADDON_MODULE = "pixel_art_rendering_v3_2"
ADDON_VERSION = "3.2"


def cli_args():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    parser = argparse.ArgumentParser()
    parser.add_argument("--source-object", default="car-red")
    parser.add_argument("--output-dir", required=True)
    parser.add_argument("--cell-size", type=int, default=64)
    return parser.parse_args(argv)


def sha256(path):
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


args = cli_args()
if bpy.app.version < (5, 0, 0):
    raise RuntimeError("BLENDER_5_REQUIRED:" + bpy.app.version_string)
if args.cell_size < 16 or args.cell_size > 256:
    raise RuntimeError("CELL_SIZE_OUT_OF_RANGE")

addon_utils.enable(ADDON_MODULE, default_set=False, persistent=False)
addon = sys.modules.get(ADDON_MODULE)
if addon is None or tuple(addon.bl_info.get("version", ())) != (3, 2):
    raise RuntimeError("PIXEL_ADDON_VERSION_MISMATCH")

source_path = Path(bpy.data.filepath).resolve()
if not source_path.is_file():
    raise RuntimeError("SOURCE_BLEND_REQUIRED")
out_dir = Path(args.output_dir).resolve()
sprites_dir = out_dir / "sprites"
sprites_dir.mkdir(parents=True, exist_ok=True)

source_root = bpy.data.objects.get(args.source_object)
if source_root is None:
    raise RuntimeError("SOURCE_OBJECT_NOT_FOUND:" + args.source_object)
source_objects = [source_root, *source_root.children_recursive]
mesh_objects = [obj for obj in source_objects if obj.type == "MESH"]
if not mesh_objects:
    raise RuntimeError("SOURCE_OBJECT_HAS_NO_MESHES")

# Apply the add-on's own scene setup and pixel material to the isolated scene copy.
if "FINISHED" not in bpy.ops.render.render_settings():
    raise RuntimeError("PIXEL_ADDON_RENDER_SETTINGS_FAILED")
if "FINISHED" not in bpy.ops.render.single_material():
    raise RuntimeError("PIXEL_ADDON_MATERIAL_FAILED")
pixel_material = bpy.data.materials.get("PixelArt_Simple")
if pixel_material is None:
    raise RuntimeError("PIXEL_ADDON_MATERIAL_MISSING")
for obj in mesh_objects:
    obj.data.materials.clear()
    obj.data.materials.append(pixel_material)

scene = bpy.context.scene
scene.render.resolution_x = args.cell_size
scene.render.resolution_y = args.cell_size
scene.render.resolution_percentage = 100
# The add-on enables Freestyle, but the supplied scene has no Freestyle LineStyle datablock.
# The sprite material already supplies the pixel treatment, so keep the headless bake clean.
scene.render.use_freestyle = False
scene.render.image_settings.file_format = "PNG"
scene.render.image_settings.color_mode = "RGBA"
scene.render.image_settings.color_depth = "8"
scene.render.film_transparent = True
scene.render.filter_size = 0.0
scene.view_settings.view_transform = "Standard"
scene.view_settings.exposure = 0.0
scene.view_settings.gamma = 1.0

if scene.world is None:
    scene.world = bpy.data.worlds.new("PixelSpriteWorld")
scene.world.use_nodes = True
background = scene.world.node_tree.nodes.get("Background")
if background is None:
    raise RuntimeError("WORLD_BACKGROUND_NODE_MISSING")

old_hide = {obj.name: obj.hide_render for obj in scene.objects}
for obj in scene.objects:
    obj.hide_render = obj not in source_objects

corners = [obj.matrix_world @ Vector(corner) for obj in mesh_objects for corner in obj.bound_box]
minimum = Vector(tuple(min(point[i] for point in corners) for i in range(3)))
maximum = Vector(tuple(max(point[i] for point in corners) for i in range(3)))
center = (minimum + maximum) * 0.5
extent = max(maximum[i] - minimum[i] for i in range(3))
if not math.isfinite(extent) or extent <= 0:
    raise RuntimeError("SOURCE_BOUNDS_INVALID")

camera_data = bpy.data.cameras.new("PixelSpriteOrtho")
camera_data.type = "ORTHO"
camera_data.ortho_scale = extent * 1.35
camera = bpy.data.objects.new("PixelSpriteOrtho", camera_data)
scene.collection.objects.link(camera)
scene.camera = camera

sun_data = bpy.data.lights.new("PixelSpriteSun", "SUN")
sun_data.angle = math.radians(12)
sun = bpy.data.objects.new("PixelSpriteSun", sun_data)
scene.collection.objects.link(sun)
sun.rotation_euler = Vector((-3.0, 4.0, -7.0)).to_track_quat("-Z", "Y").to_euler()

profiles = [
    {"id": "dawn", "world": (0.23, 0.12, 0.07), "strength": 0.50, "sun": (1.0, 0.65, 0.38), "energy": 1.6},
    {"id": "day", "world": (0.33, 0.48, 0.68), "strength": 0.70, "sun": (1.0, 0.93, 0.80), "energy": 2.8},
    {"id": "night", "world": (0.025, 0.045, 0.12), "strength": 0.40, "sun": (0.40, 0.58, 1.0), "energy": 0.55},
]
manifest = {
    "schema": "atlas.synthetic-addon-sprite-bake.v1",
    "canonicalAuthority": False,
    "sourceClass": "SYNTHETIC_FIXTURE",
    "sourceBlend": source_path.name,
    "sourceBlendSha256": sha256(source_path),
    "sourceObjectId": source_root.name,
    "blenderVersion": bpy.app.version_string,
    "addon": {"module": ADDON_MODULE, "version": ADDON_VERSION, "material": pixel_material.name},
    "cellPixels": [args.cell_size, args.cell_size],
    "cameraProjection": "orthographic",
    "profileParameters": [],
    "frames": [],
}

for row, profile in enumerate(profiles):
    background.inputs[0].default_value = (*profile["world"], 1.0)
    background.inputs[1].default_value = profile["strength"]
    sun_data.color = profile["sun"]
    sun_data.energy = profile["energy"]
    manifest["profileParameters"].append({
        "id": profile["id"],
        "worldRgbLinear": list(profile["world"]),
        "worldStrength": profile["strength"],
        "sunRgbLinear": list(profile["sun"]),
        "sunEnergy": profile["energy"],
    })
    for column in range(8):
        azimuth_deg = column * 45
        azimuth = math.radians(azimuth_deg)
        elevation = math.radians(28)
        direction = Vector((math.cos(azimuth) * math.cos(elevation), math.sin(azimuth) * math.cos(elevation), math.sin(elevation)))
        camera.location = center + direction * extent * 3.5
        camera.rotation_euler = (center - camera.location).to_track_quat("-Z", "Y").to_euler()
        scene.render.filepath = str(sprites_dir / f"{profile['id']}_{azimuth_deg:03}.png")
        bpy.ops.render.render(write_still=True)
        image_path = Path(scene.render.filepath)
        manifest["frames"].append({
            "file": str(image_path.relative_to(out_dir)),
            "profileId": profile["id"],
            "row": row,
            "column": column,
            "azimuthDeg": azimuth_deg,
            "sourceObjectId": source_root.name,
            "sha256": sha256(image_path),
        })

for obj in scene.objects:
    if obj.name in old_hide:
        obj.hide_render = old_hide[obj.name]

manifest_path = out_dir / "pixel_addon_bake_manifest.json"
manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
print("PIXEL_ADDON_BAKE_OK", len(manifest["frames"]), bpy.app.version_string, sha256(manifest_path))
