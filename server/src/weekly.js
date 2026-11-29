// 每周自动复盘（2026-11-15 功能补充 P1）：周六 10:00 推送
// 内容 = 信号源 ROI 近况（谁在赚钱）+ 未来 7 天宏观/央行日历 + 免责
// 文件幂等：data/weekly/2026-YYYYMMDD.json
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSignalRoi } from './signalroi.js';
import { buildMacroCalendar, buildCentralBankCalendar } from './macro.js';
import { sendPush } from './push.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export async function buildWeeklyReview(state) {
  const day = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
  const f = path.join(__dirname, '..', 'data', 'weekly', `weekly-${day}.json`);
  if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, 'utf8'));
  // 本周（自周六起）已有周报就不再生成：周日/周一补跑窗口进来时防重复推送
  const now8 = new Date(Date.now() + 8 * 3600e3);
  const _dow0 = now8.getUTCDay();
  const satYmd = new Date(now8.getTime() - (_dow0 === 6 ? 0 : _dow0 + 1) * 86400e3).toISOString().slice(0, 10);
  const wDir = path.join(__dirname, '..', 'data', 'weekly');
  const latestWeekly = fs.existsSync(wDir) ? (fs.readdirSync(wDir).filter((x) => /^weekly-\d{4}-\d{2}-\d{2}\.json$/.test(x)).sort().at(-1) || '') : '';
  if (latestWeekly && latestWeekly >= `weekly-${satYmd}`) return JSON.parse(fs.readFileSync(path.join(wDir, latestWeekly), 'utf8'));
  const roi = await buildSignalRoi();
  const macro = (buildMacroCalendar(10).events || []).filter((e) => e.daysAhead >= 0 && e.daysAhead <= 7);
  const cb = (buildCentralBankCalendar(10) || []).filter((e) => e.daysAhead >= 0 && e.daysAhead <= 7);
  const next = [...macro, ...cb].sort((a, b) => String(a.date).localeCompare(String(b.date))).slice(0, 8);
  const top = roi.groups.slice(0, 5);
  const roiLine = top.map((g) => `${g.label} ${g.winRate}%（近5 ${g.recentAvg > 0 ? '+' : ''}${g.recentAvg}%，n${g.n}）`).join(' · ');
  const calLine = next.map((e) => `${String(e.date).slice(5)} ${e.title || e.company || ''}`).join(' | ');
  // 周报补充（2026-11-20）：杠杆情绪 + 股债交汇状态（大周期信号各带一句）
  let extra = '';
  try {
    const { getMarginTotal } = await import('./fflow.js');
    const m = await getMarginTotal();
    if (m) extra += `\n【杠杆情绪】两融 ${m.totalYi} 亿 · 5 日 ${m.chg5 >= 0 ? '+' : ''}${m.chg5}% → ${m.verdict}`;
  } catch { /* 可选 */ }
  try {
    const { buildConverge } = await import('./converge.js');
    const cv = await buildConverge();
    if (cv) extra += `\n【股债交汇】金融/全A 累计比 ${cv.ratio}（差 ${cv.gapPct}%${cv.inBand ? ' · 交汇带内' : ''}）`;
  } catch { /* 可选 */ }
  const body = `【信号源近况】${roiLine || '样本积累中'}${extra}\n【未来 7 天】${calLine || '无重要日程'}\n口径各异不可横向比大小；近 5 次均值看最近还灵不灵。复盘详见收盘复盘页。`;
  const out = { day, builtAt: Date.now(), roiGroups: roi.groups, next, body };
  fs.mkdirSync(path.join(__dirname, '..', 'data', 'weekly'), { recursive: true });
  fs.writeFileSync(f, JSON.stringify(out));
  if (roi.groups.length) {
    sendPush({ title: '📅 周报 · 信号源与下周日历', body, priority: 'normal' }).catch(() => {});
  }
  return out;
}
