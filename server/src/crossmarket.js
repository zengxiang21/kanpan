// 跨市场极速抢跑雷达（2026-11-30 精简提速版）
// ---------------------------------------------------------------------------
// 核心只盯一件事：「期货 / 7×24 币圈股指已经快速拉升或封板，但国内现货 ETF 还没跟上」的补涨差！
//   1. A股期指主连（IM0/IC0/IF0/IH0 + 富时A50）实时对照对应国内 ETF（512100/510500/510300/510050）
//      → 实算：5分钟急拉(surge5m) + 涨停封单(sealLots) + 期货vs现货ETF未跟上差值(lagGap)
//   2. 中/韩/美 7×24 币圈股指永续（Bitget USDT + Gate USDT + Hyperliquid xyz）
//      → 🇨🇳 中国(YINN/FXI/KWEB/HSI) · 🇰🇷 韩国(EWY/KR200/KORU) · 🇺🇸 美国(NAS100/SOXL/SP500)
//   3. 折叠参考（国债跷跷板 T0/TL0 · 黄金/铜/碳酸锂/原油 · BTC/ETH 主流币）
// ---------------------------------------------------------------------------
import { fetchGBK } from './em.js';
import { sendPush } from './push.js';

const HEADERS_SINA = { Referer: 'https://finance.sina.com.cn/', 'User-Agent': 'Mozilla/5.0' };

const CFFEX_INDEX = [
  {
    sym: 'IM0', code: 'nf_IM0', short: 'IM', name: '中证1000期指',
    spotSym: 's_sh000852', spotName: '中证1000',
    etfCode: '512100', etfSina: 'sh512100', etfName: '中证1000ETF', style: '小盘成长',
    limitPct: 10,
  },
  {
    sym: 'IC0', code: 'nf_IC0', short: 'IC', name: '中证500期指',
    spotSym: 's_sh000905', spotName: '中证500',
    etfCode: '510500', etfSina: 'sh510500', etfName: '中证500ETF', style: '中盘成长',
    limitPct: 10,
  },
  {
    sym: 'IF0', code: 'nf_IF0', short: 'IF', name: '沪深300期指',
    spotSym: 's_sh000300', spotName: '沪深300',
    etfCode: '510300', etfSina: 'sh510300', etfName: '沪深300ETF', style: '核心宽基',
    limitPct: 10,
  },
  {
    sym: 'IH0', code: 'nf_IH0', short: 'IH', name: '上证50期指',
    spotSym: 's_sh000016', spotName: '上证50',
    etfCode: '510050', etfSina: 'sh510050', etfName: '上证50ETF', style: '大盘权重',
    limitPct: 10,
  },
];

// 国内对标 ETF 实时价（同一次新浪请求顺手带回，零额外耗时）
const REF_ETFS = [
  { code: '512100', sina: 'sh512100', name: '中证1000ETF' },
  { code: '510500', sina: 'sh510500', name: '中证500ETF' },
  { code: '510300', sina: 'sh510300', name: '沪深300ETF' },
  { code: '510050', sina: 'sh510050', name: '上证50ETF' },
  { code: '588200', sina: 'sh588200', name: '科创芯片ETF' },
  { code: '512480', sina: 'sh512480', name: '半导体ETF' },
  { code: '513130', sina: 'sh513130', name: '恒生科技ETF' },
  { code: '513050', sina: 'sh513050', name: '中概互联ETF' },
  { code: '513100', sina: 'sh513100', name: '纳指ETF' },
  { code: '513500', sina: 'sh513500', name: '标普500ETF' },
  { code: '515050', sina: 'sh515050', name: '5G通信ETF' },
  { code: '518880', sina: 'sh518880', name: '黄金ETF' },
];

const CFFEX_BONDS = [
  { sym: 'TL0', code: 'nf_TL0', short: 'TL', name: '30年国债期货', etfCode: '511090', etfName: '30年国债ETF', style: '急跌=资金冲股市', limitPct: 3.5 },
  { sym: 'T0', code: 'nf_T0', short: 'T', name: '10年国债期货', etfCode: '511260', etfName: '十年国债ETF', style: '股债跷跷板', limitPct: 2 },
];

const DOMESTIC_COMMODITIES = [
  { sym: 'AU0', code: 'nf_AU0', name: '沪金连续', cat: '贵金属', etfCode: '518880', etfName: '黄金ETF', aMap: '黄金ETF' },
  { sym: 'CU0', code: 'nf_CU0', name: '沪铜连续', cat: '工业金属', etfCode: '512400', etfName: '有色金属ETF', aMap: '有色金属ETF' },
  { sym: 'LC0', code: 'nf_LC0', name: '碳酸锂连续', cat: '新能源', etfCode: '159755', etfName: '电池ETF', aMap: '电池/新能源车ETF' },
  { sym: 'SC0', code: 'nf_SC0', name: '上海原油', cat: '能源', etfCode: '159870', etfName: '化工ETF', aMap: '原油/化工ETF' },
];

const GLOBAL_LEADERS = [
  { sym: 'CHA50CFD', code: 'hf_CHA50CFD', name: '富时中国A50', cat: 'A股境外', etfCode: '510300', etfName: '沪深300ETF', aMap: '9:00早盘+夜盘抢跑' },
  { sym: 'HSI', code: 'hf_HSI', name: '恒生指数期货', cat: '港股先行', etfCode: '513130', etfName: '恒生科技ETF', aMap: '港股/中概同步' },
  { sym: 'NQ', code: 'hf_NQ', name: '纳斯达克期货', cat: '美股科技', etfCode: '588200', etfName: '科创芯片ETF', aMap: '美股科技/A股算力' },
  { sym: 'GC', code: 'hf_GC', name: 'COMEX黄金', cat: '外盘大宗', etfCode: '518880', etfName: '黄金ETF', aMap: '国际金价' },
];

