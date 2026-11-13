// 板块生命周期：每日存档板块涨幅榜 TOP25，统计每个板块连续上榜天数
// 「连续在榜天数」是板块生命阶段的粗粒度代理：1天=新题材启动，2-3天=发酵，4天+=高位需防分歧
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIR = path.join(__dirname, '..', 'data', 'sectors');

const ymd = (day) => day.slice(0, 4) + '-' + day.slice(4, 6) + '-' + day.slice(6, 8);

/** 存档当日板块榜（每日只保留涨幅最高的一轮快照） */
export function archiveSectors(day, sectors) {
  if (!day || !Array.isArray(sectors) || !sectors.length) return;
  const d = ymd(day);
  try {
    fs.mkdirSync(DIR, { recursive: true });
    const f = path.join(DIR, d + '.json');
    const top = sectors.slice(0, 25).map((s) => ({ name: s.name, pct: s.pct, amount: s.amount ?? null }));
    const all = sectors.map((s) => ({ name: s.name, pct: s.pct, amount: s.amount ?? null }));
    if (fs.existsSync(f)) {
      const old = JSON.parse(fs.readFileSync(f, 'utf8'));
      if ((old.sectors?.[0]?.pct || 0) >= (top[0]?.pct || 0)) return;
    }
    fs.writeFileSync(f, JSON.stringify({ day: d, sectors: top, all }));
  } catch { /* 落盘失败不影响行情 */ }
}

/** 每个在榜板块的连续上榜天数 + 每日涨幅序列 */
export function buildSectorLifecycle() {
  try {
    const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.json')).sort();
    const days = files.map((f) => JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')));
    if (!days.length) return {};
    const today = days[days.length - 1];
    const out = {};
    for (const s of today.sectors) {
      const pcts = [];
      const amounts = [];
      for (let i = days.length - 1; i >= 0; i--) {
        const hit = days[i].sectors.find((x) => x.name === s.name);
        if (!hit) break;
        pcts.unshift({ day: days[i].day, pct: hit.pct });
        amounts.unshift({ day: days[i].day, amount: hit.amount ?? null });
      }
      out[s.name] = { days: pcts.length, pcts, amounts, todayPct: s.pct, todayAmount: s.amount ?? null };
    }
    // 全市场板块历史（用于反包候选：持续活跃后今日回踩）。老存档无 all 则退化为今日榜单。
    const full = {};
    for (const s of (today.all || today.sectors)) {
      const pcts = [];
      const amounts = [];
      for (let i = days.length - 1; i >= 0; i--) {
        const arr = days[i].all || days[i].sectors;
        const hit = arr?.find((x) => x.name === s.name);
        if (!hit) break;
        pcts.unshift({ day: days[i].day, pct: hit.pct });
        amounts.unshift({ day: days[i].day, amount: hit.amount ?? null });
      }
      // risingDays：今日之前的连续上涨天数（持续活跃/资金持续聚焦的代理）
      let rising = 0;
      for (let i = pcts.length - 2; i >= 0; i--) { if (pcts[i].pct > 0) rising++; else break; }
      full[s.name] = { hist: pcts, amounts, todayPct: s.pct, todayAmount: s.amount ?? null, risingDays: rising };
    }
    out.__full = full;
    out.__meta = { days: days.length, latest: today.day, inList: today.sectors.length, fullCount: (today.all || today.sectors).length };
    return out;
  } catch {
    return {};
  }
}
