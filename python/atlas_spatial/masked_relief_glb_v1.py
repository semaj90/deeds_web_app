"""Build masked 2.5D depth-relief glTF 2.0 (.glb) meshes + N64 16-color CI4/RGBA16 TLUT.

Pure CPU, zero GPU/DB/LLM calls. Cuts triangles across depth jumps so background
cliffs never stretch across the silhouette, and emits valid binary glTF 2.0 (.glb)
with embedded PNG texture + LOD levels (lod0, lod1, lod2).
"""

from __future__ import annotations

import hashlib
import io
import json
import struct
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image, ImageFilter

N64_TMEM_BYTES = 4096
N64_TLUT_RGBA16_BYTES = 32


def quantize_palette_rgba16_be(rgb: np.ndarray, colors: int = 16) -> tuple[list[str], bytes]:
    """Quantize an RGB uint8 image to <=16 hex colors + big-endian N64 RGBA16 (5-5-5-1, 32 B) TLUT."""
    if colors != 16:
        raise ValueError(f"CI4 palette requires 16 colors, got {colors}")
    pal_img = Image.fromarray(rgb, mode="RGB").quantize(colors=16, method=Image.Quantize.MEDIANCUT)
    raw = pal_img.getpalette() or []
    hex_list: list[str] = []
    tlut = bytearray(N64_TLUT_RGBA16_BYTES)
    for i in range(16):
        r = raw[i * 3] if i * 3 + 2 < len(raw) else 0
        g = raw[i * 3 + 1] if i * 3 + 2 < len(raw) else 0
        b = raw[i * 3 + 2] if i * 3 + 2 < len(raw) else 0
        hex_list.append(f"#{r:02x}{g:02x}{b:02x}")
        r5 = round(r * 31 / 255) & 0x1F
        g5 = round(g * 31 / 255) & 0x1F
        b5 = round(b * 31 / 255) & 0x1F
        word = (r5 << 11) | (g5 << 6) | (b5 << 1) | 1
        struct.pack_into(">H", tlut, i * 2, word)
    return hex_list, bytes(tlut)


def pack_tlut_rgba16_be(palette: np.ndarray) -> bytes:
    """Pack 16 RGB colours into a big-endian N64 RGBA16 (5-5-5-1) TLUT."""
    out = bytearray(N64_TLUT_RGBA16_BYTES)
    for i, rgb in enumerate(palette):
        r5, g5, b5 = (round(int(v) * 31 / 255) & 0x1F for v in rgb)
        struct.pack_into(">H", out, i * 2, (r5 << 11) | (g5 << 6) | (b5 << 1) | 1)
    return bytes(out)


def build_balanced_palette(pixels: np.ndarray, colors: int = 16, iterations: int = 20) -> np.ndarray:
    """Weighted k-means over 5-bit colours, so rare but distinct shades still get a slot.

    Weighting each colour by sqrt(pixel count) keeps a large flat area from taking
    most of the palette. Deterministic. Result is snapped to RGBA16 precision.
    """
    bins, counts = np.unique(pixels.reshape(-1, 3) >> 3, axis=0, return_counts=True)
    pts = bins.astype(np.float64)
    weight = np.sqrt(counts)
    centres = [pts[int(np.argmax(weight))]]
    dist = ((pts - centres[0]) ** 2).sum(axis=1)
    for _ in range(colors - 1):
        centres.append(pts[int(np.argmax(dist * weight))])
        dist = np.minimum(dist, ((pts - centres[-1]) ** 2).sum(axis=1))
    c = np.asarray(centres)
    for _ in range(iterations):
        label = ((pts[:, None, :] - c[None, :, :]) ** 2).sum(axis=-1).argmin(axis=1)
        for k in range(colors):
            pick = label == k
            if pick.any():
                c[k] = (pts[pick] * weight[pick, None]).sum(axis=0) / weight[pick].sum()
    return np.rint(np.rint(c) * 255 / 31).astype(np.uint8)


