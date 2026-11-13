// 盘中打板信号存档 + 次日溢价回填（仿 auctionstore，供复盘闭环）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data', 'daban');
function fileOf(date) { return path.join(DIR, `${date}.json`); }

export function saveDabanSnapshot(date, payload, overwrite = false) {
  try {
    if (!/^\d{8}$/.test(date)) return false;
    fs.mkdirSync(DIR, { recursive: true });
    const f = fileOf(date);
    if (!overwrite && fs.existsSync(f)) return false;
    fs.writeFileSync(f, JSON.stringify(payload));
    return true;
  } catch { return false; }
}

export function getDabanByDate(date) {
  try { if (!/^\d{8}$/.test(date)) return null; return JSON.parse(fs.readFileSync(fileOf(date), 'utf8')); } catch { return null; }
}

export function listDabanDates() {
  try { return fs.readdirSync(DIR).filter((f) => f.endsWith('.json')).map((f) => f.replace('.json', '')).sort().reverse(); } catch { return []; }
}

// 收盘后回填：对每个信号的"触发价"算次日开盘/收盘溢价（>0 = 半路买入次日浮盈）
// resultMap: Map<code, { nxOpen, nxClose }>
export function updateDabanResults(date, resultMap) {
  try {
    const f = fileOf(date);
    if (!fs.existsSync(f)) return;
    const data = JSON.parse(fs.readFileSync(f, 'utf8'));
    let changed = false;
    for (const p of data.picks || []) {
      const r = resultMap.get(p.code);
      if (r && p.nxOpenPct == null && p.price) {
        p.nxOpenPct = +((r.nxOpen / p.price - 1) * 100).toFixed(2);
        p.nxClosePct = +((r.nxClose / p.price - 1) * 100).toFixed(2);
        changed = true;
      }
    }
    if (changed) { data.closedAt = Date.now(); fs.writeFileSync(f, JSON.stringify(data)); }
  } catch { /* 忽略 */ }
}
