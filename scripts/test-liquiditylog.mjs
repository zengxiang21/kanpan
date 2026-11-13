// 杠杆流动性每日档案单测：node scripts/test-liquiditylog.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// 用临时目录替代真实存档（模块启动时定格路径，需先设 env 再动态导入）
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'kanpan-liqlog-'));
process.env.KANPAN_LIQUIDITY_DIR = TMP;
const { captureLiquidityDay, getLiquidityArchive } = await import('../server/src/liquiditylog.js');

let pass = 0, fail = 0;
function eq(actual, expected, label) {
  if (actual === expected) { pass++; console.log(`  ok   ${label} => ${actual}`); }
  else { fail++; console.log(`  FAIL ${label} => got "${actual}", want "${expected}"`); }
}

const mkMargin = (date, balanceYi, ratio) => ({
  date, balanceYi, balanceWanYi: +(balanceYi / 1e4).toFixed(3), ratio,
  pctAll: 80, level: { label: '偏高' }, netBuyYi: -50, negStreak: 2, chg5d: -1.2, drawdownPct: -10,
});
const mkLiq = (score) => ({ score, level: { label: score >= 70 ? '爆仓压力大' : '爆仓压力中性' } });
const mkTsy = (y10, date = '2026-10-29') => ({
  rows: [{ short: '美债10Y', value: y10, date, pct10y: 60 }, { short: '美债2Y', value: 4.5, date }],
  globals: [{ short: 'VIX', value: 19.4, date }],
  spread: { value: +(y10 - 4.5).toFixed(3), inverted: false, label: '曲线正常上倾' },
});

console.log('\n[1] 首日存档');
const r1 = captureLiquidityDay(mkMargin('2026-10-30', 23150, 2.633), mkLiq(54), mkTsy(4.98));
eq(r1?.marginDate, '2026-10-30', '按两融数据日期存档');
eq(r1.balanceYi, 23150, '余额落盘');
eq(r1.liqScore, 54, '爆仓评分落盘');
eq(r1.tsy['美债10Y'].value, 4.98, '美债10Y 落盘');
eq(r1.spread, 0.48, '期限利差落盘');
eq(r1.globals.VIX.value, 19.4, 'VIX 落盘');

console.log('\n[2] 同一两融日期重复抓取不追加（T+1 日内多次抓取）');
eq(captureLiquidityDay(mkMargin('2026-10-30', 23150, 2.633), mkLiq(54), mkTsy(4.98)), null, '重复日期返回 null');
eq(getLiquidityArchive({ margin: mkMargin('2026-10-30') }).total, 1, '档案仍为 1 天');

console.log('\n[3] 源发布新数据日 → 自动追加');
const r2 = captureLiquidityDay(mkMargin('2026-10-31', 23000, 2.61), mkLiq(48), mkTsy(4.9));
eq(r2?.marginDate, '2026-10-31', '新日期追加');
eq(getLiquidityArchive({ margin: mkMargin('2026-10-31') }).total, 2, '档案 2 天');

console.log('\n[4] 新鲜度：已跟上源 vs 有待入库');
const arc = getLiquidityArchive({ margin: mkMargin('2026-10-31'), treasury: mkTsy(4.9, '2026-10-30') });
eq(arc.freshness.marginDate, '2026-10-31', '当前两融数据日期');
eq(arc.freshness.pendingNewData, false, '已入库 → 无待处理');
const arc2 = getLiquidityArchive({ margin: mkMargin('2026-11-02') });
eq(arc2.freshness.pendingNewData, true, '源已发新数据但未入库 → 待处理提示');
eq(arc2.freshness.marginArchivedDate, '2026-10-31', '已存档的最新日期');

console.log('\n[5] 缺数据不炸');
eq(captureLiquidityDay(null, null, null), null, 'margin 为空 → null');
eq(captureLiquidityDay({}, null, null), null, 'margin 无 date → null');
const arc3 = getLiquidityArchive({});
eq(typeof arc3.total, 'number', '空 current 也能返回档案');
eq(arc3.days.length >= 0, true, 'days 为数组');

console.log('\n[6] days 返回最近 90 天窗口');
for (let i = 1; i <= 95; i++) {
  const d = new Date(Date.UTC(2027, 0, i));
  captureLiquidityDay(mkMargin(d.toISOString().slice(0, 10), 23000 + i, 2.6), mkLiq(50), mkTsy(4.9));
}
const arc4 = getLiquidityArchive({});
eq(arc4.days.length, 90, '窗口截取最近 90 天');
eq(arc4.total > 90, true, 'total 记录全量');

fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\n===== ${pass} passed, ${fail} failed =====`);
process.exit(fail ? 1 : 0);
