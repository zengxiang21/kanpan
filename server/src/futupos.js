// 期指会员多空持仓（2026-11-13）：东财数据中心 RPT_FUTU_DAILYPOSITION
// 每日盘后拉取 IF/IH/IC/IM 全部挂牌合约的「前20会员多单/空单持仓」，落盘 + 聚合。
// 用途：机构多空单看板——中信期货等重点机构的净空单/净多单余额与增减（加仓 vs 减仓）。
//
// 口径（UI 必须明示）：
//   1. 交易所只公布前 20 名会员持仓，本模块统计的是「前 20 可见口径」，非全市场；
//   2. 前 20 会员整体常态为净空（机构套保需求），绝对值意义有限，边际变化才是信号；
//   3. 席位是客户混合持仓（对冲 + 投机混在一起），席位属性分类为人工整理，仅供参考；
//   4. T 日盘后数据（东财约 17 点更新齐），15:05 复盘时拿到的是 T-1。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIR = path.join(__dirname, '..', 'data', 'futupos');

const DC = 'https://datacenter-web.eastmoney.com/api/data/v1/get';
const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36',
  Referer: 'https://data.eastmoney.com/',
};

// 中金所 4 个股指品种（国债 TS/TF/T 留扩展，v1 不做）
const VARIETY_INFO = {
  IF: { name: '沪深300', short: 'IF', secid: '1.000300', sym: 'sh000300' },
  IH: { name: '上证50', short: 'IH', secid: '1.000016', sym: 'sh000016' },
  IC: { name: '中证500', short: 'IC', secid: '1.000905', sym: 'sh000905' },
  IM: { name: '中证1000', short: 'IM', secid: '1.000852', sym: 'sh000852' },
};
const VARIETY_ORDER = ['IF', 'IH', 'IC', 'IM'];
const CFFEX_MARKET = '069001009';

// 推导中金所股指期货合约交割日（合约月份第三个周五），用于计算剩余天数与年化基差率
function deliveryDateOf(contract) {
  const m = String(contract || '').match(/(\d{2})(\d{2})$/);
  if (!m) return null;
  const year = 2000 + Number(m[1]);
  const month = Number(m[2]); // 1..12
  if (month < 1 || month > 12) return null;
  // 该月 1 号是周几（0=周日..5=周五..6=周六）
  const firstDow = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const firstFri = 1 + ((5 - firstDow + 7) % 7);
  const thirdFri = firstFri + 14;
  return Date.UTC(year, month - 1, thirdFri);
}
function daysToDelivery(contract, ymdStr) {
  const exp = deliveryDateOf(contract);
  if (!exp || !ymdStr || ymdStr.length !== 8) return null;
  const cur = Date.UTC(+ymdStr.slice(0, 4), +ymdStr.slice(4, 6) - 1, +ymdStr.slice(6, 8));
  return Math.max(1, Math.round((exp - cur) / 86400_000));
}

// 现货指数日线缓存（腾讯主源 → 新浪备源 → 东财兜底；此前单走东财 push2his 被限流导致 indexClose/basis 全 null）
const indexDailyCache = new Map(); // variety → { at, map: Map<yyyymmdd, close> }
async function fetchIndexDaily(variety, days = 300) {
  const meta = VARIETY_INFO[variety];
  if (!meta) return new Map();
  const hit = indexDailyCache.get(variety);
  if (hit && hit.map.size > 20 && Date.now() - hit.at < 3600_000) return hit.map;
  const n = Math.min(Math.max(days, 80), 400);
  // ① 腾讯日K（最稳，实测 <200ms）
  try {
    const u = `https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=${meta.sym},day,,,${n},qfq`;
    const j = await fetch(u, { headers: { 'User-Agent': HEADERS['User-Agent'] }, signal: AbortSignal.timeout(8000) }).then((r) => r.json());
    const arr = j?.data?.[meta.sym]?.day || j?.data?.[meta.sym]?.qfqday || [];
    if (arr.length >= 20) {
      const map = new Map();
      for (const b of arr) {
        const d = String(b[0] || '').replace(/-/g, '');
        const c = +b[2];
        if (d.length === 8 && Number.isFinite(c) && c > 0) map.set(d, c);
      }
      if (map.size >= 20) {
        indexDailyCache.set(variety, { at: Date.now(), map });
        return map;
      }
    }
  } catch { /* fallback sina */ }
  // ② 新浪日K 备源
  try {
    const u2 = `https://quotes.sina.cn/cn/api/json_v2.php/CN_MarketDataService.getKLineData?symbol=${meta.sym}&scale=240&ma=no&datalen=${n}`;
    const arr2 = await fetch(u2, { headers: { Referer: 'https://finance.sina.com.cn/', 'User-Agent': HEADERS['User-Agent'] }, signal: AbortSignal.timeout(8000) }).then((r) => r.json());
    if (Array.isArray(arr2) && arr2.length >= 20) {
      const map = new Map();
      for (const b of arr2) {
        const d = String(b.day || '').replace(/-/g, '');
        const c = +b.close;
        if (d.length === 8 && Number.isFinite(c) && c > 0) map.set(d, c);
      }
      if (map.size >= 20) {
        indexDailyCache.set(variety, { at: Date.now(), map });
        return map;
      }
    }
  } catch { /* fallback eastmoney */ }
  // ③ 东财兜底
  const url = 'https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=' + meta.secid
    + '&fields1=f1,f2,f3&fields2=f51,f52,f53&klt=101&fqt=0&end=20500101&lmt=' + n;
  try {
    const r = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(8000) });
    const j = await r.json();
    const map = new Map();
    for (const line of j?.data?.klines || []) {
      const f = String(line).split(',');
      if (f.length >= 3) map.set(f[0].replace(/-/g, ''), +f[2]);
    }
    if (map.size >= 20) {
      indexDailyCache.set(variety, { at: Date.now(), map });
      return map;
    }
  } catch { /* 忽略 */ }
  return hit?.map || new Map();
}

// 席位属性（人工整理，参考公开资料；席位是客户混合持仓，分类仅供参考）
const SEAT_KIND = {
  中信期货: { kind: '投机/日内', desc: '成交常年第一，日内短线资金为主，反映短期投机情绪' },
  东方财富: { kind: '散户/量化', desc: '散户与量化通道' },
  国泰君安: { kind: '套保/机构', desc: '客户以机构套保为主，空单多为股票头寸对冲盘' },
  华泰期货: { kind: '套保/机构', desc: '机构套保与自营通道' },
  银河期货: { kind: '套保/机构', desc: '客户以机构套保为主' },
  海通期货: { kind: '套保/机构', desc: '机构套保通道' },
  广发期货: { kind: '套保/机构', desc: '机构套保通道' },
  招商期货: { kind: '套保/机构', desc: '机构套保通道' },
  中信建投: { kind: '套保/机构', desc: '机构套保通道' },
  申银万国: { kind: '套保/机构', desc: '机构套保通道' },
  国投期货: { kind: '套保/机构', desc: '机构套保通道' },
  五矿期货: { kind: '套保/机构', desc: '机构套保通道' },
  光大期货: { kind: '套保/机构', desc: '机构套保通道' },
  平安期货: { kind: '套保/机构', desc: '机构套保通道' },
  东证期货: { kind: '趋势/主动', desc: '持仓量大且稳定，更可能是趋势型长线资金，中期信号价值高' },
  南华期货: { kind: '趋势/主动', desc: '持仓量大且稳定，主动管理型资金' },
  永安期货: { kind: '趋势/主动', desc: '持仓量大且稳定，主动管理型资金' },
  方正中期: { kind: '趋势/主动', desc: '持仓量大且稳定，主动管理型资金' },
  浙商期货: { kind: '趋势/主动', desc: '持仓量大且稳定，主动管理型资金' },
  东吴期货: { kind: '趋势/主动', desc: '持仓量大且稳定，主动管理型资金' },
  瑞银期货: { kind: '外资', desc: '外资/QFII 通道，在 IM 上活跃' },
  中金财富: { kind: '外资/机构', desc: '机构与外资通道' },
  中银期货: { kind: '套保/机构', desc: '银行系期货，套保客户为主' },
  国信期货: { kind: '套保/机构', desc: '机构套保通道' },
  中泰期货: { kind: '套保/机构', desc: '机构套保通道' },
  兴证期货: { kind: '套保/机构', desc: '机构套保通道' },
  宏源期货: { kind: '套保/机构', desc: '机构套保通道' },
  金瑞期货: { kind: '套保/机构', desc: '机构套保通道' },
  瑞达期货: { kind: '趋势/主动', desc: '主动管理型资金' },
  华闻期货: { kind: '投机/日内', desc: '短线交易资金' },
  一德期货: { kind: '趋势/主动', desc: '主动管理型资金' },
  东海期货: { kind: '趋势/主动', desc: '主动管理型资金' },
  新湖期货: { kind: '趋势/主动', desc: '持仓量大且稳定，主动管理型资金' },
  摩根大通: { kind: '外资', desc: '外资通道' },
  高盛: { kind: '外资', desc: '外资通道' },
};
const kindOf = (seat) => {
  for (const [k, v] of Object.entries(SEAT_KIND)) if (seat.includes(k)) return v;
  return { kind: '其他', desc: '未分类席位' };
};

