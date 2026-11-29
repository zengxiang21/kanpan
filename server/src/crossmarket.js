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

// 币圈 7×24 股指永续（USDT/USDC）：美国 / 韩国 / 亚太 —— 周末与盘前领先定价，大A开盘常跟随
const CRYPTO_INDEX_SPECS = [
  // 韩国（亚太科技/半导体先行，A股开盘高度联动）
  { id: 'EWY', region: '🇰🇷 韩国', name: '韩国ETF永续(EWY)', gateKey: 'EWY_USDT', hlKey: 'EWY', etfCode: '588200', etfName: '科创芯片ETF', aMap: '亚太成长/半导体总风向 · 大A常跟韩国强弱' },
  { id: 'KR200', region: '🇰🇷 韩国', name: '韩国KOSPI200永续', gateKey: null, hlKey: 'KR200', etfCode: '512100', etfName: '中证1000ETF', aMap: '韩国大盘200指数 · 亚太权益风险情绪锚' },
  { id: 'KORU', region: '🇰🇷 韩国', name: '3倍做多韩国(KORU)', gateKey: null, hlKey: 'KORU', etfCode: '588200', etfName: '科创芯片ETF', aMap: '韩国3倍杠杆放大器 · 暴涨暴跌看亚太情绪' },
  { id: 'SKHX', region: '🇰🇷 韩国', name: 'SK海力士永续(HBM)', gateKey: null, hlKey: 'SKHX', etfCode: '512480', etfName: '半导体ETF', aMap: '全球存储/HBM核心锚 · 映射A股存储与半导体' },
  { id: 'SMSN', region: '🇰🇷 韩国', name: '三星电子永续', gateKey: null, hlKey: 'SMSN', etfCode: '512480', etfName: '半导体ETF', aMap: '韩国最大权重 · 存储芯片/消费电子风向' },
  // 美国（全球权益/科技总锚）
  { id: 'NAS100', region: '🇺🇸 美国', name: '纳指100永续(US100)', gateKey: 'NAS100_USDT', hlKey: 'XYZ100', etfCode: '513100', etfName: '纳指ETF', aMap: '纳指100 7×24 实时定价 · A股科技/算力总锚' },
  { id: 'QQQ', region: '🇺🇸 美国', name: '纳指QQQ永续(USDT)', gateKey: 'QQQ_USDT', hlKey: null, etfCode: '515050', etfName: '5G通信ETF', aMap: 'Gate USDT高流动性纳指代理 · 科技成长风向' },
  { id: 'SP500', region: '🇺🇸 美国', name: '标普500永续(US500)', gateKey: 'SPY_USDT', hlKey: 'SP500', etfCode: '513500', etfName: '标普500ETF', aMap: '标普500 7×24 · 全球外资权益总风险偏好' },
  { id: 'SOXL', region: '🇺🇸 美国', name: '3倍半导体永续(SOXL)', gateKey: 'SOXL_USDT', hlKey: 'SOXL', etfCode: '588200', etfName: '科创芯片ETF', aMap: '日成交过亿美元 · 直指A股半导体/科创芯片弹性' },
  { id: 'TQQQ', region: '🇺🇸 美国', name: '3倍纳指永续(TQQQ)', gateKey: 'TQQQX_USDT', hlKey: 'TQQQ', etfCode: '588000', etfName: '科创50ETF', aMap: '美股科技3倍弹性温度计 · 对应科创50成长' },
  // 亚太对照（日本 / 香港）
  { id: 'JP225', region: '🇯🇵 日本', name: '日经225永续(JP225)', gateKey: null, hlKey: 'JP225', etfCode: '510300', etfName: '沪深300ETF', aMap: '亚太外资资金流向对照' },
  { id: 'HK50', region: '🇭🇰 港股', name: '恒生50永续(HK50)', gateKey: 'HK50_USDT', hlKey: null, etfCode: '513130', etfName: '恒生科技ETF', aMap: '港股7×24先行代理 · 映射恒生科技与中概' },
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

/** 拉取币圈 7×24 股指永续（Hyperliquid xyz + Gate USDT 永续，优先取成交额更深/有报价的合约） */
async function fetchCryptoIndexPerps() {
  const [hlRes, gateRes] = await Promise.all([
    fetch('https://api.hyperliquid.xyz/info', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'Mozilla/5.0' },
      body: JSON.stringify({ type: 'metaAndAssetCtxs', dex: 'xyz' }),
      signal: AbortSignal.timeout(5500),
    }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
    fetch('https://api.gateio.ws/api/v4/futures/usdt/tickers', {
      headers: { 'User-Agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(5500),
    }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
  ]);

  const hlMap = new Map();
  if (hlRes) {
    const u = hlRes?.[0]?.universe || [];
    const ctx = hlRes?.[1] || [];
    for (let i = 0; i < u.length; i++) {
      const raw = String(u[i]?.name || '');
      const sym = (raw.includes(':') ? raw.split(':')[1] : raw).toUpperCase();
      const c = ctx[i] || {};
      const mark = parseFloat(c.markPx || c.midPx || c.oraclePx);
      const prev = parseFloat(c.prevDayPx);
      const vlm = parseFloat(c.dayNtlVlm || 0);
      if (mark > 0) {
        const pct = prev > 0 ? +(((mark - prev) / prev) * 100).toFixed(2) : 0;
        hlMap.set(sym, { price: mark, pct, vlmUsd: Math.round(vlm), src: 'HL·USDC永续', contract: `xyz:${sym}` });
      }
    }
  }

  const gateMap = new Map();
  if (Array.isArray(gateRes)) {
    for (const g of gateRes) {
      const c = String(g?.contract || '').toUpperCase();
      const mark = parseFloat(g.last || g.mark_price);
      const pct = parseFloat(g.change_percentage);
      const vlm = parseFloat(g.volume_24h_settle || g.volume_24h_quote || 0);
      if (c && mark > 0) {
        gateMap.set(c, { price: mark, pct: Number.isFinite(pct) ? +pct.toFixed(2) : 0, vlmUsd: Math.round(vlm), src: 'Gate·USDT永续', contract: c });
      }
    }
  }

  const rows = [];
  for (const spec of CRYPTO_INDEX_SPECS) {
    const g = spec.gateKey ? gateMap.get(spec.gateKey) : null;
    const h = spec.hlKey ? hlMap.get(spec.hlKey) : null;
    // 优先取成交额更深者（若均有效则保留主源 + 备注双源）
    let picked = null;
    if (g && h) picked = (g.vlmUsd || 0) >= (h.vlmUsd || 0) ? g : h;
    else picked = g || h;
    if (!picked) continue;
    rows.push({
      id: spec.id,
      region: spec.region,
      name: spec.name,
      contract: picked.contract,
      source: picked.src,
      price: picked.price >= 100 ? +picked.price.toFixed(2) : +picked.price.toFixed(3),
      pct: picked.pct,
      vlmWanUsd: +(picked.vlmUsd / 1e4).toFixed(1), // 万美元
      etfCode: spec.etfCode,
      etfName: spec.etfName,
      aMap: spec.aMap,
      altPrice: g && h ? (picked === g ? h.price : g.price) : null,
      altPct: g && h ? (picked === g ? h.pct : g.pct) : null,
      altSrc: g && h ? (picked === g ? h.src : g.src) : null,
    });
  }
  return rows;
}

/**
 * 统一期货/外盘/大宗/币圈股指USDT异动识别 → 直接输出「第一时间对标买啥(ETF)」结构化清单
 */
function buildAnomalyEtfPlan({ indexFutures = [], bondFutures = [], globalFutures = [], commodities = [], cryptoCoins = [], cryptoIndices = [] }) {
  const picks = [];
  const pushPick = (p) => picks.push(p);

  // 1) 国内四大股指期货（最高优先级：盘中提前涨跌停 / 抢跑现货）
  for (const f of indexFutures) {
    const leadTxt = f.leadPct != null ? `领先现货 ${f.leadPct >= 0 ? '+' : ''}${f.leadPct}%` : '';
    if (f.isLimitUp) {
      pushPick({
        priority: 0,
        dir: 'buy',
        dirLabel: '🔥 强催化买入',
        trigger: `${f.short}(${f.name}) 封死涨停 +${f.pct}%${f.sealLots ? ` · 封单${f.sealLots}手` : ''}${leadTxt ? ` · ${leadTxt}` : ''}`,
        triggerCode: f.code,
        etfCode: f.etfCode,
        etfName: f.etfName,
        extraEtfs: f.short === 'IM' ? [{ code: '588000', name: '科创50ETF' }] : [],
        how: `午后/盘中回踩分时均价线可直接买入 ${f.etfName}(${f.etfCode})，吃期指逼空后的现货补涨`,
      });
    } else if (f.isNearLimitUp) {
      pushPick({
        priority: 1,
        dir: 'buy',
        dirLabel: '🚀 逼近涨停跟进',
        trigger: `${f.short}(${f.name}) 逼近涨停 +${f.pct}%${leadTxt ? ` · ${leadTxt}` : ''}`,
        triggerCode: f.code,
        etfCode: f.etfCode,
        etfName: f.etfName,
        extraEtfs: [],
        how: `多头抢筹极强，优先低吸/顺势介入 ${f.etfName}(${f.etfCode})`,
      });
    } else if (f.isLimitDown || f.isNearLimitDown) {
      pushPick({
        priority: 0,
        dir: 'avoid',
        dirLabel: '🚨 极度避险/禁抄底',
        trigger: `${f.short}(${f.name}) ${f.isLimitDown ? '封死跌停' : '逼近跌停'} ${f.pct}%`,
        triggerCode: f.code,
        etfCode: f.etfCode,
        etfName: f.etfName,
        extraEtfs: [{ code: '511260', name: '十年国债ETF' }, { code: '518880', name: '黄金ETF' }],
        how: `严禁抄底 ${f.etfName}(${f.etfCode})，防守资金切向国债/黄金避险`,
      });
    } else if ((f.leadPct != null && f.leadPct >= 1.2 && f.pct >= 1.5) || f.pct >= 2.5) {
      pushPick({
        priority: 2,
        dir: 'buy',
        dirLabel: '⚡ 期指抢跑买点',
        trigger: `${f.short}(${f.name}) +${f.pct}%${leadTxt ? ` · ${leadTxt}` : ''}`,
        triggerCode: f.code,
        etfCode: f.etfCode,
        etfName: f.etfName,
        extraEtfs: [],
        how: `期货显著强于现货，回踩不破分时均线可关注 ${f.etfName}(${f.etfCode}) 补涨`,
      });
    } else if ((f.leadPct != null && f.leadPct <= -1.2 && f.pct <= -1.2) || f.pct <= -2.5) {
      pushPick({
        priority: 2,
        dir: 'avoid',
        dirLabel: '⚠️ 期货领跌避坑',
        trigger: `${f.short}(${f.name}) ${f.pct}%${leadTxt ? ` · ${leadTxt}` : ''}`,
        triggerCode: f.code,
        etfCode: f.etfCode,
        etfName: f.etfName,
        extraEtfs: [],
        how: `期货走弱贴水扩大，暂不追买 ${f.etfName}(${f.etfCode})`,
      });
    }
  }

  // 2) 30Y 国债期货股债跷跷板
  const tl = bondFutures.find((b) => b.short === 'TL');
  if (tl && tl.pct <= -0.5) {
    pushPick({
      priority: 3,
      dir: 'buy',
      dirLabel: '🔄 股债跷跷板偏多',
      trigger: `30年国债期货(TL0) 急跌 ${tl.pct}%（资金流出债市冲向股市）`,
      triggerCode: tl.code,
      etfCode: '512000',
      etfName: '券商ETF',
      extraEtfs: [{ code: '510300', name: '沪深300ETF' }],
      how: `长债放量下挫常对应股市情绪升温，关注券商/宽基 ETF 进攻机会`,
    });
  } else if (tl && tl.pct >= 0.55) {
    pushPick({
      priority: 3,
      dir: 'defend',
      dirLabel: '🛡 避险资金入债',
      trigger: `30年国债期货(TL0) 大涨 +${tl.pct}%`,
      triggerCode: tl.code,
      etfCode: '511090',
      etfName: '30年国债ETF',
      extraEtfs: [{ code: '511260', name: '十年国债ETF' }],
      how: `资金避险偏好升温，权益控仓，长债 ETF 偏强`,
    });
  }

  // 3) 境外股指期货（A50 / 恒指 / 纳指）
  const gBy = (s) => globalFutures.find((g) => g.sym === s);
  const a50 = gBy('CHA50CFD');
  if (a50 && Math.abs(a50.pct) >= 1.5) {
    pushPick({
      priority: 3,
      dir: a50.pct > 0 ? 'buy' : 'avoid',
      dirLabel: a50.pct > 0 ? '🌏 A50抢跑偏多' : '🌏 A50走弱避险',
      trigger: `富时中国A50 ${a50.pct > 0 ? '+' : ''}${a50.pct}%`,
      triggerCode: a50.code,
      etfCode: '510300',
      etfName: '沪深300ETF',
      extraEtfs: [{ code: '510050', name: '上证50ETF' }],
      how: a50.pct > 0 ? '外资定价走强，早盘/盘中关注 沪深300ETF(510300) 权重带动' : 'A50 显著承压，谨防蓝筹权重低开拖累',
    });
  }
  const hsi = gBy('HSI');
  if (hsi && Math.abs(hsi.pct) >= 2.0) {
    pushPick({
      priority: 3,
      dir: hsi.pct > 0 ? 'buy' : 'avoid',
      dirLabel: hsi.pct > 0 ? '🇭🇰 恒指期指急涨' : '🇭🇰 恒指期指急跌',
      trigger: `恒生指数期货 ${hsi.pct > 0 ? '+' : ''}${hsi.pct}%`,
      triggerCode: hsi.code,
      etfCode: '513130',
      etfName: '恒生科技ETF',
      extraEtfs: [{ code: '513050', name: '中概互联ETF' }],
      how: hsi.pct > 0 ? '港股外资强共振，关注 T+0 恒生科技ETF(513130) 顺势机会' : '恒指承压，港股/中概类 ETF 暂避锋芒',
    });
  }
  const nq = gBy('NQ');
  if (nq && Math.abs(nq.pct) >= 1.5) {
    pushPick({
      priority: 3,
      dir: nq.pct > 0 ? 'buy' : 'avoid',
      dirLabel: nq.pct > 0 ? '🇺🇸 纳指期指大涨' : '🇺🇸 纳指期指大跌',
      trigger: `纳斯达克期货 ${nq.pct > 0 ? '+' : ''}${nq.pct}%`,
      triggerCode: nq.code,
      etfCode: '588200',
      etfName: '科创芯片ETF',
      extraEtfs: [{ code: '515050', name: '5G通信ETF' }, { code: '513100', name: '纳指ETF(须看溢价≤3%)' }],
      how: nq.pct > 0 ? '海外科技强催化：A股算力/芯片 ETF 迎情绪映射（纳指ETF 若溢价>3% 勿硬追）' : '纳指大幅走弱，A股算力/科技高位股谨防早盘承压',
    });
  }

  // 4) 大宗商品期货（贵金属 / 有色 / 碳酸锂 / 原油）
  const cBy = (s) => commodities.find((c) => c.sym === s);
  const au = cBy('AU0') || gBy('GC');
  if (au && au.pct >= 1.8) {
    pushPick({
      priority: 4,
      dir: 'buy',
      dirLabel: '🥇 黄金期货突破',
      trigger: `${au.name} 大涨 +${au.pct}%`,
      triggerCode: au.code,
      etfCode: '518880',
      etfName: '黄金ETF',
      extraEtfs: [],
      how: '金价强势拉升，回踩分时均线关注 黄金ETF(518880)',
    });
  }
  const cu = cBy('CU0') || gBy('HG');
  if (cu && cu.pct >= 2.0) {
    pushPick({
      priority: 4,
      dir: 'buy',
      dirLabel: '🥉 铜期货大涨',
      trigger: `${cu.name} 大涨 +${cu.pct}%`,
      triggerCode: cu.code,
      etfCode: '512400',
      etfName: '有色金属ETF',
      extraEtfs: [],
      how: '周期资源催化，关注 有色金属ETF(512400)',
    });
  }
  const lc = cBy('LC0');
  if (lc && lc.pct >= 3.0) {
    pushPick({
      priority: 4,
      dir: 'buy',
      dirLabel: '🔋 碳酸锂期货急涨',
      trigger: `碳酸锂连续(LC0) 大涨 +${lc.pct}%`,
      triggerCode: lc.code,
      etfCode: '159755',
      etfName: '电池ETF',
      extraEtfs: [{ code: '515030', name: '新能源车ETF' }],
      how: '上游锂价异动催化新能源链，关注 电池ETF(159755) / 新能源车ETF(515030)',
    });
  }
  const oil = cBy('SC0') || gBy('CL');
  if (oil && oil.pct >= 3.0) {
    pushPick({
      priority: 4,
      dir: 'buy',
      dirLabel: '🛢 原油期货急涨',
      trigger: `${oil.name} 大涨 +${oil.pct}%`,
      triggerCode: oil.code,
      etfCode: '159870',
      etfName: '化工ETF',
      extraEtfs: [{ code: '501018', name: '南方原油' }],
      how: '油价急拉催化油气化工链，关注 化工ETF(159870) / 南方原油(501018)',
    });
  }

  // 5) 币圈 7×24 股指永续（韩国 / 美国 —— 周末与盘前领先，大A常跟随）
  const ciBy = (id) => cryptoIndices.find((x) => x.id === id);
  const krEwy = ciBy('EWY');
  const kr200 = ciBy('KR200');
  const krSkhx = ciBy('SKHX');
  const krSignalPct = krEwy?.pct ?? kr200?.pct ?? null;
  if (krSignalPct != null && Math.abs(krSignalPct) >= 2.0) {
    const up = krSignalPct > 0;
    const detail = [
      krEwy ? `EWY ${krEwy.pct > 0 ? '+' : ''}${krEwy.pct}%` : null,
      kr200 ? `KR200 ${kr200.pct > 0 ? '+' : ''}${kr200.pct}%` : null,
      krSkhx ? `海力士 ${krSkhx.pct > 0 ? '+' : ''}${krSkhx.pct}%` : null,
    ].filter(Boolean).join(' · ');
    pushPick({
      priority: 2,
      dir: up ? 'buy' : 'avoid',
      dirLabel: up ? '🇰🇷 韩国币圈股指大涨' : '🇰🇷 韩国币圈股指大跌',
      trigger: `7×24韩国股指永续(${detail})`,
      triggerCode: 'EWY',
      etfCode: '588200',
      etfName: '科创芯片ETF',
      extraEtfs: [{ code: '512480', name: '半导体ETF' }, { code: '512100', name: '中证1000ETF' }],
      how: up
        ? '韩国股指+存储芯片7×24领涨，大A亚太科技/半导体常跟随高开走强，重点看 科创芯片ETF(588200) / 半导体ETF(512480)'
        : '韩国股指永续明显走弱，谨防大A亚太半导体与科技成长开盘承压',
    });
  }

  const usSoxl = ciBy('SOXL');
  const usQqq = ciBy('QQQ') || ciBy('NAS100');
  const usNdx = ciBy('NAS100');
  if ((usSoxl && Math.abs(usSoxl.pct) >= 4.0) || (usQqq && Math.abs(usQqq.pct) >= 1.3)) {
    const up = usSoxl && Math.abs(usSoxl.pct) >= 4.0 ? usSoxl.pct > 0 : usQqq.pct > 0;
    const detail = [
      usNdx ? `纳指100 ${usNdx.pct > 0 ? '+' : ''}${usNdx.pct}%` : null,
      usQqq && usQqq !== usNdx ? `QQQ ${usQqq.pct > 0 ? '+' : ''}${usQqq.pct}%` : null,
      usSoxl ? `3x半导体SOXL ${usSoxl.pct > 0 ? '+' : ''}${usSoxl.pct}%` : null,
    ].filter(Boolean).join(' · ');
    pushPick({
      priority: 2,
      dir: up ? 'buy' : 'avoid',
      dirLabel: up ? '🇺🇸 美国币圈股指大涨' : '🇺🇸 美国币圈股指大跌',
      trigger: `7×24美国股指USDT(${detail})`,
      triggerCode: 'NAS100',
      etfCode: '588200',
      etfName: '科创芯片ETF',
      extraEtfs: [{ code: '515050', name: '5G通信ETF' }, { code: '513100', name: '纳指ETF(溢价≤3%)' }],
      how: up
        ? '美股科技/半导体7×24暗盘走强，优先看A股无溢价映射 科创芯片ETF(588200) / 5G通信ETF(515050)（纳指ETF溢价>3%勿追）'
        : '美国币圈股指暗盘大跌，次日A股算力/芯片高位品种严防低开核按钮',
    });
  }

  // 6) 币圈 7×24 主流币极端风险偏好
  const btc = cryptoCoins.find((c) => c.sym === 'BTC');
  if (btc && Math.abs(btc.pct24h) >= 4.0) {
    pushPick({
      priority: 4,
      dir: btc.pct24h > 0 ? 'buy' : 'avoid',
      dirLabel: btc.pct24h > 0 ? '🪙 BTC放量急拉' : '🪙 BTC放量急跌',
      trigger: `BTC 24h ${btc.pct24h > 0 ? '+' : ''}${btc.pct24h}% ($${btc.price})`,
      triggerCode: 'BTC',
      etfCode: '588000',
      etfName: '科创50ETF',
      extraEtfs: [{ code: '513100', name: '纳指ETF' }],
      how: btc.pct24h > 0 ? '全球风险偏好快速升温（港股看 03042.HK，A股利好高弹性科技成长）' : '全球高Beta风险资产退潮，次日开盘警惕科技成长承压',
    });
  }

  picks.sort((a, b) => a.priority - b.priority);

  // 按 ETF 去重汇总一份「优先关注 ETF 快捷按钮清单」
  const buyBtns = [];
  const avoidBtns = [];
  const seenBuy = new Set();
  const seenAvoid = new Set();
  for (const p of picks) {
    if (p.dir === 'buy' || p.dir === 'defend') {
      if (p.etfCode && !seenBuy.has(p.etfCode)) {
        seenBuy.add(p.etfCode);
        buyBtns.push({ code: p.etfCode, name: p.etfName, reason: p.dirLabel, priority: p.priority });
      }
    } else if (p.dir === 'avoid') {
      if (p.etfCode && !seenAvoid.has(p.etfCode)) {
        seenAvoid.add(p.etfCode);
        avoidBtns.push({ code: p.etfCode, name: p.etfName, reason: p.dirLabel, priority: p.priority });
      }
    }
  }

  const topBuy = picks.filter((p) => p.dir === 'buy');
  const topAvoid = picks.filter((p) => p.dir === 'avoid');
  let conclusionStatus = 'calm'; // hot_buy | buy | avoid | mixed | calm
  let conclusionTitle = '当前无极端期货异动，按常规节奏盯盘即可';
  let conclusionSummary = '四大股指期货、外盘期货与大宗商品均在常规波动范围内，暂无强抢跑信号。';

  if (topBuy.length && !topAvoid.length) {
    const isUrgent = topBuy.some((x) => x.priority <= 1);
    conclusionStatus = isUrgent ? 'hot_buy' : 'buy';
    conclusionTitle = isUrgent
      ? `🚨 期货重大异动（${topBuy.length}项）→ 第一时间优先买：${buyBtns.slice(0, 3).map((b) => `${b.name}(${b.code})`).join('、')}`
      : `⚡ 期货抢跑/异动（${topBuy.length}项）→ 重点关注：${buyBtns.slice(0, 3).map((b) => `${b.name}(${b.code})`).join('、')}`;
    conclusionSummary = topBuy[0].how;
  } else if (topAvoid.length && !topBuy.length) {
    conclusionStatus = 'avoid';
    conclusionTitle = `🛑 期货走弱/避险预警（${topAvoid.length}项）→ 管住手避开：${avoidBtns.slice(0, 3).map((b) => `${b.name}(${b.code})`).join('、')}`;
    conclusionSummary = topAvoid[0].how;
  } else if (topBuy.length && topAvoid.length) {
    conclusionStatus = 'mixed';
    conclusionTitle = `⚖️ 期货分化异动 → 偏多看 ${buyBtns.slice(0, 2).map((b) => `${b.name}(${b.code})`).join('、')} ｜ 避开 ${avoidBtns.slice(0, 2).map((b) => `${b.name}(${b.code})`).join('、')}`;
    conclusionSummary = `${topBuy[0].trigger}；同时注意 ${topAvoid[0].trigger}`;
  }

  return {
    status: conclusionStatus,
    title: conclusionTitle,
    summary: conclusionSummary,
    picks,
    buyBtns: buyBtns.slice(0, 5),
    avoidBtns: avoidBtns.slice(0, 4),
    hasAnomaly: picks.length > 0,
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
      'nf_TL0', 'nf_AU0', 'nf_CU0', 'nf_LC0', 'nf_SC0',
      'hf_CHA50CFD', 'hf_HSI', 'hf_NQ', 'hf_GC', 'hf_CL',
    ].join(',');
    const [txt, cryptoRows, cryptoIndices] = await Promise.all([
      fetchGBK(`https://hq.sinajs.cn/list=${list}`, HEADERS_SINA, 5000),
      fetchCryptoHL(),
      fetchCryptoIndexPerps(),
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
    const globalList = GLOBAL_LEADERS
      .filter((g) => ['CHA50CFD', 'HSI', 'NQ', 'GC', 'CL'].includes(g.sym))
      .map((g) => parseGlobalFuture(rawMap.get(g.code), g))
      .filter(Boolean);
    const commList = DOMESTIC_COMMODITIES
      .filter((c) => ['AU0', 'CU0', 'LC0', 'SC0'].includes(c.sym))
      .map((c) => parseCommodity(rawMap.get(c.code), c))
      .filter(Boolean);

    const a50 = globalList.find((g) => g.sym === 'CHA50CFD');
    const nq = globalList.find((g) => g.sym === 'NQ');
    const btc = cryptoRows.find((c) => c.sym === 'BTC') || null;
    const ciUs = cryptoIndices.find((x) => x.id === 'NAS100') || cryptoIndices.find((x) => x.id === 'QQQ') || null;
    const ciKr = cryptoIndices.find((x) => x.id === 'EWY') || cryptoIndices.find((x) => x.id === 'KR200') || null;
    const ciSoxl = cryptoIndices.find((x) => x.id === 'SOXL') || null;

    const etfPlan = buildAnomalyEtfPlan({
      indexFutures: cffex,
      bondFutures: tl ? [tl] : [],
      globalFutures: globalList,
      commodities: commList,
      cryptoCoins: cryptoRows,
      cryptoIndices,
    });

    const out = {
      updatedAt: Date.now(),
      cffex,
      tl: tl ? { code: tl.code, short: 'TL30Y', name: '30年国债', price: tl.price, pct: tl.pct } : null,
      a50: a50 ? { code: a50.code, short: 'A50', name: '富时A50', price: a50.price, pct: a50.pct } : null,
      nq: nq ? { code: nq.code, short: 'NQ', name: '纳指期货', price: nq.price, pct: nq.pct } : null,
      usPerp: ciUs ? { id: ciUs.id, short: '美股100(U)', name: ciUs.name, price: ciUs.price, pct: ciUs.pct, src: ciUs.source } : null,
      krPerp: ciKr ? { id: ciKr.id, short: '韩股EWY(U)', name: ciKr.name, price: ciKr.price, pct: ciKr.pct, src: ciKr.source } : null,
      soxlPerp: ciSoxl ? { id: ciSoxl.id, short: '3x芯片(U)', name: ciSoxl.name, price: ciSoxl.price, pct: ciSoxl.pct, src: ciSoxl.source } : null,
      btc: btc ? { code: 'BTC', short: 'BTC', name: '比特币', price: btc.price, pct: btc.pct24h, crowdTag: btc.crowdTag } : null,
      etfPlan,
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

  const [sinaTxt, cryptoCoins, cryptoIndices] = await Promise.all([
    fetchGBK(`https://hq.sinajs.cn/list=${sinaList}`, HEADERS_SINA, 6500).catch(() => ''),
    fetchCryptoHL(),
    fetchCryptoIndexPerps(),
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
  const ciUs = cryptoIndices.find((x) => x.id === 'NAS100') || cryptoIndices.find((x) => x.id === 'QQQ') || null;
  const ciKr = cryptoIndices.find((x) => x.id === 'EWY') || cryptoIndices.find((x) => x.id === 'KR200') || null;
  const ciSoxl = cryptoIndices.find((x) => x.id === 'SOXL') || null;
  const etfPlan = buildAnomalyEtfPlan({
    indexFutures,
    bondFutures,
    globalFutures,
    commodities,
    cryptoCoins,
    cryptoIndices,
  });
  const headline = alerts[0]
    ? `${alerts[0].title} —— ${alerts[0].action}`
    : (etfPlan.hasAnomaly
      ? `${etfPlan.title} —— ${etfPlan.summary}`
      : `期指与外盘运行平稳${im ? `（IM ${im.pct > 0 ? '+' : ''}${im.pct}%` : ''}${ih ? ` · IH ${ih.pct > 0 ? '+' : ''}${ih.pct}%` : ''}${ciKr ? ` · 韩国EWY ${ciKr.pct > 0 ? '+' : ''}${ciKr.pct}%` : ''}${ciUs ? ` · 美股100 ${ciUs.pct > 0 ? '+' : ''}${ciUs.pct}%` : ''}${btc ? ` · BTC ${btc.pct24h > 0 ? '+' : ''}${btc.pct24h}%` : ''}），暂无极端抢跑/涨停异动。`);

  const out = {
    updatedAt: Date.now(),
    headline,
    etfPlan,
    alerts,
    styleSpread,
    indexFutures,
    bondFutures,
    cryptoIndices,
    globalFutures,
    fxCnh,
    commodities,
    crypto: {
      summary: cryptoSummary,
      coins: cryptoCoins,
      proxies: cryptoProxies,
    },
    tlNote: tl?.equityHint || null,
    note: 'A股期指按中金所标准「昨结算价」计算涨跌幅与涨跌停板；币圈7×24股指永续融合 Gate USDT 永续与 Hyperliquid(xyz) 实时盘口，周末及盘前即可对照美国/韩国股指先行方向。',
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
      usPerp: ciUs ? { id: ciUs.id, short: '美股100(U)', name: ciUs.name, price: ciUs.price, pct: ciUs.pct, src: ciUs.source } : null,
      krPerp: ciKr ? { id: ciKr.id, short: '韩股EWY(U)', name: ciKr.name, price: ciKr.price, pct: ciKr.pct, src: ciKr.source } : null,
      soxlPerp: ciSoxl ? { id: ciSoxl.id, short: '3x芯片(U)', name: ciSoxl.name, price: ciSoxl.price, pct: ciSoxl.pct, src: ciSoxl.source } : null,
      btc: btc ? { code: 'BTC', short: 'BTC', name: '比特币', price: btc.price, pct: btc.pct24h, crowdTag: btc.crowdTag } : null,
      etfPlan,
    },
  };
  return out;
}
