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
  IF: { name: '沪深300', short: 'IF', secid: '1.000300' },
  IH: { name: '上证50', short: 'IH', secid: '1.000016' },
  IC: { name: '中证500', short: 'IC', secid: '1.000905' },
  IM: { name: '中证1000', short: 'IM', secid: '1.000852' },
};
const VARIETY_ORDER = ['IF', 'IH', 'IC', 'IM'];
const CFFEX_MARKET = '069001009';
// 现货指数日线缓存（东财 NET_POSITION 自带的 CLOSE_PRICE/BASIS 只有 IF 正确，其余品种错填沪深300 收盘价，
// 故基差与指数收盘一律用东财指数日 K 自算；go-stock 直接用该字段，IC/IM/IH 的基差是错的）
const indexDailyCache = new Map(); // variety → { at, map: Map<yyyymmdd, close> }
async function fetchIndexDaily(variety, days = 300) {
  const meta = VARIETY_INFO[variety];
  if (!meta) return new Map();
  const hit = indexDailyCache.get(variety);
  if (hit && Date.now() - hit.at < 3600_000) return hit.map;
  const url = 'https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=' + meta.secid
    + '&fields1=f1,f2,f3&fields2=f51,f52,f53&klt=101&fqt=0&end=20500101&lmt=' + Math.min(days, 400);
  try {
    const r = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(15000) });
    const j = await r.json();
    const map = new Map();
    for (const line of j?.data?.klines || []) {
      const f = String(line).split(',');
      if (f.length >= 3) map.set(f[0].replace(/-/g, ''), +f[2]); // date, open, close
    }
    indexDailyCache.set(variety, { at: Date.now(), map });
    return map;
  } catch { return hit?.map || new Map(); }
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
      return {
        date, settle,
        long: nz(x.TOTAL_LONG_POSITION), short: nz(x.TOTAL_SHORT_POSITION),
        net: nz(x.NET_POSITION), longChg: nz(x.LP_CHANGE_TOTAL), shortChg: nz(x.SP_CHANGE_TOTAL),
        indexClose,
        indexChg: null,
        basis: indexClose != null && settle != null ? +(indexClose - settle).toFixed(2) : null,
      };
    }).reverse(); // 接口降序 → 升序
    if (!rows.length) return { variety: v, contract, rows: [], note: '该合约无趋势数据' };
    // 派生：连续加空/减空天数（净持仓 = 多-空；净持仓下降 = 净空扩大 = 加空倾向）
    let streak = 0;
    for (let i = rows.length - 1; i > 0; i--) {
      const d = (rows[i].net ?? 0) - (rows[i - 1].net ?? 0);
      if (i === rows.length - 1) streak = d < 0 ? -1 : d > 0 ? 1 : 0;
      else if ((d < 0 ? -1 : d > 0 ? 1 : 0) === streak) streak = streak < 0 ? streak - 1 : streak + 1;
      else break;
    }
    const last = rows[rows.length - 1];
    return {
      variety: v, name: VARIETY_INFO[v].name, contract, contracts, days: rows.length,
      rows,
      latest: last,
      streak, // 正=连续净空收窄（减空）天数，负=连续净空扩大（加空）天数
      streakText: streak <= -2 ? `连续 ${-streak} 日净空扩大（加空倾向）` : streak >= 2 ? `连续 ${streak} 日净空收窄（减空倾向）` : '无明显连续方向',
      note: '前 20 会员口径（单合约）；现货指数收盘与基差由东财指数日 K 自算（基差=指数收盘−期货结算价，升水为正）；T 日盘后更新。',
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
      for (const line of lines.slice(2)) { // 前两行表头
        const f = line.split(',');
        if (f.length < 12) continue;
        const contract = f[1].trim();
        const buySeat = f[6].trim(), buyAmt = +f[7], buyChg = +f[8];
        const sellSeat = f[9].trim(), sellAmt = +f[10], sellChg = +f[11];
        const variety = v;
        if (buySeat && Number.isFinite(buyAmt)) rows.push({ contract, variety, seat: buySeat.replace(/\(代客\)/g, ''), side: 'buy', long: buyAmt, longChg: Number.isFinite(buyChg) ? buyChg : null, short: null, shortChg: null, volume: null, volumeChg: null, source: 'cffex' });
        if (sellSeat && Number.isFinite(sellAmt)) rows.push({ contract, variety, seat: sellSeat.replace(/\(代客\)/g, ''), side: 'sell', long: null, longChg: null, short: sellAmt, shortChg: Number.isFinite(sellChg) ? sellChg : null, volume: null, volumeChg: null, source: 'cffex' });
      }
    } catch { /* 该品种当日无 CSV */ }
  }
  return { rows };
}

