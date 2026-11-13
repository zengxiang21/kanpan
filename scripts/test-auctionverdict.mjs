// 竞价结论单测：node scripts/test-auctionverdict.mjs
// 基准动态取自真实存档（auctionstore 近5日有金额的存档中位数），
//  mock 金额按基准×1.5 / ×1.0 / ×0.5 构造，存档增减都不影响判定。
import { buildAuctionVerdict, auctionEnergy } from '../server/src/auctionverdict.js';

let pass = 0, fail = 0;
function eq(actual, expected, label) {
  if (actual === expected) { pass++; console.log(`  ok   ${label} => ${actual}`); }
  else { fail++; console.log(`  FAIL ${label} => got "${actual}", want "${expected}"`); }
}
function skip(label) { console.log(`  skip ${label}（无历史基准）`); }

// 探一次基准（total=1 的探针，只取 base）
const base = auctionEnergy(null, [{ amount: 1 }], '20990101').base;
console.log(`\n[基准] 近5日竞价候选总额中位数 = ${base == null ? '无' : (base / 1e8).toFixed(1) + ' 亿'}`);

const row = (code, name, gap, amount, direction, lianban, sealFund, lhb) => ({
  code, name, gap, amount, direction, lianban, sealFund, lhb, score: 80, reasons: [],
});

const dirs = [
  { direction: '算力', count: 5, strength: 320, avgGap: 4.2, amount: 3e8, top: '龙头A', topCode: '001001' },
  { direction: '机器人', count: 3, strength: 210, avgGap: 3.1, amount: 1.5e8, top: '龙头B', topCode: '001002' },
];

const hotState = { tradingDay: '20990101', tick: { env: { level: 'hot' } }, pools: { prevZt: [], zb: [] } };
const B = base || 3.23e10; // 无基准时用 323 亿兜底构造（量能标签会是无历史基准，结论走其他分支）

console.log('\n[1] 无候选数据');
const empty = buildAuctionVerdict(hotState, { rows: [], directions: [] });
eq(empty.ok, false, '空 rows → ok=false');

console.log('\n[2] 放量 + 方向集中 + 环境 hot → 可出手');
const big = buildAuctionVerdict(hotState, {
  rows: [
    row('001001', '龙头A', 4.5, B * 0.7, '算力', 3, 8e7, true),
    row('001002', '龙头B', 3.2, B * 0.5, '机器人', 2, null, false),
    row('001003', '跟风C', 6.1, B * 0.3, '算力', 1, null, false),
  ],
  directions: dirs, mode: 'auction',
}, '20990101');
eq(big.ok, true, '有数据 → ok=true');
if (base != null) {
  eq(big.energy.label, '放量', '量能判定放量（1.5x 基准）');
  eq(big.act, '可出手', '放量+集中+hot → 可出手');
} else skip('量能标签/出手结论');
eq(big.topDirs.length, 2, '最强方向取 Top2');
eq(big.topDirs[0].direction, '算力', '榜一方向=算力');
eq(big.picks.length, 3, '推荐票数量=候选数');
eq(big.picks[0].name, '龙头A', '评分最高=龙头A（3板+封单+龙虎榜+最强方向）');
eq(big.picks[0].reasons.length > 0, true, '推荐票带理由');
eq(big.picks.every((p, i, a) => i === 0 || a[i - 1].score >= p.score), true, '推荐票按分降序');

console.log('\n[3] 推荐票上限 5 只');
const many = buildAuctionVerdict(hotState, {
  rows: Array.from({ length: 9 }, (_, i) => row('00' + (1000 + i), '票' + i, 3 + i * 0.1, B * 0.1, '算力', 1, null, false)),
  directions: dirs, mode: 'auction',
}, '20990101');
eq(many.picks.length, 5, '9 候选只推 5 只');

console.log('\n[4] 缩量 → 观望（哪怕方向和环境都好）');
const small = buildAuctionVerdict(hotState, {
  rows: [row('001001', '龙头A', 4.5, B * 0.05, '算力', 3, 8e7, true)],
  directions: dirs, mode: 'auction',
}, '20990101');
if (base != null) {
  eq(small.energy.label, '缩量', '量能判定缩量（0.05x 基准）');
  eq(small.act, '观望', '缩量 → 观望为主');
} else skip('缩量分支');

