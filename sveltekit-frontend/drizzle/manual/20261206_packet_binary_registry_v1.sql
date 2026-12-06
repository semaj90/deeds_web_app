-- 20261206_packet_binary_registry_v1.sql
-- Purpose: create the transient binary packet registry that dag-hit-envelope-persist.ts and
--          ace-packet-swap.ts already read and write. Migration 0038 is journaled but this table is
--          absent from the live database (verified 2026-12-06: relation does not exist).
-- Pre-image: no table named packet_binary_registry in schema public; 0 rows to preserve.
-- Shape: identical to src/lib/server/db/schema/packet-binary-registry.ts (columns, defaults, 11 indexes).
-- Apply:   psql -v ON_ERROR_STOP=1 --single-transaction -f <this file>   (no BEGIN/COMMIT in this file)
-- Rollback: DROP TABLE IF EXISTS packet_binary_registry;   (table is new and empty at creation)
-- Not a source of truth: transient binary envelopes only. payload_hash = sha256 hex of binary_payload bytes.

CREATE TABLE IF NOT EXISTS packet_binary_registry (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	packet_key text NOT NULL,
	packet_id uuid NOT NULL,
	packet_ulid text,
	title_id text NOT NULL,
	feature_id text NOT NULL,
	source_ref text NOT NULL,
	community_id integer,
	som_row integer,
	som_col integer,
	transport_type text DEFAULT 'grpc' NOT NULL,
	payload_format text DEFAULT 'protobuf' NOT NULL,
	binary_payload bytea NOT NULL,
	payload_hash text,
	ttl_seconds integer DEFAULT 3600 NOT NULL,
	dag_hit_kind text DEFAULT 'open_memory',
	created_at timestamp with time zone DEFAULT now() NOT NULL,
	updated_at timestamp with time zone DEFAULT now() NOT NULL,
	last_accessed_at timestamp with time zone
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_packet_binary_registry_packet_key ON packet_binary_registry USING btree (packet_key);
CREATE INDEX IF NOT EXISTS idx_packet_binary_registry_packet_id ON packet_binary_registry USING btree (packet_id);
CREATE INDEX IF NOT EXISTS idx_packet_binary_registry_title_id ON packet_binary_registry USING btree (title_id);
CREATE INDEX IF NOT EXISTS idx_packet_binary_registry_feature_id ON packet_binary_registry USING btree (feature_id);
CREATE INDEX IF NOT EXISTS idx_packet_binary_registry_source_ref ON packet_binary_registry USING btree (source_ref);
CREATE INDEX IF NOT EXISTS idx_packet_binary_registry_community_id ON packet_binary_registry USING btree (community_id);
CREATE INDEX IF NOT EXISTS idx_packet_binary_registry_som_cell ON packet_binary_registry USING btree (som_row, som_col);
CREATE INDEX IF NOT EXISTS idx_packet_binary_registry_transport_type ON packet_binary_registry USING btree (transport_type);
CREATE INDEX IF NOT EXISTS idx_packet_binary_registry_payload_format ON packet_binary_registry USING btree (payload_format);
CREATE INDEX IF NOT EXISTS idx_packet_binary_registry_created_at ON packet_binary_registry USING btree (created_at);
CREATE INDEX IF NOT EXISTS idx_packet_binary_registry_last_accessed_at ON packet_binary_registry USING btree (last_accessed_at);

DO $$
BEGIN
  IF (SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name='packet_binary_registry') <> 19 THEN
    RAISE EXCEPTION 'POSTCHECK_COLUMN_COUNT';
  END IF;
  IF (SELECT count(*) FROM pg_indexes WHERE schemaname='public' AND tablename='packet_binary_registry') <> 12 THEN
    RAISE EXCEPTION 'POSTCHECK_INDEX_COUNT';
  END IF;
END $$;
