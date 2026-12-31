// IE2 冒烟造数：WorkEffort + CarpaiMesWorkOrderSync + CarpaiMesReport(TIME)
// 用法：export PATH=".../node-v22.23.5-win-x64:$PATH" && node ie2-seed.cjs
// 幂等：每次先删旧造数再插入（确定性 ID），可重复执行。
const { Client } = require('pg');

(async () => {
  const c = new Client({ host: '127.0.0.1', port: 5432, user: 'postgres', database: 'ofbiz' });
  await c.connect();

  // 冒烟窗口 = 昨日 00:00 → 今日 00:00；清理昨日该 facility 停机（含 IE-1 冒烟残留），保证 OEE 断言可重复
  const fmt = d => d.toLocaleDateString('en-CA', { timeZone: 'Asia/Shanghai' });
  const yd = fmt(new Date(Date.now() - 86400000));
  const ydEnd = fmt(new Date(Date.now()));
  // 冒烟窗口内的时间戳 = 昨日 09:00 东八区（显式 +08:00 与机器时区无关）
  const local9Ts = new Date(`${yd}T09:00:00+08:00`);
  // 固定 DOWNTIME_ID 必须按 ID 删（跨天重跑时间窗口清理会漏删旧记录导致主键冲突）
  await c.query(
    `DELETE FROM CARPAI_DOWNTIME WHERE DOWNTIME_ID IN ('SMK-IE2-DT-1', 'SMK-IE2-DT-2')
     OR (FACILITY_ID = 'CARPAI_FAC_STL_01' AND FROM_DATE >= $1 AND FROM_DATE < $2)`,
    [yd, ydEnd]
  );

  // 产品 + ACTIVE 标准路线（人效成功路径：12.5min×2人，时薪 45）
  await c.query(
    `INSERT INTO PRODUCT (PRODUCT_ID, PRODUCT_TYPE_ID, DESCRIPTION, CREATED_DATE)
     VALUES ('SMK-IE2-PROD-1', 'FINISHED_GOOD', 'IE2 smoke product', now())
     ON CONFLICT (PRODUCT_ID) DO NOTHING`
  );
  await c.query(`DELETE FROM CARPAI_STD_ROUTE WHERE PRODUCT_ID = 'SMK-IE2-PROD-1'`);
  await c.query(
    `INSERT INTO CARPAI_STD_ROUTE (STD_ROUTE_ID, PRODUCT_ID, VERSION, OP_SEQ_ID, OPERATION_NAME, STD_MINUTES,
                                   LABOR_COUNT, RATE_PER_HOUR, EFFECTIVE_FROM, STATUS_ID, CREATED_DATE)
     VALUES ('SMK-IE2-STD-1', 'SMK-IE2-PROD-1', 1, 10, 'Seed Op', 12.5, 2, 45.0, now(), 'IEC_STD_ACTIVE', now())`
  );

  // 冒烟自清理：删除本造数前缀残留（线/线工序/防错/点检/差异/停机），保证冒烟可重复
  await c.query(`
    DELETE FROM CARPAI_POKA_YOKE_CHECK WHERE LINE_ID IN (SELECT LINE_ID FROM CARPAI_MANUFACTURING_LINE WHERE LINE_NAME LIKE 'SMK IE2%')
  `);
  await c.query(`
    DELETE FROM CARPAI_LINE_OPERATION WHERE LINE_ID IN (SELECT LINE_ID FROM CARPAI_MANUFACTURING_LINE WHERE LINE_NAME LIKE 'SMK IE2%')
  `);
  await c.query(`DELETE FROM CARPAI_MANUFACTURING_LINE WHERE LINE_NAME LIKE 'SMK IE2%'`);
  await c.query(`DELETE FROM CARPAI_ASSET_INSPECTION WHERE CHECK_ITEM_NAME LIKE 'SMK IE2%' OR REMARKS LIKE 'SMK IE2%'`);
  await c.query(`DELETE FROM CARPAI_COST_VARIANCE WHERE REMARKS LIKE 'SMK IE2%' OR PRODUCT_ID = 'SMK-IE2-PROD-1'`);
  await c.query(`DELETE FROM CARPAI_MES_WORK_ORDER_SYNC WHERE SYNC_ID LIKE 'SMK-IE2-%'`);
  await c.query(`DELETE FROM CARPAI_MES_REPORT WHERE WORK_EFFORT_ID = 'SMK-IE2-WE-1'`);
  await c.query(`DELETE FROM CARPAI_MES_WORK_ORDER_SYNC WHERE WORK_EFFORT_ID = 'SMK-IE2-WE-1' OR WO_ID = 'SMK-IE2-WO-1'`);
  await c.query(`DELETE FROM WORK_EFFORT WHERE WORK_EFFORT_ID = 'SMK-IE2-WE-1'`);

  await c.query(
    `INSERT INTO WORK_EFFORT (WORK_EFFORT_ID, WORK_EFFORT_TYPE_ID, CURRENT_STATUS_ID, QUANTITY_PRODUCED, FACILITY_ID, CREATED_STAMP)
     VALUES ('SMK-IE2-WE-1', 'PROD_ORDER_HEADER', NULL, 200, 'CARPAI_FAC_STL_01', now())`
  );

  // sync/report 时间戳 = 昨日 09:00 本地（落在冒烟窗口内）
  await c.query(
    `INSERT INTO CARPAI_MES_WORK_ORDER_SYNC
       (SYNC_ID, WORK_EFFORT_ID, WO_ID, PRODUCT_ID, FACILITY_ID, QUANTITY_TO_PRODUCE, QUANTITY_UNIT,
        MES_STATUS, OFBIZ_STATUS_ID, GOOD_QTY_TOTAL, SCRAP_QTY_TOTAL, REWORK_QTY_TOTAL,
        LAST_REPORT_TS, DOWNLOAD_STATUS, CREATED_DATE, UPDATED_DATE)
     VALUES ('SMK-IE2-SYNC-1', 'SMK-IE2-WE-1', 'SMK-IE2-WO-1', 'SMK-IE2-PROD-1', 'CARPAI_FAC_STL_01', 250, 'PCS',
             'COMPLETED', 'WEPR_APPROVED', 78, 1, 1, $1, 'SENT', now(), now())`,
    [local9Ts]
  );

  await c.query(
    `INSERT INTO CARPAI_MES_REPORT
       (REPORT_LOG_ID, REPORT_TYPE, WORK_EFFORT_ID, WO_ID, EXTERNAL_REF_ID, IDEMPOTENCY_KEY, REPORT_TS,
        RESPONSE_CODE, PROCESSED_STATUS, OP_SEQ_ID, LABOR_HOURS, SHIFT_ID, FACILITY_ID, CREATED_DATE)
     VALUES ('SMK-IE2-RPT-1', 'TIME', 'SMK-IE2-WE-1', 'SMK-IE2-WO-1', 'SMK-IE2-TIME-1', 'smk-ie2-time-1', $1,
             0, 'PROCESSED', 10, 3.5, 'SH_DAY', 'CARPAI_FAC_STL_01', now())`,
    [local9Ts]
  );

  // OEE 停机造数：昨日 09:00-10:00（故障 60min）+ 09:30-10:30（换型，与前者重叠 30min）→ 并集 90min
  const dt1From = new Date(`${yd}T09:00:00+08:00`);
  const dt1Thru = new Date(`${yd}T10:00:00+08:00`);
  const dt2From = new Date(`${yd}T09:30:00+08:00`);
  const dt2Thru = new Date(`${yd}T10:30:00+08:00`);
  await c.query(
    `INSERT INTO CARPAI_DOWNTIME (DOWNTIME_ID, FACILITY_ID, DOWNTIME_REASON_TYPE_ID, FROM_DATE, THRU_DATE,
                                  QUANTITY, CREATED_BY_USER_LOGIN, CREATED_DATE)
     VALUES ('SMK-IE2-DT-1', 'CARPAI_FAC_STL_01', 'DT_BREAKDOWN', $1, $2, 60, 'admin', now()),
            ('SMK-IE2-DT-2', 'CARPAI_FAC_STL_01', 'DT_CHANGEOVER', $3, $4, 60, 'admin', now())`,
    [dt1From, dt1Thru, dt2From, dt2Thru]
  );

  const we = await c.query(`SELECT QUANTITY_PRODUCED FROM WORK_EFFORT WHERE WORK_EFFORT_ID='SMK-IE2-WE-1'`);
  const sync = await c.query(`SELECT GOOD_QTY_TOTAL, SCRAP_QTY_TOTAL, REWORK_QTY_TOTAL FROM CARPAI_MES_WORK_ORDER_SYNC WHERE SYNC_ID='SMK-IE2-SYNC-1'`);
  const rpt = await c.query(`SELECT LABOR_HOURS FROM CARPAI_MES_REPORT WHERE REPORT_LOG_ID='SMK-IE2-RPT-1'`);
  console.log(JSON.stringify({
    we: we.rows[0],
    sync: sync.rows[0],
    report: rpt.rows[0],
  }));
  await c.end();
})().catch(e => { console.error('SEED FAIL:', e.message); process.exit(1); });
