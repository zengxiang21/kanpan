// 盘中打板（移植 ticai-daban「两层打板」策略）
//   结构闸(盘前,T-1日线,4项≥3): 行业排名非前3 / 近20日炸板≤1 / 昨日量比∈(0.55,2.2] / 连跌≥3
//   盘中信号(09:31-10:30,分钟轨迹): L组=首触+1%且前11根颠簸(pathvol>0.93); G组=高开稳封相/剧震
//   V5融合分=0.5盘中+0.25生态+0.25筹码; 风控:回落5%止损/14:55未封清仓/封板续持/最多3仓
// 来源: ticai-daban core/structure.py + core/early_signal.py + 策略v5_daban
import { historyState } from './history.js';
import { getMinute } from './em.js';
import { industryOf } from './industries.js';
import { buildDecision } from './decision.js';
import { getDabanByDate, listDabanDates, updateDabanResults } from './dabanstore.js';

const BUY_START = 9 * 60 + 31;   // 09:31 起可买
const SCAN_END = 10 * 60 + 30;   // 10:30 后不再新买
const PATHVOL_HI = 0.93;         // L组颠簸阈值(1min口径)
const GAP_BIG = 5.2;             // G组稳封相涨幅线
const ODIP_TIGHT = 0.05;         // 稳封相开盘回撤上限
const AMP3_HOT = 4.3;            // 剧震开盘4根振幅下限

