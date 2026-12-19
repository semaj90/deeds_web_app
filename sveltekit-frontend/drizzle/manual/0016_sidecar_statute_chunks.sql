-- Sidecar schema (extracted)

CREATE TABLE IF NOT EXISTS statute_chunks (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    statute_id uuid NOT NULL,
    chunk_index integer NOT NULL,
    text text NOT NULL,
    created_by integer,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

-- Foreign keys (conditional to avoid errors on re-run)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'statute_chunks_statute_id_statutes_id_fk'
  ) THEN
    ALTER TABLE "statute_chunks" ADD CONSTRAINT "statute_chunks_statute_id_statutes_id_fk"
      FOREIGN KEY ("statute_id") REFERENCES "public"."statutes"("id") ON DELETE cascade ON UPDATE no action;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'statute_chunks_created_by_users_id_fk'
  ) THEN
    ALTER TABLE "statute_chunks" ADD CONSTRAINT "statute_chunks_created_by_users_id_fk"
      FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  END IF;
END $$;

-- Indexes
CREATE INDEX IF NOT EXISTS "statute_chunks_statute_id_idx" ON "statute_chunks" USING btree ("statute_id");
CREATE INDEX IF NOT EXISTS "statute_chunks_chunk_index_idx" ON "statute_chunks" USING btree ("chunk_index");
CREATE INDEX IF NOT EXISTS "statute_chunks_created_at_idx" ON "statute_chunks" USING btree ("created_at");
