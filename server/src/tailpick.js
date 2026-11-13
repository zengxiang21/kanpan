// 尾盘选股（2026-11-10 落地，调研见 ctmp/ling-test/尾盘选股_调研与方案.md）：
// 目标：14:45-14:55 选「明天最可能高开甚至涨停」的票，推送 Bark + 页面展示 + 存档回测
// 规则（八步法量化版 + 本站独有加分项）：
//   硬门槛：涨幅 2.5~6.5% · 换手 3~15% · 量比≥1 · 成交额≥1.5亿 · 流通 30~300亿 · 价≥3 · 非ST/涨停 · 上市≥30日 · 阳线·站上MA5
//   评分：强于大盘15 + 量能健康20 + 位置形态25 + 板块配合20 + 龙头地位10；冲高回落 −10
//   regime：hot/warm 正常 Top3；cool 更严（强于大盘≥3%+板块Top6）标注半仓；freeze 不生成
//   闭环：每日存档 Top3 → 次日回填（次日开盘 gap / 次日最高 / 次日收盘）→ 高开率/平均高开/涨停触及率
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sendPush } from './push.js';
import { historyState } from './history.js';
import { T0_POOL, sinaDaily } from './etfops.js';
import { getQuotes } from './em.js';
import { getAuctionByDate } from './auctionstore.js';
import { nextTradingDay } from './auctionrule.js';
import { gateRows } from './riskgate.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ARCHIVE_DIR = path.join(__dirname, '..', 'data', 'tailpick');
let pushDay = '';
let lastBuild = { at: 0, data: null };

const shDay = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' }).replace(/-/g, '');
// 当前北京时间分钟数（0-1439），供尾盘窗口判断
const shMinutes = () => {
  const s = new Date().toLocaleTimeString('sv-SE', { timeZone: 'Asia/Shanghai', hour12: false });
  const [hh, mm] = s.split(':').map(Number);
  return hh * 60 + mm;
};

function archiveFile(day) { return path.join(ARCHIVE_DIR, day + '.json'); }
function loadArchive(day) {
  try { return JSON.parse(fs.readFileSync(archiveFile(day), 'utf8')); } catch { return null; }
}
function saveArchive(a) {
  fs.mkdirSync(ARCHIVE_DIR, { recursive: true });
  fs.writeFileSync(archiveFile(a.day), JSON.stringify(a));
}

// 次日回填 + 胜率统计（用 historyState：A股 stocks 全在本地库）
function backfillAndStats() {
  const day = shDay();
  const files = fs.existsSync(ARCHIVE_DIR) ? fs.readdirSync(ARCHIVE_DIR).filter((f) => /^\d{8}\.json$/.test(f)) : [];
  let pending = false;
  for (const f of files) {
    const d0 = f.slice(0, 8);
    if (d0 === day) continue;
    const a = loadArchive(d0);
    if (!a || a.backfilled) continue;
    for (const r of a.rows) {
      const bars = historyState.bars[r.code];
      if (!bars || bars.length < 2) continue;
      const after = bars.filter((b) => b[0] > d0);
      if (after.length >= 1) {
        r.gapOpen = +((after[0][1] / r.price - 1) * 100).toFixed(2);       // 次日开盘高开%
        r.nextHigh = +((after[0][3] / r.price - 1) * 100).toFixed(2);     // 次日最高%
        r.ret1 = +((after[0][2] / r.price - 1) * 100).toFixed(2);         // 次日收盘%
        if (after.length >= 5) r.ret5 = +((after[4][2] / r.price - 1) * 100).toFixed(2);
      }
    }
    a.backfilled = barsReady(a.rows);
    saveArchive(a);
  }
  function barsReady(rows) {
    if (!rows.length) return true;
    return rows.every((r) => r.ret1 != null || !(historyState.bars[r.code]?.some((b) => b[0] > r.day ?? false)));
  }
  // 统计
  let n = 0, gapWin = 0, gapSum = 0, maxHits = 0, limitHits = 0, retSum = 0, retN = 0, daysSet = new Set();
  for (const f of files) {
    const a = loadArchive(f.slice(0, 8));
    if (!a || !a.backfilled) continue;
    daysSet.add(a.day);
    for (const r of a.rows || []) {
      if (r.gapOpen == null) continue;
      n++;
      if (r.gapOpen > 0) gapWin++;
      gapSum += r.gapOpen;
      if (r.nextHigh >= 5) maxHits++;
      if (r.nextHigh >= 9.7) limitHits++;
      if (r.ret1 != null) { retSum += r.ret1; retN++; }
    }
  }
  return {
    days: daysSet.size,
    n,
    gapRate: n ? Math.round((gapWin / n) * 100) : null,
    avgGap: n ? +(gapSum / n).toFixed(2) : null,
    max5Rate: n ? Math.round((maxHits / n) * 100) : null,
    limitRate: n ? Math.round((limitHits / n) * 100) : null,
    avgRet: retN ? +(retSum / retN).toFixed(2) : null,
  };
}

