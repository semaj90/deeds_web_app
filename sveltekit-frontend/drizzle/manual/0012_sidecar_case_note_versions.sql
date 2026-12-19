-- Sidecar schema (extracted)

CREATE TABLE IF NOT EXISTS case_note_versions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    case_note_id uuid NOT NULL,
    version integer NOT NULL DEFAULT 1,
    content text NOT NULL,
    created_by integer,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

-- Foreign keys (conditional to avoid errors on re-run)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'case_note_versions_case_note_id_case_notes_id_fk'
  ) THEN
    ALTER TABLE "case_note_versions" ADD CONSTRAINT "case_note_versions_case_note_id_case_notes_id_fk"
      FOREIGN KEY ("case_note_id") REFERENCES "public"."case_notes"("id") ON DELETE cascade ON UPDATE no action;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'case_note_versions_created_by_users_id_fk'
  ) THEN
    ALTER TABLE "case_note_versions" ADD CONSTRAINT "case_note_versions_created_by_users_id_fk"
      FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  END IF;
END $$;

-- Indexes
CREATE INDEX IF NOT EXISTS "case_note_versions_case_note_id_idx" ON "case_note_versions" USING btree ("case_note_id");
CREATE INDEX IF NOT EXISTS "case_note_versions_version_idx" ON "case_note_versions" USING btree ("case_note_id", "version");
CREATE INDEX IF NOT EXISTS "case_note_versions_created_at_idx" ON "case_note_versions" USING btree ("created_at");
