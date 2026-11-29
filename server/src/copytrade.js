// 币安合约实盘跟单监控（默认监控：熬鹰资本 5075281354358777856）
// 核心突破：即便带单员把 positionShow 设为 false（隐藏当前持仓），
// 币安 /bapi/futures/v1/friendly/future/copy-trade/lead-portfolio/order-history 依然会在成交后秒级返回每一笔开/加/减/平仓记录！
// 结合 position-history，可实时识别「开仓 / 加仓 / 减仓 X% / 清仓全平」，并估算其当前未平持仓，减仓第一时间直推 Bark。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ProxyAgent, fetch as undiciFetch } from 'undici';
import { sendPush } from './push.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, '..', 'data');
const WATCH_FILE = path.join(DATA_DIR, 'copytrade-watch.json');
const STATE_FILE = path.join(DATA_DIR, 'copytrade-state.json');
const PROFILE_FILE = path.join(DATA_DIR, 'copytrade-profile.json');

// 用户自己的资金与胆量档位（持久化，同时用于页面实时生成操作指令 + Bark 推送自动算好保证金与止损价）
const RISK_MODES = {
  cautious: {
    key: 'cautious',
    label: '🐣 胆小新手',
    scale: 0.25,       // 按带单员仓位比例打 2.5 折
    leverage: 2,       // 永远逐仓 2x
    maxMarginPct: 0.12,// 单笔保证金最多占总本金 12%（1万人民币≈$1380U → 单笔保证金封顶 $165U）
    minMarginUsd: 25,  // 低于 $25U 给个新手最小试水单 $25U（≈¥180）
    slPricePct: 0.08,  // 标的反向波动 8% 触发止损（2x 下保证金亏 16%，约总本金 1.5%~2%）
    maxSlipPct: 0.02,  // 超过带单员均价 2% 就不追
  },
  steady: {
    key: 'steady',
    label: '🐢 稳健进阶',
    scale: 0.5,
    leverage: 3,
    maxMarginPct: 0.20,
    minMarginUsd: 40,
    slPricePct: 0.08,
    maxSlipPct: 0.02,
  },
  pro: {
    key: 'pro',
    label: '🦅 熟练大资金',
    scale: 1.0,
    leverage: 4,
    maxMarginPct: 0.30,
    minMarginUsd: 50,
    slPricePct: 0.07,
    maxSlipPct: 0.015,
  },
};

const DEFAULT_PROFILE = {
  capitalRmb: 10000,
  fxRate: 7.25,
  mode: 'cautious',       // 默认：胆小新手
  investMode: 'fixed',    // 'fixed'（按用户填写的打算投入金额） | 'auto'（按带单员仓位比例自动算）
  singleInvestRmb: 1000,  // 打算单笔投入的保证金（人民币），用户可随时修改并确认方案
};

let userProfile = (() => {
  try {
    if (fs.existsSync(PROFILE_FILE)) {
      const p = JSON.parse(fs.readFileSync(PROFILE_FILE, 'utf8'));
      return {
        capitalRmb: Math.max(500, Number(p.capitalRmb) || 10000),
        fxRate: Number(p.fxRate) > 5 ? Number(p.fxRate) : 7.25,
        mode: RISK_MODES[p.mode] ? p.mode : 'cautious',
        investMode: p.investMode === 'auto' ? 'auto' : 'fixed',
        singleInvestRmb: Math.max(100, Number(p.singleInvestRmb) || 1000),
      };
    }
  } catch { /* ignore */ }
  return { ...DEFAULT_PROFILE };
})();

export function getCopyProfile() {
  const m = RISK_MODES[userProfile.mode] || RISK_MODES.cautious;
  return {
    ...userProfile,
    capitalUsd: Math.round(userProfile.capitalRmb / userProfile.fxRate),
    singleInvestUsd: Math.max(10, Math.round(userProfile.singleInvestRmb / userProfile.fxRate)),
    modeInfo: m,
  };
}

export function setCopyProfile(patch = {}) {
  const next = { ...userProfile };
  if ('capitalRmb' in patch && Number.isFinite(Number(patch.capitalRmb))) {
    next.capitalRmb = Math.max(500, Math.min(100_000_000, Math.round(Number(patch.capitalRmb))));
  }
  if ('singleInvestRmb' in patch && Number.isFinite(Number(patch.singleInvestRmb))) {
    next.singleInvestRmb = Math.max(100, Math.min(50_000_000, Math.round(Number(patch.singleInvestRmb))));
  }
  if (patch.investMode === 'fixed' || patch.investMode === 'auto') {
    next.investMode = patch.investMode;
  }
  if ('fxRate' in patch && Number.isFinite(Number(patch.fxRate)) && Number(patch.fxRate) > 5) {
    next.fxRate = +Number(patch.fxRate).toFixed(2);
  }
  if (patch.mode && RISK_MODES[patch.mode]) {
    next.mode = patch.mode;
  }
  userProfile = next;
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(PROFILE_FILE, JSON.stringify(userProfile, null, 2));
  } catch { /* ignore */ }
  return getCopyProfile();
}

