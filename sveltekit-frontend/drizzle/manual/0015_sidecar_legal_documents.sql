-- Sidecar schema (extracted)

CREATE TABLE IF NOT EXISTS legal_documents (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    title varchar(500),
    content text,
    source varchar(255),
    uploaded_by integer,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

-- Foreign keys (conditional to avoid errors on re-run)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'legal_documents_uploaded_by_users_id_fk'
  ) THEN
    ALTER TABLE "legal_documents" ADD CONSTRAINT "legal_documents_uploaded_by_users_id_fk"
      FOREIGN KEY ("uploaded_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  END IF;
END $$;

-- Indexes
CREATE INDEX IF NOT EXISTS "legal_documents_uploaded_by_idx" ON "legal_documents" USING btree ("uploaded_by");
CREATE INDEX IF NOT EXISTS "legal_documents_source_idx" ON "legal_documents" USING btree ("source");
CREATE INDEX IF NOT EXISTS "legal_documents_created_at_idx" ON "legal_documents" USING btree ("created_at");
