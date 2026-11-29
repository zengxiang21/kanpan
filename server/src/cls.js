// 财联社电报（2026-11-15 功能补充 P1-5，sign 算法经逆向文章+实测验证）
// GET https://www.cls.cn/v1/roll/get_roll_list — 参数排序拼串 → sha1 → md5 → &sign=
// 旧路径 /nodeapi/updateTelegraph 已死（Next.js HTML）；level: A=加急红 / B=重要 / C=普通
import crypto from 'node:crypto';

const H = { Referer: 'https://www.cls.cn/telegraph', 'User-Agent': 'Mozilla/5.0' };

function clsSign(p) {
  const qs = Object.keys(p).sort().map((k) => `${k}=${encodeURIComponent(p[k])}`).join('&');
  return crypto.createHash('md5').update(crypto.createHash('sha1').update(qs).digest('hex')).digest('hex');
}

export async function getTelegraph(pages = 1) {
  const out = [];
  let lastTime = 0;
  for (let i = 0; i < Math.max(1, pages); i++) {
    const p = { app: 'CailianpressWeb', category: '', last_time: lastTime, os: 'web', refresh_type: 1, sv: '8.4.6' };
    const qs = Object.keys(p).sort().map((k) => `${k}=${encodeURIComponent(p[k])}`).join('&');
    const url = `https://www.cls.cn/v1/roll/get_roll_list?${qs}&sign=${clsSign(p)}`;
    const r = await fetch(url, { headers: H, signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const j = await r.json();
    const roll = j?.data?.roll_data || [];
    if (!roll.length) break;
    for (const it of roll) {
      out.push({
        id: it.id, time: +(it.ctime || 0) * 1000,
        title: String(it.title || '').slice(0, 80),
        content: String(it.brief || it.content || '').slice(0, 150),
        level: String(it.level || 'C'),        // A=加急红 B=重要 C=普通
        bold: !!it.bold,
        stocks: (it.stock_list || []).map((s) => s.stock_name || s.StockName || '').filter(Boolean).slice(0, 4),
      });
    }
    lastTime = Math.min(...roll.map((x) => +(x.ctime || 0)));
  }
  return out.sort((a, b) => b.time - a.time);
}

// 盘中 A 级加急推送（state.js 60s 挂载；state 只拉第一页，新出现的 A 级 → normal Bark）
let lastSeenId = 0;
let lastFetch = 0;
export async function telegraphCheck() {
  if (Date.now() - lastFetch < 120_000) return null;
  lastFetch = Date.now();
  const rows = await getTelegraph(1);
  if (!rows.length) return null;
  const fresh = rows.filter((r) => r.id > lastSeenId && r.level === 'A');
  const newMax = Math.max(...rows.map((r) => r.id));
  const had = lastSeenId > 0;
  lastSeenId = Math.max(lastSeenId, newMax);
  if (!had || !fresh.length) return null; // 首次只记水位不推（防重启轰炸）
  return fresh;
}
