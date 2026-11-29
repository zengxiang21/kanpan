// 长线/躺平：红利养老攒股息筛选（v2：高股息 + 股价抗跌）
// 数据源：东财分红送配 RPT_SHAREBONUS_DET + 东财实时快照 + 本地前复权日K。
// 硬指标：连续现金分红 ≥5 年、实时股息率 ≥3%、派息率 20~80%、ROE代理 ≥8%、净利润同比 ≥-20%、非 ST。
// 抗跌指标（本地日K约160根）：近区间最大回撤、年化波动率、区间涨跌、近60日涨跌 → 稳定性评分。
// 口径限制：DIVIDENT_RATIO 为方案基准价股息率，仅作对照；实时股息率=最近年度每股分红/当前价。
//   ROE = EPS/BVPS 代理；未接自由现金流/负债率明细，页面需明示。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getQuotes } from './em.js';
import { state } from './state.js';
import { industryOf } from './industries.js';
import { historyState, loadHistory } from './history.js';
import { sinaDaily } from './etfops.js';
import { getCny10Y } from './cny10.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DISK_CACHE_FILE = path.join(__dirname, '..', 'data', 'dividend-cache.json');

// 2026-11-15 修：只拉年报会漏掉中期分红（实测 2025-06-30 报告期有 849 行）——
// TTM 股息率低估、连续分红判定漏"只发中期红利"的公司。年报+中报都拉，按自然年合计 dps。
const YEARS = [
  '2026-06-30',
  '2025-12-31', '2024-12-31', '2023-12-31', '2022-12-31', '2021-12-31',
  '2025-06-30', '2024-06-30', '2023-06-30', '2022-06-30', '2021-06-30',
];
const COLUMNS = 'SECURITY_CODE,SECURITY_NAME_ABBR,REPORT_DATE,PRETAX_BONUS_RMB,DIVIDENT_RATIO,BASIC_EPS,BVPS,PNP_YOY_RATIO,ASSIGN_PROGRESS';
const CACHE_MS = 12 * 60 * 60 * 1000;
const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0 Safari/537.36',
  Referer: 'https://data.eastmoney.com/yjfp/',
};
const cache = { at: 0, data: null };

// 成熟方案 → 场内标的。仅作观察清单，不承诺收益；行情用东财快照补全。
const ETF_META = [
  { code: '515100', name: '红利低波100ETF(景顺)', index: '930955', role: '主推底仓', feature: '100只 / 行业≤20% / 股息率÷波动率加权', note: '分散度最好、历史完整，最贴合“高息且不怎么跌”' },
  { code: '159549', name: '红利低波100ETF(天弘)', index: '930955', role: '主推备选', feature: '同跟踪930955，深市次新ETF', note: '与515100同指数，分位按515100 3年口径校准' },
  { code: '512890', name: '红利低波ETF(华泰)', index: 'H30269', role: '成熟龙头', feature: '50只 / 股息率加权 / 流动性最好', note: '规模大，但银行权重偏高、集中度更高' },
  { code: '515080', name: '中证红利ETF(招商)', index: '000922', role: '纯红利对照', feature: '100只 / 高股息加权', note: '只看股息，不控波动' },
  { code: '510880', name: '红利ETF(华泰)', index: '000015', role: '老牌对照', feature: '上证红利 / 高股息', note: '历史长，样本偏沪市' },
];

const STRATEGIES = [
  { key: '930955', name: '红利低波100', fit: '最匹配', rule: '连续分红3年 → 股息率前300 → 波动率最低100 → 股息率/波动率加权 → 行业≤20%', use: '个股增强 + ETF底仓', risk: '低波不等于不跌，银行/煤炭等周期红利仍有波动' },
  { key: 'H30269', name: '中证红利低波', fit: '高', rule: '连续分红3年 + 股息增长 + 高股息低波50只', use: '512890 单一ETF即可', risk: '50只更集中，行业偏离风险更高' },
  { key: '000922', name: '中证红利', fit: '中', rule: '连续分红3年 + 平均股息率最高100只', use: '纯高息对照', risk: '不控制波动和回撤' },
  { key: '931468', name: '中证红利质量', fit: '补充', rule: '股息 + ROE + 经营现金流 + 派息率质量约束', use: '质量红利增强', risk: '低波不是核心目标' },
];