def _shrink_masked(crop: np.ndarray, weight: np.ndarray, size: int) -> np.ndarray:
    """Mask-weighted downsample with figure colour dilated into empty texels."""

    def shrink(a: np.ndarray) -> np.ndarray:
        return np.asarray(Image.fromarray(a, mode="F").resize((size, size), Image.Resampling.BOX))

    cov = shrink(weight)
    small = np.stack([shrink(crop[..., c] * weight) for c in range(3)], axis=-1)
    filled = cov > 1e-6
    small = np.where(filled[..., None], small / np.maximum(cov, 1e-6)[..., None], 0.0)
    while filled.any() and not filled.all():
        for axis, shift in ((0, 1), (0, -1), (1, 1), (1, -1)):
            moved = np.roll(filled, shift, axis=axis)
            edge = [slice(None), slice(None)]
            edge[axis] = 0 if shift == 1 else -1
            moved[tuple(edge)] = False
            take = moved & ~filled
            small[take] = np.roll(small, shift, axis=axis)[take]
            filled = filled | take
    return small


def build_figure_ci4_tiles(
    rgb: np.ndarray, mask: np.ndarray, grid: tuple[int, int] = (4, 2), size: int = 64
) -> dict[str, Any]:
    """Split the mask bounding box into grid (cols, rows) CI4 tiles sharing one palette."""
    ys, xs = np.nonzero(mask)
    if len(ys) == 0:
        raise ValueError("mask is empty")
    x0, y0, x1, y1 = int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1
    cols, rows = grid
    x_edges = np.linspace(x0, x1, cols + 1).round().astype(int)
    y_edges = np.linspace(y0, y1, rows + 1).round().astype(int)
    palette = build_balanced_palette(rgb[mask])
    pal_f = palette.astype(np.float32)

    tiles: list[dict[str, Any]] = []
    for row in range(rows):
        for col in range(cols):
            ax, bx = int(x_edges[col]), int(x_edges[col + 1])
            ay, by = int(y_edges[row]), int(y_edges[row + 1])
            weight = mask[ay:by, ax:bx].astype(np.float32)
            if weight.size == 0 or not weight.any():
                continue
            small = _shrink_masked(rgb[ay:by, ax:bx].astype(np.float32), weight, size)
            indices = ((small[..., None, :] - pal_f) ** 2).sum(axis=-1).argmin(axis=-1).astype(np.uint8)
            flat = indices.reshape(-1)
            tiles.append(
                {
                    "col": col,
                    "row": row,
                    "bbox": (ax, ay, bx, by),
                    "preview": Image.fromarray(palette[indices], mode="RGB"),
                    "ci4": ((flat[0::2] << 4) | flat[1::2]).astype(np.uint8).tobytes(),
                }
            )
    return {
        "bbox": (x0, y0, x1, y1),
        "xEdges": x_edges,
        "yEdges": y_edges,
        "paletteHex": [f"#{r:02x}{g:02x}{b:02x}" for r, g, b in palette.tolist()],
        "tlut": pack_tlut_rgba16_be(palette),
        "tiles": tiles,
    }


def split_geometry_by_tile(
    positions: np.ndarray, uvs: np.ndarray, indices: np.ndarray, frame: tuple[int, int], atlas: dict[str, Any]
) -> list[tuple[np.ndarray, np.ndarray, np.ndarray, int]]:
    """Group triangles by the tile under their centroid; return per-tile geometry with tile-local UVs.

    Triangles in a tile the mask does not cover are impossible, since every vertex is a masked pixel
    of the bounding box; a centroid that lands in an empty tile falls back to its first vertex's tile.
    """
    height, width = frame
    tri = indices.reshape(-1, 3)
    pix = uvs.astype(np.float64) * [width - 1, height - 1]
    cols = len(atlas["xEdges"]) - 1
    slot = {t["row"] * cols + t["col"]: n for n, t in enumerate(atlas["tiles"])}

    def cell(points: np.ndarray) -> np.ndarray:
        cx = np.clip(np.searchsorted(atlas["xEdges"], points[:, 0], side="right") - 1, 0, cols - 1)
        cy = np.clip(np.searchsorted(atlas["yEdges"], points[:, 1], side="right") - 1, 0, len(atlas["yEdges"]) - 2)
        return cy * cols + cx

    owner = cell(pix[tri].mean(axis=1))
    fallback = cell(pix[tri[:, 0]])
    owner = np.where(np.isin(owner, list(slot)), owner, fallback)

    parts: list[tuple[np.ndarray, np.ndarray, np.ndarray, int]] = []
    for key, n in slot.items():
        sel = tri[owner == key]
        if len(sel) == 0:
            continue
        used, local = np.unique(sel, return_inverse=True)
        ax, ay, bx, by = atlas["tiles"][n]["bbox"]
        local_uv = (pix[used] + 0.5 - [ax, ay]) / [bx - ax, by - ay]
        parts.append(
            (
                positions[used],
                np.clip(local_uv, 0.0, 1.0).astype(np.float32),
                local.reshape(-1).astype(np.uint32),
                n,
            )
        )
    return parts


