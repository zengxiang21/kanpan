// 全局状态聚合：交易时段感知调度 + 备源扫描 + 涨停溢价/晋级率 + 开仓环境评分
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getIndices, getRank, getPool, sinaFullSweep, emFullSweep, sourceStatus, getSentiment, getSectorBoard, THEME_WORDS, getUSStocks, getGlobal } from './em.js';
import { ensureHistoryStarted, ensureBondHistoryStarted, historyState } from './history.js';
import { loadIndustryMap, ensureIndustryMapStarted, industryState } from './industries.js';
import { updateAuctionCloses, saveAuctionSnapshot, getAuctionByDate } from './auctionstore.js';
import { auctionScan } from './scan.js';
import { buildAuctionVerdict } from './auctionverdict.js';
import { buildAuctionStrategies } from './auctionstrategy.js';
// reviewOnce 15:05 自动定稿存档依赖此函数；此前漏了这行 import，reviewOnce 每轮都在
// 第一步抛 ReferenceError 被静默吞掉 → 复盘自动存档从未生效（2026-11-05 规划复验时抓出）
import { saveReviewIfNeeded } from './review.js';
import { cycleStage, emotionScore, armsLabel } from './emotion.js';
import { runAlertEngine } from './alerts.js';
import { runDiscipline } from './discipline.js';
import { detectAnomaly } from './anomaly.js';
import { captureDecision } from './decisionlog.js'; // 决策快照 4 节点采集（9:15/9:25/10:00/10:30）
// 板块轮动快照 interval 调用 captureSectorSnapshot，此前漏了这行 import → ReferenceError
// 被空 catch 吞掉 → data/sectorlog 从未自动落盘、轮动预测空转（2026-11-06 规划复验抓出）
import { captureSectorSnapshot } from './sectorlog.js';
import { runBigOrderScan } from './bigorder.js';
import { sendPush } from './push.js';
import { runBigAmountCheck, saveMinuteSnapshot } from './etfflow.js';
import { refreshSharesCache, buildNatFlow } from './natflow.js';
import { yidongOf, buildYidong } from './yidong.js';
import { getCovMap } from './covmap.js';
import { covAllRank } from './covbond.js';
import { buildEtfops, auctionPick3, buildTomorrowWatch, buildWatchAuctionAlert } from './etfops.js';
import { covPushCheck, covZhaCheck } from './covpick.js';
import { lofmonTick } from './lofmon.js';
import { buildTailpick } from './tailpick.js';
import { recordAuctionSample } from './auctionsample.js';
import { refreshRiskGate } from './riskgate.js';

function auctionSavedToday(day) {
  return !!getAuctionByDate(day);
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, '..', 'data');
const DAILY_FILE = path.join(DATA_DIR, 'daily.json');

export const state = {
  stats: { tickRuns: 0, lastTickErr: null, lastTickAt: null, bootAt: Date.now() },
  tradingDay: null,
  tick: null,
  pools: { zt: [], zb: [], dt: [], prevZt: [], prevDate: null },
  prevAmount: null,
  updatedAt: null,
  marketSweep: null, // 全市场快照（新浪分页扫描，约 15~20 秒一轮）
  sentiment: null,   // 舆论词频缓存（E1 明日主线推演用，reviewOnce 周期性刷新）
  sectors: null,     // 板块涨幅缓存（同上）
};

// ---------- 时间工具（北京时间） ----------
function shParts(d = new Date()) {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false, weekday: 'short',
  });
  const p = Object.fromEntries(fmt.formatToParts(d).filter((x) => x.type !== 'literal').map((x) => [x.type, x.value]));
  const dowMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return {
    ymd: `${p.year}${p.month}${p.day}`,
    minutes: Number(p.hour) * 60 + Number(p.minute),
    dow: dowMap[p.weekday] ?? new Date(d).getDay(),
  };
}

export function marketPhase(d = new Date()) {
  const { minutes: t, dow } = shParts(d);
  if (dow === 0 || dow === 6) return 'closed';
  if (t >= 555 && t < 565) return 'auction';
  if (t >= 565 && t < 570) return 'auction_end';
  if ((t >= 570 && t < 690) || (t >= 780 && t < 900)) return 'open';
  return 'closed';
}

const isTradingDow = (dow) => dow >= 1 && dow <= 5;

function candidateTradingDay() {
  let { ymd, dow, minutes } = shParts();
  if (!isTradingDow(dow) || minutes < 555) {
    const d = new Date();
    d.setDate(d.getDate() - 1);
    for (let i = 0; i < 10; i++) {
      if (isTradingDow(d.getDay())) {
        ymd = shParts(d).ymd;
        break;
      }
      d.setDate(d.getDate() - 1);
    }
  }
  return ymd;
}

function prevTradingDay(ymd) {
  const y = +ymd.slice(0, 4), m = +ymd.slice(4, 6), dd = +ymd.slice(6, 8);
  const d = new Date(y, m - 1, dd);
  d.setDate(d.getDate() - 1);
  for (let i = 0; i < 10; i++) {
    if (isTradingDow(d.getDay())) {
      const p = shParts(d);
      return p.ymd;
    }
    d.setDate(d.getDate() - 1);
  }
  return ymd;
}