const num = (v) => {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

const r2 = (v) => (Number.isFinite(v) ? +v.toFixed(2) : null);

/** 本地前复权日K → 抗跌/稳定性指标。无K线返回 null，前端显示“数据不足”，不伪造。 */
function stabilityOf(code) {
  const bars = historyState.bars[code];
  if (!Array.isArray(bars) || bars.length < 60) return null;
  const closes = bars.slice(-160).map((b) => num(b?.[2])).filter((v) => v != null && v > 0);
  if (closes.length < 60) return null;
  const rets = [];
  for (let i = 1; i < closes.length; i++) rets.push(closes[i] / closes[i - 1] - 1);
  const mean = rets.reduce((a, b) => a + b, 0) / Math.max(1, rets.length);
  const sd = Math.sqrt(rets.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, rets.length - 1));
  const annualVolPct = r2(sd * Math.sqrt(244) * 100);

  let peak = closes[0];
  let maxDD = 0;
  for (const c of closes) {
    peak = Math.max(peak, c);
    maxDD = Math.min(maxDD, (c / peak - 1) * 100);
  }
  const windowReturnPct = r2((closes.at(-1) / closes[0] - 1) * 100);
  const ret60Pct = closes.length > 60 ? r2((closes.at(-1) / closes[closes.length - 61] - 1) * 100) : null;
  const ddAbs = Math.abs(maxDD);

  // 100 分：回撤35 + 区间涨跌25 + 波动25 + 近60日15
  let score = 0;
  score += ddAbs <= 10 ? 35 : ddAbs <= 20 ? 26 : ddAbs <= 30 ? 16 : 6;
  score += windowReturnPct >= 10 ? 25 : windowReturnPct >= 0 ? 20 : windowReturnPct >= -10 ? 12 : 4;
  score += annualVolPct <= 15 ? 25 : annualVolPct <= 25 ? 18 : annualVolPct <= 35 ? 10 : 3;
  score += ret60Pct == null ? 0 : ret60Pct >= 0 ? 15 : ret60Pct >= -8 ? 9 : 2;

  return {
    stabilityScore: score,
    maxDrawdownPct: r2(maxDD),
    annualVolPct,
    windowReturnPct,
    ret60Pct,
    windowDays: closes.length,
    stable: score >= 65 && ddAbs <= 25 && (ret60Pct == null || ret60Pct >= -10),
  };
}

/** 实时快照：优先直接复用内存 state.marketSweep（0ms），缺失标的再走 getQuotes 分批补齐。 */
async function enrichQuotes(rows) {
  if (!historyState.loaded) loadHistory();
  const map = new Map();
  for (const s of (state?.marketSweep?.rows || [])) {
    if (s?.code && num(s.price) > 0) map.set(String(s.code).padStart(6, '0'), s);
  }
  const missing = rows.filter((x) => !map.has(x.code));
  for (let i = 0; i < missing.length; i += 80) {
    const chunk = missing.slice(i, i + 80).map((x) => x.code);
    try {
      const qs = await getQuotes(chunk);
      for (const q of qs || []) {
        if (q?.code && num(q.price) > 0) map.set(String(q.code).padStart(6, '0'), q);
      }
    } catch { /* 行情失败不阻断分红池，实时股息率留空 */ }
  }
  for (const row of rows) {
    const q = map.get(row.code);
    row.price = q ? num(q.price) : null;
    row.pricePct = q ? num(q.pct) : null;
    row.industry = q?.industry || industryOf(row.code) || null;
    row.amount = q ? num(q.amount) : null;
    row.realYield = row.price > 0 ? r2(row.dps / row.price * 100) : null;
    row.yieldNow = row.realYield ?? row.yieldPct;
    row.yieldSource = row.realYield != null ? '实时价' : '方案基准价';
    Object.assign(row, stabilityOf(row.code) || {
      stabilityScore: null, maxDrawdownPct: null, annualVolPct: null,
      windowReturnPct: null, ret60Pct: null, windowDays: 0, stable: false,
    });
  }
}

/** 腾讯备源：东财 ETF 快照偶发只返回部分标的，用它补齐缺的那几只。 */
async function tencentEtfQuotes(codes) {
  const q = codes.map((c) => (/^5/.test(c) ? 'sh' : 'sz') + c).join(',');
  const r = await fetch(`https://qt.gtimg.cn/q=${q}`, { signal: AbortSignal.timeout(8000) });
  const txt = new TextDecoder('gbk').decode(await r.arrayBuffer());
  const map = new Map();
  for (const m of txt.matchAll(/v_(?:s_)?(sh|sz)?(\d{6})="([^"]*)"/g)) {
    const f = m[3].split('~');
    if (f.length < 40) continue;
    const amount = num(f[37]);
    map.set(m[2], { price: num(f[3]), pct: num(f[32]), amount: amount == null ? null : amount * 1e4 });
  }
  return map;
}

