// 封板候选：盘中实时扫描「即将封板」的票——异动监控页的快速买入辅助。
// 信号（全部免费实时数据）：
//   冲板区涨幅（主板 6-10% / 双创 12-20%，距涨停越近分越高）
// + 板块效应（同行业今日涨停家数 + 高度板，封板的最大助攻）
// + 量比放量 / 换手甜区
// + 大单持续买入（bigorder 分钟推断的 bigbuy/bigbuy2 streak）
// + 站上分时均价 / 流通市值弹性 / 昨日涨停连板基因
// 防坑：换手 >25% 分歧大、分时均价下方、炸板池同身位 → 降权并在理由里点名
import { industryOf } from './industries.js';
import { gateRows } from './riskgate.js';

const limitPctOf = (code) => {
  const c = String(code);
  if (c.startsWith('30') || c.startsWith('68')) return 20; // 创业板/科创板（含其 ST）
  if (/^(8|4|92)/.test(c)) return 30;   // 北交所（含 920 新代码段）
  return 10;                                               // 主板（主板 ST 为 5%，但 ST 已整体排除）
};
const isSTName = (name) => /ST/i.test(name || ''); // ST 与 *ST 都含 "ST"

/**
 * 封板候选
 * @param {object} state 服务端 state（marketSweep + pools + tick）
 * @param {object} opts { bigorder: getBigOrderStatus() 结果, topN }
 */
export function buildSealupCandidates(state, opts = {}) {
  const bo = opts.bigorder || null;
  const boMap = new Map((bo?.stocks || []).map((s) => [s.code, s]));
  const zt = state?.pools?.zt || [];
  const zbSet = new Set((state?.pools?.zb || []).map((z) => z.code));

  // 行业今日涨停聚合（板块效应）
  const indZt = new Map();
  for (const z of zt) {
    const ind = industryOf(z.code) || z.industry || '其他';
    const g = indZt.get(ind) || { count: 0, maxLb: 0 };
    g.count++;
    g.maxLb = Math.max(g.maxLb, z.lianban || 1);
    indZt.set(ind, g);
  }
  const ztSet = new Set(zt.map((z) => z.code));
  const prevZtSet = new Set((state?.pools?.prevZt || []).map((z) => z.code));
  const sweep = state?.marketSweep?.rows || [];

  const out = [];
  for (const s of sweep) {
    if (ztSet.has(s.code)) continue;                 // 已封板的不算候选
    if (isSTName(s.name)) continue;                  // ST 需风险警示权限，且主板 ST 只有 5% 板，整体排除
    if (!Number.isFinite(s.pct) || !Number.isFinite(s.price)) continue;
    const lim = limitPctOf(s.code);
    if (s.pct < lim * 0.6 || s.pct >= lim) continue; // 冲板区（主板 6%+ / 双创 12%+）

    const ind = industryOf(s.code) || s.industry || '其他';
    let score = 0;
    const reasons = [];
    const risks = [];

    // 距涨停空间（按其涨幅上限线性折算，越近越高）
    score += (s.pct / lim) * 40;
    reasons.push(`距涨停 ${(lim - s.pct).toFixed(1)}%`);

    // 板块效应
    const g = indZt.get(ind);
    if (g) {
      if (g.maxLb >= 3) { score += 25; reasons.push(`${ind} 有 ${g.maxLb} 板高度板 + ${g.count} 家涨停（板块效应强）`); }
      else if (g.count >= 2) { score += 15; reasons.push(`${ind} 今日 ${g.count} 家涨停（板块效应）`); }
      else if (g.count === 1) { score += 6; }
    }

    // 量比
    if (Number.isFinite(s.volRatio)) {
      if (s.volRatio >= 5) { score += 15; reasons.push(`量比 ${s.volRatio} 显著放量`); }
      else if (s.volRatio >= 2) { score += 8; reasons.push(`量比 ${s.volRatio}`); }
    }

    // 换手
    if (Number.isFinite(s.turnover)) {
      if (s.turnover >= 5 && s.turnover <= 15) { score += 8; reasons.push(`换手 ${s.turnover.toFixed(1)}% 活跃`); }
      else if (s.turnover > 25) { score -= 5; risks.push(`换手 ${s.turnover.toFixed(1)}% 分歧偏大`); }
    }

    // 大单（分钟量能推断）
    const b = boMap.get(s.code);
    if (b?.verdict === 'bigbuy2') { score += 20; reasons.push(`大单持续扫货 ${b.streak} 分钟`); }
    else if (b?.verdict === 'bigbuy') { score += 12; reasons.push('大单主动买入'); }
    if (b?.vwapRel === 'above') { score += 6; reasons.push('站上分时均价'); }
    else if (b?.vwapRel === 'below') { score -= 6; risks.push('分时均价下方，承接弱'); }

    // 流通弹性
    if (s.floatCap) {
      const yi = s.floatCap / 1e8;
      if (yi >= 20 && yi <= 150) { score += 8; reasons.push(`流通 ${yi.toFixed(0)} 亿（弹性适中）`); }
      else if (yi < 20) { score -= 4; risks.push(`流通仅 ${yi.toFixed(0)} 亿，微盘易操纵`); }
    }

    // 昨日涨停基因 + 炸板池排雷
    if (prevZtSet.has(s.code)) { score += 10; reasons.push('昨日涨停，连板预期'); }
    if (zbSet.has(s.code)) { score -= 8; risks.push('昨日炸板基因，谨慎'); }

    const buy = score >= 80
      ? '强候选：封板瞬间挂涨停价排队，封单 >3000万 且 10 分钟不开板 → 留'
      : score >= 60
        ? '半路：分时均价上方回踩不破再上，不追急拉'
        : '观察名单：等大单持续买入或站上分时均价再动手';

    out.push({
      code: s.code, name: s.name, industry: ind,
      price: s.price, pct: +(+s.pct).toFixed(2), limitPct: lim,
      toLimitPct: +(lim - s.pct).toFixed(2),
      volRatio: Number.isFinite(s.volRatio) ? s.volRatio : null,
      turnover: Number.isFinite(s.turnover) ? +s.turnover.toFixed(1) : null,
      floatCapYi: s.floatCap ? +(s.floatCap / 1e8).toFixed(0) : null,
      indZtCount: g?.count || 0, indMaxLb: g?.maxLb || 0,
      bigOrder: b?.verdict || null, streak: b?.streak || null, vwapRel: b?.vwapRel || null,
      score: Math.round(score), reasons: reasons.slice(0, 5), risks,
      buy,
    });
  }

  // 统一避雷过滤（ST/退市/业绩暴雷/新闻严重风险直接剔除）
  const gated = gateRows(out);
  const safeList = gated.safe.concat(gated.warned);
  safeList.sort((a, b) => b.score - a.score);
  return {
    ok: safeList.length > 0,
    list: safeList.slice(0, opts.topN || 6),
    scanned: safeList.length,
    note: '封板候选 = 距涨停空间 + 板块效应（同行业涨停家数/高度板）+ 量比换手 + 大单持续买入 + 分时均价位置 + 流通弹性 + 昨日涨停基因 + 统一避雷过滤。分数是概率不是保证：≥80 可排队打板，60-80 半路，<60 观察。炸板代价 -10%，封单 <3000万 的板不打。',
  };
}
