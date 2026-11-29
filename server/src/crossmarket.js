// 跨市场领先雷达（2026-11-29）：A股股指期货/国债期货/大宗商品 + 境外先行 + 币圈7×24与港美A对标
// ---------------------------------------------------------------------------
// 核心价值：解决「期货/外盘/币圈已提前抢跑或封板，但只盯A股现货错过买点」的痛点。
//   1. 国内中金所四大股指期货（IM0/IC0/IF0/IH0）+ 现货指数实时对照 → 实算涨停/逼近涨停/封单手数/期现抢跑差(leadPct)/基差
//   2. 10年/30年国债期货（T0/TL0）→ 股债跷跷板资金流向先行信号
//   3. 境外先行（富时A50/恒指/纳指/标普/离岸人民币）+ 大宗商品主连（沪金/沪银/沪铜/碳酸锂/原油）→ 直指对应A股ETF
//   4. 币圈 7×24 风险偏好雷达（Hyperliquid 实时价/24h涨跌/资金费率/OI）+ 港股现货BTC/ETH ETF + 美股加密股 → 全球流动性温度计
//
// 数据源（全部零限流实测秒回）：
//   - 新浪 hq.sinajs.cn（nf_* 国内期货、s_sh* 现货指数、hf_* 外盘期货、fx_susdcnh 离岸人民币、hk* 港股ETF、gb_* 美股）
//   - Hyperliquid /info metaAndAssetCtxs（7×24 加密永续合约实时行情/费率/持仓）
// ---------------------------------------------------------------------------
import { fetchGBK } from './em.js';

const HEADERS_SINA = { Referer: 'https://finance.sina.com.cn/', 'User-Agent': 'Mozilla/5.0' };

const CFFEX_INDEX = [
  {
    sym: 'IM0', code: 'nf_IM0', short: 'IM', name: '中证1000期指',
    spotSym: 's_sh000852', spotCode: '000852', spotName: '中证1000',
    etfCode: '512100', etfName: '中证1000ETF', style: '小盘成长/微盘风向',
    limitPct: 10,
  },
  {
    sym: 'IC0', code: 'nf_IC0', short: 'IC', name: '中证500期指',
    spotSym: 's_sh000905', spotCode: '000905', spotName: '中证500',
    etfCode: '510500', etfName: '中证500ETF', style: '中盘成长/科技制造',
    limitPct: 10,
  },
  {
    sym: 'IF0', code: 'nf_IF0', short: 'IF', name: '沪深300期指',
    spotSym: 's_sh000300', spotCode: '000300', spotName: '沪深300',
    etfCode: '510300', etfName: '沪深300ETF', style: '核心宽基/机构权重',
    limitPct: 10,
  },
  {
    sym: 'IH0', code: 'nf_IH0', short: 'IH', name: '上证50期指',
    spotSym: 's_sh000016', spotCode: '000016', spotName: '上证50',
    etfCode: '510050', etfName: '上证50ETF', style: '大盘蓝筹/金融权重',
    limitPct: 10,
  },
];

const CFFEX_BONDS = [
  {
    sym: 'TL0', code: 'nf_TL0', short: 'TL', name: '30年国债期货',
    etfCode: '511090', etfName: '30年国债ETF', style: '超长债 · 急跌=资金冲股市',
    limitPct: 3.5,
  },
  {
    sym: 'T0', code: 'nf_T0', short: 'T', name: '10年国债期货',
    etfCode: '511260', etfName: '十年国债ETF', style: '利率锚 · 股债跷跷板',
    limitPct: 2,
  },
];

const DOMESTIC_COMMODITIES = [
  { sym: 'AU0', code: 'nf_AU0', name: '沪金连续', cat: '贵金属', etfCode: '518880', etfName: '黄金ETF', aMap: '黄金ETF / 黄金矿业股' },
  { sym: 'AG0', code: 'nf_AG0', name: '沪银连续', cat: '贵金属', etfCode: '518880', etfName: '黄金ETF', aMap: '贵金属弹性 / 有色白银' },
  { sym: 'CU0', code: 'nf_CU0', name: '沪铜连续', cat: '工业金属', etfCode: '512400', etfName: '有色金属ETF', aMap: '有色金属ETF / 紫金洛钼' },
  { sym: 'LC0', code: 'nf_LC0', name: '碳酸锂连续', cat: '新能源', etfCode: '159755', etfName: '电池ETF', aMap: '电池ETF / 新能源车ETF / 锂矿' },
  { sym: 'SC0', code: 'nf_SC0', name: '上海原油连续', cat: '能源', etfCode: '501018', etfName: '南方原油', aMap: '油气周期 / 三桶油 / 化工ETF' },
];

