// 雷/利好日历（2026-11-15 功能补充调研 P0-3）
// 数据源（东财 datacenter，Referer data.eastmoney.com，全部逐条实测通）：
//   限售解禁 RPT_LIFT_STAGE（未来 N 日）· 大宗交易 RPT_DATA_BLOCKTRADE ·
//   业绩预告 RPT_PUBLIC_OP_NEWPREDICT · 股东增减持 RPT_SHARE_HOLDER_INCREASE
// 用途：盘前/持仓前查雷——解禁砸盘、预亏预告、大股东减持是超短硬风控。
const H = { Referer: 'https://data.eastmoney.com/', 'User-Agent': 'Mozilla/5.0' };
const DC = 'https://datacenter-web.eastmoney.com/api/data/v1/get';

async function dcFetch(reportName, filter, sortColumns, sortTypes, columns = 'ALL', pageSize = 50) {
  const u = `${DC}?reportName=${reportName}&columns=${columns}&filter=${encodeURIComponent(filter)}`
    + `&pageNumber=1&pageSize=${pageSize}&sortColumns=${sortColumns}&sortTypes=${sortTypes}&source=WEB&client=WEB`;
  const r = await fetch(u, { headers: H, signal: AbortSignal.timeout(12000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const j = await r.json();
  // 2026-11-15 修：result 是对象 {pages,data}（首测误判为数字 1 → 全部 throw → 日历恒空）
  const rows = (j?.result && typeof j.result === 'object' && Array.isArray(j.result.data)) ? j.result.data
    : (Array.isArray(j?.result) ? j.result : (j?.data || []));
  return rows;
}

const dayStr = (offset = 0) => {
  const d = new Date(Date.now() + 8 * 3600e3 + offset * 864e5);
  return d.toISOString().slice(0, 10);
};
const yi = (v) => (v != null && Number.isFinite(+v) ? +(v / 1e8).toFixed(2) : null);

export async function buildRiskCalendar(days = 14) {
  // 10 分钟缓存：多页面（自选/持仓/候选）都会挂风险气泡，共享一份避免高频打 datacenter
  if (buildRiskCalendar._cache && buildRiskCalendar._cache.at && Date.now() - buildRiskCalendar._cache.at < 10 * 60_000
    && buildRiskCalendar._cache.days === days) return buildRiskCalendar._cache.data;
  const from = dayStr(-3), to = dayStr(days);
  // ① 限售解禁：未来 N 日
  let lifts = [];
  try {
    lifts = (await dcFetch('RPT_LIFT_STAGE', `(FREE_DATE>='${from}')(FREE_DATE<='${to}')`, 'FREE_DATE', 1)).map((r) => ({
      date: String(r.FREE_DATE || '').slice(0, 10), code: r.SECURITY_CODE, name: r.SECURITY_NAME_ABBR,
      // LIFT_MARKET_CAP 单位是万元（实测 23904 万=2.39 亿，北交所小票），除 1e4 归一为亿
      capYi: r.LIFT_MARKET_CAP != null ? +(r.LIFT_MARKET_CAP / 1e4).toFixed(2) : null,
      ratio: r.FREE_RATIO != null ? +(r.FREE_RATIO * 100).toFixed(1) : null,
      type: r.FREE_SHARES_TYPE || '', chg20: r.B20_ADJCHRATE != null ? +r.B20_ADJCHRATE : null,
    })).filter((x) => x.capYi == null || x.capYi >= 1).slice(0, 40);
  } catch { /* 可选字段失败不阻塞 */ }
  // ② 业绩预告（近 3 日披露：预亏/首亏=雷，预增=利好）
  let predicts = [];
  try {
    predicts = (await dcFetch('RPT_PUBLIC_OP_NEWPREDICT', `(NOTICE_DATE>='${dayStr(-3)}')`, 'NOTICE_DATE', -1)).map((r) => ({
      date: String(r.NOTICE_DATE || '').slice(0, 10), code: r.SECURITY_CODE, name: r.SECURITY_NAME_ABBR,
      type: r.PREDICT_TYPE || '', content: String(r.PREDICT_CONTENT || '').slice(0, 60),
      chgLow: r.ADD_AMT_LOWER != null ? +(r.ADD_AMT_LOWER * 100).toFixed(0) : null,
    })).slice(0, 40);
  } catch { /* 同上 */ }
  // ③ 股东增减持（近 3 日披露）
  let holders = [];
  try {
    holders = (await dcFetch('RPT_SHARE_HOLDER_INCREASE', `(NOTICE_DATE>='${dayStr(-3)}')`, 'NOTICE_DATE', -1)).map((r) => ({
      date: String(r.NOTICE_DATE || '').slice(0, 10), code: r.SECURITY_CODE, name: r.SECURITY_NAME_ABBR,
      holder: r.HOLDER_NAME || '', incr: r.CHANGE_NUM != null ? +r.CHANGE_NUM : null,
      afterRate: r.AFTER_CHANGE_RATE != null ? +(r.AFTER_CHANGE_RATE * 100).toFixed(1) : null,
      reduce: r.CHANGE_RATIO != null ? +(r.CHANGE_RATIO * 100).toFixed(1) : null,
    })).slice(0, 40);
  } catch { /* 同上 */ }
  // ④ 大宗交易（近 3 日，折价 ≥5% 或金额 ≥1 亿 优先）
  let blocks = [];
  try {
    blocks = (await dcFetch('RPT_DATA_BLOCKTRADE', `(TRADE_DATE>='${dayStr(-3)}')`, 'TRADE_DATE', -1)).map((r) => ({
      date: String(r.TRADE_DATE || '').slice(0, 10), code: r.SECURITY_CODE, name: r.SECURITY_NAME_ABBR,
      price: r.DEAL_PRICE != null ? +r.DEAL_PRICE : null,
      prem: r.PREMIUM_RATIO != null ? +(r.PREMIUM_RATIO * 100).toFixed(1) : null,
      amtYi: yi(r.DEAL_AMT), buyer: r.BUYER_NAME || '', seller: r.SELLER_NAME || '',
      chg1: r.CHANGE_RATE_1D != null ? +r.CHANGE_RATE_1D : null,
    })).sort((a, b) => (b.amtYi || 0) - (a.amtYi || 0)).slice(0, 30);
  } catch { /* 同上 */ }
  // 跨模块风险标注 map（2026-11-17 用户：雷/利好日历标注到其他模块的票，气泡式）
  // code → { items:[{kind,date,sev,detail,dir}], worst } sev: 2=重雷 1=轻; dir: bad=雷 good=利好
  const riskMap = {};
  const addRisk = (code, item) => {
    if (!code || !/^\d{6}$/.test(code)) return;
    if (!riskMap[code]) riskMap[code] = { code, items: [], worst: 0, bad: false, good: false };
    riskMap[code].items.push(item);
    riskMap[code].worst = Math.max(riskMap[code].worst, item.sev);
    if (item.dir === 'bad') riskMap[code].bad = true;
    if (item.dir === 'good') riskMap[code].good = true;
  };
  for (const l of lifts || []) {
    const sev = (l.ratio != null && l.ratio >= 5) || (l.capYi != null && l.capYi >= 10) ? 2 : 1;
    addRisk(l.code, { kind: '解禁', date: l.date, sev, dir: 'bad', detail: `${l.capYi ?? '—'}亿（占比${l.ratio ?? '—'}% ${l.type}）` });
  }
  for (const p of predicts || []) {
    const bad = /亏|减/.test(p.type || '');
    addRisk(p.code, { kind: `业绩${bad ? '雷' : '预增'}`, date: p.date, sev: bad ? 2 : 1, dir: bad ? 'bad' : 'good', detail: `${p.type} ${p.content || ''}`.slice(0, 50) });
  }
  for (const h of holders || []) {
    const bad = (h.reduce != null && h.reduce > 0) || /减持/.test(h.holder || '');
    addRisk(h.code, { kind: bad ? '股东减持' : '股东增持', date: h.date, sev: bad ? 2 : 1, dir: bad ? 'bad' : 'good', detail: `${h.holder} ${h.afterRate != null ? '（减持后占比' + h.afterRate + '%）' : ''}`.slice(0, 50) });
  }
  for (const b of blocks || []) {
    if (b.prem == null || b.prem > -5) continue; // 只标折价 ≥5% 的大宗（出货信号）
    addRisk(b.code, { kind: '大宗折价', date: b.date, sev: 1, dir: 'bad', detail: `折价 ${b.prem}% · ${b.amtYi ?? '—'}亿` });
  }
  for (const r of Object.values(riskMap)) {
    r.items.sort((a, b) => b.sev - a.sev || String(b.date).localeCompare(String(a.date)));
    r.label = r.items.map((x) => `${x.kind}${x.date ? ' ' + String(x.date).slice(5) : ''}`).join(' · ');
  }
  const out = { from, to, lifts, predicts, holders, blocks, riskMap, at: Date.now(),
    note: '解禁=限售股上市流通（高位+大占比=砸盘风险）；预亏预告/大股东减持=持仓硬风控；大宗折价≥5% 常伴随出货，溢价成交常配合题材接力。数据延迟与口径以东财为准，不构成投资建议。' };
  buildRiskCalendar._cache = { at: Date.now(), days, data: out };
  return out;
}
