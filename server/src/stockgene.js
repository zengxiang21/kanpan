// 筹码分布(CYQ) + 个股涨停股性记忆 + 红蓝对抗排雷官（2026-11-23 借鉴 GitHub InStock / ChipDistribution / limit-up-sniper / TradingAgents-astock）
// ---------------------------------------------------------------------------
// 1. CYQ 筹码分布算法（三角分布 + 换手率动态衰减，零网络请求，基于本地 historyState 160 日K线）：
//    - winnerPct: 当前价位获利盘比例 (0~100%)
//    - avgCost: 平均持仓成本价
//    - cost90Low / cost90High: 90% 筹码成本区间
//    - concentration90: 90% 筹码集中度 ((high-low)/(high+low)*100%，<12% 为单峰高度密集)
//    - chipLabel: 单峰密集突破(上方无套牢) / 获利盘充沛 / 上方套牢峰重
//
// 2. 个股「股性记忆」因子（limit-up-sniper 涨停基因）：
//    - 回溯过去 ~160 个交易日该股每次触及涨停（high >= 涨停价）的表现：
//    - touchCount / sealCount / sealSuccessRate（历史封板成功率 %，识别经常炸板的"烂板老庄股"）
//    - avgNextOpenPremium / avgNextHighPremium（历次涨停次日开盘/最高平均溢价 %，识别"次日必给肉的妖股体质" vs "次日必核按钮体质"）
//    - dynamicSealThreshold(emotionScore): 动态情绪封单安全线（2500万~8000万）
//
// 3. 红蓝对抗（Bull vs Bear Devil's Advocate）：
//    - 对每只核心候选票同时输出 bullCase（🟢多头核心逻辑）与 bearCase（🔴空头排雷官：最大潜在死法）
// ---------------------------------------------------------------------------
import { historyState } from './history.js';

const BINS = 80;
const cyqCache = new Map();  // code -> { barLen, price, data }
const geneCache = new Map(); // code -> { barLen, data }

function limitRateOf(code) {
  const c = String(code || '');
  if (c.startsWith('30') || c.startsWith('68')) return 0.20;
  if (/^(8|4|92)/.test(c)) return 0.30;
  return 0.10;
}

/**
 * 计算单只股票的 CYQ 筹码分布指标（耗时 <0.4ms，带内存缓存）
 * @param {string} code 6位代码
 * @param {number} [curPrice] 当前实时价格
 * @param {number} [floatCap] 流通市值（元），用于精确换手率衰减；缺失时用成交量相对均值自洽估算
 */