// 核心换算器：根据「用户打算单笔投入金额（fixed）」或「带单员仓位比例（auto）」+「胆量档位」+「带单员实盘止盈止损统计」，算出精确操作参数
export function buildUserOrderPlan({ dir, avgPrice, effLev, baseAsset, tpSlStats = null }) {
  const prof = getCopyProfile();
  const m = prof.modeInfo;
  const capUsd = prof.capitalUsd;
  const lev = m.leverage;

  let marginUsd;
  let marginRmb;
  let notionalUsd;
  if (prof.investMode === 'fixed') {
    marginRmb = Math.max(100, Math.round(prof.singleInvestRmb));
    marginUsd = Math.max(10, Math.round(marginRmb / prof.fxRate));
    notionalUsd = Math.round(marginUsd * lev);
  } else {
    const rawNotional = effLev != null && effLev > 0
      ? capUsd * effLev * m.scale
      : capUsd * 0.15;
    const maxNotional = capUsd * m.maxMarginPct * lev;
    const minNotional = m.minMarginUsd * lev;
    notionalUsd = Math.round(Math.max(minNotional, Math.min(maxNotional, rawNotional)));
    marginUsd = Math.max(10, Math.round(notionalUsd / lev));
    marginRmb = Math.round(marginUsd * prof.fxRate);
  }

  const px = Number(avgPrice || 0);
  const isLong = dir === '做多';
  const pxDigits = (v) => (v >= 1000 ? 1 : v >= 10 ? 2 : v >= 1 ? 3 : v >= 0.1 ? 4 : 5);
  const roundPx = (v) => (px > 0 ? +Number(v).toFixed(pxDigits(px)) : 0);
  // 止盈：优先参考带单员近 50 笔实盘中位/75分位止盈幅度（兜底 3% / 6%）
  const tp1Frac = tpSlStats?.tpMedPct > 0 ? Math.min(0.18, Math.max(0.02, tpSlStats.tpMedPct / 100)) : 0.03;
  const tp2Frac = tpSlStats?.tpP75Pct > 0 ? Math.min(0.30, Math.max(tp1Frac + 0.015, tpSlStats.tpP75Pct / 100)) : Math.max(0.06, tp1Frac * 1.8);
  // 止损：在档位上限与带单员历史硬止损（75分位）之间取更稳健值，既防大亏也不被小插针扫出
  const histSlFrac = tpSlStats?.slP75Pct > 0 ? Math.min(m.slPricePct, Math.max(0.025, tpSlStats.slP75Pct / 100)) : m.slPricePct;
  const slFrac = histSlFrac;

  const maxChasePx = px > 0 ? (isLong ? px * (1 + m.maxSlipPct) : px * (1 - m.maxSlipPct)) : 0;
  const stopLossPx = px > 0 ? (isLong ? px * (1 - slFrac) : px * (1 + slFrac)) : 0;
  const tp1Px = px > 0 ? (isLong ? px * (1 + tp1Frac) : px * (1 - tp1Frac)) : 0;
  const tp2Px = px > 0 ? (isLong ? px * (1 + tp2Frac) : px * (1 - tp2Frac)) : 0;

  const maxLossUsd = Math.max(3, Math.round(notionalUsd * slFrac));
  const maxLossRmb = Math.round(maxLossUsd * prof.fxRate);
  const tp1ProfitUsd = Math.max(2, Math.round(notionalUsd * tp1Frac));
  const tp1ProfitRmb = Math.round(tp1ProfitUsd * prof.fxRate);
  const tp2ProfitUsd = Math.max(4, Math.round(notionalUsd * tp2Frac));
  const tp2ProfitRmb = Math.round(tp2ProfitUsd * prof.fxRate);
  const maxLossPctOfTotal = capUsd > 0 ? +((maxLossUsd / capUsd) * 100).toFixed(1) : 0;
  const marginPctOfTotal = prof.capitalRmb > 0 ? +((marginRmb / prof.capitalRmb) * 100).toFixed(1) : 0;
  return {
    baseAsset,
    dir,
    modeLabel: m.label,
    investMode: prof.investMode,
    marginMode: '逐仓',
    leverage: lev,
    marginUsd,
    marginRmb,
    notionalUsd,
    marginPctOfTotal,
    avgPrice: px,
    maxChasePx: roundPx(maxChasePx),
    stopLossPx: roundPx(stopLossPx),
    tp1Px: roundPx(tp1Px),
    tp2Px: roundPx(tp2Px),
    tp1Pct: +(tp1Frac * 100).toFixed(1),
    tp2Pct: +(tp2Frac * 100).toFixed(1),
    tp1ProfitUsd,
    tp1ProfitRmb,
    tp2ProfitUsd,
    tp2ProfitRmb,
    maxLossUsd,
    maxLossRmb,
    maxLossPctOfTotal,
    slPricePct: +(slFrac * 100).toFixed(1),
    maxSlipPct: +(m.maxSlipPct * 100).toFixed(1),
  };
}

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const BN_BASE = 'https://www.binance.com/bapi/futures/v1';

const DEFAULT_WATCH = [
  {
    id: '5075281354358777856',
    nickname: '熬鹰资本',
    enabled: true,
    pushReduceClose: true, // 减仓 / 清仓 → 立即 Bark 强推
    pushOpenAdd: true,     // 开仓 / 加仓 → 同样立即 Bark 强推（2026-11-23 用户明确要求）
    addedAt: Date.now(),
  },
];

const proxyCandidates = [
  '', // 直连优先（实测 700ms 稳定返回完整 data；部分代理节点会被币安区域限制返回 HTTP 200 但 data:null）
  process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy || '',
  'http://127.0.0.1:7897',
].filter((v, i, a) => a.indexOf(v) === i);

let preferredProxyIdx = 0;

