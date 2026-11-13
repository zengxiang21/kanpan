// 国家队ETF每日净买入计算层（2026-11-07 参考开源实现 wwww1998/national-team-etf-flow 移植）：
// 净买入/净卖出 = (当日份额 − 前一交易日份额) × 当日收盘价（亿元）
// 份额来源：沪深交易所每日 ETF 份额（参考站用 akshare 抓取并公开缓存，本项目直接复用其缓存 + 每日增量）
// 收盘价来源：腾讯日K（夜间可用）。指数涨跌：中证全指（参考站主图口径）。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchGBK } from './em.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SHARES_FILE = path.join(__dirname, '..', 'data', 'natflow-shares.json');
const CACHE_FILE = path.join(__dirname, '..', 'data', 'natflow-calc.json');
const HOLDERS_FILE = path.join(__dirname, '..', 'data', 'holders-a.json'); // 十大持有人真值锚点（半年频）

// 参考站缓存刷新（其 GitHub Actions 每工作日 20:00 更新）：本地缓存超过 20 小时则重拉
let sharesData = null;
function loadShares(force = false) {
  if (!force && sharesData) return sharesData;
  try {
    const raw = JSON.parse(fs.readFileSync(SHARES_FILE, 'utf8'));
    sharesData = raw.shares || {};
  } catch { sharesData = {}; }
  return sharesData;
}

// 每日自动更新（2026-11-07 用户需求）：拉参考站最新份额缓存，远端有新日期才合并（宁缺勿错，
// 防止其数据回退/坏行覆盖本地）；合并后删本地计算缓存，下次请求即重算出最新交易日
const REFERENCE_URLS = [
  'https://raw.githubusercontent.com/wwww1998/national-team-etf-flow/main/_etf_shares_cache.json',
  'https://raw.githubusercontent.com/wwww1998/national-team-etf-flow/master/_etf_shares_cache.json',
];
let sharesRefreshing = false;
export async function refreshSharesCache() {
  if (sharesRefreshing) return { ok: false, reason: 'busy' };
  sharesRefreshing = true;
  try {
    let remote = null;
    for (const u of REFERENCE_URLS) {
      try {
        const t = await fetch(u, { signal: AbortSignal.timeout(15000), headers: { 'User-Agent': 'Mozilla/5.0' } }).then((r) => r.text());
        const j = JSON.parse(t);
        if (j && j.shares && Object.keys(j.shares).length > 100) { remote = j; break; }
      } catch { /* 下一个源 */ }
    }
    if (!remote) return { ok: false, reason: 'fetch-failed' };
    const local = JSON.parse(fs.readFileSync(SHARES_FILE, 'utf8'));
    const localLast = Object.keys(local.shares || {}).sort().at(-1) || '';
    const remoteLast = Object.keys(remote.shares).sort().at(-1) || '';
    if (remoteLast <= localLast) return { ok: true, updated: false, lastDate: localLast };
    const merged = { ...local.shares, ...remote.shares }; // 远端为准，本地独有日期保留
    const out = { shares: merged, deep_start: remote.deep_start ?? local.deep_start, trade_days: remote.trade_days ?? local.trade_days, hist_done: remote.hist_done ?? local.hist_done };
    fs.writeFileSync(SHARES_FILE, JSON.stringify(out));
    sharesData = null;
    try { fs.rmSync(CACHE_FILE, { force: true }); } catch { /* 忽略 */ }
    return { ok: true, updated: true, lastDate: remoteLast, prevDate: localLast };
  } finally {
    sharesRefreshing = false;
  }
}

async function fetchCloseSeries(symbol, days) {
  const url = 'https://quotes.sina.cn/cn/api/json_v2.php/CN_MarketDataService.getKLineData?symbol=' + symbol + '&scale=240&ma=no&datalen=' + days;
  const d = JSON.parse(await fetchGBK(url, { Referer: 'https://finance.sina.com.cn/' }, 12000));
  if (!Array.isArray(d) || !d.length) throw new Error('空K线');
  return d.map((b) => ({ date: String(b.day).replace(/-/g, ''), close: +b.close }));
}

const IDX_SYMBOLS = { 中证全指: 'sh000985', 沪深300: 'sh000300', 上证50: 'sh000016', 中证500: 'sh000905', 中证1000: 'sh000852', 创业板: 'sz399006' };

// 指数收盘序列（新浪；2026-11-07 发现新浪对 sh000985 中证全指只存 2011→2016 旧数据，
// 腾讯白天被 WAF 拦、东财 push2his 此时不通 → 中证全指陈旧时降级用沪深300 作逆势判定锚，误差极小）

