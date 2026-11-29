// 首板优选：从今日首板（涨停池 lianban=1）里打分排序，选出最好的 2-3 只短线标的
//
// 与「连板候选·一进二」的区别：一进二服务于「明日接力」，门槛宽（6 只）；
// 本模块服务于「当日/次日打首板」的精选——门槛严、维度更全（封流比/题材热度/
// 题材生命周期/龙虎榜），只推评分最高的 Top3，宁缺毋滥。
//
// 打分维度（60 分起推）：
//   首封时间(早封=资金坚决) · 封单额 · 封流比(封单/流通市值) · 换手甜区 ·
//   流通市值弹性 · 未炸板 · 题材热度(同行业涨停家数) · 题材生命周期阶段 · 量比
import { themeLifecycle } from './review.js';
import { buildVolRatioMap, volMetricOf, volFields } from './volmetrics.js';
import { riskOf } from './riskgate.js';

const TOP_N = 3;        // 精选只推 3 只
const LIST_N = 8;       // 完整排序列表长度
const MIN_SCORE = 60;   // 精选门槛
const LIST_MIN = 50;    // 上榜门槛

function sealTimeScore(firstSeal) {
  if (!firstSeal) return { score: 0, label: '首封未知' };
  const [h, m] = firstSeal.split(':').map(Number);
  const mins = h * 60 + (m || 0);
  if (mins <= 9 * 60 + 30) return { score: 25, label: `首封 ${firstSeal.slice(0, 5)}（早盘急封，资金坚决）` };
  if (mins <= 10 * 60) return { score: 18, label: `首封 ${firstSeal.slice(0, 5)}` };
  if (mins <= 10 * 60 + 30) return { score: 10, label: `首封 ${firstSeal.slice(0, 5)}` };
  if (mins <= 13 * 60) return { score: 5, label: `首封 ${firstSeal.slice(0, 5)}（午后封板）` };
  return { score: -10, label: `首封 ${firstSeal.slice(0, 5)}（尾盘烂板，质量差）` };
}

function sealFundScore(sealFund) {
  if (!sealFund) return { score: 0, label: null };
  const yi = sealFund / 1e8;
  if (yi >= 1) return { score: 20, label: `封单 ${yi.toFixed(2)} 亿（雄厚）` };
  if (yi >= 0.5) return { score: 14, label: `封单 ${yi.toFixed(2)} 亿` };
  if (yi >= 0.2) return { score: 8, label: `封单 ${yi.toFixed(2)} 亿` };
  return { score: 2, label: `封单 ${(sealFund / 1e4).toFixed(0)} 万（偏薄）` };
}

/**
 * 单只首板打分（firstban 与 firstbanplan 共用，保证口径一致）
 * @param {object} z 涨停池条目（lianban=1）
 * @param {object} ctx { indCount:Map, lcMap:Map, sweepMap:Map, volMap }
 * @returns {{score:number, reasons:string[], industry:string, sealRatio:number|null, turnover:number|null, floatCapYi:number|null}}
 */
export function scoreFirstBan(z, ctx) {
  const { indCount, lcMap, sweepMap, volMap } = ctx;
  const rawInd = z.industry || '其他';
  const tags = [
    ...(Array.isArray(z.kplTags) ? z.kplTags : typeof z.kplTags === 'string' && z.kplTags ? z.kplTags.split(/[、,，/ ]+/) : []),
    ...(Array.isArray(z.themes) ? z.themes : []),
  ].map((t) => String(t || '').trim()).filter((t) => t.length >= 2);
  let ind = rawInd;
  let indN = indCount.get(rawInd) || 1;
  for (const tag of new Set(tags)) {
    const cnt = indCount.get(tag) || 0;
    if (cnt > indN && cnt >= 3) { indN = cnt; ind = tag; }
  }
  const lc = lcMap.get(ind) || lcMap.get(rawInd);
  const sweep = sweepMap.get(z.code);
  const turnover = z.turnover ?? sweep?.turnover ?? null;
  const floatCap = z.floatCap ?? sweep?.floatCap ?? null;
  const sealRatio = z.sealFund && floatCap ? +((z.sealFund / floatCap) * 100).toFixed(2) : null;

  const reasons = [];
  let score = 40; // 基础分：首板本身

  const st = sealTimeScore(z.firstSeal);
  score += st.score; reasons.push(st.label);

  const sf = sealFundScore(z.sealFund);
  score += sf.score; if (sf.label) reasons.push(sf.label);

  // 题材生命周期阶段（优先展示：是最重要的筛选信号）
  if (lc) {
    if (lc.phase === '发酵') { score += 10; reasons.push('题材发酵（主战场）'); }
    else if (lc.phase === '高潮') { score += 8; reasons.push('题材高潮（持有为主）'); }
    else if (lc.phase === '启动') { score += 4; reasons.push('题材启动（试错）'); }
    else if (lc.phase === '分歧') { score -= 6; reasons.push('题材分歧（避高）'); }
    else if (lc.phase === '退潮') { score -= 15; reasons.push('题材退潮（不碰）'); }
  }

  if (sealRatio != null) {
    if (sealRatio >= 5) { score += 12; reasons.push(`封流比 ${sealRatio}%（封板极结实）`); }
    else if (sealRatio >= 3) { score += 8; reasons.push(`封流比 ${sealRatio}%`); }
    else if (sealRatio >= 1) { score += 4; reasons.push(`封流比 ${sealRatio}%`); }
    else { reasons.push(`封流比 ${sealRatio}%（封单偏虚）`); }
  }

  if (turnover != null) {
    if (turnover >= 3 && turnover <= 15) { score += 8; reasons.push(`换手 ${turnover.toFixed(1)}%（甜区）`); }
    else if (turnover > 25) { score -= 5; reasons.push(`换手 ${turnover.toFixed(1)}%（过大，分歧重）`); }
    else { score += 3; reasons.push(`换手 ${turnover.toFixed(1)}%`); }
  }

  if (floatCap) {
    const yi = floatCap / 1e8;
    if (yi >= 15 && yi <= 150) { score += 8; reasons.push(`流通 ${yi.toFixed(0)} 亿（弹性适中）`); }
    else if (yi > 150 && yi <= 300) { score += 4; reasons.push(`流通 ${yi.toFixed(0)} 亿`); }
    else if (yi < 15) { reasons.push(`流通 ${yi.toFixed(0)} 亿（微盘）`); }
  }

  if (!z.zhaCount) { score += 10; reasons.push('未炸板（一封到底）'); }
  else if (z.zhaCount === 1) { score += 3; reasons.push('炸板 1 次后回封'); }

  if (indN >= 5) { score += 12; reasons.push(`题材 ${ind} 今日 ${indN} 家涨停（最热方向）`); }
  else if (indN >= 3) { score += 8; reasons.push(`题材 ${ind} 今日 ${indN} 家涨停`); }
  else if (indN >= 2) { score += 4; reasons.push(`题材 ${ind} 今日 ${indN} 家涨停`); }

  const vm = volMetricOf(z.code, { volMap, sweepMap });
  if (vm.src === 'em') {
    if (vm.volRatio >= 3) { score += 8; reasons.push(`量比 ${vm.volRatio}（放量确认）`); }
    else if (vm.volRatio >= 1.5) { score += 4; reasons.push(`量比 ${vm.volRatio}`); }
  }

  return {
    score: Math.max(0, Math.min(150, Math.round(score))),
    reasons: reasons.slice(0, 8),
    industry: ind,
    sealRatio,
    turnover,
    floatCapYi: floatCap ? +(floatCap / 1e8).toFixed(0) : null,
    volRatio: vm.volRatio ?? null,
  };
}

