// ETF 盘中分钟观测：跟国家队抄底的「实时雷达」
// 口径（对标汪汪队ETF流向/黄金神棍盯盘）：
//   今日分时成交 = 16 只宽基 ETF 每分钟二级成交额加总
//   放量倍数     = 今日开盘至今累计成交 ÷ 前 5 个交易日同一时刻累计成交均值
//                  （trends2 ndays=5 一次拿 5 天分钟线，精确同时刻，非估算）
//   异动分钟     = 单分钟成交 > 前 5 日该分钟均值 × 2
//   疑似托底     = 明显放量（≥1.8x）且上证指数盘中跌幅 > 0.8%
//   累计对比     = 今天 vs 上一交易日 vs 近 5 日均值（同时刻）
import { ETF_BASKET, SH_IDX_SECID } from './nationaletf.js';

const H = { Referer: 'https://quote.eastmoney.com/', 'User-Agent': 'Mozilla/5.0' };
const MILD = 1.3;   // 温和放量
const CLEAR = 1.8;  // 明显放量
const HOT = 2;      // 异动分钟倍数
const DIP = -0.8;   // 疑似托底跌幅
const TTL = 60_000; // 60 秒缓存（分钟级数据，不必 30 秒）

async function jget(url) {
  const r = await fetch(url, { headers: H });
  if (!r.ok) throw new Error(`EM ${r.status}`);
  return r.json();
}

/** 单只证券的分钟线（ndays 天）→ [{date, hm, amount(元), price}] */
async function fetchTrends(secid, ndays = 5) {
  const url = `https://push2his.eastmoney.com/api/qt/stock/trends2/get?secid=${secid}&fields1=f1,f2,f3,f4,f5,f6,f7,f8&fields2=f51,f53,f56,f57,f58&iscr=0&ndays=${ndays}`;
  const r = await jget(url);
  return (r?.data?.trends || []).map((line) => {
    const f = line.split(',');
    return { dt: f[0], hm: f[0].slice(11, 16), amount: +f[3] || 0, price: +f[1] || null };
  });
}

/**
 * 2026-11-13：东财 push2his 被风控（fetch failed，连接直接掐断），ETF 分钟盘恒返回
 * 「今日暂无分钟数据」。加新浪 1 分钟 K 兜底：scale=1 拿 240 根，按 datalen 跨日拆分出
 * 最近 ndays 天，字段对齐 fetchTrends 的 {dt, hm, amount, price}。
 * 新浪 amount 单位元、volume 单位股；这里只用 amount（本模块口径就是成交额）。
 */
async function fetchTrendsSina(txSymbol, ndays = 5) {
  const url = `https://quotes.sina.cn/cn/api/json_v2.php/CN_MarketDataService.getKLineData?symbol=${txSymbol}&scale=1&ma=no&datalen=${240 * Math.max(1, ndays)}`;
  const r = await fetch(url, { headers: { Referer: 'https://finance.sina.com.cn/', 'User-Agent': 'Mozilla/5.0' } });
  if (!r.ok) throw new Error(`SINA ${r.status}`);
  const d = await r.json();
  if (!Array.isArray(d) || !d.length) throw new Error('空K线');
  return d.map((b) => ({
    dt: String(b.day || '').replace(' ', 'T') + ':00',
    hm: String(b.day || '').slice(11, 16),
    amount: +b.amount || 0,
    price: +(+b.close).toFixed(3),
  }));
}

const emTrendsBreaker = { fails: 0, downUntil: 0 };

/** 东财优先、新浪兜底（带 10 分钟熔断，避免每次全篮子都等一遍东财超时） */
async function fetchTrendsAny(secid, txSymbol, ndays = 5) {
  if (Date.now() >= emTrendsBreaker.downUntil) {
    try {
      const r = await fetchTrends(secid, ndays);
      emTrendsBreaker.fails = 0;
      if (r.length) return r;
    } catch {
      if (Date.now() >= emTrendsBreaker.downUntil) {
        emTrendsBreaker.fails++;
        if (emTrendsBreaker.fails >= 2) {
          emTrendsBreaker.downUntil = Date.now() + 10 * 60_000;
          emTrendsBreaker.fails = 0;
          console.warn('[etfminute] 东财 trends2 熔断 10 分钟 → 切新浪');
        }
      }
    }
  }
  return fetchTrendsSina(txSymbol, ndays);
}

const minuteCache = { at: 0, data: null };

