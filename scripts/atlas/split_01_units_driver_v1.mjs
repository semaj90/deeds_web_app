#!/usr/bin/env node
// Internal JSON stdin/stdout adapter for the existing structural-chunk-unit helpers.
// Source text is accepted only in memory; output contains spans and metadata, never source text.
import { readFileSync } from 'node:fs';
import {
  buildTree, candidates, classifyUnit, collapse, compareOldSpan, coverage,
  isLineAligned, overlappingPairs, selectUnits, spanProblem, uncoveredNonWhitespaceRanges,
} from './lib/structural-chunk-units-v1.mjs';

function fail(code) {
  process.stderr.write(`${code}\n`);
  process.exit(2);
}

let input;
try {
  input = JSON.parse(readFileSync(0, 'utf8'));
} catch {
  fail('INPUT_JSON_INVALID');
}
if (!input || typeof input !== 'object' || !Array.isArray(input.files)) fail('INPUT_SCHEMA_INVALID');

if (input.phase === 'prepare') {
  const output = input.files.map((file) => {
    if (typeof file.key !== 'string' || typeof file.source !== 'string' || !Array.isArray(file.chunks)) fail('FILE_INPUT_INVALID');
    const bytes = Buffer.from(file.source, 'utf8');
    const built = buildTree(file.chunks);
    const roots = built.roots.map(collapse);
    candidates(bytes, roots);
    let nextId = 0;
    const serialize = (node) => ({
      id: nextId++,
      node_type: node.node_type,
      kind: node.kind,
      name: node.name,
      has_name: Boolean(node.name),
      start_byte: node.start_byte,
      end_byte: node.end_byte,
      span: node.span,
      children: node.children.map(serialize),
    });
    return {
      key: file.key,
      source_bytes: bytes.length,
      partial_overlaps: built.partialOverlaps,
      engine: file.engine,
      root_has_error: Boolean(file.rootHasError),
      error_tag: file.errorTag ?? null,
      syntax_status: file.syntaxStatus,
      roots: roots.map(serialize),
      old_spans: Array.isArray(file.oldSpans) ? file.oldSpans : [],
    };
  });
  process.stdout.write(JSON.stringify({ schema: 'atlas.split-01.units-candidates.v1', files: output }));
  process.exit(0);
}

if (input.phase === 'select') {
  const tokenLimit = input.tokenLimit;
  if (!Number.isInteger(tokenLimit) || tokenLimit < 1 || tokenLimit > 8192) fail('TOKEN_LIMIT_INVALID');
  const output = input.files.map((file) => {
    if (typeof file.key !== 'string' || typeof file.source !== 'string' || !Array.isArray(file.roots)) fail('FILE_INPUT_INVALID');
    const bytes = Buffer.from(file.source, 'utf8');
    const revive = (value, parent = null) => {
      const node = { ...value, parent, children: [] };
      node.children = value.children.map((child) => revive(child, node));
      return node;
    };
    const roots = file.roots.map((root) => revive(root));
    const selected = selectUnits(roots, (node) => node.token_count, tokenLimit);
    const selectedSpans = selected.map(({ node }) => node.span);
    const unitRows = selected.map((unit) => {
      const classification = classifyUnit(unit, {
        engine: file.engine,
        rootHasError: file.rootHasError,
        syntaxStatus: file.syntaxStatus,
      });
      const [start, end] = unit.node.span;
      return {
        span: unit.node.span,
        nodeType: unit.node.node_type,
        kind: unit.node.kind,
        hasName: Boolean(unit.node.has_name),
        tokenCount: unit.tokens,
        fromSplit: unit.fromSplit,
        category: classification.category,
        reason: classification.reason,
        lineAligned: isLineAligned(bytes, start, end),
        spanProblem: spanProblem(bytes, file.source, start, end),
      };
    });
    const allNodes = [];
    const flatten = (node) => { allNodes.push(node); for (const child of node.children) flatten(child); };
    for (const root of roots) flatten(root);
    const selectedById = new Map(selected.map((unit) => [unit.node.id, unit.node]));
    const splitParents = allNodes.filter((node) => node.token_count > tokenLimit && node.children.length > 0).map((parent) => {
      const descendantIds = new Set();
      const collect = (node) => { descendantIds.add(node.id); for (const child of node.children) collect(child); };
      for (const child of parent.children) collect(child);
      const childSpans = [...selectedById.values()].filter((node) => descendantIds.has(node.id)).map((node) => node.span);
      const gaps = uncoveredNonWhitespaceRanges(bytes, parent.span, childSpans);
      return { span: parent.span, childUnitCount: childSpans.length, nonWhitespaceGapCount: gaps.length, nonWhitespaceGapBytes: gaps.reduce((n, [a, b]) => n + b - a, 0) };
    });
    const oldSpans = file.oldSpans ?? file.old_spans ?? [];
    const oldComparisons = oldSpans.map((span) => compareOldSpan(bytes, span, unitRows));
    const coverageResult = coverage(bytes, selectedSpans);
    return {
      key: file.key,
      source_bytes: bytes.length,
      engine: file.engine,
      root_has_error: Boolean(file.rootHasError),
      error_tag: file.errorTag ?? null,
      syntax_status: file.syntaxStatus,
      partial_overlaps: file.partialOverlaps,
      selected_overlaps: overlappingPairs(selectedSpans),
      selected_units: unitRows,
      selected_count: selected.length,
      token_over_cap_count: selected.filter((unit) => unit.oversize).length,
      span_error_count: unitRows.filter((unit) => unit.spanProblem !== null).length,
      unaligned_count: unitRows.filter((unit) => !unit.lineAligned).length,
      categories: Object.fromEntries(['COMPLETE_DECLARATION', 'STRUCTURAL_SUBCHUNK', 'FALLBACK', 'OVERSIZE_NEEDS_SPLIT'].map((category) => [category, unitRows.filter((unit) => unit.category === category).length])),
      coverage: coverageResult,
      split_parent_count: splitParents.length,
      split_parents_with_non_whitespace_gaps: splitParents.filter((parent) => parent.nonWhitespaceGapCount > 0).length,
      split_parents: splitParents,
      baseline_audit_span_count: oldComparisons.length,
      baseline_audit_spans_with_declaration: oldComparisons.filter((item) => item.namedDeclarationsAvailable).length,
      baseline_audit_spans_cut_by_declaration: oldComparisons.filter((item) => item.declarationsCut > 0).length,
    };
  });
  process.stdout.write(JSON.stringify({ schema: 'atlas.split-01.units-selection.v1', tokenLimit, files: output }));
  process.exit(0);
}

fail('PHASE_INVALID');
