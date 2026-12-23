/** Union of verified raw-source intervals clipped to one declaration. */
export function measureDeclarationCoverageV1(start, end, spans) {
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start ||
    !Array.isArray(spans)) throw Error('DECLARATION_RANGE_INVALID');
  const intervals = spans.map(s => {
    if (!Number.isSafeInteger(s.startByte) || !Number.isSafeInteger(s.endByte) ||
      s.startByte < 0 || s.endByte <= s.startByte) throw Error('SPAN_RANGE_INVALID');
    return [Math.max(start,s.startByte),Math.min(end,s.endByte)];
  }).filter(([a,b])=>a<b).sort((a,b)=>a[0]-b[0] || a[1]-b[1]);
  const gaps = [];
  let cursor = start, coveredBytes = 0;
  for (const [a,b] of intervals) {
    if (a > cursor) gaps.push([cursor,a]);
    if (b > cursor) { coveredBytes += b-Math.max(cursor,a); cursor=b; }
  }
  if (cursor < end) gaps.push([cursor,end]);
  return {totalBytes:end-start,coveredBytes,missingBytes:end-start-coveredBytes,gaps};
}
