// 连板候选选股：从涨停池筛「明天可能继续连板」的票（超短核心需求）
//
// 三类候选（宁缺毋滥，每类最多 6 只，评分 <55 不输出）：
//   一进二：  今日首板，封板早 + 封单大 + 所在板块有高度板带队 + 未炸板
//            → 首板质量决定一进二概率，这是超短胜率最高的一类
//   高位晋级：2-4 板，封板早/封单大/板块最强 → 空间还在，但位置越高风险越大
//   弱转强：  今日曾炸板后回封（筹码充分换手）或昨日断板今日重新走强
//            → 分歧转一致，弱转强是情绪回暖的第一信号
//
// 数据：涨停池（首封时间/封单/连板/炸板数）+ 全市场快照（换手/市值）
import { buildVolRatioMap, volMetricOf, volFields } from './volmetrics.js';
import { riskOf } from './riskgate.js';

const TOP_N = 6;
const MIN_SCORE = 55;
function sealTimeScore(firstSeal) {
  if (!firstSeal) return { score: 3, label: '首封时间未知' };
  const [h, m] = firstSeal.split(':').map(Number);
  const mins = h * 60 + (m || 0);
  if (mins <= 10 * 60) return { score: 25, label: `首封 ${firstSeal.slice(0, 5)}（早盘封板，资金坚决）` };
  if (mins <= 10 * 60 + 30) return { score: 18, label: `首封 ${firstSeal.slice(0, 5)}` };
  if (mins <= 13 * 60) return { score: 10, label: `首封 ${firstSeal.slice(0, 5)}（午后封板）` };
  return { score: 3, label: `首封 ${firstSeal.slice(0, 5)}（尾盘封板，质量弱）` };
}

function sealFundScore(sealFund) {
  if (!sealFund) return { score: 0, label: null };
  const yi = sealFund / 1e8;
  if (yi >= 1) return { score: 25, label: `封单 ${yi.toFixed(2)} 亿（雄厚）` };
  if (yi >= 0.5) return { score: 18, label: `封单 ${yi.toFixed(2)} 亿` };
  if (yi >= 0.2) return { score: 10, label: `封单 ${yi.toFixed(2)} 亿` };
  return { score: 2, label: `封单 ${(sealFund / 1e4).toFixed(0)} 万（偏薄）` };
}

/** 板块高度/热度：industry → { maxLianban, count } */
function industryStats(pools) {
  const map = new Map();
  for (const z of pools?.zt || []) {
    if (!z.industry) continue;
    const g = map.get(z.industry) || { maxLianban: 0, count: 0 };
    g.maxLianban = Math.max(g.maxLianban, z.lianban || 1);
    g.count++;
    map.set(z.industry, g);
  }
  return map;
}

function capScore(floatCap) {
  if (!floatCap) return { score: 0, label: null };
  const yi = floatCap / 1e8;
  if (yi >= 15 && yi <= 150) return { score: 10, label: `流通 ${yi.toFixed(0)} 亿（弹性适中）` };
  if (yi > 150 && yi <= 800) return { score: 6, label: `流通 ${yi.toFixed(0)} 亿` };
  if (yi < 15) return { score: 0, label: `流通 ${yi.toFixed(0)} 亿（微盘，波动大）` };
  return { score: 0, label: `流通 ${yi.toFixed(0)} 亿（大盘，弹性弱）` };
}

function turnoverScore(turnover) {
  if (turnover == null) return { score: 0, label: null };
  if (turnover >= 3 && turnover <= 15) return { score: 8, label: `换手 ${turnover.toFixed(1)}%（适中）` };
  if (turnover > 25) return { score: -5, label: `换手 ${turnover.toFixed(1)}%（过大，分歧重）` };
  return { score: 3, label: `换手 ${turnover.toFixed(1)}%` };
}

function zhaScore(zhaCount) {
  if (zhaCount == null || zhaCount === 0) return { score: 10, label: '未炸板（一封到底）' };
  if (zhaCount === 1) return { score: 5, label: `炸板 ${zhaCount} 次后回封` };
  return { score: 0, label: `炸板 ${zhaCount} 次（封板质量差）` };
}

