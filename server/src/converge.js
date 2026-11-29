// 股债交汇时刻监测（2026-11-20，用户发"复盘历史上6次股债交汇时刻"图 → 要求重合时提醒）
// ── 原理（代数恒等，与权重无关）──
//   全A = w·金融 + (1−w)·非金融。当 金融累计收益 == 全A累计收益 时（两者从同一基期归一后相交），
//   必有 非金融累计 == 全A累计 == 金融累计 ⇒ **金融线与"全A除金融"线重合**（用户图中的交汇点）。
//   因此无需"全A除金融"序列，只监测 金融线 与 全A线 的累计收益比 ratio = cumF/cumA：
//   ratio 穿越 1.0 = 交汇（金融补跌收敛=底部特征，或金融修复上穿=行情启动，两个方向都是变盘点）。
// ── 数据 ──
//   主源：东财 push2his 全历史日K（中证全指 1.000985 / 中证银行 0.399986 / 证券公司 0.399975）
//   备源：新浪 CN_MarketDataService 1500 根（≈2020-09 起，窗口如实标注；凌晨维护窗主源挂时自动用备源）
//   金融线 = 银行 + 证券公司 等权日收益合成（保险/多元金融无免费单指数，如实标注口径差异）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CACHE_FILE = path.join(__dirname, '..', 'data', 'converge.json');
const CACHE_MS = 6 * 60 * 60 * 1000;
let mem = { at: 0, data: null };

const IDX = [
  { key: 'all', name: '国证A指', em: '1.000985', sina: 'sz399317' }, // sina 000985 停更于 2016 实测不可用 → 备源国证A指（全A 等效）
  { key: 'bank', name: '中证银行', em: '0.399986', sina: 'sz399986' },
  { key: 'sec', name: '证券公司', em: '0.399975', sina: 'sz399975' },
];

