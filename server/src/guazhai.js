// 股债交汇 × 股债性价比（ERP / FED 模型）服务端引擎（2026-11-23 全面重构）
// ---------------------------------------------------------------------------
// 双核心体系（对齐理杏仁 / 乐咕乐股 / 韭圈儿 / 财经M平方主流开源方案）：
//   1. ERP 股债性价比（FED 模型，不依赖任意起点）：
//        ERP = (1 / PE_TTM) × 100% − 中国10年期国债到期收益率(%)
//        同步计算：股债收益比 (E/P ÷ 10Y国债)、多窗口(5Y/10Y/全历史)分位数与 Z-Score、
//        滚动/全区间 ±1σ / ±2σ 轨道、历次高性价比大底击球时刻后 6M/12M/24M 收益回测、建议股债配比。
//   2. 真·全A 股债交汇曲线（对数轴归一化 + 股债比副图）：
//        中证全指(000985，等价万得全A，完整覆盖深市中小盘) / 沪深300(000300) / 中证500(000905)
//        vs 中债-综合财富指数（含票息再投资），月度对齐 + 交汇时刻复盘。
//
// 免费直连数据源（全部实测稳定，无需 API Key）：
//   - 股票指数收盘 + 官方 PE：中证指数官网 csindex.com.cn/csindex-home/perf/index-perf（2005 起日K + 2011 起官方 PE）
//   - 中国 10Y / 30Y 国债收益率：东财数据中心 RPTA_WEB_TREASURYYIELD（akshare 同源，支持增量更新）
//   - 中债-综合财富指数：中债信息网 yield.chinabond.com.cn（2002 起日频）
//
// 自动更新机制：
//   - 交易日收盘后（15:30 起每 30 分钟自动检测）：若缓存数据日 < 当日且距上次拉取 ≥ 20 分钟，自动增量刷新全套 3 指数 + 国债 + 中债；
//   - 历史国债收益率按页持久化落盘，日常仅拉第 1 页（最新 500 日）增量合并，<1 秒完成。
// ---------------------------------------------------------------------------
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, '..', 'data', 'guazhai');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export const EQ_INDEXES = {
  '000985': {
    code: '000985', name: '中证全指', alias: '全A等价',
    start: '2005-01', peStart: '2011-06',
    note: '覆盖沪深全部 A 股（等价万得全A），完整反映全市场股债切换',
  },
  '000300': {
    code: '000300', name: '沪深300', alias: '大盘核心',
    start: '2005-01', peStart: '2011-06',
    note: '大盘蓝筹口径，机构 ERP（FED 模型）最常用基准',
  },
  '000905': {
    code: '000905', name: '中证500', alias: '中盘成长',
    start: '2005-01', peStart: '2011-06',
    note: '中盘成长口径，高弹性，观察中小盘相对债券的估值周期',
  },
};
// 兼容旧版 URL 参数映射
const LEGACY_MAP = {
  sh000001: '000985',
  sh000300: '000300',
  sh000906: '000905',
};
export const DEFAULT_EQ = '000985';

export function resolveEqKey(raw) {
  const s = String(raw || DEFAULT_EQ).trim();
  if (EQ_INDEXES[s]) return s;
  if (LEGACY_MAP[s]) return LEGACY_MAP[s];
  return DEFAULT_EQ;
}

const GAP_MONTHS = 6;
const BOND_URL = 'https://yield.chinabond.com.cn/cbweb-mn/indices/singleIndexQuery';
const BOND_INDEXID = '2c90818811afed8d0111c0c672b31578';
const YIELD_URL = 'https://datacenter-web.eastmoney.com/api/data/v1/get';

function bjNow() {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', weekday: 'short', hour12: false,
  }).formatToParts(new Date());
  const get = (t) => parts.find((p) => p.type === t)?.value || '';
  const date = `${get('year')}-${get('month')}-${get('day')}`;
  const ymd = `${get('year')}${get('month')}${get('day')}`;
  const mins = Number(get('hour')) * 60 + Number(get('minute'));
  const wk = get('weekday');
  const isWeekday = !['Sat', 'Sun'].includes(wk);
  return { date, ymd, mins, isWeekday };
}