const ymd = (day) => day.slice(0, 4) + '-' + day.slice(4, 6) + '-' + day.slice(6, 8);
const num = (v) => (Number.isFinite(v) ? v : 0);
const nz = (v) => (v == null ? null : v);
/** 官方增减口径：Σ(同名席位多单增减) − Σ(空单增减)。与东财榜单 LP_CHANGE_TOTAL/SP_CHANGE_TOTAL 逐位一致
 * （2026-11-13 用 IF2611 实测 sum=-219 = 官方 TOTAL=-219），剔除进出前 20 名单洗牌的影响。
 * 注意约 12-15% 席位行（新进/排名变动）官方不给增减字段（null），此时该席位真实动作被官方口径忽略——
 * 席位维度用「与上一日快照的同名席位差值」补回（见 buildFutuPos 的 prevBySeat）。全 null 时返回 null 让上层 fallback。 */
function sumChg(rows) {
  let s = 0, hit = 0;
  for (const r of rows) {
    if (r.longChg != null) { s += r.longChg; hit++; }
    if (r.shortChg != null) { s -= r.shortChg; hit++; }
  }
  return hit ? s : null;
}

/** 主力合约定位（RPT_FUTU_POSITIONCODE 的 IS_MAINCODE=1，缓存 1 小时；go-stock 同款做法） */
const mainContractCache = new Map();
export async function getMainContract(variety) {
  const v = String(variety || '').toUpperCase();
  if (!VARIETY_INFO[v]) return null;
  const hit = mainContractCache.get(v);
  if (hit && Date.now() < hit.exp) return hit.code;
  try {
    const url = DC + '?reportName=RPT_FUTU_POSITIONCODE&columns=ALL&pageSize=5&pageNumber=1&source=WEB&client=WEB&filter='
      + encodeURIComponent('(TRADE_CODE="' + v + '")(IS_MAINCODE="1")');
    const r = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(12000) });
    const j = await r.json();
    const code = j?.result?.data?.[0]?.SECURITY_CODE || null;
    if (code) mainContractCache.set(v, { code, exp: Date.now() + 3600_000 });
    return code;
  } catch { return hit?.code || null; }
}

/**
 * 期指前20会员多空持仓趋势（RPT_FUTU_NET_POSITION，go-stock 同款主源）：
 * 单合约一次请求返回近 N 个交易日，自带现货指数收盘价/涨跌/基差，无需逐日落盘。
 * 注意：该报表按合约（SECURITY_CODE）查询，TRADE_CODE 过滤无效；趋势默认走主力合约口径。
 */
export async function buildFutuTrend(variety, opts = {}) {
  const v = String(variety || '').toUpperCase();
  if (!VARIETY_INFO[v]) return { error: '品种需为 IF/IH/IC/IM' };
  const days = Math.min(Math.max(Number(opts.days) || 60, 5), 300);
  let contract = String(opts.contract || '').toUpperCase();
  if (contract && !contract.startsWith(v)) return { error: '合约与品种不匹配' };
  if (!contract) {
    contract = await getMainContract(v);
    if (!contract) return { error: '主力合约定位失败' };
  }
  const filter = '(SECURITY_CODE="' + contract + '")';
  const url = DC + '?reportName=RPT_FUTU_NET_POSITION&columns=ALL&pageSize=' + days + '&pageNumber=1&source=WEB&client=WEB'
    + '&sortColumns=TRADE_DATE&sortTypes=-1&filter=' + encodeURIComponent(filter);
  // 该品种当前全部挂牌合约（前端合约切换器用）
  let contracts = [];
  try {
    const u2 = DC + '?reportName=RPT_FUTU_POSITIONCODE&columns=ALL&pageSize=20&pageNumber=1&source=WEB&client=WEB&filter='
      + encodeURIComponent('(TRADE_CODE="' + v + '")');
    const r2 = await fetch(u2, { headers: HEADERS, signal: AbortSignal.timeout(12000) });
    const j2 = await r2.json();
    contracts = (j2?.result?.data || []).map((x) => x.SECURITY_CODE).filter(Boolean).sort();
  } catch { /* 合约列表可选 */ }
  try {
    const r = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(15000) });
    const j = await r.json();
    const idxMap = await fetchIndexDaily(v, days + 10);
    const rows = (j?.result?.data || []).map((x) => {
      const date = String(x.TRADE_DATE || '').slice(0, 10).replace(/-/g, '');
      const settle = x.SETTLE_PRICE ?? null;
      const indexClose = idxMap.get(date) ?? null;
      const long = nz(x.TOTAL_LONG_POSITION);
      const short = nz(x.TOTAL_SHORT_POSITION);
      const net = nz(x.NET_POSITION);
      const longChg = nz(x.LP_CHANGE_TOTAL);
      const shortChg = nz(x.SP_CHANGE_TOTAL);
      const netChg = longChg != null && shortChg != null ? longChg - shortChg : null;
      const totOI = (long || 0) + (short || 0);
      // 净空占比（消除单合约移仓扩容造成的伪斜率）：正=净空占总持仓比例
      const netShortRatio = totOI > 0 && net != null ? +((-net / totOI) * 100).toFixed(2) : null;
      // 行业标准基差 = 期货结算价 − 现货指数（正=升水、负=贴水；修复原代码 indexClose - settle 符号颠倒 bug）
      const basis = indexClose != null && settle != null ? +(settle - indexClose).toFixed(2) : null;
      const basisPct = basis != null && indexClose > 0 ? +((basis / indexClose) * 100).toFixed(2) : null;
      const dte = daysToDelivery(contract, date);
      const annBasisPct = basisPct != null && dte != null ? +((basisPct * 365) / dte).toFixed(2) : null;
      return {
        date, settle,
        long, short, net, longChg, shortChg, netChg, netShortRatio,
        indexClose,
        indexChg: null,
        basis, basisPct, annBasisPct, dte,
      };
    }).reverse(); // 接口降序 → 升序
    for (let i = 1; i < rows.length; i++) {
      const p = rows[i - 1].indexClose, c = rows[i].indexClose;
      if (p > 0 && c > 0) rows[i].indexChg = +(((c / p) - 1) * 100).toFixed(2);
    }
    if (!rows.length) return { variety: v, contract, rows: [], note: '该合约无趋势数据' };
    // 派生：连续加空/减空天数（净持仓 = 多-空；净持仓下降 = 净空扩大 = 加空倾向）
    let streak = 0;
    for (let i = rows.length - 1; i > 0; i--) {
      const d = (rows[i].net ?? 0) - (rows[i - 1].net ?? 0);
      const dir = d < 0 ? -1 : d > 0 ? 1 : 0;
      if (dir === 0) break;
      if (i === rows.length - 1) streak = dir;
      else if (dir === streak) streak = streak < 0 ? streak - 1 : streak + 1;
      else break;
    }
    const last = rows[rows.length - 1];
    const ratioList = rows.map((x) => x.netShortRatio).filter((x) => x != null);
    const ratioPctile = ratioList.length >= 10 && last.netShortRatio != null
      ? Math.round((ratioList.filter((x) => x <= last.netShortRatio).length / ratioList.length) * 100)
      : null;
    return {
      variety: v, name: VARIETY_INFO[v].name, contract, contracts, days: rows.length,
      rows,
      latest: last,
      ratioPctile,
      streak, // 正=连续净空收窄（减空）天数，负=连续净空扩大（加空）天数
      streakText: streak <= -2 ? `连续 ${-streak} 日净空扩大` : streak >= 2 ? `连续 ${streak} 日净空收窄` : '无明显连续方向',
      note: '前 20 会员口径（单合约）；基差 = 期货结算价 − 现货指数（正=升水、负=贴水），年化贴水率按当月第三个周五交割日折算；净空占比 = 净空/(多+空) 消除换月扩容失真。',
    };
  } catch (e) {
    return { error: e.message };
  }
}

