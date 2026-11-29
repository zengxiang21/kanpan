// 异动提醒核心模块（参考交易所《异常交易实时监控细则》与同花顺「异动提醒」三段式）
// 规则线：10个交易日收盘价格涨幅偏离值累计达到+100%、30个交易日累计达到+200%
// 口径校准（2026-11-26）：
//   1. 严格扣减对应基准指数同期累计涨幅（深主板/深转债=深证A指399107，沪主板/沪转债=上证A指000002，创业板=创业板综399102，科创板=科创50 000688）；
//   2. 修正盘后/休市少算1天及未并入当日收盘价的偏差；
//   3. 同步近10个自然日历史过线记录与交易所「严重异常波动」官方公告 → 已进严重异动票归入 triggered（监管期内），不再误列为「距触发」。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { historyState } from './history.js';
import { fetchGBK } from './em.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TRIG_FILE = path.join(__dirname, '..', 'data', 'yidong-triggered.json');
const MANUAL_FILE = path.join(__dirname, '..', 'data', 'yidong-manual.json');
const ANN_FILE = path.join(__dirname, '..', 'data', 'yidong-announcements.json');
const BENCH_FILE = path.join(__dirname, '..', 'data', 'yidong-benchmarks.json');
const NAMES_FILE = path.join(__dirname, '..', 'data', 'yidong-names.json');

const validName = (nm) => typeof nm === 'string' && nm.trim().length > 0 && !/^\d{6}$/.test(nm.trim());
let stockNameCache = {};
let namesDirty = false;
let namesFetching = false;
let namesLastSavedAt = 0;
try {
  const rawNames = JSON.parse(fs.readFileSync(NAMES_FILE, 'utf8'));
  if (rawNames && typeof rawNames === 'object') stockNameCache = rawNames;
} catch { /* 首次运行 */ }

function saveNameCache(force = false) {
  if (!namesDirty) return;
  if (!force && Date.now() - namesLastSavedAt < 60_000) return;
  try {
    fs.mkdirSync(path.dirname(NAMES_FILE), { recursive: true });
    fs.writeFileSync(NAMES_FILE, JSON.stringify(stockNameCache));
    namesDirty = false;
    namesLastSavedAt = Date.now();
  } catch { /* 忽略 */ }
}

function sinaSymOf(code) {
  const s = String(code || '').trim();
  if (/^(6|11|5)/.test(s)) return 'sh' + s;
  if (/^(8|4|92)/.test(s)) return 'bj' + s;
  return 'sz' + s;
}

// 批量向新浪行情补齐缺失的股票简称（单次请求 <150ms），落盘持久缓存并就地回填
function resolveMissingNames(items) {
  if (namesFetching || !items?.length) return;
  const codes = [...new Set(items.map((x) => String(x.code)).filter((c) => /^\d{6}$/.test(c) && !validName(stockNameCache[c])))];
  if (!codes.length) return;
  namesFetching = true;
  (async () => {
    try {
      const syms = codes.slice(0, 80).map(sinaSymOf).join(',');
      const txt = await fetchGBK(`https://hq.sinajs.cn/list=${syms}`, { Referer: 'https://finance.sina.com.cn/' }, 6000);
      let hit = 0;
      for (const line of String(txt || '').split('\n')) {
        const m = line.match(/hq_str_(?:sh|sz|bj)(\d{6})="([^"]+)"/);
        if (!m) continue;
        const code = m[1];
        const nm = String(m[2].split(',')[0] || '').trim();
        if (validName(nm)) {
          stockNameCache[code] = nm;
          namesDirty = true;
          hit++;
        }
      }
      if (hit > 0) {
        for (const x of items) {
          const nm = stockNameCache[String(x.code)];
          if (validName(nm)) x.name = nm;
        }
        saveNameCache(true);
      }
    } catch { /* 补名失败下轮再试 */ }
    finally { namesFetching = false; }
  })();
}

const BENCH_SYMS = [
  { sym: 'sh000002', name: '上证A指' },
  { sym: 'sz399107', name: '深证A指' },
  { sym: 'sz399102', name: '创业板综' },
  { sym: 'sh000688', name: '科创50' },
];

let annFetching = false;
let benchFetching = false;

// 基准指数缓存：{ fetchedAt, quoteAt, map: { sym: { name, bars: [[ymd, close], ...], byDay: Map } }, latestDay, prevDay }
const benchState = {
  fetchedAt: 0,
  quoteAt: 0,
  latestDay: null,
  prevDay: null,
  map: {},
};

