// 长线躺平 ETF 回测：买入持有 + 月定投，使用前复权日K，结果只作历史模拟。
import { codeToSecid } from './em.js';
import { fetchKline } from './nationaletf.js';

const FUNDS = [
  { code: '515100', name: '红利低波100ETF', index: '930955' },
  { code: '159549', name: '红利低波100ETF', index: '930955' },
  { code: '512890', name: '红利低波ETF', index: 'H30269' },
  { code: '515080', name: '中证红利ETF', index: '000922' },
  { code: '510880', name: '红利ETF', index: '000015' },
];

const DAY = 86400000;
const CACHE_MS = 12 * 60 * 60 * 1000;
const cache = { key: '', at: 0, data: null };

const num = (v) => {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const r2 = (v) => (num(v) == null ? null : +v.toFixed(2));

function maxDrawdown(values) {
  if (!values.length) return null;
  let peak = values[0];
  let dd = 0;
  for (const v of values) {
    peak = Math.max(peak, v);
    if (peak > 0) dd = Math.min(dd, (v / peak - 1) * 100);
  }
  return r2(dd);
}

function annualVol(values, skip = new Set()) {
  const rets = [];
  for (let i = 1; i < values.length; i++) {
    if (skip.has(i)) continue; // 定投入金日本身会造成净值跳变，不算投资收益波动
    if (values[i - 1] > 0) rets.push(values[i] / values[i - 1] - 1);
  }
  if (rets.length < 20) return null;
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const sd = Math.sqrt(rets.reduce((a, b) => a + (b - mean) ** 2, 0) / (rets.length - 1));
  return r2(sd * Math.sqrt(244) * 100);
}

/** 定投年化：按每笔投入距离终点的平均占用年限折算，避免负利率下分数次幂无解。 */
function dcaAnnualized(flows, endDate, finalValue, invested) {
  const contrib = flows.filter((f) => f.amount < 0);
  if (!contrib.length || invested <= 0 || finalValue <= 0) return null;
  const avgYears = contrib.reduce((s, f) => s + (endDate - f.date) / (DAY * 365.25), 0) / contrib.length;
  if (avgYears <= 0.1) return null;
  return r2((Math.pow(finalValue / invested, 1 / avgYears) - 1) * 100);
}

function parseDate(s) {
  return new Date(String(s).slice(0, 10) + 'T00:00:00Z');
}

function analyze(fund, bars, monthly) {
  const clean = bars
    .map((b) => ({ date: b.date, close: num(b.close) }))
    .filter((b) => b.date && b.close > 0)
    .sort((a, b) => a.date.localeCompare(b.date));
  if (clean.length < 120) return { ...fund, ok: false, reason: '历史数据不足120根日K' };

  const first = clean[0];
  const last = clean.at(-1);
  const holdValues = clean.map((b) => b.close);
  const days = Math.max(1, (parseDate(last.date) - parseDate(first.date)) / DAY);
  const totalReturn = (last.close / first.close - 1) * 100;
  const cagr = (Math.pow(last.close / first.close, 365.25 / days) - 1) * 100;

  let shares = 0;
  let invested = 0;
  let lastMonth = '';
  const dcaValues = [];
  const dcaSkip = new Set();
  const flows = [];
  for (const b of clean) {
    const month = b.date.slice(0, 7);
    if (month !== lastMonth) {
      shares += monthly / b.close;
      invested += monthly;
      flows.push({ date: parseDate(b.date), amount: -monthly });
      dcaSkip.add(dcaValues.length);
      lastMonth = month;
    }
    dcaValues.push(shares * b.close);
  }
  const finalValue = dcaValues.at(-1) || 0;
  flows.push({ date: parseDate(last.date), amount: finalValue });
  const dcaReturn = invested > 0 ? ((finalValue - invested) / invested) * 100 : null;
  const dcaCagr = dcaAnnualized(flows, parseDate(last.date), finalValue, invested);
  const dcaMdd = maxDrawdown(dcaValues);
  const holdMdd = maxDrawdown(holdValues);

  let conclusion = '样本表现接近';
  if (dcaCagr != null && cagr != null) {
    if (dcaCagr > cagr + 2 && dcaMdd > holdMdd + 3) conclusion = '定投更稳';
    else if (cagr > dcaCagr + 2) conclusion = '一次性买入占优';
    else if (dcaMdd > holdMdd + 5) conclusion = '定投回撤更小';
  }

  return {
    ...fund,
    ok: true,
    start: first.date,
    end: last.date,
    bars: clean.length,
    years: r2(days / 365.25, 1),
    priceStart: r2(first.close, 3),
    priceEnd: r2(last.close, 3),
    hold: {
      totalReturn: r2(totalReturn),
      cagr: r2(cagr),
      maxDrawdown: holdMdd,
      annualVol: annualVol(holdValues),
    },
    dca: {
      monthly,
      months: flows.length - 1,
      invested,
      finalValue: r2(finalValue),
      profit: r2(finalValue - invested),
      totalReturn: r2(dcaReturn),
      cagr: dcaCagr,
      maxDrawdown: dcaMdd,
      annualVol: annualVol(dcaValues, dcaSkip),
    },
    conclusion,
  };
}

async function mapLimit(items, limit, worker) {
  const out = new Array(items.length);
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const i = cursor++;
      try { out[i] = await worker(items[i]); }
      catch (e) { out[i] = { ...items[i], ok: false, reason: e.message || '拉取失败' }; }
    }
  }));
  return out;
}

export async function buildEtfBacktest(years = 5, monthly = 1000) {
  const y = Math.min(10, Math.max(1, Number(years) || 5));
  const m = Math.min(100000, Math.max(100, Number(monthly) || 1000));
  const key = `${y}|${m}`;
  if (cache.data && cache.key === key && Date.now() - cache.at < CACHE_MS) return cache.data;

  const rows = await mapLimit(FUNDS, 3, async (fund) => {
    const bars = await fetchKline(codeToSecid(fund.code), Math.round(y * 244));
    return analyze(fund, bars || [], m);
  });

  const data = {
    ok: true,
    at: Date.now(),
    years: y,
    monthly: m,
    rows,
    note: '按前复权收盘价模拟：一次性买入为起点买入并持有；月定投为每月首个交易日等额买入。未计交易费用、税费、分红再投与滑点，历史表现不代表未来。',
  };
  cache.key = key;
  cache.at = Date.now();
  cache.data = data;
  return data;
}
