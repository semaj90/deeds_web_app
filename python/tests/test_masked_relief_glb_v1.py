from __future__ import annotations

import io
import json
import struct
from pathlib import Path

import numpy as np
import pytest
from PIL import Image

from atlas_spatial.masked_relief_glb_v1 import (
    build_figure_ci4_tiles,
    build_masked_relief_geometry,
    build_pii_filler_relief_glb,
    build_relief_lod_bundle,
    build_relief_variants,
    load_depth,
    main,
    pack_glb_v2,
    quantize_palette_rgba16_be,
)


def test_depth_jump_cuts_triangles_and_excludes_unmasked_pixels():
    mask = np.zeros((10, 10), dtype=bool)
    mask[2:8, 2:8] = True
    depth = np.zeros((10, 10), dtype=np.uint8)
    depth[2:8, 2:5] = 20
    depth[2:8, 5:8] = 240  # cliff jump between col 4 and col 5

    pos_cut, uvs_cut, idx_cut = build_masked_relief_geometry(mask, depth, step=1, jump_threshold=0.08)
    pos_raw, _, idx_raw = build_masked_relief_geometry(mask, depth, step=1, jump_threshold=2.0)

    assert len(pos_cut) == int(mask.sum())
    assert uvs_cut.shape == (len(pos_cut), 2)
    assert len(idx_cut) < len(idx_raw)


@pytest.mark.parametrize("step", [1, 2, 4, 8])
@pytest.mark.parametrize("camera", [None, (40.0, 40.0, 20.0, 20.0)])
def test_coarse_triangles_never_cover_a_single_pixel_mask_hole(step, camera):
    mask = np.ones((40, 40), dtype=bool)
    hole = (17, 17)
    mask[hole] = False
    depth = np.full((40, 40), 2.0, dtype=np.float32)

    positions, uvs, indices = build_masked_relief_geometry(
        mask, depth, step=step, jump_threshold=0.25, camera=camera
    )

    source_xy = np.column_stack((uvs[:, 0] * 39, uvs[:, 1] * 39))
    point = np.asarray([hole[1], hole[0]], dtype=np.float64)

    def contains(triangle: np.ndarray) -> bool:
        a, b, c = triangle.astype(np.float64)
        cross = lambda p, q: (q[0] - p[0]) * (point[1] - p[1]) - (q[1] - p[1]) * (point[0] - p[0])
        signs = (cross(a, b), cross(b, c), cross(c, a))
        return all(value >= -1e-6 for value in signs) or all(value <= 1e-6 for value in signs)

    triangles = indices.reshape(-1, 3)
    assert len(triangles) > 0
    assert not any(contains(source_xy[triangle]) for triangle in triangles)


def test_quantize_and_pack_glb_v2_and_lod_bundle(tmp_path: Path):
    rgb = np.zeros((32, 32, 3), dtype=np.uint8)
    rgb[:, :16] = [255, 0, 0]
    rgb[:, 16:] = [0, 0, 255]
    mask = np.zeros((32, 32), dtype=np.uint8)
    mask[4:28, 4:28] = 255
    depth = np.tile(np.linspace(0, 255, 32, dtype=np.uint8), (32, 1))

    hex_pal, tlut = quantize_palette_rgba16_be(rgb, colors=16)
    assert len(hex_pal) == 16
    assert len(tlut) == 32

    rp, mp, dp = tmp_path / "rgb.png", tmp_path / "mask.png", tmp_path / "depth.png"
    Image.fromarray(rgb).save(rp)
    Image.fromarray(mask).save(mp)
    Image.fromarray(depth).save(dp)

    manifest = build_relief_lod_bundle(rp, mp, dp, tmp_path / "out", steps=(1, 2, 4))
    assert manifest["fitsN64TmemWith64x64Ci4"] is True
    verts = [l["vertices"] for l in manifest["lods"]]
    assert verts[0] > verts[1] > verts[2]

    glb = (tmp_path / "out" / "relief-lod0.glb").read_bytes()
    magic, version, length = struct.unpack_from("<4sII", glb, 0)
    assert magic == b"glTF"
    assert version == 2
    assert length == len(glb)