// 主计算：每日净买入（合计 + 按指数）+ 持仓总份额曲线
export async function buildNatFlow(force = false) {
  let cached = null;
  try { cached = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8')); } catch { /* 无缓存 */ }
  if (!force && cached && Date.now() - cached.builtAt < 60 * 60_000) {
    // 缓存命中也补算 huijinRange（A 锚点后台刷新完成后，下次请求即可见，不必等 1h）
    if (!cached.huijinRange?.length) {
      const holders = loadHolders();
      if (holders.fetchedAt) {
        try {
          let NAMES2 = {};
          try { NAMES2 = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'natflow-names.json'), 'utf8')); } catch { /* 可选 */ }
          cached.huijinRange = buildHuijinRange(loadShares(), holders.items, NAMES2);
        } catch { /* 可选 */ }
      }
    }
    return cached;
  }

  const shares = loadShares(force);
  const dates = Object.keys(shares).sort();
  if (dates.length < 2) return { daily: [], totals: {}, byIndex: {}, note: '份额缓存为空' };

  // 指数收盘序列（新浪；末根太旧 = 序列陈旧，中证全指降级沪深300）
  const idxClose = {};
  const freshEnough = (arr) => {
    const lastD = arr?.at(-1)?.date || '';
    if (!lastD || !dates.length) return false;
    const ref = dates.at(-1);
    return Math.abs(Number(ref) - Number(lastD)) <= 7; // yyyymmdd 数字差 ≤7 ≈ 一周内
  };
  for (const [name, sym] of Object.entries(IDX_SYMBOLS)) {
    try {
      const arr = await fetchCloseSeries(sym, 1300);
      if (!freshEnough(arr)) throw new Error('stale:' + arr.at(-1)?.date);
      idxClose[name] = arr;
    } catch {
      if (name === '中证全指') { try { idxClose[name] = await fetchCloseSeries('sh000300', 1300); } catch { /* 可选 */ } }
    }
  }

  // 全部涉及代码
  const allCodes = new Set();
  for (const d of dates) for (const c of Object.keys(shares[d])) allCodes.add(c);

  // 收盘价序列（每 code 一次新浪请求）
  const closeMap = new Map();
  for (const code of allCodes) {
    const sym = (/^(5|6|9)/.test(code) ? 'sh' : 'sz') + code;
    try { closeMap.set(code, await fetchCloseSeries(sym, 1300)); } catch { /* 单只失败跳过 */ }
  }
  const closeOf = (code, date) => {
    const arr = closeMap.get(code);
    if (!arr) return null;
    // 精确命中或取 ≤ date 的最近一根（停牌日沿用）
    let best = null;
    for (const b of arr) { if (b.date <= date) best = b.close; else break; }
    return best ?? null;
  };

  // 每日净买入：合计 + 按指数（参考站 14 类，用名称关键词归类）
  // 逆势托底因子：中证全指当日跌幅 ≥0.5% 且净申购为正 → 强度加分（2026-11-07 参考 linyashu 评分体系 25% 维度）
  const zzIdx = idxClose['中证全指'] || [];
  const idxCloseMap = new Map(zzIdx.map((b) => [b.date, b.close]));
  const hsMap = new Map((idxClose['沪深300'] || []).map((b) => [b.date, b.close])); // 规模走势图叠加沪深300
  const IDX_RULES = [
    ['沪深300', ['沪深300']], ['上证50', ['上证50']], ['中证500', ['中证500']],
    ['中证1000', ['中证1000']],
    // 2026-11-08 补全创业板/科创50 短名（参考站缓存里是「创业板ETF」「科创板50ETF」，不带公司名，原规则漏配）
    ['创业板', ['创业板ETF易方达', '创业板ETF广发', '创业板50', '创业板ETF']],
    ['科创板50', ['科创50', '科创板50']],
    ['上证180', ['上证180']],
    // 2026-11-08 补组（P1-7：byIdx 缺组导致按指数汇总 ≠ netYi）：A500 池含 159338/159352/159361/563300；
    // MSCI中国A50(560050) 归入中证A500 近邻组（同属宽基新蓝筹）；深证100(159901) 单列
    ['中证A500', ['A500']],
    ['上证180金融', ['180金融']],
    ['中证800', ['中证800']],
    ['深证100', ['深证100']],
  ];
  const idxOf = (code, name) => {
    if (!name) return null;
    for (const [idx, keys] of IDX_RULES) if (keys.some((k) => name.includes(k))) return idx;
    return null;
  };
  // 名称映射：从参考站页面的 ETF 名称（refresh.py 用基金代码→名称；我们用 em.js 的 basket 名 + 代码兜底）
  const NAMES = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'natflow-names.json'), 'utf8'));

  const daily = [];
  let cum = 0;
  for (let i = 1; i < dates.length; i++) {
    const d = dates[i], p = dates[i - 1];
    let net = 0, mv = 0, subCount = 0, redCount = 0, splitCount = 0;
    const byIdx = {};
    for (const code of Object.keys(shares[d])) {
      const ds0 = shares[p][code], ds1 = shares[d][code];
      if (ds0 == null || ds1 == null) continue;
      if (ds0 > 0) {
        // 拆分/折算守卫（2026-11-07 参考 MARK7188 双向确认 + lymt95 除权检测）：
        // 份额比与价格比反向吻合 → 当日为拆分/折算，不计净申购（否则会毒化累计序列，出现 −19%~−24% 假跳变）
        const sr = ds1 / ds0;
        if (sr > 1.4 || sr < 0.714) {
          const c0 = closeOf(code, p), c1 = closeOf(code, d);
          if (c0 && c1 && Math.abs(sr * (c1 / c0) - 1) < 0.12) { splitCount++; continue; }
        }
      }
      const price = closeOf(code, d);
      if (price == null) continue;
      const nb = ((ds1 - ds0) / 1e8) * price; // 亿份差 × 元 = 亿元
      net += nb;
      mv += ds1 * price;
      if (ds1 > ds0) subCount++;
      if (ds1 < ds0) redCount++;
      const idx = idxOf(code, NAMES[code]);
      if (idx) byIdx[idx] = +(((byIdx[idx] || 0) + nb).toFixed(2));
    }
    cum += net;
    // 协同出击数 & 强度指数（2026-11-07 参考 ETF派）：多只同时放量 = 强信号
    const etfCount = Object.keys(shares[d] || {}).length;
    const synergy = etfCount > 0 ? Math.round(subCount / etfCount * 100) : 0;
    const absNet = Math.abs(net);
    // 逆势托底：指数急跌日仍在净申购 → 额外加分（国家队行为的标志性特征）
    const ic0 = idxCloseMap.get(p), ic1 = idxCloseMap.get(d);
    const idxPct = ic0 && ic1 ? (ic1 / ic0 - 1) * 100 : null;
    const rescue = idxPct != null && idxPct <= -0.5 && net > 0 ? Math.min(12, Math.round(Math.abs(idxPct) * 2 + absNet / 10)) : 0;
    const strength = Math.min(100, Math.round(
      Math.min(50, absNet / 5) +          // 净申购额贡献（500 亿封顶→50 分）
      Math.min(30, synergy * 0.3) +        // 协同度贡献（100% 封顶→30 分）
      Math.min(20, subCount * 2) +         // 申购家数贡献（10 只封顶→20 分）
      rescue                                // 逆势托底加分（≤12 分）
    ));
    daily.push({
      date: d,
      netYi: +net.toFixed(2),
      cumYi: +cum.toFixed(0),
      mvYi: +(mv / 1e8).toFixed(0),
      totalSharesYi: +(Object.values(shares[d]).reduce((a, b) => a + b, 0) / 1e8).toFixed(0),
      subCount,
      redCount,
      etfCount,
      splitCount,
      idxPct: idxPct == null ? null : +idxPct.toFixed(2),
      hs300: hsMap.get(d) || null,
      rescue,
      synergy,
      strength,
      byIdx,
    });
  }
  // 持仓追踪：当前总规模 vs 区间最高
  const mvSeries = daily.map((d) => d.mvYi).filter((v) => v > 0);
  const peakMvYi = Math.max(...mvSeries, 0);
  const curMvYi = mvSeries.at(-1) || 0;

  // 当日各 ETF 申购/赎回明细（折叠区表格数据源；拆分日跳过，避免假巨量）
  const latestByEtf = (() => {
    if (dates.length < 2) return [];
    const d = dates.at(-1), p = dates.at(-2);
    const rows = [];
    for (const code of Object.keys(shares[d] || {})) {
      const ds0 = shares[p][code], ds1 = shares[d][code];
      if (ds0 == null || ds1 == null) continue;
      const price = closeOf(code, d);
      if (price == null) continue;
      if (ds0 > 0) {
        const sr = ds1 / ds0;
        if (sr > 1.4 || sr < 0.714) {
          const c0 = closeOf(code, p);
          if (c0 && Math.abs(sr * (price / c0) - 1) < 0.12) continue; // 拆分/折算日
        }
      }
      const dS = (ds1 - ds0) / 1e8;
      rows.push({ code, name: NAMES[code] || code, dShares: +dS.toFixed(2), amountYi: +(dS * price).toFixed(2), curSharesYi: +(ds1 / 1e8).toFixed(1) });
    }
    return rows.sort((a, b) => Math.abs(b.amountYi) - Math.abs(a.amountYi));
  })();

  // 汇总卡：最新日 / 近一周(5) / 近一月(21) / 近半年(120) / 近一年(242) / 今年以来
  const sumLast = (n) => +daily.slice(-n).reduce((s, x) => s + x.netYi, 0).toFixed(0);
  const lastDate = dates.at(-1);
  const totals = {
    latest: daily.at(-1)?.netYi ?? 0,
    w1: sumLast(5), m1: sumLast(21), h1: sumLast(120), y1: sumLast(242),
    ytd: +daily.filter((x) => x.date.startsWith(lastDate.slice(0, 4))).reduce((s, x) => s + x.netYi, 0).toFixed(0),
    totalSharesYi: daily.at(-1)?.totalSharesYi ?? 0,
    days: dates.length,
  };

  let jiacang = null;
  try { jiacang = buildJiaCangIndex(shares, 242, closeOf); } catch { /* 可选 */ }
  // M3 汇金仓位区间（2026-11-07 参考 D2Rich/huijin-monitor）：区间=[B−(1−A), B]，A=十大持有人真值（半年频），B=当前份额/历史峰值份额
  let huijinRange = [];
  let holders = loadHolders();
  const codeList = [...allCodes];
  const missing = holders ? codeList.filter((c) => !holders.items[c]).length : codeList.length;
  const stale = !holders || Date.now() - (holders.fetchedAt || 0) > 7 * 24 * 3600_000;
  if (holders && (holders.fetchedAt || 0) > 0) {
    try { huijinRange = buildHuijinRange(shares, holders.items, NAMES); } catch { /* 可选 */ }
  }
  if (stale || missing > 3) {
    refreshHolders(codeList).catch(() => { /* 后台刷新失败下次再试 */ }); // 异步：本次先用旧值，完成后写盘
  }
  const out = { builtAt: Date.now(), lastDate, totals, daily, jiacang, huijinRange, latestByEtf, byIndexSample: daily.at(-1)?.byIdx || {}, holdings: { peakMvYi: +peakMvYi.toFixed(0), curMvYi: +curMvYi.toFixed(0), pctOfPeak: peakMvYi > 0 ? +(curMvYi / peakMvYi * 100).toFixed(1) : null } };
  try { fs.writeFileSync(CACHE_FILE, JSON.stringify({ ...out, daily: daily.slice(-400) })); } catch { /* 忽略 */ }
  return out;
}

