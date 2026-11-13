// 恐慌&贪婪指数（加密货币口径，alternative.me 免费源）：外围风险偏好代理指标
// 注意：币圈恐贪 ≠ A股恐贪，但同属全球风险偏好；A股自身情绪看情绪温度计（emotionScore）
// 与 Coinglass 口径不同（算法/成分差异），数值会有出入，仅作外围参考
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { emotionTrend } from './state.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CACHE_FILE = path.join(__dirname, '..', 'data', 'fng-cache.json');
const TTL = 15 * 60_000;
let cache = { at: 0, data: null };

const TIERS = [
  { max: 24, label: '极度恐惧' },
  { max: 49, label: '恐惧' },
  { max: 55, label: '中性' },
  { max: 74, label: '贪婪' },
  { max: 100, label: '极度贪婪' },
];
const tierOf = (v) => (TIERS.find((t) => v <= t.max) || TIERS[TIERS.length - 1]).label;

async function fetchFng() {
  const r = await fetch('https://api.alternative.me/fng/?limit=0&format=json', {
    headers: { 'User-Agent': 'Mozilla/5.0' },
  });
  const j = await r.json();
  const rows = (j?.data || [])
    .map((x) => ({ day: new Date(+x.timestamp * 1000).toISOString().slice(0, 10), value: +x.value }))
    .filter((x) => x.day && Number.isFinite(x.value))
    .sort((a, b) => a.day.localeCompare(b.day));
  if (!rows.length) throw new Error('恐贪指数空响应');
  // 全历史五档分布
  const dist = {};
  for (const t of TIERS) dist[t.label] = { days: 0, pct: 0 };
  for (const r2 of rows) dist[tierOf(r2.value)].days++;
  for (const t of TIERS) dist[t.label].pct = +((dist[t.label].days / rows.length) * 100).toFixed(1);
  const now = rows[rows.length - 1];
  const prev = rows.length > 1 ? rows[rows.length - 2] : null;
  const year = rows.slice(-365);
  const allMin = rows.length ? Math.min(...rows.map((x) => x.value)) : null;
  const allMax = rows.length ? Math.max(...rows.map((x) => x.value)) : null;
  // 渲染抽样：全历史每日 ~3200 点，SVG 按 800 点等距抽样（首尾必留），形状无损、DOM 轻
  const chart = rows.length > 800
    ? (() => {
        const stride = Math.ceil(rows.length / 800);
        const out = rows.filter((_, i) => i % stride === 0);
        if (out[out.length - 1] !== rows[rows.length - 1]) out.push(rows[rows.length - 1]);
        return out;
      })()
    : rows;
  return {
    now: { ...now, tier: tierOf(now.value) },
    prev,
    delta: prev ? now.value - prev.value : null,
    yearMin: year.length ? Math.min(...year.map((x) => x.value)) : null,
    yearMax: year.length ? Math.max(...year.map((x) => x.value)) : null,
    allMin, allMax,
    dist,
    total: rows.length,
    since: rows[0].day,
    history: rows,
    chart,
    updatedAt: Date.now(),
  };
}

export async function getFng() {
  if (cache.data && Date.now() - cache.at < TTL) return cache.data;
  try {
    const data = await fetchFng();
    cache = { at: Date.now(), data };
    try {
      fs.mkdirSync(path.dirname(CACHE_FILE), { recursive: true });
      fs.writeFileSync(CACHE_FILE, JSON.stringify(data));
    } catch { /* 落盘失败不碍事 */ }
    return data;
  } catch (e) {
    // 源挂了的兜底：返回上次落盘数据（标注时间）
    try {
      if (fs.existsSync(CACHE_FILE)) {
        const stale = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'));
        stale.stale = true;
        return stale;
      }
    } catch { /* ignore */ }
    throw e;
  }
}

// ================= 美股恐惧贪婪指数（CNN 官方指数，非代理） =================
// 数据源：CNN 官网公开端点（production.dataviz.cnn.io），需浏览器头；
// 用 node fetch（undici TLS 指纹）可过其 bot 检测。成分：股价动量/强度/广度、
// 多空期权比、垃圾债需求、市场波动率(VIX)、避险需求——美股最权威的恐贪指数。
const CNN_URL = 'https://production.dataviz.cnn.io/index/fearandgreed/graphdata';
const CNN_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  Accept: 'application/json',
  Referer: 'https://www.cnn.com/markets/fear-and-greed',
};
const CNN_CACHE = { at: 0, data: null };

