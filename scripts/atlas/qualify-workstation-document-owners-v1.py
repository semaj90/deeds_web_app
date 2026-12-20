"""Read explicit document ownership metadata; retain ambiguous documents for review."""
import argparse
import collections
import hashlib
import json
from pathlib import Path
import yaml


def sha(data):
    return hashlib.sha256(data).hexdigest()


def declared_owner(data, suffix):
    text = data.decode('utf-8-sig')
    if suffix in ('.yaml', '.yml'):
        # Only top-level metadata in small documents, never arbitrary nested records.
        if len(data) > 262144:
            return None
        obj = yaml.safe_load(text)
    elif suffix == '.md':
        lines = text.splitlines()
        if not lines or lines[0].strip() != '---':
            return None
        end = next((i for i in range(1, min(len(lines), 100)) if lines[i].strip() == '---'), None)
        if end is None:
            return None
        obj = yaml.safe_load('\n'.join(lines[1:end]))
    else:
        return None
    if not isinstance(obj, dict) or not isinstance(obj.get('owner'), str):
        return None
    return {'parent-atlas':'PARENT_ATLAS_CANDIDATE', 'legal-ai':'LEGAL_AI_CANDIDATE',
            'shared':'SHARED_REVIEW'}.get(obj['owner'].strip().lower())


def main():
    p = argparse.ArgumentParser()
    p.add_argument('--review', type=Path, required=True)
    p.add_argument('--out', type=Path, required=True)
    a = p.parse_args()
    receipt = json.loads((a.review/'receipt.json').read_text(encoding='utf8'))
    source = a.review/'ownership.ndjson'
    if sha(source.read_bytes()) != receipt['artifacts']['ownership.ndjson']:
        raise ValueError('OWNERSHIP_DIGEST_MISMATCH')
    rows = [json.loads(l) for l in source.open(encoding='utf8')]
    a.out.mkdir(parents=True, exist_ok=False)
    counts, errors, changed = collections.Counter(), 0, 0
    dest = a.out/'ownership.ndjson'
    with dest.open('x',encoding='utf8') as out:
        for row in rows:
            path = row['path']
            if row['proposedOwner'] == 'UNCLASSIFIED' and path.startswith(('docs/', '.okf/', 'openspec/')):
                f = Path(path)
                if f.suffix.lower() in {'.md','.yaml','.yml'}:
                    try:
                        data = f.read_bytes()
                        owner = declared_owner(data, f.suffix.lower())
                        if owner:
                            row.update(proposedOwner=owner, reason='DOCUMENT_DECLARED_OWNER_REVIEW',
                                       documentSha256=sha(data))
                            changed += 1
                    except (OSError, UnicodeError, yaml.YAMLError):
                        errors += 1
            counts[row['proposedOwner']] += 1
            out.write(json.dumps(row,separators=(',', ':'))+'\n')
    result=dict(schema='atlas.workstation-document-ownership.v1',authority='PROPOSAL_ONLY',
                revision=receipt['revision'],inputSha256=sha(source.read_bytes()),
                artifacts={'ownership.ndjson':sha(dest.read_bytes())},counts=dict(counts),
                updated=changed,readOrParseErrors=errors,
                limitation='Document metadata is an ownership proposal and does not authorize runtime or source admission')
    (a.out/'receipt.json').write_text(json.dumps(result,indent=2)+'\n',encoding='utf8')
    print(json.dumps(result))


if __name__ == '__main__':
    main()
