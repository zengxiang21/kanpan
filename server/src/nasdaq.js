// 纳指/标普 QDII 信号（2026-11-15 集成用户自研 nasdaq-signal 项目）
// 数据 = C:\Users\Administrator\nasdaq-signal\web\dist\data\*.json（该机计划任务每晚 21:20 更新+重建）
// 溢价实时化：原项目浏览器直连腾讯已失效（腾讯直连不通+无 CORS，已在其前端改东财），此处
// 服务端直接走 kanpan 的 getQuotes（东财主源+腾讯备+新浪兜底三源容灾），盘中溢价/涨幅实时。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getQuotes } from './em.js';
import { sendPush } from './push.js';
import { buildUsDark } from './usdark.js';

const NASDAQ_DATA = 'C:\\Users\\Administrator\\nasdaq-signal\\web\\dist\\data';
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(path.join(NASDAQ_DATA, f), 'utf8')); } catch { return null; } };

// 纳指 ETF 择时（2026-11-16 用户：啥时候买/定投/加仓，分长线短线）——长线三因子：美股 PE 分位（源项目 pe_ttm）+ ETF 近3年价格分位 + 场内溢价
const ETFSINA = 'https://quotes.sina.cn/cn/api/json_v2.php/CN_MarketDataService.getKLineData?symbol=';
async function sinaBars(code, n) {
  const sym = (/^(5|6|9)/.test(code) ? 'sh' : 'sz') + code;
  const r = await fetch(ETFSINA + `${sym}&scale=240&ma=no&datalen=${n}`, { headers: { Referer: 'https://finance.sina.com.cn/' }, signal: AbortSignal.timeout(12000) });
  const j = JSON.parse(await r.text());
  return Array.isArray(j) ? j.map((x) => ({ date: String(x.day).replace(/-/g, ''), close: +x.close, high: +x.high })) : [];
}

// ── 纳指择时决策器（2026-11-16 用户：啥时候买/定投/加仓，长线+短线两层）──
// 长线三因子：①美股估值（PE-TTM 分位，源项目 pe_ttm 自算口径 n 小诚实标注 + Shiller 长序列）②ETF 近3年价格分位 ③场内溢价
// 融合取更保守者：溢价 ≥8% 时长线档位至少"减半"（QDII 场内贵），≥10% 至少"停买"
// 短线（T+0）：隔夜方向 × 溢价现值 → 三情景打法（QDII T+0 波段）
const pctileOf = (series, cur) => {
  const v = series.filter(Number.isFinite);
  if (v.length < 20) return null;
  let pos = 0;
  for (const x of v) if (x <= cur) pos++;
  return Math.round((pos / v.length) * 100);
};

async function nasdaqTiming(premiumMap, market) {
  const out = { etfs: [], shillerPct: null, peTtm: [], short: null };
  // ① Shiller S&P PE 全历史分位（multpl 月度序列）
  const pe = readJson('pe.json');
  const peArr = Array.isArray(pe) ? pe : [];
  const peVals = peArr.map((x) => (Array.isArray(x) ? +x[1] : +x?.pe)).filter(Number.isFinite);
  const peCur = peVals.at(-1);
  if (peVals.length > 100 && peCur > 0) out.shillerPct = pctileOf(peVals, peCur);
  // ② 源项目 pe_ttm 分位（QQQ/SPY 代理，样本积累中）
  const ttm = readJson('pe_ttm.json');
  out.peTtm = Object.values(ttm?.indices || {}).map((x) => ({ label: x.label, pe: x.current?.pe ?? null, pctile: x.percentile ?? null, tier: x.tier || '', n: x.n ?? null }));
  // ③ 每只核心 ETF：价格分位 + 回撤250 + 年线 + 溢价 → 长线档位（与红利同款五档 + 溢价修正）
  for (const [code, name] of [['513100', '纳指ETF(国泰)'], ['513500', '标普500ETF(博时)']]) {
    const bars = await sinaBars(code, 750).catch(() => null);
    const closes = (bars || []).map((b) => b.close).filter((v) => Number.isFinite(v) && v > 0);
    const prem = premiumMap[code] ?? null;
    if (!closes || closes.length < 250) { out.etfs.push({ code, name, err: 'K线不足', prem }); continue; }
    const last = closes.at(-1);
    const p3y = pctileOf(closes, last);
    const high250 = Math.max(...closes.slice(-250));
    const dd250 = +((last / high250 - 1) * 100).toFixed(1);
    const ma250 = +(closes.slice(-250).reduce((s, x) => s + x, 0) / 250).toFixed(3);
    const maDev = +((last / ma250 - 1) * 100).toFixed(1);
    // 档位：价格分位五档；溢价修正——场内 ≥8% 至少减半、≥10% 至少停买（溢价是 QDII 的真实成本）
    let level, act, first = false;
    if (p3y <= 20 || dd250 <= -30) { level = '🟢 一次性买入区间'; act = '分 2~3 笔快速建仓 70%，余额定投'; first = true; }
    else if (p3y <= 40 || dd250 <= -20) { level = '🟢 定投加倍'; act = '每期 2 倍金额'; }
    else if (p3y <= 70) { level = '🟡 常规定投'; act = '每期固定金额'; }
    else if (p3y <= 85) { level = '🟠 定投减半'; act = '只收息不加码'; }
    else { level = '🔴 停止买入'; act = '历史高位持有收息'; }
    if (prem != null && prem >= 8 && level.startsWith('🟢')) { level = '🟠 定投减半（溢价修正）'; act = `指数便宜但场内溢价 ${prem}%——按净值口径买场外联接或等溢价回落，别为溢价买单`; }
    if (prem != null && prem >= 10) { level = '🔴 停止买入（溢价修正）'; act = `场内溢价 ${prem}% ≥10% 一票否决——指数再便宜也先别买场内`; }
    out.etfs.push({ code, name, price: last, p3y, dd250, ma250, maDev, prem, level, act, first });
  }
  // 短线（T+0 波段）三情景：融合 7×24 暗盘实时涨跌（若周末/休市期暗盘已大幅异动，优先反映暗盘最新预期）
  const dark = await buildUsDark().catch(() => null);
  out.short = nasdaqShortPlan(market?.indices?.ndx100 || null, premiumMap, dark?.summary?.qqq || null);
  return out;
}

