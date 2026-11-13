// ETF盘中分钟观测单测（注入分钟线，免网络）：node scripts/test-etfminute.mjs
import { buildEtfMinute } from '../server/src/etfminute.js';
import { ETF_BASKET, SH_IDX_SECID } from '../server/src/nationaletf.js';

let pass = 0, fail = 0;
function eq(actual, expected, label) {
  if (actual === expected) { pass++; console.log(`  ok   ${label} => ${actual}`); }
  else { fail++; console.log(`  FAIL ${label} => got "${actual}", want "${expected}"}`); }
}
function near(actual, expected, tol, label) {
  if (Math.abs(actual - expected) <= tol) { pass++; console.log(`  ok   ${label} => ${actual}`); }
  else { fail++; console.log(`  FAIL ${label} => got "${actual}", want ~${expected}}`); }
}

// 注入：每只 ETF 相同分钟线。今日 3 分钟（第 2 分钟 3 亿 = 异动），历史 3 天每分钟 1 亿
const TODAY = '2099-01-08';
const mkTrends = (secid) => {
  if (secid === SH_IDX_SECID) {
    return [
      { dt: `${TODAY} 10:00`, hm: '10:00', amount: 0, price: 3500 },
      { dt: `${TODAY} 10:01`, hm: '10:01', amount: 0, price: 3490 },
      { dt: `${TODAY} 10:02`, hm: '10:02', amount: 0, price: 3485 },
    ];
  }
  const hist = [];
  for (const d of ['2099-01-05', '2099-01-06', '2099-01-07']) {
    for (const [hm, amt] of [['10:00', 1e8], ['10:01', 1e8], ['10:02', 1e8]]) {
      hist.push({ dt: `${d} ${hm}`, hm, amount: amt, price: 4 });
    }
  }
  const today = [['10:00', 1e8], ['10:01', 3e8], ['10:02', 1e8]].map(([hm, amt]) => ({ dt: `${TODAY} ${hm}`, hm, amount: amt, price: 4 }));
  return [...hist, ...today];
};
const inject = async (secid) => mkTrends(secid);

console.log('\n[1] 聚合与倍数（16只篮子，跨ETF求和后再跨日平均）');
{
  const r = await buildEtfMinute({ force: true, fetchTrends: inject });
  eq(r.ok, true, 'ok');
  eq(r.date, TODAY, '今日日期取数据最后一天');
  eq(r.minutes, 3, '3 个分钟点');
  const per = ETF_BASKET.length;
  near(r.cumYi, per * 5, 0.01, `今日累计 = ${per}只×5亿`);
  near(r.cum5AvgYi, per * 3, 0.01, `近5日同时累计 = ${per}只×3亿（3天平均每天3亿）`);
  near(r.mult, 5 / 3, 0.01, '倍数 = 5/3 ≈ 1.67');
  eq(r.volLevel, 'mild', '≥1.3 温和放量');
  eq(r.volLabel, '温和放量', '文案');
}

console.log('\n[2] 异动分钟（单分钟 > 前5日该分钟均值×2）');
{
  const r = await buildEtfMinute({ force: true, fetchTrends: inject });
  // 10:01：今日 16×3=48亿 vs 历史均值 16×1=16亿 → 3x > 2x → hot
  eq(r.hotMinutes, 1, '只有 10:01 是异动分钟');
  eq(r.series.find((m) => m.hm === '10:01').hot, true, '10:01 标记 hot');
  eq(r.series.find((m) => m.hm === '10:00').hot, false, '10:00 不标记');
}

console.log('\n[3] 指数涨跌与疑似托底判定');
{
  const r = await buildEtfMinute({ force: true, fetchTrends: inject });
  eq(r.idxNow, 3485, '指数取最后一点');
  near(r.idxChg, ((3485 - 3500) / 3500) * 100, 0.01, '指数盘中涨跌（相对 9:30 首点）');
  eq(r.suspected, false, '非明显放量 → 不疑似托底');

  // 明显放量 + 指数大跌 → 疑似托底
  const hot = async (secid) => {
    if (secid === SH_IDX_SECID) {
      return [
        { dt: `${TODAY} 10:00`, hm: '10:00', amount: 0, price: 3500 },
        { dt: `${TODAY} 10:01`, hm: '10:01', amount: 0, price: 3475 },
        { dt: `${TODAY} 10:02`, hm: '10:02', amount: 0, price: 3470 }, // 3500→3470 = -0.86%
      ];
    }
    const hist = [];
    for (const d of ['2099-01-05', '2099-01-06', '2099-01-07']) {
      for (const hm of ['10:00', '10:01', '10:02']) hist.push({ dt: `${d} ${hm}`, hm, amount: 1e8, price: 4 });
    }
    const today = [['10:00', 5e8], ['10:01', 5e8], ['10:02', 5e8]].map(([hm, amt]) => ({ dt: `${TODAY} ${hm}`, hm, amount: amt, price: 4 }));
    return [...hist, ...today];
  };
  const r2 = await buildEtfMinute({ force: true, fetchTrends: hot });
  eq(r2.volLevel, 'clear', '5x → 明显放量');
  near(r2.idxChg, -0.86, 0.01, '指数盘中 -0.86%');
  eq(r2.suspected, true, '明显放量 + 上证跌超 0.8% → 疑似托底');
}

console.log('\n[4] 空数据降级');
{
  const r = await buildEtfMinute({ force: true, fetchTrends: async () => [] });
  eq(r.ok, false, '无数据 → ok=false');
}

console.log(`\n===== ${pass} passed, ${fail} failed =====`);
process.exit(fail ? 1 : 0);