const GLOBAL_LEADERS = [
  { sym: 'CHA50CFD', code: 'hf_CHA50CFD', name: '富时中国A50', cat: 'A股境外', etfCode: '510300', etfName: '沪深300ETF', aMap: '9:00早盘+夜盘抢跑 · 外资A股定价' },
  { sym: 'HSI', code: 'hf_HSI', name: '恒生指数期货', cat: '港股先行', etfCode: '513130', etfName: '恒生科技ETF', aMap: '港股/中概/外资情绪同步共振' },
  { sym: 'NQ', code: 'hf_NQ', name: '纳斯达克期货', cat: '美股科技', etfCode: '513100', etfName: '纳指ETF', aMap: '纳指ETF / A股AI算力·光模块·科技' },
  { sym: 'ES', code: 'hf_ES', name: '标普500期货', cat: '美股大盘', etfCode: '513500', etfName: '标普500ETF', aMap: '全球权益风险偏好总锚' },
  { sym: 'GC', code: 'hf_GC', name: 'COMEX黄金', cat: '外盘大宗', etfCode: '518880', etfName: '黄金ETF', aMap: '国际金价 · 避险/美元流动性' },
  { sym: 'CL', code: 'hf_CL', name: 'WTI原油', cat: '外盘大宗', etfCode: '501018', etfName: '南方原油', aMap: '全球通胀/能源周期风向' },
  { sym: 'HG', code: 'hf_HG', name: '美铜(COMEX)', cat: '外盘大宗', etfCode: '512400', etfName: '有色金属ETF', aMap: '铜博士 · 全球经济复苏预期' },
];

const CRYPTO_COINS = [
  { sym: 'BTC', name: '比特币', role: '全球流动性/风险总锚', hkMap: '华夏比特币(03042)', usMap: 'IBIT / MSTR', aMap: '纳指ETF / 科技成长风险偏好（周末先行）' },
  { sym: 'ETH', name: '以太坊', role: '加密科技/公链龙头', hkMap: '华夏以太币(03046)', usMap: 'COIN / ETHA', aMap: 'AI应用 / 金融科技 / 数字货币概念' },
  { sym: 'SOL', name: 'Solana', role: '高弹性成长风向', hkMap: '—', usMap: 'COIN / HOOD', aMap: '高Beta题材弹性温度计' },
  { sym: 'BNB', name: 'BNB', role: '交易所生态基准', hkMap: '—', usMap: 'COIN', aMap: '加密市场成交活跃度' },
  { sym: 'DOGE', name: '狗狗币', role: '全球散户狂热指标', hkMap: '—', usMap: 'TSLA / HOOD', aMap: '极端风险偏好 / 题材情绪温度' },
  { sym: 'HYPE', name: 'Hyperliquid', role: '链上衍生品龙头', hkMap: '—', usMap: 'COIN / HOOD', aMap: '链上杠杆活跃度风向' },
];

const CRYPTO_PROXIES = [
  { listKey: 'hk03042', market: '港股ETF', code: '03042.HK', name: '华夏比特币', mapTo: 'BTC 现货 (亚洲交易时段)' },
  { listKey: 'hk03046', market: '港股ETF', code: '03046.HK', name: '华夏以太币', mapTo: 'ETH 现货 (亚洲交易时段)' },
  { listKey: 'hk03008', market: '港股ETF', code: '03008.HK', name: '博时比特币', mapTo: 'BTC 现货' },
  { listKey: 'gb_ibit', market: '美股ETF', code: 'IBIT', name: '贝莱德BTC ETF', mapTo: '机构比特币资金流向' },
  { listKey: 'gb_mstr', market: '美股', code: 'MSTR', name: 'MicroStrategy', mapTo: '杠杆比特币多头标杆' },
  { listKey: 'gb_coin', market: '美股', code: 'COIN', name: 'Coinbase', mapTo: '合规加密交易所龙头' },
  { listKey: 'gb_kweb', market: '美股中概', code: 'KWEB', name: '中概互联ETF', mapTo: '对应 A股/港股 513050 中概互联' },
];

const r2 = (v) => (Number.isFinite(v) ? +v.toFixed(2) : null);
const r3 = (v) => (Number.isFinite(v) ? +v.toFixed(3) : null);