async function bnRawFetch(fullUrl, { method = 'GET', body = null, timeoutMs = 6_000 } = {}) {
  const order = [
    preferredProxyIdx,
    ...proxyCandidates.map((_, i) => i).filter((i) => i !== preferredProxyIdx),
  ];
  let lastErr = null;
  for (const idx of order) {
    const p = proxyCandidates[idx];
    try {
      const dispatcher = p ? new ProxyAgent(p) : undefined;
      const r = await undiciFetch(fullUrl, {
        method,
        dispatcher,
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': UA,
          Accept: 'application/json',
        },
        body: body != null ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!r.ok) {
        lastErr = new Error(`HTTP ${r.status}`);
        continue;
      }
      const j = await r.json();
      // 防代理节点触发币安区域风控（HTTP 200 但 code 非 000000 或 data 为 null）把 preferredProxyIdx 锁死到坏节点
      if (fullUrl.includes('/bapi/') && (j?.success === false || (j?.code && String(j.code) !== '000000') || j?.data == null)) {
        lastErr = new Error(`Binance bapi invalid (${j?.code || 'empty'}) via ${p || 'direct'}`);
        continue;
      }
      preferredProxyIdx = idx;
      return j;
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error('Binance API unreachable');
}

async function bnFetch(urlPath, opts = {}) {
  return bnRawFetch(`${BN_BASE}${urlPath}`, opts);
}

// 实时拉取币安 U 本位永续合约标记价与最新成交价（实测 www.binance.com/fapi/v1 HTTP 200 稳定可用）
async function fetchFuturesPrices(symbols = []) {
  const uniq = [...new Set(symbols.map((s) => String(s || '').trim().toUpperCase()).filter(Boolean))].slice(0, 8);
  const out = new Map();
  await Promise.all(uniq.map(async (sym) => {
    try {
      const [prem, tick] = await Promise.all([
        bnRawFetch(`https://www.binance.com/fapi/v1/premiumIndex?symbol=${encodeURIComponent(sym)}`, { timeoutMs: 6000 }).catch(() => null),
        bnRawFetch(`https://www.binance.com/fapi/v1/ticker/price?symbol=${encodeURIComponent(sym)}`, { timeoutMs: 6000 }).catch(() => null),
      ]);
      const markPx = Number(prem?.markPrice || 0);
      const lastPx = Number(tick?.price || markPx || 0);
      if (markPx > 0 || lastPx > 0) {
        out.set(sym, {
          markPx: markPx || lastPx,
          lastPx: lastPx || markPx,
          indexPx: Number(prem?.indexPrice || 0),
          fundingRate: prem?.lastFundingRate != null ? Number(prem.lastFundingRate) : null,
        });
      }
    } catch { /* ignore */ }
  }));
  return out;
}

function fmtUsd(v) {
  const n = Math.abs(Number(v) || 0);
  const s = Number(v) < 0 ? '-' : '';
  if (n >= 1e8) return `${s}$${(n / 1e8).toFixed(2)}亿`;
  if (n >= 1e6) return `${s}$${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e4) return `${s}$${(n / 1e4).toFixed(2)}万`;
  return `${s}$${Math.round(n)}`;
}

function fmtPx(px) {
  const n = Number(px);
  if (!Number.isFinite(n)) return '—';
  if (n >= 1000) return n.toFixed(1);
  if (n >= 10) return n.toFixed(2);
  if (n >= 1) return n.toFixed(3);
  return n.toFixed(5);
}

// ---------- 持久化监控名单 & 已推送状态 ----------
let watchList = (() => {
  try {
    if (fs.existsSync(WATCH_FILE)) {
      const arr = JSON.parse(fs.readFileSync(WATCH_FILE, 'utf8'));
      if (Array.isArray(arr) && arr.length > 0) return arr;
    }
  } catch { /* ignore */ }
  return DEFAULT_WATCH.map((x) => ({ ...x }));
})();

function saveWatchList() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(WATCH_FILE, JSON.stringify(watchList, null, 2));
  } catch { /* ignore */ }
}

const persistState = (() => {
  try {
    if (fs.existsSync(STATE_FILE)) {
      const s = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
      return {
        seenKeys: new Set(Array.isArray(s.seenKeys) ? s.seenKeys.slice(-2000) : []),
        alerts: Array.isArray(s.alerts) ? s.alerts.slice(0, 120) : [],
      };
    }
  } catch { /* ignore */ }
  return { seenKeys: new Set(), alerts: [] };
})();

let stateSaveTimer = null;
function scheduleSaveState() {
  clearTimeout(stateSaveTimer);
  stateSaveTimer = setTimeout(() => {
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.writeFileSync(STATE_FILE, JSON.stringify({
        seenKeys: [...persistState.seenKeys].slice(-2000),
        alerts: persistState.alerts.slice(0, 120),
      }));
    } catch { /* ignore */ }
  }, 1500);
}

function orderKeyOf(portfolioId, o) {
  return `${portfolioId}_${o.symbol}_${o.side}_${o.positionSide}_${o.orderTime || o.orderUpdateTime}_${o.executedQty}`;
}

function classifyOrder(o) {
  const side = String(o.side || '').toUpperCase();
  const posSide = String(o.positionSide || '').toUpperCase();
  const pnl = Number(o.totalPnl || 0);
  if (posSide === 'LONG') {
    return side === 'SELL'
      ? { actionType: 'reduce_close', dir: '做多', shortAct: '平/减多' }
      : { actionType: 'open_add', dir: '做多', shortAct: '开/加多' };
  }
  if (posSide === 'SHORT') {
    return side === 'BUY'
      ? { actionType: 'reduce_close', dir: '做空', shortAct: '平/减空' }
      : { actionType: 'open_add', dir: '做空', shortAct: '开/加空' };
  }
  // 单向持仓 (BOTH)：有已实现盈亏即为减仓/平仓
  if (Math.abs(pnl) > 1e-6) {
    return {
      actionType: 'reduce_close',
      dir: side === 'SELL' ? '做多' : '做空',
      shortAct: side === 'SELL' ? '平/减多' : '平/减空',
    };
  }
  return {
    actionType: 'open_add',
    dir: side === 'BUY' ? '做多' : '做空',
    shortAct: side === 'BUY' ? '开/加多' : '开/加空',
  };
}

// 用 order-history + position-history 还原每笔订单的「减仓比例 / 清仓标记 / 实际杠杆倍数」以及当前估算未平持仓
function analyzeOrdersAndEstimatePositions(rawOrders = [], rawPosHist = [], marginBalance = 0) {
  // 按 (symbol, dir) 记录最近一次已彻底平仓的时间戳 + 历史杠杆映射
  const lastClosedMap = new Map();
  const symLastLev = new Map(); // symbol -> { leverage, marginMode }
  const posSpans = [];
  for (const p of rawPosHist) {
    const dir = String(p.side || '').toLowerCase() === 'short' ? '做空' : '做多';
    const k = `${p.symbol}:${dir}`;
    const opened = Number(p.opened || 0);
    const closedAt = Number(p.closed || 0);
    const lev = Number(p.leverage || 0) || null;
    const marginMode = p.isolated === 'Isolated' ? '逐仓' : (p.isolated ? '全仓' : '');
    if (lev && !symLastLev.has(p.symbol)) symLastLev.set(p.symbol, { leverage: lev, marginMode });
    posSpans.push({ symbol: p.symbol, dir, opened, closedAt, leverage: lev, marginMode });
    if (!lastClosedMap.has(k) || closedAt > lastClosedMap.get(k)) {
      lastClosedMap.set(k, closedAt);
    }
  }

  const findExactLev = (symbol, dir, ts) => {
    for (const sp of posSpans) {
      if (sp.symbol === symbol && sp.dir === dir && ts >= sp.opened - 5000 && ts <= sp.closedAt + 5000) {
        return { leverage: sp.leverage, marginMode: sp.marginMode, exact: true };
      }
    }
    const fb = symLastLev.get(symbol);
    if (fb) return { leverage: fb.leverage, marginMode: fb.marginMode, exact: false };
    return { leverage: null, marginMode: '', exact: false };
  };

  // 按时间正序重放订单，推导每笔开/加/减/全平与实时剩余仓位（同时累计本轮已实现盈亏）
  const asc = [...rawOrders].sort((a, b) => (Number(a.orderUpdateTime || a.orderTime) || 0) - (Number(b.orderUpdateTime || b.orderTime) || 0));
  const running = new Map(); // `${symbol}:${dir}` -> { qty, costNotional, realizedPnl, openedAt, lastPx }
  const enrichedMap = new Map();
  // 熬鹰平仓后会把利润提走只留 $500 保证金，此时用 $500 算实际杠杆会飙成 340x 失真，仅在保证金 >= $2000 时计算实际杠杆
  const validMarginBal = marginBalance >= 2000 ? marginBalance : 0;

  for (const o of asc) {
    const c = classifyOrder(o);
    const qty = Math.abs(Number(o.executedQty || 0));
    const px = Number(o.avgPrice || 0);
    const notional = qty * px;
    const pnl = Number(o.totalPnl || 0);
    const ts = Number(o.orderUpdateTime || o.orderTime || 0);
    const rk = `${o.symbol}:${c.dir}`;
    let st = running.get(rk) || { qty: 0, costNotional: 0, realizedPnl: 0, openedAt: ts, lastPx: px };

    let label = c.shortAct;
    let reducePct = null;
    let isFullClose = false;
    let remainQty = st.qty;
    let posNotionalAfter = 0;

    if (c.actionType === 'open_add') {
      const wasZero = st.qty <= 1e-8;
      if (wasZero) {
        st.openedAt = ts;
        st.realizedPnl = 0;
      }
      st.qty += qty;
      st.costNotional += notional;
      st.lastPx = px;
      remainQty = st.qty;
      posNotionalAfter = st.qty * px;
      label = wasZero ? (c.dir === '做多' ? '开多' : '开空') : (c.dir === '做多' ? '加多' : '加空');
    } else {
      const prevQty = st.qty;
      st.realizedPnl += pnl;
      if (prevQty > 1e-8) {
        const ratio = Math.min(1, qty / prevQty);
        reducePct = Math.round(ratio * 100);
        const nextQty = Math.max(0, prevQty - qty);
        const avgEntry = st.costNotional / prevQty;
        if (nextQty <= prevQty * 0.015 || nextQty <= 1e-7) {
          isFullClose = true;
          st.qty = 0;
          st.costNotional = 0;
          label = c.dir === '做多' ? '清仓平多' : '清仓平空';
        } else {
          st.qty = nextQty;
          st.costNotional = nextQty * avgEntry;
          label = `${c.dir === '做多' ? '减多' : '减空'} ${reducePct}%`;
        }
        st.lastPx = px;
        remainQty = st.qty;
        posNotionalAfter = st.qty * px;
      } else {
        label = c.dir === '做多' ? '平/减多' : '平/减空';
        remainQty = 0;
        posNotionalAfter = 0;
      }
    }
    running.set(rk, st);

    const levInfo = findExactLev(o.symbol, c.dir, ts);
    const refNotional = c.actionType === 'open_add' ? posNotionalAfter : notional;
    const effLev = validMarginBal > 0 ? +(refNotional / validMarginBal).toFixed(2) : null;
    const orderEffLev = validMarginBal > 0 ? +(notional / validMarginBal).toFixed(2) : null;

    enrichedMap.set(o, {
      symbol: o.symbol,
      baseAsset: o.baseAsset || String(o.symbol || '').replace(/USDT$/, ''),
      side: o.side,
      positionSide: o.positionSide,
      dir: c.dir,
      actionType: c.actionType,
      label,
      reducePct,
      isFullClose,
      qty,
      avgPrice: px,
      notional: Math.round(notional),
      posNotionalAfter: Math.round(posNotionalAfter),
      leverage: levInfo.leverage,
      leverageExact: levInfo.exact,
      marginMode: levInfo.marginMode,
      effLev,
      orderEffLev,
      pnl: +pnl.toFixed(2),
      remainQty: +remainQty.toFixed(6),
      time: ts,
      orderKey: null,
    });
  }

  // 估算当前未平仓位：只保留 running.qty > 0 且最近订单晚于 position-history 最近关闭时间
  const estimatedPositions = [];
  for (const [rk, st] of running.entries()) {
    if (st.qty <= 1e-7) continue;
    const [symbol, dir] = rk.split(':');
    const lastClosed = lastClosedMap.get(rk) || 0;
    if (lastClosed > 0 && st.openedAt <= lastClosed + 2000) continue;
    const avgEntry = st.qty > 0 ? st.costNotional / st.qty : st.lastPx;
    const estNotional = Math.round(st.qty * (st.lastPx || avgEntry));
    const fb = symLastLev.get(symbol);
    const dgt = avgEntry >= 1000 ? 1 : avgEntry >= 10 ? 2 : avgEntry >= 1 ? 3 : avgEntry >= 0.1 ? 4 : 5;
    estimatedPositions.push({
      symbol,
      baseAsset: symbol.replace(/USDT$/, ''),
      dir,
      qty: +st.qty.toFixed(6),
      avgEntryPx: +avgEntry.toFixed(dgt),
      estNotional,
      leverage: fb?.leverage || 2,
      marginMode: fb?.marginMode || '全仓',
      effLev: validMarginBal > 0 ? +(estNotional / validMarginBal).toFixed(2) : null,
      realizedPnl: +st.realizedPnl.toFixed(2),
      openedAt: st.openedAt,
      estimated: true,
    });
  }

  const orders = rawOrders.map((o) => enrichedMap.get(o)).filter(Boolean);
  return { orders, estimatedPositions };
}

// 统计带单员近 N 笔真实平仓的止盈/止损纪律（币安不公开私密 TP/SL 挂单，用实盘历史分位数精准反推）
function computeTraderTpSlStats(rawPosHist = []) {
  const wins = [];
  const losses = [];
  const holdMins = [];
  for (const x of rawPosHist) {
    const c = Number(x.avgCost || 0);
    const cl = Number(x.avgClosePrice || 0);
    const pnl = Number(x.closingPnl || 0);
    if (!(c > 0 && cl > 0)) continue;
    const isShort = String(x.side || '').toLowerCase() === 'short';
    const movePct = ((isShort ? (c - cl) : (cl - c)) / c) * 100;
    const mins = (Number(x.closed || 0) - Number(x.opened || 0)) / 60000;
    if (mins > 0 && mins < 60 * 24 * 90) holdMins.push(mins);
    if (pnl > 0 && movePct > 0) wins.push(movePct);
    else if (pnl < 0 && movePct < 0) losses.push(Math.abs(movePct));
  }
  const q = (arr, p) => {
    if (!arr.length) return null;
    const s = [...arr].sort((a, b) => a - b);
    const idx = Math.min(s.length - 1, Math.floor(s.length * p));
    return +s[idx].toFixed(2);
  };
  const avg = (arr) => (arr.length ? +(arr.reduce((s, v) => s + v, 0) / arr.length).toFixed(2) : null);
  const sampleCount = wins.length + losses.length;
  const tpMedPct = q(wins, 0.5) ?? 3.0;
  const tpAvgPct = avg(wins) ?? tpMedPct;
  const tpP75Pct = q(wins, 0.75) ?? +(tpMedPct * 1.8).toFixed(2);
  const tpMaxPct = wins.length ? +Math.max(...wins).toFixed(2) : null;
  const slMedPct = q(losses, 0.5) ?? 2.5;
  const slAvgPct = avg(losses) ?? slMedPct;
  const slP75Pct = q(losses, 0.75) ?? +(slMedPct * 1.8).toFixed(2);
  const slMaxPct = losses.length ? +Math.max(...losses).toFixed(2) : null;
  const rrRatio = tpAvgPct && slAvgPct > 0 ? +(tpAvgPct / slAvgPct).toFixed(2) : null;
  return {
    sampleCount,
    winCount: wins.length,
    lossCount: losses.length,
    winRatePct: sampleCount ? +((wins.length / sampleCount) * 100).toFixed(1) : null,
    tpMedPct,
    tpAvgPct,
    tpP75Pct,
    tpMaxPct,
    slMedPct,
    slAvgPct,
    slP75Pct,
    slMaxPct,
    rrRatio,
    medHoldHours: holdMins.length ? +(q(holdMins, 0.5) / 60).toFixed(1) : null,
  };
}

// ---------- 运行时缓存 ----------
const traderCache = new Map(); // id -> { detail, perf30d, livePositions, estimatedPositions, orders, posHistory, updatedAt, lastErr, primed }
const slowFetchAt = new Map(); // id -> ms (for position-history & performance)
const pushCooldown = new Map(); // `${id}:${symbol}:${actionType}` -> ms
const pollStatus = { running: false, lastPollAt: 0, pollCount: 0, lastErr: null };

async function pollOneTrader(cfg) {
  const id = String(cfg.id);
  const prev = traderCache.get(id) || { primed: false };
  const now = Date.now();

  // 1. 拉取详情 + 实时订单流水（每轮必拉）
  const [detRes, ohRes] = await Promise.all([
    bnFetch(`/friendly/future/copy-trade/lead-portfolio/detail?portfolioId=${encodeURIComponent(id)}`),
    bnFetch('/friendly/future/copy-trade/lead-portfolio/order-history', {
      method: 'POST',
      body: { portfolioId: id, pageNumber: 1, pageSize: 30 },
    }),
  ]);
  const detail = detRes?.data || prev.detail || null;
  const rawOrders = Array.isArray(ohRes?.data?.list) ? ohRes.data.list : (prev._rawOrders || []);

  // 同步昵称
  if (detail?.nickname && detail.nickname !== cfg.nickname) {
    cfg.nickname = detail.nickname;
    saveWatchList();
  }

  // 2. 若公开持仓，拉实时持仓；每 2 分钟或首次拉一次历史平仓 & 30D 业绩
  let livePositions = prev.livePositions || [];
  let rawPosHist = prev._rawPosHist || [];
  let perf30d = prev.perf30d || null;

  const needSlow = !prev.primed || now - (slowFetchAt.get(id) || 0) > 2 * 60_000;
  const extraTasks = [];
  if (detail?.positionShow) {
    extraTasks.push(
      bnFetch(`/friendly/future/copy-trade/lead-data/positions?portfolioId=${encodeURIComponent(id)}`)
        .then((r) => {
          livePositions = (r?.data || [])
            .filter((p) => Math.abs(Number(p.positionAmount || 0)) > 0)
            .map((p) => ({
              symbol: p.symbol,
              baseAsset: String(p.symbol || '').replace(/USDT$/, ''),
              dir: Number(p.positionAmount) > 0 || p.positionSide === 'LONG' ? '做多' : '做空',
              qty: Math.abs(Number(p.positionAmount || 0)),
              entryPx: Number(p.entryPrice || 0),
              markPx: Number(p.markPrice || 0),
              leverage: Number(p.leverage || 0),
              notional: Math.round(Math.abs(Number(p.notionalValue || Number(p.positionAmount || 0) * Number(p.markPrice || 0)))),
              unrealizedPnl: +Number(p.unrealizedProfit || 0).toFixed(2),
              estimated: false,
            }));
        })
        .catch(() => {})
    );
  } else {
    livePositions = [];
  }

  if (needSlow) {
    extraTasks.push(
      bnFetch('/friendly/future/copy-trade/lead-portfolio/position-history', {
        method: 'POST',
        body: { portfolioId: id, pageNumber: 1, pageSize: 50 },
      })
        .then((r) => { if (Array.isArray(r?.data?.list)) rawPosHist = r.data.list; })
        .catch(() => {})
    );
    extraTasks.push(
      bnFetch(`/public/future/copy-trade/lead-portfolio/performance?portfolioId=${encodeURIComponent(id)}&timeRange=30D`)
        .then((r) => { if (r?.data) perf30d = r.data; })
        .catch(() => {})
    );
    slowFetchAt.set(id, now);
  }
  if (extraTasks.length) await Promise.all(extraTasks);

  const marginBalance = Number(detail?.marginBalance || 0);
  const tpSlStats = computeTraderTpSlStats(rawPosHist);
  const { orders, estimatedPositions } = analyzeOrdersAndEstimatePositions(rawOrders, rawPosHist, marginBalance);
  for (let i = 0; i < orders.length; i++) {
    orders[i].orderKey = orderKeyOf(id, rawOrders[i]);
  }

  // 3. 检测新订单（零漏推：已有磁盘水位时，重启后 10 分钟内的未见新单照常补推，避免服务重启窗口吞单）
  const hasPersistedWatermark = persistState.seenKeys.size > 0;
  const fresh = [];
  if (!prev.primed && !hasPersistedWatermark) {
    for (const o of orders) persistState.seenKeys.add(o.orderKey);
    scheduleSaveState();
  } else {
    for (const o of orders) {
      if (!persistState.seenKeys.has(o.orderKey)) {
        persistState.seenKeys.add(o.orderKey);
        if (prev.primed || (o.time && now - o.time <= 10 * 60_000)) {
          fresh.push(o);
        }
      }
    }
    if (fresh.length) {
      scheduleSaveState();
      // 按 (symbol, actionType) 合并同一轮轮询里拆分的连笔成交，避免同秒连推 3 条
      const groups = new Map();
      for (const o of fresh) {
        const gk = `${o.symbol}:${o.dir}:${o.actionType}`;
        let g = groups.get(gk);
        if (!g) {
          g = {
            symbol: o.symbol,
            baseAsset: o.baseAsset,
            dir: o.dir,
            actionType: o.actionType,
            fills: 0,
            qty: 0,
            notional: 0,
            pnl: 0,
            isFullClose: false,
            reducePct: null,
            remainQty: o.remainQty,
            latestTime: o.time,
            latestLabel: o.label,
          };
          groups.set(gk, g);
        }
        g.fills += 1;
        g.qty += o.qty;
        g.notional += o.notional;
        g.pnl += o.pnl;
        if (o.isFullClose) g.isFullClose = true;
        if (o.reducePct != null) g.reducePct = Math.max(g.reducePct || 0, o.reducePct);
        if (o.time >= g.latestTime) {
          g.latestTime = o.time;
          g.remainQty = o.remainQty;
          g.latestLabel = o.label;
        }
      }

      const nick = detail?.nickname || cfg.nickname || id;
      const pageUrl = `https://www.binance.com/zh-CN/copy-trading/lead-details/${id}`;

      for (const g of groups.values()) {
        const avgPx = g.qty > 0 ? g.notional / g.qty : 0;
        const isReduce = g.actionType === 'reduce_close';
        const wantPush = cfg.enabled && (isReduce ? cfg.pushReduceClose : cfg.pushOpenAdd);

        const alertRec = {
          id: `ct_${id}_${g.symbol}_${g.actionType}_${g.latestTime}`,
          portfolioId: id,
          nickname: nick,
          symbol: g.symbol,
          baseAsset: g.baseAsset,
          dir: g.dir,
          actionType: g.actionType,
          label: g.isFullClose ? `清仓${g.dir === '做多' ? '平多' : '平空'}` : g.latestLabel,
          isFullClose: g.isFullClose,
          reducePct: g.reducePct,
          qty: +g.qty.toFixed(6),
          avgPrice: +avgPx.toFixed(avgPx >= 10 ? 2 : 4),
          notional: Math.round(g.notional),
          pnl: +g.pnl.toFixed(2),
          remainQty: g.remainQty,
          fills: g.fills,
          time: g.latestTime,
          pushed: false,
          url: pageUrl,
        };

        if (wantPush) {
          const cdKey = `${id}:${g.symbol}:${g.actionType}`;
          const lastP = pushCooldown.get(cdKey) || 0;
          // 清仓全平不设冷却必达；分批减仓/分批加仓 45 秒内只推首笔防拆单刷屏
          const cdMs = g.isFullClose ? 0 : 45_000;
          if (now - lastP >= cdMs) {
            pushCooldown.set(cdKey, now);
            alertRec.pushed = true;
            const icon = isReduce ? (g.isFullClose ? '🚨' : '⚠️') : (g.dir === '做多' ? '🟢' : '🔻');
            const pnlStr = isReduce ? ` · 盈亏 ${g.pnl >= 0 ? '+' : ''}${fmtUsd(g.pnl)}` : '';
            const effLev = marginBalance > 0 ? +(g.notional / marginBalance).toFixed(2) : null;
            const levHint = effLev != null ? ` · 仓位${effLev}x` : '';
            const remStr = isReduce
              ? (g.isFullClose ? ' · 已清仓' : (g.remainQty > 0 ? ` · 预计剩 ${g.remainQty}` : ''))
              : (g.remainQty > 0 ? ` · 预计持仓 ${g.remainQty}` : '');
            let title;
            let body;
            if (!isReduce) {
              // 开仓/加仓：直接按你的资金档位 + 熬鹰历史止盈止损统计，算好保证金、止盈价与止损价放进推送！
              const plan = buildUserOrderPlan({ dir: g.dir, avgPrice: avgPx, effLev, baseAsset: g.baseAsset, tpSlStats });
              title = `${icon} ${nick} ${alertRec.label} ${g.baseAsset} · 你跟: 逐仓${plan.leverage}x 投$${plan.marginUsd}U`;
              body = `均价$${fmtPx(avgPx)}(${g.dir === '做多' ? '高于' : '低于'}$${fmtPx(plan.maxChasePx)}不追) · 止盈$${fmtPx(plan.tp1Px)}/$${fmtPx(plan.tp2Px)} · 止损$${fmtPx(plan.stopLossPx)}(最多亏¥${plan.maxLossRmb}) · 他买${fmtUsd(g.notional)}${levHint}`;
            } else {
              const actionHint = g.isFullClose ? '你立刻市价全平落袋！' : '你先平一半，余仓止损移到成本价保本';
              title = `${icon} ${nick} ${alertRec.label} ${g.baseAsset} (${fmtUsd(g.notional)})`;
              body = `${actionHint} · 均价$${fmtPx(avgPx)}${pnlStr}${remStr}`;
            }
            const pushPayload = {
              title,
              body,
              url: pageUrl,
              priority: 'critical',
              bypassQuiet: true,
              force: true, // 开仓/加仓/减仓/清仓均立即推送，不被全局节流吞掉
            };
            // 推送失败自动 3 秒后重试一次，防止 Bark 单次网络抖动漏推
            sendPush(pushPayload)
              .then((res) => {
                if (res && !res.ok && !res.skipped) {
                  setTimeout(() => { sendPush(pushPayload).catch(() => {}); }, 3000);
                }
              })
              .catch(() => {
                setTimeout(() => { sendPush(pushPayload).catch(() => {}); }, 3000);
              });
          }
        }

        persistState.alerts.unshift(alertRec);
        if (persistState.alerts.length > 120) persistState.alerts = persistState.alerts.slice(0, 120);
        scheduleSaveState();
      }
    }
  }

  const validMarginBal = marginBalance >= 2000 ? marginBalance : 0;
  const posHistory = rawPosHist.map((p) => {
    const notional = Math.round(Number(p.maxOpenInterest || 0) * Number(p.avgCost || 0));
    return {
      positionId: p.positionId,
      symbol: p.symbol,
      baseAsset: String(p.symbol || '').replace(/USDT$/, ''),
      dir: String(p.side || '').toLowerCase() === 'short' ? '做空' : '做多',
      opened: Number(p.opened || 0),
      closed: Number(p.closed || 0),
      avgCost: Number(p.avgCost || 0),
      avgClosePrice: Number(p.avgClosePrice || 0),
      maxOpenInterest: Number(p.maxOpenInterest || 0),
      notional,
      leverage: Number(p.leverage || 0) || null,
      marginMode: p.isolated === 'Isolated' ? '逐仓' : (p.isolated ? '全仓' : ''),
      effLev: validMarginBal > 0 ? +(notional / validMarginBal).toFixed(2) : null,
      roiPct: p.roi != null ? +(Number(p.roi) * 100).toFixed(1) : null,
      pnl: +Number(p.closingPnl || 0).toFixed(2),
    };
  });

  // 4. 实时拉取所有持仓币种 & 最近平仓币种的标记价与现价，精准计算：
  //    当前价格 / 标记价格 / 保证金 / 实际杠杆 / 估算强平价 / 实时浮动收益(USDT & %) / 本轮已实现盈亏
  const activeRaw = detail?.positionShow ? livePositions : estimatedPositions;
  const priceSyms = [
    ...activeRaw.map((p) => p.symbol),
    posHistory[0]?.symbol || orders[0]?.symbol || '',
  ].filter(Boolean);
  const priceMap = await fetchFuturesPrices(priceSyms);

  const enrichPos = (p) => {
    const pm = priceMap.get(String(p.symbol || '').toUpperCase());
    const entry = Number(p.entryPx || p.avgEntryPx || 0);
    const markPx = pm?.markPx || Number(p.markPx || entry);
    const lastPx = pm?.lastPx || markPx;
    const qty = Number(p.qty || 0);
    const isLong = p.dir === '做多';
    const notional = qty > 0 && markPx > 0 ? Math.round(qty * markPx) : (p.notional || p.estNotional || 0);
    const lev = Number(p.leverage || 2) || 2;
    const marginMode = p.marginMode || '全仓';
    const marginUsed = marginMode === '全仓' && marginBalance >= 1000
      ? +marginBalance.toFixed(2)
      : +(notional / lev).toFixed(2);
    const unrealizedPnl = p.unrealizedPnl != null && !p.estimated
      ? +Number(p.unrealizedPnl).toFixed(2)
      : (entry > 0 && markPx > 0 && qty > 0 ? +((isLong ? (markPx - entry) : (entry - markPx)) * qty).toFixed(2) : 0);
    const unrealizedRoiPct = marginUsed > 0 ? +((unrealizedPnl / marginUsed) * 100).toFixed(2) : null;
    const actualLev = marginBalance >= 1000 ? +(notional / marginBalance).toFixed(2) : null;

    // 估算强平价（全仓按账户保证金余额缓冲估算，逐仓按名义杠杆估算）
    const dgtOf = (v) => (v >= 1000 ? 1 : v >= 10 ? 2 : v >= 1 ? 3 : v >= 0.1 ? 4 : 5);
    let estLiqPx = null;
    if (entry > 0 && qty > 0) {
      if (marginMode === '全仓' && marginBalance >= 1000) {
        const buffer = (marginBalance * 0.96) / qty;
        const rawLiq = isLong ? Math.max(0, entry - buffer) : (entry + buffer);
        estLiqPx = +rawLiq.toFixed(dgtOf(entry));
      } else if (lev > 1) {
        const rawLiq = isLong ? Math.max(0, entry * (1 - 0.92 / lev)) : (entry * (1 + 0.92 / lev));
        estLiqPx = +rawLiq.toFixed(dgtOf(entry));
      }
    }

    // 基于带单员近 50 笔实盘历史平仓分位数推算当前持仓的参考止盈/止损价（币安不公开带单员私密 TP/SL 挂单）
    const roundP = (v) => (entry > 0 ? +Number(v).toFixed(dgtOf(entry)) : null);
    const tp1Pct = tpSlStats.tpMedPct;
    const tp2Pct = tpSlStats.tpP75Pct;
    const sl1Pct = tpSlStats.slMedPct;
    const sl2Pct = tpSlStats.slP75Pct;
    const tp1Px = entry > 0 ? roundP(isLong ? entry * (1 + tp1Pct / 100) : entry * (1 - tp1Pct / 100)) : null;
    const tp2Px = entry > 0 ? roundP(isLong ? entry * (1 + tp2Pct / 100) : entry * (1 - tp2Pct / 100)) : null;
    const sl1Px = entry > 0 ? roundP(isLong ? entry * (1 - sl1Pct / 100) : entry * (1 + sl1Pct / 100)) : null;
    const sl2Px = entry > 0 ? roundP(isLong ? entry * (1 - sl2Pct / 100) : entry * (1 + sl2Pct / 100)) : null;
    const distTp1Pct = tp1Px && markPx > 0 ? +(((isLong ? (tp1Px - markPx) : (markPx - tp1Px)) / markPx) * 100).toFixed(2) : null;
    const distSl1Pct = sl1Px && markPx > 0 ? +(((isLong ? (markPx - sl1Px) : (sl1Px - markPx)) / markPx) * 100).toFixed(2) : null;

    return {
      ...p,
      entryPx: entry,
      lastPx: +Number(lastPx).toFixed(dgtOf(lastPx)),
      markPx: +Number(markPx).toFixed(dgtOf(markPx)),
      fundingRate: pm?.fundingRate ?? null,
      notional,
      leverage: lev,
      marginMode,
      marginUsed,
      actualLev,
      estLiqPx,
      tpSl: {
        source: 'history_stats',
        sampleCount: tpSlStats.sampleCount,
        tp1Pct,
        tp2Pct,
        sl1Pct,
        sl2Pct,
        tp1Px,
        tp2Px,
        sl1Px,
        sl2Px,
        distTp1Pct,
        distSl1Pct,
      },
      unrealizedPnl,
      unrealizedRoiPct,
      realizedPnl: +(p.realizedPnl || 0).toFixed(2),
    };
  };

  const enrichedLive = livePositions.map(enrichPos);
  const enrichedEst = estimatedPositions.map(enrichPos);
  const finalOpen = detail?.positionShow ? enrichedLive : enrichedEst;

  const totalNotional = finalOpen.reduce((s, p) => s + (p.notional || 0), 0);
  const totalUnrealizedPnl = +finalOpen.reduce((s, p) => s + (p.unrealizedPnl || 0), 0).toFixed(2);
  const totalRealizedPnl = +finalOpen.reduce((s, p) => s + (p.realizedPnl || 0), 0).toFixed(2);
  const totalMargin = +marginBalance.toFixed(2);
  const positionSummary = {
    posCount: finalOpen.length,
    totalMargin,
    totalNotional,
    totalActualLev: marginBalance >= 1000 && totalNotional > 0 ? +(totalNotional / marginBalance).toFixed(2) : null,
    totalUnrealizedPnl,
    totalUnrealizedRoiPct: marginBalance >= 1000 && finalOpen.length > 0 ? +((totalUnrealizedPnl / marginBalance) * 100).toFixed(2) : null,
    totalRealizedPnl,
    updatedAt: now,
  };

  // 记录实盘持仓前后变更 Diff（类似「✏️ 已编辑 旧持仓 → 新持仓」）
  const prevDiffs = Array.isArray(prev.positionDiffs) ? prev.positionDiffs : [];
  const snapText = (arr) => arr.length === 0
    ? '空仓（0 笔持仓）'
    : arr.map((p) => `${p.symbol} ${p.dir} ${p.qty} ${p.baseAsset} @ 均价$${fmtPx(p.entryPx)} (现$${fmtPx(p.markPx)})`).join(' | ');
  const curSig = finalOpen.map((p) => `${p.symbol}:${p.dir}:${Math.round(p.qty * 1000)}`).sort().join(',');
  let positionDiffs = prevDiffs;
  if (prev.primed && prev._posSig !== undefined && prev._posSig !== curSig) {
    positionDiffs = [
      {
        at: now,
        before: prev._posSnapText || '空仓',
        after: snapText(finalOpen),
        posCountBefore: prev._posCount ?? 0,
        posCountAfter: finalOpen.length,
      },
      ...prevDiffs,
    ].slice(0, 12);
  }

  // 上一轮刚结束的完整实盘战绩（空仓时展示，附带最新标记价对照）
  const lastHist = posHistory[0] || null;
  const lastCompletedRound = lastHist ? (() => {
    const pm = priceMap.get(String(lastHist.symbol || '').toUpperCase());
    return {
      ...lastHist,
      curMarkPx: pm?.markPx ? +pm.markPx.toFixed(pm.markPx >= 10 ? 2 : 4) : null,
      curLastPx: pm?.lastPx ? +pm.lastPx.toFixed(pm.lastPx >= 10 ? 2 : 4) : null,
    };
  })() : null;

  traderCache.set(id, {
    detail,
    perf30d,
    tpSlStats,
    livePositions: enrichedLive,
    estimatedPositions: enrichedEst,
    positionSummary,
    lastCompletedRound,
    positionDiffs,
    _posSig: curSig,
    _posSnapText: snapText(finalOpen),
    _posCount: finalOpen.length,
    orders,
    posHistory,
    _rawOrders: rawOrders,
    _rawPosHist: rawPosHist,
    updatedAt: now,
    lastErr: null,
    primed: true,
  });
}

