// 大单监控（分钟量能推断口径）
//
// 免费数据没有逐笔成交/十档盘口，用「分钟量能异动」推断大单活动：
//   本分钟成交量 >= 近 N 分钟均量 × 3        → 大量
//   大量 + 分钟涨幅 >= +0.8%                 → 主动买入大单（扫货）
//   大量 + 分钟跌幅 <= -0.8%                 → 主动卖出大单（出货）
//   连续大量 >= 2 分钟                        → 持续大单（升级告警）
// 数据源：腾讯分时（getMinute，分钟点含量/均价），30 秒一轮；
// 监控列表 = 自选股 + 作战卡 picks + 涨停池前 N（无需手动维护，上限 30 只）。
// 事件流经 takeEvents() 交给 alerts.js 发告警（10 分钟去重）。

import { getMinute, getQuotes } from './em.js';
import { getUser } from './userstore.js';
import { buildSealupCandidates } from './sealup.js';

const SPIKE = 3;        // 放量倍数阈值
const SUSTAIN = 2.5;    // 连续大量判定倍数
const LOOKBACK = 6;     // 均量回溯分钟数
const MAX_STOCKS = 30;  // 单轮监控上限（保护数据源）
const ROUND_MS = 30_000;

const stocks = new Map(); // code -> 监控态
const prevQuotes = new Map(); // code -> { pct, amount, sealFund, ts }（批量快照差分用）
const events = [];        // 大单事件流
let inFlight = false;
let lastRoundAt = 0;
let lastRoundMs = 0;

/**
 * 纯函数：分析分时点列 → 大单判定（无 IO，便于测试）
 * @param {Array<{t:string,price:number,vol:number,avg:number}>} points 分钟点（按时间升序）
 * @returns {{price:number,vwap:number|null,minVol:number,avgVol:number,ratio:number,chg:number,verdict:string}|null}
 */
export function analyzeMinute(points) {
  if (!Array.isArray(points) || points.length < LOOKBACK + 1) return null;
  const last = points[points.length - 1];
  const prev = points[points.length - 2];
  if (!last?.price || !prev?.price) return null;
  const win = points.slice(-(LOOKBACK + 1), -1).filter((p) => p.vol > 0);
  if (!win.length) return null;
  const avgVol = win.reduce((s, p) => s + p.vol, 0) / win.length;
  if (avgVol <= 0) return null;
  const ratio = last.vol / avgVol;
  const chg = +(((last.price - prev.price) / prev.price) * 100).toFixed(2);
  let verdict = 'quiet';
  if (ratio >= SPIKE) {
    if (chg >= 0.8) verdict = 'bigbuy';
    else if (chg <= -0.8) verdict = 'bigsell';
    else verdict = 'vol';
  }
  return { price: last.price, vwap: last.avg || null, minVol: last.vol, avgVol: +avgVol.toFixed(1), ratio: +ratio.toFixed(1), chg, verdict };
}

/** 监控列表：自选 + picks + 涨停池前 N + 封板候选 Top3（自动盯盘，无需手动维护） */
function monitorCodes(state) {
  const map = new Map();
  const user = getUser();
  for (const w of user?.watchlist || []) if (w?.code) map.set(String(w.code), w.name || String(w.code));
  for (const p of user?.picks || []) if (p?.code) map.set(String(p.code), p.name || String(p.code));
  for (const z of (state?.pools?.zt || []).slice(0, 12)) if (z?.code) map.set(String(z.code), z.name || String(z.code));
  // 封板候选 Top3 自动进监控：让「即将封板」的票有大单/分时均价数据可追
  try {
    for (const c of buildSealupCandidates(state, { topN: 3 }).list) {
      if (!map.has(String(c.code))) map.set(String(c.code), c.name);
    }
  } catch { /* 封板候选异常不影响主监控 */ }
  return [...map.entries()].slice(0, MAX_STOCKS);
}

function pushEvent(e) {
  events.push({ ...e, ts: Date.now(), id: `${e.kind}_${e.code}_${Date.now()}` });
  if (events.length > 100) events.splice(0, events.length - 100);
}

