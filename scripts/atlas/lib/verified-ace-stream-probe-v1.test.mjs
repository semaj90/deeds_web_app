import test from 'node:test';
import assert from 'node:assert/strict';
import { probeVerifiedAceStreamV1 } from './verified-ace-stream-probe-v1.mjs';
const sse = text => new Response(text, { headers: { 'content-type': 'text/event-stream' } });
test('refusal is preserved without treating HTTP 200 as admission', async () => {
  const r = await probeVerifiedAceStreamV1(sse('data: {"type":"synthesis.blocked","reason":"NO_OPERATOR_PIN"}\n\ndata: {"type":"done"}\n\n'));
  assert.equal(r.status, 'REFUSED'); assert.equal(r.events[0].reason, 'NO_OPERATOR_PIN'); assert.equal(r.productionAdmission, false);
});
test('packet observation remains unverified and invalid events fail', async () => {
  assert.equal((await probeVerifiedAceStreamV1(sse('data: {"type":"ace.packet"}\n\n'))).status, 'PACKET_OBSERVED_UNVERIFIED');
  await assert.rejects(probeVerifiedAceStreamV1(sse('data: broken\n')), /PROBE_EVENT_INVALID/);
  await assert.rejects(probeVerifiedAceStreamV1(sse('data: {}\n'), { maxBytes: 2 }), /PROBE_BYTE_LIMIT_EXCEEDED/);
});
test('non-stream responses and premature close cannot prove admission', async () => {
  assert.equal((await probeVerifiedAceStreamV1(new Response('{}', { status: 401 }))).status, 'NON_SSE_RESPONSE');
  assert.equal((await probeVerifiedAceStreamV1(sse(''))).status, 'INCOMPLETE');
});
