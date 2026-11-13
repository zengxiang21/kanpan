// 游资接力闭环：每日快照东财营业部统计（近一月口径），差分出「新买入」的 席位×股票，
// 次日用本地日线库回填该股表现，统计各席位的接力胜率。
// 口径说明：近一月窗口差分 ≈ 当日新上榜买入（受东财披露时延影响有噪声）；从接入日起积累。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { historyState } from './history.js';
import { KNOWN_SEATS } from './em.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIR = path.join(__dirname, '..', 'data', 'seats');

const ymd = (day) => day.slice(0, 4) + '-' + day.slice(4, 6) + '-' + day.slice(6, 8);

async function fetchSnapshot() {
  const url = 'https://datacenter-web.eastmoney.com/api/data/v1/get'
    + '?reportName=RPT_BILLBOARD_OPERATEDEPT&columns=ALL&pageSize=500'
    + '&sortColumns=NET_BUY_AMT&sortTypes=-1&filter=(STATISTICSCYCLE%3D%2201%22)';
  const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  const j = await r.json();
  const rows = j?.result?.data || [];
  if (!rows.length) throw new Error('营业部统计空响应');
  const skip = /股通专用|投资者分类|机构专用|沪深300/;
  const seats = {};
  for (const r2 of rows) {
    const seatName = r2.ORG_NAME_ABBR || r2.ORG_NAME || '';
    if (skip.test(seatName)) continue;
    const key = r2.OPERATEDEPT_CODE || seatName;
    if (!seats[key]) {
      const known = KNOWN_SEATS.find((k) => seatName.includes(k.match));
      seats[key] = { seat: seatName, known: known ? known.label : null, stocks: {} };
    }
    seats[key].stocks[r2.SECURITY_CODE] = { name: r2.SECURITY_NAME_ABBR, netBuy: +(((r2.NET_BUY_AMT || 0) / 1e8).toFixed(2)) };
  }
  return seats;
}

/** 存档当日营业部快照（每日一次，不覆盖） */
export async function ensureSeatSnapshot(day) {
  if (!day) return null;
  const d = ymd(day);
  const f = path.join(DIR, d + '.json');
  if (fs.existsSync(f)) return null;
  const seats = await fetchSnapshot();
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(f, JSON.stringify({ day: d, seats }));
  console.log('[seats] 营业部快照已存档', d, '·', Object.keys(seats).length, '个席位');
  return { day: d, count: Object.keys(seats).length };
}

/** 相邻快照差分找新买入事件 + 次日收益回填 + 按席位聚合 */
export function buildSeatStats() {
  try {
    const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.json')).sort();
    const snaps = files.map((f) => JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')));
    const events = [];
    for (let i = 1; i < snaps.length; i++) {
      const prev = snaps[i - 1].seats || {};
      const cur = snaps[i].seats || {};
      const day = snaps[i].day;
      for (const [key, g] of Object.entries(cur)) {
        const old = prev[key]?.stocks || {};
        for (const [code, info] of Object.entries(g.stocks)) {
          if (old[code]) continue; // 老持仓，不是新买入
          // 次日收益：日线库里第一根晚于事件日的 bar
          const bars = historyState.bars[code];
          if (!bars || !bars.length) continue;
          const bar = bars.find((b) => String(b[0]) > day);
          if (!bar) continue;
          events.push({
            day, seat: g.seat, known: g.known, code, name: info.name,
            netBuy: info.netBuy, nextDate: bar[0],
            nextRet: +(((bar[2] - bar[1]) / bar[1]) * 100).toFixed(2),
          });
        }
      }
    }
    const bySeat = new Map();
    for (const e of events) {
      if (!bySeat.has(e.seat)) bySeat.set(e.seat, { seat: e.seat, known: e.known, buys: 0, wins: 0, sum: 0 });
      const g = bySeat.get(e.seat);
      g.buys++;
      g.sum += e.nextRet;
      if (e.nextRet > 0) g.wins++;
    }
    const seats = [...bySeat.values()]
      .map((g) => ({ ...g, avgRet: +(g.sum / g.buys).toFixed(2), winRate: +((g.wins / g.buys) * 100).toFixed(1) }))
      .sort((a, b) => b.buys - a.buys)
      .slice(0, 30);
    return {
      seats,
      recent: events.slice(-20).reverse(),
      overall: events.length
        ? {
            events: events.length,
            avgRet: +(events.reduce((a, e) => a + e.nextRet, 0) / events.length).toFixed(2),
            winRate: +((events.filter((e) => e.nextRet > 0).length / events.length) * 100).toFixed(1),
            snapDays: snaps.length,
          }
        : null,
      note: '新买入 = 营业部统计（近一月口径）相邻日差分；次日收益 = 事件日次日开盘买→收盘卖（日线库回填，不含费用）。受东财披露时延影响有噪声，从接入日起积累，样本少时别当真。',
    };
  } catch {
    return { seats: [], recent: [], overall: null, note: '暂无快照数据' };
  }
}