/** 跑一轮监控（30 秒一轮，盘中调用：1) getQuotes 单次批量极速快照差分捕捉点火急拉与封单骤减；2) 6并发拉分时量能） */
export async function runBigOrderScan(state) {
  if (inFlight) return;
  inFlight = true;
  const t0 = Date.now();
  try {
    const targets = monitorCodes(state);
    const codes = targets.map(([c]) => c);

    // 1) 单次批量行情快照差分（耗时仅 ~150ms）：捕捉「主力点火急拉」与「涨停封单骤减」
    try {
      const qs = await getQuotes(codes);
      const ztMap = new Map((state?.pools?.zt || []).map((z) => [String(z.code), z]));
      for (const q of qs || []) {
        if (!q?.code || !(q.price > 0)) continue;
        const c = String(q.code);
        const ztRow = ztMap.get(c);
        const curSeal = ztRow?.sealFund || 0;
        const prev = prevQuotes.get(c);
        if (prev && Date.now() - prev.ts < 120_000) {
          const dPct = Number.isFinite(q.pct) && Number.isFinite(prev.pct) ? +(q.pct - prev.pct).toFixed(2) : 0;
          const dAmt = Number.isFinite(q.amount) && Number.isFinite(prev.amount) ? q.amount - prev.amount : 0;
          // 点火急拉：单轮跳升 >= 1.5% 且区间成交额 >= 1200 万
          if (dPct >= 1.5 && dAmt >= 1.2e7) {
            pushEvent({ code: c, name: q.name || c, kind: 'bigbuy2', ratio: +(dAmt / 5e6).toFixed(1), chg: dPct, price: q.price, streak: 2, tag: '🔥主力点火急拉' });
          }
          // 封单骤减预警：前次封单 >= 3000 万，本次骤降超过 50% 或跌破 1500 万
          if (prev.sealFund >= 3e7 && curSeal > 0 && (curSeal <= prev.sealFund * 0.5 || curSeal < 1.5e7)) {
            pushEvent({ code: c, name: q.name || c, kind: 'bigsell2', ratio: +((prev.sealFund - curSeal) / 1e7).toFixed(1), chg: dPct, price: q.price, streak: 2, tag: `🚨封单骤减(${(prev.sealFund / 1e8).toFixed(2)}亿→${(curSeal / 1e8).toFixed(2)}亿)` });
          }
        }
        prevQuotes.set(c, { pct: q.pct, amount: q.amount, sealFund: curSeal, ts: Date.now() });
      }
    } catch { /* 批量快照失败不阻塞分时扫描 */ }

    // 2) 6 并发批次拉取分时（将原 30 次串行耗时从 9 秒降至 ~1.2 秒）
    const CONC = 6;
    for (let i = 0; i < targets.length; i += CONC) {
      const batch = targets.slice(i, i + CONC);
      await Promise.all(batch.map(async ([code, name]) => {
        try {
          const m = await getMinute(code);
          const a = analyzeMinute(m.points);
          if (!a) return;
          const prev = stocks.get(code) || { streak: 0 };
          const dayPct = m.prevClose ? +(((a.price - m.prevClose) / m.prevClose) * 100).toFixed(2) : null;
          const streak = a.ratio >= SUSTAIN ? (prev.streak || 0) + 1 : 0;
          const verdict = streak >= 2 && a.verdict !== 'quiet'
            ? (a.verdict === 'bigsell' ? 'bigsell2' : 'bigbuy2')
            : a.verdict;
          stocks.set(code, {
            code, name: m.name || name, ...a, dayPct, streak, verdict,
            vwapRel: a.vwap ? (a.price >= a.vwap ? 'above' : 'below') : null,
            updatedAt: Date.now(),
          });
          if (prev.verdict !== verdict && (verdict === 'bigbuy' || verdict === 'bigsell' || verdict === 'bigbuy2' || verdict === 'bigsell2')) {
            pushEvent({ code, name: m.name || name, kind: verdict, ratio: a.ratio, chg: a.chg, price: a.price, streak });
          }
        } catch { /* 单票失败跳过 */ }
      }));
    }
    lastRoundAt = Date.now();
    lastRoundMs = lastRoundAt - t0;
  } finally {
    inFlight = false;
  }
}

/** alerts.js 消费：取走自上次以来有新事件（按 ts 游标） */
let evCursor = 0;
export function takeEvents() {
  const fresh = events.filter((e) => e.ts > evCursor);
  if (events.length) evCursor = Math.max(...events.map((e) => e.ts));
  return fresh;
}

export function getBigOrderStatus() {
  const list = [...stocks.values()]
    .sort((a, b) => Math.abs(b.ratio) - Math.abs(a.ratio));
  return {
    running: true,
    roundMs: ROUND_MS,
    lastRoundAt,
    lastRoundMs,
    rules: { spike: SPIKE, sustain: SUSTAIN, lookback: LOOKBACK, maxStocks: MAX_STOCKS },
    stocks: list,
    events: events.slice(-30).reverse(),
    note: '免费数据无逐笔/十档，大单为分钟量能推断：本分钟量≥近6分钟均量×3 且分钟涨幅≥0.8%=主动买入大单；连续2分钟大量=持续大单。',
  };
}
