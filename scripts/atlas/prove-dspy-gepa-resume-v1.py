"""Exercise real pinned DSPy/GEPA checkpoint loading with an offline synthetic fixture."""
import argparse
import hashlib
import importlib.metadata
import json
import sys
from pathlib import Path
from unittest.mock import patch

import dspy
from dspy.utils.dummies import DummyLM
from gepa.core.state import GEPAState


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--run-dir", type=Path, required=True)
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[2]
    sys.path.insert(0, str(root / "python"))
    import parent_atlas_dspy_repair as repair
    run = args.run_dir.resolve()
    if not run.is_relative_to((root / ".tmp/atlas").resolve()):
        raise ValueError("GEPA_PROOF_OUTSIDE_LOCAL_SCRATCH")
    run.mkdir(parents=True, exist_ok=False)
    versions = {name: importlib.metadata.version(name) for name in ("dspy", "gepa")}
    if versions != {"dspy": "3.5.0", "gepa": "0.1.4"}:
        raise ValueError("GEPA_PROOF_VERSION_MISMATCH")
    dspy.configure(lm=DummyLM([{"answer": "wrong"}]))
    program = dspy.Predict("question -> answer")
    train = [dspy.Example(question=f"fixture {i}", answer="right").with_inputs("question") for i in range(6)]
    val = [dspy.Example(question=f"validation {i}", answer="right").with_inputs("question") for i in range(3)]
    def metric(example, prediction, trace=None, pred_name=None, pred_trace=None):
        return float(prediction.answer == example.answer)
    def proposer(candidate, reflective_dataset, components_to_update):
        return {key: candidate[key] + " Return the requested answer." for key in components_to_update}
    budget = [18]
    def optimizer_factory(metric, *, reflection_lm, log_dir, seed):
        return dspy.GEPA(metric=metric, instruction_proposer=proposer,
                         max_metric_calls=budget[0], log_dir=log_dir,
                         track_stats=True, seed=seed, num_threads=1, use_merge=False)
    def optimize():
        return repair.run_gepa_candidate_v1(program, metric=metric, reflection_lm=None,
            trainset=train, valset=val, log_dir=str(run / "optimizer"),
            artifact_dir=str(run / "artifacts"), corpus_checksum="sha256:" + hashlib.sha256(
                json.dumps({"train": [x.question for x in train], "val": [x.question for x in val]},
                           sort_keys=True).encode()).hexdigest(), program_revision="synthetic-fixture-v1")
    with patch.object(repair, "build_gepa_optimizer_v1", side_effect=optimizer_factory):
        first = optimize()
    state = run / "optimizer/gepa_state.bin"
    if not state.is_file():
        raise ValueError("GEPA_CHECKPOINT_MISSING")
    first_hash = hashlib.sha256(state.read_bytes()).hexdigest()
    budget[0] = 36
    with patch.object(repair, "build_gepa_optimizer_v1", side_effect=optimizer_factory), \
         patch.object(GEPAState, "load", wraps=GEPAState.load) as load:
        second = optimize()
        if not load.called:
            raise ValueError("GEPA_CHECKPOINT_NOT_LOADED")
    report = {"schema": "atlas.dspy-gepa-resume-fixture.v1", "versions": versions,
              "checkpointBeforeSha256": first_hash,
              "checkpointAfterSha256": hashlib.sha256(state.read_bytes()).hexdigest(),
              "checkpointLoadObserved": True, "atlasWrapperObserved": True,
              "firstArtifactChecksum": first["artifactChecksum"],
              "secondArtifactChecksum": second["artifactChecksum"],
              "syntheticFixture": True, "productionPromotion": False, "datastoreWritesPerformed": False}
    (run / "proof.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report))


if __name__ == "__main__":
    main()