/** ETF 行情：把成熟方案映射成可直接观察的场内标的。 */
async function enrichEtfs() {
  try {
    const qs = await getQuotes(ETF_META.map((x) => x.code));
    const map = new Map((qs || []).map((q) => [String(q.code), q]));
    const missing = ETF_META.filter((x) => !(num(map.get(x.code)?.price) > 0)).map((x) => x.code);
    if (missing.length) {
      try {
        const fb = await tencentEtfQuotes(missing);
        for (const [code, q] of fb) map.set(code, q);
      } catch { /* 备源也失败就留空，页面显示 — */ }
    }
    return ETF_META.map((x) => {
      const q = map.get(x.code);
      return { ...x, price: num(q?.price), pct: num(q?.pct), amount: num(q?.amount) };
    });
  } catch {
    return ETF_META.map((x) => ({ ...x, price: null, pct: null, amount: null }));
  }
}

/** 930955 行业上限：核心池内单一行业最多占 20%，至少保留 1 只。 */
function capByIndustry(list, ratio = 0.2) {
  const max = Math.max(1, Math.ceil(list.length * ratio));
  const count = new Map();
  const out = [];
  for (const row of list) {
    const ind = row.industry || `__未知_${row.code}`;
    if ((count.get(ind) || 0) >= max) continue;
    count.set(ind, (count.get(ind) || 0) + 1);
    out.push(row);
  }
  return out;
}

// ── 择时决策器（2026-11-15 用户核心诉求：红利啥时候一次性买、啥时候定投）──
// 口径：红利指数分红相对稳定 → 股息率高 ≈ 价格在历史低位，用 ETF 近 3 年价格分位作股息率分位的代理
// 三因子：①近3年价格分位 ②距250日高点回撤 ③现价 vs MA250（年线）。分档动作见 TIMING_LEVELS。
const TIMING_LEVELS = [
  { max: 20, alt: -30, level: '🟢 一次性买入区间', act: '历史低位：总仓位分 2~3 笔、1~2 周内快速建仓 70%，剩余 30% 继续定投兜底' },
  { max: 40, alt: -20, level: '🟢 定投加倍', act: '每期投入 2 倍金额，越跌越买；保留一笔现金等极端恐慌日' },
  { max: 70, level: '🟡 常规定投', act: '按计划每期固定金额，不看盘不择时' },
  { max: 85, level: '🟠 定投减半', act: '只收息不加码，或每期减半；新钱优先去更便宜的其他资产' },
  { max: 101, level: '🔴 停止买入', act: '历史高位：持有收息为主；若股息率分位同步走高考虑再平衡（卖一部分转国债/货基）' },
];

async function timingOf(code, name, index = null) {
  try {
    const bars = await sinaDaily(code, 750).catch(() => null);
    const closes = (bars || []).map((b) => b.close).filter((v) => Number.isFinite(v) && v > 0);
    if (closes.length < 250) return { code, name, index, err: 'K线不足' };
    const last = closes.at(-1);
    let pos = 0;
    for (const c of closes) if (c <= last) pos++;
    const pctile = Math.round((pos / closes.length) * 100);
    const high250 = Math.max(...closes.slice(-250));
    const dd250 = +((last / high250 - 1) * 100).toFixed(1);
    const ma250 = +(closes.slice(-250).reduce((s, x) => s + x, 0) / 250).toFixed(3);
    const maDev = +((last / ma250 - 1) * 100).toFixed(1);
    const lv = TIMING_LEVELS.find((l) => pctile <= l.max || (l.alt != null && dd250 <= l.alt)) || TIMING_LEVELS[2];
    return {
      code, name, index, price: last, days: closes.length,
      pctile, rawPctile: pctile, dd250, ma250, maDev, level: lv.level, act: lv.act,
      shortHistory: closes.length < 740,
      first: pctile <= 20 || dd250 <= -30, // 是否达到"一次性买入"档
    };
  } catch (e) {
    return { code, name, index, err: e.message };
  }
}

