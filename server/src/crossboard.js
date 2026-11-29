// 跨板块龙头提醒（2026-11-11 用户需求）
//
// 需求：竞价或盘中，若某个方向比较强（且是 10cm 主板带领的），要提醒对应同行业的
//       20cm（300/301）/ 30cm（688）龙头——同题材下 20cm/30cm 涨跌幅限制更大，弹性
//       往往高于 10cm 主板票，而竞价雷达的候选池只筛「有涨停基因的超短票」，
//       很容易把同题材的高弹性龙头漏掉。
//
// 做法：对强度排名前 N 的方向，在全市场快照里找同行业的 20cm/30cm 票，按
//       「涨幅×2 + 成交额加权」排序取前 2 只作为龙头提醒。
// 数据来源：复用 state.marketSweep（零额外请求）+ industryOf 行业映射。

import { industryOf } from './industries.js';
import { riskOf } from './riskgate.js';

/** 判断涨跌幅限制档位 */
export function boardOf(code) {
  const c = String(code || '');
  if (c.startsWith('300') || c.startsWith('301')) return '20cm';
  if (c.startsWith('688') || c.startsWith('689')) return '20cm';
  if (/^(4|8|92)/.test(c)) return '30cm';
  return '10cm';
}

/**
 * 强方向的 20cm/30cm 同题材龙头
 * @param {{rows:Array}} sweepRows 全市场快照（state.marketSweep）
 * @param {Array} dirs auction.directions（已按强度降序）
 * @param {number} topN 只对强度前 N 的方向提醒
 * @returns {Array<{direction,dirRank,dirStrength,dirCount,dirAvgGap,dirTop,dirTopBoard,reason,leaders:Array}>}
 */
export function buildCrossBoardLeaders(sweepRows, dirs, topN = 3) {
  const rows = sweepRows?.rows || [];
  if (!rows.length || !dirs.length) return [];

  // 按行业索引全市场 20cm/30cm 票
  const byIndustry = new Map();
  for (const s of rows) {
    if (s.isST) continue;
    if (!Number.isFinite(s.pct) || !Number.isFinite(s.price)) continue;
    const b = boardOf(s.code);
    if (b === '10cm') continue;                       // 只要 20cm/30cm
    const ind = industryOf(s.code) || s.industry;
    if (!ind) continue;
    if (!byIndustry.has(ind)) byIndustry.set(ind, []);
    byIndustry.get(ind).push(s);
  }

  const out = [];
  dirs.slice(0, topN).forEach((d, i) => {
    const cands = byIndustry.get(d.direction) || [];
    if (!cands.length) return;
    const leaders = cands.filter((s) => !riskOf(s).pass)
      .map((s) => ({
        code: s.code,
        name: s.name,
        board: boardOf(s.code),
        pct: +s.pct.toFixed(2),
        price: s.price,
        amountYi: Number.isFinite(s.amount) ? +(s.amount / 1e8).toFixed(2) : null,
        volRatio: s.volRatio ?? null,
        turnover: s.turnover ?? null,
        // 龙头分：涨幅为主，成交额/量比打破平手
        leaderScore: Math.round(s.pct * 2 + Math.min(30, (s.amount || 0) / 1e8 * 6) + Math.min(10, (s.volRatio ?? 1) * 2)),
      }))
      .sort((a, b) => b.leaderScore - a.leaderScore)
      .slice(0, 2);
    if (!leaders.length) return;
    const dirTopBoard = d.topCode ? boardOf(d.topCode) : '10cm';
    out.push({
      direction: d.direction,
      dirRank: i + 1,
      dirStrength: d.strength,
      dirCount: d.count,
      dirAvgGap: d.avgGap,
      dirTop: d.top || null,
      dirTopBoard,
      reason: dirTopBoard === '10cm'
        ? `主线由 10cm 主板（${d.top || '-'}）带领，同题材 20cm/30cm 弹性更大，注意高波动龙头`
        : `主线已由 ${dirTopBoard}（${d.top || '-'}）带领，同题材其余高弹性票可作替补`,
      leaders,
    });
  });
  return out;
}


/**
 * 纯竞价口径的 20cm/30cm 同题材龙头（严格从 9:25 竞价快照 rows 提取，绝不混入盘中/收盘行情）
 */
export function buildCrossBoardFromAuctionRows(auctionRows, dirs, topN = 3) {
  const rows = Array.isArray(auctionRows) ? auctionRows : [];
  if (!rows.length || !dirs?.length) return [];

  const byDir = new Map();
  for (const r of rows) {
    const b = boardOf(r.code);
    if (b === '10cm') continue;
    const dir = r.direction || industryOf(r.code);
    if (!dir || !Number.isFinite(r.gap)) continue;
    if (!byDir.has(dir)) byDir.set(dir, []);
    byDir.get(dir).push(r);
  }

  const out = [];
  dirs.slice(0, topN).forEach((d, i) => {
    const cands = byDir.get(d.direction) || [];
    if (!cands.length) return;
    const leaders = cands
      .filter((r) => !riskOf(r).pass)
      .map((r) => ({
        code: r.code,
        name: r.name,
        board: boardOf(r.code),
        pct: +r.gap.toFixed(2),
        price: r.price ?? null,
        amountYi: Number.isFinite(r.amount) ? +(r.amount / 1e8).toFixed(2) : null,
        volRatio: null,
        turnover: r.openTurnoverPct ?? null,
        leaderScore: Math.round(r.gap * 2 + Math.min(30, (r.amount || 0) / 1e8 * 6) + (r.score || 0) * 0.2),
      }))
      .sort((a, b) => b.leaderScore - a.leaderScore)
      .slice(0, 2);
    if (!leaders.length) return;
    const dirTopBoard = d.topCode ? boardOf(d.topCode) : '10cm';
    out.push({
      direction: d.direction,
      dirRank: i + 1,
      dirStrength: d.strength,
      dirCount: d.count,
      dirAvgGap: d.avgGap,
      dirTop: d.top || null,
      dirTopBoard,
      source: 'auction',
      reason: dirTopBoard === '10cm'
        ? `竞价主线由 10cm 主板（${d.top || '-'}）带领，同题材 20cm/30cm 竞价弹性龙头`
        : `竞价主线已由 ${dirTopBoard}（${d.top || '-'}）带领，同题材竞价高弹性替补`,
      leaders,
    });
  });
  return out;
}
