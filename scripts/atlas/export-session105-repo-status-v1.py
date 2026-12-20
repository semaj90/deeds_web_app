"""Export a bounded, read-only Session 105 status proposal from PostgreSQL and local bytes."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess


def sha(data):
    return 'sha256:' + hashlib.sha256(data).hexdigest()


def verify_source(root, ref, revision):
    path = (root / ref).resolve()
    if not path.is_relative_to(root) or not path.is_file():
        return None, 'SOURCE_UNAVAILABLE'
    data = path.read_bytes()
    if sha(data) != revision:
        return None, 'SOURCE_DIGEST_MISMATCH'
    return data, None


SQL = """
BEGIN READ ONLY;
SET LOCAL statement_timeout='12s';
SET LOCAL lock_timeout='2s';
SELECT json_build_object('kind','census','database',current_database(),
 'packets',count(*),'sourceBound',count(source_revision),
 'workspaceBound',count(workspace_revision_key),
 'summaries',count(summary)) FROM atlas_packets;
SELECT json_build_object('kind','join','features',count(*),
 'matched',count(p.packet_key),'missingPacket',count(*) FILTER(WHERE p.packet_key IS NULL),
 'missingFeatureSource',count(*) FILTER(WHERE nullif(btrim(f.source_ref),'') IS NULL))
 FROM atlas_packet_features f LEFT JOIN atlas_packets p ON p.packet_key=f.packet_key;
SELECT json_build_object('kind','source','packetKey',packet_key,'sourceRef',source_ref,
 'sourceRevision',source_revision,'workspaceRevision',workspace_revision_key,
 'featureId',feature_id,'domain',domain_class,'summary',left(summary,400))
 FROM atlas_packets WHERE source_ref LIKE 'scripts/atlas/%'
 AND source_revision IS NOT NULL AND workspace_revision_key IS NOT NULL AND summary IS NOT NULL
 ORDER BY source_ref LIMIT 100;
ROLLBACK;
"""


def main():
    p = argparse.ArgumentParser()
    p.add_argument('--output', type=Path, required=True)
    a = p.parse_args()
    root = Path.cwd().resolve()
    if not a.output.resolve().is_relative_to(root / '.tmp' / 'review'):
        raise ValueError('REVIEW_OUTPUT_REQUIRED')
    command = ['docker','exec','-i','legal-ai-postgres','psql','-X','-v','ON_ERROR_STOP=1',
               '-U','legal_admin','-d','legal_ai_db','-A','-t']
    result = subprocess.run(command, input=SQL, capture_output=True, text=True,
                            encoding='utf8', errors='strict', timeout=45, check=True)
    records = [json.loads(l) for l in result.stdout.splitlines() if l.startswith('{')]
    evidence, rejected = [], []
    for r in records:
        if r['kind'] != 'source':
            continue
        data, reason = verify_source(root, r['sourceRef'], r['sourceRevision'])
        if reason:
            rejected.append({'sourceRef':r['sourceRef'],'reason':reason})
            continue
        evidence.append(dict(**r, byteSpan={'start':0,'end':len(data)},
                             localSourceSha256=sha(data), authority='PROPOSAL_ONLY'))
        if len(evidence) == 8:
            break
    report = dict(schema='atlas.session105-repo-status-proposal.v1',
                  authority='PROPOSAL_ONLY', aceAdmission=False, cacheWriteAuthorized=False,
                  workspaceAdmission='UNVERIFIED',
                  gitHead=subprocess.check_output(['git','rev-parse','HEAD'],text=True).strip(),
                  sqlSha256=sha(SQL.encode()), databaseFacts=[r for r in records if r['kind']!='source'],
                  evidence=evidence, rejected=rejected,
                  blockers=['Workspace membership and source authority require independent admission',
                            'Stored summaries are unreviewed proposals',
                            'No verified candidate snapshot or tokenizer budget receipt'],
                  writesPerformed=False)
    with a.output.open('x',encoding='utf8') as out:
        json.dump(report,out,indent=2,ensure_ascii=False)
        out.write('\n')
    print(json.dumps(dict(evidence=len(evidence),rejected=len(rejected),output=str(a.output),
                          sha256=sha(a.output.read_bytes()),databaseWrites=False)))


if __name__ == '__main__':
    main()