export async function pollAllCopyTraders() {
  if (pollStatus.running) return;
  pollStatus.running = true;
  try {
    for (const cfg of watchList) {
      if (!cfg.enabled) continue;
      try {
        await pollOneTrader(cfg);
      } catch (e) {
        const cur = traderCache.get(String(cfg.id)) || {};
        traderCache.set(String(cfg.id), { ...cur, lastErr: String(e?.message || e) });
        pollStatus.lastErr = String(e?.message || e);
      }
    }
    pollStatus.lastPollAt = Date.now();
    pollStatus.pollCount += 1;
  } finally {
    pollStatus.running = false;
  }
}

export async function searchBinanceTraders(keyword = '') {
  const q = String(keyword || '').trim();
  // 如果直接输入了纯数字 portfolioId，直接查详情
  if (/^\d{15,22}$/.test(q)) {
    const det = await bnFetch(`/friendly/future/copy-trade/lead-portfolio/detail?portfolioId=${encodeURIComponent(q)}`);
    const d = det?.data;
    if (!d?.leadPortfolioId) return [];
    return [{
      leadPortfolioId: d.leadPortfolioId,
      nickname: d.nickname,
      currentCopyCount: d.currentCopyCount,
      maxCopyCount: d.maxCopyCount,
      aum: Number(d.aumAmount || 0),
      copierPnl: Number(d.copierPnl || 0),
      positionShow: !!d.positionShow,
      badgeName: d.badgeName || '',
    }];
  }
  const res = await bnFetch('/friendly/future/copy-trade/home-page/query-list', {
    method: 'POST',
    body: {
      pageNumber: 1,
      pageSize: 12,
      timeRange: '30D',
      dataType: q ? 'ROI' : 'PNL',
      favoriteOnly: false,
      hideFull: false,
      nickname: q,
      order: 'DESC',
      userAsset: 0,
      portfolioType: 'ALL',
      useCopyTrading: false,
    },
  });
  return (res?.data?.list || []).map((x) => ({
    leadPortfolioId: x.leadPortfolioId,
    nickname: x.nickname,
    currentCopyCount: x.currentCopyCount,
    maxCopyCount: x.maxCopyCount,
    roi: Number(x.roi || 0),
    pnl: Number(x.pnl || 0),
    aum: Number(x.aum || 0),
    mdd: Number(x.mdd || 0),
    winRate: Number(x.winRate || 0),
    copierPnl: Number(x.copierPnl || 0),
    badgeName: x.badgeName || '',
  }));
}

