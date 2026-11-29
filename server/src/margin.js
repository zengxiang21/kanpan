// 两融余额 + 机构爆仓风险判断
//
// 数据源：东方财富数据中心（datacenter-web.eastmoney.com）
//   市场汇总 RPTA_RZRQ_LSHJ    融资余额/占流通市值比/融资净买入，实测 671 页 ≈13 年日频
//   个股明细 RPTA_WEB_RZRQ_GGMX 按日期取全市场个股融资余额（实测单日 4486 只）
//
// 「机构爆仓」怎么定义（重要，避免做成拍脑袋指标）：
// 融资盘被强平的触发条件是维持担保比例跌到平仓线（通常 130%），
// 即持仓市值相对负债缩水约 23%。所以爆仓压力可分解为三个可观测因子：
//   1) 杠杆水位：融资余额/流通市值 的历史百分位——水位越高，同等跌幅下越容易连环强平
//   2) 融资盘集中度：个股融资余额占流通比高的票（>5% 即为高杠杆筹码），
//      当日跌幅越大，该股融资盘浮亏越深，越接近强平
//   3) 去杠杆速度：融资余额单日/多日降幅，以及净买入连续为负的天数
//      ——已发生的强平会直接体现为余额快速下降
// 这三项都来自公开数据，不依赖任何内部消息。
//
// 必须说明的局限：
//   - 算不出「具体某家机构是否爆仓」，那是非公开信息；这里算的是
//     「市场层面的强平压力」和「当天哪些融资重仓股最危险」。
//   - 维持担保比例、平仓线因券商和客户而异，本模块用统一的 130% 经验值
//     做定性判断，不用于精确计算。

const HEADERS_EM = { Referer: 'https://data.eastmoney.com', 'User-Agent': 'Mozilla/5.0' };
const SUMMARY_API = 'https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPTA_RZRQ_LSHJ';
const DETAIL_API = 'https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPTA_WEB_RZRQ_GGMX';

// ---------- 历史极值与「距极值距离」（抄底/逃顶刻度） ----------
// 为什么要全量历史：日常汇总只拉 600 日（约 2.4 年），2015 杠杆牛顶（水位 4.7%）、
// 2019 历史最低（0.711 万亿 / 1.9%）都不在窗口内，不拉全量就回答不了
// 「距离历史顶/底还有多远」。东财该报表单页上限 800 行，5 页覆盖 2010-05 至今。
// 极值只在创新高/新低时才变，模块级缓存 6 小时，避免每次请求都拉 5 页。
const EXTREMES_CACHE = { at: 0, data: null };
const EXTREMES_TTL = 6 * 3600 * 1000;

async function fetchLongHistory() {
  const pages = await Promise.all([1, 2, 3, 4, 5].map(async (pn) => {
    const url = `${SUMMARY_API}&columns=ALL&pageNumber=${pn}&pageSize=800&sortColumns=dim_date&sortTypes=-1&source=WEB&client=WEB`;
    try {
      const r = await getJson(url, 6000);
      return r?.result?.data || [];
    } catch { return []; }
  }));
  return pages.flat();
}

/** 有序数组的百分位：v 小于其中多少比例的值（0-100） */
function pctOfSorted(sorted, v) {
  let lo = 0, hi = sorted.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (sorted[mid] < v) lo = mid + 1; else hi = mid; }
  return +((lo / sorted.length) * 100).toFixed(1);
}

