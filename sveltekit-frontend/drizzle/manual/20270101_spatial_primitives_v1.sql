-- Derived spatial primitives (relief meshes estimated from evidence images).
-- Pre-image: table absent (pg_class checked 2027-01-01). Rows are rebuildable derivatives, so they cascade
-- with their evidence and never block its deletion. PostGIS is not available; no geographic columns.
-- Post-check: table exists, 0 rows, the two indexes below are valid.
CREATE TABLE IF NOT EXISTS spatial_primitives_v1 (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	evidence_id uuid NOT NULL REFERENCES evidence(id) ON DELETE CASCADE,
	source_revision text NOT NULL CHECK (source_revision ~ '^sha256:[0-9a-f]{64}$'),
	world_revision text NOT NULL CHECK (world_revision ~ '^sha256:[0-9a-f]{64}$'),
	coordinate_frame text NOT NULL CHECK (coordinate_frame = 'image_relief_local'),
	geometry_class text NOT NULL CHECK (geometry_class = 'ESTIMATED_RELATIVE'),
	model_id text NOT NULL,
	model_revision text NOT NULL,
	depth_sha256 text NOT NULL CHECK (depth_sha256 ~ '^sha256:[0-9a-f]{64}$'),
	parameter_revision text NOT NULL CHECK (parameter_revision ~ '^sha256:[0-9a-f]{64}$'),
	parameters jsonb NOT NULL,
	bounds jsonb NOT NULL,
	vertex_count integer NOT NULL CHECK (vertex_count > 0),
	triangle_count integer NOT NULL CHECK (triangle_count > 0),
	artifact bytea NOT NULL CHECK (octet_length(artifact) BETWEEN 8 AND 1048576),
	artifact_sha256 text NOT NULL,
	created_at timestamptz NOT NULL DEFAULT now(),
	CONSTRAINT spatial_primitives_v1_digest_check
		CHECK (artifact_sha256 = 'sha256:' || encode(sha256(artifact), 'hex')),
	CONSTRAINT spatial_primitives_v1_identity_uq
		UNIQUE (evidence_id, source_revision, model_revision, parameter_revision, artifact_sha256)
);
