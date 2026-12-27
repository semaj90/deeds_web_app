"""Filing an uploaded video: safe names, no overwrite, duplicates kept aside."""
from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from video_catalog_v1 import Rules, sha256_file
from video_upload_admit_v1 import INDEX, admit, safe_name


class AdmitTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(tempfile.mkdtemp())
        self.rules = Rules()

    def stage(self, content: bytes) -> tuple[Path, str]:
        staged = self.root / "_uploads" / "objects" / f"staged-{len(content)}.webm"
        staged.parent.mkdir(parents=True, exist_ok=True)
        staged.write_bytes(content)
        return staged, sha256_file(staged)

    def test_names_cannot_leave_the_folder_or_break_windows(self):
        self.assertEqual(safe_name("..\\..\\Intro: Rust?.WEBM"), "Intro Rust.webm")
        self.assertEqual(safe_name("con.mp4"), "video con.mp4")
        with self.assertRaises(SystemExit):
            safe_name("payload.exe")

    def test_new_video_moves_into_a_library_folder(self):
        staged, sha = self.stage(b"first")
        target, duplicate = admit(staged, "Rust for beginners.webm", sha, self.root, self.rules)
        self.assertFalse(duplicate)
        self.assertFalse(staged.exists())
        self.assertEqual(target.read_bytes(), b"first")
        self.assertNotIn("_uploads", target.relative_to(self.root).parts)

    def test_same_name_different_bytes_does_not_overwrite(self):
        first, first_sha = self.stage(b"first")
        kept, _ = admit(first, "Lesson.webm", first_sha, self.root, self.rules)
        second, second_sha = self.stage(b"second one")
        other, duplicate = admit(second, "Lesson.webm", second_sha, self.root, self.rules)
        self.assertFalse(duplicate)
        self.assertNotEqual(kept, other)
        self.assertEqual(kept.read_bytes(), b"first")

    def test_known_bytes_reuse_the_library_file_and_keep_the_copy_aside(self):
        first, sha = self.stage(b"same")
        kept, _ = admit(first, "Lesson.webm", sha, self.root, self.rules)
        (self.root / INDEX).write_text(json.dumps(
            {"videoSha256": sha, "relativePath": kept.relative_to(self.root).as_posix()}) + "\n", "utf-8")
        again, _ = self.stage(b"same")
        target, duplicate = admit(again, "Renamed.webm", sha, self.root, self.rules)
        self.assertTrue(duplicate)
        self.assertEqual(target, kept)
        self.assertEqual([p.name for p in (self.root / "_duplicates").iterdir()], ["Renamed.webm"])

    def test_a_wrong_checksum_is_refused(self):
        staged, _ = self.stage(b"first")
        with self.assertRaises(SystemExit):
            admit(staged, "Lesson.webm", "sha256:" + "0" * 64, self.root, self.rules)
        self.assertTrue(staged.exists())


if __name__ == "__main__":
    unittest.main()