// 精选 10 只中/韩/美 7×24 币圈股指 USDT/USDC 永续（去繁就简，只留真正有用且有流动性的对照锚）
const CRYPTO_INDEX_SPECS = [
  // 🇨🇳 中国 / A股 / 港股 7×24 币圈 USDT 期货
  { id: 'YINN', region: '🇨🇳 中国', name: '3倍做多中国50(YINN)', bitgetKey: 'YINNUSDT', gateKey: null, hlKey: null, etfCode: '510300', etfName: '沪深300ETF', aMap: '富时中国50 3x杠杆 · 7×24中国大盘风向' },
  { id: 'FXI', region: '🇨🇳 中国', name: '中国大盘50(FXI)', bitgetKey: 'FXIUSDT', gateKey: null, hlKey: null, etfCode: '510300', etfName: '沪深300ETF', aMap: '海外中国核心蓝筹基准' },
  { id: 'KWEB', region: '🇨🇳 中国', name: '中概互联(KWEB)', bitgetKey: 'KWEBUSDT', gateKey: 'KWEB_USDT', hlKey: null, etfCode: '513050', etfName: '中概互联ETF', aMap: '中概科技7×24实时定价' },
  { id: 'HSI_U', region: '🇨🇳 港股', name: '恒生指数(HSI)', bitgetKey: 'HSIUSDT', gateKey: 'HK50_USDT', hlKey: null, etfCode: '513130', etfName: '恒生科技ETF', aMap: '港股7×24先行风向' },
  // 🇰🇷 韩国 7×24 币圈股指（亚太科技先导，大A开盘/盘中常跟随）
  { id: 'EWY', region: '🇰🇷 韩国', name: '韩国ETF(EWY)', bitgetKey: 'EWYUSDT', gateKey: 'EWY_USDT', hlKey: 'EWY', etfCode: '588200', etfName: '科创芯片ETF', aMap: '亚太成长总锚 · 大A常跟韩国强弱' },
  { id: 'KR200', region: '🇰🇷 韩国', name: '韩国200指数(KR200)', bitgetKey: 'KR200USDT', gateKey: null, hlKey: 'KR200', etfCode: '512100', etfName: '中证1000ETF', aMap: '韩国大盘200 · 亚太权益风险情绪' },
  { id: 'KORU', region: '🇰🇷 韩国', name: '3倍做多韩国(KORU)', bitgetKey: null, gateKey: 'KORU_USDT', hlKey: 'KORU', etfCode: '588200', etfName: '科创芯片ETF', aMap: '韩国3倍情绪放大器' },
  // 🇺🇸 美国 7×24 币圈股指（全球科技/芯片总锚）
  { id: 'NAS100', region: '🇺🇸 美国', name: '纳指100(US100)', bitgetKey: 'NDX100USDT', gateKey: 'NAS100_USDT', hlKey: 'XYZ100', etfCode: '513100', etfName: '纳指ETF', aMap: '纳指100 7×24（纳指ETF溢价>3%改看科创芯片）' },
  { id: 'SOXL', region: '🇺🇸 美国', name: '3倍半导体(SOXL)', bitgetKey: 'SOXLUSDT', gateKey: 'SOXL_USDT', hlKey: 'SOXL', etfCode: '588200', etfName: '科创芯片ETF', aMap: '日成交数亿美元 · 直指A股芯片/半导体' },
  { id: 'SP500', region: '🇺🇸 美国', name: '标普500(US500)', bitgetKey: 'SP500USDT', gateKey: 'SPY_USDT', hlKey: 'SP500', etfCode: '513500', etfName: '标普500ETF', aMap: '全球外资风险偏好总锚' },
];

const CRYPTO_COINS = [
  { sym: 'BTC', name: '比特币', aMap: '全球流动性/纳指高Beta风向' },
  { sym: 'ETH', name: '以太坊', aMap: '加密科技/公链情绪' },
  { sym: 'SOL', name: 'Solana', aMap: '高弹性成长温度计' },
];

// ---------- 内存秒级急拉追踪器（1分钟 / 3分钟速度，每 3 秒采样） ----------
// key → Array<{ ts, pct, price }>，保留近 6 分钟快照，秒级捕捉「期货突然直线拉升、国内还没跟上」
const surgeHist = new Map();
const SURGE_MAX_MS = 6 * 60_000;

function recordAndGetSurge(key, price, pct) {
  if (!(price > 0) || !Number.isFinite(pct)) return { surge1m: null, surge3m: null };
  const now = Date.now();
  let arr = surgeHist.get(key);
  if (!arr) { arr = []; surgeHist.set(key, arr); }
  const last = arr[arr.length - 1];
  if (!last || now - last.ts >= 3_000) {
    arr.push({ ts: now, pct, price });
    while (arr.length && now - arr[0].ts > SURGE_MAX_MS) arr.shift();
  }
  const deltaSince = (windowMs, minAgeMs) => {
    const cutoff = now - windowMs;
    let ref = null;
    for (const pt of arr) {
      if (pt.ts <= cutoff) ref = pt;
      else break;
    }
    if (!ref && arr.length >= 2 && now - arr[0].ts >= minAgeMs) ref = arr[0];
    if (!ref) return null;
    return +(pct - ref.pct).toFixed(2);
  };
  return { surge1m: deltaSince(60_000, 12_000), surge3m: deltaSince(180_000, 45_000) };
}

// ---------- 新浪解析工具 ----------
function parseCffex(raw, meta) {
  if (!raw) return null;
  const f = raw.split(',');
  if (f.length < 38) return null;
  const high = parseFloat(f[1]);
  const low = parseFloat(f[2]);
  const price = parseFloat(f[3]);
  const vol = parseInt(f[4], 10) || 0;
  const oi = parseFloat(f[6]) || 0;
  const limitUp = parseFloat(f[9]) || null;
  const limitDown = parseFloat(f[10]) || null;
  const prevClose = parseFloat(f[13]) || null;
  const prevSettle = parseFloat(f[14]) || null;
  const bid1 = parseFloat(f[16]) || null;
  const bid1Vol = parseInt(f[17], 10) || 0;
  const ask1 = parseFloat(f[26]) || null;
  const ask1Vol = parseInt(f[27], 10) || 0;
  const date = f[36] || null;
  const time = f[37] || null;

  const base = prevSettle > 0 ? prevSettle : prevClose;
  if (!(price > 0) || !(base > 0)) return null;
  const pct = +(((price - base) / base) * 100).toFixed(2);
  const distToUp = limitUp > 0 ? +(((limitUp - price) / base) * 100).toFixed(2) : null;
  const distToDown = limitDown > 0 ? +(((price - limitDown) / base) * 100).toFixed(2) : null;
  const isLimitUp = !!(limitUp > 0 && (price >= limitUp - 0.05 || (distToUp != null && distToUp <= 0.05)) && (ask1Vol === 0 || !ask1));
  const isNearLimitUp = !isLimitUp && ((distToUp != null && distToUp <= 1.5) || (meta.limitPct >= 10 && pct >= 7));
  const isLimitDown = !!(limitDown > 0 && (price <= limitDown + 0.05 || (distToDown != null && distToDown <= 0.05)) && (bid1Vol === 0 || !bid1));
  const isNearLimitDown = !isLimitDown && ((distToDown != null && distToDown <= 1.5) || (meta.limitPct >= 10 && pct <= -7));
  const { surge1m, surge3m } = recordAndGetSurge(meta.code, price, pct);

  return {
    ...meta,
    price, high: high || null, low: low || null, prevSettle: base, pct,
    vol, oi: Math.round(oi), limitUp, limitDown, distToUp, distToDown,
    isLimitUp, isNearLimitUp, isLimitDown, isNearLimitDown,
    sealLots: isLimitUp ? bid1Vol : (isLimitDown ? ask1Vol : 0),
    surge1m, surge3m, date, time,
  };
}

