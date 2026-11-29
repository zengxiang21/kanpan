// 今日机会榜：把「昨日复盘主线 × 今日竞价验证 × 首板优选/连板候选/竞价强票」
// 合并成一张按机会分排序的榜单——盘前/竞价一屏选出最强势、有机会的票，
// 不用在复盘页、竞价雷达、市场扫描、操作手册之间来回跳。
//
// 机会分 = 基础分（首板/连板质量）+ 主线加成（昨日复盘 go 方向）+ 竞价验证
//         （方向强度 + 个股高开档位 + 竞价排雷否决）+ 信号源近期ROI动态加权 + 环境/周期加成
import { resolveYesterdayPlan } from './reviewfinal.js';
import { classifyPick } from './emotiontype.js';
import { buildLianbanPicks } from './lianban.js';
import { buildFirstBanPicks } from './firstban.js';
import { buildDirectionBridge, resolveDirection, BRIDGE_NOTE } from './directionkey.js';
import { buildDecision } from './decision.js';
import { gateRows } from './riskgate.js';
import { getPlanCache } from './plancache.js';
import { scanAll } from './scan.js';
import { auctionVeto } from './auctionverdict.js';
import { getSignalFeedbackBonus } from './signals.js';
import { computeCyq, computeStockGene, buildBullBearCase } from './stockgene.js';

const TOP_N = 3;

function buyHint(c, decision) {
  if (!decision.allowBuy) {
    return { buy: `观察池 · 全站决策【${decision.action}】，今日不执行买入`, position: null, stop: null, observeOnly: true };
  }
  if (decision.buyStyle === 'lowonly') {
    return { buy: '只看低吸：强势股缩量回踩分时均价企稳再接，不打板/不追高', position: decision.maxPosition, stop: '破分时均价即走', lowOnly: true };
  }
  const pos = decision.maxPosition;
  if (c.auctionGap != null && c.auctionGap >= 7) {
    return { buy: '竞价一字：排队意义不大，看 10 点前开板回封，不开不碰', position: '0-1 成', stop: '开板不回封即走' };
  }
  if ((c.lianban || 1) >= 3) {
    return { buy: '高位板只低吸：分时均价 -2% 限价，不打板', position: pos, stop: '-5% 或破 MA5' };
  }
  if (c.auctionGap != null && c.auctionGap >= 2) {
    return { buy: '竞价/开盘回踩分时均价 -1% 限价，不市价追', position: pos, stop: '-3% 或跌破分时均价 10 分钟' };
  }
  if (c.auctionGap != null && c.auctionGap < 0) {
    return { buy: '低开分歧：站上分时均价且量比 >2 再低吸', position: pos, stop: '破分时均价即走' };
  }
  return { buy: '竞价后验证：高开 2-5% 承接健康再上，一字不追', position: pos, stop: '-3% 或破分时均价' };
}