// ---------- 涨停池（今日 + 上一交易日，供溢价/晋级计算） ----------
export async function refreshPools() {
  const day = candidateTradingDay();
  let zt = await getPool('ZT', day);
  if (zt.length === 0) {
    const d = new Date();
    d.setDate(d.getDate() - 1);
    for (let i = 0; i < 7 && zt.length === 0; i++) {
      if (isTradingDow(d.getDay())) {
        const prev = shParts(d).ymd;
        zt = await getPool('ZT', prev);
        if (zt.length > 0) break;
      }
      d.setDate(d.getDate() - 1);
    }
  }
  const effectiveDay = zt.length && zt[0] ? day : day; // 池接口按日期取，无需再判
  const [zb, dt] = await Promise.all([getPool('ZB', day), getPool('DT', day)]);
  let prevZt = [];
  const prevDay = prevTradingDay(day);
  try {
    prevZt = await getPool('ZT', prevDay);
    if (prevZt.length === 0) prevZt = [];
  } catch {
    prevZt = [];
  }
  // 涨停原因归类：题材词典关键词匹配 名称+行业（免费数据下的归因近似，盘前决策/复盘归因用）
  const tagThemes = (stock) => {
    const text = String(stock.name || '') + ' ' + String(stock.industry || '');
    const ind = String(stock.industry || '');
    const tags = [];
    for (const [theme, words] of Object.entries(THEME_WORDS || {})) {
      if (words.some((w) => text.includes(w)) || text.includes(theme)) { tags.push(theme); continue; }
      // 行业与主题名有 2 字以上重叠也算（如「房地产开发」↔「地产基建」共享「地产」）
      if (ind.length >= 2 && theme.length >= 2) {
        for (let i = 0; i + 2 <= ind.length; i++) {
          if (theme.includes(ind.slice(i, i + 2))) { tags.push(theme); break; }
        }
      }
    }
    return tags.slice(0, 3);
  };
  const withThemes = (rows) => (rows || []).map((x) => ({ ...x, themes: tagThemes(x) }));
  state.tradingDay = day;
  state.pools = { zt: withThemes(zt), zb: withThemes(zb), dt: withThemes(dt), prevZt: withThemes(prevZt), prevDate: prevDay };
  // 几天几板（2026-11-06 天梯优化）：用本地 K 线统计每只涨停股最近一段的涨停分布，
  // 输出「N连板」或「D天M板」——短线辨识核心（3天2板 与 3连板 完全不同）。
  // 涨停判定阈值按代码分档：30/68=20cm、其余=10cm（ST 少见于涨停池，忽略 ±5% 特例）。
  const limRatio = (code) => (/^(30|68)/.test(code) ? 1.195 : 1.093);
  const boardsOf = (code) => {
    const bars = historyState.bars[code];
    if (!bars || bars.length < 4) return null;
    const lim = limRatio(code);
    const isLim = (i) => i > 0 && bars[i][2] > 0 && bars[i - 1][2] > 0 && bars[i][2] / bars[i - 1][2] >= lim;
    const L = bars.length - 1; // 今日索引（今日在涨停池内）
    if (!isLim(L)) return null;
    let boards = 1, startIdx = L;
    for (let i = L - 1; i >= 0 && L - i <= 10; i--) {
      if (isLim(i)) { boards++; startIdx = i; } else break;
    }
    // 连续连板不足 2 板时，向前多看几日找「D天M板」形态（M≤5）
    let M = boards, D = L - startIdx + 1;
    if (boards < 2) {
      M = boards; startIdx = L;
      for (let i = L - 1; i >= 0 && L - i <= 10 && M < 5; i--) {
        if (isLim(i)) { M++; startIdx = i; }
      }
      D = L - startIdx + 1;
      if (M < 2) return '首板';
    }
    return D === M ? M + '连板' : D + '天' + M + '板';
  };
  for (const x of state.pools.zt) { try { x.daysBoards = boardsOf(x.code) || '—'; } catch (e) { x.daysBoards = 'ERR:' + e.message; } }
  // 异动空间实算（2026-11-08 参考同花顺「异动提醒」，核心逻辑抽到 yidong.js 共享）：
  // 每票 dev10/dev30 + trigGain（距触发涨幅%）+ trigPrice（触发价）+ trigRule（10日100%/30日200% 哪条先到）。
  // 全市场扫 + 触发持久化 + 监管期推导 → state.yidong（/api/yidong + 跨模块标注 map）。
  const liveNow = marketPhase() === 'open' || marketPhase() === 'auction_end'; // 休市时 x.pct 是上一交易日涨幅，传进去会重复计段
  for (const x of [...state.pools.zt, ...state.pools.zb]) { try { Object.assign(x, yidongOf(x.code, liveNow ? x.pct : null, x.price) || {}); } catch { x.dev10 = null; } }
  for (const x of state.pools.prevZt) { try { Object.assign(x, yidongOf(x.code) || {}); } catch { x.dev10 = null; } }
  try {
    const liveNow = marketPhase() === 'open' || marketPhase() === 'auction_end'; // 休市时 x.pct 是上一交易日涨幅，传进去会重复计段
    // 可转债：covmap 拿清单 → 触发转债日线下载（一次性）→ covAllRank 拿实时行情喂异动扫描
    let bondRows = [];
    try {
      console.log('[bond] covmap 开始…');
      const covmap = await getCovMap();
      const bondCodes = Object.values(covmap).map((v) => v.code).filter(Boolean);
      console.log('[bond] covmap 条数', Object.keys(covmap).length, '转债代码', bondCodes.length);
      if (bondCodes.length) {
        ensureBondHistoryStarted(() => bondCodes);
        bondRows = await covAllRank(covmap).catch((e) => { console.log('[bond] covAllRank fail', e.message); return []; });
        console.log('[bond] 行情行数', bondRows.length);
      }
    } catch (e) { console.log('[bond] 链路失败', e.message); }
    state.yidong = buildYidong(state.marketSweep?.rows || [], liveNow, bondRows);
    state.bondRows = bondRows;
  } catch (e) { console.log('[yidong] build fail:', e.message); }
  return state.pools;
}

// ---------- 情绪标签 ----------
function emotionLabel(zt, zhaRate, maxLianban) {
  if (zt >= 100 && zhaRate < 0.25 && maxLianban >= 5) return '亢奋';
  if (zt >= 60 && zhaRate < 0.3) return '活跃';
  if (zt >= 30) return '一般';
  if (zt >= 12) return '偏冷';
  return '冰点';
}

