// 9:25 不可变作战单 BattleCard（P1-E）
// ---------------------------------------------------------------------------
// 用户主线的收口：T-1 定稿复盘 → T 日 9:25 竞价 → 当天到底打不打、打哪几只。
// 定稿前各页面随行情刷新是「推演」；定稿后必须锁死，否则无法回答「当时到底选了啥」，
// 也无法在次日回填收益。因此 BattleCard 一旦写入就 immutable，重复定稿原样返回。
// ---------------------------------------------------------------------------
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { marketPhase } from './state.js';
import { buildDecision } from './decision.js';
import { buildPlaybook } from './playbook.js';
import { buildOpportunity } from './opportunity.js';
import { getPlanCache } from './plancache.js';
import { prevFinalReview } from './reviewfinal.js';
import { classifyPick, countByType } from './emotiontype.js';
import { archiveBattlePicks } from './signals.js';
import { getUser } from './userstore.js';
import { getDecisionByDate } from './decisionlog.js';
import { yidongOf } from './yidong.js';
import { computeCyq, computeStockGene } from './stockgene.js';
import { readJsonFast } from './review_intel.js';
import { historyState } from './history.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, '..', 'data');
const DIR = path.join(DATA_DIR, 'battlecard');
const DAY_RE = /^\d{8}$/;

function fileOf(day) { return path.join(DIR, `${day}.json`); }
function ensureDir() { try { fs.mkdirSync(DIR, { recursive: true }); } catch { /* ignore */ } }

/** 检测历史抢跑空定稿坏档（0 行竞价或全部 -100% 假缺口） */
export function isBrokenBattleCard(card) {
  if (!card) return false;
  const zeroAuc = (card.auction?.rowCount ?? 0) === 0;
  const badGap = (card.picks || []).length > 0 && (card.picks || []).every((p) => p.auctionGap != null && p.auctionGap <= -50);
  return zeroAuc && badGap;
}

export function getBattleCard(day) {
  const d = String(day || '');
  if (!DAY_RE.test(d)) return null;
  try { return JSON.parse(fs.readFileSync(fileOf(d), 'utf8')); } catch { return null; }
}

export function listBattleCardDates() {
  try {
    return fs.readdirSync(DIR).filter((f) => f.endsWith('.json') && /^\d{8}\.json$/.test(f))
      .map((f) => f.replace('.json', '')).sort().reverse();
  } catch { return []; }
}

/** 当前是否处于 9:25 定稿窗口。新增 auctionReady 门控：防止 9:25:06 抢跑锁死 0 行空竞价。 */
export function freezeGate(state, auction) {
  const phase = marketPhase();
  const mode = auction?.mode || null;
  const inWindow = phase === 'auction_end' || phase === 'open' || mode === 'auction';
  const dataReady = state?.tick?.env?.total != null
    && !!((state?.pools?.zt?.length || 0) + (state?.pools?.prevZt?.length || 0));
  const auctionRowCount = Array.isArray(auction?.rows) ? auction.rows.length : 0;
  const auctionReady = auctionRowCount >= 5;
  return { inWindow, phase, mode, dataReady: !!dataReady, auctionReady, auctionRowCount };
}

/** 作战单状态机：REVIEW_MISSING → PLAN_PENDING → AUCTION_FROZEN → EXECUTING → VERIFY */
export function battleCardState(card, state = {}, auction = null) {
  const gate = freezeGate(state, auction);
  if (!card) {
    const prev = prevFinalReview(state?.tradingDay || '');
    return {
      key: prev.ok && !prev.stale ? 'PLAN_PENDING' : 'REVIEW_MISSING',
      label: prev.ok && !prev.stale ? '昨日已定稿 · 待 9:25 竞价定稿' : '缺少 T-1 定稿复盘 · 待定稿',
      detail: prev.ok && !prev.stale ? prev.note : (prev.reason || '无定稿复盘'),
      gate,
    };
  }
  const phase = gate.phase;
  if (phase === 'open') return { key: 'EXECUTING', label: '已定稿 · 执行中', detail: '作战单不可变，盘中只按定稿票执行', gate };
  if (phase === 'closed') return { key: 'VERIFY', label: '已定稿 · 待次日收益回填', detail: '定稿票已写入信号档案，次日自动回填收益', gate };
  return { key: 'AUCTION_FROZEN', label: '已定稿 · 9:25 锁死', detail: '作战单不可变', gate };
}

