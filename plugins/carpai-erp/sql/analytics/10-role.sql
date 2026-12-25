-- CarpAI analytics read-only role (run as a PostgreSQL superuser).
--
--   psql "postgresql://postgres:postgres@127.0.0.1:5432/ofbiz" -f 10-role.sql
--
-- The password below is for local development only. Override it before any
-- shared deployment and keep the matching DSN in OFBIZ_DB_URL for the MCP.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'carpai_ro') THEN
        CREATE ROLE carpai_ro LOGIN PASSWORD 'carpai_ro';
    END IF;
END
$$;

ALTER ROLE carpai_ro PASSWORD 'carpai_ro';
ALTER ROLE carpai_ro SET default_transaction_read_only = on;
ALTER ROLE carpai_ro SET search_path = analytics, pg_catalog;
ALTER ROLE carpai_ro SET statement_timeout = '15s';
ALTER ROLE carpai_ro SET idle_in_transaction_session_timeout = '30s';

GRANT CONNECT ON DATABASE ofbiz TO carpai_ro;
GRANT USAGE ON SCHEMA analytics TO carpai_ro;

-- Only the analytics schema is exposed; base tables in public stay unreadable.
GRANT SELECT ON ALL TABLES IN SCHEMA analytics TO carpai_ro;
ALTER DEFAULT PRIVILEGES FOR ROLE ofbiz IN SCHEMA analytics
    GRANT SELECT ON TABLES TO carpai_ro;
