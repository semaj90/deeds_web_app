import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const read = p => readFileSync(p);
const sha = b => createHash('sha256').update(b).digest('hex');
const report = JSON.parse(read('.tmp/review/wave35-rebind-query-observations-v2.json'));
const reviewBytes = read('.tmp/review/wave35-packet-rebind-review-v1.json');
const board = JSON.parse(read('.tmp/review/wave35-current-program-v2.json'));
const task = board.tasks.find(t => t.taskKey === report.taskKey);
const expected = JSON.parse(reviewBytes).reviews.flatMap(r => r.members.map(m => ({
  id: m.canonicalChunkId, revision: r.sourceRevision, workspace: r.target.workspaceRevision
})));
if (!task || sha(task.text) !== report.querySha256 || sha(reviewBytes) !== report.reviewSha256 ||
    sha(read('.tmp/review/wave35-historical-chunk-reuse-v2.json')) !== report.historySha256 ||
    expected.length !== 33 || new Set(expected.map(m => m.id)).size !== 33 ||
    report.observations.length !== 33 || report.productionAdmission !== false ||
    report.workspaceAdmission !== false || report.writesPerformed !== false) throw Error('RECEIPT_BINDING');
for (const [i, row] of report.observations.entries()) {
  const e = expected[i];
  if (row.candidateId !== e.id || row.sourceRevision !== e.revision ||
      row.targetWorkspaceRevision !== e.workspace || !/^[a-f0-9]{64}$/.test(row.contentSha256) ||
      !/^[a-f0-9]{64}$/.test(row.inputSha256) ||
      Object.keys(row.cosines).length !== 4 || [768,512,256,128].some(d =>
        !Number.isFinite(row.cosines['eg2_' + d + '_cos']) || Math.abs(row.cosines['eg2_' + d + '_cos']) > 1.000001) ||
      !Number.isFinite(row.bm25) || row.bm25 < 0) throw Error('OBSERVATION_INVALID');
}
console.log(JSON.stringify({schema:'atlas.wave35.rebind-query-readback.v1', candidates:33,
  lexicalPositive:report.observations.filter(r => r.bm25 > 0).length,
  identicalModelRevision:report.queryModelRevision === report.documentModelRevision,
  qualification:'DIAGNOSTIC_ONLY', productionAdmission:false}));