// 同指数短历史次新ETF校准（如 159549 仅716日K线，按同跟踪 930955 的满3年主基 515100 750日分位校准，杜绝同指数一买一停矛盾）
function alignShortHistoryTiming(rows) {
  const bestByIdx = new Map();
  for (const r of rows) {
    if (!r.index || r.err || !(r.days >= 740)) continue;
    const prev = bestByIdx.get(r.index);
    if (!prev || r.days > prev.days) bestByIdx.set(r.index, r);
  }
  return rows.map((r) => {
    if (r.err || !r.index) return r;
    const ref = bestByIdx.get(r.index);
    if (!ref || ref.code === r.code || !(r.days < ref.days)) return r;
    return {
      ...r,
      pctile: ref.pctile,
      level: ref.level,
      act: `${ref.act}（样本仅${r.days}日，已按同指数主基 ${ref.code} 3年分位校准）`,
      first: ref.first,
      alignedTo: ref.code,
    };
  });
}

// 股债利差（2026-11-19，雪球/有知有行规则量化锚）：组合股息率 − 中国10Y国债收益率
// 规则：≥3 加大买入 / 2.5~3 分批 / 1.5~2.5 持有收息 / 0.5~1.5 停买 / <0.5 考虑止盈
const SPREAD_LEVELS = [
  { min: 3, level: '🟢 加大买入', act: '利差≥3%：股票显著便宜于债券，可一次性/加倍买入红利组合' },
  { min: 2.5, level: '🟢 分批买入', act: '利差 2.5~3%：仍具吸引力，按计划分批建仓' },
  { min: 1.5, level: '🟡 持有收息', act: '利差 1.5~2.5%：正常区间，按计划定投不追高' },
  { min: 0.5, level: '🟠 停止买入', act: '利差<1.5%：股息补偿不足，只持有收息不再加' },
  { min: -99, level: '🔴 考虑止盈', act: '利差<0.5%：红利估值高企，可考虑减仓转债券/货基' },
];
async function spreadOf(coreY, stableY) {
  const cn10 = await getCny10Y().catch(() => null);
  const combo = coreY ?? stableY;
  const spread = cn10?.last != null && combo != null ? +(combo - cn10.last).toFixed(2) : null;
  const lv = spread == null ? null : SPREAD_LEVELS.find((l) => spread >= l.min) || SPREAD_LEVELS[2];
  return {
    cn10: cn10?.last ?? null, cn10Date: cn10?.lastDate ?? null, cn10Stale: !!cn10?.stale,
    combo: combo ?? null, spread,
    level: lv?.level ?? null, act: lv?.act ?? null,
    history: (cn10?.rows || []).slice(-160),
    source: cn10?.source || null,
  };
}

async function fetchYear(year) {
  const out = [];
  let page = 1;
  let pages = 1;
  do {
    const filter = `(REPORT_DATE='${year}')(PRETAX_BONUS_RMB>0)`;
    const url = 'https://datacenter-web.eastmoney.com/api/data/v1/get'
      + '?reportName=RPT_SHAREBONUS_DET'
      + `&columns=${COLUMNS}`
      + `&pageNumber=${page}&pageSize=500`
      + `&filter=${encodeURIComponent(filter)}`
      + '&source=WEB&client=WEB';
    let j = null;
    for (let attempt = 0; attempt < 2 && !j; attempt++) {
      try {
        const r = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(8000) });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        j = await r.json();
      } catch (e) {
        if (attempt === 1) throw e;
        await new Promise((res) => setTimeout(res, 300));
      }
    }
    if (!j?.success) break;
    const res = j.result || {};
    pages = Math.min(20, res.pages || 1);
    for (const x of (res.data || [])) out.push(x);
    page++;
  } while (page <= pages);
  return out;
}

