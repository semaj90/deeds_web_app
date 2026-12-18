import hashlib
from pathlib import Path

import pytest


def test_unbound_checkpoint_is_refused(tmp_path):
    import parent_atlas_dspy_repair as repair
    logs = tmp_path / "logs"
    logs.mkdir()
    (logs / "gepa_state.bin").write_bytes(b"untrusted")
    with pytest.raises(ValueError, match="GEPA_CHECKPOINT_BINDING_MISSING"):
        repair.run_gepa_candidate_v1(object(), metric=object(), reflection_lm=object(),
            trainset=[1], valset=[2], log_dir=str(logs), artifact_dir=str(tmp_path / "artifacts"),
            corpus_checksum="sha256:" + "a" * 64, program_revision="fixture-v1")
from python import parent_atlas_dspy_repair as repair


def test_candidate_is_content_addressed_and_resume_is_bound(tmp_path, monkeypatch):
    class Program:
        def save(self, path):
            Path(path).write_bytes(b'{"instruction":"fixture"}')

    class Optimizer:
        def compile(self, program, *, trainset, valset):
            assert trainset == [1] and valset == [2]
            return program

    monkeypatch.setattr(repair, "build_gepa_optimizer_v1", lambda *a, **kw: Optimizer())
    args = dict(metric=object(), reflection_lm=object(), trainset=[1], valset=[2],
                log_dir=str(tmp_path / "logs"), artifact_dir=str(tmp_path / "artifacts"),
                corpus_checksum="sha256:" + "a" * 64, program_revision="fixture-v1")
    result = repair.run_gepa_candidate_v1(Program(), **args)
    payload = Path(result["artifactRef"]).read_bytes()
    assert result["artifactChecksum"] == "sha256:" + hashlib.sha256(payload).hexdigest()
    assert result["promotionAuthorized"] is False
    assert repair.run_gepa_candidate_v1(Program(), **args) == result
    with pytest.raises(ValueError, match="GEPA_RESUME_IDENTITY_MISMATCH"):
        repair.run_gepa_candidate_v1(Program(), **{**args, "program_revision": "other"})
