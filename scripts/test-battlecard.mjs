// 第 2 批单元测试：情绪票字典 + 定稿闸门数据就绪校验 + 未就绪拒绝定稿
import { classifyPick, countByType, EMOTION_TYPES } from '../server/src/emotiontype.js';
import { freezeGate, freezeBattleCard, battleCardState } from '../server/src/battlecard.js';

let fail = 0;
const assert = (ok, name, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? ' :: ' + extra : ''}`); if (!ok) fail++; };

// 7 类标签字典覆盖
assert(EMOTION_TYPES.length === 7, '字典共 7 类情绪票', EMOTION_TYPES.map(x => x.key).join('/'));
const cases = [
  [{ sources: ['龙头回流'], reasons: [], lianban: 1, verified: false }, '断板回流'],
  [{ sources: ['竞价强票'], reasons: ['弱转强回封'], lianban: 1, verified: true }, '弱转强'],
  [{ sources: ['连板候选'], reasons: [], lianban: 5, verified: true }, '空间板'],
  [{ sources: ['连板候选'], reasons: [], lianban: 2, verified: true }, '连板晋级'],
  [{ sources: ['首板优选'], reasons: [], lianban: 1, verified: true }, '一进二'],
  [{ sources: ['竞价强票'], reasons: [], lianban: 1, verified: false }, '新方向首板'],
  [{ sources: ['主线内'], reasons: [], lianban: 1, verified: true }, '主线跟风'],
];
for (const [c, want] of cases) {
  const got = classifyPick(c).type;
  assert(got === want, `分类 ${want}`, `got=${got}`);
}
const byType = countByType(cases.map(([c]) => ({ emotionType: classifyPick(c).type })));
assert(Object.values(byType).reduce((a, b) => a + b, 0) === cases.length, '按标签聚合数量一致', JSON.stringify(byType));

// 数据就绪闸门
const readyState = { tick: { env: { total: 73 } }, pools: { zt: [{ code: '600000' }], prevZt: [] }, tradingDay: '20261104' };
const emptyState = { tick: { env: {} }, pools: { zt: [], prevZt: [] }, tradingDay: '20261104' };
assert(freezeGate(readyState, { mode: 'auction' }).dataReady === true, '有环境评分与涨停池 → dataReady=true');
assert(freezeGate(emptyState, { mode: 'preview' }).dataReady === false, '无环境评分/涨停池 → dataReady=false');

// 未就绪时即便 force 也拒绝，且绝不写盘
const rejected = freezeBattleCard(emptyState, { mode: 'preview', rows: [], directions: [] }, { day: '20260101', force: true });
assert(rejected.ok === false && rejected.status === 412, '未就绪状态下 force 仍被 412 拒绝', rejected.reason);

// 无卡状态机
const st = battleCardState(null, readyState, { mode: 'preview' });
assert(['PLAN_PENDING', 'REVIEW_MISSING'].includes(st.key), '无卡时状态机可读', st.key);

console.log(`\n结果: ${fail === 0 ? '全部通过' : fail + ' 项失败'}`);
process.exit(fail ? 1 : 0);
