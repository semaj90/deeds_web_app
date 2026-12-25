#!/usr/bin/env node
/**
 * ACEPKT-09 — Tree-sitter CST / AST `PROPOSAL_ONLY` tuple helper.
 *
 * Reuses the existing `symbol-ace-align-v1.ts` CST/AST owner and optional `:8095/ast/chunk`
 * reader — introduces NO second parser owner and performs NO database writes.
 * Every emitted tuple carries `source_ref`, `source_revision`, `grammar_version`,
 * and independently verified UTF-8 byte spans.
 *
 * Usage:
 *   cd sveltekit-frontend && npx tsx ../scripts/atlas/emit-acepkt09-cst-ast-tuples-v1.mts \
 *     --file scripts/atlas/lib/kanban-params-v1.mjs [--sidecar http://127.0.0.1:8095] [--out <path>]
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  alignSymbols,
  findRepoRoot,
  readInside,
  type RegistryRead,
} from '../../sveltekit-frontend/src/lib/server/atlas/indexing/symbol-ace-align-v1';

export interface Utf8ByteSpanVerificationV1 {
  startByte: number;
  endByte: number;
  nameStartByte: number | null;
  nameEndByte: number | null;
  spanSha256: string;
  verified: true;
}

export interface AcePkt09TupleProposalV1 {
  tupleId: string;
  admission: 'PROPOSAL_ONLY';
  producer: 'symbol-ace-align-v1' | 'nlp-sidecar-8095-ast-chunk';
  relation: 'DECLARES_SYMBOL' | 'HAS_SIDECAR_CST_CHUNK';
  source_ref: string;
  source_revision: string;
  language: string;
  parser_revision: string;
  grammar_version: string;
  symbol_name: string;
  cst_kind: string | null;
  ast_kind: string | null;
  alignment: string | null;
  registry_state: string | null;
  utf8_byte_span: Utf8ByteSpanVerificationV1;
}

export interface AcePkt09ReceiptV1 {
  schema: 'atlas.acepkt09-cst-ast-tuples.v1';
  admission: 'PROPOSAL_ONLY';
  canonicalAuthority: false;
  writesPerformed: false;
  admitted: false;
  source_ref: string;
  source_revision: string;
  language: string;
  parser_revision: string;
  grammar_version: string;
  cstHasError: boolean;
  ordinalMapChecksum: string;
  sidecar8095: {
    status: 'READ' | 'UNAVAILABLE' | 'SKIPPED';
    endpoint: string | null;
    schema: string | null;
    chunksReceived: number;
    chunksVerified: number;
    chunksRejected: number;
    reason?: string;
  };
  tupleCount: number;
  tuples: AcePkt09TupleProposalV1[];
  outputSha256: string;
}

const SIDECAR_LANG_MAP: Record<string, string> = {
  typescript: 'typescript',
  tsx: 'tsx',
  javascript: 'javascript',
  jsx: 'javascript',
  svelte: 'svelte',
};

export function verifyUtf8SpanAgainstBufferV1(
  rawBytes: Buffer,
  startByte: number,
  endByte: number,
  nameStartByte: number | null = null,
  nameEndByte: number | null = null,
): Utf8ByteSpanVerificationV1 | null {
  if (
    !Number.isInteger(startByte) ||
    !Number.isInteger(endByte) ||
    startByte < 0 ||
    endByte <= startByte ||
    endByte > rawBytes.length
  ) {
    return null;
  }
  const slice = rawBytes.subarray(startByte, endByte);
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(slice);
  } catch {
    return null;
  }
  if (nameStartByte !== null && nameEndByte !== null) {
    if (
      !Number.isInteger(nameStartByte) ||
      !Number.isInteger(nameEndByte) ||
      nameStartByte < 0 ||
      nameEndByte <= nameStartByte ||
      nameEndByte > rawBytes.length
    ) {
      return null;
    }
    try {
      new TextDecoder('utf-8', { fatal: true }).decode(rawBytes.subarray(nameStartByte, nameEndByte));
    } catch {
      return null;
    }
  }
  return {
    startByte,
    endByte,
    nameStartByte,
    nameEndByte,
    spanSha256: `sha256:${createHash('sha256').update(slice).digest('hex')}`,
    verified: true,
  };
}

function sha256Hex(text: string): string {
  return `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
}

export async function emitAcePkt09CstAstTuplesV1(
  input: {
    file: string;
    maxSymbols?: number;
    sidecarUrl?: string | null;
    skipSidecar?: boolean;
  },
  deps?: {
    root?: string;
    readRegistry?: (refs: string[]) => Promise<RegistryRead>;
    fetchImpl?: typeof fetch;
  },
): Promise<AcePkt09ReceiptV1> {
  const root = deps?.root ?? findRepoRoot(path.dirname(fileURLToPath(import.meta.url)));
  const readRegistry =
    deps?.readRegistry ??
    (async () => ({ state: 'UNAVAILABLE' as const, rows: [], reason: 'READ_ONLY_HELPER_NO_DB' }));

  const sourceInfo = readInside(root, input.file);
  const fullPath = path.resolve(root, sourceInfo.rel);
  const rawBytes = fs.readFileSync(fullPath);

  const aligned = await alignSymbols(
    {
      file: sourceInfo.rel,
      maxSymbols: input.maxSymbols ?? 100,
      registry: deps?.readRegistry !== undefined,
    },
    { root, readRegistry },
  );

  const tuples: AcePkt09TupleProposalV1[] = [];

  for (const sym of aligned.symbols) {
    const span = verifyUtf8SpanAgainstBufferV1(
      rawBytes,
      sym.startByte,
      sym.endByte,
      sym.nameStartByte,
      sym.nameEndByte,
    );
    if (!span) continue;
    const tupleId = sha256Hex(
      `${aligned.sourceRef}|${aligned.sourceRevision}|DECLARES_SYMBOL|${sym.name}|${span.startByte}|${span.endByte}`,
    );
    tuples.push({
      tupleId,
      admission: 'PROPOSAL_ONLY',
      producer: 'symbol-ace-align-v1',
      relation: 'DECLARES_SYMBOL',
      source_ref: aligned.sourceRef,
      source_revision: aligned.sourceRevision,
      language: aligned.language,
      parser_revision: aligned.parserRevision,
      grammar_version: aligned.grammarRevision,
      symbol_name: sym.name,
      cst_kind: sym.cstKind,
      ast_kind: sym.astKind,
      alignment: sym.alignment,
      registry_state: sym.registryState,
      utf8_byte_span: span,
    });
  }

  // Optional :8095/ast/chunk reader (reuses existing sidecar AST/CST contract; never a second parser)
  const sidecarBase = input.skipSidecar
    ? null
    : (input.sidecarUrl ?? process.env.ATLAS_NLP_SIDECAR_URL ?? 'http://127.0.0.1:8095').replace(/\/+$/, '');
  const sidecarLang = SIDECAR_LANG_MAP[aligned.language];
  const sidecar8095: AcePkt09ReceiptV1['sidecar8095'] = {
    status: 'SKIPPED',
    endpoint: sidecarBase ? `${sidecarBase}/ast/chunk` : null,
    schema: null,
    chunksReceived: 0,
    chunksVerified: 0,
    chunksRejected: 0,
  };

  if (sidecarBase && sidecarLang) {
    const doFetch = deps?.fetchImpl ?? fetch;
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      const token = (process.env.ATLAS_NLP_OPERATOR_TOKEN ?? '').trim();
      if (token) headers.Authorization = `Bearer ${token}`;

      const resp = await doFetch(`${sidecarBase}/ast/chunk`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          source: rawBytes.toString('utf8'),
          language: sidecarLang,
          filePath: aligned.sourceRef,
          sourceRevision: aligned.sourceRevision,
        }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!resp.ok) {
        sidecar8095.status = 'UNAVAILABLE';
        sidecar8095.reason = `HTTP_${resp.status}`;
      } else {
        const body = (await resp.json()) as any;
        sidecar8095.status = 'READ';
        sidecar8095.schema = typeof body?.schema === 'string' ? body.schema : null;
        const chunks = Array.isArray(body?.chunks) ? body.chunks : [];
        sidecar8095.chunksReceived = chunks.length;
        for (const ch of chunks) {
          const s = Number(ch?.start_byte);
          const e = Number(ch?.end_byte);
          const span = verifyUtf8SpanAgainstBufferV1(rawBytes, s, e, null, null);
          if (!span) {
            sidecar8095.chunksRejected += 1;
            continue;
          }
          sidecar8095.chunksVerified += 1;
          const symName = String(ch?.symbol_name || ch?.node_type || ch?.upstream_chunk_id || `chunk:${s}-${e}`);
          const tupleId = sha256Hex(
            `${aligned.sourceRef}|${aligned.sourceRevision}|HAS_SIDECAR_CST_CHUNK|${symName}|${span.startByte}|${span.endByte}`,
          );
          tuples.push({
            tupleId,
            admission: 'PROPOSAL_ONLY',
            producer: 'nlp-sidecar-8095-ast-chunk',
            relation: 'HAS_SIDECAR_CST_CHUNK',
            source_ref: aligned.sourceRef,
            source_revision: aligned.sourceRevision,
            language: aligned.language,
            parser_revision: aligned.parserRevision,
            grammar_version: String(body?.grammar_version || body?.parser_version || aligned.grammarRevision),
            symbol_name: symName,
            cst_kind: typeof ch?.node_type === 'string' ? ch.node_type : null,
            ast_kind: null,
            alignment: 'SIDECAR_CST_VERIFIED',
            registry_state: 'NOT_CHECKED',
            utf8_byte_span: span,
          });
        }
      }
    } catch (err: any) {
      sidecar8095.status = 'UNAVAILABLE';
      sidecar8095.reason = String(err?.message ?? err).slice(0, 160);
    }
  }

  const baseReceipt = {
    schema: 'atlas.acepkt09-cst-ast-tuples.v1' as const,
    admission: 'PROPOSAL_ONLY' as const,
    canonicalAuthority: false as const,
    writesPerformed: false as const,
    admitted: false as const,
    source_ref: aligned.sourceRef,
    source_revision: aligned.sourceRevision,
    language: aligned.language,
    parser_revision: aligned.parserRevision,
    grammar_version: aligned.grammarRevision,
    cstHasError: aligned.cstHasError,
    ordinalMapChecksum: aligned.ordinalMasks.ordinalMapChecksum,
    sidecar8095,
    tupleCount: tuples.length,
    tuples,
  };
  return {
    ...baseReceipt,
    outputSha256: sha256Hex(JSON.stringify(baseReceipt)),
  };
}

async function main() {
  const args = process.argv.slice(2);
  const fileIdx = args.indexOf('--file');
  const file = fileIdx >= 0 ? args[fileIdx + 1] : '';
  if (!file) {
    console.error('Usage: emit-acepkt09-cst-ast-tuples-v1.mts --file <repo-relative-path> [--sidecar <url>] [--skip-sidecar] [--out <path>]');
    process.exit(2);
  }
  const sidecarIdx = args.indexOf('--sidecar');
  const sidecarUrl = sidecarIdx >= 0 ? args[sidecarIdx + 1] : undefined;
  const skipSidecar = args.includes('--skip-sidecar');
  const outIdx = args.indexOf('--out');
  const outPath = outIdx >= 0 ? args[outIdx + 1] : null;

  const receipt = await emitAcePkt09CstAstTuplesV1({ file, sidecarUrl, skipSidecar });
  if (outPath) {
    const absOut = path.resolve(process.cwd(), outPath);
    fs.mkdirSync(path.dirname(absOut), { recursive: true });
    fs.writeFileSync(absOut, `${JSON.stringify(receipt, null, 2)}\n`, 'utf8');
  }
  console.log(
    JSON.stringify(
      {
        schema: receipt.schema,
        admission: receipt.admission,
        source_ref: receipt.source_ref,
        source_revision: receipt.source_revision,
        grammar_version: receipt.grammar_version,
        tupleCount: receipt.tupleCount,
        sidecar8095: receipt.sidecar8095,
        outputSha256: receipt.outputSha256,
        writesPerformed: receipt.writesPerformed,
      },
      null,
      2,
    ),
  );
}

const isEntrypoint =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isEntrypoint) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