async function klineEm(secid) {
  const url = `https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=${secid}&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f53&klt=101&fqt=1&beg=0&end=20500101`;
  const r = await fetch(url, { headers: { Referer: 'https://quote.eastmoney.com/', 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error('EM kline ' + r.status);
  const j = await r.json();
  const kl = (j?.data?.klines || []).map((s) => { const f = s.split(','); return { date: f[0].replace(/-/g, ''), close: +f[1] }; });
  if (kl.length < 500) throw new Error('EM kline 深度不足 ' + kl.length);
  return kl;
}

async function klineSina(sym) {
  const url = `https://quotes.sina.cn/cn/api/json_v2.php/CN_MarketDataService.getKLineData?symbol=${sym}&scale=240&ma=no&datalen=1500`;
  const r = await fetch(url, { headers: { Referer: 'https://finance.sina.com.cn/' }, signal: AbortSignal.timeout(15000) });
  const d = await r.json();
  const kl = (Array.isArray(d) ? d : []).map((x) => ({ date: String(x.day).replace(/-/g, ''), close: +x.close }));
  if (kl.length < 300) throw new Error('sina kline 不足 ' + kl.length);
  return kl;
}

async function loadSeries() {
  const out = {};
  let src = 'eastmoney-full';
  try {
    for (const ix of IDX) out[ix.key] = await klineEm(ix.em);
  } catch {
    src = 'sina-5y';
    for (const ix of IDX) out[ix.key] = await klineSina(ix.sina);
  }
  return { series: out, src };
}

function synthFinancial(bank, sec) {
  // 等权日收益链：r = 0.5×r_bank + 0.5×r_sec，从两者共同首日归一
  const bMap = new Map(bank.map((x) => [x.date, x.close]));
  const sMap = new Map(sec.map((x) => [x.date, x.close]));
  const dates = bank.map((x) => x.date).filter((d) => sMap.has(d));
  const out = [];
  let v = 1;
  let prevB = null, prevS = null;
  for (const d of dates) {
    const b = bMap.get(d), s = sMap.get(d);
    if (prevB && prevS && prevB > 0 && prevS > 0) v *= 1 + 0.5 * (b / prevB - 1) + 0.5 * (s / prevS - 1);
    out.push({ date: d, close: v * 100 });
    prevB = b; prevS = s;
  }
  return out;
}

function align(all, fin) {
  const fMap = new Map(fin.map((x) => [x.date, x.close]));
  const aMap = new Map(all.map((x) => [x.date, x.close]));
  const dates = fin.map((x) => x.date).filter((d) => aMap.has(d));
  return dates.map((d) => ({ date: d, a: aMap.get(d), f: fMap.get(d) }));
}

function buildRatio(rows) {
  // 同基期归一（首日=100）后取比值
  const a0 = rows[0].a, f0 = rows[0].f;
  const out = [];
  for (const r of rows) out.push({ date: r.date, cumA: +(r.a / a0 * 100).toFixed(2), cumF: +(r.f / f0 * 100).toFixed(2), ratio: +((r.f / f0) / (r.a / a0)).toFixed(4) });
  return out;
}

function findEvents(series) {
  // 事件 = ratio 穿越 1.0（两线真正重合/交叉），事件间 ≥40 交易日去重。
  // divDepth = 事件前 250 交易日内 |ratio−1| 峰值：≥8% = 图表级深分化收敛（大级别变盘信号），
  // 否则浅收敛（长期贴近平价时的日常穿越，仅页面展示不推送）。
  const evs = [];
  let lastEvIdx = -999;
  for (let i = 1; i < series.length; i++) {
    const prev = series[i - 1].ratio, cur = series[i].ratio;
    if ((prev - 1) * (cur - 1) >= 0) continue;
    if (i - lastEvIdx < 40) continue;
    lastEvIdx = i;
    const back = series.slice(Math.max(0, i - 250), i);
    const divDepth = back.length ? Math.max(...back.map((x) => Math.abs(x.ratio - 1))) : 0;
    const dir = cur > prev ? '金融修复上穿' : '金融补跌收敛';
    const close0 = series[i].cumA;
    const fut120 = series.slice(i + 1, i + 121), fut250 = series.slice(i + 1, i + 251);
    const maxOf = (arr) => (arr.length ? +((Math.max(...arr.map((x) => x.cumA)) / close0 - 1) * 100).toFixed(1) : null);
    evs.push({
      date: series[i].date, dir,
      ratioAt: cur, divDepth: +(divDepth * 100).toFixed(1),
      deep: divDepth >= 0.08,
      rebound120: maxOf(fut120), rebound250: maxOf(fut250),
      note: fut120.length < 100 ? '前向窗口不足（近期事件）' : null,
    });
  }
  return evs;
}

export async function buildConverge(force = false) {
  if (!force && mem.data && Date.now() - mem.at < CACHE_MS) return mem.data;
  let disk = null;
  try { disk = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8')); } catch { /* 无缓存 */ }
  if (!force && disk && Date.now() - (disk.at || 0) < CACHE_MS) { mem = { at: disk.at, data: disk }; return disk; }
  const { series, src } = await loadSeries();
  const fin = synthFinancial(series.bank, series.sec);
  const rows = align(series.all, fin);
  if (rows.length < 300) throw new Error('序列过短 ' + rows.length);
  const ratio = buildRatio(rows);
  const events = findEvents(ratio);
  const deepEvents = events.filter((e) => e.deep);
  const last = ratio.at(-1);
  const prev = ratio.at(-2) || last;
  const BAND = 0.03;
  const gapPct = +((last.ratio - 1) * 100).toFixed(2);
  const inBand = Math.abs(gapPct) <= BAND * 100;
  const wasOut = Math.abs((prev.ratio - 1) * 100) > BAND * 100;
  // 判读：金融相对全A的高低与收敛距离
  let verdict;
  if (last.ratio > 1 + BAND) verdict = `金融累计跑赢全A ${gapPct}% —— 远离交汇（金融仍有超额，未到"补跌到平价"的底部特征区）`;
  else if (last.ratio < 1 - BAND) verdict = `金融累计跑输全A ${Math.abs(gapPct)}% —— 远离交汇（金融深折价区，若快速上追全A即"修复上穿"信号）`;
  else verdict = `金融与全A 累计仅差 ${gapPct}% —— 处于交汇带内：历史上多轮交汇后 30%~150% 反弹，关注变盘方向`;
  const data = {
    at: Date.now(), src,
    window: { first: ratio[0].date, last: last.date, days: ratio.length, years: +((ratio.length / 244)).toFixed(1) },
    note: src === 'sina-5y'
      ? '窗口：新浪源 1500 根（约 5 年）；东财全历史源维护窗结束后自动升级完整窗口。金融线=银行+证券公司等权日收益合成（保险/多元金融暂缺免费单指数）。'
      : '窗口：东财全历史。金融线=银行+证券公司等权日收益合成（与万得市值加权口径有偏差，交汇点会略有差异，机制一致）。',
    ratio: last.ratio, gapPct, inBand, enteringBand: inBand && wasOut,
    bandPct: BAND * 100,
    verdict,
    line: ratio.slice(-260).map((r) => ({ date: r.date, cumA: r.cumA, cumF: r.cumF, ratio: r.ratio })), // 图用近一年
    lineAll: ratio.map((r) => ({ date: r.date, cumA: r.cumA, cumF: r.cumF })), // 全窗双线（前端的点标注用 ratio 全序列另给）
    ratioAll: ratio.map((r) => ({ date: r.date, ratio: r.ratio })),
    events,
    deepEvents,
    lastEvent: events.at(-1) || null,
  };
  fs.writeFileSync(CACHE_FILE, JSON.stringify(data));
  mem = { at: Date.now(), data };
  return data;
}

// ── 提醒（state.js 60s 挂载）：只对"图表级"信号推送（防骚扰）——
//   ①深分化（近250日 |ratio−1| 峰值≥8%）后进入交汇带 ②ratio 穿越 1.0 且属深收敛事件
let pushState = { day: '', bandPushed: false, lastRatio: null };
export async function convergeCheck() {
  const d = await buildConverge().catch(() => null);
  if (!d) return null;
  const day = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' }).replace(/-/g, '');
  if (pushState.day !== day) { pushState = { day, bandPushed: false, lastRatio: null }; }
  // 近 250 交易日 |ratio−1| 峰值（用 ratioAll 尾段）
  const tail = d.ratioAll.slice(-250);
  const divDepth = tail.length ? Math.max(...tail.map((x) => Math.abs(x.ratio - 1))) : 0;
  const deep = divDepth >= 0.08;
  let fired = null;
  if (deep && d.enteringBand && !pushState.bandPushed) {
    pushState.bandPushed = true;
    fired = { kind: 'band', ratio: d.ratio, gapPct: d.gapPct, divDepth: +(divDepth * 100).toFixed(1) };
  }
  // 穿越：日频序列自身在最新两根间符号反转（数据日更，漏检风险低）
  if (d.ratioAll.length >= 2 && (d.ratioAll.at(-2).ratio - 1) * (d.ratioAll.at(-1).ratio - 1) < 0) {
    const ev = d.events.at(-1);
    if (ev && ev.date === d.ratioAll.at(-1).date && ev.deep) fired = { kind: 'cross', ratio: d.ratio, gapPct: d.gapPct, divDepth: ev.divDepth };
  }
  pushState.lastRatio = d.ratio;
  if (fired) {
    const { sendPush } = await import('./push.js');
    await sendPush({
      title: fired.kind === 'cross' ? '⚖️ 股债交汇发生（金融×全A 累计重合）' : '⚖️ 深分化后进入股债交汇带',
      body: `金融/全A 累计比 ${d.ratio}（差 ${d.gapPct}% · 此前分化峰值 ${fired.divDepth}%）。历史多轮深收敛后 25%~150% 反弹——${d.ratio > 1 ? '金融补跌到平价，留意底部特征' : '金融从折价修复上穿，留意行情启动'}。`,
      priority: 'normal',
    }).catch(() => {});
  }
  return fired;
}
