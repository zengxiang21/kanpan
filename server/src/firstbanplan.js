// 盘前首板优选计划：明日 3 个方向 × 每方向 3 只 + 次日竞价后最强板块验证
//
// 与 firstban.js（当日首板 Top3）的分工：
//   firstban.js —— 「今天已经涨停的票，现在打分」服务盘中/当日打板精选；
//   本模块     —— 服务「盘前手册」：用收盘涨停池为次日准备 3 个方向的弹药
//                （每方向 3 只），次日 9:25 竞价定稿后用竞价雷达数据验证
//                哪个方向最强——只打最强方向，其余放弃（竞价不验证不打）。
//
// 方向分 = 成员均分 + 题材生命周期阶段分 + 热度家数分；
// 竞价验证：auction.directions 与计划方向按行业名匹配，比强度（strength 口径
// 与竞价雷达一致 = 家数×2 + 平均高开×8 + 金额/5000万）。
import { themeLifecycle } from './review.js';
import { resolveDirection, BRIDGE_NOTE } from './directionkey.js';
import { buildVolRatioMap } from './volmetrics.js';
import { scoreFirstBan } from './firstban.js';
import { gateRows } from './riskgate.js';

const DIR_N = 3;       // 优选方向数
const STOCK_N = 3;     // 每方向股票数

const PHASE_BONUS = { 发酵: 20, 高潮: 15, 启动: 8, 分歧: -8, 退潮: -20 };

/**
 * 盘前首板优选计划
 * @param {object} state 服务端 state（pools + marketSweep）
 * @returns {{directions:Array, firstBanTotal:number, tradingDay:string|null, note:string}}
 */
export function buildFirstBanPlan(state) {
  const pools = state?.pools || {};
  const ztAll = pools.zt || [];
  const zb = pools.zb || [];
  const prevZt = pools.prevZt || [];
  const sweepMap = new Map((state?.marketSweep?.rows || []).map((r) => [r.code, r]));

  // 题材热度（全部涨停，含连板）与生命周期
  const indCount = new Map();
  for (const z of ztAll) {
    const k = z.industry || '其他';
    indCount.set(k, (indCount.get(k) || 0) + 1);
  }
  const lcMap = new Map(themeLifecycle(ztAll, zb, prevZt).map((l) => [l.industry, l]));
  const ctx = { indCount, lcMap, sweepMap, volMap: buildVolRatioMap(state) };

  // 只打首板（lianban=1，排除 ST），按方向分组
  const firsts = ztAll.filter((z) => (z.lianban || 1) === 1 && !/ST/i.test(z.name || ''));
  const byInd = new Map();
  for (const z of firsts) {
    const s = scoreFirstBan(z, ctx);
    const g = byInd.get(s.industry) || { industry: s.industry, stocks: [] };
    g.stocks.push({
      code: z.code, name: z.name,
      firstSeal: z.firstSeal ? z.firstSeal.slice(0, 5) : null,
      sealFundYi: z.sealFund ? +(z.sealFund / 1e8).toFixed(2) : null,
      sealRatio: s.sealRatio, turnover: s.turnover, floatCapYi: s.floatCapYi,
      volRatio: s.volRatio,
      score: s.score, reasons: s.reasons,
    });
    byInd.set(s.industry, g);
  }

  const dirs = [...byInd.values()].map((g) => {
    const avg = g.stocks.reduce((a, b) => a + b.score, 0) / g.stocks.length;
    const phase = lcMap.get(g.industry)?.phase || null;
    const phaseBonus = PHASE_BONUS[phase] || 0;
    const ztCount = indCount.get(g.industry) || g.stocks.length;
    const score = Math.round(avg + phaseBonus + Math.min(15, ztCount * 3));
    return {
      industry: g.industry,
      score,
      phase,
      ztCount,
      firstCount: g.stocks.length,
      stocks: (() => { const g0 = gateRows(g.stocks); return g0.safe.concat(g0.warned).sort((a, b) => b.score - a.score).slice(0, STOCK_N); })(),   // 避雷（仅剔 pass，保留 warn）后取前 N
    };
  });
  dirs.sort((a, b) => b.score - a.score);

  // globalRank = 全场排名（入选后可看出是否有更高分方向因弹药不足被跳过）
  const ranked = dirs.map((d, i) => ({ ...d, globalRank: i + 1 }));

  // 优先选有 3 只的方向；不足 3 个方向时放宽到家数少的
  let picked = ranked.filter((d) => d.stocks.length >= STOCK_N);
  if (picked.length < DIR_N) {
    const rest = ranked.filter((d) => !picked.includes(d));
    picked = [...picked, ...rest].slice(0, DIR_N);
  } else {
    picked = picked.slice(0, DIR_N);
  }
  // 盘前最强 = 入选三方向里评分最高者（picked 已按 score 降序）；前端不依赖数组顺序
  picked = picked.map((d, i) => ({ ...d, rank: i + 1, isPreTop: i === 0 }));

  return {
    directions: picked,
    firstBanTotal: firsts.length,
    tradingDay: state?.tradingDay || null,
    note: picked.length
      ? `首板优选 = 按题材分组后取方向评分 Top${DIR_N}（成员均分 + 题材阶段 + 涨停家数），每方向取 ${STOCK_N} 只高分首板。次日 9:25 竞价定稿后自动验证方向强弱——竞价不验证的方向放弃，只打最强方向。打板有炸板风险（-10%），单方向 1-2 成仓。`
      : `今日无首板（${firsts.length} 只），无法生成优选计划——等明日涨停池数据。`,
  };
}

