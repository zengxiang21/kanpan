// 持仓监控推送（2026-11-15 功能补充调研 P0-4，交易闭环）
// 交易日志未平仓 × 止损/目标位 → 盘中破位/到位 Bark（单票 2h 冷却）
// 止损位：作战单预案有精确值的优先（getPlanCache），否则 -3% 铁律兜底；目标 +6% 兑现。
import { getOpenPositions } from './tradelog.js';
import { getQuotes } from './em.js';
import { sendPush } from './push.js';
import { getPlanCache } from './plancache.js';
import { getUser } from './userstore.js';

const STOP_LOSS = -3, TARGET_GAIN = 6; // 纪律铁律兜底（%）
const cooldown = new Map();            // code → ts（2h）

async function planStopTarget(code) {
  try {
    const plans = getPlanCache()?.plans || [];
    const p = plans.find((x) => x.code === code);
    if (p && p.stop != null && p.target != null && p.price > 0) {
      // 预案 stop/target 是情景串（如 "12.5/11.8"）：止损取末段（最终止损），目标取首段（第一目标）
      const pick = (v, which) => {
        const parts = String(v).split('/').map((x) => parseFloat(String(x).replace(/[^\d.]/g, ''))).filter(Number.isFinite);
        return parts.length ? (which === 'last' ? parts[parts.length - 1] : parts[0]) : null;
      };
      const s = pick(p.stop, 'last'), t = pick(p.target, 'first');
      if (s > 0 && t > 0) return { stopPct: +((s / p.price - 1) * 100).toFixed(1), targetPct: +((t / p.price - 1) * 100).toFixed(1), src: '作战单' };
    }
  } catch { /* 无预案用铁律 */ }
  return { stopPct: STOP_LOSS, targetPct: TARGET_GAIN, src: '铁律' };
}

// 盘中检查（state.js 60s 挂载，phase 由调用方传入避免循环 import）
export async function holdingsCheck(phase) {
  if (phase !== 'open') return null;
  const pos = await getOpenPositions().catch(() => []);
  if (!pos.length) return null;
  const quotes = await getQuotes(pos.map((p) => p.code)).catch(() => []);
  const alerts = [];
  for (const p of pos) {
    const q = (quotes || []).find((x) => String(x.code) === p.code);
    if (!q || !Number.isFinite(q.price) || !p.avgCost) continue;
    const gain = +((q.price / p.avgCost - 1) * 100).toFixed(2);
    const cfg = await planStopTarget(p.code);
    const hitStop = gain <= cfg.stopPct, hitTarget = gain >= cfg.targetPct;
    if (!hitStop && !hitTarget) continue;
    const last = cooldown.get(p.code) || 0;
    if (Date.now() - last < 2 * 3600_000) continue;
    cooldown.set(p.code, Date.now());
    alerts.push({ ...p, price: q.price, gain, kind: hitStop ? 'stop' : 'target', src: cfg.src, stopPct: cfg.stopPct, targetPct: cfg.targetPct });
  }
  for (const a of alerts) {
    sendPush({
      title: (a.kind === 'stop' ? '🛑 止损破位 · ' : '🎯 到位兑现 · ') + a.name,
      body: `${a.name} 现价 ${a.price}（成本 ${a.avgCost}，${a.gain > 0 ? '+' : ''}${a.gain}%，${a.src}止损 ${a.stopPct}%/目标 +${a.targetPct}%）· 持仓 ${a.qty} 股自 ${a.firstBuyDate.slice(4, 6)}/${a.firstBuyDate.slice(6, 8)} · ${a.kind === 'stop' ? '纪律：无条件走' : '到位兑现不恋战'}`,
      priority: a.kind === 'stop' ? 'critical' : 'normal',
    }).catch(() => {});
  }
  return alerts;
}

