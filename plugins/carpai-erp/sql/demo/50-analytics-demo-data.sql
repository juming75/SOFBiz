-- 分析演示数据：把生产 / 质量 / 供应链 / 销售四个域补齐到最近 30 天窗口。
--
-- 应用（OFBiz 主用户即可，直接写演示事实表）：
--   psql "postgresql://ofbiz:ofbiz@127.0.0.1:5432/ofbiz" -f 50-analytics-demo-data.sql
--
-- 数据以 DEMO-P1- 前缀隔离，重复执行不会重复插入（ON CONFLICT DO NOTHING）。
-- 日期相对 current_date 生成，保证四域指标与 P1 健康度评分始终有数据。

BEGIN;

-- ------------------------------------------------------------------ 生产工单
INSERT INTO work_effort (work_effort_id, work_effort_type_id, work_effort_name,
        facility_id, estimated_start_date, estimated_completion_date,
        actual_start_date, actual_completion_date,
        quantity_to_produce, quantity_produced, quantity_rejected,
        percent_complete, created_stamp, last_updated_stamp)
VALUES
    ('DEMO-P1-WE-01', 'PROD_ORDER_HEADER', '演示工单 纸箱 500', 'CARPAI_FAC_CTN_FG',
        (current_date - 25)::timestamp + time '08:00', (current_date - 20)::timestamp + time '18:00',
        (current_date - 24)::timestamp + time '08:10', (current_date - 21)::timestamp + time '16:00',
        500, 500, 4, 100, now(), now()),
    ('DEMO-P1-WE-02', 'PROD_ORDER_HEADER', '演示工单 线缆 1200', 'CARPAI_FAC_CBL_FG',
        (current_date - 16)::timestamp + time '08:00', (current_date - 12)::timestamp + time '18:00',
        (current_date - 15)::timestamp + time '07:50', (current_date - 10)::timestamp + time '20:00',
        1200, 1180, 20, 100, now(), now()),
    ('DEMO-P1-WE-03', 'PROD_ORDER_HEADER', '演示工单 传感器 200', 'CARPAI_FAC_SEN_FG',
        (current_date - 9)::timestamp + time '09:00', (current_date - 6)::timestamp + time '17:00',
        (current_date - 8)::timestamp + time '09:05', (current_date - 6)::timestamp + time '15:30',
        200, 200, 0, 100, now(), now()),
    ('DEMO-P1-WE-04', 'PROD_ORDER_HEADER', '演示工单 钢材 30000kg', 'CARPAI_FAC_STL_01',
        (current_date - 6)::timestamp + time '08:00', (current_date - 3)::timestamp + time '18:00',
        (current_date - 5)::timestamp + time '08:00', (current_date - 3)::timestamp + time '17:40',
        30000, 29200, 300, 100, now(), now()),
    ('DEMO-P1-WE-05', 'PROD_ORDER_HEADER', '演示工单 纸箱 400（在制）', 'CARPAI_FAC_CTN_FG',
        (current_date - 4)::timestamp + time '08:00', (current_date + 3)::timestamp + time '18:00',
        (current_date - 3)::timestamp + time '08:00', NULL,
        400, 250, 2, 60, now(), now()),
    ('DEMO-P1-WE-06', 'PROD_ORDER_HEADER', '演示工单 线缆 800（排产）', 'CARPAI_FAC_CBL_FG',
        (current_date - 1)::timestamp + time '08:00', (current_date + 8)::timestamp + time '18:00',
        (current_date - 1)::timestamp + time '09:00', NULL,
        800, 0, 0, 5, now(), now())
ON CONFLICT (work_effort_id) DO NOTHING;

INSERT INTO work_effort_good_standard (work_effort_id, product_id, work_effort_good_std_type_id,
        from_date, status_id, estimated_quantity)
VALUES
    ('DEMO-P1-WE-01', 'CTN-001', 'ROU_PROD_TEMPLATE', (current_date - 30)::timestamp, 'WEGS_CREATED', 500),
    ('DEMO-P1-WE-02', 'CBL-001', 'ROU_PROD_TEMPLATE', (current_date - 30)::timestamp, 'WEGS_CREATED', 1200),
    ('DEMO-P1-WE-03', 'SEN-001', 'ROU_PROD_TEMPLATE', (current_date - 30)::timestamp, 'WEGS_CREATED', 200),
    ('DEMO-P1-WE-04', 'STL-001', 'ROU_PROD_TEMPLATE', (current_date - 30)::timestamp, 'WEGS_CREATED', 30000),
    ('DEMO-P1-WE-05', 'CTN-001', 'ROU_PROD_TEMPLATE', (current_date - 30)::timestamp, 'WEGS_CREATED', 400),
    ('DEMO-P1-WE-06', 'CBL-001', 'ROU_PROD_TEMPLATE', (current_date - 30)::timestamp, 'WEGS_CREATED', 800)
ON CONFLICT (work_effort_id, product_id, work_effort_good_std_type_id, from_date) DO NOTHING;