/** 解析新浪 CFFEX 金融期货（nf_IM0/IC0/IF0/IH0/T0/TL0） */
function parseCffex(raw, meta) {
  if (!raw) return null;
  const f = raw.split(',');
  if (f.length < 38) return null;
  const open = parseFloat(f[0]);
  const high = parseFloat(f[1]);
  const low = parseFloat(f[2]);
  const price = parseFloat(f[3]);
  const vol = parseInt(f[4], 10) || 0;
  const oi = parseFloat(f[6]) || 0;
  const limitUp = parseFloat(f[9]) || null;
  const limitDown = parseFloat(f[10]) || null;
  const prevClose = parseFloat(f[13]) || null;
  const prevSettle = parseFloat(f[14]) || null;
  const prevOi = parseFloat(f[15]) || null;
  const bid1 = parseFloat(f[16]) || null;
  const bid1Vol = parseInt(f[17], 10) || 0;
  const ask1 = parseFloat(f[26]) || null;
  const ask1Vol = parseInt(f[27], 10) || 0;
  const date = f[36] || null;
  const time = f[37] || null;
  const avgPrice = parseFloat(f[48]) || null;

  const base = prevSettle > 0 ? prevSettle : prevClose;
  if (!(price > 0) || !(base > 0)) return null;
  const pct = +(((price - base) / base) * 100).toFixed(2);
  const change = +(price - base).toFixed(3);
  const oiChg = prevOi > 0 ? Math.round(oi - prevOi) : null;

  // 涨跌停精确判定：中金所按昨结算价 ±10%（股指）/ ±2~3.5%（国债）
  const distToUp = limitUp > 0 ? +(((limitUp - price) / base) * 100).toFixed(2) : null;
  const distToDown = limitDown > 0 ? +(((price - limitDown) / base) * 100).toFixed(2) : null;
  const isLimitUp = !!(limitUp > 0 && (price >= limitUp - 0.05 || (distToUp != null && distToUp <= 0.05)) && (ask1Vol === 0 || !ask1));
  const isTouchLimitUp = !!(limitUp > 0 && high >= limitUp - 0.05);
  const isNearLimitUp = !isLimitUp && ((distToUp != null && distToUp <= 1.5) || (meta.limitPct >= 10 && pct >= 7));
  const isLimitDown = !!(limitDown > 0 && (price <= limitDown + 0.05 || (distToDown != null && distToDown <= 0.05)) && (bid1Vol === 0 || !bid1));
  const isNearLimitDown = !isLimitDown && ((distToDown != null && distToDown <= 1.5) || (meta.limitPct >= 10 && pct <= -7));

  return {
    ...meta,
    price,
    open: open || null,
    high: high || null,
    low: low || null,
    prevClose,
    prevSettle,
    avgPrice,
    pct,
    change,
    vol,
    oi: Math.round(oi),
    oiChg,
    limitUp,
    limitDown,
    distToUp,
    distToDown,
    isLimitUp,
    isTouchLimitUp,
    isNearLimitUp,
    isLimitDown,
    isNearLimitDown,
    sealLots: isLimitUp ? bid1Vol : (isLimitDown ? ask1Vol : 0),
    date,
    time,
  };
}

/** 解析新浪国内商品期货（nf_AU0/AG0/CU0/LC0/SC0） */
function parseCommodity(raw, meta) {
  if (!raw) return null;
  const f = raw.split(',');
  if (f.length < 18) return null;
  const open = parseFloat(f[2]);
  const high = parseFloat(f[3]);
  const low = parseFloat(f[4]);
  const prevClose = parseFloat(f[5]) || null;
  const price = parseFloat(f[8]);
  const prevSettle = parseFloat(f[10]) || null;
  const oi = parseFloat(f[13]) || 0;
  const vol = parseInt(f[14], 10) || 0;
  const date = f[17] || null;
  const tRaw = String(f[1] || '');
  const time = tRaw.length === 6 ? `${tRaw.slice(0, 2)}:${tRaw.slice(2, 4)}:${tRaw.slice(4, 6)}` : tRaw || null;
  const base = prevSettle > 0 ? prevSettle : prevClose;
  if (!(price > 0) || !(base > 0)) return null;
  return {
    ...meta,
    price,
    open: open || null,
    high: high || null,
    low: low || null,
    prevSettle: base,
    pct: +(((price - base) / base) * 100).toFixed(2),
    change: +(price - base).toFixed(2),
    vol,
    oi: Math.round(oi),
    date,
    time,
  };
}