export async function upsertWatchTrader(patch = {}) {
  const id = String(patch.id || patch.leadPortfolioId || '').trim();
  if (!/^\d{10,25}$/.test(id)) throw new Error('无效的币安带单 leadPortfolioId');
  const idx = watchList.findIndex((x) => String(x.id) === id);
  if (idx >= 0) {
    const cur = watchList[idx];
    if ('enabled' in patch) cur.enabled = !!patch.enabled;
    if ('pushReduceClose' in patch) cur.pushReduceClose = !!patch.pushReduceClose;
    if ('pushOpenAdd' in patch) cur.pushOpenAdd = !!patch.pushOpenAdd;
    if (patch.nickname) cur.nickname = String(patch.nickname);
  } else {
    watchList.push({
      id,
      nickname: String(patch.nickname || id),
      enabled: patch.enabled !== false,
      pushReduceClose: patch.pushReduceClose !== false,
      pushOpenAdd: patch.pushOpenAdd !== false,
      addedAt: Date.now(),
    });
  }
  saveWatchList();
  // 立即拉一次该带单员最新数据
  const cfg = watchList.find((x) => String(x.id) === id);
  if (cfg?.enabled) {
    await pollOneTrader(cfg).catch(() => {});
  }
  return getCopyTradeSnapshot();
}

