// 验证「沿着均线小阳」扫描逻辑（注入内存历史 + 快照行，调用真实 scanAll）
import { scanAll } from '../server/src/scan.js';
import { historyState } from '../server/src/history.js';

// 1) 构造一段温和上行历史：每日 +1%（末5日 +1.5%），均为小阳（实体≈涨幅≤3%）
const bars = [];
let price = 10.0;
for (let i = 0; i < 40; i++) {
  const open = +price.toFixed(3);
  const chg = i >= 35 ? 0.015 : 0.01;           // 末5日 +1.5% 小阳
  const close = +(open * (1 + chg)).toFixed(3); // close>open → 阳线，实体=chg≤3%
  const high = +(close * 1.01).toFixed(3);
  const low = +(open * 0.995).toFixed(3);
  const vol = 1_000_000;
  bars.push([`2026-10-${String(i + 1).padStart(2, '0')}`, open, close, high, low, vol]);
  price = close;
}
const lastClose = bars.at(-1)[2];

// 2) 注入内存历史库（count 需 ≥100 才通过 scanAll 的早返回闸门）
historyState.bars = { '600000': bars, '600001': bars.map(b => [b[0], b[1], +(b[2]*0.98).toFixed(3), b[3], b[4], b[5]]) };
historyState.meta = { count: 200, lastBarDate: '2026-11-04', progress: { running: false, done: 200, total: 200 } };

// 3) 构造今日快照行：价格贴近 MA、量能温和、未大涨
const mk = (code, name, price2) => ({
  code, name, price: price2, prevClose: lastClose, pct: 0.2,
  volume: 1_000_000, turnover: 1.5, float_cap: 200e8, industry: '银行', isST: false,
});
const sweepRows = {
  updatedAt: Date.now(),
  rows: [mk('600000', '测试均线小阳', lastClose * 1.002), mk('600001', '测试伪小阳', lastClose * 1.002 * 0.98)],
};

const out = scanAll(sweepRows);
const show = (s) => s.map(x => `${x.name}(${x.code}) 评分${x.score} [${x.reasons.join('·')}]`).join('\n');
console.log('——— 沿着均线小阳 命中 ———');
console.log(show(out.maClimb) || '(空)');
console.log('——— 其他形态（应空，因历史为人工上行序列）———');
console.log('fangliang:', out.fangliang.length, '| huita:', out.huita.length);

const pass = out.maClimb.some(x => x.code === '600000') && !out.maClimb.some(x => x.code === '600001');
console.log('\n结果:', pass ? 'PASS ✅ 真实 scanAll 正确识别沿着均线小阳并排除伪样本' : 'FAIL ❌');
process.exit(pass ? 0 : 1);
