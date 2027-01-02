"""CPU-only derived relief proposals from existing aligned RGB/mask/depth.
No inference, network access, camera calibration, database or case writes.
Output geometry is image_relief_local, not a metric reconstruction.
"""
from __future__ import annotations

import argparse
import hashlib
import io
import json
import struct
from pathlib import Path

import numpy as np
from PIL import Image


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def compile_relief(rgb, mask, depth, stride=2, depth_jump=0.15, near_is_high=True):
    rgb = np.asarray(rgb, dtype=np.uint8)
    mask = np.asarray(mask, dtype=bool)
    depth = np.asarray(depth, dtype=np.float64)
    if (rgb.ndim != 3 or rgb.shape[2] != 3 or mask.ndim != 2
            or mask.shape != depth.shape or rgb.shape[:2] != mask.shape):
        raise ValueError("RGB/mask/depth must be pixel aligned")
    h, w = mask.shape
    if not (2 <= h <= 4096 and 2 <= w <= 4096):
        raise ValueError("unsupported dimensions")
    if not isinstance(stride, int) or stride < 1 or not 0 < depth_jump <= 1:
        raise ValueError("invalid stride or relative depth jump")
    valid = mask & np.isfinite(depth)
    if not valid.any():
        raise ValueError("no valid masked pixels")
    lo, hi = float(depth[valid].min()), float(depth[valid].max())
    if not np.isfinite(hi - lo):
        raise ValueError("invalid depth range")
    z = np.zeros_like(depth)
    if hi > lo:
        z[valid] = (depth[valid] - lo) / (hi - lo)
        if not near_is_high:
            z[valid] = 1 - z[valid]
    z[valid] -= 0.5
    verts, uv, faces, lookup = [], [], [], {}
    span = max(w - 1, h - 1)

    def vertex(x, y):
        key = (x, y)
        if key not in lookup:
            lookup[key] = len(verts)
            verts.append([(x - (w - 1)/2) / span,
                          ((h - 1)/2 - y) / span, float(z[y, x])])
            uv.append([(x + 0.5)/w, (y + 0.5)/h])
        return lookup[key]

    xs = list(range(0, w - 1, stride)) + [w - 1]
    ys = list(range(0, h - 1, stride)) + [h - 1]
    for y0, y1 in zip(ys, ys[1:]):
        for x0, x1 in zip(xs, xs[1:]):
            block = np.s_[y0:y1+1, x0:x1+1]
            # Check every covered pixel, not only the four grid samples.
            # Lower LODs can conservatively lose thin features and holes.
            if not valid[block].all() or np.ptp(z[block]) > depth_jump:
                continue
            a, b, c, d = (vertex(x0, y0), vertex(x1, y0),
                          vertex(x0, y1), vertex(x1, y1))
            faces.extend([[a, c, b], [b, c, d]])
    if not faces:
        raise ValueError("no surviving triangles; use a finer stride or fix alignment")
    p = np.asarray(verts, dtype="<f4")
    t = np.asarray(faces, dtype="<u4")
    n = np.zeros_like(p)
    crosses = np.cross(p[t[:,1]] - p[t[:,0]], p[t[:,2]] - p[t[:,0]])
    for column in range(3):
        np.add.at(n, t[:,column], crosses)
    n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)
    rgba = np.concatenate([rgb, (valid.astype(np.uint8)*255)[..., None]], axis=2)
    png = io.BytesIO()
    Image.fromarray(rgba, "RGBA").save(png, format="PNG")
    return p, n, np.asarray(uv, dtype="<f4"), t, png.getvalue()


