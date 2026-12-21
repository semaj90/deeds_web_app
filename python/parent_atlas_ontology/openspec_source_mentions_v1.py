"""Bounded exact OBO mentions in revision-verified OpenSpec task blocks."""
import hashlib
import re
from pathlib import Path


def sha(data: bytes) -> str:
    return 'sha256:' + hashlib.sha256(data).hexdigest()


def mention_index(terms):
    names = {}
    for term in terms:
        for name in [term.name, *(s for s, scope in term.synonyms if scope == 'EXACT')]:
            if name and len(name.strip()) >= 3:
                names.setdefault(name.strip().casefold(), set()).add(term.id)
    unique = {name: next(iter(ids)) for name, ids in names.items() if len(ids) == 1}
    pattern = re.compile(r'(?<!\w)(?:' + '|'.join(re.escape(n) for n in sorted(unique, key=lambda n: (-len(n), n))) + r')(?!\w)', re.IGNORECASE) if unique else None
    return unique, pattern


def source_mentions(root: Path, packet: dict, index: dict) -> list[dict]:
    ref = packet.get('sourceRef')
    if not isinstance(ref, str):
        return []
    path = (root / ref).resolve()
    if not path.is_relative_to(root.resolve()) or path.name != 'tasks.md' or not path.is_file():
        return []
    raw = path.read_bytes()
    if sha(raw) != packet.get('sourceFileSha256'):
        return []
    lines = raw.decode('utf-8').split('\n')
    result = []
    names, pattern = index
    if pattern is None:
        return []
    for task in packet.get('topOpenTasks', [])[:32]:
        i = task.get('line', 0) - 1
        if not 0 <= i < len(lines) or not re.match(r'^\s*[-*+]\s*\[[ xX~]\]\s+', lines[i]):
            continue
        indent = len(lines[i]) - len(lines[i].lstrip())
        block = [lines[i]]
        for line in lines[i + 1:i + 60]:
            if line.strip() and len(line) - len(line.lstrip()) <= indent:
                break
            block.append(line)
        while block and not block[-1].strip():
            block.pop()
        normalized = '\n'.join(line.rstrip() for line in block)
        if sha(normalized.encode()) != task.get('blockHash'):
            continue
        prefix = '\n'.join(lines[:i]) + ('\n' if i else '')
        text = '\n'.join(block)
        for match in pattern.finditer(text):
            concept = names.get(match.group().casefold())
            if not concept:
                continue
            start = len((prefix + text[:match.start()]).encode())
            end = start + len(match.group().encode())
            result.append({'conceptId': concept, 'surface': match.group(), 'start': start, 'end': end,
                           'taskKey': task.get('taskKey'), 'blockHash': task['blockHash']})
        if result:
            break
    return sorted(result, key=lambda m: (m['start'], -(m['end'] - m['start']), m['conceptId']))[:32]