-- ------------------------------------------------------------------ 质量检验
INSERT INTO carpai_weight_inspection (inspection_id, inventory_item_id, lot_id,
        theoretical_weight, actual_weight, tolerance_pct, weight_uom_id,
        inspection_result, inspected_date, created_stamp, last_updated_stamp)
VALUES
    ('DEMO-P1-WI-01', 'INV-STL-001', 'HEAT-2026-001', 998.50, 1003.20, 0.5, 'WT_kg', 'PASS',
        (current_date - 18)::timestamp + time '10:30', now(), now()),
    ('DEMO-P1-WI-02', 'INV-STL-001', 'HEAT-2026-001', 1200.00, 1189.50, 0.5, 'WT_kg', 'FAIL',
        (current_date - 12)::timestamp + time '11:00', now(), now()),
    ('DEMO-P1-WI-03', 'INV-STL-001', 'HEAT-2026-001', 1500.00, 1504.10, 0.5, 'WT_kg', 'PASS',
        (current_date - 7)::timestamp + time '09:20', now(), now()),
    ('DEMO-P1-WI-04', 'INV-CTN-001', 'LOT-CTN-001', 60.00, 60.40, 1.0, 'WT_kg', 'PASS',
        (current_date - 5)::timestamp + time '14:00', now(), now()),
    ('DEMO-P1-WI-05', 'INV-CBL-001', 'LOT-CBL-001', 320.00, 321.10, 0.5, 'WT_kg', 'PASS',
        (current_date - 2)::timestamp + time '15:30', now(), now())
ON CONFLICT (inspection_id) DO NOTHING;

-- ------------------------------------------------------------ 加工成材率/报废
INSERT INTO carpai_processing_yield (yield_id, work_effort_id, input_weight, output_weight,
        scrap_weight, weight_uom_id, yield_rate, processed_date, created_stamp, last_updated_stamp)
VALUES
    ('DEMO-P1-PY-01', 'DEMO-P1-WE-04', 30000, 29200, 800, 'WT_kg', 0.9733,
        (current_date - 3)::timestamp + time '17:30', now(), now()),
    ('DEMO-P1-PY-02', 'DEMO-P1-WE-02', 5000, 4820, 180, 'WT_kg', 0.9640,
        (current_date - 10)::timestamp + time '20:10', now(), now()),
    ('DEMO-P1-PY-03', 'DEMO-P1-WE-01', 2400, 2320, 80, 'WT_kg', 0.9667,
        (current_date - 21)::timestamp + time '16:10', now(), now()),
    ('DEMO-P1-PY-04', 'DEMO-P1-WE-03', 300, 291, 9, 'WT_kg', 0.9700,
        (current_date - 6)::timestamp + time '15:40', now(), now())
ON CONFLICT (yield_id) DO NOTHING;

-- ---------------------------------------------------------------- 采购订单
INSERT INTO order_header (order_id, order_type_id, order_name, external_id, status_id,
        order_date, currency_uom, grand_total, created_stamp, last_updated_stamp)
VALUES
    ('DEMO-P1-PO-01', 'PURCHASE_ORDER', '演示采购 原纸', 'DEMO-P1-PO-01', 'ORDER_COMPLETED',
        (current_date - 15)::timestamp + time '09:00', 'CNY', 68000, now(), now()),
    ('DEMO-P1-PO-02', 'PURCHASE_ORDER', '演示采购 铜杆', 'DEMO-P1-PO-02', 'ORDER_CREATED',
        (current_date - 5)::timestamp + time '10:00', 'CNY', 126000, now(), now())
ON CONFLICT (order_id) DO NOTHING;

INSERT INTO order_item (order_id, order_item_seq_id, order_item_type_id, product_id,
        quantity, unit_price, status_id, created_stamp, last_updated_stamp)
VALUES
    ('DEMO-P1-PO-01', '00001', 'PRODUCT_ORDER_ITEM', 'MAT_A_COST', 8000, 8.50, 'ITEM_COMPLETED', now(), now()),
    ('DEMO-P1-PO-02', '00001', 'PRODUCT_ORDER_ITEM', 'MAT_B_COST', 7000, 18.00, 'ITEM_CREATED', now(), now())
ON CONFLICT (order_id, order_item_seq_id) DO NOTHING;

-- ------------------------------------------------------------ 销售发票/应收
INSERT INTO invoice (invoice_id, invoice_type_id, party_id, status_id, invoice_date,
        due_date, paid_date, currency_uom_id, reference_number, created_stamp, last_updated_stamp)
VALUES
    ('DEMO-P1-INV-01', 'SALES_INVOICE', 'DemoCustCompany', 'INVOICE_SENT',
        (current_date - 25)::timestamp + time '10:00', (current_date - 5)::timestamp, NULL,
        'CNY', 'DEMO-P1-SO-01', now(), now()),
    ('DEMO-P1-INV-02', 'SALES_INVOICE', 'DemoCustCompany', 'INVOICE_READY',
        (current_date - 3)::timestamp + time '10:00', (current_date + 12)::timestamp, NULL,
        'CNY', 'DEMO-P1-SO-02', now(), now())
ON CONFLICT (invoice_id) DO NOTHING;

COMMIT;
