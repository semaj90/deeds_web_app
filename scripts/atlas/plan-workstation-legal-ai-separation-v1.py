"""Read-only ownership proposal for Git paths and Compose services.

Outputs a new scratch report. Path classification is advisory and never moves files.
"""
import argparse
import collections
import hashlib
import json
import re
import subprocess
from pathlib import Path

import yaml


class ComposeLoader(yaml.SafeLoader):
    pass


def compose_tag(loader, node):
    if isinstance(node, yaml.SequenceNode):
        return loader.construct_sequence(node, deep=True)
    if isinstance(node, yaml.MappingNode):
        return loader.construct_mapping(node, deep=True)
    return loader.construct_scalar(node)


ComposeLoader.add_constructor('!override', compose_tag)
ComposeLoader.add_constructor('!reset', compose_tag)


def owner(path, registered=frozenset()):
    p = path.lower()
    if p.startswith(('.archive/', 'gsd_archives/', 'deeds_labs/', 'backups/')) or '/archived/' in p:
        return 'ARCHIVE_REVIEW'
    if any(x in p for x in ('go-retrieval', 'go-embedding', 'search-runtime', 'legal-ai-parent-atlas')):
        return 'SHARED_REVIEW'
    if p in registered:
        return 'PARENT_ATLAS_CANDIDATE'
    if any(x in p for x in ('legal-ai-parent-atlas', 'legal_ai', 'legal-ai', '/legal/')):
        return 'SHARED_REVIEW' if 'atlas' in p else 'LEGAL_AI_CANDIDATE'
    if ('parent-atlas' in p or 'parent_atlas' in p or p.startswith(('python/atlas_', 'python/atlas/', 'python/atlas_compute/', 'python/atlas_graph_runtime/', 'scripts/atlas/', 'packages/parent-atlas/', '.parent-atlas/'))):
        return 'PARENT_ATLAS_CANDIDATE'
    if p.startswith(('docker/', 'docker-compose', 'services/', 'drizzle/', 'sveltekit-frontend/src/', 'proto/')):
        return 'SHARED_REVIEW'
    if p.startswith('legal/'):
        return 'LEGAL_AI_CANDIDATE'
    return 'UNCLASSIFIED'


def service_owner(service, container):
    if service in ('go-retrieval-service', 'go-embedding-service', 'go-search-service', 'langgraph-synthesis',
                   'legal-ai-go-retrieval', 'postgres', 'qdrant', 'valkey', 'rabbitmq', 'neo4j',
                   'seaweedfs-master', 'seaweedfs-volume', 'seaweedfs-filer', 'seaweedfs-s3',
                   'couchdb', 'searxng', 'nats', 'bifrost', 'legal-ai-gpu', 'gpu-monitor'):
        return 'SHARED_REVIEW'
    if service.startswith('atlas-') or (container or '').startswith('atlas-'):
        return 'PARENT_ATLAS_CANDIDATE'
    return 'SHARED_REVIEW'


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--out', required=True)
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[2]
    out = Path(args.out).resolve()
    if not out.is_relative_to((root / '.tmp/review').resolve()) or out.exists():
        raise ValueError('NEW_REVIEW_DIRECTORY_REQUIRED')
    raw = subprocess.check_output(['git', 'ls-files', '--stage', '-z'], cwd=root)
    revision = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=root, text=True).strip()
    registry_path = root / 'docs/architecture/runtime-ownership-registry.json'
    registry = json.loads(registry_path.read_text(encoding='utf-8-sig'))
    registered = set()
    def collect(value):
        if isinstance(value, dict):
            if isinstance(value.get('path'), str):
                registered.update(p.strip().replace('\\', '/').lower() for p in value['path'].split(';') if p.strip())
            for child in value.values():
                collect(child)
        elif isinstance(value, list):
            for child in value:
                collect(child)
    collect(registry)
    entries, counts = [], collections.Counter()
    for item in raw.split(b'\0'):
        if not item:
            continue
        meta, path = item.split(b'\t', 1)
        mode, blob, stage = meta.decode().split()
        path = path.decode('utf-8', 'surrogateescape')
        label = owner(path, registered)
        counts[label] += 1
        entries.append(dict(path=path, gitIndexBlob=blob, stage=int(stage), mode=mode, proposedOwner=label))
    compose = []
    for name in ('docker-compose.yml', 'docker/docker-compose.gpu.yml', 'docker/atlas-workstation-retrieval.override.yml', 'docker/atlas-workstation-retrieval-cpu-query.override.yml'):
        file = root / name
        if not file.is_file():
            continue
        doc = yaml.load(file.read_text(encoding='utf-8-sig'), Loader=ComposeLoader) or {}
        for service, spec in (doc.get('services') or {}).items():
            spec = spec or {}
            container = spec.get('container_name')
            label = service_owner(service, container)
            mounts = []
            for mount in spec.get('volumes', []):
                if isinstance(mount, dict):
                    mounts.append({k: mount.get(k) for k in ('type', 'source', 'target', 'read_only')})
                elif isinstance(mount, str):
                    parts = mount.split(':')
                    if len(parts) >= 2 and not re.match(r'^[A-Za-z]$', parts[0]):
                        mounts.append(dict(source=parts[0], target=parts[1], read_only=len(parts) > 2 and 'ro' in parts[2].split(',')))
            compose.append(dict(file=name, service=service, container=container, proposedOwner=label,
                                profiles=spec.get('profiles', []), mounts=mounts))
    out.mkdir(parents=True, exist_ok=False)
    manifest = out / 'git-path-proposals.ndjson'
    grouped = collections.defaultdict(list)
    with manifest.open('x', encoding='utf-8', newline='\n') as f:
        for entry in entries:
            f.write(json.dumps(entry, ensure_ascii=True, separators=(',', ':')) + '\n')
            grouped[entry['proposedOwner']].append(entry)
    artifacts = {}
    for label, rows in sorted(grouped.items()):
        folder = out / label.lower()
        folder.mkdir()
        target = folder / 'paths.ndjson'
        with target.open('x', encoding='utf-8', newline='\n') as f:
            for entry in rows:
                f.write(json.dumps(entry, ensure_ascii=True, separators=(',', ':')) + '\n')
        artifacts[str(target.relative_to(out)).replace('\\', '/')] = hashlib.sha256(target.read_bytes()).hexdigest()
    if sum(map(len, grouped.values())) != len(entries) or len({e['path'] for e in entries}) != len(entries):
        raise ValueError('INDEX_PATHS_NOT_UNIQUE')
    report = dict(schema='atlas.workstation-legal-ai-separation-plan.v1', authority='PROPOSAL_ONLY',
                  revision=revision, scope='Git index paths and declared Compose services only',
                  pathCount=len(entries), counts=dict(counts), compose=compose,
                  partitionArtifacts=artifacts,
                  indexListingSha256=hashlib.sha256(raw).hexdigest(),
                  ownershipRegistrySha256=hashlib.sha256(registry_path.read_bytes()).hexdigest(),
                  manifestSha256=hashlib.sha256(manifest.read_bytes()).hexdigest(),
                  dockerRuntime='UNVERIFIED', physicalSeparation=False,
                  limitations=['Path heuristics require owner review', 'Untracked and ignored files excluded',
                               'Compose declarations do not establish running containers or volume ownership',
                               'Git index blobs do not attest working-tree bytes'])
    (out / 'receipt.json').write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8')
    print(json.dumps(dict(pathCount=len(entries), counts=dict(counts), composeDeclarations=len(compose), output=str(out))))


if __name__ == '__main__':
    main()
