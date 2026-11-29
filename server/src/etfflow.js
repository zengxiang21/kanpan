// ETF 资金看板数据层（2026-11-07 参考机构看板重建）：
// 16 只国家队宽基 ETF 的「日度成交份额」全景（腾讯源，夜间可用，可回溯 800 交易日）+
// 放量日标记（成交份额 > 前20日中位×1.8）+ 沪深300 叠加。
// 口径说明：参考站的「申赎口径净流入」来自 Choice 付费数据；免费替代 = 成交份额口径
// （ETF 是 T+0 申赎，成交量≈份额流转，护盘日同样暴增）+ f84 份额日度快照积累 + gmbd 季度锚点。
import { fetchGBK } from './em.js';
import { ETF_BASKET } from './nationaletf.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DAILY_CACHE = path.join(__dirname, '..', 'data', 'etfflow-daily.json');

const txSym = (code) => (/^(5|6|9)/.test(String(code)) ? 'sh' : 'sz') + code;

// 日K（2026-11-07）：主源新浪（夜间可用，volume 单位股→亿份）；备源腾讯（白天 WAF 拦截时不用）
async function fetchTxDaily(symbol, days) {
  try {
    const url = 'https://quotes.sina.cn/cn/api/json_v2.php/CN_MarketDataService.getKLineData?symbol=' + symbol + '&scale=240&ma=no&datalen=' + days;
    const d = JSON.parse(await fetchGBK(url, { Referer: 'https://finance.sina.com.cn/' }, 12000));
    if (!Array.isArray(d) || !d.length) throw new Error('空K线');
    const out = [];
    for (let i = 1; i < d.length; i++) {
      const close = +d[i].close;
      const prev = +d[i - 1].close;
      out.push({ date: d[i].day, close, volYi: +((+d[i].volume) / 1e8).toFixed(2), pct: prev > 0 ? +(((close - prev) / prev) * 100).toFixed(2) : null });
    }
    return out;
  } catch {
    const url = 'https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=' + symbol + ',day,,,' + days + ',qfq';
    const d = JSON.parse(await fetchGBK(url, { Referer: 'https://gu.qq.com/', 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126.0' }, 9000));
    const node = d?.data?.[symbol];
    const raw = node?.qfqday || node?.day;
    if (!Array.isArray(raw) || !raw.length) throw new Error('空K线');
    const out = [];
    for (let i = 1; i < raw.length; i++) {
      const close = +raw[i][2];
      const prev = +raw[i - 1][2];
      out.push({ date: raw[i][0], close, volYi: +((+raw[i][5] * 100) / 1e8).toFixed(2), pct: prev > 0 ? +(((close - prev) / prev) * 100).toFixed(2) : null });
    }
    return out;
  }
}

// 日度全景：篮子合计成交份额序列（每只一次请求）+ 放量日标记（滚动 20 日中位 × 1.8）
export async function buildEtfFlowDaily(days = 800) {
  let cached = null;
  try { cached = JSON.parse(fs.readFileSync(DAILY_CACHE, 'utf8')); } catch { /* 无缓存 */ }
  let perCode = null, idxBars = null;
  try {
    perCode = await Promise.all(ETF_BASKET.map((e) => fetchTxDaily(txSym(e.code), days).catch(() => [])));
    idxBars = await fetchTxDaily('sh000300', days).catch(() => []);
    if (!perCode.every((p) => p.length)) throw new Error('部分ETF拉取为空');
  } catch {
    if (cached) return { ...cached, cached: true };
    return { daily: [], perEtf: ETF_BASKET.map((e) => ({ code: e.code, name: e.name, group: e.group })), cached: false };
  }
  const byDate = new Map();
  for (const bars of perCode) {
    for (const b of bars) {
      if (!byDate.has(b.date)) byDate.set(b.date, { date: b.date, volYi: 0 });
      byDate.get(b.date).volYi = +((byDate.get(b.date).volYi || 0) + b.volYi).toFixed(2);
    }
  }
  const idxMap = new Map(idxBars.map((b) => [b.date, b]));
  const daily = [...byDate.values()]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((g) => {
      const idx = idxMap.get(g.date) || null;
      return {
        date: g.date,
        volYi: g.volYi,
        idxPct: idx ? idx.pct : null,
        idxClose: idx ? idx.close : null,
      };
    });
  // 放量日标记：成交份额 > 前20日中位 × 1.8（滚动窗口）
  const vols = daily.map((d) => d.volYi);
  for (let i = 0; i < daily.length; i++) {
    const win = vols.slice(Math.max(0, i - 20), i);
    const med = win.length >= 5 ? [...win].sort((a, b) => a - b)[Math.floor(win.length / 2)] : null;
    daily[i].surge = !!med && daily[i].volYi > med * 1.8;
  }
  const out = { daily, perEtf: ETF_BASKET.map((e) => ({ code: e.code, name: e.name, group: e.group })) };
  try { fs.writeFileSync(DAILY_CACHE, JSON.stringify(out)); } catch { /* 忽略 */ }
  return out;
}

// 盘中分钟观测：16 只 ETF 当日分钟成交份额合计
// 2026-11-13 修：原单一腾讯分时源 web.ifzq.gtimg.cn/appstock/app/minute/query 已返回
// HTTP 501 反爬页，buildEtfFlowMinute 恒返回 null。改主源为新浪 1 分钟 K（volume 单位股），
// 腾讯降为兜底。新浪字段 day="YYYY-MM-DD HH:MM:SS" / volume(每分钟独立量，非累计)。
async function fetchSinaMinute(symbol) {
  const url = 'https://quotes.sina.cn/cn/api/json_v2.php/CN_MarketDataService.getKLineData?symbol=' + symbol + '&scale=1&ma=no&datalen=240';
  const d = JSON.parse(await fetchGBK(url, { Referer: 'https://finance.sina.com.cn/' }, 12000));
  if (!Array.isArray(d) || !d.length) throw new Error('空分时');
  // 只取当日（datalen=240 会跨日）
  const lastDay = String(d[d.length - 1]?.day || '').slice(0, 10);
  const sameDay = lastDay ? d.filter((b) => String(b.day || '').startsWith(lastDay)) : d;
  const out = [];
  for (const b of sameDay) {
    const vol = Math.max(0, Math.round(+b.volume || 0));
    if (!vol) continue;
    const hm = String(b.day || '').slice(11, 16);
    if (!/^\d{2}:\d{2}$/.test(hm)) continue;
    const price = +(+b.close).toFixed(3);
    const volYi = +(vol / 1e8).toFixed(4);
    const amtYi = +((vol * (price || 0)) / 1e8).toFixed(4);
    out.push({ time: hm, volYi, amtYi, price });
  }
  if (!out.length) throw new Error('空分时');
  return out;
}

/** 腾讯分时（兜底源，2026-11-13 起返回 501 反爬页） */
async function fetchTxMinute(symbol) {
  const url = 'https://web.ifzq.gtimg.cn/appstock/app/minute/query?code=' + symbol;
  const d = JSON.parse(await fetchGBK(url, { Referer: 'https://gu.qq.com/', 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' }, 12000));
  const raw = d?.data?.[symbol]?.data?.data || [];
  const out = [];
  for (const row of raw) {
    // 行格式 "0930 12.30 1234 ..."：时间 价格 累计成交量(手)
    const parts = String(row).split(/\s+/);
    if (parts.length < 3) continue;
    const hm = parts[0].replace(/^(\d{2})(\d{2})$/, '$1:$2');
    const cumVol = +parts[2];
    if (!Number.isFinite(cumVol)) continue;
    out.push({ time: hm, cumVol, price: +parts[1] });
  }
  const withDelta = [];
  for (let i = 1; i < out.length; i++) {
    const volYi = +(((out[i].cumVol - out[i - 1].cumVol) * 100) / 1e8).toFixed(4);
    const price = out[i].price;
    withDelta.push({ time: out[i].time, volYi, amtYi: +(volYi * (price || 0)).toFixed(4), price });
  }
  return withDelta;
}

/** 取单只 ETF 分钟序列：新浪优先，腾讯兜底 */
async function fetchMinuteAny(symbol) {
  try { return await fetchSinaMinute(symbol); } catch { /* 落到腾讯 */ }
  return fetchTxMinute(symbol);
}

// 统一用成交额（亿元）聚合，避免与日度成交额(亿元)跨单位相除导致放量倍数失真
export async function buildEtfFlowMinute() {
  const results = await Promise.all(ETF_BASKET.map((e) => fetchMinuteAny(txSym(e.code)).catch(() => null)));
  const byTime = new Map();
  let okCount = 0;
  for (const mins of results) {
    if (!mins) continue;
    okCount++;
    for (const p of mins) {
      const cur = byTime.get(p.time) || 0;
      byTime.set(p.time, cur + (p.amtYi != null ? p.amtYi : p.volYi * (p.price || 1)));
    }
  }
  if (!okCount) return null;
  const times = [...byTime.keys()].sort();
  const bars = times.map((t) => +byTime.get(t).toFixed(3));
  return { count: okCount, times, bars, unit: 'amtYi' };
}

// ---------- 盘中放量监控（2026-11-07 用户需求：宽基盘中放量提醒，避开开盘/午盘失真窗） ----------
const MINUTE_SNAP = path.join(__dirname, "..", "data", "etf-minute-snap.json");
let lastSurgePushAt = 0;

// 收盘后存当日分钟序列（单位：亿元；供次日同刻对比基准）；15:05 由调度器调用
export function saveMinuteSnapshot(date) {
  return buildEtfFlowMinute().then((m) => {
    if (!m || !m.times.length) return null;
    const payload = { date, unit: 'amtYi', savedAt: Date.now(), times: m.times, barsYi: m.bars, totalYi: +m.bars.reduce((a, b) => a + b, 0).toFixed(1) };
    fs.writeFileSync(MINUTE_SNAP, JSON.stringify(payload));
    return payload;
  }).catch(() => null);
}

function loadLatestMinuteSnapshot(excludeDate) {
  try {
    const d = JSON.parse(fs.readFileSync(MINUTE_SNAP, "utf8"));
    if (!d || d.unit !== 'amtYi' || !Array.isArray(d.times) || !d.times.length) return null;
    if (excludeDate && d.date === excludeDate) return null;
    if (d.savedAt && Date.now() - d.savedAt > 7 * 86400_000) return null;
    return d;
  } catch { return null; }
}

// 计算某快照截至 mins 分钟的累计成交额（修复旧版误取单分钟 barsYi[i] 当累计值的 Bug）
function cumSnapUntil(snap, mins) {
  if (!snap?.times?.length || !snap?.barsYi?.length) return null;
  let sum = 0;
  for (let i = 0; i < snap.times.length; i++) {
    const [h, m] = snap.times[i].split(":").map(Number);
    if (h * 60 + m <= mins) sum += Number(snap.barsYi[i]) || 0;
    else break;
  }
  return sum > 0 ? +sum.toFixed(1) : null;
}

// 盘中放量检查（交易时段 5 分钟一轮）：
//   失真窗跳过：9:30-9:40、13:00-13:10 开盘脉冲不评估（用户洞察：开盘/午盘数据失真）
//   基准 = 昨日同刻累计（分钟快照，单位亿元）或 昨日全天成交额×线性进度（同为亿元）
//   倍数 ≥ 2 → 推送「宽基ETF盘中放量」（节流 30 分钟）；附沪深300方向判定护盘/出货
export async function runIntradaySurgeCheck(yestTotalYi) {
  const now = new Date(new Date().getTime() + 8 * 3600 * 1000);
  const mins = now.getUTCHours() * 60 + now.getUTCMinutes();
  const dow = now.getUTCDay();
  if (dow === 0 || dow === 6) return null;
  if (mins >= 690 && mins < 780) return null; // 午休
  if (mins < 570 || mins >= 900) return null; // 非盘中
  if ((mins >= 570 && mins < 580) || (mins >= 780 && mins < 790)) return null; // 开盘/午盘失真窗
  const openMins = mins <= 690 ? mins - 570 : mins - 570 - 90;
  const today = await buildEtfFlowMinute().catch(() => null);
  if (!today || !today.times.length) return null;
  const cumTodayYi = +today.bars.reduce((a, b) => a + b, 0).toFixed(1);
  if (cumTodayYi <= 0) return null;
  const todayStr = now.toISOString().slice(0, 10).replace(/-/g, "");
  const yestSnap = loadLatestMinuteSnapshot(todayStr);
  let baseYi = cumSnapUntil(yestSnap, mins);
  if (baseYi == null && yestTotalYi != null) baseYi = +(yestTotalYi * (openMins / 240)).toFixed(1);
  if (!baseYi || baseYi <= 0) return null;
  const mult = +(cumTodayYi / baseYi).toFixed(2);
  return { cumTodayYi, baseYi, mult, openMins };
}

// ---------- 大额放量申购检测（2026-11-07 用户需求：普通放量可能是假的，要判断"大额"放量）----------
// 双门槛过滤假信号：① 相对倍数 ≥2×（窗口额 vs 该 ETF 20日日均额×进度）② 绝对额 ≥1 亿/窗口。
// 只看相对倍数，小 ETF 从 0.3 亿放量到 0.8 亿也会触发（噪音）；只看绝对额，尾盘惯性大单天天触发。
const BIG_WINDOW_YI = 1.0;          // 窗口绝对额门槛（亿元）
const BIG_REL_MULT = 2.0;           // 相对倍数门槛
const BIG_COOLDOWN_MS = 45 * 60_000; // 同一 ETF 冷却 45 分钟（仅约束推送；页面流水全量记录）
let bigCooldown = new Map();        // code → 上次推送 ts
let bigWindow = null;               // { date, min } 上一检测窗口起点（分钟数）
const bigEventsRing = [];           // 分时脉冲流水（页面展示用，重启清空，上限 30 条）
export async function getAmountBaseline() { // 导出仅为可测性

  // 每 ETF 20日日均成交额（亿元），6 小时内存缓存；新浪日K（volYi 亿份 × close 元）
  if (!getAmountBaseline.map || Date.now() - getAmountBaseline.at > 6 * 3600_000) {
    const map = new Map();
    await Promise.all(ETF_BASKET.map(async (e) => {
      try {
        const bars = await fetchTxDaily(txSym(e.code), 30).catch(() => []);
        const amts = bars.slice(-21, -1).map((b) => b.volYi * b.close).filter((v) => v > 0);
        if (amts.length >= 5) map.set(e.code, [...amts].sort((a, b) => a - b)[Math.floor(amts.length / 2)]);
      } catch { /* 单只失败跳过 */ }
    }));
    if (map.size) { getAmountBaseline.map = map; getAmountBaseline.at = Date.now(); }
  }
  return getAmountBaseline.map || new Map();
}

export async function fetchPerEtfMinutes() { // 导出仅为可测性
  const results = await Promise.all(ETF_BASKET.map(async (e) => {
    try {
      const deltas = await fetchMinuteAny(txSym(e.code));
      return { code: e.code, name: e.name, deltas };
    } catch { return null; }
  }));
  return results.filter(Boolean);
}

// 每 5 分钟由 state.js 调用（与放量监控同轮）。返回 {events, cumTodayYi}
export async function runBigAmountCheck() {
  const now = new Date(new Date().getTime() + 8 * 3600 * 1000);
  const mins = now.getUTCHours() * 60 + now.getUTCMinutes();
  const dow = now.getUTCDay();
  if (dow === 0 || dow === 6) return null;
  if (mins >= 690 && mins < 780) return null; // 午休
  if (mins < 570 || mins >= 900) return null;
  if ((mins >= 570 && mins < 580) || (mins >= 780 && mins < 790)) return null; // 开盘/午盘失真窗
  const todayStr = now.toISOString().slice(0, 10).replace(/-/g, "");
  if (!bigWindow || bigWindow.date !== todayStr) bigWindow = { date: todayStr, min: null };
  const windowMins = bigWindow.min != null ? Math.min(30, Math.max(1, mins - bigWindow.min)) : 5;
  const hmFromMin = (m) => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');

  const [etfs, base] = await Promise.all([fetchPerEtfMinutes(), getAmountBaseline()]);
  const events = [];
  let cumTodayYi = 0;
  for (const etf of etfs) {
    const ds = etf.deltas;
    if (!ds.length) continue;
    const price = ds.at(-1).price || 0;
    // 当日累计成交额（亿份×元 ≈ 亿元）
    cumTodayYi += ds.reduce((a, d) => a + d.volYi * (d.price || price), 0);
    // 窗口增量：time > 上轮检测分钟
    const winMin0 = bigWindow.min != null ? bigWindow.min : mins - windowMins;
    const winDelta = ds.filter((d) => { const [h, m] = d.time.split(':').map(Number); return h * 60 + m > winMin0 && h * 60 + m <= mins; });
    if (!winDelta.length || !price) continue;
    const winAmountYi = winDelta.reduce((a, d) => a + d.volYi * (d.price || price), 0);
    const med = base.get(etf.code);
    if (!med) continue;
    const relMult = +(winAmountYi / (med * windowMins / 240)).toFixed(1);
    if (winAmountYi >= BIG_WINDOW_YI && relMult >= BIG_REL_MULT) {
      const cdUntil = bigCooldown.get(etf.code) || 0;
      const pushable = Date.now() > cdUntil;
      if (pushable) bigCooldown.set(etf.code, Date.now() + BIG_COOLDOWN_MS);
      const dayPct = ds[0].price ? +(((price / ds[0].price) - 1) * 100).toFixed(2) : null;
      const ev = { code: etf.code, name: etf.name, winYi: +winAmountYi.toFixed(2), relMult, price, dayPct, windowMins, at: hmFromMin(mins), pushable, ts: Date.now() };
      events.push(ev);
      bigEventsRing.push(ev); // 页面「分时脉冲流水」全量记录
      if (bigEventsRing.length > 30) bigEventsRing.shift();
    }
  }
  bigWindow = { date: todayStr, min: mins };
  cumTodayYi = +cumTodayYi.toFixed(1);
  events.sort((a, b) => b.winYi - a.winYi);
  return { events, cumTodayYi, windowMins };
}

// 盘中实时快照（页面面板数据源，60 秒缓存）：放量倍数 + 脉冲流水 + 定调
export async function buildIntradaySnapshot() {
  const now = new Date(new Date().getTime() + 8 * 3600 * 1000);
  const mins = now.getUTCHours() * 60 + now.getUTCMinutes();
  const dow = now.getUTCDay();
  const phase = (dow === 0 || dow === 6 || mins < 570 || mins >= 900) ? 'closed' : (mins >= 690 && mins < 780) ? 'lunch' : 'open';
  const hm = String(Math.floor(mins / 60)).padStart(2, '0') + ':' + String(mins % 60).padStart(2, '0');
  const minute = await buildEtfFlowMinute().catch(() => null);
  const cumYi = minute ? +minute.bars.reduce((a, b) => a + b, 0).toFixed(1) : 0;
  // 基准：昨日同刻分钟累计（亿元） → 昨日全天成交额线性外推（亿元，与 cumYi 同口径）
  const todayStr = now.toISOString().slice(0, 10).replace(/-/g, "");
  const yestSnap = loadLatestMinuteSnapshot(todayStr);
  let baseYi = null, baseMode = null;
  if (yestSnap) {
    const refMins = phase === 'closed' ? 900 : mins;
    const best = cumSnapUntil(yestSnap, refMins);
    if (best > 0) { baseYi = best; baseMode = phase === 'closed' ? '上日全天' : '昨日同刻'; }
  }
  if (baseYi == null) {
    let yestTotal = null;
    try {
      const nat = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'nationaletf.json'), 'utf8'));
      const ds = Object.keys(nat.days || {}).sort();
      // 收盘后对比倒数第 2 天（避免拿今天比今天=1.00x）；盘中对比最近一天
      const refIdx = phase === 'closed' && ds.length >= 2 ? ds.length - 2 : ds.length - 1;
      if (refIdx >= 0) {
        const ld = nat.days[ds[refIdx]];
        let tv = ld.turnoverYi ?? ld.turnover;
        if (tv != null && tv > 100000) tv = +(tv / 1e8).toFixed(1);
        yestTotal = tv;
      }
    } catch { /* 无存档 */ }
    if (yestTotal) {
      if (phase === 'open') {
        const openMins = mins <= 690 ? mins - 570 : mins - 570 - 90;
        baseYi = +(yestTotal * (Math.max(1, openMins) / 240)).toFixed(1);
        baseMode = '线性外推';
      } else {
        baseYi = +Number(yestTotal).toFixed(1);
        baseMode = '上日全天';
      }
    }
  }
  const mult = baseYi ? +(cumYi / baseYi).toFixed(2) : null;
  // 分时序列（页面画图用）：今日每分钟成交额 + 昨日同刻对齐序列
  let yestBars = null;
  if (yestSnap && yestSnap.times.length && minute) {
    const yMap = new Map(yestSnap.times.map((t, i) => [t, yestSnap.barsYi[i]]));
    yestBars = minute.times.map((t) => yMap.get(t) ?? null);
  }
  return {
    phase, time: hm, cumYi, baseYi, baseMode, mult,
    etfCount: minute?.count || 0,
    times: minute?.times || [],
    bars: minute?.bars || [],
    yestBars,
    events: bigEventsRing.slice(-12).reverse(),
    snapDate: yestSnap?.date || null,
  };
}