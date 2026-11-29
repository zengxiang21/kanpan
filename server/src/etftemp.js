// 指数温度计（2026-11-13，参考小红书「指数温度卡 / 指数估值观察」取其精华去其糟粕）
// 精华：估值分位 + 当前回撤 + 温度判级（0-100 分，越高越便宜）+ 三区分布 + 「怎么用」判读教育
// 糟粕剔除：装饰图形、「种花」黑话、FundDB 依赖、不透明目标价。
// 口径诚实声明：
//   估值分位 = 蛋卷官方口径（2016 年以来，begin_at 实测统一 2016-07-28）；PE 亏损/为 0 的指数自动改用 PB 分位。
//   价格分位/回撤 = 新浪日K（上限 1500 根 ≈ 近 6 年窗口），与估值分位口径不同，前端分别标注，不冒充 PE 多窗口分位。
//   轨道速览不在本模块：直接复用 /api/etfops 顺势行的 pbBuy/chaseMax，前端本地排序。
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { fetchGBK } from './em.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const KLINE_FILE = path.join(__dirname, '..', 'data', 'etftemp-kline.json');

// 核心指数：dj = 蛋卷 index_code（SH/SZ 前缀小写即新浪 sym，实测 SH000300→sh000300 ✓）；sym=null 只给估值不给回撤
const INDEXES = [
  { dj: 'SH000300', name: '沪深300', sym: 'sh000300' },
  { dj: 'SH000016', name: '上证50', sym: 'sh000016' },
  { dj: 'SH000905', name: '中证500', sym: 'sh000905' },
  { dj: 'SH000852', name: '中证1000', sym: 'sh000852' },
  { dj: 'SH000688', name: '科创50', sym: 'sh000688' },
  { dj: 'SH000922', name: '中证红利', sym: 'sh000922' },
  { dj: 'SZ399975', name: '证券公司', sym: 'sz399975' },
  { dj: 'SZ399967', name: '中证军工', sym: 'sz399967' },
  { dj: 'SZ399986', name: '中证银行', sym: 'sz399986' },
  { dj: 'SH000993', name: '全指信息', sym: 'sh000993' },
  { dj: 'SH000991', name: '全指医药', sym: 'sh000991' },
  { dj: 'SZ399396', name: '国证食品', sym: 'sz399396' },
  { dj: 'SZ399417', name: '新能源车', sym: 'sz399417' },
  { dj: 'HKHSTECH', name: '恒生科技', sym: null },
  { dj: 'CSIH30533', name: '中概互联', sym: null },
];

const tempWord = (s) => (s >= 85 ? '冰点' : s >= 70 ? '偏凉' : s >= 30 ? '常温' : s >= 20 ? '偏热' : '沸腾');

// ── 蛋卷估值（独立 30 分钟内存缓存；etfops.js 的 getDanjuan 未导出，此处自持一份，口径一致）──
const DJ_FILE = path.join(__dirname, '..', 'data', 'etftemp-dj.json');
let djCache = { at: 0, items: [] };
async function fetchDanjuan() {
  if (djCache.items.length && Date.now() - djCache.at < 30 * 60_000) return djCache.items;
  try {
    const r = await fetch('https://danjuanfunds.com/djapi/index_eva/dj', { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(5000) });
    const j = await r.json();
    const items = (j?.data?.items || []);
    if (items.length) {
      djCache = { at: Date.now(), items };
      try { fs.writeFileSync(DJ_FILE, JSON.stringify(djCache)); } catch { /* ignore */ }
      return items;
    }
  } catch { /* 夜间偶发失败用磁盘/内存缓存 */ }
  if (!djCache.items.length) {
    try {
      const saved = JSON.parse(fs.readFileSync(DJ_FILE, 'utf8'));
      if (saved?.items?.length) djCache = saved;
    } catch { /* ignore */ }
  }
  return djCache.items;
}

// ── 新浪指数日K（1500 根上限 ≈ 6 年；磁盘缓存 + SWR 后台刷新，绝不阻塞页面）──
async function fetchKline(sym) {
  const url = 'https://quotes.sina.cn/cn/api/json_v2.php/CN_MarketDataService.getKLineData?symbol=' + sym + '&scale=240&ma=no&datalen=1500';
  const d = JSON.parse(await fetchGBK(url, { Referer: 'https://finance.sina.com.cn/' }, 6000));
  if (!Array.isArray(d) || !d.length) throw new Error('空K线');
  return d.map((b) => ({ date: String(b.day).replace(/-/g, ''), close: +b.close }));
}