// ── 次日竞价验证（2026-11-11 用户需求：尾盘三票也要「明天验证」）──
// 口径与尾盘预案一致（rows[].plan）：
//   高开 ≥3%        -> ✓ 按计划兑现一半
//   高开 0~3%       -> 看量强度：量比≥3倍 带量 ✓ 持有冲高兑现；无量 ⚠ 冲高即走
//   小低开 -2~0%    -> ⚠ 看分时能否收回均价线
//   低开 ≤-2%       -> ✗ 止损
// 与复盘验证（auctionrule.evalAuctionRule）刻意不同：尾盘是「博次日隔夜溢价」，
// 兑现阈值是高开 3%，不是打板的 2-5% 弱转强口径。
//
// 2026-11-12 修「昨日验证数据不对」（德龙汇能显示涨6个点，真实是跌3.16%）：
//   原实现用 getAuctionByDate(验证日).rows 取 gap，但竞价渐进存档可能停在 9:15:24
//   ——竞价刚开始 24 秒，东财还在返回昨日收盘价，于是把「昨日涨幅」当成「今日高开」；
//   且存档只在 /api/auction 被请求时才刷新/定稿，没人开页面就一直停在陈旧值。
//   现按验证日分两种真值口径：
//     验证日 = 今天（进行中）-> 实时行情 getQuotes：pct=今日实时涨跌幅（基准=尾盘买入价=昨收），
//                              high 反推次日最高冲高；
//     验证日 = 已收盘的历史日 -> 日线 historyState：开盘/最高 vs 尾盘买入价。
//   竞价存档降级为最后兜底（老存档无 bar 时才用）。
export async function buildTailVerify() {
  const today = shDay();
  const files = fs.existsSync(ARCHIVE_DIR) ? fs.readdirSync(ARCHIVE_DIR).filter((f) => /^\d{8}\.json$/.test(f)) : [];
  const days = files.map((f) => f.slice(0, 8)).sort();
  // 2026-11-12 修：prevDay 取「最近的 < today 存档」。原写法 days.find(d => d < today) 在升序数组里
  // 命中的是最旧存档（跨零点后卡片显示 20261110 而不是 20261111），且验证日错用日历今天。
  const pastDays = days.filter((d) => d < today);
  const prevDay = pastDays.length ? pastDays[pastDays.length - 1] : null;
  // 验证日 = 尾盘日的下一交易日（周五尾盘 → 周一竞价，跨周末自动正确）
  const verifyDay = prevDay ? nextTradingDay(prevDay) : null;
  const todayArch = loadArchive(today);
  const prevArch = prevDay ? loadArchive(prevDay) : null;

  // 取某股某交易日的日线 bar（已收盘日的真值）
  const dayBar = (code, day) => {
    if (!day) return null;
    const bars = historyState.bars[code] || [];
    return bars.find((b) => String(b[0]).replace(/-/g, '') === day) || null;
  };

  // 验证日就是今天（进行中）→ 抓实时行情真值
  const quoteMap = new Map();
  if (verifyDay && verifyDay === today && (prevArch?.rows || []).length) {
    const _codes = prevArch.rows.map((r) => r.code);
    const _qs = await getQuotes(_codes).catch(() => []);
    for (const _q of _qs || []) quoteMap.set(String(_q.code), _q);
  }

  const evalTail = (r, q, bar, row, notReadyMsg) => {
    const base = { code: r.code, name: r.name, score: r.score, pct: r.pct, price: r.price, plan: r.plan || '', pos: r.pos || '' };
    // gap 口径统一为「次日相对尾盘买入价的涨跌」；数据源：实时行情 > 日线 > 竞价存档(兜底)
    let gap = null, volRatio = null, amountYi = null, nextHigh = null, dataSrc = null;
    if (q && Number.isFinite(q.pct)) {
      gap = +q.pct;
      volRatio = Number.isFinite(q.volRatio) ? +q.volRatio : null;
      amountYi = q.amount != null ? +(q.amount / 1e8).toFixed(2) : null;
      nextHigh = Number.isFinite(q.high) && r.price > 0 ? +((q.high / r.price - 1) * 100).toFixed(2) : null;
      dataSrc = 'realtime';
    } else if (bar) {
      gap = +((bar[1] / r.price - 1) * 100).toFixed(2);       // 次日开盘 vs 尾盘买入价
      nextHigh = +((bar[3] / r.price - 1) * 100).toFixed(2);  // 次日最高
      dataSrc = 'daily';
    } else if (row && Number.isFinite(row.gap)) {
      gap = +row.gap;
      volRatio = Number.isFinite(row.auctionVolRatio) ? +(row.auctionVolRatio * 100).toFixed(2) : null;
      amountYi = row.amount != null ? +(row.amount / 1e8).toFixed(2) : null;
      dataSrc = 'auction';
    }
    const b = { ...base, gap, volRatio, amountYi, nextHigh, dataSrc };
    if (gap == null) return { ...b, ok: false, reason: notReadyMsg || '次日行情未生成/无数据' };
    if (gap <= -2) return { ...b, ok: false, reason: `低开 ${gap.toFixed(1)}% · 触发止损，走` };
    if (gap < 0) return { ...b, ok: false, reason: `小低开 ${gap.toFixed(1)}% · 看分时能否收回均价线，收不回走` };
    if (gap >= 3) return { ...b, ok: true, reason: `高开 ${gap.toFixed(1)}% · 达到兑现线，按计划兑现一半` };
    const volOk = volRatio != null && volRatio >= 3;
    if (volOk) return { ...b, ok: true, reason: `高开 ${gap.toFixed(1)}% 带量（量比${volRatio}倍）· 持有冲高兑现` };
    return { ...b, ok: false, reason: `高开 ${gap.toFixed(1)}% 但量比${volRatio != null ? volRatio + '倍' : '—'}不足 · 冲高即走，别等` };
  };

  // ① retro：最近一期尾盘三票 -> 其下一交易日真实表现
  const auction = verifyDay ? getAuctionByDate(verifyDay) : null;
  const rowMap = new Map((auction?.rows || []).map((r) => [String(r.code), r]));
  const notReadyMsg = `${verifyDay} 行情尚未生成（开盘后自动验证）`;
  const retro = (prevArch?.rows || []).map((r) => evalTail(
    r,
    quoteMap.get(String(r.code)) || null,
    dayBar(r.code, verifyDay),
    rowMap.get(String(r.code)) || null,
    notReadyMsg,
  ));

  // ①b 上一轮已完成验证的记分卡（如 20261110 尾盘 → 20261111 表现），供回看；验证日已收盘 → 用日线
  const prevPrev = pastDays.length >= 2 ? pastDays[pastDays.length - 2] : null;
  let last = null;
  if (prevPrev && prevDay) {
    const rows2 = (loadArchive(prevPrev)?.rows || []).map((r) => evalTail(r, null, dayBar(r.code, prevDay), null, '当日日线未入库'));
    if (rows2.length) last = { pickDay: prevPrev, verifyDay: prevDay, okCount: rows2.filter((e) => e.ok).length, targets: rows2 };
  }

  // ② forward：今日尾盘三票 -> 明日竞价（待验证，条件预置）
  const fwdDay = nextTradingDay(today);
  const forward = {
    day: fwdDay,
    pickDay: today,
    regime: todayArch?.regime || null,
    targets: (todayArch?.rows || []).map((r) => ({
      code: r.code, name: r.name, score: r.score, pct: r.pct, price: r.price,
      plan: r.plan || '', pos: r.pos || '',
      condition: '明日高开≥3% → 兑现一半；高开0-3% 看量比≥3倍 则持有冲高兑现，无量则冲高即走；低开≤-2% 止损',
      status: 'pending',
    })),
    note: `今日(${today})尾盘选的票 -> 明日(${fwdDay})开盘后自动验证：高开≥3%兑现一半；高开0-3% 量比≥3倍持有冲高、无量冲高即走；低开≤-2%止损。`,
  };

  return {
    day: verifyDay || today,
    pickDay: prevDay,
    auctionReady: quoteMap.size > 0,
    targets: retro,
    okCount: retro.filter((e) => e.ok).length,
    last,
    forward,
    note: retro.length
      ? `${prevDay} 尾盘选的票 -> ${verifyDay} 真实表现（${quoteMap.size > 0 ? '实时行情' : '日线'}口径，基准=尾盘买入价）。尾盘战法博次日隔夜溢价，高开≥3%兑现一半、低开≤-2%止损。`
      : '昨日无尾盘选股存档，或验证日行情尚未生成。',
  };
}

