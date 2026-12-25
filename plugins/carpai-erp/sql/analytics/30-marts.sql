-- P1 materialized marts and the five-dimension enterprise health score.
--
-- Apply after 10-role.sql and 20-views.sql, as a superuser (same as 10-role):
--   psql "postgresql://postgres:postgres@127.0.0.1:5432/ofbiz" -f 30-marts.sql
--
-- Refresh (top-level statements, never inside a transaction block):
--   REFRESH MATERIALIZED VIEW CONCURRENTLY analytics.mv_prod_daily;
--   REFRESH MATERIALIZED VIEW CONCURRENTLY analytics.mv_quality_daily;
--   REFRESH MATERIALIZED VIEW CONCURRENTLY analytics.mv_supply_snapshot;
--   REFRESH MATERIALIZED VIEW CONCURRENTLY analytics.mv_sales_daily;
--   REFRESH MATERIALIZED VIEW CONCURRENTLY analytics.mv_health_score;
--
-- The AI layer only reads these marts through the carpai_ro role.

CREATE SCHEMA IF NOT EXISTS analytics AUTHORIZATION ofbiz;

-- ------------------------------------------------------------------ production
DROP MATERIALIZED VIEW IF EXISTS analytics.mv_prod_daily CASCADE;

CREATE MATERIALIZED VIEW analytics.mv_prod_daily AS
SELECT date_trunc('day', COALESCE(we.actual_start_date, we.estimated_start_date))::date AS day,
       COALESCE(we.product_id, 'UNKNOWN') AS product_id,
       COALESCE(we.facility_id, 'UNKNOWN') AS facility_id,
       count(*) AS work_efforts,
       COALESCE(sum(we.quantity_to_produce), 0) AS planned_qty,
       COALESCE(sum(we.quantity_produced), 0) AS produced_qty,
       COALESCE(sum(we.quantity_rejected), 0) AS rejected_qty,
       round(avg(we.completion_rate), 4) AS avg_completion_rate,
       round(avg(we.delay_days), 2) AS avg_delay_days,
       count(*) FILTER (WHERE we.actual_completion_date IS NOT NULL) AS completed_efforts
  FROM analytics.v_prod_work_effort we
 WHERE COALESCE(we.actual_start_date, we.estimated_start_date) IS NOT NULL
 GROUP BY 1, 2, 3;

CREATE UNIQUE INDEX mv_prod_daily_pk
    ON analytics.mv_prod_daily (day, product_id, facility_id);

-- --------------------------------------------------------------------- quality
DROP MATERIALIZED VIEW IF EXISTS analytics.mv_quality_daily CASCADE;

CREATE MATERIALIZED VIEW analytics.mv_quality_daily AS
WITH inspection AS (
    SELECT wi.inspected_date::date AS day,
           COALESCE(wi.product_id, 'UNKNOWN') AS product_id,
           count(*) AS inspections,
           count(*) FILTER (WHERE wi.inspection_result = 'PASS') AS passed,
           round(avg(abs(wi.deviation_pct)), 4) AS avg_abs_deviation_pct
      FROM analytics.v_quality_weight_inspection wi
     WHERE wi.inspected_date IS NOT NULL
     GROUP BY 1, 2
),
yield AS (
    SELECT py.processed_date::date AS day,
           COALESCE(we.product_id, 'UNKNOWN') AS product_id,
           count(*) AS yield_records,
           round(avg(py.yield_rate), 4) AS avg_yield_rate,
           round(sum(py.scrap_weight) / NULLIF(sum(py.input_weight), 0), 4) AS scrap_rate
      FROM analytics.v_quality_yield py
      LEFT JOIN analytics.v_prod_work_effort we ON we.work_effort_id = py.work_effort_id
     WHERE py.processed_date IS NOT NULL
     GROUP BY 1, 2
)
SELECT COALESCE(i.day, y.day) AS day,
       COALESCE(i.product_id, y.product_id, 'UNKNOWN') AS product_id,
       COALESCE(i.inspections, 0) AS inspections,
       COALESCE(i.passed, 0) AS passed,
       CASE WHEN COALESCE(i.inspections, 0) > 0
            THEN round(i.passed::numeric / i.inspections, 4)
       END AS pass_rate,
       i.avg_abs_deviation_pct,
       COALESCE(y.yield_records, 0) AS yield_records,
       y.avg_yield_rate,
       y.scrap_rate
  FROM inspection i
  FULL OUTER JOIN yield y
    ON y.day = i.day AND y.product_id = COALESCE(i.product_id, 'UNKNOWN');

