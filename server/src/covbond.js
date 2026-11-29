// 可转债追击 · 转债行情与追击过滤（2026-11-10，调研见 ctmp/ling-test/可转债追击_调研与优化方案.md）：
// ① 新浪转债行情通道（getQuotes 不支持转债代码）→ 转债现价/当日涨幅
// ② 实时溢价率 = 转债现价 ÷ (正股现价/转股价×100) − 1（转股溢价率=联动定盘星）
// ③ 追击过滤：转债当日涨幅>8%=已兑现不追 · 溢价≥30%=联动弱降分 · 双高(价≥130+溢价≥30%)剔除
// ④ 盘中联动推送：正股封板瞬间 → 对应转债 T+0 即时 Bark
import { fetchGBK } from './em.js';

const H_SINA = { Referer: 'https://finance.sina.com.cn/' };

// 批量新浪行情（转债与股票通用）：codes ['sh113698',...] → Map(code → {price, prevClose, pct, high, low, open, amountYi})
export async function sinaQuotesBatch(codes) {
  if (!codes.length) return new Map();
  const url = 'https://hq.sinajs.cn/list=' + codes.join(',');
  const raw = await fetchGBK(url, H_SINA, 9000);
  const out = new Map();
  const lines = raw.split('\n');
  for (const line of lines) {
    const m = line.match(/hq_str_(\w+)="([^"]*)"/);
    if (!m) continue;
    const code = m[1].replace(/^(sh|sz)/, '');
    const f = m[2].split(',');
    if (f.length < 6 || !Number.isFinite(+f[3])) continue;
    const price = +f[3], prevClose = +f[2];
    out.set(code, {
      price,
      prevClose,
      pct: prevClose > 0 ? +((price / prevClose - 1) * 100).toFixed(2) : null,
      open: +f[1],
      high: +f[4],
      low: +f[5],
      vol: +f[8] || 0,
      amountYi: +f[9] ? +(f[9] / 1e8).toFixed(2) : null,
    });
  }
  return out;
}

// 实时溢价率：正股现价/转股价×100 = 转股价值 → 溢价率 = 转债现价/转股价值 − 1
// 转股价用初始转股价（口径：可能随下修变化，估算标注）
export function premiumOf(bondPrice, stockPrice, convPrice) {
  if (!(bondPrice > 0) || !(stockPrice > 0) || !(convPrice > 0)) return null;
  const convValue = (stockPrice / convPrice) * 100;
  if (!(convValue > 0)) return null;
  return +((bondPrice / convValue - 1) * 100).toFixed(1);
}

// 转债代码 → 新浪 symbol（11xxxx=沪转债 / 12·13xxxx=深转债）
export function bondSymOf(code) {
  return (/^11/.test(code) ? 'sh' : 'sz') + code;
}

// 全部转债涨幅榜（sina 批量行情，30s 缓存；附带转股价值/实时溢价率/双低值/强赎预警）
let allCache = { at: 0, hasStock: false, rows: [] };
export async function covAllRank(covmap, stockPriceMap = null) {
  const hasStock = !!(stockPriceMap && stockPriceMap.size > 50);
  if (allCache.rows.length && Date.now() - allCache.at < 30_000 && (!hasStock || allCache.hasStock)) {
    return allCache.rows;
  }
  const syms = [];
  const meta = new Map(); // bondCode → { name, stockCode, convPrice, scale }
  for (const [stockCode, v] of Object.entries(covmap || {})) {
    if (!v.code) continue;
    syms.push(bondSymOf(v.code));
    meta.set(v.code, {
      name: v.bond,
      stockCode,
      convPrice: v.convPrice ?? null,
      scale: v.scale ?? null,
    });
  }
  const rows = [];
  for (let i = 0; i < syms.length; i += 80) {
    try {
      const qm = await sinaQuotesBatch(syms.slice(i, i + 80));
      for (const [code, q] of qm) {
        const m = meta.get(code) || {};
        const st = m.stockCode && stockPriceMap ? stockPriceMap.get(String(m.stockCode)) : null;
        const stockPrice = st?.price > 0 ? st.price : null;
        const convPrice = m.convPrice > 0 ? m.convPrice : null;
        const convValue = stockPrice && convPrice ? +((stockPrice / convPrice) * 100).toFixed(2) : null;
        const premium = premiumOf(q.price, stockPrice, convPrice);
        const doubleLow = q.price > 0 && premium != null ? +(q.price + premium).toFixed(1) : null;
        const redeemRisk = !!(q.price >= 130 && convValue != null && convValue >= 130);
        rows.push({
          code,
          name: m.name || code,
          price: q.price,
          pct: q.pct,
          amountYi: q.amountYi,
          stockCode: m.stockCode || null,
          stockName: st?.name || null,
          stockPrice,
          stockPct: st?.pct ?? null,
          convPrice,
          convValue,
          premium,
          doubleLow,
          redeemRisk,
          scale: m.scale ?? null,
        });
      }
    } catch { /* 分片失败跳过 */ }
  }
  rows.sort((a, b) => (b.pct ?? -99) - (a.pct ?? -99));
  if (rows.length > 100) allCache = { at: Date.now(), hasStock, rows };
  return rows;
}