function slimDecision(d) {
  return {
    score: d.score ?? null,
    level: d.level, baseLevel: d.baseLevel, downgraded: d.downgraded,
    action: d.action, maxPosition: d.maxPosition, allowBuy: d.allowBuy,
    buyStyle: d.buyStyle || 'normal', play: d.play,
    vetoes: d.vetoes || [], headline: d.headline, note: d.note || null,
  };
}

/**
 * 定稿。幂等：同日已存在则原样返回（immutable）。
 * @returns {{ok:boolean, card?:object, reused?:boolean, reason?:string, status?:number}}
 */
export function freezeBattleCard(state, auction, opts = {}) {
  const day = String(opts.day || state?.tradingDay || '');
  if (!DAY_RE.test(day)) return { ok: false, status: 400, reason: 'day 需为 yyyyMMdd' };

  const existing = getBattleCard(day);
  const repairBroken = existing && isBrokenBattleCard(existing) && ((auction?.rows?.length || 0) >= 5 || opts.force);
  if (existing && !repairBroken) {
    return { ok: true, card: existing, reused: true, note: `${day} 作战单已定稿且不可变，原样返回（frozenAt 未变）` };
  }

  const gate = freezeGate(state, auction);
  const forced = !gate.inWindow && !!opts.force;
  if (!gate.inWindow && !opts.force) {
    return {
      ok: false, status: 409, gate,
      reason: `当前非 9:25 竞价定稿窗口（phase=${gate.phase}、auction.mode=${gate.mode || '—'}），已拒绝定稿；如为盘后补录/演练请显式传 force:true`,
    };
  }
  // 数据就绪是硬性前置条件，force 也不能绕过：否则会把加载中的临时状态永久锁死。
  if (!gate.dataReady) {
    return {
      ok: false, status: 412, gate,
      reason: '行情数据未就绪（tick.env 或涨停池为空），已拒绝定稿；请等首屏快照与环境评分完成后再定稿',
    };
  }
  // 防止 9:25:06 抢跑锁死 0 行空竞价：自动定稿必须等真实竞价行 >= 5（手动 force 可放行）
  if (!gate.auctionReady && !opts.force) {
    return {
      ok: false, status: 412, gate,
      reason: `9:25 竞价快照尚未就绪（当前仅 ${gate.auctionRowCount} 行），暂缓定稿防锁死空档`,
    };
  }

  const decision = buildDecision(state);
  const anchor = prevFinalReview(day);
  const pb = buildPlaybook(state, auction);
  const opp = buildOpportunity(state, auction);
  const plans = getPlanCache()?.plans || [];

  const picks = (opp.list || []).slice(0, 5).map((c) => ({
    code: c.code, name: c.name, direction: c.direction || null,
    lianban: c.lianban || 1, score: c.score ?? null,
    sources: c.sources || [], reasons: (c.reasons || []).slice(0, 3),
    verified: !!c.verified, auctionGap: c.auctionGap ?? null,
    emotionType: classifyPick(c).type,
    cyq: c.cyq || null,
    gene: c.gene || null,
    bullCase: c.bullCase || [],
    bearCase: c.bearCase || [],
    observeOnly: !decision.allowBuy,
    buy: decision.allowBuy ? (c.buy || null) : {
      buy: `观察池 · 全站决策【${decision.action}】，今日不执行买入`,
      position: null, stop: null, observeOnly: true,
    },
  }));

  const card = {
    version: 1,
    day,
    tradingDay: state?.tradingDay || day,
    immutable: true,
    frozenAt: Date.now(),
    window: {
      ...gate,
      forced,
      note: forced
        ? `非 9:25 窗口的补录/演练定稿（phase=${gate.phase}${opts.reason ? ' · ' + opts.reason : ''}），同样不可变`
        : '9:25 竞价结束后定稿',
    },
    reviewFinal: anchor.ok
      ? { ok: true, date: anchor.date, gapDays: anchor.gapDays, stale: !!anchor.stale, source: anchor.source, note: anchor.note }
      : { ok: false, reason: anchor.reason || '无 T-1 定稿复盘', note: anchor.note || null },
    decision: slimDecision(decision),
    oneLiner: pb.oneLiner || null,
    env: pb.env || null,
    auctionVerdict: pb.auctionVerdict ? {
      act: pb.auctionVerdict.act, actLabel: pb.auctionVerdict.actLabel,
      reasons: pb.auctionVerdict.reasons || [], ok: pb.auctionVerdict.ok,
    } : null,
    auctionCheck: pb.auctionCheck || null,
    directionBridge: opp.directionBridge || null,
    planDirs: opp.planDirs || [],
    auctionDirs: opp.auctionDirs || [],
    auction: {
      mode: auction?.mode || null,
      rowCount: (auction?.rows || []).length,
      directions: (auction?.directions || []).slice(0, 3).map((d) => ({ direction: d.direction, count: d.count, strength: d.strength })),
    },
    picks,
    planCards: plans.slice(0, 3).map((p) => ({
      code: p.code, name: p.name, role: p.role || p.mode || null,
      position: decision.allowBuy ? (p.position || null) : null,
      checkpoints: (p.checkpoints || []).slice(0, 3),
    })),
    stats: {
      pickCount: picks.length,
      planCards: plans.length,
      verifiedCount: picks.filter((p) => p.verified).length,
      byEmotionType: countByType(picks),
      observeOnly: !decision.allowBuy,
    },
    note: '定稿快照聚合自 T-1 定稿复盘 + 9:25 竞价结论 + 全站唯一决策引擎 + 今日机会榜 + 已有交易计划；写入后不可变。',
  };

  try {
    ensureDir();
    fs.writeFileSync(fileOf(day), JSON.stringify(card), repairBroken ? undefined : { flag: 'wx' });
  } catch (e) {
    if (e.code === 'EEXIST') {
      const raced = getBattleCard(day);
      if (raced) return { ok: true, card: raced, reused: true, note: '并发定稿：返回先写入的不可变作战单' };
    }
    return { ok: false, status: 500, reason: '作战单写盘失败：' + e.message };
  }

  const archived = archiveBattlePicks(day, card);
  return {
    ok: true, card, reused: false, repaired: !!repairBroken, archived,
    note: `${day} 作战单已${repairBroken ? '用真竞价修复重定稿' : ' 9:25 定稿'}（${picks.length} 只情绪票，${decision.action}）${archived ? '，已写入信号档案待次日回填' : ''}`,
  };
}

