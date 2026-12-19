-- Sidecar schema (extracted)

CREATE TABLE IF NOT EXISTS report_audit_log (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
    report_name varchar(255),
    action varchar(100),
    details jsonb,
    created_by integer,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

-- Foreign keys (conditional to avoid errors on re-run)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'report_audit_log_created_by_users_id_fk'
  ) THEN
    ALTER TABLE "report_audit_log" ADD CONSTRAINT "report_audit_log_created_by_users_id_fk"
      FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  END IF;
END $$;

-- Indexes
CREATE INDEX IF NOT EXISTS "report_audit_log_report_name_idx" ON "report_audit_log" USING btree ("report_name");
CREATE INDEX IF NOT EXISTS "report_audit_log_action_idx" ON "report_audit_log" USING btree ("action");
CREATE INDEX IF NOT EXISTS "report_audit_log_created_at_idx" ON "report_audit_log" USING btree ("created_at");