// ---------- 开仓环境评分卡（0-100，初始启发式权重，后续做成可调） ----------
function envScore({ advancers, decliners, ztCount, dtCount, zhaRate, maxLianban, amountDeltaPct, premiumAvg }) {
  const parts = [];
  const add = (name, weight, score, note) => parts.push({ name, weight, score, note });

  // 1. 大盘趋势 25
  let trend;
  const adv = advancers ?? 0, dec = decliners ?? 0;
  if (adv + dec > 0) {
    const breadth = adv / (adv + dec);
    if (breadth >= 0.6) trend = 25;
    else if (breadth >= 0.5) trend = 18;
    else if (breadth >= 0.4) trend = 12;
    else trend = 5;
    add('涨跌广度', 25, trend, `上涨占比 ${(breadth * 100).toFixed(0)}%`);
  } else add('涨跌广度', 25, 12, '无数据，取中性');

  // 2. 量能 20
  let vol;
  if (amountDeltaPct == null) { vol = 10; add('量能', 20, vol, '昨日基准待生成'); }
  else if (amountDeltaPct >= 5) { vol = 20; add('量能', 20, vol, `放量 ${amountDeltaPct.toFixed(1)}%`); }
  else if (amountDeltaPct >= 0) { vol = 14; add('量能', 20, vol, `温和 ${amountDeltaPct.toFixed(1)}%`); }
  else if (amountDeltaPct >= -10) { vol = 8; add('量能', 20, vol, `缩量 ${amountDeltaPct.toFixed(1)}%`); }
  else { vol = 3; add('量能', 20, vol, `大幅缩量 ${amountDeltaPct.toFixed(1)}%`); }

  // 3. 赚钱效应 25（涨停数+炸板率）
  let eff;
  if (ztCount >= 80 && zhaRate != null && zhaRate < 0.25) eff = 25;
  else if (ztCount >= 50 && zhaRate != null && zhaRate < 0.3) eff = 18;
  else if (ztCount >= 30) eff = 12;
  else if (ztCount >= 12) eff = 6;
  else eff = 2;
  if (dtCount > ztCount && dtCount >= 10) eff = Math.min(eff, 5); // 跌停多于涨停，强制降档
  add('赚钱效应', 25, eff, `涨停 ${ztCount} · 跌停 ${dtCount} · 炸板率 ${zhaRate != null ? (zhaRate * 100).toFixed(0) + '%' : '-'}`);

  // 4. 连板高度 15
  let height;
  if (maxLianban >= 5) height = 15;
  else if (maxLianban === 4) height = 12;
  else if (maxLianban === 3) height = 9;
  else if (maxLianban === 2) height = 6;
  else height = 3;
  add('空间高度', 15, height, `最高 ${maxLianban || 0} 板`);

  // 5. 昨日涨停溢价 15
  let prem;
  if (premiumAvg == null) { prem = 8; add('昨日溢价', 15, prem, '待今日开盘验证'); }
  else if (premiumAvg >= 2) { prem = 15; add('昨日溢价', 15, prem, `平均溢价 +${premiumAvg.toFixed(2)}%`); }
  else if (premiumAvg >= 0) { prem = 9; add('昨日溢价', 15, prem, `平均溢价 ${premiumAvg.toFixed(2)}%`); }
  else if (premiumAvg >= -2) { prem = 4; add('昨日溢价', 15, prem, `平均溢价 ${premiumAvg.toFixed(2)}%`); }
  else { prem = 0; add('昨日溢价', 15, prem, `平均溢价 ${premiumAvg.toFixed(2)}% 亏钱效应`); }

  const total = Math.round(parts.reduce((s, p) => s + p.score, 0));
  let label, advice;
  if (total >= 75) { label = '重仓出击'; advice = '情绪与趋势共振，可上主线龙头，注意分歧日兑现'; }
  else if (total >= 50) { label = '轻仓试错'; advice = '环境尚可，控制仓位打首板或低吸，不追高位板'; }
  else if (total >= 30) { label = '只看低吸'; advice = '偏弱环境，仅做强势股缩量回踩低吸，不打板'; }
  else { label = '空仓观望'; advice = '亏钱效应明显，空仓等冰点后修复信号'; }
  // level 供竞价结论 / 机会榜 / 决策引擎共用，口径与 label 一一对应。
  // 此前 tick.env 没有 level，auctionverdict.js 与 opportunity.js 只能报「大盘环境数据未就绪」。
  const level = total >= 75 ? 'hot' : total >= 50 ? 'warm' : total >= 30 ? 'cool' : 'freeze';
  return { total, label, advice, level, parts };
}

// ---------- 昨日涨停溢价 & 晋级率 ----------
function computePremium(sweepRows, prevZt) {
  if (!sweepRows || !prevZt?.length) return null;
  const map = new Map(sweepRows.rows.map((r) => [r.code, r.pct]));
  const pcts = [];
  for (const z of prevZt) {
    const p = map.get(z.code);
    if (Number.isFinite(p)) pcts.push(p);
  }
  if (pcts.length < 5) return null;
  const sorted = [...pcts].sort((a, b) => a - b);
  const avg = pcts.reduce((a, b) => a + b, 0) / pcts.length;
  const median = sorted[Math.floor(sorted.length / 2)];
  const redRate = pcts.filter((p) => p > 0).length / pcts.length;
  return {
    count: pcts.length, avg: +avg.toFixed(2), median: +median.toFixed(2),
    redRate: +(redRate * 100).toFixed(0),
  };
}

function computeJinji(pools) {
  const { zt, prevZt } = pools;
  if (!prevZt?.length || !zt?.length) return [];
  const todayMap = new Map(zt.map((z) => [z.code, z.lianban || 1]));
  const res = [];
  for (let h = 1; h <= 5; h++) {
    const pool = prevZt.filter((z) => (z.lianban || 1) === h);
    if (!pool.length) continue;
    const promoted = pool.filter((z) => (todayMap.get(z.code) || 0) === h + 1).length;
    res.push({ from: h, to: h + 1, num: promoted, den: pool.length, rate: +((promoted / pool.length) * 100).toFixed(0) });
  }
  return res;
}

