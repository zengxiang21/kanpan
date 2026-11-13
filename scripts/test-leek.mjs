// 板块韭菜浓度单测（margin 行注入免网络 + 真实行业映射取码）：node scripts/test-leek.mjs
import fs from 'node:fs';
import path from 'node:path';
import { buildLeekIndex } from '../server/src/leek.js';
import { historyState } from '../server/src/history.js';
import { loadIndustryMap } from '../server/src/industries.js';

loadIndustryMap(); // industryOf 依赖模块内 map，测试需显式载入

let pass = 0, fail = 0;
function eq(actual, expected, label) {
  if (actual === expected) { pass++; console.log(`  ok   ${label} => ${actual}`); }
  else { fail++; console.log(`  FAIL ${label} => got "${actual}", want "${expected}"}`); }
}
function near(actual, expected, tol, label) {
  if (Math.abs(actual - expected) <= tol) { pass++; console.log(`  ok   ${label} => ${actual}`); }
  else { fail++; console.log(`  FAIL ${label} => got "${actual}", want ~${expected}}`); }
}

// 真实行业映射取码：保证 industryOf 命中（与线上同路径，防映射格式变化）
const mapPath = path.join(import.meta.dirname, '..', 'server', 'data', 'industrymap.json');
const indMap = JSON.parse(fs.readFileSync(mapPath, 'utf8')).map || {};
const byInd = new Map();
for (const [code, ind] of Object.entries(indMap)) {
  if (!/^\d{6}$/.test(code)) continue;
  if (!byInd.has(ind)) byInd.set(ind, []);
  byInd.get(ind).push(code);
}
const groups = [...byInd.entries()].filter(([, cs]) => cs.length >= 6).sort((a, b) => b[1].length - a[1].length);
if (groups.length < 3) { console.log('行业映射不足，跳过'); process.exit(0); }
const [indA, codesA] = groups[0]; // 高杠杆组
const [indB, codesB] = groups[1]; // 微盘高浓度组
const [indC, codesC] = groups[2]; // 低杠杆组
console.log(`\n用例行业：A=${indA}(${codesA.length}只) B=${indB}(${codesB.length}只) C=${indC}(${codesC.length}只)`);

const mkSweep = (code, floatCap, turnover) => ({ code, floatCap, turnover, price: 10, pct: 1 });

console.log('\n[1] 空数据不炸');
const r0 = await buildLeekIndex({ pools: { zt: [], zb: [] }, marketSweep: { rows: [] } }, { marginRows: [] });
eq(r0.industries.length, 0, '无数据 → 空榜');
eq(typeof r0.note, 'string', '有口径说明');

console.log('\n[2] 高杠杆板块排前 + 强平多米诺数学');
// A：融资占流通 0.71% → 担保比 140.8（对照爆仓播报口径：150% 已破 / 130% 再跌 7.7%）
const marginRows = [];
const sweepRows = [];
for (const c of codesA.slice(0, 5)) { marginRows.push({ code: c, marginYi: 0.71 }); sweepRows.push(mkSweep(c, 100e8, 5)); }
// B：融资占流通 5%（拉满）+ 全小盘 → 浓度分最高
for (const c of codesB.slice(0, 5)) { marginRows.push({ code: c, marginYi: 1.0 }); sweepRows.push(mkSweep(c, 20e8, 6)); }
// C：融资占比极低（0.0033%）→ 担保比 30000，三档线都远
for (const c of codesC.slice(0, 5)) { marginRows.push({ code: c, marginYi: 0.01 }); sweepRows.push(mkSweep(c, 300e8, 0.8)); }

const r1 = await buildLeekIndex({
  pools: { zt: [], zb: [] },
  marketSweep: { rows: sweepRows },
}, { marginRows, marginDate: '2025-11-03' });

const a = r1.industries.find((x) => x.industryFull === indA);
const b = r1.industries.find((x) => x.industryFull === indB);
const c3 = r1.industries.find((x) => x.industryFull === indC);
eq(!!a, true, 'A 上榜');
eq(!!c3, true, 'C 上榜');
near(a.ratio, 0.71, 0.01, 'A 融资/流通比 0.71%');
near(a.cascade.current, 140.8, 0.2, 'A 担保比 140.8');
eq(a.cascade.waves[0].broken, true, 'A 150% 追保线已跌破');
near(a.cascade.waves[1].dropPct, 7.7, 0.1, 'A 130% 强平线再跌 7.7%');
near(a.cascade.waves[2].dropPct, 21.9, 0.1, 'A 110% 二次强平再跌 21.9%');
near(b.cascade.current, 20, 0.1, 'B 担保比 20（融资占流通 5%）');
eq(b.cascade.waves.every((w) => w.broken), true, 'B 三档线已全线击穿');
eq(c3.cascade.waves[0].broken, false, 'C 150% 未破');
near(c3.cascade.waves[0].dropPct, 99.5, 0.1, 'C 150% 线再跌 99.5%');
near(b.ratio, 5.0, 0.01, 'B 融资占比 5%');
eq(r1.industries[0].industryFull, indB, '杠杆+小盘双满 → 浓度第一');
eq(a.score > c3.score, true, '高杠杆+高换手 > 低杠杆低换手');
eq(a.score >= 0 && a.score <= 100, true, '分数在 0-100');
eq(a.label.length > 0, true, '有画像标签');
eq(r1.marginDate, '2025-11-03', '两融日期透传');

console.log('\n[3] 套牢指标（60 日高点回撤 ≥20% 占比）');
historyState.bars[codesA[0]] = Array.from({ length: 60 }, (_, i) => [i, 10, 10, i === 30 ? 20 : 10, 9]); // 第30日最高20
historyState.bars[codesA[1]] = Array.from({ length: 60 }, () => [0, 10, 10, 10, 9]); // 一路平
const r2 = await buildLeekIndex({
  pools: { zt: [], zb: [] },
  marketSweep: { rows: sweepRows },
}, { marginRows });
const a2 = r2.industries.find((x) => x.industryFull === indA);
eq(a2.trappedPct, 50, '2 只有历史中 1 只深套 → 50%');
near(a2.trappedLoss, -50, 0.1, '平均套牢幅度 -50%（10 相对 20 日高）');
delete historyState.bars[codesA[0]];
delete historyState.bars[codesA[1]];

console.log('\n[4] 炸板率与连板高度进因子');
const r3 = await buildLeekIndex({
  pools: {
    zt: [
      { code: codesA[0], name: 'A一板', lianban: 1 },
      { code: codesA[1], name: 'A五板', lianban: 5 },
    ],
    zb: [{ code: codesA[2], name: 'A炸板' }],
  },
  marketSweep: { rows: sweepRows },
}, { marginRows });
const a3 = r3.industries.find((x) => x.industryFull === indA);
eq(a3.ztN, 2, '涨停 2 家');
eq(a3.zbN, 1, '炸板 1 家');
eq(a3.maxLb, 5, '最高 5 板');
eq(a3.factors.length, 5, '五因子构成');

console.log(`\n===== ${pass} passed, ${fail} failed =====`);
process.exit(fail ? 1 : 0);
