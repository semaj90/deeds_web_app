-- Sidecar schema (extracted)

CREATE TABLE IF NOT EXISTS case_note_evidence_refs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    case_note_id uuid NOT NULL,
    evidence_id uuid NOT NULL,
    created_by integer,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

-- Foreign keys (conditional to avoid errors on re-run)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'case_note_evidence_refs_case_note_id_case_notes_id_fk'
  ) THEN
    ALTER TABLE "case_note_evidence_refs" ADD CONSTRAINT "case_note_evidence_refs_case_note_id_case_notes_id_fk"
      FOREIGN KEY ("case_note_id") REFERENCES "public"."case_notes"("id") ON DELETE cascade ON UPDATE no action;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'case_note_evidence_refs_evidence_id_evidence_id_fk'
  ) THEN
    ALTER TABLE "case_note_evidence_refs" ADD CONSTRAINT "case_note_evidence_refs_evidence_id_evidence_id_fk"
      FOREIGN KEY ("evidence_id") REFERENCES "public"."evidence"("id") ON DELETE cascade ON UPDATE no action;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'case_note_evidence_refs_created_by_users_id_fk'
  ) THEN
    ALTER TABLE "case_note_evidence_refs" ADD CONSTRAINT "case_note_evidence_refs_created_by_users_id_fk"
      FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  END IF;
END $$;

-- Indexes
CREATE INDEX IF NOT EXISTS "case_note_evidence_refs_case_note_id_idx" ON "case_note_evidence_refs" USING btree ("case_note_id");
CREATE INDEX IF NOT EXISTS "case_note_evidence_refs_evidence_id_idx" ON "case_note_evidence_refs" USING btree ("evidence_id");
CREATE INDEX IF NOT EXISTS "case_note_evidence_refs_created_at_idx" ON "case_note_evidence_refs" USING btree ("created_at");
