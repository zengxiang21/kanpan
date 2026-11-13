// 封板候选单测：node scripts/test-sealup.mjs
import { buildSealupCandidates } from '../server/src/sealup.js';

let pass = 0, fail = 0;
function eq(actual, expected, label) {
  if (actual === expected) { pass++; console.log(`  ok   ${label} => ${actual}`); }
  else { fail++; console.log(`  FAIL ${label} => got "${actual}", want "${expected}"}`); }
}
function truthy(c, label) {
  if (c) { pass++; console.log(`  ok   ${label}`); }
  else { fail++; console.log(`  FAIL ${label}`); }
}

const sw = (code, name, pct, opts = {}) => ({
  code, name, price: 10, pct,
  volRatio: opts.volRatio ?? 3, turnover: opts.turnover ?? 8, floatCap: opts.floatCap ?? 60e8,
  industry: opts.industry || '算力',
});

const mkState = (sweep, pools = {}) => ({
  tradingDay: '20261029',
  pools: { zt: pools.zt || [], zb: pools.zb || [], prevZt: pools.prevZt || [] },
  marketSweep: { rows: sweep },
});

console.log('\n[1] 空数据不炸');
{
  const r = buildSealupCandidates(mkState([]));
  eq(r.ok, false, '无候选 → ok=false');
  eq(r.list.length, 0, '空列表');
  truthy(typeof r.note === 'string', '有口径说明');
}

console.log('\n[2] 涨幅区过滤（主板 6-10% / 双创 12-20%）+ 已板排除');
{
  const r = buildSealupCandidates(mkState([
    sw('600001', '没兴趣', 5.9),          // 主板未进冲板区
    sw('600002', '主板冲板', 7.5),        // ✓
    sw('600003', '主板临门', 9.8),        // ✓ 且距涨停近
    sw('600004', '已涨停', 10),           // sweep 里 >=10 排除
    sw('300001', '双创未进', 11),         // 双创 12% 才进
    sw('300002', '双创冲板', 15),         // ✓
    sw('688001', '科创冲板', 18),         // ✓
  ]));
  const names = r.list.map((x) => x.name);
  truthy(!names.includes('没兴趣'), '主板 5.9% 过滤');
  truthy(!names.includes('双创未进'), '双创 11% 过滤');
  truthy(!names.includes('已涨停'), '已涨停过滤');
  truthy(names.includes('主板冲板') && names.includes('主板临门'), '主板冲板区入列');
  truthy(names.includes('双创冲板') && names.includes('科创冲板'), '双创冲板区入列');
  eq(r.list.find((x) => x.name === '主板临门').limitPct, 10, '主板限价 10%');
  eq(r.list.find((x) => x.name === '双创冲板').limitPct, 20, '双创限价 20%');
  eq(r.list.find((x) => x.name === '主板临门').toLimitPct, 0.2, '距涨停 0.2%');
}

console.log('\n[3] 已封板票（涨停池）排除');
{
  const r = buildSealupCandidates(mkState(
    [sw('600001', '已板票', 8), sw('600002', '冲板票', 8)],
    { zt: [{ code: '600001', name: '已板票', industry: '算力', lianban: 1 }] },
  ));
  eq(r.list.some((x) => x.code === '600001'), false, '涨停池内不列为候选');
  eq(r.list.some((x) => x.code === '600002'), true, '未板票入列');
}

console.log('\n[3b] ST 股排除（风险警示权限 + 主板 5% 板口径）');
{
  const r = buildSealupCandidates(mkState([
    sw('600001', 'ST豆神', 8),
    sw('600002', '*ST开元', 8),
    sw('600003', '正常票', 8),
  ]));
  eq(r.list.some((x) => x.name.includes('ST')), false, 'ST/*ST 全部排除');
  eq(r.list.length, 1, '只剩正常票');
}