function parseCommodity(raw, meta) {
  if (!raw) return null;
  const f = raw.split(',');
  if (f.length < 18) return null;
  const price = parseFloat(f[8]);
  const base = parseFloat(f[10]) || parseFloat(f[5]);
  if (!(price > 0) || !(base > 0)) return null;
  const pct = +(((price - base) / base) * 100).toFixed(2);
  const { surge1m } = recordAndGetSurge(meta.code, price, pct);
  return { ...meta, price, pct, surge1m, date: f[17] || null };
}

function parseGlobalFuture(raw, meta) {
  if (!raw) return null;
  const f = raw.split(',');
  if (f.length < 9) return null;
  const price = parseFloat(f[0]);
  const prev = parseFloat(f[7]) || null;
  if (!(price > 0)) return null;
  const pct = prev > 0 ? +(((price - prev) / prev) * 100).toFixed(2) : 0;
  const { surge1m, surge3m } = recordAndGetSurge(meta.code, price, pct);
  return { ...meta, price, pct, surge1m, surge3m, time: f[6] || null, date: f[12] || null };
}

function parseSpotBrief(raw) {
  if (!raw) return null;
  const f = raw.split(',');
  if (f.length < 4) return null;
  const price = parseFloat(f[1]);
  const pct = parseFloat(f[3]);
  if (!(price > 0) || !Number.isFinite(pct)) return null;
  return { name: f[0], price, pct };
}

function parseAshareEtf(raw, meta) {
  if (!raw) return null;
  const f = raw.split(',');
  if (f.length < 5) return null;
  const prevClose = parseFloat(f[2]);
  const price = parseFloat(f[3]);
  if (!(price > 0) || !(prevClose > 0)) return null;
  const pct = +(((price - prevClose) / prevClose) * 100).toFixed(2);
  return { code: meta.code, name: meta.name, price: +price.toFixed(3), pct };
}

function parseFx(raw) {
  if (!raw) return null;
  const f = raw.split(',');
  if (f.length < 12) return null;
  const price = parseFloat(f[1]);
  const pct = parseFloat(f[10]);
  if (!(price > 0)) return null;
  return { code: 'fx_susdcnh', name: '离岸人民币', price: +price.toFixed(4), pct: Number.isFinite(pct) ? +pct.toFixed(2) : 0 };
}