export function computeCyq(code, curPrice = null, floatCap = null) {
  const c = String(code || '');
  const bars = historyState.bars?.[c];
  if (!bars || bars.length < 30) return null;

  const recent = bars.slice(-120);
  const lastClose = +recent[recent.length - 1][2];
  const price = Number.isFinite(curPrice) && curPrice > 0 ? +curPrice : lastClose;
  if (!(price > 0)) return null;

  const hit = cyqCache.get(c);
  if (hit && hit.barLen === bars.length && Math.abs(hit.price - price) / price < 0.003) {
    return hit.data;
  }

  let minP = price, maxP = price;
  let sumVol = 0;
  for (const b of recent) {
    const h = +b[3], l = +b[4], v = +b[5];
    if (l > 0 && l < minP) minP = l;
    if (h > 0 && h > maxP) maxP = h;
    if (v > 0) sumVol += v;
  }
  if (maxP <= minP * 1.01) return null;

  const avgVol = sumVol / recent.length || 1;
  // 若有流通市值则反推流通股本（股），否则假设日均换手 3.5% 反推等效流通股本
  const estFloatShares = (Number.isFinite(floatCap) && floatCap > 0)
    ? (floatCap / price)
    : (avgVol / 0.035);

  const step = (maxP - minP) / (BINS - 1);
  const chips = new Float64Array(BINS);

  // 逐日三角分布累加 + 换手率历史衰减
  for (let i = 0; i < recent.length; i++) {
    const b = recent[i];
    const cl = +b[2], hi = +b[3], lo = +b[4], vol = +b[5];
    if (!(vol > 0) || !(hi >= lo) || !(lo > 0)) continue;
    // 当日换手率（钳制在 0.3% ~ 65%）
    const tr = Math.min(0.65, Math.max(0.003, vol / estFloatShares));
    // 历史筹码按 (1 - tr) 衰减
    const keep = 1 - tr;
    for (let k = 0; k < BINS; k++) chips[k] *= keep;

    const loIdx = Math.max(0, Math.min(BINS - 1, Math.floor((lo - minP) / step)));
    const hiIdx = Math.max(0, Math.min(BINS - 1, Math.ceil((hi - minP) / step)));
    if (loIdx === hiIdx) {
      chips[loIdx] += tr;
      continue;
    }
    // 三角分布顶点 = 当日典型价格 (close*2 + high + low)/4
    const peakP = (cl * 2 + hi + lo) / 4;
    const peakIdx = Math.max(loIdx, Math.min(hiIdx, Math.round((peakP - minP) / step)));
    let weightSum = 0;
    const weights = new Float64Array(hiIdx - loIdx + 1);
    for (let k = loIdx; k <= hiIdx; k++) {
      let w;
      if (k <= peakIdx) {
        w = peakIdx === loIdx ? 1 : (k - loIdx + 1) / (peakIdx - loIdx + 1);
      } else {
        w = hiIdx === peakIdx ? 1 : (hiIdx - k + 1) / (hiIdx - peakIdx + 1);
      }
      weights[k - loIdx] = w;
      weightSum += w;
    }
    if (weightSum > 0) {
      const scale = tr / weightSum;
      for (let k = loIdx; k <= hiIdx; k++) {
        chips[k] += weights[k - loIdx] * scale;
      }
    }
  }

  let totalChips = 0;
  let winChips = 0;
  let weightedPriceSum = 0;
  for (let k = 0; k < BINS; k++) {
    const p = minP + k * step;
    const ch = chips[k];
    totalChips += ch;
    weightedPriceSum += ch * p;
    if (p <= price * 1.002) winChips += ch;
  }
  if (!(totalChips > 0)) return null;

  const winnerPct = +((winChips / totalChips) * 100).toFixed(1);
  const avgCost = +(weightedPriceSum / totalChips).toFixed(2);

  // 计算 5% / 95% 分位点 → 90% 筹码成本区间与集中度
  let cum = 0;
  let cost90Low = minP, cost90High = maxP;
  let foundLow = false, foundHigh = false;
  for (let k = 0; k < BINS; k++) {
    cum += chips[k] / totalChips;
    const p = minP + k * step;
    if (!foundLow && cum >= 0.05) { cost90Low = +p.toFixed(2); foundLow = true; }
    if (!foundHigh && cum >= 0.95) { cost90High = +p.toFixed(2); foundHigh = true; break; }
  }
  const concentration90 = (cost90High + cost90Low) > 0
    ? +(((cost90High - cost90Low) / (cost90High + cost90Low)) * 100).toFixed(1)
    : null;

  // 上方 1%~12% 区间内的套牢盘占比（冲板直接抛压区）
  let overheadTrapChips = 0;
  for (let k = 0; k < BINS; k++) {
    const p = minP + k * step;
    if (p > price * 1.01 && p <= price * 1.12) overheadTrapChips += chips[k];
  }
  const overheadTrapPct = +((overheadTrapChips / totalChips) * 100).toFixed(1);

  let chipLabel = '筹码均衡';
  let chipScoreDelta = 0;
  if (winnerPct >= 88 && concentration90 != null && concentration90 <= 14) {
    chipLabel = '🔥单峰密集突破(无套牢)';
    chipScoreDelta = 8;
  } else if (winnerPct >= 82 && overheadTrapPct <= 12) {
    chipLabel = '✓获利盘充沛·上方抛压轻';
    chipScoreDelta = 5;
  } else if (winnerPct < 50 || overheadTrapPct >= 30) {
    chipLabel = `⚠️上方套牢峰重(${overheadTrapPct}%套牢盘)`;
    chipScoreDelta = -8;
  } else if (concentration90 != null && concentration90 > 24) {
    chipLabel = '筹码较发散';
    chipScoreDelta = -3;
  }

  const data = {
    winnerPct,
    avgCost,
    cost90Low,
    cost90High,
    concentration90,
    overheadTrapPct,
    chipLabel,
    chipScoreDelta,
  };
  cyqCache.set(c, { barLen: bars.length, price, data });
  return data;
}

