#!/usr/bin/env node
/** Local, read-only proposal runner. Input JSON must contain a caseId and reviewed candidate/findings data. */
import fs from 'node:fs';
import { z } from 'zod';
import { recommendPoiLeadChecksV1 } from '../../sveltekit-frontend/src/lib/investigation/poi-lead-analysis-recommendation-v1.js';

const inputSchema = z.object({
	caseId: z.string().min(1),
	candidates: z.array(z.object({ poiId: z.string().min(1), cleared: z.boolean().optional() }).strict()).min(1).max(500),
	findings: z.array(z.object({ evidenceId: z.string().min(1), poiId: z.string().min(1), pIfInvolved: z.number(), pIfNotInvolved: z.number(), dependencyGroup: z.string().optional() }).strict()).max(5000),
	unknownPrior: z.number().optional(), seed: z.number().int().min(0).max(0xffffffff),
	pagerank: z.record(z.string(), z.number()).optional(), topK: z.number().int().min(1).max(500).optional(),
	edges: z.array(z.object({ a: z.string(), b: z.string(), weight: z.number().optional() }).strict()).optional(),
	seedNodes: z.array(z.string()).optional(), graphMix: z.number().optional(),
	checks: z.array(z.object({ checkId: z.string(), poiId: z.string(), pIfInvolved: z.number(), pIfNotInvolved: z.number() }).strict()).optional(), trials: z.number().int().min(1).max(10000).optional()
}).strict();

const file = process.argv[2];
if (!file) throw new Error('USAGE: node --import tsx scripts/atlas/poi-suspect-recommend-v1.mts <case-input.json>');
const parsed = inputSchema.parse(JSON.parse(fs.readFileSync(file, 'utf8')));
process.stdout.write(JSON.stringify(recommendPoiLeadChecksV1(parsed), null, 2) + '\n');