let klineMem = { at: 0, map: {} };
let klineRefreshing = false;
async function loadKlines(syms, force = false) {
  if (!force && klineMem.at && Date.now() - klineMem.at < 6 * 3600_000) return klineMem.map;
  let map = {};
  try { map = JSON.parse(fs.readFileSync(KLINE_FILE, 'utf8')) || {}; } catch { /* 首次无盘 */ }
  const stale = syms.filter((s) => {
    const e = map[s];
    return !e?.bars?.length || Date.now() - (e.at || 0) > 6 * 3600_000;
  });
  const hasUsableDisk = !force && Object.values(map).filter((e) => e?.bars?.length >= 250).length >= Math.floor(syms.length / 2);
  const runRefresh = async () => {
    const pool = [...stale];
    const worker = async () => {
      while (pool.length) {
        const sym = pool.shift();
        try { map[sym] = { at: Date.now(), bars: await fetchKline(sym) }; } catch { /* 保留旧缓存 */ }
        await new Promise((r) => setTimeout(r, 120));
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    try { fs.writeFileSync(KLINE_FILE, JSON.stringify(map)); } catch { /* ignore */ }
    klineMem = { at: Date.now(), map };
  };
  if (stale.length) {
    if (hasUsableDisk) {
      // 磁盘已有旧K线：秒回并后台静默刷新
      klineMem = { at: Date.now() - 5 * 3600_000, map };
      if (!klineRefreshing) {
        klineRefreshing = true;
        runRefresh().catch(() => {}).finally(() => { klineRefreshing = false; });
      }
      return map;
    }
    await runRefresh();
  }
  klineMem = { at: Date.now(), map };
  return map;
}

// 价格统计：当前点位百分位（近5年）/ 当前回撤（距窗口峰值）/ 区间最大回撤（含谷底日期）
function priceStats(bars) {
  if (!bars?.length || bars.length < 250) return null;
  const closes = bars.map((b) => b.close);
  const last = closes.at(-1);
  const w5 = closes.slice(-(244 * 5));
  const pricePct5y = +((w5.filter((c) => c <= last).length / w5.length) * 100).toFixed(1);
  const peak = Math.max(...closes);
  const curDd = +((last / peak - 1) * 100).toFixed(1);
  let runMax = closes[0], maxDd = 0, troughDate = bars[0].date;
  for (let i = 1; i < closes.length; i++) {
    if (closes[i] > runMax) runMax = closes[i];
    const dd = closes[i] / runMax - 1;
    if (dd < maxDd) { maxDd = dd; troughDate = bars[i].date; }
  }
  const dayChg = closes.length > 1 ? +((last / closes.at(-2) - 1) * 100).toFixed(2) : null;
  return { close: last, dayChg, pricePct5y, curDd, maxDd: +(maxDd * 100).toFixed(1), maxDdDate: troughDate, spanStart: bars[0].date };
}

// ── 主流程（30 分钟内存缓存）──
let cache = { at: 0, data: null };
export async function buildEtftemp(force = false) {
  if (!force && cache.data && Date.now() - cache.at < 30 * 60_000) return cache.data;
  const djItems = await fetchDanjuan();
  const djMap = new Map(djItems.map((x) => [x.index_code, x]));
  const kmap = await loadKlines(INDEXES.map((x) => x.sym).filter(Boolean), force);

  const items = INDEXES.map((x) => {
    const dj = djMap.get(x.dj) || {};
    const pe = dj.pe > 0 ? +dj.pe.toFixed(2) : null;
    const pePct = pe != null && dj.pe_percentile != null ? +(dj.pe_percentile * 100).toFixed(1) : null;
    const pb = dj.pb > 0 ? +dj.pb.toFixed(2) : null;
    const pbPct = pb != null && dj.pb_percentile != null ? +(dj.pb_percentile * 100).toFixed(1) : null;
    // PE 不可用（亏损指数 pe=0）→ 用 PB 分位定温度
    const usePb = pePct == null;
    const pct = usePb ? pbPct : pePct;
    const score = pct != null ? Math.round(100 - pct) : null; // 分数越高越便宜（0-100）
    const stats = x.sym ? priceStats(kmap[x.sym]?.bars) : null;
    const word = score != null ? tempWord(score) : null;
    const verdict = score == null ? '估值数据缺失'
      : score >= 70 ? `历史相对便宜（${word}）。可分批布局，但分位低≠明天就涨——等右侧信号或贴轨道低吸更稳`
      : score >= 30 ? `常温区。正常网格节奏：贴下轨低吸、贴上轨不追，不必激动`
      : `相对历史偏贵（${word}）。别急着往上加仓，等回撤到位、分位回落再分批`;
    return {
      code: x.dj, name: x.name, sym: x.sym,
      pe, pePct, pb, pbPct, dv: dj.yeild != null ? +(dj.yeild * 100).toFixed(2) : null,
      eva: dj.eva_type || null, usePb, score, word, verdict,
      ...stats,
    };
  });

  const out = {
    updatedAt: Date.now(),
    items,
    note: {
      evalWindow: '估值分位：蛋卷官方口径（2016 年以来）',
      priceWindow: '价格分位/回撤：新浪日K，约近 6 年窗口（1500 根上限）',
      noKline: '恒生科技/中概互联 无 A 股 K 线源，仅显示估值分位',
    },
  };
  cache = { at: Date.now(), data: out };
  return out;
}
