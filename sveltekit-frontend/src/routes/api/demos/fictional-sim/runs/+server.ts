// Saved runs of the fictional roaming game. The server recomputes every run from seed + moves,
// so a client cannot store an outcome it did not play. Synthetic data only.
import { createHash } from 'node:crypto';
import { error, json } from '@sveltejs/kit';
import { and, desc, eq } from 'drizzle-orm';
import { db } from '$lib/server/db/client';
import { fictionalSimRuns } from '$lib/server/db/schema/fictional-sim-runs.js';
import { getRedis } from '$lib/server/redis';
import {
	AtlasHllTelemetryClient,
	buildDailyHllWindowId,
	buildHllEntityKey
} from '$lib/server/atlas/telemetry/atlas-hll-telemetry.js';
import { fictionalRoamRunV1Schema, replayFictionalRoamV1 } from '$lib/investigation/fictional-roam-game-v1.js';
import type { RequestHandler } from './$types';

const NAMESPACE = 'fictional-sim';
const MAX_BODY_BYTES = 16_384;

const userIdOf = (locals: App.Locals) => {
	const id = Number(locals.user?.id);
	if (!Number.isInteger(id) || id <= 0) error(401, 'Sign in required');
	return id;
};

/** Approximate daily players (HyperLogLog). Telemetry only: null when Valkey is unavailable. */
async function players(record?: number): Promise<number | null> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const work = async () => {
		const redis = getRedis();
		const hll = new AtlasHllTelemetryClient(redis as never);
		const day = buildDailyHllWindowId();
		if (record !== undefined) {
			await hll.recordEntityBatch(NAMESPACE, day, { players: [String(record)] });
			await redis.expire(buildHllEntityKey(NAMESPACE, day, 'players'), 60 * 60 * 24 * 35);
		}
		return (await hll.queryEntityEstimates(NAMESPACE, day, ['players'])).players ?? null;
	};
	try {
		return await Promise.race([work(), new Promise<null>((r) => (timer = setTimeout(() => r(null), 800)))]);
	} catch {
		return null;
	} finally {
		clearTimeout(timer);
	}
}

export const GET: RequestHandler = async ({ locals }) => {
	const userId = userIdOf(locals);
	try {
		const runs = await db
			.select({
				id: fictionalSimRuns.id,
				seed: fictionalSimRuns.seed,
				actions: fictionalSimRuns.actions,
				turns: fictionalSimRuns.turns,
				caught: fictionalSimRuns.caught,
				createdAt: fictionalSimRuns.createdAt
			})
			.from(fictionalSimRuns)
			.where(eq(fictionalSimRuns.userId, userId))
			.orderBy(desc(fictionalSimRuns.createdAt))
			.limit(10);
		return json({ runs, playersToday: await players(), available: true });
	} catch {
		return json({ runs: [], playersToday: null, available: false });
	}
};

export const POST: RequestHandler = async ({ locals, request }) => {
	const userId = userIdOf(locals);
	const text = await request.text();
	if (text.length > MAX_BODY_BYTES) return json({ error: 'Run too large' }, { status: 413 });
	let body: unknown;
	try {
		body = JSON.parse(text);
	} catch {
		return json({ error: 'Invalid JSON' }, { status: 400 });
	}
	const parsed = fictionalRoamRunV1Schema.safeParse(body);
	if (!parsed.success) return json({ error: 'Invalid run' }, { status: 400 });

	const state = replayFictionalRoamV1(parsed.data);
	const replaySha256 = 'sha256:' + createHash('sha256').update(JSON.stringify(state)).digest('hex');
	const inserted = await db
		.insert(fictionalSimRuns)
		.values({
			userId,
			worldSha256: state.worldSha256,
			replaySha256,
			seed: parsed.data.seed,
			actions: parsed.data.actions.slice(0, state.turn),
			turns: state.turn,
			caught: state.caught
		})
		.onConflictDoNothing()
		.returning({ id: fictionalSimRuns.id });
	const id =
		inserted[0]?.id ??
		(
			await db
				.select({ id: fictionalSimRuns.id })
				.from(fictionalSimRuns)
				.where(and(eq(fictionalSimRuns.userId, userId), eq(fictionalSimRuns.replaySha256, replaySha256)))
				.limit(1)
		)[0]?.id;
	return json({ id, replaySha256, created: inserted.length === 1, playersToday: await players(userId) });
};
