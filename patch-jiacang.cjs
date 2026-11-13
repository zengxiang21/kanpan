// 补丁：natflow.js 加 buildJiaCangIndex（加仓指数 = 100 × 当日总份额 ÷ 区间首日总份额）
const fs = require('fs');
let s = fs.readFileSync('server/src/natflow.js', 'utf8');
if (s.includes('buildJiaCangIndex')) { console.log('已存在'); process.exit(0); }

const fn = `
// 加仓指数（2026-11-07 参考汪汪队ETF跟踪器移植）：100 × 当日池内总份额 ÷ 区间首日总份额。
// 高于 100 = 区间净加仓，低于 = 净减仓。不用「期初持仓比例」口径（信披已停、锚定失真）。
// 每日份额变化只对两日共有的代码计算（新标的纳入不膨胀 delta）。
export function buildJiaCangIndex(shares, rangeDays = 242) {
  const dates = Object.keys(shares).sort();
  const tail = dates.slice(-rangeDays);
  if (tail.length < 2) return { dates: [], index: [], delta: [], totalSharesYi: [] };
  const baseTotal = Object.values(shares[tail[0]]).reduce((a, b) => a + b, 0);
  const index = [], delta = [], totalSharesYi = [];
  let prev = null;
  for (const d of tail) {
    const dayShares = shares[d];
    const codes = Object.keys(dayShares);
    const total = codes.reduce((a, c) => a + (dayShares[c] || 0), 0);
    totalSharesYi.push({ date: d, totalYi: +(total / 1e8).toFixed(0) });
    index.push({ date: d, idx: +(100 * total / baseTotal).toFixed(1) });
    if (prev) {
      let dSum = 0;
      for (const c of codes) {
        const s0 = shares[prev][c], s1 = dayShares[c];
        if (s0 != null && s1 != null) dSum += s1 - s0;
      }
      delta.push({ date: d, deltaYi: +(dSum / 1e8).toFixed(1) });
    }
    prev = d;
  }
  return { dates: tail, index, delta, totalSharesYi, baseTotalYi: +(baseTotal / 1e8).toFixed(0) };
}
`;
// 追加到文件末尾
s = s.replace(/\s*$/, '\n' + fn + '\n');
// buildNatFlow 响应并入 jiacang
s = s.replace("  const out = { builtAt: Date.now(), lastDate, totals, daily, byIndexSample: daily.at(-1)?.byIdx || {} };",
  "  let jiacang = null;\n  try { jiacang = buildJiaCangIndex(shares, 242); } catch { /* 可选 */ }\n  const out = { builtAt: Date.now(), lastDate, totals, daily, jiacang, byIndexSample: daily.at(-1)?.byIdx || {} };");
fs.writeFileSync('server/src/natflow.js', s);
console.log('buildJiaCangIndex 已加:', s.includes('buildJiaCangIndex'), '| 并入响应:', s.includes('jiacang, byIndexSample'));
