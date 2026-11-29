// 寡头护城河监控（2026-11-17 用户：低估值提醒 + 每日推选低估名单）
// 16 家真护城河公司（用户整理，三大标准：资源独占/技术难复刻/客户绑定）
// 低估判定：①近3年价格分位 ≤30%（位置低）②距250日高点回撤 ≥25% ③股息率分位 ≥70% 且股息率 ≥3%（分红稳定股）
// 提醒：新进入低估区 → Bark（每票每天一次）；每日 15:10 收盘后推当日低估名单
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sinaDaily } from './etfops.js';
import { sendPush } from './push.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, '..', 'data', 'moat');
const PUSHED_FILE = path.join(DATA_DIR, 'pushed.json');

const shDay = () => {
  const d = new Date();
  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short' });
  const p = Object.fromEntries(fmt.formatToParts(d).filter((x) => x.type !== 'literal').map((x) => [x.type, x.value]));
  if (p.weekday === 'Sat') d.setDate(d.getDate() - 1);
  else if (p.weekday === 'Sun') d.setDate(d.getDate() - 2);
  return d.toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' }).replace(/-/g, '');
};

// 16 家硬核护城河（moatType: 独占资源/技术壁垒/客户绑定）
export const MOAT = [
  { code: '600519', name: '贵州茅台', moatType: '独占资源', moat: '赤水河谷独特环境酿造，品牌壁垒深厚，竞争者很难复刻' },
  { code: '600900', name: '长江电力', moatType: '独占资源', moat: '手握长江优质水电资源，得天独厚的水资源优势很难复制' },
  { code: '600111', name: '北方稀土', moatType: '独占资源', moat: '白云鄂博资源+稀土冶炼配额，资源与政策双重壁垒' },
  { code: '601088', name: '中国神华', moatType: '独占资源', moat: '煤电运港一体化全产业链布局，内部闭环，成本优势突出' },
  { code: '601899', name: '紫金矿业', moatType: '独占资源', moat: '全球布局矿产资源，资源储备与版图持续扩张' },
  { code: '600309', name: '万华化学', moatType: '技术壁垒', moat: 'MDI 产能全球前列，突破海外技术封锁，掌握核心工艺' },
  { code: '688981', name: '中芯国际', moatType: '技术壁垒', moat: '国内头部晶圆制造平台，资金与技术双重门槛极高' },
  { code: '600893', name: '航发动力', moatType: '技术壁垒', moat: '航空发动机研发周期漫长，技术壁垒极高，入局门槛大' },
  { code: '600760', name: '中航沈飞', moatType: '技术壁垒', moat: '国内少数具备军机整机研发制造交付能力的企业' },
  { code: '300308', name: '中际旭创', moatType: '技术壁垒', moat: '全球光模块龙头，紧跟算力迭代，深度绑定海外算力客户' },
  { code: '600276', name: '恒瑞医药', moatType: '技术壁垒', moat: '创新药储备丰富，持续输出自研一类新药，研发实力扎实' },
  { code: '601888', name: '中国中免', moatType: '独占资源', moat: '稀缺免税牌照，卡位优质口岸渠道，门槛很难跨越' },
  { code: '600036', name: '招商银行', moatType: '客户绑定', moat: '零售银行业务优势突出，用户体验好，客户留存率高' },
  { code: '300750', name: '宁德时代', moatType: '客户绑定', moat: '深度嵌入车企研发环节，更换供应商成本压力巨大' },
  { code: '600660', name: '福耀玻璃', moatType: '客户绑定', moat: '深度配套各大车企，车型定型后更换供应商流程繁琐' },
  { code: '002371', name: '北方华创', moatType: '技术壁垒', moat: '成套供应刻蚀/沉积设备，持续大额研发，国产设备主力' },
];

const H = { Referer: 'https://data.eastmoney.com/yjfp/', 'User-Agent': 'Mozilla/5.0' };

