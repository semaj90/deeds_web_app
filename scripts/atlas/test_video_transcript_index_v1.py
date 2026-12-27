"""Packet selection and two-level labels. No service is called."""
import json
import tempfile
import unittest
from pathlib import Path

from video_catalog_v1 import Rules
from video_transcript_index_v1 import label_video, select_packet_files


def packet(number: int, text: str, title: str = "Stop Looking For Code And Use The Svelte Inspector") -> dict:
    return {"packetId": f"p{number}", "title": title, "text": text}


class Labels(unittest.TestCase):
    def test_a_bare_search_does_not_tag_the_svelte_chunk_as_retrieval(self):
        chunks = [packet(1, "Press the key in the browser and Svelte opens the file, no need to search for it."),
                  packet(2, "The Svelte inspector highlights the element in the browser.")]
        video_tags, chunk_tags = label_video(Rules(), chunks)
        self.assertNotIn("retrieval", chunk_tags["p1"])
        self.assertNotIn("retrieval", video_tags)
        self.assertIn("frontend.sveltekit", video_tags)

    def test_a_named_kind_of_search_still_counts(self):
        _, chunk_tags = label_video(Rules(), [packet(1, "We add vector search to the app.", "Demo")])
        self.assertIn("retrieval", chunk_tags["p1"])

    def test_one_passing_mention_stays_a_chunk_tag_only(self):
        chunks = [packet(n, "We keep building the page.", "Demo") for n in range(1, 11)]
        chunks[3] = packet(4, "Briefly, Qdrant stores vectors.", "Demo")
        video_tags, chunk_tags = label_video(Rules(), chunks)
        self.assertIn("retrieval", chunk_tags["p4"])
        self.assertNotIn("retrieval", video_tags)


class Selection(unittest.TestCase):
    def test_library_selection_lists_missing_packet_files(self):
        catalog = [{"relativePath": "retrieval-rag/a.mp4", "videoSha256": "sha256:" + "a" * 64},
                   {"relativePath": "retrieval-rag/b.mp4", "videoSha256": "sha256:" + "b" * 64},
                   {"relativePath": "devops/c.mp4", "videoSha256": "sha256:" + "c" * 64}]
        with tempfile.TemporaryDirectory() as folder:
            (Path(folder) / ("a" * 12 + ".packets.jsonl")).write_text(json.dumps({}), "utf-8")
            (Path(folder) / ("c" * 12 + ".packets.jsonl")).write_text(json.dumps({}), "utf-8")
            found, missing = select_packet_files(Path(folder), catalog, ["retrieval-rag"], [])
        self.assertEqual([(f.name[:1], library) for f, library in found], [("a", "retrieval-rag")])
        self.assertEqual(missing, ["retrieval-rag/b.mp4"])


if __name__ == "__main__":
    unittest.main()
