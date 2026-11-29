// 盘中纪律引擎：把复盘生成的「如果…就…」静态预案升级为可实时监控、命中即弹提醒的纪律卡。
// 设计原则：能算的实时算、不伪造；算不了的需要用户录入交易记录的（止损/连亏）就标 na 并引导录入。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getUser } from './userstore.js';
import { getQuotes } from './em.js';
import { sendPush } from './push.js';
import { buildTradelog, computeOpenPositions } from './tradelog.js';
import { historyState } from './history.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIR = path.join(__dirname, '..', 'data', 'discipline');

// 7 条纪律定义，与 review.js buildTomorrowPlan 的 contingency 一一对应（trigger 文案一致）
export const RULES = [
  {
    id: 'gapVol', trigger: '竞价高开但量比 < 3', action: '不参与，观察至 9:40',
    auto: true, scope: 'watch',
    detail: '高开无量 = 虚假强势。等 9:40 看能否站上分时均价线，站不上不动手。',
  },
  {
    id: 'chiefBroken', trigger: '总龙头（原 N 板）已断板', action: '不接力，等新周期',
    auto: true, scope: 'market',
    detail: '高度真空期不参与高位板。等首板数量回升 + 新题材出现再出手。',
  },
  {
    id: 'mainLineDown', trigger: '主线（半导体/贵金属…）集体低开 >2%', action: '放弃该方向，不抄底',
    auto: true, scope: 'market',
    detail: '主线低开说明资金撤离，低吸容易接飞刀。转向未启动的首板方向或空仓。',
  },
  {
    id: 'zhabanHit', trigger: '打板后当日炸板', action: '无条件走，不留过夜',
    auto: true, scope: 'watch',
    detail: '炸板说明封单被砸穿，当日必须出。弱势票过夜是超短大忌。',
  },
  {
    id: 'panic', trigger: '盘中炸板率快速升破 35% 或跌停家数反超涨停', action: '全面降仓，只卖不买',
    auto: true, scope: 'market',
    detail: '这是退潮的盘中实时信号，出现即减仓，不等收盘确认。',
  },
  {
    id: 'stopLoss', trigger: '低吸后跌破入场价 -3% 或跌破 MA5', action: '硬止损，不摊平',
    auto: false, scope: 'trades',
    detail: '低吸做错要认。跌破止损线立即走，不等反弹。需录入持仓成本后才生效。',
  },
  {
    id: 'consecLoss', trigger: '连亏 2 笔', action: '当日停手',
    auto: false, scope: 'trades',
    detail: '连亏说明判断失灵或环境变化，当日不再开新仓。复盘后再战。需录入每笔盈亏后才生效。',
  },
];

const DEDUPE = 10 * 60_000;     // 同一规则触发 10 分钟内不重复弹
const WINDOW = 60 * 60_000;     // 触发日志只保留 1 小时
const QUOTE_TTL = 20_000;

const feed = [];
const lastFired = new Map();
const lastLive = new Map();     // ruleId -> 'armed'|'triggered'|'cleared'|'na'
const quoteCache = { at: 0, map: new Map() };
let prevHotSet = new Set();      // 上一轮 watch/trade 池中处于涨停的 code

function todayYmd() {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(new Date()).filter((x) => x.type !== 'literal').map((x) => x.value);
  return `${p[0]}${p[1]}${p[2]}`;
}

function ensureDir() { try { fs.mkdirSync(DIR, { recursive: true }); } catch { /* noop */ } }

function fire(rule, extra) {
  const now = Date.now();
  if (now - (lastFired.get(rule.id) || 0) < DEDUPE) return;
  lastFired.set(rule.id, now);
  const alert = {
    id: `disc_${rule.id}_${now}`,
    ruleId: rule.id,
    type: 'discipline',
    level: 'warn',
    title: `纪律触发：${rule.trigger}`,
    body: `${rule.action}。${extra || rule.detail}`,
    ts: now,
  };
  feed.push(alert);
  if (feed.length > 200) feed.splice(0, feed.length - 200);
  appendLog(alert);
  // 命中即推送手机（Bark/pushplus）。纪律触发是最高优先级。失败静默，不影响纪律判定
  sendPush({ title: alert.title, body: alert.body, priority: 'critical' }).catch(() => {});
}

