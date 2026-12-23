"""Compare forward and reverse PPR with lexical/EG2 on source-witnessed imports."""
import hashlib
import json
import os
from pathlib import Path
import sys
os.environ['CUDA_VISIBLE_DEVICES'] = ''
ROOT=Path(__file__).resolve().parents[2]
sys.path.insert(0,str(ROOT/'python'))
sys.path.insert(0,str(ROOT))
import networkx as nx
from atlas_graph_runtime.tree_node_ppr_hmm_multihead_ranker_v1 import personalized_pagerank_topk_v1

def sha(b):
    return hashlib.sha256(b).hexdigest()

def main():
    base=ROOT/'.tmp/review'
    raw=(base/'wave48-frozen-import-witnesses-v1.json').read_bytes()
    g=json.loads(raw)
    draw=(base/'wave48-frozen-eg2-diagnostic-v2.json').read_bytes()
    sraw=(base/'wave48-frozen-bm25-diagnostic-v2.json').read_bytes()
    if sha(draw)!=g['denseSha256'] or sha(sraw)!=g['sparseSha256']:
        raise ValueError('LANE_BINDING')
    dense,sparse=json.loads(draw),json.loads(sraw)
    qraw=(base/'wave48-evaluation-cohorts-v4-queries.ndjson').read_bytes()
    if sha(qraw)!=dense['querySha256']: raise ValueError('QUERY_BINDING')
    queries=list(map(json.loads,qraw.splitlines()))
    corpus=list(map(json.loads,(base/'wave48-frozen-enriched-v4.ndjson').read_bytes().splitlines()))
    if sha((base/'wave48-frozen-enriched-v4.ndjson').read_bytes())!=g['corpusSha256']: raise ValueError('CORPUS_BINDING')
    lookup={r['candidateId']:r['sourceRef'] for r in corpus}
    results=[]
    for item in g['queries']:
        nodes={n['path']:n['revision'] for n in item['nodes']}
        if len(nodes)>128 or len(item['edges'])>1024: raise ValueError('GRAPH_BUDGET')
        for path,rev in nodes.items():
            file=(ROOT/path).resolve()
            if not file.is_relative_to(ROOT) or 'sha256:'+sha(file.read_bytes())!=rev: raise ValueError('NODE_DRIFT')
        edges=[]
        for e in item['edges']:
            if nodes[e['from']]!=e['sourceRevision'] or nodes[e['to']]!=e['targetRevision']: raise ValueError('EDGE_REVISION')
            b=(ROOT/e['from']).read_bytes()
            if sha(b[e['startByte']:e['endByte']])!=e['spanSha256']: raise ValueError('EDGE_SPAN')
            edges.append((e['from'],e['to']))
        i=item['queryOrdinal']; seeds=item['seeds']
        weights={p:1/(j+1) for j,p in enumerate(seeds)}
        weights={p:w/sum(weights.values()) for p,w in weights.items()}
        lanes={}
        for direction,pairs in [('forward',edges),('reverse',[(b,a) for a,b in edges])]:
            graph=nx.DiGraph(); graph.add_nodes_from(nodes); graph.add_edges_from(pairs)
            scores=personalized_pagerank_topk_v1(sorted(nodes),list(graph.edges),weights,iters=200,top_k=len(nodes))
            oracle=nx.pagerank(graph,alpha=.85,personalization={n:weights.get(n,0) for n in nodes},tol=1e-13,max_iter=1000)
            error=max(abs(s['pprScore']-oracle[s['nodeId']]) for s in scores)
            if error>1e-8: raise ValueError('PPR_PARITY')
            lanes[direction]=dict((s['nodeId'],s['pprScore']) for s in scores)
            lanes[direction+'Error']=error
        dpaths=list(dict.fromkeys(lookup[c] for c in dense['results'][i]['top']))
        spaths=list(dict.fromkeys(lookup[c] for c in sparse['results'][i]['top']))
        def fuse(dirs):
            score={p:0.0 for p in seeds}
            for lane in [dpaths,spaths]+dirs:
                for j,p in enumerate(lane):
                    if p in score: score[p]+=1/(61+j)
            return sorted(score,key=lambda p:(-score[p],p))
        expected={lookup[c] for c in queries[i]['expectedCandidateIds']}
        rankings={'rrf':fuse([])}
        for direction in ['forward','reverse']:
            ranked=sorted((p for p in seeds if lanes[direction].get(p,0)>0),key=lambda p:(-lanes[direction][p],p))
            rankings[direction]=fuse([ranked])
        results.append({'ordinal':i,'expectedPaths':sorted(expected),'rankings':rankings,
            'reciprocalRanks':{k:next((1/(j+1) for j,p in enumerate(v) if p in expected),0) if expected else None for k,v in rankings.items()},
            'parityErrors':{k:lanes[k] for k in ['forwardError','reverseError']}})
    report={'schema':'atlas.frozen-graph-diagnostic.v1','witnessSha256':sha(raw),'queries':results,
        'graphAdmission':False,'productionAdmission':False,'trainingEligible':False,'labels':'PROVISIONAL_SOURCE_MATCH'}
    with (base/'wave48-frozen-graph-diagnostic-v1.json').open('x',encoding='utf8') as out: json.dump(report,out,separators=(',',':'))
    print(json.dumps({'queries':len(results),'maxPprError':max(max(r['parityErrors'].values()) for r in results)}))

if __name__=='__main__': main()
