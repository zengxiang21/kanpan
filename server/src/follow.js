// 共享选票逻辑：方向内龙头排序 + 一字防坑式跟随强票（playbook 场景B 与
// 竞价结论的最强方向共用，保证两处口径一致）
import { industryOf } from './industries.js';
import { VOL_STRONG } from './auctionrule.js';

/** 竞价高开档位（竞价雷达/手册同口径） */
export function gapTier(gap) {
  if (gap == null) return 'unknown';
  if (gap >= 7) return 'yizi';
  if (gap >= 5) return 'strong';
  if (gap >= 2) return 'ok';
  if (gap >= 0) return 'weak';
  return 'low';
}

// ================= 方向内龙头排序 =================
// 龙头 = 同方向连板高度最高（竞价表现+封单+量能打破平手），不是简单按高开排
export function rankLeaders(dirRows, topN = 2) {
  return (dirRows || [])
    .map((r) => {
      const lb = r.lianban || 1;
      const gap = r.gap == null ? null : +r.gap;
      const score = lb * 12 + (gap || 0) + (r.sealFund || 0) / 1e7 + (r.amount || 0) / 5e7;
      const reasons = [lb >= 2 ? `${lb} 板高度` : '首板'];
      if (gap != null) reasons.push(gapTier(gap) === 'yizi' ? `竞价一字（高开 ${gap.toFixed(1)}%）` : `高开 ${gap.toFixed(1)}%`);
      if (r.sealFund) reasons.push(`封单 ${(r.sealFund / 1e8).toFixed(2)} 亿`);
      if (r.amount) reasons.push(`竞价 ${(r.amount / 1e8).toFixed(2)} 亿`);
      return {
        code: r.code, name: r.name, lianban: lb, gap,
        amountYi: r.amount ? +(r.amount / 1e8).toFixed(2) : null,
        sealFundYi: r.sealFund ? +(r.sealFund / 1e8).toFixed(2) : null,
        isYizi: gapTier(gap) === 'yizi',
        score: Math.round(score),
        reasons,
      };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, topN);
}

// ================= 跟随强票选票（一字防坑口径） =================
// 同方向「买得到且强」的票：强 = 承接好/有梯队/有量能；
// 防坑 = 剔除昨日炸板基因、昨日尾盘烂板、明显低开的退潮票。
function scoreFollowStock(r, ctx) {
  const reasons = [];
  let score = 0;
  const gap = r.gap == null ? null : Number(r.gap);

  if (gap != null && Number.isFinite(gap)) {
    if (gap >= 6) { score -= 10; reasons.push(`高开 ${gap.toFixed(1)}% 逼近一字，排队难成交`); }
    else if (gap >= 2) { score += 16; reasons.push(`高开 ${gap.toFixed(1)}% 承接健康，买得到`); }
    else if (gap >= 0.5) { score += 9; reasons.push(`高开 ${gap.toFixed(1)}% 有预期差`); }
    else if (gap >= 0) { score += 4; reasons.push(`平开 ${gap.toFixed(1)}%`); }
    else { score -= 8; reasons.push(`低开 ${gap.toFixed(1)}% 板块退潮信号`); }
  }

  if ((r.lianban || 1) === 2) { score += 16; reasons.push('2 板跟风梯队，板块有延续性'); }
  else if (r.lianban === 1) { score += 9; reasons.push('首板低位，套利成本低'); }
  else if (r.lianban >= 3) { score -= 6; reasons.push(`${r.lianban} 板高位，跟风空间小`); }

  if (r.amount) {
    const yi = r.amount / 1e8;
    if (yi >= 0.5) { score += 10; reasons.push(`竞价成交 ${yi.toFixed(2)} 亿（承接足）`); }
    else if (yi >= 0.2) { score += 6; reasons.push(`竞价成交 ${yi.toFixed(2)} 亿`); }
  }

  if (r.firstSeal && r.sealFund) {
    const yi = r.sealFund / 1e8;
    score += yi >= 1 ? 8 : 4;
    reasons.push(`今日 ${r.firstSeal.slice(0, 5)} 封板 · 封单 ${yi.toFixed(2)} 亿`);
  }

  if (r.auctionVolRatio != null && r.auctionVolRatio >= VOL_STRONG) { score += 5; reasons.push(`竞价量强度 ${(r.auctionVolRatio * 100).toFixed(1)}%`); }
  if (r.lhb) { score += 6; reasons.push('昨日龙虎榜，资金留痕'); }
  if (r.direction && ctx.hotDirs?.has(r.direction)) { score += 6; reasons.push(`${r.direction} 今日最强方向`); }

  return { score: Math.round(score), reasons };
}

/**
 * 指定方向集合内的跟随强票（已过防坑过滤），按强度降序
 * @param {Set<string>|string[]} targetDirs 方向名集合
 * @param {Array} rows 竞价雷达 rows
 * @param {object} pools state.pools（prevZt/zb 用于防坑基因）
 * @param {object} ctx { hotDirs:Set, yesterdayMain:string[], excludeCodes:Set }
 */
export function pickFollowStocks(targetDirs, rows, pools, ctx = {}) {
  const dirs = targetDirs instanceof Set ? targetDirs : new Set(targetDirs || []);
  const exclude = ctx.excludeCodes instanceof Set ? ctx.excludeCodes : new Set(ctx.excludeCodes || []);
  const prevZtMap = new Map((pools?.prevZt || []).map((z) => [z.code, z]));
  const zbSet = new Set((pools?.zb || []).map((z) => z.code));
  const isLateSeal = (hm) => {
    if (!hm) return false;
    const h = Number(String(hm).split(':')[0]);
    return h >= 14; // 尾盘板基因：资金不坚决
  };

  const traps = { zhaGene: [], lateSeal: [], weakGap: [] };
  const cands = [];
  for (const r of rows || []) {
    if (!dirs.has(r.direction)) continue;
    if (exclude.has(r.code)) continue;          // 龙头自身不算套利
    if (gapTier(r.gap) === 'yizi') continue;    // 一字买不进
    const gap = r.gap == null ? null : Number(r.gap);
    if (gap != null && gap < -1) { traps.weakGap.push(r.name); continue; }
    const prev = prevZtMap.get(r.code);
    if (zbSet.has(r.code) || (prev?.zhaCount || 0) >= 2) { traps.zhaGene.push(r.name); continue; }
    if (isLateSeal(prev?.firstSeal)) { traps.lateSeal.push(r.name); continue; }
    if ((r.lianban || 1) > 3) continue;         // 只做低位/中位跟风
    cands.push({ r, ...scoreFollowStock(r, ctx) });
  }
  cands.sort((a, b) => b.score - a.score);

  const follows = cands.slice(0, 4).map((c) => ({
    code: c.r.code, name: c.r.name, score: c.score,
    gap: c.r.gap, lianban: c.r.lianban || 1,
    direction: c.r.direction,
    reasons: c.reasons.slice(0, 4),
  }));
  return { follows, traps, total: cands.length };
}

/** 防坑说明文案（面板公示用） */
export function trapNotes(traps) {
  const notes = [];
  if (traps?.zhaGene?.length) notes.push(`排除昨日炸板基因：${traps.zhaGene.slice(0, 3).join('/')}`);
  if (traps?.lateSeal?.length) notes.push(`排除昨日尾盘烂板：${traps.lateSeal.slice(0, 3).join('/')}`);
  if (traps?.weakGap?.length) notes.push(`排除低开退潮票：${traps.weakGap.slice(0, 3).join('/')}`);
  return notes;
}
