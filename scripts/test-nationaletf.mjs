// 国家队ETF托底信号单测：node scripts/test-nationaletf.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildNationalEtf, aggregateDaily, detectSignals, ETF_BASKET } from '../server/src/nationaletf.js';

let pass = 0, fail = 0;
function eq(actual, expected, label) {
  if (actual === expected) { pass++; console.log(`  ok   ${label} => ${actual}`); }
  else { fail++; console.log(`  FAIL ${label} => got "${actual}", want "${expected}"}`); }
}
function near(actual, expected, tol, label) {
  if (Math.abs(actual - expected) <= tol) { pass++; console.log(`  ok   ${label} => ${actual}`); }
  else { fail++; console.log(`  FAIL ${label} => got "${actual}", want ~${expected}}`); }
}

const TMP = path.join(os.tmpdir(), 'nationaletf-test.json');

// 生成 n 个截至 lastDate 的日期
function daysEndingAt(last, n) {
  const out = [];
  const d = new Date(`${last}T00:00:00Z`);
  for (let i = n - 1; i >= 0; i--) out.push(new Date(d.getTime() - i * 86400000).toISOString().slice(0, 10));
  return out;
}

// 构造注入用 K线：普通日每只 50 亿（篮子 600 亿），尖峰日每只 300 亿（篮子 3600 亿）
function makeKlines(lastDate, n = 25, spikeDate = lastDate, dipPct = -1.2) {
  const dates = daysEndingAt(lastDate, n);
  const klineByCode = {};
  for (const e of ETF_BASKET) {
    klineByCode[e.code] = dates.map((dt) => ({
      date: dt,
      close: 4,
      amount: dt === spikeDate ? 300e8 : 50e8,
      pct: 0,
    }));
  }
  const hs300 = dates.map((dt) => ({ date: dt, close: 4000, pct: dt === spikeDate ? dipPct : 0.3 }));
  return { klineByCode, hs300, dates };
}

console.log('\n[1] 纯聚合：按日求和');
{
  const klineByCode = {
    A: [{ date: '2026-10-01', amount: 100e8 }, { date: '2026-10-02', amount: 200e8 }],
    B: [{ date: '2026-10-01', amount: 50e8 }, { date: '2026-10-02', amount: 50e8 }],
  };
  const daily = aggregateDaily(klineByCode, [{ date: '2026-10-01', pct: -1 }]);
  eq(daily.length, 2, '2 天');
  near(daily[0].turnoverYi, 150, 0.01, '首日合计 150 亿');
  near(daily[1].turnoverYi, 250, 0.01, '次日合计 250 亿');
  eq(daily[0].hs300Pct, -1, '指数涨跌贴上');
}

console.log('\n[2] 信号：尖峰+下跌=抄底日，普通日无信号');
{
  const { klineByCode, hs300 } = makeKlines('2026-10-30');
  const daily = detectSignals(aggregateDaily(klineByCode, hs300));
  const spike = daily[daily.length - 1];
  const normal = daily[daily.length - 2];
  eq(spike.support, true, '尖峰日托底（>中位数×1.8）');
  eq(spike.dip, true, '尖峰日大盘跌');
  eq(spike.bottom, true, '尖峰日=逆势抄底日');
  eq(normal.support, false, '普通日非托底');
  eq(normal.bottom, false, '普通日非抄底');
  // 尖峰但大盘涨 → 只托底不抄底
  const up = detectSignals(aggregateDaily(klineByCode, hs300.map((b) => ({ ...b, pct: b.date === '2026-10-30' ? 1.5 : 0.3 }))));
  eq(up[up.length - 1].support, true, '尖峰+涨：仍是托底');
  eq(up[up.length - 1].bottom, false, '尖峰+涨：不算抄底');
}

