// 交易日志（2026-11-14，参考 vibe-astock 交易日志板块取其精华）：
// 每笔 A 股交易手动录入（本机存储、不发给任何 AI），自动标注两件事——
//   ① 入场那天的「情绪环境」：全市场涨停家数/炸板率/最高连板 → 强/中/弱
//   ② 「板位」：该股当日处在首板/N连板/炸板/未涨停哪一档
// **口径来源 = 本机 historyState 日线库（4546 只全市场）自算**，不用东财涨停池历史回看——
// 实测 push2ex 回看旧日期数据不完整（20261112 仅回 37 只、缺 6 连板的闽发铝业），不可作依据。
// FIFO 配对买卖算每段盈亏，按 情绪 / 板位 / 打法 / 是否按计划 分组看胜率——回答「我在什么环境、什么板位上赚钱/亏钱」。
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { historyState, loadHistory } from './history.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FILE = path.join(__dirname, '..', 'data', 'tradelog.json');
const PLAYS = ['打板', '低吸', '半路', '接力', '趋势', '其他'];

const num = (v) => (Number.isFinite(+v) ? +v : null);
const load = () => {
  try { return JSON.parse(fs.readFileSync(FILE, 'utf8')) || []; } catch { return []; }
};
const save = (list) => {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(list, null, 1));
};

// 涨停幅度：创业/科创 20%、北交 30%、其余主板 10%。ST 5% 需要 名称（K 线库无名称）无法判定，
// ST 股会被按 10% 漏判涨停——记录里 ST 占比极低，接受并在 note 说明。
const limitOf = (code) => (/^(30|68)/.test(code) ? 0.20 : /^[48]/.test(code) ? 0.30 : 0.10);
const iso = (d) => d.slice(0, 4) + '-' + d.slice(4, 6) + '-' + d.slice(6, 8);

let histReady = false;
function ensureHist() {
  if (!histReady) { loadHistory(); histReady = true; }
}

// 交易日间隔校验：K 线库可能缺日（断点续传拼缝/停牌），prev bar 距当日超过 12 个自然日视为断档——
// 跨断档的 close/prevClose 比例不可用于涨停判定（会误判涨停或算错连板，实测 002623 缺 11-03~11-09 五日）。
const gapOk = (bars, idx, date) => {
  const prev = bars[idx - 1]?.[0];
  if (!prev) return false;
  return (Date.parse(iso(date)) - Date.parse(prev)) / 86400_000 <= 12;
};

/** 板位自算：date 当日 close 达到涨停价 → 连板数往前数；high 触及但收盘未封 → 炸板；否则未涨停；无K线 → null */
function boardOf(code, date) {
  ensureHist();
  const bars = historyState.bars[code];
  if (!bars?.length) return { board: null, note: '历史K线无该代码（新股/ETF等）' };
  const d = iso(date);
  const idx = bars.findIndex((b) => b[0] === d);
  if (idx < 1) return { board: null, note: 'K线未覆盖该日期' };
  if (!gapOk(bars, idx, date)) return { board: null, note: 'K线在此日期附近缺日（断档），板位无法可靠判定' };
  const limit = 1 + limitOf(code);
  const isLimit = (i) => bars[i][2] >= bars[i - 1][2] * limit - 0.006 && gapOk(bars, i, bars[i][0].replace(/-/g, ''));
  const touched = (i) => bars[i][3] >= bars[i - 1][2] * limit - 0.006;
  if (isLimit(idx)) {
    let n = 1;
    for (let i = idx - 1; i > 0 && isLimit(i); i--) n++;
    return { board: n >= 2 ? n + '板' : '首板' };
  }
  if (touched(idx)) return { board: '炸板' };
  return { board: '未涨停' };
}