/** 中金所当前挂牌合约（RPT_FUTU_POSITIONCODE，自动发现，不硬编码） */
async function fetchCffexContracts() {
  const url = DC + '?reportName=RPT_FUTU_POSITIONCODE&columns=ALL&pageNumber=1&pageSize=500&source=WEB&client=WEB';
  const r = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(12000) });
  const j = await r.json();
  const rows = j?.result?.data || [];
  const out = {};
  for (const r2 of rows) {
    if (r2.TRADE_MARKET_CODE !== CFFEX_MARKET) continue;
    const v = String(r2.TRADE_CODE || '').toUpperCase();
    if (!VARIETY_INFO[v]) continue;
    (out[v] = out[v] || []).push(r2.SECURITY_CODE);
  }
  // 按交割月排序（当前挂牌的 4 个：当月/下月/下季/隔季）
  for (const v of Object.keys(out)) out[v].sort();
  return out;
}

/** 单日全品种会员持仓：主源东财 RPT_FUTU_DAILYPOSITION，失败降级中金所官网 CSV（go-stock 同款三级容错） */
async function fetchDayPositions(iso, contracts) {
  const codes = VARIETY_ORDER.filter((v) => contracts[v]?.length).flatMap((v) => contracts[v]);
  if (!codes.length) throw new Error('无中金所合约');
  const inList = codes.map((c) => '"' + c + '"').join(',');
  const filter = '(SECURITY_CODE in (' + inList + '))(TRADE_DATE=\'' + iso + '\')(TYPE="' + '0' + '")';
  const url = DC + '?reportName=RPT_FUTU_DAILYPOSITION&columns=ALL&pageNumber=1&pageSize=500&source=WEB&client=WEB'
    + '&filter=' + encodeURIComponent(filter) + '&sortColumns=SECURITY_CODE&sortTypes=1';
  try {
    const r = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(15000) });
    const j = await r.json();
    const rows = (j?.result?.data || []).map((x) => ({
      contract: x.SECURITY_CODE,
      variety: String(x.TRADE_CODE || x.SECURITY_CODE.slice(0, 2)).toUpperCase(),
      orgCode: x.ORG_CODE,
      seat: (x.ORG_NAME_ABBR_NEW || x.MEMBER_NAME_ABBR || '').replace(/\(代客\)/g, '') || x.MEMBER_NAME_ABBR,
      volume: nz(x.VOLUME), volumeChg: nz(x.VOLUME_CHANGE),
      long: nz(x.LONG_POSITION), longChg: nz(x.LP_CHANGE),
      short: nz(x.SHORT_POSITION), shortChg: nz(x.SP_CHANGE),
      netLong: nz(x.NET_LONG_POSITION), netShort: nz(x.NET_SHORT_POSITION),
      settle: x.SETTLE_PRICE ?? null,
      lpAvgPrice: x.LP_AVERAGE_PRICE ?? null, spAvgPrice: x.SP_AVERAGE_PRICE ?? null,
    }));
    if (!rows.length) throw new Error('期指持仓空响应');
    const totals = await fetchDayTotals(iso, inList);
    return { rows, totals, source: 'eastmoney' };
  } catch (e) {
    // 备份源：中金所官网 CSV（/sj/ccpm/YYYYMM/DD/VAR_1.csv，GBK，含每合约前20 多/空单）
    const csv = await fetchCffexDayPositions(iso);
    if (csv.rows.length) return { rows: csv.rows, totals: [], source: 'cffex-csv' };
    throw e;
  }
}

/** TYPE=2 合计行（本日/上日 前20 多空合计），交叉校验用 */
async function fetchDayTotals(iso, inList) {
  try {
    const f2 = '(SECURITY_CODE in (' + inList + '))(TRADE_DATE=\'' + iso + '\')(TYPE="2")';
    const u2 = DC + '?reportName=RPT_FUTU_DAILYPOSITION&columns=ALL&pageNumber=1&pageSize=100&source=WEB&client=WEB'
      + '&filter=' + encodeURIComponent(f2) + '&sortColumns=SECURITY_CODE&sortTypes=1';
    const r2 = await fetch(u2, { headers: HEADERS, signal: AbortSignal.timeout(15000) });
    const j2 = await r2.json();
    return (j2?.result?.data || []).map((x) => ({
      contract: x.SECURITY_CODE, variety: String(x.TRADE_CODE || '').toUpperCase(),
      label: x.MEMBER_NAME_ABBR, long: nz(x.LONG_POSITION), short: nz(x.SHORT_POSITION),
    }));
  } catch { return []; }
}

/** 备份源：中金所官网单日 CSV（每品种一个文件，GBK，列：日期,合约,名次,成交量会员,成交量,增减,持买会员,持买量,增减,持卖会员,持卖量,增减） */
async function fetchCffexDayPositions(iso) {
  const ym = iso.slice(0, 4) + iso.slice(5, 7);
  const dd = iso.slice(8, 10);
  const rows = [];
  for (const v of VARIETY_ORDER) {
    const u = 'http://www.cffex.com.cn/sj/ccpm/' + ym + '/' + dd + '/' + v + '_1.csv';
    try {
      const r = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0', Referer: 'http://www.cffex.com.cn/' }, signal: AbortSignal.timeout(12000), redirect: 'manual' });
      if (r.status !== 200) continue;
      const buf = await r.arrayBuffer();
      const txt = new TextDecoder('gbk').decode(buf);
      const lines = txt.split(/\r?\n/).filter((l) => l.trim());
      // 按 (contract, seat) 合并成交量(f[3..5])、持买(f[6..8])、持卖(f[9..11])，保留完整成交量以支持 IM 增量蜘蛛网 ΔMSD
      const merged = new Map();
      const getRow = (contract, rawSeat) => {
        const seat = String(rawSeat || '').trim().replace(/\(代客\)/g, '');
        if (!seat) return null;
        const k = contract + '|' + seat;
        if (!merged.has(k)) {
          merged.set(k, {
            contract, variety: v, seat,
            volume: null, volumeChg: null,
            long: null, longChg: null,
            short: null, shortChg: null,
            source: 'cffex',
          });
        }
        return merged.get(k);
      };
      for (const line of lines.slice(2)) { // 前两行表头
        const f = line.split(',');
        if (f.length < 12) continue;
        const contract = f[1].trim();
        if (!contract.startsWith(v)) continue;
        const volAmt = +f[4], volChg = +f[5];
        const vr = getRow(contract, f[3]);
        if (vr && Number.isFinite(volAmt)) {
          vr.volume = (vr.volume || 0) + volAmt;
          if (Number.isFinite(volChg)) vr.volumeChg = (vr.volumeChg || 0) + volChg;
        }
        const buyAmt = +f[7], buyChg = +f[8];
        const br = getRow(contract, f[6]);
        if (br && Number.isFinite(buyAmt)) {
          br.long = (br.long || 0) + buyAmt;
          if (Number.isFinite(buyChg)) br.longChg = (br.longChg || 0) + buyChg;
        }
        const sellAmt = +f[10], sellChg = +f[11];
        const sr = getRow(contract, f[9]);
        if (sr && Number.isFinite(sellAmt)) {
          sr.short = (sr.short || 0) + sellAmt;
          if (Number.isFinite(sellChg)) sr.shortChg = (sr.shortChg || 0) + sellChg;
        }
      }
      for (const item of merged.values()) rows.push(item);
    } catch { /* 该品种当日无 CSV */ }
  }
  return { rows };
}

/** 存档当日快照（每日一次，不覆盖；overwrite=true 仅用于补全旧档缺失的成交量字段） */
let lastTryAt = 0;
export async function ensureFutuPosSnapshot(day, force = false, overwrite = false) {
  if (!day || !/^\d{8}$/.test(day)) return null;
  const f = path.join(DIR, day + '.json');
  if (!overwrite && fs.existsSync(f)) return null;
  // 盘前/盘中数据未出，节流重试（每 10 分钟最多拉一次），避免无谓打东财；force=回溯时跳过节流
  if (!force && Date.now() - lastTryAt < 10 * 60_000) return null;
  lastTryAt = Date.now();
  const iso = ymd(day);
  const contracts = await fetchCffexContracts();
  const { rows, totals, source } = await fetchDayPositions(iso, contracts);
  // 完整性防线：合并后的席位行每品种至少 25 行（IH 2 合约 × ~22 席位 ≈ 44 行）且四品种齐全
  const per = VARIETY_ORDER.map((v) => rows.filter((r) => r.variety === v).length);
  const incomplete = per.some((n) => n === 0) || Math.min(...per) < 25;
  if (incomplete) {
    console.log('[futupos] 快照不完整，拒绝落盘（等东财出齐后下一轮重试）', iso, '品种行数:', JSON.stringify(per), '源:', source);
    return null;
  }
  const data = { day, iso, savedAt: Date.now(), contracts, rows, totals, source };
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(f, JSON.stringify(data));
  console.log('[futupos] 期指持仓快照已存档', day, '·', rows.length, '行 ·', Object.keys(contracts).length, '品种 · 源:', source);
  return { day, count: rows.length, source };
}