function buildRows(raw) {
  const map = new Map();
  for (const x of raw) {
    const code = String(x.SECURITY_CODE || '').padStart(6, '0');
    if (!/^\d{6}$/.test(code)) continue;
    const year = String(x.REPORT_DATE || '').slice(0, 4);
    const name = String(x.SECURITY_NAME_ABBR || '');
    if (!year || !name) continue;
    const dps = (num(x.PRETAX_BONUS_RMB) || 0) / 10;
    if (!(dps > 0)) continue;
    if (!map.has(code)) map.set(code, { code, name, years: new Set(), dpsByYear: new Map(), latest: null, latestAnnual: null });
    const e = map.get(code);
    e.years.add(year);
    e.dpsByYear.set(year, (e.dpsByYear.get(year) || 0) + dps); // 年报+中期按自然年合计
    // latest = 报告期最新的一行；latestAnnual = 最新年报（用于全年 EPS/ROE/派息率，避免中报半年 EPS 扭曲 2 倍）
    if (!e.latest || String(x.REPORT_DATE) > String(e.latest.REPORT_DATE)) e.latest = { ...x, dps };
    if (String(x.REPORT_DATE || '').endsWith('-12-31') && (!e.latestAnnual || String(x.REPORT_DATE) > String(e.latestAnnual.REPORT_DATE))) {
      e.latestAnnual = { ...x, dps };
    }
  }

  const rows = [];
  for (const e of map.values()) {
    const x = e.latest;
    if (!x) continue; // 必须有最新年度方案
    if (/ST|退/i.test(e.name)) continue;
    const years = e.years.size;
    // 最新完整自然年（优先 2025；仅在无完整年报时回退最近一年）
    const annualYear = e.latestAnnual ? String(e.latestAnnual.REPORT_DATE).slice(0, 4) : null;
    const yearDps = (annualYear && e.dpsByYear.get(annualYear)) ?? e.dpsByYear.get('2025') ?? e.dpsByYear.get(String(Math.max(...[...e.years].map(Number))));
    const fin = e.latestAnnual || x; // 财务分母优先年报全年 EPS/BVPS
    const eps = num(fin.BASIC_EPS);
    const bvps = num(fin.BVPS);
    const pnp = num(fin.PNP_YOY_RATIO);
    const yieldPct = (num(x.DIVIDENT_RATIO) || 0) * 100; // 最新方案基准价股息率（无行情时回退口径）
    const payout = eps != null && eps > 0 && yearDps > 0 ? +(yearDps / eps * 100).toFixed(1) : null;
    const roe = bvps != null && bvps > 0 && eps != null ? +(eps / bvps * 100).toFixed(1) : null;
    const flags = [];
    if (yieldPct > 8) flags.push('方案基准高息需防周期高点');
    if (payout != null && payout > 80) flags.push('派息率偏高');
    if (pnp != null && pnp < -20) flags.push('利润下滑');
    if (roe != null && roe < 8) flags.push('ROE偏低');
    if (years < 5) flags.push('连续分红不足5年');
    const fundPass = years >= 5 && yieldPct >= 3 && payout != null && payout >= 20 && payout <= 80
      && (roe == null || roe >= 8) && (pnp == null || pnp >= -20);
    const fundScore = Math.round(
      Math.min(30, yieldPct * 4)
      + Math.min(25, years * 3)
      + (payout != null && payout >= 30 && payout <= 70 ? 15 : 5)
      + (roe != null ? Math.min(20, roe * 1.2) : 8)
      + (pnp != null ? (pnp > 0 ? 10 : pnp > -20 ? 5 : 0) : 3)
    );
    rows.push({
      code: e.code,
      name: e.name,
      years,
      yearList: [...e.years].sort().reverse(),
      yieldPct: +yieldPct.toFixed(2),
      dps: +(yearDps ?? 0).toFixed(3), // 最新自然年合计（年报+中期）
      eps, bvps, pnp, payout, roe,
      progress: String(x.ASSIGN_PROGRESS || ''),
      plan: String(x.IMPL_PLAN_PROFILE || ''),
      flags,
      fundPass,
      pass: fundPass,
      fundScore,
      score: fundScore,
      price: null,
      pricePct: null,
      realYield: null,
      yieldNow: +yieldPct.toFixed(2),
      yieldSource: '方案基准价',
      stabilityScore: null,
      maxDrawdownPct: null,
      annualVolPct: null,
      windowReturnPct: null,
      ret60Pct: null,
      windowDays: 0,
      stable: false,
    });
  }
  return rows.sort((a, b) => (b.fundPass - a.fundPass) || (b.fundScore - a.fundScore) || (b.yieldPct - a.yieldPct));
}

let inflight = null;

