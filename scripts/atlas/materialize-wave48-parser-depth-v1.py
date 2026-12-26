"""Read-only source parsing for the frozen 64-row diagnostic. No workspace admission."""
import hashlib
import json
from collections import Counter
from pathlib import Path
import sys
from tree_sitter_language_pack import get_parser

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'python'))
from atlas_compute.frozen_ast_depth_observation_v1 import observe_frozen_ast_depth_v1
sys_path_dir = str(__import__("pathlib").Path(__file__).resolve().parent)
__import__("sys").path.insert(0, sys_path_dir)
from wave48_run_names import run_name  # noqa: E402

def sha(b):
    return hashlib.sha256(b).hexdigest()

base = ROOT / '.tmp/review'
corpus_raw = (base / 'wave48-frozen-enriched-v4.ndjson').read_bytes()
feature_raw = (base / 'wave48-frozen-feature-diagnostic-v4.json').read_bytes()
features = json.loads(feature_raw)
if sha(corpus_raw) != features['corpusSha256'] or len(features['rows']) != 64:
    raise ValueError('FROZEN_BINDING')
corpus = {r['candidateId']: r for r in map(json.loads, corpus_raw.splitlines())}
parsers = {language: get_parser(language) for language in ('python', 'typescript', 'tsx', 'javascript')}
observations = []
for feature in features['rows']:
    row = corpus[feature['candidateId']]
    ref = row['sourceRef']
    path = (ROOT / ref).resolve()
    if not path.is_relative_to(ROOT) or row['sourceRevision'] != feature['sourceRevision']:
        raise ValueError('SOURCE_BINDING')
    language = ('tsx' if ref.endswith('.tsx') else 'typescript' if ref.endswith('.ts') else
                'javascript' if ref.endswith(('.js', '.mjs', '.cjs')) else 'python' if ref.endswith('.py') else None)
    if not language or not path.is_file():
        observation, reason = None, 'UNSUPPORTED_OR_MISSING_SOURCE'
    else:
        observation, reason = observe_frozen_ast_depth_v1(path.read_bytes(), {**row, 'parserLanguage': language}, parsers[language])
    observations.append({'candidateId': row['candidateId'], 'sourceRef': ref, 'sourceRevision': row['sourceRevision'],
                         'querySha256': feature['querySha256'], 'ordinalEpoch': feature['ordinalEpoch'],
                         'previousMaskU16': feature['maskU16'],
                         'proposedMaskU16': feature['maskU16'] | (1 << 11) if observation else feature['maskU16'],
                         'observation': observation, 'unavailableReason': reason})
report = {'schema': 'atlas.wave48.parser-depth-diagnostic.v1', 'corpusSha256': sha(corpus_raw),
          'featureInputSha256': sha(feature_raw), 'observations': observations,
          'availableDepth': sum(r['observation'] is not None for r in observations),
          'reasons': dict(Counter(r['unavailableReason'] for r in observations if r['unavailableReason'])),
          'canonicalAuthority': False, 'productionAdmission': False, 'trainingEligible': False}
with (base / run_name('wave48-parser-depth-diagnostic-v1.json')).open('x', encoding='utf8') as out:
    json.dump(report, out, indent=2); out.write('\n')
print(json.dumps({k: report[k] for k in ('availableDepth', 'reasons')}))