CREATE UNIQUE INDEX mv_quality_daily_pk
    ON analytics.mv_quality_daily (day, product_id);

-- ---------------------------------------------------------------------- supply
DROP MATERIALIZED VIEW IF EXISTS analytics.mv_supply_snapshot CASCADE;

CREATE MATERIALIZED VIEW analytics.mv_supply_snapshot AS
WITH stock AS (
    SELECT si.product_id,
           COALESCE(si.facility_id, 'UNKNOWN') AS facility_id,
           max(si.product_name) AS product_name,
           max(si.facility_name) AS facility_name,
           sum(COALESCE(si.quantity_on_hand_total, 0)) AS on_hand_qty,
           sum(COALESCE(si.available_to_promise_total, 0)) AS atp_qty,
           sum(COALESCE(si.reserved_qty, 0)) AS reserved_qty,
           max(si.datetime_received) AS last_received_at,
           round(sum(COALESCE(si.quantity_on_hand_total, 0) * COALESCE(si.unit_cost, 0)), 2)
               AS inventory_value,
           round(sum(COALESCE(si.quantity_on_hand_total, 0) * COALESCE(si.unit_cost, 0))
                 / NULLIF(sum(COALESCE(si.quantity_on_hand_total, 0)), 0), 4) AS avg_unit_cost
      FROM analytics.v_supply_inventory si
     WHERE si.product_id IS NOT NULL
     GROUP BY 1, 2
),
supplier AS (
    SELECT sp.product_id,
           count(*) AS supplier_count,
           count(*) FILTER (WHERE sp.available_thru_date IS NULL
                               OR sp.available_thru_date > current_date) AS active_supplier_count,
           round(avg(sp.standard_lead_time_days), 2) AS avg_lead_time_days,
           round(min(sp.minimum_order_quantity), 2) AS min_order_qty,
           round(min(sp.last_price), 4) AS min_supplier_price
      FROM analytics.v_supply_supplier sp
     GROUP BY 1
)
SELECT s.product_id,
       s.facility_id,
       s.product_name,
       s.facility_name,
       s.on_hand_qty,
       s.atp_qty,
       s.reserved_qty,
       s.last_received_at,
       s.inventory_value,
       s.avg_unit_cost,
       COALESCE(sp.supplier_count, 0) AS supplier_count,
       COALESCE(sp.active_supplier_count, 0) AS active_supplier_count,
       sp.avg_lead_time_days,
       sp.min_order_qty,
       sp.min_supplier_price
  FROM stock s
  LEFT JOIN supplier sp ON sp.product_id = s.product_id;

CREATE UNIQUE INDEX mv_supply_snapshot_pk
    ON analytics.mv_supply_snapshot (product_id, facility_id);

-- ----------------------------------------------------------------------- sales
DROP MATERIALIZED VIEW IF EXISTS analytics.mv_sales_daily CASCADE;

CREATE MATERIALIZED VIEW analytics.mv_sales_daily AS
SELECT so.order_date::date AS day,
       COALESCE(so.product_id, 'UNKNOWN') AS product_id,
       count(DISTINCT so.order_id) AS orders,
       COALESCE(sum(so.quantity), 0) AS quantity,
       round(COALESCE(sum(so.line_amount), 0), 2) AS revenue,
       round(avg(so.unit_price), 4) AS avg_unit_price
  FROM analytics.v_sales_order so
 WHERE so.order_date IS NOT NULL
 GROUP BY 1, 2;

CREATE UNIQUE INDEX mv_sales_daily_pk
    ON analytics.mv_sales_daily (day, product_id);