// 加仓指数（2026-11-07 参考汪汪队ETF跟踪器移植）：100 × 当日池内总份额 ÷ 区间首日总份额。
// 高于 100 = 区间净加仓，低于 = 净减仓。不用「期初持仓比例」口径（信披已停、锚定失真）。
// 每日份额变化只对两日共有的代码计算（新标的纳入不膨胀 delta）；closeOf 传入时做拆分守卫。
export function buildJiaCangIndex(shares, rangeDays = 242, closeOf = null) {
  const dates = Object.keys(shares).sort();
  const tail = dates.slice(-rangeDays);
  if (tail.length < 2) return { dates: [], index: [], delta: [], totalSharesYi: [] };
  const baseTotal = Object.values(shares[tail[0]]).reduce((a, b) => a + b, 0);
  const index = [], delta = [], totalSharesYi = [];
  let prev = null;
  for (const d of tail) {
    const dayShares = shares[d];
    const codes = Object.keys(dayShares);
    const total = codes.reduce((a, c) => a + (dayShares[c] || 0), 0);
    totalSharesYi.push({ date: d, totalYi: +(total / 1e8).toFixed(0) });
    index.push({ date: d, idx: +(100 * total / baseTotal).toFixed(1) });
    if (prev) {
      let dSum = 0;
      for (const c of codes) {
        const s0 = shares[prev][c], s1 = dayShares[c];
        if (s0 == null || s1 == null) continue;
        if (closeOf && s0 > 0) {
          // 拆分/折算守卫：份额比×价格比 ≈ 1 → 跳过该只（防假巨量）
          const sr = s1 / s0;
          if (sr > 1.4 || sr < 0.714) {
            const c0 = closeOf(c, prev), c1 = closeOf(c, d);
            if (c0 && c1 && Math.abs(sr * (c1 / c0) - 1) < 0.12) continue;
          }
        }
        dSum += s1 - s0;
      }
      delta.push({ date: d, deltaYi: +(dSum / 1e8).toFixed(1) });
    }
    prev = d;
  }
  return { dates: tail, index, delta, totalSharesYi, baseTotalYi: +(baseTotal / 1e8).toFixed(0) };
}