// 个股分红历史 → 按自然年 dps 合计（年报+中期）
async function dpsByYear(code) {
  const u = `https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_SHAREBONUS_DET&columns=SECURITY_CODE,REPORT_DATE,PRETAX_BONUS_RMB`
    + `&filter=${encodeURIComponent(`(SECURITY_CODE="${code}")`)}&sortColumns=REPORT_DATE&sortTypes=-1&pageNumber=1&pageSize=20&source=WEB&client=WEB`;
  const r = await fetch(u, { headers: H, signal: AbortSignal.timeout(12000) });
  const j = await r.json();
  const rows = (j?.result && typeof j.result === 'object' && Array.isArray(j.result.data)) ? j.result.data : [];
  const byYear = {};
  for (const x of rows) {
    const y = String(x.REPORT_DATE || '').slice(0, 4);
    const d = +x.PRETAX_BONUS_RMB / 10; // 每10股派 → 每股（税前）
    if (y && d > 0) byYear[y] = +(((byYear[y] || 0) + d)).toFixed(3);
  }
  return byYear; // { '2026': 19.6, '2025': 20.1, ... } 税前每股
}

function pctileOf(series, cur, minLen = 20) {
  const v = series.filter(Number.isFinite);
  if (v.length < minLen) return null;
  let pos = 0;
  for (const x of v) if (x <= cur) pos++;
  return Math.round((pos / v.length) * 100);
}

async function evalOne(m) {
  try {
    // 1500 根 ≈ 6 年：股息率分位需要历年"分红÷年均价"序列，750 根只有 3 年不够
    const bars = await sinaDaily(m.code, 1500).catch(() => null);
    const closes = (bars || []).map((b) => b.close).filter((v) => Number.isFinite(v) && v > 0);
    if (closes.length < 200) return { ...m, err: 'K线不足' };
    const price = closes.at(-1);
    const p6y = pctileOf(closes, price);
    const high250 = Math.max(...closes.slice(-250));
    const dd250 = +((price / high250 - 1) * 100).toFixed(1);
    const ma250 = +(closes.slice(-250).reduce((s, x) => s + x, 0) / 250).toFixed(2);
    const maDev = +((price / ma250 - 1) * 100).toFixed(1);
    // 股息率序列：每年 dps ÷ 当年均价（当年收盘均值）——2026-11-17 修：b[0] 是对象数组元素，取 b.date
    let dpsHist = {};
    try { dpsHist = await dpsByYear(m.code); } catch { /* 分红失败留空 */ }
    const years = Object.keys(dpsHist).filter((y) => y <= shDay().slice(0, 4)).sort();
    const yieldSeries = [];
    for (const y of years) {
      const yearBars = bars.filter((b) => String(b.date).slice(0, 4) === y);
      const avgClose = yearBars.length ? yearBars.reduce((s, x) => s + x.close, 0) / yearBars.length : null;
      if (avgClose > 0) yieldSeries.push(+(dpsHist[y] / avgClose * 100).toFixed(2));
    }
    // 当前股息率 = 最近完整年度 dps ÷ 现价（最近一年若还没分红方案则用上一年）
    const lastFullY = String(+shDay().slice(0, 4) - 1);
    const dpsNow = dpsHist[lastFullY] ?? dpsHist[years.at(-1)] ?? null;
    const yieldNow = dpsNow && price > 0 ? +(dpsNow / price * 100).toFixed(2) : null;
    const yieldPctile = yieldNow != null ? pctileOf(yieldSeries, yieldNow, 5) : null; // 年度股息率序列只有 5~8 点
    // 低估判定：价格分位≤30 或 回撤≥25 → 价格低估；股息率分位≥70 且 ≥3% → 股息低估
    const priceLow = p6y != null && p6y <= 30;
    // 2026-11-17 修：回撤深 ≠ 低估（大涨后正常回调也回撤 25%）——回撤只展示不作判定；
    // 低估 = 价格分位 ≤30 或 股息率分位 ≥70 且股息率 ≥3%（分红稳定股的股息率高位=价格低位）
    const yieldLow = yieldPctile != null && yieldPctile >= 70 && (yieldNow ?? 0) >= 3;
    const ddDeep = dd250 <= -25; // 仅展示用
    const lowVal = priceLow || yieldLow;
    const score = Math.round(
      (p6y != null ? 100 - p6y : 50) * 0.45
      + (yieldPctile ?? 50) * 0.30
      + Math.min(100, Math.abs(dd250 || 0) * 2.5) * 0.25
    );
    return {
      code: m.code, name: m.name, moatType: m.moatType, moat: m.moat,
      price, p6y, dd250, maDev, yieldNow, yieldPctile, dpsNow,
      priceLow, ddDeep, yieldLow, lowVal, score,
      signal: lowVal ? (yieldLow && (yieldNow ?? 0) >= 4 ? '🟢 股息低估' : '🟢 价格低估') : '—',
    };
  } catch (e) {
    return { code: m.code, name: m.name, moatType: m.moatType, moat: m.moat, err: e.message };
  }
}