// ---------------- 交易记录（解锁止损 / 连亏 两条规则）----------------
export function listTrades() {
  try {
    const f = path.join(DIR, `trades-${todayYmd()}.json`);
    if (!fs.existsSync(f)) return [];
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch { return []; }
}

export function addTrade(t) {
  ensureDir();
  const trades = listTrades();
  const rec = {
    id: `T${Date.now()}`,
    code: String(t.code || '').trim(),
    name: t.name || t.code || '',
    side: t.side === 'sell' ? 'sell' : 'buy',
    cost: t.cost != null ? Number(t.cost) : null,
    pnl: t.pnl != null ? Number(t.pnl) : null,
    note: t.note || '',
    ts: Date.now(),
  };
  trades.push(rec);
  fs.writeFileSync(path.join(DIR, `trades-${todayYmd()}.json`), JSON.stringify(trades));
  return { ok: true, trades };
}

export function clearTrades() {
  try {
    const f = path.join(DIR, `trades-${todayYmd()}.json`);
    if (fs.existsSync(f)) fs.writeFileSync(f, '[]');
  } catch { /* noop */ }
  return { ok: true };
}

// ---------------- 触发日志落盘 ----------------
function appendLog(alert) {
  try {
    ensureDir();
    const f = path.join(DIR, `log-${todayYmd()}.json`);
    let arr = [];
    if (fs.existsSync(f)) {
      try { arr = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { arr = []; }
    }
    arr.push({ ...alert });
    while (arr.length && arr[0].ts < Date.now() - WINDOW * 12) arr.shift(); // 日志比 feed 多留一些
    fs.writeFileSync(f, JSON.stringify(arr.slice(-300)));
  } catch { /* noop */ }
}

export function getDisciplineLog() {
  try {
    const f = path.join(DIR, `log-${todayYmd()}.json`);
    if (!fs.existsSync(f)) return [];
    const arr = JSON.parse(fs.readFileSync(f, 'utf8'));
    const cut = Date.now() - WINDOW;
    return arr.filter((a) => a.ts >= cut).reverse();
  } catch { return []; }
}

// ---------------- 行情缓存（仅 watch/trade 标的）----------------
async function loadQuotes(codes) {
  const now = Date.now();
  if (codes.length && now - quoteCache.at < QUOTE_TTL && quoteCache.map.size) return quoteCache.map;
  if (!codes.length) return new Map();
  try {
    const list = await getQuotes(codes);
    quoteCache.map = new Map(list.map((q) => [q.code, q]));
    quoteCache.at = now;
  } catch { /* 失败保留旧缓存 */ }
  return quoteCache.map;
}

// ---------------- 轻量总龙头断板判定（不重算 leaderpool，避免每轮重负载）----------------
function chiefBrokenInfo(pools) {
  const zt = pools?.zt || [];
  const prevZt = pools?.prevZt || [];
  const todaySet = new Set(zt.map((z) => z.code));
  const prevMax = prevZt.reduce((m, z) => Math.max(m, z.lianban || 1), 0);
  if (prevMax < 3) return { broken: false, prevMax: 0 };
  const broken = prevMax > 0 && prevZt.some((z) => (z.lianban || 1) === prevMax && !todaySet.has(z.code));
  return { broken, prevMax };
}

// 主线名称 → 板块涨幅（模糊匹配，命中不了就返回 null，不伪造）
function sectorPctOf(sectors, name) {
  if (!Array.isArray(sectors) || !sectors.length || !name) return null;
  const hit = sectors.find((s) => s.name && (s.name.includes(name) || name.includes(s.name)));
  return hit ? (hit.pct ?? null) : null;
}

// ---------------- 主评估：每轮 tick 调用 ----------------
// phase 由调用方（state.js refreshTick）传入 marketPhase()；非交易时段统一标 off，不判定不弹窗
export async function evaluateDiscipline(state, phase = 'open') {
  const tick = state?.tick || {};
  const pools = state?.pools || {};
  const sectors = state?.sectors || null;
  const zt = pools.zt || [];
  const zb = pools.zb || [];
  const ztSet = new Set(zt.map((s) => s.code));
  const zbSet = new Set(zb.map((s) => s.code));

  const user = getUser();
  const localTrades = listTrades();
  // 打通《交易日志》（tradelog.json）：用户在交易日志录一次未平仓与历史交割，纪律引擎自动共享持仓成本与连亏笔数
  let tlPositions = [];
  let tlSegments = [];
  try {
    const tl = await buildTradelog();
    tlPositions = computeOpenPositions(tl?.trades || []);
    tlSegments = tl?.segments || [];
  } catch { /* ignore */ }
  const mergedBuyTrades = [
    ...localTrades.filter((t) => t.side === 'buy' && t.cost != null),
    ...tlPositions.map((p) => ({ code: p.code, name: p.name, side: 'buy', cost: p.avgCost, ts: Date.now() })),
  ];
  const mergedPnlTrades = [
    ...localTrades.filter((t) => t.pnl != null),
    ...tlSegments.slice(-10).map((s, idx) => ({ code: s.code, name: s.name, pnl: s.pnlAmt, ts: idx })),
  ];
  const trades = localTrades;
  const watchCodes = (user.watchlist || []).map((w) => w.code).filter(Boolean);
  const tradeCodes = [...new Set([...trades.map((t) => t.code), ...tlPositions.map((p) => p.code)])].filter(Boolean);
  const scopeCodes = [...new Set([...watchCodes, ...tradeCodes])];

  const out = [];
  const liveMap = {};

  const setLive = (id, live) => { liveMap[id] = live; };

  // 非交易时段布防闸门：收盘/周末行情是静态快照，判定结果全是「昨天的回声」，
  // 统一标 off 不判定不弹窗（凌晨实测 gapVol 深夜「已触发」即此问题）。
  // auto:false 且没录入交易的规则保持 na —— 引导录入与交易时段无关。
  const inSession = phase === 'auction' || phase === 'auction_end' || phase === 'open';
  if (!inSession) {
    for (const r of RULES) setLive(r.id, r.auto || trades.length ? 'off' : 'na');
    prevHotSet = new Set(); // 清空涨停记忆，次日开盘重新积累，避免用隔夜状态误判炸板
    const offOut = RULES.map((r) => ({ ...r, live: liveMap[r.id] }));
    for (const r of offOut) lastLive.set(r.id, r.live);
    return offOut;
  }

  const qm = scopeCodes.length ? await loadQuotes(scopeCodes) : new Map();

  // 1) 竞价高开无量（严格仅在 9:15-9:30 竞价阶段触发，杜绝盘中全天微涨股误报 critical 告警）
  {
    const r = RULES.find((x) => x.id === 'gapVol');
    const inAuction = phase === 'auction' || phase === 'auction_end';
    let sample = null;
    if (inAuction) {
      for (const code of scopeCodes) {
        const q = qm.get(code);
        if (!q) continue;
        if ((q.pct ?? 0) >= 2 && q.volRatio != null && q.volRatio < 3) { sample = q; break; }
      }
    }
    if (!scopeCodes.length) setLive(r.id, 'na');
    else if (!inAuction) setLive(r.id, 'cleared');
    else if (sample) { setLive(r.id, 'triggered'); fire(r, `${sample.name} 竞价高开 ${(sample.pct).toFixed(1)}% 但量比仅 ${sample.volRatio}，疑似虚假强势`); }
    else setLive(r.id, 'armed');
  }

  // 2) 总龙头断板
  {
    const r = RULES.find((x) => x.id === 'chiefBroken');
    const { broken, prevMax } = chiefBrokenInfo(pools);
    if (broken) { setLive(r.id, 'triggered'); fire(r, `原 ${prevMax} 板总龙头断板，高度下降，当日不接力`); }
    else if (prevMax >= 3) setLive(r.id, 'armed');
    else setLive(r.id, 'cleared');
  }

  // 3) 主线集体低开 >2%
  {
    const r = RULES.find((x) => x.id === 'mainLineDown');
    const mains = (state?.reviewSnapshot?.tomorrowPlan?.directions?.go || []).map((g) => g.direction)
      .concat((tick?._forecastMainlines) || []);
    let hit = null;
    for (const m of mains) {
      const p = sectorPctOf(sectors, m);
      if (p != null && p < -2) { hit = { m, p }; break; }
    }
    if (!mains.length) setLive(r.id, 'na');
    else if (hit) { setLive(r.id, 'triggered'); fire(r, `主线 ${hit.m} 板块低开 ${hit.p.toFixed(1)}%，资金撤离，放弃该方向`); }
    else setLive(r.id, 'armed');
  }

  // 4) 打板后当日炸板（watch/trade 池中曾涨停、现炸板）
  {
    const r = RULES.find((x) => x.id === 'zhabanHit');
    let sample = null;
    for (const code of scopeCodes) {
      if (prevHotSet.has(code) && zbSet.has(code) && !ztSet.has(code)) {
        const z = zb.find((s) => s.code === code);
        sample = { code, name: z?.name || code, zha: z?.zhaCount || 0 };
        break;
      }
    }
    if (sample) { setLive(r.id, 'triggered'); fire(r, `${sample.name} 涨停开板（炸板 ${sample.zha} 次），按纪律当日无条件走`); }
    else if (scopeCodes.length) setLive(r.id, 'armed');
    else setLive(r.id, 'na');
  }

  // 5) 炸板率 / 跌停反超
  {
    const r = RULES.find((x) => x.id === 'panic');
    const zhaRate = tick?.zhaRate ?? null;
    const dt = tick?.dtCount ?? 0;
    const ztN = tick?.ztCount ?? 0;
    if (zhaRate == null && !dt && !ztN) setLive(r.id, 'cleared');
    else if ((zhaRate != null && zhaRate > 0.35) || (dt > ztN && dt > 0)) {
      setLive(r.id, 'triggered');
      fire(r, zhaRate != null && zhaRate > 0.35 ? `炸板率升至 ${(zhaRate * 100).toFixed(0)}%，退潮信号，全面降仓只卖不买` : `跌停 ${dt} 家反超涨停 ${ztN} 家，全面降仓只卖不买`);
    } else setLive(r.id, 'armed');
  }

  // 6) 止损（需持仓成本：同时检验跌破入场价 -3% 或 跌破日线 MA5）
  {
    const r = RULES.find((x) => x.id === 'stopLoss');
    if (!mergedBuyTrades.length) { setLive(r.id, 'na'); }
    else {
      let hit = null;
      for (const t of mergedBuyTrades) {
        if (t.side !== 'buy' || t.cost == null) continue;
        const q = qm.get(t.code);
        if (!q || q.price == null) continue;
        const pnlPct = (q.price - t.cost) / t.cost * 100;
        const bars = historyState.bars?.[t.code] || [];
        const ma5 = bars.length >= 5 ? +(bars.slice(-5).reduce((s, b) => s + (+b[2] || 0), 0) / 5).toFixed(2) : null;
        const breakMa5 = ma5 != null && q.price < ma5 * 0.992 && pnlPct < 0;
        if (pnlPct <= -3 || breakMa5) {
          hit = { t, pnlPct, ma5, breakMa5, price: q.price };
          break;
        }
      }
      if (hit) {
        setLive(r.id, 'triggered');
        const why = hit.pnlPct <= -3
          ? `跌破入场价 ${hit.pnlPct.toFixed(1)}%（≤-3%）`
          : `现价 ${hit.price} 跌破 MA5(${hit.ma5}) 且浮亏 ${hit.pnlPct.toFixed(1)}%`;
        fire(r, `${hit.t.name} ${why}，硬止损不摊平`);
      } else setLive(r.id, 'armed');
    }
  }

  // 7) 连亏 2 笔（融合交易日志已平仓段 + 当日纪律录入）
  {
    const r = RULES.find((x) => x.id === 'consecLoss');
    const withPnl = mergedPnlTrades.filter((t) => t.pnl != null);
    let streak = 0;
    for (const t of withPnl) { streak = t.pnl < 0 ? streak + 1 : 0; }
    if (!withPnl.length) setLive(r.id, 'na');
    else if (streak >= 2) { setLive(r.id, 'triggered'); fire(r, `已连续亏损 ${streak} 笔，当日停手复盘`); }
    else setLive(r.id, 'armed');
  }

  for (const r of RULES) out.push({ ...r, live: liveMap[r.id] || 'cleared' });

  // 更新 prevHotSet（本轮 watch/trade 池中处于涨停的 code，供下轮炸板判定）
  prevHotSet = new Set(scopeCodes.filter((c) => ztSet.has(c)));

  // 仅当状态变化（armed/cleared → triggered 的 fire 已在上面做；这里同步 lastLive 用于前端状态显示）
  for (const r of out) lastLive.set(r.id, r.live);

  return out;
}

// 供 state.js 每轮调用（不阻塞主流程）
export async function runDiscipline(state, phase) {
  try {
    await evaluateDiscipline(state, phase);
  } catch (e) {
    console.error('[discipline]', e.message);
  }
}

export function getDiscipline(phase) {
  // 默认值也按时段感知：收盘阶段首个 tick 要等 60 秒（phaseIntervals 收盘降频），
  // 期间不显示「布防中」误导用户（2026-11-06 补）
  const off = phase && !(phase === 'open' || phase === 'auction' || phase === 'auction_end');
  const rules = RULES.map((r) => ({ ...r, live: lastLive.get(r.id) || (off ? (r.auto ? 'off' : 'na') : (r.auto ? 'armed' : 'na')) }));
  return {
    rules,
    alerts: feed.slice().reverse(),
    log: getDisciplineLog(),
    trades: listTrades(),
    serverTime: Date.now(),
  };
}