function cm20(code) { const c = String(code); return c.startsWith('30') || c.startsWith('68'); }
function limitRate(code) { return cm20(code) ? 0.2 : 0.1; }
function bjMinNow() {
  const d = new Date(Date.now() + 8 * 3600 * 1000); // 近似北京时(UTC+8)
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

// ---------- 结构闸因子(T-1 日线) ----------
function structFactors(code) {
  const bars = historyState.bars[code];
  if (!bars || bars.length < 23) return null;
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
  let rows = bars.map((b) => [String(b[0]).replace(/-/g, ''), +b[3], +b[4], +b[2], +b[5]]); // date,high,low,close,vol
  if (rows.length && rows[rows.length - 1][0] === today) rows = rows.slice(0, -1);
  if (rows.length < 22) return null;
  const rate = limitRate(code);
  let zb = 0; // 近20日炸板(触板未封)
  for (let i = Math.max(1, rows.length - 20); i < rows.length; i++) {
    const pre = rows[i - 1][3];
    if (!pre || pre <= 0) continue;
    const lp = pre * (1 + rate);
    if (rows[i][1] >= lp * 0.999 && rows[i][3] < lp * 0.999) zb++;
  }
  const vols = rows.slice(-6, -1).map((r) => r[4]).filter((v) => v > 0);
  const vma5 = vols.length >= 3 ? vols.reduce((a, b) => a + b, 0) / vols.length : null;
  const volr5 = vma5 && rows[rows.length - 1][4] ? rows[rows.length - 1][4] / vma5 : null;
  let neg = 0; // 截至昨日连跌天数
  for (let i = rows.length - 1; i > 0; i--) { if (rows[i][3] < rows[i - 1][3]) neg++; else break; }
  const yPct = rows[rows.length - 2] && rows[rows.length - 2][3] > 0 ? (rows[rows.length - 1][3] / rows[rows.length - 2][3] - 1) * 100 : 0;
  return { zb, volr5, neg, yPct };
}

// ---------- 结构闸(market-wide) ----------
export function buildStructPool() {
  const codes = Object.keys(historyState.bars || {});
  const base = [];
  for (const code of codes) {
    if (!/^\d{6}$/.test(code)) continue;
    const c0 = code.slice(0, 3);
    if (code.startsWith('8') || code.startsWith('4') || c0 === '830' || c0 === '431' || c0 === '430') continue; // 剔北交所
    const f = structFactors(code);
    if (!f) continue;
    base.push({ code, ind: industryOf(code) || null, ...f });
  }
  const byInd = {};
  for (const s of base) { if (s.ind) (byInd[s.ind] ||= []).push(s); }
  for (const s of base) {
    s.indRank = null;
    const grp = s.ind ? byInd[s.ind] : null;
    if (grp && grp.length >= 5) {
      const ranked = [...grp].sort((a, b) => b.yPct - a.yPct);
      s.indRank = ranked.findIndex((x) => x.code === s.code) + 1;
    }
  }
  const pool = [];
  for (const s of base) {
    const items = [];
    if (s.indRank != null) items.push(s.indRank > 3.5 ? 1 : 0);
    items.push(s.zb <= 1.5 ? 1 : 0);
    items.push(s.volr5 != null && s.volr5 > 0.55 && s.volr5 <= 2.2 ? 1 : 0);
    items.push(s.neg >= 2.5 ? 1 : 0);
    const g = items.reduce((a, b) => a + b, 0) / items.length;
    const pass = g >= 0.6;
    const sweet = s.volr5 != null && s.volr5 > 0.55 && s.volr5 <= 2.2;
    const eco = ((s.zb <= 1.5 ? 1 : 0) + (sweet ? 1 : 0) + (s.indRank != null && s.indRank > 3.5 ? 1 : 0)) / 3;
    s.gChip = +g.toFixed(3);
    s.pass = pass;
    s.v5base = +(0.25 * eco + 0.25 * g).toFixed(4);
    if (pass) pool.push(s);
  }
  pool.sort((a, b) => b.v5base - a.v5base || b.neg - a.neg);
  return { total: base.length, pool };
}

// ---------- 盘中信号(分钟轨迹) ----------
export function intradaySignals(minute) {
  if (!minute || !minute.points || minute.points.length < 6) return null;
  const pc = minute.prevClose;
  if (!pc || pc <= 0) return null;
  const pts = minute.points;
  const pct = pts.map((p) => (p.price / pc - 1) * 100);
  const sigs = [];
  const openGap = pct[0];
  if (openGap >= 1) { // G组: 高开
    const head = pct.slice(0, 4);
    const hi = Math.max(...head), lo = Math.min(...head);
    const amp3 = hi - lo, odip = hi - head[head.length - 1];
    if (openGap > GAP_BIG && odip <= ODIP_TIGHT) sigs.push({ group: 'G', type: '稳封相', gap: +openGap.toFixed(2), why: `高开${openGap.toFixed(1)}% 开盘回撤≤${ODIP_TIGHT}` });
    else if (openGap <= GAP_BIG && amp3 > AMP3_HOT) sigs.push({ group: 'G', type: '剧震', gap: +openGap.toFixed(2), why: `高开${openGap.toFixed(1)}% 4根振幅${amp3.toFixed(1)}%` });
  }
  let firstTouch = -1; // L组: 首触+1% 且前11根颠簸>0.93(平滑拉升=诱多不追)
  for (let i = 1; i < pct.length; i++) { if (pct[i] >= 1 && pct[i - 1] < 1) { firstTouch = i; break; } }
  if (firstTouch >= 11) {
    const win = pct.slice(firstTouch - 11, firstTouch);
    const diffs = win.slice(1).map((v, i) => v - win[i]);
    const m = diffs.reduce((a, b) => a + b, 0) / diffs.length;
    const pathvol = Math.sqrt(diffs.reduce((a, d) => a + (d - m) ** 2, 0) / diffs.length);
    if (pathvol > PATHVOL_HI) sigs.push({ group: 'L', type: '颠簸高', pathvol: +pathvol.toFixed(3), touchPct: +pct[firstTouch].toFixed(2), touchT: pts[firstTouch].t, why: `首触+${pct[firstTouch].toFixed(1)}% 前11根颠簸${pathvol.toFixed(2)}>0.93` });
  }
  return sigs.length ? sigs : null;
}

// ---------- 主入口 ----------
export async function dabanScan(state, phase) {
  const mode = phase === 'open' ? 'intraday' : 'preview';
  const { total, pool } = buildStructPool();
  const sweep = state?.marketSweep;
  const sweepMap = new Map((sweep?.rows || []).map((r) => [String(r.code), r]));
  const nowMin = bjMinNow();
  const inWindow = mode === 'intraday' && nowMin >= BUY_START && nowMin <= SCAN_END;
  let signals = [];
  if (inWindow) {
    const cand = pool
      .map((s) => ({ s, r: sweepMap.get(s.code) }))
      .filter((x) => x.r && Number.isFinite(x.r.pct) && x.r.pct >= 0.6 && x.r.pct < 9.5)
      .sort((a, b) => b.r.pct - a.r.pct)
      .slice(0, 40);
    for (const { s, r } of cand) {
      try {
        const minute = await getMinute(s.code);
        const sig = intradaySignals(minute);
        if (sig) {
          const intra = sig.reduce((a, x) => Math.max(a, x.group === 'L' ? Math.min(1, x.pathvol / 1.5) : Math.min(1, x.gap / 7)), 0.3);
          const v5 = +(0.5 * intra + s.v5base).toFixed(3);
          signals.push({ code: s.code, name: r.name, price: r.price, pct: +r.pct, lianban: r.lianban || null, direction: s.ind, sigs: sig, gChip: s.gChip, v5, neg: s.neg, volr5: s.volr5 ? +s.volr5.toFixed(2) : null, zb: s.zb, indRank: s.indRank });
        }
      } catch { /* 取数失败跳过 */ }
    }
    signals.sort((a, b) => b.v5 - a.v5);
  }
  const rules = {
    buyWindow: '09:31–10:30（10:30后停新买，午后信号质量低）',
    stop: '回落5%止损（参考价=max(买入价,当日最高)）',
    clear: '14:55未封板清仓；封板续持至次日',
    pos: '最多3仓×1/3；同分钟多信号按V5融合分降序',
    fill: '回测按30%成交概率抽样（模拟涨停排队买不进）',
  };
  const picks = signals.slice(0, 3);
  // ③ 情绪/退潮提示（ticai-daban 已证伪"硬环境闸门"——关闸日胜率不降，故仅软提醒、不强制拦截）
  let emotion = null;
  try {
    const dec = buildDecision(state);
    emotion = {
      level: dec.level, cycle: dec.cycle, action: dec.action,
      warn: dec.level === 'freeze' ? `情绪【${dec.cycle}】${dec.vetoes.length ? '·' + dec.vetoes.join('、') : ''}：ticai-daban 证伪了硬环境闸门（关闸日胜率不降），此处仅提醒不拦截` : null,
    };
  } catch { /* 决策引擎异常不阻塞 */ }
  const verdict = !inWindow
    ? { act: 'preview', label: '盘前/非交易窗', note: mode === 'intraday' ? '已过10:30买入窗，今日不再开新仓（只盯持仓止损）' : `结构闸候选池已生成(${pool.length}只)；盘中信号在 09:31–10:30 自动激活` }
    : { act: picks.length ? '可半路' : '观察', label: picks.length ? `命中${picks.length}只半路信号` : '窗口内暂无命中', note: picks.length ? '按V5融合分取前3，触发即买、封不住就走' : `结构闸池${pool.length}只，暂无票触发L/G信号` };
  return {
    mode, inWindow, nowMin,
    structCount: pool.length, marketTotal: total,
    structPool: pool.slice(0, 30).map((s) => ({ code: s.code, ind: s.ind, neg: s.neg, volr5: s.volr5 ? +s.volr5.toFixed(2) : null, zb: s.zb, indRank: s.indRank, gChip: s.gChip, v5base: s.v5base })),
    signals, picks, verdict, rules, emotion,
  };
}

// ---------- ① 存档回填：对已存档信号的"触发价"算次日开/收盘溢价（复盘闭环） ----------
export function backfillDabanArchive() {
  for (const d of listDabanDates()) {
    const snap = getDabanByDate(d);
    if (!snap || !(snap.picks || []).length || !snap.picks.some((p) => p.nxOpenPct == null)) continue;
    const rmap = new Map();
    for (const p of snap.picks) {
      const bars = historyState.bars[p.code];
      if (!bars) continue;
      const nx = bars.find((b) => String(b[0]).replace(/-/g, '') > d); // 次日 bar
      if (nx) rmap.set(p.code, { nxOpen: +nx[1], nxClose: +nx[2] });
    }
    if (rmap.size) updateDabanResults(d, rmap);
  }
}

// ---------- ① 读取存档（复盘展示） ----------
export function dabanArchive(limit = 12) {
  return listDabanDates().slice(0, limit).map((d) => {
    const s = getDabanByDate(d);
    return s ? { date: d, picks: (s.picks || []).map((p) => ({ code: p.code, name: p.name, price: p.price, v5: p.v5, nxOpenPct: p.nxOpenPct ?? null, nxClosePct: p.nxClosePct ?? null })) } : null;
  }).filter(Boolean);
}

