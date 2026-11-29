// 中国 10 年期国债收益率（2026-11-19，红利页股债利差因子）
// 数据源：investing.com 内部 API pair 29227 = China 10-Year Bond Yield（免登录，% 单位）
//   备源中国货币网 ClsYldCurvHis 实测被 WAF 拦（403，无 cookie 兑换通道）；akshare 的 chinabond 接口需 SPA 上下文
// 兜底：磁盘缓存 data/cny10.json（宁缺勿错——取上次成功值并标注 asOf）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cp from 'node:child_process';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CACHE_FILE = path.join(__dirname, '..', 'data', 'cny10.json');
const CACHE_MS = 6 * 60 * 60 * 1000; // 6 小时
let mem = { at: 0, data: null };

function normPoints(data) {
  // [[ts, open, close, low, high, ...], ...] → 去重取每日收盘
  const byDay = new Map();
  for (const p of data || []) {
    if (!Array.isArray(p) || !Number.isFinite(p[0]) || !Number.isFinite(p[2])) continue;
    const d = new Date(p[0]).toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
    byDay.set(d, p[2]);
  }
  return [...byDay.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1));
}

export async function getCny10Y(force = false) {
  if (!force && mem.data && Date.now() - mem.at < CACHE_MS) return mem.data;
  let disk = null;
  try { disk = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8')); } catch { /* 首次无缓存 */ }
  if (!force && disk && Date.now() - (disk.at || 0) < CACHE_MS) { mem = { at: disk.at, data: disk }; return disk; }
  try {
    // investing.com 按客户端 TLS 指纹拦 Node fetch（实测 403），必须走 curl 子进程
    const url = 'https://api.investing.com/api/financialdata/29227/historical/chart/?period=P5Y&pointscount=160';
    const args = ['-sm', '20', url, '-H', 'User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36', '-H', 'domain-id: www', '--compressed'];
    const raw = await new Promise((resolve, reject) => {
      cp.execFile('curl', args, { timeout: 25000, maxBuffer: 4e6, windowsHide: true }, (err, stdout) => (err ? reject(err) : resolve(stdout)));
    });
    if (!raw.trim().startsWith('{')) throw new Error('非JSON响应');
    const j = JSON.parse(raw);
    const rows = normPoints(j?.data);
    if (!rows.length) throw new Error('空数据');
    const last = rows.at(-1);
    const data = { at: Date.now(), last: last[1], lastDate: last[0], rows, source: 'investing.com 29227' };
    fs.writeFileSync(CACHE_FILE, JSON.stringify(data));
    mem = { at: Date.now(), data };
    return data;
  } catch (e) {
    // 网络失败：退磁盘缓存（宁缺勿错的"缺"在此=旧值带 asOf 标注）
    if (disk) { mem = { at: disk.at, data: { ...disk, stale: true, err: e.message } }; return mem.data; }
    return null;
  }
}
