from __future__ import annotations

import struct
from pathlib import Path

import numpy as np
from PIL import Image

from atlas_spatial.masked_relief_glb_v1 import (
    build_figure_ci4_tiles,
    build_masked_relief_geometry,
    build_pii_filler_relief_glb,
    build_relief_lod_bundle,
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
