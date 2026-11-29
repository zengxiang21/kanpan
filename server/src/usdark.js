// 外盘暗盘与 7×24 夜盘实时雷达（2026-11-22 新增）
// ---------------------------------------------------------------------------
// 解决痛点：周末/盘前美股休市期间，传统行情源（东财/新浪/腾讯）停留在周五收盘价（如纳指跌5.6%、英伟达跌14%），
// 无法反映周末 7×24 场外暗盘（Hyperliquid HIP-3 美股永续暗盘 xyz/para/io + Gate xStocks 7×24 代币化美股 + 平日夜盘/盘前盘后）
// 已经发生的暴力反弹（如纳指暗盘大涨 +3%、英伟达暗盘大涨 +5.88%、各大股指收复周五一半跌幅）。
//
// 口径：
//   1. 基准价（regClose）= 最近一个美股常规交易日正盘收盘价（新浪 gb_* / Webull 实时校验）
//   2. 暗盘价（darkPrice）= 7×24 场外暗盘实时撮合价（Hyperliquid xyz/para/io 优先 → Gate xStocks → 美股盘前/盘后/夜盘 extPrice）
//   3. 暗盘涨跌幅（darkPct）= (darkPrice - regClose) / regClose × 100%
//   4. 跌幅收复率（recoverPct）= 当正盘收跌（regChange < 0）且暗盘反弹（darkPrice > regClose）时，
//      计算 (darkPrice - regClose) / |regChange| × 100%，直观展示「已收复周五 X% 跌幅」。
// ---------------------------------------------------------------------------
import { fetchGBK } from './em.js';

// 核心跟踪池：完整覆盖用户看盘清单（AI算力/新云/半导体/存储/光通信/加密/航天/核心指数ETF）
export const US_DARK_POOL = [
  // 指数与宽基代理
  { sym: 'QQQ', cn: '纳斯达克100(QQQ)', cat: '指数', aMap: '纳指ETF / A股科技成长风向标', isIndex: true },
  { sym: 'SPY', cn: '标普500(SPY)', cat: '指数', aMap: '标普ETF / 全球权益风险偏好', isIndex: true },
  { sym: 'SOXL', cn: '三倍做多半导体', cat: '指数', aMap: 'A股半导体/科创芯片弹性风向', isIndex: true },
  // AI 算力 / 新云 (Neoclouds) / 芯片巨头
  { sym: 'NVDA', cn: '英伟达', cat: 'AI算力', aMap: '算力 / CPO / 液冷 / PCB' },
  { sym: 'IREN', cn: 'IREN', cat: 'AI算力', aMap: 'AI算力租赁 / 数据中心电力' },
  { sym: 'NBIS', cn: 'NBIS', cat: 'AI算力', aMap: '新云算力 / AIDC基础设施' },
  { sym: 'CRWV', cn: 'CRWV', cat: 'AI算力', aMap: 'CoreWeave / GPU云算力租赁' },
  { sym: 'AMD', cn: '超威半导体', cat: 'AI算力', aMap: 'AI芯片 / 服务器CPU·GPU' },
  { sym: 'INTC', cn: '英特尔', cat: 'AI算力', aMap: 'x86芯片 / 先进封装代工' },
  { sym: 'AVGO', cn: '博通', cat: 'AI算力', aMap: 'ASIC定制芯片 / 以太网交换机' },
  { sym: 'MRVL', cn: '迈威尔科技', cat: 'AI算力', aMap: 'ASIC芯片 / 光模块DSP' },
  { sym: 'ARM', cn: 'ARM', cat: 'AI算力', aMap: '芯片IP架构 / 端侧AI' },
  { sym: 'COHR', cn: 'COHR', cat: '光通信', aMap: 'CPO光模块 / 硅光 / 中际·新易盛映射' },
  { sym: 'ALAB', cn: 'ALAB', cat: 'AI算力', aMap: 'PCIe/CXL连接芯片 / 服务器互联' },
  { sym: 'TSM', cn: '台积电', cat: 'AI算力', aMap: '晶圆代工 / CoWoS先进封装' },
  { sym: 'ASML', cn: '阿斯麦', cat: 'AI算力', aMap: '光刻机 / 半导体设备' },
  // 存储芯片
  { sym: 'SNDK', cn: '闪迪', cat: '存储', aMap: 'NAND闪存 / 企业级SSD存储' },
  { sym: 'MU', cn: '美光', cat: '存储', aMap: 'HBM高带宽存储 / DRAM芯片' },
  { sym: 'WDC', cn: '西部数据', cat: '存储', aMap: '数据中心硬盘 / 大容量存储' },
  // 加密 / 金融科技
  { sym: 'MSTR', cn: 'MSTR', cat: '加密金融', aMap: '比特币持仓龙头 / 加密货币映射' },
  { sym: 'CRCL', cn: 'CRCL', cat: '加密金融', aMap: '稳定币USDC / 跨境支付金融' },
  { sym: 'HOOD', cn: '罗宾汉', cat: '加密金融', aMap: '互联网券商 / 美股散户情绪标杆' },
  { sym: 'COIN', cn: 'Coinbase', cat: '加密金融', aMap: '数字货币交易所 / 区块链' },
  // 商业航天 / 医药 / 稀土 / 科技巨头
  { sym: 'HIMS', cn: 'HIMS', cat: '医疗消费', aMap: 'AI远程医疗 / 减肥药互联网诊疗' },
  { sym: 'RKLB', cn: 'RKLB', cat: '商业航天', aMap: '商业火箭发射 / 低轨卫星制造' },
  { sym: 'ASTS', cn: 'ASTS', cat: '商业航天', aMap: '手机直连卫星 / 卫星互联网' },
  { sym: 'USAR', cn: 'USAR', cat: '稀土资源', aMap: '稀土永磁 / 战略金属资源' },
  { sym: 'ONDS', cn: 'ONDS', cat: '无人机', aMap: '工业无人机 / 低空经济专网' },
  { sym: 'TSLA', cn: '特斯拉', cat: '巨头', aMap: '智能驾驶 / 人形机器人 / 汽零' },
  { sym: 'AAPL', cn: '苹果', cat: '巨头', aMap: '果链消费电子 / 端侧AI手机' },
  { sym: 'META', cn: 'Meta', cat: '巨头', aMap: 'AI智能眼镜 / 开源大模型 / 广告' },
  { sym: 'GOOGL', cn: '谷歌', cat: '巨头', aMap: 'Gemini大模型 / TPU算力' },
  { sym: 'MSFT', cn: '微软', cat: '巨头', aMap: 'OpenAI生态 / 云与AI办公' },
  { sym: 'AMZN', cn: '亚马逊', cat: '巨头', aMap: 'AWS云算力 / 跨境电商' },
  { sym: 'PLTR', cn: 'Palantir', cat: 'AI应用', aMap: 'AI军工政务决策 / AI Agent应用' },
  { sym: 'BABA', cn: '阿里巴巴', cat: '中概', aMap: '中概互联网 / 阿里云AI资本开支' },
];

