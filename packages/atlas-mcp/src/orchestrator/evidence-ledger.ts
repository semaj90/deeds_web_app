import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { AtlasEvidence, WorkflowState } from '../schemas/evidence.js';

export interface LedgerEntry {
  seq: number;
  recorded_at: string;
  run_id: string;
  state: WorkflowState;
  evidence: AtlasEvidence;
}

export class EvidenceLedger {
  private readonly entries = new Map<string, LedgerEntry[]>();
  private readonly ledgerFilePath: string | null;

  constructor(options?: { ledgerDir?: string; runId?: string }) {
    if (options?.ledgerDir) {
      const fileName = options.runId ? `${options.runId}.ndjson` : 'atlas-evidence.ndjson';
      this.ledgerFilePath = join(options.ledgerDir, fileName);
      mkdirSync(dirname(this.ledgerFilePath), { recursive: true });
    } else {
      this.ledgerFilePath = null;
    }
  }

  append(runId: string, state: WorkflowState, evidence: AtlasEvidence): LedgerEntry {
    const list = this.entries.get(runId) ?? [];
    const entry: LedgerEntry = {
      seq: list.length + 1,
      recorded_at: new Date().toISOString(),
      run_id: runId,
      state,
      evidence,
    };
    list.push(entry);
    this.entries.set(runId, list);

    if (this.ledgerFilePath) {
      appendFileSync(this.ledgerFilePath, JSON.stringify(entry) + '\n', 'utf8');
    }

    return entry;
  }

  getRunEntries(runId: string): LedgerEntry[] {
    return [...(this.entries.get(runId) ?? [])];
  }

  getLatestEntry(runId: string): LedgerEntry | undefined {
    const list = this.entries.get(runId);
    return list && list.length > 0 ? list[list.length - 1] : undefined;
  }

  loadFromDisk(): LedgerEntry[] {
    if (!this.ledgerFilePath || !existsSync(this.ledgerFilePath)) {
      return [];
    }
    const raw = readFileSync(this.ledgerFilePath, 'utf8');
    return raw
      .split(/\r?\n/)
      .filter((line) => line.trim().length > 0)
      .map((line) => JSON.parse(line) as LedgerEntry);
  }
}
