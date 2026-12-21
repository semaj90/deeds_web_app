import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { crosswalkGoalGatesV1 } from './lib/openspec-goal-gate-crosswalk-v1.mjs';
const [boardPath, programPath, output] = process.argv.slice(2);
if (![boardPath, programPath, output].every(p => /^\.tmp\/review\/[\w.-]+\.json$/.test(p ?? '')))
  throw Error('SCRATCH_PATHS_REQUIRED');
const hash = b => createHash('sha256').update(b).digest('hex');
const boardBytes = readFileSync(boardPath), programBytes = readFileSync(programPath);
const board = JSON.parse(boardBytes), program = JSON.parse(programBytes);
if (program.source?.path !== boardPath || program.source?.generatedAt !== board.generatedAt ||
    JSON.stringify(program.source?.sourceFileHashes) !== JSON.stringify(board.sourceFileHashes))
  throw Error('PROGRAM_BOARD_MISMATCH');
const codes = ['10.6.11','10.6.11a','10.6.11b','10.6.11c','10.6.11d','OPS-06c','CEI-17',
  'ACE-FSO-04','ACE-FSO-05','FC-05','SYN-01','ACE3-07','PF4B-QUEUE-02','PF4G'];
const rows = crosswalkGoalGatesV1(board, program, codes);
const report = { schema: 'atlas.openspec-goal-gate-crosswalk.v1', boardSha256: hash(boardBytes),
  programSha256: hash(programBytes), rows, authority: 'NAVIGATION_ONLY', writesPerformed: false };
writeFileSync(output, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ output, codes: rows.length, unmatched: rows.filter(r => !r.matches.length).map(r => r.code) }));
