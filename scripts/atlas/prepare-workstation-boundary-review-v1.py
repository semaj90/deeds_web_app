"""Refine ownership proposals and inspect effective Compose mounts without a daemon.

Never moves files or starts services. Import evidence is advisory.
"""
import argparse
import collections
from contextlib import ExitStack
import hashlib
import json
import subprocess
from pathlib import Path


def digest(data):
    return hashlib.sha256(data).hexdigest()


def proposal(path, previous):
    if previous != 'UNCLASSIFIED':
        return previous, 'PREVIOUS_PROPOSAL'
    p = path.lower()
    if p.startswith(('packages/atlas-', 'packages/atlas/', 'sveltekit-frontend/scripts/atlas/', 'docs/atlas/')):
        return 'PARENT_ATLAS_CANDIDATE', 'ATLAS_DIRECTORY'
    if p.startswith(('legal/', 'scripts/legal-audit/')):
        return 'LEGAL_AI_CANDIDATE', 'LEGAL_DIRECTORY'
    if p.startswith(('docs/archive/', 'sveltekit-frontend/scripts/phase104-backups/', 'memory/runs/')):
        return 'ARCHIVE_REVIEW', 'HISTORICAL_DIRECTORY'
    return 'UNCLASSIFIED', 'REQUIRES_OWNER_REVIEW'


def main():
    p = argparse.ArgumentParser()
    p.add_argument('--plan', required=True, type=Path)
    p.add_argument('--boundary', required=True, type=Path)
    p.add_argument('--out', required=True, type=Path)
    args = p.parse_args()
    root = Path(__file__).resolve().parents[2]
    out = args.out.resolve()
    if not out.is_relative_to((root / '.tmp/review').resolve()) or out.exists():
        raise ValueError('NEW_REVIEW_DIRECTORY_REQUIRED')
    plan = json.loads((args.plan / 'receipt.json').read_text())
    manifest = (args.plan / 'git-path-proposals.ndjson').read_bytes()
    if digest(manifest) != plan['manifestSha256']:
        raise ValueError('MANIFEST_CHECKSUM_MISMATCH')
    boundary = json.loads((args.boundary / 'receipt.json').read_text())
    if boundary['planSha256'] != digest((args.plan / 'receipt.json').read_bytes()):
        raise ValueError('BOUNDARY_PLAN_MISMATCH')
    for name, expected in boundary['artifacts'].items():
        if digest((args.boundary / name).read_bytes()) != expected:
            raise ValueError('BOUNDARY_ARTIFACT_MISMATCH')
    rows = [json.loads(line) for line in manifest.splitlines()]
    if len({r['path'] for r in rows}) != plan['pathCount']:
        raise ValueError('DUPLICATE_OR_MISSING_PATH')
    contexts = {r['path']: r for r in map(json.loads, (args.boundary / 'unclassified-review.ndjson').open(encoding='utf8'))}
    counts = collections.Counter()
    out.mkdir(parents=True, exist_ok=False)
    labels = ('PARENT_ATLAS_CANDIDATE', 'LEGAL_AI_CANDIDATE', 'SHARED_REVIEW', 'ARCHIVE_REVIEW', 'UNCLASSIFIED')
    with ExitStack() as stack:
        f = stack.enter_context((out / 'ownership-review.ndjson').open('x', encoding='utf8', newline='\n'))
        partitions = {label: stack.enter_context((out / (label.lower() + '.ndjson')).open('x', encoding='utf8', newline='\n')) for label in labels}
        for row in rows:
            label, reason = proposal(row['path'], row['proposedOwner'])
            counts[label] += 1
            context = contexts.get(row['path'], {})
            item = dict(**row, reviewOwner=label, reason=reason, neighboringOwners=context.get('neighboringOwners', []),
                        authority='PROPOSAL_ONLY')
            line = json.dumps(item, ensure_ascii=True, separators=(',', ':')) + '\n'
            f.write(line)
            partitions[label].write(line)
    configs = []
    for name, files in [('base', ['docker-compose.yml']),
                        ('workstation', ['docker-compose.yml', 'docker/atlas-workstation-retrieval.override.yml',
                                         'docker/atlas-workstation-retrieval-cpu-query.override.yml']),
                        ('gpu-overlay', ['docker-compose.yml', 'docker/docker-compose.gpu.yml'])]:
        command = ['docker', 'compose', *[arg for f in files for arg in ('-f', f)],
                   'config', '--no-interpolate', '--no-env-resolution', '--format', 'json']
        try:
            result = subprocess.run(command, cwd=root, capture_output=True, text=True, timeout=30, check=True)
            config = json.loads(result.stdout)
            services = {}
            for key, spec in config.get('services', {}).items():
                services[key] = dict(container=spec.get('container_name'), profiles=spec.get('profiles', []),
                                     mounts=[{k: m.get(k) for k in ('type', 'source', 'target', 'read_only')}
                                             for m in spec.get('volumes', []) if isinstance(m, dict)])
            configs.append(dict(name=name, files=files, status='COMPOSE_CONFIG_RESOLVED', services=services,
                                volumes={k: {x: v.get(x) for x in ('name', 'external')} for k, v in config.get('volumes', {}).items()}))
        except (OSError, subprocess.SubprocessError, ValueError):
            configs.append(dict(name=name, files=files, status='COMPOSE_CONFIG_UNVERIFIED'))
    (out / 'effective-compose-mounts.json').write_text(json.dumps(configs, indent=2) + '\n', encoding='utf8')
    report = dict(schema='atlas.workstation-boundary-review.v2', authority='PROPOSAL_ONLY',
                  revision=plan['revision'], pathCount=len(rows), counts=dict(counts),
                  planSha256=digest((args.plan / 'receipt.json').read_bytes()),
                  boundarySha256=digest((args.boundary / 'receipt.json').read_bytes()),
                  artifacts={f.name: digest(f.read_bytes()) for f in out.iterdir()},
                  liveDocker='UNVERIFIED', physicalSeparation=False,
                  limitations=['Directory and import context are review hints only',
                               'Compose config is declarative; live container mounts require Docker Engine',
                               'No files, containers, volumes, or database records moved'])
    (out / 'receipt.json').write_text(json.dumps(report, indent=2) + '\n', encoding='utf8')
    print(json.dumps(dict(paths=len(rows), counts=dict(counts), compose=[c['status'] for c in configs], output=str(out))))


if __name__ == '__main__':
    main()