export function buildOpportunity(state, auction) {
  const anchor = resolveYesterdayPlan(state);
  const plan = anchor.plan;
  const goDirs = new Map((plan?.directions?.go || []).map((g) => [g.direction, g]));

  const aDirs = auction?.directions || [];
  const rowsByCode = new Map((auction?.rows || []).map((r) => [String(r.code), r]));
  const { co, detail, paired, total } = buildDirectionBridge(state);

  const cands = new Map();
  const add = (code, name, direction, base, source, reasons, lianban) => {
    const k = String(code);
    const c = cands.get(k) || { code: k, name, direction, baseScore: 0, sources: [], reasons: [], lianban: lianban || 1 };
    c.baseScore = Math.max(c.baseScore, base || 0);
    if (!c.sources.includes(source)) c.sources.push(source);
    for (const r of (reasons || []).slice(0, 3)) if (c.reasons.length < 3 && !c.reasons.includes(r)) c.reasons.push(r);
    if ((lianban || 1) > (c.lianban || 1)) c.lianban = lianban;
    cands.set(k, c);
  };

  try {
    const fb = buildFirstBanPicks(state);
    for (const x of [...(fb.top || []), ...(fb.all || [])]) {
      add(x.code, x.name, x.industry, x.score, '首板优选', x.reasons, 1);
    }
  } catch { /* 首板数据异常不阻塞榜单 */ }
  try {
    const lb = buildLianbanPicks(state);
    for (const x of [...(lb.oneToTwo || []), ...(lb.highPos || [])]) {
      add(x.code, x.name, x.industry, x.score, x.kind || '连板候选', x.parts || x.reasons || [], x.lianban);
    }
  } catch { /* 连板数据异常不阻塞榜单 */ }
  for (const r of auction?.rows || []) {
    add(r.code, r.name, r.direction, 50, '竞价强票', [`竞价高开 ${r.gap != null ? (+r.gap).toFixed(1) : '—'}%`], r.lianban);
  }

  try {
    const cached = getPlanCache();
    const scan = cached?.scan || (state.marketSweep ? scanAll(state.marketSweep) : null);
    if (scan) {
      const META = {
        fangliang: { label: '放量突破', base: 40 },
        huita: { label: '缩量回踩', base: 38 },
        maClimb: { label: '沿着均线小阳', base: 36 },
        duiliang: { label: '堆量·持续放量平台', base: 44 },
        duiliangEarly: { label: '刚开始堆量·起爆点', base: 42 },
      };
      for (const [key, m] of Object.entries(META)) {
        for (const x of scan[key] || []) {
          add(
            x.code, x.name, x.direction || null, m.base,
            `形态·${m.label}`,
            [`形态选股「${m.label}」评分 ${x.score ?? '-'}${x.turnover != null ? ` · 换手${x.turnover.toFixed(1)}%` : ''}${x.volTimes != null ? ` · 量能${x.volTimes}×` : ''}`],
            x.lianban,
          );
        }
      }
    }
  } catch { /* 形态扫描异常不阻塞榜单 */ }

  const decision = buildDecision(state);
  const envLevel = decision.level;
  const cycle = decision.cycle || state?.tick?.cycleStage || null;
  const sweepByCode = new Map((state?.marketSweep?.rows || []).map((r) => [String(r.code), r]));
  const { sourceBonus, typeBonus } = getSignalFeedbackBonus();

  const list = [...cands.values()].map((c) => {
    let score = c.baseScore;
    const ctxReasons = [];
    let verified = false;

    const go = goDirs.get(c.direction);
    if (go) { score += 20; ctxReasons.push(`昨日复盘主线「${c.direction}」（方向分 ${go.score}）`); }

    const hit = resolveDirection(c.direction, co, aDirs);
    if (hit) {
      const ad = hit.dir;
      verified = true;
      const rank = aDirs.indexOf(ad) + 1;
      score += Math.min(15, Math.round(ad.strength / 30));
      const via = hit.via === 'bridge' ? `（方向桥接「${hit.long}」· 共现 ${hit.hits} 只）` : '';
      ctxReasons.push(`竞价验证：${ad.count} 只 · 强度 ${ad.strength}（第 ${rank} 强方向）${via}`);
    }

    // 优先取 auction.rows 竞价数据；仅在真实竞价/盘中时段且价格有效(>0)时才用 marketSweep 回填，
    // 严格剔除 |gap| > 31% 的异常值（彻底杜绝 9:25:06 撮合未完成 price=0 造成的 -100% 假缺口）
    const r = rowsByCode.get(c.code);
    const sw = sweepByCode.get(c.code);
    const validGap = (v) => v != null && Number.isFinite(+v) && Math.abs(+v) <= 31;
    const livePhase = auction?.mode === 'auction' || state?.tick?.phase === 'open' || state?.tick?.phase === 'auction' || state?.tick?.phase === 'auction_end';
    if (validGap(r?.gap)) {
      c.auctionGap = +Number(r.gap).toFixed(2);
    } else if (sw && livePhase) {
      if (sw.open > 0 && sw.prevClose > 0) {
        const g = +(((sw.open - sw.prevClose) / sw.prevClose) * 100).toFixed(2);
        if (validGap(g)) c.auctionGap = g;
      } else if (auction?.mode === 'auction' && sw.price > 0 && validGap(sw.pct)) {
        c.auctionGap = +Number(sw.pct).toFixed(2);
      }
    }
    const openTurnoverPct = r?.openTurnoverPct ?? (
      r?.amount && sw?.floatCap > 0 ? +((r.amount / sw.floatCap) * 100).toFixed(2) : null
    );

    if (c.auctionGap != null && Number.isFinite(c.auctionGap)) {
      if (c.auctionGap >= 7) { score -= 12; ctxReasons.push(`竞价高开 ${c.auctionGap.toFixed(1)}% 一字，买不进`); }
      else if (c.auctionGap >= 2) { score += 15; ctxReasons.push(`竞价高开 ${c.auctionGap.toFixed(1)}% 承接健康`); }
      else if (c.auctionGap >= 0) { score += 5; }
      else if (c.auctionGap <= -2) { score -= 10; ctxReasons.push(`竞价低开 ${c.auctionGap.toFixed(1)}% 偏弱`); }
    }

    // 强制过 auctionVeto 竞价排雷（高开无承接 / 未越昨日实体 / 9:20后撤单瀑布 / 板块独苗活口）
    let auctionCross = false;
    let vetoRisks = [];
    if (aDirs.length && (r || c.auctionGap != null)) {
      const vetoRow = r || {
        code: c.code,
        direction: hit?.dir?.direction || c.direction,
        gap: c.auctionGap,
        openTurnoverPct,
        lianban: c.lianban || 1,
      };
      const veto = auctionVeto(vetoRow, aDirs);
      vetoRisks = veto.risks || [];
      if (veto.crossRisk) {
        auctionCross = true;
        score -= 25;
        if (veto.risks[0]) ctxReasons.push(`✗ 竞价排雷：${veto.risks[0]}`);
      } else if (veto.crossSector && !go && !verified) {
        auctionCross = true;
        score -= 18;
        ctxReasons.push(`✗ ${veto.sector.label}（${veto.sector.direction}）`);
      }
    }

    const emotionType = classifyPick({ ...c, verified }).type;

    // 信号源 ROI 动态反馈调权
    let roiDelta = 0;
    for (const src of c.sources || []) {
      if (sourceBonus[src]) roiDelta += sourceBonus[src];
    }
    if (typeBonus[emotionType]) roiDelta += Math.round(typeBonus[emotionType] * 0.6);
    roiDelta = Math.max(-8, Math.min(10, roiDelta));
    if (roiDelta !== 0) {
      score += roiDelta;
      if (roiDelta >= 4) ctxReasons.push(`近期高胜率策略加成 +${roiDelta}分`);
    }

    // ── CYQ 筹码分布（获利盘比例 + 90%集中度 + 上方套牢盘）+ 历史 160 日股性记忆因子 ──
    const cyq = computeCyq(c.code, sw?.price, sw?.floatCap);
    const gene = computeStockGene(c.code);
    if (cyq?.chipScoreDelta) {
      score += Math.round(cyq.chipScoreDelta * 0.75);
      if (cyq.chipScoreDelta >= 6) ctxReasons.push(`筹码：${cyq.chipLabel}（获利盘${cyq.winnerPct}%·集中度${cyq.concentration90}%）`);
      else if (cyq.chipScoreDelta <= -6) ctxReasons.push(`⚠️ 筹码：${cyq.chipLabel}（上方套牢盘${cyq.overheadTrapPct}%）`);
    }
    if (gene?.geneScoreDelta) {
      score += Math.round(gene.geneScoreDelta * 0.75);
      if (gene.geneScoreDelta >= 6) ctxReasons.push(`股性：${gene.geneLabel}（封成率${gene.sealSuccessRate}%·次日均溢价+${gene.avgNextOpenPremium}%）`);
      else if (gene.geneScoreDelta <= -6) ctxReasons.push(`⚠️ 股性：${gene.geneLabel}（历史封成率仅${gene.sealSuccessRate}%）`);
    }

    if (envLevel === 'hot') score += 10;
    else if (envLevel === 'warm') score += 6;
    if (cycle === '发酵' || cycle === '高潮') score += 8;

    const rowOut = {
      code: c.code, name: c.name, direction: c.direction,
      lianban: c.lianban || 1,
      sources: c.sources,
      baseScore: c.baseScore,
      auctionGap: c.auctionGap ?? null,
      openTurnoverPct,
      auctionCross,
      verified,
      emotionType,
      score: Math.max(0, Math.round(score)),
      reasons: [...ctxReasons, ...c.reasons].slice(0, 5),
      buy: buyHint(c, decision),
      observeOnly: !decision.allowBuy,
      cyq: cyq ? {
        winnerPct: cyq.winnerPct,
        avgCost: cyq.avgCost,
        concentration90: cyq.concentration90,
        overheadTrapPct: cyq.overheadTrapPct,
        chipLabel: cyq.chipLabel,
      } : null,
      gene: gene ? {
        touchCount: gene.touchCount,
        sealSuccessRate: gene.sealSuccessRate,
        avgNextOpenPremium: gene.avgNextOpenPremium,
        geneLabel: gene.geneLabel,
      } : null,
    };
    const { bullCase, bearCase } = buildBullBearCase(rowOut, cyq, gene, { sectorCount: hit?.dir?.count ?? null, vetoRisks });
    rowOut.bullCase = bullCase;
    rowOut.bearCase = bearCase;
    return rowOut;
  });

  // 统一避雷 + 优先排入未触发竞价排雷（!auctionCross）的优质票
  const gated = gateRows(list);
  const list2 = gated.safe.concat(gated.warned);
  list2.sort((a, b) => (Number(a.auctionCross) - Number(b.auctionCross)) || (b.score - a.score));

  return {
    ok: list.length > 0,
    mode: auction?.mode || 'preview',
    list: list2.slice(0, TOP_N),
    totalCandidates: list2.length,
    topN: TOP_N,
    planDirs: (plan?.directions?.go || []).slice(0, 3).map((g) => {
      const hit = resolveDirection(g.direction, co, aDirs);
      return {
        direction: g.direction, score: g.score,
        reasons: (g.reasons || []).slice(0, 2),
        verification: hit ? {
          verified: true, via: hit.via, bridgedTo: hit.long || null,
          hits: hit.hits || null, count: hit.dir.count, strength: hit.dir.strength,
          rank: aDirs.indexOf(hit.dir) + 1,
        } : { verified: false },
      };
    }),
    auctionDirs: aDirs.slice(0, 3).map((d) => ({ direction: d.direction, count: d.count, strength: d.strength, avgGap: d.avgGap })),
    reviewAnchor: { ...anchor.anchor, note: anchor.note, liveFallback: anchor.liveFallback },
    directionBridge: { note: BRIDGE_NOTE, paired, total, detail },
    env: { level: envLevel, cycle },
    decision: {
      score: decision.score ?? null,
      level: decision.level, action: decision.action, maxPosition: decision.maxPosition,
      allowBuy: decision.allowBuy, vetoes: decision.vetoes, headline: decision.headline,
    },
    note: list.length
      ? `机会分 = 基础分（首板/连板质量）+ 主线加成（昨日复盘 go 方向 +20）+ 竞价验证（方向强度 + 高开档位 + 竞价排雷否决）+ 信号源ROI自适应加权。${auction?.mode === 'auction' ? '竞价实时口径。' : '盘前预演口径：竞价 9:25 定稿后自动替换为真实高开与方向强度。'}${decision.allowBuy ? `全站决策【${decision.action}】，单票不超过 ${decision.maxPosition}。` : `全站决策【${decision.action}】：本榜为观察池，不下达买入指令。`}打板有炸板风险。`
      : '暂无候选（等涨停池/竞价数据；交易日 9:15 后竞价候选进入榜单）',
  };
}