function computeExtremes(allRows) {
  // 只取 2015 年至今：2010-2014 是业务起步期（余额从 6 亿爬到万亿级，
  // 最低点永远是起步那天，「距底」没有意义）。2015 至今覆盖完整的现代周期——
  // 2015 杠杆泡沫(水位 4.7%) → 股灾 → 2018 熊市 → 2019-02 历史底(0.711 万亿/1.9%)
  // → 2024 两轮流动性危机 → 2026-06 绝对值顶(3.01 万亿)，顶和底都有真实参照。
  const rows = allRows.filter((x) => String(x.DIM_DATE).slice(0, 4) >= '2015');
  if (!rows.length) return null;
  let balMax = rows[0], balMin = rows[0], ratioMax = rows[0], ratioMin = rows[0];
  for (const x of rows) {
    if (Number(x.RZYE) > Number(balMax.RZYE)) balMax = x;
    if (Number(x.RZYE) < Number(balMin.RZYE)) balMin = x;
    if (Number(x.RZYEZB) > Number(ratioMax.RZYEZB)) ratioMax = x;
    if (Number(x.RZYEZB) < Number(ratioMin.RZYEZB)) ratioMin = x;
  }
  const yi = (v) => +(v / 1e8).toFixed(0);
  // 全量水位排序数组：给「每日百分位」做二分查找用（不下发给前端）
  const ratioSorted = rows.map((x) => Number(x.RZYEZB)).filter(Number.isFinite).sort((a, b) => a - b);

  return {
    windowStart: String(rows[rows.length - 1].DIM_DATE).slice(0, 10),
    windowEnd: String(rows[0].DIM_DATE).slice(0, 10),
    samples: rows.length,
    ratioSorted,
    // 每个交易日（2015 至今全量）的水位百分位——「所有日期占的百分位」
    ratioPctTrend: rows
      .slice()
      .reverse()
      .map((x) => [String(x.DIM_DATE).slice(0, 10), pctOfSorted(ratioSorted, Number(x.RZYEZB))]),
    balanceMax: { yi: yi(Number(balMax.RZYE)), date: String(balMax.DIM_DATE).slice(0, 10) },
    balanceMin: { yi: yi(Number(balMin.RZYE)), date: String(balMin.DIM_DATE).slice(0, 10) },
    ratioMax: { value: +Number(ratioMax.RZYEZB).toFixed(3), date: String(ratioMax.DIM_DATE).slice(0, 10) },
    ratioMin: { value: +Number(ratioMin.RZYEZB).toFixed(3), date: String(ratioMin.DIM_DATE).slice(0, 10) },
  };
}

/** 取历史极值（带 6 小时缓存；拉取失败返回 null，不影响主流程） */
async function getExtremes() {
  if (EXTREMES_CACHE.data && Date.now() - EXTREMES_CACHE.at < EXTREMES_TTL) return EXTREMES_CACHE.data;
  try {
    const rows = await fetchLongHistory();
    const ex = computeExtremes(rows);
    if (ex) { EXTREMES_CACHE.data = ex; EXTREMES_CACHE.at = Date.now(); }
    return ex;
  } catch (e) {
    console.warn('[margin] 极值全量拉取失败', e.message);
    return EXTREMES_CACHE.data;
  }
}

// 经验阈值（可按实盘感受调整）
const HIGH_LEVERAGE_PCT = 5;   // 个股融资余额占流通比超过此值视为高杠杆筹码
const MARGIN_CALL_RATIO = 130; // 常见维持担保比例平仓线（%）

async function getJson(url, timeoutMs = 6500) {
  const r = await fetch(url, { headers: HEADERS_EM, signal: AbortSignal.timeout(timeoutMs) });
  if (!r.ok) throw new Error(`东财 HTTP ${r.status}`);
  return r.json();
}

function pctOf(values, v) {
  if (!values.length || v == null) return null;
  let below = 0;
  for (const x of values) if (x < v) below++;
  return +((below / values.length) * 100).toFixed(1);
}

/** 把 YYYYMMDD / YYYY-MM-DD / Date 统一成 YYYY-MM-DD；无法解析返回 null */
function normDate(v) {
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  const s = String(v || '').trim().slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  if (/^\d{8}$/.test(s)) return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  return null;
}

function levelOf(pct) {
  if (pct == null) return { label: '未知', cls: 'muted' };
  if (pct >= 90) return { label: '极高', cls: 'up' };
  if (pct >= 70) return { label: '偏高', cls: 'warn' };
  if (pct >= 30) return { label: '中性', cls: '' };
  if (pct >= 10) return { label: '偏低', cls: 'down' };
  return { label: '极低', cls: 'down' };
}

