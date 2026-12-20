"""Bounded exact duplicate review of scratch files. Never removes files."""
import argparse
import collections
import hashlib
import json
import os
from pathlib import Path


def allocated_bytes(stat):
    return getattr(stat, 'st_blocks', None) * 512 if hasattr(stat, 'st_blocks') else None


def inspect(root, max_files, max_hash_bytes, min_bytes):
    root = root.resolve(strict=True)
    sizes = collections.defaultdict(list)
    scanned = errors = 0
    for base, dirs, files in os.walk(root, followlinks=False):
        dirs.sort()
        dirs[:] = [d for d in dirs if not (Path(base) / d).is_symlink()]
        for name in sorted(files):
            if scanned >= max_files:
                break
            p = Path(base) / name
            try:
                if p.is_symlink():
                    continue
                s = p.stat()
                scanned += 1
                if s.st_size >= min_bytes:
                    sizes[s.st_size].append((p, s))
            except OSError:
                errors += 1
        if scanned >= max_files:
            break
    hashed = 0
    groups = []
    for size, entries in sorted(sizes.items(), reverse=True):
        if len(entries) < 2:
            continue
        by_hash = collections.defaultdict(list)
        for p, s in entries:
            if hashed + size > max_hash_bytes:
                continue
            try:
                h = hashlib.sha256()
                with p.open('rb') as f:
                    for chunk in iter(lambda: f.read(1024 * 1024), b''):
                        h.update(chunk)
                after = p.stat()
                if (s.st_size, s.st_mtime_ns) != (after.st_size, after.st_mtime_ns):
                    errors += 1
                    continue
                hashed += size
                by_hash[h.hexdigest()].append((p, s))
            except OSError:
                errors += 1
        for checksum, matches in by_hash.items():
            if len(matches) < 2:
                continue
            identities = {(s.st_dev, s.st_ino) for _, s in matches if s.st_ino}
            known = all(s.st_ino for _, s in matches)
            groups.append(dict(sha256=checksum, logicalBytesPerFile=size,
                               paths=[str(p.relative_to(root)) for p, _ in matches],
                               distinctFileIdentities=len(identities) if known else None,
                               allocatedBytes=[allocated_bytes(s) for _, s in matches],
                               logicalDuplicateBytes=size * (len(identities)-1) if known else None,
                               recoveryStatus='REFERENCE_REVIEW_REQUIRED'))
    return dict(scannedFiles=scanned, scanLimitReached=scanned >= max_files,
                hashedBytes=hashed, hashBudgetBytes=max_hash_bytes, errors=errors,
                groups=groups, authority='PROPOSAL_ONLY', deletions=0,
                limitation='Logical duplicate bytes are not guaranteed allocated space recovery')


if __name__ == '__main__':
    p = argparse.ArgumentParser()
    p.add_argument('--root', type=Path, required=True)
    p.add_argument('--output', type=Path, required=True)
    p.add_argument('--max-files', type=int, default=20000)
    p.add_argument('--max-hash-bytes', type=int, default=512 * 1024 * 1024)
    p.add_argument('--min-bytes', type=int, default=1024 * 1024)
    a = p.parse_args()
    if min(a.max_files, a.max_hash_bytes, a.min_bytes) <= 0:
        p.error('limits must be positive')
    result = inspect(a.root, a.max_files, a.max_hash_bytes, a.min_bytes)
    with a.output.open('x', encoding='utf8') as f:
        json.dump(result, f, indent=2)
        f.write('\n')
    print(json.dumps({k:v for k,v in result.items() if k != 'groups'} | {'groups':len(result['groups'])}))
