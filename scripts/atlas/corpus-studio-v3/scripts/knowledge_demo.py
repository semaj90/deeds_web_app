import argparse,json
from atlas_studio.knowledge import export
from atlas_studio.topology import synthetic
from atlas_studio.core import encode,immutable_write
from pathlib import Path
p=argparse.ArgumentParser(); p.add_argument('--store',default='studio-data'); p.add_argument('--output',default='studio-diagnostics'); p.add_argument('--shacl',action='store_true'); a=p.parse_args()
r=export(a.store,'ontology/capabilities.obo',Path(a.output)/'knowledge','ontology/shapes.ttl' if a.shacl else None)
t=synthetic(); immutable_write(Path(a.output)/'topology-synthetic.json',encode(t)); print(json.dumps({'observations':len(r['observations']),'mapping_proposals':len(r['mappings']),'topology':t},indent=2))