/**
 * 两融市场汇总 + 杠杆水位百分位
 * @param {number} pages 拉多少页历史算百分位（每页 20 条，默认 30 页 ≈600 交易日）
 */
export async function buildMarginSummary(pages = 30) {
  const n = Number.isFinite(Number(pages)) && Number(pages) > 0 ? Math.min(60, Math.floor(Number(pages))) : 30;
  const url = `${SUMMARY_API}&columns=ALL&pageNumber=1&pageSize=${n * 20}&sortColumns=dim_date&sortTypes=-1&source=WEB&client=WEB`;
  const r = await getJson(url);
  const data = (r?.result?.data || []).slice().reverse(); // 升序
  if (!data.length) throw new Error('两融汇总无数据');

  const latest = data[data.length - 1];
  const ratioSeries = data.map((x) => Number(x.RZYEZB)).filter(Number.isFinite);
  const balanceSeries = data.map((x) => Number(x.RZYE)).filter(Number.isFinite);

  const ratio = Number(latest.RZYEZB);
  const balance = Number(latest.RZYE);
  const netBuy = Number(latest.RZJME);

  // 近 5 日融资余额变化（已发生强平会体现为快速下降）
  const last5 = data.slice(-5);
  const chg5d = last5.length > 1 && last5[0].RZYE
    ? +(((balance - last5[0].RZYE) / last5[0].RZYE) * 100).toFixed(2)
    : null;
  // 区间高点与当前回撤（判断去杠杆深度的核心：历史顶 2026-06-25 3.01 万亿，
  // 2015 年那轮从 2.267 万亿缩到 0.904 万亿、回撤 60% 才是深度出清）
  const peakRow = data.reduce((a, b) => (Number(b.RZYE) > Number(a.RZYE) ? b : a), data[0]);
  const peak = Number(peakRow.RZYE);
  const peakDate = String(peakRow.DIM_DATE).slice(0, 10);
  const drawdownPct = peak > 0 ? +(((balance - peak) / peak) * 100).toFixed(1) : null;

  // 连续净买入为负的天数（去杠杆持续性）
  let negStreak = 0;
  for (let i = data.length - 1; i >= 0; i--) {
    if (Number(data[i].RZJME) < 0) negStreak++;
    else break;
  }

  // 杠杆资金活跃度与做空水位（RZMRE/RZCHE/RQYE/RZRQYE 东财汇总本就返回，之前未 surfaced）
  const yi = (v) => +(v / 1e8).toFixed(0);
  const buy = Number(latest.RZMRE) || 0;    // 融资买入额
  const repay = Number(latest.RZCHE) || 0;  // 融资偿还额
  const shortBal = Number(latest.RQYE) || 0; // 融券余额
  const total = Number(latest.RZRQYE) || 0;  // 两融余额总额

  return {
    date: String(latest.DIM_DATE).slice(0, 10),
    balance,
    balanceYi: +(balance / 1e8).toFixed(0),
    balanceWanYi: +(balance / 1e12).toFixed(3),
    ratio: +ratio.toFixed(3),
    netBuy,
    netBuyYi: +(netBuy / 1e8).toFixed(1),
    floatCap: Number(latest.LTSZ),
    floatCapWanYi: +(Number(latest.LTSZ) / 1e12).toFixed(1),
    pctAll: pctOf(ratioSeries, ratio),
    pctBalance: pctOf(balanceSeries, balance),
    level: levelOf(pctOf(ratioSeries, ratio)),
    chg5d,
    negStreak,
    // 融资买入/偿还（杠杆资金活跃度）
    buyYi: yi(buy),
    buy5dYi: yi(Number(latest.RZMRE5D) || 0),
    buy10dYi: yi(Number(latest.RZMRE10D) || 0),
    repayYi: yi(repay),
    buyRepayRatio: buy > 0 ? +(repay / buy).toFixed(2) : null,
    // 融券（做空水位）与两融总额
    shortBalYi: yi(shortBal),
    shortBalPct: total > 0 ? +((shortBal / total) * 100).toFixed(2) : null,
    totalYi: yi(total),
    // 多日累计净买入（去杠杆加速/减速）
    netBuy3dYi: yi(Number(latest.RZJME3D) || 0),
    netBuy5dYi: yi(Number(latest.RZJME5D) || 0),
    netBuy10dYi: yi(Number(latest.RZJME10D) || 0),
    peak,
    peakYi: yi(peak),
    peakDate,
    drawdownPct,
    // 距历史极值（2010 至今全量）的距离：抄底/逃顶的核心刻度
    extremes: await (async () => {
      const ex = await getExtremes();
      if (!ex) return null;
      const { ratioSorted, ratioPctTrend, ...rest } = ex; // ratioSorted 大数组不下发；百分位序列下发
      const balYi = +(balance / 1e8).toFixed(0);
      const span = ex.ratioMax.value - ex.ratioMin.value;
      return {
        ...rest,
        ratioPctTrend: ratioPctTrend || [],
        ratioPosition: span > 0 ? +(((ratio - ex.ratioMin.value) / span) * 100).toFixed(1) : null,
        distToTop: {
          yi: +(ex.balanceMax.yi - balYi).toFixed(0),
          pct: ex.balanceMax.yi > 0 ? +(((balYi - ex.balanceMax.yi) / ex.balanceMax.yi) * 100).toFixed(1) : null,
          pp: +(ex.ratioMax.value - ratio).toFixed(2),
        },
        distToBottom: {
          yi: +(balYi - ex.balanceMin.yi).toFixed(0),
          pct: ex.balanceMin.yi > 0 ? +(((balYi - ex.balanceMin.yi) / ex.balanceMin.yi) * 100).toFixed(1) : null,
          pp: +(ratio - ex.ratioMin.value).toFixed(2),
        },
      };
    })(),
    buyTrend: data.slice(-60).map((x) => [String(x.DIM_DATE).slice(0, 10), yi(Number(x.RZMRE) || 0)]),
    // 近 20 日融资买入额均值：非交易时段判断「杠杆资金活跃度」的基准（T+1 可得）
    buy20dYi: (() => {
      const w = data.slice(-20).map((x) => Number(x.RZMRE)).filter(Number.isFinite);
      return w.length ? +(w.reduce((a2, b2) => a2 + b2, 0) / w.length / 1e8).toFixed(0) : null;
    })(),
    buyVs20dPct: (() => {
      const w = data.slice(-20).map((x) => Number(x.RZMRE)).filter(Number.isFinite);
      if (!w.length || buy <= 0) return null;
      const avg = w.reduce((a2, b2) => a2 + b2, 0) / w.length;
      return +(((buy - avg) / avg) * 100).toFixed(1);
    })(),
    shortTrend: data.slice(-60).map((x) => [String(x.DIM_DATE).slice(0, 10), yi(Number(x.RQYE) || 0)]),
    samples: data.length,
    trend: data.slice(-120).map((x) => [String(x.DIM_DATE).slice(0, 10), +(Number(x.RZYE) / 1e8).toFixed(0)]),
    ratioTrend: data.slice(-120).map((x) => [String(x.DIM_DATE).slice(0, 10), +Number(x.RZYEZB).toFixed(3)]),
    note: `杠杆水位 = 融资余额 / 流通市值，当前 ${ratio.toFixed(2)}%；百分位基于最近 ${data.length} 个交易日。`,
    source: '东方财富数据中心 RPTA_RZRQ_LSHJ',
  };
}

