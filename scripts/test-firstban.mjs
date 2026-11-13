// 首板优选单测：node scripts/test-firstban.mjs
import { buildFirstBanPicks } from '../server/src/firstban.js';

let pass = 0, fail = 0;
function eq(actual, expected, label) {
  if (actual === expected) { pass++; console.log(`  ok   ${label} => ${actual}`); }
  else { fail++; console.log(`  FAIL ${label} => got "${actual}", want "${expected}"`); }
}

const zt = (code, name, opts = {}) => ({
  code, name, lianban: 1, industry: opts.industry || '算力AI',
  firstSeal: opts.firstSeal || '09:40', sealFund: opts.sealFund ?? 8e7,
  zhaCount: opts.zhaCount ?? 0, turnover: opts.turnover ?? 8, floatCap: opts.floatCap ?? 60e8,
});

console.log('\n[1] 空池不炸');
const r0 = buildFirstBanPicks({ pools: { zt: [], zb: [], prevZt: [] } });
eq(r0.top.length, 0, '空池 → Top 为空');
eq(r0.firstBanTotal, 0, '首板总数 0');
eq(r0.note.includes('无评分'), true, '提示宁缺毋滥');

console.log('\n[2] 高质量首板进 Top（早封+大封单+未炸板+热门题材+多只涨停）');
const r1 = buildFirstBanPicks({
  pools: {
    zt: [
      zt('001', '优质首板', { firstSeal: '09:28', sealFund: 1.5e8, zhaCount: 0, turnover: 8, floatCap: 60e8 }),
      zt('002', '同题材二', { firstSeal: '09:45', sealFund: 6e7 }),
      zt('003', '同题材三', { firstSeal: '09:50', sealFund: 5e7 }),
      zt('004', '同题材四', { firstSeal: '10:05', sealFund: 4e7 }),
      zt('005', '同题材五', { firstSeal: '10:20', sealFund: 3e7 }),
    ],
    zb: [],
    prevZt: [],
  },
});
eq(r1.firstBanTotal, 5, '5 只首板');
eq(r1.top.length > 0, true, '有精选');
eq(r1.top[0].name, '优质首板', '评分最高的是优质首板');
eq(r1.top[0].score >= 90, true, '高分（早封25+封单20+封流比12+换手8+市值8+未炸板10+题材12+基础40）');
eq(r1.top[0].reasons.some((x) => x.includes('早盘急封')), true, '早封理由');
eq(r1.top[0].reasons.some((x) => x.includes('最热方向')), true, '题材热度理由');

console.log('\n[3] Top 最多 3 只');
const many = [];
for (let i = 0; i < 10; i++) many.push(zt('01' + i, '优质' + i, { firstSeal: '09:35', sealFund: 1.2e8 }));
const r2 = buildFirstBanPicks({ pools: { zt: many, zb: [], prevZt: [] } });
eq(r2.top.length, 3, '10 只高分首板只推 3 只');
eq(r2.all.length, 8, '完整排序上限 8 只');

console.log('\n[4] ST 与高位板被排除');
const r3 = buildFirstBanPicks({
  pools: {
    zt: [
      { ...zt('101', 'ST妖股'), name: 'ST某某' },
      { ...zt('102', '三连板'), lianban: 3 },
      zt('103', '正常首板'),
    ],
    zb: [],
    prevZt: [],
  },
});
eq(r3.firstBanTotal, 1, 'ST 和高位板排除，只留 1 只首板');

console.log('\n[5] 分歧题材扣分（题材内 2 只炸板 + 3 板高位 → 分歧，首板候选连带扣分）');
const r4 = buildFirstBanPicks({
  pools: {
    zt: [
      zt('201', '分歧题材首板', { industry: '算力AI', firstSeal: '09:40', sealFund: 5e7 }),
      { code: '202', name: '高位三板', lianban: 3, industry: '算力AI', firstSeal: '09:30', sealFund: 8e7, zhaCount: 0, turnover: 10, floatCap: 50e8 },
    ],
    zb: [
      { code: '203', name: '炸板一', industry: '算力AI', zhaCount: 2, lianban: 0 },
      { code: '204', name: '炸板二', industry: '算力AI', zhaCount: 1, lianban: 0 },
    ],
    prevZt: [],
  },
});
eq(r4.all[0].phase, '分歧', '题材判定分歧');
eq(r4.all[0].reasons.some((x) => x.includes('分歧')), true, '分歧扣分理由');

console.log('\n[6] 尾盘烂板低分（首封 14:50 无时间分）');
const r5 = buildFirstBanPicks({
  pools: {
    zt: [zt('301', '尾盘板', { firstSeal: '14:50', sealFund: 1e7, turnover: 2, floatCap: 20e8 })],
    zb: [],
    prevZt: [],
  },
});
eq(r5.top.length, 0, '尾盘烂板进不了 Top');
eq(r5.all[0].score < 60, true, '评分低于精选线');

console.log(`\n===== ${pass} passed, ${fail} failed =====`);
process.exit(fail ? 1 : 0);