console.log('\n[3] 收盘后：实时覆盖+存档+抄底判定');
{
  fs.rmSync(TMP, { force: true });
  const { klineByCode, hs300 } = makeKlines('2026-11-02');
  const r = await buildNationalEtf({}, {
    force: true,
    archiveFile: TMP,
    now: new Date('2026-11-02T15:40:00+08:00'),
    fetchers: {
      fetchKlines: async () => ({ klineByCode, hs300 }),
      fetchLive: async () => ({ turnoverYi: 1500, netInflowYi: 420, shareYi: 12000, per: [] }),
    },
  });
  eq(r.isTodayTrading, true, '今天开过盘');
  eq(r.latest.date, '2026-11-02', '最新行=今天');
  eq(r.latest.live, true, '实时覆盖');
  near(r.latest.turnoverYi, 1500, 0.01, '实时成交额覆盖K线柱');
  near(r.latest.netInflowYi, 420, 0.01, '当日净流入');
  eq(r.latest.strong, true, '净流入≥330亿=强托底');
  eq(r.verdict.level, 'bottom', '判定逆势抄底');
  eq(fs.existsSync(TMP), true, '收盘后自动存档');
  const arc = JSON.parse(fs.readFileSync(TMP, 'utf8'));
  eq(!!arc.days['2026-11-02'], true, '存档含今日');
  near(arc.days['2026-11-02'].netInflowYi, 420, 0.01, '存档净流入');
  near(arc.days['2026-11-02'].shareYi, 12000, 0.01, '存档份额');
}

console.log('\n[4] 次日：份额变化=申购 + 申购排行');
{
  const { klineByCode, hs300 } = makeKlines('2026-11-03');
  const r = await buildNationalEtf({}, {
    force: true,
    archiveFile: TMP,
    now: new Date('2026-11-03T15:40:00+08:00'),
    fetchers: {
      fetchKlines: async () => ({ klineByCode, hs300 }),
      fetchLive: async () => ({ turnoverYi: 700, netInflowYi: 120, shareYi: 12500, per: [] }),
    },
  });
  near(r.latest.shareChgYi, 500, 0.01, '份额较昨日 +500 亿份=净申购');
  eq(r.topShare[0].date, '2026-11-03', '申购最多是今日');
  near(r.topShare[0].shareChgYi, 500, 0.01, '申购量 500 亿份');
  eq(r.topInflow[0].date, '2026-11-02', '净流入最多是昨日');
  near(r.topInflow[0].netInflowYi, 420, 0.01, '420 亿');
  eq(r.verdict.level, 'calm', '今日成交正常（700<中位数×1.8）→ 无异动');
}

console.log('\n[5] 周末防护：不当成"今天"，但把最后交易日归档');
{
  const { klineByCode, hs300 } = makeKlines('2026-11-06');
  const r = await buildNationalEtf({}, {
    force: true,
    archiveFile: TMP,
    now: new Date('2026-11-07T15:40:00+08:00'),
    fetchers: {
      fetchKlines: async () => ({ klineByCode, hs300 }),
      fetchLive: async () => ({ turnoverYi: 999, netInflowYi: 999, shareYi: 99999, per: [] }),
    },
  });
  eq(r.isTodayTrading, false, '周六不算交易日');
  eq(r.tradingDay, '2026-11-06', '最新行=上周五');
  eq(r.latest.live, undefined, '周五行不被实时覆盖');
  const arc = JSON.parse(fs.readFileSync(TMP, 'utf8'));
  eq(!!arc.days['2026-11-06'], true, '周末把周五定稿归档（补档能力）');
  near(r.latest.netInflowYi, 999, 0.01, '周五净流入经存档回填');
  near(r.latest.shareYi, 99999, 0.01, '周五份额经存档回填');
  near(r.latest.shareChgYi, 99999 - 12500, 0.01, '周五份额变化 vs 周三存档');
}

