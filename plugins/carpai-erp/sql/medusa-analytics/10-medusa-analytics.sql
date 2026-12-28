-- =============================================================================
-- Medusa 侧只读分析层（在 medusa_cn 库执行）
-- 目标：为 CarpAI MCP `medusa_query` / `platform_metrics` 提供脱敏后的销售、
--       退货、退款、门店拆单、订单同步视图；原始表不对分析账号开放。
-- 用法（以库 owner 或超级用户执行）：
--   psql "$MEDUSA_DATABASE_URL" -f plugins/carpai-erp/sql/medusa-analytics/10-medusa-analytics.sql
-- 本地只读账号默认密码 carpai_medusa_ro，生产必须轮换并通过环境变量注入 DSN。
-- =============================================================================

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'carpai_medusa_ro') THEN
        CREATE ROLE carpai_medusa_ro LOGIN PASSWORD 'carpai_medusa_ro'
            NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
    END IF;
    EXECUTE format('GRANT CONNECT ON DATABASE %I TO carpai_medusa_ro', current_database());
END
$$;

CREATE SCHEMA IF NOT EXISTS analytics;
REVOKE ALL ON SCHEMA analytics FROM PUBLIC;
GRANT USAGE ON SCHEMA analytics TO carpai_medusa_ro;

-- ------------------------------------------------------------------ 订单主表
CREATE OR REPLACE VIEW analytics.v_medusa_order AS
WITH latest_summary AS (
    SELECT DISTINCT ON (order_id) order_id, totals
      FROM public.order_summary
     WHERE deleted_at IS NULL
     ORDER BY order_id, created_at DESC
),
line_stats AS (
    SELECT oi.order_id,
           COUNT(*)::int AS line_count,
           COALESCE(SUM(oi.quantity), 0)::numeric AS item_quantity,
           COALESCE(SUM(oi.quantity * COALESCE(oi.unit_price, li.unit_price, 0)), 0)::numeric AS items_total
      FROM public.order_item oi
      JOIN public.order_line_item li
        ON li.id = oi.item_id
       AND li.deleted_at IS NULL
     WHERE oi.deleted_at IS NULL
     GROUP BY oi.order_id
)
SELECT o.id AS order_id,
       o.display_id,
       o.customer_id,
       CASE
           WHEN o.email IS NULL OR o.email = '' THEN NULL
           WHEN o.email LIKE '%@%' THEN regexp_replace(o.email, '^(.).*(.@.*)$', '\1***\2')
           ELSE '***'
       END AS email_masked,
       o.currency_code,
       o.status::text AS status,
       o.sales_channel_id,
       o.created_at,
       o.updated_at,
       o.canceled_at,
       COALESCE((ls.totals ->> 'total')::numeric, st.items_total, 0) AS total_amount,
       COALESCE((ls.totals ->> 'subtotal')::numeric, st.items_total, 0) AS subtotal_amount,
       COALESCE((ls.totals ->> 'tax_total')::numeric, 0) AS tax_amount,
       COALESCE((ls.totals ->> 'shipping_total')::numeric, 0) AS shipping_amount,
       COALESCE((ls.totals ->> 'discount_total')::numeric, 0) AS discount_amount,
       COALESCE((ls.totals ->> 'item_total')::numeric, st.items_total, 0) AS item_amount,
       COALESCE(st.line_count, 0) AS line_count,
       COALESCE(st.item_quantity, 0) AS item_quantity,
       o.region_id,
       sc.name AS sales_channel_name
  FROM public."order" o
  LEFT JOIN latest_summary ls ON ls.order_id = o.id
  LEFT JOIN line_stats st ON st.order_id = o.id
  LEFT JOIN public.sales_channel sc
    ON sc.id = o.sales_channel_id
   AND sc.deleted_at IS NULL
 WHERE o.deleted_at IS NULL
   AND COALESCE(o.is_draft_order, false) = false;

