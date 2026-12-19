-- Sidecar schema (extracted)
-- Review before use in migrations.

CREATE TABLE IF NOT EXISTS case_statute_links (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    case_id uuid NOT NULL,
    statute_id uuid NOT NULL,
    section text,
    created_by integer,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

-- Foreign keys (conditional to avoid errors on re-run)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'case_statute_links_case_id_cases_id_fk'
  ) THEN
    ALTER TABLE "case_statute_links" ADD CONSTRAINT "case_statute_links_case_id_cases_id_fk"
      FOREIGN KEY ("case_id") REFERENCES "public"."cases"("id") ON DELETE cascade ON UPDATE no action;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'case_statute_links_statute_id_statutes_id_fk'
  ) THEN
    ALTER TABLE "case_statute_links" ADD CONSTRAINT "case_statute_links_statute_id_statutes_id_fk"
      FOREIGN KEY ("statute_id") REFERENCES "public"."statutes"("id") ON DELETE cascade ON UPDATE no action;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'case_statute_links_created_by_users_id_fk'
  ) THEN
    ALTER TABLE "case_statute_links" ADD CONSTRAINT "case_statute_links_created_by_users_id_fk"
      FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  END IF;
END $$;

-- Indexes
CREATE INDEX IF NOT EXISTS "case_statute_links_case_id_idx" ON "case_statute_links" USING btree ("case_id");
CREATE INDEX IF NOT EXISTS "case_statute_links_statute_id_idx" ON "case_statute_links" USING btree ("statute_id");
CREATE INDEX IF NOT EXISTS "case_statute_links_created_at_idx" ON "case_statute_links" USING btree ("created_at");