// ---------- 情绪快照 ----------
export async function refreshTick() {
  state.stats.tickRuns++;
  const [idxRes, gainRes, vrRes, amtRes] = await Promise.all([
    getIndices(),
    getRank('f3'),
    getRank('f10'),
    getRank('f6'),
  ]);
  const indices = idxRes.data;
  const sh = indices.find((i) => i.code === '000001');
  const sz = indices.find((i) => i.code === '399001');
  const sum = (a, b) => (Number.isFinite(a) && Number.isFinite(b) ? a + b : Number.isFinite(a) ? a : Number.isFinite(b) ? b : null);
  const amount2m = sum(sh?.amount, sz?.amount);

  let advancers = sum(sh?.advancers, sz?.advancers);
  let decliners = sum(sh?.decliners, sz?.decliners);
  let flat = sum(sh?.flat, sz?.flat);
  const sweep = state.marketSweep;
  if (advancers == null && sweep && Date.now() - sweep.updatedAt < 5 * 60_000) {
    advancers = sweep.advancers;
    decliners = sweep.decliners;
    flat = sweep.flat;
  }

  const { zt, zb } = state.pools;
  const ztCount = zt.length;
  const zbCount = zb.length;
  const zhaRate = ztCount + zbCount > 0 ? zbCount / (ztCount + zbCount) : null;
  const maxLianban = zt.reduce((m, x) => Math.max(m, x.lianban || 1), 0);
  const dist = {};
  for (const x of zt) {
    const n = Math.min(x.lianban || 1, 10);
    dist[n] = (dist[n] || 0) + 1;
  }

  const premium = computePremium(sweep, state.pools.prevZt);
  const jinji = computeJinji(state.pools);

  // 涨跌分布 13 档（全市场扫描新鲜时计算）
  let dist13 = null;
  if (sweep && Date.now() - sweep.updatedAt < 10 * 60_000) {
    const buckets = [
      ['跌停附近', (p) => p <= -9.7], ['跌7-10', (p) => p > -9.7 && p <= -7], ['跌5-7', (p) => p > -7 && p <= -5],
      ['跌3-5', (p) => p > -5 && p <= -3], ['跌1-3', (p) => p > -3 && p <= -1], ['微跌', (p) => p > -1 && p < 0],
      ['平盘', (p) => p === 0], ['微涨', (p) => p > 0 && p < 1], ['涨1-3', (p) => p >= 1 && p < 3],
      ['涨3-5', (p) => p >= 3 && p < 5], ['涨5-7', (p) => p >= 5 && p < 7], ['涨7-10', (p) => p >= 7 && p < 9.7],
      ['涨停附近', (p) => p >= 9.7],
    ];
    dist13 = buckets.map(([label, fn]) => ({ label, count: sweep.rows.filter((r) => Number.isFinite(r.pct) && fn(r.pct)).length }));
  }

  // 昨日涨停股今日表现明细（溢价明细）
  let premiumDetail = null;
  if (sweep && state.pools.prevZt?.length) {
    const map = new Map(sweep.rows.map((r) => [r.code, r]));
    premiumDetail = state.pools.prevZt
      .map((z) => {
        const r = map.get(z.code);
        return r ? { code: z.code, name: z.name, lianban: z.lianban || 1, pct: r.pct, price: r.price } : null;
      })
      .filter(Boolean)
      .sort((a, b) => b.pct - a.pct);
  }

  // ARMS（TRIN）市场宽度：(上涨家数/下跌家数) ÷ (上涨成交额/下跌成交额)
  // 依赖全市场扫描的涨/跌成交额，扫描超过 10 分钟视为不新鲜则不出数；
  // 任一列为 0（如全红/全绿）时比值无意义，置 null。
  let arms = null;
  if (
    sweep && Date.now() - sweep.updatedAt < 10 * 60_000 &&
    advancers > 0 && decliners > 0 && sweep.advAmount > 0 && sweep.decAmount > 0
  ) {
    arms = +((advancers / decliners) / (sweep.advAmount / sweep.decAmount)).toFixed(2);
  }

  const env = envScore({
    advancers, decliners, ztCount,
    dtCount: state.pools.dt.length,
    zhaRate, maxLianban,
    amountDeltaPct: state.prevAmount && amount2m > 0 ? (amount2m / state.prevAmount - 1) * 100 : null,
    premiumAvg: premium ? premium.avg : null,
  });

  // 情绪周期定位（统一从 emotion.js 取，与复盘页/盘前页/计划卡同源）
  const cycle = cycleStage({ ztCount, dtCount: state.pools.dt.length, zhaRate, maxLianban, premium });

  const emotionScoreVal = emotionScore({ ztCount, zhaRate, maxLianban, premium, advancers, decliners });
  const { minutes, dow } = shParts();
  if (amount2m > 0 && isTradingDow(dow) && minutes >= 905) saveDaily(state.tradingDay, amount2m);
  if (state.tradingDay && isTradingDow(dow) && minutes >= 905) saveEmotion(state.tradingDay, emotionScoreVal, cycle.stage);
  const amtStats = amountStats();
  // 黄白线：黄线 = 全市场平均涨跌幅（等权/小盘情绪），白线 = 三大指数平均涨跌（加权/大盘）
  const sweepRows = sweep?.rows || [];
  const yellowLine = sweepRows.length > 100
    ? +(sweepRows.reduce((a2, r) => a2 + (Number(r.pct) || 0), 0) / sweepRows.length).toFixed(2)
    : null;
  const idxPcts = indices.filter((i) => i.pct != null);
  const whiteLine = idxPcts.length ? +(idxPcts.reduce((a2, i) => a2 + i.pct, 0) / idxPcts.length).toFixed(2) : null;
  // 冰点反转监控：情绪低温（≤25 分）即亮灯，叠加地量（较20日均 ≤-15%）为历史级冰点
  const amtVs20 = amtStats?.avg20 && amount2m > 0 ? +((amount2m / amtStats.avg20 - 1) * 100).toFixed(1) : null;
  let iceAlert = null;
  if (emotionScoreVal <= 25) {
    iceAlert = amtVs20 != null && amtVs20 <= -15
      ? { level: 'extreme', score: emotionScoreVal, msg: '历史级冰点：情绪 ' + emotionScoreVal + ' 分 + 成交额较 20 日均 ' + amtVs20 + '%。盯启动信号：首板增多 + 昨日溢价转正 + 地量后爆量' }
      : { level: 'normal', score: emotionScoreVal, msg: '情绪冰点区（' + emotionScoreVal + ' 分）：观望或极小仓，等溢价转正' };
  }

  state.tick = {
    phase: marketPhase(),
    tradingDay: state.tradingDay,
    indices,
    amount2m,
    prevAmount: state.prevAmount,
    amountDeltaPct: state.prevAmount && amount2m > 0 ? (amount2m / state.prevAmount - 1) * 100 : null,
    // 量能评估（同花顺范式）：多周期均额对比 + 盘中预测全天成交额
    amountAvg5: amtStats?.avg5 ?? null,
    amountAvg20: amtStats?.avg20 ?? null,
    amountAvg60: amtStats?.avg60 ?? null,
    amountAvgSamples: amtStats?.samples ?? 0,
    amountVsAvg20: amtStats?.avg20 && amount2m > 0 ? +((amount2m / amtStats.avg20 - 1) * 100).toFixed(1) : null,
    amountForecast: (() => {
      if (!(amount2m > 0)) return null;
      const { minutes, dow } = shParts();
      // 仅交易日盘中有效：周末/收盘后/开盘前都不做外推（否则会把收盘额当成预测额）
      if (!isTradingDow(dow) || minutes < 600 || minutes >= 900) return null;
      // 交易分钟：9:30-11:30(120) + 13:00-15:00(120) = 240 分钟，按已走时长线性外推
      let elapsed = 0;
      if (minutes > 570) elapsed += Math.min(minutes, 690) - 570;
      if (minutes > 780) elapsed += Math.min(minutes, 900) - 780;
      if (elapsed < 30) return null;
      return Math.round((amount2m / elapsed) * 240);
    })(),
    advancers, decliners, flat,
    arms, armsInfo: armsLabel(arms),
    ztCount,
    dtCount: state.pools.dt.length,
    zbCount,
    zhaRate,
    maxLianban,
    lianbanDist: dist,
    emotionLabel: emotionLabel(ztCount, zhaRate ?? 0, maxLianban),
    emotionScore: emotionScoreVal,
    cycleStage: cycle.stage,
    cycleDesc: cycle.desc,
    cyclePlaybook: cycle.playbook,
    premium, jinji, env, dist13, premiumDetail,
    gainers: gainRes.data,
    volRatio: vrRes.data,
    amountTop: amtRes.data,
    volRankDegraded: vrRes.degraded,
    sourceFallback: vrRes.degraded || !!state.marketSweepFresh,
    yellowLine,
    whiteLine,
    iceAlert,
    updatedAt: Date.now(),
    tradingDay: state.tradingDay,
  };
  runAlertEngine(state, marketPhase()).catch(() => {}); // 预警引擎失败不影响行情；传时段做布防闸门
  runDiscipline(state, marketPhase()).catch(() => {});   // 纪律引擎：失败不影响行情；传时段做布防闸门
  return state.tick;
}