/**
 * 个股涨停「股性记忆」因子（借鉴 guoyaohua/limit-up-sniper）：
 * 统计过去 ~160 个交易日该股触板次数、封死成功率、涨停次日平均开盘溢价与次日最高冲高溢价
 */
export function computeStockGene(code) {
  const c = String(code || '');
  const bars = historyState.bars?.[c];
  if (!bars || bars.length < 15) return null;

  const hit = geneCache.get(c);
  if (hit && hit.barLen === bars.length) return hit.data;

  const rate = limitRateOf(c);
  const eps = 0.006;
  let touchCount = 0;
  let sealCount = 0;
  let zhaCountHist = 0;
  const nextOpenGaps = [];
  const nextHighPcts = [];

  for (let i = 1; i < bars.length; i++) {
    const prevC = +bars[i - 1][2];
    const close = +bars[i][2];
    const high = +bars[i][3];
    if (!(prevC > 0)) continue;
    // 跳过停牌复牌跨度 >12 天
    const dDiff = Math.abs((Date.parse(bars[i][0]) - Date.parse(bars[i - 1][0])) / 86400_000);
    if (dDiff > 12) continue;

    const limPrice = prevC * (1 + rate) - eps;
    const touched = high >= limPrice;
    const sealed = close >= limPrice;
    if (touched) {
      touchCount++;
      if (sealed) {
        sealCount++;
        if (i + 1 < bars.length) {
          const nxt = bars[i + 1];
          const nxtDiff = Math.abs((Date.parse(nxt[0]) - Date.parse(bars[i][0])) / 86400_000);
          if (nxtDiff <= 12 && close > 0) {
            nextOpenGaps.push(((+nxt[1] - close) / close) * 100);
            nextHighPcts.push(((+nxt[3] - close) / close) * 100);
          }
        }
      } else {
        zhaCountHist++;
      }
    }
  }

  const sealSuccessRate = touchCount > 0 ? Math.round((sealCount / touchCount) * 100) : null;
  const avgNextOpenPremium = nextOpenGaps.length
    ? +(nextOpenGaps.reduce((a, b) => a + b, 0) / nextOpenGaps.length).toFixed(2)
    : null;
  const avgNextHighPremium = nextHighPcts.length
    ? +(nextHighPcts.reduce((a, b) => a + b, 0) / nextHighPcts.length).toFixed(2)
    : null;

  let geneLabel = '无近期触板记录';
  let geneScoreDelta = 0;
  if (touchCount >= 2) {
    if (sealSuccessRate >= 75 && (avgNextOpenPremium == null || avgNextOpenPremium >= 1.5)) {
      geneLabel = `🔥强股性(封板率${sealSuccessRate}% · 次日均溢+${avgNextOpenPremium ?? 0}%)`;
      geneScoreDelta = 8;
    } else if (sealSuccessRate <= 45) {
      geneLabel = `⚠️烂板惯犯(触板${touchCount}次炸${zhaCountHist}次 · 封死率仅${sealSuccessRate}%)`;
      geneScoreDelta = -12;
    } else if (avgNextOpenPremium != null && avgNextOpenPremium <= -1.5) {
      geneLabel = `⚠️核按钮体质(涨停次日均开${avgNextOpenPremium}%)`;
      geneScoreDelta = -10;
    } else {
      geneLabel = `封板率${sealSuccessRate}%(${sealCount}/${touchCount}封)${avgNextOpenPremium != null ? ` · 次日均溢${avgNextOpenPremium > 0 ? '+' : ''}${avgNextOpenPremium}%` : ''}`;
      geneScoreDelta = sealSuccessRate >= 65 ? 3 : 0;
    }
  } else if (touchCount === 1) {
    geneLabel = sealCount === 1
      ? `首触即封(1/1)${avgNextOpenPremium != null ? ` · 次日溢${avgNextOpenPremium > 0 ? '+' : ''}${avgNextOpenPremium}%` : ''}`
      : '前次触板曾炸(0/1)';
    geneScoreDelta = sealCount === 1 ? 2 : -4;
  }

  const data = {
    touchCount,
    sealCount,
    zhaCountHist,
    sealSuccessRate,
    avgNextOpenPremium,
    avgNextHighPremium,
    geneLabel,
    geneScoreDelta,
  };
  geneCache.set(c, { barLen: bars.length, data });
  return data;
}

