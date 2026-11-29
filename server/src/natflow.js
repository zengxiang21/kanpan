// 国家队ETF每日净买入计算层（2026-11-07 参考开源实现 wwww1998/national-team-etf-flow 移植）：
// 净买入/净卖出 = (当日份额 − 前一交易日份额) × 当日收盘价（亿元）
// 份额来源：沪深交易所每日 ETF 份额（参考站用 akshare 抓取并公开缓存，本项目直接复用其缓存 + 每日增量）
// 收盘价来源：腾讯日K（夜间可用）。指数涨跌：中证全指（参考站主图口径）。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchGBK } from './em.js';
import { buildIntradaySnapshot } from './etfflow.js';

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
// 官方交易所直连份额抓取（2026-11-26：摆脱对第三方 GitHub Actions 断更/漏票的单一依赖）
// 上交所：单次请求拿到全市场 ETF 份额（TOT_VOL 单位万份 → ×10000）
async function fetchSseSharesByDate(dateIso) {
  const url = `https://query.sse.com.cn/commonQuery.do?sqlId=COMMON_SSE_ZQPZ_ETFZL_XXPL_ETFGM_SEARCH_L&STAT_DATE=${dateIso}&isPagination=true&pageHelp.pageSize=2000&pageHelp.pageNo=1`;
  const r = await fetch(url, {
    headers: { Referer: 'https://www.sse.com.cn/', 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126.0' },
    signal: AbortSignal.timeout(12000),
  });
  if (!r.ok) return null;
  const j = await r.json();
  const rows = j?.pageHelp?.data || j?.result || [];
  if (!Array.isArray(rows) || !rows.length) return null;
  const map = {};
  for (const x of rows) {
    const code = String(x.SEC_CODE || '').trim();
    const volWan = parseFloat(String(x.TOT_VOL || '').replace(/,/g, ''));
    if (/^\d{6}$/.test(code) && Number.isFinite(volWan) && volWan > 0) {
      map[code] = Math.round(volWan * 10000);
    }
  }
  return Object.keys(map).length > 50 ? map : null;
}

// 深交所：按标的精确查当日最新份额（dqgm 单位万份 → ×10000；subname 为真实最新交易日 YYYY-MM-DD）
async function fetchSzseLatestShares(szCodes) {
  const headers = {
    Referer: 'https://www.szse.cn/market/product/list/etfList/index.html',
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126.0',
  };
  const map = {};
  let latestIso = '';
  let idx = 0;
  const worker = async () => {
    while (idx < szCodes.length) {
      const code = szCodes[idx++];
      try {
        const u = `https://www.szse.cn/api/report/ShowReport/data?SHOWTYPE=JSON&CATALOGID=1945&TABKEY=tab1&txtQueryKeyAndJC=${code}`;
        const j = await fetch(u, { headers, signal: AbortSignal.timeout(10000) }).then((r) => r.json());
        const sub = String(j?.[0]?.metadata?.subname || '').trim();
        const rows = j?.[0]?.data || [];
        const hit = rows.find((x) => String(x.sys_key || '').includes(code));
        if (hit && /^\d{4}-\d{2}-\d{2}$/.test(sub)) {
          const volWan = parseFloat(String(hit.dqgm || '').replace(/,/g, ''));
          if (Number.isFinite(volWan) && volWan > 0) {
            if (!latestIso || sub > latestIso) latestIso = sub;
            map[code] = { shares: Math.round(volWan * 10000), date: sub };
          }
        }
      } catch { /* 单只失败跳过 */ }
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  if (!latestIso) return null;
  const out = {};
  for (const [c, v] of Object.entries(map)) {
    if (v.date === latestIso) out[c] = v.shares;
  }
  return { dateIso: latestIso, dateKey: latestIso.replace(/-/g, ''), map: out };
}

let sharesRefreshing = false;
export async function refreshSharesCache() {
  if (sharesRefreshing) return { ok: false, reason: 'busy' };
  sharesRefreshing = true;
  try {
    const local = JSON.parse(fs.readFileSync(SHARES_FILE, 'utf8'));
    const localLast = Object.keys(local.shares || {}).sort().at(-1) || '';
    let merged = { ...(local.shares || {}) };
    let changed = false;
    let remoteMeta = {};

    // ① 先合并参考站 GitHub 缓存（若有更新）
    for (const u of REFERENCE_URLS) {
      try {
        const t = await fetch(u, { signal: AbortSignal.timeout(12000), headers: { 'User-Agent': 'Mozilla/5.0' } }).then((r) => r.text());
        const j = JSON.parse(t);
        if (j && j.shares && Object.keys(j.shares).length > 100) {
          const remoteLast = Object.keys(j.shares).sort().at(-1) || '';
          remoteMeta = { deep_start: j.deep_start, trade_days: j.trade_days, hist_done: j.hist_done };
          if (remoteLast > localLast) {
            merged = { ...merged, ...j.shares };
            changed = true;
          }
          break;
        }
      } catch { /* 下一个源 */ }
    }

    // ② 构建标准 35 只宽基 ETF 代码池（取近 5 个交易日并集，防止上游某天漏抓）
    const recentDays = Object.keys(merged).sort().slice(-5);
    const codePool = new Set();
    for (const d of recentDays) for (const c of Object.keys(merged[d] || {})) codePool.add(c);
    const shCodes = [...codePool].filter((c) => c.startsWith('5'));
    const szCodes = [...codePool].filter((c) => !c.startsWith('5'));

    // ③ 官方沪深交易所直连补齐：先查深交所最新交易日，再查同日上交所，双边达标则写入最新交易日
    try {
      const szRes = szCodes.length ? await fetchSzseLatestShares(szCodes) : null;
      if (szRes && Object.keys(szRes.map).length >= Math.floor(szCodes.length * 0.8)) {
        const sseMap = await fetchSseSharesByDate(szRes.dateIso);
        const dayObj = { ...(merged[szRes.dateKey] || {}) };
        let shOk = 0;
        for (const c of shCodes) {
          if (sseMap && sseMap[c] > 0) { dayObj[c] = sseMap[c]; shOk++; }
        }
        let szOk = 0;
        for (const c of szCodes) {
          if (szRes.map[c] > 0) { dayObj[c] = szRes.map[c]; szOk++; }
        }
        if (shOk >= Math.floor(shCodes.length * 0.8) && szOk >= Math.floor(szCodes.length * 0.8)) {
          const prevDayObj = merged[szRes.dateKey] || {};
          const prevCount = Object.keys(prevDayObj).length;
          if (!merged[szRes.dateKey] || Object.keys(dayObj).length > prevCount) {
            merged[szRes.dateKey] = dayObj;
            changed = true;
            console.log(`[natflow] 官方交易所直连补齐 ${szRes.dateKey}：沪 ${shOk}/${shCodes.length} · 深 ${szOk}/${szCodes.length}`);
          }
        }
      }
      // 校准近 5 个交易日的全部上交所 ETF（不仅补漏，还覆盖上游 wwww1998 偶尔写入陈旧/错误份额的问题，
      // 如 20261124 上游 510330/588000 等 13 只与上交所官方结算份额偏差达数亿份）
      const checkDays = Object.keys(merged).sort().slice(-5);
      for (const dk of checkDays) {
        const iso = `${dk.slice(0, 4)}-${dk.slice(4, 6)}-${dk.slice(6, 8)}`;
        const sseMap = await fetchSseSharesByDate(iso);
        if (sseMap) {
          let fixed = 0;
          for (const c of shCodes) {
            const off = sseMap[c];
            if (!(off > 0)) continue;
            const cur = merged[dk]?.[c];
            if (cur == null || Math.abs(off - cur) > Math.max(10000, off * 0.0002)) {
              merged[dk][c] = off;
              fixed++;
            }
          }
          if (fixed > 0) {
            changed = true;
            console.log(`[natflow] 上交所官方份额校准 ${dk}：更新 ${fixed} 只`);
          }
        }
      }
    } catch (e) {
      console.warn('[natflow] 交易所直连份额抓取跳过:', e.message);
    }

    const finalLast = Object.keys(merged).sort().at(-1) || localLast;
    if (!changed) return { ok: true, updated: false, lastDate: finalLast };
    const out = {
      shares: merged,
      deep_start: remoteMeta.deep_start ?? local.deep_start,
      trade_days: remoteMeta.trade_days ?? local.trade_days,
      hist_done: remoteMeta.hist_done ?? local.hist_done,
    };
    fs.writeFileSync(SHARES_FILE, JSON.stringify(out));
    sharesData = null;
    // 2026-11-27 修：绝不清空 natflowMem 或删除 CACHE_FILE（此前删缓存会导致下一次打开页面
    // 同步阻塞 17~40 秒重算 61 条新浪日K，手机端 18s 超时直接打不开）。
    // 改为保留旧缓存供 SWR 秒回，同时后台异步重算并原子替换缓存。
    if (!natflowInflight) {
      natflowInflight = computeNatFlow(true).then((fresh) => {
        if (fresh?.daily?.length) natflowMem = fresh;
        return fresh;
      }).catch(() => {}).finally(() => { natflowInflight = null; });
    }
    return { ok: true, updated: true, lastDate: finalLast, prevDate: localLast };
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

// 盘中国家队护盘实时估算（纯 SWR：有缓存秒回，后台异步刷新，绝不阻塞 /api/natflow 哪怕 1 毫秒）
let intraEstCache = { at: 0, data: null };
let intraEstInflight = null;
function triggerIntradayRescueRefresh() {
  if (intraEstInflight) return intraEstInflight;
  intraEstInflight = (async () => {
    try {
      const snap = await Promise.race([
        buildIntradaySnapshot(),
        new Promise((r) => setTimeout(() => r(null), 4000)),
      ]);
      if (!snap) return intraEstCache.data;
      const events = snap.events || [];
      const pulseYi = +events.reduce((s, e) => s + (Number(e.winYi) || 0), 0).toFixed(2);
      const mult = snap.mult;
      const excessYi = (snap.cumYi > 0 && snap.baseYi > 0 && snap.cumYi > snap.baseYi)
        ? +(snap.cumYi - snap.baseYi).toFixed(1)
        : 0;
      const estInflowYi = +(Math.max(pulseYi, excessYi * 0.45)).toFixed(1);
      const active = (mult != null && mult >= 1.35) || pulseYi >= 2.0;
      const verdict = active
        ? `🛡 盘中宽基显著放量（同刻量比 ${mult ?? '—'}x · 大单脉冲累计 ${pulseYi} 亿），疑似国家队盘中进场托底约 ~${estInflowYi} 亿`
        : `盘中 16 只宽基 ETF 累计成交 ${snap.cumYi || 0} 亿（同刻量比 ${mult ?? '—'}x），暂未触发大额异常护盘脉冲`;
      const out = {
        phase: snap.phase,
        time: snap.time,
        cumYi: snap.cumYi,
        baseYi: snap.baseYi,
        mult,
        pulseYi,
        estInflowYi,
        active,
        eventCount: events.length,
        topEvents: events.slice(0, 4),
        verdict,
      };
      intraEstCache = { at: Date.now(), data: out };
      return out;
    } catch {
      return intraEstCache.data;
    } finally {
      intraEstInflight = null;
    }
  })();
  return intraEstInflight;
}
function getIntradayRescueEstimateSWR() {
  if (!intraEstCache.data || Date.now() - intraEstCache.at >= 45_000) {
    triggerIntradayRescueRefresh();
  }
  return intraEstCache.data;
}

let natflowMem = null;
let natflowInflight = null;

// 主计算：每日净买入（合计 + 按指数）+ 持仓总份额曲线 + 盘中实时护盘估算
// 2026-11-24 修复：改为 Stale-While-Revalidate + 6 并发拉新浪日K，杜绝每小时缓存过期时 40 秒卡死导致前端超时变空
export async function buildNatFlow(force = false) {
  let cached = natflowMem;
  if (!cached) {
    try {
      cached = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'));
      if (cached?.daily?.length) {
        if (cached.daily.length > 400) cached = { ...cached, daily: cached.daily.slice(-400) };
        natflowMem = cached;
      }
    } catch { /* 无缓存 */ }
  }
  const hasUsable = !!(cached && Array.isArray(cached.daily) && cached.daily.length > 0);
  if (!force && hasUsable) {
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
    const isStale = Date.now() - (cached.builtAt || 0) >= 60 * 60_000;
    if (isStale && !natflowInflight) {
      // 后台异步重算，绝不阻塞当前请求
      natflowInflight = computeNatFlow(false).then((fresh) => {
        if (fresh?.daily?.length) natflowMem = fresh;
      }).catch(() => {}).finally(() => { natflowInflight = null; });
    }
    const intradayEstimate = getIntradayRescueEstimateSWR();
    return { ...cached, intradayEstimate };
  }
  if (!natflowInflight) {
    natflowInflight = computeNatFlow(force).then((fresh) => {
      if (fresh?.daily?.length) natflowMem = fresh;
      return fresh;
    }).finally(() => { natflowInflight = null; });
  }
  const fresh = await natflowInflight;
  return fresh?.daily?.length ? fresh : (cached || fresh);
}

async function computeNatFlow(force = false) {
  const shares = loadShares(force);
  const dates = Object.keys(shares).sort();
  if (dates.length < 2) return { daily: [], totals: {}, byIndex: {}, note: '份额缓存为空' };

  // 指数收盘序列（并发拉取）
  const idxClose = {};
  const freshEnough = (arr) => {
    const lastD = arr?.at(-1)?.date || '';
    if (!lastD || !dates.length) return false;
    const ref = dates.at(-1);
    return Math.abs(Number(ref) - Number(lastD)) <= 7;
  };
  await Promise.all(Object.entries(IDX_SYMBOLS).map(async ([name, sym]) => {
    try {
      const arr = await fetchCloseSeries(sym, 1300);
      if (!freshEnough(arr)) throw new Error('stale:' + arr.at(-1)?.date);
      idxClose[name] = arr;
    } catch {
      if (name === '中证全指') { try { idxClose[name] = await fetchCloseSeries('sh000300', 1300); } catch { /* 可选 */ } }
    }
  }));

  // 全部涉及代码
  const allCodes = new Set();
  for (const d of dates) for (const c of Object.keys(shares[d])) allCodes.add(c);

  // 收盘价序列（限并发 6，原串行 55 只耗 35~60 秒导致前端超时）
  const closeMap = new Map();
  const fetchCodeList = [...allCodes];
  let ci = 0;
  const worker = async () => {
    while (ci < fetchCodeList.length) {
      const code = fetchCodeList[ci++];
      const sym = (/^(5|6|9)/.test(code) ? 'sh' : 'sz') + code;
      try { closeMap.set(code, await fetchCloseSeries(sym, 1300)); } catch { /* 单只失败跳过 */ }
    }
  };
  await Promise.all([worker(), worker(), worker(), worker(), worker(), worker()]);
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
    // 协同出击数 & 强度指数（方向一致：净申购日看申购家数，净赎回日看赎回家数，不再混用）
    const etfCount = Object.keys(shares[d] || {}).length;
    const activeCount = net >= 0 ? subCount : redCount;
    const synergy = etfCount > 0 ? Math.round(activeCount / etfCount * 100) : 0;
    const absNet = Math.abs(net);
    // 逆势托底：指数急跌日仍在净申购 → 额外加分（国家队行为的标志性特征）
    const ic0 = idxCloseMap.get(p), ic1 = idxCloseMap.get(d);
    const idxPct = ic0 && ic1 ? (ic1 / ic0 - 1) * 100 : null;
    const rescue = idxPct != null && idxPct <= -0.5 && net > 0 ? Math.min(12, Math.round(Math.abs(idxPct) * 2 + absNet / 10)) : 0;
    const strength = Math.min(100, Math.round(
      Math.min(50, absNet / 5) +          // 净申赎额贡献（250 亿封顶→50 分）
      Math.min(30, synergy * 0.3) +        // 协同度贡献（100% 封顶→30 分）
      Math.min(20, activeCount * 1.0) +    // 同向家数贡献（20 只封顶→20 分）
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
  // 16 只宽基篮子 × 近 N 交易日 申赎全景热力图数据（2026-11-17 内部化 wj624 外部看板精华）
  const HEAT_DAYS = 40;
  const perEtf = (() => {
    if (dates.length < 2) return null;
    const dList = dates.slice(-HEAT_DAYS);
    const etfs = [];
    for (const code of Object.keys(shares[dList.at(-1)] || {})) {
      const name = NAMES[code] || code;
      const deltas = [];
      for (let i = 1; i < dList.length; i++) {
        const d = dList[i], p = dList[i - 1];
        const ds0 = shares[p]?.[code], ds1 = shares[d]?.[code];
        if (ds0 == null || ds1 == null || ds0 <= 0) { deltas.push(null); continue; }
        const sr = ds1 / ds0;
        if (sr > 1.4 || sr < 0.714) { deltas.push(null); continue; } // 拆分/折算日置空
        const price = closeOf(code, d);
        if (price == null) { deltas.push(null); continue; }
        deltas.push(+(((ds1 - ds0) / 1e8) * price).toFixed(2));
      }
      etfs.push({ code, name, deltas });
    }
    return { dates: dList.slice(1).map((d) => d.slice(4, 6) + '/' + d.slice(6, 8)), etfs };
  })();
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
  const intradayEstimate = getIntradayRescueEstimateSWR();
  const trimmedDaily = daily.slice(-400);
  const out = { builtAt: Date.now(), lastDate, totals, daily: trimmedDaily, jiacang, huijinRange, latestByEtf, perEtf, byIndexSample: daily.at(-1)?.byIdx || {}, holdings: { peakMvYi: +peakMvYi.toFixed(0), curMvYi: +curMvYi.toFixed(0), pctOfPeak: peakMvYi > 0 ? +(curMvYi / peakMvYi * 100).toFixed(1) : null }, intradayEstimate };
  try { fs.writeFileSync(CACHE_FILE, JSON.stringify(out)); } catch { /* 忽略 */ }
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