/** 存档当日快照（每日一次，不覆盖） */
let lastTryAt = 0;
export async function ensureFutuPosSnapshot(day, force = false) {
  if (!day || !/^\d{8}$/.test(day)) return null;
  const f = path.join(DIR, day + '.json');
  if (fs.existsSync(f)) return null;
  // 盘前/盘中数据未出，节流重试（每 10 分钟最多拉一次），避免无谓打东财；force=回溯时跳过节流
  if (!force && Date.now() - lastTryAt < 10 * 60_000) return null;
  lastTryAt = Date.now();
  const iso = ymd(day);
  const contracts = await fetchCffexContracts();
  const { rows, totals, source } = await fetchDayPositions(iso, contracts);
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
  // 上一交易日快照（算「较上日」）
  const prev = dates.length > 1 && dates[0] === d ? readSnap(dates[1]) : null;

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
    return {
      code: v, name: VARIETY_INFO[v].name,
      contracts: [...new Set(rows.map((r) => r.contract))].sort(),
      long, short, net, netShort: net < 0 ? -net : 0, netLong: net > 0 ? net : 0,
      longChg, shortChg, netChg: prevNet == null ? null : net - prevNet,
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
  const members = [...bySeat.values()].map((g) => {
    const net = g.long - g.short;
    const k = kindOf(g.seat);
    return {
      seat: g.seat, kind: k.kind, kindDesc: k.desc,
      long: g.long, short: g.short,
      net, netShort: net < 0 ? -net : 0, netLong: net > 0 ? net : 0,
      netChg: (g.longChg - g.shortChg),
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

  // ---- 中信置顶 ----
  const citic = members.find((m) => m.seat.includes('中信期货')) || null;
  const citicOut = citic ? { ...citic, detail: memberDetail(citic.seat) } : null;

  // ---- 多日视角：根据前几天数据判断主力动作（回溯填充后立即可用）----
  const recent = [];
  for (const dd of dates.slice(0, 8)) {
    const s = readSnap(dd);
    if (!s?.rows) continue;
    const long = s.rows.reduce((a, r) => a + num(r.long), 0);
    const short = s.rows.reduce((a, r) => a + num(r.short), 0);
    recent.push({ date: dd, long, short, net: long - short, source: s.source || null });
  }
  for (let i = 0; i < recent.length; i++) {
    recent[i].netChg = i + 1 < recent.length ? recent[i].net - recent[i + 1].net : null;
  }
  // 近 3 个交易日累计变化（今天 vs 3 个存档前）
  const n3 = Math.min(3, recent.length - 1);
  const chg3 = n3 >= 1 ? recent[0].net - recent[n3].net : null;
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
  const totNet = totLong - totShort;
  const prevTotNet = prev?.rows.length ? prev.rows.reduce((s, r) => s + num(r.long) - num(r.short), 0) : null;
  const netChg = prevTotNet == null ? null : totNet - prevTotNet;
  const signal = buildSignal(totNet, netChg, citic, prevTotNet != null, { chg3, streak });

  return {
    date: snap.day, iso: snap.iso, savedAt: snap.savedAt, dates, source: snap.source || null,
    varieties, members, netShortTop, netLongTop,
    citic: citicOut,
    totals: { long: totLong, short: totShort, net: totNet, netChg },
    signal,
    recent,
    multiDay: { chg3, streak, avg5, sd5, sampleDays: recent.length },
    note: '前 20 会员口径（交易所只公布前 20）；席位为客户混合持仓（对冲+投机），属性分类人工整理仅供参考；T 日盘后数据。',
  };
}

/** 规则化信号：净空单的边际变化 > 绝对值；结合中信席位异动 + 多日连续性 */
function buildSignal(totNet, netChg, citic, hasPrev, md = {}) {
  if (!hasPrev) return { level: 'na', text: '仅一日快照，无法判断边际变化；积累第二个交易日后自动给出加仓/减仓信号。' };
  const netShort = totNet < 0 ? -totNet : 0;
  const dir = netChg == null ? 0 : netChg; // >0 = 净空收窄（减空倾向），<0 = 净空扩大（加空倾向）
  const { chg3, streak } = md;
  const streakTxt = streak <= -2 ? `（且已连续 ${-streak} 日净空扩大）` : streak >= 2 ? `（且已连续 ${streak} 日净空收窄）` : '';
  const day3Txt = chg3 != null ? ` 近 3 个交易日累计${chg3 > 0 ? '收窄' : '扩大'} ${Math.abs(chg3).toLocaleString()} 手。` : '';
  let level = 'flat';
  let text;
  if (dir < -3000) {
    level = 'bear';
    text = `前 20 净空单扩大 ${Math.abs(dir).toLocaleString()} 手（现净空 ${netShort.toLocaleString()} 手）——机构对冲需求上升/空头加码，短期调整风险上升${streakTxt}。${day3Txt}`;
  } else if (dir < -500) {
    level = 'bear';
    text = `前 20 净空单小幅扩大 ${Math.abs(dir).toLocaleString()} 手——空头边际走强${streakTxt}。${day3Txt}`;
  } else if (dir > 3000) {
    level = 'bull';
    text = `前 20 净空单收窄 ${dir.toLocaleString()} 手（现净空 ${netShort.toLocaleString()} 手）——对冲需求下降/空头减仓，情绪回暖${streakTxt}。${day3Txt}`;
  } else if (dir > 500) {
    level = 'bull';
    text = `前 20 净空单小幅收窄 ${dir.toLocaleString()} 手——空头边际减弱${streakTxt}。${day3Txt}`;
  } else {
    level = 'flat';
    text = `前 20 净持仓基本走平（变化 ${dir.toLocaleString()} 手）——多空对峙${streakTxt}。${day3Txt}`;
  }
  if (citic) {
    const c = citic.netChg; // = Δ(多单−空单) = Δ净持仓：>0 净空收窄=减空（利好），<0 净空扩大=加空（利空）
    if (c > 2000) text += ` 中信期货今日减空 ${c.toLocaleString()} 手（净空余额 ${citic.netShort.toLocaleString()} 手，投机/日内属性为主，别过度解读）。`;
    else if (c < -2000) text += ` 中信期货今日加空 ${Math.abs(c).toLocaleString()} 手（净空余额 ${citic.netShort.toLocaleString()} 手，投机/日内属性为主，别过度解读）。`;
  }
  return { level, text };
}
