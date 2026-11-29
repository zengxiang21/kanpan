// 信号源 ROI 总表（2026-11-15 功能补充调研 P0-2，独家整合点）
// 各模块（ETF作战/尾盘选股/转债追击/LOF套利）的次日收益存档都已有回填字段，
// 这里只做横向聚合——"今天该信谁"：每个信号源的胜率/均值/样本/近5次趋势，口径各自如实标注。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { computeBacktest } from './yijiner.js';
import { getKline } from './history.js';
import { buildSignalStats } from './signals.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const D = (...p) => path.join(__dirname, '..', 'data', ...p);

const stat = (vals, label, 口径) => {
  const v = vals.filter(Number.isFinite);
  if (!v.length) return null;
  const win = v.filter((x) => x > 0).length;
  const recent = v.slice(-5);
  return {
    label, 口径, n: v.length,
    winRate: Math.round((win / v.length) * 100),
    avg: +(v.reduce((s, x) => s + x, 0) / v.length).toFixed(2),
    recentAvg: recent.length ? +(recent.reduce((s, x) => s + x, 0) / recent.length).toFixed(2) : null,
  };
};

function scanDir(dir, fileRegex, rowExtractor) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const f of fs.readdirSync(dir).filter((f) => fileRegex.test(f)).sort()) {
    try { out.push(...rowExtractor(JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')), f)); } catch { /* 坏档跳过 */ }
  }
  return out;
}

function isWeekendYmd(ymd) {
  if (!/^\d{8}$/.test(ymd)) return true;
  const d = new Date(`${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}T12:00:00+08:00`);
  const dow = d.getDay();
  return dow === 0 || dow === 6;
}

// 竞价三剑客/明日观察单 回填（2026-11-19）：signalroi 口径统一（次日收盘 vs 信号日收盘）
async function backfillEtfopSignals() {
  const dir = D('etfops');
  if (!fs.existsSync(dir)) return;
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' }).replace(/-/g, '');
  const barCache = new Map(); // ETF 不在 historyState（A股库），走 getKline 兜底
  const files = fs.readdirSync(dir).filter((x) => /^(auction|watch)-\d{8}\.json$/.test(x)).sort();
  const pending = [];
  const neededCodes = new Set();
  for (const f of files) {
    try {
      const p2 = path.join(dir, f);
      const a = JSON.parse(fs.readFileSync(p2, 'utf8'));
      if (a.backfilled) continue;
      const day = String(a.day || '');
      if (!/^\d{8}$/.test(day) || day >= today || isWeekendYmd(day)) continue;
      pending.push({ p2, a, day });
      for (const r of (a.rows || [])) {
        if (/^\d{6}$/.test(String(r.code))) neededCodes.add(String(r.code));
      }
    } catch { /* 坏档跳过 */ }
  }
  if (!pending.length) return;
  await Promise.all([...neededCodes].map(async (code) => {
    const bars = await getKline(code, 30).catch(() => null);
    barCache.set(code, bars || []);
  }));
  for (const { p2, a, day } of pending) {
    try {
      const iso = day.slice(0, 4) + '-' + day.slice(4, 6) + '-' + day.slice(6, 8);
      let ok = 0;
      for (const r of (a.rows || [])) {
        if (!/^\d{6}$/.test(String(r.code))) continue;
        const bars = barCache.get(String(r.code)) || [];
        const idx = bars.findIndex((b) => b[0] === iso);
        if (idx < 0 || idx + 1 >= bars.length) continue;
        const c0 = bars[idx][2];
        if (!c0) continue;
        r.gapOpen = +((bars[idx + 1][1] / c0 - 1) * 100).toFixed(2);
        r.ret1 = +((bars[idx + 1][2] / c0 - 1) * 100).toFixed(2);
        ok++;
      }
      if (ok) { a.backfilled = true; fs.writeFileSync(p2, JSON.stringify(a)); }
    } catch { /* 坏档跳过 */ }
  }
}

let roiCache = { at: 0, data: null };

export async function buildSignalRoi(force = false) {
  if (!force && roiCache.data && Date.now() - roiCache.at < 60_000) return roiCache.data;
  const groups = [];
  try { await backfillEtfopSignals(); } catch { /* 回填失败不阻塞聚合 */ }


  // 9:25 不可变作战单（T日9:25买入 → T+1次日开盘/冲高兑现真实交割口径）
  try {
    const sig = buildSignalStats();
    const bRows = sig?.battle?.rows || [];
    if (bRows.length) {
      const sb = stat(bRows.map((r) => r.nextRet), '9:25 定稿作战单 Top', 'T+1 隔夜/冲高兑现 vs T日9:25开盘买');
      if (sb) groups.push({ module: '9:25作战单', ...sb });
      const sbHigh = stat(bRows.map((r) => r.highRet1), '9:25 作战单 · T+1最高冲高', 'T+1 最高价 vs T日9:25开盘买');
      if (sbHigh) groups.push({ module: '9:25作战单', ...sbHigh });
    }
  } catch { /* ignore */ }

  // 一进二竞价（2026-11-19 回测闭环接入）：口径=9:25 竞价价买入，按爆量档位分组
  try {
    const bt = computeBacktest();
    const rowStat = (vals, label) => {
      const s = stat(vals, label, '当日收盘 vs 9:25 竞价价');
      if (s) groups.push({ module: '一进二竞价', ...s });
    };
    if (bt.overall.n) rowStat(bt.rows.map((r) => r.ret1 * 100), '全部候选');
    for (const t of ['强爆量', '量比达标']) {
      const g = bt.byTier?.[t];
      if (g?.n) rowStat(bt.rows.filter((r) => r.tier === t).map((r) => r.ret1 * 100), t);
    }
  } catch { /* K线未就绪时跳过 */ }


  // ETF 作战（data/etfops/*.json rows[].ret1，次日收盘口径）
  const ef = scanDir(D('etfops'), /^\d{8}\.json$/, (a) => a.rows || []);
  const addEtf = (label, filter) => {
    const s = stat(ef.filter(filter).map((r) => r.ret1), label, '次日收盘 vs 信号日收盘');
    if (s) groups.push({ module: 'ETF作战', ...s });
  };
  addEtf('综合选优 picks', (r) => r.kind === 'pick');
  addEtf('回踩低吸', (r) => r.kind === 'dip');
  addEtf('低吸买', (r) => r.signal === '低吸买');
  addEtf('突破买', (r) => r.signal === '突破买');

  // 尾盘选股（data/tailpick/*.json rows[].ret1 次日收盘 + gapOpen）
  const tp = scanDir(D('tailpick'), /^\d{8}\.json$/, (a) => [...(a.rows || []), ...(a.t0rows || [])]);
  const s1 = stat(tp.map((r) => r.ret1), '尾盘八步法 Top', '次日收盘 vs 信号日收盘');
  if (s1) groups.push({ module: '尾盘选股', ...s1 });
  const s1g = stat(tp.map((r) => r.gapOpen), '尾盘 · 次日高开', '次日开盘 vs 信号日收盘');
  if (s1g) groups.push({ module: '尾盘选股', ...s1g });

  // 竞价三剑客 + 明日观察单（2026-11-19 回填接入）
  const a3 = scanDir(D('etfops'), /^auction-\d{8}\.json$/, (a) => a.rows || []);
  const sa3 = stat(a3.map((r) => r.ret1), '竞价三剑客', '次日收盘 vs 信号日收盘');
  if (sa3) groups.push({ module: 'ETF作战', ...sa3 });
  const sa3g = stat(a3.map((r) => r.gapOpen), '竞价三剑客 · 次日高开', '次日开盘 vs 信号日收盘');
  if (sa3g) groups.push({ module: 'ETF作战', ...sa3g });
  const wt = scanDir(D('etfops'), /^watch-\d{8}\.json$/, (a) => a.rows || []);
  const swt = stat(wt.map((r) => r.ret1), '明日观察单', '次日收盘 vs 信号日收盘');
  if (swt) groups.push({ module: 'ETF作战', ...swt });

  // 转债追击（data/covpick/*.json rows[].stockGapOpen / bondRet1）
  const cp = scanDir(D('covpick'), /^\d{8}\.json$/, (a) => a.rows || []);
  const s2 = stat(cp.map((r) => r.stockGapOpen), '转债追击 · 正股次日高开', '次日开盘 vs 信号日收盘');
  if (s2) groups.push({ module: '可转债追击', ...s2 });
  const s2b = stat(cp.map((r) => r.bondRet1), '转债追击 · 转债次日收盘', 'T+1 收盘 vs 信号日转债价');
  if (s2b) groups.push({ module: '可转债追击', ...s2b });

  // LOF 套利（data/lofmon/archive-*.json rows[].net T+2 + legacyPick.net）
  const lf = scanDir(D('lofmon'), /^archive-\d{8}\.json$/, (a) => [...(a.rows || []).map((r) => ({ ...r, _legacy: false })), ...(a.legacyPick ? [{ ...a.legacyPick, _legacy: true }] : [])]);
  const s3 = stat(lf.filter((r) => !r._legacy).map((r) => r.net), 'LOF 六关 Top3', 'T+2 开盘卖 vs 信号日净值');
  if (s3) groups.push({ module: 'LOF套利', ...s3 });
  const s3l = stat(lf.filter((r) => r._legacy).map((r) => r.net), 'LOF 原五关对照', 'T+2 开盘卖 vs 信号日净值');
  if (s3l) groups.push({ module: 'LOF套利(对照)', ...s3l });

  // 有近期 5 次趋势的排前（近期表现优先），同趋势按胜率
  groups.sort((a, b) => (b.recentAvg ?? -99) - (a.recentAvg ?? -99) || b.winRate - a.winRate);
  const out = {
    groups,
    note: '口径各模块如实标注（次日收盘/次日开盘/T+2 开盘卖），不可横向直接比大小；近5次趋势看"最近还灵不灵"。样本 <10 的组仅供参考。',
    at: Date.now(),
  };
  roiCache = { at: Date.now(), data: out };
  return out;
}
