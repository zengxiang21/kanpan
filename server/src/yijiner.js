// 一进二竞价专项（2026-11-17，调研见 ctmp/竞价打板专项调研_补充.md P0.5）
// 口径（多源交叉）：昨日首板 + 今日竞价高开 2.8~5% + 竞价量比（竞价额/昨日全天额）≥5%
//   + 首板爆量对标（竞价额/昨日全天额 ≥8% 强爆量）+ 昨日炸板股今日竞价平均高开 = 开盘情绪读数
// 数据源：开盘啦 longhuvip 昨日涨停池（首板+涨停原因）· kanpan 竞价存档（9:25 定稿口径）· 本地K线（昨日全天额）
import { getAuctionByDate, listAuctionDates } from './auctionstore.js';
import { sendPush } from './push.js';
import { historyState } from './history.js';
import { getPool } from './em.js';
import { industryOf } from './industries.js';
import { auctionSampleCheck } from './auctionsample.js';
import { state, marketPhase } from './state.js';
import { computeCyq, computeStockGene } from './stockgene.js';
import { riskOf } from './riskgate.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIR = path.join(__dirname, '..', 'data', 'yijiner');

const shDay = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' }).replace(/-/g, '');
const prevTradeDay = (day) => {
  const d = new Date(`${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6, 8)}T00:00:00+08:00`);
  do { d.setDate(d.getDate() - 1); } while (d.getDay() === 0 || d.getDay() === 6);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`;
};

// 昨日全天成交额（本地K线近似：量×收）——爆量比分母
function prevDayAmount(code, prevDay) {
  const bars = historyState.bars[code] || [];
  const b = bars.find((x) => String(x[0]).replace(/-/g, '') === prevDay);
  if (!b || !b[2]) return null;
  return b[5] * b[2]; // 量(股)×收 ≈ 成交额（元）
}

export async function buildYiJinEr(today) {
  const reqDay = today || shDay();
  const phase = marketPhase();
  const isToday = reqDay === shDay();
  const inLiveAuction = isToday && (phase === 'auction' || phase === 'auction_end');

  // 严格只认真正的 9:25 竞价快照（mode === 'auction'）或 9:15-9:30 实时竞价，绝不用盘中/收盘成交额冒充竞价
  let day = reqDay;
  let snap = getAuctionByDate(day);
  let hasGenuineSnap = !!(snap && snap.mode === 'auction' && (snap.rows || []).length > 0);
  let fallbackFromMissingToday = false;

  if (!hasGenuineSnap && !inLiveAuction) {
    // 非竞价时段且当日无竞价快照：未显式指定日期时，自动回看最近一份真正的 9:25 竞价快照
    if (!today) {
      for (const d of (listAuctionDates() || [])) {
        const s = getAuctionByDate(d);
        if (s && s.mode === 'auction' && (s.rows || []).length > 0) {
          day = d;
          snap = s;
          hasGenuineSnap = true;
          fallbackFromMissingToday = d !== reqDay;
          break;
        }
      }
    }
    if (!hasGenuineSnap) {
      return {
        day,
        candidates: [],
        isGenuineAuction: false,
        noSnapshot: true,
        note: `当日(${day})无 9:25 竞价快照，已禁止用盘中/收盘数据替代（交易日 9:15-9:25 自动采集定稿）`,
      };
    }
  }

  const snapRows = hasGenuineSnap
    ? (snap.rows || []).filter((r) => Number.isFinite(r.gap) && Number.isFinite(r.amount) && r.amount > 0)
    : [];
  const prevDay = prevTradeDay(day);

  // 昨日首板清单：本地东财涨停池（getPool 支持任意历史日期，确定性）过滤 lianban=1 为主口径，并提取昨日换手率与炸板次数
  const firstBoard = new Map();
  try {
    const pool = await getPool('ZT', prevDay);
    for (const r of pool.rows || pool || []) {
      const code = String(r.code || '');
      if (code.length !== 6) continue;
      const lb = Number(r.lianban);
      if (Number.isFinite(lb) && lb !== 1) continue; // 一进二口径：昨日首板
      firstBoard.set(code, {
        name: r.name || '',
        reason: '',
        tags: '',
        prevTurnover: Number.isFinite(r.turnover) ? +r.turnover.toFixed(1) : null,
        prevZhaCount: r.zhaCount || 0,
        prevFirstSeal: r.firstSeal || null,
      });
    }
  } catch { /* 东财池失败回退开盘啦 */ }
  if (!firstBoard.size) {
    try {
      const kpl = await firstBoardFromKpl(prevDay).catch(() => new Map());
      for (const [c, v] of kpl) firstBoard.set(c, { name: v.name || c, reason: '', tags: '', prevTurnover: null, prevZhaCount: 0 });
    } catch { /* 同上 */ }
  }
  try {
    const kpl = await firstBoardFromKpl(prevDay).catch(() => new Map());
    for (const [c, v] of kpl) {
      const fb = firstBoard.get(c);
      if (fb && !fb.reason) { fb.reason = v.reason; fb.tags = v.tags; }
    }
  } catch { /* 原因富集失败不阻塞 */ }

  // 仅在 9:15-9:30 真实竞价时段才允许用实时 state.marketSweep 补齐 Top40 外昨日首板；
  // 盘中/盘后回看严格只用 9:25 竞价快照（snapRows），杜绝把全天收盘成交额当竞价额
  const rowMap = new Map();
  for (const r of snapRows) rowMap.set(String(r.code), r);
  if (inLiveAuction && day === state?.tradingDay && state?.marketSweep?.rows?.length) {
    for (const sw of state.marketSweep.rows) {
      const c = String(sw.code);
      if (!firstBoard.has(c) || rowMap.has(c)) continue;
      const gap = (sw.open > 0 && sw.prevClose > 0)
        ? +(((sw.open - sw.prevClose) / sw.prevClose) * 100).toFixed(2)
        : (Number.isFinite(sw.pct) ? +sw.pct : null);
      if (gap == null) continue;
      rowMap.set(c, { code: c, name: sw.name, gap, amount: sw.amount || 0 });
    }
  }
  const rows = [...rowMap.values()];
  if (!rows.length) return { day, candidates: [], isGenuineAuction: false, note: '今日竞价存档尚未生成（9:25 定稿后可用）' };

  const candidates = [];
  let gapSum = 0, gapN = 0, strongCount = 0;
  const isTodaySnap = day === shDay();
  for (const r of rows) {
    const fb = firstBoard.get(r.code);
    if (!fb) continue; // 只看昨日首板（一进二）
    const stockName = r.name || fb.name || '';
    if (/ST/i.test(stockName) || riskOf({ code: r.code, name: stockName }).pass) continue; // 剔除 ST 与统一避雷
    const prevAmt = prevDayAmount(r.code, prevDay);
    const volRatio = prevAmt > 0 && r.amount > 0
      ? +(r.amount / prevAmt * 100).toFixed(1) : null; // 竞价额/昨日全天额 %
    const boomed = volRatio != null && volRatio >= 8;
    const inBand = r.gap >= 2.8 && r.gap <= 5.5;
    if (Number.isFinite(r.gap)) { gapSum += r.gap; gapN++; } // 全量均值（含低开/核按钮，杜绝幸存者偏差虚高）

    // 1) 昨日首板换手健康度（一字缩量断层 vs 充分换手良性接力）
    const pt = fb.prevTurnover;
    const isOneWordPrev = pt != null && pt < 2.0;
    const isHealthyTurnover = pt != null && pt >= 4.0 && pt <= 20.0;
    const prevBoardType = isOneWordPrev ? '缩量一字(断层)' : isHealthyTurnover ? '充分换手' : pt != null ? `换手${pt}%` : null;

    // 2) 9:20→9:24→9:25 竞价分时轨迹（仅当日快照读取内存三点采样，回看历史日不混入今日轨迹）
    const smp = isTodaySnap ? auctionSampleCheck(r.code) : null;
    const traj = smp?.trajectory || null; // 'rush' | 'dump' | 'steady' | null

    if (inBand && volRatio != null && volRatio >= 5 && traj !== 'dump') strongCount++;
    let priority;
    if (traj === 'dump') priority = '⚠️ 9:20后砸盘·放弃';
    else if (isOneWordPrev && r.gap < 6) priority = '⚠️ 昨一字断层·慎接';
    else if (inBand && volRatio != null && volRatio >= 5) priority = boomed ? '⭐⭐ 强爆量' : '⭐ 量比达标';
    else if (inBand) priority = '高开带内';
    else if (r.gap > 5.5) priority = '高开偏高·防套';
    else if (r.gap >= 0) priority = '微高开';
    else priority = '低开·放弃';

    let score = inBand
      ? Math.round(Math.min(92, (r.gap - 2) * 26 + Math.min(38, (volRatio ?? 0) * 3.8)))
      : Math.round(Math.max(0, 30 - Math.abs(r.gap - 4) * 10));
    if (isHealthyTurnover) score += 8;
    if (isOneWordPrev && r.gap < 6) score -= 15;
    if (traj === 'rush') score += 12;
    if (traj === 'dump') score -= 25;

    // 3) CYQ 筹码获利盘/套牢盘 + 历史股性记忆因子加权
    const cyq = computeCyq(r.code);
    const gene = computeStockGene(r.code);
    if (cyq?.chipScoreDelta) score += Math.round(cyq.chipScoreDelta * 0.6);
    if (gene?.geneScoreDelta) score += Math.round(gene.geneScoreDelta * 0.6);
    score = Math.max(0, Math.min(100, score));

    candidates.push({
      code: r.code, name: r.name || fb.name || r.code,
      reason: fb.reason || (industryOf(r.code) ? '行业·' + industryOf(r.code) : ''),
      tags: fb.tags || '',
      gap: r.gap, amountYi: +(r.amount / 1e8).toFixed(2),
      volRatio, boomed, inBand,
      prevTurnover: pt,
      prevBoardType,
      trajectory: traj,
      priceSlope: smp?.priceSlope ?? null,
      winnerPct: cyq?.winnerPct ?? null,
      concentration90: cyq?.concentration90 ?? null,
      chipLabel: cyq?.chipLabel ?? null,
      sealSuccessRate: gene?.sealSuccessRate ?? null,
      avgNextOpenPremium: gene?.avgNextOpenPremium ?? null,
      geneLabel: gene?.geneLabel ?? null,
      priority,
      score,
    });
  }
  candidates.sort((a, b) => b.score - a.score);
  const avgGap = gapN ? +(gapSum / gapN).toFixed(2) : null;
  const firstBoardSize = firstBoard.size;
  return {
    day, prevDay, firstBoardSize,
    isGenuineAuction: true,
    fallbackFromMissingToday,
    snapshotSavedAt: snap?.savedAt || null,
    count: candidates.length,
    candidates: candidates.slice(0, 12),
    avgGap,
    emotion: avgGap != null ? (avgGap >= 4 ? '一进二开盘情绪偏强' : avgGap >= 2 ? '中性' : '偏弱（炸板/低开多，接力谨慎）') : '—',
    note: fallbackFromMissingToday
      ? `今日(${reqDay})无 9:25 竞价快照，已自动回看最近一份 9:25 竞价存档（${day}）。口径：昨日首板 ∩ 9:25 竞价快照。`
      : '口径：昨日首板（东财涨停池全量锁定，连板=1）∩ 9:25 竞价快照；高开 2.8~5.5% 带内 + 竞价量比≥5% 达标（≥8% 强爆量）+ 昨日充分换手(4~20%)加分 + 9:20→9:25 向上抢筹加分。',
  };
}

// ── 竞价动态抢筹监控（2026-11-18：9:20-9:25 中段跳变检测，与一进二专项闭环）──
// 数据源 = state.marketSweep 实时竞价撮合（30s 一轮）；候选 = 昨日首板 ∩ 今日竞价带内
// 检测：单票竞价额相对上一快照跳变 ≥50% 且 绝对净增 ≥3000 万 → 抢筹；每票只推一次
const watchDay = { day: '', last: new Map(), pushed: new Set() };
export async function yijinerAuctionWatch(sweepRows) {
  const day = shDay();
  if (watchDay.day !== day) { watchDay.day = day; watchDay.last = new Map(); watchDay.pushed = new Set(); }
  const prevDay = prevTradeDay(day);
  // 2026-11-19 改：抢筹候选与主口径同源（东财涨停池 lianban=1，确定性），KPL Day 参数不可靠
  let firstBoard = new Map();
  try {
    const pool = await getPool('ZT', prevDay);
    for (const r of pool.rows || pool || []) {
      const code = String(r.code || '');
      if (code.length !== 6) continue;
      const lb = Number(r.lianban);
      if (Number.isFinite(lb) && lb !== 1) continue;
      firstBoard.set(code, { name: r.name || '', reason: '', tags: '' });
    }
  } catch { /* 回退开盘啦 */ }
  if (!firstBoard.size) firstBoard = await firstBoardFromKpl(prevDay).catch(() => new Map());
  if (!firstBoard.size) return null;
  const alerts = [];
  for (const r of sweepRows || []) {
    const code = String(r.code || '');
    const fb = firstBoard.get(code);
    if (!fb) continue; // 只盯昨日首板
    const amt = Number.isFinite(r.amount) ? r.amount : null;
    if (amt == null || amt <= 0) continue;
    const last = watchDay.last.get(code) || null;
    watchDay.last.set(code, amt);
    if (last == null) continue; // 首个快照记基线
    const jump = amt - last;
    if (jump < last * 0.5 || jump < 3e7) continue; // 跳变≥50% 且 净增≥3000万
    const key = day + '_' + code;
    if (watchDay.pushed.has(key)) continue;
    watchDay.pushed.add(key);
    const pctJump = last > 0 ? Math.round(jump / last * 100) : null;
    alerts.push({ code, name: fb.name || r.name || code, amountYi: +(amt / 1e8).toFixed(2), jumpYi: +(jump / 1e8).toFixed(2), pctJump });
  }
  if (!alerts.length) return null;
  sendPush({
    title: '🚀 一进二竞价抢筹 · ' + alerts.length + ' 只',
    body: alerts.slice(0, 5).map((a) => a.name + ' 竞价 ' + a.amountYi + ' 亿（30秒+' + a.jumpYi + '亿/' + a.pctJump + '%）').join(' | '),
    priority: 'normal',
  }).catch(() => {});
  return alerts;
}

// 开盘啦 昨日涨停池（首板提取）：DailyLimitPerformance + Day 支持历史
async function firstBoardFromKpl(prevDay) {
  const map = new Map();
  const fmt = `${prevDay.slice(0, 4)}-${prevDay.slice(4, 6)}-${prevDay.slice(6, 8)}`;
  const r = await fetch('https://apphwhq.longhuvip.com/w1/api/index.php', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', 'User-Agent': 'Dalvik/2.1.0 (Linux; U; Android 9)' },
    body: new URLSearchParams({ a: 'DailyLimitPerformance', c: 'HomeDingPan', PidType: 1, Type: 4, Order: 0, st: 2000, Index: 0, PhoneOSNew: 1, DeviceID: 'kanpan-' + Math.random().toString(36).slice(2, 12), VerSion: '5.21.0.2', apiv: 'w42', Day: fmt }).toString(),
    signal: AbortSignal.timeout(12000),
  }).then((x) => x.json());
  const list = (r?.info && Array.isArray(r.info[0])) ? r.info[0] : [];
  for (const it of list) {
    if (!Array.isArray(it) || String(it[0] || '').length !== 6) continue;
    if (+it[15] !== 1) continue; // 首板
    map.set(String(it[0]), { name: String(it[1] || ''), reason: String(it[5] || '').slice(0, 40), tags: String(it[12] || '').slice(0, 40) });
  }
  return map;
}

// ── 9:26 每日存档 + 推送（2026-11-19 回测闭环前置）：候选落盘 data/yijiner/YYYYMMDD.json，一天一次 ──
const saveDay = { day: '', done: false };
export async function saveYijinerArchive() {
  const day = shDay();
  if (saveDay.day !== day) { saveDay.day = day; saveDay.done = false; }
  if (saveDay.done) return null;
  fs.mkdirSync(DIR, { recursive: true });
  const file = path.join(DIR, `${day}.json`);
  if (fs.existsSync(file)) { saveDay.done = true; return null; }
  const build = await buildYiJinEr(day);
  if (!build.isGenuineAuction || build.fallbackFromMissingToday || !build.candidates?.length) return null; // 宁缺勿错：无真实竞价快照绝不落盘不推送
  fs.writeFileSync(file, JSON.stringify(build));
  saveDay.done = true;
  const top = build.candidates.filter((c) => c.inBand && c.volRatio != null && c.volRatio >= 5).slice(0, 5);
  if (top.length) {
    sendPush({
      title: `🚀 一进二竞价 ${build.candidates.length} 候选 · ${build.emotion || ''}`,
      body: top.map((c) => `${c.name} 高开${c.gap}%${c.boomed ? '·强爆量' : '·量比达标'}`).join(' | '),
      priority: 'normal',
    }).catch(() => {});
  }
  return build;
}

// ── 回测闭环（2026-11-19）：存档候选 × 本地K线 → 触板/封板/当日/次日收益，按档位分组 ──
// 买入口径 = 竞价价（昨收×(1+gap%)，即 9:25 定稿价）；封板判定沿用 tradelog eps=0.006 + 断档跳过
const LIMIT_PCT = (code) => (/^(30|68)/.test(code) ? 0.20 : /^(4|8|92)/.test(code) ? 0.30 : 0.10);
const isoDay = (d) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
const dayDiff = (a, b) => Math.abs((Date.parse(isoDay(a)) - Date.parse(b)) / 86400_000);
let btCache = { at: 0, data: null };
export async function yijinerBacktest() {
  if (btCache.at && Date.now() - btCache.at < 10 * 60_000) return btCache.data;
  const data = computeBacktest();
  btCache = { at: Date.now(), data };
  return data;
}

// 同步核心（signalroi 复用；无缓存）
export function computeBacktest() {
  fs.mkdirSync(DIR, { recursive: true });
  const today = shDay();
  const files = fs.readdirSync(DIR).filter((f) => /^\d{8}\.json$/.test(f) && f.slice(0, 8) !== today).sort();
  const agg = (list) => {
    const n = list.length;
    if (!n) return { n: 0 };
    const zt = list.filter((x) => x.closeZt).length;
    const touch = list.filter((x) => x.touchZt).length;
    const win = list.filter((x) => x.ret1 > 0).length;
    const r1 = list.filter((x) => x.ret1 != null);
    const h2 = list.filter((x) => x.hold2 != null);
    const ng = list.filter((x) => x.nextGap != null);
    const avg = (a) => (a.length ? +(a.reduce((s, x) => s + x, 0) / a.length * 100).toFixed(2) : null);
    return {
      n, zt, touch, zb: touch - zt, win,
      ztRate: +(zt / n * 100).toFixed(1), touchRate: +(touch / n * 100).toFixed(1), winRate: +(win / n * 100).toFixed(1),
      avgRet1: avg(r1.map((x) => x.ret1)), avgHold2: avg(h2.map((x) => x.hold2)), avgNextGap: avg(ng.map((x) => x.nextGap)),
    };
  };
  const all = [], tiers = { 强爆量: [], 量比达标: [], 高开带内: [] };
  const days = [];
  for (const f of files) {
    let a;
    try { a = JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')); } catch { continue; }
    const day = String(a.day || f.slice(0, 8));
    if (!a.candidates?.length) continue;
    days.push(day);
    for (const c of a.candidates) {
      const bars = historyState.bars[c.code] || [];
      const idx = bars.findIndex((b) => b[0] === isoDay(day));
      if (idx < 1) continue; // K线未覆盖（新股/断档头）
      if (dayDiff(day, bars[idx - 1][0]) > 12) continue; // 昨收跨断档不可靠
      const prevC = bars[idx - 1][2];
      const buy = prevC * (1 + c.gap / 100);
      const limit = 1 + LIMIT_PCT(c.code), eps = 0.006;
      const close = bars[idx][2], high = bars[idx][3];
      const touchZt = high >= prevC * limit - eps, closeZt = close >= prevC * limit - eps;
      const row = { code: c.code, name: c.name, day, gap: c.gap, tier: c.boomed ? '强爆量' : (c.inBand && c.volRatio >= 5) ? '量比达标' : c.inBand ? '高开带内' : '带外', touchZt, closeZt, ret1: close / buy - 1 };
      const nxt = bars[idx + 1];
      if (nxt && dayDiff(String(nxt[0]).replace(/-/g, ''), bars[idx][0]) <= 12) {
        row.nextGap = nxt[1] / close - 1;
        row.hold2 = nxt[2] / buy - 1;
      }
      all.push(row);
      if (tiers[row.tier]) tiers[row.tier].push(row);
    }
  }
  return {
    updatedAt: Date.now(), days, dayCount: days.length,
    overall: agg(all),
    byTier: Object.fromEntries(Object.entries(tiers).map(([k, v]) => [k, agg(v)])),
    rows: all,
  };
}
