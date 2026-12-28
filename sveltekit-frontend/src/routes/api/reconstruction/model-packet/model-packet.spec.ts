// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { POST } from './+server.js';

describe('/api/reconstruction/model-packet', () => {
	it('compiles a starter blueprint into a hashed crime-scene model packet linked to pa:* ontology', async () => {
		const req = new Request('http://localhost/api/reconstruction/model-packet', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				starterName: 'sedan_140t',
				worldEnvId: 'gas_station',
				shaders: {
					customShader: 'retro-n64',
					onEventAlignments: [
						{
							alignmentId: 'conflict-flash',
							trigger: 'ON_CONFLICT',
							eventRef: 'alibi-clash',
							targetPartIds: ['body_hull'],
							shaderId: 'retro-toon',
							uniforms: { uSteps: 4, uTintHex: '#b83d32' }
						}
					]
				}
			})
		});
		const res = await POST({ request: req } as Parameters<typeof POST>[0]);
		expect(res.status).toBe(200);
		const body = (await res.json()) as {
			ok: boolean;
			schema: string;
			packet: {
				packetHash: string;
				environment: { ontologyConceptId: string };
				linkedTuples: Array<{ predicate: string; objectId: string }>;
				domainKvList: unknown[];
			};
		};
		expect(body.ok).toBe(true);
		expect(body.schema).toBe('atlas.crime-scene-model-packet/v1');
		expect(body.packet.packetHash).toMatch(/^[0-9a-f]{64}$/);
		expect(body.packet.environment.ontologyConceptId).toBe('pa:space.outdoor-zone.parking-lot');
		expect(body.packet.linkedTuples[0]).toMatchObject({
			predicate: 'LOCATED_IN',
			objectId: 'pa:space.outdoor-zone.parking-lot'
		});
		expect(body.packet.domainKvList.length).toBe(11);
	});

	it('fails closed with 400 when neither or both starterName and blueprint are supplied', async () => {
		const req = new Request('http://localhost/api/reconstruction/model-packet', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({})
		});
		const res = await POST({ request: req } as Parameters<typeof POST>[0]);
		expect(res.status).toBe(400);
		const body = (await res.json()) as { ok: boolean; packet: null };
		expect(body.ok).toBe(false);
		expect(body.packet).toBeNull();
	});
});