-- ---------------------------------------------------------------- 订单商品行
CREATE OR REPLACE VIEW analytics.v_medusa_order_item AS
SELECT o.id AS order_id,
       o.display_id,
       o.created_at AS order_created_at,
       o.status::text AS status,
       o.currency_code,
       o.sales_channel_id,
       li.product_id,
       li.variant_id,
       li.variant_sku AS sku,
       li.product_title,
       li.title AS item_title,
       oi.quantity,
       COALESCE(oi.unit_price, li.unit_price, 0) AS unit_price,
       (oi.quantity * COALESCE(oi.unit_price, li.unit_price, 0)) AS line_amount,
       oi.fulfilled_quantity,
       oi.delivered_quantity,
       oi.shipped_quantity,
       oi.return_requested_quantity,
       oi.return_received_quantity,
       li.product_handle,
       li.variant_title
  FROM public.order_item oi
  JOIN public.order_line_item li
    ON li.id = oi.item_id
   AND li.deleted_at IS NULL
  JOIN public."order" o
    ON o.id = oi.order_id
   AND o.deleted_at IS NULL
 WHERE oi.deleted_at IS NULL
   AND COALESCE(o.is_draft_order, false) = false;

-- ------------------------------------------------------------------ 客户脱敏
CREATE OR REPLACE VIEW analytics.v_medusa_customer AS
SELECT c.id AS customer_id,
       CASE
           WHEN c.email IS NULL OR c.email = '' THEN NULL
           WHEN c.email LIKE '%@%' THEN regexp_replace(c.email, '^(.).*(.@.*)$', '\1***\2')
           ELSE '***'
       END AS email_masked,
       CASE
           WHEN c.phone IS NULL OR c.phone = '' THEN NULL
           WHEN length(c.phone) >= 7 THEN regexp_replace(c.phone, '^(.{3}).*(.{4})$', '\1****\2')
           ELSE '***'
       END AS phone_masked,
       CASE
           WHEN COALESCE(NULLIF(c.first_name, ''), NULLIF(c.last_name, '')) IS NULL THEN NULL
           ELSE left(COALESCE(NULLIF(c.first_name, ''), c.last_name), 1) || '***'
       END AS name_masked,
       c.company_name,
       c.has_account,
       c.created_at
  FROM public.customer c
 WHERE c.deleted_at IS NULL;

-- ------------------------------------------------------------------ 商品目录
CREATE OR REPLACE VIEW analytics.v_medusa_product AS
SELECT p.id AS product_id,
       p.title,
       p.handle,
       p.status::text AS status,
       p.created_at,
       COUNT(pv.id)::int AS variant_count
  FROM public.product p
  LEFT JOIN public.product_variant pv
    ON pv.product_id = p.id
   AND pv.deleted_at IS NULL
 WHERE p.deleted_at IS NULL
 GROUP BY p.id, p.title, p.handle, p.status, p.created_at;

-- ------------------------------------------------------------------ 退货/退款
CREATE OR REPLACE VIEW analytics.v_medusa_return AS
SELECT r.id AS return_id,
       r.order_id,
       r.display_id,
       r.status::text AS status,
       COALESCE(r.refund_amount, 0) AS refund_amount,
       r.requested_at,
       r.received_at,
       r.canceled_at,
       r.created_at,
       COALESCE(SUM(ri.quantity), 0) AS return_quantity
  FROM public."return" r
  LEFT JOIN public.return_item ri
    ON ri.return_id = r.id
   AND ri.deleted_at IS NULL
 WHERE r.deleted_at IS NULL
 GROUP BY r.id, r.order_id, r.display_id, r.status, r.refund_amount,
          r.requested_at, r.received_at, r.canceled_at, r.created_at;

CREATE OR REPLACE VIEW analytics.v_medusa_refund AS
SELECT rf.id AS refund_id,
       rf.amount,
       rf.status,
       rf.created_at,
       rf.refund_reason_id,
       rr.label AS reason_label
  FROM public.refund rf
  LEFT JOIN public.refund_reason rr
    ON rr.id = rf.refund_reason_id
   AND rr.deleted_at IS NULL
 WHERE rf.deleted_at IS NULL;