console.log('\n[4] 板块效应：同行业有高度板 → 强加分');
{
  const r = buildSealupCandidates(mkState(
    [sw('600001', '有高度板加持', 8)],
    { zt: [
      { code: '600101', name: '高度板', industry: '算力', lianban: 4 },
      { code: '600102', name: '跟风', industry: '算力', lianban: 1 },
    ] },
  ));
  const c = r.list[0];
  eq(c.indMaxLb, 4, '透出行业最高板');
  eq(c.indZtCount, 2, '透出行业涨停家数');
  truthy(c.reasons.some((x) => x.includes('高度板')), '理由含板块效应');
}

console.log('\n[5] 大单持续买入 + 分时均价位置');
{
  const r = buildSealupCandidates(mkState([sw('600001', '大单扫货', 8)]), {
    bigorder: { stocks: [{ code: '600001', verdict: 'bigbuy2', streak: 4, vwapRel: 'above' }] },
  });
  const c = r.list[0];
  eq(c.bigOrder, 'bigbuy2', '大单状态透出');
  eq(c.streak, 4, '持续分钟数透出');
  truthy(c.reasons.some((x) => x.includes('持续扫货')), '理由含持续扫货');
  truthy(c.reasons.some((x) => x.includes('站上分时均价')), '理由含均价位置');

  const r2 = buildSealupCandidates(mkState([sw('600002', '均价下方', 8)]), {
    bigorder: { stocks: [{ code: '600002', verdict: 'bigbuy', streak: 0, vwapRel: 'below' }] },
  });
  const c2 = r2.list[0];
  truthy(c2.risks.some((x) => x.includes('分时均价下方')), '均价下方 → 风险提示');
}

console.log('\n[6] 防坑：换手过大/微盘/炸板基因');
{
  const r = buildSealupCandidates(mkState([
    sw('600001', '分歧大', 8, { turnover: 30 }),
    sw('600002', '微盘票', 8, { floatCap: 12e8 }),
    sw('600003', '昨炸票', 8),
  ], { zb: [{ code: '600003', name: '昨炸票', industry: '算力' }] }));
  truthy(r.list.find((x) => x.name === '分歧大').risks.some((x) => x.includes('分歧')), '换手 30% → 分歧风险');
  truthy(r.list.find((x) => x.name === '微盘票').risks.some((x) => x.includes('微盘')), '流通 <20亿 → 微盘风险');
  truthy(r.list.find((x) => x.name === '昨炸票').risks.some((x) => x.includes('炸板基因')), '昨日炸板 → 基因风险');
}

console.log('\n[7] 排序 + 买入分层');
{
  const r = buildSealupCandidates(mkState([
    sw('600001', '强候选', 9.5, { volRatio: 8, turnover: 10 }),
    sw('600002', '半路票', 7.5, { volRatio: 2.5, turnover: 6 }),
    sw('600003', '观察票', 6.2, { volRatio: 1, turnover: 2, floatCap: 500e8 }),
  ], { zt: [{ code: '600101', name: '高度板', industry: '算力', lianban: 5 }] }), {
    bigorder: { stocks: [{ code: '600001', verdict: 'bigbuy2', streak: 3, vwapRel: 'above' }] },
  });
  truthy(r.list.every((x, i, a) => i === 0 || a[i - 1].score >= x.score), '按分降序');
  eq(r.list[0].name, '强候选', '强候选第一');
  truthy(r.list[0].buy.includes('排队'), '≥80分 → 排队打板提示');
  truthy(r.list[1].buy.includes('半路'), '60-80 → 半路提示');
  truthy(r.list[2].buy.includes('观察'), '<60 → 观察提示');
}

console.log('\n[8] topN 限制');
{
  const many = Array.from({ length: 12 }, (_, i) => sw('6000' + String(10 + i), '票' + i, 8));
  const r = buildSealupCandidates(mkState(many), { topN: 6 });
  eq(r.list.length, 6, '默认 6 只上限');
  eq(r.scanned, 12, '透出扫描总数');
}

console.log(`\n===== ${pass} passed, ${fail} failed =====`);
process.exit(fail ? 1 : 0);
