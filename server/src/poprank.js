// 东财股吧人气排名（2026-11-15 功能补充 P1-3，实测 200/无签名）
// 全市场 Top100（pageSize 上限 100）；单股全天走势走 getCurrentList（每 10 分钟一个点）
// 价值："首板看筹码、连板看人气"——人气突增/人气背离是接力风险信号
const POP_URL = 'https://emappdata.eastmoney.com/stockrank/getAllCurrentList';
const BODY = JSON.stringify({
  appId: 'appId01',
  globalId: '786e4b21-7083-45dc-8a0b-ecf16cdd3a6e', // akshare 同款固定值
  marketType: '', pageNo: 1, pageSize: 100,
});
const H = { 'Content-Type': 'application/json', 'User-Agent': 'Mozilla/5.0' };

let cache = { at: 0, rows: [], map: {} };
export async function getPopRank() {
  if (cache.rows.length && Date.now() - cache.at < 120_000) return cache;
  const r = await fetch(POP_URL, { method: 'POST', headers: H, body: BODY, signal: AbortSignal.timeout(10000) });
  const j = await r.json();
  const list = (Array.isArray(j?.data) ? j.data : []).filter((x) => /^S[HZ]\d{6}$/.test(String(x.sc || '')));
  const rows = list.map((x) => ({
    code: String(x.sc).slice(2), mkt: String(x.sc).slice(0, 2).toLowerCase(),
    rk: +x.rk || null, rc: x.rc != null ? +x.rc : null, // rc=排名变化（正=上升，推断口径）
  })).sort((a, b) => (a.rk || 999) - (b.rk || 999));
  const map = {};
  for (const r of rows) map[r.code] = r;
  if (rows.length > 50) cache = { at: Date.now(), rows, map };
  return cache;
}

// 单股当日人气走势（每 10 分钟一个点）——个股详情可接
export async function getPopTrend(code) {
  const mkt = /^(6|9|5)/.test(code) ? 'SH' : 'SZ';
  const body = JSON.stringify({
    appId: 'appId01', globalId: '786e4b21-7083-45dc-8a0b-ecf16cdd3a6e',
    marketType: '', pageNo: 1, pageSize: 100, srcSecurityCode: mkt + code,
  });
  const r = await fetch('https://emappdata.eastmoney.com/stockrank/getCurrentList', { method: 'POST', headers: H, body, signal: AbortSignal.timeout(10000) });
  const j = await r.json();
  return (Array.isArray(j?.data) ? j.data : []).map((x) => ({ time: String(x.calcTime || ''), rank: +x.rank || null }));
}