-- ------------------------------------------------------- M3 拆单 / M4 订单同步
CREATE OR REPLACE VIEW analytics.v_medusa_order_split AS
SELECT s.id AS split_id,
       s.order_id,
       s.store_code,
       s.currency_code,
       s.gross_amount,
       s.commission_amount,
       s.refund_amount,
       s.payable_amount,
       s.status,
       s.sync_status,
       s.synced_at,
       s.created_at,
       s.channel_order_id,
       s.split_key,
       s.items_amount,
       s.shipping_amount,
       s.tax_amount,
       s.discount_amount,
       s.attempts,
       s.sync_error
  FROM public.order_store_split s
 WHERE s.deleted_at IS NULL;

CREATE OR REPLACE VIEW analytics.v_medusa_order_sync AS
SELECT s.order_id,
       s.channel_order_id,
       s.ofbiz_order_id,
       s.status,
       s.attempts,
       s.synced_at,
       s.next_retry_at,
       s.created_at,
       s.updated_at,
       (s.last_error IS NOT NULL AND s.last_error <> '') AS has_error
  FROM public.erp_order_sync s
 WHERE s.deleted_at IS NULL;

-- ------------------------------------------------------------------ 购物车漏斗
CREATE OR REPLACE VIEW analytics.v_medusa_cart AS
WITH cart_stats AS (
    SELECT cli.cart_id,
           COUNT(*)::int AS line_count,
           COALESCE(SUM(cli.quantity), 0)::numeric AS item_quantity,
           COALESCE(SUM(cli.quantity * COALESCE(cli.unit_price, 0)), 0)::numeric AS cart_amount
      FROM public.cart_line_item cli
     WHERE cli.deleted_at IS NULL
     GROUP BY cli.cart_id
)
SELECT c.id AS cart_id,
       c.customer_id,
       CASE
           WHEN c.email IS NULL OR c.email = '' THEN NULL
           WHEN c.email LIKE '%@%' THEN regexp_replace(c.email, '^(.).*(.@.*)$', '\1***\2')
           ELSE '***'
       END AS email_masked,
       c.currency_code,
       c.sales_channel_id,
       c.region_id,
       c.created_at,
       c.updated_at,
       c.completed_at,
       (c.completed_at IS NOT NULL) AS is_completed,
       COALESCE(cs.line_count, 0) AS line_count,
       COALESCE(cs.item_quantity, 0) AS item_quantity,
       COALESCE(cs.cart_amount, 0) AS cart_amount
  FROM public.cart c
  LEFT JOIN cart_stats cs ON cs.cart_id = c.id
 WHERE c.deleted_at IS NULL;

CREATE OR REPLACE VIEW analytics.v_medusa_cart_item AS
SELECT cli.cart_id,
       cli.product_id,
       cli.variant_id,
       cli.variant_sku AS sku,
       cli.product_title,
       cli.title AS item_title,
       cli.quantity,
       COALESCE(cli.unit_price, 0) AS unit_price,
       (cli.quantity * COALESCE(cli.unit_price, 0)) AS line_amount,
       cli.created_at
  FROM public.cart_line_item cli
 WHERE cli.deleted_at IS NULL;

-- ------------------------------------------------------- 履约 / 支付 / 库存 / 售后
CREATE OR REPLACE VIEW analytics.v_medusa_fulfillment AS
WITH item_stats AS (
    SELECT fi.fulfillment_id,
           COUNT(*)::int AS line_count,
           COALESCE(SUM(fi.quantity), 0)::numeric AS item_quantity
      FROM public.fulfillment_item fi
     WHERE fi.deleted_at IS NULL
     GROUP BY fi.fulfillment_id
)
SELECT f.id AS fulfillment_id,
       ofl.order_id,
       f.provider_id,
       f.location_id,
       CASE
           WHEN f.canceled_at IS NOT NULL THEN 'canceled'
           WHEN f.delivered_at IS NOT NULL THEN 'delivered'
           WHEN f.shipped_at IS NOT NULL THEN 'shipped'
           WHEN f.packed_at IS NOT NULL THEN 'packed'
           ELSE 'pending'
       END AS fulfillment_status,
       f.created_at,
       f.packed_at,
       f.shipped_at,
       f.delivered_at,
       f.canceled_at,
       COALESCE(ist.line_count, 0) AS line_count,
       COALESCE(ist.item_quantity, 0) AS item_quantity
  FROM public.fulfillment f
  LEFT JOIN public.order_fulfillment ofl
    ON ofl.fulfillment_id = f.id
   AND ofl.deleted_at IS NULL
  LEFT JOIN item_stats ist ON ist.fulfillment_id = f.id
 WHERE f.deleted_at IS NULL;

