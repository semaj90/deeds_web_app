import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  EvidenceLedger,
  RepairStateMachine,
  applyPatch,
  createEvidence,
  proposePatch,
  readSourceWindow,
  recordDiagnosis,
  runSyntaxCheck,
  scopedSearch,
} from '../src/index.js';

describe('@deeds/atlas-mcp repair workflow and guardrails', () => {
  it('enforces full evidence-driven state machine flow from REPORTED to SYNTAX_CHECK_PASS', () => {
    const dir = mkdtempSync(join(tmpdir(), 'atlas-mcp-test-'));
    try {
      const ledgerDir = join(dir, 'ledger');
      const targetRel = 'broken.mjs';
      const targetFull = join(dir, targetRel);
      writeFileSync(targetFull, 'const x = 1;\nlog(\\`hello \\${x}\\`);\n', 'utf8');

      const ledger = new EvidenceLedger({ ledgerDir, runId: 'run-1' });
      const sm = new RepairStateMachine(ledger);
      sm.initRun(
        'run-1',
        targetRel,
        createEvidence({ runId: 'run-1', toolName: 'init', targetPath: targetRel, verified: true })
      );
      expect(sm.getState('run-1')).toBe('REPORTED');

      // 1. Reproduce parse failure
      const check1 = runSyntaxCheck({ runId: 'run-1', targetPath: targetRel, workspaceRoot: dir }, sm);
      expect(check1.structuredContent.data.passed).toBe(false);
      expect(sm.getState('run-1')).toBe('PARSE_FAILURE_REPRODUCED');

      // 2. Read bounded source window
      const readRes = readSourceWindow(
        { runId: 'run-1', targetPath: targetRel, workspaceRoot: dir, startLine: 1, endLine: 5 },
        sm
      );
      expect(readRes.structuredContent.ok).toBe(true);
      expect(sm.getState('run-1')).toBe('SOURCE_CONTEXT_VERIFIED');

      // 3. Diagnose root cause
      const diagRes = recordDiagnosis(
        {
          runId: 'run-1',
          targetPath: targetRel,
          rootCause: 'Escaped backticks in template literal',
          sourceRanges: [{ start: 2, end: 2 }],
          confidence: 0.99,
        },
        sm
      );
      expect(diagRes.structuredContent.ok).toBe(true);
      expect(sm.getState('run-1')).toBe('ROOT_CAUSE_IDENTIFIED');

      // 4. Propose patch
      const proposeRes = proposePatch(
        {
          runId: 'run-1',
          workspaceRoot: dir,
          targetPath: targetRel,
          targetSnippet: 'log(\\`hello \\${x}\\`);',
          replacementSnippet: 'console.log(`hello ${x}`);',
          validationCommands: ['node --check broken.mjs'],
        },
        sm
      );
      expect(proposeRes.structuredContent.ok).toBe(true);
      expect(sm.getState('run-1')).toBe('PATCH_PROPOSED');

      // 5. Apply patch atomically
      const applyRes = applyPatch(
        {
          runId: 'run-1',
          workspaceRoot: dir,
          targetPath: targetRel,
          expectedBeforeHash: proposeRes.structuredContent.data.beforeHash,
          targetSnippet: 'log(\\`hello \\${x}\\`);',
          replacementSnippet: 'console.log(`hello ${x}`);',
        },
        sm
      );
      expect(applyRes.structuredContent.ok).toBe(true);
      expect(sm.getState('run-1')).toBe('PATCH_APPLIED');

      // 6. Re-check syntax
      const check2 = runSyntaxCheck({ runId: 'run-1', targetPath: targetRel, workspaceRoot: dir }, sm);
      expect(check2.structuredContent.data.passed).toBe(true);
      expect(sm.getState('run-1')).toBe('SYNTAX_CHECK_PASS');

      // Verify NDJSON ledger persisted
      const ndjson = readFileSync(join(ledgerDir, 'run-1.ndjson'), 'utf8').trim().split('\n');
      expect(ndjson.length).toBe(7);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('prevents jumping directly from REPORTED to PATCH_APPLIED', () => {
    const dir = mkdtempSync(join(tmpdir(), 'atlas-mcp-jump-'));
    try {
      writeFileSync(join(dir, 'a.mjs'), 'const a = 1;\n', 'utf8');
      const sm = new RepairStateMachine();
      sm.initRun(
        'run-jump',
        'a.mjs',
        createEvidence({ runId: 'run-jump', toolName: 'init', targetPath: 'a.mjs', verified: true })
      );

      const res = applyPatch(
        {
          runId: 'run-jump',
          workspaceRoot: dir,
          targetPath: 'a.mjs',
          expectedBeforeHash: 'abc',
          targetSnippet: 'const a = 1;',
          replacementSnippet: 'const a = 2;',
        },
        sm
      );
      expect(res.structuredContent.ok).toBe(false);
      expect(res.isError).toBe(true);
      expect(res.structuredContent.evidence.failure_state).toBe('EVIDENCE_CONTRADICTION');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects unbounded repository-wide scoped search and compaction markers', () => {
    const dir = mkdtempSync(join(tmpdir(), 'atlas-mcp-guard-'));
    try {
      const searchRes = scopedSearch({
        runId: 'run-guard',
        workspaceRoot: dir,
        scopeDir: '.',
        query: 'foo',
      });
      expect(searchRes.structuredContent.ok).toBe(false);
      expect(searchRes.structuredContent.evidence.failure_state).toBe('SEARCH_SCOPE_INVALID');

      writeFileSync(join(dir, 'compacted.mjs'), '<CONTEXT_SUMMARY>\nconst x = 1;\n', 'utf8');
      const readRes = readSourceWindow({
        runId: 'run-guard',
        targetPath: 'compacted.mjs',
        workspaceRoot: dir,
        startLine: 1,
        endLine: 5,
      });
      expect(readRes.structuredContent.ok).toBe(false);
      expect(readRes.structuredContent.evidence.failure_state).toBe('READ_RESULT_INVALID');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
