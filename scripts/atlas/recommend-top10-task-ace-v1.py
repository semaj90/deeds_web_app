"""Bounded proposal-only synthesis for the source-verified TOP10 task packet."""
import hashlib
import json
from pathlib import Path
import requests

ROOT = Path(__file__).resolve().parents[2]
BASE = ROOT / '.tmp/review'
URL = 'http://127.0.0.1:8090'


def sha(data):
    return hashlib.sha256(data).hexdigest()


def main():
    packet_bytes = (BASE / 'wave48-top10-task-ace-v2.json').read_bytes()
    packet = json.loads(packet_bytes)
    refs = {}
    for e in packet['evidence']:
        source = (ROOT / e['sourceRef']).resolve()
        if not source.is_relative_to(ROOT):
            raise ValueError('SOURCE_SCOPE')
        raw = source.read_bytes()
        span = raw[e['startByte']:e['endByte']]
        if 'sha256:' + sha(raw) != e['sourceRevision'] or sha(span) != e['spanSha256'] or span.decode() != e['excerpt']:
            raise ValueError('SOURCE_BINDING')
        refs[e['ref']] = e
    props_response = requests.get(URL + '/props', timeout=10)
    props_response.raise_for_status()
    props = props_response.json()
    if props.get('model_alias') != 'ornith-1.5-9b' or not props.get('build_info'):
        raise ValueError('MODEL_IDENTITY')
    messages = [{'role': 'system', 'content': 'Write a concrete implementation recommendation in at least two sentences. Identify the functions to change and the tests to run. Cite only supplied evidence IDs. Never claim execution or approval.'},
                {'role': 'user', 'content': json.dumps({'task': packet['task'], 'manifest': packet['manifest']['identityChecksum'],
                                                        'evidence': list(refs.values())}, ensure_ascii=False)}]
    def post(route, body):
        response = requests.post(URL + route, json=body, timeout=120)
        response.raise_for_status()
        return response.json()
    prompt = post('/apply-template', {'messages': messages, 'add_generation_prompt': True})['prompt']
    tokens = post('/tokenize', {'content': prompt, 'add_special': False, 'parse_special': True})['tokens']
    if not tokens or len(tokens) > 4096:
        raise ValueError('TOKEN_BUDGET')
    schema = {'type': 'object', 'properties': {'recommendation': {'type': 'string'},
              'evidenceId': {'type': 'string', 'enum': list(refs)}}, 'required': ['recommendation', 'evidenceId'], 'additionalProperties': False}
    result = post('/v1/chat/completions', {'model': props['model_alias'], 'messages': messages, 'temperature': 0,
                  'max_tokens': 384, 'stream': False, 'chat_template_kwargs': {'enable_thinking': False},
                  'response_format': {'type': 'json_schema', 'json_schema': {'name': 'top10_proposal', 'schema': schema}}})
    choice = result['choices'][0]
    proposal = json.loads(choice['message']['content'])
    if choice['finish_reason'] != 'stop' or set(proposal) != {'recommendation', 'evidenceId'} or proposal['evidenceId'] not in refs or len(proposal['recommendation'].strip()) < 80:
        raise ValueError('OUTPUT_INVALID')
    report = {'schema': 'atlas.top10-task-synthesis.v1', 'packetSha256': sha(packet_bytes), 'task': packet['task']['taskKey'],
              'modelAlias': props['model_alias'], 'modelIdentitySha256': sha(json.dumps([props.get('model_path'), props['build_info'], props['model_alias']]).encode()),
              'promptSha256': sha(prompt.encode()), 'promptTokens': len(tokens), 'usage': result.get('usage'),
              'finishReason': choice['finish_reason'], 'proposal': proposal, 'sourceSpanVerified': True,
              'semanticReview': 'PENDING', 'executionAuthorized': False, 'productionAdmission': False, 'trainingEligible': False}
    with (BASE / 'wave48-top10-task-synthesis-v3.json').open('x', encoding='utf8') as out:
        json.dump(report, out, indent=2)
    print(json.dumps({'tokens': len(tokens), 'task': report['task'], 'finish': choice['finish_reason']}))


if __name__ == '__main__':
    main()
