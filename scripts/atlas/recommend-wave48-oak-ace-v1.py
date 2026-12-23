"""One bounded local Ornith proposal over independently checked OAK ACE evidence."""
import hashlib
import json
from pathlib import Path
import requests

ROOT = Path(__file__).resolve().parents[2]
BASE = ROOT / '.tmp/review/wave48-oak-capture-index-v3'
sha = lambda b: hashlib.sha256(b).hexdigest()
read = lambda p: json.loads((BASE / p).read_bytes())
packet, evidence, receipt = read('ace-packet-v1.json'), read('ace-evidence-v1.json'), read('ace-readback-v1.json')
if sha((BASE / 'ace-packet-v1.json').read_bytes()) != receipt['packetSha256']:
    raise ValueError('PACKET_BINDING')
allowed = {c['chunkId']: c for c in evidence['evidence']}
if len(allowed) != len(evidence['evidence']):
    raise ValueError('DUPLICATE_EVIDENCE')
messages = [{'role': 'system', 'content': 'Return JSON with a concise recommendation and evidenceId. Use only the supplied source evidence. Do not claim approval or execution.'},
            {'role': 'user', 'content': packet['contextBlob'] + '\nAllowed evidence IDs: ' + json.dumps(list(allowed))}]
url = 'http://127.0.0.1:8090'
session = requests.Session()
def post(path, body, timeout=20):
    r = session.post(url + path, json=body, timeout=timeout); r.raise_for_status(); return r.json()
props = session.get(url + '/props', timeout=10); props.raise_for_status(); props = props.json()
if props['model_alias'] != receipt['modelAlias'] or sha(props['model_path'].encode()) != receipt['modelPathSha256']:
    raise ValueError('MODEL_DRIFT')
prompt = post('/apply-template', {'messages': messages, 'add_generation_prompt': True})['prompt']
tokens = len(post('/tokenize', {'content': prompt, 'add_special': True, 'parse_special': True})['tokens'])
if tokens > 4096:
    raise ValueError('TOKEN_BUDGET')
schema = {'type': 'object', 'properties': {'recommendation': {'type': 'string'},
          'evidenceId': {'type': 'string', 'enum': list(allowed)}},
          'required': ['recommendation', 'evidenceId'], 'additionalProperties': False}
response = post('/v1/chat/completions', {'model': props['model_alias'], 'messages': messages,
    'temperature': 0, 'max_tokens': 384, 'stream': False, 'chat_template_kwargs': {'enable_thinking': False},
    'response_format': {'type': 'json_schema', 'json_schema': {'name': 'oak_proposal', 'schema': schema}}}, 120)
choice = response['choices'][0]
proposal = json.loads(choice['message']['content'])
if (choice['finish_reason'] != 'stop' or set(proposal) != {'recommendation', 'evidenceId'}
        or proposal['evidenceId'] not in allowed or not isinstance(proposal['recommendation'], str)
        or not proposal['recommendation'].strip()):
    raise ValueError('PROPOSAL_INVALID')
source = allowed[proposal['evidenceId']]
result = {'schema': 'atlas.wave48.oak-recommendation.v1', 'proposal': proposal,
          'sourceRef': source['sourceRef'], 'sourceRevision': source['sourceRevision'],
          'sourceSpan': [source['startByte'], source['endByte']], 'sourceSha256': source['sha256'],
          'packetSha256': receipt['packetSha256'], 'promptSha256': sha(prompt.encode()), 'promptTokens': tokens,
          'reportedPromptTokens': response.get('usage', {}).get('prompt_tokens'),
          'completionTokens': response.get('usage', {}).get('completion_tokens'), 'finishReason': choice['finish_reason'],
          'modelAlias': props['model_alias'], 'semanticReview': 'PENDING', 'canonicalAuthority': False,
          'productionAdmission': False, 'trainingEligible': False, 'databaseWrites': False}
with (BASE / 'recommendation-v1.json').open('x', encoding='utf8') as f:
    json.dump(result, f, indent=2); f.write('\n')
print(json.dumps(result))
