// 大事件提醒/影响展示（2026-11-17 用户：当天操作要展示影响，前一天就要提醒）
// ① 前一天 19:30 推「明日大事件」（按重要性取 Top5）
// ② 当天 08:35 盘前推「今日大事件」
// ③ /api/events/today 给作战页横幅：今日+明日事件 + 对操作的影响提示
// 文件幂等：data/eventalert/YYYYMMDD.json（morning/evening 两个推送位各记一次）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildMacroCalendar } from './macro.js';
import { buildCentralBankCalendar } from './macro.js';
import { buildEarningsCalendar, getHKEarningsCalendar } from './earnings.js';
import { sendPush } from './push.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, '..', 'data', 'eventalert');

const shDay = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' }).replace(/-/g, '');
const bjParts = (d = new Date()) => {
  const s = new Date(d.getTime() + 8 * 3600e3).toISOString();
  return { day: s.slice(0, 10).replace(/-/g, ''), mins: (+s.slice(11, 13)) * 60 + (+s.slice(14, 16)) };
};

// 事件 → 对操作的影响提示（关键词优先，kind 兜底）
function impactText(e) {
  const t = String(e.title || '') + ' ' + String(e.company || '');
  if (/CPI/.test(t)) return '通胀数据：落地前后波动放大，落地前别重仓赌方向';
  if (/PPI/.test(t)) return 'PPI 是 CPI 前瞻，落地前后关注联动板块';
  if (/非农|就业/.test(t)) return '非农定降息预期：超预期→压制成长股，小心高开低走';
  if (/FOMC|利率决议/.test(t)) return '决议直接定全球风险偏好：落地前保守，落地后按结果调仓';
  if (/纪要/.test(t)) return '纪要反映内部分歧，鹰鸽措辞影响次日';
  if (/GDP/.test(t)) return '增长数据：影响政策与风险偏好';
  if (/PCE/.test(t)) return '美联储最看重通胀口径：直接影响降息路径';
  if (/PMI/.test(t)) return '景气领先指标：50 荣枯线上下看周期方向';
  if (/LPR/.test(t)) return 'LPR 变动影响地产/成长股估值';
  if (/财报/.test(t) || e.kind === 'usEarnings') return '财报盘后波动大：映射板块（算力/光模块等）注意隔夜跳空';
  if (/港股/.test(t) || e.kind === 'hkEarnings') return '港股财报联动 A 股对应方向';
  return '事件前后波动放大：避免重仓赌单一方向';
}

function collectEvents(days = 2) {
  const macro = (buildMacroCalendar(days).events || []).map((e) => ({ ...e, region: e.region || '美国' }));
  const cb = (buildCentralBankCalendar(days) || []).map((e) => ({ ...e, region: e.bank || '' }));
  let us = [], hk = [];
  try { us = (buildEarningsCalendar(days).events || []).filter((e) => e.daysAhead >= 0 && e.daysAhead <= days); } catch { /* 可选 */ }
  try { hk = getHKEarningsCalendar(days).filter((e) => e.daysAhead >= 0 && e.daysAhead <= days); } catch { /* 可选 */ }
  const all = [
    ...macro.map((e) => ({ ...e, imp: e.importance ?? 0 })),
    ...cb.map((e) => ({ ...e, imp: e.importance ?? 0 })),
    ...us.map((e) => ({ ...e, imp: e.importance ?? 0 })),
    ...hk.map((e) => ({ ...e, imp: e.importance ?? 0 })),
  ].sort((a, b) => (b.imp ?? 0) - (a.imp ?? 0) || String(a.date).localeCompare(String(b.date)));
  const today = [], tomorrow = [];
  for (const e of all) {
    if (e.daysAhead === 0) today.push(e);
    else if (e.daysAhead === 1) tomorrow.push(e);
  }
  return { today, tomorrow };
}

function fmtEvent(e) {
  const title = e.title || (e.company ? e.company + (e.label ? ' ' + e.label : '') + '财报' : '');
  return `${e.time ? e.time + ' ' : ''}${title}`;
}

export function todayTomorrow() {
  const { today, tomorrow } = collectEvents(2);
  return {
    today: today.slice(0, 8).map((e) => ({ time: e.time || '', title: e.title || (e.company || '') + '财报', impact: impactText(e), importance: e.importance })),
    tomorrow: tomorrow.slice(0, 8).map((e) => ({ time: e.time || '', title: e.title || (e.company || '') + '财报', impact: impactText(e), importance: e.importance })),
  };
}

let flags = { day: '', morning: false, evening: false };
export async function eventsAlertCheck() {
  const day = shDay();
  if (flags.day !== day) flags = { day, morning: false, evening: false };
  const bj = bjParts();
  // 前一天晚上 19:30 后：提醒明天的大事件
  if (!flags.evening && bj.mins >= 1170 && bj.mins <= 1320) {
    const { tomorrow } = collectEvents(2);
    if (tomorrow.length) {
      const top = tomorrow.slice(0, 5);
      sendPush({
        title: '📅 明日大事件 · ' + tomorrow.length + ' 项',
        body: top.map((e) => `${fmtEvent(e)}（${impactText(e)}）`).join('\n'),
        priority: 'normal',
      }).catch(() => {});
      flags.evening = true;
      fs.mkdirSync(DATA_DIR, { recursive: true });
      // 2026-11-20 修：与早间记录合并写入（原实现整文件覆盖，morning 字段丢失）
      const fp = path.join(DATA_DIR, `alert-${day}.json`);
      let rec = {};
      try { rec = JSON.parse(fs.readFileSync(fp, 'utf8')); } catch { /* 无早间记录 */ }
      fs.writeFileSync(fp, JSON.stringify({ ...rec, day, evening: top, at: Date.now() }));
    }
  }
  // 当天盘前 08:35 后：今日大事件（含操作影响提示）
  if (!flags.morning && bj.mins >= 515 && bj.mins <= 660) {
    const { today } = collectEvents(2);
    if (today.length) {
      const top = today.slice(0, 5);
      sendPush({
        title: '📅 今日大事件 · ' + today.length + ' 项',
        body: top.map((e) => `${fmtEvent(e)}（${impactText(e)}）`).join('\n'),
        priority: 'normal',
      }).catch(() => {});
      flags.morning = true;
      fs.mkdirSync(DATA_DIR, { recursive: true });
      const fp2 = path.join(DATA_DIR, `alert-${day}.json`);
      let rec2 = {};
      try { rec2 = JSON.parse(fs.readFileSync(fp2, 'utf8')); } catch { /* 无晚间记录 */ }
      fs.writeFileSync(fp2, JSON.stringify({ ...rec2, day, morning: top, at: Date.now() }));
    }
  }
  return null;
}
