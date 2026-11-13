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
  IF: { name: '沪深300', short: 'IF' },
  IH: { name: '上证50', short: 'IH' },
  IC: { name: '中证500', short: 'IC' },
  IM: { name: '中证1000', short: 'IM' },
};
const VARIETY_ORDER = ['IF', 'IH', 'IC', 'IM'];
const CFFEX_MARKET = '069001009';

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

/** 单日全品种会员持仓（TYPE=0 会员明细 + TYPE=2 合计行），一次多合约请求 */
async function fetchDayPositions(iso, contracts) {
  const codes = VARIETY_ORDER.filter((v) => contracts[v]?.length).flatMap((v) => contracts[v]);
  if (!codes.length) throw new Error('无中金所合约');
  const inList = codes.map((c) => '"' + c + '"').join(',');
  const filter = '(SECURITY_CODE in (' + inList + '))(TRADE_DATE=\'' + iso + '\')(TYPE="' + '0' + '")';
  const url = DC + '?reportName=RPT_FUTU_DAILYPOSITION&columns=ALL&pageNumber=1&pageSize=500&source=WEB&client=WEB'
    + '&filter=' + encodeURIComponent(filter) + '&sortColumns=SECURITY_CODE&sortTypes=1';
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
  if (!rows.length) throw new Error('期指持仓空响应（可能当日未更新）');
  // 合计行（TYPE=2）：本日/上日 前20 多空合计，用于交叉校验与「较上日」
  const f2 = '(SECURITY_CODE in (' + inList + '))(TRADE_DATE=\'' + iso + '\')(TYPE="2")';
  const u2 = DC + '?reportName=RPT_FUTU_DAILYPOSITION&columns=ALL&pageNumber=1&pageSize=100&source=WEB&client=WEB'
    + '&filter=' + encodeURIComponent(f2) + '&sortColumns=SECURITY_CODE&sortTypes=1';
  let totals = [];
  try {
    const r2 = await fetch(u2, { headers: HEADERS, signal: AbortSignal.timeout(15000) });
    const j2 = await r2.json();
    totals = (j2?.result?.data || []).map((x) => ({
      contract: x.SECURITY_CODE, variety: String(x.TRADE_CODE || '').toUpperCase(),
      label: x.MEMBER_NAME_ABBR, long: nz(x.LONG_POSITION), short: nz(x.SHORT_POSITION),
    }));
  } catch { /* 合计行可选 */ }
  return { rows, totals };
}

/** 存档当日快照（每日一次，不覆盖） */
let lastTryAt = 0;
export async function ensureFutuPosSnapshot(day) {
  if (!day || !/^\d{8}$/.test(day)) return null;
  const f = path.join(DIR, day + '.json');
  if (fs.existsSync(f)) return null;
  // 盘前/盘中数据未出，节流重试（每 10 分钟最多拉一次），避免无谓打东财
  if (Date.now() - lastTryAt < 10 * 60_000) return null;
  lastTryAt = Date.now();
  const iso = ymd(day);
  const contracts = await fetchCffexContracts();
  const { rows, totals } = await fetchDayPositions(iso, contracts);
  const data = { day, iso, savedAt: Date.now(), contracts, rows, totals };
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(f, JSON.stringify(data));
  console.log('[futupos] 期指持仓快照已存档', day, '·', rows.length, '行 ·', Object.keys(contracts).length, '品种');
  return { day, count: rows.length };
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

  // ---- 规则化信号（方法论见《机构多空单-方法论与竞品调研.md》）----
  const totLong = snap.rows.reduce((s, r) => s + num(r.long), 0);
  const totShort = snap.rows.reduce((s, r) => s + num(r.short), 0);
  const totNet = totLong - totShort;
  const prevTotNet = prev?.rows.length ? prev.rows.reduce((s, r) => s + num(r.long) - num(r.short), 0) : null;
  const netChg = prevTotNet == null ? null : totNet - prevTotNet;
  const signal = buildSignal(totNet, netChg, citic, prevTotNet != null);

  return {
    date: snap.day, iso: snap.iso, savedAt: snap.savedAt, dates,
    varieties, members, netShortTop, netLongTop,
    citic: citicOut,
    totals: { long: totLong, short: totShort, net: totNet, netChg },
    signal,
    note: '前 20 会员口径（交易所只公布前 20）；席位为客户混合持仓（对冲+投机），属性分类人工整理仅供参考；T 日盘后数据。',
  };
}

/** 规则化信号：净空单的边际变化 > 绝对值；结合中信席位异动 */
function buildSignal(totNet, netChg, citic, hasPrev) {
  if (!hasPrev) return { level: 'na', text: '仅一日快照，无法判断边际变化；积累第二个交易日后自动给出加仓/减仓信号。' };
  const netShort = totNet < 0 ? -totNet : 0;
  const dir = netChg == null ? 0 : netChg; // >0 = 净空收窄（减空倾向），<0 = 净空扩大（加空倾向）
  let level = 'flat';
  let text;
  if (dir < -3000) {
    level = 'bear';
    text = `前 20 净空单扩大 ${Math.abs(dir).toLocaleString()} 手（现净空 ${netShort.toLocaleString()} 手）——机构对冲需求上升/空头加码，短期调整风险上升，退潮共振信号。`;
  } else if (dir < -500) {
    level = 'bear';
    text = `前 20 净空单小幅扩大 ${Math.abs(dir).toLocaleString()} 手——空头边际走强，留意现货炸板率与跌停家数是否同步恶化。`;
  } else if (dir > 3000) {
    level = 'bull';
    text = `前 20 净空单收窄 ${dir.toLocaleString()} 手（现净空 ${netShort.toLocaleString()} 手）——对冲需求下降/空头减仓，情绪回暖，但需防乐观积累后的上行空间受限。`;
  } else if (dir > 500) {
    level = 'bull';
    text = `前 20 净空单小幅收窄 ${dir.toLocaleString()} 手——空头边际减弱，方向待确认，看次日现货涨停家数是否配合。`;
  } else {
    level = 'flat';
    text = `前 20 净持仓基本走平（变化 ${dir.toLocaleString()} 手）——多空对峙，无显著边际信号。`;
  }
  if (citic) {
    const c = citic.netChg;
    if (c > 2000) text += ` 中信期货今日加空 ${c.toLocaleString()} 手（净空余额 ${citic.netShort.toLocaleString()} 手，投机/日内属性为主，别过度解读）。`;
    else if (c < -2000) text += ` 中信期货今日减空 ${Math.abs(c).toLocaleString()} 手（净空余额 ${citic.netShort.toLocaleString()} 手）。`;
  }
  return { level, text };
}