console.log('\n[6] 盘中 pace 折算');
{
  const { klineByCode, hs300 } = makeKlines('2026-11-04');
  const r = await buildNationalEtf({}, {
    force: true,
    archiveFile: TMP,
    now: new Date('2026-11-04T13:40:00+08:00'),
    fetchers: {
      fetchKlines: async () => ({ klineByCode, hs300 }),
      fetchLive: async () => ({ turnoverYi: 200, netInflowYi: 30, shareYi: 13000, per: [] }),
    },
  });
  eq(r.phase, 'open', '盘中');
  eq(r.pace != null, true, '有 pace');
  near(r.pace.frac, 160 / 240, 0.01, '已过 160/240 交易日（上午120+下午40）');
  near(r.pace.projectedYi, 200 / (160 / 240), 1, '折算全天约 300 亿');
  eq(fs.readFileSync(TMP, 'utf8').includes('2026-11-04'), false, '盘中不存档');
}

console.log('\n[7] 全挂降级不炸');
{
  const r = await buildNationalEtf({}, {
    force: true,
    archiveFile: TMP,
    now: new Date('2026-11-04T20:00:00+08:00'),
    fetchers: {
      fetchKlines: async () => { throw new Error('boom'); },
      fetchLive: async () => { throw new Error('boom'); },
    },
  });
  eq(r.daily.length, 0, '无K线→空序列');
  eq(r.verdict.level, 'unknown', '无数据判定');
  eq(typeof r.note, 'string', '仍有口径说明');
}

console.log('\n[9] 申赎口径净流入 + 放量倍数排行 + 按指数汇总');
{
  fs.rmSync(TMP, { force: true });
  const mk = (day, share, nav) => ({
    fetchKlines: async () => makeKlines(day),
    fetchLive: async () => ({ turnoverYi: 1500, netInflowYi: 420, shareYi: share, nav, per: [] }),
  });
  // 第 1 天收盘存档（份额 12000 亿份，净值 1.0）
  await buildNationalEtf({}, { force: true, archiveFile: TMP, now: new Date('2026-11-02T15:40:00+08:00'), fetchers: mk('2026-11-02', 12000, 1.0) });
  // 第 2 天收盘存档（份额 12500，净值 1.1）→ 申赎净流入 = 500×1.1 = 550 亿
  const r = await buildNationalEtf({}, {
    force: true, archiveFile: TMP, now: new Date('2026-11-03T15:40:00+08:00'),
    fetchers: {
      fetchKlines: async () => makeKlines('2026-11-03'),
      fetchLive: async () => ({
        turnoverYi: 700, netInflowYi: 120, shareYi: 12500, nav: 1.1,
        per: [
          { code: '510300', name: '沪深300ETF华泰柏瑞', group: '沪深300', amountYi: 500, netInYi: -5, shareYi: 10000 },
          { code: '510050', name: '上证50ETF华夏', group: '上证50', amountYi: 200, netInYi: 3, shareYi: 2500 },
        ],
      }),
    },
  });
  near(r.latest.subInflowYi, 550, 0.01, '申赎口径 = 份额变化 500 亿份 × 净值 1.1');
  eq(r.latest.subSupport, true, '申赎净流入 ≥100 亿 → 申赎托底标记');
  eq(r.verdict.level, 'strong', '实时成交额回落 + 申赎托底 → 强托底（bottom 需成交额也放量）');
  // 放量倍数：16 只篮子，平常日 800 亿 / 尖峰日 4800 亿 → 6x
  const spike = r.daily[r.daily.length - 1];
  near(spike.volMult, 6, 0.01, '尖峰日放量 6x（4800/800）');
  eq(spike.volumeSpike, true, '尖峰日标记放量');
  eq(r.topVolumeDays[0].date, '2026-11-03', '放量排行第一是尖峰日');
  near(r.topVolumeDays[0].volMult, 6, 0.01, '排行带倍数');
  // 按指数汇总
  eq(r.byIndex.length, 2, '2 个指数组');
  eq(r.byIndex[0].index, '沪深300', '成交额大的组在前');
  near(r.byIndex[0].turnoverYi, 500, 0.01, '组成交额 500 亿');
  near(r.byIndex[1].turnoverYi, 200, 0.01, '第二组 200 亿');
  eq(r.topSub[0].date, '2026-11-03', '申赎流入排行第一');
}

fs.rmSync(TMP, { force: true });
console.log(`\n===== ${pass} passed, ${fail} failed =====`);
process.exit(fail ? 1 : 0);

