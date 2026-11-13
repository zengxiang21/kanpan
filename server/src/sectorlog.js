// 板块轮动快照（10 分钟一档）+ 下一时段轮动方向预测
//
// 解决两个问题：
// 1) 「看不出来变化」：30 秒排名对比是噪音。这里交易时段每 10 分钟存一档 Top15，
//    排名迁移看「档与档之间」的变化（↑↓/新进/掉出），时间线回看全天轮动路径。
// 2) 「提前预测」：基于最近 3 档（30 分钟）的量能份额趋势 + 涨幅加速度 + 排名爬升，
//    推断下一时段可能走强的方向（资金先于价格：量能份额涨但涨幅还没起来的=补涨候选）。
//
// 数据源：新浪行业板块（getSectorBoard）。存档：server/data/sectorlog/{yyyymmdd}.json
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIR = process.env.KANPAN_SECTORLOG_DIR || path.join(__dirname, '..', 'data', 'sectorlog');
const TOPN = 15;           // 每档记录的板块数
const MAX_SNAPSHOTS = 40;  // 每日上限（9:30-15:00 每10分钟一档=33档）
const WIN_START = 9 * 60 + 30;  // 9:30
const WIN_END = 15 * 60;        // 15:00

function fileOf(date) {
  return path.join(DIR, `${date}.json`);
}
function hmOf(minutes) {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

/** 是否在记录窗口（交易时段 9:30-15:00 工作日） */
export function inSectorWindow(minutes, dow) {
  return dow >= 1 && dow <= 5 && minutes >= WIN_START && minutes < WIN_END;
}

function slim(sectors) {
  return sectors.slice(0, TOPN).map((s) => ({
    name: s.name, pct: s.pct, amount: s.amount || 0, count: s.count || 0,
    leader: s.leader || null, leaderPct: s.leaderPct || 0,
  }));
}

/**
 * 追加一档快照。同一 10 分钟档只保留一条（新数据覆盖，首次出现的 change 保留）。
 * @returns {object|null} 写入的档位记录
 */
export function appendSectorSnapshot(date, entry, slot) {
  try {
    if (!/^\d{8}$/.test(date) || !entry || slot == null) return null;
    const f = fileOf(date);
    let data = { date, snapshots: [] };
    try {
      data = JSON.parse(fs.readFileSync(f, 'utf8'));
    } catch { /* 首档 */ }
    const base = { slot, hm: entry.hm, t: Date.now(), sectors: entry.sectors, changes: entry.changes, entered: entry.entered, exited: entry.exited };
    const i = data.snapshots.findIndex((s) => s.slot === slot);
    if (i >= 0) {
      // 同档覆盖：变化说明保留该档首次出现时的对比结果
      data.snapshots[i] = { ...data.snapshots[i], ...base, changes: data.snapshots[i].firstChanges || base.changes, firstChanges: data.snapshots[i].firstChanges || base.changes };
    } else {
      data.snapshots.push({ ...base, firstChanges: base.changes });
    }
    if (data.snapshots.length > MAX_SNAPSHOTS) data.snapshots = data.snapshots.slice(-MAX_SNAPSHOTS);
    fs.mkdirSync(DIR, { recursive: true });
    const tmp = f + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(data));
    fs.renameSync(tmp, f);
    return data.snapshots[i >= 0 ? i : data.snapshots.length - 1];
  } catch (e) {
    console.error('[sectorlog] 保存失败', e.message);
    return null;
  }
}

/**
 * 记录一档（窗口判定 + 排名迁移计算 + 落盘）
 * @param {Array} sectors getSectorBoard() 全量结果（按涨幅降序）
 */
export function captureSectorSnapshot(sectors, { date, minutes, dow }) {
  if (!inSectorWindow(minutes, dow) || !date || !Array.isArray(sectors) || !sectors.length) return null;
  const slot = Math.floor(minutes / 10);
  const cur = slim(sectors);
  const prev = getSectorLogByDate(date)?.snapshots?.find((s) => s.slot === slot - 1) || null;
  const changes = [];
  const entered = [];
  const exited = [];
  if (prev) {
    const prevRank = new Map(prev.sectors.map((s, i) => [s.name, i]));
    const curRank = new Map(cur.map((s, i) => [s.name, i]));
    for (const [name, to] of curRank) {
      const from = prevRank.get(name);
      if (from == null) { entered.push(name); continue; }
      const delta = from - to;
      if (delta !== 0) changes.push({ name, from: from + 1, to: to + 1, delta });
    }
    for (const name of prevRank.keys()) if (!curRank.has(name)) exited.push(name);
  }
  return appendSectorSnapshot(date, { hm: hmOf(minutes), sectors: cur, changes, entered, exited }, slot);
}