// =========================================================================
// 盘中唯一执行屏聚合引擎（零阻塞外网，纯内存/本地快照 <5ms 秒算）
// 打通：收盘复盘v4(A/B/C剧本+期指评分+右轨ETF+⭐锁入盯盘) × 9:25定稿单 × 盘中实时现价/VWAP/封炸 × 持仓卖点 × 实时风控熔断
// =========================================================================
function currentTimeSlot(phase) {
  const fmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hour12: false });
  const [hh, mm] = fmt.format(new Date()).split(':').map(Number);
  const mins = hh * 60 + mm;
  if (phase === 'closed') return { key: 'closed', idx: 4, label: '休市复盘态', focus: '对照战绩闭环复查今日买卖点，切换到「收盘复盘」准备明日剧本' };
  if (mins < 555) return { key: 'preopen', idx: 0, label: '盘前准备 (≤9:15)', focus: '确认昨日复盘 A/B/C 剧本与仓位上限，检查隔夜外盘是否触发降档' };
  if (mins < 566) return { key: 'auction', idx: 0, label: '9:15-9:25 竞价验真', focus: '9:20 前只看不信；9:25 对照昨日剧本 A/B/C 对号入座，剔除高开无量票' };
  if (mins < 600) return { key: 'golden', idx: 1, label: '9:30-10:00 黄金买点窗', focus: '先处置旧持仓（冲高不板兑现/破位止损），新票只做站稳 VWAP 承接买点' };
  if (mins < 870) return { key: 'intraday', idx: 2, label: '10:00-14:30 盘中盯盘与风控', focus: '盯盘中熔断灯与持仓 VWAP 支撑；炸板不回封立即兑现，不临时冲动追高' };
  return { key: 'tail', idx: 3, label: '14:30-15:00 尾盘过夜决策', focus: '强于板块且站稳均价=留；弱于板块或破均价=出；可切「尾盘选股」看低吸机会' };
}

