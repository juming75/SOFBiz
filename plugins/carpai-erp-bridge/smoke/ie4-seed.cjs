// IE4 冒烟造数：facility + 产线（人机工效评估挂靠坐标）
// 用法：export PATH=".../node-v22.23.5-win-x64:$PATH" && node ie4-seed.cjs
// 幂等：确定性 ID（IE4S- 前缀，≤20 字符），先删后插，可重复执行。
const { Client } = require('pg');

(async () => {
  const c = new Client({ host: '127.0.0.1', port: 5432, user: 'postgres', database: 'ofbiz' });
  await c.connect();

  const FAC = 'IE4S-FAC-1';
  const LINE = 'IE4S-LINE-1';

  // ── 自清理（保证冒烟可重复；评估表首次运行可能尚未由 OFBiz 建表） ──
  // 注意：Postgres 未加引号标识符折叠为小写，information_schema 中表名是小写（大写检查恒 0 行 → 清理被跳过）
  const hasErgo = await c.query(`SELECT 1 FROM information_schema.tables WHERE table_name = 'carpai_ergo_assessment'`);
  if (hasErgo.rowCount > 0) {
    await c.query(`DELETE FROM CARPAI_ERGO_ASSESSMENT WHERE FACILITY_ID = $1`, [FAC]);
  }
  await c.query(`DELETE FROM CARPAI_MANUFACTURING_LINE WHERE LINE_ID = $1`, [LINE]);
  await c.query(`DELETE FROM FACILITY WHERE FACILITY_ID = $1`, [FAC]);

  // ── facility（车间/工位，存在性校验坐标） ──
  await c.query(
    `INSERT INTO FACILITY (FACILITY_ID, FACILITY_TYPE_ID, OWNER_PARTY_ID, FACILITY_NAME)
     VALUES ($1, 'CARPAI_WH_GOODS', '_NA_', 'IE4 smoke facility')`,
    [FAC]
  );

  // ── 产线（lineId 软引用坐标） ──
  await c.query(
    `INSERT INTO CARPAI_MANUFACTURING_LINE (LINE_ID, LINE_NAME, FACILITY_ID, STATUS_ID, CREATED_DATE)
     VALUES ($1, 'SMK IE4 Line', $2, 'LINE_STATUS_ACTIVE', now())`,
    [LINE, FAC]
  );

  console.log(JSON.stringify({ facilityId: FAC, lineId: LINE }));
  await c.end();
})().catch(e => { console.error('SEED FAIL:', e.message); process.exit(1); });
