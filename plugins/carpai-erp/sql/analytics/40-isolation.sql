-- T5 data-permission isolation: per-domain read-only roles.
--
-- Apply after 30-marts.sql, as a superuser:
--   psql "postgresql://postgres:postgres@127.0.0.1:5432/ofbiz" -f 40-isolation.sql
--
-- Layer 1 (this file, database): each domain gets its own login that can only
-- read that domain's views/marts. No base tables, no other domains.
-- Layer 2 (MCP gateway, gateway.py): OFBIZ_SCOPE_DOMAINS / _FACILITIES /
-- _STORES / _FINANCE filter rows and columns at query time.
-- Layer 3 (deployment): one DSN per tenant/domain, so a leaked credential
-- still cannot cross the boundary enforced here.
--
-- Passwords are local-development defaults; override before shared deployment
-- and store them in the secret manager, never in the DSN committed to git.

DO $$
DECLARE
    role_name text;
BEGIN
    FOREACH role_name IN ARRAY ARRAY[
        'carpai_prod_ro', 'carpai_quality_ro', 'carpai_supply_ro',
        'carpai_sales_ro', 'carpai_health_ro'
    ]
    LOOP
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
            EXECUTE format('CREATE ROLE %I LOGIN PASSWORD %L', role_name, role_name);
        END IF;
        EXECUTE format('ALTER ROLE %I PASSWORD %L', role_name, role_name);
        EXECUTE format('ALTER ROLE %I SET default_transaction_read_only = on', role_name);
        EXECUTE format('ALTER ROLE %I SET search_path = analytics, pg_catalog', role_name);
        EXECUTE format('ALTER ROLE %I SET statement_timeout = %L', role_name, '15s');
        EXECUTE format('ALTER ROLE %I SET idle_in_transaction_session_timeout = %L', role_name, '30s');
        EXECUTE format('GRANT CONNECT ON DATABASE ofbiz TO %I', role_name);
        EXECUTE format('GRANT USAGE ON SCHEMA analytics TO %I', role_name);
    END LOOP;
END
$$;

-- Re-running the file is safe: privileges are additive and idempotent.
GRANT SELECT ON
    analytics.v_prod_work_effort,
    analytics.mv_prod_daily
TO carpai_prod_ro;

GRANT SELECT ON
    analytics.v_quality_weight_inspection,
    analytics.v_quality_yield,
    analytics.v_quality_calibration,
    analytics.mv_quality_daily
TO carpai_quality_ro;

GRANT SELECT ON
    analytics.v_supply_inventory,
    analytics.v_supply_purchase,
    analytics.v_supply_supplier,
    analytics.mv_supply_snapshot
TO carpai_supply_ro;

GRANT SELECT ON
    analytics.v_sales_order,
    analytics.v_sales_receivable,
    analytics.mv_sales_daily
TO carpai_sales_ro;

-- The health role sees only the pre-aggregated score card, never raw facts.
GRANT SELECT ON analytics.mv_health_score TO carpai_health_ro;

-- Defence in depth: even if a domain role is granted a stray object later,
-- it must not read base tables in public.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM
    carpai_prod_ro, carpai_quality_ro, carpai_supply_ro, carpai_sales_ro, carpai_health_ro;

-- Verification queries (run manually):
--   psql "postgresql://carpai_sales_ro:carpai_sales_ro@127.0.0.1:5432/ofbiz" \
--        -c "SELECT count(*) FROM v_sales_order;"          -- ok
--   psql "postgresql://carpai_sales_ro:carpai_sales_ro@127.0.0.1:5432/ofbiz" \
--        -c "SELECT count(*) FROM v_prod_work_effort;"     -- permission denied