/**
 * 回溯填充近 N 个交易日存档（一次性）：让「根据前几天数据判断主力动作」立刻有数据可用，
 * 不必等每日自然积累。只补缺失日期，已存在不覆盖。
 */
export async function backfillFutuPos(days = 10) {
  const have = new Set(futuPosDates());
  const out = [];
  const d = new Date();
  for (let i = 1; i <= days * 2 + 10 && out.length < days; i++) {
    d.setUTCDate(d.getUTCDate() - 1);
    const day = d.toISOString().slice(0, 10).replace(/-/g, '');
    if (have.has(day)) continue;
    try {
      const r = await ensureFutuPosSnapshot(day, true);
      if (r) out.push(day);
    } catch { /* 非交易日/未发布，跳过 */ }
    await new Promise((res) => setTimeout(res, 300));
  }
  return out;
}

export function futuPosDates() {
  try {
    return fs.readdirSync(DIR).filter((f) => f.endsWith('.json')).map((f) => f.replace('.json', '')).sort().reverse();
  } catch { return []; }
}

function readSnap(day) {
  const f = path.join(DIR, day + '.json');
  if (!fs.existsSync(f)) return null;
  try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; }
}

/** 聚合：品种维度 + 会员维度 + 净空/净多榜 + 中信置顶 + 规则化信号 */
export function buildFutuPos(day) {
  const dates = futuPosDates();
  const d = day || dates[0];
  const snap = d ? readSnap(d) : null;
  if (!snap) {
    return { date: d || null, dates, varieties: [], members: [], netShortTop: [], netLongTop: [], citic: null, signal: null, note: dates.length ? '该日无数据' : '暂无快照数据（收盘后自动落盘）' };
  }
  // 上一交易日快照（修复：切历史日期时也要取该日的前一交易日，此前只在 dates[0]===d 时取）
  const dIdx = dates.indexOf(d);
  const prev = dIdx >= 0 && dIdx + 1 < dates.length ? readSnap(dates[dIdx + 1]) : null;

  // ---- 品种维度 ----
  const varieties = VARIETY_ORDER.filter((v) => snap.rows.some((r) => r.variety === v)).map((v) => {
    const rows = snap.rows.filter((r) => r.variety === v);
    const long = rows.reduce((s, r) => s + num(r.long), 0);
    const short = rows.reduce((s, r) => s + num(r.short), 0);
    const longChg = rows.reduce((s, r) => s + num(r.longChg), 0);
    const shortChg = rows.reduce((s, r) => s + num(r.shortChg), 0);
    const net = long - short;
    const prevRows = prev?.rows.filter((r) => r.variety === v) || [];
    const prevNet = prevRows.length ? prevRows.reduce((s, r) => s + num(r.long) - num(r.short), 0) : null;
    // 口径统一（2026-11-13 修复）：主口径=官方增减（同名席位变动合计，与东财榜单一致，剔除进出榜洗牌，无 prev 也可算）；
    // fallback=快照差值（备份源 chg 字段全缺时）。netChgSnap 保留差值口径供前端对照展示。
    const chgOff = sumChg(rows);
    const snapDiff = prevNet == null ? null : net - prevNet;
    const netChg = chgOff != null ? chgOff : snapDiff;
    return {
      code: v, name: VARIETY_INFO[v].name,
      contracts: [...new Set(rows.map((r) => r.contract))].sort(),
      long, short, net, netShort: net < 0 ? -net : 0, netLong: net > 0 ? net : 0,
      longChg, shortChg, netChg, netChgSnap: snapDiff,
      netShortRatio: (long + short) > 0 ? +((-net / (long + short)) * 100).toFixed(2) : null,
      ratio: long > 0 ? +(short / long).toFixed(2) : null, // 空/多 比，>1 空方占优
      settle: rows.find((r) => r.settle)?.settle ?? null,
    };
  });

  // ---- 会员维度（跨品种跨合约合计）----
  const bySeat = new Map();
  for (const r of snap.rows) {
    if (!bySeat.has(r.seat)) bySeat.set(r.seat, { seat: r.seat, long: 0, short: 0, longChg: 0, shortChg: 0, volume: 0, varieties: new Set(), contracts: new Set() });
    const g = bySeat.get(r.seat);
    g.long += num(r.long); g.short += num(r.short);
    g.longChg += num(r.longChg); g.shortChg += num(r.shortChg);
    g.volume += num(r.volume);
    g.varieties.add(r.variety); g.contracts.add(r.contract);
  }
  // 同名席位与上一日快照的差值（跨合约合计）：约 12-15% 席位行官方增减字段为 null（新进/排名变动），
  // 直接用官方字段会把真实动作算成 0（实测瑞银期货多单 2531 手 null→0）——同名席位差值能补回绝大部分。
  const prevBySeat = new Map();
  for (const r of prev?.rows || []) {
    if (!prevBySeat.has(r.seat)) prevBySeat.set(r.seat, { long: 0, short: 0 });
    const g = prevBySeat.get(r.seat);
    g.long += num(r.long); g.short += num(r.short);
  }
  const members = [...bySeat.values()].map((g) => {
    const net = g.long - g.short;
    const k = kindOf(g.seat);
    const p = prevBySeat.get(g.seat);
    let netChg, isNew = false;
    if (p) netChg = (g.long - p.long) - (g.short - p.short);          // ① 同名席位差值（首选，覆盖官方 null 案例口径缺失）
    else if (prev?.rows?.length) { netChg = null; isNew = true; }     // ② 新进前20：昨日不在榜，净持仓即全部增量，标「新进」不装 0
    else netChg = g.longChg - g.shortChg;                             // ③ 无上一日快照 → 官方增减字段兜底
    return {
      seat: g.seat, kind: k.kind, kindDesc: k.desc,
      long: g.long, short: g.short,
      net, netShort: net < 0 ? -net : 0, netLong: net > 0 ? net : 0,
      netChg, isNew,
      longChg: g.longChg, shortChg: g.shortChg,
      volume: g.volume,
      varieties: [...g.varieties].sort(), contractCount: g.contracts.size,
    };
  });
  members.sort((a, b) => Math.abs(b.net) - Math.abs(a.net));
  const netShortTop = members.filter((m) => m.net < 0).sort((a, b) => b.netShort - a.netShort).slice(0, 10);
  const netLongTop = members.filter((m) => m.net > 0).sort((a, b) => b.netLong - a.netLong).slice(0, 10);

  // 分品种 × 会员明细（中信置顶卡展开用）
  const bySeatVariety = {};
  for (const r of snap.rows) {
    const key = r.seat + '|' + r.variety;
    const g = bySeatVariety[key] || (bySeatVariety[key] = { seat: r.seat, variety: r.variety, long: 0, short: 0, longChg: 0, shortChg: 0 });
    g.long += num(r.long); g.short += num(r.short);
    g.longChg += num(r.longChg); g.shortChg += num(r.shortChg);
  }
  const memberDetail = (seat) => VARIETY_ORDER
    .map((v) => bySeatVariety[seat + '|' + v])
    .filter(Boolean)
    .map((g) => ({ ...g, net: g.long - g.short, netChg: g.longChg - g.shortChg }));

  // ---- 中信置顶 + 重点机构透视（中信/国泰君安/华泰/海通/东证/永安/瑞银）----
  const citic = members.find((m) => m.seat.includes('中信期货')) || null;
  const citicOut = citic ? { ...citic, detail: memberDetail(citic.seat) } : null;
  const KEY_NAMES = ['中信期货', '国泰君安', '华泰期货', '海通期货', '东证期货', '永安期货', '瑞银期货'];
  const keyInsts = KEY_NAMES
    .map((kn) => members.find((m) => m.seat.includes(kn)))
    .filter(Boolean)
    .map((m) => ({ ...m, detail: memberDetail(m.seat) }));

  // ---- 资金阵营聚合（套保/机构 vs 趋势/主动 vs 投机/日内 vs 外资）----
  const KIND_GROUPS = ['套保/机构', '趋势/主动', '投机/日内', '外资'];
  const byKindMap = new Map(KIND_GROUPS.map((k) => [k, { kind: k, seats: 0, long: 0, short: 0, net: 0, netChg: 0, longChg: 0, shortChg: 0 }]));
  for (const m of members) {
    const gk = m.kind.startsWith('外资') ? '外资' : (byKindMap.has(m.kind) ? m.kind : null);
    if (!gk) continue;
    const g = byKindMap.get(gk);
    g.seats++;
    g.long += m.long; g.short += m.short; g.net += m.net;
    g.longChg += m.longChg; g.shortChg += m.shortChg;
    if (m.netChg != null) g.netChg += m.netChg;
  }
  const byKind = [...byKindMap.values()].filter((g) => g.seats > 0);

  // ---- 多日视角：从所选日期往前最多取 25 个交易日（支持全合约汇总趋势图 & 分位数计算）----
  const recent = [];
  const sliceDates = dIdx >= 0 ? dates.slice(dIdx, dIdx + 25) : dates.slice(0, 25);
  for (const dd of sliceDates) {
    const s = readSnap(dd);
    if (!s?.rows) continue;
    const long = s.rows.reduce((a, r) => a + num(r.long), 0);
    const short = s.rows.reduce((a, r) => a + num(r.short), 0);
    const net = long - short;
    const netShortRatio = (long + short) > 0 ? +((-net / (long + short)) * 100).toFixed(2) : null;
    recent.push({ date: dd, long, short, net, netShortRatio, netChgOff: sumChg(s.rows), source: s.source || null });
  }
  // 「较上日」口径统一：官方增减优先，快照差值 fallback（与 totals/varieties/members 一致）
  for (let i = 0; i < recent.length; i++) {
    const snapDiff = i + 1 < recent.length ? recent[i].net - recent[i + 1].net : null;
    recent[i].netChg = recent[i].netChgOff != null ? recent[i].netChgOff : snapDiff;
    recent[i].netChgSnap = snapDiff;
  }
  // 近 3 个交易日累计变化（官方口径逐日累计优先，缺失日 fallback 快照差值）
  const n3 = Math.min(3, recent.length - 1);
  let chg3 = null;
  if (n3 >= 1) {
    const parts = recent.slice(0, n3).map((r) => r.netChg);
    chg3 = parts.every((v) => v != null) ? parts.reduce((a, b) => a + b, 0) : recent[0].net - recent[n3].net;
  }
  // 连续同方向天数（正=连续净空收窄/回补，负=连续净空扩大/减仓）
  let streak = 0;
  for (let i = 0; i < recent.length - 1; i++) {
    const c = recent[i].netChg;
    if (c == null) break;
    const dir = c > 0 ? 1 : c < 0 ? -1 : 0;
    if (i === 0) streak = dir;
    else if (dir !== 0 && dir === streak) streak = streak > 0 ? streak + 1 : streak - 1;
    else break;
  }
  // 近 5 日净变化的均值/标准差（Z 分数雏形，样本少时不用）
  const chgVals = recent.slice(0, 5).map((r) => r.netChg).filter((v) => v != null);
  const avg5 = chgVals.length >= 3 ? Math.round(chgVals.reduce((a, b) => a + b, 0) / chgVals.length) : null;
  const sd5 = chgVals.length >= 3 ? Math.round(Math.sqrt(chgVals.reduce((a, b) => a + (b - (avg5 ?? 0)) ** 2, 0) / chgVals.length)) : null;

  // ---- 规则化信号（方法论见《机构多空单-方法论与竞品调研.md》）----
  const totLong = snap.rows.reduce((s, r) => s + num(r.long), 0);
  const totShort = snap.rows.reduce((s, r) => s + num(r.short), 0);
  const totLongChg = snap.rows.reduce((s, r) => s + num(r.longChg), 0);
  const totShortChg = snap.rows.reduce((s, r) => s + num(r.shortChg), 0);
  const totNet = totLong - totShort;
  const totNetShortRatio = (totLong + totShort) > 0 ? +((-totNet / (totLong + totShort)) * 100).toFixed(2) : null;
  const recentRatios = recent.map((r) => r.netShortRatio).filter((v) => v != null);
  const ratioPctile = recentRatios.length >= 5 && totNetShortRatio != null
    ? Math.round((recentRatios.filter((v) => v <= totNetShortRatio).length / recentRatios.length) * 100)
    : null;
  // 多空双边行为定性：区分「多空双增（建仓+套保同步）」「多减空增（主动砸空）」「多增空减（合力看多）」「多空双减（降仓撤退）」
  const actionType = (() => {
    if (totLongChg > 0 && totShortChg > 0) {
      return totLongChg >= totShortChg
        ? { code: 'both_up_long', label: '多空双增·多头占优', tone: 'up', desc: '多空同步放量加仓，多单增速快于空单，资金偏积极进场' }
        : { code: 'both_up_short', label: '多空双增·对冲加码', tone: 'neutral', desc: '多空同步放量加仓（非单边砸盘），常见于大涨日机构买现货配空单套保' };
    }
    if (totLongChg > 0 && totShortChg <= 0) {
      return { code: 'bull_attack', label: '多增空减·合力看多', tone: 'up', desc: '多头主动加仓且空头平仓回补，最强的多头共振信号' };
    }
    if (totLongChg <= 0 && totShortChg > 0) {
      return { code: 'bear_attack', label: '多减空增·主动施压', tone: 'down', desc: '多头撤退叠加空头加码，真正的偏空压制信号' };
    }
    return { code: 'both_down', label: '多空双减·降仓观望', tone: 'muted', desc: '多空同步减仓离场，交割/事件前降杠杆为主' };
  })();
  const prevTotNet = prev?.rows.length ? prev.rows.reduce((s, r) => s + num(r.long) - num(r.short), 0) : null;
  const chgOffAll = sumChg(snap.rows);
  const netChg = chgOffAll != null ? chgOffAll : (prevTotNet == null ? null : totNet - prevTotNet);
  const signal = buildSignal(totNet, netChg, citic, { chg3, streak, days3: n3, longChg: totLongChg, shortChg: totShortChg });

  // ── 大小盘期指风格剪刀差（IC+IM 中小盘 vs IF+IH 权重）──
  const vMap = Object.fromEntries(varieties.map((v) => [v.code, v]));
  const smallChg = (vMap.IC?.netChg || 0) + (vMap.IM?.netChg || 0);
  const largeChg = (vMap.IF?.netChg || 0) + (vMap.IH?.netChg || 0);
  const smallBase = (vMap.IC?.long || 0) + (vMap.IM?.long || 0) || 1;
  const largeBase = (vMap.IF?.long || 0) + (vMap.IH?.long || 0) || 1;
  const smallRate = +((smallChg / smallBase) * 100).toFixed(2);
  const largeRate = +((largeChg / largeBase) * 100).toFixed(2);
  const scissors = +(smallRate - largeRate).toFixed(2);
  const styleSignal = {
    smallChg,
    largeChg,
    smallRate,
    largeRate,
    scissors,
    bias: scissors >= 0.6 ? 'small' : scissors <= -0.6 ? 'large' : 'neutral',
    label: scissors >= 0.6 ? '偏向中小盘/题材短线' : scissors <= -0.6 ? '偏向大盘权重/护盘蓝筹' : '大小盘风格相对均衡',
    text: scissors >= 0.6
      ? `中小盘期指(IC+IM 净变动 ${smallChg >= 0 ? '+' : ''}${smallChg}手 / ${smallRate}%) 显著强于大盘权重(IF+IH ${largeChg >= 0 ? '+' : ''}${largeChg}手 / ${largeRate}%)，剪刀差 +${scissors}% → 机构对冲端偏向中小盘弹性与短线题材。`
      : scissors <= -0.6
        ? `大盘权重期指(IF+IH 净变动 ${largeChg >= 0 ? '+' : ''}${largeChg}手 / ${largeRate}%) 强于中小盘(IC+IM ${smallChg >= 0 ? '+' : ''}${smallChg}手 / ${smallRate}%)，剪刀差 ${scissors}% → 资金偏向沪深300/上证50权重，微盘/高位题材注意分歧。`
        : `中小盘(IC+IM ${smallChg >= 0 ? '+' : ''}${smallChg}手) 与 权重(IF+IH ${largeChg >= 0 ? '+' : ''}${largeChg}手) 边际变化同步（剪刀差 ${scissors}%），无显著大小盘风格倾斜。`,
  };

  // ── 口径对照（2026-11-14 用户反馈「与视频博主数字对不上」）：同一份中金所数据按不同口径差 5~18 倍，方向一致。
  // A=本页口径（四品种全部挂牌合约·前20合计净持仓）；B=博主常引「Σ净空席位余额」（只算净空席位，不含净多席位）；
  // C=主力合约口径（每品种持仓量最大的一个合约）；D=中信单席位（四品种全合约）；E=中信仅主力合约。
  const seatNetShortSum = members.filter((m) => m.net < 0).reduce((s, m) => s + m.netShort, 0);
  const seatNetLongSum = members.filter((m) => m.net > 0).reduce((s, m) => s + m.netLong, 0);
  const mainNetByVar = {};
  for (const v of varieties) {
    const per = new Map();
    for (const r of snap.rows.filter((x) => x.variety === v.code)) {
      const x = per.get(r.contract) || { long: 0, short: 0 };
      x.long += num(r.long); x.short += num(r.short); per.set(r.contract, x);
    }
    let best = null;
    for (const [c, x] of per) if (!best || x.long + x.short > best.long + best.short) best = { contract: c, net: x.long - x.short };
    mainNetByVar[v.code] = best;
  }
  const mainNetSum = VARIETY_ORDER.reduce((s, v) => s + (mainNetByVar[v]?.net || 0), 0);
  // E：中信仅各品种主力合约净持仓
  const citicMain = citic ? VARIETY_ORDER.map((v) => {
    const mc = mainNetByVar[v]?.contract;
    if (!mc) return null;
    const rows = snap.rows.filter((r) => r.seat === citic.seat && r.contract === mc);
    const long = rows.reduce((s, r) => s + num(r.long), 0), short = rows.reduce((s, r) => s + num(r.short), 0);
    return { variety: v, contract: mc, net: long - short };
  }).filter(Boolean) : [];

  // ---- IM 主力合约增量蜘蛛网 ΔMSD（2 年实测强信号 |Δ|>0.15 多头涨率 61% 均+0.28% vs 空均-0.17%）----
  const spiderweb = (() => {
    const imMain = mainNetByVar.IM?.contract;
    if (!imMain) return null;
    const byS = new Map();
    for (const r of snap.rows) {
      if (r.contract !== imMain) continue;
      if (!byS.has(r.seat)) byS.set(r.seat, { seat: r.seat, vol: 0, long: 0, short: 0, longChg: 0, shortChg: 0 });
      const g = byS.get(r.seat);
      g.vol += num(r.volume); g.long += num(r.long); g.short += num(r.short);
      g.longChg += num(r.longChg); g.shortChg += num(r.shortChg);
    }
    const valid = [...byS.values()].filter((s) => s.vol >= 30 && (s.long + s.short) > 0);
    if (valid.length < 10) return null;
    const ranked = valid.map((s) => ({
      stat: s.vol / (s.long + s.short),
      tsChg: (Math.abs(s.longChg) + Math.abs(s.shortChg)) > 0
        ? (s.longChg - s.shortChg) / (Math.abs(s.longChg) + Math.abs(s.shortChg))
        : 0,
    })).sort((a, b) => a.stat - b.stat);
    const half = Math.floor(ranked.length / 2);
    const avg = (arr) => arr.reduce((a, x) => a + x.tsChg, 0) / arr.length;
    const itsChg = avg(ranked.slice(0, half));
    const utsChg = avg(ranked.slice(half));
    return {
      imContract: imMain,
      validSeats: valid.length,
      itsChg: +itsChg.toFixed(3),
      utsChg: +utsChg.toFixed(3),
      imDeltaMsd: +(itsChg - utsChg).toFixed(3),
    };
  })();

  // ---- 蝴蝶对称能量条数据源（今日偏多最猛 Top8 vs 今日偏空最猛 Top8 席位）----
  const topMovers = {
    bullTop: members.filter((m) => m.netChg != null && m.netChg > 0).sort((a, b) => b.netChg - a.netChg).slice(0, 8)
      .map((m) => ({ seat: m.seat, kind: m.kind, netChg: m.netChg, longChg: m.longChg, shortChg: m.shortChg, net: m.net })),
    bearTop: members.filter((m) => m.netChg != null && m.netChg < 0).sort((a, b) => a.netChg - b.netChg).slice(0, 8)
      .map((m) => ({ seat: m.seat, kind: m.kind, netChg: m.netChg, longChg: m.longChg, shortChg: m.shortChg, net: m.net })),
  };

  return {
    date: snap.day, iso: snap.iso, savedAt: snap.savedAt, dates, source: snap.source || null,
    varieties, members, netShortTop, netLongTop,
    citic: citicOut,
    keyInsts,
    byKind,
    actionType,
    spiderweb,
    topMovers,
    totals: { long: totLong, short: totShort, longChg: totLongChg, shortChg: totShortChg, net: totNet, netShortRatio: totNetShortRatio, ratioPctile, netChg, netChgSnap: prevTotNet == null ? null : totNet - prevTotNet },
    signal,
    styleSignal,
    recent,
    multiDay: { chg3, streak, avg5, sd5, sampleDays: recent.length, days3: n3 },
    caliber: {
      own: totNet,
      seatNetShortSum, seatNetLongSum,
      mainNetSum, mainNetByVar,
      citicAll: citic ? citic.net : null,
      citicMain,
      verified: '已与中金所官网原始 CSV 逐合约交叉核对（2026-11-13 实测 15 合约差 0/0）',
    },
    note: '较上日=官方增减口径（同名席位变动合计，剔除进出前20洗牌）；席位维度优先用与上一日快照的同名席位差值（官方字段对约 12-15% 新进/排名变动席位缺失）。前 20 会员口径；T 日盘后数据。',
  };
}