// 2026-11-29 性能修复：buildYidong 全市场扫描时每票都会调 shDay/addDays，
// 原实现每次走 Intl ICU（toLocaleDateString+timeZone），单次 ~100µs+，全市场每 10s 一轮 = 常驻 40%+ CPU。
// shDay 按秒记忆化；addDays 改 UTC 纯算术（同口径 YYYYMMDD 输出，无时区歧义）。
let _shDayCache = { at: 0, v: '' };
const shDay = () => {
  const now = Date.now();
  if (now - _shDayCache.at >= 60_000) {
    _shDayCache = { at: now, v: new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' }).replace(/-/g, '') };
  }
  return _shDayCache.v;
};
const normYmd = (d) => String(d || '').slice(0, 10).replace(/-/g, '');

const addDays = (ymd, n) => {
  const s = normYmd(ymd);
  if (s.length !== 8) return s;
  const t = Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8)) + n * 86_400_000;
  return new Date(t).toISOString().slice(0, 10).replace(/-/g, '');
};

function benchSymOf(code) {
  const s = String(code || '');
  if (/^68/.test(s)) return 'sh000688';
  if (/^30/.test(s)) return 'sz399102';
  if (/^(6|11)/.test(s)) return 'sh000002';
  return 'sz399107';
}

function rebuildBenchIndex() {
  let latest = null;
  let prev = null;
  for (const { sym } of BENCH_SYMS) {
    const entry = benchState.map[sym];
    if (!entry?.bars?.length) continue;
    entry.bars.sort((a, b) => a[0].localeCompare(b[0]));
    const byDay = new Map();
    for (const [d, c] of entry.bars) byDay.set(d, c);
    entry.byDay = byDay;
    const dLast = entry.bars.at(-1)?.[0];
    const dPrev = entry.bars.length >= 2 ? entry.bars.at(-2)?.[0] : null;
    if (dLast && (!latest || dLast > latest)) {
      latest = dLast;
      prev = dPrev;
    }
  }
  benchState.latestDay = latest;
  benchState.prevDay = prev;
}

// 启动时同步加载磁盘基准缓存，避免首轮扫描无指数数据
function loadBenchCache() {
  try {
    const raw = JSON.parse(fs.readFileSync(BENCH_FILE, 'utf8'));
    if (raw?.map) {
      benchState.fetchedAt = raw.fetchedAt || 0;
      benchState.map = raw.map;
      rebuildBenchIndex();
    }
  } catch { /* 首次运行 */ }
}
loadBenchCache();

function saveBenchCache() {
  try {
    fs.mkdirSync(path.dirname(BENCH_FILE), { recursive: true });
    const dump = { fetchedAt: benchState.fetchedAt, map: {} };
    for (const [sym, v] of Object.entries(benchState.map)) {
      dump.map[sym] = { name: v.name, bars: (v.bars || []).slice(-80) };
    }
    fs.writeFileSync(BENCH_FILE, JSON.stringify(dump));
  } catch { /* 忽略 */ }
}

async function fetchBenchKline(sym) {
  try {
    const u = `https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=${sym},day,,,65,qfq`;
    const j = await fetch(u, { signal: AbortSignal.timeout(9000) }).then((r) => r.json());
    const arr = j?.data?.[sym]?.day || j?.data?.[sym]?.qfqday || [];
    if (arr.length >= 20) return arr.map((b) => [normYmd(b[0]), +b[2]]).filter((b) => b[0].length === 8 && b[1] > 0);
  } catch { /* fallback sina */ }
  const u2 = `https://quotes.sina.cn/cn/api/json_v2.php/CN_MarketDataService.getKLineData?symbol=${sym}&scale=240&ma=no&datalen=65`;
  const j2 = await fetch(u2, { headers: { Referer: 'https://finance.sina.com.cn/' }, signal: AbortSignal.timeout(9000) }).then((r) => r.json());
  if (Array.isArray(j2) && j2.length >= 20) {
    return j2.map((b) => [normYmd(b.day), +b.close]).filter((b) => b[0].length === 8 && b[1] > 0);
  }
  return null;
}

async function fetchBenchLiveQuotes() {
  const list = BENCH_SYMS.map((b) => b.sym).join(',');
  const txt = await fetch(`https://hq.sinajs.cn/list=${list}`, {
    headers: { Referer: 'https://finance.sina.com.cn/', 'User-Agent': 'Mozilla/5.0' },
    signal: AbortSignal.timeout(6000),
  }).then((r) => r.text());
  const out = {};
  for (const line of txt.split('\n')) {
    const m = line.match(/hq_str_(\w+)="([^"]+)"/);
    if (!m) continue;
    const p = m[2].split(',');
    const close = +p[3];
    const day = normYmd(p[30]);
    if (day.length === 8 && Number.isFinite(close) && close > 0) {
      out[m[1]] = { day, close };
    }
  }
  return out;
}

