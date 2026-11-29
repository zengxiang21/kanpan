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
import { industryOf } from './industries.js';
import { T0_POOL, sinaDaily } from './etfops.js';
import { getQuotes, getMinute } from './em.js';
import { getAuctionByDate } from './auctionstore.js';
import { nextTradingDay } from './auctionrule.js';
import { gateRows } from './riskgate.js';
import { computeCyq, computeStockGene } from './stockgene.js';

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
    if (!a) continue;
    // 2026-11-15 修：历史库日期是 YYYY-MM-DD，d0 是 YYYYMMDD——字符串比较 '-'<'1' 永远不命中，
    // 回填从上线起就是空转还被置 backfilled=true。统一归一为 YYYYMMDD 再比。
    const hasGap = (a.rows || []).some((r) => r.price != null && r.gapOpen == null);
    if (a.backfilled && !hasGap) continue;
    for (const r of a.rows || []) {
      if (r.price == null) continue;
      const bars = historyState.bars[r.code] || [];
      const after = bars.filter((b) => String(b[0]).replace(/-/g, '') > d0);
      if (after.length >= 1 && r.gapOpen == null) {
        r.gapOpen = +((after[0][1] / r.price - 1) * 100).toFixed(2);       // 次日开盘高开%
        r.nextHigh = +((after[0][3] / r.price - 1) * 100).toFixed(2);     // 次日最高%
        r.ret1 = +((after[0][2] / r.price - 1) * 100).toFixed(2);         // 次日收盘%
        if (after.length >= 5) r.ret5 = +((after[4][2] / r.price - 1) * 100).toFixed(2);
      }
    }
    a.backfilled = barsReady(a.rows || [], d0);
    saveArchive(a);
  }
  function barsReady(rows, d0n) {
    if (!rows.length) return true;
    return rows.every((r) => r.ret1 != null || r.price == null
      || !(historyState.bars[r.code] || []).some((b) => String(b[0]).replace(/-/g, '') > d0n));
  }
  // 统计
  let n = 0, gapWin = 0, gapSum = 0, maxHits = 0, limitHits = 0, retSum = 0, retN = 0, daysSet = new Set();
  for (const f of files) {
    const a = loadArchive(f.slice(0, 8));
    if (!a || !a.backfilled) continue;
    let hadTrade = false;
    for (const r of a.rows || []) {
      if (r.gapOpen == null) continue;
      hadTrade = true;
      n++;
      if (r.gapOpen > 0) gapWin++;
      gapSum += r.gapOpen;
      if (r.nextHigh >= 5) maxHits++;
      if (r.nextHigh >= 9.7) limitHits++;
      if (r.ret1 != null) { retSum += r.ret1; retN++; }
    }
    if (hadTrade) daysSet.add(a.day);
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
  // 2026-11-12 修：prevDay 取「最近的 < today 且实际选出过票的存档」，
  // 2026-11-26 修：大跌/冰点空仓日也会归档（rows: []），必须过滤掉空仓日，避免冲掉上期有票的次日验证卡。
  const pastDays = days.filter((d) => d < today && (loadArchive(d)?.rows || []).length > 0);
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

  // 验证日就是今天且已进入盘中/竞价（北京时间 >= 09:15）→ 才允许抓实时行情真值！
  // 修复跨零点假高开 Bug：00:00-09:15 东财 getQuotes 返回的是昨日收盘涨幅，绝不能冒充今日高开！
  const nowMin = shMinutes();
  const isTodayMarketStarted = verifyDay && verifyDay === today && nowMin >= 9 * 60 + 15;
  const quoteMap = new Map();
  if (isTodayMarketStarted && (prevArch?.rows || []).length) {
    const _codes = prevArch.rows.map((r) => r.code);
    const _qs = await getQuotes(_codes).catch(() => []);
    for (const _q of _qs || []) quoteMap.set(String(_q.code), _q);
  }

  const evalTail = (r, q, bar, row, notReadyMsg) => {
    const base = { code: r.code, name: r.name, score: r.score, pct: r.pct, price: r.price, plan: r.plan || '', pos: r.pos || '' };
    // gap 口径统一为「次日相对尾盘买入价的涨跌」；数据源：实时行情(>=9:15) > 日线 > 竞价存档(兜底)
    let gap = null, closePct = null, volRatio = null, amountYi = null, nextHigh = null, dataSrc = null;
    if (q && Number.isFinite(q.pct)) {
      const openGap = q.open > 0 && r.price > 0 ? +((q.open / r.price - 1) * 100).toFixed(2) : +q.pct;
      gap = openGap;
      closePct = +Number(q.pct).toFixed(2);
      volRatio = Number.isFinite(q.volRatio) ? +q.volRatio : null;
      amountYi = q.amount != null ? +(q.amount / 1e8).toFixed(2) : null;
      nextHigh = Number.isFinite(q.high) && r.price > 0 ? +((q.high / r.price - 1) * 100).toFixed(2) : null;
      dataSrc = 'realtime';
    } else if (bar) {
      gap = +((bar[1] / r.price - 1) * 100).toFixed(2);       // 次日开盘 vs 尾盘买入价
      closePct = +((bar[2] / r.price - 1) * 100).toFixed(2);  // 次日收盘
      nextHigh = +((bar[3] / r.price - 1) * 100).toFixed(2);  // 次日最高
      dataSrc = 'daily';
    } else if (row && Number.isFinite(row.gap)) {
      gap = +row.gap;
      volRatio = Number.isFinite(row.auctionVolRatio) ? +(row.auctionVolRatio * 100).toFixed(2) : null;
      amountYi = row.amount != null ? +(row.amount / 1e8).toFixed(2) : null;
      dataSrc = 'auction';
    }
    const b = { ...base, gap, closePct, volRatio, amountYi, nextHigh, dataSrc };
    if (gap == null) return { ...b, ok: null, pending: true, reason: notReadyMsg || '待 9:15 开盘后自动验证' };
    if (gap <= -2) return { ...b, ok: false, reason: `低开 ${gap.toFixed(1)}% · 触发止损线` };
    if (gap < 0) return { ...b, ok: false, reason: `小低开 ${gap.toFixed(1)}% · 看分时能否收回均价` };
    if (gap >= 3) return { ...b, ok: true, reason: `高开 ${gap.toFixed(1)}% · 达兑现线，先落袋一半` };
    const volOk = volRatio != null && volRatio >= 3;
    if (volOk) return { ...b, ok: true, reason: `高开 ${gap.toFixed(1)}% 带量（${volRatio}倍）· 冲高兑现` };
    return { ...b, ok: false, reason: `高开 ${gap.toFixed(1)}% 但量比不足 · 冲高即走` };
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
  if (prevPrev) {
    const lastVerifyDay = nextTradingDay(prevPrev);
    const rows2 = (loadArchive(prevPrev)?.rows || []).map((r) => evalTail(r, null, dayBar(r.code, lastVerifyDay), null, '当日日线未入库'));
    if (rows2.length) last = { pickDay: prevPrev, verifyDay: lastVerifyDay, okCount: rows2.filter((e) => e.ok).length, targets: rows2 };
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
  // 2026-11-15 修：回填必须先于窗口/存档守卫——周末或窗口外调用在此提前 return，
  // 历史存档的回填就永远不跑（实测 11-10~12 三档 backfilled=true 却一字未填）
  const backtest = backfillAndStats();
  const existing = loadArchive(day);
  // 2026-11-12 修：选完即固定（用户要求"选完之后固定"）。当天存档一旦生成，当天不再重算——
  // 原实现 14:45 推送会 force 重建，14:40 页面预览的 Top3 可能被 14:45 重算替换（用户实测"跟 14.45 选的变了"）。
  // 现在首个成功构建（14:40 窗口起）即为本日定稿：页面预览 = 推送内容 = 竞价验证对象，三者一致。
  // 2026-11-26 修：空仓定稿日（rows=[] 且 builtAt!=null）也认可为当日有效存档（仅允许 14:45 force 复核一次），
  // 避免大跌日无票时永远回退显示前一天老票，让用户误以为页面没刷新。
  if (existing && Array.isArray(existing.rows) && (existing.rows.length > 0 || (existing.builtAt != null && !opts.force))) {
    return {
      ...existing,
      backtest,
      cachedNote: existing.rows.length ? '今日 Top3 已定稿（选完固定，不再重算）' : '今日尾盘扫描已完成（无达标标的，空仓观望）',
    };
  }
  // 2026-11-12 修：防幽灵存档——窗口外一律不允许新建档（force 也不能：有调用方默认强推，
  // 00:05/01:35 两次跨零点都用旧快照生成"今天"的档，既是脏数据又挡住当日 14:45 真实选股）。
  // 已有档时 force 仍可重建（同日数据重算），窗口内（14:20-15:30）新建/重建不受限。
  const winMin = shMinutes();
  const inWindow = winMin >= 14 * 60 + 20 && winMin <= 15 * 60 + 30;
  if (!existing && !inWindow) {
    // 非窗口期不留白：自动回显最近一期已定稿存档，并明确标注“今日新票 14:45 生成”
    const files = fs.existsSync(ARCHIVE_DIR) ? fs.readdirSync(ARCHIVE_DIR).filter((f) => /^\d{8}\.json$/.test(f)).sort() : [];
    const latestFile = files.filter((f) => f.slice(0, 8) < day).at(-1);
    const latestArch = latestFile ? loadArchive(latestFile.slice(0, 8)) : null;
    const latestHasRows = !!(latestArch?.rows?.length);
    return {
      ...(latestArch || {}),
      day: latestArch?.day || day,
      today: day,
      isLatestArchive: !!latestArch,
      inWindow: false,
      rows: latestArch?.rows || [],
      t0rows: latestArch?.t0rows || [],
      regime: latestArch?.regime || null,
      backtest,
      note: latestArch
        ? (latestHasRows
          ? `当前非尾盘窗口（14:45 自动出今日新票），展示最近一期定稿（${latestArch.day}）`
          : `${latestArch.day} 尾盘已扫描：${latestArch.emptyReason || '当日无符合硬门槛标的（宁缺毋滥，空仓观望）'}；今日新票 14:45 自动生成`)
        : `尾盘选股窗口未到（交易日 14:45 自动生成；当前 ${String(Math.floor(winMin / 60)).padStart(2, '0')}:${String(winMin % 60).padStart(2, '0')}）`,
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
  const top15Ind = new Set(heatSorted.slice(0, 15).map((g) => g.industry));
  const top6Ind = new Set(heatSorted.slice(0, 6).map((g) => g.industry));
  const ztSet = new Set((state.pools?.zt || []).map((z) => z.code));
  const prevZtSet = new Set((state.pools?.prevZt || []).map((z) => z.code));

  // freeze 冰点日直接不选股（隔夜溢价失效）
  const rows = [];
  if (level !== 'freeze') {
    for (const r of sweep) {
      if (!Number.isFinite(r.price) || r.price < 3) continue;
      if (r.isST || /ST/i.test(r.name || '')) continue;
      if (ztSet.has(r.code)) continue;
      // v2 实证收紧：涨幅 3.0~6.2%（剔除弱小阳与临近涨停透支）；换手 5.0~12.5%（实证 <4.5% 全亏、>13% 易隔日大面）
      if (!(r.pct >= 3.0 && r.pct <= 6.2)) continue;
      const turnover = Number.isFinite(r.turnover) ? r.turnover : null;
      if (turnover == null || turnover < 5.0 || turnover > 12.5) continue;
      if (!Number.isFinite(r.floatCap) || r.floatCap < 30e8 || r.floatCap > 300e8) continue;
      if (!Number.isFinite(r.amount) || r.amount < 1.8e8) continue;

      const bars = historyState.bars[r.code];
      if (!bars || bars.length < 25) continue;
      const histBars = String(bars.at(-1)[0]).replace(/-/g, '') === day ? bars.slice(0, -1) : bars;
      if (histBars.length < 20) continue;
      const histCloses = histBars.map((b) => b[2]);

      // v2 核心修复：全部改用今日 14:45 实时数据（r.price / r.open / r.high / r.volRatio），不再误用昨日K线！
      const livePx = r.price;
      const liveOpen = Number.isFinite(r.open) && r.open > 0 ? r.open : null;
      const liveHigh = Number.isFinite(r.high) && r.high > 0 ? r.high : livePx;
      const isTodayYang = liveOpen != null ? livePx >= liveOpen : r.pct > 0;
      const liveMa5 = (histCloses.slice(-4).reduce((a, b) => a + b, 0) + livePx) / 5;
      if (!isTodayYang || livePx < liveMa5) continue;

      // 今日真实上影线：>2.2% 说明午后已有明显抛压冲高回落，直接剔除！
      const upperShadow = liveHigh > livePx ? +(((liveHigh - livePx) / livePx) * 100).toFixed(2) : 0;
      if (upperShadow > 2.2) continue;

      // 今日真实量比（优先东财实时量比，缺失则用今日成交量(股) vs 近5日均量(股)——修复原读不存在的 b[6] Bug）
      const avgVol5 = histBars.slice(-5).reduce((acc, b) => acc + (Number(b[5]) || 0), 0) / 5;
      const volRatio = Number.isFinite(r.volRatio) && r.volRatio > 0
        ? +Number(r.volRatio).toFixed(2)
        : (avgVol5 > 0 && Number.isFinite(r.volume) && r.volume > 0 ? +(r.volume / avgVol5).toFixed(2) : null);
      if (volRatio != null && volRatio < 1.0) continue;

      const rel = yellow != null ? +(r.pct - yellow).toFixed(2) : null;
      if (level === 'cool' && (rel == null || rel < 3.0)) continue;
      const ind = industryOf(r.code) || r.industry || '其他';
      if (level === 'cool' && !top6Ind.has(ind)) continue;

      // 近 15 日涨停基因检测（修复原 lianbanSet 死代码 Bug！）
      let hasZtGene = prevZtSet.has(r.code);
      if (!hasZtGene) {
        const recent = histBars.slice(-15);
        for (let k = 1; k < recent.length; k++) {
          if (recent[k - 1][2] > 0 && (recent[k][2] / recent[k - 1][2] - 1) >= 0.095) {
            hasZtGene = true;
            break;
          }
        }
      }

      // v2 量化评分（满分 100）
      let s = 0;
      s += rel != null && rel >= 2.0 ? 15 : rel != null && rel >= 1.0 ? 9 : 0;                    // 强于大盘
      s += volRatio != null && volRatio >= 1.2 && volRatio <= 2.6 ? 18 : volRatio != null && volRatio > 2.6 ? 8 : 6; // 量能温和放大
      s += upperShadow <= 0.6 ? 16 : upperShadow <= 1.4 ? 10 : 4;                                 // 光头强收（核心防回落）
      const h20 = Math.max(...histCloses.slice(-20));
      const nearHigh = livePx >= h20 * 0.97;
      s += nearHigh ? 14 : 6;                                                                     // 贴近20日新高（无套牢压制）
      s += top6Ind.has(ind) ? 20 : top15Ind.has(ind) ? 12 : 0;                                    // 主线板块配合
      s += hasZtGene ? 12 : 0;                                                                    // 股性/涨停基因（实证高溢价核心）
      if (turnover >= 6.5 && turnover <= 11.0) s += 5;                                            // 黄金换手加分

      rows.push({
        code: r.code, name: r.name, score: Math.max(0, Math.min(100, Math.round(s))),
        pct: +Number(r.pct).toFixed(2), price: livePx, turnover: +turnover.toFixed(1),
        floatCapYi: +(r.floatCap / 1e8).toFixed(0),
        volRatio, rel, nearHigh, upperShadow, hasZtGene,
        industry: ind, indTop6: top6Ind.has(ind),
        plan: '明日高开≥3% 兑现一半；0~3% 看量比与均价线；低开 -2% 止损',
        pos: level === 'cool' ? '单只 ≤1 成（防御轻仓）' : '单只 ≤2 成',
      });
    }
  }
  // 统一避雷：ST/退市/业绩暴雷/新闻严重风险 直接出局
  const gated = gateRows(rows);
  const list2 = gated.safe.concat(gated.warned);
  list2.sort((a, b) => b.score - a.score);

  // 分时承接与尾盘偷袭排雷（对初筛 Top 12 拉取分时走势检验）：
  //   1) VWAP 均价线上方驻留占比 >= 75% → +12分（全天真金白银承接）
  //   2) 尾盘最后 25 分钟偷袭急拉（14:15 前涨幅 < 0.8% 且全天 >65% 涨幅在 14:15 后发生）→ -25分并标记 lateSneak
  //   3) 午后回撤极小（13:00-14:40 最大回撤 < 1.8%）→ +6分（抗跌稳健）
  const topCandidates = list2.slice(0, 12);
  await Promise.all(topCandidates.map(async (item) => {
    try {
      const m = await getMinute(item.code);
      const pts = m?.points || [];
      const pc = m?.prevClose;
      if (pts.length >= 30 && pc > 0) {
        const aboveCount = pts.filter((p) => p.avg > 0 && p.price >= p.avg * 0.998).length;
        const vwapStayPct = Math.round((aboveCount / pts.length) * 100);
        item.vwapStayPct = vwapStayPct;

        // 找 14:15 附近的价格点检验是否尾盘偷袭
        const p1415 = [...pts].reverse().find((p) => p.t && p.t <= '14:15') || pts[Math.floor(pts.length * 0.78)];
        const pct1415 = p1415 ? +(((p1415.price - pc) / pc) * 100).toFixed(2) : null;
        const lateGainRatio = (pct1415 != null && item.pct > 0) ? (item.pct - pct1415) / item.pct : 0;
        const lateSneak = pct1415 != null && pct1415 < 0.8 && lateGainRatio >= 0.65;
        item.lateSneak = lateSneak;

        if (lateSneak) {
          item.score = Math.max(0, item.score - 25);
          item.intradayTag = `⚠️ 14:15后偷袭急拉(14:15仅+${pct1415}%)`;
        } else if (vwapStayPct >= 75) {
          item.score = Math.min(100, item.score + 12);
          item.intradayTag = `✓ 均价线上承接${vwapStayPct}%`;
        } else if (vwapStayPct < 45) {
          item.score = Math.max(0, item.score - 10);
          item.intradayTag = `均价线下偏弱(${vwapStayPct}%)`;
        }
      }
    } catch { /* 分时拉取失败保持原日线得分 */ }
    // 叠加 CYQ 筹码获利盘/套牢盘 + 股性记忆因子（尾盘战法最怕上方重度套牢峰次日抛压砸盘）
    try {
      const cyq = computeCyq(item.code, item.price, (item.floatCapYi || 0) * 1e8);
      const gene = computeStockGene(item.code);
      if (cyq) {
        item.winnerPct = cyq.winnerPct;
        item.concentration90 = cyq.concentration90;
        item.overheadTrapPct = cyq.overheadTrapPct;
        item.chipLabel = cyq.chipLabel;
        item.score = Math.max(0, Math.min(100, item.score + Math.round((cyq.chipScoreDelta || 0) * 0.6)));
      }
      if (gene) {
        item.sealSuccessRate = gene.sealSuccessRate;
        item.avgNextOpenPremium = gene.avgNextOpenPremium;
        item.geneLabel = gene.geneLabel;
        item.score = Math.max(0, Math.min(100, item.score + Math.round((gene.geneScoreDelta || 0) * 0.5)));
      }
    } catch { /* ignore */ }
  }));

  list2.sort((a, b) => (Number(!!a.lateSneak) - Number(!!b.lateSneak)) || (b.score - a.score));
  // v2 宁缺毋滥：剔除尾盘偷袭急拉与过重套牢盘；cool 档最多出 2 只高分精品（分≥78）
  const qualified = list2.filter((x) => !x.lateSneak && (x.overheadTrapPct == null || x.overheadTrapPct <= 32));
  const top = (level === 'cool'
    ? qualified.filter((x) => x.score >= 78).slice(0, 2)
    : qualified.filter((x) => x.score >= 68).slice(0, 3));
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
  const emptyReason = top.length === 0
    ? (level === 'freeze'
      ? `${day} 冰点环境不选股（隔夜溢价失效，空仓最安全）`
      : `${day} 盘面偏弱（${regime.label}${regime.score != null ? ` ${regime.score}分` : ''}${tickCycle ? ` · ${tickCycle}` : ''}），无符合尾盘硬门槛标的，宁缺毋滥空仓观望`)
    : null;
  const out = {
    day,
    regime,
    rows: top,
    t0rows,
    candidates: rows.length,
    blockedByRisk: blockedByRisk.map((b) => ({ code: b.code, name: b.name, riskReasons: b.riskReasons })),
    backtest,
    ...(emptyReason ? { emptyReason } : {}),
    note: emptyReason || '尾盘战法=博次日隔夜溢价，情绪环境依赖大：cool/freeze 档失败率高，按手册纪律执行。首板次日平均溢价≈2%（市场统计）。',
  };
  // 2026-11-26 修：只要拿到真实全市场行情（sweep>100），即便 0 只达标也必须存档，记录当日已完成扫描与空仓原因
  if (top.length || t0rows.length || sweep.length > 100) {
    saveArchive({ ...out, builtAt: now, backfilled: top.length === 0 });
  }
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
  return { ...out, backtest };
}