/** 解析新浪外盘期货（hf_*） */
function parseGlobalFuture(raw, meta) {
  if (!raw) return null;
  const f = raw.split(',');
  if (f.length < 9) return null;
  const price = parseFloat(f[0]);
  const high = parseFloat(f[4]) || null;
  const low = parseFloat(f[5]) || null;
  const time = f[6] || null;
  const prev = parseFloat(f[7]) || null;
  const date = f[12] || null;
  if (!(price > 0)) return null;
  const pct = prev > 0 ? +(((price - prev) / prev) * 100).toFixed(2) : 0;
  return {
    ...meta,
    price,
    high,
    low,
    prevClose: prev,
    pct,
    change: prev > 0 ? +(price - prev).toFixed(2) : null,
    date,
    time,
  };
}

/** 解析新浪现货指数简要（s_sh000852 等） */
function parseSpotBrief(raw) {
  if (!raw) return null;
  const f = raw.split(',');
  if (f.length < 4) return null;
  const price = parseFloat(f[1]);
  const change = parseFloat(f[2]);
  const pct = parseFloat(f[3]);
  if (!(price > 0) || !Number.isFinite(pct)) return null;
  return { name: f[0], price, change, pct };
}

/** 解析离岸人民币（fx_susdcnh） */
function parseFx(raw) {
  if (!raw) return null;
  const f = raw.split(',');
  if (f.length < 12) return null;
  const price = parseFloat(f[1]);
  const prev = parseFloat(f[5]) || parseFloat(f[3]);
  const pct = parseFloat(f[10]);
  if (!(price > 0)) return null;
  const calcPct = Number.isFinite(pct) ? +pct.toFixed(2) : (prev > 0 ? +(((price - prev) / prev) * 100).toFixed(2) : 0);
  // 注意：USDCNH 下跌 = 人民币升值（利好A股外资流入），上涨 = 人民币贬值（压制A股）
  const direction = calcPct <= -0.25 ? '人民币走强 · 利好外资流入' : calcPct >= 0.25 ? '人民币走弱 · 压制北向情绪' : '汇率平稳';
  return {
    code: 'fx_susdcnh',
    name: '离岸人民币(USDCNH)',
    cat: '汇率锚',
    price: +price.toFixed(4),
    pct: calcPct,
    direction,
    etfCode: '510300',
    etfName: '外资/核心资产',
    aMap: direction,
    date: f[17] || null,
    time: f[0] || null,
  };
}

/** 解析港股ETF / 美股代理 */
function parseProxy(raw, meta) {
  if (!raw) return null;
  const f = raw.split(',');
  if (meta.listKey.startsWith('hk')) {
    if (f.length < 10) return null;
    const price = parseFloat(f[6]);
    const pct = parseFloat(f[8]);
    if (!(price > 0)) return null;
    return { ...meta, price, pct: Number.isFinite(pct) ? +pct.toFixed(2) : 0, time: `${f[17] || ''} ${f[18] || ''}`.trim() };
  }
  if (meta.listKey.startsWith('gb_')) {
    if (f.length < 4) return null;
    const price = parseFloat(f[1]);
    const pct = parseFloat(f[2]);
    const extPrice = parseFloat(f[21]);
    const extPct = parseFloat(f[22]);
    if (!(price > 0)) return null;
    return {
      ...meta,
      price,
      pct: Number.isFinite(pct) ? +pct.toFixed(2) : 0,
      extPrice: extPrice > 0 ? extPrice : null,
      extPct: Number.isFinite(extPct) ? +extPct.toFixed(2) : null,
      time: f[3] || null,
    };
  }
  return null;
}