// ═══ L1 真值层：基金「前十名基金份额持有人」中的汇金占比（半年报/年报口径，季报不披露）═══
// 数据源：新浪财经持有人转载页（GBK）。A = 该 ETF 中中央汇金（资管+投资）合计持有比例。
// 用途：M3 仓位区间 [B−(1−A), B]（huijin-monitor 口径）。数据半年频，磁盘缓存 7 天。
let holdersRefreshing = false;
function loadHolders() {
  try {
    const raw = JSON.parse(fs.readFileSync(HOLDERS_FILE, 'utf8'));
    return raw && raw.items ? raw : { fetchedAt: 0, items: {} };
  } catch { return { fetchedAt: 0, items: {} }; }
}

async function fetchHoldersA(code) {
  const url = 'https://stock.finance.sina.com.cn/fundInfo/view/FundInfo_JJCYR.php?symbol=' + code;
  const buf = await fetch(url, { headers: { Referer: 'https://finance.sina.com.cn/', 'User-Agent': 'Mozilla/5.0' } }).then((r) => r.arrayBuffer());
  const html = new TextDecoder('gbk').decode(buf);
  const rows = html.match(/<tr[^>]*>[\s\S]*?<\/tr>/g) || [];
  let pct = 0;
  for (const row of rows) {
    if (!row.includes('汇金')) continue;
    const tokens = row.replace(/<[^>]+>/g, '|').split('|').map((s) => s.trim()).filter(Boolean);
    // 结构：序号, 名称, 份额, 占比（十大持有人可能被压进同一个 <tr>，故按 token 配对而非按行尾取值）
    for (let i = 0; i < tokens.length; i++) {
      if (!tokens[i].includes('汇金')) continue;
      const v = parseFloat(String(tokens[i + 2] || '').replace(/,/g, ''));
      if (Number.isFinite(v) && v > 0 && v <= 100) pct += v; // 汇金资管 + 汇金投资 合计
    }
  }
  return pct > 0 ? { pct: +pct.toFixed(2), asOf: new Date().toISOString().slice(0, 10) } : null;
}