/**
 * 预测下一时段（约 10-30 分钟）可能走强的方向
 * 纯函数：输入最近若干档快照（按时间升序），输出预测列表。
 * 信号：①量能份额连续提升（资金流入）②涨幅加速度（涨幅变化率变大）
 *       ③排名连续爬升 ④补涨候选（量能份额升但涨幅排名未动=资金先于价格）
 * @param {Array} snapshots 当日快照（升序）
 * @param {object} [themes] 行业→涨停家数（资金确认加分）
 */
export function predictRotation(snapshots, themes = {}) {
  if (!Array.isArray(snapshots) || snapshots.length < 2) return [];
  const recent = snapshots.slice(-3); // 最近 3 档 = 30 分钟
  const n = recent.length;

  // 每档的板块 → {rank, pct, amount, share}
  const per = recent.map((snap) => {
    const total = snap.sectors.reduce((s, x) => s + x.amount, 0) || 1;
    const map = new Map();
    snap.sectors.forEach((s, i) => map.set(s.name, { rank: i + 1, pct: s.pct, amount: s.amount, share: s.amount / total }));
    return map;
  });

  const names = new Set();
  for (const m of per) for (const k of m.keys()) names.add(k);

  const out = [];
  for (const name of names) {
    const rows = per.map((m) => m.get(name)).filter(Boolean);
    if (rows.length < 2) continue;
    const signals = [];
    let score = 0;
    const shareTrend = rows.map((r) => r.share);
    const shareRising = shareTrend.every((v, i) => i === 0 || v > shareTrend[i - 1]);
    const shareUp = shareTrend[shareTrend.length - 1] > shareTrend[0];
    if (shareRising && rows.length >= 3) { score += 35; signals.push('量能份额连续3档提升'); }
    else if (shareUp) { score += 20; signals.push('量能份额提升（资金流入）'); }

    const pcts = rows.map((r) => r.pct);
    const d1 = pcts[pcts.length - 1] - pcts[pcts.length - 2];
    const d0 = pcts.length >= 3 ? pcts[pcts.length - 2] - pcts[pcts.length - 3] : null;
    if (d0 != null && d1 > d0 && d1 > 0) { score += 20; signals.push(`涨幅加速（+${d1.toFixed(2)}%/档 > 前档 +${d0.toFixed(2)}%）`); }
    else if (d1 > 0.3) { score += 8; signals.push(`涨幅上行（+${d1.toFixed(2)}%/档）`); }

    const ranks = rows.map((r) => r.rank);
    const rankRising = ranks.every((v, i) => i === 0 || v < ranks[i - 1]);
    if (rankRising && rows.length >= 3) { score += 20; signals.push(`排名连续爬升（${ranks.join('→')}）`); }

    const last = rows[rows.length - 1];
    const rankOfLast = per[n - 1].get(name)?.rank ?? 99;
    if (shareUp && rankOfLast > 5 && last.pct < 2) { score += 15; signals.push('补涨候选（资金先进场，涨幅未动）'); }

    const zt = themes[name] || 0;
    if (zt >= 3) { score += 10; signals.push(`涨停 ${zt} 家资金确认`); }

    if (score >= 30) {
      out.push({
        name, score,
        confidence: score >= 55 ? '高' : '中',
        pct: last.pct, rank: rankOfLast,
        amount: last.amount,
        signals: signals.slice(0, 4),
      });
    }
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 3);
}

export function getSectorLogByDate(date) {
  try {
    if (!/^\d{8}$/.test(date)) return null;
    return JSON.parse(fs.readFileSync(fileOf(date), 'utf8'));
  } catch {
    return null;
  }
}

export function listSectorLogDates() {
  try {
    return fs.readdirSync(DIR).filter((f) => f.endsWith('.json')).map((f) => f.replace('.json', '')).sort().reverse();
  } catch {
    return [];
  }
}