/** 从 Hyperliquid 拉取 7×24 主流币实时行情、资金费率与持仓量 */
async function fetchCryptoHL() {
  try {
    const r = await fetch('https://api.hyperliquid.xyz/info', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'Mozilla/5.0' },
      body: JSON.stringify({ type: 'metaAndAssetCtxs' }),
      signal: AbortSignal.timeout(5500),
    });
    if (!r.ok) return [];
    const j = await r.json();
    const u = j?.[0]?.universe || [];
    const ctx = j?.[1] || [];
    const map = new Map();
    for (let i = 0; i < u.length; i++) {
      const sym = String(u[i]?.name || '').toUpperCase();
      const c = ctx[i];
      if (!sym || !c) continue;
      const mark = parseFloat(c.markPx || c.midPx || c.oraclePx);
      const prev = parseFloat(c.prevDayPx);
      if (!(mark > 0)) continue;
      const pct24h = prev > 0 ? +(((mark - prev) / prev) * 100).toFixed(2) : 0;
      const fundingHr = parseFloat(c.funding); // HL 为 1 小时费率
      const fundingAnn = Number.isFinite(fundingHr) ? +(fundingHr * 24 * 365 * 100).toFixed(1) : null;
      const oiUsd = Number.isFinite(parseFloat(c.openInterest)) ? +(parseFloat(c.openInterest) * mark / 1e8).toFixed(2) : null; // 亿美元
      const volUsd = Number.isFinite(parseFloat(c.dayNtlVlm)) ? +(parseFloat(c.dayNtlVlm) / 1e8).toFixed(2) : null;
      map.set(sym, { mark, prev24h: prev || null, pct24h, fundingAnn, oiYiUsd: oiUsd, volYiUsd: volUsd });
    }
    return CRYPTO_COINS.map((meta) => {
      const d = map.get(meta.sym);
      if (!d) return null;
      const crowdTag = d.fundingAnn != null
        ? (d.fundingAnn >= 35 ? '🔥 多头过热' : d.fundingAnn <= -10 ? '❄️ 空头拥挤' : '⚖️ 费率中性')
        : '—';
      return {
        ...meta,
        price: d.mark >= 100 ? +d.mark.toFixed(1) : d.mark >= 1 ? +d.mark.toFixed(3) : +d.mark.toFixed(5),
        prev24h: d.prev24h,
        pct24h: d.pct24h,
        fundingAnn: d.fundingAnn,
        crowdTag,
        oiYiUsd: d.oiYiUsd,
        volYiUsd: d.volYiUsd,
      };
    }).filter(Boolean);
  } catch {
    return [];
  }
}

/** 给每个股指期货生成具体的盘中操作信号 */
function enrichIndexFuture(item, spot) {
  const spotPrice = spot?.price ?? null;
  const spotPct = spot?.pct ?? null;
  const leadPct = spotPct != null ? +(item.pct - spotPct).toFixed(2) : null;
  const basis = spotPrice != null ? +(item.price - spotPrice).toFixed(1) : null;
  const basisPct = spotPrice > 0 ? +(((item.price - spotPrice) / spotPrice) * 100).toFixed(2) : null;

  let level = 'normal'; // limit_up | hot | lead | warn | limit_down | normal
  let tag = '跟随现货';
  let action = `期现基本同步（${item.etfName} ${item.etfCode} 按正常节奏观察）`;

  if (item.isLimitUp) {
    level = 'limit_up';
    tag = `🔥 封死涨停${item.sealLots ? ` (${item.sealLots}手)` : ''}`;
    action = `期货已封死 +${item.pct}% 涨停${leadPct != null && leadPct > 0 ? `，领先现货 +${leadPct}%` : ''}！对应 ${item.etfName}(${item.etfCode}) 及${item.style}存在强补涨/跟涨催化，午后/盘中回踩分时均线可直接买入`;
  } else if (item.isNearLimitUp) {
    level = 'hot';
    tag = `🚀 逼近涨停 (+${item.pct}%)`;
    action = `距涨停仅 ${item.distToUp ?? '?'}%${leadPct != null && leadPct >= 0.8 ? `，领先现货 +${leadPct}%` : ''}，多头资金抢筹极强，优先盯 ${item.etfName}(${item.etfCode}) 与对应成分龙头低吸/顺势介入`;
  } else if (item.isLimitDown) {
    level = 'limit_down';
    tag = `💥 封死跌停${item.sealLots ? ` (${item.sealLots}手)` : ''}`;
    action = `期货封死跌停，极端恐慌杀跌！严禁抄底 ${item.etfName}(${item.etfCode}) 及对应小盘/权重，管住手防守`;
  } else if (item.isNearLimitDown) {
    level = 'warn';
    tag = `🚨 逼近跌停 (${item.pct}%)`;
    action = `期货加速杀跌领先现货，立刻停止开新仓并检查对应风格仓位止损`;
  } else if (leadPct != null && leadPct >= 1.2 && item.pct >= 1.5) {
    level = 'lead';
    tag = `⚡ 抢跑领先 +${leadPct}%`;
    action = `期货涨幅(+${item.pct}%)明显强于现货(+${spotPct}%)，资金借期指提前抢跑，关注 ${item.etfName}(${item.etfCode}) 补涨机会`;
  } else if (leadPct != null && leadPct <= -1.2 && item.pct <= -1.0) {
    level = 'warn';
    tag = `⚠ 期货领跌 ${leadPct}%`;
    action = `期货弱于现货（贴水扩大），警惕现货补跌风险，${item.etfName}(${item.etfCode}) 暂不追高`;
  } else if (item.pct >= 2.0) {
    level = 'lead';
    tag = `📈 强势拉升 +${item.pct}%`;
    action = `期货单边走强，${item.etfName}(${item.etfCode}) 顺势偏多，等分时回踩不破均价线介入`;
  } else if (item.pct <= -2.0) {
    level = 'warn';
    tag = `📉 明显承压 ${item.pct}%`;
    action = `期货偏弱，${item.etfName}(${item.etfCode}) 控仓观望`;
  }

  return {
    ...item,
    spotPrice,
    spotPct,
    leadPct,
    basis,
    basisPct,
    level,
    tag,
    action,
  };
}

