// 美国大选周期单测：node scripts/test-election.mjs
import { electionDay, cyclePhaseOf, getElectionOutlook } from '../server/src/election.js';

let pass = 0, fail = 0;
function eq(actual, expected, label) {
  if (actual === expected) { pass++; console.log(`  ok   ${label} => ${actual}`); }
  else { fail++; console.log(`  FAIL ${label} => got "${actual}", want "${expected}"`); }
}
const iso = (d) => d.toISOString().slice(0, 10);

console.log('\n[1] 选举日：11 月第一个星期一后的第一个星期二（法定规则）');
eq(iso(electionDay(2024)), '2024-11-05', '2024 总统大选');
eq(iso(electionDay(2026)), '2026-11-03', '2026 中期选举');
eq(iso(electionDay(2028)), '2028-11-07', '2028 总统大选');
eq(iso(electionDay(2030)), '2030-11-05', '2030 中期选举');

console.log('\n[2] 总统周期阶段判定');
eq(cyclePhaseOf(2026), '中期年', '2026 → 中期年');
eq(cyclePhaseOf(2027), '前大选年', '2027 → 前大选年');
eq(cyclePhaseOf(2028), '大选年', '2028 → 大选年');
eq(cyclePhaseOf(2029), '后大选年', '2029 → 后大选年');
eq(cyclePhaseOf(2025), '后大选年', '2025 → 后大选年');

console.log('\n[3] 今天（2026-11-02）视角：中期选举明天投票');
const now1 = getElectionOutlook(new Date('2026-11-02T04:00:00Z')); // 北京 12:00
eq(now1.phase, '中期年', '当前阶段');
eq(now1.nextElection.type, '中期选举', '下一场投票类型');
eq(now1.nextElection.date, '2026-11-03', '投票日');
eq(now1.nextElection.daysAhead, 1, '1 天后');
eq(now1.nextGeneral.date, '2028-11-07', '下届大选');
eq(now1.targets.map((t) => t.name)[0], '黄金 / 贵金属', '投票前标的表（避险优先）');
eq(now1.windows.some((w) => w.name.includes('投票后 12 个月') && w.active === false), true, '投票后窗口未激活');
eq(now1.windows.some((w) => w.name.includes('投票日前')), true, '投票前窗口存在');

console.log('\n[4] 投票后视角（2026-11-05）：切换到投票后标的表');
const now2 = getElectionOutlook(new Date('2026-11-05T04:00:00Z'));
eq(now2.targets.map((t) => t.name)[0], '科技成长（算力/CPO/半导体）', '投票后标的表（成长优先）');
eq(now2.windows.some((w) => w.name.includes('投票后 12 个月') && w.active === true), true, '投票后窗口已激活');
eq(now2.windows.some((w) => w.name.includes('投票日前')), false, '投票前窗口消失');

console.log('\n[5] 前大选年（2027-06）视角');
const now3 = getElectionOutlook(new Date('2027-06-01T04:00:00Z'));
eq(now3.phase, '前大选年', '阶段');
eq(now3.targets.map((t) => t.name)[0], '风险资产（宽基/成长）', '风险资产优先');
eq(now3.stats.winRate, 92, '前大选年胜率约 92%');

console.log('\n[6] 大选年（2028-10）视角：投票前 3 个月窗口');
const now4 = getElectionOutlook(new Date('2028-10-01T04:00:00Z'));
eq(now4.phase, '大选年', '阶段');
eq(now4.nextElection.type, '总统大选', '下一场是大选');
eq(now4.nextElection.daysAhead, 37, '37 天后');
eq(now4.windows[0].from, '2028-08-01', '投票前 3 个月窗口起点');
eq(now4.targets.map((t) => t.name)[0], '黄金 / 贵金属', '投票前避险优先');

console.log('\n[7] 后大选年（2029-03）视角：防守优先');
const now5 = getElectionOutlook(new Date('2029-03-01T04:00:00Z'));
eq(now5.phase, '后大选年', '阶段');
eq(now5.targets.some((t) => t.name.includes('债券')), true, '债券/类现金在场');
eq(now5.targets.some((t) => t.short === '低'), true, '科技成长标低胜率');

console.log('\n[8] 四阶段总览完整');
eq(now1.allPhases.length, 4, '四个阶段');
eq(now1.allPhases.map((p) => p.phase).join(','), '大选年,后大选年,中期年,前大选年', '阶段顺序');
eq(typeof now1.note, 'string', '免责说明存在');

console.log(`\n===== ${pass} passed, ${fail} failed =====`);
process.exit(fail ? 1 : 0);
