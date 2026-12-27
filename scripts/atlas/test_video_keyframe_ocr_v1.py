"""Keyframe-only reading and the small-text reread, on a generated clip with a stand-in engine."""
import json
import tempfile
import unittest
from fractions import Fraction
from pathlib import Path

import av
import numpy as np

import video_keyframe_ocr_v1 as ocr


def write_clip(path: Path, codec: str = "mpeg4") -> None:
    """Six seconds at 5 fps: a dark half, then a half split dark and light. Keyframe every second."""
    with av.open(str(path), "w") as container:
        stream = container.add_stream(codec, rate=5)
        stream.width, stream.height, stream.pix_fmt = 160, 120, "yuv420p"
        stream.codec_context.gop_size = 5
        stream.codec_context.time_base = Fraction(1, 5)
        for number in range(30):
            image = np.zeros((120, 160, 3), dtype=np.uint8)
            if number >= 15:
                image[:, 80:] = 255
            for packet in stream.encode(av.VideoFrame.from_ndarray(image, format="bgr24")):
                container.mux(packet)
        for packet in stream.encode():
            container.mux(packet)


class Engine:
    name, version = "stand-in", "0"

    def __init__(self):
        self.crops = []

    def read(self, image):
        return [{"text": "smal1", "score": 0.5, "box": [[10, 10], [60, 10], [60, 20], [10, 20]]},
                {"text": "big", "score": 0.5, "box": [[10, 40], [60, 40], [60, 80], [10, 80]]}]

    def recognise(self, crop):
        self.crops.append(crop.shape)
        return "small", 0.9


class KeyframeText(unittest.TestCase):
    def test_vp9_decodes_keyframes_only(self):
        with tempfile.TemporaryDirectory() as folder:
            clip = Path(folder) / "clip.webm"
            write_clip(clip, "libvpx-vp9")
            times = [pts for pts, _ in ocr.decode_keyframes(clip)]
            self.assertEqual(times, [0, 1000, 2000, 3000, 4000, 5000])

    def test_reads_distinct_keyframes_and_rereads_only_small_text(self):
        with tempfile.TemporaryDirectory() as folder:
            clip, out = Path(folder) / "clip.mp4", Path(folder) / "out"
            write_clip(clip)
            engine = Engine()
            summary = ocr.run(clip, out, engine)
            rows = [json.loads(line) for line in Path(summary["output"]).read_text("utf-8").splitlines()]
            self.assertEqual(summary["keyframesDecoded"], 6)
            self.assertLess(summary["framesRead"], summary["keyframesDecoded"])
            self.assertEqual(len(rows), summary["framesRead"])
            self.assertEqual([line["text"] for line in rows[0]["lines"]], ["small", "big"])
            # one small box per frame, enlarged three times, and nothing but the text file written
            self.assertEqual(len(engine.crops), summary["framesRead"])
            self.assertGreaterEqual(engine.crops[0][0], 30)
            self.assertEqual(sorted(p.name for p in out.iterdir()),
                             sorted([Path(summary["output"]).name, "index.jsonl"]))
            ocr.run(clip, out, engine)  # a rerun replaces the row instead of adding one
            index = [json.loads(line) for line in (out / "index.jsonl").read_text("utf-8").splitlines()]
            self.assertEqual([row["title"] for row in index], ["clip"])

    def test_confident_small_text_is_not_read_again(self):
        line = {"text": "sure", "score": 0.9, "box": [[10, 10], [60, 10], [60, 20], [10, 20]]}
        engine = Engine()
        self.assertEqual(ocr.reread_small_text(np.zeros((40, 80, 3), np.uint8), [line], engine.recognise), 0)
        self.assertEqual(engine.crops, [])

    def test_second_pass_reads_a_copy_and_merges_by_place(self):
        dark = np.full((40, 40, 3), 20, np.uint8)
        dark[10:20, 10:30] = 200
        before = dark.copy()
        flipped = ocr.invert_stretch(dark)
        self.assertGreater(int(flipped[0, 0, 0]), int(flipped[15, 15, 0]))  # light page, dark text
        self.assertTrue((dark == before).all())

        def line(text, score, top):
            return {"text": text, "score": score, "box": [[0, top], [50, top], [50, top + 10], [0, top + 10]]}

        merged = ocr.merge_passes([line("1ocalhost", 0.7, 0), line("kept", 0.95, 20)],
                                  [line("localhost", 0.9, 0), line("kepl", 0.6, 20), line("new", 0.9, 40),
                                   line("noise", 0.4, 60)])
        self.assertEqual([(m["text"], m["ocrPass"]) for m in merged], [("localhost", 2), ("kept", 1), ("new", 2)])

    def test_second_pass_needs_text_and_low_confidence(self):
        self.assertFalse(ocr.needs_second_pass([]))
        self.assertFalse(ocr.needs_second_pass([{"score": 0.99}, {"score": 0.95}, {"score": 0.2}]))
        self.assertTrue(ocr.needs_second_pass([{"score": 0.99}, {"score": 0.6}, {"score": 0.5}]))

    def test_second_pass_runs_only_when_asked(self):
        with tempfile.TemporaryDirectory() as folder:
            clip = Path(folder) / "clip.mp4"
            write_clip(clip)
            self.assertEqual(ocr.run(clip, Path(folder) / "one", Engine())["secondPassFrames"], 0)
            summary = ocr.run(clip, Path(folder) / "two", Engine(), second_pass=True)
            self.assertEqual(summary["secondPassFrames"], summary["framesRead"])

    def test_rapidocr_still_finds_text_after_a_crop_reread(self):
        from PIL import Image, ImageDraw, ImageFont

        picture = Image.new("RGB", (640, 160), "white")
        ImageDraw.Draw(picture).text((30, 50), "vite-plugin-svelte", fill="black", font=ImageFont.load_default(40))
        image = np.asarray(picture)[:, :, ::-1].copy()
        engine = ocr.RapidEngine()
        first = engine.read(image)
        engine.recognise(image[40:110, 20:460])
        self.assertTrue(first)
        self.assertEqual(len(engine.read(image)), len(first))


class NoTextTests(unittest.TestCase):
    def test_no_text_engine_reads_nothing(self):
        engine = ocr.ENGINES["none"]()
        image = np.zeros((40, 40, 3), np.uint8)
        self.assertEqual(engine.read(image), [])
        self.assertEqual(engine.recognise(image), ("", 0.0))

if __name__ == "__main__":
    unittest.main()