/**
 * 首板优选
 * @param {object} state 服务端 state（pools + marketSweep + tick）
 * @returns {{top:Array, all:Array, firstBanTotal:number, note:string}}
 */
export function buildFirstBanPicks(state) {
  const pools = state?.pools || {};
  const zt = pools.zt || [];
  const zb = pools.zb || [];
  const prevZt = pools.prevZt || [];
  const sweepMap = new Map((state?.marketSweep?.rows || []).map((r) => [r.code, r]));
  const ctx = { volMap: buildVolRatioMap(state), sweepMap };

  // 题材热度（同行业或同主流概念标签涨停家数取高者）与生命周期阶段
  const indCount = new Map();
  for (const z of zt) {
    const k = z.industry || '其他';
    indCount.set(k, (indCount.get(k) || 0) + 1);
    const tags = [
      ...(Array.isArray(z.kplTags) ? z.kplTags : typeof z.kplTags === 'string' && z.kplTags ? z.kplTags.split(/[、,，/ ]+/) : []),
      ...(Array.isArray(z.themes) ? z.themes : []),
    ].map((t) => String(t || '').trim()).filter((t) => t.length >= 2);
    for (const tag of new Set(tags)) {
      if (tag !== k) indCount.set(tag, (indCount.get(tag) || 0) + 1);
    }
  }
  const lcMap = new Map(themeLifecycle(zt, zb, prevZt).map((l) => [l.industry, l]));

  const ctx2 = { indCount, lcMap, sweepMap, volMap: ctx.volMap };
  const out = [];
  for (const z of zt) {
    if ((z.lianban || 1) !== 1) continue;          // 只要首板
    if (/ST/i.test(z.name || '') || riskOf(z).pass) continue; // 排除 ST 与统一避雷
    const s = scoreFirstBan(z, ctx2);
    out.push({
      code: z.code, name: z.name, industry: s.industry,
      firstSeal: z.firstSeal ? z.firstSeal.slice(0, 5) : null,
      sealFundYi: z.sealFund ? +(z.sealFund / 1e8).toFixed(2) : null,
      sealRatio: s.sealRatio, turnover: s.turnover, floatCapYi: s.floatCapYi,
      zhaCount: z.zhaCount || 0,
      industryZt: indCount.get(s.industry) || 1,
      phase: lcMap.get(s.industry)?.phase || null,
      ...volFields(volMetricOf(z.code, ctx2), null),
      score: s.score,
      reasons: s.reasons,
    });
  }

  out.sort((a, b) => b.score - a.score);
  const top = out.filter((x) => x.score >= MIN_SCORE).slice(0, TOP_N);
  const all = out.filter((x) => x.score >= LIST_MIN).slice(0, LIST_N);

  return {
    top,
    all,
    firstBanTotal: out.length,
    note: top.length
      ? `首板优选 = 首封时间 + 封单/封流比 + 换手甜区 + 市值弹性 + 未炸板 + 题材热度与阶段 + 量比 综合打分。今日 ${out.length} 只首板中精选 ${top.length} 只（≥${MIN_SCORE} 分）。打板仍以竞价承接为准，评分是盘前筛选不是买入保证。`
      : `今日 ${out.length} 只首板无评分 ≥${MIN_SCORE} 的标的（宁缺毋滥），可看下方完整排序或等待盘中新首板。`,
  };
}
