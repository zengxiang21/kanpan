// 盘前决策快照：只记 4 个关键节点（2026-11-06 用户反馈每 5 分钟一档太密「没必要」）——
// 9:15 竞价开局 / 9:25 竞价定稿 / 10:00 首盘半小时 / 10:30 早盘确认，
// 记录当时的决策包，事后可回看「当时为什么这么判」。
// 与竞价快照（auctionstore）互补：竞价快照存个股，本模块存「大盘决策」的节点。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIR = process.env.KANPAN_DECISION_DIR || path.join(__dirname, '..', 'data', 'decision');
const MAX_SNAPSHOTS = 16; // 每日 4 档，留余量
const WIN_START = 8 * 60;      // 08:00（含）
const WIN_END = 10 * 60 + 35;  // 10:35（最后一个节点 10:30 之后）
const DECISION_SLOTS = [9 * 60 + 15, 9 * 60 + 25, 10 * 60, 10 * 60 + 30];

function fileOf(date) {
  return path.join(DIR, `${date}.json`);
}

function hmOf(minutes) {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

/** 时段标签：盘前 / 竞价 / 首盘（竞价含 9:15-9:25 撮合与 9:25 定稿） */
export function phaseLabel(minutes) {
  if (minutes >= 555 && minutes < 570) return '竞价';
  if (minutes >= 570) return '首盘';
  return '盘前';
}

/**
 * 从当前 state 提取决策包（纯函数，无 IO，便于测试）
 * @param {object} state 服务端 state（tick / auctionCache / sentiment）
 * @param {object} extras { us: [], global: [] } 调用方拉取的隔夜行情
 */
export function buildDecisionEntry(state, extras = {}) {
  const tick = state?.tick || null;
  const env = tick?.env
    ? { total: tick.env.total ?? null, label: tick.env.label ?? null, advice: tick.env.advice ?? null }
    : null;
  const cycle = tick ? { stage: tick.cycleStage ?? null, playbook: tick.cyclePlaybook ?? null } : null;
  const emotion = tick
    ? {
        emotionLabel: tick.emotionLabel ?? null,
        ztCount: tick.ztCount ?? 0,
        dtCount: tick.dtCount ?? 0,
        zbCount: tick.zbCount ?? 0,
        zhaRate: tick.zhaRate ?? null,
        maxLianban: tick.maxLianban ?? 0,
        arms: tick.arms ?? null,
        armsInfo: tick.armsInfo ?? null,
      }
    : null;
  const premium = tick?.premium
    ? { avg: tick.premium.avg, median: tick.premium.median, redRate: tick.premium.redRate }
    : null;

  // 竞价方向：9:15 后 auctionCache 有数据（mode=auction 为真实竞价）
  let auction = null;
  const ac = state?.auctionCache;
  if (ac?.directions?.length) {
    auction = { mode: ac.mode ?? null, dirs: ac.directions.slice(0, 3).map((d) => ({ direction: d.direction, count: d.count })) };
  }

  // 隔夜异动：美股/外围 |pct| >= 3%，最多 4 条（与盘前作战卡同口径）
  const movers = [...(extras.us || []), ...(extras.global || [])]
    .filter((x) => x?.pct != null && Math.abs(x.pct) >= 3)
    .sort((a, b) => Math.abs(b.pct) - Math.abs(a.pct))
    .slice(0, 4)
    .map((x) => ({ name: x.name, pct: x.pct }));

  // 舆论热点 Top2（reviewOnce 每 5 分钟刷 state.sentiment）
  const themes = (state?.sentiment?.themes || []).slice(0, 2).map((t) => ({ name: t.name, count: t.count }));

  return { env, cycle, emotion, premium, auction, us: movers, themes };
}

/**
 * 与上一份快照对比，生成一句话变化说明
 * @returns {string} 首份返回「首份记录」；无变化返回「无变化」
 */
export function diffNote(prev, cur) {
  if (!prev) return '首份记录';
  const parts = [];
  if (prev.env?.label !== cur.env?.label) parts.push(`档位 ${prev.env?.label || '—'}→${cur.env?.label || '—'}`);
  if (prev.cycle?.stage !== cur.cycle?.stage) parts.push(`阶段 ${prev.cycle?.stage || '—'}→${cur.cycle?.stage || '—'}`);
  const pScore = prev.env?.total;
  const cScore = cur.env?.total;
  if (pScore != null && cScore != null && Math.abs(cScore - pScore) >= 5) parts.push(`环境分 ${pScore}→${cScore}`);
  const pPrem = prev.premium?.avg;
  const cPrem = cur.premium?.avg;
  if (pPrem != null && cPrem != null && pPrem !== 0 && cPrem !== 0 && Math.sign(pPrem) !== Math.sign(cPrem)) {
    parts.push(`溢价 ${pPrem > 0 ? '+' : ''}${pPrem}%→${cPrem > 0 ? '+' : ''}${cPrem}%`);
  }
  if (!prev.auction && cur.auction) {
    parts.push(`竞价方向 ${cur.auction.dirs.map((d) => `${d.direction}×${d.count}`).join('、') || '无'}`);
  }
  const pUs = prev.us?.[0]?.name;
  const cUs = cur.us?.[0]?.name;
  if (pUs !== cUs && cUs) parts.push(`外围风向 ${cUs}`);
  const pTh = prev.themes?.[0]?.name;
  const cTh = cur.themes?.[0]?.name;
  if (pTh !== cTh && cTh) parts.push(`热点 ${cTh}`);
  return parts.length ? parts.join(' · ') : '无变化';
}

/** 当前是否在记录窗口（交易日 8:00-10:00） */
export function inDecisionWindow(minutes, dow) {
  return dow >= 1 && dow <= 5 && minutes >= WIN_START && minutes < WIN_END;
}

/**
 * 追加/更新一档快照。同一 5 分钟档只保留一条（用新数据覆盖同档旧数据），
 * 每档最终反映该时段结束时最全的信息；change 记录该档首次出现时的变化。
 * @returns {object|null} 写入的记录；参数不合法返回 null
 */
export function appendSnapshot(date, entry, slot) {
  try {
    if (!/^\d{8}$/.test(date) || !entry || slot == null) return null;
    const f = fileOf(date);
    let data = { date, snapshots: [] };
    try {
      data = JSON.parse(fs.readFileSync(f, 'utf8'));
    } catch { /* 首份 */ }
    const base = { slot, hm: entry.hm, phase: entry.phase, ...entry };
    delete base.change;
    delete base.firstChange;
    const i = data.snapshots.findIndex((s) => s.slot === slot);
    if (i >= 0) {
      // 同档覆盖：保留首次出现时记录的 change，数据刷新为最新
      data.snapshots[i] = { ...data.snapshots[i], ...base, change: data.snapshots[i].firstChange ?? data.snapshots[i].change };
    } else {
      const prev = data.snapshots[data.snapshots.length - 1] || null;
      const change = diffNote(prev, entry);
      data.snapshots.push({ ...base, change, firstChange: change });
    }
    if (data.snapshots.length > MAX_SNAPSHOTS) data.snapshots = data.snapshots.slice(-MAX_SNAPSHOTS);
    fs.mkdirSync(DIR, { recursive: true });
    const tmp = f + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(data));
    fs.renameSync(tmp, f); // 原子写入：进程被 kill 不损坏文件
    return data.snapshots[i >= 0 ? i : data.snapshots.length - 1];
  } catch (e) {
    console.error('[decision] 保存失败', e.message);
    return null;
  }
}

/** 记录一档（窗口判定 + 组包 + diff + 落盘） */
export function captureDecision(state, extras, { date, minutes, dow }) {
  if (!inDecisionWindow(minutes, dow)) return null;
  if (!DECISION_SLOTS.includes(minutes)) return null; // 只记 4 个关键节点，其余分钟一律不采
  if (!date || !state?.tick) return null;
  const entry = buildDecisionEntry(state, extras);
  const slot = Math.floor(minutes / 5);
  return appendSnapshot(date, { ...entry, hm: hmOf(minutes), phase: phaseLabel(minutes) }, slot);
}

export function getDecisionByDate(date) {
  try {
    if (!/^\d{8}$/.test(date)) return null;
    return JSON.parse(fs.readFileSync(fileOf(date), 'utf8'));
  } catch {
    return null;
  }
}

export function listDecisionDates() {
  try {
    return fs.readdirSync(DIR).filter((f) => f.endsWith('.json')).map((f) => f.replace('.json', '')).sort().reverse();
  } catch {
    return [];
  }
}