// ---------- 全市场扫描（常开：交易时段 5 分钟一轮，收盘 30 分钟一轮） ----------
let sweepInFlight = false;
export async function runSweep() {
  if (sweepInFlight) return;
  sweepInFlight = true;
  try {
    const phase = marketPhase();
    const prevCount = state.marketSweep?.rows?.length || 0;
    // 竞价窗（9:15-9:30）必须用东财：新浪 getHQNodeData 竞价期间 changepercent 恒为 0，
    // 整个竞价雷达会空转并把 0 候选写进存档（2026-11-05 9:24 实测踩坑）；东财 9:15 起就有真实撮合价/额
    let snap = null;
    if (phase === 'auction' || phase === 'auction_end') {
      snap = await emFullSweep().catch((e) => {
        console.warn('[sweep] 东财竞价扫描失败 → 回退新浪', e.message);
        return null;
      });
    }
    if (!snap) snap = await sinaFullSweep();
    // 空数据防污染：非竞价时段拿到"全场 0 涨 0 跌"快照（盘前重置/源故障）时丢弃，
    // 保留上一份有效快照（否则 9:05-9:15 的预演数据会被清零；竞价窗由东财扫描接管，不适用此保护）
    const allFlat = snap.rows.length > 100 && snap.advancers === 0 && snap.decliners === 0;
    if (allFlat && phase !== 'auction' && phase !== 'auction_end' && state.marketSweep) {
      console.warn('[sweep] 快照全平（盘前重置/源故障），保留旧快照不覆盖');
      return;
    }
    state.marketSweep = snap;
    if (prevCount === 0) console.log('[sweep] 首次全市场快照：', state.marketSweep.total, '只');
    // 竞价快照·时间驱动采集（渐进存档 + 9:25 定稿 + 结论定格）：此前整条链挂在 /api/auction
    // 请求上，没人开雷达页 → 定稿缺席 → 全天预演口径，"竞价涨幅"列=盘中实时涨幅（11-12 全天错）。
    try { auctionSnapshotTick(phase); } catch { /* 采集失败不影响行情 */ }
    // 竞价三点采样（9:20/9:24/9:25）：复用本轮快照，零额外请求；供 navisfint 漏斗 ①② 判定
    try { recordAuctionSample(state.marketSweep); } catch { /* 采样失败不影响行情 */ }
    // 统一避雷名单刷新（业绩暴雷 + 新闻风险词）：拿到全市场快照后才能建 股名→代码 映射
    try { refreshRiskGate(state).catch(() => {}); } catch { /* 避雷刷新失败不影响行情 */ }
    // 异动检测：每轮全市场快照与上一轮对比，覆盖全部 5000+ 只并落盘供复盘
    // 注意 sweep 间隔约 15~20 秒（交易时段 5 分钟一轮），所以 event.intervalMs 是真实间隔，
    // 前端不要写成"3 秒急拉"这种不准确描述
    detectAnomaly(state.marketSweep?.rows, state.pools);
  } catch (e) {
    console.error('[sweep]', e.message);
  } finally {
    sweepInFlight = false;
  }
}

Object.defineProperty(state, 'marketSweepFresh', {
  get() {
    return state.marketSweep && Date.now() - state.marketSweep.updatedAt < 5 * 60_000;
  },
});

// 情绪温度计历史：每日一个 {day, score, stage}，供百分位走势使用
const EMOTION_FILE = path.join(DATA_DIR, 'emotion-history.json');

// ── 竞价快照·时间驱动采集（2026-11-13）──
// 竞价窗(9:20-9:30)内每轮 sweep（30 秒一轮）顺带扫描+落盘：auction 阶段渐进存档、
// auction_end 阶段定稿并定格竞价结论（verdict/strategies 与 /api/auction 定稿同口径）。
let auctionTickDay = '';
function auctionSnapshotTick(phase) {
  // 只在竞价窗内执行（11-13 凌晨实测踩坑：无 phase 门控时，closed 阶段的 sweep 也进来，
  // 把"昨日涨幅模拟高开"的 preview 档写进存档，污染次日量能中位数基准）
  if (phase !== 'auction' && phase !== 'auction_end') return;
  const day = state.tradingDay;
  if (!day) return;
  if (phase === 'auction_end' && auctionTickDay === day) return; // 当天已定稿，不再动
  const bj = new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai' });
  const mins = Number(bj.slice(11, 13)) * 60 + Number(bj.slice(14, 16));
  if (phase === 'auction' && mins < 9 * 60 + 20) return; // 9:20 前源仍在返回昨日收盘价，存了就是坏档
  if (!state.marketSweep || !(state.marketSweep.rows || []).length) return;
  auctionScan(state.marketSweep, state.pools, phase, {})
    .then((fresh) => {
      if (!fresh || !(fresh.rows || []).length) return;
      const payload = { date: day, savedAt: Date.now(), mode: fresh.mode, rows: fresh.rows.map((r) => ({ ...r })), directions: fresh.directions };
      if (phase === 'auction_end') {
        // 结论一并定格（无人开页面也有 9:25 竞价结论；index.js 请求路径的定稿/懒冻结与此互为冗余）
        try { payload.verdict = { ...buildAuctionVerdict(state, payload, day), frozenAt: Date.now() }; } catch { /* 不阻塞定稿 */ }
        try { payload.strategies = buildAuctionStrategies(state, payload); } catch { /* 同上 */ }
        auctionTickDay = day;
        console.log('[auction] 定稿(定时器)', day, '·', fresh.rows.length, '只 · 结论已定格');
      }
      saveAuctionSnapshot(day, payload, true);
    })
    .catch(() => { /* 采集失败下一轮 sweep 再试 */ });
}