let timingCache = { at: 0, data: null };
async function getTimingCached(premiumMap, market) {
  if (timingCache.data?.etfs?.some((x) => !x.err) && Date.now() - timingCache.at < 5 * 60_000) return timingCache.data;
  const data = await nasdaqTiming(premiumMap, market).catch(() => null);
  if (data?.etfs?.some((x) => !x.err)) timingCache = { at: Date.now(), data };
  return data;
}

// 短线（T+0 波段）三情景：隔夜纳指方向（融合 7×24 暗盘实时修正） × 场内溢价现值
function nasdaqShortPlan(ndx100, premiumMap, qqqDark = null) {
  const prem = premiumMap['513100'] ?? premiumMap['513500'] ?? null;
  const regPct = ndx100?.pct ?? null;
  const darkPct = qqqDark?.darkPct ?? null;
  // 若 7×24 暗盘涨跌幅显著（|darkPct| >= 0.8%），说明正盘收盘后暗盘已走出新方向，以暗盘实时方向作为下一交易日开盘预判基准
  const useDark = darkPct != null && Math.abs(darkPct) >= 0.8;
  const pct = useDark ? darkPct : regPct;
  let scenario, act;
  if (pct == null) { scenario = '—'; act = '隔夜方向数据缺失'; }
  else if (pct >= 1.5) {
    scenario = useDark ? `暗盘大反攻（+${darkPct}%）` : '隔夜大涨';
    act = `${useDark ? `正盘虽跌 ${regPct}%，但 7×24 暗盘已大涨 +${darkPct}%（收复 ${qqqDark?.recoverPct ?? '—'}% 跌幅）→ ` : ''}A股纳指ETF 大概率高开+溢价扩大 → 开盘冲高是 T+0 卖点，不追买；持有者分批兑现`;
  } else if (pct <= -1.5) {
    scenario = useDark ? `暗盘走弱（${darkPct}%）` : '隔夜大跌';
    act = '低开 → 看两点：溢价是否回落到位 + 分时企稳 → 低吸做 T+0 反抽；没企稳不动手';
  } else {
    scenario = '隔夜平稳';
    act = '按分时信号（顺势表 513100/513500 行）执行，溢价 >3% 不开新多';
  }
  return { overnightPct: pct, regPct, darkPct, recoverPct: qqqDark?.recoverPct ?? null, prem, scenario, act };
}