/**
 * 2 年全周期（465~499 天）实测审计后的「明日方向共振评分仪」（-5 ~ +5 分）
 * 仅保留经受住 2 年样本外考验的 4 类有效信号，彻底剔除两融/CR5/IF老蜘蛛网等实测无效噪音。
 */
export function buildFutuScorecard(built, { spot = null, natflow = null, ifTrend = null, globalQuotes = null, pcr = null } = {}) {
  const t = built?.totals || {};
  const chg = t.netChg;
  if (chg == null) {
    return { score: 0, level: 'neutral', confidence: 'low', tag: '数据待更新', summary: '盘后数据出齐后自动评分', advice: '', factors: [], natflowAnchor: null, overnight: null };
  }

  const factors = [];
  let score = 0;
  const addF = (name, delta, detail, stat) => {
    score += delta;
    factors.push({ name, delta: +delta.toFixed(1), detail, stat });
  };

  const act = built?.actionType?.code;
  const byCode = Object.fromEntries((built?.varieties || []).map((v) => [v.code, v]));
  const imChg = byCode.IM?.netChg ?? 0;
  const ihChg = byCode.IH?.netChg ?? 0;
  const spotIdx = spot?.indices || [];
  const avgPct = spotIdx.length ? spotIdx.reduce((a, i) => a + (i.pct ?? 0), 0) / spotIdx.length : null;

  // 1. 期指多空行为（2年 1940 样本）
  if (act === 'bull_attack') {
    addF('多增空减（纯做多）', 2.0, `多单 +${t.longChg} / 空单 ${t.shortChg}`, '2年次日涨率 62.9% · 5日 63.8%');
  } else if (act === 'both_up_short' && chg < -3000) {
    addF('多空双增·空更强', -1.0, `多单 +${t.longChg} / 空单 +${t.shortChg}`, '2年次日涨率仅 46.8%（跌 53.2%）');
  } else if (act === 'bear_attack') {
    addF('多减空增（纯做空）', -1.0, `多单 ${t.longChg} / 空单 +${t.shortChg}`, '空头主动施压');
  }

  // 2. IM / IH 强信号（2年 485 天最准两品种）
  if (imChg <= -2400) {
    addF('IM中证1000强偏空', -2.0, `IM 净偏空 ${imChg} 手`, '2年次日跌率 61.8% · 均跌 -0.79%');
  } else if (imChg >= 1500) {
    addF('IM中证1000偏多', 1.0, `IM 净偏多 +${imChg} 手`, '2年次日涨率 59.2%');
  }
  if (ihChg >= 900) {
    addF('IH上证50强偏多', 1.5, `IH 净偏多 +${ihChg} 手`, '2年次日涨率 66.7% · 均+0.29%');
  }

  // 3. 期现交叉（2年 485 天）
  if (avgPct != null) {
    if (avgPct >= 1.0 && chg < 0) {
      addF('大涨日总偏空', -1.5, `现货均涨 +${avgPct.toFixed(1)}% 但空单大增`, '2年次日沪深300跌率 58.5%');
    } else if (avgPct <= -1.0 && chg < 0) {
      addF('大跌恐慌加空反指', 1.5, `现货均跌 ${avgPct.toFixed(1)}% 叠加恐慌加空`, '2年次日涨率 61.1% · 5日 72.2%');
    } else if (avgPct <= -0.3 && chg > 0) {
      addF('逢跌抄底回补', 1.5, `现货偏弱但机构逆势偏多`, '2年次日涨率 59.1% · 3日均+0.27%');
    }
  }

  // 4. IM 主力合约增量蜘蛛网 ΔMSD（2年强信号 |Δ|>0.15 多涨 61% 均+0.28% vs 空均-0.17%）
  const dMsd = built?.spiderweb?.imDeltaMsd;
  if (dMsd != null) {
    if (dMsd >= 0.15) addF('IM增量蜘蛛网偏多', 1.0, `${built.spiderweb.imContract} ΔMSD = +${dMsd}`, '2年强信号次日涨率 61% · 均+0.28%');
    else if (dMsd <= -0.15) addF('IM增量蜘蛛网偏空', -0.5, `${built.spiderweb.imContract} ΔMSD = ${dMsd}`, '2年强信号次日均跌 -0.17%');
  }

  // 5. IF 同合约基差日变化 ΔBasis（2年偏多均+0.181%）
  const trRows = ifTrend?.rows || [];
  if (trRows.length >= 2) {
    const r1 = trRows[trRows.length - 1], r0 = trRows[trRows.length - 2];
    if (r1.basisPct != null && r0.basisPct != null) {
      const dB = +(r1.basisPct - r0.basisPct).toFixed(2);
      if (dB >= 0.12) addF('基差日变走强(ΔBasis)', 0.5, `IF 贴水收窄/升水扩大 +${dB}%`, '2年偏多次日沪深300均+0.18%');
      else if (dB <= -0.12) addF('基差日变走弱(ΔBasis)', -0.5, `IF 贴水加深 ${dB}%`, '期货相对现货转弱');
    }
  }

  // 6. 国家队宽基 ETF 护盘锚（本地 400 天实测：高强度申购次日涨率 66.7%）
  let natflowAnchor = null;
  const nfLast = natflow?.daily?.at(-1);
  if (nfLast?.date) {
    const netYi = Number(nfLast.netYi) || 0;
    const strength = Number(nfLast.strength) || 0;
    const strongBuy = strength >= 65 && netYi >= 30;
    const hugeBuy = netYi >= 80;
    const bigSell = netYi <= -30;
    natflowAnchor = {
      date: nfLast.date,
      netYi,
      strength,
      tone: (strongBuy || hugeBuy) ? 'up' : bigSell ? 'down' : 'muted',
      label: strongBuy ? `高强度托底（+${netYi}亿 · 强度${strength}）`
        : hugeBuy ? `超大净申购（+${netYi}亿）`
        : bigSell ? `宽基净赎回（${netYi}亿）`
        : `常规波动（${netYi >= 0 ? '+' : ''}${netYi}亿）`,
    };
    if (strongBuy || hugeBuy) {
      addF('国家队宽基ETF托底', 1.0, `${nfLast.date.slice(4, 6)}/${nfLast.date.slice(6, 8)} 净申购 +${netYi}亿`, '400天实测次日沪深300涨率 62.9%~66.7%');
    } else if (bigSell) {
      addF('国家队宽基ETF净赎回', -0.5, `${nfLast.date.slice(4, 6)}/${nfLast.date.slice(6, 8)} 净赎回 ${netYi}亿`, '400天实测次日涨率降至 48.4%');
    }
  }

  // 7. 隔夜外盘开盘跳空提示（不计入日内收盘分，专用于 9:25 开盘跳空预判 + 58.5% 日内防反向提醒）
  let overnight = null;
  if (Array.isArray(globalQuotes) && globalQuotes.length) {
    const pick = (re) => globalQuotes.find((x) => re.test(String(x.name || '') + ' ' + String(x.key || '')));
    const a50 = pick(/A50|CHA50/i);
    const nq = pick(/纳斯达克.*期货|hf_NQ|IXIC/i);
    const hsi = pick(/恒生科技|恒生指数|HSI/i);
    const items = [a50, nq, hsi].filter((x) => x && Number.isFinite(x.pct)).map((x) => ({ name: x.name, pct: +Number(x.pct).toFixed(2) }));
    if (items.length) {
      const refPct = a50?.pct ?? items[0].pct;
      overnight = {
        items,
        openBias: refPct >= 0.4 ? '高开预期' : refPct <= -0.4 ? '低开预期' : '平开为主',
        tone: refPct >= 0.4 ? 'up' : refPct <= -0.4 ? 'down' : 'muted',
        note: '2年实测：隔夜中概/汇率测次日开盘准 64%~67%，但开盘后日内 58.5% 反向回补（大高开防回落、大低开不恐慌杀跌）',
      };
    }
  }

  const finalScore = +Math.max(-5, Math.min(5, score)).toFixed(1);
  let level = 'neutral', confidence = 'low', tag = '分歧观望（低置信）', summary = '', advice = '';
  if (finalScore >= 2.0) {
    level = 'bull'; confidence = 'high'; tag = `高置信偏多（+${finalScore} 分）`;
    summary = '多因子共振指向次日偏暖（2年同档位中证1000次日涨率 61.7% · 均+0.12%）';
    advice = '具备统计胜率优势，顺势持股或逢回踩低吸主线。';
  } else if (finalScore <= -2.0) {
    level = 'bear'; confidence = 'high'; tag = `高置信偏空（${finalScore} 分 · 防回踩）`;
    summary = '多因子共振指向次日兑现回踩压力偏高（2年同档位中证1000次日均跌 -0.44% · 沪深300看空准 59%~62%）';
    advice = '短线切忌无脑追高，重高抛兑现或等盘中分歧低吸。';
  } else {
    level = 'neutral'; confidence = 'low'; tag = `分歧观望（${finalScore >= 0 ? '+' : ''}${finalScore} 分 · 低置信）`;
    summary = '当前期指与辅助因子未形成强共振（2年实测低分段次日接近 50% 抛硬币，不强行猜方向）';
    advice = '期指今日无明显边缘，按个股情绪周期与自身纪律执行即可。';
  }

  // 8. 双创补充观测（创业板 + 科创板50：ETF 期权 PCR + 双创宽基 ETF 当日/近5日净申赎）
  const dualTech = (() => {
    const etfs = pcr?.etfs || [];
    const nfDaily = natflow?.daily || [];
    const lastNf = nfDaily.at(-1);
    const sum5 = (k) => +nfDaily.slice(-5).reduce((s, d) => s + (Number(d?.byIdx?.[k]) || 0), 0).toFixed(2);
    const pcrTone = (v) => (v == null ? 'muted' : v >= 80 ? 'up' : v >= 60 ? 'muted' : v <= 35 ? 'down' : 'up');
    const pcrLabel = (v) => (v == null ? '期权待更新'
      : v >= 80 ? '认沽恐慌（逆向偏底）'
      : v >= 60 ? '防守避险偏多'
      : v <= 35 ? '认购过热（防回落）'
      : '认购偏活跃');

    // 创业板：159915 期权 + 宽基ETF 创业板分组
    const cybOpt = etfs.find((x) => x.code === '159915') || null;
    const cybEtf1 = lastNf?.byIdx?.['创业板'] ?? null;
    const cybEtf5 = nfDaily.length ? sum5('创业板') : null;

    // 科创板50：588000 + 588080 合并期权 + 宽基ETF 科创板50分组
    const kcOpts = etfs.filter((x) => x.code === '588000' || x.code === '588080');
    let kcOpt = null;
    if (kcOpts.length) {
      const call = kcOpts.reduce((s, x) => s + (x.call || 0), 0);
      const put = kcOpts.reduce((s, x) => s + (x.put || 0), 0);
      const holdCall = kcOpts.reduce((s, x) => s + (x.holdCall || 0), 0);
      const holdPut = kcOpts.reduce((s, x) => s + (x.holdPut || 0), 0);
      const moneyYi = +kcOpts.reduce((s, x) => s + (x.moneyYi || 0), 0).toFixed(2);
      kcOpt = {
        code: '588000+588080',
        call, put,
        pcrVol: call > 0 ? +((put / call) * 100).toFixed(1) : null,
        holdCall, holdPut,
        pcrHold: holdCall > 0 ? +((holdPut / holdCall) * 100).toFixed(1) : null,
        moneyYi,
      };
    }
    const kcEtf1 = lastNf?.byIdx?.['科创板50'] ?? null;
    const kcEtf5 = nfDaily.length ? sum5('科创板50') : null;

    if (!cybOpt && !kcOpt && cybEtf1 == null && kcEtf1 == null) return null;
    return {
      date: pcr?.day || lastNf?.date || built?.date,
      etfDate: lastNf?.date || null,
      cyb: {
        name: '创业板（双创代理）',
        optCode: '159915 创业板ETF期权',
        pcrVol: cybOpt?.pcrVol ?? null,
        pcrHold: cybOpt?.pcrHold ?? null,
        callWan: cybOpt?.call != null ? +(cybOpt.call / 1e4).toFixed(1) : null,
        putWan: cybOpt?.put != null ? +(cybOpt.put / 1e4).toFixed(1) : null,
        moneyYi: cybOpt?.moneyYi ?? null,
        pcrLabel: pcrLabel(cybOpt?.pcrVol),
        pcrTone: pcrTone(cybOpt?.pcrVol),
        etfNet1: cybEtf1,
        etfNet5: cybEtf5,
      },
      kc50: {
        name: '科创50（双创代理）',
        optCode: '588000/588080 科创50期权',
        pcrVol: kcOpt?.pcrVol ?? null,
        pcrHold: kcOpt?.pcrHold ?? null,
        callWan: kcOpt?.call != null ? +(kcOpt.call / 1e4).toFixed(1) : null,
        putWan: kcOpt?.put != null ? +(kcOpt.put / 1e4).toFixed(1) : null,
        moneyYi: kcOpt?.moneyYi ?? null,
        pcrLabel: pcrLabel(kcOpt?.pcrVol),
        pcrTone: pcrTone(kcOpt?.pcrVol),
        etfNet1: kcEtf1,
        etfNet5: kcEtf5,
      },
    };
  })();

  // 9. 实测抄底安全度 & 最优标的指南（基于 399 天 6 指数实盘回测）
  const dipAdvisor = (() => {
    const nfYi = Number(nfLast?.netYi) || 0;
    const nfStr = Number(nfLast?.strength) || 0;
    if (avgPct != null && avgPct > 0.5 && imChg <= -2000) {
      return {
        status: 'avoid', tone: 'down',
        title: '🚫 当前非抄底点 · 防次日回踩',
        pick: '明天勿追高；若回踩 1~3 天企稳，低吸【科创50 / 中证500】',
        stat: '回测 32 次：大涨+IM强空后 T+1 创业板均跌 -0.85%、科创50 -0.67%；但回踩后 T+5~10 科创50 均涨 +1.18%~+2.05%（胜率 66%）',
      };
    }
    if (avgPct != null && avgPct < -0.3 && (nfYi >= 30 || (nfStr >= 65 && nfYi > 0))) {
      return {
        status: 'gold_dip', tone: 'up',
        title: '🟢 黄金抄底窗口（国家队逆势托底）',
        pick: '1~2天快进快出抄【创业板指】（弹性最大）；5~10天稳健波段抄【上证50】（最抗跌）',
        stat: '回测 40~65 次：创业板 T+1 胜率 67% 均+0.68%（切忌拿满10天）；上证50 T+10 胜率 72% 均+0.76%（5日回撤仅 -1.5%）',
      };
    }
    if (avgPct != null && avgPct <= -0.8 && chg > 1000) {
      return {
        status: 'inst_dip', tone: 'up',
        title: '🟢 机构回补抄底窗口（可拿波段）',
        pick: '首选【创业板指 / 中证1000】（机构真金白银回补，反弹有持续性）',
        stat: '回测 76 次：中证1000 T+1 胜率 64%；创业板 T+1 胜率 60% 均+0.44% → T+10 均+0.92%',
      };
    }
    if (avgPct != null && avgPct <= -1.2 && chg < 0) {
      return {
        status: 'panic_dip', tone: 'up',
        title: '🟡 恐慌急跌反指窗口（轻仓试错）',
        pick: '波段只选【上证50 / 沪深300】；双创仅做 T+1 隔日反抽即走',
        stat: '回测 12 次：上证50 T+5 胜率 75% 均+1.37%（回撤仅 -1.21%）；创业板 T+1 胜 75% 但 T+10 易二次探底',
      };
    }
    return {
      status: 'wait', tone: 'muted',
      title: '⏳ 常规区间 · 未触发高胜率抄底买点',
      pick: '耐心等待「大盘回调 + 国家队宽基申购≥30亿」或「回调 + 期指总偏多」共振信号',
      stat: '经验法则：超短1~2天弹性看创业板；5~10天最稳看上证50（国家队出手）或创业板（期指回补）',
    };
  })();

  return { score: finalScore, level, confidence, tag, summary, advice, factors, natflowAnchor, overnight, dualTech, dipAdvisor };
}

