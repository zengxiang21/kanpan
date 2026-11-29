// 竞价结论引擎：9:25 定稿后基于竞价雷达结果，输出「今天能不能出手」
// 1) 竞价量能：今日竞价候选总额 vs 近 5 个交易日存档中位数（auctionstore 同口径）
// 2) 最强方向 Top2（雷达页同口径：强度=家数×2+平均高开×8+金额/5000万）
// 3) 竞价最强票 1-5 只（高开档位+竞价金额+方向强度+连板高度+封单 综合打分，带理由）
// 4) 弱转强：昨日涨停/炸板池今日竞价重新走强（分歧转一致/炸板修复）
// 5) 出手结论：量能水平 × 方向集中度 × 大盘环境 → 可出手 / 试错 / 观望
// 6) 板块方向盘（2026-11-11）：先过板块关再谈个股。跟风家数 <3 的方向不成主线，
//    独苗活口（全市场仅 1 只候选）一律划叉——安泰集团/煤炭那种"只有一个活口"的高开，
//    是给昨天资金出货的，不是买点。划叉票：sector.cross=true，排在可选票之后。
// 7) 竞价排雷（2026-11-11）：泰尔股份（7.01%高开/2板/dev30 40%）与天奇股份（4.78%高开但
//    竞价换手仅0.53%/弱于昨日实体5.23%）竞价接进去就是大面。按"高位偏离+溢价透支+承接不足"
//    加权，权重≥2 即划叉。已移植开源 wanglonggg 的前收质量/回撤缓冲两因子补强打分。
import { listAuctionDates, getAuctionByDate } from './auctionstore.js';
import { historyState } from './history.js';
import { buildVolRatioMap, volMetricOf, volFields } from './volmetrics.js';
import { rankLeaders, pickFollowStocks, trapNotes } from './follow.js';
import { buildDecision } from './decision.js';
import { auctionSampleCheck } from './auctionsample.js';

const MEDIAN_DAYS = 5;