/** 全市场当日情绪（按日期缓存）：涨停家数/炸板家数/炸板率/最高连板 → 强/中/弱 */
const moodCache = new Map();
function moodOf(date) {
  ensureHist();
  const d = iso(date);
  if (moodCache.has(d)) return moodCache.get(d);
  let zt = 0, zb = 0, maxB = 0, covered = 0;
  const eps = 0.006; // 涨停价=round(prevClose×幅度,2)，乘积与真实涨停价差可达半分钱，1e-6 会漏判全部涨停
  for (const [code, bars] of Object.entries(historyState.bars)) {
    if (!bars?.length) continue;
    const limit = 1 + limitOf(code);
    const idx = bars.findIndex((b) => b[0] === d);
    if (idx < 1) continue;
    if (!gapOk(bars, idx, date)) continue; // 断档股当日不计（防跨缺口的假涨停）
    covered++;
    const prevC = bars[idx - 1][2], close = bars[idx][2], high = bars[idx][3];
    if (close >= prevC * limit - eps) {
      zt++;
      let n = 1;
      for (let i = idx - 1; i > 0 && bars[i][2] >= bars[i - 1][2] * limit - eps && gapOk(bars, i, bars[i][0].replace(/-/g, '')); i--) n++;
      if (n > maxB) maxB = n;
    } else if (high >= prevC * limit - eps) zb++;
  }
  const zbRate = zt + zb > 0 ? zb / (zt + zb) : null;
  const mood = zt >= 60 && (zbRate == null || zbRate <= 0.32) ? '强'
    : (zt < 30 || (zbRate != null && zbRate >= 0.45)) ? '弱' : '中';
  const out = {
    mood,
    detail: `涨停 ${zt} 家 · 炸板 ${zb} 家（炸板率 ${zbRate != null ? Math.round(zbRate * 100) + '%' : '—'}）· 最高 ${maxB} 板`,
    zt, zb, maxB, covered,
    note: covered < 3000 ? `当日K线覆盖不全（${covered}/4546），情绪读数偏低仅供参考` : null,
  };
  moodCache.set(d, out);
  return out;
}

/** 单笔标注（纯本地计算）：buildTradelog 每次全量重算——算法升级后旧档自动跟随，不固化旧结论 */
async function enrichOne(entry) {
  const out = { ...entry, mood: null, moodDetail: null, board: null, enrichNote: null };
  if (!/^\d{8}$/.test(entry.date || '')) { out.enrichNote = '日期格式无效'; return out; }
  const b = boardOf(entry.code, entry.date);
  out.board = b.board;
  const m = moodOf(entry.date);
  out.mood = m.mood;
  out.moodDetail = m.detail;
  out.enrichNote = b.note || m.note || null;
  return out;
}

/** 校验 + 规范化一笔录入 */
function normalize(body) {
  const date = String(body.date || '').replace(/-/g, '');
  const code = String(body.code || '').replace(/\D/g, '');
  const side = body.side === 'sell' ? 'sell' : 'buy';
  const price = num(body.price), qty = num(body.qty);
  if (!/^\d{8}$/.test(date)) return { error: '日期需为 yyyyMMdd 或 yyyy-mm-dd' };
  if (!/^\d{6}$/.test(code)) return { error: '代码需为 6 位数字' };
  if (!(price > 0)) return { error: '价格需 > 0' };
  if (!(qty > 0)) return { error: '数量需 > 0' };
  return {
    date, code, side, price: +price, qty: Math.round(+qty),
    name: String(body.name || '').slice(0, 20) || null,
    play: PLAYS.includes(body.play) ? body.play : '其他',
    planned: !!body.planned,
    note: String(body.note || '').slice(0, 200) || null,
  };
}

export async function addTrade(body) {
  const e = normalize(body);
  if (e.error) return e;
  const list = load();
  const entry = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), createdAt: Date.now(), ...e };
  const enriched = await enrichOne(entry);
  list.push(enriched);
  save(list);
  return { ok: true, entry: enriched };
}

export async function updateTrade(id, body) {
  const list = load();
  const i = list.findIndex((t) => t.id === id);
  if (i < 0) return { error: '未找到该笔记录' };
  const merged = normalize({ ...list[i], ...body, id });
  if (merged.error) return merged;
  const enriched = await enrichOne({ ...merged, id });
  list[i] = enriched;
  save(list);
  return { ok: true, entry: enriched };
}

export function deleteTrade(id) {
  const list = load();
  const next = list.filter((t) => t.id !== id);
  if (next.length === list.length) return { error: '未找到该笔记录' };
  save(next);
  return { ok: true };
}