def build_masked_relief_geometry(
    mask: np.ndarray,
    depth: np.ndarray,
    step: int = 2,
    depth_scale: float = 0.25,
    jump_threshold: float = 0.08,
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Return (positions [N,3] f32, uvs [N,2] f32, indices [M] u32) for masked pixels.

    Triangles spanning a normalized depth jump > ``jump_threshold`` are cut cleanly.
    """
    h, w = mask.shape
    m = mask[::step, ::step].astype(bool)
    z_raw = depth[::step, ::step].astype(np.float64)
    gh, gw = m.shape

    if not np.any(m):
        return (
            np.zeros((0, 3), dtype=np.float32),
            np.zeros((0, 2), dtype=np.float32),
            np.zeros((0,), dtype=np.uint32),
        )

    lo, hi = np.percentile(z_raw[m], [1, 99])
    z_norm = np.clip((z_raw - lo) / max(hi - lo, 1e-6), 0.0, 1.0)

    vid_grid = np.full((gh, gw), -1, dtype=np.int64)
    ys, xs = np.nonzero(m)
    vid_grid[ys, xs] = np.arange(len(ys), dtype=np.int64)

    px = (xs * step - w / 2.0) * (2.0 / w)
    py = -(ys * step - h / 2.0) * (2.0 / w)
    pz = depth_scale * z_norm[ys, xs]
    positions = np.stack([px, py, pz], axis=1).astype(np.float32)

    uv_u = (xs * step) / max(w - 1, 1)
    uv_v = (ys * step) / max(h - 1, 1)
    uvs = np.stack([uv_u, uv_v], axis=1).astype(np.float32)

    tris: list[tuple[int, int, int]] = []
    for gy in range(gh - 1):
        for gx in range(gw - 1):
            a = int(vid_grid[gy, gx])
            b = int(vid_grid[gy, gx + 1])
            c = int(vid_grid[gy + 1, gx])
            d = int(vid_grid[gy + 1, gx + 1])
            if a >= 0 and b >= 0 and c >= 0:
                za, zb, zc = z_norm[gy, gx], z_norm[gy, gx + 1], z_norm[gy + 1, gx]
                if max(abs(za - zb), abs(za - zc), abs(zb - zc)) <= jump_threshold:
                    tris.append((a, c, b))
            if b >= 0 and c >= 0 and d >= 0:
                zb, zc, zd = z_norm[gy, gx + 1], z_norm[gy + 1, gx], z_norm[gy + 1, gx + 1]
                if max(abs(zb - zc), abs(zb - zd), abs(zc - zd)) <= jump_threshold:
                    tris.append((b, c, d))

    indices = np.asarray(tris, dtype=np.uint32).reshape(-1)
    return positions, uvs, indices


def _pad4(b: bytes, fill: bytes = b"\x00") -> bytes:
    rem = len(b) % 4
    return b if rem == 0 else b + fill * (4 - rem)


def pack_glb_v2(
    positions: np.ndarray,
    uvs: np.ndarray,
    indices: np.ndarray,
    texture_png: bytes,
    nearest: bool = False,
) -> bytes:
    """Pack one textured primitive into a valid binary glTF 2.0 (.glb)."""
    return pack_glb_primitives([(positions, uvs, indices, texture_png)], nearest=nearest)


def pack_glb_primitives(
    primitives: list[tuple[np.ndarray, np.ndarray, np.ndarray, bytes]], nearest: bool = False
) -> bytes:
    """Pack (positions, uvs, indices, png) primitives, each with its own texture, into one .glb."""
    chunks: list[bytes] = []
    views: list[dict[str, Any]] = []
    accessors: list[dict[str, Any]] = []
    images: list[dict[str, Any]] = []
    prims: list[dict[str, Any]] = []
    offset = 0

    def add_view(data: bytes, target: int | None) -> int:
        nonlocal offset
        padded = _pad4(data)
        view: dict[str, Any] = {"buffer": 0, "byteOffset": offset, "byteLength": len(data)}
        if target is not None:
            view["target"] = target
        views.append(view)
        chunks.append(padded)
        offset += len(padded)
        return len(views) - 1

    for n, (positions, uvs, indices, texture_png) in enumerate(primitives):
        pos_view = add_view(positions.astype("<f4").tobytes(), 34962)
        uv_view = add_view(uvs.astype("<f4").tobytes(), 34962)
        idx_view = add_view(indices.astype("<u4").tobytes(), 34963)
        images.append({"bufferView": add_view(texture_png, None), "mimeType": "image/png"})
        first = len(accessors)
        accessors.append(
            {
                "bufferView": pos_view,
                "componentType": 5126,
                "count": int(len(positions)),
                "type": "VEC3",
                "min": [float(v) for v in (positions.min(axis=0) if len(positions) else (0, 0, 0))],
                "max": [float(v) for v in (positions.max(axis=0) if len(positions) else (0, 0, 0))],
            }
        )
        accessors.append({"bufferView": uv_view, "componentType": 5126, "count": int(len(uvs)), "type": "VEC2"})
        accessors.append(
            {"bufferView": idx_view, "componentType": 5125, "count": int(len(indices)), "type": "SCALAR"}
        )
        prims.append(
            {"attributes": {"POSITION": first, "TEXCOORD_0": first + 1}, "indices": first + 2, "material": n}
        )

    bin_blob = b"".join(chunks)
    gltf: dict[str, Any] = {
        "asset": {"version": "2.0", "generator": "parent-atlas masked_relief_glb_v1"},
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": [{"mesh": 0}],
        "meshes": [{"primitives": prims}],
        "materials": [
            {
                "pbrMetallicRoughness": {
                    "baseColorTexture": {"index": n},
                    "metallicFactor": 0.0,
                    "roughnessFactor": 1.0,
                },
                "doubleSided": True,
            }
            for n in range(len(prims))
        ],
        "textures": [{"source": n} for n in range(len(prims))],
        "images": images,
        "buffers": [{"byteLength": len(bin_blob)}],
        "bufferViews": views,
        "accessors": accessors,
    }
    if nearest:
        gltf["samplers"] = [{"magFilter": 9728, "minFilter": 9728, "wrapS": 33071, "wrapT": 33071}]
        for texture in gltf["textures"]:
            texture["sampler"] = 0

    json_b = _pad4(json.dumps(gltf, separators=(",", ":")).encode("utf-8"), b" ")
    total_len = 12 + 8 + len(json_b) + 8 + len(bin_blob)
    header = struct.pack("<4sII", b"glTF", 2, total_len)
    return (
        header
        + struct.pack("<I4s", len(json_b), b"JSON")
        + json_b
        + struct.pack("<I4s", len(bin_blob), b"BIN\x00")
        + bin_blob
    )


def build_relief_lod_bundle(
    rgb_path: Path,
    mask_path: Path,
    depth_path: Path,
    out_dir: Path,
    steps: tuple[int, ...] = (2, 4, 8),
    jump_threshold: float = 0.08,
    tile_grid: tuple[int, int] = (4, 2),
) -> dict[str, Any]:
    """Export 16-color palette/TLUT + 3 masked relief .glb LOD levels + manifest.json."""
    out_dir.mkdir(parents=True, exist_ok=True)
    rgb = np.asarray(Image.open(rgb_path).convert("RGB"))
    mask = np.asarray(Image.open(mask_path).convert("L")) > 127
    depth = np.asarray(Image.open(depth_path).convert("L"))

    atlas = build_figure_ci4_tiles(rgb, mask, grid=tile_grid)
    tlut_bytes = atlas["tlut"]
    tile_pngs: list[bytes] = []
    tile_entries: list[dict[str, Any]] = []
    for n, tile in enumerate(atlas["tiles"]):
        tex_buf = io.BytesIO()
        tile["preview"].save(tex_buf, format="PNG")
        tile_pngs.append(tex_buf.getvalue())
        (out_dir / f"texture_tile_{n:02d}.png").write_bytes(tile_pngs[n])
        tile_entries.append(
            {"col": tile["col"], "row": tile["row"], "bbox": list(tile["bbox"]), "ci4Offset": n * len(tile["ci4"])}
        )

    (out_dir / "palette_tlut_rgba16_be.bin").write_bytes(tlut_bytes)
    (out_dir / "texture_ci4.bin").write_bytes(b"".join(t["ci4"] for t in atlas["tiles"]))
    ci4_per_tile = len(atlas["tiles"][0]["ci4"])

    lods: list[dict[str, Any]] = []
    for i, step in enumerate(steps):
        pos, uvs, idx = build_masked_relief_geometry(mask, depth, step=step, jump_threshold=jump_threshold)
        parts = split_geometry_by_tile(pos, uvs, idx, mask.shape, atlas)
        glb = pack_glb_primitives([(p_, u_, i_, tile_pngs[n]) for p_, u_, i_, n in parts], nearest=True)
        glb_path = out_dir / f"relief-lod{i}.glb"
        glb_path.write_bytes(glb)
        lods.append(
            {
                "lod": i,
                "step": step,
                "vertices": int(len(pos)),
                "triangles": int(len(idx) // 3),
                "glbBytes": len(glb),
                "glbPath": str(glb_path).replace("\\", "/"),
                "glbSha256": "sha256:" + hashlib.sha256(glb).hexdigest(),
            }
        )

    manifest = {
        "schema": "atlas.masked-relief-glb-bundle.v1",
        "paletteHex": atlas["paletteHex"],
        "tlutBytes": len(tlut_bytes),
        "tlutFormat": "RGBA16_BE_5551",
        "textureSize": [64, 64],
        "textureBbox": list(atlas["bbox"]),
        "tileGrid": list(tile_grid),
        "tiles": tile_entries,
        "ci4BytesPerTile": ci4_per_tile,
        "fitsN64TmemWith64x64Ci4": ci4_per_tile + len(tlut_bytes) <= N64_TMEM_BYTES,
        "jumpThreshold": jump_threshold,
        "canonicalAuthority": False,
        "lods": lods,
    }
    (out_dir / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    return manifest


def build_pii_filler_relief_glb(
    mask_path: Path,
    depth_path: Path,
    out_path: Path,
    *,
    step: int = 4,
    depth_scale: float = 0.25,
    jump_threshold: float = 0.08,
    depth_blur_radius: float = 4.0,
    filler_rgb: tuple[int, int, int] = (128, 128, 128),
) -> dict[str, Any]:
    """Export a PII filler mask depth-relief .glb using ONLY mask + depth (zero source RGB).

    Optional Gaussian smoothing suppresses fine facial/body contours while preserving
    coarse silhouette and occlusion placement. Embeds a flat synthetic 4x4 neutral PNG.
    """
    mask = np.asarray(Image.open(mask_path).convert("L")) > 127
    depth_img = Image.open(depth_path).convert("L")
    if depth_blur_radius > 0:
        depth_img = depth_img.filter(ImageFilter.GaussianBlur(radius=depth_blur_radius))
    depth = np.asarray(depth_img)

    pos, uvs, idx = build_masked_relief_geometry(
        mask, depth, step=step, depth_scale=depth_scale, jump_threshold=jump_threshold
    )

    filler_img = Image.new("RGB", (4, 4), color=filler_rgb)
    tex_buf = io.BytesIO()
    filler_img.save(tex_buf, format="PNG")
    tex_png = tex_buf.getvalue()

    glb = pack_glb_v2(pos, uvs, idx, tex_png)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_bytes(glb)

    aabb_min = pos.min(axis=0).tolist() if len(pos) else [0.0, 0.0, 0.0]
    aabb_max = pos.max(axis=0).tolist() if len(pos) else [0.0, 0.0, 0.0]

    return {
        "schema": "atlas.pii-filler-relief-glb.v1",
        "piiRedacted": True,
        "sourceRgbEmbedded": False,
        "canonicalEvidence": False,
        "canonicalAuthority": False,
        "step": step,
        "depthBlurRadius": depth_blur_radius,
        "fillerRgb": list(filler_rgb),
        "vertices": int(len(pos)),
        "triangles": int(len(idx) // 3),
        "bvhLeafAabbMin": [round(float(v), 6) for v in aabb_min],
        "bvhLeafAabbMax": [round(float(v), 6) for v in aabb_max],
        "glbBytes": len(glb),
        "glbPath": str(out_path).replace("\\", "/"),
        "glbSha256": "sha256:" + hashlib.sha256(glb).hexdigest(),
        "texturePngSha256": "sha256:" + hashlib.sha256(tex_png).hexdigest(),
    }
