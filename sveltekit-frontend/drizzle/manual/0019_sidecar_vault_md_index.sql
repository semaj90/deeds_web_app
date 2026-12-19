-- Sidecar schema (extracted)

CREATE TABLE IF NOT EXISTS vault_md_index (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    path text NOT NULL,
    title varchar(500),
    summary text,
    tags text[],
    created_by integer,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

-- Foreign keys (conditional to avoid errors on re-run)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'vault_md_index_created_by_users_id_fk'
  ) THEN
    ALTER TABLE "vault_md_index" ADD CONSTRAINT "vault_md_index_created_by_users_id_fk"
      FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  END IF;
END $$;

-- Indexes
CREATE INDEX IF NOT EXISTS "vault_md_index_path_idx" ON "vault_md_index" USING btree ("path");
CREATE INDEX IF NOT EXISTS "vault_md_index_title_idx" ON "vault_md_index" USING btree ("title");
CREATE INDEX IF NOT EXISTS "vault_md_index_created_at_idx" ON "vault_md_index" USING btree ("created_at");
