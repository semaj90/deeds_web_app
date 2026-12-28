"""CPU-only DSPy contract rehearsal with a deliberately invalid first citation."""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'python'))
from parent_atlas_dspy_repair import build_recommend_program_v2, run_recommend_request_v1
from dspy.utils import DummyLM

if __name__ == '__main__':
    request = json.load(sys.stdin)
    source, spec = request['tuples'][:2]
    refs = [ref for ref in request['allowedEvidenceRefs']
            if ref.startswith((source['file']+'#L', spec['object']+'#L'))]
    answer = dict(decision='RECOMMEND', abstain_reason='', owner_file=source['file'],
                  acceptance_command='', blockers=[], target_candidates=[source['file']],
                  evidence_refs=['fabricated'] if request['params']['round']=='1' else refs,
                  recommendation='Review the cited GPU access against the specification.',
                  next_validation_step='Check the adapter limits separately from available memory.')
    lm = DummyLM([answer])
    print(json.dumps(run_recommend_request_v1(request, build_recommend_program_v2(lm_resolver=lambda: lm))))