export async function getUsFearGreed() {
  if (CNN_CACHE.data && Date.now() - CNN_CACHE.at < TTL) return CNN_CACHE.data;
  try {
    const r = await fetch(CNN_URL, { headers: CNN_HEADERS });
    if (!r.ok) throw new Error(`CNN HTTP ${r.status}`);
    const j = await r.json();
    const cur = j?.fear_and_greed;
    const hist = (j?.fear_and_greed_historical?.data || [])
      .map((p) => ({ day: new Date(p.x).toISOString().slice(0, 10), value: +(+p.y).toFixed(1) }))
      .filter((p) => p.day && Number.isFinite(p.value))
      .sort((a, b) => a.day.localeCompare(b.day));
    if (!cur || !hist.length) throw new Error('CNN 恐贪空响应');
    const dist = {};
    for (const t of TIERS) dist[t.label] = { days: 0, pct: 0 };
    for (const p of hist) dist[tierOf(p.value)].days++;
    for (const t of TIERS) dist[t.label].pct = +((dist[t.label].days / hist.length) * 100).toFixed(1);
    const now = { value: +(+cur.score).toFixed(1), tier: ratingZh(cur.rating), date: hist[hist.length - 1].day };
    const prev = hist.length > 1 ? hist[hist.length - 2].value : null;
    const data = {
      now, prev,
      delta: prev != null ? +(now.value - prev).toFixed(1) : null,
      allMin: Math.min(...hist.map((p) => p.value)),
      allMax: Math.max(...hist.map((p) => p.value)),
      dist,
      total: hist.length,
      since: hist[0].day,
      history: hist.map((p) => [p.day, p.value]),
      chart: hist.length > 800 ? hist.filter((_, i) => i % Math.ceil(hist.length / 800) === 0) : hist,
      source: 'CNN Fear & Greed Index（官方七因子指数）',
      updatedAt: Date.now(),
    };
    CNN_CACHE.at = Date.now();
    CNN_CACHE.data = data;
    return data;
  } catch (e) {
    if (CNN_CACHE.data) return { ...CNN_CACHE.data, stale: true };
    throw e;
  }
}

// CNN 的英文评级 → 中文五档
function ratingZh(rating) {
  const m = { 'extreme fear': '极度恐惧', fear: '恐惧', neutral: '中性', greed: '贪婪', 'extreme greed': '极度贪婪' };
  return m[String(rating || '').toLowerCase()] || '中性';
}

// ================= A股恐惧贪婪指数（代理口径：用本站实时数据合成） =================
// 没有官方 A 股恐贪指数，用四个可观测因子合成 0-100（与 CNN/alternative.me 同五档）：
//   涨跌家数比 40% + 涨跌停对比 25% + 炸板率(反向) 15% + 量能环比 20%
// 走势图用情绪温度计的每日得分历史（同为 0-100 综合情绪口径）。
export function getAshareFearGreed(state) {
  const t = state?.tick || {};
  const factors = [];
  const clamp = (v) => Math.max(0, Math.min(100, v));
  let score = 50;

  const adv = t.advancers ?? null;
  const dec = t.decliners ?? null;
  const flat = t.flat ?? 0;
  let breadth = null;
  if (adv != null && dec != null && adv + dec > 0) {
    const r = adv / (adv + dec); // 0~1
    breadth = clamp(((r - 0.25) / 0.5) * 100); // 25%→0, 50%→50, 75%→100
    factors.push({ k: '涨跌家数比', v: +breadth.toFixed(0), w: 40, note: `涨 ${adv} / 跌 ${dec}` });
    score = breadth * 0.4;
  }
  const zt = t.ztCount ?? 0;
  const dt = t.dtCount ?? 0;
  let zdt = null;
  if (zt + dt > 0) {
    const r = zt / (zt + dt);
    zdt = clamp(((r - 0.3) / 0.4) * 100); // 30%→0, 50%→50, 70%→100
    factors.push({ k: '涨跌停对比', v: +zdt.toFixed(0), w: 25, note: `涨停 ${zt} / 跌停 ${dt}` });
    score += zdt * 0.25;
  } else {
    score += 50 * 0.25; // 无数据按中性
  }
  let zha = null;
  if (t.zhaRate != null) {
    zha = clamp((1 - t.zhaRate) * 100); // 炸板率 0→100, 50%→50
    factors.push({ k: '封板质量', v: +zha.toFixed(0), w: 15, note: `炸板率 ${(t.zhaRate * 100).toFixed(0)}%` });
    score += zha * 0.15;
  } else {
    score += 50 * 0.15;
  }
  let amt = null;
  if (t.amountDeltaPct != null) {
    amt = clamp(50 + t.amountDeltaPct * 2.5); // +20%→100, -20%→0
    factors.push({ k: '量能环比', v: +amt.toFixed(0), w: 20, note: `较昨同时段 ${t.amountDeltaPct > 0 ? '+' : ''}${(+t.amountDeltaPct).toFixed(1)}%` });
    score += amt * 0.2;
  } else {
    score += 50 * 0.2;
  }

  score = Math.round(score);
  // 走势：情绪温度计每日得分历史（0-100 同口径；至少 2 天即出图，样本少时百分位参考意义有限）
  const trend = emotionTrend(120, 2);
  const history = (trend?.scorePoints || []).map(([day, v]) => [day, +v]);
  const prev = history.length > 1 ? history[history.length - 2][1] : null;
  return {
    now: { value: score, tier: tierOf(score), date: t.tradingDay || null },
    prev,
    delta: prev != null ? +(score - prev).toFixed(0) : null,
    factors,
    history,
    chart: history.length > 800 ? history.filter((_, i) => i % Math.ceil(history.length / 800) === 0) : history,
    source: '代理口径（涨跌家数比40% + 涨跌停对比25% + 封板质量15% + 量能环比20%）；走势为情绪温度计每日得分',
    note: 'A股无官方恐贪指数，本代理用实时可观测因子合成；与币圈/美股指数口径不同，数值不可直接横向比较。',
    updatedAt: Date.now(),
  };
}

/** 三地恐贪总览（盘前决策页用） */
export async function getFearGreedAll(state) {
  const [crypto, us] = await Promise.all([
    getFng().catch(() => null),
    getUsFearGreed().catch(() => null),
  ]);
  return { crypto, us, ashare: getAshareFearGreed(state) };
}