function calcVwapSafe(sw) {
  if (!sw || !(sw.price > 0) || !(sw.amount > 0) || !(sw.volume > 0)) return null;
  // 东财 sweep 的 volume 单位为手(100股)或股，自动归一到与 price 同量级
  let v = sw.amount / sw.volume;
  if (v > sw.price * 20) v = v / 100;
  if (v < sw.price * 0.5 || v > sw.price * 1.5) return null;
  return +v.toFixed(2);
}

function liveStockOverlay(code, name, sweepByCode, ztSet, zbSet, dtSet) {
  const c = String(code || '');
  const sw = sweepByCode.get(c);
  const bars = historyState.bars?.[c] || [];
  const lastBar = bars.at(-1);
  const price = Number.isFinite(sw?.price) && sw.price > 0 ? +sw.price : (lastBar ? +lastBar[2] : null);
  const pct = Number.isFinite(sw?.pct) && Math.abs(sw.pct) <= 35 ? +sw.pct.toFixed(2) : null;
  const openGap = (sw?.open > 0 && sw?.prevClose > 0) ? +(((sw.open - sw.prevClose) / sw.prevClose) * 100).toFixed(2) : null;
  const vwap = calcVwapSafe(sw);
  const aboveVwap = price != null && vwap != null ? price >= vwap : null;
  const vwapDistPct = price != null && vwap > 0 ? +(((price - vwap) / vwap) * 100).toFixed(2) : null;
  const isZt = ztSet.has(c);
  const isZb = zbSet.has(c);
  const isDt = dtSet.has(c);
  const sealStatus = isZt ? 'sealed' : isZb ? 'zha' : isDt ? 'dt' : 'normal';
  const yd = yidongOf(c, pct, price);

  let signal = { label: '观察等待', tone: 'muted' };
  if (isZt) signal = { label: '🔥 已封涨停', tone: 'up' };
  else if (isZb) signal = { label: '🔴 炸板警告·不接', tone: 'down' };
  else if (isDt) signal = { label: '⛔ 跌停核按钮', tone: 'down' };
  else if (pct != null && pct <= -4) signal = { label: '⚠ 弱势深水·放弃', tone: 'down' };
  else if (aboveVwap === true && pct != null && pct >= 1 && pct <= 6) signal = { label: '🟢 站稳VWAP·可低吸', tone: 'up' };
  else if (aboveVwap === true && pct != null && pct > 6) signal = { label: '🟡 冲高偏离·忌追高', tone: 'warn' };
  else if (aboveVwap === false && pct != null && pct >= 0) signal = { label: '⚠ 破分时均价·观察', tone: 'warn' };
  else if (aboveVwap === false) signal = { label: '🔴 均价下方·不买', tone: 'down' };

  return {
    name: sw?.name || name || c,
    price, pct, openGap, vwap, aboveVwap, vwapDistPct,
    amountYi: Number.isFinite(sw?.amount) && sw.amount > 0 ? +(sw.amount / 1e8).toFixed(2) : null,
    turnover: Number.isFinite(sw?.turnover) ? +sw.turnover.toFixed(1) : null,
    sealStatus,
    yidongWarn: yd?.triggered || yd?.near ? (yd.label || '临近异动') : null,
    signal,
  };
}