function bjDate(ms) {
  if (!Number.isFinite(ms)) return '';
  return new Date(ms + 8 * 3600_000).toISOString().slice(0, 10);
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}
function writeJson(file, obj) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(obj));
  } catch { /* ignore */ }
}

// ---------- 1. 中证指数官网：日K收盘 + 官方 PE (2005 至今) ----------
async function fetchCsindexDaily(code) {
  const endYmd = bjNow().ymd;
  const url = `https://www.csindex.com.cn/csindex-home/perf/index-perf?indexCode=${code}&startDate=20050101&endDate=${endYmd}`;
  const r = await fetch(url, {
    headers: { 'User-Agent': UA, Referer: 'https://www.csindex.com.cn/' },
    signal: AbortSignal.timeout(25_000),
  });
  if (!r.ok) throw new Error(`中证官网 HTTP ${r.status}`);
  const j = await r.json();
  const arr = Array.isArray(j?.data) ? j.data : [];
  const out = [];
  for (const x of arr) {
    const d = String(x.tradeDate || '');
    if (d.length !== 8) continue;
    const date = `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
    const close = Number(x.close);
    const pe = x.peg != null && Number.isFinite(Number(x.peg)) && Number(x.peg) > 0 ? Number(x.peg) : null;
    if (Number.isFinite(close) && close > 0) out.push({ date, close, pe });
  }
  out.sort((a, b) => (a.date < b.date ? -1 : 1));
  if (out.length < 200) throw new Error(`中证官网 ${code} 样本不足 (${out.length})`);
  return out;
}

// ---------- 2. 东财数据中心：中国 10Y / 30Y 国债到期收益率（持久化增量更新） ----------
const YIELD_CACHE_FILE = path.join(DATA_DIR, 'cn_yield_daily.json');

async function fetchYieldPage(pageNumber, pageSize = 500) {
  const url = `${YIELD_URL}?columns=SOLAR_DATE,EMM00166466,EMM00166469&pageNumber=${pageNumber}&pageSize=${pageSize}&sortColumns=SOLAR_DATE&sortTypes=-1&source=WEB&client=WEB&reportName=RPTA_WEB_TREASURYYIELD`;
  const r = await fetch(url, {
    headers: { 'User-Agent': UA, Referer: 'https://data.eastmoney.com/' },
    signal: AbortSignal.timeout(15_000),
  });
  if (!r.ok) throw new Error(`国债收益率接口 HTTP ${r.status}`);
  const j = await r.json();
  const data = j?.result?.data || [];
  return {
    pages: j?.result?.pages || 1,
    rows: data
      .map((x) => ({
        date: String(x.SOLAR_DATE || '').slice(0, 10),
        y10: x.EMM00166466 != null && Number.isFinite(Number(x.EMM00166466)) ? Number(x.EMM00166466) : null,
        y30: x.EMM00166469 != null && Number.isFinite(Number(x.EMM00166469)) ? Number(x.EMM00166469) : null,
      }))
      .filter((x) => x.date && x.y10 != null),
  };
}

let yieldMem = null;
async function getCnYieldDaily(force = false) {
  const now = bjNow();
  if (!yieldMem) yieldMem = readJson(YIELD_CACHE_FILE);
  const needFull = !yieldMem?.rows || yieldMem.rows.length < 2500;
  const freshEnough = !force && !needFull && yieldMem.updatedAt && (
    (yieldMem.latestDate >= now.date) ||
    (!now.isWeekday && Date.now() - yieldMem.updatedAt < 6 * 3600_000) ||
    (now.mins < 930 && Date.now() - yieldMem.updatedAt < 4 * 3600_000) ||
    (Date.now() - yieldMem.updatedAt < 20 * 60_000)
  );
  if (freshEnough) return yieldMem.rows;

  try {
    const map = new Map((yieldMem?.rows || []).map((r) => [r.date, r]));
    if (needFull) {
      // 拉取近 ~16 年（前 10 页 × 500 = 5000 交易日，覆盖 2010 至今，完整匹配中证全指 PE 起点 2011-06）
      const p1 = await fetchYieldPage(1, 500);
      for (const r of p1.rows) map.set(r.date, r);
      const maxP = Math.min(10, p1.pages);
      const rest = await Promise.all(
        Array.from({ length: Math.max(0, maxP - 1) }, (_, i) => fetchYieldPage(i + 2, 500).catch(() => ({ rows: [] })))
      );
      for (const p of rest) for (const r of p.rows) map.set(r.date, r);
    } else {
      // 增量刷新：只拉最新 1 页（500 日）合并，极快
      const p1 = await fetchYieldPage(1, 500);
      for (const r of p1.rows) map.set(r.date, r);
    }
    const rows = [...map.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
    if (rows.length > 100) {
      yieldMem = { updatedAt: Date.now(), latestDate: rows[rows.length - 1].date, rows };
      writeJson(YIELD_CACHE_FILE, yieldMem);
    }
    return yieldMem.rows;
  } catch (e) {
    if (yieldMem?.rows?.length) return yieldMem.rows;
    throw e;
  }
}

// ---------- 3. 中债信息网：中债-综合财富指数 CFZS (2002 至今) ----------
const BOND_CACHE_FILE = path.join(DATA_DIR, 'cn_bond_daily.json');
let bondMem = null;

async function getBondDaily(force = false) {
  const now = bjNow();
  if (!bondMem) bondMem = readJson(BOND_CACHE_FILE);
  const freshEnough = !force && bondMem?.rows?.length > 500 && bondMem.updatedAt && (
    (bondMem.latestDate >= now.date) ||
    (!now.isWeekday && Date.now() - bondMem.updatedAt < 6 * 3600_000) ||
    (now.mins < 960 && Date.now() - bondMem.updatedAt < 4 * 3600_000) ||
    (Date.now() - bondMem.updatedAt < 20 * 60_000)
  );
  if (freshEnough) return bondMem.rows;

  try {
    const body = new URLSearchParams({
      indexid: BOND_INDEXID,
      qxlxt: '00',
      zslxt: 'CFZS',
      zslxt1: 'CFZS',
      lx: '1',
      locale: 'zh_CN',
    });
    const r = await fetch(BOND_URL, {
      method: 'POST',
      body,
      headers: {
        'User-Agent': UA,
        Referer: 'https://yield.chinabond.com.cn/cbweb-mn/yieldCurve',
        Origin: 'https://yield.chinabond.com.cn',
        'X-Requested-With': 'XMLHttpRequest',
      },
      signal: AbortSignal.timeout(25_000),
    });
    if (!r.ok) throw new Error(`中债接口 HTTP ${r.status}`);
    const j = await r.json();
    const m = (j && j.CFZS_00) || {};
    const rows = Object.keys(m)
      .map((k) => ({ date: bjDate(Number(k)), v: Number(m[k]) }))
      .filter((x) => x.date && Number.isFinite(x.v))
      .sort((a, b) => (a.date < b.date ? -1 : 1));
    if (rows.length < 100) throw new Error(`中债样本不足 (${rows.length})`);
    bondMem = { updatedAt: Date.now(), latestDate: rows[rows.length - 1].date, rows };
    writeJson(BOND_CACHE_FILE, bondMem);
    return rows;
  } catch (e) {
    if (bondMem?.rows?.length) return bondMem.rows;
    throw e;
  }
}

// ---------- 统计工具 ----------
function monthlyEnds(daily, valKey = 'v') {
  const m = new Map();
  for (const x of daily) {
    const ym = x.date.slice(0, 7);
    const cur = m.get(ym);
    if (!cur || x.date > cur.date) m.set(ym, { ym, date: x.date, v: x[valKey] });
  }
  return [...m.values()].sort((a, b) => (a.ym < b.ym ? -1 : 1));
}

function pctRank(arr, v) {
  if (!arr.length || v == null) return null;
  return Math.round((arr.filter((x) => x < v).length / arr.length) * 1000) / 10;
}

function meanStd(arr) {
  if (!arr.length) return { mean: null, std: null };
  const mean = arr.reduce((a, b) => a + b, 0) / arr.length;
  const variance = arr.reduce((s, x) => s + (x - mean) ** 2, 0) / arr.length;
  return { mean: +mean.toFixed(3), std: +Math.sqrt(variance).toFixed(3) };
}

function fwd(rows, i, n, key) {
  const t = rows[i + n];
  if (!t || !rows[i]?.[key]) return null;
  return Math.round((t[key] / rows[i][key] - 1) * 1000) / 10;
}

// 韭圈儿式资产配置建议（基于 ERP 10年分位为主、全历史分位辅佐）
function buildAllocation(pct10y, z10y, erpNow) {
  const p = pct10y ?? 50;
  if (p >= 85 || (z10y != null && z10y >= 1.5)) {
    return {
      zone: '黄金击球区',
      tone: 'up',
      stockPct: 80,
      bondPct: 20,
      summary: `ERP ${erpNow}% 处于近10年 ${p}% 极高分位（+${z10y ?? '—'}σ），股票相对国债极度便宜，历史大底特征显著`,
    };
  }
  if (p >= 65 || (z10y != null && z10y >= 0.7)) {
    return {
      zone: '股票占优区',
      tone: 'up',
      stockPct: 65,
      bondPct: 35,
      summary: `ERP ${erpNow}% 处于近10年 ${p}% 偏高分位，权益资产风险补偿充足，适合以股为主、逢低加配`,
    };
  }
  if (p >= 35) {
    return {
      zone: '股债均衡区',
      tone: 'accent',
      stockPct: 50,
      bondPct: 50,
      summary: `ERP ${erpNow}% 处于近10年 ${p}% 中枢区间，股债性价比大体均衡，按结构与景气度择时`,
    };
  }
  if (p >= 15) {
    return {
      zone: '偏贵谨慎区',
      tone: 'warn',
      stockPct: 30,
      bondPct: 70,
      summary: `ERP ${erpNow}% 处于近10年 ${p}% 偏低分位，股票相对债券性价比下降，注意逐步兑现增配固收`,
    };
  }
  return {
    zone: '过热防守区',
    tone: 'down',
    stockPct: 15,
    bondPct: 85,
    summary: `ERP ${erpNow}% 处于近10年 ${p}% 极低分位，权益风险溢价被极度压缩，历史上更适合偏债防守`,
  };
}

// ---------- 构建 ERP 模块 ----------
function buildErpSection(eqDaily, yieldDaily) {
  // 对齐交易日（若某交易日国债未出，向前回填最近 3 日内有效 10Y 收益率）
  const yMap = new Map(yieldDaily.map((x) => [x.date, x]));
  const yDates = yieldDaily.map((x) => x.date);
  let yPtr = 0;

  const dailyRows = [];
  for (const e of eqDaily) {
    if (e.pe == null || !(e.pe > 0)) continue;
    while (yPtr + 1 < yDates.length && yDates[yPtr + 1] <= e.date) yPtr++;
    const yObj = yMap.get(e.date) || (yDates[yPtr] <= e.date ? yMap.get(yDates[yPtr]) : null);
    if (!yObj || !(yObj.y10 > 0)) continue;
    const ep = +(100 / e.pe).toFixed(3); // 盈利收益率 (%)
    const erp = +(ep - yObj.y10).toFixed(3); // 股债利差 (%)
    const ratio = +(ep / yObj.y10).toFixed(2); // 股债收益比 (倍)
    dailyRows.push({
      date: e.date,
      close: +e.close.toFixed(2),
      pe: +e.pe.toFixed(2),
      ep,
      y10: +yObj.y10.toFixed(3),
      y30: yObj.y30 != null ? +yObj.y30.toFixed(3) : null,
      erp,
      ratio,
    });
  }
  if (dailyRows.length < 100) return null;

  const latest = dailyRows[dailyRows.length - 1];
  const prev = dailyRows[dailyRows.length - 2] || latest;
  const erpsAll = dailyRows.map((x) => x.erp);
  const erps10y = dailyRows.slice(-2430).map((x) => x.erp);
  const erps5y = dailyRows.slice(-1215).map((x) => x.erp);

  const statAll = meanStd(erpsAll);
  const stat10y = meanStd(erps10y);
  const stat5y = meanStd(erps5y);

  const pctAll = pctRank(erpsAll, latest.erp);
  const pct10y = pctRank(erps10y, latest.erp);
  const pct5y = pctRank(erps5y, latest.erp);
  const z10y = stat10y.std > 0 ? +((latest.erp - stat10y.mean) / stat10y.std).toFixed(2) : null;
  const zAll = statAll.std > 0 ? +((latest.erp - statAll.mean) / statAll.std).toFixed(2) : null;

  // 压采样到每周最后一个交易日（保留最新一天），前端 ECharts 渲染 ~780 点丝滑且不丢细节
  const weekly = [];
  let lastWeekKey = '';
  for (let i = 0; i < dailyRows.length; i++) {
    const r = dailyRows[i];
    const dt = new Date(`${r.date}T00:00:00Z`);
    const wkStart = new Date(dt.getTime() - ((dt.getUTCDay() + 6) % 7) * 86400_000).toISOString().slice(0, 10);
    if (wkStart === lastWeekKey && weekly.length) {
      weekly[weekly.length - 1] = r;
    } else {
      weekly.push(r);
      lastWeekKey = wkStart;
    }
  }
  if (weekly[weekly.length - 1]?.date !== latest.date) weekly.push(latest);

  // 识别历次「高性价比大底击球时刻」（ERP >= 全历史均值 + 1.2σ，且相邻信号间隔 >= 120 交易日）
  const hitThreshold = +(statAll.mean + 1.2 * statAll.std).toFixed(2);
  const signals = [];
  let lastSigIdx = -999;
  for (let i = 60; i < dailyRows.length; i++) {
    const r = dailyRows[i];
    if (r.erp >= hitThreshold && i - lastSigIdx >= 120) {
      // 在触发后的 30 交易日窗口内取 ERP 局部峰值日作为该轮击球代表点（更贴近真实底部）
      let best = i;
      const end = Math.min(dailyRows.length - 1, i + 30);
      for (let k = i + 1; k <= end; k++) {
        if (dailyRows[k].erp > dailyRows[best].erp) best = k;
      }
      lastSigIdx = best;
      const b = dailyRows[best];
      signals.push({
        date: b.date,
        erp: b.erp,
        pe: b.pe,
        y10: b.y10,
        close: b.close,
        ret6m: fwd(dailyRows, best, 122, 'close'),
        ret12m: fwd(dailyRows, best, 244, 'close'),
        ret24m: fwd(dailyRows, best, 488, 'close'),
      });
    }
  }

  return {
    latest,
    erpDelta: +(latest.erp - prev.erp).toFixed(3),
    y10Delta: +(latest.y10 - prev.y10).toFixed(3),
    startDate: dailyRows[0].date,
    endDate: latest.date,
    days: dailyRows.length,
    pctAll,
    pct10y,
    pct5y,
    zAll,
    z10y,
    stats: {
      all: statAll,
      y10: stat10y,
      y5: stat5y,
    },
    hitThreshold,
    allocation: buildAllocation(pct10y, z10y, latest.erp),
    signals,
    // 紧凑二维数组减体积：[date, erp, close, pe, y10, ratio]
    series: weekly.map((r) => [r.date, r.erp, r.close, r.pe, r.y10, r.ratio]),
  };
}

// ---------- 构建股债交汇（对数归一化）模块 ----------
function buildCrossSection(eqDaily, bondDaily, meta) {
  const eMonth = monthlyEnds(eqDaily, 'close');
  const bMonth = monthlyEnds(bondDaily, 'v');
  const bMap = new Map(bMonth.map((x) => [x.ym, x]));

  const rows = [];
  for (const e of eMonth) {
    const b = bMap.get(e.ym);
    if (b) rows.push({ ym: e.ym, date: e.date, eq: e.v, bd: b.v, r: e.v / b.v });
  }
  if (rows.length < 60) throw new Error(`股债共同月份不足 (${rows.length})`);

  const base = rows[0].r;
  const ratio = rows.map((x) => x.r / base);
  const eqNorm = rows.map((x) => x.eq / rows[0].eq);
  const bdNorm = rows.map((x) => x.bd / rows[0].bd);

  const cross = [];
  let rawCross = 0;
  for (let i = 1; i < ratio.length; i++) {
    if ((ratio[i - 1] - 1) * (ratio[i] - 1) < 0) {
      rawCross++;
      const prev = cross[cross.length - 1];
      if (!prev || i - prev._i >= GAP_MONTHS) {
        cross.push({
          ym: rows[i].ym,
          date: rows[i].date,
          side: ratio[i] > 1 ? '股强' : '债强',
          ratio: Math.round(ratio[i] * 1000) / 1000,
          eq6: fwd(rows, i, 6, 'eq'),
          eq12: fwd(rows, i, 12, 'eq'),
          bd6: fwd(rows, i, 6, 'bd'),
          bd12: fwd(rows, i, 12, 'bd'),
          _i: i,
        });
      }
    }
  }
  const crossOut = cross.map(({ _i, ...c }) => c);
  const now = ratio[ratio.length - 1];
  const years = rows.length / 12;
  const pctAll = pctRank(ratio, now);

  return {
    baseYm: rows[0].ym,
    months: rows.length,
    ym: rows.map((x) => x.ym),
    eq: eqNorm.map((v) => Math.round(v * 10000) / 10000),
    bd: bdNorm.map((v) => Math.round(v * 10000) / 10000),
    ratioSeries: ratio.map((v) => Math.round(v * 1000) / 1000),
    ratioNow: Math.round(now * 1000) / 1000,
    pctAll,
    pct10y: pctRank(ratio.slice(-120), now),
    pct5y: pctRank(ratio.slice(-60), now),
    ratioMin: Math.round(Math.min(...ratio) * 1000) / 1000,
    ratioMax: Math.round(Math.max(...ratio) * 1000) / 1000,
    ratioMinYm: rows[ratio.indexOf(Math.min(...ratio))].ym,
    ratioMaxYm: rows[ratio.indexOf(Math.max(...ratio))].ym,
    rawCross,
    cross: crossOut,
    cum: {
      eq: Math.round((rows[rows.length - 1].eq / rows[0].eq - 1) * 1000) / 10,
      bd: Math.round((rows[rows.length - 1].bd / rows[0].bd - 1) * 1000) / 10,
      eqAnn: Math.round(((rows[rows.length - 1].eq / rows[0].eq) ** (1 / years) - 1) * 1000) / 10,
      bdAnn: Math.round(((rows[rows.length - 1].bd / rows[0].bd) ** (1 / years) - 1) * 1000) / 10,
    },
    verdict: verdictOf(now, pctAll, meta.name),
  };
}

function verdictOf(ratio, pct, eqName) {
  if (pct == null) return '分位数据不足';
  const r = ratio.toFixed(2);
  if (pct <= 15) return `${eqName}/中债比 ${r}，股票相对债券处于历史极便宜区（分位 ${pct}%）——接近或低于交汇平价`;
  if (pct <= 35) return `${eqName}/中债比 ${r}，股票相对债券偏便宜（分位 ${pct}%）`;
  if (pct <= 65) return `${eqName}/中债比 ${r}，股债长期相对位置大体均衡（分位 ${pct}%）`;
  if (pct <= 85) return `${eqName}/中债比 ${r}，股票相对债券偏强（分位 ${pct}%）`;
  return `${eqName}/中债比 ${r}，股票相对债券明显偏贵（分位 ${pct}%）`;
}

// ---------- 智能缓存与自动更新 ----------
const CACHE_VERSION = 2; // 升级数据结构后自动失效旧缓存
function cacheFile(eqKey) { return path.join(DATA_DIR, `v2_${eqKey}.json`); }
const memCache = new Map();

function isFreshCache(cached) {
  if (!cached || cached.version !== CACHE_VERSION || !cached.erp) return false;
  const now = bjNow();
  const ageMs = Date.now() - (cached.updatedAt || 0);
  // 已拿到今天收盘数据：6 小时内无需重拉
  if (cached.day >= now.date && ageMs < 6 * 3600_000) return true;
  // 非交易日：6 小时内无需重拉
  if (!now.isWeekday && ageMs < 6 * 3600_000) return true;
  // 交易日收盘前（15:30 前）：4 小时内无需重拉
  if (now.mins < 930 && ageMs < 4 * 3600_000) return true;
  // 交易日收盘后（15:30 起）：若尚未拿到今日最新收盘日，20 分钟冷却后自动重拉
  return ageMs < 20 * 60_000;
}

export async function buildGuazhai(eqKey = DEFAULT_EQ, force = false) {
  const key = resolveEqKey(eqKey);
  const meta = EQ_INDEXES[key];

  if (!force) {
    const mem = memCache.get(key);
    if (isFreshCache(mem)) return mem;
    const disk = readJson(cacheFile(key));
    if (isFreshCache(disk)) {
      memCache.set(key, disk);
      return disk;
    }
  }

  const [eqDaily, yieldDaily, bondDaily] = await Promise.all([
    fetchCsindexDaily(meta.code),
    getCnYieldDaily(force),
    getBondDaily(force),
  ]);

  const erp = buildErpSection(eqDaily, yieldDaily);
  const crossSec = buildCrossSection(eqDaily, bondDaily, meta);

  const payload = {
    version: CACHE_VERSION,
    updatedAt: Date.now(),
    day: eqDaily[eqDaily.length - 1].date,
    yieldDay: yieldDaily[yieldDaily.length - 1]?.date || null,
    bondDay: bondDaily[bondDaily.length - 1]?.date || null,
    eqKey: key,
    eqName: meta.name,
    eqAlias: meta.alias,
    eqNote: meta.note,
    eqStart: meta.start,
    eqSrc: '中证官网',
    bondName: '中债-综合指数（财富）',
    erp,
    ...crossSec,
    note: `数据源：${meta.name}(${meta.code})收盘与官方PE来自中证指数官网；中国10Y/30Y国债收益率来自东财数据中心；中债-综合财富指数来自中债信息网。交易日 15:30~22:00 每 30 分钟自动检测增量更新。`,
  };

  memCache.set(key, payload);
  writeJson(cacheFile(key), payload);
  return payload;
}

/** 后台定时自动更新全套 3 个指数（收盘后自动拉取最新日频数据） */
export async function refreshAllGuazhai(force = false) {
  const results = [];
  for (const key of Object.keys(EQ_INDEXES)) {
    try {
      const r = await buildGuazhai(key, force);
      results.push({ key, day: r.day, erp: r.erp?.latest?.erp });
    } catch (e) {
      results.push({ key, error: e.message });
    }
  }
  return results;
}

/** 云端快照用：只读磁盘缓存，不打上游 */
export function loadGuazhaiSnapshot(eqKey = DEFAULT_EQ) {
  const key = resolveEqKey(eqKey);
  const mem = memCache.get(key);
  if (mem) return mem;
  return readJson(cacheFile(key));
}
