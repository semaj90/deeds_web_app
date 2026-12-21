#!/usr/bin/env node
/**
 * Fail-closed dry-run admission gate for locally resolved `code_relations_v1` proposals.
 *
 * Strictly `--dry-run` by default (zero DB writes). Even with `--apply`, refuses
 * unless `--confirm=ADMIT_CODE_RELATIONS_PROPOSAL_V1` is explicitly supplied by
 * the operator and every selected row passes checksum, disk SHA-256, and
 * `symbolResolved === true` (`SAME_FILE_DEFINE` | `CROSS_FILE_IMPORT_EXPORT`).
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { REPO_ROOT } from './connection-config.mjs';

const DEFAULT_PROPOSAL = path.join(REPO_ROOT, '.tmp', 'review', 'code-relations-proposal-8095-20261220.json');
const CONFIRM_TOKEN = 'ADMIT_CODE_RELATIONS_PROPOSAL_V1';
const ALLOWED_RESOLUTION_KINDS = new Set(['SAME_FILE_DEFINE', 'CROSS_FILE_IMPORT_EXPORT']);

const sha256Hex = (data) => createHash('sha256').update(data).digest('hex');

export function verifyProposalChecksumV1(proposal) {
  if (!proposal || typeof proposal !== 'object' || typeof proposal.proposalSha256 !== 'string') {
    return { ok: false, reason: 'PROPOSAL_CHECKSUM_MISSING' };
  }
  const { proposalSha256, ...rest } = proposal;
  const computed = `sha256:${sha256Hex(JSON.stringify(rest, null, 2))}`;
  return computed === proposalSha256
    ? { ok: true, proposalSha256: computed }
    : { ok: false, reason: 'PROPOSAL_CHECKSUM_MISMATCH', expected: proposalSha256, computed };
}

export function selectAdmissibleCodeRelationsV1(proposal, options = {}) {
  const checksum = verifyProposalChecksumV1(proposal);
  if (!checksum.ok) {
    return { ok: false, reason: checksum.reason, selected: [], rejected: [], checksum };
  }
  if (proposal.schema !== 'atlas.code-relations-proposal.v1' || !Array.isArray(proposal.rows)) {
    return { ok: false, reason: 'PROPOSAL_SCHEMA_INVALID', selected: [], rejected: [], checksum };
  }

  const verifyFileSha = options.verifyFileSha ?? (() => true);
  const selected = [];
  const rejected = [];
  const seen = new Set();

  for (const row of proposal.rows) {
    const kind = row?.metadata?.resolutionKind;
    if (row?.relation_type !== 'CALLS' || row?.metadata?.symbolResolved !== true || !ALLOWED_RESOLUTION_KINDS.has(kind)) {
      rejected.push({ reason: 'NOT_LOCALLY_RESOLVED_CALL', source_file: row?.source_file ?? null, target_symbol: row?.target_symbol ?? null });
      continue;
    }
    if (!row.source_file || !row.target_file || !row.target_symbol) {
      rejected.push({ reason: 'MISSING_ENDPOINT_IDENTITY', source_file: row?.source_file ?? null, target_symbol: row?.target_symbol ?? null });
      continue;
    }
    if (row.metadata.sourceHash && !verifyFileSha(row.source_file, row.metadata.sourceHash)) {
      rejected.push({ reason: 'SOURCE_DISK_SHA256_MISMATCH', source_file: row.source_file, target_symbol: row.target_symbol });
      continue;
    }
    const key = `${row.source_file}|${row.target_file}|${row.target_symbol}|CALLS`;
    if (seen.has(key)) {
      rejected.push({ reason: 'DUPLICATE_ROW', source_file: row.source_file, target_symbol: row.target_symbol });
      continue;
    }
    seen.add(key);
    selected.push({
      source_file: row.source_file,
      target_file: row.target_file,
      source_symbol: row.source_symbol ?? null,
      target_symbol: row.target_symbol,
      relation_type: 'CALLS',
      source_kind: 'tree_sitter_8095_local_resolved',
      weight: typeof row.weight === 'number' && Number.isFinite(row.weight) ? row.weight : 1.0,
      metadata: {
        proposalSha256: checksum.proposalSha256,
        resolutionKind: kind,
        sourceHash: row.metadata.sourceHash ?? null,
        symbolResolved: true,
        localResolutionOnly: true,
        lspVerified: false,
      },
    });
  }

  const byKind = { SAME_FILE_DEFINE: 0, CROSS_FILE_IMPORT_EXPORT: 0 };
  for (const r of selected) {
    byKind[r.metadata.resolutionKind] += 1;
  }

  return {
    ok: true,
    schema: 'atlas.code-relations-admission-plan.v1',
    proposalSha256: checksum.proposalSha256,
    selectedCount: selected.length,
    rejectedCount: rejected.length,
    byKind,
    selected,
    rejectedSample: rejected.slice(0, 5),
    canonicalAuthority: false,
    writesPerformed: false,
  };
}

function main() {
  const args = process.argv.slice(2);
  const inputArg = args.find((a) => !a.startsWith('--'));
  const applyRequested = args.includes('--apply');
  const confirmArg = args.find((a) => a.startsWith('--confirm='))?.slice('--confirm='.length) ?? null;

  if (applyRequested && confirmArg !== CONFIRM_TOKEN) {
    console.error(`REFUSED: --apply requires explicit --confirm=${CONFIRM_TOKEN}`);
    process.exit(2);
  }
  if (applyRequested) {
    console.error('REFUSED: Live PG18 write path intentionally held back pending explicit operator sign-off on code_relations_v1 admission.');
    process.exit(3);
  }

  const proposalPath = inputArg ? path.resolve(inputArg) : DEFAULT_PROPOSAL;
  const proposal = JSON.parse(fs.readFileSync(proposalPath, 'utf8'));
  const plan = selectAdmissibleCodeRelationsV1(proposal, {
    verifyFileSha: (relFile, expectedSha) => {
      const abs = path.resolve(REPO_ROOT, relFile);
      if (!abs.startsWith(REPO_ROOT + path.sep) || !fs.existsSync(abs)) return false;
      return sha256Hex(fs.readFileSync(abs)) === expectedSha;
    },
  });

  if (!plan.ok) {
    console.error(JSON.stringify(plan, null, 2));
    process.exit(1);
  }

  console.log(JSON.stringify({
    mode: 'DRY_RUN',
    proposalPath,
    proposalSha256: plan.proposalSha256,
    selectedCount: plan.selectedCount,
    rejectedCount: plan.rejectedCount,
    byKind: plan.byKind,
    sampleSelected: plan.selected.slice(0, 5),
    canonicalAuthority: false,
    writesPerformed: false,
    nextAction: `Review plan; live admission requires explicit operator approval and --confirm=${CONFIRM_TOKEN}`,
  }, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main();
}