let cache = { at: 0, data: null };
let stripCache = { at: 0, data: null };

/**
 * 极速轻量版（供 state.js 每轮 tick 挂载到顶部条与 alerts.js 预警用，单次请求 <150ms，8s 缓存）
 */
export async function fetchFuturesStrip(force = false) {
  if (!force && stripCache.data && Date.now() - stripCache.at < 8_000) return stripCache.data;
  try {
    const list = [
      ...CFFEX_INDEX.map((x) => x.code),
      ...CFFEX_INDEX.map((x) => x.spotSym),
      'nf_TL0', 'hf_CHA50CFD', 'hf_NQ',
    ].join(',');
    const [txt, cryptoRows] = await Promise.all([
      fetchGBK(`https://hq.sinajs.cn/list=${list}`, HEADERS_SINA, 5000),
      fetchCryptoHL(),
    ]);
    const rawMap = new Map();
    for (const m of txt.matchAll(/hq_str_([a-zA-Z0-9_]+)="([^"]*)"/g)) {
      rawMap.set(m[1], m[2]);
    }

    const cffex = CFFEX_INDEX.map((meta) => {
      const parsed = parseCffex(rawMap.get(meta.code), meta);
      if (!parsed) return null;
      const spot = parseSpotBrief(rawMap.get(meta.spotSym));
      return enrichIndexFuture(parsed, spot);
    }).filter(Boolean);

    const tl = parseCffex(rawMap.get('nf_TL0'), CFFEX_BONDS[0]);
    const a50 = parseGlobalFuture(rawMap.get('hf_CHA50CFD'), GLOBAL_LEADERS[0]);
    const nq = parseGlobalFuture(rawMap.get('hf_NQ'), GLOBAL_LEADERS[2]);
    const btc = cryptoRows.find((c) => c.sym === 'BTC') || null;

    const out = {
      updatedAt: Date.now(),
      cffex,
      tl: tl ? { code: tl.code, short: 'TL30Y', name: '30年国债', price: tl.price, pct: tl.pct } : null,
      a50: a50 ? { code: a50.code, short: 'A50', name: '富时A50', price: a50.price, pct: a50.pct } : null,
      nq: nq ? { code: nq.code, short: 'NQ', name: '纳指期货', price: nq.price, pct: nq.pct } : null,
      btc: btc ? { code: 'BTC', short: 'BTC', name: '比特币', price: btc.price, pct: btc.pct24h, crowdTag: btc.crowdTag } : null,
    };
    stripCache = { at: Date.now(), data: out };
    return out;
  } catch {
    return stripCache.data;
  }
}

/**
 * 完整版跨市场领先雷达（/api/crossmarket）
 */
