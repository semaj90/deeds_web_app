-- Saved runs of the fictional roaming game. Synthetic data only; additive.
-- Pre-image (2027-01-01): to_regclass('public.fictional_sim_runs') is NULL.
-- Rollback: archive the rows, then drop the table (operator decision).
CREATE TABLE IF NOT EXISTS public.fictional_sim_runs (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	user_id integer NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
	authority text NOT NULL DEFAULT 'SYNTHETIC_ONLY'
		CONSTRAINT fictional_sim_runs_synthetic_only CHECK (authority = 'SYNTHETIC_ONLY'),
	world_sha256 text NOT NULL CONSTRAINT fictional_sim_runs_world_sha CHECK (world_sha256 ~ '^sha256:[0-9a-f]{64}$'),
	replay_sha256 text NOT NULL CONSTRAINT fictional_sim_runs_replay_sha CHECK (replay_sha256 ~ '^sha256:[0-9a-f]{64}$'),
	seed bigint NOT NULL CONSTRAINT fictional_sim_runs_seed CHECK (seed BETWEEN 0 AND 4294967295),
	actions jsonb NOT NULL,
	turns integer NOT NULL CONSTRAINT fictional_sim_runs_turns CHECK (turns BETWEEN 0 AND 200),
	caught boolean NOT NULL,
	created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS fictional_sim_runs_user_replay_uidx
	ON public.fictional_sim_runs (user_id, replay_sha256);
CREATE INDEX IF NOT EXISTS fictional_sim_runs_user_created_idx
	ON public.fictional_sim_runs (user_id, created_at DESC);
