/** Run one synthetic fictional-character episode against an admitted GIS fixture. */
import fs from 'node:fs';
import { z } from 'zod';
import { runFictionalGisSimulationV1 } from '../../../sveltekit-frontend/src/lib/investigation/fictional-gis-world-v1.js';

const packet = z.object({ world: z.unknown(), startNodeId: z.string().min(1), seed: z.number().int().min(0).max(0xffffffff),
	turns: z.number().int().min(0).max(1000), observationModel: z.array(z.array(z.number().min(0).max(1))).min(2).max(128),
	forecastTrials: z.number().int().min(1).max(10000).optional(), forecastHorizon: z.number().int().min(1).max(64).optional() }).strict();
const file = process.argv[2];
if (!file) throw new Error('Usage: npx tsx scripts/atlas/simulation/poi-gis-simulate-v1.mts <fictional-gis-packet.json>');
const input = packet.parse(JSON.parse(fs.readFileSync(file, 'utf8')));
process.stdout.write(JSON.stringify(runFictionalGisSimulationV1(input), null, 2) + '\n');