async function computeDividend() {
  const batches = [];
  for (let i = 0; i < YEARS.length; i += 4) {
    const chunk = await Promise.all(YEARS.slice(i, i + 4).map((y) => fetchYear(y).catch(() => [])));
    batches.push(...chunk);
  }
  const all = buildRows(batches.flat());
  // 只对通过分红硬指标的候选拉行情/K线，避免首屏几百只全量请求拖慢
  await enrichQuotes(all.filter((x) => x.fundPass));
  for (const x of all) {
    if (!x.fundPass) continue;
    x.pass = (x.yieldNow ?? 0) >= 3;
    const st = x.stabilityScore ?? 45;
    x.score = Math.round(x.fundScore * 0.55 + st * 0.45);
    if (x.realYield != null && x.realYield > 8) x.flags.push('实时高息需防周期高点');
    if (x.maxDrawdownPct != null && x.maxDrawdownPct < -25) x.flags.push('区间回撤偏大');
    if (x.annualVolPct != null && x.annualVolPct > 30) x.flags.push('股价波动偏高');
    if (x.windowReturnPct != null && x.windowReturnPct < -10) x.flags.push('股价偏弱');
    if (x.stable) x.flags.unshift('高息+抗跌');
  }
  all.sort((a, b) => (b.pass - a.pass) || (b.stable - a.stable) || (b.score - a.score) || ((b.yieldNow || 0) - (a.yieldNow || 0)));
  const picked = all.filter((x) => x.pass);
  const stablePicked = picked.filter((x) => x.stable);
  // 核心池优先用“稳健候选”；稳健股太少时回退到全部通过池，再套 930955 的行业20%上限
  const coreSource = stablePicked.length >= 10 ? stablePicked : picked;
  const core = capByIndustry(coreSource, 0.2);
  const coreSet = new Set(core.map((x) => x.code));
  for (const x of all) x.core = coreSet.has(x.code);
  const avgOf = (list, key) => list.length ? +(list.reduce((s, x) => s + (x[key] ?? x.yieldPct ?? 0), 0) / list.length).toFixed(2) : null;
  const data = {
    ok: true,
    at: Date.now(),
    dataDate: '2025-12-31',
    years: YEARS.map((y) => y.slice(0, 4)),
    sample: all.length,
    passed: picked.length,
    stablePassed: stablePicked.length,
    coreCount: core.length,
    avgYield: avgOf(picked, 'yieldNow'),
    avgRealYield: avgOf(picked, 'realYield'),
    avgStableYield: avgOf(stablePicked, 'yieldNow'),
    avgCoreYield: avgOf(core, 'yieldNow'),
    strategies: STRATEGIES,
    etfs: await enrichEtfs(),
    timing: alignShortHistoryTiming(await Promise.all(ETF_META.map((x) => timingOf(x.code, x.name, x.index)))), // 择时决策器（含同指数次新校准）
    spread: await spreadOf(avgOf(core, 'yieldNow'), avgOf(stablePicked, 'yieldNow')),
    timingLevels: TIMING_LEVELS,
    rules: {
      minYears: 5,
      minYield: 3,
      yieldBasis: '实时价优先，无行情时回退方案基准价',
      payout: [20, 80],
      minRoe: 8,
      minProfitYoy: -20,
      excludeST: true,
      stability: { minScore: 65, maxDrawdownPct: 25, maxAnnualVolPct: 35, minRet60Pct: -10, maxWindowDays: 160 },
      industryCapPct: 20,
      benchmark: '930955 中证红利低波动100',
    },
    rows: all.slice(0, 400),
  };
  cache.at = Date.now();
  cache.data = data;
  try {
    fs.mkdirSync(path.dirname(DISK_CACHE_FILE), { recursive: true });
    fs.writeFileSync(DISK_CACHE_FILE, JSON.stringify(data));
  } catch { /* 磁盘缓存写入失败忽略 */ }
  return data;
}

export async function buildDividend(force = false) {
  if (!force && cache.data) {
    if (Date.now() - cache.at < CACHE_MS) return cache.data;
    if (!inflight) inflight = computeDividend().catch(() => {}).finally(() => { inflight = null; });
    return cache.data;
  }
  if (!force && fs.existsSync(DISK_CACHE_FILE)) {
    try {
      const saved = JSON.parse(fs.readFileSync(DISK_CACHE_FILE, 'utf8'));
      if (saved && saved.rows?.length) {
        cache.data = saved;
        cache.at = saved.at || 0;
        if (Date.now() - cache.at < CACHE_MS) return cache.data;
        if (!inflight) inflight = computeDividend().catch(() => {}).finally(() => { inflight = null; });
        return cache.data;
      }
    } catch { /* 坏档忽略 */ }
  }
  if (!inflight) {
    inflight = computeDividend().finally(() => { inflight = null; });
  }
  return inflight;
}