/**
 * 竞价后最强板块验证：把盘前计划与今日竞价雷达对照，推出最强方向
 * @param {object} plan buildFirstBanPlan 的结果
 * @param {object} auction 竞价雷达结果（directions/mode）
 * @returns {{ok:boolean, mode:string, strongest:object|null, outside:object|null, verifications:Array, advice:string, note:string}}
 */
export function deriveAuctionStrongest(plan, auction, co = null) {
  const dirs = auction?.directions || [];
  const mode = auction?.mode || 'preview';
  const planDirs = plan?.directions || [];

  const verifications = planDirs.map((d) => {
    // 计划方向是东财细分名、竞价方向是证监会门类长名，同名匹配永远失败；
    // 传入 co（方向桥接表）后按共现成分股择优匹配。
    const hit = resolveDirection(d.industry, co, dirs);
    const a = hit?.dir || null;
    return {
      industry: d.industry,
      planScore: d.score,
      via: hit?.via || null,
      bridged: hit?.via === 'bridge' ? hit.long : null,
      auction: a
        ? { count: a.count, avgGap: a.avgGap, strength: a.strength, top: a.top, topCode: a.topCode || null, amount: a.amount ?? null }
        : null,
      verified: !!a && a.count >= 2 && a.avgGap > 0,
      strong: !!a && a.strength >= 150,
    };
  });

  const matched = verifications.filter((v) => v.auction).sort((a, b) => b.auction.strength - a.auction.strength);
  const strongest = matched[0] || null;

  // 竞价自选最强但不在计划内的方向（新方向提示）
  const plannedLongs = new Set(verifications.map((v) => v.bridged).filter(Boolean));
  const outside = dirs.find((x) => !planDirs.some((d) => d.industry === x.direction) && !plannedLongs.has(x.direction)) || null;

  let advice;
  if (mode !== 'auction') {
    advice = '竞价未开始（9:15-9:25 虚拟匹配勿信、9:25 定稿）——当前为预演口径，竞价开始后自动验证三方向强弱。';
  } else if (strongest && strongest.strong) {
    const a = strongest.auction;
    advice = `竞价验证：${strongest.industry} 最强（${a.count} 只高开均 +${a.avgGap}% · 强度 ${a.strength}）——今日只打这个方向的首板，其余两个方向放弃；龙头 ${a.top || '-'} 高开不炸再上。`;
  } else if (strongest) {
    const a = strongest.auction;
    advice = `${strongest.industry} 相对最强但强度不足（强度 ${a.strength}，高开均 +${a.avgGap}%）——轻仓试错 1 成，或不打等盘中确认。`;
  } else {
    advice = `三个计划方向均未在竞价中出现（家数/高开不足）——今日不强行打板，管住手等盘中新方向${outside ? `；竞价自选最强是 ${outside.direction}（${outside.count} 只 · 强度 ${outside.strength}），可作替补观察` : ''}。`;
  }

  return {
    ok: !!strongest,
    mode,
    strongest,
    outside: outside ? { direction: outside.direction, count: outside.count, avgGap: outside.avgGap, strength: outside.strength } : null,
    verifications,
    advice,
    note: '验证口径：竞价雷达 directions（家数×2 + 平均高开×8 + 金额/5000万）与计划方向匹配；强度 ≥150 且 ≥2 家高开为正 = 验证通过。' + BRIDGE_NOTE,
  };
}
