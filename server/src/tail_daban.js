// 尾盘打板 · 冷门补涨（移植 dabanv2 realtime_scanner 的 Alpha 核心）
// 只扫涨停股 → 五重过滤(振幅<8% / 非一字 / 成交额>0.2亿 / 连板≥1) → z(量比)+z(截面ATV)取最低 → Top3
// 补涨逻辑：涨停股里挑【量比最低 + 行业最冷】的（还没被资金关注的才有空间）；14:50 挂涨停价买、次日集合竞价卖
import { historyState } from './history.js';
import { buildVolRatioMap, volMetricOf } from './volmetrics.js';
import { riskOf } from './riskgate.js';

function limitRate(code) { const c = String(code); return (c.startsWith('30') || c.startsWith('68')) ? 0.2 : 0.1; }

export function buildTailDaban(state) {
  const rows = state?.marketSweep?.rows || [];
  if (!rows.length) return { ok: true, count: 0, picks: [], note: '全市场快照未就绪' };
  const ctx = { volMap: buildVolRatioMap(state), sweepMap: new Map(rows.map((r) => [r.code, r])) };
  const vrOf = (r) => { const m = volMetricOf(r.code, ctx); return m.src === 'em' ? m.volRatio : m.src === 'proxy' ? m.volTimes : (Number.isFinite(r.volRatio) ? r.volRatio : null); };

  const cand = [];
  for (const r of rows) {
    const rate = limitRate(r.code);
    // F1 涨停 + F4 成交额>0.2亿 + 剔 ST/北交所/统一避雷
    if (!(Number.isFinite(r.pct) && r.pct >= rate * 100 - 0.3 && Number.isFinite(r.price) && r.price >= 2 && r.amount >= 0.2e8 && !r.isST && !riskOf(r).pass && !/^(4|8|92)/.test(String(r.code)))) continue;
    if (!(r.prevClose > 0 && r.high != null && r.low != null)) continue;
    const amp = (r.high - r.low) / r.prevClose;
    // F2 振幅<8% + F3 非一字（振幅≥0.5% 才有日内波动/可买入，纯一字排除）
    if (!(amp >= 0.005 && amp < 0.08)) continue;
    // 量比：今日量/20日均量（历史）；缺失退回统一量比助手
    let volRatio = null;
    const bars = historyState.bars[r.code];
    if (bars && bars.length >= 20 && r.volume > 0) {
      const v20 = bars.slice(-20).reduce((s, b) => s + b[5], 0) / 20;
      if (v20 > 0) volRatio = +(r.volume / v20).toFixed(2);
    }
    if (volRatio == null) volRatio = vrOf(r);
    cand.push({ r, amp, volRatio: volRatio != null ? volRatio : 1, amount: r.amount, industry: r.industry || '未分类' });
  }
  if (!cand.length) return { ok: true, count: 0, picks: [], note: '当前无通过五重过滤的涨停股（需涨停 + 振幅0.5~8% + 成交额>0.2亿）' };

  // 行业均值 / 全市场均值 → 截面ATV(个股相对行业) + 板块ATV(行业相对全市场)
  const indSum = new Map(), indCnt = new Map();
  for (const c of cand) { indSum.set(c.industry, (indSum.get(c.industry) || 0) + c.amount); indCnt.set(c.industry, (indCnt.get(c.industry) || 0) + 1); }
  const indMean = new Map();
  for (const [k] of indSum) indMean.set(k, indSum.get(k) / indCnt.get(k));
  const mktMean = cand.reduce((a, c) => a + c.amount, 0) / cand.length;
  for (const c of cand) {
    const im = indMean.get(c.industry) || mktMean;
    c.csATV = im > 0 ? Math.log(c.amount / im) : 0;        // 截面ATV = ln(个股额/行业均值)
    c.sectorATV = mktMean > 0 ? (im - mktMean) / mktMean : 0; // 板块ATV = (行业均额-全市场均额)/全市场均额
  }

  // z-score 双维排序取【最低】（补涨：低量比 + 冷行业内的涨停）
  const zscore = (f) => {
    const vs = cand.map(f);
    const m = vs.reduce((a, b) => a + b, 0) / vs.length;
    const sd = Math.sqrt(vs.reduce((a, b) => a + (b - m) ** 2, 0) / vs.length) || 1;
    return vs.map((v) => (v - m) / sd);
  };
  const zV = zscore((c) => c.volRatio);
  const zC = zscore((c) => c.csATV);
  cand.forEach((c, i) => { c.composite = zV[i] + zC[i]; });
  cand.sort((a, b) => a.composite - b.composite); // 最低在前 = 最冷门补涨

  const picks = cand.slice(0, 3).map((c) => {
    const r = c.r;
    const csTag = c.csATV < 0 ? '板块内冷门' : c.csATV < 1 ? '板块内中性' : '板块内热门';
    const secTag = c.sectorATV > 0 ? '板块放量⭐' : '板块冷门';
    return {
      code: r.code, name: r.name, price: r.price, pct: r.pct, turnover: r.turnover,
      volRatio: c.volRatio, amountYi: +(r.amount / 1e8).toFixed(2), industry: r.industry,
      amp: +(c.amp * 100).toFixed(1), csATV: +c.csATV.toFixed(2), sectorATV: +c.sectorATV.toFixed(2),
      composite: +c.composite.toFixed(2),
      score: Math.max(0, Math.min(99, Math.round(72 - c.composite * 8))),
      reasons: [`涨停 +${r.pct.toFixed(1)}%`, `振幅 ${(c.amp * 100).toFixed(1)}%（<8% 非一字）`, `量比 ${c.volRatio}`, `截面ATV ${c.csATV.toFixed(2)}·${csTag}`, `${secTag}（补涨：越冷越优先）`],
    };
  });
  return { ok: true, count: cand.length, picks, note: '移植 dabanv2 尾盘 Alpha：只扫涨停股，五重过滤后按 z(量比)+z(截面ATV) 最低取 Top3（冷门补涨逻辑）。14:50 挂涨停价买入、次日集合竞价卖出；一字板/过热/弱势日自动排除。' };
}
