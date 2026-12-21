"""Inspect the ACE manifest gateway catalog in a read-only PostgreSQL session."""
import hashlib
import json
import os

import psycopg

TABLE = "atlas_context_manifest_v2_readbacks"
EXPECTED = {
    "identity_checksum": ("text", "NO"),
    "request_id": ("text", "NO"),
    "snapshot_id": ("text", "NO"),
    "manifest_json": ("jsonb", "NO"),
    "manifest_payload_checksum": ("text", "NO"),
    "created_at": ("timestamp with time zone", "NO"),
}


def main():
    dsn = os.environ.get("DATABASE_URL")
    if not dsn:
        raise SystemExit("DATABASE_URL_REQUIRED")
    with psycopg.connect(
        dsn, connect_timeout=5,
        options="-c default_transaction_read_only=on -c statement_timeout=5000",
    ) as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT current_database(), current_setting('server_version'), current_setting('transaction_read_only')")
            database, version, read_only = cur.fetchone()
            cur.execute(
                "SELECT column_name, data_type, is_nullable FROM information_schema.columns "
                "WHERE table_schema = 'public' AND table_name = %s ORDER BY ordinal_position", (TABLE,),
            )
            columns = {name: (typ, nullable) for name, typ, nullable in cur.fetchall()}
            cur.execute(
                "SELECT indexname, indexdef FROM pg_indexes "
                "WHERE schemaname = 'public' AND tablename = %s ORDER BY indexname", (TABLE,),
            )
            indexes = cur.fetchall()
            cur.execute(
                "SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint "
                "WHERE conrelid = to_regclass(%s) ORDER BY conname", ("public." + TABLE,),
            )
            constraints = cur.fetchall()
            count = None
            if columns == EXPECTED:
                cur.execute("SELECT count(*) FROM public.atlas_context_manifest_v2_readbacks")
                count = cur.fetchone()[0]
    primary = any("PRIMARY KEY (identity_checksum)" in definition for _, definition in constraints)
    missing = [name for name, spec in EXPECTED.items() if columns.get(name) != spec]
    definitions = " ".join(definition for _, definition in constraints)
    checks = {
        "schema": "atlas.context-manifest.v2" in definitions,
        "identity": "identityChecksum" in definitions and "identity_checksum" in definitions,
        "request": "requestId" in definitions and "request_id" in definitions,
        "snapshot": "snapshotId" in definitions and "snapshot_id" in definitions,
        "payloadChecksum": "manifest_payload_checksum" in definitions and "^[a-f0-9]{64}$" in definitions,
        "requestIndex": any("(request_id, created_at DESC)" in definition for _, definition in indexes),
    }
    report = {
        "schema": "atlas.ace-gateway-postgres-catalog-audit.v1",
        "database": database, "serverVersion": version, "readOnly": read_only == "on",
        "table": "public." + TABLE, "columns": columns, "indexes": indexes,
        "constraints": constraints, "rowCount": count, "missingOrIncompatibleColumns": missing,
        "identityPrimaryKey": primary, "constraintAndIndexChecks": checks,
        "catalogCompatible": not missing and primary and all(checks.values()) and read_only == "on",
        "liveGatewayReplayProven": False, "writesPerformed": False,
    }
    encoded = json.dumps(report, sort_keys=True, separators=(",", ":")).encode()
    print(json.dumps({**report, "reportSha256": hashlib.sha256(encoded).hexdigest()}, indent=2))
    return 0 if report["catalogCompatible"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