/** 打平成输出行 */
function row(z, kind, score, reasons, ctx) {
  const vf = volFields(volMetricOf(z.code, ctx), z.auctionVolRatio ?? null);
  return {
    code: z.code, name: z.name, lianban: z.lianban || 1, industry: z.industry || null,
    kind,
    firstSeal: z.firstSeal ? z.firstSeal.slice(0, 5) : null,
    sealFundYi: z.sealFund ? +(z.sealFund / 1e8).toFixed(2) : null,
    turnover: z.turnover ?? null,
    floatCapYi: z.floatCap ? +(z.floatCap / 1e8).toFixed(0) : null,
    zhaCount: z.zhaCount || 0,
    ...vf,
    score: Math.max(0, Math.min(99, score)), reasons: reasons.slice(0, 5),
  };
}

/**
 * 连板候选
 * @param {object} state 服务端 state（pools + marketSweep）
 * @returns {{oneToTwo:Array, highPos:Array, reversal:Array, industryTop:Array, ztTotal:number, note:string}}
 */
export function buildLianbanPicks(state) {
  const pools = state?.pools || {};
  const zt = pools.zt || [];
  const prevZt = pools.prevZt || [];
  const sweepMap = new Map((state?.marketSweep?.rows || []).map((r) => [r.code, r]));
  const volMap = buildVolRatioMap(state);
  const ctx = { volMap, sweepMap };
  const indStats = industryStats(pools);
  const ztSet = new Set(zt.map((z) => z.code));

  // 今日最强方向（涨停家数最多的行业 Top3）
  const industryTop = [...indStats.entries()]
    .sort((a, b) => b[1].count - a[1].count)
    .slice(0, 3)
    .map(([industry, g]) => ({ industry, count: g.count, maxLianban: g.maxLianban }));

  const oneToTwo = [];
  const highPos = [];
  const reversal = [];

  for (const z of zt) {
    const lb = z.lianban || 1;
    const st = indStats.get(z.industry) || { maxLianban: lb, count: 1 };
    const sweep = sweepMap.get(z.code);
    const turnover = z.turnover ?? sweep?.turnover ?? null;
    const floatCap = z.floatCap ?? sweep?.floatCap ?? null;
    const isST = /ST/i.test(z.name || '');
    if (isST || riskOf(z).pass) continue; // 统一排除 ST/退市/业绩暴雷/严重风险（覆盖一进二、高位晋级、炸板回封）
    const base = { ...z, turnover, floatCap };

    // ---- 一进二：今日首板（排除 ST：5% 板玩法不同、风险不可比）----
    if (lb === 1 && !isST) {
      const parts = [];
      let score = 30; // 基础分：首板本身
      const seal = sealTimeScore(z.firstSeal); score += seal.score; if (seal.label) parts.push(seal.label);
      const fund = sealFundScore(z.sealFund); score += fund.score; if (fund.label) parts.push(fund.label);
      // 板块高度：有 3 板以上龙头带队，首板溢价空间大
      if (st.maxLianban >= 5) { score += 20; parts.push(`板块有 ${st.maxLianban} 板龙头带队`); }
      else if (st.maxLianban >= 3) { score += 15; parts.push(`板块有 ${st.maxLianban} 板高度`); }
      else if (st.maxLianban >= 2) { score += 8; parts.push('板块有 2 板'); }
      if (st.count >= 3) { score += 10; parts.push(`板块今日 ${st.count} 家涨停（热度够）`); }
      else if (st.count >= 2) { score += 6; parts.push(`板块今日 ${st.count} 家涨停`); }
      const zs = zhaScore(z.zhaCount); score += zs.score; if (zs.label) parts.push(zs.label);
      const cs = capScore(floatCap); score += cs.score; if (cs.label) parts.push(cs.label);
      const ts = turnoverScore(turnover); score += ts.score; if (ts.label) parts.push(ts.label);
      oneToTwo.push(row(base, '一进二', score, parts, ctx));
    }

    // ---- 高位晋级：2-4 板 ----
    if (lb >= 2 && lb <= 4) {
      const parts = [];
      let score = 25;
      if (lb === 3) { score += 20; parts.push('3 板（板块中军，空间与风险平衡点）'); }
      else if (lb === 2) { score += 15; parts.push('2 板（一进二成功，位置安全）'); }
      else { score += 10; parts.push('4 板（高位，只做最强）'); }
      const seal = sealTimeScore(z.firstSeal); score += seal.score; if (seal.label) parts.push(seal.label);
      const fund = sealFundScore(z.sealFund); score += fund.score; if (fund.label) parts.push(fund.label);
      if (st.count >= 3) { score += 12; parts.push(`板块 ${st.count} 家涨停（最强方向候选）`); }
      const zs = zhaScore(z.zhaCount); score += zs.score; if (zs.label) parts.push(zs.label);
      const ts = turnoverScore(turnover); score += ts.score; if (ts.label) parts.push(ts.label);
      highPos.push(row(base, '高位晋级', score, parts, ctx));
    }

    // ---- 弱转强 A：今日曾炸板后回封 ----
    if ((z.zhaCount || 0) >= 1) {
      const parts = [`今日炸板 ${z.zhaCount} 次后回封（筹码充分换手，抛压释放）`];
      let score = 40;
      if (lb >= 2) { score += 15; parts.push(`${lb} 板弱转强（高度在）`); }
      const seal = sealTimeScore(z.firstSeal); score += seal.score; if (seal.label) parts.push(seal.label);
      const fund = sealFundScore(z.sealFund); score += fund.score; if (fund.label) parts.push(fund.label);
      if (st.count >= 2) { score += 8; parts.push(`板块 ${st.count} 家涨停`); }
      reversal.push(row(base, '炸板回封', score, parts, ctx));
    }
  }

  // ---- 弱转强 B：昨日涨停今日断板但重新走强（反包预期）----
  for (const p of prevZt) {
    if (ztSet.has(p.code)) continue; // 今日仍涨停的归上面几类
    const sweep = sweepMap.get(p.code);
    if (!sweep || sweep.pct == null || sweep.pct < 5) continue;
    if (/ST/i.test(p.name || sweep.name || '') || riskOf({ code: p.code, name: p.name || sweep.name }).pass) continue;
    const st = indStats.get(p.industry) || indStats.get(sweep.industry);
    const parts = [`昨日 ${p.lianban || 1} 板断板，今日重新走强 +${sweep.pct.toFixed(1)}%（反包预期）`];
    let score = 40;
    if (sweep.pct >= 7) { score += 15; parts.push('接近涨停，反包势头强'); }
    if (st?.count >= 2) { score += 8; parts.push(`板块今日 ${st.count} 家涨停（氛围在）`); }
    reversal.push({
      code: p.code, name: p.name || sweep.name, lianban: p.lianban || 1,
      industry: p.industry || sweep.industry || null, kind: '断板反包',
      firstSeal: null, sealFundYi: null,
      turnover: sweep.turnover ?? null,
      floatCapYi: sweep.floatCap ? +(sweep.floatCap / 1e8).toFixed(0) : null,
      zhaCount: 0, pct: sweep.pct,
      score: Math.max(0, Math.min(99, score)), reasons: parts.slice(0, 5),
    });
  }

  const trim = (arr) => arr.sort((a, b) => b.score - a.score).filter((x) => x.score >= MIN_SCORE).slice(0, TOP_N);
  const o2 = trim(oneToTwo);
  const hp = trim(highPos);
  const rv = trim(reversal);

  return {
    oneToTwo: o2,
    highPos: hp,
    reversal: rv,
    industryTop,
    ztTotal: zt.length,
    note: o2.length || hp.length || rv.length
      ? `连板候选来自涨停池实时打分：一进二看首板质量（封板时间/封单/板块高度），高位晋级看 2-4 板强度，弱转强看炸板回封与断板反包。共 ${zt.length} 只涨停中选出 ${o2.length + hp.length + rv.length} 只。`
      : '当前涨停池无达标候选（评分 <55 不输出）——等盘中封板数据积累',
  };
}