async function refreshHolders(codes) {
  if (holdersRefreshing) return;
  holdersRefreshing = true;
  try {
    const cur = loadHolders();
    const items = { ...cur.items };
    for (const code of codes) {
      try {
        const a = await fetchHoldersA(code);
        if (a) items[code] = a;
      } catch { /* 单只失败保留旧值 */ }
      await new Promise((r) => setTimeout(r, 180));
    }
    fs.writeFileSync(HOLDERS_FILE, JSON.stringify({ fetchedAt: Date.now(), items }));
  } finally {
    holdersRefreshing = false;
  }
}

// M3 仓位区间：B=当前份额/历史峰值份额（本缓存窗口 2021→今）；区间=[B−(1−A), B]
// 语义：假设峰值时点汇金占比 A、其余持有人份额不变，则当前汇金占该 ETF 份额比例 ∈ [下限, 上限]
function buildHuijinRange(shares, aMap, NAMES) {
  const dates = Object.keys(shares).sort();
  if (!dates.length || !aMap) return [];
  const codes = new Set();
  for (const d of dates) for (const c of Object.keys(shares[d])) codes.add(c);
  const out = [];
  for (const code of codes) {
    const a = aMap[code];
    if (!a || !a.pct) continue;
    let peak = 0, cur = null;
    for (const d of dates) {
      const s = shares[d][code];
      if (s == null) continue;
      if (s > peak) peak = s;
      cur = s; // dates 升序 → 最后一次赋值即最新
    }
    if (!peak || cur == null) continue;
    const B = cur / peak;
    const lo = Math.max(0, B - (1 - a.pct / 100));
    out.push({
      code, name: NAMES[code] || code,
      A: a.pct, asOf: a.asOf,
      lo: +(lo * 100).toFixed(1), hi: +(B * 100).toFixed(1),
      wide: +(a.pct).toFixed(1), // 区间宽度=A（锚定失真提示）
    });
  }
  return out.sort((x, y) => (y.lo + y.hi) / 2 - (x.lo + x.hi) / 2);
}

