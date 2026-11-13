// 验证决策引擎：4 个消费点的 level / action / allowBuy 是否完全一致
const B = 'http://127.0.0.1:8000/api/';
const get = async (p) => (await fetch(B + p)).json();
const J = (x) => JSON.stringify(x);

const [snap, pb, opp, auc] = await Promise.all([
  get('snapshot'), get('playbook'), get('opportunity'), get('auction'),
]);

console.log('=== 环境基础档（state.js）===');
console.log('tick.env:', J({ total: snap.tick?.env?.total, label: snap.tick?.env?.label, level: snap.tick?.env?.level }));

console.log('\n=== 全站唯一决策（decision.js）===');
console.log('playbook.decision:', J(pb.decision));

console.log('\n=== 4 个消费点一致性 ===');
const rows = [
  ['playbook.env.level', pb.env?.level],
  ['playbook.decision.level', pb.decision?.level],
  ['playbook.auctionVerdict.decision.level', pb.auctionVerdict?.decision?.level],
  ['opportunity.env.level', opp.env?.level],
  ['opportunity.decision.level', opp.decision?.level],
  ['auction.verdict.decision.level', auc.verdict?.decision?.level],
];
for (const [k, v] of rows) console.log('  ', k.padEnd(42), '=', v);
const levels = [...new Set(rows.map((r) => r[1]).filter(Boolean))];
console.log('  去重后的 level 集合:', J(levels), levels.length === 1 ? '✅ 完全一致' : '❌ 仍打架');

console.log('\n=== 出手结论 ===');
console.log('  playbook.oneLiner      :', pb.oneLiner);
console.log('  auction.verdict.act    :', auc.verdict?.act, '/ actLabel:', auc.verdict?.actLabel);
console.log('  auction.verdict.reasons:', J(auc.verdict?.reasons));
console.log('  opportunity.decision   :', J(opp.decision));
console.log('  opportunity.note       :', opp.note);

console.log('\n=== freeze 门禁：候选票不得有买入指令 ===');
console.log('  list.len:', opp.list?.length, '| observeOnly:', opp.list?.filter((x) => x.observeOnly).length);
for (const c of (opp.list || []).slice(0, 4)) {
  console.log('   *', c.code, c.name, '| observeOnly:', c.observeOnly, '| buy.buy:', c.buy?.buy, '| position:', c.buy?.position, '| stop:', c.buy?.stop);
}
const leaked = (opp.list || []).filter((c) => !pb.decision?.allowBuy && (c.buy?.position || c.buy?.stop));
console.log('  违规（冻结档仍给仓位/止损）:', leaked.length, leaked.length ? '❌' : '✅');

console.log('\n=== 场景方案门禁（playbook.scenes）===');
for (const s of (pb.scenes || []).slice(0, 8)) {
  console.log('  ', s.key, '| observeOnly:', s.observeOnly, '| params.position:', s.params?.position, '| action:', String(s.action).slice(0, 40));
}
const sceneLeak = (pb.scenes || []).filter((s) => !pb.decision?.allowBuy && s.params?.position && s.params.position !== '0 成');
console.log('  违规场景（仍有仓位）:', sceneLeak.length, sceneLeak.length ? '❌' : '✅');

console.log('\n=== 方向桥接（表格展示用）===');
for (const d of (opp.planDirs || [])) console.log('  ', d.direction, '->', J(d.verification));
console.log('  桥接命中数:', (opp.planDirs || []).filter((d) => d.verification?.verified).length, '/', opp.planDirs?.length);
