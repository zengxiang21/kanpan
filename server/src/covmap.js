// 可转债映射：动态从东方财富拉取「可转债→正股」，生成 正股代码→转债 映射（自动、全市场、每日刷新）
// 拉取失败回退：磁盘缓存 → 内置静态表。也可在 COV_MAP 手动补充（优先级最高）。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CACHE_FILE = path.join(__dirname, '..', 'data', 'covmap.cache.json');
const UA = { 'User-Agent': 'Mozilla/5.0', 'Referer': 'https://data.eastmoney.com/' };
const TTL = 6 * 3600 * 1000;          // 内存缓存 6 小时
const DISK_TTL = 7 * 24 * 3600 * 1000; // 磁盘缓存 7 天

// 内置静态表（兜底 / 手动补充，优先级最高）
export const COV_MAP = {
  '605488': { bond: '福新转债', code: '111012' },   // 福莱新材
};

let mem = { at: 0, map: null };

function bjToday() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date()); // yyyy-mm-dd
}

async function fetchFromEm() {
  const map = {};
  const today = bjToday();
  const pageSize = 500;
  let page = 1, pages = 1, guard = 0;
  do {
    const url = 'https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_BOND_CB_LIST'
      + '&columns=SECURITY_CODE,SECURITY_NAME_ABBR,CONVERT_STOCK_CODE,LISTING_DATE,DELIST_DATE,INITIAL_TRANSFER_PRICE,ACTUAL_ISSUE_SCALE'
      + `&pageNumber=${page}&pageSize=${pageSize}&sortColumns=SECURITY_CODE&sortTypes=1`;
    const r = await fetch(url, { headers: UA });
    if (!r.ok) throw new Error('EM cov list HTTP ' + r.status);
    const j = await r.json();
    const rows = j?.result?.data || [];
    pages = j?.result?.pages || 1;
    for (const x of rows) {
      const sc = x.CONVERT_STOCK_CODE;
      if (!sc || x.DELIST_DATE) continue;                 // 需有正股且未退市
      const ld = (x.LISTING_DATE || '').slice(0, 10);
      if (ld && ld > today) continue;                     // 已上市
      if (!map[sc]) map[sc] = {
        bond: x.SECURITY_NAME_ABBR, code: x.SECURITY_CODE,
        convPrice: Number.isFinite(+x.INITIAL_TRANSFER_PRICE) ? +x.INITIAL_TRANSFER_PRICE : null, // 初始转股价（口径：可能随下修变化，溢价率标注估算）
        scale: Number.isFinite(+x.ACTUAL_ISSUE_SCALE) ? +x.ACTUAL_ISSUE_SCALE : null, // 发行规模(亿)
      };
    }
    page++;
  } while (page <= pages && ++guard < 8);
  return map;
}

function loadDisk() { try { const j = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8')); return (j && j.map) ? j : null; } catch { return null; } }
function saveDisk(map) { try { fs.mkdirSync(path.dirname(CACHE_FILE), { recursive: true }); fs.writeFileSync(CACHE_FILE, JSON.stringify({ at: Date.now(), map })); } catch {} }

export async function getCovMap() {
  const now = Date.now();
  if (mem.map && now - mem.at < TTL) return { ...COV_MAP, ...mem.map };
  const disk = loadDisk();
  if (disk && now - disk.at < DISK_TTL) { mem = { at: disk.at, map: disk.map }; return { ...COV_MAP, ...disk.map }; }
  try {
    const map = await fetchFromEm();
    if (Object.keys(map).length) { mem = { at: now, map }; saveDisk(map); return { ...COV_MAP, ...map }; }
    throw new Error('empty cov map');
  } catch (e) {
    if (disk) return { ...COV_MAP, ...disk.map };
    return { ...COV_MAP };
  }
}

export function covMapInfo() {
  const disk = loadDisk();
  return { cached: !!disk, count: disk ? Object.keys(disk.map).length : 0, at: disk ? disk.at : 0 };
}