let cache = { at: 0, data: null };
export async function buildNasdaqSignal() {
  if (cache.data && Date.now() - cache.at < 120_000) return cache.data;
  const summary = readJson('summary.json');
  const market = readJson('market.json');
  const limits = readJson('limits.json');
  if (!summary?.funds) throw new Error('nasdaq-signal 数据缺失（' + NASDAQ_DATA + '）');
  // 场内基金实时价 → 溢价/涨幅实时化（服务端无 CORS 问题）
  const onMarket = Object.entries(summary.funds).filter(([, f]) => f.market);
  const qm = new Map();
  try {
    const quotes = await getQuotes(onMarket.map(([c]) => c));
    for (const q of quotes || []) qm.set(String(q.code), q);
  } catch { /* 实时失败回退静态 premium_now */ }
  const funds = Object.entries(summary.funds).map(([code, f]) => {
    const card = f.card || {};
    const q = qm.get(code);
    const premiumNow = q && card.nav > 0 ? +((q.price / card.nav - 1) * 100).toFixed(2) : (card.premium_now ?? null);
    return {
      code, name: f.name, kind: f.kind, market: f.market, indexName: f.index_name,
      score: card.score ?? null, rating: card.rating || '',
      nav: card.nav ?? null, navDate: card.nav_date || null,
      pct: q ? q.pct : (card.pct ?? null), price: q ? q.price : null,
      rsi: card.rsi ?? null, dd60: card.dd60 ?? null, dev60: card.dev60 ?? null,
      pePct: card.pe_pct ?? null,
      premiumT1: card.premium_now ?? null,  // 21:26 静态口径
      premiumNow,                            // 服务端实时（现价/最新披露净值−1）
      veto: premiumNow != null ? premiumNow >= 10 : !!card.premium_veto,
    };
  });
  funds.sort((a, b) => (b.score ?? -99) - (a.score ?? -99));
  const t = summary.temperature || {};
  const out = {
    day: (summary.generated_at || '').slice(0, 10),
    generatedAt: summary.generated_at || null,
    temperature: { temp: t.temp ?? null, level: t.level || '', premiumMedian: t.premium_median ?? null, crowdRatio: t.crowd_ratio ?? null },
    market: market ? {
      ndx100: market.indices?.ndx100 || null, ndx: market.indices?.ndx || null, spx: market.indices?.spx || null,
      usdcnh: market.fx || null,
      indexReturns: market.index_returns || null,
    } : null,
    limits: Array.isArray(limits?.funds) ? limits.funds.map((l) => ({ code: l.code, name: l.name, indexName: l.index_name, statusBuy: l.status_buy || '', dailyLimit: l.daily_limit ?? null, minBuy: l.min_buy ?? null, rate: l.subscribe_rate ?? null, discount: l.discount ?? null, canBuy: !!l.can_buy })) : [],
    limitsUpdatedAt: limits?.updated_at || null,
    funds,
    // 择时决策器（长线档位 + 短线三情景）：30 分钟缓存，溢价 map 用于档位修正与短线情景
    timing: await getTimingCached(Object.fromEntries(funds.filter((f) => f.premiumNow != null).map((f) => [f.code, f.premiumNow])), market).catch(() => null),
    siteUrl: 'http://100.111.139.1:8511/',
    at: Date.now(),
  };
  cache = { at: Date.now(), data: out };
  return out;
}

// ETF作战 T0 行联动：QDII 溢价 map（>3% 不买铁律自动化），5 分钟缓存
let premCache = { at: 0, map: {} };
export async function getQdiiPremiums() {
  if (premCache.map && Object.keys(premCache.map).length && Date.now() - premCache.at < 300_000) return premCache.map;
  try {
    const d = await buildNasdaqSignal();
    const map = {};
    for (const f of d.funds) if (f.premiumNow != null) map[f.code] = f.premiumNow;
    if (Object.keys(map).length) premCache = { at: Date.now(), map };
    return map;
  } catch { return premCache.map; }
}

// ---------- 场外限额变化推送（2026-11-22）：QDII 额度紧缺期用户只能每天 10 元定投攒份额，
// 限额放开=补买窗口。限额数据每晚 21:20 由 nasdaq-signal 计划任务刷新 → state.js 22:15 后
// diff 一次（内部 day 幂等）；放宽=normal、收紧=low；首跑只记水位不轰炸。
const LIMITS_LAST = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data', 'nasdaq-limits-last.json');
export async function nasdaqLimitsWatch() {
  const day = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
  const limits = readJson('limits.json');
  if (!limits || !Array.isArray(limits.funds)) return null;
  const cur = {};
  for (const l of limits.funds) cur[l.code] = { name: l.name, statusBuy: l.status_buy || '', limit: l.daily_limit ?? null };
  let prev = null;
  try { prev = JSON.parse(fs.readFileSync(LIMITS_LAST, 'utf8')); } catch { /* 首跑只记水位 */ }
  if (prev && prev.day === day) return null;
  fs.writeFileSync(LIMITS_LAST, JSON.stringify({ day, at: Date.now(), updated: limits.updated_at || null, funds: cur }));
  if (!prev || !prev.funds) return null;
  const open = [], tight = [];
  for (const [code, c] of Object.entries(cur)) {
    const p = prev.funds[code];
    if (!p) continue;
    const fmt = (x) => `${x.statusBuy || '—'}${x.limit != null ? '/' + x.limit + '元' : ''}`;
    const reopened = p.statusBuy === '暂停申购' && c.statusBuy !== '暂停申购';
    const raised = c.statusBuy !== '暂停申购' && p.limit != null && c.limit != null && c.limit > p.limit;
    const closed = c.statusBuy === '暂停申购' && p.statusBuy !== '暂停申购';
    const lowered = c.statusBuy !== '暂停申购' && p.statusBuy !== '暂停申购' && p.limit != null && c.limit != null && c.limit < p.limit;
    if (reopened || raised) open.push(`${c.name}（${fmt(p)} → ${fmt(c)}）`);
    else if (closed || lowered) tight.push(`${c.name}（${fmt(p)} → ${fmt(c)}）`);
  }
  if (open.length) {
    await sendPush({ title: '🔓 纳指场外申购放宽 · ' + open.length + ' 只', body: open.join('\n') + '\n额度紧缺缓解的信号，可补买/加大定投。', priority: 'normal' }).catch(() => {});
  }
  if (tight.length) {
    await sendPush({ title: '🔒 纳指场外申购收紧 · ' + tight.length + ' 只', body: tight.join('\n'), priority: 'low' }).catch(() => {});
  }
  return { day, open: open.length, tight: tight.length };
}
