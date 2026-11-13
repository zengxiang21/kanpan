// 盘前决策快照单测：node scripts/test-decisionlog.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// 先设临时目录再动态导入：DIR 在模块加载时定格
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'kanpan-decision-'));
process.env.KANPAN_DECISION_DIR = TMP;
const {
  buildDecisionEntry, diffNote, phaseLabel, inDecisionWindow,
  appendSnapshot, captureDecision, getDecisionByDate, listDecisionDates,
} = await import('../server/src/decisionlog.js');

let pass = 0, fail = 0;
function eq(actual, expected, label) {
  if (actual === expected) { pass++; console.log(`  ok   ${label} => ${actual}`); }
  else { fail++; console.log(`  FAIL ${label} => got "${actual}", want "${expected}"`); }
}

const mockState = (over = {}) => ({
  tick: {
    env: { total: 62, label: '轻仓试错', advice: '只做主线首板' },
    cycleStage: '震荡', cyclePlaybook: '控制仓位',
    emotionLabel: '活跃', ztCount: 45, dtCount: 3, zbCount: 12,
    zhaRate: 0.21, maxLianban: 3, arms: 1.12, armsInfo: '多空均衡偏弱',
    premium: { avg: 1.2, median: 0.8, redRate: 55 },
  },
  auctionCache: { mode: 'auction', directions: [{ direction: '算力', count: 6 }, { direction: '机器人', count: 3 }] },
  sentiment: { themes: [{ name: '人工智能', count: 9 }, { name: '新能源', count: 4 }] },
  ...over,
});
const extras = {
  us: [{ key: 'nvda', name: '英伟达', pct: 5.2, map: '算力' }, { key: 'aapl', name: '苹果', pct: -1.1 }],
  global: [{ key: 'a50', name: '富时A50期货', pct: -3.4 }],
};

console.log('\n[1] buildDecisionEntry 提取决策包');
const e1 = buildDecisionEntry(mockState(), extras);
eq(e1.env.label, '轻仓试错', '环境档位');
eq(e1.env.total, 62, '环境分');
eq(e1.cycle.stage, '震荡', '情绪阶段');
eq(e1.emotion.arms, 1.12, 'ARMS 透传');
eq(e1.emotion.ztCount, 45, '涨停家数');
eq(e1.premium.avg, 1.2, '昨日涨停溢价');
eq(e1.auction.dirs.length, 2, '竞价方向条数');
eq(e1.auction.dirs[0].direction, '算力', '竞价第一方向');
eq(e1.us.length, 2, '隔夜异动过滤 |pct|>=3%（英伟达+A50，苹果被过滤）');
eq(e1.us[0].name, '英伟达', '异动按幅度排序');
eq(e1.themes[0].name, '人工智能', '舆论热点 Top1');

console.log('\n[2] 空 state / 空 tick 不抛错');
const e2 = buildDecisionEntry({});
eq(e2.env, null, '无 tick → env null');
eq(e2.emotion, null, '无 tick → emotion null');
eq(e2.auction, null, '无竞价缓存 → auction null');
eq(e2.us.length, 0, '无 extras → us 空数组');

console.log('\n[3] phaseLabel 时段标签');
eq(phaseLabel(500), '盘前', '8:20 → 盘前');
eq(phaseLabel(554), '盘前', '9:14 → 盘前');
eq(phaseLabel(555), '竞价', '9:15 → 竞价');
eq(phaseLabel(567), '竞价', '9:27 → 竞价');
eq(phaseLabel(570), '首盘', '9:30 → 首盘');
eq(phaseLabel(599), '首盘', '9:59 → 首盘');

console.log('\n[4] inDecisionWindow 窗口判定（交易日 8:00-10:00）');
eq(inDecisionWindow(479, 1), false, '周一 7:59 未开始');
eq(inDecisionWindow(480, 1), true, '周一 8:00 开始');
eq(inDecisionWindow(599, 1), true, '周一 9:59 在窗口内');
eq(inDecisionWindow(600, 1), false, '周一 10:00 结束');
eq(inDecisionWindow(540, 0), false, '周日不在窗口');
eq(inDecisionWindow(540, 6), false, '周六不在窗口');

console.log('\n[5] diffNote 变化说明');
eq(diffNote(null, e1), '首份记录', '首份');
eq(diffNote(e1, e1), '无变化', '完全相同');
const e3 = buildDecisionEntry(mockState({
  tick: { ...mockState().tick, env: { total: 71, label: '重仓出击', advice: '' }, cycleStage: '发酵' },
}));
eq(diffNote(e1, e3), '档位 轻仓试错→重仓出击 · 阶段 震荡→发酵 · 环境分 62→71', '档位+阶段+环境分变化');
const e4 = buildDecisionEntry(mockState({
  tick: { ...mockState().tick, premium: { avg: -0.8, median: -1, redRate: 40 } },
}));
eq(diffNote(e1, e4), '溢价 +1.2%→-0.8%', '溢价符号翻转');
const e5 = buildDecisionEntry({ tick: mockState().tick }); // 无竞价缓存
eq(diffNote(e5, e1).includes('竞价方向'), true, '竞价出现时的提示');

console.log('\n[6] appendSnapshot 落盘/按档去重/变化只记一次');
const DATE = '20990909';
const day1 = { hm: '08:30', phase: '盘前', ...e1 };
appendSnapshot(DATE, day1, 102);
const day2 = { hm: '08:35', phase: '盘前', ...e3 };
appendSnapshot(DATE, day2, 103);
// 同档覆盖：数据更新但 change 保留首次记录
const e3b = buildDecisionEntry(mockState({
  tick: { ...mockState().tick, env: { total: 75, label: '重仓出击', advice: '' }, cycleStage: '发酵' },
}));
appendSnapshot(DATE, { hm: '08:35', phase: '盘前', ...e3b }, 103);
const saved = getDecisionByDate(DATE);
eq(saved.snapshots.length, 2, '两个档位两条记录');
eq(saved.snapshots[1].change, '档位 轻仓试错→重仓出击 · 阶段 震荡→发酵 · 环境分 62→71', '同档覆盖保留首次 change');
eq(saved.snapshots[1].env.total, 75, '同档覆盖数据为最新');
eq(saved.snapshots[0].change, '首份记录', '首档标记首份记录');
eq(listDecisionDates().includes(DATE), true, '日期列表包含测试日');

console.log('\n[7] captureDecision 窗口与就绪判定');
eq(captureDecision({ tick: null }, {}, { date: DATE, minutes: 500, dow: 1 }), null, 'tick 未就绪 → 不记录');
eq(captureDecision(mockState(), {}, { date: DATE, minutes: 700, dow: 1 }), null, '10:00 后 → 不记录');
eq(captureDecision(mockState(), {}, { date: DATE, minutes: 500, dow: 0 }), null, '周末 → 不记录');
eq(captureDecision(mockState(), {}, { date: '', minutes: 500, dow: 1 }), null, '无日期 → 不记录');
const cap = captureDecision(mockState(), extras, { date: '20990910', minutes: 537, dow: 2 });
eq(cap?.hm, '08:57', '窗口内记录并格式化时间');
eq(cap?.phase, '盘前', '8:57 属盘前');
eq(getDecisionByDate('20990910').snapshots.length, 1, '落盘一条');

// 清理临时目录
fs.rmSync(TMP, { recursive: true, force: true });

console.log(`\n===== ${pass} passed, ${fail} failed =====`);
process.exit(fail ? 1 : 0);