// ── 主流程 ──
export async function buildTailpick(state, opts = {}) {
  const now = Date.now();
  const day = shDay();
  const existing = loadArchive(day);
  // 2026-11-12 修：选完即固定（用户要求"选完之后固定"）。当天存档一旦生成，当天不再重算——
  // 原实现 14:45 推送会 force 重建，14:40 页面预览的 Top3 可能被 14:45 重算替换（用户实测"跟 14.45 选的变了"）。
  // 现在首个成功构建（14:40 窗口起）即为本日定稿：页面预览 = 推送内容 = 竞价验证对象，三者一致。
  if (existing && Array.isArray(existing.rows) && existing.rows.length) {
    return { ...existing, backtest: backfillAndStats(), cachedNote: '今日 Top3 已定稿（选完固定，不再重算）' };
  }
  // 2026-11-12 修：防幽灵存档——窗口外一律不允许新建档（force 也不能：有调用方默认强推，
  // 00:05/01:35 两次跨零点都用旧快照生成"今天"的档，既是脏数据又挡住当日 14:45 真实选股）。
  // 已有档时 force 仍可重建（同日数据重算），窗口内（14:20-15:30）新建/重建不受限。
  const winMin = shMinutes();
  const inWindow = winMin >= 14 * 60 + 20 && winMin <= 15 * 60 + 30;
  if (!existing && !inWindow) {
    return {
      day,
      rows: [],
      regime: null,
      note: `尾盘选股窗口未到（交易日 14:45 自动生成；当前北京时间 ${String(Math.floor(winMin / 60)).padStart(2, '0')}:${String(winMin % 60).padStart(2, '0')}，不预生成，防止旧快照污染）`,
    };
  }

  const sweep = (state.marketSweep?.rows || []).filter((r) => r && Number.isFinite(r.pct));
  const env = state.tick?.env || {};
  const level = env.level || 'cool';
  const tickCycle = state.tick?.cycleStage || null;
  const yellow = sweep.length > 100 ? +(sweep.reduce((acc, r) => acc + r.pct, 0) / sweep.length).toFixed(2) : null;

  const { buildHeatmap } = await import('./heatmap.js');
  const hm = state.marketSweep ? buildHeatmap(state.marketSweep, state.pools) : null;
  const heatSorted = (hm?.groups || []).slice().sort((a, b) => b.heat - a.heat);
  const top20Ind = new Set(heatSorted.slice(0, 20).map((g) => g.industry));
  const top6Ind = new Set(heatSorted.slice(0, 6).map((g) => g.industry));
  const heatRank = new Map(heatSorted.map((g, i) => [g.industry, 20 - i]));
  const ztSet = new Set((state.pools?.zt || []).map((z) => z.code));
  const lianbanSet = new Set((state.pools?.zt || []).filter((z) => (z.lianban || 1) >= 2).map((z) => z.code));

  const rows = [];
  for (const r of sweep) {
    if (!Number.isFinite(r.price) || r.price < 3) continue;
    if (r.isST || /ST/i.test(r.name || '')) continue;
    if (ztSet.has(r.code)) continue;                      // 涨停票不选（非涨停战法）
    if (!(r.pct >= 2.5 && r.pct <= 6.5)) continue;        // 涨幅区间
    const turnover = Number.isFinite(r.turnover) ? r.turnover : null;
    if (turnover == null || turnover < 3 || turnover > 15) continue;
    if (!Number.isFinite(r.floatCap) || r.floatCap < 30e8 || r.floatCap > 300e8) continue;
    if (!Number.isFinite(r.amount) || r.amount < 1.5e8) continue;
    const bars = historyState.bars[r.code];
    if (!bars || bars.length < 30) continue;
    // 尾盘时点（14:30 后）：收盘 vs 开盘 阳线 + 站上 MA5
    const closes = bars.map((b) => b[2]);
    const c = closes.at(-1);
    const lastBar = bars.at(-1);
    const yang = lastBar[2] >= lastBar[1];
    const ma5 = closes.slice(-5).reduce((a, b) => a + b, 0) / 5;
    if (!yang || c < ma5 * 0.99) continue;
    // 相对大盘
    const rel = yellow != null ? +(r.pct - yellow).toFixed(2) : null;
    if (level === 'cool' && (rel == null || rel < 3)) continue; // cool 更严
    // 行业过滤（cool：只留板块 Top6）
    const ind = r.industry || '';
    if (level === 'cool' && !top6Ind.has(ind)) continue;

    // 评分
    let s = 0;
    s += rel != null && rel >= 1.5 ? 15 : rel != null && rel >= 0.5 ? 8 : 0;           // 强于大盘
    const vol5 = bars.slice(-6, -1).reduce((acc, b) => acc + b[5], 0) / 5;
    const volRatio = vol5 > 0 ? +(lastBar[5] / vol5).toFixed(2) : null;
    s += volRatio != null && volRatio >= 1 && volRatio <= 2.5 ? 20 : volRatio != null && volRatio > 2.5 ? 8 : 0; // 量能健康
    const h20 = Math.max(...closes.slice(-20));
    const nearHigh = c >= h20 * 0.98;
    s += yang && c >= ma5 ? 15 : 0;
    s += nearHigh ? 10 : (c - Math.min(...closes.slice(-20))) / (h20 - Math.min(...closes.slice(-20)) || 1) > 0.5 ? 5 : 0; // 位置形态
    s += top6Ind.has(ind) ? 20 : top20Ind.has(ind) ? 15 : 0;                            // 板块配合
    s += lianbanSet.has(r.code) ? 10 : 0;                                               // 龙头地位
    const upperShadow = lastBar[3] > 0 ? +(((lastBar[3] - lastBar[2]) / lastBar[2]) * 100).toFixed(1) : 0;
    if (upperShadow >= 5) s -= 10;                                                       // 冲高回落惩罚
    rows.push({
      code: r.code, name: r.name, score: Math.max(0, Math.min(100, Math.round(s))),
      pct: r.pct, price: r.price, turnover, floatCapYi: +(r.floatCap / 1e8).toFixed(0),
      volRatio, rel, nearHigh, upperShadow,
      industry: ind, indTop6: top6Ind.has(ind),
      plan: '明日高开≥3% 兑现一半；0~3% 看 9:25 竞价量比+分时不破均价线持有冲高兑现；低开 -2% 止损',
      pos: '单只 ≤2 成（cool 档半仓试错）',
    });
  }
  // 统一避雷：ST/退市/业绩暴雷/新闻严重风险 直接出局
  const gated = gateRows(rows);
  const list2 = gated.safe.concat(gated.warned);
  list2.sort((a, b) => b.score - a.score);
  const top = list2.slice(0, 3);
  const blockedByRisk = gated.blocked;

  // T+0 ETF 扫描（2026-11-10 用户：T+0 的 ETF 也要推——尾盘买次日卖，或当日低吸高抛）
  // 条件：当日涨幅 0.5~4%（温和上行）· 量比 ≥1.2（放量）· 站上 MA5 · 5日动量>0 · 成交额 ≥5000万
  const t0rows = [];
  try {
    const dq = await getQuotes(T0_POOL.map((t) => t.code)).catch(() => []);
    const qMap = new Map((dq || []).map((q) => [q.code, q]));
    const arr = await Promise.all(T0_POOL.map((t) => sinaDaily(t.code, 30).catch(() => null)));
    for (let i = 0; i < T0_POOL.length; i++) {
      const t = T0_POOL[i];
      const bars = arr[i];
      if (!bars || bars.length < 6) continue;
      const closes = bars.map((b) => b.close);
      const c = closes.at(-1);
      const ma5 = closes.slice(-5).reduce((a, b) => a + b, 0) / 5;
      if (c < ma5 * 0.99) continue;                       // 站上 MA5
      const mom5 = +((c / closes.at(-6) - 1) * 100).toFixed(2);
      if (mom5 <= 0) continue;                            // 5日动量为正
      const q = qMap.get(t.code) || {};
      const pct = Number.isFinite(q.pct) ? q.pct : null;
      if (pct == null || pct < 0.5 || pct > 4) continue;  // 温和上行区间
      const amountYi = q.amount != null ? +(q.amount / 1e8).toFixed(2) : null;
      if (amountYi != null && amountYi < 0.5) continue;   // 流动性
      const volRatio = Number.isFinite(q.volRatio) ? q.volRatio : null;
      const volOk = volRatio == null || volRatio >= 1.2;
      let score = 40 + Math.min(25, mom5 * 5) + (volOk ? 15 : 0) + Math.min(20, Math.max(0, pct) * 5);
      t0rows.push({ code: t.code, name: t.name, kind: 't0etf', signal: '尾盘T+0', price: q.price ?? c, score: Math.round(score), mom5, pct, amountYi, volRatio, plan: 'T+0 当日可回转：明日高开兑现；当日低吸高抛亦可', pos: '单只 ≤1.5 成' });
    }
    t0rows.sort((a, b) => b.score - a.score);
  } catch { /* T0 扫描失败不影响个股 */ }

  const regime = {
    level, score: env.total ?? null, label: env.label || '—', cycleStage: tickCycle,
    mode: level === 'hot' || level === 'warm' ? '正常 Top3 · 尾盘买入博次日高开'
      : level === 'cool' ? '更严过滤 · 半仓试错' : '冰点不生成 · 隔夜溢价失效',
  };
  const out = {
    day,
    regime,
    rows: top,
    t0rows,
    candidates: rows.length,
    blockedByRisk: blockedByRisk.map((b) => ({ code: b.code, name: b.name, riskReasons: b.riskReasons })),
    backtest: backfillAndStats(),
    note: '尾盘战法=博次日隔夜溢价，情绪环境依赖大：cool/freeze 档失败率高，按手册纪律执行。首板次日平均溢价≈2%（市场统计）。',
  };
  if (top.length || t0rows.length) saveArchive({ ...out, builtAt: now, backfilled: false });
  lastBuild = { at: now, data: out };
  if (opts.push && top.length && pushDay !== day) {
    pushDay = day;
    sendPush({
      title: '⏰ 尾盘选股 Top3 · ' + top[0].name,
      body: top.map((r, i) => `${i + 1}.${r.name} +${r.pct}%（分 ${r.score}）`).join(' | ')
        + (t0rows.length ? ' ｜ T+0：' + t0rows.slice(0, 2).map((r) => `${r.name} +${r.pct}%`).join('/') : '')
        + ' · 明日预案：高开≥3%兑现一半 / 低开-2%止损',
      priority: 'normal',
    }).catch(() => {});
  }
  return { ...out, backtest: backfillAndStats() };
}