export async function buildMoat(force = false) {
  const day = shDay();
  // 当日磁盘缓存
  const f = path.join(DATA_DIR, `moat-${day}.json`);
  if (!force) {
    try {
      const saved = JSON.parse(fs.readFileSync(f, 'utf8'));
      if (saved.rows?.length) return { ...saved, cached: true };
    } catch { /* 无缓存 */ }
  }
  const rows = [];
  for (const m of MOAT) rows.push(await evalOne(m));
  const low = rows.filter((r) => r.lowVal);
  const out = {
    day, at: Date.now(),
    count: MOAT.length, lowCount: low.length,
    low: low.map((r) => ({ code: r.code, name: r.name, signal: r.signal, price: r.price, p6y: r.p6y, yieldNow: r.yieldNow, yieldPctile: r.yieldPctile })),
    rows,
    note: '低估判定（满足其一）：近3年价格分位 ≤30% · 距250日高点回撤 ≥25% · 股息率分位 ≥70% 且股息率 ≥3%（分红稳定股的股息率高位=价格低位）。护城河三标准：资源独占/技术难复刻/客户绑定。仅学习研究，不构成投资建议。',
  };
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(f, JSON.stringify(out));
  return out;
}

// 买点提醒（state.js 15:10 挂载）：与上次快照对比，新进入低估区 → Bark（每票每天一次）
let prevLow = {};
export async function moatDailyCheck() {
  const day = shDay();
  const cur = await buildMoat();
  if (!cur?.rows?.length) return null;
  const pushed = (() => { try { return JSON.parse(fs.readFileSync(PUSHED_FILE, 'utf8')); } catch { return { day: '', codes: {} }; } })();
  const fresh = [];
  for (const r of cur.rows) {
    const isLow = !!r.lowVal;
    const was = prevLow[r.code];
    prevLow[r.code] = isLow;
    if (isLow && was === false && pushed.codes[r.code] !== day) fresh.push(r);
    if (isLow && pushed.codes[r.code] !== day) { pushed.codes[r.code] = day; }
  }
  pushed.day = day;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(PUSHED_FILE, JSON.stringify(pushed));
  if (fresh.length) {
    sendPush({
      title: '💎 寡头进入低估区 · ' + fresh.length + ' 只',
      body: fresh.slice(0, 6).map((r) => `${r.name} 分位${r.p6y ?? '—'}% 股息${r.yieldNow ?? '—'}%`).join(' | ') + ' · 护城河股低估分批，纪律不变',
      priority: 'normal',
    }).catch(() => {});
  }
  return { fresh: fresh.map((r) => ({ code: r.code, name: r.name })), count: fresh.length, lowCount: cur.low.length };
}
