// 盘前首板优选计划 + 竞价后最强板块验证 单测：node scripts/test-firstbanplan.mjs
import { buildFirstBanPlan, deriveAuctionStrongest } from '../server/src/firstbanplan.js';
import { buildFirstBanPicks } from '../server/src/firstban.js';

let pass = 0, fail = 0;
function eq(actual, expected, label) {
  if (actual === expected) { pass++; console.log(`  ok   ${label} => ${actual}`); }
  else { fail++; console.log(`  FAIL ${label} => got "${actual}", want "${expected}"}`); }
}

const zt = (code, name, opts = {}) => ({
  code, name, lianban: opts.lianban ?? 1, industry: opts.industry || '算力AI',
  firstSeal: opts.firstSeal || '09:40', sealFund: opts.sealFund ?? 8e7,
  zhaCount: opts.zhaCount ?? 0, turnover: opts.turnover ?? 8, floatCap: opts.floatCap ?? 60e8,
});

console.log('\n[1] 空池不炸');
const r0 = buildFirstBanPlan({ pools: { zt: [], zb: [], prevZt: [] } });
eq(r0.directions.length, 0, '空池 → 无方向');
eq(r0.firstBanTotal, 0, '首板总数 0');
eq(r0.note.includes('无法生成'), true, '提示无法生成');
const c0 = deriveAuctionStrongest(r0, { directions: [], mode: 'preview' });
eq(c0.ok, false, '无计划 → 无最强');
eq(c0.advice.includes('预演'), true, '预演口径提示');

console.log('\n[2] 3 个方向 × 每方向 3 只，按方向分排序');
const r1 = buildFirstBanPlan({
  pools: {
    zt: [
      // 算力AI：5 只首板（最热）
      ...['001', '002', '003', '004', '005'].map((c, i) =>
        zt(c, '算力' + i, { industry: '算力AI', firstSeal: '09:35', sealFund: 1.2e8, zhaCount: 0, turnover: 8 })),
      // 机器人：4 只首板
      ...['101', '102', '103', '104'].map((c, i) =>
        zt(c, '机器人' + i, { industry: '机器人', firstSeal: '09:45', sealFund: 7e7, zhaCount: 0 })),
      // 半导体：3 只首板（质量一般）
      ...['201', '202', '203'].map((c, i) =>
        zt(c, '半导体' + i, { industry: '半导体', firstSeal: '10:30', sealFund: 3e7, zhaCount: 1 })),
      // 锂电：只 1 只首板（应被挤出前三方向）
      zt('301', '锂电独苗', { industry: '锂电', firstSeal: '13:30', sealFund: 2e7 }),
    ],
    zb: [],
    prevZt: [],
  },
});
eq(r1.directions.length, 3, '恰好 3 个方向');
eq(r1.directions[0].industry, '算力AI', '最热方向排第一');
eq(r1.directions.every((d) => d.stocks.length <= 3), true, '每方向最多 3 只');
eq(r1.directions[0].stocks.length, 3, '第一方向 3 只弹药');
eq(r1.directions[0].stocks.every((s) => s.score > 0 && s.reasons.length > 0), true, '股票带评分与理由');
eq(r1.firstBanTotal, 13, '首板总数 13');
eq(r1.directions.map((d) => d.industry).includes('锂电'), false, '单票方向被挤出');

console.log('\n[3] 方向内按分数降序、Top3 截断');
const dir0 = r1.directions[0].stocks.map((s) => s.score);
eq(dir0.every((v, i) => i === 0 || dir0[i - 1] >= v), true, '方向内降序');

console.log('\n[4] 不足 3 个方向时放宽（只有 2 个行业有首板）');
const r2 = buildFirstBanPlan({
  pools: {
    zt: [
      zt('001', '算力一', { industry: '算力AI' }),
      zt('101', '机器人一', { industry: '机器人' }),
    ],
    zb: [],
    prevZt: [],
  },
});
eq(r2.directions.length, 2, '只有 2 个方向也给出');
eq(r2.directions.every((d) => d.stocks.length === 1), true, '单票方向保留');

console.log('\n[5] 竞价验证：计划方向在竞价中最强 → 只打它');
const plan = r1;
const auctionLive = {
  mode: 'auction',
  directions: [
    { direction: '机器人', count: 4, avgGap: 4.2, strength: 210, top: '机器人龙头', topCode: '101', amount: 3e8 },
    { direction: '算力AI', count: 5, avgGap: 1.5, strength: 90, top: '算力龙头', topCode: '001', amount: 2e8 },
    { direction: '新方向X', count: 3, avgGap: 6.0, strength: 260, top: 'X龙头', topCode: '901', amount: 4e8 },
  ],
};
const c1 = deriveAuctionStrongest(plan, auctionLive);
eq(c1.ok, true, '有最强');
eq(c1.strongest.industry, '机器人', '竞价强度最高的是机器人');
eq(c1.strongest.auction.count, 4, '带竞价家数');
eq(c1.verifications.find((v) => v.industry === '算力AI').strong, false, '算力强度不足不算强');
eq(c1.verifications.find((v) => v.industry === '半导体').auction, null, '未出现方向 auction=null');
eq(c1.outside.direction, '新方向X', '计划外新方向被提示');
eq(c1.advice.includes('只打这个方向'), true, '建议只打最强方向');
eq(c1.advice.includes('机器人'), true, '建议点名方向');

console.log('\n[6] 竞价验证：三方向全部未出现 → 不打');
const c2 = deriveAuctionStrongest(plan, {
  mode: 'auction',
  directions: [{ direction: '无关方向', count: 2, avgGap: 1.0, strength: 60, top: '无', topCode: null }],
});
eq(c2.ok, false, '无验证 → 不打');
eq(c2.advice.includes('不强行打板'), true, '建议放弃');
eq(c2.advice.includes('替补'), true, '给出替补方向提示');

console.log('\n[7] 预演模式不出最强结论');
const c3 = deriveAuctionStrongest(plan, {
  mode: 'preview',
  directions: [{ direction: '算力AI', count: 5, avgGap: 2.0, strength: 150, top: '算力龙头', topCode: '001' }],
});
eq(c3.mode, 'preview', '模式透传');
eq(c3.advice.includes('预演'), true, '预演提示');

console.log('\n[8] 与 firstban 当日口径一致（共用 scoreFirstBan，同池同上下文）');
const sharedPools = {
  zt: [
    ...['001', '002', '003', '004', '005'].map((c, i) =>
      zt(c, '算力' + i, { industry: '算力AI', firstSeal: '09:35', sealFund: 1.2e8, zhaCount: 0, turnover: 8 })),
  ],
  zb: [],
  prevZt: [],
};
const planShared = buildFirstBanPlan({ pools: sharedPools });
const pickShared = buildFirstBanPicks({ pools: sharedPools });
const code0 = planShared.directions[0].stocks[0].code;
const same = pickShared.all.find((x) => x.code === code0);
eq(same.score, planShared.directions[0].stocks[0].score, '同一只票两模块评分一致');

console.log(`\n===== ${pass} passed, ${fail} failed =====`);
process.exit(fail ? 1 : 0);
