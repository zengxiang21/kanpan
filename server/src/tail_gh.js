// 尾盘选股补充（移植 GitHub 三家精华，独立产出，不影响原尾盘战法 TailPick）
//   共识因子: 涨幅2-7%(不追一字) + 换手5-10%甜蜜区 + 量比>1.5 + 流通30-300亿 + 近20日涨停基因
//   + 现价≥今开(排除高开低走) + 贴近日内高点(买盘占优) + 站稳分时均价线 + 剔ST/北交所 + 成交额≥3000万
//   去其糟粕: 不信"日化2-3%"不实承诺; weipan 回测自曝纯技术面隔夜无稳定正期望 → 只作尾盘观察池+复盘, 不吹捧
//   来源: ashare-tail-screener(六要素) + weipan-xuangu(两段式) + stock-predict(分时形态)
import { historyState } from './history.js';
import { getMinute } from './em.js';
import { buildDecision } from './decision.js';
import { buildVolRatioMap, volMetricOf } from './volmetrics.js';
import { riskOf } from './riskgate.js';

function limitRate(code) { const c = String(code); return (c.startsWith('30') || c.startsWith('68')) ? 0.2 : 0.1; }
function hasZTGene(code, bars) { // 近20日有涨停记录
  if (!bars || bars.length < 5) return false;
  const rate = limitRate(code);
  for (let i = Math.max(1, bars.length - 20); i < bars.length; i++) {
    const pre = bars[i - 1][2];
    if (pre > 0 && bars[i][2] / pre - 1 >= rate - 0.001) return true;
  }
  return false;
}

export async function buildTailGh(state) {
  const rows = state?.marketSweep?.rows || [];
  // 真量比（东财实时优先，缺失用"今日量/近5日均量"代理）——原快照 volRatio 常为 null 导致闸门形同虚设
  const ctx = { volMap: buildVolRatioMap(state), sweepMap: new Map(rows.map((r) => [r.code, r])) };
  const vrOf = (r) => { const m = volMetricOf(r.code, ctx); return m.src === 'em' ? m.volRatio : m.src === 'proxy' ? m.volTimes : (Number.isFinite(r.volRatio) ? r.volRatio : null); };
  let cand = rows.filter((r) =>
    Number.isFinite(r.pct) && r.pct >= 2 && r.pct < 7 &&
    Number.isFinite(r.price) && r.price >= 2 &&
    r.turnover >= 5 && r.turnover <= 10 &&
    r.floatCap >= 30e8 && r.floatCap <= 300e8 &&
    r.amount >= 3000e4 &&
    !r.isST && !riskOf(r).pass && !/^(4|8|92)/.test(String(r.code)) &&
    r.price >= (r.open || r.prevClose || r.price) * 0.999 &&
    (!r.high || r.price >= r.high * 0.985) && // 贴近日内高点（买盘占优，排除冲高回落）
    hasZTGene(r.code, historyState.bars[r.code])
  );
  // 收紧①：真量比闸门 ≥1.5（要放量，别收缩量反弹）
  cand = cand.filter((r) => { const vr = vrOf(r); return vr != null && vr >= 1.5; });
  cand = cand.sort((a, b) => (vrOf(b) || 0) - (vrOf(a) || 0)).slice(0, 12);
  const scored = [];
  for (const r of cand) {
    const vr = vrOf(r);
    let onVwap = null; // 站稳分时均价线
    try {
      const m = await getMinute(r.code);
      if (m?.points?.length) { const last = m.points[m.points.length - 1]; onVwap = last.price >= last.avg * 0.998; }
    } catch { /* 分时取数失败不影响 */ }
    if (onVwap === false) continue; // 收紧②：有分时数据且跌破均价线 → 剔除
    let score = 50;
    const to = r.turnover;
    if (to >= 6 && to <= 9) score += 15; else if (to >= 5 && to <= 10) score += 8;
    if (vr >= 3) score += 10; else if (vr >= 1.5) score += 5;
    if (r.high && r.price >= r.high * 0.99) score += 10;
    if (onVwap === true) score += 10;
    if (r.pct >= 3 && r.pct <= 5) score += 5;
    scored.push({ code: r.code, name: r.name, price: r.price, pct: r.pct, turnover: r.turnover, volRatio: vr, floatCapYi: +(r.floatCap / 1e8).toFixed(0), amountYi: +(r.amount / 1e8).toFixed(2), industry: r.industry, onVwap, score: Math.max(0, Math.min(100, Math.round(score))) });
  }
  scored.sort((a, b) => b.score - a.score);
  let emotion = null;
  try { const d = buildDecision(state); emotion = { level: d.level, cycle: d.cycle, warn: d.level === 'freeze' ? `情绪【${d.cycle}】弱市，尾盘隔夜更需谨慎（去其糟粕：纯技术面隔夜无稳定正期望，仅观察池）` : null }; } catch { /* 决策引擎异常不阻塞 */ }
  return { ok: true, count: scored.length, picks: scored.slice(0, 3), emotion, note: '尾盘观察池（收紧版）：涨幅2-7%+换手5-10%+流通30-300亿+涨停基因，真量比≥1.5闸门、贴近日内高点、跌破分时均价线剔除，只出 Top3（对齐 dabanv2 克制）。14:30 后效果最佳，尾盘买隔夜需自担风险。' };
}