// ---------- 7×24 币圈股指永续（Bitget USDT + Gate USDT + Hyperliquid xyz） ----------
async function fetchCryptoMarkets() {
  const [hlMain, hlXyz, gateFut, bitgetFut] = await Promise.all([
    fetch('https://api.hyperliquid.xyz/info', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': 'Mozilla/5.0' },
      body: JSON.stringify({ type: 'metaAndAssetCtxs' }), signal: AbortSignal.timeout(5000),
    }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
    fetch('https://api.hyperliquid.xyz/info', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': 'Mozilla/5.0' },
      body: JSON.stringify({ type: 'metaAndAssetCtxs', dex: 'xyz' }), signal: AbortSignal.timeout(5000),
    }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
    fetch('https://api.gateio.ws/api/v4/futures/usdt/tickers', {
      headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(5000),
    }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
    fetch('https://api.bitget.com/api/v2/mix/market/tickers?productType=USDT-FUTURES', {
      headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(5000),
    }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
  ]);

  // 1. BTC/ETH/SOL
  const coins = [];
  if (hlMain) {
    const u = hlMain?.[0]?.universe || [], ctx = hlMain?.[1] || [];
    const m = new Map();
    for (let i = 0; i < u.length; i++) {
      const sym = String(u[i]?.name || '').toUpperCase();
      const c = ctx[i];
      if (!sym || !c) continue;
      const mark = parseFloat(c.markPx || c.midPx);
      const prev = parseFloat(c.prevDayPx);
      if (mark > 0) m.set(sym, { price: mark, pct24h: prev > 0 ? +(((mark - prev) / prev) * 100).toFixed(2) : 0 });
    }
    for (const meta of CRYPTO_COINS) {
      const d = m.get(meta.sym);
      if (d) coins.push({ ...meta, price: d.price >= 100 ? +d.price.toFixed(1) : +d.price.toFixed(2), pct24h: d.pct24h });
    }
  }

  // 2. 合并 Bitget USDT / Gate USDT / HL xyz
  const bgMap = new Map();
  for (const x of bitgetFut?.data || []) {
    const s = String(x.symbol || '').toUpperCase();
    const p = parseFloat(x.lastPr);
    const pct = parseFloat(x.change24h) * 100;
    const vol = parseFloat(x.usdtVolume || 0);
    if (s && p > 0) bgMap.set(s, { price: p, pct: Number.isFinite(pct) ? +pct.toFixed(2) : 0, vlmUsd: Math.round(vol), src: 'Bitget·USDT', contract: s });
  }
  const gtMap = new Map();
  for (const x of Array.isArray(gateFut) ? gateFut : []) {
    const c = String(x.contract || '').toUpperCase();
    const p = parseFloat(x.last || x.mark_price);
    const pct = parseFloat(x.change_percentage);
    const vol = parseFloat(x.volume_24h_settle || x.volume_24h_quote || 0);
    if (c && p > 0) gtMap.set(c, { price: p, pct: Number.isFinite(pct) ? +pct.toFixed(2) : 0, vlmUsd: Math.round(vol), src: 'Gate·USDT', contract: c });
  }
  const hlMap = new Map();
  if (hlXyz) {
    const u = hlXyz?.[0]?.universe || [], ctx = hlXyz?.[1] || [];
    for (let i = 0; i < u.length; i++) {
      const raw = String(u[i]?.name || '');
      const sym = (raw.includes(':') ? raw.split(':')[1] : raw).toUpperCase();
      const c = ctx[i] || {};
      const p = parseFloat(c.markPx || c.midPx);
      const prev = parseFloat(c.prevDayPx);
      const vol = parseFloat(c.dayNtlVlm || 0);
      if (sym && p > 0) hlMap.set(sym, { price: p, pct: prev > 0 ? +(((p - prev) / prev) * 100).toFixed(2) : 0, vlmUsd: Math.round(vol), src: 'HL·USDC', contract: `xyz:${sym}` });
    }
  }

  const cryptoIndices = [];
  for (const spec of CRYPTO_INDEX_SPECS) {
    const cands = [
      spec.bitgetKey ? bgMap.get(spec.bitgetKey) : null,
      spec.gateKey ? gtMap.get(spec.gateKey) : null,
      spec.hlKey ? hlMap.get(spec.hlKey) : null,
    ].filter(Boolean);
    if (!cands.length) continue;
    // 优先取成交额最深者
    cands.sort((a, b) => (b.vlmUsd || 0) - (a.vlmUsd || 0));
    const best = cands[0];
    const { surge1m, surge3m } = recordAndGetSurge(`ci_${spec.id}`, best.price, best.pct);
    cryptoIndices.push({
      id: spec.id,
      region: spec.region,
      name: spec.name,
      contract: best.contract,
      source: best.src,
      price: best.price >= 100 ? +best.price.toFixed(2) : +best.price.toFixed(3),
      pct: best.pct,
      surge1m,
      surge3m,
      vlmWanUsd: +(best.vlmUsd / 1e4).toFixed(1),
      etfCode: spec.etfCode,
      etfName: spec.etfName,
      aMap: spec.aMap,
    });
  }
  return { coins, cryptoIndices };
}

/** 计算「期货已拉、国内 ETF 还没跟上」的抢跑补涨判定 */
function enrichIndexRow(f, spot, etfMap) {
  const etf = etfMap.get(f.etfCode) || null;
  const spotPct = spot?.pct ?? null;
  const etfPct = etf?.pct ?? null;
  const etfPrice = etf?.price ?? null;
  // 未跟上差值：优先用对标 ETF 涨幅，缺省用现货指数涨幅
  const refPct = etfPct != null ? etfPct : spotPct;
  const leadPct = spotPct != null ? +(f.pct - spotPct).toFixed(2) : null;
  const lagGap = refPct != null ? +(f.pct - refPct).toFixed(2) : null;

  let status = 'calm'; // rush_buy | surge_buy | avoid | calm
  let badge = '同步';
  let tip = `与 ${f.etfName} 基本同步`;

  if (f.isLimitUp) {
    status = 'rush_buy';
    badge = `🔥 封涨停${f.sealLots ? `·${f.sealLots}手` : ''}`;
    tip = `期货封死 +${f.pct}%，${f.etfName} 仅 ${etfPct != null ? (etfPct >= 0 ? '+' : '') + etfPct + '%' : '—'}（差 ${lagGap != null ? (lagGap >= 0 ? '+' : '') + lagGap + '%' : '—'}）→ 回踩均线直接买`;
  } else if (f.isNearLimitUp) {
    status = 'rush_buy';
    badge = `🚀 逼近涨停`;
    tip = `距涨停仅 ${f.distToUp ?? '?'}%，盯紧 ${f.etfName} 顺势跟进`;
  } else if (f.surge1m != null && f.surge1m >= 0.45 && (lagGap == null || lagGap >= 0.25)) {
    status = 'rush_buy';
    badge = `⚡ 1分急拉 +${f.surge1m}%`;
    tip = `期货 1 分钟直线急拉 +${f.surge1m}%，${f.etfName} 还没跟上（差 ${lagGap != null ? '+' + lagGap + '%' : '—'}）→ 立刻抢跑`;
  } else if (f.surge3m != null && f.surge3m >= 0.85 && (lagGap == null || lagGap >= 0.4)) {
    status = 'surge_buy';
    badge = `⚡ 3分急拉 +${f.surge3m}%`;
    tip = `期货 3 分钟加速拉升 +${f.surge3m}%，${f.etfName} 存在补涨差 → 快速介入`;
  } else if (lagGap != null && lagGap >= 1.2 && f.pct >= 1.2) {
    status = 'surge_buy';
    badge = `⚡ 领涨 +${lagGap}%`;
    tip = `期货跑赢 ${f.etfName} ${lagGap}%，存在补涨空间`;
  } else if (f.isLimitDown || f.isNearLimitDown || (f.surge1m != null && f.surge1m <= -0.45)) {
    status = 'avoid';
    badge = f.isLimitDown ? '💥 封跌停' : (f.surge1m <= -0.45 ? `🚨 1分急跌 ${f.surge1m}%` : '🚨 逼近跌停');
    tip = `期货率先砸盘，严禁抄底 ${f.etfName}`;
  } else if (lagGap != null && lagGap <= -1.2 && f.pct <= -1.0) {
    status = 'avoid';
    badge = `⚠ 领跌 ${lagGap}%`;
    tip = `期货弱于现货，${f.etfName} 暂不追高`;
  }

  return { ...f, spotPct, etfPrice, etfPct, leadPct, lagGap, status, badge, tip };
}

/** 极简抢跑结论引擎：只提炼最核心的 Top 3~4 条「期货已拉 → 买哪只 ETF」 */
function buildFastEtfPlan({ indexRows, a50, cryptoIndices, etfMap }) {
  const picks = [];

  // 1) A股期指（封涨停 / 1分钟急拉 / 明显领涨现货ETF）
  for (const r of indexRows) {
    if (r.status === 'rush_buy' || r.status === 'surge_buy') {
      picks.push({
        priority: r.isLimitUp || (r.surge1m != null && r.surge1m >= 0.45) ? 0 : 1,
        dir: 'buy',
        tag: r.badge,
        trigger: `${r.short} ${r.pct > 0 ? '+' : ''}${r.pct}% vs ${r.etfName} ${r.etfPct != null ? (r.etfPct > 0 ? '+' : '') + r.etfPct + '%' : '—'}`,
        lagGap: r.lagGap,
        etfCode: r.etfCode,
        etfName: r.etfName,
        how: r.tip,
      });
    } else if (r.status === 'avoid') {
      picks.push({
        priority: r.isLimitDown || (r.surge1m != null && r.surge1m <= -0.45) ? 0 : 1,
        dir: 'avoid',
        tag: r.badge,
        trigger: `${r.short} ${r.pct}%`,
        lagGap: r.lagGap,
        etfCode: r.etfCode,
        etfName: r.etfName,
        how: r.tip,
      });
    }
  }

  // 2) 富时 A50 1分钟急拉/大涨
  if (a50 && (Math.abs(a50.pct) >= 1.5 || (a50.surge1m != null && Math.abs(a50.surge1m) >= 0.4))) {
    const up = a50.surge1m != null && Math.abs(a50.surge1m) >= 0.4 ? a50.surge1m > 0 : a50.pct > 0;
    const etf = etfMap.get('510300');
    picks.push({
      priority: a50.surge1m != null && Math.abs(a50.surge1m) >= 0.4 ? 0 : 1,
      dir: up ? 'buy' : 'avoid',
      tag: up ? '🌏 A50秒拉' : '🌏 A50急跌',
      trigger: `富时A50 ${a50.pct > 0 ? '+' : ''}${a50.pct}%${a50.surge1m ? ` (1分${a50.surge1m > 0 ? '+' : ''}${a50.surge1m}%)` : ''}`,
      lagGap: etf ? +(a50.pct - etf.pct).toFixed(2) : null,
      etfCode: '510300',
      etfName: '沪深300ETF',
      how: up ? 'A50 突发拉升，关注 沪深300ETF(510300) 快速跟涨' : 'A50 急挫，防大盘回调',
    });
  }

  // 3) 中国 / 韩国 / 美国 7×24 币圈股指 USDT 急涨或大涨
  const ci = (id) => cryptoIndices.find((x) => x.id === id);
  const yinn = ci('YINN');
  const fxi = ci('FXI');
  if ((yinn && Math.abs(yinn.pct) >= 4.0) || (fxi && Math.abs(fxi.pct) >= 1.5)) {
    const ref = yinn && Math.abs(yinn.pct) >= 4.0 ? yinn : fxi;
    const up = ref.pct > 0;
    picks.push({
      priority: 2,
      dir: up ? 'buy' : 'avoid',
      tag: up ? '🇨🇳 中国币圈期指急涨' : '🇨🇳 中国币圈期指急跌',
      trigger: `${ref.name} ${ref.pct > 0 ? '+' : ''}${ref.pct}% (${ref.source})`,
      lagGap: null,
      etfCode: '510300',
      etfName: '沪深300ETF',
      how: up ? '7×24 中国大盘合约走强，A股开盘偏多看 沪深300ETF(510300)' : '7×24 中国资产承压，开盘谨慎',
    });
  }

  const ewy = ci('EWY');
  const kr200 = ci('KR200');
  if (ewy && Math.abs(ewy.pct) >= 2.0) {
    const up = ewy.pct > 0;
    picks.push({
      priority: 2,
      dir: up ? 'buy' : 'avoid',
      tag: up ? '🇰🇷 韩国USDT大涨' : '🇰🇷 韩国USDT大跌',
      trigger: `韩国EWY ${ewy.pct > 0 ? '+' : ''}${ewy.pct}%${kr200 ? ` · KR200 ${kr200.pct > 0 ? '+' : ''}${kr200.pct}%` : ''}`,
      lagGap: null,
      etfCode: '588200',
      etfName: '科创芯片ETF',
      how: up ? '大A常跟韩国科技/芯片走强，优先盯 科创芯片ETF(588200) / 半导体ETF(512480)' : '韩国大跌，谨防大A科技成长跟跌',
    });
  }

  const soxl = ci('SOXL');
  const ndx = ci('NAS100');
  if ((soxl && Math.abs(soxl.pct) >= 4.0) || (ndx && Math.abs(ndx.pct) >= 1.3)) {
    const up = soxl && Math.abs(soxl.pct) >= 4.0 ? soxl.pct > 0 : ndx.pct > 0;
    picks.push({
      priority: 2,
      dir: up ? 'buy' : 'avoid',
      tag: up ? '🇺🇸 美股USDT大涨' : '🇺🇸 美股USDT大跌',
      trigger: `${soxl ? `3x半导体SOXL ${soxl.pct > 0 ? '+' : ''}${soxl.pct}%` : ''}${ndx ? ` · 纳指100 ${ndx.pct > 0 ? '+' : ''}${ndx.pct}%` : ''}`,
      lagGap: null,
      etfCode: '588200',
      etfName: '科创芯片ETF',
      how: up ? '海外芯片/纳指 7×24 强催化，优先买无溢价的 科创芯片ETF(588200)' : '海外科技暗盘大跌，避开高位算力芯片',
    });
  }

  picks.sort((a, b) => a.priority - b.priority || (b.lagGap || 0) - (a.lagGap || 0));

  // 去重生成最多 3 个最核心的「一键买」按钮 + 2 个「避开」按钮
  const buyBtns = [];
  const avoidBtns = [];
  const seen = new Set();
  for (const p of picks) {
    const k = `${p.dir}_${p.etfCode}`;
    if (seen.has(k)) continue;
    seen.add(k);
    if (p.dir === 'buy' && buyBtns.length < 3) buyBtns.push({ code: p.etfCode, name: p.etfName, tag: p.tag, lagGap: p.lagGap });
    if (p.dir === 'avoid' && avoidBtns.length < 2) avoidBtns.push({ code: p.etfCode, name: p.etfName, tag: p.tag });
  }

  let status = 'calm';
  let title = '暂无期货抢跑/急拉异动，常规盯盘即可';
  if (buyBtns.length && !avoidBtns.length) {
    status = picks[0].priority === 0 ? 'hot_buy' : 'buy';
    title = `🚨 期货抢跑机会 → 第一时间优先买：${buyBtns.map((b) => `${b.name}(${b.code})`).join('、')}`;
  } else if (avoidBtns.length && !buyBtns.length) {
    status = 'avoid';
    title = `🛑 期货领跌/急跌预警 → 暂避：${avoidBtns.map((b) => `${b.name}(${b.code})`).join('、')}`;
  } else if (buyBtns.length && avoidBtns.length) {
    status = 'mixed';
    title = `⚡ 期货分化 → 买 ${buyBtns[0].name}(${buyBtns[0].code}) ｜ 避 ${avoidBtns[0].name}(${avoidBtns[0].code})`;
  }

  return { status, title, picks: picks.slice(0, 5), buyBtns, avoidBtns, hasAnomaly: picks.length > 0 };
}

let cache = { at: 0, data: null };

/** 核心单次构建：轻量极速（3s 缓存），同时服务 /api/crossmarket 与顶部条 state.tick.futuresStrip */
export async function buildCrossMarket(force = false) {
  if (!force && cache.data && Date.now() - cache.at < 3_000) return cache.data;

  const sinaList = [
    ...CFFEX_INDEX.map((x) => x.code),
    ...CFFEX_INDEX.map((x) => x.spotSym),
    ...REF_ETFS.map((x) => x.sina),
    ...CFFEX_BONDS.map((x) => x.code),
    ...DOMESTIC_COMMODITIES.map((x) => x.code),
    ...GLOBAL_LEADERS.map((x) => x.code),
    'fx_susdcnh',
  ].join(',');

  const [sinaTxt, cryptoRes] = await Promise.all([
    fetchGBK(`https://hq.sinajs.cn/list=${sinaList}`, HEADERS_SINA, 6000).catch(() => ''),
    fetchCryptoMarkets(),
  ]);

  const rawMap = new Map();
  for (const m of sinaTxt.matchAll(/hq_str_([a-zA-Z0-9_]+)="([^"]*)"/g)) {
    rawMap.set(m[1], m[2]);
  }

  // 对标国内 ETF 实时报价 Map
  const etfMap = new Map();
  for (const meta of REF_ETFS) {
    const parsed = parseAshareEtf(rawMap.get(meta.sina), meta);
    if (parsed) etfMap.set(meta.code, parsed);
  }

  // 1. A股四大期指（含对标 ETF 实时对比 & 5分钟急拉 & 未跟上差值）
  const indexFutures = CFFEX_INDEX.map((meta) => {
    const parsed = parseCffex(rawMap.get(meta.code), meta);
    if (!parsed) return null;
    const spot = parseSpotBrief(rawMap.get(meta.spotSym));
    return enrichIndexRow(parsed, spot, etfMap);
  }).filter(Boolean);

  // 2. 富时 A50 + 其他传统外盘
  const globalFutures = GLOBAL_LEADERS.map((meta) => {
    const g = parseGlobalFuture(rawMap.get(meta.code), meta);
    if (!g) return null;
    const etf = etfMap.get(meta.etfCode);
    return {
      ...g,
      etfPrice: etf?.price ?? null,
      etfPct: etf?.pct ?? null,
      lagGap: etf ? +(g.pct - etf.pct).toFixed(2) : null,
    };
  }).filter(Boolean);
  const a50 = globalFutures.find((g) => g.sym === 'CHA50CFD') || null;

  // 3. 7×24 币圈股指（中/韩/美），顺手挂上国内对标 ETF 涨幅方便直接对比
  const cryptoIndices = (cryptoRes.cryptoIndices || []).map((row) => {
    const etf = etfMap.get(row.etfCode);
    return {
      ...row,
      etfPrice: etf?.price ?? null,
      etfPct: etf?.pct ?? null,
    };
  });

  // 4. 折叠参考数据（国债 / 大宗 / 汇率 / BTC）
  const bondFutures = CFFEX_BONDS.map((m) => parseCffex(rawMap.get(m.code), m)).filter(Boolean);
  const commodities = DOMESTIC_COMMODITIES.map((m) => parseCommodity(rawMap.get(m.code), m)).filter(Boolean);
  const fxCnh = parseFx(rawMap.get('fx_susdcnh'));

  // 5. 极简抢跑结论
  const etfPlan = buildFastEtfPlan({ indexRows: indexFutures, a50, cryptoIndices, etfMap });

  // 大小盘差
  const im = indexFutures.find((x) => x.short === 'IM');
  const ih = indexFutures.find((x) => x.short === 'IH');
  const styleSpread = im && ih ? {
    diff: +(im.pct - ih.pct).toFixed(2),
    verdict: im.pct - ih.pct >= 1.5 ? `小盘强于大盘 +${(im.pct - ih.pct).toFixed(2)}%` : im.pct - ih.pct <= -1.5 ? `大盘强于小盘 +${(ih.pct - im.pct).toFixed(2)}%` : '大小盘均衡',
  } : null;

  const out = {
    updatedAt: Date.now(),
    etfPlan,
    styleSpread,
    indexFutures,
    a50,
    cryptoIndices,
    pushLog: cmPushLog.slice().reverse(),
    // 折叠区备用
    more: {
      bondFutures,
      globalFutures: globalFutures.filter((g) => g.sym !== 'CHA50CFD'),
      commodities,
      fxCnh,
      coins: cryptoRes.coins || [],
    },
  };
  cache = { at: Date.now(), data: out };
  return out;
}

/** 供 state.js 顶部窄条与 alerts.js 盘中预警复用（直接共享 8s 缓存，零重复请求） */
export async function fetchFuturesStrip(force = false) {
  try {
    const d = await buildCrossMarket(force);
    const ci = (id) => (d.cryptoIndices || []).find((x) => x.id === id) || null;
    const cn = ci('YINN') || ci('FXI');
    const kr = ci('EWY') || ci('KR200');
    const us = ci('NAS100');
    const soxl = ci('SOXL');
    const btc = (d.more?.coins || []).find((c) => c.sym === 'BTC') || null;
    return {
      updatedAt: d.updatedAt,
      cffex: d.indexFutures || [],
      a50: d.a50 ? { code: d.a50.code, short: 'A50', name: '富时A50', price: d.a50.price, pct: d.a50.pct, surge1m: d.a50.surge1m } : null,
      cnPerp: cn ? { short: `🇨🇳${cn.id}(U)`, name: cn.name, pct: cn.pct, src: cn.source } : null,
      krPerp: kr ? { short: '🇰🇷韩股(U)', name: kr.name, pct: kr.pct, src: kr.source } : null,
      usPerp: us ? { short: '🇺🇸纳指(U)', name: us.name, pct: us.pct, src: us.source } : null,
      soxlPerp: soxl ? { short: 'SOXL(U)', name: soxl.name, pct: soxl.pct, src: soxl.source } : null,
      btc: btc ? { price: btc.price, pct: btc.pct24h } : null,
      etfPlan: d.etfPlan,
    };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// 分钟线对照（2026-11-30 用户：对标要分钟线可视化，光看数字没感觉）
// 统一输出 { kind, key, anchorTs, main, etf, note }：
//   main = 期货主连/币圈永续 1 分钟收盘序列，etf = 对标国内 ETF 1 分钟分时序列
//   anchorTs = 最新 A 股交易日首根分钟柱（期指 09:30 / ETF 09:31），各线按锚点归一化画相对走势——
//   币圈 7×24 在锚点前的部分即「夜盘先行」，A 股开盘后与期货/ETF 同轴对照，有没有跟上一眼可见。
// 数据源（全部实测可用，2026-11-29）：新浪 InnerFuturesNewService.getFewMinLine(nf_ 内盘多日 1 分钟窗→切最新交易日)、
//   东财 trends2 分时(ETF)、Bitget candles / Gate candlesticks / HL candleSnapshot(coin=xyz:<key>)。
//   外盘期货（hf_ A50/HSI/NQ/GC）无免费分钟线源 → 只画对标 ETF 并注明。
// ---------------------------------------------------------------------------
const MINLINE_TTL = 60_000;
const minlineCache = new Map();

function secidOfCnEtf(code) {
  return /^(5|6|9)/.test(code) ? `1.${code}` : `0.${code}`;
}

function sliceLatestDay(pairs) {
  // pairs: [{t, p}] → 按北京时间日切组，取最新一日
  const byDay = new Map();
  for (const b of pairs) {
    if (!(b.p > 0) || !Number.isFinite(b.t)) continue;
    const d = new Date(b.t).toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
    if (!byDay.has(d)) byDay.set(d, []);
    byDay.get(d).push(b);
  }
  const days = [...byDay.keys()].sort();
  return days.length ? byDay.get(days.at(-1)) : [];
}

async function sinaFutMinutes(sym) {
  const url = `https://stock2.finance.sina.com.cn/futures/api/jsonp.php/var%20t=/InnerFuturesNewService.getFewMinLine?symbol=${encodeURIComponent(sym)}&type=1`;
  const r = await fetch(url, { headers: HEADERS_SINA, signal: AbortSignal.timeout(6000) });
  const txt = await r.text();
  const m = txt.match(/\[([\s\S]*)\]/);
  if (!m) return [];
  const arr = JSON.parse(m[0]);
  return sliceLatestDay(arr.map((x) => ({
    t: Date.parse(`${String(x.d).replace(' ', 'T')}+08:00`),
    p: parseFloat(x.c),
  })));
}

async function etfMinutes(code) {
  const url = `https://push2his.eastmoney.com/api/qt/stock/trends2/get?secid=${secidOfCnEtf(code)}`
    + '&fields1=f1,f2,f3,f4,f5,f6,f7,f8&fields2=f51,f53&iscr=0&ndays=2';
  const r = await fetch(url, { headers: { Referer: 'https://quote.eastmoney.com/', 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(6000) });
  const j = await r.json();
  const trends = j?.data?.trends || [];
  return sliceLatestDay(trends.map((line) => {
    const f = line.split(',');
    return { t: Date.parse(`${f[0].replace(' ', 'T')}+08:00`), p: parseFloat(f[1]) };
  }));
}

async function bitgetMinutes(symbol) {
  const r = await fetch(`https://api.bitget.com/api/v2/mix/market/candles?symbol=${encodeURIComponent(symbol)}&productType=USDT-FUTURES&granularity=1m&limit=1000`, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(8000) });
  const j = await r.json();
  return (j?.data || []).map((x) => ({ t: +x[0], p: parseFloat(x[4]) }));
}

async function gateMinutes(contract) {
  const r = await fetch(`https://api.gateio.ws/api/v4/futures/usdt/candlesticks?contract=${encodeURIComponent(contract)}&interval=1m&limit=1000`, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(8000) });
  const rows = await r.json();
  if (!Array.isArray(rows)) return [];
  return rows.map((x) => ({ t: +x.t * 1000, p: parseFloat(x.c) }));
}

async function hlMinutes(coin) {
  const r = await fetch('https://api.hyperliquid.xyz/info', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': 'Mozilla/5.0' },
    body: JSON.stringify({ type: 'candleSnapshot', req: { coin, interval: '1m', startTime: Date.now() - 24 * 3600_000 } }),
    signal: AbortSignal.timeout(8000),
  });
  const rows = await r.json();
  if (!Array.isArray(rows)) return [];
  return rows.map((x) => ({ t: +x.t, p: parseFloat(x.c) }));
}

export async function crossMinline(kind, key) {
  const cacheKey = `${kind}_${key}`;
  const now = Date.now();
  const hit = minlineCache.get(cacheKey);
  if (hit && now - hit.at < MINLINE_TTL) return hit.data;

  let main = { name: key, points: [] };
  let etfCode = null;
  let etfName = null;
  let note = null;
  if (kind === 'futures') {
    const meta = [...CFFEX_INDEX, ...CFFEX_BONDS, ...DOMESTIC_COMMODITIES, ...GLOBAL_LEADERS]
      .find((x) => x.sym === key || x.code === `nf_${key}` || x.code === `hf_${key}`);
    main.name = meta?.name || key;
    etfCode = meta?.etfCode || null;
    etfName = meta?.etfName || null;
    if (meta && meta.code?.startsWith('hf_')) {
      note = '外盘期货无免费分钟线源，仅展示对标 ETF 分时';
    } else {
      main.points = await sinaFutMinutes(key).catch(() => []);
      if (!main.points.length) note = '该品种分钟线暂无数据（可能非交易时段）';
    }
  } else if (kind === 'crypto') {
    const spec = CRYPTO_INDEX_SPECS.find((x) => x.id === key);
    if (!spec) throw new Error('unknown crypto id');
    main.name = spec.name;
    etfCode = spec.etfCode;
    etfName = spec.etfName;
    // 三所并行取，取样本最多者（与雷达的「量能最深所」可能不同，同一指数永续各所价差极小）
    const results = await Promise.all([
      spec.bitgetKey ? bitgetMinutes(spec.bitgetKey).catch(() => []) : Promise.resolve([]),
      spec.gateKey ? gateMinutes(spec.gateKey).catch(() => []) : Promise.resolve([]),
      spec.hlKey ? hlMinutes(`xyz:${spec.hlKey}`).catch(() => []) : Promise.resolve([]),
    ]);
    results.sort((a, b) => b.length - a.length);
    main.points = results[0] || [];
    if (!main.points.length) note = '币圈永续分钟线暂不可用';
  } else if (kind === 'etf') {
    etfCode = key;
    main.points = await etfMinutes(key).catch(() => []);
    main.name = key;
  } else {
    throw new Error('bad kind');
  }

  let etf = null;
  if (etfCode) {
    const pts = await etfMinutes(etfCode).catch(() => []);
    etf = { code: etfCode, name: etfName || etfCode, points: pts };
  }

  const anchorTs = main.points[0]?.t || etf?.points?.[0]?.t || now - 3 * 3600_000;
  const data = { kind, key, anchorTs, main, etf, note };
  minlineCache.set(cacheKey, { at: now, data });
  return data;
}

// ---------------------------------------------------------------------------
// 币圈 7×24 急拉快速推送（2026-11-30 用户：要快速推送）
// 期指抢跑推送已在 alerts.js（仅交易日、仅期指）；币圈这条 7×24 线此前完全没有推送，
// 而夜盘/周末正是它的价值窗口。规则（全部 critical + 破静默直推，冷却防轰炸）：
//   ① 1分急拉 ≥+0.5% 或 3分急拉 ≥+1.0% → ⚡ 直推（2h 冷却/标的）
//   ② 24h 涨跌破 ±3% / ±5% → 直推（6h 冷却/标的/档位）
// 采样节奏：交易时段由 3s tick 喂（延迟 ≤3s）；收盘/周末由 startCryptoSurgeScheduler 15s 自驱喂
// （延迟 ≤15s）。push.js 的 dailyMax 上限与 30 分钟同文防重仍生效，双重防轰炸。
// ---------------------------------------------------------------------------
const cmPushCooldown = new Map(); // key → 上次推送 ts
const CM_COOLDOWN_SURGE = 2 * 3600_000;
const CM_COOLDOWN_TH = 6 * 3600_000;
export const cmPushLog = []; // 最近推送记录（环形，供 /api/crossmarket 展示）

function cmPushOnce(key, cooldownMs, fn) {
  const prev = cmPushCooldown.get(key) || 0;
  if (Date.now() - prev < cooldownMs) return Promise.resolve({ skipped: true, reason: 'cooldown' });
  cmPushCooldown.set(key, Date.now());
  return fn();
}

export async function pushCryptoSurges(data) {
  try {
    for (const c of data?.cryptoIndices || []) {
      const etfTxt = c.etfName ? `${c.etfName}(${c.etfCode})` : '';
      const s1 = c.surge1m, s3 = c.surge3m, pct = c.pct;
      const big1 = s1 != null && s1 >= 0.5;
      const big3 = s3 != null && s3 >= 1.0;
      if (big1 || big3) {
        const res = await cmPushOnce(`surge_${c.id}`, CM_COOLDOWN_SURGE, () => sendPush({
          title: `⚡ ${c.region} ${c.name} ${big1 ? '1分' : '3分'}急拉 ${big1 ? (s1 >= 0 ? '+' : '') + s1 : (s3 >= 0 ? '+' : '') + s3}%`,
          body: `现价 ${c.price} · 24h ${pct >= 0 ? '+' : ''}${pct}%${big3 ? ` · 3分 ${(s3 >= 0 ? '+' : '') + s3}%` : ''}\n→ 对标 ${etfTxt}（7×24 先行，开盘看补涨/回避）`,
          priority: 'critical',
          bypassQuiet: true,
        }));
        if (!res?.skipped) cmPushLog.push({ ts: Date.now(), id: c.id, title: `${c.name} 急拉`, ok: true });
        continue;
      }
      for (const th of [5, 3]) {
        if (pct != null && Math.abs(pct) >= th) {
          const res = await cmPushOnce(`th_${c.id}_${th}`, CM_COOLDOWN_TH, () => sendPush({
            title: `${pct > 0 ? '📈' : '📉'} ${c.region} ${c.name} 24h 破 ±${th}%`,
            body: `现价 ${c.price}（24h ${pct >= 0 ? '+' : ''}${pct}%）\n→ 对标 ${etfTxt}（${c.aMap || '7×24 联动'}）`,
            priority: 'critical',
            bypassQuiet: true,
          }));
          if (!res?.skipped) cmPushLog.push({ ts: Date.now(), id: c.id, title: `${c.name} 破±${th}%`, ok: true });
          break; // 只推最高档
        }
      }
    }
    while (cmPushLog.length > 10) cmPushLog.shift();
  } catch { /* 推送失败不影响雷达 */ }
}

// 收盘/周末的自驱采样调度：15s 一轮喂 surgeHist 并评估推送；交易时段 tick(3s) 已在喂，
// 本调度与缓存(3s)天然去重，无需判断时段。
let cmSurgeSchedulerStarted = false;
export function startCryptoSurgeScheduler() {
  if (cmSurgeSchedulerStarted) return;
  cmSurgeSchedulerStarted = true;
  setInterval(() => {
    buildCrossMarket().then(pushCryptoSurges).catch(() => {});
  }, 15_000).unref();
}
