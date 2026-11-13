// 集合竞价战法分组单测：node scripts/test-auctionstrategy.mjs
import { buildAuctionStrategies } from '../server/src/auctionstrategy.js';

let pass = 0, fail = 0;
function eq(actual, expected, label) {
  if (actual === expected) { pass++; console.log(`  ok   ${label} => ${actual}`); }
  else { fail++; console.log(`  FAIL ${label} => got "${actual}", want "${expected}"`); }
}

const state = {
  pools: {
    zb: [{ code: '003001' }, { code: '003002' }],        // 昨日炸板池
    prevZt: [{ code: '004001', lianban: 3 }, { code: '005001', lianban: 2 }], // 昨日涨停
    zt: [],
  },
};

const dirs = [
  { direction: '算力AI', count: 5, strength: 320, avgGap: 4.2, amount: 3e8, top: '龙头A' },
  { direction: '机器人', count: 3, strength: 210, avgGap: 3.1, amount: 1.5e8, top: '龙头B' },
];

const rows = [
  // 高开抢筹：算力AI + 高开4.5% + 量强度3.5% + 金额5000万 ✓
  { code: '001001', name: '抢筹票', gap: 4.5, auctionVolRatio: 0.035, amount: 5e7, lianban: null, direction: '算力AI' },
  // 高开但量不够（2%）→ 不进抢筹
  { code: '001002', name: '无量高开', gap: 5.0, auctionVolRatio: 0.02, amount: 6e7, lianban: null, direction: '算力AI' },
  // 高开+大量但非热点方向 → 不进抢筹
  { code: '001003', name: '冷门大量', gap: 4.0, auctionVolRatio: 0.04, amount: 8e7, lianban: null, direction: '银行' },
  // 金额不足2000万 → 不进抢筹
  { code: '001004', name: '小额抢筹', gap: 3.0, auctionVolRatio: 0.05, amount: 1.5e7, lianban: null, direction: '算力AI' },
  // 弱转强A：昨日炸板 + 高开3.2% + 量强度1.5% ✓
  { code: '003001', name: '炸板修复', gap: 3.2, auctionVolRatio: 0.015, amount: 4e7, lianban: null, direction: '机器人' },
  // 弱转强B：昨日3板断板反包 + 高开2.5% + 量强度2% ✓
  { code: '004001', name: '断板反包', gap: 2.5, auctionVolRatio: 0.02, amount: 5e7, lianban: 3, direction: '算力AI' },
  // 弱转强否：炸板股但高开不足2%
  { code: '003002', name: '弱修复', gap: 1.0, auctionVolRatio: 0.02, amount: 4e7, lianban: null, direction: '机器人' },
];

const oneWord = [
  { code: '006001', name: '死一字', gap: 10.0, amount: 2e6, volRatio: 0.002, lianban: 1, direction: '算力AI' },   // 撮合少 → 死一字
  { code: '006002', name: '开板一字', gap: 10.0, amount: 8e7, volRatio: 0.025, lianban: 2, direction: '算力AI' }, // 大量成交 → 开板一字
];

const weak = [
  { code: '004001b', name: '低开强势', gap: -2.5, amount: 3e7, volRatio: 0.01, lianban: 3, direction: '算力AI' },
  { code: '005001', name: '高开不足', gap: 0.5, amount: 2e7, volRatio: 0.008, lianban: 2, direction: '机器人' },
];

const auction = { mode: 'auction', rows, oneWord, weak, directions: dirs };
const r = buildAuctionStrategies(state, auction);

console.log('\n[1] 高开抢筹（热点+高开2-7%+量≥3%+金额≥2000万）');
eq(r.live, true, '竞价实时模式');
eq(r.groups.qiangchou.stocks.length, 1, '仅 1 只全条件达标');
eq(r.groups.qiangchou.stocks[0].name, '抢筹票', '抢筹票入选');
eq(r.groups.qiangchou.stocks[0].volPct, 3.5, '量强度透传 3.5%');
eq(r.groups.qiangchou.stocks[0].amountYi, 0.5, '金额 0.5 亿');
eq(r.groups.qiangchou.action, '开盘直接竞价买入，赌当日加速', '操作口径');

console.log('\n[2] 弱转强（昨日烂板/炸板 + 高开≥2% + 带量≥1%）');
eq(r.groups.ruanzhuanqiang.stocks.length, 2, '炸板修复 + 断板反包 2 只');
const rz = r.groups.ruanzhuanqiang.stocks;
eq(rz.some((x) => x.name === '炸板修复' && x.kind === '炸板修复'), true, 'zb池 → 炸板修复');
eq(rz.some((x) => x.name === '断板反包' && x.kind === '断板反包'), true, 'prevZt断板 → 断板反包');
eq(rz.some((x) => x.name === '弱修复'), false, '高开不足2% 不进弱转强');

console.log('\n[3] 一字防坑（死一字 vs 开板一字）');
eq(r.groups.oneWord.dead.length, 1, '死一字 1 只（撮合少买不进）');
eq(r.groups.oneWord.dead[0].name, '死一字', '死一字识别');
eq(r.groups.oneWord.open.length, 1, '开板一字 1 只（涨停价大量成交）');
eq(r.groups.oneWord.open[0].name, '开板一字', '开板一字识别');
eq(r.groups.oneWord.action.includes('别挂一字单'), true, '防坑操作口径');

console.log('\n[4] 竞价弱于预期（低开/高开不足1% → 剔除）');
eq(r.groups.weakExpect.stocks.length, 2, '2 只弱于预期');
const we = r.groups.weakExpect.stocks;
eq(we.some((x) => x.name === '低开强势' && x.kind === '低开'), true, '低开标记');
eq(we.some((x) => x.name === '高开不足' && x.kind === '高开不足'), true, '高开不足标记');
eq(we[0].name, '低开强势', '低开排最前（最弱）');

console.log('\n[5] 预演模式提示');
const r2 = buildAuctionStrategies(state, { mode: 'preview', rows: [], oneWord: [], weak: [], directions: [] });
eq(r2.live, false, '非竞价 → live=false');
eq(r2.note.includes('预演模式'), true, '预演提示语');

console.log('\n[6] 空数据不炸');
const r3 = buildAuctionStrategies({ pools: {} }, { mode: 'auction', rows: [], oneWord: [], weak: [], directions: [] });
eq(r3.groups.qiangchou.stocks.length, 0, '空竞价 → 各组为空');
eq(typeof r3.note, 'string', 'note 存在');

console.log(`\n===== ${pass} passed, ${fail} failed =====`);
process.exit(fail ? 1 : 0);
