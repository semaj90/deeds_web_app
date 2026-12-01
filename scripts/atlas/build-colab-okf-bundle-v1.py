#!/usr/bin/env python3
"""Build the upload bundle for the RTX PRO 6000 Colab notebook.

Local and read-only apart from one new zip under .tmp/colab-bundles/. Uploads nothing.
Includes git-tracked .okf files (untracked ones are skipped), the listed datasets and the
existing OaK kernel module. Stops without writing if any file contains a local env secret
value (12+ characters) or a known credential pattern. That screen cannot find short or
unlisted secrets, so review the manifest before uploading.

Usage: py -3.13 scripts/atlas/build-colab-okf-bundle-v1.py [--reviewed path.jsonl] [--dry-run]
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import subprocess
import sys
import zipfile
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DATASETS = (
    'memory/packets/lora-training-pairs.jsonl',
    'memory/packets/lora-training-pairs-contrastive.jsonl',
)
CODE = ('python/atlas_oak_kernel.py',)
ENV_FILES = ('.env', '.env.local', 'sveltekit-frontend/.env', 'sveltekit-frontend/.env.local',
             'sveltekit-frontend/.env.ldr.local')
SECRET_NAME = re.compile(r'PASSWORD|SECRET|TOKEN|API_?KEY|PRIVATE|CREDENTIAL|DATABASE_URL', re.I)
PATTERNS = re.compile(
    rb'-----BEGIN [A-Z ]*PRIVATE KEY-----|\bsk-[A-Za-z0-9_-]{24,}|\bhf_[A-Za-z0-9]{30,}'
    rb'|\bgh[pousr]_[A-Za-z0-9]{30,}|\bAKIA[0-9A-Z]{16}\b|postgres(?:ql)?://[^\s:/"\']+:[^\s@"\']+@')


def local_secret_values() -> dict[bytes, str]:
    values: dict[bytes, str] = {}
    for name in ENV_FILES:
        path = ROOT / name
        if not path.is_file():
            continue
        for line in path.read_text(encoding='utf-8', errors='replace').splitlines():
            hit = re.match(r'^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.+?)\s*$', line)
            if hit and SECRET_NAME.search(hit[1]):
                value = hit[2].strip().strip('"\'')
                if len(value) >= 12:
                    values[value.encode()] = hit[1]
    return values


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--reviewed', help='human-reviewed examples; stored as data/reviewed_examples.jsonl')
    parser.add_argument('--dry-run', action='store_true')
    args = parser.parse_args()

    tracked = subprocess.run(['git', 'ls-files', '-z', '.okf'], cwd=ROOT, capture_output=True, check=True).stdout
    entries: list[tuple[str, Path]] = [(p, ROOT / p) for p in tracked.decode().split('\0') if p]
    entries += [(f'data/{Path(p).name}', ROOT / p) for p in DATASETS]
    entries += [(f'code/{Path(p).name}', ROOT / p) for p in CODE]
    if args.reviewed:
        entries.append(('data/reviewed_examples.jsonl', Path(args.reviewed).resolve()))

    secrets = local_secret_values()
    files, blocked, payload = [], [], []
    for arcname, path in sorted(entries):
        if not path.is_file() or path.is_symlink():
            print(f'MISSING_OR_LINK: {arcname}', file=sys.stderr)
            return 2
        data = path.read_bytes()
        names = sorted({n for v, n in secrets.items() if v in data})
        if names or PATTERNS.search(data):
            blocked.append((arcname, names or ['credential pattern']))
        files.append({'path': arcname, 'bytes': len(data), 'sha256': hashlib.sha256(data).hexdigest()})
        payload.append((arcname, data))

    if blocked:
        for arcname, why in blocked:
            print(f'SECRET_SCREEN_BLOCKED: {arcname} ({", ".join(why)})', file=sys.stderr)
        return 3

    manifest = {
        'schema': 'atlas.colab-okf-bundle.v1',
        'createdAt': datetime.now(timezone.utc).isoformat(),
        'gitHead': subprocess.run(['git', 'rev-parse', 'HEAD'], cwd=ROOT, capture_output=True, text=True, check=True).stdout.strip(),
        'note': 'Working-tree bytes of tracked paths; gitHead does not prove they are committed.',
        'secretScreen': {'envValuesChecked': len(secrets), 'minLength': 12, 'hits': 0},
        'canonicalAuthority': False,
        'files': files,
    }
    total = sum(f['bytes'] for f in files)
    print(f'files={len(files)} bytes={total} envSecretsChecked={len(secrets)} hits=0')
    if args.dry_run:
        return 0

    out_dir = ROOT / '.tmp' / 'colab-bundles'
    out_dir.mkdir(parents=True, exist_ok=True)
    out = out_dir / f'atlas-okf-bundle-{datetime.now(timezone.utc):%Y%m%dT%H%M%SZ}.zip'
    with zipfile.ZipFile(out, 'x', compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr('manifest.json', json.dumps(manifest, indent=2))
        for arcname, data in payload:
            zf.writestr(arcname, data)
    print(f'wrote {out}')
    print(f'sha256 {hashlib.sha256(out.read_bytes()).hexdigest()}')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