// 刷新基准指数日K与当日最新点位（盘中最多每60秒刷一次实时点位，日K每日刷新一次）
export async function refreshBenchmarks(force = false) {
  if (benchFetching) return;
  const now = Date.now();
  const today = shDay();
  const needKline = force
    || !benchState.latestDay
    || Object.keys(benchState.map).length < BENCH_SYMS.length
    || (benchState.latestDay < today && now - benchState.fetchedAt > 10 * 60_000);
  const needQuote = force || now - benchState.quoteAt > 60_000;
  if (!needKline && !needQuote) return;
  benchFetching = true;
  try {
    if (needKline) {
      const results = await Promise.all(BENCH_SYMS.map(async ({ sym, name }) => ({ sym, name, bars: await fetchBenchKline(sym) })));
      let updated = false;
      for (const r of results) {
        if (r.bars?.length) {
          benchState.map[r.sym] = { name: r.name, bars: r.bars };
          updated = true;
        }
      }
      if (updated) benchState.fetchedAt = now;
    }
    if (needQuote) {
      try {
        const quotes = await fetchBenchLiveQuotes();
        for (const [sym, q] of Object.entries(quotes)) {
          const entry = benchState.map[sym];
          if (!entry?.bars?.length) continue;
          const last = entry.bars.at(-1);
          if (last[0] === q.day) last[1] = q.close;
          else if (q.day > last[0]) entry.bars.push([q.day, q.close]);
        }
        benchState.quoteAt = now;
      } catch { /* 实时点位失败沿用日K */ }
    }
    rebuildBenchIndex();
    if (needKline) saveBenchCache();
  } catch (e) {
    console.warn('[yidong] 基准指数刷新失败:', e.message);
  } finally {
    benchFetching = false;
  }
}

function lookupBenchClose(sym, ymd) {
  const entry = benchState.map[sym];
  if (!entry?.byDay) return null;
  const exact = entry.byDay.get(ymd);
  if (exact != null) return exact;
  // 若遇极少数日期微差，回退找不晚于 ymd 的最近交易日
  const bars = entry.bars || [];
  for (let i = bars.length - 1; i >= 0; i--) {
    if (bars[i][0] <= ymd) return bars[i][1];
  }
  return null;
}

// 加载已缓存公告（同步，用于单票/全市场判断是否已在严重异动监管期）
function loadAnnouncementsSync() {
  try { return JSON.parse(fs.readFileSync(ANN_FILE, 'utf8')) || {}; } catch { return {}; }
}

function activeSevereAnnMap(announcements, day) {
  const m = new Map();
  for (const [code, a] of Object.entries(announcements?.items || {})) {
    if (!a?.severe || !a.date) continue;
    const start = normYmd(a.date);
    const end = addDays(start, 9);
    if (day >= start && day <= end) {
      m.set(code, { ...a, code, start, end, rule: '严重异常波动(公告)', source: 'ann' });
    }
  }
  return m;
}

// 2026-11-29 性能修复：全市场每轮扫描会把每票几百根 bar 全部重新 map 一遍（normYmd+数值转换），
// 4700 只 × ~600 根 × 每 10s 一轮 ≈ 数百万次调用/分钟。此处按 bars 数组身份+长度做 WeakMap 缓存
// （K 线只在收盘增量时追加一根，长度即失效标志），尾部实时价注入前先浅拷贝，缓存不被污染。
const _seqCache = new WeakMap();
function normalizedSeries(bars) {
  let c = _seqCache.get(bars);
  if (c && c.len === bars.length) return c.seq;
  const seq = bars.map((b) => [normYmd(b[0]), +b[2]]).filter((b) => b[0].length === 8 && Number.isFinite(b[1]) && b[1] > 0);
  _seqCache.set(bars, { len: bars.length, seq });
  return seq;
}

