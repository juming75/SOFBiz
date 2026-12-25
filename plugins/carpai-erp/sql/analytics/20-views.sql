-- P0 analytics views for the CarpAI enterprise-health workbench.
--
-- Apply after OFBiz has created and loaded the public schema:
--   psql "postgresql://ofbiz:ofbiz@127.0.0.1:5432/ofbiz" -f 20-views.sql
--
-- Only these views are granted to the carpai_ro role, so the AI layer never
-- reads OFBiz base tables directly.

CREATE SCHEMA IF NOT EXISTS analytics AUTHORIZATION ofbiz;

-- ---------------------------------------------------------------- production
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
   AND wes.thru_date IS NULL;

-- ------------------------------------------------------------------- quality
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
  LEFT JOIN public.inventory_item ii ON ii.inventory_item_id = wi.inventory_item_id;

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
  LEFT JOIN public.work_effort we ON we.work_effort_id = py.work_effort_id;

CREATE OR REPLACE VIEW analytics.v_quality_calibration AS
SELECT c.calibration_id,
       c.serial_number,
       c.inventory_item_id,
       ii.product_id,
       c.calibration_date,
       c.standard_id,
       c.calibration_result,
       c.operator_party_id,
       CASE WHEN c.calibration_date IS NULL
                  OR c.calibration_date < now() - interval '365 days'
            THEN true ELSE false
       END AS calibration_overdue
  FROM public.carpai_calibration_record c
  LEFT JOIN public.inventory_item ii ON ii.inventory_item_id = c.inventory_item_id;

-- -------------------------------------------------------------------- supply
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
  LEFT JOIN public.facility f ON f.facility_id = ii.facility_id;

CREATE OR REPLACE VIEW analytics.v_supply_purchase AS
SELECT oh.order_id,
       oh.external_id,
       oh.status_id,
       oh.order_date,
       oh.currency_uom,
       oh.grand_total,
       oi.order_item_seq_id,
       oi.product_id,
       oi.quantity,
       oi.unit_price,
       oi.status_id AS item_status_id,
       oi.estimated_delivery_date
  FROM public.order_header oh
  JOIN public.order_item oi ON oi.order_id = oh.order_id
 WHERE oh.order_type_id = 'PURCHASE_ORDER';

CREATE OR REPLACE VIEW analytics.v_supply_supplier AS
SELECT sp.product_id,
       sp.party_id,
       sp.standard_lead_time_days,
       sp.minimum_order_quantity,
       sp.last_price,
       sp.currency_uom_id,
       sp.available_from_date,
       sp.available_thru_date
  FROM public.supplier_product sp;

-- --------------------------------------------------------------------- sales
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
 WHERE oh.order_type_id = 'SALES_ORDER';

CREATE OR REPLACE VIEW analytics.v_sales_receivable AS
SELECT i.invoice_id,
       i.party_id,
       i.status_id,
       i.invoice_date,
       i.due_date,
       i.paid_date,
       i.currency_uom_id,
       i.reference_number,
       CASE WHEN i.paid_date IS NULL
                 AND i.due_date IS NOT NULL
                 AND i.due_date < now()
            THEN EXTRACT(DAY FROM (now() - i.due_date))::int
       END AS overdue_days
  FROM public.invoice i
 WHERE i.invoice_type_id = 'SALES_INVOICE';