/**
 * 个股融资盘 Top N（按融资余额），并结合当日行情标注强平压力
 * @param {string} date YYYY-MM-DD
 * @param {Array} quotes 当日行情 [{code,name,pct,price}]，可为空
 */
const HEAVY_RAW_CACHE = new Map(); // `${norm}_${n}` -> { at, used, data }

export async function buildMarginHeavy(date, quotes = [], topN = 30) {
  const n = Number.isFinite(Number(topN)) && Number(topN) > 0 ? Math.min(500, Math.floor(Number(topN))) : 30;
  const quoteList = (quotes && quotes.length) ? quotes : [];

  // 东财两融明细是 T+1，加 30 分钟内存缓存 + 首选最近有效日（原每次请求都串行探测 5 天导致 /api/leek 超时）
  let used = null;
  let data = [];
  const norm = normDate(date);
  const cacheKey = `${norm || 'latest'}_${n}`;
  const hit = HEAVY_RAW_CACHE.get(cacheKey);
  if (hit && Date.now() - hit.at < 30 * 60_000) {
    used = hit.used;
    data = hit.data;
  } else {
    const base = norm ? new Date(`${norm}T00:00:00Z`) : null;
    const startOk = base != null && !Number.isNaN(base.getTime());
    for (let back = 0; back < 5; back++) {
      const d = startOk
        ? new Date(base.getTime() - back * 86400000).toISOString().slice(0, 10)
        : (norm || String(date || '').slice(0, 10));
      try {
        const url = `${DETAIL_API}&columns=ALL&filter=(DATE%3D%27${d}%27)&pageNumber=1&pageSize=${n}&sortColumns=RZYE&sortTypes=-1&source=WEB&client=WEB`;
        const r = await getJson(url, 5500);
        const rows = r?.result?.data || [];
        if (rows.length) { used = d; data = rows; break; }
      } catch { /* 该日无数据，继续往前 */ }
    }
    if (used && data.length) {
      HEAVY_RAW_CACHE.set(cacheKey, { at: Date.now(), used, data });
    } else if (hit) {
      used = hit.used;
      data = hit.data;
    }
  }
  if (!used) return { date: norm || String(date || '').slice(0, 10), rows: [] };

  const qMap = new Map(quoteList.map((q) => [String(q.code), q]));
  const rows = data.map((x) => {
    const q = qMap.get(String(x.SCODE));
    const pct = q && Number.isFinite(q.pct) ? q.pct : null;
    const zb = Number(x.RZYEZB) || 0;
    const heavy = zb >= HIGH_LEVERAGE_PCT;
    // 强平压力：高杠杆筹码 + 当日大跌 = 最危险
    let pressure = 'low';
    if (pct != null) {
      if (heavy && pct <= -7) pressure = 'critical';
      else if (heavy && pct <= -3) pressure = 'high';
      else if (pct <= -7) pressure = 'watch';
    }
    const mre = Number(x.RZMRE) || 0;
    const che = Number(x.RZCHE) || 0;
    const repayRatio = mre > 0 ? +(che / mre).toFixed(2) : null;
    // 展示用风险等级：有行情按跌幅分级；非交易时段（无行情）按「高杠杆 + 偿还比」推导。
    // 否则收盘后一整页都显示「低」，用户会以为没有风险——偿还比 ≥2 = 还款是借新钱的
    // 2 倍，通常对应被动强平或集中撤杠杆，是 T+1 就能看到的最强危险信号。
    // （注：不做「距平仓线还差多少」的 per-stock 估算——那取决于每个账户的保证金
    // 比例与成本，免费数据不可得，硬算是错数，故只给分级不给伪精确距离。）
    let riskLevel;
    if (pct != null) {
      // 有行情：当日跌幅分级为主，但「高杠杆 + 偿还比≥2」是被动强平信号，
      // 不依赖当日跌幅也要体现——双信号取高，避免周五没跌但还款激进被漏掉
      if (heavy && pct <= -7) riskLevel = 'critical';
      else if (heavy && pct <= -3) riskLevel = 'high';
      else if (pct <= -7) riskLevel = 'watch';
      else if (heavy && repayRatio != null && repayRatio >= 2) riskLevel = 'mid';
      else if (repayRatio != null && repayRatio >= 2) riskLevel = 'watch';
      else riskLevel = 'low';
    } else {
      if (heavy && repayRatio != null && repayRatio >= 2) riskLevel = 'high';
      else if (heavy && repayRatio != null && repayRatio >= 1.5) riskLevel = 'mid';
      else if (repayRatio != null && repayRatio >= 2) riskLevel = 'watch';
      else riskLevel = 'low';
    }
    return {
      code: String(x.SCODE),
      name: x.SECNAME,
      marginYi: +(Number(x.RZYE) / 1e8).toFixed(2),
      ratio: +zb.toFixed(2),
      buyYi: +(Number(x.RZMRE) / 1e8).toFixed(2),
      netYi: Number(x.RZJME) ? +(Number(x.RZJME) / 1e8).toFixed(2) : null,
      // 偿还/买入比：>1 表示偿还多于买入（撤杠杆），显著 >1 常对应被动强平
      repayRatio,
      heavy,
      pct,
      price: q && q.price != null ? q.price : null,
      pressure,
      riskLevel,
    };
  });
  return { date: used, rows };
}