export function buildBattleLive(state, opts = {}) {
  const day = String(opts.date || state?.tradingDay || '');
  const isToday = !opts.date || opts.date === state?.tradingDay;
  const phase = marketPhase();
  const t = state?.tick || {};
  const pools = state?.pools || {};
  const sweepRows = state?.marketSweep?.rows || [];
  const sweepByCode = new Map(sweepRows.map((r) => [String(r.code), r]));
  const ztSet = new Set((pools.zt || []).map((x) => String(x.code)));
  const zbSet = new Set((pools.zb || []).map((x) => String(x.code)));
  const dtSet = new Set((pools.dt || []).map((x) => String(x.code)));

  const card = getBattleCard(day);
  const brokenCard = isBrokenBattleCard(card);
  const decision = buildDecision(state);
  const prevAnchor = prevFinalReview(day);
  const prevPlan = prevAnchor.ok ? prevAnchor.plan : null;
  const prevFutu = prevAnchor.ok ? prevAnchor.review?.intel?.futu : null;

  // 1. 昨日复盘 A/B/C 剧本今日实时对号入座
  const ztCnt = t.ztCount || 0;
  const dtCnt = t.dtCount || 0;
  const zhaRate = t.zhaRate ?? null;
  const premAvg = t.premium?.avg ?? null;
  const shPct = (t.indices || []).find((x) => /上证/.test(x.name || ''))?.pct ?? 0;

  let liveScenKey = 'B';
  if (dtCnt >= 20 || (zhaRate != null && zhaRate >= 0.38 && (premAvg == null || premAvg < 0)) || shPct <= -1.5) {
    liveScenKey = 'C';
  } else if ((zhaRate == null || zhaRate < 0.25) && (premAvg == null || premAvg >= 2.0) && ztCnt >= 55 && dtCnt <= 10) {
    liveScenKey = 'A';
  }
  const prevScens = prevPlan?.scenarios || [];
  const matchedScen = prevScens.find((s) => s.key === liveScenKey) || null;
  const predictedScen = prevScens.find((s) => s.primary) || null;

  const scenarioMatch = prevPlan ? {
    reviewDay: prevAnchor.date,
    prevVerdict: prevPlan.verdict?.action || null,
    prevPosMax: prevPlan.verdict?.posMax ?? null,
    predictedKey: predictedScen?.key || null,
    predictedTag: predictedScen?.tag || null,
    liveKey: liveScenKey,
    liveTag: matchedScen?.tag || (liveScenKey === 'A' ? '剧本 A · 强承接延续' : liveScenKey === 'C' ? '剧本 C · 退潮熔断' : '剧本 B · 分化高低切'),
    livePosCap: matchedScen?.posCap || decision.maxPosition,
    liveActions: matchedScen?.actions || [],
    futuTag: prevFutu?.tag || null,
    futuScore: prevFutu?.score ?? null,
  } : null;

  // 2. 盘中实时持仓监控 & 卖点警报（永远置顶，绝不阻塞）
  const trades = readJsonFast(path.join(DATA_DIR, 'tradelog.json')) || [];
  const openMap = new Map();
  for (const tr of (Array.isArray(trades) ? trades : []).slice().sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0))) {
    const code = String(tr.code || '');
    if (!/^\d{6}$/.test(code)) continue;
    const qty = Number(tr.qty || 0), price = Number(tr.price || 0);
    if (!(qty > 0 && price > 0)) continue;
    const cur = openMap.get(code) || { code, name: tr.name || code, qty: 0, costSum: 0 };
    if (tr.side === 'buy') { cur.qty += qty; cur.costSum += qty * price; if (tr.name) cur.name = tr.name; openMap.set(code, cur); }
    else if (tr.side === 'sell' && cur.qty > 0) {
      const avg = cur.costSum / cur.qty;
      cur.qty = Math.max(0, cur.qty - qty);
      cur.costSum = cur.qty * avg;
      if (cur.qty <= 0) openMap.delete(code); else openMap.set(code, cur);
    }
  }
  const holdings = [];
  let holdingStopCount = 0;
  for (const p of openMap.values()) {
    const avgCost = +(p.costSum / p.qty).toFixed(2);
    const lv = liveStockOverlay(p.code, p.name, sweepByCode, ztSet, zbSet, dtSet);
    const gain = lv.price && avgCost > 0 ? +(((lv.price / avgCost) - 1) * 100).toFixed(2) : null;
    const stopPrice = +(avgCost * 0.97).toFixed(2);
    const targetPrice = +(avgCost * 1.06).toFixed(2);

    let sellAlert = { level: 'ok', tag: '正常持有', action: lv.aboveVwap === false ? '现价在分时均价下方，密切观察承接' : '站稳分时均价上方，继续持有' };
    if (lv.sealStatus === 'zha') {
      holdingStopCount++;
      sellAlert = { level: 'danger', tag: '🔴 持仓炸板', action: '炸板回封率低：立即兑现减半或清仓，不留弱势过夜' };
    } else if (gain != null && gain <= -3) {
      holdingStopCount++;
      sellAlert = { level: 'danger', tag: '🛑 触及-3%止损', action: `已跌破止损价 ${stopPrice}：无条件止损，绝不摊平` };
    } else if (gain != null && gain >= 6) {
      sellAlert = { level: 'profit', tag: '🎯 达+6%兑现区', action: lv.sealStatus === 'sealed' ? '封板锁仓，开板即先落袋一半' : '冲高不封板先兑现一半锁定利润，余仓守分时均价' };
    } else if (lv.aboveVwap === false && gain != null && gain < 1) {
      sellAlert = { level: 'warn', tag: '⚠ 跌破VWAP', action: '15分钟无法收回分时均价则主动减仓防守' };
    }
    holdings.push({
      code: p.code, name: lv.name, qty: p.qty, avgCost,
      price: lv.price, pct: lv.pct, gain, vwap: lv.vwap, aboveVwap: lv.aboveVwap,
      stopPrice, targetPrice, sealStatus: lv.sealStatus, yidongWarn: lv.yidongWarn,
      sellAlert,
    });
  }

  // 3. 盘中实时风控熔断灯
  const decLog = getDecisionByDate(day);
  const snaps = decLog?.snapshots || [];
  const firstScore = snaps[0]?.env?.total ?? null;
  const curScore = t.env?.total ?? null;
  const scoreDrop = (firstScore != null && curScore != null) ? (curScore - firstScore) : null;

  const fuseTriggers = [];
  if (zhaRate != null && zhaRate >= 0.35) fuseTriggers.push(`盘中炸板率飙至 ${Math.round(zhaRate * 100)}% (≥35%)`);
  if (dtCnt >= 15 || (dtCnt >= 8 && dtCnt > ztCnt)) fuseTriggers.push(`跌停增至 ${dtCnt} 只（亏钱效应蔓延）`);
  if (scoreDrop != null && scoreDrop <= -15) fuseTriggers.push(`环境分较早盘骤降 ${scoreDrop} 分`);
  if (holdingStopCount > 0) fuseTriggers.push(`有 ${holdingStopCount} 只持仓触发炸板/止损红线`);
  const circuitBreaker = {
    tripped: fuseTriggers.length > 0 && (zhaRate >= 0.35 || dtCnt >= 15 || (scoreDrop != null && scoreDrop <= -15)),
    level: (zhaRate >= 0.35 || dtCnt >= 15 || (scoreDrop != null && scoreDrop <= -15)) ? 'halt' : fuseTriggers.length > 0 ? 'warn' : 'ok',
    triggers: fuseTriggers,
    banner: (zhaRate >= 0.35 || dtCnt >= 15 || (scoreDrop != null && scoreDrop <= -15))
      ? '🛑 触发盘中风控熔断：暂停开新仓，只卖不买，严控回撤'
      : fuseTriggers.length > 0
        ? '⚠️ 盘中局部预警：优先处理触发红线的持仓，新仓放缓节奏'
        : '✅ 盘中风控正常（炸板率/跌停/情绪均在安全带内）',
  };

  // 4. 实时化 9:25 定稿情绪票（叠加上盘中现价/VWAP/封炸/买卖灯，并清洗历史 -100% 假缺口）
  const rawPicks = card ? (card.picks || []) : [];
  const livePicks = rawPicks.map((p) => {
    const lv = isToday ? liveStockOverlay(p.code, p.name, sweepByCode, ztSet, zbSet, dtSet) : null;
    const cleanGap = (p.auctionGap != null && Math.abs(p.auctionGap) <= 31) ? p.auctionGap : (lv?.openGap ?? null);
    return {
      ...p,
      auctionGap: cleanGap,
      live: lv,
    };
  });

  // 5. 承接「收盘复盘 ⭐ 锁入」的自选盯盘票（带实时价/VWAP/筹码/买卖灯）
  let userCodes = [];
  try { userCodes = (getUser().picks || []).map((x) => String(x?.code || x)).filter((c) => /^\d{6}$/.test(c)); } catch { /* ignore */ }
  const lockedPicks = userCodes.slice(0, 6).map((code) => {
    const lv = liveStockOverlay(code, code, sweepByCode, ztSet, zbSet, dtSet);
    const cyq = computeCyq(code, lv.price, sweepByCode.get(code)?.floatCap ?? null);
    const gene = computeStockGene(code);
    return {
      code,
      name: lv.name,
      live: lv,
      cyq: cyq ? { winnerPct: cyq.winnerPct, overheadTrapPct: cyq.overheadTrapPct } : null,
      gene: gene ? { sealSuccessRate: gene.sealSuccessRate, avgNextOpenPremium: gene.avgNextOpenPremium } : null,
    };
  });

  // 6. 右轨主线 ETF 低吸替代（优先承接昨日复盘右轨，否则读 swr-etfops.json）
  let rightEtfs = prevPlan?.rightTrack?.etfs || [];
  if (!rightEtfs.length) {
    const etfops = readJsonFast(path.join(DATA_DIR, 'swr-etfops.json'))?.data;
    rightEtfs = (etfops?.picks || []).slice(0, 2).map((p) => ({
      code: String(p.code), name: p.name, kind: 'ETF顺势', price: p.price ?? null,
      buyRef: p.sr?.support?.price ?? null, brief: p.srAlert?.msg || p.reason || p.verdict || '',
    }));
  }

  // 7. 统一盘中动态仓位上限（0~10 成）
  let posMax = decision.level === 'freeze' ? 0 : decision.level === 'hot' ? 7 : decision.level === 'warm' ? 5 : 2;
  if (prevPlan?.verdict?.posMax != null) posMax = Math.min(posMax, prevPlan.verdict.posMax);
  if (circuitBreaker.tripped) posMax = 0;

  return {
    ok: true,
    day,
    isToday,
    phase,
    timeSlot: currentTimeSlot(phase),
    brokenCard,
    cardFrozen: !!card,
    posMax,
    circuitBreaker,
    scenarioMatch,
    holdings,
    livePicks,
    lockedPicks,
    rightEtfs,
    dates: listBattleCardDates().slice(0, 20),
    at: Date.now(),
  };
}
