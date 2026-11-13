import fs from 'node:fs';

const BASE = 'http://127.0.0.1:8000';
// 本脚本只清理自己上一轮生成的两份验证产物，让闸门/幂等测试可重复执行；结束时会重新生成。
const ARTIFACTS = ['server/data/battlecard/20261104.json', 'server/data/signals/battle-2026-11-04.json'];
for (const f of ARTIFACTS) {
  if (fs.existsSync(f)) { fs.unlinkSync(f); console.log('      清理上一轮验证产物', f); }
}
const get = async (p) => { const r = await fetch(BASE + p); return r.json(); };
const post = async (p, body) => { const r = await fetch(BASE + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) }); return { status: r.status, json: await r.json() }; };
const log = (...a) => console.log(...a);
let fail = 0;
const assert = (ok, name, extra = '') => { log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? ' :: ' + extra : ''}`); if (!ok) fail++; };

// ---- P0-B 定稿复盘锚 ----
const prevNext = await get('/api/review/prev?asOf=20261105');
assert(prevNext.ok === true && prevNext.date === '20261104' && !prevNext.stale, 'T+1 视角能取到 T-1 定稿', `date=${prevNext.date} gap=${prevNext.gapDays} stale=${prevNext.stale}`);
const prevToday = await get('/api/review/prev?asOf=20261104');
assert(prevToday.ok === false && prevToday.stale === true && prevToday.gapDays === 6, '隔 6 天且无有效定稿被判过期/不可用', `date=${prevToday.date} gap=${prevToday.gapDays} skipped=${(prevToday.skipped || []).join(',')}`);
const finalToday = await get('/api/review/final?date=20261104');
assert(finalToday.ok === true && !!finalToday.plan, '指定日期定稿复盘可读', `source=${finalToday.source}`);
const finalMissing = await get('/api/review/final?date=20260101');
assert(finalMissing.ok === false, '缺失定稿明确报错，不伪造');

const pb = await get('/api/playbook');
const opp = await get('/api/opportunity');
assert(!!pb.reviewAnchor, 'playbook 暴露 reviewAnchor', JSON.stringify(pb.reviewAnchor));
assert(!!opp.reviewAnchor, 'opportunity 暴露 reviewAnchor', JSON.stringify(opp.reviewAnchor));
assert(pb.reviewAnchor.source === 'live-fallback' && pb.reviewAnchor.ok === false, '无 T-1 定稿时明确标为实时推演，不冒充昨日', pb.reviewAnchor.reason);
const types = [...new Set((opp.list || []).map((x) => x.emotionType))];
assert((opp.list || []).length > 0 && (opp.list || []).every((x) => !!x.emotionType), '机会榜每只票都有统一情绪标签', types.join(' / '));
log('     情绪类型样本:', (opp.list || []).slice(0, 5).map((x) => `${x.name}=${x.emotionType}`).join(', '));

// ---- P1-E 不可变作战单 ----
let bc = await get('/api/battlecard');
log('     定稿前状态:', JSON.stringify(bc.state), 'gate:', JSON.stringify(bc.gate));
assert(bc.gate?.dataReady === true, '定稿闸门暴露行情数据就绪状态');
const rejected = await post('/api/battlecard/freeze', {});
assert(rejected.status === 409 && rejected.json.ok === false, '非 9:25 窗口拒绝定稿（闸门生效）', `phase=${rejected.json.gate?.phase}`);
const frozen = await post('/api/battlecard/freeze', { force: true, reason: '盘后补录/演练' });
assert(frozen.status === 200 && frozen.json.ok === true, '显式补录可定稿', frozen.json.note);
const card1 = frozen.json.card;
assert(!!card1 && card1.immutable === true && (card1.picks || []).length > 0, '作战单含不可变标记与情绪票', `picks=${card1?.picks?.length}`);
assert(card1.window.forced === true, '补录来源被明确留痕');
assert(card1.decision?.score != null && !/行情数据加载中|尚未就绪/.test(card1.oneLiner || ''), '定稿时数据已就绪，未把「加载中」结论锁死', `score=${card1.decision?.score} oneLiner=${card1.oneLiner}`);
assert(!!card1.reviewFinal && card1.reviewFinal.ok === false, '作战单记录 T-1 锚缺失，不伪装');
const again = await post('/api/battlecard/freeze', { force: true });
assert(again.json.ok === true && again.json.reused === true && again.json.card.frozenAt === card1.frozenAt, '重复定稿幂等且 frozenAt 不变', `frozenAt=${card1.frozenAt}`);
bc = await get('/api/battlecard');
assert(bc.ok === true && bc.card.frozenAt === card1.frozenAt && JSON.stringify(bc.card) === JSON.stringify(card1), '读回的作战单与定稿时逐字节一致');
const dates = await get('/api/battlecard/dates');
assert(Array.isArray(dates) && dates.includes(card1.day), '定稿日期列表可读', dates.join(','));

// ---- P1-F 收益回填 ----
const sig = await get('/api/signals/stats');
assert(!!sig.battle, '信号统计新增 battle 类型');
assert(sig.battle.archived?.count >= 1 && sig.battle.archived?.picks >= 1, '定稿票已写入信号档案', JSON.stringify(sig.battle.archived));
assert(!!sig.battle.byType && Object.keys(sig.battle.byType).length > 0, '按情绪类型分组统计存在', Object.keys(sig.battle.byType || {}).join('/'));
log('     battle.stat:', JSON.stringify(sig.battle.stat), '(无次日 K 线时为 null，属预期)');

// ---- 决策一致性未被破坏 ----
const auc = await get('/api/auction');
const levels = [pb.env?.level, pb.decision?.level, pb.auctionVerdict?.decision?.level, opp.env?.level, opp.decision?.level, auc.verdict?.decision?.level].filter(Boolean);
assert(new Set(levels).size === 1, '6 处决策档位仍完全一致', JSON.stringify([...new Set(levels)]));

log(`\n结果: ${fail === 0 ? '全部通过' : fail + ' 项失败'}`);
process.exit(fail ? 1 : 0);