-- ---------------------------------------------------------- five-dimension score
-- Weights: delivery .25 / quality .25 / cost .15 / supply .20 / profit .15.
-- Each dimension is scored 0-100 from the trailing 12 months of facts; a
-- dimension without facts is reported as NULL (N/A) and excluded from the
-- overall score, with the covered weight exposed as data_completeness.

DROP MATERIALIZED VIEW IF EXISTS analytics.mv_health_score CASCADE;

CREATE MATERIALIZED VIEW analytics.mv_health_score AS
WITH bounds AS (
    SELECT (current_date - interval '12 months')::date AS period_start,
           current_date AS period_end
),
prod AS (
    SELECT count(*) FILTER (WHERE we.actual_completion_date IS NOT NULL) AS completed,
           count(*) FILTER (WHERE we.actual_completion_date IS NOT NULL AND we.delay_days <= 0)
               AS on_time,
           avg(we.delay_days) FILTER (WHERE we.actual_completion_date IS NOT NULL) AS avg_delay_days,
           COALESCE(sum(we.quantity_to_produce), 0) AS planned_qty,
           COALESCE(sum(we.quantity_produced), 0) AS produced_qty,
           COALESCE(sum(we.quantity_rejected), 0) AS rejected_qty
      FROM analytics.v_prod_work_effort we, bounds
     WHERE COALESCE(we.actual_start_date, we.estimated_start_date)::date
           BETWEEN bounds.period_start AND bounds.period_end
),
qual AS (
    SELECT count(*) AS inspections,
           count(*) FILTER (WHERE wi.inspection_result = 'PASS') AS passed,
           avg(abs(wi.deviation_pct)) AS avg_abs_deviation_pct
      FROM analytics.v_quality_weight_inspection wi, bounds
     WHERE wi.inspected_date::date BETWEEN bounds.period_start AND bounds.period_end
),
yld AS (
    SELECT count(*) AS yield_records,
           avg(py.yield_rate) AS avg_yield_rate,
           sum(py.scrap_weight) / NULLIF(sum(py.input_weight), 0) AS scrap_rate
      FROM analytics.v_quality_yield py, bounds
     WHERE py.processed_date::date BETWEEN bounds.period_start AND bounds.period_end
),
sales AS (
    SELECT count(DISTINCT so.order_id) AS orders,
           COALESCE(sum(so.quantity), 0) AS quantity,
           COALESCE(sum(so.line_amount), 0) AS revenue
      FROM analytics.v_sales_order so, bounds
     WHERE so.order_date::date BETWEEN bounds.period_start AND bounds.period_end
),
sku_cost AS (
    SELECT product_id,
           sum(inventory_value) / NULLIF(sum(on_hand_qty), 0) AS unit_cost
      FROM analytics.mv_supply_snapshot
     GROUP BY 1
),
cogs AS (
    SELECT COALESCE(sum(so.quantity * COALESCE(c.unit_cost, 0)), 0) AS cogs,
           count(*) FILTER (WHERE c.unit_cost IS NULL) AS un_costed_lines
      FROM analytics.v_sales_order so
      LEFT JOIN sku_cost c ON c.product_id = so.product_id, bounds
     WHERE so.order_date::date BETWEEN bounds.period_start AND bounds.period_end
),
inv AS (
    SELECT COALESCE(sum(atp_qty), 0) AS atp_qty,
           COALESCE(sum(on_hand_qty), 0) AS on_hand_qty,
           COALESCE(sum(inventory_value), 0) AS inventory_value,
           count(*) AS sku_facilities
      FROM analytics.mv_supply_snapshot
),
sup AS (
    SELECT count(*) AS total,
           count(*) FILTER (WHERE sp.available_thru_date IS NULL
                               OR sp.available_thru_date > current_date) AS active,
           avg(sp.standard_lead_time_days) AS avg_lead_time_days
      FROM analytics.v_supply_supplier sp
),
metric AS (
    SELECT b.period_start,
           b.period_end,
           p.completed,
           p.on_time,
           p.avg_delay_days,
           p.planned_qty,
           p.produced_qty,
           p.rejected_qty,
           q.inspections,
           q.passed,
           q.avg_abs_deviation_pct,
           y.yield_records,
           y.avg_yield_rate,
           y.scrap_rate,
           s.orders,
           s.quantity AS sales_qty,
           s.revenue,
           c.cogs,
           c.un_costed_lines,
           i.atp_qty,
           i.on_hand_qty,
           i.inventory_value,
           i.sku_facilities,
           sp.total AS supplier_total,
           sp.active AS supplier_active,
           sp.avg_lead_time_days,
           CASE WHEN s.quantity > 0 THEN i.atp_qty / (s.quantity / 365.0) END AS coverage_days,
           CASE WHEN p.produced_qty + p.rejected_qty > 0
                THEN p.rejected_qty / (p.produced_qty + p.rejected_qty) END AS rejection_rate
      FROM bounds b
      CROSS JOIN prod p
      CROSS JOIN qual q
      CROSS JOIN yld y
      CROSS JOIN sales s
      CROSS JOIN cogs c
      CROSS JOIN inv i
      CROSS JOIN sup sp
),
scored AS (
    SELECT m.*,
           CASE WHEN m.completed > 0 THEN
                    round(100 * (0.7 * m.on_time::numeric / m.completed
                                + 0.3 * GREATEST(0, 1 - COALESCE(m.avg_delay_days, 0) / 14.0)), 2)
                WHEN m.planned_qty > 0 AND m.produced_qty > 0 THEN
                    round(100 * LEAST(1, m.produced_qty / m.planned_qty), 2)
           END AS delivery_score,
           CASE WHEN m.inspections > 0 AND m.yield_records > 0 THEN
                    round(100 * (0.6 * m.passed::numeric / m.inspections
                                + 0.4 * COALESCE(m.avg_yield_rate, 0)), 2)
                WHEN m.inspections > 0 THEN round(100 * m.passed::numeric / m.inspections, 2)
                WHEN m.yield_records > 0 THEN round(100 * COALESCE(m.avg_yield_rate, 0), 2)
           END AS quality_score,
           CASE WHEN m.scrap_rate IS NOT NULL OR m.rejection_rate IS NOT NULL THEN
                    round(100 * (1 - LEAST(COALESCE(
                        (COALESCE(m.scrap_rate, 0) + COALESCE(m.rejection_rate, 0))
                        / NULLIF((CASE WHEN m.scrap_rate IS NOT NULL THEN 1 ELSE 0 END
                                  + CASE WHEN m.rejection_rate IS NOT NULL THEN 1 ELSE 0 END), 0),
                        0) / 0.10, 1)), 2)
           END AS cost_score,
           CASE WHEN m.coverage_days IS NOT NULL THEN
                    round(CASE WHEN m.coverage_days < 7 THEN m.coverage_days / 7.0 * 60
                               WHEN m.coverage_days <= 60 THEN 100
                               WHEN m.coverage_days <= 180 THEN 100 - (m.coverage_days - 60) / 120.0 * 40
                               -- Floor at 10: heavy overstock is a turnover problem,
                               -- not a total loss of supply capability.
                               ELSE GREATEST(10, 40 - (m.coverage_days - 180) / 180.0 * 40)
                          END, 2)
                WHEN m.supplier_total > 0 THEN
                    round(100 * m.supplier_active::numeric / m.supplier_total, 2)
           END AS supply_score,
           CASE WHEN m.revenue > 0 THEN
                    round(100 * LEAST(1, GREATEST(0, (m.revenue - m.cogs) / m.revenue) / 0.30), 2)
           END AS profit_score
      FROM metric m
),
dimension AS (
    SELECT period_start, period_end, 'delivery' AS dimension, delivery_score AS score, 0.25::numeric AS weight,
           jsonb_build_object(
               'completed_efforts', completed,
               'on_time_efforts', on_time,
               'avg_delay_days', round(COALESCE(avg_delay_days, 0), 2),
               'planned_qty', planned_qty,
               'produced_qty', produced_qty) AS evidence
      FROM scored
    UNION ALL
    SELECT period_start, period_end, 'quality', quality_score, 0.25,
           jsonb_build_object(
               'inspections', inspections,
               'passed', passed,
               'pass_rate', CASE WHEN inspections > 0 THEN round(passed::numeric / inspections, 4) END,
               'avg_abs_deviation_pct', round(COALESCE(avg_abs_deviation_pct, 0), 4),
               'yield_records', yield_records,
               'avg_yield_rate', round(COALESCE(avg_yield_rate, 0), 4))
      FROM scored
    UNION ALL
    SELECT period_start, period_end, 'cost', cost_score, 0.15,
           jsonb_build_object(
               'scrap_rate', round(COALESCE(scrap_rate, 0), 4),
               'rejection_rate', round(COALESCE(rejection_rate, 0), 4),
               'rejected_qty', rejected_qty)
      FROM scored
    UNION ALL
    SELECT period_start, period_end, 'supply', supply_score, 0.20,
           jsonb_build_object(
               'atp_qty', atp_qty,
               'on_hand_qty', on_hand_qty,
               'inventory_value', inventory_value,
               'sku_facilities', sku_facilities,
               'sales_qty_12m', sales_qty,
               'coverage_days', round(COALESCE(coverage_days, 0), 2),
               'supplier_total', supplier_total,
               'supplier_active', supplier_active,
               'avg_lead_time_days', avg_lead_time_days)
      FROM scored
    UNION ALL
    SELECT period_start, period_end, 'profit', profit_score, 0.15,
           jsonb_build_object(
               'revenue', round(revenue, 2),
               'cogs', round(cogs, 2),
               'gross_margin',
                   CASE WHEN revenue > 0 THEN round((revenue - cogs) / revenue, 4) END,
               'un_costed_lines', un_costed_lines,
               'orders', orders)
      FROM scored
),
overall AS (
    SELECT period_start, period_end,
           round(sum(score * weight) / NULLIF(sum(weight) FILTER (WHERE score IS NOT NULL), 0), 2)
               AS score,
           round(sum(weight) FILTER (WHERE score IS NOT NULL), 2) AS completeness,
           jsonb_build_object(
               'available_dimensions',
                   jsonb_agg(dimension ORDER BY dimension) FILTER (WHERE score IS NOT NULL),
               'missing_dimensions',
                   jsonb_agg(dimension ORDER BY dimension) FILTER (WHERE score IS NULL))
               AS evidence
      FROM dimension
     GROUP BY 1, 2
)
SELECT period_start,
       period_end,
       'TRAILING_12M' AS period_type,
       dimension,
       score,
       weight,
       CASE WHEN score IS NULL THEN NULL
            WHEN score >= 85 THEN 'A'
            WHEN score >= 70 THEN 'B'
            WHEN score >= 55 THEN 'C'
            WHEN score >= 40 THEN 'D'
            ELSE 'E'
       END AS grade,
       CASE WHEN dimension = 'overall' THEN completeness
            ELSE (CASE WHEN score IS NULL THEN 0 ELSE weight END) END
           AS data_completeness,
       evidence
  FROM (
        SELECT period_start, period_end, dimension, score, weight, evidence,
               NULL::numeric AS completeness
          FROM dimension
        UNION ALL
        SELECT period_start, period_end, 'overall', score, 1.0::numeric, evidence,
               completeness
          FROM overall
       ) rows
 ORDER BY CASE dimension WHEN 'overall' THEN 0 ELSE 1 END, dimension;

CREATE UNIQUE INDEX mv_health_score_pk
    ON analytics.mv_health_score (period_type, period_start, dimension);

-- ---------------------------------------------------------------- role grants
GRANT SELECT ON analytics.mv_prod_daily TO carpai_ro;
GRANT SELECT ON analytics.mv_quality_daily TO carpai_ro;
GRANT SELECT ON analytics.mv_supply_snapshot TO carpai_ro;
GRANT SELECT ON analytics.mv_sales_daily TO carpai_ro;
GRANT SELECT ON analytics.mv_health_score TO carpai_ro;