console.log('\n[5] 方向分散 → 观望');
const sparse = buildAuctionVerdict(hotState, {
  rows: [row('001001', '票A', 3.0, B * 0.5, '算力', 1, null, false)],
  directions: [{ direction: '算力', count: 1, strength: 50, avgGap: 3, amount: B * 0.5, top: '票A' }],
  mode: 'auction',
}, '20990101');
eq(sparse.act, '观望', '方向不集中 → 观望');

console.log('\n[6] 弱转强识别（昨日涨停/炸板池今日竞价走强）');
const wts = buildAuctionVerdict({
  tradingDay: '20990101',
  tick: { env: { level: 'warm' } },
  pools: {
    prevZt: [{ code: '002001' }, { code: '002002' }],
    zb: [{ code: '002003' }],
  },
}, {
  rows: [
    row('002001', '昨涨A', 3.5, B * 0.4, '算力', 1, null, false),   // 昨日涨停 → 分歧转一致
    row('002002', '昨涨B', 1.2, B * 0.2, '算力', 1, null, false),   // 高开不足 2.5% → 不算
    row('002003', '昨炸A', 4.0, B * 0.25, '机器人', 1, null, false), // 昨日炸板 → 炸板修复
    row('002004', '无关C', 5.0, B * 0.15, '算力', 1, null, false),   // 不在池 → 不算
  ],
  directions: dirs, mode: 'auction',
}, '20990101');
eq(wts.weakToStrong.length, 2, '识别 2 只弱转强');
eq(wts.weakToStrong.some((w) => w.tag === '炸板修复'), true, '炸板池 → 炸板修复');
eq(wts.weakToStrong.some((w) => w.tag === '分歧转一致'), true, '昨涨池 → 分歧转一致');
if (base != null) eq(wts.act, '试错', '平量+集中+warm → 试错');

console.log('\n[7] 缺大盘环境不抛错');
const noEnv = buildAuctionVerdict({ tradingDay: '20990101', pools: {} }, {
  rows: [row('001001', '票A', 3.0, B * 0.5, '算力', 1, null, false)],
  directions: dirs, mode: 'auction',
}, '20990101');
eq(typeof noEnv.act, 'string', '无 env 也给出结论');

console.log('\n[8] 最强方向：龙头排序 + 可套利跟随（龙头自身不算套利，坑票排雷）');
{
  const st = { tradingDay: '20990101', tick: { env: { level: 'warm' } }, pools: { prevZt: [], zb: [] } };
  const r = buildAuctionVerdict(st, {
    rows: [
      row('001001', '算力龙一', 9.5, B * 0.5, '算力', 4, 3e8, false),    // 一字 4板 → 龙头
      row('001002', '算力龙二', 5.5, B * 0.2, '算力', 2, null, false),  // 2板 → 龙二（可买但属龙头位）
      row('001003', '算力跟风', 3.2, B * 0.15, '算力', 1, null, false), // 首板 → 套利
      row('001005', '算力跟风2', 2.5, B * 0.08, '算力', 1, null, false), // 首板 → 套利
      row('001004', '算力坑票', -2, B * 0.05, '算力', 1, null, false),  // 低开 → 排雷
    ],
    directions: dirs, mode: 'auction',
  }, '20990101');
  const d0 = r.topDirs[0];
  eq(d0.leaders.length, 2, '方向带 2 只龙头');
  eq(d0.leaders[0].name, '算力龙一', '龙头=4板高度最高');
  eq(d0.leaders[0].isYizi, true, '高开9.5%识别为一字（买不进）');
  eq(d0.leaders[0].lianban, 4, '龙头板数透出');
  eq(d0.leaders[1].name, '算力龙二', '龙二=2板');
  eq(d0.follows.length, 2, '2 只可套利');
  eq(d0.follows.every((f) => f.code !== '001001' && f.code !== '001002'), true, '套利不含龙头自身');
  eq(d0.follows.some((f) => f.name === '算力坑票'), false, '低开坑票被排雷');
  eq(d0.traps.some((t) => t.includes('算力坑票')), true, '排雷结果公示');
  eq(d0.follows.every((f, i, a) => i === 0 || a[i - 1].score >= f.score), true, '套利按强度降序');
  eq(d0.follows.every((f) => f.reasons.length > 0), true, '套利票带理由');
}

console.log(`\n===== ${pass} passed, ${fail} failed =====`);
process.exit(fail ? 1 : 0);

