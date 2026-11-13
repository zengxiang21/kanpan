// 量比工具：所有推荐票出口统一带量比
// 口径分两种，前端会标注，不混淆：
//   1) 东财实时量比（tick.gainers / tick.volRatio 两个 Top50 榜单，覆盖当日热门票）
//   2) 代理量能倍数 = 全市场快照累计量 ÷ 近5日均量
//      ——竞价时段（9:15-9:25）快照量就是竞价撮合量，此时代理值即「竞价量强度」
import { historyState } from './history.js';

/** 从 tick 榜单建 code → 东财量比 的查找表 */
export function buildVolRatioMap(state) {
  const map = new Map();
  for (const q of [...(state?.tick?.gainers || []), ...(state?.tick?.volRatio || [])]) {
    if (q?.code != null && q.volRatio != null) map.set(q.code, +q.volRatio);
  }
  return map;
}

/**
 * 单票量比
 * @param {string} code
 * @param {object} ctx { volMap: Map, sweepMap: Map }
 * @returns {{volRatio:number,src:'em'}|{volTimes:number,src:'proxy'}|{}}
 */
export function volMetricOf(code, ctx = {}) {
  const em = ctx.volMap?.get(code);
  if (em != null) return { volRatio: em, src: 'em' };
  const row = ctx.sweepMap?.get(code);
  const hist = historyState.bars[code];
  if (row?.volume && hist && hist.length >= 5) {
    const vol5 = hist.slice(-5).reduce((s, b) => s + b[5], 0) / 5;
    if (vol5 > 0) return { volTimes: +(row.volume / vol5).toFixed(2), src: 'proxy' };
  }
  return {};
}

/** 统一输出字段：volRatio（东财）/ volTimes（代理倍速）/ volPct（竞价量强度%） */
export function volFields(metric, auctionVolRatio) {
  const out = { volRatio: null, volTimes: null, auctionVolPct: null };
  if (metric?.src === 'em') out.volRatio = metric.volRatio;
  else if (metric?.src === 'proxy') out.volTimes = metric.volTimes;
  if (auctionVolRatio != null) out.auctionVolPct = +(auctionVolRatio * 100).toFixed(2);
  return out;
}
