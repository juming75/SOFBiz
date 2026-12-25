-- T6 audit log sink (optional; the JSONL file is the primary channel).
--
-- Apply as a superuser after 40-isolation.sql:
--   psql "postgresql://postgres:postgres@127.0.0.1:5432/ofbiz" -f 45-audit.sql
--
-- The MCP gateway writes here only when OFBIZ_AUDIT_DB_URL is configured with
-- a credential that has INSERT on audit.ofbiz_query_log (carpai_audit_writer).
-- Business read roles (carpai_ro and the four domain roles) get no access.

CREATE SCHEMA IF NOT EXISTS audit AUTHORIZATION ofbiz;

CREATE TABLE IF NOT EXISTS audit.ofbiz_query_log (
    event_id        uuid PRIMARY KEY,
    ts              timestamptz NOT NULL,
    trace_id        text NOT NULL,
    actor           text,
    tool            text NOT NULL,
    relation        text,
    metric_key      text,
    columns         text[] NOT NULL DEFAULT '{}',
    filter_keys     text[] NOT NULL DEFAULT '{}',
    filter_hash     text,
    scope           jsonb,
    masking         jsonb,
    row_count       integer,
    truncated       boolean NOT NULL DEFAULT false,
    latency_ms      numeric(10, 2),
    status          text NOT NULL,
    error_code      text,
    sql_fingerprint text,
    prev_hash       text,
    event_hash      text
);

CREATE INDEX IF NOT EXISTS ofbiz_query_log_ts_idx
    ON audit.ofbiz_query_log (ts DESC);
CREATE INDEX IF NOT EXISTS ofbiz_query_log_trace_idx
    ON audit.ofbiz_query_log (trace_id);
CREATE INDEX IF NOT EXISTS ofbiz_query_log_status_idx
    ON audit.ofbiz_query_log (status, ts DESC);

DO $$
DECLARE
    role_name text;
BEGIN
    FOREACH role_name IN ARRAY ARRAY['carpai_audit_writer', 'carpai_audit_reader']
    LOOP
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
            EXECUTE format('CREATE ROLE %I LOGIN PASSWORD %L', role_name, role_name);
        END IF;
        EXECUTE format('ALTER ROLE %I PASSWORD %L', role_name, role_name);
        EXECUTE format('GRANT CONNECT ON DATABASE ofbiz TO %I', role_name);
        EXECUTE format('GRANT USAGE ON SCHEMA audit TO %I', role_name);
    END LOOP;
END
$$;

-- Append-only writer: INSERT but no UPDATE/DELETE/SELECT.
GRANT INSERT ON audit.ofbiz_query_log TO carpai_audit_writer;
REVOKE SELECT, UPDATE, DELETE, TRUNCATE ON audit.ofbiz_query_log FROM carpai_audit_writer;

-- Security reviewers can read the trail, but not modify it.
GRANT SELECT ON audit.ofbiz_query_log TO carpai_audit_reader;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON audit.ofbiz_query_log FROM carpai_audit_reader;

-- Business roles must never reach the audit trail.
REVOKE ALL ON SCHEMA audit FROM
    carpai_ro, carpai_prod_ro, carpai_quality_ro, carpai_supply_ro,
    carpai_sales_ro, carpai_health_ro;

-- Verification:
--   psql "postgresql://carpai_audit_writer:carpai_audit_writer@127.0.0.1:5432/ofbiz" \
--        -c "INSERT INTO audit.ofbiz_query_log(event_id, ts, trace_id, tool, status) \
--            VALUES (gen_random_uuid(), now(), 't', 'ofbiz_query', 'ok');"
--   psql "postgresql://carpai_sales_ro:carpai_sales_ro@127.0.0.1:5432/ofbiz" \
--        -c "SELECT count(*) FROM audit.ofbiz_query_log;"   -- permission denied