function saveEmotion(day, score, stage) {
  try {
    let hist = [];
    if (fs.existsSync(EMOTION_FILE)) {
      const j = JSON.parse(fs.readFileSync(EMOTION_FILE, 'utf8'));
      hist = Array.isArray(j.history) ? j.history : [];
    }
    const idx = hist.findIndex((x) => x.day === day);
    if (idx >= 0) { hist[idx].score = score; hist[idx].stage = stage; }
    else hist.push({ day, score, stage });
    hist.sort((a, b) => a.day.localeCompare(b.day));
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(EMOTION_FILE, JSON.stringify({ history: hist.slice(-120) }, null, 1));
  } catch { /* 落盘失败不影响行情 */ }
}

/** 情绪温度计每日百分位：近 window 天每天的分数在全部历史中的百分位 */
export function emotionTrend(window = 250, minSamples = 5) {
  try {
    const j = JSON.parse(fs.readFileSync(EMOTION_FILE, 'utf8'));
    const hist = Array.isArray(j.history) ? j.history : [];
    if (hist.length < minSamples) return null;
    const sorted = hist.map((x) => x.score).sort((a, b) => a - b);
    const pctOf = (v) => {
      let lo = 0, hi = sorted.length;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (sorted[mid] < v) lo = mid + 1; else hi = mid; }
      return +((lo / sorted.length) * 100).toFixed(1);
    };
    const win = hist.slice(-window);
    return {
      points: win.map((x) => [x.day, pctOf(x.score)]),
      scorePoints: win.map((x) => [x.day, x.score]),
      windowStart: win[0].day,
      windowEnd: win[win.length - 1].day,
      refSamples: sorted.length,
      current: hist[hist.length - 1],
    };
  } catch { return null; }
}

// 读取近 60 个交易日成交额历史 → 多周期均额（量能评估用）
function amountStats() {
  try {
    const cur = JSON.parse(fs.readFileSync(DAILY_FILE, 'utf8'));
    const hist = Array.isArray(cur.history) ? cur.history : [];
    if (!hist.length) return null;
    const avg = (n) => {
      const w = hist.slice(-n);
      return w.length ? Math.round(w.reduce((a, x) => a + x.amount, 0) / w.length) : null;
    };
    return { avg5: avg(5), avg20: avg(20), avg60: avg(60), samples: hist.length };
  } catch {
    return null;
  }
}

function saveDaily(day, amount) {
  try {
    let cur = {};
    if (fs.existsSync(DAILY_FILE)) cur = JSON.parse(fs.readFileSync(DAILY_FILE, 'utf8'));
    // 近 60 个交易日历史（同一天重复写入取较大值；量能评估的均额/对比靠它）
    let hist = Array.isArray(cur.history) ? cur.history : [];
    // 兼容老文件：没有 history 就用现有的 lastFullDay/amount 播种第一天
    if (!hist.length && cur.lastFullDay && cur.amount) hist = [{ day: cur.lastFullDay, amount: cur.amount }];
    const idx = hist.findIndex((x) => x.day === day);
    if (idx >= 0) {
      if (amount > hist[idx].amount) hist[idx].amount = amount;
    } else {
      hist.push({ day, amount });
    }
    hist.sort((a, b) => a.day.localeCompare(b.day));
    const trimmed = hist.slice(-60);
    if (cur.lastFullDay === day && cur.amount) {
      if (amount > cur.amount) {
        cur.amount = amount;
        fs.writeFileSync(DAILY_FILE, JSON.stringify({ ...cur, history: trimmed }));
      }
      return;
    }
    if (cur.lastFullDay !== day && cur.amount) state.prevAmount = cur.amount;
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(DAILY_FILE, JSON.stringify({ lastFullDay: day, amount, history: trimmed }));
  } catch {
    /* 落盘失败不影响行情 */
  }
}

export function loadDaily() {
  try {
    const cur = JSON.parse(fs.readFileSync(DAILY_FILE, 'utf8'));
    if (cur.lastFullDay && cur.amount) {
      const { ymd, dow } = shParts();
      if (cur.lastFullDay !== ymd && isTradingDow(dow)) state.prevAmount = cur.amount;
    }
  } catch {
    /* 无历史文件 */
  }
}

// ---------- 调度（间隔触发 + 防重入：任何一次卡死/异常都不会拖死后续轮询） ----------
function phaseIntervals() {
  const phase = marketPhase();
  if (phase === 'closed') return { tick: 60_000, pools: 300_000, sweep: 30 * 60_000 };
  // 竞价窗（9:15-9:30）数据保鲜：竞价金额随时间累积，5 分钟一轮会错过整个竞价
  // （东财 clist 扫描 ~25-35 秒一轮，30 秒间隔可保证竞价雷达 10 分钟内有 ~15 个数据点）
  if (phase === 'auction' || phase === 'auction_end') return { tick: 3_000, pools: 10_000, sweep: 30_000 };
  return { tick: 3_000, pools: 10_000, sweep: 5 * 60_000 };
}

