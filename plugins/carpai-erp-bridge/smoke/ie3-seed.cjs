// IE3 冒烟造数：日历三件套（FacilityCalendar/TechDataCalendar/TechDataCalendarWeek）+
// 差异对账权威源（BatchIssue/CostSnapshot/CostComponent/StdRoute/MesReport）+ 线工序 CT + 新无日历 facility
// 用法：export PATH=".../node-v22.23.5-win-x64:$PATH" && node ie3-seed.cjs
// 幂等：确定性 ID，先删后插，可重复执行。时间戳显式 +08:00（与机器时区无关）。
const { Client } = require('pg');

(async () => {
  const c = new Client({ host: '127.0.0.1', port: 5432, user: 'postgres', database: 'ofbiz' });
  await c.connect();

  const tz = 'Asia/Shanghai';
  const dayStr = d => d.toLocaleDateString('en-CA', { timeZone: tz });
  const yd = dayStr(new Date(Date.now() - 86400000));
  const ydEnd = dayStr(new Date(Date.now()));
  const localTs = t => new Date(`${t}+08:00`);

  // 日历化窗口：周一 00:00 → 周日 00:00（5 个整工作日，周一~五 8.0h → 2400min）
  const now = new Date();
  const dow = new Date(`${dayStr(now)}T12:00:00Z`).getUTCDay(); // 1=Mon..7=Sun
  const daysFromMon = dow === 0 ? 6 : dow - 1;
  const monday = new Date(now.getTime() - daysFromMon * 86400000);
  const MON = dayStr(monday);
  const SUN = dayStr(new Date(monday.getTime() + 6 * 86400000));
  // 窗口内停机：周一 09:00-09:30（30min）
  const dtFrom = localTs(`${MON}T09:00:00`);
  const dtThru = localTs(`${MON}T09:30:00`);

  // 日历化口径专用 facility（与 IE2 断言 facility CARPAI_FAC_STL_01 完全隔离，
  // STL_01 不配日历，保证 ie2 冒烟 availability=93.75（自然分钟 1440）回归不受影响）
  // 注意：全部业务表 PK/引用列为 varchar(20)，ID 一律 ≤18 字符（IE3S- 前缀）
  const FAC_CAL = 'IE3S-FAC-CAL';
  const FAC_PLAIN = 'IE3S-FAC-PLAIN';

  // ── 自清理（保证冒烟可重复；不碰非 IE3S/SMK IE3 前缀数据） ──
  // 停机清理须限定冒烟 facility：STL_01 的 SMK-DT 残留属 IE2 冒烟，不可误删
  await c.query(`DELETE FROM CARPAI_DOWNTIME WHERE (DOWNTIME_ID LIKE 'IE3S-%' OR REMARKS LIKE 'SMK IE3%') AND FACILITY_ID IN ($1, $2)`, [FAC_CAL, FAC_PLAIN]);
  await c.query(`DELETE FROM CARPAI_COST_VARIANCE WHERE PRODUCT_ID IN ('IE3S-PROD-1','IE3S-PROD-2')`);
  await c.query(`DELETE FROM CARPAI_MES_WORK_ORDER_SYNC WHERE SYNC_ID LIKE 'IE3S-%'`);
  await c.query(`DELETE FROM CARPAI_MES_REPORT WHERE REPORT_LOG_ID LIKE 'IE3S-%'`);
  await c.query(`DELETE FROM CARPAI_MES_BATCH_ISSUE WHERE ISSUE_ID LIKE 'IE3S-%'`);
  await c.query(`DELETE FROM CARPAI_COST_SNAPSHOT WHERE SNAPSHOT_ID LIKE 'IE3S-%'`);
  await c.query(`DELETE FROM COST_COMPONENT WHERE PRODUCT_ID IN ('IE3S-PROD-1','IE3S-PROD-2') OR COST_COMPONENT_ID = 'IE3S-CC-1'`);
  await c.query(`DELETE FROM CARPAI_STD_ROUTE WHERE PRODUCT_ID IN ('IE3S-PROD-1','IE3S-PROD-2')`);
  // 每轮重造新线 → 抽样按 facility+备注前缀整体清理，保证状态聚合计数稳定（2 WORKING/1 IDLE）
  await c.query(`DELETE FROM CARPAI_WORKSTATION_SAMPLE WHERE (REMARKS LIKE 'SMK IE3%' AND FACILITY_ID = $1) OR FACILITY_ID = $2`, [FAC_CAL, FAC_PLAIN]);
  await c.query(`DELETE FROM CARPAI_ACTION_STD WHERE ACTION_CODE LIKE 'IE3S-T%'`);
  await c.query(`DELETE FROM CARPAI_LINE_OPERATION WHERE LINE_ID IN (SELECT LINE_ID FROM CARPAI_MANUFACTURING_LINE WHERE LINE_NAME LIKE 'SMK IE3%')`);
  await c.query(`DELETE FROM CARPAI_MANUFACTURING_LINE WHERE LINE_NAME LIKE 'SMK IE3%'`);
  await c.query(`DELETE FROM WORK_EFFORT WHERE WORK_EFFORT_ID IN ('IE3S-WE-A', 'IE3S-WE-B', 'IE3S-WE-C')`);
  await c.query(`DELETE FROM FACILITY_CALENDAR WHERE FACILITY_ID IN ($1, $2)`, [FAC_CAL, FAC_PLAIN]);
  await c.query(`DELETE FROM FACILITY WHERE FACILITY_ID IN ($1, $2)`, [FAC_CAL, FAC_PLAIN]);
  await c.query(`DELETE FROM PRODUCT WHERE PRODUCT_ID IN ('IE3S-PROD-1','IE3S-PROD-2')`);

  // ── 产品 ──
  await c.query(
    `INSERT INTO PRODUCT (PRODUCT_ID, PRODUCT_TYPE_ID, DESCRIPTION, CREATED_DATE)
     VALUES ('IE3S-PROD-1', 'FINISHED_GOOD', 'IE3 smoke reconcile product', now())`
  );
  await c.query(
    `INSERT INTO PRODUCT (PRODUCT_ID, PRODUCT_TYPE_ID, DESCRIPTION, CREATED_DATE)
     VALUES ('IE3S-PROD-2', 'FINISHED_GOOD', 'IE3 smoke no-source product', now())`
  );

  // ── 标准路线（LABOR_EFF：10min×1人，时薪 40） ──
  await c.query(`DELETE FROM CARPAI_STD_ROUTE WHERE STD_ROUTE_ID = 'IE3S-STD-1'`);
  await c.query(
    `INSERT INTO CARPAI_STD_ROUTE (STD_ROUTE_ID, PRODUCT_ID, VERSION, OP_SEQ_ID, OPERATION_NAME, STD_MINUTES,
                                   LABOR_COUNT, RATE_PER_HOUR, EFFECTIVE_FROM, STATUS_ID, CREATED_DATE)
     VALUES ('IE3S-STD-1', 'IE3S-PROD-1', 1, 10, 'Seed Op', 10.0, 1, 40.0, now(), 'IEC_STD_ACTIVE', now())`
  );

  // ── 冒烟专用 facility ×2 ──
  await c.query(
    `INSERT INTO FACILITY (FACILITY_ID, FACILITY_TYPE_ID, OWNER_PARTY_ID, FACILITY_NAME)
     VALUES ($1, 'CARPAI_WH_GOODS', '_NA_', 'IE3 smoke calendar facility'),
            ($2, 'CARPAI_WH_GOODS', '_NA_', 'IE3 smoke no-calendar facility')`,
    [FAC_CAL, FAC_PLAIN]
  );

  // ── 差异对账权威源 ──
  // 工单 A：MATERIAL（qty=500 POSTED，actual 2.20/std 2.00）+ 工单 B：LABOR（300 件，TIME 5.0h 昨日 09:00）
  await c.query(
    `INSERT INTO WORK_EFFORT (WORK_EFFORT_ID, WORK_EFFORT_TYPE_ID, QUANTITY_PRODUCED, FACILITY_ID, CREATED_STAMP)
     VALUES ('IE3S-WE-A', 'PROD_ORDER_HEADER', 500, $1, now()),
            ('IE3S-WE-B', 'PROD_ORDER_HEADER', 300, $1, now())`,
    [FAC_CAL]
  );
  await c.query(
    `INSERT INTO CARPAI_MES_BATCH_ISSUE (ISSUE_ID, REPORT_LOG_ID, CONSUMPTION_ID, WORK_EFFORT_ID, PRODUCT_ID,
                                         LOT_ID, FACILITY_ID, QUANTITY, UNIT_ID, ISSUE_DATE, POST_STATUS)
     VALUES ('IE3S-BI-1', 'IE3S-BI-R1', 'IE3S-C1', 'IE3S-WE-A', 'IE3S-PROD-1',
             'IE3S-LOT-1', $1, 500, 'EA', $2, 'POSTED')`,
    [FAC_CAL, localTs(`${MON}T08:00:00`)]
  );
  await c.query(
    `INSERT INTO CARPAI_COST_SNAPSHOT (SNAPSHOT_ID, PRODUCT_ID, FACILITY_ID, COST_DOMAIN, SOURCE_TYPE,
                                       UNIT_COST, QUANTITY, TOTAL_COST, CURRENCY_UOM_ID,
                                       WEIGHTED_AVG_UNIT_COST, CUMULATIVE_QUANTITY, CUMULATIVE_COST,
                                       CREATED_BY_USER_LOGIN, CREATED_DATE)
     VALUES ('IE3S-CS-1', 'IE3S-PROD-1', $1, 'LANDED', 'MANUAL',
             2.20, 500, 1100.00, 'USD', 2.20, 500, 1100.00, 'admin', now())`,
    [FAC_CAL]
  );
  await c.query(`DELETE FROM COST_COMPONENT WHERE COST_COMPONENT_ID = 'IE3S-CC-1'`);
  await c.query(
    `INSERT INTO COST_COMPONENT (COST_COMPONENT_ID, COST_COMPONENT_TYPE_ID, PRODUCT_ID, FROM_DATE, COST, CREATED_STAMP)
     VALUES ('IE3S-CC-1', 'EST_STD_MAT_COST', 'IE3S-PROD-1', $1, 2.00, now())`, [localTs(`${MON}T00:00:00`)]
  );
  // MES sync（line OEE 产量源：good 250/rework 300，窗口内）+ TIME 工时（LABOR 对账实际小时 5.0h，昨日 09:00）
  await c.query(
    `INSERT INTO CARPAI_MES_WORK_ORDER_SYNC
       (SYNC_ID, WORK_EFFORT_ID, WO_ID, PRODUCT_ID, FACILITY_ID, QUANTITY_TO_PRODUCE, QUANTITY_UNIT,
        MES_STATUS, OFBIZ_STATUS_ID, GOOD_QTY_TOTAL, SCRAP_QTY_TOTAL, REWORK_QTY_TOTAL,
        LAST_REPORT_TS, DOWNLOAD_STATUS, CREATED_DATE, UPDATED_DATE)
     VALUES ('IE3S-SYNC-1', 'IE3S-WE-B', 'IE3S-WO-B', 'IE3S-PROD-1', $1, 300, 'PCS',
             'COMPLETED', 'WEPR_APPROVED', 250, 0, 300, $2, 'SENT', now(), now())`,
    [FAC_CAL, localTs(`${MON}T09:00:00`)]
  );
  await c.query(
    `INSERT INTO CARPAI_MES_REPORT
       (REPORT_LOG_ID, REPORT_TYPE, WORK_EFFORT_ID, WO_ID, EXTERNAL_REF_ID, IDEMPOTENCY_KEY, REPORT_TS,
        RESPONSE_CODE, PROCESSED_STATUS, OP_SEQ_ID, LABOR_HOURS, SHIFT_ID, FACILITY_ID, CREATED_DATE)
     VALUES ('IE3S-RPT-1', 'TIME', 'IE3S-WE-B', 'IE3S-WO-B', 'IE3S-TIME-1', 'ie3s-time-1', $1,
             0, 'PROCESSED', 10, 5.0, 'SH_DAY', $2, now())`,
    [localTs(`${yd}T09:00:00`), FAC_CAL]
  );
  // FAC_PLAIN 产量（昨日窗口内）→ 无日历 facility OEE 可 200 断言自然分钟回退 10080/false
  // 注意：CARPAI_MES_WORK_ORDER_SYNC 对 WORK_EFFORT_ID 唯一（carpai_mes_sync_we_uq），须独立工单
  await c.query(
    `INSERT INTO WORK_EFFORT (WORK_EFFORT_ID, WORK_EFFORT_TYPE_ID, QUANTITY_PRODUCED, FACILITY_ID, CREATED_STAMP)
     VALUES ('IE3S-WE-C', 'PROD_ORDER_HEADER', 10, $1, now())`,
    [FAC_PLAIN]
  );
  await c.query(
    `INSERT INTO CARPAI_MES_WORK_ORDER_SYNC
       (SYNC_ID, WORK_EFFORT_ID, WO_ID, PRODUCT_ID, FACILITY_ID, QUANTITY_TO_PRODUCE, QUANTITY_UNIT,
        MES_STATUS, OFBIZ_STATUS_ID, GOOD_QTY_TOTAL, SCRAP_QTY_TOTAL, REWORK_QTY_TOTAL,
        LAST_REPORT_TS, DOWNLOAD_STATUS, CREATED_DATE, UPDATED_DATE)
     VALUES ('IE3S-SYNC-2', 'IE3S-WE-C', 'IE3S-WO-C', 'IE3S-PROD-2', $1, 10, 'PCS',
             'COMPLETED', 'WEPR_APPROVED', 10, 0, 0, $2, 'SENT', now(), now())`,
    [FAC_PLAIN, localTs(`${MON}T09:00:00`)]
  );

  // ── 日历三件套（FAC_CAL：周一~五 8.0h=480min/天，周末 0） ──
  await c.query(
    `INSERT INTO FACILITY_CALENDAR (FACILITY_ID, CALENDAR_ID, FACILITY_CALENDAR_TYPE_ID, FROM_DATE, THRU_DATE)
     VALUES ($1, 'IE3S-CAL', 'SHIPPING', $2, $3)`,
    [FAC_CAL, localTs('2024-01-01T00:00:00'), localTs('2035-12-31T00:00:00')]
  );
  // 外键：tech_data_calendar → tech_data_calendar_week，先删 calendar 再删 week，插入则先 week 后 calendar
  await c.query(`DELETE FROM TECH_DATA_CALENDAR WHERE CALENDAR_ID = 'IE3S-CAL'`);
  await c.query(`DELETE FROM TECH_DATA_CALENDAR_WEEK WHERE CALENDAR_WEEK_ID = 'IE3S-WEEK'`);
  await c.query(
    `INSERT INTO TECH_DATA_CALENDAR_WEEK (CALENDAR_WEEK_ID, MONDAY_CAPACITY, TUESDAY_CAPACITY, WEDNESDAY_CAPACITY,
                                          THURSDAY_CAPACITY, FRIDAY_CAPACITY, SATURDAY_CAPACITY, SUNDAY_CAPACITY)
     VALUES ('IE3S-WEEK', 8.0, 8.0, 8.0, 8.0, 8.0, 0.0, 0.0)`
  );
  await c.query(
    `INSERT INTO TECH_DATA_CALENDAR (CALENDAR_ID, CALENDAR_WEEK_ID, DESCRIPTION)
     VALUES ('IE3S-CAL', 'IE3S-WEEK', 'IE3 smoke week 8h Mon-Fri')`
  );

  // ── 冒烟窗口停机（FAC_CAL：周一 09:00-09:30，30min；日历可用 2400 → run 2370 → availability 98.75） ──
  await c.query(
    `INSERT INTO CARPAI_DOWNTIME (DOWNTIME_ID, FACILITY_ID, DOWNTIME_REASON_TYPE_ID, FROM_DATE, THRU_DATE,
                                  QUANTITY, CREATED_BY_USER_LOGIN, CREATED_DATE)
     VALUES ('IE3S-DT-1', $1, 'DT_BREAKDOWN', $2, $3, 30, 'admin', now())`,
    [FAC_CAL, dtFrom, dtThru]
  );

  // ── 冒烟窗口（昨日 00:00→今日 00:00）输出 ──
  const monDow = new Date(`${MON}T12:00:00Z`).getUTCDay();
  if (monDow !== 1) {
    console.error('SEED FAIL: 计算窗口起点不是周一', MON);
    process.exit(1);
  }
  console.log(JSON.stringify({
    windowFrom: `${MON}T00:00`,
    windowThru: `${SUN}T00:00`,
    laborWindowFrom: `${yd}T00:00`,
    laborWindowThru: `${ydEnd}T00:00`,
    plainFacility: FAC_PLAIN,
  }));
  await c.end();
})().catch(e => { console.error('SEED FAIL:', e.message); process.exit(1); });
