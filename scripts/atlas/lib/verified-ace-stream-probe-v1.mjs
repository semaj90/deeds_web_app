// Read-only protocol probe. Stop before accepting any generated content.
export async function probeVerifiedAceStreamV1(response, { maxBytes = 65536 } = {}) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) throw Error('PROBE_BYTE_LIMIT_INVALID');
  if (!response.headers.get('content-type')?.includes('text/event-stream'))
    return { status: 'NON_SSE_RESPONSE', httpStatus: response.status, events: [], productionAdmission: false };
  if (!response.body) throw Error('PROBE_BODY_MISSING');
  const reader = response.body.getReader(), decoder = new TextDecoder();
  const events = []; let bytes = 0, pending = '', packet = false, refused = false, done = false;
  try {
    while (!done && !packet) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > maxBytes) throw Error('PROBE_BYTE_LIMIT_EXCEEDED');
      pending += decoder.decode(chunk.value, { stream: true });
      const lines = pending.split('\n'); pending = lines.pop() ?? '';
      for (const line of lines) {
        if (!line.startsWith('data:')) continue;
        let event;
        try { event = JSON.parse(line.slice(5)); } catch { throw Error('PROBE_EVENT_INVALID'); }
        const type = typeof event.type === 'string' ? event.type : 'content';
        events.push({ type, reason: typeof event.reason === 'string' ? event.reason : null });
        if (type === 'ace.packet') packet = true;
        if (type.endsWith('.blocked') || type === 'error') refused = true;
        if (type === 'done') done = true;
        if (type === 'content') { done = true; break; }
      }
    }
  } finally { await reader.cancel().catch(() => {}); }
  return { status: refused ? 'REFUSED' : packet ? 'PACKET_OBSERVED_UNVERIFIED' : 'INCOMPLETE',
    httpStatus: response.status, events, productionAdmission: false };
}
