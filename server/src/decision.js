// 单一决策引擎（DecisionEngine）：全站唯一的「今天到底打不打」结论来源。
//
// 背景（见《短线情绪票作战系统-产品优化规划报告》P0-C）：
//   state.js 按评分给 env.level，playbook.js 另算一套（叠加龙头断板否决），
//   auctionverdict.js / opportunity.js 又各读各的，导致同一时刻：
//     操作手册说「空仓观望」、竞价结论说「可出手」、机会榜却给出带仓位的买入提示。
//   这类「嘴上空仓、手上给买单」是超短最危险的口径事故。
//
// 本模块把档位判定收敛成一处：基础分档 + 否决因子 → 唯一 level/action/maxPosition。
// 所有下游（playbook / auctionverdict / opportunity / BattlePage）一律读这里的结论，
// 不再各自推导。字段保持向后兼容（env.level 仍在），只是取值被统一。
import { buildLeaderPool } from './leaderpool.js';

export const LEVEL_META = {
  freeze: { label: '空仓观望', action: '空仓观望', maxPosition: '0 成', play: '看盘学习，不参与', allowBuy: false },
  cool:   { label: '只看低吸', action: '只看低吸', maxPosition: '1 成', play: '强势股缩量回踩低吸，不打板', allowBuy: true, buyStyle: 'lowonly' },
  warm:   { label: '轻仓试错', action: '轻仓试错', maxPosition: '3-5 成', play: '主线内打首板或低吸', allowBuy: true },
  hot:    { label: '重仓出击', action: '重仓出击', maxPosition: '5-8 成', play: '可上主线龙头', allowBuy: true },
};

// 同一 tick 内 4 个模块会各调一次，按（更新时间 + 涨停池规模）缓存，避免重复读盘。
let cache = { key: null, value: null };

/**
 * 按环境总分推导基础档位（兼容旧缓存 / 历史数据缺 level 的情况）
 */
export function baseLevelOf(env) {
  if (!env) return null;
  if (env.level) return env.level;
  const t = env.total;
  if (t == null) return null;
  return t >= 75 ? 'hot' : t >= 50 ? 'warm' : t >= 30 ? 'cool' : 'freeze';
}

/**
 * 生成唯一决策结论
 * @param {object} state 服务端 state（tick / pools / tradingDay）
 * @returns {{level,baseLevel,label,action,maxPosition,allowBuy,play,score,cycle,
 *            chiefBroken,heightChange,vetoes,headline,note}}
 */
export function buildDecision(state, opts = {}) {
  const t = state?.tick || {};
  const env = t.env || {};
  const key = `${t.updatedAt ?? ''}|${state?.pools?.zt?.length ?? 0}|${state?.tradingDay ?? ''}`;
  if (!opts.force && cache.key === key && cache.value) return cache.value;

  const baseLevel = baseLevelOf(env) || 'cool';
  const score = env.total ?? null;
  const cycle = t.cycleStage || '震荡';

  let chiefBroken = false;
  let heightChange = 0;
  try {
    const leaders = buildLeaderPool(state?.pools, state?.tradingDay, false);
    chiefBroken = !!leaders?.stats?.chiefBroken;
    heightChange = leaders?.stats?.heightChange ?? 0;
  } catch { /* 龙头池异常时退化为纯分数档，不阻塞结论 */ }

  // 否决因子：任一命中即强制 freeze，优先于评分档位。
  const vetoes = [];
  if (chiefBroken) vetoes.push('总龙头断板、高度下降');
  if (cycle === '退潮' || cycle === '冰点') vetoes.push(`情绪周期【${cycle}】`);
  if (score != null && score < 30) vetoes.push('环境评分低于 30（明显亏钱效应）');

  let level;
  if (vetoes.length) level = 'freeze';
  else if (baseLevel === 'hot' && (cycle === '发酵' || cycle === '高潮')) level = 'hot';
  else level = baseLevel;

  const meta = LEVEL_META[level] || LEVEL_META.cool;
  const ready = score != null;
  const scoreText = ready ? `评分 ${score}（${env.label || ''}）` : '环境评分尚未就绪';
  const headline = !ready
    ? `行情数据加载中，暂按【${meta.action}】保守处理，不追高、不打板、不重仓。`
    : level === 'freeze'
      ? `今天空仓观望：${vetoes[0] || '环境不支持'}，${scoreText}。等新周期信号。`
      : level === 'hot'
        ? `今天可重仓：${scoreText} + 周期【${cycle}】，${meta.play}。`
        : level === 'cool'
          ? `今天只看低吸不打板：${scoreText}，${meta.play}，${meta.maxPosition}以内。`
          : `今天轻仓试错：${scoreText}，${meta.play}，${meta.maxPosition}以内。`;

  const value = {
    level,
    baseLevel,
    downgraded: level !== baseLevel,
    label: meta.label,
    action: meta.action,
    maxPosition: meta.maxPosition,
    play: meta.play,
    allowBuy: meta.allowBuy,
    buyStyle: meta.buyStyle || (level === 'freeze' ? 'none' : 'normal'),
    score,
    envLabel: env.label || null,
    cycle,
    chiefBroken,
    heightChange,
    vetoes,
    headline,
    note: '全站唯一决策口径：基础环境评分 + 龙头/周期否决因子。竞价结论、机会榜买入提示、操作手册、今日作战均以此为准。',
  };
  cache = { key, value };
  return value;
}
