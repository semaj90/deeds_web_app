"""Stream proposal-only Git path tiers to the existing DuckDB/Parquet owner."""
import argparse
import collections
import hashlib
import json
from pathlib import Path
import subprocess


def tier(path, owner):
    parts = path.lower().replace('\\', '/').split('/')
    if any(p in {'node_modules', '.git', '.venv', '__pycache__', 'build', 'dist'} for p in parts):
        return 'EXCLUDED'
    if owner == 'ARCHIVE_REVIEW':
        return 'COLD'
    if parts[0] in {'docs', '.okf'}:
        return 'WARM'
    if owner in {'PARENT_ATLAS_CANDIDATE', 'LEGAL_AI_CANDIDATE'}:
        return 'HOT'
    return 'UNDETERMINED'


def main():
    p = argparse.ArgumentParser()
    p.add_argument('--review', type=Path, required=True)
    p.add_argument('--out', type=Path, required=True)
    a = p.parse_args()
    receipt = json.loads((a.review / 'receipt.json').read_text(encoding='utf8'))
    source = a.review / 'ownership.ndjson'
    expected = receipt.get('outputSha256') or receipt.get('artifacts', {}).get('ownership.ndjson')
    if not expected or hashlib.sha256(source.read_bytes()).hexdigest() != expected:
        raise ValueError('OWNERSHIP_DIGEST_MISMATCH')
    a.out.mkdir(parents=True, exist_ok=False)
    counts = collections.Counter()
    ndjson = a.out / 'directory-tiers.ndjson'
    with source.open(encoding='utf8') as src, ndjson.open('x', encoding='utf8', newline='\n') as dst:
        for line in src:
            row = json.loads(line)
            owner = row['proposedOwner']
            temperature = tier(row['path'], owner)
            counts[temperature] += 1
            dst.write(json.dumps(dict(path=row['path'], gitIndexBlob=row['gitIndexBlob'],
                ownershipProposal=owner, tier=temperature,
                sourceValidity='UNVERIFIED', indexingEligibility='NOT_ADMITTED',
                authority='PROPOSAL_ONLY'), separators=(',', ':')) + '\n')
    parquet = a.out / 'directory-tiers.parquet'
    subprocess.run(['node', 'python/atlas_compute/offline-task-tiers-duckdb-v1.cjs',
                    str(ndjson), str(parquet)], check=True, timeout=300)
    result = dict(schema='atlas.workstation-directory-tiers.v1', authority='PROPOSAL_ONLY',
                  revision=receipt['revision'], counts=dict(counts),
                  artifacts={f.name:hashlib.sha256(f.read_bytes()).hexdigest() for f in (ndjson, parquet)},
                  limitations=['Temperature is proposed from path and ownership, not observed access',
                               'No source or embedding admission established'])
    (a.out / 'receipt.json').write_text(json.dumps(result, indent=2)+'\n', encoding='utf8')
    print(json.dumps(result))


if __name__ == '__main__':
    main()