def test_pii_filler_relief_glb_embeds_no_source_rgb(tmp_path: Path):
    mask = np.zeros((32, 32), dtype=np.uint8)
    mask[6:26, 8:24] = 255
    depth = np.tile(np.linspace(20, 220, 32, dtype=np.uint8), (32, 1))
    mp, dp = tmp_path / "mask.png", tmp_path / "depth.png"
    out = tmp_path / "pii-filler.glb"
    Image.fromarray(mask).save(mp)
    Image.fromarray(depth).save(dp)

    meta = build_pii_filler_relief_glb(
        mp, dp, out, step=2, depth_blur_radius=3.0, jump_threshold=0.2
    )
    assert meta["piiRedacted"] is True
    assert meta["sourceRgbEmbedded"] is False
    assert meta["canonicalEvidence"] is False
    assert meta["vertices"] > 0
    assert meta["triangles"] > 0
    glb = out.read_bytes()
    magic, version, length = struct.unpack_from("<4sII", glb, 0)
    assert magic == b"glTF" and version == 2 and length == len(glb)


def test_figure_ci4_tiles_keep_rare_colour_ignore_background_and_fit_tmem():
    rgb = np.zeros((100, 120, 3), dtype=np.uint8)
    rgb[:] = [0, 255, 0]  # background must never reach the palette
    mask = np.zeros((100, 120), dtype=bool)
    mask[10:90, 30:70] = True
    ramp = np.linspace(0, 255, 80, dtype=np.uint8)
    rgb[10:90, 30:70] = np.stack([ramp // 4, ramp // 4, ramp], axis=-1)[:, None, :]
    rgb[12:18, 32:38] = [200, 120, 90]  # about 1% of the figure

    atlas = build_figure_ci4_tiles(rgb, mask, grid=(2, 2))

    assert atlas["bbox"] == (30, 10, 70, 90)
    assert len(atlas["tiles"]) == 4 and len(atlas["tlut"]) == 32
    assert all(len(t["ci4"]) == 2048 for t in atlas["tiles"])
    pal = np.asarray([[int(h[i : i + 2], 16) for i in (1, 3, 5)] for h in atlas["paletteHex"]])
    assert np.abs(pal - [200, 120, 90]).sum(axis=1).min() < 24
    assert np.abs(pal - [0, 255, 0]).sum(axis=1).min() > 100


def _read_glb(path: Path) -> tuple[dict, bytes]:
    data = path.read_bytes()
    assert struct.unpack_from("<4sII", data, 0) == (b"glTF", 2, len(data))
    json_len = struct.unpack_from("<I", data, 12)[0]
    return json.loads(data[20 : 20 + json_len]), data[28 + json_len :]


def _write_inputs(tmp_path: Path) -> tuple[Path, Path, Path]:
    rgb = np.zeros((48, 64, 3), dtype=np.uint8)
    rgb[:] = [0, 255, 0]  # background must never be embedded
    rgb[8:40, 16:48] = [200, 40, 40]
    mask = np.zeros((48, 64), dtype=np.uint8)
    mask[8:40, 16:48] = 255
    depth = np.tile(np.linspace(1000, 60000, 64).astype(np.uint16), (48, 1))
    paths = tmp_path / "rgb.png", tmp_path / "mask.png", tmp_path / "depth.png"
    for array, path in zip((rgb, mask, depth), paths):
        Image.fromarray(array).save(path)
    return paths


def test_load_depth_keeps_16_bit_range_resizes_and_inverts(tmp_path: Path):
    depth = np.tile(np.linspace(1000, 60000, 32).astype(np.uint16), (24, 1))
    path = tmp_path / "depth.png"
    Image.fromarray(depth).save(path)

    loaded = load_depth(path)
    assert np.array_equal(loaded, depth.astype(np.float32))
    assert load_depth(path, size=(64, 48)).shape == (48, 64)
    assert np.array_equal(load_depth(path, invert=True), -loaded)
    np.save(tmp_path / "depth.npy", depth.astype(np.float32))
    assert np.array_equal(load_depth(tmp_path / "depth.npy"), loaded)
    with pytest.raises(ValueError, match="aspect"):
        load_depth(path, size=(48, 48))
    np.save(tmp_path / "bad.npy", np.full((4, 4), np.nan))
    with pytest.raises(ValueError, match="NaN"):
        load_depth(tmp_path / "bad.npy")


def test_relief_variants_are_textured_measured_and_share_one_frame(tmp_path: Path):
    rp, mp, dp = _write_inputs(tmp_path)
    variants = (("source", 1, None), ("near", 2, 16), ("far", 4, 8))
    manifest = build_relief_variants(rp, mp, dp, tmp_path / "out", variants=variants, jump_threshold=0.5)

    rows = manifest["variants"]
    assert [v["textureSize"] for v in rows] == [[32, 32], [16, 16], [8, 8]]
    assert rows[0]["vertices"] == 32 * 32 and rows[0]["triangles"] == 31 * 31 * 2
    assert rows[0]["vertices"] > rows[1]["vertices"] > rows[2]["vertices"]

    bounds = []
    for row in rows:
        gltf, blob = _read_glb(Path(row["glbPath"]))
        position, uv = gltf["accessors"][0], gltf["accessors"][1]
        bounds.append(position["min"][:2])
        view = gltf["bufferViews"][uv["bufferView"]]
        uvs = np.frombuffer(blob, "<f4", uv["count"] * 2, view["byteOffset"])
        assert uvs.min() >= 0.0 and uvs.max() <= 1.0
        image = gltf["bufferViews"][gltf["images"][0]["bufferView"]]
        png = blob[image["byteOffset"] : image["byteOffset"] + image["byteLength"]]
        texture = np.asarray(Image.open(io.BytesIO(png)))
        assert np.all(texture == [200, 40, 40])
    # A coarse grid may stop up to step-1 pixels short of the mask edge (2/width units per pixel).
    assert np.abs(np.asarray(bounds) - bounds[0]).max() <= 3 * 2 / 64 + 1e-6


def test_cli_writes_variants_and_rejects_mismatched_mask(tmp_path: Path, capsys):
    rp, mp, dp = _write_inputs(tmp_path)
    args = ["--rgb", str(rp), "--mask", str(mp), "--depth", str(dp), "--jump-threshold", "0.5"]

    assert main([*args, "--out", str(tmp_path / "cli")]) == 0
    assert [v["name"] for v in json.loads(capsys.readouterr().out)["variants"]] == ["source", "near", "mid", "far"]
    assert (tmp_path / "cli" / "variants.json").is_file()

    Image.fromarray(np.full((10, 10), 255, dtype=np.uint8)).save(mp)
    with pytest.raises(SystemExit) as exit_info:
        main([*args, "--out", str(tmp_path / "bad")])
    assert exit_info.value.code == 2
    assert not (tmp_path / "bad").exists()


def test_camera_mode_back_projects_pixel_centres_and_cuts_relative_jumps():
    mask = np.ones((4, 6), dtype=bool)
    depth = np.full((4, 6), 2.0)
    depth[:, 3:] = 4.0  # a 100 % jump
    depth[0, 0] = 0.0  # no reading
    pos, _, idx = build_masked_relief_geometry(mask, depth, step=1, camera=(10.0, 20.0, 3.0, 2.0))

    assert len(pos) == 23
    stray = depth.copy()
    stray[3, 5] = 40.0  # one far rim pixel: no triangle reaches it
    trimmed, trimmed_uv, trimmed_idx = build_masked_relief_geometry(mask, stray, step=1, camera=(10.0, 20.0, 3.0, 2.0))
    assert len(trimmed) == len(trimmed_uv) == 22 and trimmed_idx.max() == 21
    assert trimmed[:, 2].min() == -4.0
    # Pixel (row 0, col 1) sampled at its centre: x = (1.5-3)*2/10, y = (2-0.5)*2/20.
    np.testing.assert_allclose(pos[0], [-0.3, 0.15, -2.0], rtol=1e-6)
    assert all(len({float(pos[i][2]) for i in tri}) == 1 for tri in idx.reshape(-1, 3))
    # Winding faces the camera at the origin, as in the default mode.
    a, b, c = pos[idx[:3]]
    assert np.cross(b - a, c - a)[2] > 0


def test_camera_mode_cli_scales_depth_and_rejects_bad_input(tmp_path: Path, capsys):
    rp, mp, dp = _write_inputs(tmp_path)
    Image.fromarray(np.full((48, 64), 3000, dtype=np.uint16)).save(dp)
    args = ["--rgb", str(rp), "--mask", str(mp), "--depth", str(dp), "--camera", "50", "50", "32", "24"]

    assert main([*args, "--depth-unit", "0.001", "--out", str(tmp_path / "cam")]) == 0
    manifest = json.loads(capsys.readouterr().out)
    assert manifest["camera"] == [50.0, 50.0, 32.0, 24.0] and manifest["depthUnit"] == 0.001
    gltf, _ = _read_glb(Path(manifest["variants"][0]["glbPath"]))
    np.testing.assert_allclose(gltf["accessors"][0]["max"][2], -3.0)
    np.testing.assert_allclose(gltf["accessors"][0]["min"][0], (16.5 - 32) * 3 / 50, rtol=1e-6)

    for extra in (["--invert-depth"], ["--depth-unit", "0"]):
        with pytest.raises(SystemExit) as exit_info:
            main([*args, *extra, "--out", str(tmp_path / "bad")])
        assert exit_info.value.code == 2
    assert not (tmp_path / "bad").exists()
