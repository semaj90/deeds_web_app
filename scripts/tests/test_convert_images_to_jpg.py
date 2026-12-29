import importlib.util
import json
from pathlib import Path
import sys

from PIL import Image

SCRIPT_PATH = Path(__file__).resolve().parents[1] / "convert-images-to-jpg.py"
spec = importlib.util.spec_from_file_location("convert_images_to_jpg", SCRIPT_PATH)
assert spec and spec.loader
mod = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = mod
spec.loader.exec_module(mod)


def test_dry_run_and_apply_preserve_originals_and_protect_alpha(tmp_path: Path) -> None:
    src = tmp_path / "in"
    dst = tmp_path / "out"
    src.mkdir()

    # 1. Real JPEG bytes saved with .jfif extension -> lossless copy
    jpeg_jfif = src / "photo.jfif"
    Image.new("RGB", (8, 8), (200, 120, 40)).save(jpeg_jfif, format="JPEG")

    # 2. Opaque TIFF -> transcoded JPG
    opaque_tif = src / "scan.tiff"
    Image.new("RGB", (8, 8), (40, 100, 180)).save(opaque_tif, format="TIFF")

    # 3. Transparent PNG -> skipped unless allow_flatten=True
    alpha_png = src / "leaf.png"
    img = Image.new("RGBA", (8, 8), (0, 0, 0, 0))
    img.putpixel((2, 2), (60, 180, 70, 255))
    img.save(alpha_png, format="PNG")

    dry = mod.plan_or_convert(src, dst, apply=False)
    assert dry["counts"] == {
        "copy_jpeg_lossless": 1,
        "transcode_jpg": 1,
        "skipped_alpha": 1,
        "skipped_exists": 0,
        "errors": 0,
    }
    assert not dst.exists()

    applied = mod.plan_or_convert(src, dst, apply=True)
    assert applied["counts"]["copy_jpeg_lossless"] == 1
    assert applied["counts"]["transcode_jpg"] == 1
    assert applied["counts"]["skipped_alpha"] == 1
    assert (dst / "photo.jpg").read_bytes() == jpeg_jfif.read_bytes()
    assert (dst / "scan.jpg").is_file()
    assert not (dst / "leaf.jpg").exists()

    manifest = json.loads((dst / "conversion-manifest.json").read_text(encoding="utf-8"))
    assert manifest["total_candidates"] == 3
    # Originals preserved untouched
    assert jpeg_jfif.exists() and opaque_tif.exists() and alpha_png.exists()

    # Re-run skips already-existing copies cleanly and flattens alpha only when requested
    rerun = mod.plan_or_convert(src, dst, apply=True, allow_flatten=True)
    assert rerun["counts"]["skipped_exists"] == 2
    assert rerun["counts"]["transcode_jpg"] == 1
    assert (dst / "leaf.jpg").is_file()