export function startScheduler(broadcast) {
  loadDaily();
  loadIndustryMap();
  let poolsLoaded = false;
  let historyKicked = false;
  let tickBusy = false;
  let poolsBusy = false;

  async function tickOnce() {
    if (tickBusy) return;
    if (marketPhase() === 'closed' && state.tick && Date.now() - state.tick.updatedAt < 55_000) return; // 收盘降频
    tickBusy = true;
    try {
      await refreshTick();
      if (!poolsLoaded) await refreshPools();
      state.stats.lastTickAt = Date.now();
      state.updatedAt = Date.now();
      broadcast('tick', state.tick);
    } catch (e) {
      console.error('[tick]', e.message); state.stats.lastTickErr = e.message;
    } finally {
      tickBusy = false;
    }
  }

  async function poolsOnce() {
    if (poolsBusy) return;
    poolsBusy = true;
    try {
      await refreshPools();
      poolsLoaded = true;
      broadcast('pools', state.pools);
    } catch (e) {
      console.error('[pools]', e.message);
    } finally {
      poolsBusy = false;
    }
  }

  let sweepBusy = false;
  let lastSweepTry = 0;
  async function sweepOnce() {
    if (sweepBusy) return;
    if (state.marketSweep && Date.now() - state.marketSweep.updatedAt < phaseIntervals().sweep - 500) return;
    // 竞价窗放宽尝试间隔（东财全量扫描本身 ~25-35 秒，inFlight 防重入；5 分钟间隔会错过竞价）
    const minGap = (marketPhase() === 'auction' || marketPhase() === 'auction_end') ? 25_000 : 110_000;
    if (Date.now() - lastSweepTry < minGap) return;
    lastSweepTry = Date.now();
    sweepBusy = true;
    try {
      await runSweep();
      if (!historyKicked && state.marketSweep) {
        historyKicked = true;
        ensureHistoryStarted(() => { const fromMap = Object.keys(industryState.map || {}); if (fromMap.length > 1000) return fromMap; return state.marketSweep ? state.marketSweep.rows.map((r) => r.code) : null; });
        ensureIndustryMapStarted();
      }
    } finally {
      sweepBusy = false;
    }
  }

  async function reviewOnce() {
    try {
      // 复盘定稿成功 → 手机推一条「明日应对」档位（未写档返回 null，不推）
      const savedReviewAction = saveReviewIfNeeded(state, marketPhase());
      if (savedReviewAction) sendPush({ title: '📖 今日复盘已定稿', body: '明日应对：' + savedReviewAction, priority: 'critical' }).catch(() => {});
      // 存当日ETF分钟快照：明日盘中放量对比的「昨日同刻」基准
      if (rm >= 905 && rm < 1200) saveMinuteSnapshot(state.tradingDay).catch(() => {});
      // E1：周期性刷新舆论词频 / 板块涨幅，供 buildReview 的明日主线推演同步读取
      //      （buildReview 是同步函数，不能自己 await，所以由这里预取缓存）
      if (Date.now() - lastForecastRefresh > 5 * 60_000) {
        lastForecastRefresh = Date.now();
        try { state.sectors = await getSectorBoard(); } catch { /* 可选数据 */ }
        // 先拉板块再算词频：题材热度与板块实时涨幅联动（getSentiment 里 join）
        try { state.sentiment = await getSentiment(state.sectors); } catch { /* 可选数据 */ }
      }
      // 9:25-9:30 竞价定稿：无论页面是否打开，自动落盘当日竞价雷达。
      // 空存档不算"已存"（竞价源故障时段会先写出 0 只的坏档，必须允许真实数据覆盖）；
      // 扫描结果为空时也绝不落盘——空档会把 9:25 冻结锁死在空数据上（2026-11-05 踩坑）
      const ph = marketPhase();
      if (ph === 'auction_end' && state.tradingDay && state.marketSweep) {
        const existing = getAuctionByDate(state.tradingDay);
        if (!existing || !(existing.rows || []).length) {
          const a = await auctionScan(state.marketSweep, state.pools, ph, { lhbCodes: new Set() });
          if (a.rows.length > 0) {
            saveAuctionSnapshot(state.tradingDay, {
              date: state.tradingDay, savedAt: Date.now(), mode: a.mode,
              rows: a.rows.map((r) => ({ ...r })), directions: a.directions,
            }, true);
          }
        }
      }
      // 涨停天梯每日存档（2026-11-06）：收盘后落一份当日梯队，供前端日期回看
      // 窗口含午夜后半小时（00:00-00:30 补当天存档；此时 tradingDay 仍是前一交易日）
      if ((rm >= 905 || rm < 60) && state.tradingDay && (state.pools.zt.length || state.pools.zb.length)) {
        try {
          const ztDir = path.join(__dirname, '..', 'data', 'ztpool');
          fs.mkdirSync(ztDir, { recursive: true });
          const ztFile = path.join(ztDir, state.tradingDay + '.json');
          if (!fs.existsSync(ztFile)) {
            fs.writeFileSync(ztFile, JSON.stringify({ date: state.tradingDay, savedAt: Date.now(), zt: state.pools.zt, zb: state.pools.zb, prevDate: state.pools.prevDate }));
            console.log('[ztpool] 梯队存档', state.tradingDay, '·', state.pools.zt.length, '只');
          }
        } catch { /* 存档失败不影响 */ }
      }
      // 收盘后回填竞价快照的收盘涨幅
      const { minutes: rm, dow: rd } = shParts();
      if (isTradingDow(rd) && rm >= 905 && state.marketSweep && state.tradingDay) {
        const ztSet = new Set(state.pools.zt.map((z) => z.code));
        const closeMap = new Map(state.marketSweep.rows.map((r) => [r.code, { pct: r.pct, sealed: ztSet.has(r.code) }]));
        updateAuctionCloses(state.tradingDay, closeMap);
      }
      // 云端同步：交易时段每 5 分钟把最新数据推到 GitHub Pages（电脑开着即自动）
      const now = Date.now();
      const { minutes, dow } = shParts();
      const inSession = isTradingDow(dow) && ((minutes >= 550 && minutes <= 900) || minutes >= 905);
      if (inSession && now - lastCloudPush > 5 * 60_000) {
        lastCloudPush = now;
        const { execFile } = await import('node:child_process');
        const script = path.join(__dirname, '..', 'scripts', 'push-cloud.mjs');
        execFile(process.execPath, [script], { cwd: path.join(__dirname, '..'), timeout: 120_000 }, (err, so) => {
          if (err) console.error('[cloud]', String(err.message).split('\n')[0]);
          else console.log('[cloud]', String(so).trim().split('\n').at(-1));
        });
      }
    } catch { /* 不影响行情 */ }
  }

  let lastCloudPush = 0;
  let lastForecastRefresh = 0;

  // 盘前决策快照（4 个关键节点，2026-11-06 用户定稿）：9:15 竞价开局 / 9:25 竞价定稿 /
  // 10:00 首盘半小时 / 10:30 早盘确认。30 秒轮询只在目标分钟内真正抓取（每节点命中
  // 1-2 次，decisionlog 同档覆盖保留最新），其余时间不做任何网络请求。
  const DECISION_SLOTS = [555, 565, 600, 630];
  let decisionBusy = false;
  async function decisionOnce() {
    if (decisionBusy) return;
    const { minutes, dow, ymd } = shParts();
    if (!DECISION_SLOTS.includes(minutes)) return;
    decisionBusy = true;
    try {
      let us = [];
      let global = [];
      try { us = await getUSStocks(); } catch { /* 可选字段 */ }
      try { global = await getGlobal(); } catch { /* 可选字段 */ }
      captureDecision(state, { us, global }, { date: ymd, minutes, dow });
    } catch { /* 快照失败不影响行情 */ } finally {
      decisionBusy = false;
    }
  }

  // 全部用 setInterval：回调抛错或单次挂起都不会终止后续调度
  setInterval(() => { tickOnce(); }, phaseIntervals().tick);
  setInterval(() => { poolsOnce(); }, 10_000);
  setInterval(() => { sweepOnce(); }, 15_000);
  setInterval(() => { reviewOnce(); }, 60_000);
  setInterval(() => { decisionOnce(); }, 30_000);
  // 国家队份额缓存每日自动更新（2026-11-07）：启动 20 秒后拉一次，之后每 2 小时一轮；
  // 参考站 Actions 20:00 出数 → 当晚 20-24 点的轮询必然命中；更新后后台重算 natflow 并低优先级推送
  const syncShares = async () => {
    try {
      const r = await refreshSharesCache();
      if (r && r.updated) {
        buildNatFlow(true).catch(() => {});
        // 2026-11-11 用户要求「ETF 一律不再推送」：国家队宽基ETF份额更新通知一并静音（看板数据照常重算）
      }
    } catch { /* 同步失败下轮再试 */ }
  };
  setTimeout(syncShares, 20_000);
  setInterval(syncShares, 2 * 3600_000);
  // ETF 作战盘中调度（2026-11-09）：60s 一轮，热 /api/etfops 缓存 + 新买入信号推 Bark（etfops.js 内部节流）
  setInterval(async () => {
    try {
      const ph = marketPhase();
      const { minutes: _m2 } = shParts();
      if (ph === 'open' || ph === 'auction_end') await buildEtfops(state);
      // 自选竞价可买判定：9:25-9:30 竞价定稿后评估自选作战卡（一天一次）
      if (ph === 'auction_end') await buildWatchAuctionAlert(state).catch(() => {});
      // 可转债追击：盘中新封板正股 → 对应转债 T+0 即时提醒（映射内，一天每票一次）
      if (ph === 'open' || ph === 'auction_end') await covPushCheck(state).catch(() => {});
      // 可转债追击 P1：映射内正股炸板 → 转债兑现/离场提醒（open 时段，一天每票一次）
      if (ph === 'open') await covZhaCheck(state).catch(() => {});
      // 竞价三剑客：9:25-9:30 竞价定稿后选三只（一天一次）
      if (ph === 'auction_end') await auctionPick3(state).catch(() => {});
      // 尾盘选股：14:40-15:00 窗口生成 Top3 + 推送（一天一次，文件幂等）
      if (ph === 'open' && _m2 >= 880 && _m2 <= 900) await buildTailpick(state, { push: true }).catch(() => {});
      // 明日观察单：15:05 收盘复盘后生成（一天一次，文件幂等）
      if (_m2 >= 905 || (ph === 'closed' && _m2 >= 60)) await buildTomorrowWatch(state).catch(() => {});
      // LOF 套利（2026-11-13 集成）：份额Δ/净值/行情日刷 + 14:45 精选推送（文件幂等）+ T+2 回填
      await lofmonTick(state).catch(() => {});
    } catch { /* 失败下轮再试 */ }
  }, 60_000);
  // 宽基ETF盘中放量监控（2026-11-07）：5 分钟一轮，基准=昨日同刻累计/线性外推，
  // 避开开盘/午盘失真窗（etfflow.js 内部处理）；倍数≥2 推送，≥3 critical
  setInterval(async () => {
    try {
      const ph = marketPhase();
      if (ph !== 'open' && ph !== 'auction_end') return;
      // 2026-11 用户要求：宽基ETF不再推送通知；runBigAmountCheck 仍记录 bigEventsRing 供页面「分时脉冲流水」展示，仅停 sendPush
      await runBigAmountCheck().catch(() => null);
    } catch { /* 放量监控失败不影响行情 */ }
  }, 5 * 60_000);
  // 大单监控：竞价+盘中每 30 秒一轮（分钟量能推断，事件流进 alerts 引擎）
  setInterval(() => {
    const ph = marketPhase();
    if (ph === 'auction' || ph === 'auction_end' || ph === 'open') {
      runBigOrderScan(state).catch(() => {});
    }
  }, 30_000);
  // 板块轮动快照：交易时段每 10 分钟一档（60 秒轮询按档位去重，换档即存）
  let lastSectorSlot = -1;
  setInterval(() => {
    const { minutes, dow, ymd } = shParts();
    const slot = Math.floor(minutes / 10);
    if (slot === lastSectorSlot) return;
    lastSectorSlot = slot;
    (async () => {
      try {
        const sectors = await getSectorBoard();
        captureSectorSnapshot(sectors, { date: ymd, minutes, dow });
      } catch { /* 板块源失败下档重试 */ }
    })();
  }, 60_000);

  // 看门狗：交易时段数据停滞 >3 分钟 → 强制重刷；连续 3 次失败 → 进程自尽（启动脚本自动拉起）
  let staleStrikes = 0;
  setInterval(() => {
    const phase = marketPhase();
    if (phase === 'closed') { staleStrikes = 0; return; }
    const age = (state._lastTickWall === state.tick?.updatedAt && state._lastTickSeenAt != null) ? 999999999 : (state.tick ? Date.now() - state.tick.updatedAt : Infinity);
    if (age > 180_000) {
      staleStrikes++;
      console.error(`[watchdog] 数据停滞 ${Math.round(age / 1000)}s (${staleStrikes}/3) → 强制重刷`);
      runSweep().then(() => refreshTick()).catch(() => {});
      if (staleStrikes >= 3) {
        console.error('[watchdog] 复苏失败，进程自尽等待重启');
        process.exit(1);
      }
    } else {
      staleStrikes = 0;
    }
    state._lastTickWall = state.tick?.updatedAt;
    state._lastTickSeenAt = Date.now();
  }, 90_000);
}
