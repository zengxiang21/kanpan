// 封单强度趋势：借鉴 Rockyzsu/stock 的「封单金额趋势 + 封成比/封流比」思路，
// 数据改用项目现有的东财涨停池归档（push2ex），不引入数据库和 Python 依赖。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchZtPoolArchive } from './em.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, '..', 'data', 'ztpool');
const TTL = 10 * 60 * 1000;
const cache = { at: 0, key: '', data: null };

function pad2(n) { return String(n).padStart(2, '0'); }
function ymd(d) { return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}`; }
function round(v, digits = 2) { return Number.isFinite(v) ? +v.toFixed(digits) : null; }

function bjNowInfo() {
  const now = new Date();
  const bjToday = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(now).replace(/-/g, '');
  const [h, m] = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hour12: false })
    .format(now).split(':').map(Number);
  return { bjToday, bjMin: h * 60 + m };
}

function recentTradeDays(count) {
  const { bjToday, bjMin } = bjNowInfo();
  const out = [];
  const d = new Date(`${bjToday.slice(0, 4)}-${bjToday.slice(4, 6)}-${bjToday.slice(6, 8)}T12:00:00+08:00`);
  // 09:30 开盘前不包含当日，避免把昨日东财涨停池误标为今日幽灵日期并写死缓存
  if (bjMin < 570) d.setDate(d.getDate() - 1);
  while (out.length < count) {
    const wd = d.getDay();
    if (wd !== 0 && wd !== 6) {
      out.push(ymd(d));
    }
    d.setDate(d.getDate() - 1);
  }
  return out.reverse();
}

function loadLocal(date) {
  try {
    const file = path.join(DATA_DIR, date + '.json');
    if (!fs.existsSync(file)) return null;
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch { return null; }
}

async function loadDay(date) {
  const { bjToday, bjMin } = bjNowInfo();
  const isToday = date === bjToday;
  if (!isToday) {
    const local = loadLocal(date);
    if (local) return local;
  } else if (bjMin >= 905) {
    const local = loadLocal(date);
    if (local) return local;
  }
  const data = await fetchZtPoolArchive(date).catch(() => null);
  // 当日仅在 15:05 收盘后才永久落盘；盘中/盘前不写死，防止幽灵数据污染归档
  if (data && (!isToday || bjMin >= 905)) {
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.writeFileSync(path.join(DATA_DIR, date + '.json'), JSON.stringify(data));
    } catch { /* 归档失败不影响本次计算 */ }
  }
  return data;
}

async function mapLimit(items, limit, worker) {
  const out = new Array(items.length);
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const i = cursor++;
      out[i] = await worker(items[i], i);
    }
  }));
  return out;
}

function median(values) {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

function firstSealMinutes(s) {
  if (!/^\d{1,2}:\d{2}/.test(s || '')) return null;
  const [h, m] = s.split(':').map(Number);
  const mins = h * 60 + (m || 0);
  return mins >= 9 * 60 && mins <= 15 * 60 + 5 ? mins : null;
}

function minsToTime(mins) {
  if (mins == null || !Number.isFinite(mins)) return null;
  const h = Math.floor(mins / 60);
  return `${pad2(h)}:${pad2(Math.round(mins % 60))}`;
}

function analyzeDay(date, data) {
  const zt = Array.isArray(data?.zt) ? data.zt : [];
  const zb = Array.isArray(data?.zb) ? data.zb : [];
  const seals = zt.map((x) => Number(x.sealFund) || 0).filter((v) => v > 0);
  const ratios = zt
    .map((x) => (Number(x.floatCap) > 0 ? (Number(x.sealFund) / Number(x.floatCap)) * 100 : null))
    .filter((v) => Number.isFinite(v));
  // 封成比代理：封单额 / 当日成交额。与金融界原始封成比口径可能略有差异，只作横向比较。
  const sealAmountRatios = zt
    .map((x) => (Number(x.amount) > 0 ? (Number(x.sealFund) / Number(x.amount)) * 100 : null))
    .filter((v) => Number.isFinite(v));
  const firstMins = zt.map((x) => firstSealMinutes(x.firstSeal)).filter((v) => v != null);
  const avgFirst = firstMins.length ? firstMins.reduce((a, b) => a + b, 0) / firstMins.length : null;
  const totalSeal = seals.reduce((a, b) => a + b, 0);
  const lianban2 = zt.filter((x) => (Number(x.lianban) || 1) >= 2).length;
  const zbRate = zt.length + zb.length ? (zb.length / (zt.length + zb.length)) * 100 : 0;

  return {
    date,
    ztCount: zt.length,
    zbCount: zb.length,
    sealTotalYi: round(totalSeal / 1e8),
    avgSealWan: round(seals.length ? totalSeal / seals.length / 1e4 : null, 0),
    strongSealCount: seals.filter((v) => v >= 1e8).length,
    thinSealCount: seals.filter((v) => v < 2e7).length,
    sealRatioMedian: round(median(ratios)),
    sealAmountRatioMedian: round(median(sealAmountRatios)),
    avgFirstSealMin: round(avgFirst, 1),
    avgFirstSeal: minsToTime(avgFirst),
    lianban2Count: lianban2,
    maxLianban: zt.reduce((m, x) => Math.max(m, Number(x.lianban) || 1), 0),
    zbRate: round(zbRate, 1),
  };
}

function topSealOf(data) {
  return (data?.zt || [])
    .filter((x) => Number(x.sealFund) > 0)
    .map((x) => ({
      code: x.code,
      name: x.name,
      industry: x.industry || null,
      sealFundYi: round(Number(x.sealFund) / 1e8),
      sealRatio: Number(x.floatCap) > 0 ? round((Number(x.sealFund) / Number(x.floatCap)) * 100) : null,
      sealAmountRatio: Number(x.amount) > 0 ? round((Number(x.sealFund) / Number(x.amount)) * 100) : null,
      firstSeal: x.firstSeal ? String(x.firstSeal).slice(0, 5) : null,
      lianban: Number(x.lianban) || 1,
      zhaCount: Number(x.zhaCount) || 0,
    }))
    .sort((a, b) => b.sealFundYi - a.sealFundYi)
    .slice(0, 10);
}

export async function buildSealTrend(days = 10) {
  const n = Math.min(30, Math.max(3, Number(days) || 10));
  const key = String(n);
  if (cache.data && cache.key === key && Date.now() - cache.at < TTL) return cache.data;

  const dates = recentTradeDays(n);
  const loaded = await mapLimit(dates, 4, (date) => loadDay(date));
  const rows = loaded
    .map((data, i) => (data ? analyzeDay(dates[i], data) : null))
    .filter(Boolean);

  const latest = rows[rows.length - 1] || null;
  const latestData = loaded[loaded.length - 1] || null;
  const prev = rows.slice(-6, -1).map((x) => x.sealTotalYi).filter((v) => Number.isFinite(v));
  const avg5 = prev.length ? prev.reduce((a, b) => a + b, 0) / prev.length : null;
  const changePct = latest && avg5 > 0 ? ((latest.sealTotalYi - avg5) / avg5) * 100 : null;
  const mood = changePct == null ? '数据不足' : changePct >= 15 ? '封单升温' : changePct <= -15 ? '封单降温' : '中性震荡';

  const data = {
    days: n,
    builtAt: Date.now(),
    rows,
    topSeal: topSealOf(latestData),
    summary: {
      date: latest?.date || null,
      sealTotalYi: latest?.sealTotalYi ?? null,
      avg5Yi: round(avg5),
      changePct: round(changePct, 1),
      mood,
      strongSealCount: latest?.strongSealCount ?? null,
      thinSealCount: latest?.thinSealCount ?? null,
      zbRate: latest?.zbRate ?? null,
      avgFirstSeal: latest?.avgFirstSeal ?? null,
    },
    note: '借鉴 Rockyzsu/stock 的封单金额趋势思路，改用东财涨停池归档计算。封成比为“封单额/成交额”代理指标，不等同于金融界原始口径；封单强只能说明当日封板结实，不代表次日一定溢价。',
  };
  cache.at = Date.now();
  cache.key = key;
  cache.data = data;
  return data;
}