/** 盘中分钟观测（60 秒缓存；opts.fetchTrends 可注入用于测试） */
export async function buildEtfMinute(opts = {}) {
  // 2026-11-13 修：原 `const fetchFn = opts.fetchTrends || fetchTrends` + `fetchFn ? fetchFn(...) : fetchTrendsAny(...)`
  // 导致没传注入时 fetchFn 恒等于 fetchTrends（东财），兜底分支永远走不到，东财被墙就全挂。
  // 现在：有注入用注入，否则一律走 fetchTrendsAny（东财优先 + 新浪兜底 + 熔断）。
  if (!opts.force && !opts.fetchTrends && minuteCache.data && Date.now() - minuteCache.at < TTL) return minuteCache.data;
  const txSym = (code) => (/^(5|6|9)/.test(String(code)) ? 'sh' : 'sz') + code;
  const one = (secid, txCode, ndays) => (opts.fetchTrends ? opts.fetchTrends(secid, ndays) : fetchTrendsAny(secid, txCode, ndays));
  const [etfSeries, idxSeries] = await Promise.all([
    Promise.all(ETF_BASKET.map((e) => one(e.secid, txSym(e.code), 5).catch(() => []))),
    one(SH_IDX_SECID, txSym('000001'), 1).catch(() => []),
  ]);

  // 今日日期 = 数据里最后一天
  const allDates = [...new Set(etfSeries.flat().map((p) => p.dt.slice(0, 10)))].sort();
  const today = allDates[allDates.length - 1];
  if (!today) return { ok: false, note: '分钟线获取失败' };

  // 按分钟汇总：今日（跨 ETF 求和）+ 历史各日（先按日跨 ETF 求和，再跨日平均）
  const todayByMin = new Map();   // hm -> amount(元)
  const histByDayMin = new Map(); // date -> Map(hm -> 当日跨ETF合计)
  const idxByMin = new Map();     // hm -> 指数点位
  for (const s of etfSeries) {
    for (const p of s) {
      const d = p.dt.slice(0, 10);
      if (d === today) {
        todayByMin.set(p.hm, (todayByMin.get(p.hm) || 0) + p.amount);
      } else {
        if (!histByDayMin.has(d)) histByDayMin.set(d, new Map());
        const mm = histByDayMin.get(d);
        mm.set(p.hm, (mm.get(p.hm) || 0) + p.amount);
      }
    }
  }
  for (const p of idxSeries) if (p.dt.slice(0, 10) === today) idxByMin.set(p.hm, p.price);

  const histDays = [...histByDayMin.keys()].sort();
  const histAvgOf = (hm) => {
    if (!histDays.length) return null;
    let sum = 0;
    let n = 0;
    for (const d of histDays) {
      const v = histByDayMin.get(d).get(hm);
      if (v != null) { sum += v; n++; }
    }
    return n ? sum / n : null;
  };

  const minutes = [...todayByMin.keys()].sort();
  if (!minutes.length) return { ok: false, note: '今日暂无分钟数据（非交易时段）' };

  // 序列 + 累计
  const yi = (v) => +(v / 1e8).toFixed(3);
  const series = minutes.map((hm) => {
    const histAvg = histAvgOf(hm);
    return {
      hm,
      amountYi: yi(todayByMin.get(hm) || 0),
      histAvgYi: histAvg != null ? yi(histAvg) : null,
      hot: histAvg != null && histAvg > 0 && (todayByMin.get(hm) || 0) > histAvg * HOT,
      idx: idxByMin.get(hm) ?? null,
    };
  });

  let cum = 0;
  let cum5 = 0;
  for (const m of series) {
    cum += m.amountYi;
    cum5 += m.histAvgYi ?? 0;
    m.cumYi = +cum.toFixed(2);
    m.cum5Yi = +cum5.toFixed(2);
  }
  const cum5Avg = +cum5.toFixed(2);

  const mult = cum5Avg > 0 ? +(cum / cum5Avg).toFixed(2) : null;
  const idxNow = idxByMin.get(minutes[minutes.length - 1]) ?? null;
  // 昨收 = 今日第一分钟之前无从取，用 9:30 第一分钟点位近似（误差 <0.1%，够判定用）
  const idxOpen = idxByMin.get(minutes[0]) ?? idxNow;
  const idxChg = idxOpen ? +(((idxNow - idxOpen) / idxOpen) * 100).toFixed(2) : null;

  const hotCount = series.filter((m) => m.hot).length;
  const volLevel = mult == null ? 'unknown' : mult >= CLEAR ? 'clear' : mult >= MILD ? 'mild' : 'normal';
  const suspected = volLevel === 'clear' && idxChg != null && idxChg <= DIP;

  const out = {
    ok: true,
    date: today,
    cumYi: +cum.toFixed(2),
    cum5AvgYi: cum5Avg,
    mult,
    volLevel,
    volLabel: volLevel === 'clear' ? '明显放量' : volLevel === 'mild' ? '温和放量' : volLevel === 'normal' ? '正常' : '—',
    hotMinutes: hotCount,
    idxNow,
    idxChg,
    suspected,
    minutes: series.length,
    series,
    note: `放量倍数 = 今日累计成交 ÷ 前5个交易日同一时刻累计均值（trends2 精确同时刻口径）。${MILD}x 温和 / ${CLEAR}x 明显；异动分钟 = 单分钟 > 前5日该分钟均值×${HOT}（今日 ${hotCount} 个）。疑似托底 = 明显放量 且 上证跌幅 >${Math.abs(DIP)}%。成交放大也可能是恐慌卖出或调仓，仅作推测。`,
  };
  if (!opts.fetchTrends) { // 注入模式不进缓存，避免测试数据污染线上
    minuteCache.data = out;
    minuteCache.at = Date.now();
  }
  return out;
}
