# Resume prompt: finish documents and video transcripts

Paste to Claude Code: `Follow openspec/changes/parent-atlas-ml-graph-retrieval-convergence/resume-originals-2026-12-29.md`

## Prompt

Finish the originals pipeline. Read `tasks.md` in this folder, section "Run and finish" (RUN-01..05, VID-04..06).

1. Run `py -3.13 -X utf8 scripts/atlas/run-originals-remaining-v1.py --status` and read `.tmp/overnight/run.log`. Report what is left in each queue.
2. If the run has not finished and no runner is active, ask the user to start the VS Code task `🎬 Originals: Finish remaining (docs + transcripts)`. It resumes; do not start a second copy of any step.
3. When it has finished, do RUN-02 (readback) and RUN-03 (register the document vector table).
4. RTX comparison (VID-04): check `:8090` is stopped or idle and `nvidia-smi` free memory; admit the lease with `scripts/manage-llama-8090-vram.ps1 -Action admit-gpu -Owner eg2-trt-rtx-18094`; start `scripts/atlas/launch-eg2-trt-rtx-worker-v1.ps1`; run `video_transcript_compare_v1.py --sample 100 --rtx-url http://127.0.0.1:18094`; stop only the worker you started; release the lease. Record chunks per minute.
5. VID-05: show the comparison and ask which representation to load. CPU and RTX vectors are different revisions; never mix them.

Do not fill the review labels, train, commit or push unless asked. Do not print connection strings.

## Queue on 2026-12-28 22:02

| Queue | Done | Waiting | Worker |
|---|---|---|---|
| Document chunks, EG2 vectors | 6,757 | 6,111 | CPU `:8094`, about 41 per minute |
| Videos to transcribe | 676 | 322 | GPU (faster-whisper) |
| Transcript chunks to index in Qdrant | 2,008 | 9,669, plus about 5,500 from untranscribed videos | CPU `:8094` |
| Transcript text rows in PG18 | 7,801 | 3,876, plus the same new ones | database insert |

A chunk is a text piece of at most 512 tokens that gets one 768-d EG2 (EmbeddingGemma 2) vector. There is no priority heap: each script takes unfinished items in order.

## RTX worker estimate (not measured on this data)

- 2026-12-09 code-chunk benchmark: expected 2,300 to 4,900 chunks per minute, plan on 600 until a canary measures the real writer path.
- About 15,200 transcript chunks: about 25 minutes at 600, or 3 to 7 minutes at the benchmark rate. CPU: about 6 hours.
- Not wired: `video_transcript_index_v1.py` hard-codes `:8094`. Using RTX needs the comparison first, then an embed-URL option, and indexing all transcripts again with one representation.