/**
 * 综合爆仓风险判断 + 对投资的影响
 * @param {object} state 服务端 state（用于取当日行情）
 * @param {string} date 交易日 YYYYMMDD 或 YYYY-MM-DD
 */
export async function buildLiquidationRisk(state, date) {
  const d = String(date || '').slice(0, 10);
  // 行情源优先级：全市场快照（5000+ 只，能算出真实的融资重仓股当日跌幅）
  //   > 涨停/炸板池（只覆盖少数，但比没有强）。三者都空就只用杠杆水位与去杠杆速度。
  const sweepRows = state?.marketSweep?.rows || [];
  const poolRows = [...(state?.pools?.zt || []), ...(state?.pools?.zb || []), ...(state?.pools?.dt || [])];
  const quotes = sweepRows.length ? sweepRows : poolRows;
  const [summary, heavyRes] = await Promise.all([
    buildMarginSummary().catch(() => null),
    buildMarginHeavy(d, quotes, 30).catch(() => ({ date: d, rows: [] })),
  ]);
  const heavy = heavyRes?.rows || [];
  const marginDate = heavyRes?.date || d;

  // 因子 1：杠杆水位百分位
  const pct = summary ? summary.pctAll : null;
  // 因子 2：融资重仓股的强平信号
  //   2a 偿还比：RZCHE/RZMRE 升高 = 偿还多于买入，是被动强平/撤杠杆的直接体现
  //   2b 跌停交集：融资重仓股当日跌停（用跌停池匹配，覆盖少但确定）
  const withRatio = heavy.filter((h) => h.repayRatio != null);
  const avgRepayRatio = withRatio.length
    ? +(withRatio.reduce((a, h) => a + h.repayRatio, 0) / withRatio.length).toFixed(2)
    : null;
  const forcedOut = withRatio.filter((h) => h.repayRatio >= 1.5);
  const limitDownSet = new Set((state?.pools?.dt || []).map((x) => String(x.code)));
  const heavyInLimitDown = heavy.filter((h) => limitDownSet.has(h.code));
  // 有全市场行情时才算得出真实跌幅（交易时段）
  const withPct = heavy.filter((h) => h.pct != null);
  const critical = withPct.filter((h) => h.pressure === 'critical');
  const highRisk = withPct.filter((h) => h.pressure === 'high' || h.pressure === 'critical');
  const avgPct = withPct.length
    ? +(withPct.reduce((a, h) => a + h.pct, 0) / withPct.length).toFixed(2)
    : null;
  // 因子 3：去杠杆速度
  const chg5d = summary ? summary.chg5d : null;
  const negStreak = summary ? summary.negStreak : 0;

  // 评分：水位 50 + 重仓股当日表现 30 + 去杠杆速度 20
  let score = 0;
  if (pct != null) score += Math.min(50, (pct / 100) * 50);
  // 因子2：有真实跌幅就用跌幅；否则用偿还比（1.0 为界，2.0 封顶折算 30 分）
  if (avgPct != null) score += Math.max(0, Math.min(30, (-avgPct / 8) * 30));
  else if (avgRepayRatio != null) score += Math.max(0, Math.min(30, ((avgRepayRatio - 1) / 1) * 30));
  if (chg5d != null) score += Math.max(0, Math.min(20, (-chg5d / 6) * 20));
  score = Math.round(score);

  let level;
  if (score >= 70) level = { label: '爆仓压力大', cls: 'up' };
  else if (score >= 45) level = { label: '爆仓压力偏高', cls: 'warn' };
  else if (score >= 25) level = { label: '爆仓压力中性', cls: '' };
  else level = { label: '爆仓压力低', cls: 'down' };

  // 对投资的影响：分场景直接给动作
  const impacts = [];
  if (pct != null && pct >= 80) {
    impacts.push(`全市场杠杆水位处于近 ${summary.samples} 个交易日 ${pct}% 分位，融资盘沉重；同等跌幅下更容易触发连环强平，早盘若快速下探要防「多杀多」。`);
  } else if (pct != null && pct <= 20) {
    impacts.push(`杠杆水位仅 ${pct}% 分位，融资盘已充分出清；向下的强平抛压有限，若出现恐慌下跌更可能是机会而非风险。`);
  }
  if (critical.length) {
    impacts.push(`${critical.length} 只融资重仓股当日跌幅超 7%（${critical.slice(0, 5).map((h) => h.name).join('、')}），这些票的融资盘最接近强平线，次日容易再有被动砸盘，勿轻易抄底。`);
  }
  if (avgRepayRatio != null && avgRepayRatio >= 1.3) {
    impacts.push('融资重仓股平均偿还/买入比达 ' + avgRepayRatio + '（>1 即偿还多于买入），' + forcedOut.length + ' 只超过 1.5——偿还显著大于买入通常对应被动强平或集中撤杠杆，这类票次日容易延续弱势。');
  }
  if (heavyInLimitDown.length) {
    impacts.push(heavyInLimitDown.length + ' 只融资重仓股当日跌停（' + heavyInLimitDown.slice(0, 5).map((h) => h.name).join('、') + '），跌停会导致融资盘无法平仓、风险直接传导至券商，需警惕连续跌停引发的连锁强平。');
  }
  if (chg5d != null && chg5d <= -3) {
    impacts.push(`融资余额 5 日下降 ${Math.abs(chg5d)}%，去杠杆正在进行；历史上去杠杆尾声往往对应阶段性底部，可开始观察但不宜重仓抢跑。`);
  }
  if (negStreak >= 3) {
    impacts.push(`融资净买入已连续 ${negStreak} 日为负，杠杆资金持续撤离；此时反弹多由非杠杆资金驱动，持续性需看量能是否配合。`);
  }
  if (!impacts.length) {
    impacts.push('当前杠杆水位与融资重仓股表现均无明显异动，爆仓不是当下的主要矛盾，按既有情绪周期节奏操作即可。');
  }

  return {
    date: d,
    marginDate,
    quoteSource: sweepRows.length ? '全市场快照' : (poolRows.length ? '涨停/炸板池' : '无行情'),
    score,
    level,
    summary,
    factors: {
      leveragePct: pct,
      leverageSamples: summary ? summary.samples : null,
      heavyAvgPct: avgPct,
      heavyAvgRepayRatio: avgRepayRatio,
      forcedOutCount: forcedOut.length,
      heavyInLimitDownCount: heavyInLimitDown.length,
      criticalCount: critical.length,
      highRiskCount: highRisk.length,
      balanceChg5d: chg5d,
      negStreak,
    },
    heavyStocks: heavy
      .slice()
      .sort((a, b) => (limitDownSet.has(b.code) ? 1 : 0) - (limitDownSet.has(a.code) ? 1 : 0)
        || (b.repayRatio || 0) - (a.repayRatio || 0))
      .slice(0, 20),
    impacts,
    note: '爆仓压力由三个公开数据因子加权：杠杆水位历史百分位(50) + 融资重仓股强平信号(30，交易时段用当日跌幅、非交易时段用偿还/买入比) + 融资余额去杠杆速度(20)。算不出具体某家机构是否爆仓，这里是市场层面的强平压力。',
    source: '东方财富数据中心（两融汇总 + 个股明细）',
  };
}
