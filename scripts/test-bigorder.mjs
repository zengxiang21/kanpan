// 大单监控单测：node scripts/test-bigorder.mjs
import { analyzeMinute } from '../server/src/bigorder.js';

let pass = 0, fail = 0;
function eq(actual, expected, label) {
  if (actual === expected) { pass++; console.log(`  ok   ${label} => ${actual}`); }
  else { fail++; console.log(`  FAIL ${label} => got "${actual}", want "${expected}"`); }
}

// 构造分钟点：前 6 分钟每分 100 手，最后一分钟 vol/price 可变
function mkPoints(lastVol, lastPrice, prevPrice = 10) {
  const pts = [];
  for (let i = 0; i < 6; i++) pts.push({ t: String(930 + i), price: 10, vol: 100, avg: 10 });
  pts.push({ t: '936', price: lastPrice, vol: lastVol, avg: prevPrice });
  return pts;
}

console.log('\n[1] 数据不足不判定');
eq(analyzeMinute(null), null, 'null → null');
eq(analyzeMinute([]), null, '空数组 → null');
eq(analyzeMinute(mkPoints(500, 10).slice(0, 5)), null, '点列不足 LOOKBACK+1 → null');

console.log('\n[2] 平静分钟（等量）');
const quiet = analyzeMinute(mkPoints(100, 10.02));
eq(quiet.verdict, 'quiet', '均量水平 → quiet');
eq(quiet.ratio, 1, 'ratio=1');

console.log('\n[3] 放量 + 上涨 = 主动买入大单');
const bb = analyzeMinute(mkPoints(400, 10.2));
eq(bb.verdict, 'bigbuy', '4 倍量 + 涨 2% → bigbuy');
eq(bb.ratio, 4, 'ratio=4');
eq(bb.chg, 2, '分钟涨幅 2%');

console.log('\n[4] 放量 + 下跌 = 主动卖出大单');
const bs = analyzeMinute(mkPoints(500, 9.7));
eq(bs.verdict, 'bigsell', '5 倍量 + 跌 3% → bigsell');

console.log('\n[5] 放量但价格平 = 仅放量（无方向）');
const vol = analyzeMinute(mkPoints(350, 10.01));
eq(vol.verdict, 'vol', '3.5 倍量 + 微涨 0.1% → vol（未达 0.8% 阈值）');

console.log('\n[6] 量不够大不算大单（哪怕涨幅大）');
const small = analyzeMinute(mkPoints(250, 10.5));
eq(small.verdict, 'quiet', '2.5 倍量 + 涨 5% → quiet（量未到 3 倍阈值）');

console.log('\n[7] 均量含 0 值过滤 + vwap 透传');
const pts = mkPoints(300, 10.15);
pts[2] = { t: '932', price: 10, vol: 0, avg: 10 }; // 中途停牌/无成交分钟
const f = analyzeMinute(pts);
eq(f.verdict, 'bigbuy', '过滤 0 量分钟后均量=100 → 3 倍量 → bigbuy');
eq(f.vwap, 10, 'vwap 取最后点 avg');

console.log('\n[8] 边界：均量为 0（全天无成交）→ null');
const zero = [{ t: '930', price: 10, vol: 0, avg: 10 }, { t: '931', price: 10, vol: 0, avg: 10 }, { t: '932', price: 10, vol: 0, avg: 10 }, { t: '933', price: 10, vol: 0, avg: 10 }, { t: '934', price: 10, vol: 0, avg: 10 }, { t: '935', price: 10, vol: 0, avg: 10 }, { t: '936', price: 10, vol: 50, avg: 10 }];
eq(analyzeMinute(zero), null, '窗口内全 0 量 → null');

console.log(`\n===== ${pass} passed, ${fail} failed =====`);
process.exit(fail ? 1 : 0);
