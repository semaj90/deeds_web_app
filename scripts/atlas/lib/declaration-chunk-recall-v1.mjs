// Diagnostic known-item metrics. A partial overlap is reported separately from
// retrieving a complete declaration. These are not human relevance labels.
export function measureDeclarationChunkRecallV1(targets, rankings, k = 5) {
  if (!Number.isSafeInteger(k) || k < 1 || !Array.isArray(targets) || !Array.isArray(rankings) || targets.length !== rankings.length)
    throw new Error('DECLARATION_RECALL_INPUT_INVALID');
  let complete = 0, overlap = 0, reciprocal = 0;
  const rows = targets.map((target, i) => {
    if (!target.sourceRef || !target.query || !Number.isSafeInteger(target.start) || !Number.isSafeInteger(target.end) || target.end <= target.start ||
        rankings[i].query !== target.query || !Array.isArray(rankings[i].top)) throw new Error('DECLARATION_RECALL_TARGET_INVALID');
    let firstComplete = 0, firstOverlap = 0;
    for (const [j, hit] of rankings[i].top.slice(0, k).entries()) {
      if (hit.sourceRef !== target.sourceRef) continue;
      if (!Number.isSafeInteger(hit.start) || !Number.isSafeInteger(hit.end) || hit.end <= hit.start) throw new Error('DECLARATION_RECALL_SPAN_INVALID');
      if (hit.start < target.end && hit.end > target.start && !firstOverlap) firstOverlap = j + 1;
      if (hit.start <= target.start && hit.end >= target.end && !firstComplete) firstComplete = j + 1;
    }
    if (firstComplete) { complete++; reciprocal += 1 / firstComplete; }
    if (firstOverlap) overlap++;
    return { query: target.query, sourceRef: target.sourceRef, start: target.start, end: target.end,
      firstCompleteRank: firstComplete || null, firstOverlapRank: firstOverlap || null };
  });
  return { k, targetCount: rows.length, completeRecall: rows.length ? complete / rows.length : null,
    overlapRecall: rows.length ? overlap / rows.length : null, completeMrr: rows.length ? reciprocal / rows.length : null, rows };
}
