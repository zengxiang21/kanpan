// 隔夜映射准确率：美股明星股 → A股相关板块的次日方向是否兑现
// 存档美股明星股每日涨跌幅 + 复用板块日存档，统计「美股涨 → A股映射板块次日涨」的方向一致率
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIR = path.join(__dirname, '..', 'data', 'usmap');
const SECTOR_DIR = path.join(__dirname, '..', 'data', 'sectors');

const ymd = (day) => day.slice(0, 4) + '-' + day.slice(4, 6) + '-' + day.slice(6, 8);

// 美股明星股 → A股板块关键词映射（人工整理，按产业链对应关系）
const US_SECTOR_MAP = {
  NVDA: ['半导体', '算力', 'CPO', '光模块', '通信设备'],
  AVGO: ['半导体', '算力', 'CPO', '光模块', '通信设备'],
  AMD: ['半导体', '算力'],
  TSM: ['半导体', '芯片'],
  MU: ['半导体', '存储'],
  TSLA: ['汽车', '锂电', '零部件'],
  AAPL: ['消费电子', '光学'],
  MSFT: ['软件', '云计算', '数据'],
  GOOGL: ['软件', '传媒', '广告'],
  ORCL: ['软件', '云计算', '数据'],
  AMZN: ['电商', '物流', '零售'],
  META: ['传媒', '广告'],
  BABA: ['电商', '零售'],
  JPM: ['券商', '金融', '银行'],
  GS: ['券商', '金融'],
};

/** 存档当日美股明星股涨跌幅（/api/us 每次调用覆盖当日文件） */
export function archiveUsMap(day, usStocks) {
  if (!day || !Array.isArray(usStocks) || !usStocks.length) return;
  const d = ymd(day);
  try {
    fs.mkdirSync(DIR, { recursive: true });
    const stocks = usStocks
      .filter((u) => u.pct != null)
      .map((u) => ({ code: u.code, name: u.name, pct: u.pct }));
    if (!stocks.length) return;
    fs.writeFileSync(path.join(DIR, d + '.json'), JSON.stringify({ day: d, stocks }));
  } catch { /* ignore */ }
}

/** 统计：每个美股标的的映射板块次日方向一致率 */
export function buildUsMapStats() {
  try {
    const usFiles = fs.readdirSync(DIR).filter((f) => f.endsWith('.json')).sort();
    const sectorFiles = fs.readdirSync(SECTOR_DIR).filter((f) => f.endsWith('.json')).sort();
    if (usFiles.length < 2 || sectorFiles.length < 2) return { pairs: [], note: '样本积累中（每天美股明星股 + 板块榜各存档一条，约一周后出统计）' };
    const usDays = usFiles.map((f) => JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')));
    const secDays = sectorFiles.map((f) => JSON.parse(fs.readFileSync(path.join(SECTOR_DIR, f), 'utf8')));
    // 板块日 → {name: pct}
    const secByDay = new Map(secDays.map((d) => [d.day, new Map(d.sectors.map((s) => [s.name, s.pct]))]));
    const nextSecDay = new Map();
    for (let i = 0; i < secDays.length - 1; i++) nextSecDay.set(secDays[i].day, secDays[i + 1].day);

    const pairs = [];
    for (let i = 0; i < usDays.length - 1; i++) {
      const ud = usDays[i];
      const nextDay = nextSecDay.get(ud.day);
      if (!nextDay) continue;
      const nextSectors = secByDay.get(nextDay);
      if (!nextSectors) continue;
      for (const u of ud.stocks) {
        const patterns = US_SECTOR_MAP[u.code];
        if (!patterns) continue;
        // 找次日榜单里名字命中关键词的板块，取涨幅最高者
        let best = null;
        for (const [name, pct] of nextSectors) {
          if (!patterns.some((p) => name.includes(p))) continue;
          if (!best || pct > best.pct) best = { name, pct };
        }
        if (!best) continue;
        pairs.push({
          day: ud.day, usCode: u.code, usName: u.name, usPct: u.pct,
          sector: best.name, sectorPct: +best.pct.toFixed(2),
          agree: u.pct > 0 === best.pct > 0,
        });
      }
    }
    // 按美股标的聚合
    const byCode = new Map();
    for (const p of pairs) {
      if (!byCode.has(p.usCode)) byCode.set(p.usCode, { code: p.usCode, name: p.usName, count: 0, agree: 0, avgUsPct: 0, avgSectorPct: 0, sector: p.sector });
      const g = byCode.get(p.usCode);
      g.count++;
      if (p.agree) g.agree++;
      g.avgUsPct += p.usPct;
      g.avgSectorPct += p.sectorPct;
    }
    const stats = [...byCode.values()].map((g) => ({
      ...g,
      agreeRate: +((g.agree / g.count) * 100).toFixed(1),
      avgUsPct: +(g.avgUsPct / g.count).toFixed(2),
      avgSectorPct: +(g.avgSectorPct / g.count).toFixed(2),
    })).sort((a, b) => b.count - a.count);
    return {
      stats,
      recent: pairs.slice(-12).reverse(),
      totalPairs: pairs.length,
      overallAgreeRate: pairs.length ? +((pairs.filter((p) => p.agree).length / pairs.length) * 100).toFixed(1) : null,
      note: '方向一致 = 美股当日涨跌与映射A股板块次日涨跌同号。映射关系为人工整理；隔夜映射是概率游戏不是定律，别当交易信号用。',
    };
  } catch {
    return { pairs: [], note: '统计失败' };
  }
}