def encode_glb(positions, normals, uv, triangles, png):
    body, views, accessors = bytearray(), [], []

    def view(payload, target=None):
        while len(body) % 4:
            body.append(0)
        item = {"buffer": 0, "byteOffset": len(body), "byteLength": len(payload)}
        if target is not None:
            item["target"] = target
        views.append(item)
        body.extend(payload)
        return len(views)-1

    def accessor(values, typ, component, target, bounds=False):
        v = view(values.tobytes(), target)
        a = {"bufferView": v, "componentType": component, "type": typ, "count": len(values)}
        if bounds:
            a["min"] = values.min(axis=0).tolist()
            a["max"] = values.max(axis=0).tolist()
        accessors.append(a)
        return len(accessors)-1

    p = accessor(positions, "VEC3", 5126, 34962, True)
    n = accessor(normals, "VEC3", 5126, 34962)
    u = accessor(uv, "VEC2", 5126, 34962)
    t = accessor(triangles.reshape(-1), "SCALAR", 5125, 34963)
    image = view(png)
    while len(body) % 4:
        body.append(0)
    document = {
        "asset": {"version": "2.0", "generator": "atlas-masked-relief-proposal-v1"},
        "scene": 0, "scenes": [{"nodes": [0]}],
        "nodes": [{"mesh": 0, "extras": {"coordinateFrame": "image_relief_local",
                                         "sourceClass": "inferred", "status": "PROPOSAL_ONLY"}}],
        "meshes": [{"primitives": [{"attributes": {"POSITION": p, "NORMAL": n, "TEXCOORD_0": u},
                                    "indices": t, "material": 0}]}],
        "materials": [{"pbrMetallicRoughness": {"baseColorTexture": {"index": 0},
                                                "roughnessFactor": 1, "metallicFactor": 0},
                       "alphaMode": "MASK", "alphaCutoff": 0.5}],
        "textures": [{"source": 0, "sampler": 0}],
        "samplers": [{"magFilter": 9728, "minFilter": 9728, "wrapS": 33071, "wrapT": 33071}],
        "images": [{"bufferView": image, "mimeType": "image/png"}],
        "bufferViews": views, "accessors": accessors, "buffers": [{"byteLength": len(body)}],
    }
    j = json.dumps(document, separators=(",", ":"), allow_nan=False).encode()
    j += b" " * (-len(j) % 4)
    return (struct.pack("<4sII", b"glTF", 2, 12+8+len(j)+8+len(body))
            + struct.pack("<I4s", len(j), b"JSON") + j
            + struct.pack("<I4s", len(body), b"BIN\x00") + body)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ("rgb", "mask", "depth", "out"):
        parser.add_argument("--"+key, required=True, type=Path)
    parser.add_argument("--source-revision", required=True)
    parser.add_argument("--frame-us", required=True, type=int)
    parser.add_argument("--near-is", choices=["high", "low"], required=True)
    parser.add_argument("--depth-jump", type=float, default=.15)
    parser.add_argument("--strides", nargs=3, type=int, default=[2,4,8])
    args = parser.parse_args()
    if not args.source_revision.strip() or args.frame_us < 0 or not (
        0 < args.strides[0] < args.strides[1] < args.strides[2]
    ):
        parser.error("invalid provenance or LOD strides")
    source = {key: getattr(args, key).read_bytes() for key in ("rgb","mask","depth")}
    with Image.open(io.BytesIO(source["rgb"])) as im:
        rgb = np.array(im.convert("RGB"))
    with Image.open(io.BytesIO(source["mask"])) as im:
        mask = np.array(im.convert("L")) >= 128
    depth = np.load(io.BytesIO(source["depth"]), allow_pickle=False)
    manifest = {"schema":"atlas.masked-relief-proposal.v1", "status":"PROPOSAL_ONLY",
                "sourceRevision":args.source_revision, "frameUs":args.frame_us,
                "coordinates":"image_relief_local", "metric":False, "nearIs":args.near_is,
                "width":int(rgb.shape[1]),"height":int(rgb.shape[0]),
                "sourceSha256":{k:sha(v) for k,v in source.items()},
                "depthJump":args.depth_jump,"lods":[]}
    outputs = []
    for level, stride in enumerate(args.strides):
        data = compile_relief(rgb,mask,depth,stride,args.depth_jump,args.near_is=="high")
        glb = encode_glb(*data)
        name = "lod%d.glb" % level
        outputs.append((name,glb))
        manifest["lods"].append({"level":level,"stride":stride, "file":name,
                                 "vertices":len(data[0]),"triangles":len(data[3]),
                                 "bytes":len(glb),"sha256":sha(glb)})
    # All LODs must compile before writing a new output directory.
    args.out.mkdir(parents=True, exist_ok=False)
    for name, blob in outputs:
        (args.out/name).write_bytes(blob)
    (args.out/"manifest.json").write_text(json.dumps(manifest, indent=2)+"\n",encoding="utf-8")


if __name__ == "__main__":
    main()
