"""One bounded proposal from ranked, source-verified evidence. No durable writes."""
import hashlib
import json
from pathlib import Path
import requests

root = Path(__file__).resolve().parents[2]
base = root / '.tmp/review'
url = 'http://127.0.0.1:8090'
def sha(b):
    return hashlib.sha256(b).hexdigest()
def post(route, data):
    response = requests.post(url + route, json=data, timeout=120, allow_redirects=False)
    response.raise_for_status()
    return response.json()

raw = (base / 'wave48-ranked-ace-proposal-v2.json').read_bytes()
packet = json.loads(raw)
if packet['productionAdmission'] or packet['workspaceAdmission'] or packet['trainingEligible']:
    raise ValueError('PROPOSAL_ONLY_REQUIRED')
ranking = (base / 'wave48-frozen-rrf-diagnostic-v1.json').read_bytes()
corpus = (base / 'wave48-frozen-enriched-v4.ndjson').read_bytes()
queries = (base / 'wave48-evaluation-cohorts-v4-queries.ndjson').read_bytes()
if sha(ranking) != packet['rankingSha256'] or sha(corpus) != packet['corpusSha256']:
    raise ValueError('RANK_BINDING')
query = next(q for q in map(json.loads, queries.splitlines()) if sha(q['query'].encode()) == packet['querySha256'])
docs = {r['candidateId']:r for r in map(json.loads, corpus.splitlines())}
evidence = []
for e in packet['evidence']:
    file = (root / e['sourceRef']).resolve()
    if not file.is_relative_to(root):
        raise ValueError('SOURCE_SCOPE')
    data = file.read_bytes()
    span = data[e['startByte']:e['endByte']]
    if ('sha256:' + sha(data) != e['sourceRevision'] or sha(span) != e['contentSha256']
            or span.decode('utf8') != e['excerpt'] or e['ref'].split(':', 1)[1] not in docs):
        raise ValueError('SOURCE_BINDING')
    evidence.append(e)
response = requests.get(url + '/props', timeout=10, allow_redirects=False)
response.raise_for_status()
props = response.json()
if props.get('model_alias') != packet['model'] or not props.get('build_info'):
    raise ValueError('MODEL_BINDING')
messages = [{'role':'system','content':'Write a concrete one to three sentence recommendation answering the query. Explain which symbol to inspect and why, using only supplied evidence. Put the source ID only in evidenceId. Do not claim execution.'},
            {'role':'user','content':json.dumps({'query':query['query'],'manifest':packet['manifest']['identityChecksum'],
                                               'evidence':evidence},ensure_ascii=False)}]
prompt = post('/apply-template', {'messages':messages,'add_generation_prompt':True})['prompt']
tokens = post('/tokenize', {'content':prompt,'add_special':False,'parse_special':True})['tokens']
if not tokens or len(tokens) > 4096:
    raise ValueError('TOKEN_BUDGET')
schema = {'type':'object','properties':{'recommendation':{'type':'string'},
          'evidenceId':{'type':'string','enum':[e['ref'] for e in evidence]}},
          'required':['recommendation','evidenceId'],'additionalProperties':False}
result = post('/v1/chat/completions', {'model':props['model_alias'],'messages':messages,'temperature':0,
    'max_tokens':384,'stream':False,'chat_template_kwargs':{'enable_thinking':False},
    'response_format':{'type':'json_schema','json_schema':{'name':'ranked_proposal','schema':schema}}})
choice = result['choices'][0]
proposal = json.loads(choice['message']['content'])
if (choice['finish_reason'] != 'stop' or set(proposal) != {'recommendation','evidenceId'}
        or proposal['evidenceId'] not in [e['ref'] for e in evidence]
        or len(proposal['recommendation'].strip()) < 50):
    raise ValueError('OUTPUT_INVALID')
receipt = {'schema':'atlas.wave48.ranked-ace-synthesis.v1','packetSha256':sha(raw),
    'modelAlias':props['model_alias'],'modelIdentitySha256':sha(json.dumps(
        [props.get('model_path'),props['build_info'],props['model_alias']]).encode()),
    'promptSha256':sha(prompt.encode()),'promptTokens':len(tokens),'usage':result.get('usage'),
    'finishReason':choice['finish_reason'],'proposal':proposal,'sourceSpanVerified':True,
    'semanticReview':'PENDING','executionAuthorized':False,'canonicalAuthority':False,
    'productionAdmission':False,'trainingEligible':False}
with (base / 'wave48-ranked-ace-synthesis-v3.json').open('x',encoding='utf8') as out:
    json.dump(receipt,out,indent=2)
print(json.dumps({'tokens':len(tokens),'finish':choice['finish_reason'],'sourceCount':len(evidence)}))
