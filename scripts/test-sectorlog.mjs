// 板块轮动快照 + 预测单测：node scripts/test-sectorlog.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'kanpan-sectorlog-'));
process.env.KANPAN_SECTORLOG_DIR = TMP;
const {
  inSectorWindow, captureSectorSnapshot, appendSectorSnapshot,
  predictRotation, getSectorLogByDate, listSectorLogDates,
} = await import('../server/src/sectorlog.js');

let pass = 0, fail = 0;
function eq(actual, expected, label) {
  if (actual === expected) { pass++; console.log(`  ok   ${label} => ${actual}`); }
  else { fail++; console.log(`  FAIL ${label} => got "${actual}", want "${expected}"`); }
}

const sec = (name, pct, amount) => ({ code: name, name, pct, amount, count: 10, leader: '某A', leaderPct: pct + 1 });
const DATE = '20990909';
const ctx = (minutes, dow = 3) => ({ date: DATE, minutes, dow });

console.log('\n[1] 记录窗口（交易时段 9:30-15:00 工作日）');
eq(inSectorWindow(9 * 60 + 29, 3), false, '9:29 未开始');
eq(inSectorWindow(9 * 60 + 30, 3), true, '9:30 开始');
eq(inSectorWindow(14 * 60 + 59, 3), true, '14:59 在窗口内');
eq(inSectorWindow(15 * 60, 3), false, '15:00 结束');
eq(inSectorWindow(10 * 60, 0), false, '周日不记录');
eq(inSectorWindow(10 * 60, 6), false, '周六不记录');

console.log('\n[2] 首档快照无变化列');
const r1 = captureSectorSnapshot([sec('板块A', 3, 1e8), sec('板块B', 2, 5e7), sec('板块C', 1, 3e7)], ctx(9 * 60 + 30));
eq(r1?.hm, '09:30', '首档时间格式化');
eq(r1.changes.length, 0, '首档无排名变化');
eq(r1.sectors.length, 3, '记录全部候选');

console.log('\n[3] 10 分钟后排名迁移（↑↓/新进/掉出）');
// B 冲到第一，A 退到第二，D 新进，C 掉出
const r2 = captureSectorSnapshot([sec('板块B', 5, 2e8), sec('板块A', 3, 1e8), sec('板块D', 2, 4e7)], ctx(9 * 60 + 40));
eq(r2.hm, '09:40', '第二档时间');
const chB = r2.changes.find((c) => c.name === '板块B');
const chA = r2.changes.find((c) => c.name === '板块A');
eq(chB.delta, 1, '板块B ↑1（第2→第1）');
eq(chA.delta, -1, '板块A ↓1（第1→第2）');
eq(r2.entered.includes('板块D'), true, '板块D 新进');
eq(r2.exited.includes('板块C'), true, '板块C 掉出');

console.log('\n[4] 同档覆盖（档内只保留一条，首次 change 保留）');
appendSectorSnapshot(DATE, { hm: '09:40', sectors: r2.sectors, changes: [{ name: '板块B', from: 2, to: 1, delta: 1 }], entered: ['板块X'], exited: [] }, Math.floor(40 / 10) + 54);
const day = getSectorLogByDate(DATE);
const slot40 = day.snapshots.filter((s) => s.hm === '09:40');
eq(slot40.length, 1, '同一 10 分钟档只有一条');
eq(slot40[0].firstChanges.find((c) => c.name === '板块B').delta, 1, '首次出现的变化被保留');

console.log('\n[5] 预测：数据不足');
eq(predictRotation([]).length, 0, '无快照 → 无预测');
eq(predictRotation([day.snapshots[0]]).length, 0, '仅 1 档 → 无预测');

console.log('\n[6] 预测：量能份额连续提升 + 排名爬升 + 涨停确认 → 高置信');
const snaps = [
  { slot: 1, hm: '09:30', sectors: [{ name: '旧王', pct: 4, amount: 1.2e8 }, { name: '目标', pct: 1, amount: 1e7 }, { name: '第三', pct: 0.5, amount: 8e6 }], changes: [], entered: [], exited: [] },
  { slot: 2, hm: '09:40', sectors: [{ name: '旧王', pct: 4.2, amount: 1.3e8 }, { name: '目标', pct: 1.3, amount: 4e7 }, { name: '第三', pct: 0.5, amount: 8e6 }], changes: [], entered: [], exited: [] },
  { slot: 3, hm: '09:50', sectors: [{ name: '旧王', pct: 4.3, amount: 1.3e8 }, { name: '目标', pct: 1.8, amount: 9e7 }, { name: '第三', pct: 0.5, amount: 8e6 }], changes: [], entered: [], exited: [] },
];
const pred = predictRotation(snaps, { 目标: 5 });
eq(pred.length > 0, true, '产出预测');
eq(pred[0].name, '目标', '预测榜首=目标板块');
eq(pred[0].confidence, '高', '多信号共振 → 高置信');
eq(pred[0].signals.some((s) => s.includes('量能份额')), true, '含量能份额信号');
eq(pred[0].signals.some((s) => s.includes('涨停')), true, '含涨停资金确认');

console.log('\n[7] 预测：补涨候选（份额升但涨幅排名未动）');
const snaps2 = [
  { slot: 1, hm: '09:30', sectors: [{ name: '龙一', pct: 6, amount: 2e8 }, { name: '龙二', pct: 5, amount: 1.5e8 }, { name: '龙三', pct: 4, amount: 1e8 }, { name: '龙四', pct: 3, amount: 9e7 }, { name: '龙五', pct: 2, amount: 8e7 }, { name: '潜伏', pct: 0.2, amount: 5e6 }], changes: [], entered: [], exited: [] },
  { slot: 2, hm: '09:40', sectors: [{ name: '龙一', pct: 6.2, amount: 2.1e8 }, { name: '龙二', pct: 5.1, amount: 1.5e8 }, { name: '龙三', pct: 4, amount: 1e8 }, { name: '龙四', pct: 3, amount: 9e7 }, { name: '龙五', pct: 2, amount: 8e7 }, { name: '潜伏', pct: 0.3, amount: 3e7 }], changes: [], entered: [], exited: [] },
];
const pred2 = predictRotation(snaps2);
eq(pred2.some((p) => p.name === '潜伏'), true, '潜伏板块被识别');
eq(pred2.find((p) => p.name === '潜伏')?.signals.some((s) => s.includes('补涨')), true, '补涨候选信号');

console.log('\n[8] 预测：无信号不输出');
const flat = [
  { slot: 1, hm: '09:30', sectors: [{ name: 'A', pct: 2, amount: 1e8 }, { name: 'B', pct: 1, amount: 8e7 }], changes: [], entered: [], exited: [] },
  { slot: 2, hm: '09:40', sectors: [{ name: 'A', pct: 2.01, amount: 1e8 }, { name: 'B', pct: 1, amount: 8e7 }], changes: [], entered: [], exited: [] },
];
eq(predictRotation(flat).length, 0, '量价均无变化 → 无预测');

console.log('\n[9] 日期列表');
eq(listSectorLogDates().includes(DATE), true, '存档日期可列举');

fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\n===== ${pass} passed, ${fail} failed =====`);
process.exit(fail ? 1 : 0);