export async function buildCrossMarket(force = false) {
  if (!force && cache.data && Date.now() - cache.at < 8_000) return cache.data;

  const sinaList = [
    ...CFFEX_INDEX.map((x) => x.code),
    ...CFFEX_INDEX.map((x) => x.spotSym),
    ...CFFEX_BONDS.map((x) => x.code),
    ...DOMESTIC_COMMODITIES.map((x) => x.code),
    ...GLOBAL_LEADERS.map((x) => x.code),
    'fx_susdcnh',
    ...CRYPTO_PROXIES.map((x) => x.listKey),
  ].join(',');

  const [sinaTxt, cryptoCoins] = await Promise.all([
    fetchGBK(`https://hq.sinajs.cn/list=${sinaList}`, HEADERS_SINA, 6500).catch(() => ''),
    fetchCryptoHL(),
  ]);

  const rawMap = new Map();
  for (const m of sinaTxt.matchAll(/hq_str_([a-zA-Z0-9_]+)="([^"]*)"/g)) {
    rawMap.set(m[1], m[2]);
  }

  // 1. 国内股指期货（含现货对比 & 抢跑差 & 涨停封单）
  const indexFutures = CFFEX_INDEX.map((meta) => {
    const parsed = parseCffex(rawMap.get(meta.code), meta);
    if (!parsed) return null;
    const spot = parseSpotBrief(rawMap.get(meta.spotSym));
    return enrichIndexFuture(parsed, spot);
  }).filter(Boolean);

  // 2. 国债期货（股债跷跷板）
  const bondFutures = CFFEX_BONDS.map((meta) => {
    const parsed = parseCffex(rawMap.get(meta.code), meta);
    if (!parsed) return null;
    const equityHint = parsed.pct <= -0.35
      ? '🔥 长债明显下跌：资金流出债市冲向股市（风险偏好升温）'
      : parsed.pct >= 0.35
        ? '🛡 长债明显走强：避险资金流入债市（股市风险偏好偏弱）'
        : '⚖️ 债市平稳：无明显股债跷跷板极端异动';
    return { ...parsed, equityHint };
  }).filter(Boolean);

  // 3. 境外先行 + 汇率
  const globalFutures = GLOBAL_LEADERS.map((meta) => parseGlobalFuture(rawMap.get(meta.code), meta)).filter(Boolean);
  const fxCnh = parseFx(rawMap.get('fx_susdcnh'));

  // 4. 国内大宗商品期货
  const commodities = DOMESTIC_COMMODITIES.map((meta) => parseCommodity(rawMap.get(meta.code), meta)).filter(Boolean);

  // 5. 币圈港美股对标
  const cryptoProxies = CRYPTO_PROXIES.map((meta) => parseProxy(rawMap.get(meta.listKey), meta)).filter(Boolean);

  // 6. 综合跨市场领先信号判定（顶部一眼看懂该不该买、买什么）
  const alerts = [];
  const limitUps = indexFutures.filter((x) => x.isLimitUp);
  const nearUps = indexFutures.filter((x) => x.isNearLimitUp);
  const leaders = indexFutures.filter((x) => !x.isLimitUp && !x.isNearLimitUp && x.leadPct != null && x.leadPct >= 1.2 && x.pct >= 1.5);
  const limitDowns = indexFutures.filter((x) => x.isLimitDown || x.isNearLimitDown);

  if (limitUps.length) {
    alerts.push({
      level: 'hot',
      title: `🔥 期指提前封死涨停：${limitUps.map((x) => `${x.short}(+${x.pct}%${x.sealLots ? `·封${x.sealLots}手` : ''}${x.leadPct != null ? `·领先现货+${x.leadPct}%` : ''})`).join(' / ')}`,
      action: `期货资金已给出明确单边逼空信号！重点关注对应现货ETF：${limitUps.map((x) => `${x.etfName}(${x.etfCode})`).join('、')}，盘中/午后回踩分时均线可果断上车。`,
    });
  } else if (nearUps.length) {
    alerts.push({
      level: 'hot',
      title: `🚀 期指逼近涨停：${nearUps.map((x) => `${x.short}(+${x.pct}%)`).join(' / ')}`,
      action: `多头抢筹强势，盯紧 ${nearUps.map((x) => `${x.etfName}(${x.etfCode})`).join('、')} 及同风格龙头顺势机会。`,
    });
  } else if (leaders.length) {
    alerts.push({
      level: 'lead',
      title: `⚡ 期指抢跑领先现货：${leaders.map((x) => `${x.short}(期+${x.pct}% vs 现+${x.spotPct}%, 领先+${x.leadPct}%)`).join(' / ')}`,
      action: `期货涨幅显著快于现货，${leaders.map((x) => `${x.etfName}(${x.etfCode})`).join('、')} 具备补涨弹性。`,
    });
  }
  if (limitDowns.length) {
    alerts.push({
      level: 'danger',
      title: `🚨 期指极端杀跌预警：${limitDowns.map((x) => `${x.short}(${x.pct}%)`).join(' / ')}`,
      action: `期货已率先砸盘，严禁逆势抄底，先避险观望。`,
    });
  }

  // 大小盘风格分化（IM vs IH）
  const im = indexFutures.find((x) => x.short === 'IM');
  const ih = indexFutures.find((x) => x.short === 'IH');
  let styleSpread = null;
  if (im && ih) {
    const diff = +(im.pct - ih.pct).toFixed(2);
    styleSpread = {
      imPct: im.pct,
      ihPct: ih.pct,
      diff,
      verdict: diff >= 1.5
        ? `小盘强于大盘 +${diff}%（成长/题材/中证1000占优）`
        : diff <= -1.5
          ? `大盘强于小盘 +${Math.abs(diff)}%（权重/红利/上证50占优）`
          : `大小盘均衡（差值 ${diff > 0 ? '+' : ''}${diff}%）`,
    };
  }

  // 币圈风险偏好温度
  const btc = cryptoCoins.find((c) => c.sym === 'BTC');
  const eth = cryptoCoins.find((c) => c.sym === 'ETH');
  const sol = cryptoCoins.find((c) => c.sym === 'SOL');
  let cryptoSummary = '币圈行情暂未加载';
  if (btc) {
    const p = btc.pct24h;
    if (p >= 3.5) cryptoSummary = `🔥 币圈风险偏好飙升：BTC ${p > 0 ? '+' : ''}${p}% ($${btc.price})${sol ? ` · SOL ${sol.pct24h > 0 ? '+' : ''}${sol.pct24h}%` : ''}，全球流动性偏好转强，利好纳指/科技成长开盘情绪`;
    else if (p <= -3.5) cryptoSummary = `⚠️ 币圈避险杀跌：BTC ${p}% ($${btc.price})${eth ? ` · ETH ${eth.pct24h}%` : ''}，全球高Beta风险资产承压，警惕美股科技与A股高弹性成长开盘承压`;
    else cryptoSummary = `⚖️ 币圈平稳震荡：BTC ${p > 0 ? '+' : ''}${p}% ($${btc.price}) · 资金费率 ${btc.fundingAnn ?? '—'}%（${btc.crowdTag}），全球风险情绪中性`;
  }

  const tl = bondFutures.find((b) => b.short === 'TL');
  const a50 = globalFutures.find((g) => g.sym === 'CHA50CFD');
  const headline = alerts[0]
    ? `${alerts[0].title} —— ${alerts[0].action}`
    : `期指与外盘运行平稳${im ? `（IM ${im.pct > 0 ? '+' : ''}${im.pct}%` : ''}${ih ? ` · IH ${ih.pct > 0 ? '+' : ''}${ih.pct}%` : ''}${a50 ? ` · A50 ${a50.pct > 0 ? '+' : ''}${a50.pct}%` : ''}${btc ? ` · BTC ${btc.pct24h > 0 ? '+' : ''}${btc.pct24h}%` : ''}），暂无极端抢跑/涨停异动。`;

  const out = {
    updatedAt: Date.now(),
    headline,
    alerts,
    styleSpread,
    indexFutures,
    bondFutures,
    globalFutures,
    fxCnh,
    commodities,
    crypto: {
      summary: cryptoSummary,
      coins: cryptoCoins,
      proxies: cryptoProxies,
    },
    tlNote: tl?.equityHint || null,
    note: 'A股期指按中金所标准「昨结算价」计算涨跌幅与涨跌停板；期现抢跑差 = 期货涨幅 − 现货涨幅。期货盘中往往提前 5~30 分钟反映大资金方向，触及/封死涨停或抢跑 ≥+1.5% 时对对应 ETF 有显著先行参考。',
  };

  cache = { at: Date.now(), data: out };
  // 顺手更新轻量缓存
  stripCache = {
    at: Date.now(),
    data: {
      updatedAt: out.updatedAt,
      cffex: indexFutures,
      tl: tl ? { code: tl.code, short: 'TL30Y', name: '30年国债', price: tl.price, pct: tl.pct } : null,
      a50: a50 ? { code: a50.code, short: 'A50', name: '富时A50', price: a50.price, pct: a50.pct } : null,
      nq: (() => { const n = globalFutures.find((g) => g.sym === 'NQ'); return n ? { code: n.code, short: 'NQ', name: '纳指期货', price: n.price, pct: n.pct } : null; })(),
      btc: btc ? { code: 'BTC', short: 'BTC', name: '比特币', price: btc.price, pct: btc.pct24h, crowdTag: btc.crowdTag } : null,
    },
  };
  return out;
}