// 构造有效收盘序列 [[ymd, close], ...]：自动对齐到最新交易日（含盘中实时价或盘后当日收盘价）
function buildEffectiveSeries(bars, livePct = null, price = null, opts = {}) {
  if (!bars || bars.length < 12) return null;
  const seq = normalizedSeries(bars).slice(); // 浅拷贝：下方可能改写尾部/追加今日，不得污染缓存
  if (seq.length < 12) return null;
  const lastDay = seq.at(-1)[0];
  const lastClose = seq.at(-1)[1];
  const benchDay = benchState.latestDay || shDay();
  const benchPrev = benchState.prevDay;
  const useQuote = opts.useQuote !== false;
  const liveNow = !!opts.liveNow;

  // 计算当日最新价：优先用直接传入的现价 price，否则由 livePct 推算
  const quotePrice = Number.isFinite(price) && price > 0
    ? price
    : (Number.isFinite(livePct) ? +(lastClose * (1 + livePct / 100)).toFixed(4) : null);

  if (lastDay === benchDay) {
    // 历史库已含今日 bar：仅盘中实时更新收盘价
    if (liveNow && quotePrice) seq[seq.length - 1] = [lastDay, quotePrice];
  } else if (useQuote && benchDay && lastDay < benchDay && quotePrice) {
    // 历史库停在上一交易日（例如盘中或收盘后尚未完成全市场日线同步），补入今日收盘/现价
    const isOneDayBehind = !benchPrev || lastDay >= benchPrev;
    if (isOneDayBehind) {
      // 防止盘前昨收重复拼接：若传入了 livePct，校验 quotePrice 与 lastClose*(1+livePct/100) 一致性
      const consistent = !Number.isFinite(livePct)
        || Math.abs(quotePrice / lastClose - (1 + livePct / 100)) < 0.025;
      if (consistent) seq.push([benchDay, quotePrice]);
    }
  }
  return seq;
}

// 计算序列中 endIdx 位置向前 n 个交易日的偏离值（严格扣基准指数）
function calcWindowDev(seq, endIdx, n, sym) {
  const baseIdx = endIdx - n;
  if (baseIdx < 0 || endIdx >= seq.length) return null;
  const [d0, c0] = seq[baseIdx];
  const [d1, c1] = seq[endIdx];
  if (!c0 || !c1) return null;
  const stockPct = (c1 / c0 - 1) * 100;
  const i0 = lookupBenchClose(sym, d0);
  const i1 = lookupBenchClose(sym, d1);
  const idxPct = (i0 && i1) ? (i1 / i0 - 1) * 100 : 0;
  const dev = stockPct - idxPct;
  return Number.isFinite(dev)
    ? { dev: +dev.toFixed(1), stockPct: +stockPct.toFixed(1), idxPct: +idxPct.toFixed(1), c0, d0, d1, i1 }
    : null;
}

function countLims(seq, code = '') {
  const tail = seq.slice(-11);
  if (tail.length < 2) return 0;
  const thresh = /^(30|68)/.test(String(code)) ? 1.193 : /^(8|4|92)/.test(String(code)) ? 1.29 : 1.093;
  let lims = 0;
  for (let i = 1; i < tail.length; i++) {
    if (tail[i - 1][1] && tail[i][1] / tail[i - 1][1] >= thresh) lims++;
  }
  return lims;
}