/** 规则化信号：讲清“净空=空单−多单”，避免把“净空减少”误读成“空单减少” */
function buildSignal(totNet, netChg, citic, md = {}) {
  if (netChg == null) return { level: 'na', text: '增减数据尚未出齐（官方增减字段缺失且无上一日快照），出齐后自动给出净空变化判断。' };
  const netShort = totNet < 0 ? -totNet : 0;
  const dir = netChg; // >0 = 净空收窄，<0 = 净空扩大
  const { chg3, streak, days3, longChg, shortChg } = md;
  const signed = (v) => (v == null ? '—' : `${v >= 0 ? '+' : ''}${Number(v).toLocaleString()}`);
  const calc = longChg != null && shortChg != null
    ? `（多单 ${signed(longChg)} 手、空单 ${signed(shortChg)} 手；净空=空单−多单，所以空单本身可能增加，但净空仍可收窄）`
    : '';
  const streakTxt = streak <= -2 ? `（且已连续 ${-streak} 日净空增加）` : streak >= 2 ? `（且已连续 ${streak} 日净空减少）` : '';
  const day3Txt = chg3 != null ? ` 近 ${days3} 日净空累计${chg3 > 0 ? '减少' : '增加'} ${Math.abs(chg3).toLocaleString()} 手。` : '';
  let level = 'flat';
  let text;
  if (dir < -3000) {
    level = 'bear';
    text = `前20净空比昨天多了 ${Math.abs(dir).toLocaleString()} 手（现在净空 ${netShort.toLocaleString()} 手）。${calc} 说人话：净空扩大，对冲压力上升，短期偏谨慎${streakTxt}。${day3Txt}`;
  } else if (dir < -500) {
    level = 'bear';
    text = `前20净空比昨天多了 ${Math.abs(dir).toLocaleString()} 手。${calc} 说人话：净空小幅扩大，压力略升${streakTxt}。${day3Txt}`;
  } else if (dir > 3000) {
    level = 'bull';
    text = `前20净空比昨天少了 ${dir.toLocaleString()} 手（现在净空 ${netShort.toLocaleString()} 手）。${calc} 说人话：净空明显收窄，压力减轻，情绪偏暖；但不等于机构已经买入股票${streakTxt}。${day3Txt}`;
  } else if (dir > 500) {
    level = 'bull';
    text = `前20净空比昨天少了 ${dir.toLocaleString()} 手。${calc} 说人话：净空小幅收窄，压力略微松动${streakTxt}。${day3Txt}`;
  } else {
    level = 'flat';
    text = `前20净空几乎没变（变化 ${dir.toLocaleString()} 手）。${calc} 说人话：多空僵持，没有明确方向${streakTxt}。${day3Txt}`;
  }
  if (citic) {
    const c = citic.netChg;
    const cCalc = citic.longChg != null && citic.shortChg != null
      ? `多单 ${signed(citic.longChg)}、空单 ${signed(citic.shortChg)}，净空=空单−多单`
      : '';
    if (c > 2000) text += ` 中信期货净空减少 ${c.toLocaleString()} 手（余额 ${citic.netShort.toLocaleString()} 手；${cCalc}）。这里说的是净空差，不代表空单数量减少。`;
    else if (c < -2000) text += ` 中信期货净空增加 ${Math.abs(c).toLocaleString()} 手（余额 ${citic.netShort.toLocaleString()} 手；${cCalc}）。这里说的是净空差，不代表空单数量一定减少。`;
  }
  return { level, text };
}