CREATE OR REPLACE VIEW analytics.v_medusa_payment AS
SELECT p.id AS payment_id,
       p.payment_collection_id,
       p.provider_id,
       p.amount,
       p.currency_code,
       CASE
           WHEN p.canceled_at IS NOT NULL THEN 'canceled'
           WHEN p.captured_at IS NOT NULL THEN 'captured'
           ELSE 'pending'
       END AS payment_status,
       p.created_at,
       p.captured_at,
       p.canceled_at
  FROM public.payment p
 WHERE p.deleted_at IS NULL;

CREATE OR REPLACE VIEW analytics.v_medusa_inventory AS
SELECT il.id AS inventory_level_id,
       il.location_id,
       sl.name AS location_name,
       il.inventory_item_id,
       ii.sku,
       ii.title AS inventory_item_title,
       il.stocked_quantity,
       il.reserved_quantity,
       il.incoming_quantity,
       (COALESCE(il.stocked_quantity, 0) - COALESCE(il.reserved_quantity, 0)) AS available_quantity,
       il.updated_at
  FROM public.inventory_level il
  LEFT JOIN public.inventory_item ii
    ON ii.id = il.inventory_item_id
   AND ii.deleted_at IS NULL
  LEFT JOIN public.stock_location sl
    ON sl.id = il.location_id
   AND sl.deleted_at IS NULL
 WHERE il.deleted_at IS NULL;

CREATE OR REPLACE VIEW analytics.v_medusa_after_sale AS
SELECT c.id AS case_id,
       c.order_id,
       c.channel_order_id,
       c.type,
       c.status,
       c.reason_code,
       c.currency_code,
       CASE
           WHEN c.requested_amount ~ '^[0-9]+(\.[0-9]+)?$' THEN c.requested_amount::numeric
           ELSE NULL
       END AS requested_amount,
       c.sync_status,
       c.attempts,
       (c.last_error IS NOT NULL AND c.last_error <> '') AS has_error,
       c.created_at,
       c.updated_at,
       c.synced_at
  FROM public.erp_after_sales_case c
 WHERE c.deleted_at IS NULL;

CREATE OR REPLACE VIEW analytics.v_medusa_settlement AS
SELECT s.id AS statement_id,
       s.store_code,
       s.period_start,
       s.period_end,
       s.currency_code,
       s.gross_amount,
       s.commission_amount,
       s.refund_amount,
       s.payable_amount,
       s.status,
       s.order_count,
       s.line_count,
       s.confirmed_at,
       s.created_at
  FROM public.settlement_statement s
 WHERE s.deleted_at IS NULL;

CREATE OR REPLACE VIEW analytics.v_medusa_promotion AS
SELECT p.id AS promotion_id,
       p.code,
       p.type,
       p.status,
       p.is_automatic,
       p."limit" AS usage_limit,
       p.used,
       CASE
           WHEN p."limit" IS NOT NULL AND p."limit" > 0
           THEN round(p.used::numeric / p."limit"::numeric, 4)
           ELSE NULL
       END AS usage_rate,
       p.created_at
  FROM public.promotion p
 WHERE p.deleted_at IS NULL;

REVOKE ALL ON ALL TABLES IN SCHEMA analytics FROM PUBLIC;
GRANT SELECT ON ALL TABLES IN SCHEMA analytics TO carpai_medusa_ro;
ALTER DEFAULT PRIVILEGES IN SCHEMA analytics GRANT SELECT ON TABLES TO carpai_medusa_ro;