export function removeWatchTrader(id) {
  const s = String(id || '').trim();
  watchList = watchList.filter((x) => String(x.id) !== s);
  traderCache.delete(s);
  saveWatchList();
  return getCopyTradeSnapshot();
}

export function getCopyTradeSnapshot() {
  const traders = watchList.map((cfg) => {
    const st = traderCache.get(String(cfg.id)) || {};
    const d = st.detail || {};
    return {
      ...cfg,
      url: `https://www.binance.com/zh-CN/copy-trading/lead-details/${cfg.id}`,
      nickname: d.nickname || cfg.nickname,
      description: d.description || '',
      badgeName: d.badgeName || '',
      positionShow: !!d.positionShow,
      marginBalance: Number(d.marginBalance || 0),
      aumAmount: Number(d.aumAmount || 0),
      copyAum: Number(d.copyAum || 0),
      copierPnl: Number(d.copierPnl || 0),
      currentCopyCount: Number(d.currentCopyCount || 0),
      maxCopyCount: Number(d.maxCopyCount || 0),
      favoriteCount: Number(d.favoriteCount || 0),
      lastTradeTime: Number(d.lastTradeTime || 0),
      sharpRatio: Number(d.sharpRatio || 0),
      perf30d: st.perf30d || null,
      tpSlStats: st.tpSlStats || null,
      livePositions: st.livePositions || [],
      estimatedPositions: st.estimatedPositions || [],
      positionSummary: st.positionSummary || null,
      lastCompletedRound: st.lastCompletedRound || null,
      positionDiffs: st.positionDiffs || [],
      orders: (st.orders || []).slice(0, 30),
      posHistory: (st.posHistory || []).slice(0, 15),
      updatedAt: st.updatedAt || 0,
      lastErr: st.lastErr || null,
    };
  });
  return {
    updatedAt: Date.now(),
    profile: getCopyProfile(),
    riskModes: Object.values(RISK_MODES),
    poll: {
      intervalSec: 10,
      lastPollAt: pollStatus.lastPollAt,
      pollCount: pollStatus.pollCount,
      lastErr: pollStatus.lastErr,
    },
    traders,
    alerts: persistState.alerts.slice(0, 50),
  };
}

let started = false;
export function startCopyTradeMonitor() {
  if (started) return;
  started = true;
  pollAllCopyTraders().catch(() => {});
  setInterval(() => {
    pollAllCopyTraders().catch(() => {});
  }, 10_000);
  console.log(`[copytrade] 币安跟单实时监控已启动（每10秒轮询，当前监控 ${watchList.map((x) => x.nickname).join('、')}）`);
}
