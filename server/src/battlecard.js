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

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIR = path.join(__dirname, '..', 'data', 'battlecard');
const DAY_RE = /^\d{8}$/;

function fileOf(day) { return path.join(DIR, `${day}.json`); }
function ensureDir() { try { fs.mkdirSync(DIR, { recursive: true }); } catch { /* ignore */ } }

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

/** 当前是否处于 9:25 定稿窗口。盘后可用 force 补录，但会明确留痕。 */
export function freezeGate(state, auction) {
  const phase = marketPhase();
  const mode = auction?.mode || null;
  const inWindow = phase === 'auction_end' || phase === 'open' || mode === 'auction';
  // 曾出现过服务刚重启、tick.env 尚未算好就被定稿，结果把「行情数据加载中」锁成不可变结论。
  const dataReady = state?.tick?.env?.total != null
    && !!((state?.pools?.zt?.length || 0) + (state?.pools?.prevZt?.length || 0));
  return { inWindow, phase, mode, dataReady: !!dataReady };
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
  if (existing) {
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
    fs.writeFileSync(fileOf(day), JSON.stringify(card), { flag: 'wx' });
  } catch (e) {
    if (e.code === 'EEXIST') {
      const raced = getBattleCard(day);
      if (raced) return { ok: true, card: raced, reused: true, note: '并发定稿：返回先写入的不可变作战单' };
    }
    return { ok: false, status: 500, reason: '作战单写盘失败：' + e.message };
  }

  const archived = archiveBattlePicks(day, card);
  return {
    ok: true, card, reused: false, archived,
    note: `${day} 作战单已 9:25 定稿（${picks.length} 只情绪票，${decision.action}）${archived ? '，已写入信号档案待次日回填' : ''}`,
  };
}
