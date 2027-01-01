-- Vertex registry for spatial_primitives_v1: one row per vertex, decoded from the checksummed artifact.
-- A VIEW on purpose: no second copy of the geometry. A vertex is addressed by (primitive_id, ordinal).
-- Artifact layout: u32 LE vertexCount, u32 LE triangleCount, XYZ10 u32 LE words (x bits 0-9, y 10-19,
-- z 20-29, flags 30-31), then u16 indices. Coordinates are in the row's coordinate_frame (not metres).
-- Pre-image: view absent (2027-01-01). Post-check: rows per primitive = vertex_count.
-- Rollback: DROP VIEW spatial_primitive_vertices_v1 (no data is lost).
CREATE OR REPLACE VIEW spatial_primitive_vertices_v1 AS
SELECT
	p.id AS primitive_id,
	p.evidence_id,
	p.coordinate_frame,
	v.ordinal,
	(w.word & 1023)::integer AS qx,
	((w.word >> 10) & 1023)::integer AS qy,
	((w.word >> 20) & 1023)::integer AS qz,
	((w.word >> 30) & 3)::integer AS flags,
	(p.bounds -> 'min' ->> 0)::float8 + (w.word & 1023) / 1023.0::float8
		* ((p.bounds -> 'max' ->> 0)::float8 - (p.bounds -> 'min' ->> 0)::float8) AS x,
	(p.bounds -> 'min' ->> 1)::float8 + ((w.word >> 10) & 1023) / 1023.0::float8
		* ((p.bounds -> 'max' ->> 1)::float8 - (p.bounds -> 'min' ->> 1)::float8) AS y,
	(p.bounds -> 'min' ->> 2)::float8 + ((w.word >> 20) & 1023) / 1023.0::float8
		* ((p.bounds -> 'max' ->> 2)::float8 - (p.bounds -> 'min' ->> 2)::float8) AS z
FROM spatial_primitives_v1 p
-- Unpack the stored (TOASTed) bytes once per primitive, not once per get_byte call.
CROSS JOIN LATERAL (SELECT p.artifact || ''::bytea AS raw OFFSET 0) AS a
CROSS JOIN LATERAL generate_series(0, p.vertex_count - 1) AS v(ordinal)
CROSS JOIN LATERAL (
	SELECT get_byte(a.raw, 8 + v.ordinal * 4)::bigint
		| (get_byte(a.raw, 9 + v.ordinal * 4)::bigint << 8)
		| (get_byte(a.raw, 10 + v.ordinal * 4)::bigint << 16)
		| (get_byte(a.raw, 11 + v.ordinal * 4)::bigint << 24) AS word
) AS w;
