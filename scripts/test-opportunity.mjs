// 今日机会榜单测：node scripts/test-opportunity.mjs
import { buildOpportunity } from '../server/src/opportunity.js';

let pass = 0, fail = 0;
function eq(actual, expected, label) {
  if (actual === expected) { pass++; console.log(`  ok   ${label} => ${actual}`); }
  else { fail++; console.log(`  FAIL ${label} => got "${actual}", want "${expected}"}`); }
}
function truthy(c, label) {
  if (c) { pass++; console.log(`  ok   ${label}`); }
  else { fail++; console.log(`  FAIL ${label}`); }
}

const zt = (code, name, lianban, industry, sealFund = 1e8) =>
  ({ code, name, lianban, industry, sealFund, floatCap: 60e8, firstSeal: '09:40:00', zhaCount: 0, turnover: 8 });

const mkState = (pools) => ({
  tradingDay: '20261029',
  tick: {
    ztCount: pools.zt.length, dtCount: 0, zbCount: 0, zhaRate: 0, maxLianban: 4, lianbanDist: {},
    indices: [], env: { total: 60, label: '轻仓试错', advice: 'x', parts: [], level: 'warm' },
    amount2m: 1e12, advancers: 2000, decliners: 1000, flat: 0, cycleStage: '发酵',
  },
  pools, marketSweep: null, sentiment: null, sectors: null,
});

const pools = {
  zt: [
    zt('001', '算力龙一', 4, '算力', 3e8),
    zt('002', '算力首板A', 1, '算力', 8e7),
    zt('003', '算力首板B', 1, '算力', 6e7),
    zt('004', '机器人板', 2, '机器人', 7e7),
  ],
  zb: [],
  prevZt: [],
};

console.log('\n[1] 空数据不炸');
{
  const r = buildOpportunity(mkState({ zt: [], zb: [], prevZt: [] }), null);
  eq(r.ok, false, '无候选 → ok=false');
  eq(r.mode, 'preview', '无竞价 → 预演口径');
  truthy(typeof r.note === 'string' && r.note.length > 5, '有口径说明');
}

console.log('\n[2] 竞价强票入榜 + 竞价验证 + 买入提示');
{
  const auction = {
    mode: 'auction',
    rows: [
      { code: '001', name: '算力龙一', gap: 9.5, direction: '算力', lianban: 4, amount: 5e7, sealFund: 3e8 },
      { code: '002', name: '算力首板A', gap: 3.5, direction: '算力', lianban: 1, amount: 3e7 },
      { code: '009', 'name': '算力新股C', gap: 2.5, direction: '算力', lianban: 1, amount: 2e7 },
    ].map((r) => ({ score: 70, reasons: [], ...r })),
    directions: [
      { direction: '算力', count: 5, strength: 300, avgGap: 3.2, amount: 1e8, top: '算力龙一', topCode: '001' },
      { direction: '机器人', count: 2, strength: 120, avgGap: 1.5, amount: 3e7, top: '机器人板', topCode: '004' },
    ],
  };
  const r = buildOpportunity(mkState(pools), auction);
  truthy(r.ok, '有榜单');
  truthy(r.list.length >= 3, '多来源候选入榜');
  eq(r.mode, 'auction', '竞价口径');

  const a = r.list.find((x) => x.code === '009');
  truthy(!!a, '竞价强票（非涨停池）也入榜');
  if (a) {
    eq(a.verified, true, '方向在竞价中 → 已验证');
    truthy(a.reasons.some((x) => x.includes('竞价验证')), '理由含竞价验证');
    eq(a.auctionGap, 2.5, '带竞价高开');
    truthy(a.buy.buy.includes('回踩分时均价'), '高开2%+ → 回踩买入提示');
    truthy(a.sources.includes('竞价强票'), '来源标注');
  }

  const chief = r.list.find((x) => x.code === '001');
  truthy(!!chief, '涨停池龙头在榜');
  if (chief) {
    truthy(chief.buy.buy.includes('一字'), '一字 → 排队意义不大提示');
    truthy(chief.reasons.some((x) => x.includes('一字')), '理由点名一字');
  }

  // 首板A 同时来自首板优选 + 竞价强票 → 合并去重
  const merged = r.list.find((x) => x.code === '002');
  truthy(!!merged, '合并票在榜');
  if (merged) {
    truthy(merged.sources.includes('首板优选'), '来源1=首板优选');
    truthy(merged.sources.includes('竞价强票'), '来源2=竞价强票');
    eq(r.list.filter((x) => x.code === '002').length, 1, '同票不重复');
  }

  // 排序
  truthy(r.list.every((x, i, arr) => i === 0 || arr[i - 1].score >= x.score), '按机会分降序');
  // 主线加成（复盘 go 方向）
  truthy(Array.isArray(r.planDirs), '带昨日复盘主线');
  if (r.planDirs.some((d) => d.direction === '算力')) {
    truthy(chief.reasons.some((x) => x.includes('昨日复盘主线')), '主线方向候选带加成理由');
  }
}

console.log('\n[3] 盘前预演：无竞价数据 → 提示竞价后验证');
{
  const r = buildOpportunity(mkState(pools), null);
  const a = r.list.find((x) => x.code === '002');
  truthy(!!a, '首板优选候选入榜');
  if (a) {
    eq(a.verified, false, '未验证');
    eq(a.auctionGap, null, '无竞价高开');
    truthy(a.buy.buy.includes('竞价后验证'), '买入提示=竞价后验证');
  }
}

console.log('\n[4] 双创 20% 口径不影响机会榜（只影响封板候选，这里防回归）');
{
  const auction = {
    mode: 'auction',
    rows: [{ code: '301', name: '创业板C', gap: 8.5, direction: '算力', lianban: 1, amount: 2e7, score: 70, reasons: [] }],
    directions: [{ direction: '算力', count: 5, strength: 300, avgGap: 3.2, amount: 1e8 }],
  };
  const r = buildOpportunity(mkState(pools), auction);
  const c = r.list.find((x) => x.code === '301');
  truthy(!!c, '创业板候选入榜');
  if (c) truthy(c.reasons.some((x) => x.includes('一字')), '双创高开8.5%按20%板不算一字（仍有承接分）');
}

console.log(`\n===== ${pass} passed, ${fail} failed =====`);
process.exit(fail ? 1 : 0);