/**
 * 动态情绪封单安全线（借鉴 guoyaohua/limit-up-sniper）：
 * 根据当前市场情绪评分动态调整安全排板/持仓封单金额门槛
 */
export function dynamicSealThreshold(emotionScore = 50) {
  const s = Number.isFinite(emotionScore) ? emotionScore : 50;
  if (s >= 65) return { minSealYi: 0.25, minSealWan: 2500, minSealRatioPct: 0.8, label: '情绪高涨期（安全封单线 ≥2500万）' };
  if (s >= 42) return { minSealYi: 0.50, minSealWan: 5000, minSealRatioPct: 1.5, label: '情绪常态期（安全封单线 ≥5000万）' };
  return { minSealYi: 0.80, minSealWan: 8000, minSealRatioPct: 2.2, label: '情绪偏弱/分歧期（安全封单线 ≥8000万，低于此线严禁排板）' };
}

/**
 * 红蓝对抗（借鉴 TradingAgents-astock）：
 * 为候选票生成「🟢 多头买点逻辑 (bullCase)」与「🔴 空头排雷官 (bearCase)」
 */
export function buildBullBearCase(item, cyq, gene, extra = {}) {
  const bulls = [];
  const bears = [];

  if (item.verified) bulls.push(`今日竞价方向已验证（${item.direction || '主线'}）`);
  if (item.auctionGap != null && item.auctionGap >= 2 && item.auctionGap <= 5.5) {
    bulls.push(`竞价高开 ${item.auctionGap.toFixed(1)}% 处于黄金弱转强带`);
  }
  if (cyq) {
    if (cyq.winnerPct >= 85) bulls.push(`获利盘 ${cyq.winnerPct}%（${cyq.chipLabel}）`);
    if (cyq.overheadTrapPct >= 25) bears.push(`上方10%内套牢盘占 ${cyq.overheadTrapPct}%（冲高易遇解套抛压）`);
    else if (cyq.winnerPct < 55) bears.push(`当前获利盘仅 ${cyq.winnerPct}%，上方历史筹码峰压制明显`);
  }
  if (gene) {
    if (gene.sealSuccessRate != null && gene.sealSuccessRate >= 75 && gene.touchCount >= 2) {
      bulls.push(`历史封板成功率 ${gene.sealSuccessRate}%（${gene.sealCount}/${gene.touchCount}封${gene.avgNextOpenPremium != null ? `，次日均溢+${gene.avgNextOpenPremium}%` : ''}）`);
    }
    if (gene.sealSuccessRate != null && gene.sealSuccessRate <= 50 && gene.touchCount >= 2) {
      bears.push(`历史触板 ${gene.touchCount} 次炸板 ${gene.zhaCountHist} 次（封死率仅 ${gene.sealSuccessRate}%，防一日游烂板基因）`);
    }
    if (gene.avgNextOpenPremium != null && gene.avgNextOpenPremium < -1.0) {
      bears.push(`该股历史涨停次日平均低开 ${gene.avgNextOpenPremium}%（有次日核按钮记忆）`);
    }
  }
  if (item.auctionGap != null && item.auctionGap >= 6.5) {
    bears.push(`高开 ${item.auctionGap.toFixed(1)}% 溢价透支，一旦分时破均价线极易兑现大面`);
  }
  if ((item.lianban || 1) >= 3) {
    bears.push(`已处 ${item.lianban} 板高位，接力盈亏比下降，炸板代价 ≥-10%`);
  }
  if (extra.vetoRisks?.length) {
    bears.unshift(extra.vetoRisks[0]);
  }
  if (extra.sectorCount != null && extra.sectorCount <= 2) {
    bears.push(`所属方向跟风仅 ${extra.sectorCount} 只，梯队偏薄防孤军独走`);
  }
  if (!bulls.length && item.reasons?.length) bulls.push(item.reasons[0]);
  if (!bears.length) {
    bears.push(cyq && cyq.winnerPct >= 92
      ? `获利盘高达 ${cyq.winnerPct}%，若早盘缩量急拉不封板需防获利盘集中抢跑兑现`
      : '若开盘 15 分钟跌破分时均价线（VWAP）且量比不足，说明承接证伪需立即放弃');
  }

  return {
    bullCase: bulls.slice(0, 2),
    bearCase: bears.slice(0, 2),
  };
}
