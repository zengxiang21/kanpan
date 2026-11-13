// 连板候选单测：node scripts/test-lianban.mjs
import { buildLianbanPicks } from '../server/src/lianban.js';

let pass = 0, fail = 0;
function eq(actual, expected, label) {
  if (actual === expected) { pass++; console.log(`  ok   ${label} => ${actual}`); }
  else { fail++; console.log(`  FAIL ${label} => got "${actual}", want "${expected}"`); }
}

const zt = (code, name, lianban, opts = {}) => ({
  code, name, lianban, industry: opts.industry || '算力AI',
  firstSeal: opts.firstSeal || '09:35', sealFund: opts.sealFund ?? 8e7,
  zhaCount: opts.zhaCount ?? 0, turnover: opts.turnover ?? 6, floatCap: opts.floatCap ?? 60e8,
  price: 20, pct: 10, amount: 5e8,
});

console.log('\n[1] 空池不炸');
const empty = buildLianbanPicks({ pools: { zt: [], zb: [], prevZt: [] } });
eq(empty.oneToTwo.length, 0, '空涨停池 → 一进二为空');
eq(empty.note.includes('无达标'), true, '提示无达标');

console.log('\n[2] 一进二：首封早 + 封单大 + 板块 5 板带队 → 高分');
const r2 = buildLianbanPicks({
  pools: {
    zt: [
      zt('001001', '优质首板', 1, { firstSeal: '09:35', sealFund: 1.2e8, zhaCount: 0, turnover: 6 }),
      zt('001002', '空间龙头', 5, { firstSeal: '09:30', sealFund: 2e8 }),
      zt('001003', '跟风二板', 2, { firstSeal: '09:40' }),
    ],
    prevZt: [],
  },
});
eq(r2.oneToTwo.length, 1, '只有 1 只首板候选');
eq(r2.oneToTwo[0].name, '优质首板', '优质首板入选');
eq(r2.oneToTwo[0].score >= 80, true, '高分（早封+大封单+板块高度）');
eq(r2.oneToTwo[0].reasons.some((x) => x.includes('5 板龙头带队')), true, '板块高度理由');
eq(r2.oneToTwo[0].kind, '一进二', '类型标记');
eq(r2.highPos.length, 1, '高位晋级：5板不参评（只收2-4板），仅2板入选');
eq(r2.highPos.every((x) => x.lianban >= 2 && x.lianban <= 4), true, '高位组只含 2-4 板');

console.log('\n[3] 一进二排除 ST 与尾盘烂板');
const r3 = buildLianbanPicks({
  pools: {
    zt: [
      zt('002001', 'ST妖股', 1, { firstSeal: '09:35' }),
      zt('002002', '尾盘板', 1, { firstSeal: '14:50', sealFund: 5e6 }),
    ],
    prevZt: [],
  },
});
eq(r3.oneToTwo.some((x) => x.name === 'ST妖股'), false, 'ST 被排除');
const wan = r3.oneToTwo.find((x) => x.name === '尾盘板');
eq(wan != null && wan.score < 70, true, '尾盘封板+薄封单 → 低分（<70）');

console.log('\n[4] 弱转强：炸板回封');
const r4 = buildLianbanPicks({
  pools: {
    zt: [
      zt('003001', '回封票', 2, { zhaCount: 2, firstSeal: '10:10', sealFund: 6e7 }),
      zt('003002', '回封首板', 1, { zhaCount: 1, firstSeal: '10:20', sealFund: 4e7 }),
    ],
    prevZt: [],
  },
});
eq(r4.reversal.length, 2, '两只炸板回封都入选');
eq(r4.reversal.every((x) => x.kind === '炸板回封'), true, '类型=炸板回封');
eq(r4.reversal[0].reasons.some((x) => x.includes('炸板')), true, '炸板理由');

console.log('\n[5] 弱转强：断板反包（昨日涨停今日未板但走强）');
const r5 = buildLianbanPicks({
  pools: {
    zt: [],
    prevZt: [{ code: '004001', name: '断板票', lianban: 3, industry: '算力AI' }, { code: '004002', name: '弱断板', lianban: 2, industry: '机器人' }],
  },
  marketSweep: {
    rows: [
      { code: '004001', name: '断板票', pct: 7.5, turnover: 8, floatCap: 50e8 },
      { code: '004002', name: '弱断板', pct: 2.1, turnover: 5, floatCap: 40e8 }, // 涨幅不足 5% 不算
    ],
  },
});
eq(r5.reversal.length, 1, '只有反包势头强的入选');
eq(r5.reversal[0].kind, '断板反包', '类型=断板反包');
eq(r5.reversal[0].reasons.some((x) => x.includes('反包')), true, '反包理由');

console.log('\n[6] 今日仍涨停的不重复进反包组');
const r6 = buildLianbanPicks({
  pools: {
    zt: [zt('005001', '仍涨停', 4, { zhaCount: 0 })],
    prevZt: [{ code: '005001', name: '仍涨停', lianban: 3, industry: '算力AI' }],
  },
  marketSweep: { rows: [{ code: '005001', pct: 10, turnover: 6, floatCap: 50e8 }] },
});
eq(r6.reversal.some((x) => x.code === '005001'), false, '今日涨停不重复进反包');

console.log('\n[7] 评分阈值与数量上限');
const many = [];
for (let i = 0; i < 12; i++) many.push(zt('006' + String(100 + i), '首板' + i, 1, { firstSeal: '09:35', sealFund: 1.5e8 }));
const r7 = buildLianbanPicks({ pools: { zt: many, prevZt: [] } });
eq(r7.oneToTwo.length, 6, '一进二上限 6 只');
eq(r7.oneToTwo.every((x) => x.score >= 55), true, '全部达标（>=55）');

console.log('\n[8] 最强方向统计');
eq(r2.industryTop[0].industry, '算力AI', '榜一方向=算力AI');
eq(r2.industryTop[0].count, 3, '算力AI 3 家涨停');
eq(r2.industryTop[0].maxLianban, 5, '最高 5 板');

console.log(`\n===== ${pass} passed, ${fail} failed =====`);
process.exit(fail ? 1 : 0);
