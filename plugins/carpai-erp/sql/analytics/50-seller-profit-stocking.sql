-- P1a/P1b seller profit waterfall & overseas stocking read-only analytics views.
--
-- Apply as ofbiz/owner after OFBiz has created the Carpai* tables:
--   psql "postgresql://ofbiz:ofbiz@127.0.0.1:5432/ofbiz" -f 50-seller-profit-stocking.sql
--
-- Only these views are granted to carpai_ro (and carpai-desk read-only consumers);
-- base tables in public stay unreadable.

CREATE OR REPLACE VIEW analytics.v_seller_cost_rate AS
SELECT r.rate_id,
       r.rate_key,
       r.rate_type_id,
       r.scope_type,
       r.product_id,
       r.category_code,
       r.market_code,
       r.channel_code,
       r.hs_code,
       r.calc_method,
       r.unit_amount,
       r.percent_rate,
       r.percent_base,
       r.currency_uom_id,
       r.effective_from,
       r.effective_to,
       r.status_id,
       r.source_type,
       r.source_ref,
       r.created_by_user_login,
       r.created_date,
       r.last_updated,
       r.note
  FROM public.carpai_cost_rate r;

CREATE OR REPLACE VIEW analytics.v_seller_landed_cost AS
SELECT lc.landed_cost_id,
       lc.order_id,
       oh.order_date,
       lc.order_item_seq_id,
       lc.product_id,
       lc.store_id,
       lc.channel_code,
       lc.market_code,
       lc.quantity,
       lc.currency_uom_id,
       lc.item_amount,
       lc.discount_amount,
       lc.net_revenue,
       lc.total_cost,
       lc.gross_profit,
       lc.gross_margin_rate,
       lc.status_id,
       lc.missing_components,
       lc.calc_version,
       lc.computed_at,
       lc.revision,
       lc.idempotency_key,
       lc.created_by_user_login,
       lc.created_date,
       lc.last_updated
  FROM public.carpai_landed_cost lc
  LEFT JOIN public.order_header oh ON oh.order_id = lc.order_id;

CREATE OR REPLACE VIEW analytics.v_seller_landed_cost_item AS
SELECT i.cost_item_id,
       i.landed_cost_id,
       i.order_id,
       i.order_item_seq_id,
       i.component_type_id,
       i.rate_id,
       i.rate_key,
       i.calc_method,
       i.percent_base,
       i.unit_amount,
       i.percent_rate,
       i.basis_amount,
       i.amount,
       i.currency_uom_id,
       i.fx_rate,
       i.status_id,
       i.missing_reason,
       i.source_type,
       i.source_ref
  FROM public.carpai_landed_cost_item i;

CREATE OR REPLACE VIEW analytics.v_seller_stocking_advice_latest AS
SELECT DISTINCT ON (a.warehouse_id, a.product_id)
       a.advice_id,
       a.advice_key,
       a.batch_id,
       a.rule_version_id,
       a.warehouse_id,
       w.warehouse_code,
       w.warehouse_name,
       w.platform_code,
       a.product_id,
       a.category_code,
       a.market_code,
       a.advice_type,
       a.qty_min,
       a.qty_max,
       a.reorder_point,
       a.score,
       a.reasons,
       a.assumptions,
       a.gaps,
       a.signals_snapshot,
       a.data_as_of,
       a.as_of_date,
       a.created_by_user_login,
       a.created_date,
       c.confirmation_id,
       c.decision AS confirmation_decision,
       c.confirmed_qty_min,
       c.confirmed_qty_max,
       c.confirmed_by,
       c.confirmed_at,
       c.note AS confirmation_note
  FROM public.carpai_stocking_advice a
  LEFT JOIN public.carpai_overseas_warehouse w ON w.warehouse_id = a.warehouse_id
  LEFT JOIN public.carpai_stocking_confirmation c ON c.advice_id = a.advice_id
 ORDER BY a.warehouse_id, a.product_id, a.created_date DESC, a.advice_id DESC;

CREATE OR REPLACE VIEW analytics.v_seller_stocking_confirmation AS
SELECT c.confirmation_id,
       c.advice_id,
       a.warehouse_id,
       a.product_id,
       a.advice_type,
       a.as_of_date,
       a.qty_min AS advice_qty_min,
       a.qty_max AS advice_qty_max,
       c.decision,
       c.confirmed_qty_min,
       c.confirmed_qty_max,
       c.confirmed_by,
       c.confirmed_at,
       c.idempotency_key,
       c.note
  FROM public.carpai_stocking_confirmation c
  JOIN public.carpai_stocking_advice a ON a.advice_id = c.advice_id;

GRANT SELECT ON analytics.v_seller_cost_rate TO carpai_ro;
GRANT SELECT ON analytics.v_seller_landed_cost TO carpai_ro;
GRANT SELECT ON analytics.v_seller_landed_cost_item TO carpai_ro;
GRANT SELECT ON analytics.v_seller_stocking_advice_latest TO carpai_ro;
GRANT SELECT ON analytics.v_seller_stocking_confirmation TO carpai_ro;