// /api/holdings：当前持仓 + 实时浮盈 + 止损/目标位（真正接入 planStopTarget 作战单预案价 + 涨停/炸板状态）
export async function buildHoldings() {
  const pos = await getOpenPositions().catch(() => []);
  if (!pos.length) return { positions: [], note: '交易日志当前无未平仓（买入后自动出现在这里并开始监控止损/目标）', at: Date.now() };
  const quotes = await getQuotes(pos.map((p) => p.code)).catch(() => []);
  const positions = await Promise.all(pos.map(async (p) => {
    const q = (quotes || []).find((x) => String(x.code) === p.code);
    const cfg = await planStopTarget(p.code);
    const gain = q && p.avgCost ? +((q.price / p.avgCost - 1) * 100).toFixed(2) : null;
    const vwap = q && q.volume > 0 && q.amount > 0 ? +(q.amount / q.volume).toFixed(2) : null;
    return {
      ...p,
      price: q ? q.price : null,
      pct: q ? q.pct : null,
      vwap,
      aboveVwap: q && vwap ? q.price >= vwap : null,
      gain,
      ...cfg,
      stopPrice: p.avgCost ? +(p.avgCost * (1 + cfg.stopPct / 100)).toFixed(2) : null,
      targetPrice: p.avgCost ? +(p.avgCost * (1 + cfg.targetPct / 100)).toFixed(2) : null,
      pnlAmt: q && p.avgCost ? Math.round((q.price - p.avgCost) * p.qty) : null,
    };
  }));
  return { positions, note: '止损/目标默认 -3%/+6% 铁律兜底；作战单有该票预案时自动采用预案精确价。盘中破位/到位自动推 Bark（单票 2h 冷却）。', at: Date.now() };
}

// ── 自选/持仓 炸板提醒（2026-11-20）：涨停→炸板 是超短最强的兑现/回避信号之一 ──
// 候选 = 炸板池（state.pools.zb，sweep 富集）∩（自选 picks ∪ 当前持仓），每票每天只推一次
const zhaPushed = { day: '', set: new Set() };
export async function zhaWatchCheck(state, phase) {
  if (phase !== 'open' && phase !== 'auction_end') return null;
  const day = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' }).replace(/-/g, '');
  if (zhaPushed.day !== day) { zhaPushed.day = day; zhaPushed.set = new Set(); }
  const zb = (state.pools?.zb || []).map((x) => String(x.code));
  if (!zb.length) return null;
  let picks = [];
  try { picks = (getUser().picks || []).map((x) => String(x.code || x)); } catch { /* 自选读失败 */ }
  const pos = await getOpenPositions().catch(() => []);
  const held = new Set(pos.map((p) => String(p.code)));
  const targets = [...new Set([...picks, ...held])];
  const alerts = [];
  for (const code of targets) {
    if (!zb.includes(code) || zhaPushed.set.has(code)) continue;
    zhaPushed.set.add(code);
    const row = (state.pools.zb || []).find((x) => String(x.code) === code);
    alerts.push({ code, name: row?.name || code, pct: row?.pct ?? null, held: held.has(code) });
  }
  if (!alerts.length) return null;
  // 持仓炸板 critical 合并一条；自选 normal 合并一条
  const heldA = alerts.filter((a) => a.held), watchA = alerts.filter((a) => !a.held);
  if (heldA.length) {
    sendPush({ title: '⚠️ 持仓炸板 · ' + heldA.map((a) => a.name).join('/'), body: heldA.map((a) => `${a.name} 炸板（现 ${a.pct != null ? a.pct + '%' : '—'}）· 炸板回封率低，纪律=兑现减仓不恋战`).join(' | '), priority: 'critical' }).catch(() => {});
  }
  if (watchA.length) {
    sendPush({ title: '👁 自选炸板 · ' + watchA.map((a) => a.name).join('/'), body: watchA.map((a) => `${a.name} 炸板（现 ${a.pct != null ? a.pct + '%' : '—'}）· 不参与回封赌局，等企稳`).join(' | '), priority: 'normal' }).catch(() => {});
  }
  return alerts;
}
