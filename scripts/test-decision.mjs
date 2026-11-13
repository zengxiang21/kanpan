// 决策引擎档位覆盖测试：实盘当前只命中 freeze，这里构造其它档位确保分支正确。
import { buildDecision, baseLevelOf, LEVEL_META } from '../server/src/decision.js';

const mk = (total, label, cycleStage) => ({
  tick: { updatedAt: Date.now(), env: { total, label, level: baseLevelOf({ total }) }, cycleStage },
  pools: { zt: [], zb: [], dt: [], prevZt: [] },
  tradingDay: '20261104',
});

console.log('=== baseLevelOf ===');
for (const t of [90, 75, 73, 55, 50, 45, 30, 29, 10, null]) {
  console.log(`  total=${String(t).padStart(4)} -> ${baseLevelOf({ total: t })}`);
}

console.log('\n=== buildDecision 档位矩阵（无否决因子）===');
const cases = [
  [90, '重仓出击', '发酵', 'hot'],
  [73, '轻仓试错', '发酵', 'warm'],
  [45, '只看低吸', '震荡', 'cool'],
  [20, '空仓观望', '震荡', 'freeze'],
];
let pass = 0;
for (const [total, label, cycle, expect] of cases) {
  const d = buildDecision(mk(total, label, cycle), { force: true });
  const ok = d.level === expect;
  if (ok) pass++;
  console.log(`  ${ok ? 'OK ' : 'FAIL'} total=${total} cycle=${cycle} -> level=${d.level} (expect ${expect}) action=${d.action} pos=${d.maxPosition} allowBuy=${d.allowBuy} buyStyle=${d.buyStyle}`);
  console.log(`       headline: ${d.headline}`);
}

console.log('\n=== 否决因子（龙头断板 / 退潮 / 冰点）===');
// 退潮 / 冰点直接由 cycleStage 触发
for (const cycle of ['退潮', '冰点']) {
  const d = buildDecision(mk(90, '重仓出击', cycle), { force: true });
  const ok = d.level === 'freeze' && d.downgraded && !d.allowBuy;
  if (ok) pass++;
  console.log(`  ${ok ? 'OK ' : 'FAIL'} cycle=${cycle} -> level=${d.level} downgraded=${d.downgraded} vetoes=${JSON.stringify(d.vetoes)}`);
}

console.log('\n=== 数据未就绪边界 ===');
const empty = buildDecision({ tick: { updatedAt: 1, env: {} }, pools: { zt: [] }, tradingDay: '20261104' }, { force: true });
console.log('  level:', empty.level, '| headline:', empty.headline);
console.log('  含 null 字样:', /null/.test(empty.headline) ? 'FAIL' : 'OK');
if (!/null/.test(empty.headline)) pass++;

console.log('\n=== LEVEL_META 契约 ===');
for (const [k, v] of Object.entries(LEVEL_META)) {
  console.log(`  ${k.padEnd(7)} action=${v.action} pos=${v.maxPosition} allowBuy=${v.allowBuy} style=${v.buyStyle || 'normal'}`);
}

console.log(`\n结果: ${pass} 项断言通过`);
process.exit(pass === cases.length + 2 + 1 ? 0 : 1);
