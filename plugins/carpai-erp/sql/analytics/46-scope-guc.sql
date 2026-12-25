-- T7 second line of defence: database-side row scoping for detail views.
--
-- The MCP gateway sets two transaction-local GUCs before querying:
--   set_config('carpai.facilities', 'FAC-A,FAC-B', true)
--   set_config('carpai.stores',     '9000',        true)
-- These views filter on them, so even a caller that bypasses the gateway's
-- predicate injection (or a future consumer that forgets it) cannot read
-- facilities/stores outside the resolved identity.
--
-- Unset or empty GUC = no restriction (metrics, health refresh, OFBiz tools),
-- which keeps existing consumers working. Apply as a superuser after
-- 30-marts.sql:
--   psql "postgresql://postgres:postgres@127.0.0.1:5432/ofbiz" -f 46-scope-guc.sql

CREATE OR REPLACE VIEW analytics.v_prod_work_effort AS
SELECT we.work_effort_id,
       we.work_effort_name,
       we.work_effort_type_id,
       we.current_status_id,
       wes.product_id,
       we.facility_id,
       we.estimated_start_date,
       we.estimated_completion_date,
       we.actual_start_date,
       we.actual_completion_date,
       COALESCE(we.quantity_to_produce, 0)::numeric AS quantity_to_produce,
       COALESCE(we.quantity_produced, 0)::numeric AS quantity_produced,
       COALESCE(we.quantity_rejected, 0)::numeric AS quantity_rejected,
       CASE WHEN COALESCE(we.quantity_to_produce, 0) > 0
            THEN ROUND(we.quantity_produced / we.quantity_to_produce, 4)
       END AS completion_rate,
       CASE WHEN we.actual_completion_date IS NOT NULL
                 AND we.estimated_completion_date IS NOT NULL
            THEN EXTRACT(DAY FROM (we.actual_completion_date - we.estimated_completion_date))::int
       END AS delay_days
  FROM public.work_effort we
  LEFT JOIN public.work_effort_good_standard wes
    ON wes.work_effort_id = we.work_effort_id
   AND wes.work_effort_good_std_type_id = 'ROU_PROD_TEMPLATE'
   AND wes.thru_date IS NULL
 WHERE current_setting('carpai.facilities', true) IS NULL
    OR current_setting('carpai.facilities', true) = ''
    OR we.facility_id = ANY (string_to_array(current_setting('carpai.facilities', true), ','));

CREATE OR REPLACE VIEW analytics.v_quality_weight_inspection AS
SELECT wi.inspection_id,
       wi.inventory_item_id,
       wi.lot_id,
       ii.product_id,
       ii.facility_id,
       wi.theoretical_weight,
       wi.actual_weight,
       wi.tolerance_pct,
       wi.weight_uom_id,
       wi.inspection_result,
       wi.inspected_date,
       CASE WHEN COALESCE(wi.theoretical_weight, 0) > 0
            THEN ROUND((wi.actual_weight - wi.theoretical_weight) / wi.theoretical_weight * 100, 4)
       END AS deviation_pct
  FROM public.carpai_weight_inspection wi
  LEFT JOIN public.inventory_item ii ON ii.inventory_item_id = wi.inventory_item_id
 WHERE current_setting('carpai.facilities', true) IS NULL
    OR current_setting('carpai.facilities', true) = ''
    OR ii.facility_id = ANY (string_to_array(current_setting('carpai.facilities', true), ','));

CREATE OR REPLACE VIEW analytics.v_quality_yield AS
SELECT py.yield_id,
       py.work_effort_id,
       we.work_effort_name,
       py.input_weight,
       py.output_weight,
       py.scrap_weight,
       py.weight_uom_id,
       COALESCE(py.yield_rate,
                CASE WHEN COALESCE(py.input_weight, 0) > 0
                     THEN ROUND(py.output_weight / py.input_weight, 4)
                END) AS yield_rate,
       py.processed_date
  FROM public.carpai_processing_yield py
  LEFT JOIN public.work_effort we ON we.work_effort_id = py.work_effort_id
 WHERE current_setting('carpai.facilities', true) IS NULL
    OR current_setting('carpai.facilities', true) = ''
    OR we.facility_id = ANY (string_to_array(current_setting('carpai.facilities', true), ','));

CREATE OR REPLACE VIEW analytics.v_supply_inventory AS
SELECT ii.inventory_item_id,
       ii.product_id,
       p.product_name,
       ii.facility_id,
       f.facility_name,
       ii.lot_id,
       ii.quantity_on_hand_total,
       ii.available_to_promise_total,
       (COALESCE(ii.quantity_on_hand_total, 0) - COALESCE(ii.available_to_promise_total, 0)) AS reserved_qty,
       ii.unit_cost,
       ii.currency_uom_id,
       ii.datetime_received
  FROM public.inventory_item ii
  LEFT JOIN public.product p ON p.product_id = ii.product_id
  LEFT JOIN public.facility f ON f.facility_id = ii.facility_id
 WHERE current_setting('carpai.facilities', true) IS NULL
    OR current_setting('carpai.facilities', true) = ''
    OR ii.facility_id = ANY (string_to_array(current_setting('carpai.facilities', true), ','));

CREATE OR REPLACE VIEW analytics.v_sales_order AS
SELECT oh.order_id,
       oh.external_id,
       oh.order_name,
       oh.status_id,
       oh.order_date,
       oh.currency_uom,
       oh.grand_total,
       oh.product_store_id,
       oi.order_item_seq_id,
       oi.product_id,
       oi.quantity,
       oi.unit_price,
       (COALESCE(oi.quantity, 0) * COALESCE(oi.unit_price, 0)) AS line_amount,
       oi.status_id AS item_status_id,
       oi.estimated_delivery_date
  FROM public.order_header oh
  LEFT JOIN public.order_item oi ON oi.order_id = oh.order_id
 WHERE oh.order_type_id = 'SALES_ORDER'
   AND (current_setting('carpai.stores', true) IS NULL
        OR current_setting('carpai.stores', true) = ''
        OR oh.product_store_id = ANY (string_to_array(current_setting('carpai.stores', true), ',')));

-- Verification (as carpai_ro):
--   SELECT count(*) FROM analytics.v_prod_work_effort;                       -- all rows
--   SELECT set_config('carpai.facilities', 'CARPAI_FAC_CTN_FG', true);
--   SELECT count(*) FROM analytics.v_prod_work_effort;                       -- scoped rows