/** FIFO 配对：同代码按日期排序，卖出从最早的未平买入扣减 → 每段 {buyDate,sellDate,buyPrice,sellPrice,qty,pnlPct,pnlAmt} */
function pairSegments(trades) {
  const segs = [], unpaired = [];
  const byCode = new Map();
  for (const t of trades) {
    if (!byCode.has(t.code)) byCode.set(t.code, []);
    byCode.get(t.code).push(t);
  }
  for (const [code, list] of byCode) {
    const sorted = [...list].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
    const queue = [];
    for (const e of sorted) {
      if (e.side === 'buy') { queue.push({ ...e, qtyLeft: e.qty }); continue; }
      let sellLeft = e.qty;
      while (sellLeft > 0 && queue.length) {
        const b = queue[0];
        const take = Math.min(b.qtyLeft, sellLeft);
        segs.push({
          code, name: e.name || b.name,
          buyDate: b.date, sellDate: e.date,
          buyPrice: b.price, sellPrice: e.price,
          qty: take, holdDays: b.date === e.date ? 0 : Math.round((Date.parse(e.date.slice(0,4)+'-'+e.date.slice(4,6)+'-'+e.date.slice(6,8)) - Date.parse(b.date.slice(0,4)+'-'+b.date.slice(4,6)+'-'+b.date.slice(6,8))) / 86400_000),
          pnlPct: +((e.price / b.price - 1) * 100).toFixed(2),
          pnlAmt: +((e.price - b.price) * take).toFixed(0),
          buyMood: b.mood, buyBoard: b.board, buyMoodDetail: b.moodDetail,
          play: b.play, planned: b.planned,
          note: b.note || e.note || null,
        });
        b.qtyLeft -= take; sellLeft -= take;
        if (b.qtyLeft <= 0) queue.shift();
      }
      if (sellLeft > 0) unpaired.push({ date: e.date, code, name: e.name, qty: sellLeft, price: e.price, note: '无对应买入（外部持仓清仓/录入缺买入单）' });
    }
  }
  segs.sort((a, b) => a.sellDate.localeCompare(b.sellDate));
  return { segs, unpaired };
}

/** 未平仓持仓（FIFO 买入余量按加权成本聚合）——持仓监控（2026-11-15 P0-4）用 */
export function computeOpenPositions(trades) {
  const byCode = new Map();
  for (const t of trades) { if (!byCode.has(t.code)) byCode.set(t.code, []); byCode.get(t.code).push(t); }
  const out = [];
  for (const [code, list] of byCode) {
    const sorted = [...list].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
    const queue = [];
    for (const e of sorted) {
      if (e.side === 'buy') { queue.push({ ...e, qtyLeft: e.qty }); continue; }
      let sellLeft = e.qty;
      while (sellLeft > 0 && queue.length) {
        const b = queue[0];
        const take = Math.min(b.qtyLeft, sellLeft);
        b.qtyLeft -= take; sellLeft -= take;
        if (b.qtyLeft <= 0) queue.shift();
      }
    }
    for (const b of queue) {
      if (b.qtyLeft <= 0) continue;
      const prev = out.find((x) => x.code === code);
      if (prev) {
        const totQty = prev.qty + b.qtyLeft;
        prev.avgCost = +((prev.avgCost * prev.qty + b.price * b.qtyLeft) / totQty).toFixed(3);
        prev.qty = totQty;
        if (b.date < prev.firstBuyDate) prev.firstBuyDate = b.date;
      } else {
        out.push({ code, name: b.name || code, qty: b.qtyLeft, avgCost: b.price, firstBuyDate: b.date });
      }
    }
  }
  return out.sort((a, b) => a.firstBuyDate.localeCompare(b.firstBuyDate));
}

/** 未平仓持仓（含情绪/板位富集，供监控与前端） */
export async function getOpenPositions() {
  const trades = [];
  for (const t of load()) trades.push(await enrichOne(t));
  return computeOpenPositions(trades);
}

/** 分组胜率 */
function groupStats(segs, keyFn) {
  const g = new Map();
  for (const s of segs) {
    const k = keyFn(s) ?? '—';
    if (!g.has(k)) g.set(k, { key: k, n: 0, win: 0, pnlPctSum: 0, notional: 0, pnlAmt: 0 });
    const x = g.get(k);
    x.n++;
    if (s.pnlPct > 0) x.win++;
    x.pnlPctSum += s.pnlPct * s.qty * s.buyPrice;
    x.notional += s.qty * s.buyPrice;
    x.pnlAmt += s.pnlAmt;
  }
  return [...g.values()].map((x) => ({
    key: x.key, n: x.n,
    winRate: x.n ? Math.round((x.win / x.n) * 100) : null,
    avgPnl: x.notional ? +(x.pnlPctSum / x.notional).toFixed(2) : null,
    pnlAmt: Math.round(x.pnlAmt),
  })).sort((a, b) => b.n - a.n);
}

