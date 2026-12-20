"""Condense observed package runtime dependencies into a proposal-only DAG."""
import argparse
import hashlib
import json
from pathlib import Path
import networkx as nx


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def main():
    p = argparse.ArgumentParser()
    p.add_argument('review', type=Path)
    p.add_argument('output', type=Path)
    a = p.parse_args()
    edges = json.loads((a.review / 'package-runtime-edges.json').read_text())
    owners = {}
    for line in (a.review / 'ownership.ndjson').open(encoding='utf8'):
        row = json.loads(line)
        if row['reason'] == 'NAMED_PACKAGE_MANIFEST':
            owners[row['witness']['path']] = row['owner']
    graph = nx.DiGraph()
    graph.add_nodes_from(owners)
    graph.add_edges_from((e['from'], e['to']) for e in edges)
    components = sorted((sorted(c) for c in nx.strongly_connected_components(graph)), key=lambda c: c[0])
    component_of = {n:i for i,c in enumerate(components) for n in c}
    dag = nx.DiGraph()
    dag.add_nodes_from(range(len(components)))
    dag.add_edges_from((component_of[u],component_of[v]) for u,v in graph.edges if component_of[u] != component_of[v])
    # Edges point from consumer to prerequisite.
    order = list(nx.lexicographical_topological_sort(dag.reverse(copy=False)))
    result = dict(schema='atlas.workstation-extraction-dag.v1', authority='PROPOSAL_ONLY',
                  inputSha256={f:digest(a.review / f) for f in ['ownership.ndjson','package-runtime-edges.json']},
                  components=[dict(id=i,packages=c,owners=sorted({owners.get(n,'UNCLASSIFIED') for n in c}),
                                   cyclic=len(c)>1) for i,c in enumerate(components)],
                  dependencyEdges=sorted(dag.edges), prerequisiteFirstOrder=order,
                  limitations=['Static resolved runtime imports across proposed owners only',
                               'Dynamic, external, configuration and service dependencies require review',
                               'No files moved'])
    with a.output.open('x', encoding='utf8') as f:
        json.dump(result, f, indent=2)
        f.write('\n')
    print(json.dumps(dict(packages=len(graph), edges=graph.number_of_edges(),
                          components=len(components), cyclic=sum(len(c)>1 for c in components))))


if __name__ == '__main__':
    main()