let cache = { at: 0, data: null };

async function fetchHlDex(dex) {
  try {
    const r = await fetch('https://api.hyperliquid.xyz/info', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'Mozilla/5.0' },
      body: JSON.stringify({ type: 'metaAndAssetCtxs', dex }),
      signal: AbortSignal.timeout(7000),
    });
    if (!r.ok) return [];
    const j = await r.json();
    const u = j?.[0]?.universe || [];
    const ctx = j?.[1] || [];
    const out = [];
    for (let i = 0; i < u.length; i++) {
      const rawName = String(u[i]?.name || '');
      const sym = rawName.includes(':') ? rawName.split(':')[1] : rawName;
      const c = ctx[i] || {};
      const mark = parseFloat(c.markPx || c.midPx || c.oraclePx);
      const prev24h = parseFloat(c.prevDayPx);
      const vlm = parseFloat(c.dayNtlVlm || 0);
      if (Number.isFinite(mark) && mark > 0) {
        out.push({ sym, mark, prev24h: Number.isFinite(prev24h) && prev24h > 0 ? prev24h : null, vlm, src: `HL·${dex}` });
      }
    }
    return out;
  } catch {
    return [];
  }
}

async function fetchGateXStocks() {
  try {
    const r = await fetch('https://api.gateio.ws/api/v4/spot/tickers', {
      headers: { 'User-Agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(7000),
    });
    if (!r.ok) return [];
    const j = await r.json();
    if (!Array.isArray(j)) return [];
    const out = [];
    for (const g of j) {
      const pair = String(g?.currency_pair || '');
      if (!pair.endsWith('X_USDT')) continue;
      const sym = pair.replace(/X_USDT$/, '');
      const mark = parseFloat(g.last);
      const vlm = parseFloat(g.quote_volume || 0);
      const chg24 = parseFloat(g.change_percentage);
      if (Number.isFinite(mark) && mark > 0) {
        out.push({ sym, mark, prev24h: Number.isFinite(chg24) ? +(mark / (1 + chg24 / 100)).toFixed(4) : null, vlm, src: 'Gate·xStock' });
      }
    }
    return out;
  } catch {
    return [];
  }
}

async function fetchSinaUsBase(syms) {
  const map = new Map();
  try {
    const list = syms.map((s) => 'gb_' + s.toLowerCase()).join(',');
    const txt = await fetchGBK(`https://hq.sinajs.cn/list=${list}`, { Referer: 'https://finance.sina.com.cn/' }, 7000);
    for (const m of txt.matchAll(/hq_str_gb_([a-z0-9]+)="([^"]*)"/g)) {
      const sym = m[1].toUpperCase();
      const f = m[2].split(',');
      if (f.length < 5) continue;
      const close = parseFloat(f[1]);
      const regPct = parseFloat(f[2]);
      const regChange = parseFloat(f[4]);
      const extPrice = parseFloat(f[21]);
      const extPct = parseFloat(f[22]);
      const extTime = f[24] || null;
      const regTime = f[3] || null;
      if (Number.isFinite(close) && close > 0) {
        map.set(sym, {
          cnName: f[0] || sym,
          regClose: close,
          regPct: Number.isFinite(regPct) ? regPct : null,
          regChange: Number.isFinite(regChange) ? regChange : null,
          prevClose: Number.isFinite(parseFloat(f[26])) && parseFloat(f[26]) > 0 ? parseFloat(f[26]) : (Number.isFinite(regChange) ? +(close - regChange).toFixed(4) : null),
          extPrice: Number.isFinite(extPrice) && extPrice > 0 ? extPrice : null,
          extPct: Number.isFinite(extPct) ? extPct : null,
          extTime,
          regTime,
        });
      }
    }
  } catch { /* ignore */ }
  return map;
}