// 单票异动画像（已严格扣减对应基准指数涨幅，并回溯近10自然日是否已触发严重异动）
export function yidongOf(code, livePct = null, price = null, opts = {}) {
  const bars = historyState.bars[code];
  const seq = buildEffectiveSeries(bars, livePct, price, opts);
  if (!seq) return null;

  // 若个股/转债日线陈旧超过 5 个自然日且没有有效实时续接，跳过以免用陈旧K线输出错误偏离
  const latestEffDay = seq.at(-1)[0];
  if (benchState.latestDay && addDays(latestEffDay, 5) < benchState.latestDay) return null;

  const day = shDay();
  const sym = benchSymOf(code);
  const benchName = benchState.map[sym]?.name || sym;
  const endIdx = seq.length - 1;
  const pNow = seq[endIdx][1];

  const w10 = calcWindowDev(seq, endIdx, 10, sym);
  const w30 = calcWindowDev(seq, endIdx, 30, sym);
  const dev10 = w10 ? w10.dev : null;
  const dev30 = w30 ? w30.dev : null;

  // 静态触发价与距触发涨幅（假设基准指数维持当前点位）
  const cands = [];
  if (w10 && w10.dev < 100) {
    const targetP = w10.c0 * (1 + (100 + w10.idxPct) / 100);
    if (targetP > 0) cands.push({ g: (targetP / pNow - 1) * 100, price: targetP, rule: '10日100%' });
  }
  if (w30 && w30.dev < 200) {
    const targetP = w30.c0 * (1 + (200 + w30.idxPct) / 100);
    if (targetP > 0) cands.push({ g: (targetP / pNow - 1) * 100, price: targetP, rule: '30日200%' });
  }
  cands.sort((a, b) => a.g - b.g);
  const trigGain = cands.length ? +Math.max(0, cands[0].g).toFixed(1) : null;
  const trigRule = cands.length ? cands[0].rule : null;
  const trigPrice = cands.length ? +cands[0].price.toFixed(2) : null;

  // 明日滚动口径（下个交易日最早一日出窗，基期右移1根，按当前指数点位测算明日需涨多少触线）
  const candsTom = [];
  const tomCalc = (n, limit, rule) => {
    const baseTomIdx = endIdx - n + 1;
    if (baseTomIdx < 0) return;
    const [d0, c0] = seq[baseTomIdx];
    const d1 = seq[endIdx][0];
    const i0 = lookupBenchClose(sym, d0);
    const i1 = lookupBenchClose(sym, d1);
    const idxPctTom = (i0 && i1) ? (i1 / i0 - 1) * 100 : 0;
    const targetP = c0 * (1 + (limit + idxPctTom) / 100);
    if (targetP > 0) candsTom.push({ g: (targetP / pNow - 1) * 100, price: targetP, rule });
  };
  if (w10 && w10.dev < 100) tomCalc(10, 100, '10日100%');
  if (w30 && w30.dev < 200) tomCalc(30, 200, '30日200%');
  candsTom.sort((a, b) => a.g - b.g);
  const trigGainTom = candsTom.length ? +Math.max(0, candsTom[0].g).toFixed(1) : null;
  const trigRuleTom = candsTom.length ? candsTom[0].rule : null;

  // 今日在线触发
  const triggeredNow = (dev10 != null && dev10 >= 100) || (dev30 != null && dev30 >= 200);

  // 回溯近10个自然日内是否已触发过严重异动（例如昨日2026-11-25过线、今日跌停回落）
  let recentTrigger = null;
  for (let i = Math.max(10, endIdx - 9); i <= endIdx; i++) {
    const barDay = seq[i][0];
    const endWindow = addDays(barDay, 10); // 触发日次日起10自然日 ≈ barDay+10
    if (day > endWindow) continue;
    const r10 = calcWindowDev(seq, i, 10, sym);
    const r30 = calcWindowDev(seq, i, 30, sym);
    if (r10 && r10.dev >= 100) {
      recentTrigger = { date: barDay, rule: '10日偏离+100%', devAt: r10.dev, stockPct: r10.stockPct, idxPct: r10.idxPct };
    } else if (r30 && r30.dev >= 200) {
      recentTrigger = { date: barDay, rule: '30日偏离+200%', devAt: r30.dev, stockPct: r30.stockPct, idxPct: r30.idxPct };
    }
  }

  // 检查官方「严重异常波动」公告监管期（若外部已传入 severeAnnMap 则复用，否则读盘）
  const annSevere = opts.severeAnnMap
    ? opts.severeAnnMap.get(String(code)) || null
    : activeSevereAnnMap(loadAnnouncementsSync(), day).get(String(code)) || null;

  const inSevere = !!(triggeredNow || recentTrigger || annSevere);
  const severeInfo = annSevere
    ? {
        date: recentTrigger?.date || annSevere.date,
        annDate: annSevere.date,
        start: annSevere.start,
        end: annSevere.end,
        rule: recentTrigger ? `${recentTrigger.rule} · 公告确认` : annSevere.rule,
        devAt: recentTrigger?.devAt ?? (triggeredNow ? (dev10 >= 100 ? dev10 : dev30) : null),
        source: 'ann',
        title: annSevere.title,
      }
    : recentTrigger
      ? {
          date: recentTrigger.date,
          start: addDays(recentTrigger.date, 1),
          end: addDays(recentTrigger.date, 10),
          rule: recentTrigger.rule,
          devAt: recentTrigger.devAt,
          source: 'calc',
        }
      : null;

  return {
    dev10,
    dev30,
    idx10: w10?.idxPct ?? null,
    idx30: w30?.idxPct ?? null,
    bench: benchName,
    trigGain: inSevere ? null : trigGain,
    trigRule: inSevere ? (severeInfo?.rule || '已进严重异动') : trigRule,
    trigPrice: inSevere ? null : trigPrice,
    trigGainTom: inSevere ? null : trigGainTom,
    trigRuleTom: inSevere ? null : trigRuleTom,
    triggered: triggeredNow,
    inSevere,
    severeInfo,
  };
}

