-- Sidecar schema (extracted)

CREATE TABLE IF NOT EXISTS timeline_events (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    case_id uuid,
    occurred_at timestamp with time zone,
    description text,
    location text,
    created_by integer,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

-- Foreign keys (conditional to avoid errors on re-run)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'timeline_events_case_id_cases_id_fk'
  ) THEN
    ALTER TABLE "timeline_events" ADD CONSTRAINT "timeline_events_case_id_cases_id_fk"
      FOREIGN KEY ("case_id") REFERENCES "public"."cases"("id") ON DELETE set null ON UPDATE no action;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'timeline_events_created_by_users_id_fk'
  ) THEN
    ALTER TABLE "timeline_events" ADD CONSTRAINT "timeline_events_created_by_users_id_fk"
      FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  END IF;
END $$;

-- Indexes
CREATE INDEX IF NOT EXISTS "timeline_events_case_id_idx" ON "timeline_events" USING btree ("case_id");
CREATE INDEX IF NOT EXISTS "timeline_events_occurred_at_idx" ON "timeline_events" USING btree ("occurred_at");
CREATE INDEX IF NOT EXISTS "timeline_events_created_at_idx" ON "timeline_events" USING btree ("created_at");