/** 主聚合（异步签名保持兼容；标注为纯本地计算，每次全量重算，算法升级后旧档自动跟随） */
export async function buildTradelog() {
  const trades = [];
  for (const t of load()) trades.push(await enrichOne(t));

  const { segs, unpaired } = pairSegments(trades);
  const notional = segs.reduce((s, x) => s + x.qty * x.buyPrice, 0);
  const winCount = segs.filter((x) => x.pnlPct > 0).length;
  const avgPnl = notional ? +(segs.reduce((s, x) => s + x.pnlPct * x.qty * x.buyPrice, 0) / notional).toFixed(2) : null;
  // 交易绩效增强（2026-11-15 P1：Van Tharp 式自我反馈）
  const winAmt = segs.filter((x) => x.pnlAmt > 0).reduce((s, x) => s + x.pnlAmt, 0);
  const lossAmt = Math.abs(segs.filter((x) => x.pnlAmt < 0).reduce((s, x) => s + x.pnlAmt, 0));
  const profitFactor = lossAmt > 0 ? +(winAmt / lossAmt).toFixed(2) : (winAmt > 0 ? 99 : null);
  const winSegs = segs.filter((x) => x.pnlPct > 0), lossSegs = segs.filter((x) => x.pnlPct < 0);
  const avgWin = winSegs.length ? +(winSegs.reduce((s, x) => s + x.pnlPct, 0) / winSegs.length).toFixed(2) : null;
  const avgLoss = lossSegs.length ? +(lossSegs.reduce((s, x) => s + x.pnlPct, 0) / lossSegs.length).toFixed(2) : null;
  const expectancy = (avgWin != null && avgLoss != null && segs.length) ? +( (winCount / segs.length) * avgWin + (1 - winCount / segs.length) * avgLoss ).toFixed(2) : null;
  const avgR = segs.length ? +(segs.reduce((s, x) => s + x.pnlPct / 3, 0) / segs.length).toFixed(2) : null; // 近似 R（3% 风险单位口径，未录入止损的近似）
  // 权益曲线（已平仓段按卖出日累计盈亏金额；口径=已实现盈亏，未平仓不计）
  let cum = 0;
  const equity = segs.map((s) => { cum += s.pnlAmt; return { date: s.sellDate, cum, pnlAmt: s.pnlAmt, pnlPct: s.pnlPct }; });
  const plannedSegs = segs.filter((x) => x.planned), unplannedSegs = segs.filter((x) => !x.planned);
  const avg = (arr) => arr.length ? +(arr.reduce((s, x) => s + x.pnlPct * x.qty * x.buyPrice, 0) / arr.reduce((s, x) => s + x.qty * x.buyPrice, 0)).toFixed(2) : null;

  return {
    updatedAt: Date.now(),
    trades,                      // 原始流水（含情绪/板位标注）
    segments: segs,              // FIFO 配对段
    unpaired,
    totals: {
      trades: trades.length,
      buys: trades.filter((t) => t.side === 'buy').length,
      sells: trades.filter((t) => t.side === 'sell').length,
      segments: segs.length,
      winRate: segs.length ? Math.round((winCount / segs.length) * 100) : null,
      avgPnl,
      pnlAmt: Math.round(segs.reduce((s, x) => s + x.pnlAmt, 0)),
      maxWin: segs.length ? Math.max(...segs.map((x) => x.pnlPct)) : null,
      maxLoss: segs.length ? Math.min(...segs.map((x) => x.pnlPct)) : null,
      unplannedRate: segs.length ? Math.round((unplannedSegs.length / segs.length) * 100) : null,
      profitFactor, expectancy, avgWin, avgLoss, avgR,
    },
    discipline: {
      planned: { n: plannedSegs.length, avgPnl: avg(plannedSegs) },
      unplanned: { n: unplannedSegs.length, avgPnl: avg(unplannedSegs) },
      note: '在险资金/止损统计需录入时带止损价，v1 未做；先看「计划外交易的平均盈亏 vs 按计划」的差距。',
    },
    groups: {
      byBoard: groupStats(segs, (s) => s.buyBoard),
      byMood: groupStats(segs, (s) => s.buyMood),
      byPlay: groupStats(segs, (s) => s.play),
      byPlanned: groupStats(segs, (s) => (s.planned ? '按计划' : '计划外')),
    },
    equity,
    plays: PLAYS,
    note: '情绪/板位由本机历史日线库自算（涨停家数/炸板率/连续板，主板10%·创业科创20%·北交30%，ST股5%档无法识别会漏判）；盈亏=FIFO 配对的已实现口径，未平仓不计；记录只存本机。',
  };
}
