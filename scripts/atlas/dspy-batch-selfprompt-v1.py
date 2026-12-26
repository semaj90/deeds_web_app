"""Ask the local Ornith model (via DSPy) to draft the next prompt for each BATCH task, and save it.

Proposal only: reads one tasks.md, calls llama-server :8090, writes under .tmp/dspy-prompts/.
Run: py -3.13 scripts/atlas/dspy-batch-selfprompt-v1.py [--tasks PATH] [--only BATCH-01,BATCH-02]
"""
import argparse, datetime, json, pathlib, re, subprocess, sys

ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))
import parent_atlas_dspy_repair as repair  # noqa: E402

RULES = ("No commit or push. No database or storage writes. No service lifecycle. No installs. "
         "Reuse existing owners. Never claim proof that was not run. Items needing approval stop at a plan.")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--tasks", default="legal/openspec/changes/crime-scene-reconstruction/tasks.md")
    ap.add_argument("--only", default="")
    ap.add_argument("--files-from", default="a72795ccf54", help="commit whose changed files ground the prompts")
    args = ap.parse_args()
    text = (ROOT / args.tasks).read_text(encoding="utf-8")
    rows = re.findall(r"^- \[ \] (BATCH-\d+) (.+?)\s*$", text, re.M)
    wanted = {x.strip() for x in args.only.split(",") if x.strip()}
    rows = [r for r in rows if not wanted or r[0] in wanted]
    if not rows:
        print("NO_OPEN_BATCH_TASKS")
        return 1

    dp = repair.require_dspy()

    class NextPrompt(dp.Signature):
        """Write a short, self-contained prompt that a coding agent can follow to do one task."""
        task_id: str = dp.InputField()
        task: str = dp.InputField()
        rules: str = dp.InputField()
        repo_files: str = dp.InputField(desc="the only existing files you may name; never invent a path")
        agent_prompt: str = dp.OutputField(desc="under 200 words, imperative, names the files to read first")
        checks: str = dp.OutputField(desc="how to verify it; say what stays unproven")

    files = subprocess.run(["git", "show", "--name-only", "--format=", args.files_from], cwd=ROOT,
                           capture_output=True, text=True, check=True).stdout.strip()

    lm = repair.resolve_native_dspy_lm_v1(timeout_s=10.0).copy(max_tokens=4096)
    program = dp.Predict(NextPrompt)
    stamp = datetime.datetime.now().strftime("%Y%m%dT%H%M%S")
    out = ROOT / ".tmp" / "dspy-prompts" / f"batch-selfprompt-{stamp}.jsonl"
    out.parent.mkdir(parents=True, exist_ok=True)
    failed = 0
    with out.open("x", encoding="utf-8") as fh:
        for task_id, task in rows:
            record = {"task_id": task_id, "task": task, "model": lm.model, "authority": "PROPOSAL_ONLY"}
            try:
                with dp.context(lm=lm):
                    pred = program(task_id=task_id, task=task, rules=RULES, repo_files=files)
                named = set(re.findall(r"[\w.\-/\[\]()]+\.(?:ts|svelte|py|sql|json|md)\b", pred.agent_prompt))
                unknown = sorted(n for n in named if not any(f.endswith(n) for f in files.splitlines()))
                record |= {"status": "OK", "agent_prompt": pred.agent_prompt, "checks": pred.checks,
                           "messages": lm.history[-1].get("messages"), "unknown_paths": unknown}
            except Exception as exc:  # record the failure and continue
                failed += 1
                record |= {"status": "FAILED", "error": f"{type(exc).__name__}: {str(exc)[:300]}"}
            fh.write(json.dumps(record, ensure_ascii=False, default=str) + "\n")
            fh.flush()
            print(task_id, record["status"], flush=True)
    print(f"saved {len(rows) - failed}/{len(rows)} -> {out}")
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
