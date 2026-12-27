"""Run: py -3.13 -X utf8 -m unittest discover -s scripts/atlas -p test_video_catalog_v1.py"""
import unittest

from video_catalog_v1 import Rules
from video_transcript_packet_v1 import select_entries


class ClassifyTitles(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.rules = Rules()

    def language(self, title):
        return self.rules.classify(title)["primaryLanguage"]

    def test_explicit_language_beats_framework_implied(self):
        result = self.rules.classify("This C library powers Node.js")
        self.assertEqual(result["primaryLanguage"], "c")
        self.assertEqual([row["evidence"] for row in result["languages"]], ["explicit", "framework"])

    def test_java_is_not_javascript(self):
        self.assertEqual(self.language("Learn All the JavaScript Basics in 20 Minutes"), "javascript")
        self.assertEqual(self.language("Java memory model"), "java")

    def test_ordinary_words_are_not_languages(self):
        for title in ("Vitamin C is overrated", "Let's Go to the park", "Plan C", "A swift recovery"):
            self.assertIsNone(self.language(title), title)

    def test_full_width_punctuation_and_frameworks(self):
        result = self.rules.classify("SvelteKit Core： Page Options｜Guide")
        self.assertEqual(result["primaryLanguage"], "javascript")
        self.assertIn("frontend.sveltekit", [d["groupId"] for d in result["domains"]])

    def test_multi_language(self):
        self.assertEqual(self.language("25 Coding Languages Explained in 1 Sentence"), "multi-language")

    def test_unrelated_title_stays_unresolved(self):
        result = self.rules.classify("Dragonite and the Special Delivery")
        self.assertIsNone(result["primaryDomain"])
        self.assertEqual(result["relevanceScore"], 0.0)

    def test_generated_names(self):
        self.assertTrue(self.rules.is_generated("vid_00005.mp4"))
        self.assertTrue(self.rules.is_generated("x/datasets/gold/test/files/video_01.mp4"))
        self.assertFalse(self.rules.is_generated("Video RAG explained.mp4"))

    def test_library_folders(self):
        cases = {
            "What is Aiding and Abetting? A former D.A. explains": "law",
            "So This is Basically Ace Attorney": "games-graphics",
            "Database Indexes: What do they do?": "database",
            "Binary Classification with PyTorch": "ai-ml/python",
            "Giant_Monkey_King_s_City_Conquest": "generated-clips",
            "comfyUI_00125": "generated-clips",
            "60247719": "unsorted",
            "Video_Generation_Request (1)": "generated-clips",
            "Zootopia 2 ｜ Gary Saves Judy": "general-media",
            "MTP vs DFlash — Speculative Decoding Explained Simply": "ai-ml",
        }
        for title, expected in cases.items():
            self.assertEqual(self.rules.library_for(title, title + ".mp4"), expected, title)


class SelectVideos(unittest.TestCase):
    ENTRIES = [
        {"relativePath": path}
        for path in ("database/a.mp4", "database-old/b.mp4", "generated-clips/c.mp4", "_duplicates/d.mp4")
    ]

    def paths(self, videos=(), libraries=(), everything=False):
        rows = select_entries(self.ENTRIES, list(videos), list(libraries), everything)
        return [row["relativePath"] for row in rows]

    def test_library_matches_whole_folder_only(self):
        self.assertEqual(self.paths(libraries=["database"]), ["database/a.mp4"])

    def test_all_leaves_out_clips_and_duplicates(self):
        self.assertEqual(self.paths(everything=True), ["database/a.mp4", "database-old/b.mp4"])

    def test_named_video_is_not_selected_twice(self):
        self.assertEqual(self.paths(videos=["database/a.mp4"], libraries=["database"]), ["database/a.mp4"])

    def test_unknown_video_fails(self):
        with self.assertRaises(SystemExit):
            self.paths(videos=["nope.mp4"])


if __name__ == "__main__":
    unittest.main()
