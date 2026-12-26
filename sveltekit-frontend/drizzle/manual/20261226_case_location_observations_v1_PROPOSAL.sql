-- LOC-PERSIST-01: append-only case location observations and reviewer decisions.
-- NOT APPLIED. Proposal only; rehearse with a rollback before applying.
-- Pre-image (legal_ai_db, 2026-12-26): neither table below exists; cases.id and evidence.id are uuid, users.id is integer.
-- Additive: no existing table, row or column changes. No data is written.
-- The confirmed location is the newest CONFIRMED decision for a case (decided_at, then id). It is never stored on cases.
-- Not enforced here: the evidence belongs to the case, the source revision is current, and the reviewer role
-- (undecided). The writer must check all three.

CREATE TABLE IF NOT EXISTS case_location_observations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL REFERENCES cases(id) ON DELETE RESTRICT,
  evidence_id uuid NOT NULL REFERENCES evidence(id) ON DELETE RESTRICT,
  kind text NOT NULL,
  source_revision text NOT NULL,
  latitude double precision,
  longitude double precision,
  mention text,
  start_char integer,
  end_char integer,
  text_sha256 text,
  analysis_revision text,
  producer text NOT NULL,
  observation_sha256 text NOT NULL,
  created_by integer NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT case_location_observations_source_check CHECK (source_revision ~ '^sha256:[a-f0-9]{64}$'),
  CONSTRAINT case_location_observations_sha_check CHECK (observation_sha256 ~ '^sha256:[a-f0-9]{64}$'),
  CONSTRAINT case_location_observations_kind_check CHECK (
    (kind = 'EXIF_GPS'
      AND latitude IS NOT NULL AND latitude BETWEEN -90 AND 90
      AND longitude IS NOT NULL AND longitude BETWEEN -180 AND 180
      AND mention IS NULL AND start_char IS NULL AND end_char IS NULL AND text_sha256 IS NULL)
    OR (kind = 'TEXT_MENTION'
      AND latitude IS NULL AND longitude IS NULL
      AND mention IS NOT NULL AND length(mention) BETWEEN 1 AND 500
      AND start_char IS NOT NULL AND start_char >= 0 AND end_char IS NOT NULL AND end_char > start_char
      AND text_sha256 IS NOT NULL AND text_sha256 ~ '^[a-f0-9]{64}$' AND analysis_revision IS NOT NULL)
  ),
  CONSTRAINT case_location_observations_case_key UNIQUE (id, case_id),
  CONSTRAINT case_location_observations_replay_key UNIQUE (case_id, observation_sha256)
);

CREATE TABLE IF NOT EXISTS case_location_decisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL REFERENCES cases(id) ON DELETE RESTRICT,
  observation_id uuid,
  decision text NOT NULL,
  latitude double precision,
  longitude double precision,
  reason text NOT NULL,
  reviewer_id integer NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  decided_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT case_location_decisions_observation_fk FOREIGN KEY (observation_id, case_id)
    REFERENCES case_location_observations (id, case_id) ON DELETE RESTRICT,
  CONSTRAINT case_location_decisions_reason_check CHECK (length(btrim(reason)) BETWEEN 1 AND 2000),
  CONSTRAINT case_location_decisions_value_check CHECK (
    (decision = 'CONFIRMED'
      AND latitude IS NOT NULL AND latitude BETWEEN -90 AND 90
      AND longitude IS NOT NULL AND longitude BETWEEN -180 AND 180)
    OR (decision = 'REJECTED' AND observation_id IS NOT NULL AND latitude IS NULL AND longitude IS NULL)
    OR (decision = 'WITHDRAWN' AND latitude IS NULL AND longitude IS NULL)
  )
);

CREATE INDEX IF NOT EXISTS case_location_observations_case_idx ON case_location_observations (case_id, created_at DESC);
CREATE INDEX IF NOT EXISTS case_location_decisions_case_idx ON case_location_decisions (case_id, decided_at DESC, id DESC);

-- Append-only: updates and deletes are refused at the table.
CREATE OR REPLACE FUNCTION case_location_append_only_v1() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'CASE_LOCATION_APPEND_ONLY';
END $$;

DO $$ BEGIN
  CREATE TRIGGER case_location_observations_append_only BEFORE UPDATE OR DELETE ON case_location_observations
    FOR EACH ROW EXECUTE FUNCTION case_location_append_only_v1();
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TRIGGER case_location_decisions_append_only BEFORE UPDATE OR DELETE ON case_location_decisions
    FOR EACH ROW EXECUTE FUNCTION case_location_append_only_v1();
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Post-checks (read-only):
--   SELECT to_regclass('public.case_location_observations'), to_regclass('public.case_location_decisions');
--   SELECT conname FROM pg_constraint WHERE conrelid IN
--     ('public.case_location_observations'::regclass, 'public.case_location_decisions'::regclass) ORDER BY 1;
--   SELECT tgname FROM pg_trigger WHERE NOT tgisinternal AND tgname LIKE 'case_location%';  -- expect 2
--   SELECT count(*) FROM case_location_observations;  -- expect 0
