// 复现 etfops.etfAllRank 的抓取逻辑
const RANK_URL = 'https://push2.eastmoney.com/api/qt/clist/get?pn=1&pz=3000&po=1&np=1&fltt=2&invt=2&fid=f6'
  + '&fs=b:MK0021,b:MK0022,b:MK0023,b:MK0024&fields=f12,f14,f2,f3,f6';
let data = null;
for (let i = 0; i < 3 && !data; i++) {
  try {
    const r = await fetch(RANK_URL, { headers: { Referer: 'https://quote.eastmoney.com/', 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(9000) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    data = await r.json();
    console.log('try', i, 'ok, total=', data?.data?.total, 'diff len=', data?.data?.diff?.length);
  } catch (e) { console.log('try', i, 'FAIL:', e.message); await new Promise((res) => setTimeout(res, 400)); }
}
const rows = ((data?.data?.diff || []))
  .filter((x) => /^(5(1|6|8)|15)/.test(String(x.f12)))
  .map((x) => ({ code: String(x.f12), name: x.f14, price: x.f2, pct: x.f3, amountYi: x.f6 != null ? +(x.f6 / 1e8).toFixed(2) : null }))
  .filter((x) => Number.isFinite(x.price) && Number.isFinite(x.pct))
  .sort((a, b) => b.pct - a.pct);
console.log('rows:', rows.length, 'top:', JSON.stringify(rows.slice(0, 3)));