function median(nums) {
  const a = nums.filter((n) => Number.isFinite(n)).sort((x, y) => x - y);
  if (!a.length) return null;
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

/** 竞价量能：今日候选竞价总额 vs 近5日存档中位数 */
export function auctionEnergy(today, rows, date) {
  const total = (rows || []).reduce((s, r) => s + (r.amount || 0), 0);
  const hist = [];
  for (const d of (listAuctionDates() || [])) {
    if (d === date) continue;
    const snap = getAuctionByDate(d);
    const amt = (snap?.rows || []).reduce((s, r) => s + (r.amount || 0), 0);
    if (amt > 0) hist.push(amt);
    if (hist.length >= MEDIAN_DAYS) break;
  }
  const base = median(hist);
  const ratio = base ? +(total / base).toFixed(2) : null;
  const label = ratio == null ? '无历史基准' : ratio >= 1.2 ? '放量' : ratio <= 0.8 ? '缩量' : '平量';
  return { total: Math.round(total), base: base ? Math.round(base) : null, ratio, label, histDays: hist.length };
}

// ================= 板块方向盘（2026-11-11）=================
// 竞价结论必须先看板块再谈个股：独苗活口（全市场该行业只有 1 只涨停基因候选）= 无跟风、无梯队，
// 昨天的资金只有这一个出口，今天高开就是给他们出货——2026-11-11 煤炭只剩安泰集团一只活口，
// 竞价看着最强，接盘即闷杀。这类票一律划叉，不作为出手依据。
// 口径：auction.directions[].count 是 rows 截断成 40 之前统计的全市场真实候选广度。
const SECTOR_GATE = { minBreadth: 3, strongBreadth: 5, strongGap: 2 };

/**
 * 板块健康度：跟风家数（梯队）× 平均高开（资金认不认）× 今日封板家数
 * @returns {{direction,count,avgGap,sealed,rank,known,level,cross,label,note}}
 *   level: strong 主线 / ok 有板块 / thin 梯队单薄 / solo 独苗活口 / weak 板块不认 / unknown 无数据
 */
export function sectorHealth(direction, dirs) {
  const list = dirs || [];
  const key = direction || '其他';
  const idx = list.findIndex((x) => x.direction === key);
  const d = idx >= 0 ? list[idx] : null;
  const count = d?.count || 0;
  const avgGap = d?.avgGap ?? null;
  const sealed = d?.sealed || 0;
  const base = { direction: key, count, avgGap, sealed, rank: idx >= 0 ? idx + 1 : null };
  const yi = (v) => (v == null ? '' : ` · 均+${v}%`);
  if (!d) return { ...base, known: false, level: 'solo', cross: true, label: '✗ 未上榜', note: '该行业未进入今日方向聚合榜（跟风家数/强度不足），无法确认板块效应，按独苗谨慎处理' };
  if (count <= 1) return { ...base, known: true, level: 'solo', cross: true, label: '✗ 独苗活口', note: `板块独苗：全市场仅 1 只涨停基因候选，无跟风无梯队（安泰集团/煤炭式陷阱，接盘即闷杀）` };
  if (count === 2) return { ...base, known: true, level: 'thin', cross: true, label: '✗ 梯队单薄', note: `跟风仅 2 只，板块梯队单薄、接力资金不足` };
  if (avgGap != null && avgGap <= 0) return { ...base, known: true, level: 'weak', cross: true, label: '✗ 板块不认', note: `板块 ${count} 只但平均高开 ${avgGap}%（资金不认，独走高开易炸）` };
  if (count >= SECTOR_GATE.strongBreadth && (avgGap == null || avgGap >= SECTOR_GATE.strongGap)) {
    return { ...base, known: true, level: 'strong', cross: false, label: '★ 主线', note: `板块 ${count} 只跟风${yi(avgGap)}${sealed ? ` · ${sealed} 只封板` : ''}，主线明确` };
  }
  return { ...base, known: true, level: 'ok', cross: false, label: '✓ 有板块', note: `板块 ${count} 只跟风${yi(avgGap)}${sealed ? ` · ${sealed} 只封板` : ''}` };
}

// ================= 竞价排雷（2026-11-11）=================
// 实证：泰尔股份（竞价7.01%/2板/dev10 24%/dev30 40%）与天奇股份（竞价4.78%/换手仅0.53%/
// 弱于昨日实体5.23%）竞价接进去就是大面。两者死因全部是 9:25 竞价就能看到的信号。
// 阈值已用 20261111 全部 34 只候选校准：监管线 33/34 只都有 → 无区分度，不作为排雷条件。
//
// 2026-11-11 二次校正（用户反馈）：**涨幅偏离不是否决项**。
// 10日涨 50% 往往正是短线龙头的特征，一划叉就把最该打的票毙掉了。
// 现改为：涨幅偏离 → w=0 提示（"短线龙头特征"）；异动核查线 → w=0 提示（"可能快触发异动"）。
// 真正的大面信号只剩三条：竞价没越过昨日实体 / 连板高开溢价透支 / 高开但承接不足。
const RISK_GATE = {
  aheadFloor: -3,      // 竞价没越过昨日实体超过 3% = 高开但无新意
  highGap: 6.5,        // 逼近一字
  weakTurnover: 0.6,   // 竞价换手（竞价额/流通市值，%）
  weakTurnoverGap: 4,  // 配合"高开≥4% 却承接不足"
  crossWeight: 2,      // 风险权重累计 ≥2 → 划叉
  dev10: 20,           // 10日涨幅偏离提示线（仅提示，不否决）
  dev30: 30,           // 30日涨幅偏离提示线（仅提示，不否决）
  trigWarnGain: 30,    // 再涨 ≤30% 即触发异动核查 → 升级为⚠临近提示
};

/**
 * 单票竞价排雷：返回 [{w 权重, level, text}]
 *   level='veto'（w>0）：大面信号，累计权重 ≥ crossWeight 即划叉
 *   level='warn'（w=0）：只提示不否决（短线龙头特征 / 可能快触发异动）
 */
export function auctionRisks(r) {
  const out = [];
  const gap = r.gap == null ? null : Number(r.gap);
  const ahead = r.gapAhead == null ? null : Number(r.gapAhead);
  const lb = r.lianban || 1;
  if (ahead != null && ahead <= RISK_GATE.aheadFloor && gap != null && gap >= 2) {
    // 同时显示「今日高开 / 昨日涨幅」比例：20cm 股票昨日基数大，单看绝对值会误判
    const prevTxt = r.prevPct != null ? `昨日涨${r.prevPct.toFixed(1)}%` : '昨日涨幅未知';
    const ratioTxt = (r.prevPct != null && r.prevPct > 0) ? `=昨日的${(gap / r.prevPct * 100).toFixed(0)}%` : '';
    out.push({ w: 1, level: 'veto', text: `竞价没越过昨日实体 ${ahead.toFixed(1)}%（${prevTxt}，今日高开仅${gap.toFixed(1)}%${ratioTxt}，昨日资金在出）` });
  }
  if (gap != null && gap >= RISK_GATE.highGap && lb >= 2) {
    out.push({ w: 2, level: 'veto', text: `${lb}板高开 ${gap.toFixed(1)}%，溢价透支且逼近一字、买入难度大` });
  }
  if (r.openTurnoverPct != null && r.openTurnoverPct < RISK_GATE.weakTurnover && gap != null && gap >= RISK_GATE.weakTurnoverGap) {
    out.push({ w: 2, level: 'veto', text: `高开 ${gap.toFixed(1)}% 但竞价换手仅 ${r.openTurnoverPct}%（承接不足，开盘就砸）` });
  }
  // 9:20→9:25 竞价分时轨迹排雷：9:20 不可撤单后价格持续被卖单砸落 ≥2.5%（撤单诱多/砸盘瀑布）
  if (r.code) {
    const smp = auctionSampleCheck(r.code);
    if (smp?.trajectory === 'dump') {
      out.push({
        w: 2,
        level: 'veto',
        text: `9:20→9:25 竞价被砸 ${smp.priceSlope}%（9:20 ${smp.gap920?.toFixed?.(1) ?? '—'}% → 9:25 ${smp.gap925?.toFixed?.(1) ?? '—'}%，主力撤单/砸盘瀑布）`,
      });
    }
  }
  // ---- 以下均为提示项（w=0，不参与划叉）----
  if (r.dev30 != null && r.dev30 >= RISK_GATE.dev30) {
    out.push({ w: 0, level: 'warn', text: `30日涨幅偏离 ${r.dev30.toFixed(0)}%（短线龙头特征，非否决项）` });
  }
  if (r.dev10 != null && r.dev10 >= RISK_GATE.dev10) {
    out.push({ w: 0, level: 'warn', text: `10日涨幅偏离 ${r.dev10.toFixed(0)}%（短线龙头特征，非否决项）` });
  }
  // 异动核查线：用项目已有的 yidong 监管线数据做精准提示（临近才标⚠）
  if (r.trigRule) {
    const near = r.trigGain != null && r.trigGain <= RISK_GATE.trigWarnGain;
    const left = r.trigGain != null ? `再涨 ${r.trigGain.toFixed(0)}% 触发` : '已处监管区间';
    out.push({
      w: 0,
      level: near ? 'warn' : 'info',
      text: near
        ? `${left}${r.trigRule}异动核查——临近，注意监管风险`
        : `${r.trigRule}监管区间（${left}）`,
    });
  }
  return out;
}

// ---------- 开源 wanglonggg 因子移植（我原方案缺的两维）----------
// 前收质量：昨日K线收盘位置（承接强弱）；回撤缓冲：距20日高（反包空间）
function ghFactors(code) {
  const b = historyState.bars[code];
  if (!b || b.length < 22) return null;
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
  let rows = b.map((x) => ({ d: String(x[0]).slice(0, 10), c: +x[2], h: +x[3], l: +x[4] }));
  if (rows.length && rows[rows.length - 1].d === today) rows = rows.slice(0, -1);
  if (rows.length < 22) return null;
  const yb = rows[rows.length - 1];
  const pq = yb.h > yb.l ? (yb.c - yb.l) / (yb.h - yb.l) : null;
  const last = rows[rows.length - 1].c;
  const hi20 = Math.max(...rows.slice(-20).map((x) => x.h));
  const dd = hi20 > 0 ? (last - hi20) / hi20 * 100 : null;
  return { prevCloseQuality: pq, drawdown20: dd };
}

/** 单票竞价强度分 + 理由（2026-11-08 恢复原打分规则：高开档位+金额+方向+连板+封单+龙虎榜，不加竞价换手维度） */
function scoreAuctionStock(r, dirRank, dirMeta) {
  const reasons = [];
  let score = 0;
  const gap = r.gap == null ? null : Number(r.gap);
  if (gap != null) {
    if (gap >= 7) { score += 10; reasons.push(`高开 ${gap.toFixed(1)}%（接近一字，买入难度大）`); }
    else if (gap >= 5) { score += 20; reasons.push(`高开 ${gap.toFixed(1)}% 强势`); }
    else if (gap >= 3) { score += 25; reasons.push(`高开 ${gap.toFixed(1)}% 承接健康`); }
    else if (gap >= 2) { score += 15; reasons.push(`高开 ${gap.toFixed(1)}%`); }
    else if (gap >= 0) { score += 5; reasons.push(`平开 ${gap.toFixed(1)}%`); }
    else { score += 8; reasons.push(`低开 ${gap.toFixed(1)}%（分歧窗口）`); }
  }
  if (r.amount) { score += Math.min(25, (r.amount / 1e8) * 8); reasons.push(`竞价成交 ${(r.amount / 1e8).toFixed(2)} 亿`); }
  const rank = dirRank.get(r.direction);
  if (rank === 1) { score += 15; reasons.push('今日最强方向'); }
  else if (rank === 2) { score += 10; reasons.push('第二强方向'); }
  else if (rank === 3) { score += 5; }
  if ((r.lianban || 0) >= 3) { score += 15; reasons.push(`${r.lianban} 板高度`); }
  else if (r.lianban === 2) { score += 10; reasons.push('2 板'); }
  if (r.sealFund) { score += Math.min(10, (r.sealFund / 1e8) * 3); reasons.push(`封单 ${(r.sealFund / 1e8).toFixed(2)} 亿`); }
  // 板块方向盘：跟风家数不达标的票直接扣分并标注，绝不因"高开大"就给高分
  const dm = dirMeta?.get(r.direction || '其他');
  if (dm) {
    if (dm.count <= 1) { score -= 30; reasons.push(`✗ 板块独苗活口（${r.direction || '其他'} 仅 1 只候选，无跟风）`); }
    else if (dm.count === 2) { score -= 18; reasons.push(`✗ 梯队单薄（${r.direction || '其他'} 仅 2 只）`); }
    else if (dm.avgGap != null && dm.avgGap <= 0) { score -= 15; reasons.push(`✗ 板块平均高开 ${dm.avgGap}%（资金不认）`); }
    else if (dm.count >= 5 && dm.avgGap != null && dm.avgGap >= 2) { score += 8; reasons.push(`${r.direction} 主线（${dm.count} 只 · 均+${dm.avgGap}%）`); }
  }
  if (r.lhb) { score += 8; reasons.push('昨日龙虎榜'); }
  // 竞价排雷（2026-11-11）：泰尔/天奇式大面的共同特征，按权重扣分并标注
  const risks = auctionRisks(r);
  const riskW = risks.reduce((s, x) => s + x.w, 0);
  if (riskW > 0) {
    score -= Math.min(30, riskW * 8);
    for (const x of risks) reasons.push(`✗ ${x.text}`);
  }
  // 开源 wanglonggg 因子移植：前收质量 + 回撤缓冲（原方案缺的两维）
  const gh = ghFactors(r.code);
  if (gh) {
    if (gh.prevCloseQuality != null && gh.prevCloseQuality >= 0.7) { score += 5; reasons.push('昨收高位（承接强）'); }
    else if (gh.prevCloseQuality != null && gh.prevCloseQuality <= 0.3) { score -= 3; reasons.push('昨收低位（承接弱）'); }
    if (gh.drawdown20 != null && gh.drawdown20 <= -15) { score += 4; reasons.push(`距20日高 ${Math.abs(gh.drawdown20).toFixed(0)}%（反包空间）`); }
  }
  // 9:20→9:24→9:25 向上抢筹轨迹加分（区分真金白银点火 vs 假挂单）
  if (r.code) {
    const smp = auctionSampleCheck(r.code);
    if (smp?.trajectory === 'rush') {
      score += 12;
      reasons.push(`9:20→9:25 阶梯向上抢筹（+${smp.priceSlope}%${smp.tailBurstRatio != null ? ` · 尾分钟量占${smp.tailBurstRatio}%` : ''}）`);
    }
  }
  return { score: Math.round(score), reasons, risks, riskW };
}

/**
 * 分组选票等外部模块共用的划叉判定（与竞价结论完全同口径，避免两处规则漂移）
 * @param {object} row 竞价雷达行（需 direction/gap/gapAhead/dev10/dev30/openTurnoverPct/lianban）
 * @param {Array} dirs auction.directions
 */
export function auctionVeto(row, dirs) {
  const sec = sectorHealth(row?.direction, dirs);
  const risks = auctionRisks(row || {});
  const riskW = risks.reduce((s, x) => s + x.w, 0);
  const crossSector = sec.cross;
  const crossRisk = !crossSector && riskW >= RISK_GATE.crossWeight;
  return {
    cross: crossSector || crossRisk,
    crossSector,
    crossRisk,
    riskW,
    riskItems: risks,                                  // 原始项（含 w/level），供外部区分 ✗/⚠
    risks: risks.filter((x) => x.w > 0).map((x) => x.text),   // 划叉理由（否决项）
    warns: risks.filter((x) => x.w === 0).map((x) => x.text), // 提示理由（不否决）
    sector: { direction: sec.direction, count: sec.count, avgGap: sec.avgGap, level: sec.level, label: sec.label, note: sec.note },
  };
}

/**
 * 竞价结论（竞价雷达页 + 操作手册共用）
 * @param {object} state 服务端 state（pools/tick）
 * @param {object} auction 竞价雷达结果（rows/directions/mode）
 * @param {string} [date] 交易日（默认 state.tradingDay）
 */
export function buildAuctionVerdict(state, auction, date = state?.tradingDay) {
  const rows = auction?.rows || [];
  const dirs = auction?.directions || [];
  if (!rows.length) {
    const d = buildDecision(state);
    return {
      ok: false,
      note: '暂无竞价候选数据（竞价时段 9:15 后实时生成）',
      decision: { level: d.level, action: d.action, maxPosition: d.maxPosition, allowBuy: d.allowBuy, buyStyle: d.buyStyle, vetoes: d.vetoes, headline: d.headline },
    };
  }
  const dirRank = new Map(dirs.slice(0, 3).map((d, i) => [d.direction, i + 1]));
  // 板块健康度表：打分、划叉、出手闸门共用同一口径
  const dirMeta = new Map(dirs.map((d) => [d.direction, sectorHealth(d.direction, dirs)]));

  // 1) 量能
  const energy = auctionEnergy(null, rows, date);

  // 2) 最强方向 Top2：每个方向带龙头排序 + 可套利跟随票（一字防坑口径）
  const hotDirs = new Set(dirs.slice(0, 3).map((d) => d.direction));
  const topDirs = dirs.slice(0, 2).map((d) => {
    const dirRows = rows.filter((r) => r.direction === d.direction);
    const leaders = rankLeaders(dirRows, 2);
    const leaderCodes = new Set(leaders.map((l) => l.code));
    const { follows, traps } = pickFollowStocks(new Set([d.direction]), rows, state?.pools, {
      hotDirs, excludeCodes: leaderCodes,
    });
    const sec = sectorHealth(d.direction, dirs);
    return {
      direction: d.direction, count: d.count, strength: d.strength,
      avgGap: d.avgGap, amount: d.amount, top: d.top, topCode: d.topCode || null,
      sealed: d.sealed ?? null,
      sector: { direction: sec.direction, count: sec.count, avgGap: sec.avgGap, sealed: sec.sealed, level: sec.level, label: sec.label, cross: sec.cross, note: sec.note },
      leaders: leaders.map((l) => ({ ...l, cross: sec.cross })),
      follows: follows.map((f) => ({ ...f, cross: sec.cross })),
      traps: trapNotes(traps),
    };
  });

  // 3) 竞价最强票 1-5 只
  const sweepMap = new Map((state?.marketSweep?.rows || []).map((r) => [r.code, r]));
  const ctx = { volMap: buildVolRatioMap(state), sweepMap };
  // 全量打分 + 板块/排雷划叉判定（picks 与 defused 共用，保证口径一致）
  const scoredAll = rows
    .map((r) => ({ r, ...scoreAuctionStock(r, dirRank, dirMeta) }))
    .map((x) => ({ ...x, sector: sectorHealth(x.r.direction, dirs) }))
    // 划叉 = 板块不成立（独苗/薄梯队/板块不认）或 竞价排雷权重达线（泰尔/天奇式大面）
    .map((x) => ({
      ...x,
      cross: x.sector.cross || x.riskW >= RISK_GATE.crossWeight,
      crossSector: x.sector.cross,
      crossRisk: !x.sector.cross && x.riskW >= RISK_GATE.crossWeight,
    }))
    .sort((a, b) => b.score - a.score);

  const toPick = (x) => {
    const sw = sweepMap.get(x.r.code);
    // 竞价换手（2026-11-08 主口径）：竞价成交额/流通市值，量级直观
    const openTurnoverPct = Number.isFinite(x.r.amount) && sw?.floatCap > 0 ? +((x.r.amount / sw.floatCap) * 100).toFixed(2) : null;
    return {
      code: x.r.code, name: x.r.name, gap: x.r.gap, amount: x.r.amount, lianban: x.r.lianban || null, direction: x.r.direction, sealFund: x.r.sealFund || null, score: x.score,
      // 排雷理由置顶：✗=划叉（不能进）在前，⚠=提示（短线龙头特征/可能快触发异动）在后
      reasons: [x.sector.note, ...x.risks.filter((z) => z.w > 0).map((z) => `✗ ${z.text}`), ...x.risks.filter((z) => z.w === 0).map((z) => `⚠ ${z.text}`), ...x.reasons.filter((t) => !t.startsWith('✗ ') && !t.startsWith('⚠ '))].slice(0, 7),
      cross: x.cross,
      crossSector: x.crossSector,
      crossRisk: x.crossRisk,
      riskWeight: x.riskW,
      risks: x.risks.filter((z) => z.w > 0).map((z) => z.text),
      warns: x.risks.filter((z) => z.w === 0).map((z) => z.text),
      sector: { direction: x.sector.direction, count: x.sector.count, avgGap: x.sector.avgGap, sealed: x.sector.sealed, level: x.sector.level, label: x.sector.label },
      openTurnoverPct,
      ...volFields(volMetricOf(x.r.code, ctx), x.r.auctionVolRatio ?? null),
    };
  };

  // 竞价最强票：按强度分取前 5（排雷扣分已计入，故高位/无承接的票自然沉底），逐只标 ✓/✗
  const picks = scoredAll.slice(0, 5).map(toPick);
  // 已排雷专区：原本分数很高、但被板块/竞价形态否决的票——显式列出来给用户看"为什么不能进"
  const pickCodes = new Set(picks.map((p) => p.code));
  const defused = scoredAll.filter((x) => x.cross && !pickCodes.has(x.r.code)).slice(0, 4).map(toPick);

  // 4) 弱转强：昨日涨停/炸板池今日竞价重新走强（高开≥2.5% 且位置不高）
  const prevZtSet = new Set((state?.pools?.prevZt || []).map((z) => z.code));
  const zbSet = new Set((state?.pools?.zb || []).map((z) => z.code));
  const weakToStrong = rows
    .filter((r) => (prevZtSet.has(r.code) || zbSet.has(r.code)) && r.gap != null && r.gap >= 2.5 && (r.lianban || 1) <= 2)
    .sort((a, b) => (b.amount || 0) - (a.amount || 0))
    .slice(0, 4)
    .map((r) => {
      const sec = sectorHealth(r.direction, dirs);
      const rw = auctionRisks(r).reduce((s, x) => s + x.w, 0);
      return {
        code: r.code, name: r.name, gap: r.gap, direction: r.direction,
        tag: zbSet.has(r.code) ? '炸板修复' : prevZtSet.has(r.code) ? '分歧转一致' : '弱转强',
        cross: sec.cross || rw >= RISK_GATE.crossWeight,
        sector: { direction: sec.direction, count: sec.count, avgGap: sec.avgGap, level: sec.level, label: sec.label },
        sectorNote: sec.note,
      };
    });

  // 5) 能不能出手：量能 × 方向集中度 × 全站唯一决策档位
  // 档位一律取自 decision.js（基础评分 + 龙头断板/周期否决），不再各自按分数推导，
  // 避免「操作手册说空仓观望、竞价结论说可出手」的口径事故。
  const decision = buildDecision(state);
  const envLevel = decision.level;
  const blocked = !decision.allowBuy;           // freeze：完全不给出手指令
  const lowOnly = decision.buyStyle === 'lowonly'; // cool：只低吸，不打板
  const dirConcentrated = (topDirs[0]?.count || 0) >= 3;
  // 板块方向盘闸门：全市场跟风最多的方向都凑不齐 minBreadth 只 = 没有主线，只有独苗活口
  const bestBreadth = (dirs || []).reduce((m, d) => Math.max(m, d.count || 0), 0);
  const sectorAlive = bestBreadth >= SECTOR_GATE.minBreadth;
  const crossCount = picks.filter((p) => p.cross).length;
  const reasons = [];
  let act = '试错';
  if (blocked) {
    act = '观望';
    reasons.push(`全站决策【${decision.action}】${decision.vetoes.length ? `（${decision.vetoes.join('、')}）` : ''}`, '竞价数据仅作观察，不构成出手依据');
    if (dirConcentrated) reasons.push(`竞价方向虽集中（${topDirs[0].direction} ${topDirs[0].count} 只），但环境档位否决`);
    if (!sectorAlive) reasons.push(`且全市场无板块效应（跟风最多的方向仅 ${bestBreadth} 只），独苗不追`);
    if (energy.ratio) reasons.push(`量能${energy.label}（${energy.ratio}x）`);
  } else if (!sectorAlive) {
    // 没有主线：再强的独苗高开也只是给昨天资金出货，一律观望
    act = '观望';
    reasons.push(`无板块效应：全市场跟风最多的方向也只有 ${bestBreadth} 只（<${SECTOR_GATE.minBreadth} 只不成主线）`, '独苗活口不追：没有梯队接力，高开就是给昨日资金出货', energy.ratio ? `量能${energy.label}（${energy.ratio}x）` : '量能无历史基准');
  } else if (energy.label === '放量' && dirConcentrated && (envLevel === 'hot' || envLevel === 'warm')) {
    act = '可出手';
    reasons.push(`竞价量能${energy.label}（${energy.ratio}x）`, `方向集中：${topDirs[0].direction} ${topDirs[0].count} 只`, `大盘环境 ${envLevel === 'hot' ? '支持进攻' : '支持试错'}`);
  } else if (energy.label === '缩量') {
    act = '观望';
    reasons.push(`竞价量能缩量（${energy.ratio}x 于近5日中位数）`, '增量资金不足，高开易炸', dirConcentrated ? `方向虽集中（${topDirs[0].direction}）但缺量配合` : '方向也分散');
  } else if (!dirConcentrated) {
    act = '观望';
    reasons.push('竞价方向分散，无明确主线', energy.label !== '无历史基准' ? `量能${energy.label}（${energy.ratio}x）` : '量能无历史基准');
  } else {
    act = '试错';
    reasons.push(`量能${energy.label}${energy.ratio ? `（${energy.ratio}x）` : ''}`, `方向集中：${topDirs[0].direction} ${topDirs[0].count} 只`, `大盘环境 ${envLevel}`, lowOnly ? '只低吸不打板，单票 1 成以内' : `单票不超过 ${decision.maxPosition}`);
  }
  // 只低吸档：不改变量能/方向给出的观望或试错结论，只追加限制，避免缩量日被强行升级成出手。
  if (lowOnly) reasons.push(`全站决策【${decision.action}】：仅低吸，不打板/不追高`);
  // 划叉公示：推荐票里几只因板块不成立 / 竞价排雷被否掉（独苗/梯队单薄/板块不认/高位承接不足）
  if (crossCount) reasons.push(`推荐票 ${crossCount}/${picks.length} 只因板块或竞价形态不成立已划叉，只看没划叉的`);

  return {
    ok: true,
    act,
    // 口径安全：结论是观望时，标签一律显示观望（不能因全站"只低吸"而显示成看似可操作的字样）
    actLabel: blocked ? decision.action : act === '观望' ? '观望为主' : lowOnly ? decision.action : (act === '可出手' ? '可出手' : '轻仓试错'),
    decision: { level: decision.level, action: decision.action, maxPosition: decision.maxPosition, allowBuy: decision.allowBuy, buyStyle: decision.buyStyle, vetoes: decision.vetoes, headline: decision.headline },
    reasons,
    energy,
    topDirs,
    picks,
    defused,
    weakToStrong,
    sectorGate: { minBreadth: SECTOR_GATE.minBreadth, bestBreadth, sectorAlive, crossCount, pickCount: picks.length, crossBySector: picks.filter((p) => p.crossSector).length, crossByRisk: picks.filter((p) => p.crossRisk).length, riskCrossWeight: RISK_GATE.crossWeight, defusedCount: defused.length },
    mode: auction?.mode || null,
  };
}