// 全市场扫 + 触发持久化 + 监控期推导 + 跨模块标注 map（state.refreshPools 每轮调用）
// phase: 'pre' | 'auction' | 'auction_end' | 'open' | 'lunch' | 'closed' | 'after'
export function buildYidong(sweepRows, liveNow = false, bondRows = null, phase = null) {
  const day = shDay();
  const useQuote = phase ? phase !== 'pre' : liveNow;
  const isBond = (code) => /^(11|12|13)/.test(String(code));
  const nameMap = new Map((sweepRows || []).map((r) => [r.code, r.name]));
  const priceMap = new Map((sweepRows || []).filter((r) => Number.isFinite(r.price)).map((r) => [r.code, r.price]));
  const pctMap = new Map((sweepRows || []).filter((r) => Number.isFinite(r.pct)).map((r) => [r.code, r.pct]));
  const bondName = new Map((bondRows || []).map((b) => [String(b.code), b.name]));
  const bondPrice = new Map((bondRows || []).filter((b) => Number.isFinite(b.price)).map((b) => [String(b.code), b.price]));
  const bondPct = new Map((bondRows || []).filter((b) => Number.isFinite(b.pct)).map((b) => [String(b.code), b.pct]));

  // ---------- 1. 先载入交易所公告缓存（日首轮深抓13天；盘后15:05-23:59每30分钟增量补抓当晚新公告） ----------
  let announcements = loadAnnouncementsSync();
  const saveAnn = () => {
    try { fs.mkdirSync(path.dirname(ANN_FILE), { recursive: true }); fs.writeFileSync(ANN_FILE, JSON.stringify(announcements)); } catch { /* 忽略 */ }
  };
  const nowTs = Date.now();
  const todayIso = new Date(nowTs).toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
  const bjParts = new Date(nowTs).toLocaleTimeString('en-GB', { timeZone: 'Asia/Shanghai', hour12: false }).split(':');
  const bjMin = (+bjParts[0] || 0) * 60 + (+bjParts[1] || 0);
  const annDeepDay = announcements.deepDay || (announcements.fetchedAt ? new Date(announcements.fetchedAt).toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' }) : null);
  const needDeepAnn = annDeepDay !== todayIso;
  const needEveningAnn = !needDeepAnn && bjMin >= 905 && (nowTs - (announcements.fetchedAt || 0) > 30 * 60_000);
  if ((needDeepAnn || needEveningAnn) && !annFetching) {
    annFetching = true;
    (async () => {
      try {
        const found = needDeepAnn ? {} : { ...(announcements.items || {}) };
        const cutoff = needDeepAnn ? addDays(shDay(), -13) : addDays(shDay(), -2);
        const maxPages = needDeepAnn ? 90 : 8;
        for (let p = 1; p <= maxPages; p++) {
          const u = 'https://np-anotice-stock.eastmoney.com/api/security/ann?sr=-1&page_size=100&page_index=' + p + '&ann_type=A&client_source=web';
          const j = await fetch(u, { headers: { Referer: 'https://so.eastmoney.com/', 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(12000) }).then((r2) => r2.json());
          const list = j?.data?.list || [];
          if (!list.length) break;
          let oldest = null;
          for (const a of list) {
            const d2 = normYmd(a.notice_date);
            if (d2 && (!oldest || d2 < oldest)) oldest = d2;
            if (!/异常波动/.test(a.title || '')) continue;
            const code = a.codes?.[0]?.stock_code, name = a.codes?.[0]?.short_name;
            if (!code) continue;
            const item = { code, name: name || code, title: a.title, date: d2, severe: /严重/.test(a.title) };
            // 倒序翻页：仅在新公告日期 >= 已有日期（或升级为严重异动）时覆盖
            const cur = found[code];
            if (!cur || d2 > cur.date || (d2 === cur.date && item.severe && !cur.severe)) {
              found[code] = item;
            }
          }
          if (oldest && oldest < cutoff) break;
        }
        announcements = { fetchedAt: Date.now(), deepDay: needDeepAnn ? todayIso : annDeepDay, items: found };
        saveAnn();
        console.log(`[yidong] 异动公告${needDeepAnn ? '深抓(13天)' : '盘后增量'} ${Object.keys(found).length} 只`);
      } catch (e) { console.warn('[yidong] 公告抓取失败（沿用缓存）:', e.message); }
      finally { annFetching = false; }
    })();
  }

  const severeAnnMap = activeSevereAnnMap(announcements, day);

  // 将本轮扫到的股票/转债/公告名称沉淀到本地名称词典，防止部分标的未落入 sweepRows 时显示代码号
  const rememberName = (c, n) => {
    const codeStr = String(c || '');
    if (codeStr && validName(n) && stockNameCache[codeStr] !== n.trim()) {
      stockNameCache[codeStr] = n.trim();
      namesDirty = true;
    }
  };
  for (const [c, n] of nameMap.entries()) rememberName(c, n);
  for (const [c, n] of bondName.entries()) rememberName(c, n);
  for (const [c, a] of Object.entries(announcements.items || {})) rememberName(c, a?.name);
  saveNameCache(false);

  const resolveName = (code, bond) => {
    const c = String(code);
    const n1 = bond ? bondName.get(c) : nameMap.get(c);
    if (validName(n1)) return n1.trim();
    const n2 = severeAnnMap.get(c)?.name || announcements.items?.[c]?.name;
    if (validName(n2)) return n2.trim();
    const n3 = stockNameCache[c];
    if (validName(n3)) return n3.trim();
    return '';
  };

  // ---------- 2. 全市场扫描（扣对应基准指数 + 回溯近10日过线 + 合并官方严重异动公告） ----------
  const hot = [], near = [], climb = [], triggeredNow = [];
  const triggeredCodes = new Set();

  for (const [code, bars] of Object.entries(historyState.bars || {})) {
    if (!bars || bars.length < 12) continue;
    const bond = isBond(code);
    const nm = resolveName(code, bond);
    if (/ST/i.test(nm) && !severeAnnMap.has(code)) continue;
    const pct = bond ? bondPct.get(code) : pctMap.get(code);
    const px = bond ? bondPrice.get(code) : priceMap.get(code);
    const t = yidongOf(code, useQuote ? (pct ?? null) : null, px ?? null, { liveNow, useQuote, severeAnnMap });
    if (!t || (t.dev10 == null && t.dev30 == null)) continue;
    const seq = buildEffectiveSeries(bars, useQuote ? (pct ?? null) : null, px ?? null, { liveNow, useQuote });
    const lims = seq ? countLims(seq, code) : 0;
    const base = { code, name: nm || code, kind: bond ? 'bond' : 'stock', ...t, lims };

    // 热门股偏离值榜（含已进严重异动票，便于看实时累计偏离）
    const hotDev = Math.max(t.dev10 ?? -999, (t.dev30 ?? -999) / 2);
    if (hotDev >= 35) hot.push({ ...base, hotDev: +hotDev.toFixed(1) });

    if (t.inSevere) {
      triggeredCodes.add(code);
      triggeredNow.push({
        ...base,
        triggerDate: t.severeInfo?.date || day,
        annDate: t.severeInfo?.annDate || null,
        start: t.severeInfo?.start || day,
        end: t.severeInfo?.end || addDays(day, 9),
        rule: t.severeInfo?.rule || ((t.dev10 ?? 0) >= 100 ? '10日偏离+100%' : '30日偏离+200%'),
        devAt: t.severeInfo?.devAt ?? ((t.dev10 ?? 0) >= 100 ? t.dev10 : t.dev30),
        source: t.severeInfo?.source || 'calc',
        title: t.severeInfo?.title || null,
      });
      continue;
    }

    if (t.trigGain != null && t.trigGain <= 25) near.push(base);
    else if (t.trigGainTom != null && t.trigGainTom <= 25) near.push(base);
    if (t.dev10 != null && t.dev10 >= 40 && lims <= 2) climb.push(base);
  }

  // 兜底：若官方「严重异常波动」公告票因无日线/ST等未进入上面循环，仍必须出现在「已触发严重异动」中
  for (const [code, a] of severeAnnMap.entries()) {
    if (triggeredCodes.has(code)) continue;
    triggeredCodes.add(code);
    triggeredNow.push({
      code,
      name: a.name || nameMap.get(code) || code,
      kind: isBond(code) ? 'bond' : 'stock',
      dev10: null,
      dev30: null,
      lims: 0,
      triggered: false,
      inSevere: true,
      triggerDate: a.date,
      annDate: a.date,
      start: a.start,
      end: a.end,
      rule: a.rule,
      devAt: null,
      source: 'ann',
      title: a.title,
    });
  }

  hot.sort((a, b) => b.hotDev - a.hotDev);
  near.sort((a, b) => (a.trigGain ?? a.trigGainTom ?? 999) - (b.trigGain ?? b.trigGainTom ?? 999));
  climb.sort((a, b) => (a.trigGain ?? 999) - (b.trigGain ?? 999));
  triggeredNow.sort((a, b) => String(b.triggerDate || '').localeCompare(String(a.triggerDate || '')) || (b.devAt ?? -999) - (a.devAt ?? -999));

  // ---------- 3. 触发持久化 ----------
  let trigDb = {};
  try { trigDb = JSON.parse(fs.readFileSync(TRIG_FILE, 'utf8')); } catch { /* 首次 */ }
  for (const t of triggeredNow) {
    const prev = trigDb[t.code];
    const tDate = t.triggerDate || day;
    if (!prev || String(tDate) > String(prev.date || '') || (!validName(prev.name) && validName(t.name))) {
      trigDb[t.code] = {
        code: t.code,
        name: validName(t.name) ? t.name : (validName(prev?.name) ? prev.name : t.code),
        date: prev && String(prev.date || '') > String(tDate) ? prev.date : tDate,
        rule: t.rule || ((t.dev10 ?? 0) >= 100 ? '10日偏离+100%' : '30日偏离+200%'),
        devAt: t.devAt,
        severe: true,
      };
    }
  }
  for (const [code, t] of Object.entries(trigDb)) {
    if (!validName(t.name)) {
      const rn = resolveName(code, isBond(code));
      if (validName(rn)) t.name = rn;
    }
  }
  try { fs.writeFileSync(TRIG_FILE, JSON.stringify(trigDb)); } catch { /* 忽略 */ }

  // ---------- 4. 监控期推导：严重异常波动置顶 > 手工名单 > 普通异常波动公告 ----------
  let manual = {};
  try { manual = JSON.parse(fs.readFileSync(MANUAL_FILE, 'utf8')); } catch { /* 可选 */ }
  const monitor = [], monitorHistory = [];
  const all = {};
  for (const [code, t] of Object.entries(trigDb)) {
    all[code] = { ...t, code, severe: true, source: 'calc' };
  }
  for (const [code, a] of Object.entries(announcements.items || {})) {
    const existing = all[code];
    all[code] = {
      code,
      name: a.name,
      date: a.date,
      rule: a.severe ? '严重异常波动(公告)' : '异常波动(公告)',
      source: 'ann',
      severe: !!a.severe || (existing?.severe && addDays(existing.date, 10) >= day),
      devAt: existing?.devAt ?? null,
      title: a.title,
    };
  }
  for (const [code, m] of Object.entries(manual)) all[code] = { ...m, code, source: 'manual', severe: m.severe !== false };

  for (const t of Object.values(all)) {
    const start = t.startDate || (t.source === 'ann' ? normYmd(t.date) : addDays(t.date, 1));
    const end = t.endDate || addDays(start, 9);
    const item = { ...t, start, end, active: day >= start && day <= end };
    (item.active ? monitor : monitorHistory).push(item);
  }
  const srcRank = { ann: 0, manual: 1, calc: 2 };
  monitor.sort((a, b) => (b.severe ? 1 : 0) - (a.severe ? 1 : 0)
    || (srcRank[a.source] ?? 3) - (srcRank[b.source] ?? 3)
    || String(b.date || '').localeCompare(String(a.date || '')));
  monitorHistory.sort((a, b) => String(b.end).localeCompare(String(a.end)));

  // ---------- 5. 跨模块标注 map：已进严重异动 > 临近严重异动 > 普通异动公告 > 爬升 ----------
  const yidongMap = {};
  for (const t of triggeredNow) {
    const endShort = t.end && t.end.length === 8 ? `${t.end.slice(4, 6)}-${t.end.slice(6, 8)}` : '';
    yidongMap[t.code] = { level: 'triggered', label: endShort ? `已进严重异动(至${endShort})` : '已进严重异动', cls: 'yd-severe' };
  }
  for (const t of near.slice(0, 80)) {
    const g = t.trigGain ?? t.trigGainTom;
    if (!yidongMap[t.code] && g != null) {
      yidongMap[t.code] = { level: 'near', label: `距核查差${g}%`, cls: g <= 8 ? 'yd-severe' : 'yd-warn' };
    }
  }
  for (const t of monitor) {
    if (yidongMap[t.code]) continue;
    yidongMap[t.code] = t.severe
      ? { level: 'triggered', label: `已进严重异动(至${t.end.slice(4, 6)}-${t.end.slice(6, 8)})`, cls: 'yd-severe' }
      : { level: 'monitor', label: `异动公告至${t.end.slice(4, 6)}-${t.end.slice(6, 8)}`, cls: 'yd-info' };
  }
  for (const t of climb.slice(0, 80)) {
    if (!yidongMap[t.code]) yidongMap[t.code] = { level: 'climb', label: `10日偏离${t.dev10}%`, cls: 'yd-info' };
  }

  const out = {
    day,
    benchDay: benchState.latestDay,
    near: near.slice(0, 30),
    hot: hot.slice(0, 30),
    climb: climb.slice(0, 30),
    triggered: triggeredNow.slice(0, 30),
    monitor,
    monitorHistory,
    yidongMap,
  };
  // 对极少数仍缺失简称的标的（未落入 sweep/公告缓存），异步批量向新浪补名并就地回填
  const missingItems = [...out.near, ...out.hot, ...out.climb, ...out.triggered, ...out.monitor]
    .filter((x) => !validName(x.name));
  if (missingItems.length) resolveMissingNames(missingItems);
  return out;
}