export async function buildUsDark(force = false) {
  if (!force && cache.data && Date.now() - cache.at < 8_000) return cache.data;

  const syms = US_DARK_POOL.map((x) => x.sym);
  const [hlXyz, hlPara, hlIo, gateRows, sinaMap] = await Promise.all([
    fetchHlDex('xyz'),
    fetchHlDex('para'),
    fetchHlDex('io'),
    fetchGateXStocks(),
    fetchSinaUsBase(syms),
  ]);

  // 合并 7×24 暗盘报价：按成交额优先取流动性最深的 7×24 暗池源
  const darkMap = new Map();
  for (const row of [...hlXyz, ...hlPara, ...hlIo, ...gateRows]) {
    const prev = darkMap.get(row.sym);
    if (!prev || (row.vlm || 0) > (prev.vlm || 0)) {
      darkMap.set(row.sym, row);
    }
  }

  // 检查 Hyperliquid 上的指数合约（XYZ100 / SP500）
  const hlNdx = darkMap.get('XYZ100');
  const hlSpx = darkMap.get('SP500');

  const items = [];
  for (const meta of US_DARK_POOL) {
    const s = sinaMap.get(meta.sym);
    const d = darkMap.get(meta.sym);
    if (!s && !d) continue;

    const regClose = s?.regClose ?? d?.prev24h ?? null;
    const regPct = s?.regPct ?? null;
    const regChange = s?.regChange ?? null;
    const extPrice = s?.extPrice ?? null;
    const extPct = s?.extPct ?? null;

    // 暗盘实时价：优先 7×24 连续交易暗池价（周末/夜盘实时跳动），若无 7×24 合约则取美股盘后/夜盘价 extPrice
    const darkPrice = d?.mark ?? (extPrice > 0 ? extPrice : regClose);
    if (!(darkPrice > 0) || !(regClose > 0)) continue;

    const darkChange = +(darkPrice - regClose).toFixed(3);
    const darkPct = d?.mark && regClose > 0
      ? +(((d.mark - regClose) / regClose) * 100).toFixed(2)
      : (extPct != null ? +extPct.toFixed(2) : 0);

    // 周五/前日下跌收复率：当正盘收跌（regChange < 0）且暗盘上涨（darkChange > 0）时，计算收复了多少比例的跌幅
    let recoverPct = null;
    if (regChange != null && regChange < -0.01 && darkChange > 0) {
      recoverPct = Math.min(200, Math.round((darkChange / Math.abs(regChange)) * 100));
    }

    items.push({
      sym: meta.sym,
      name: meta.cn || s?.cnName || meta.sym,
      cat: meta.cat,
      aMap: meta.aMap,
      isIndex: !!meta.isIndex,
      darkPrice: +darkPrice.toFixed(darkPrice < 20 ? 3 : 2),
      darkChange,
      darkPct,
      regClose: +regClose.toFixed(2),
      regPct,
      regChange,
      extPrice,
      extPct,
      recoverPct,
      vlmUsd: d?.vlm ? Math.round(d.vlm) : null,
      source: d?.src || (extPrice ? '美股夜盘/盘后' : '正盘收盘'),
      isLive724: !!d,
    });
  }

  // 默认按暗盘涨幅降序排列（前端支持切换升序/降序）
  const stocks = items.filter((x) => !x.isIndex).sort((a, b) => b.darkPct - a.darkPct);
  const indices = items.filter((x) => x.isIndex);

  const qqq = items.find((x) => x.sym === 'QQQ');
  const spy = items.find((x) => x.sym === 'SPY');
  const soxl = items.find((x) => x.sym === 'SOXL');
  const nvda = items.find((x) => x.sym === 'NVDA');

  // 板块暗盘平均热度 → A股开盘映射
  const catMap = new Map();
  for (const st of stocks) {
    if (!catMap.has(st.cat)) catMap.set(st.cat, { cat: st.cat, count: 0, sumPct: 0, top: st, aMap: st.aMap });
    const g = catMap.get(st.cat);
    g.count++;
    g.sumPct += st.darkPct;
    if (st.darkPct > g.top.darkPct) g.top = st;
  }
  const sectors = [...catMap.values()]
    .map((g) => ({
      cat: g.cat,
      count: g.count,
      avgPct: +(g.sumPct / g.count).toFixed(2),
      topSym: g.top.sym,
      topName: g.top.name,
      topPct: g.top.darkPct,
      aMap: g.aMap,
    }))
    .sort((a, b) => b.avgPct - a.avgPct);

  const ndxPct = qqq?.darkPct ?? null;
  const nvdaPct = nvda?.darkPct ?? null;
  const ndxRec = qqq?.recoverPct ?? null;

  let headline = '外盘暗盘平稳运行，关注美股开盘后方向选择。';
  if (ndxPct != null && ndxPct >= 1.5) {
    headline = `🔥 外盘暗盘大反攻：纳指100暗盘 ${ndxPct > 0 ? '+' : ''}${ndxPct}%${ndxRec ? `（已收复前日 ${ndxRec}% 跌幅）` : ''}${nvdaPct != null ? ` · 英伟达 ${nvdaPct > 0 ? '+' : ''}${nvdaPct}%` : ''}。${sectors[0] ? `${sectors[0].cat}（${sectors[0].topName} +${sectors[0].topPct}%）领涨，` : ''}对 A 股【算力/CPO/存储芯片/纳指QDII】形成强高开修复催化！`;
  } else if (ndxPct != null && ndxPct <= -1.5) {
    headline = `⚠️ 外盘暗盘走弱：纳指100暗盘 ${ndxPct}%${nvdaPct != null ? ` · 英伟达 ${nvdaPct}%` : ''}，A 股科技成长与高位算力票早盘谨防情绪承压，优先看分时承接不急抢。`;
  } else if (nvdaPct != null && Math.abs(nvdaPct) >= 2.5) {
    headline = `📡 英伟达暗盘异动 ${nvdaPct > 0 ? '+' : ''}${nvdaPct}%（现价 $${nvda.darkPrice} vs 正盘收 $${nvda.regClose}），重点留意 A 股算力/光模块/液冷链竞价反馈。`;
  }

  const out = {
    updatedAt: Date.now(),
    headline,
    summary: {
      qqq,
      spy,
      soxl,
      nvda,
      hlNdxPrice: hlNdx?.mark ?? null,
      hlSpxPrice: hlSpx?.mark ?? null,
      upCount: stocks.filter((s) => s.darkPct > 0).length,
      downCount: stocks.filter((s) => s.darkPct < 0).length,
      avgPct: stocks.length ? +(stocks.reduce((a, b) => a + b.darkPct, 0) / stocks.length).toFixed(2) : 0,
    },
    indices,
    sectors,
    stocks,
    note: '暗盘涨幅 = (7×24场外暗盘实时价 − 美股最近正盘收盘价) ÷ 正盘收盘价。数据源融合 Hyperliquid HIP-3 美股7×24永续暗盘(xyz/para/io) + Gate xStocks 7×24代币化美股 + 新浪美股夜盘/盘前盘后。暗盘流动性较正盘偏薄，作为盘前情绪先行温度计参考。',
  };
  cache = { at: Date.now(), data: out };
  return out;
}
