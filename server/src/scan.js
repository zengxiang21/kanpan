// 形态选股扫描器：底部放量 / 缩量回踩 / 沿均线小阳（基于本地日线历史 + 实时全市场快照）
// 2026-11-08 增：彪哥策略 8 则（参考 biaogecaijing strategy 内置策略参数移植，折叠展示，原三策略不动）
import { historyState } from './history.js';
import { yidongOf } from './yidong.js';

// 可调参数（后续做成前端面板）
export const PARAMS = {
  fangliang: {
    volTimes: 2.2,      // 顺势光头底部放量（5年回测升级：原2.0→2.2 + 光头强收≥0.75 + 大盘温度提示）
    pctMin: 3, pctMax: 9.5,
    closePosMin: 0.75,  // 光头强收：收盘位于日内振幅上 75%，砍掉长上影诱多
    capMin: 15e8, capMax: 800e8,
    posMax: 0.4,        // 60日区间位置分位 ≤ 40%（低位）
  },
  oversoldVolYang: {    // 超跌放量首阳（5年回测 5日胜率64% / 5日均+4.32% / 牛熊双正）
    prevRet5Max: -10,   // 前5日累跌 ≤ -10%
    posMax: 0.4,        // 60日低位 ≤ 40%
    volTimes: 1.5,      // 放量 ≥ 1.5倍 5日均量
    pctMin: 3.5, pctMax: 19.5,
    closePosMin: 0.70,  // 收盘在振幅上 70%
    capMin: 15e8, capMax: 800e8,
  },
  bigYinRev: {          // 低位大阴反包（5年回测 5日胜率64% / 10日等权第1）
    prevPctMax: -7,     // 昨日大跌 ≤ -7%
    pctMin: 4,          // 今日反包涨幅 ≥ 4%（未涨停）
    volPrevRatio: 1.1,  // 放量 ≥ 1.1倍 昨量
    capMin: 15e8, capMax: 800e8,
  },
  vcp: {                // VCP 波动收缩突破（5年 5/5 年年正收益，牛熊通吃）
    rng20Min: 0.12,     // 前20日有过 >12% 波动洗盘
    rng10Max: 0.09,     // 近10日振幅收敛至 <9%
    contractMax: 0.55,  // 近10日振幅 < 前20日振幅 × 0.55
    volTimes: 1.8,      // 放量 ≥ 1.8倍 突破近10日高点
    pctMin: 3,
    capMin: 15e8, capMax: 1200e8,
  },
  huita: {
    pullPctMin: -2.5, pullPctMax: 3,
    maBand: 0.025,
    volShrink: 0.85,
  },
  maClimb: {
    lookback: 5,      // 回看近 5 日
    minStreak: 3,     // 至少连续 3 日小阳
    chgMin: 0.003,    // 单日涨幅 > 0.3%
    chgMax: 0.035,    // 单日涨幅 <= 3.5%（小阳，非大阳）
    bodyMax: 0.03,    // 实体占开盘比 <= 3%（小实体，非长上影/大阳）
    maBand: 0.06,     // 价格贴着 MA5 爬：不低于 MA5×0.99，且不脱离 MA5 超过 6%
    volMax: 2.0,      // 今日量能不超过 5 日均量 2 倍（不放巨量）
  },
  duiliang: {
    lookback: 60,      // 回看窗口（用于定位"爆量前"的基线）
    earlyLen: 20,      // 基线 = 回看窗口最早期 earlyLen 日的中位量（抗离群）
    recent: 10,        // 近端平台：最近 N 日
    minRatio: 5,       // 近端中位量 ≥ 早期基线 × 5（2026-11-12 由 2.5 收紧：分桶证据 5~10 倍为甜区，2.5~5 桶 r3 -1.04）
    sustainRatio: 1.5, // 近端最低日 ≥ 早期基线 × 1.5（不塌回，确认持续）
    stillHighRatio: 0.7, // 近端中位量 ≥ 窗口峰值 × 0.7（2026-11-12 由 0.4 收紧：≥0.7 = 量能未衰竭，<0.55 桶 r3 -1.31）
    anchorGainMin: 0.095, // 锚定日（窗口内量最大日）涨幅 ≥ 9.5%（大阳方向确认；无方向锚定桶 r3 -0.73 vs ≥9.5% 桶 +0.48）
    turnoverMin: 4,    // 当前换手 ≥ 4%（高换手持续）
    posMin: 0.35,      // 60日位置 ≥ 35%（不在最底部，区别于底部放量）
  },
  duiliangEarly: {
    baseWindow: 20,    // 爆量前基线窗口
    recent: 6,         // 近端平台窗口
    minAge: 1,         // 爆量距今 ≥ 1 天（排除今日单根/今日缩量回落）
    maxAge: 3,         // 爆量距今 ≤ 3 天：只抓刚起爆 2-3 天的黄金窗口（爆太久易亏钱/派发）
    minRatio: 2.5,     // 平台量能 ≥ 基线 × 2.5
    spikeRatio: 3.0,   // 爆量当日 ≥ 基线 × 3（真爆量，排除已在高位的小反弹）
    spikeRatioMax: 6,  // 爆量当日 ≤ 基线 × 6（2026-11-12 新增：≥6 倍过猛易一日游，8+ 桶 r3 -1.81 vs 3~5 桶 -0.8）
    sustainRatio: 1.5, // 平台内最低日 ≥ 基线 × 1.5（不放完就缩）
    lowFrac: 0.4,      // 定位起点：低于近端平台 × 0.4 算"还没爆量"
    turnoverMin: 5,    // 换手 ≥ 5%（起爆更活跃）
    posMin: 0.4,       // 位置 ≥ 40%（起爆通常已脱离底部）
    posMax: 0.6,       // 位置 < 60% 或创新高（≥1 放行）；0.6~1.0 追阻力位区被证据否决（r3 -2.02，win 29%）
  },
  common: { minPrice: 3, excludeST: true },
};

const TOP_N = 10;       // 每个形态最多输出数量（2026-11-12 用户要求「每个形态可调票数、最多10个」：
                        // 服务端统一放到上限 10，具体展示几条由前端每个形态各自的滑杆决定（默认仍 3/6）。
                        // 历史：3 → 8（2026-11-11 果麦文化这类 8x 平台排第6，3只装不下）→ 10）
const MIN_SCORE = 70;   // 低于该评分的直接过滤

// ============ 堆量两分支 · 共享判定门（2026-11-12 分桶证据回填） ============
// scan.js 与 backtest.js 共用，杜绝两处阈值漂移。m = 命中指标对象（duiliangMetrics/earlyMetrics 产出）。
// 证据基线：duiliang 基线 r3 -0.74 → 组合门 +0.63（n=240, win45%, pl1.39）；
//          duiliangEarly 基线 r3 -1.21 → 位置带+爆量≤6倍 +0.64（n=410, win48%, r5+0.71）。
export function duiliangGate(m, P = PARAMS.duiliang) {
  if (!m) return false;
  if (!(m.ratio >= P.minRatio)) return false;               // 量能上台阶（5~10 倍为甜区）
  if (!(m.floorRatio >= P.sustainRatio)) return false;      // 近端最低日不塌回
  if (!(m.stillRatio >= P.stillHighRatio)) return false;    // 量能未衰竭（平台量/窗口峰值 ≥0.7）
  if (m.anchorGain == null || !(m.anchorGain >= P.anchorGainMin)) return false; // 锚定日须大阳（≥9.5%）
  if (m.pos != null && m.pos < P.posMin) return false;      // 不在最底部
  return true;
}
export function duiliangEarlyGate(m, P = PARAMS.duiliangEarly) {
  if (!m) return false;
  if (m.age == null || m.age < P.minAge || m.age > P.maxAge) return false; // 刚起爆窗口
  if (!(m.ratio >= P.minRatio)) return false;               // 平台量能
  if (!(m.spikeRatio >= P.spikeRatio && m.spikeRatio <= P.spikeRatioMax)) return false; // 真爆量但不过猛
  if (!(m.floorRatio >= P.sustainRatio)) return false;      // 不放完就缩
  // 位置带：≥posMin 且（<posMax 或 创新高 ≥1 放行）；pos 无法计算（窗口不足）时放行
  if (m.pos != null && !(m.pos >= P.posMin && (m.pos < P.posMax || m.pos >= 1))) return false;
  return true;
}

function limitUpRatio(code, isST) {
  if (/^(30|68)/.test(code)) return 0.2;
  if (isST) return 0.05;
  return 0.1;
}

/**
 * 盘中成交量全天折算系数（解决盘中早盘拿 15 分钟累计量除以 5 日全天均量导致：
 *   ① 底部放量/量能突破在上午 9:30-11:00 几乎恒不触发；
 *   ② 缩量回踩 volTimes<=0.85 在早盘 100% 误命中全场股票 的痛点）
 * 采用 A 股分时 U 型成交分布折算：早盘前 30 分钟占全天约 22%，上午半天占 58%，下午按剩余时长线性收敛至 1.0。
 */
function intradayVolMultiplier(phase) {
  if (phase !== 'open') return 1.0;
  try {
    const s = new Date().toLocaleTimeString('sv-SE', { timeZone: 'Asia/Shanghai', hour12: false });
    const [hh, mm] = s.split(':').map(Number);
    const mins = hh * 60 + mm;
    if (mins < 570 || mins >= 900) return 1.0;
    let elapsed = 0;
    if (mins > 570) elapsed += Math.min(mins, 690) - 570;
    if (mins > 780) elapsed += Math.min(mins, 900) - 780;
    if (elapsed <= 0 || elapsed >= 240) return 1.0;
    // A股分时累计成交占比经验曲线：前30分钟成交密集，避免 9:35 线性外推 48 倍过度放大
    let cumShare;
    if (elapsed <= 30) cumShare = 0.06 + (elapsed / 30) * 0.18;        // 0~30min: 6% -> 24%
    else if (elapsed <= 120) cumShare = 0.24 + ((elapsed - 30) / 90) * 0.34; // 30~120min: 24% -> 58%
    else cumShare = 0.58 + ((elapsed - 120) / 120) * 0.42;             // 120~240min: 58% -> 100%
    return Math.min(8.0, Math.max(1.0, +(1 / cumShare).toFixed(2)));
  } catch {
    return 1.0;
  }
}

function ma(arr, n) {
  if (arr.length < n) return null;
  const s = arr.slice(-n).reduce((a, b) => a + b, 0);
  return s / n;
}

// 中位数（抗离群：堆量基线用，避免个别异动日把基线抬高）
function median(arr) {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// 定位"爆量起点"：从后往前找最后一个量能仍处于低位(<近端平台×lowFrac)的日子，其次日即爆量点
// 2026-11-12 修：只喂"完整日"量（见调用处），今日实时量不参与定位——盘中半日量 < 阈值会让
// 回扫停在今日 → spikeIdx 越界、平台切片为空，上午整段失明。age 由调用方按"距今天数"口径计算。
// 返回 { spikeIdx, baseline(爆量前基线), recentLevel }
function spikeInfo(vols, baseWindow, recent, lowFrac) {
  const n = vols.length;
  const recentLevel = median(vols.slice(n - recent));
  if (!(recentLevel > 0)) return null;
  let lastLow = -1;
  for (let k = n - 1; k >= baseWindow; k--) {
    if (vols[k] < recentLevel * lowFrac) { lastLow = k; break; }
  }
  if (lastLow < 0) return null; // 整个窗口都是高量，无法定位起点（非刚起爆）
  const spikeIdx = lastLow + 1;
  const baseline = median(vols.slice(Math.max(0, spikeIdx - baseWindow), spikeIdx));
  return { spikeIdx, baseline, recentLevel };
}

// hist: [[date,o,c,h,l,vol股],...] 不含今日
function analyzeHistory(hist) {
  const closes = hist.map((b) => b[2]);
  const highs = hist.map((b) => b[3]);
  const vols = hist.map((b) => b[5]);
  const ma5 = ma(closes, 5);
  const ma10 = ma(closes, 10);
  const ma20 = ma(closes, 20);
  const vol5 = vols.length >= 5 ? vols.slice(-5).reduce((a, b) => a + b, 0) / 5 : null;
  let h20 = null;
  if (highs.length >= 20) h20 = Math.max(...highs.slice(-20));
  // 近10日强势基因：单日涨幅 ≥5% 或 近涨停
  let strongDay = 0;
  for (let i = Math.max(1, hist.length - 10); i < hist.length; i++) {
    const prev = hist[i - 1][2];
    if (prev > 0) {
      const chg = hist[i][2] / prev - 1;
      if (chg >= 0.05 || chg >= 0.093) strongDay++;
    }
  }
  // 2026-11-08 竞价雷达「首盘涨幅对标」：prevPct = 昨日涨幅（昨收/前收-1），
  // 与当日竞价涨幅 gap 并排，判断高开是「延续补涨」还是「连板加速/透支」
  let prevPct = null;
  if (hist.length >= 2 && hist.at(-2)[2] > 0) {
    prevPct = +((closes.at(-1) / hist.at(-2)[2] - 1) * 100).toFixed(2);
  }
  return { ma5, ma10, ma20, vol5, h20, strongDay, lastClose: closes.at(-1), prevPct };
}

let innerScanCache = { key: null, at: 0, data: null };
const INNER_SCAN_TTL = 12_000;

export function scanAll(sweepRows, opts = {}) {
  const cacheKey = `${sweepRows?.updatedAt || 0}|${historyState.meta.count}|${opts.ageMin ?? ''}|${opts.ageMax ?? ''}|${opts.phase ?? ''}`;
  if (innerScanCache.key === cacheKey && Date.now() - innerScanCache.at < INNER_SCAN_TTL && innerScanCache.data) {
    return innerScanCache.data;
  }
  // 计算当日全市场上涨家数占比（大盘温度闸门：顺势放量 vs 超跌反包适配提示）
  let upCnt = 0, validCnt = 0;
  for (const r of sweepRows?.rows || []) {
    if (!Number.isFinite(r.pct)) continue;
    validCnt++;
    if (r.pct > 0) upCnt++;
  }
  const breadthPct = validCnt > 100 ? +((upCnt / validCnt) * 100).toFixed(1) : null;
  const marketMode = breadthPct == null ? 'neutral' : breadthPct >= 60 ? 'strong' : breadthPct < 40 ? 'weak' : 'neutral';
  const regimeAdvice = marketMode === 'strong'
    ? `强势日（上涨家数 ${breadthPct}%）：优先看「顺势底放量 / 堆量平台 / VCP收缩」`
    : marketMode === 'weak'
      ? `弱市震荡（上涨家数 ${breadthPct}%）：优先看「超跌放量首阳 / 低位大阴反包 / VCP收缩」，顺势放量降仓`
      : `均衡震荡（上涨家数 ${breadthPct ?? '—'}%）：优先看「VCP收缩 / 沿均线小阳 / 堆量平台」`;

  const meta = {
    historyReady: historyState.meta.count > 0,
    historyCount: historyState.meta.count,
    lastBarDate: historyState.meta.lastBarDate,
    snapshotTime: sweepRows ? sweepRows.updatedAt : null,
    snapshotCount: sweepRows ? sweepRows.rows.length : 0,
    downloading: historyState.progress.running,
    downloadDone: historyState.progress.done,
    downloadTotal: historyState.progress.total,
    breadthPct,
    marketMode,
    regimeAdvice,
  };
  const out = {
    fangliang: [], oversoldVolYang: [], bigYinRev: [], vcp: [],
    huita: [], maClimb: [], duiliang: [], duiliangEarly: [], meta,
  };
  // 起爆点年龄窗口（爆量天数）：允许前端手动覆盖默认 PARAMS.duiliangEarly（1~30 天，钳制）
  const _amin = Number(opts.ageMin), _amax = Number(opts.ageMax);
  const PE = {
    ...PARAMS.duiliangEarly,
    minAge: Number.isFinite(_amin) && _amin >= 1 ? Math.min(30, Math.round(_amin)) : PARAMS.duiliangEarly.minAge,
    maxAge: Number.isFinite(_amax) && _amax >= 1 ? Math.min(30, Math.round(_amax)) : PARAMS.duiliangEarly.maxAge,
  };
  if (PE.minAge > PE.maxAge) { const _t = PE.minAge; PE.minAge = PE.maxAge; PE.maxAge = _t; }
  if (!sweepRows || !historyState.bars || meta.historyCount < 100) return out;

  const C = PARAMS.common;
  for (const s of sweepRows.rows) {
    if (!Number.isFinite(s.price) || s.price < C.minPrice) continue;
    if (C.excludeST && s.isST) continue;
    if (riskOf(s).pass) continue;   // 统一避雷：ST/退市/业绩暴雷/新闻严重风险
    if (!Number.isFinite(s.volume) || s.volume <= 0) continue;
    const hist = historyState.bars[s.code];
    if (!hist || hist.length < 25) continue;
    // 历史最新bar若是今天(收盘后更新过)，剔除今天那根，保证"历史不含今日"
    // 2026-11-12 修：先判历史是否已含今日完整bar（收盘更新过），供堆量结构判定区分
    // 「今日量为完整量」与「盘中半日量」——盘中半日量不得参与平台/基线/起爆定位（会误判，详见堆量块）
    const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
    const histHasToday = hist.length && hist.at(-1)[0] === today;
    let h = histHasToday ? hist.slice(0, -1) : hist;
    if (h.length < 25) continue;

    const a = analyzeHistory(h);
    const reasons = [];
    const volScale = histHasToday ? 1.0 : intradayVolMultiplier(opts.phase);
    const volTimes = a.vol5 ? (s.volume * volScale) / a.vol5 : null;
    const isLimitUp = s.prevClose > 0 && s.price >= s.prevClose * (1 + limitUpRatio(s.code, s.isST)) - 0.001;
    const hasHL = Number.isFinite(s.high) && Number.isFinite(s.low) && s.high > s.low;
    const closePos = hasHL ? (s.price - s.low) / (s.high - s.low) : (s.pct >= 4 ? 0.8 : 0.5);
    let pos60 = null;
    if (h.length >= 40) {
      const seg = h.slice(-60);
      const l60 = Math.min(...seg.map((b) => b[4]));
      const h60 = Math.max(...seg.map((b) => b[3]));
      if (h60 > l60) pos60 = (s.price - l60) / (h60 - l60);
    }
    const closesAll = h.map((b) => b[2]);
    const ma60 = closesAll.length >= 60 ? closesAll.slice(-60).reduce((x, y) => x + y, 0) / 60 : null;

    // ---- 顺势光头底部放量（5年回测升级：光头强收≥75% + 放量≥2.2× + 大盘温度联动） ----
    {
      const P = PARAMS.fangliang;
      let ok = pos60 != null && pos60 <= P.posMax;
      if (ok && !(volTimes != null && volTimes >= P.volTimes)) ok = false;
      if (ok && !(s.pct >= P.pctMin && s.pct <= P.pctMax)) ok = false;
      if (ok && isLimitUp) ok = false;
      if (ok && !(closePos >= P.closePosMin)) ok = false;
      if (ok && !(a.ma5 && s.price >= a.ma5 * 0.995)) ok = false;
      if (ok && !(s.floatCap >= P.capMin && s.floatCap <= P.capMax)) ok = false;
      if (ok) {
        const rs = [`低位 ${(pos60 * 100).toFixed(0)}%`, `放量 ${volTimes.toFixed(1)}×`, `光头强收 ${(closePos * 100).toFixed(0)}%`];
        if (marketMode === 'strong') rs.push(`大盘强势(涨${breadthPct}% · 顺势甜区)`);
        else if (marketMode === 'weak') rs.push(`⚠ 大盘偏弱(涨${breadthPct}% · 建议轻仓)`);
        if (s.price >= a.ma5) rs.push(`站上MA5(${a.ma5.toFixed(2)})`);
        if (a.strongDay > 0) rs.push('近10日有强势基因');
        const bPos = Math.round((P.posMax - pos60) * 75);
        const bVol = Math.round(Math.min(volTimes, 4.5) / 4.5 * 24);
        const bCp = Math.round((closePos - 0.7) / 0.3 * 12);
        const bRegime = marketMode === 'strong' ? 12 : marketMode === 'neutral' ? 6 : 0;
        const bStrong = a.strongDay > 0 ? 5 : 0;
        const breakdown = [
          { k: '低位分位', v: bPos }, { k: '量能倍数', v: bVol },
          { k: '光头强收', v: bCp }, { k: '大盘顺势', v: bRegime }, { k: '强势基因', v: bStrong },
        ];
        const rawScore = 40 + bPos + bVol + bCp + bRegime + bStrong;
        const score = Math.min(marketMode === 'weak' ? 79 : 99, rawScore);
        out.fangliang.push(row(s, score, volTimes, rs, breakdown));
      }
    }

    // ---- 超跌放量首阳（5年回测 5日胜率64% / 5日均+4.32% / 牛熊双正） ----
    {
      const P = PARAMS.oversoldVolYang;
      const prevRet5 = h.length >= 6 && h.at(-6)[2] > 0 ? (h.at(-1)[2] / h.at(-6)[2] - 1) * 100 : null;
      const isYang = Number.isFinite(s.open) && s.open > 0 ? s.price > s.open : s.pct > 0;
      let ok = prevRet5 != null && prevRet5 <= P.prevRet5Max;
      if (ok && !(pos60 != null && pos60 <= P.posMax)) ok = false;
      if (ok && !(volTimes != null && volTimes >= P.volTimes)) ok = false;
      if (ok && !(s.pct >= P.pctMin && s.pct <= P.pctMax && isYang && !isLimitUp)) ok = false;
      if (ok && !(closePos >= P.closePosMin)) ok = false;
      if (ok && !(s.floatCap >= P.capMin && s.floatCap <= P.capMax)) ok = false;
      if (ok) {
        const rs = [
          `前5日深跌 ${prevRet5.toFixed(1)}%`,
          `低位 ${(pos60 * 100).toFixed(0)}%`,
          `放量 ${volTimes.toFixed(1)}×`,
          `光头强阳 ${(closePos * 100).toFixed(0)}%`,
        ];
        const bDrop = Math.round(Math.min(Math.abs(prevRet5) - 10, 15) / 15 * 22) + 8;
        const bVol = Math.round(Math.min(volTimes, 4) / 4 * 20);
        const bPos = Math.round((P.posMax - pos60) * 40);
        const bCp = Math.round((closePos - 0.65) / 0.35 * 14);
        const breakdown = [
          { k: '超跌深度', v: bDrop }, { k: '放量反攻', v: bVol },
          { k: '低位安全垫', v: bPos }, { k: '光头强收', v: bCp },
        ];
        const score = Math.min(99, 32 + bDrop + bVol + bPos + bCp);
        out.oversoldVolYang.push(row(s, score, volTimes, rs, breakdown));
      }
    }

    // ---- 低位大阴反包 / 恐慌反核（5年回测 5日胜率64% / 10日等权第1） ----
    {
      const P = PARAMS.bigYinRev;
      const prevBar = h.at(-1);
      const prevOpen = prevBar?.[1];
      const prevVol = prevBar?.[5];
      const estVol = s.volume * volScale;
      let ok = ma60 != null && a.ma20 != null && a.ma20 < ma60;
      if (ok && !(a.prevPct != null && a.prevPct <= P.prevPctMax)) ok = false;
      if (ok && !(s.pct >= P.pctMin && !isLimitUp)) ok = false;
      if (ok && !(prevOpen > 0 && s.price > prevOpen)) ok = false;
      if (ok && !(prevVol > 0 && estVol >= prevVol * P.volPrevRatio)) ok = false;
      if (ok && !(s.floatCap >= P.capMin && s.floatCap <= P.capMax)) ok = false;
      if (ok) {
        const vrPrev = estVol / prevVol;
        const rs = [
          `昨大跌 ${a.prevPct.toFixed(1)}% · 今反包 +${s.pct.toFixed(1)}%`,
          `收盘吞没昨开(${prevOpen.toFixed(2)})`,
          `放量 ${vrPrev.toFixed(1)}× 昨量`,
          'MA20<MA60 低位反核',
        ];
        const bDrop = Math.round(Math.min(Math.abs(a.prevPct) - 7, 10) / 10 * 18) + 10;
        const bEngulf = Math.round(Math.min((s.price / prevOpen - 1) * 100, 6) / 6 * 16) + 8;
        const bVol = Math.round(Math.min(vrPrev, 3) / 3 * 16);
        const bCp = Math.round(closePos * 10);
        const breakdown = [
          { k: '昨日恐慌', v: bDrop }, { k: '吞没力度', v: bEngulf },
          { k: '反包量能', v: bVol }, { k: '收盘强度', v: bCp },
        ];
        const score = Math.min(99, 32 + bDrop + bEngulf + bVol + bCp);
        out.bigYinRev.push(row(s, score, volTimes, rs, breakdown));
      }
    }

    // ---- VCP 波动收缩突破（5年 5/5 年年正收益，牛熊通吃） ----
    {
      const P = PARAMS.vcp;
      if (h.length >= 60 && ma60 != null && a.ma20 != null && a.ma10 != null && s.price > a.ma20 && a.ma20 > ma60) {
        const seg10 = h.slice(-10);
        const seg20 = h.slice(-30, -10);
        const h10 = Math.max(...seg10.map((b) => b[3]));
        const l10 = Math.min(...seg10.map((b) => b[4]));
        const h20p = Math.max(...seg20.map((b) => b[3]));
        const l20p = Math.min(...seg20.map((b) => b[4]));
        const rng10 = (h10 - l10) / a.ma10;
        const rng20 = (h20p - l20p) / a.ma20;
        let ok = rng20 > P.rng20Min && rng10 < P.rng10Max && rng10 < rng20 * P.contractMax;
        if (ok && !(s.price > h10 && volTimes != null && volTimes >= P.volTimes && s.pct >= P.pctMin && !isLimitUp)) ok = false;
        if (ok && !(s.floatCap >= P.capMin && s.floatCap <= P.capMax)) ok = false;
        if (ok) {
          const rs = [
            `振幅收敛 ${(rng20 * 100).toFixed(0)}%→${(rng10 * 100).toFixed(1)}%`,
            `放量 ${volTimes.toFixed(1)}× 破10日高(${h10.toFixed(2)})`,
            'MA20>MA60 多头趋势',
          ];
          const bContract = Math.round((P.contractMax - rng10 / rng20) / P.contractMax * 20) + 12;
          const bTight = Math.round((P.rng10Max - rng10) / P.rng10Max * 16) + 8;
          const bVol = Math.round(Math.min(volTimes, 4) / 4 * 16);
          const bCp = Math.round(closePos * 10);
          const breakdown = [
            { k: '波动收敛度', v: bContract }, { k: '近10日窄幅', v: bTight },
            { k: '放量突破', v: bVol }, { k: '收盘强度', v: bCp },
          ];
          const score = Math.min(99, 32 + bContract + bTight + bVol + bCp);
          out.vcp.push(row(s, score, volTimes, rs, breakdown));
        }
      }
    }

    // ---- 缩量回踩 ----
    {
      const P = PARAMS.huita;
      let ok = a.strongDay > 0;
      if (ok && !(s.pct >= P.pullPctMin && s.pct <= P.pullPctMax)) ok = false;
      if (ok && !(a.ma5 && a.ma10 && a.ma20 && a.ma5 >= a.ma10 && a.ma10 >= a.ma20 * 0.99)) ok = false;
      if (ok && !(s.price >= a.ma20)) ok = false;
      const nearMa =
        (a.ma5 && Math.abs(s.price / a.ma5 - 1) <= P.maBand) ||
        (a.ma10 && Math.abs(s.price / a.ma10 - 1) <= P.maBand);
      if (ok && !nearMa) ok = false;
      if (ok && !(volTimes != null && volTimes <= P.volShrink)) ok = false;
      if (ok && isLimitUp) ok = false;
      if (ok) {
        // 回踩均线标注（2026-11-08 修正）：nearMa 可能贴 MA5 或 MA10，按实际偏离最近的那条展示，
        // 此前恒显示 MA5，贴 MA10 的票会被误标
        const dev5 = a.ma5 ? Math.abs(s.price / a.ma5 - 1) : null;
        const dev10 = a.ma10 ? Math.abs(s.price / a.ma10 - 1) : null;
        const maLabel = dev5 != null && dev10 != null && dev10 < dev5
          ? `MA10(${a.ma10.toFixed(2)})`
          : a.ma5 ? `MA5(${a.ma5.toFixed(2)})` : '';
        reasons.push(`近10日强势 ${a.strongDay} 天`);
        reasons.push(`回踩 ${maLabel}`);
        reasons.push(`缩量至 ${(volTimes * 100).toFixed(0)}%`);
        const bStrong = Math.min(a.strongDay, 3) * 10;
        const bMa = a.ma5 >= a.ma10 && a.ma10 > a.ma20 ? 14 : 6;
        const bVol = volTimes <= 0.6 ? 14 : 8;
        const bPct = s.pct >= 0 && s.pct <= 2 ? 8 : 4;
        const breakdown = [
          { k: '强势天数', v: bStrong }, { k: '多头排列', v: bMa },
          { k: '极度缩量', v: bVol }, { k: '回踩幅度', v: bPct },
        ];
        const score = Math.min(99, 45 + bStrong + bMa + bVol + bPct);
        out.huita.push(row(s, score, volTimes, reasons, breakdown));
      }
    }

    // ---- 沿着均线小阳（连小阳沿 MA 温和爬升，典型吸筹形态） ----
    {
      const P = PARAMS.maClimb;
      // 近 K 日（不含今日）逐日判断是否"小阳"：小涨 + 阳线 + 实体小
      let tail = 0;
      for (let i = h.length - 1; i >= h.length - P.lookback && i >= 1; i--) {
        const prevC = h[i - 1][2];
        const chg = prevC > 0 ? h[i][2] / prevC - 1 : 0;
        const open = h[i][1];
        const body = open > 0 ? (h[i][2] - open) / open : 0; // >=0 为阳线
        const isSmallYang = chg > P.chgMin && chg <= P.chgMax && body >= 0 && body <= P.bodyMax;
        if (isSmallYang) tail++; else break;
      }
      let ok = tail >= P.minStreak;
      // 均线多头排列（沿均线上行）
      if (ok && !(a.ma5 && a.ma10 && a.ma20 && a.ma5 > a.ma10 && a.ma10 > a.ma20)) ok = false;
      if (ok && !(s.price >= a.ma20)) ok = false;
      // 贴着均线爬：价格不低于 MA5（沿线上行），且不脱离 MA5 超过 maBand（非疯涨/非回破）
      const alongMa = a.ma5 && s.price >= a.ma5 * 0.99 && s.price <= a.ma5 * (1 + P.maBand);
      if (ok && !alongMa) ok = false;
      // 量能温和，不放巨量
      if (ok && volTimes != null && volTimes > P.volMax) ok = false;
      if (ok) {
        const reasons = [`近 ${tail} 日连续小阳（沿MA爬升）`];
        reasons.push('MA5>MA10>MA20 多头排列');
        if (alongMa) reasons.push(`价格贴MA5（距 ${(s.price / a.ma5 - 1) * 100 >= 0 ? '+' : ''}${((s.price / a.ma5 - 1) * 100).toFixed(1)}%）`);
        if (s.pct > 0) reasons.push(`今日续涨 +${s.pct.toFixed(1)}%`);
        else reasons.push(`今日 ${s.pct.toFixed(1)}%（形态延续中）`);
        const bStreak = Math.min(tail, 5) * 8;        // 连阳天数，满分 40
        const bMa = a.ma5 > a.ma10 && a.ma10 > a.ma20 ? 20 : 10;
        const bNear = alongMa ? 14 : 0;
        const bVol = volTimes != null && volTimes <= 1.2 ? 12 : 6;
        const bToday = s.pct > 0 ? 8 : 0;
        const breakdown = [
          { k: '连小阳天数', v: bStreak }, { k: '多头排列', v: bMa },
          { k: '贴均线', v: bNear }, { k: '量能温和', v: bVol }, { k: '今日续涨', v: bToday },
        ];
        const score = Math.min(99, 45 + bStreak + bMa + bNear + bVol + bToday);
        out.maClimb.push(row(s, score, volTimes, reasons, breakdown));
      }
    }

    // ---- 堆量公共口径（2026-11-12）：完整日序列 = 历史完整 bar（收盘后可含今日完整量） ----
    // ① 盘中今日为半日量，混进平台/基线判定会把 sustained=min(近10日) 压垮、起爆定位失明；
    // ② 跨零点/重启后快照可能仍是上一交易日收盘数据（快照量==历史末根量）：此时信号日=历史末根，
    //    不能把快照量再追加一根（信号日被重复计数，且锚定日若为末根时涨幅恒 0%）。
    const volsAll = h.map((b) => b[5]).concat([Number.isFinite(s.volume) ? s.volume : 0]);
    const lastBar0 = h.length ? h.at(-1) : null;
    const staleSnapshot = !histHasToday && !!lastBar0 && lastBar0[5] > 0 && Number.isFinite(s.volume)
      && Math.abs(s.volume - lastBar0[5]) / lastBar0[5] < 0.02; // 快照量==历史末根量 → 旧收盘快照
    const appendToday = !histHasToday && !staleSnapshot;        // 快照量代表"新的一天"才追加
    const asOfToday = histHasToday || staleSnapshot || opts.phase === 'closed'; // 完整序列末位=评估时点
    const fullVols = (histHasToday || (appendToday && opts.phase === 'closed')) ? volsAll : volsAll.slice(0, -1);
    const fullN = fullVols.length;

    // ---- 堆量（持续放量平台：爆量后量能上台阶并维持住，高换手持续不缩回） ----
    {
      const P = PARAMS.duiliang;
      if (fullN >= P.lookback) {
        // 基线 = 回看窗口最早期一段的中位量（爆量前的"平常"水平；平台持续越久越不会误判）
        const early = median(fullVols.slice(fullN - P.lookback, fullN - P.lookback + P.earlyLen));
        const recentSeg = fullVols.slice(fullN - P.recent);
        const recent = median(recentSeg);
        const peak = Math.max(...fullVols.slice(fullN - P.lookback));
        // 锚定日 = 窗口内量最大日，其涨幅决定堆量的"方向属性"（≥9.5% 大阳=上攻堆量；阴线=出货型堆量）
        // closes 与 fullVols 下标对齐：h 部分=日收盘，末位（今日完整时）=实时价
        const closes = h.map((b) => b[2]).concat([s.price]);
        let av = -1, ai = -1;
        for (let k = fullN - P.lookback; k < fullN; k++) if (fullVols[k] > av) { av = fullVols[k]; ai = k; }
        const anchorGain = ai > 0 && closes[ai - 1] > 0 ? closes[ai] / closes[ai - 1] - 1 : null;
        let pos = null;
        if (h.length >= 40) {
          const seg = h.slice(-60);
          const l60 = Math.min(...seg.map((b) => b[4]));
          const h60 = Math.max(...seg.map((b) => b[3]));
          if (h60 > l60) pos = (s.price - l60) / (h60 - l60);
        }
        const m = {
          ratio: early > 0 && recent > 0 ? recent / early : null,
          floorRatio: early > 0 ? Math.min(...recentSeg) / early : null,
          stillRatio: peak > 0 ? recent / peak : null,
          pos, anchorGain,
        };
        // 统一判定门（含新阈值：minRatio 5 / stillHigh 0.7 / 锚定日≥9.5%）+ 换手门槛
        let ok = duiliangGate(m, P);
        if (ok && !(s.turnover >= P.turnoverMin)) ok = false;
        if (ok) {
          const wan = (x) => (x / 1e4).toFixed(0) + '万';
          const { ratio, floorRatio, stillRatio } = m;
          const reasons = [`爆量后量能维持 ${ratio.toFixed(1)} 倍（近${P.recent}日中位 ${wan(recent)} vs 早期 ${wan(early)}）`];
          if (anchorGain != null) reasons.push(`锚定日 ${anchorGain >= limitUpRatio(s.code, s.isST) ? '涨停' : '+' + (anchorGain * 100).toFixed(1) + '%'}（上攻方向）`);
          reasons.push(`换手 ${s.turnover.toFixed(1)}%（持续高换手）`);
          if (pos != null) reasons.push(pos >= 1 ? '60日新高' : `60日位置 ${(pos * 100).toFixed(0)}%`);
          if (a.ma5 && s.price >= a.ma5) reasons.push(`站上MA5(${a.ma5.toFixed(2)})`);
          // 梯度打分（2026-11-11 重写）：原公式 min(99, 20+60+8+8+10+6+5) 上限 117，
          // 「ratio≥12 + 换手≥15% + 收涨 + 站上MA5」的票全部封顶 99 → 25+ 只并列，排名失效、
          // 只能按快照顺序截断（果麦文化 8x/换手52%/20cm涨停 反而排在 12x 的票后面）。
          // 现在每一维都按实际值线性给分，理论上限正好 99，只有全面最优才接近满分。
          const ramp = (v, lo, hi, max) => Math.round(Math.max(0, Math.min(v, hi) - lo) / (hi - lo) * max);
          const bRatio = ramp(ratio, P.minRatio, 15, 30);     // 平台量能倍数 5x→15x
          const bSustain = ramp(floorRatio, P.sustainRatio, 4, 12); // 不塌回 1.5x→4x
          const bStill = ramp(stillRatio, P.stillHighRatio, 0.95, 12); // 未衰竭 0.7→0.95
          const bTurn = ramp(s.turnover, P.turnoverMin, 25, 14);     // 高换手 4%→25%
          const bPct = s.pct >= 9.5 ? 12 : s.pct >= 5 ? 10 : s.pct >= 2 ? 7 : s.pct > 0 ? 4 : s.pct > -3 ? 2 : 0;
          const bMa = a.ma5 && s.price >= a.ma5 ? (s.price >= a.ma5 * 1.05 ? 9 : s.price >= a.ma5 * 1.02 ? 7 : 5) : (a.ma5 && s.price >= a.ma5 * 0.98 ? 3 : 0);
          const breakdown = [
            { k: '平台量能', v: bRatio }, { k: '平台稳定', v: bSustain }, { k: '未衰落', v: bStill },
            { k: '高换手', v: bTurn }, { k: '今日强势', v: bPct }, { k: '均线上方', v: bMa },
          ];
          const score = Math.min(99, 10 + bRatio + bSustain + bStill + bTurn + bPct + bMa);
          out.duiliang.push(row(s, score, volTimes, reasons, breakdown));
        }
      }
    }

    // ---- 刚开始堆量（起爆点：爆量刚上台阶 ≤7天 + 强爆量日 + 未缩，抓早期介入） ----
    // 完整日口径沿用堆量公共块（fullVols/asOfToday）；盘中半日量参与定位会把回扫停在今日
    // （半日量 < 近端中位×0.4 恒成立）→ spikeIdx 越界、平台空切片，上午整段失明、午后漂移恢复。
    {
      const P = PE;
      if (fullN >= P.baseWindow + P.recent + 5) {
        const info = spikeInfo(fullVols, P.baseWindow, P.recent, P.lowFrac);
        // 爆量日距今天数：完整序列末位=评估时点（收盘/旧收盘快照）→ 距离 = fullN-1-spikeIdx；
        // 盘中完整序列末位是昨日 → 距离 = fullN-spikeIdx（昨日爆量 = 1 天前）
        const age = info ? (asOfToday ? fullN - 1 - info.spikeIdx : fullN - info.spikeIdx) : null;
        let ratio = null, spikeRatio = null, floorRatio = null;
        if (info && info.baseline > 0) {
          const plateauSeg = fullVols.slice(info.spikeIdx);
          ratio = median(plateauSeg) / info.baseline;
          spikeRatio = fullVols[info.spikeIdx] / info.baseline;
          floorRatio = Math.min(...plateauSeg) / info.baseline;
        }
        let pos = null;
        if (h.length >= 40) {
          const seg = h.slice(-60);
          const l60 = Math.min(...seg.map((b) => b[4]));
          const h60 = Math.max(...seg.map((b) => b[3]));
          if (h60 > l60) pos = (s.price - l60) / (h60 - l60);
        }
        // 统一判定门（含 2026-11-12 新增：爆量 ≤6 倍封顶、位置带 [0.4,0.6)∪创新高，剔除 0.6~1.0 追阻位区）
        let ok = duiliangEarlyGate({ ratio, spikeRatio, age, floorRatio, pos }, P);
        // 止损参考 = 起爆以来最低价；今日若已跌破则该起爆失败，剔除（回踩不破爆量低点才有效）
        let stopLow = null;
        if (info && info.spikeIdx < h.length) stopLow = Math.min(...h.slice(info.spikeIdx).map((b) => b[4]));
        if (ok && stopLow && s.price < stopLow) ok = false;
        if (ok && !(s.turnover >= P.turnoverMin)) ok = false;
        if (ok) {
          const wan = (x) => (x / 1e4).toFixed(0) + '万';
          const reasons = [`${age} 天前爆量起爆，量能 ${ratio.toFixed(1)} 倍（爆量日 ${spikeRatio.toFixed(1)} 倍，基线 ${wan(info.baseline)}）`];
          if (stopLow) reasons.push(`止损 ${stopLow.toFixed(2)}（起爆以来低点，破位走）`);
          reasons.push(`换手 ${s.turnover.toFixed(1)}%（活跃）`);
          if (pos != null) reasons.push(pos >= 1 ? '60日新高' : `60日位置 ${(pos * 100).toFixed(0)}%`);
          if (a.ma5 && s.price >= a.ma5) reasons.push(`站上MA5(${a.ma5.toFixed(2)})`);
          const bAge = Math.round((P.maxAge - age) / P.maxAge * 18); // 越新分越高
          const bSpike = Math.round(Math.max(0, Math.min(spikeRatio, P.spikeRatioMax) - P.spikeRatio) / (P.spikeRatioMax - P.spikeRatio) * 24); // 爆量强度 3→6 倍
          const bRatio = Math.round(Math.min(ratio, 10) / 10 * 22);       // 平台量能
          const bSustain = floorRatio >= P.sustainRatio ? 10 : 0; // 平台不放完就缩（判定门已保证，恒 10）
          const bTurn = s.turnover >= 15 ? 12 : s.turnover >= 10 ? 9 : 6;
          const bPct = s.pct > 0 ? 8 : s.pct > -3 ? 5 : 2;
          const bMa = a.ma5 && s.price >= a.ma5 ? 5 : 3;
          const breakdown = [
            { k: '起爆新近', v: bAge }, { k: '爆量强度', v: bSpike }, { k: '平台量能', v: bRatio },
            { k: '平台稳定', v: bSustain }, { k: '高换手', v: bTurn }, { k: '今日强势', v: bPct }, { k: '均线上方', v: bMa },
          ];
          const score = Math.min(99, 15 + bAge + bSpike + bRatio + bSustain + bTurn + bPct + bMa);
          out.duiliangEarly.push(row(s, score, volTimes, reasons, breakdown));
        }
      }
    }
  }

  const pick = (arr, n = TOP_N) => arr.filter((x) => x.score >= MIN_SCORE).sort((x, y) => y.score - x.score).slice(0, n);
  // 2026-11-12：各形态服务端一律给到上限 10，展示几条由前端每个形态的「显示 N 只」决定。
  // 默认值仍是老口径（3/3/3/6/3），所以不调滑杆时页面与之前完全一致。
  out.fangliang = pick(out.fangliang, TOP_N);
  out.oversoldVolYang = pick(out.oversoldVolYang, TOP_N);
  out.bigYinRev = pick(out.bigYinRev, TOP_N);
  out.vcp = pick(out.vcp, TOP_N);
  out.huita = pick(out.huita, TOP_N);
  out.maClimb = pick(out.maClimb, TOP_N);
  out.duiliang = pick(out.duiliang, TOP_N);
  out.duiliangEarly = pick(out.duiliangEarly, TOP_N);

  // ============ 彪哥策略 8 则（2026-11-08 参考 biaogecaijing/strategy 内置参数移植） ============
  // 原三策略（放量/回踩/小阳）不动；以下基于同一份历史库+快照，命中后进 out.biaoge[key]
  scanBiaoge(sweepRows, C, pick, out, opts);
  // ============ 经典量化策略 6 则（2026-11-17 移植自 Sequoia-X） ============
  // 海龟/均线放量/高窄旗/涨停洗盘/上升跌停反包/RPS，命中后进 out.sequoia[key]
  scanSequoia(sweepRows, C, pick, out, opts);
  innerScanCache = { key: cacheKey, at: Date.now(), data: out };
  return out;
}

/** 彪哥策略 8 则：均线多头/MACD金叉/量能突破/一阳穿三线/动量质量/RSI反转/箱体突破/涨停基因 */
function biaogeChecks({ s, closes, h, ma5, ma10, ma20, vr, pctChg, emaArr, rsi, pushB }) {
  // ---- 1. ma_bullish 均线多头：短>中>长 + 价>MA20 + 量比≥1 ----
  if (ma5 > ma10 && ma10 > ma20 && s.price > ma20 && vr != null && vr >= 1) {
    const m20 = pctChg(20) ?? 0;
    pushB('ma_bullish', [`MA5>MA10>MA20 多头排列`, `价 ${s.price.toFixed(2)} 站上MA20(${ma20.toFixed(2)})`, `量比 ${vr.toFixed(2)}`], [
      { k: '多头排列', v: 15 },
      { k: '价站MA20', v: s.price > ma20 * 1.02 ? 10 : 6 },
      { k: '量比达标', v: vr >= 1.5 ? 12 : vr >= 1.2 ? 8 : 4 },
      { k: '20日动量', v: m20 > 5 ? 10 : m20 > 0 ? 5 : 0 },
    ]);
  }
  // ---- 2. macd_golden_cross MACD金叉：DIF 上穿 DEA（近3日）+ 量比≥1 ----
  if (closes.length >= 40) {
    const e12 = emaArr(closes, 12), e26 = emaArr(closes, 26);
    const dif = e12.map((v, i) => v - e26[i]);
    const dea = emaArr(dif, 9);
    const n = dif.length;
    let crossDays = -1;
    for (let i = n - 1; i >= Math.max(1, n - 4); i--) {
      if (dif[i - 1] <= dea[i - 1] && dif[i] > dea[i]) { crossDays = n - 1 - i; break; }
    }
    if (crossDays >= 0 && vr != null && vr >= 1) {
      pushB('macd_golden', [`MACD 金叉（${crossDays === 0 ? '今日' : crossDays + '日前'}）`, dif[n - 1] > 0 ? 'DIF 零轴上（多头市场）' : 'DIF 零轴下（反弹初期）', `量比 ${vr.toFixed(2)}`], [
        { k: '零轴上金叉', v: dif[n - 1] > 0 ? 16 : 8 },
        { k: '刚金叉', v: crossDays <= 1 ? 14 : 8 },
        { k: '量比配合', v: vr >= 1.5 ? 10 : 5 },
        { k: '红柱放大', v: (dif[n - 1] - dea[n - 1]) > (dif[n - 2] - dea[n - 2]) ? 8 : 3 },
      ]);
    }
  }
  // ---- 3. volume_breakout 量能突破：20日收盘新高 + 布林上轨 + 量比≥1.5 ----
  if (closes.length >= 25) {
    const hi20 = Math.max(...closes.slice(-20)); // closes 已剔除今日，近20根含昨日
    const c20 = closes.slice(-20);
    const mid = c20.reduce((a, b) => a + b, 0) / 20;
    const sd = Math.sqrt(c20.reduce((a, b) => a + (b - mid) ** 2, 0) / 20);
    const bollUp = mid + 2 * sd;
    if (s.price > hi20 && s.price > bollUp && vr != null && vr >= 1.5) {
      pushB('volume_breakout', [`突破 20 日新高 ${hi20.toFixed(2)}`, `站上布林上轨 ${bollUp.toFixed(2)}`, `量比 ${vr.toFixed(2)}（放量确认）`], [
        { k: '20日新高', v: 16 },
        { k: '破布林上轨', v: s.price > bollUp * 1.01 ? 14 : 9 },
        { k: '量比≥1.5', v: vr >= 2.5 ? 14 : vr >= 2 ? 10 : 6 },
        { k: '涨而不炸', v: s.pct <= 9 && s.pct >= 3 ? 8 : 3 },
      ]);
    }
  }
  // ---- 4. one_yang 三连缩量阴后一阳穿三线 ----
  if (h.length >= 8) {
    const last3 = h.slice(-3);
    const allYin = last3.every((b) => b[2] < b[1]);
    const shrink = last3.every((b, i) => i === 0 || b[5] < last3[i - 1][5]);
    const yang = s.pct > 3 && s.price > ma5 && s.price > ma10 && s.price > ma20;
    if (allYin && shrink && yang) {
      pushB('one_yang', ['前三日三连缩量阴', '今日大阳一阳穿三线（MA5/10/20）', `涨幅 +${s.pct.toFixed(1)}%`], [
        { k: '三连缩量阴', v: 18 },
        { k: '一阳穿三线', v: 20 },
        { k: '今日涨幅', v: s.pct > 6 ? 12 : 6 },
        { k: '放量确认', v: vr != null && vr >= 1.5 ? 10 : 4 },
      ]);
    }
  }
  // ---- 5. momentum_quality 动量质量：60日动量≥10% + 20日≥2% + RSI≤75 ----
  const m60 = pctChg(60), m20 = pctChg(20), r14 = rsi(14);
  if (m60 != null && m60 >= 10 && m20 != null && m20 >= 2 && r14 != null && r14 <= 75) {
    pushB('momentum_quality', [`60日动量 +${m60.toFixed(1)}%`, `20日动量 +${m20.toFixed(1)}%`, `RSI14=${r14.toFixed(0)}（未超买）`], [
      { k: '60日动量', v: m60 >= 25 ? 18 : m60 >= 15 ? 12 : 6 },
      { k: '20日动量', v: m20 >= 10 ? 14 : 8 },
      { k: 'RSI未超买', v: r14 <= 65 ? 12 : 6 },
      { k: '量能活跃', v: vr != null && vr >= 1.2 ? 8 : 3 },
    ]);
  }
  // ---- 6. rsi_reversal RSI超卖反转：RSI<35 + 收盘高于昨收 ----
  if (r14 != null && r14 < 35 && s.pct > 0 && s.price > closes.at(-1)) {
    pushB('rsi_reversal', [`RSI14=${r14.toFixed(0)}（超卖区）`, `今日反弹 +${s.pct.toFixed(1)}%（反转初现）`], [
      { k: 'RSI超卖区', v: r14 < 25 ? 20 : 14 },
      { k: '反转确认', v: s.pct >= 2 ? 14 : 8 },
      { k: '止跌信号', v: 10 },
      { k: '流通盘适中', v: s.floatCap > 20e8 && s.floatCap < 200e8 ? 8 : 3 },
    ]);
  }
  // ---- 7. box_breakout 箱体突破：20日箱体振幅≤15% + 突破箱顶 + 量比≥1.3 ----
  if (h.length >= 20) {
    const win = h.slice(-20); // h 已剔除今日，近20根含昨日
    const boxHi = Math.max(...win.map((b) => b[3]));
    const boxLo = Math.min(...win.map((b) => b[4]));
    const width = boxLo > 0 ? (boxHi / boxLo - 1) * 100 : 999;
    if (width <= 15 && width > 3 && s.price > boxHi && vr != null && vr >= 1.3) {
      pushB('box_breakout', [`20日箱体 ${boxLo.toFixed(2)}~${boxHi.toFixed(2)}（振幅 ${width.toFixed(1)}%）`, `今日突破箱顶 +${((s.price / boxHi - 1) * 100).toFixed(1)}%`, `量比 ${vr.toFixed(2)}`], [
        { k: '窄幅箱体', v: width <= 8 ? 16 : 10 },
        { k: '突破箱顶', v: (s.price / boxHi - 1) * 100 >= 2 ? 16 : 10 },
        { k: '箱体时间长', v: win.length >= 20 ? 10 : 5 },
        { k: '放量突破', v: vr >= 2 ? 12 : vr >= 1.5 ? 8 : 3 },
      ]);
    }
  }
  // ---- 8. limit_up_gene 涨停基因：20日内涨停≥1次 + 站上MA10 + 今日未涨停 ----
  if (h.length >= 20) {
    const limRate = limitUpRatio(s.code, s.isST);
    const limThresh = 1 + limRate - 0.007;
    let lims = 0;
    for (let i = Math.max(1, h.length - 20); i < h.length; i++) {
      const prevC = h[i - 1][2];
      if (prevC > 0 && h[i][2] / prevC >= limThresh) lims++;
    }
    if (lims >= 1 && s.price > ma10 && s.pct < limRate * 100 - 0.7) {
      pushB('limit_up_gene', [`20日内 ${lims} 次涨停（有基因）`, `站上MA10(${ma10.toFixed(2)})`, `今日 +${s.pct.toFixed(1)}%（未板，可接力）`], [
        { k: '20日涨停数', v: lims >= 3 ? 22 : lims === 2 ? 16 : 10 },
        { k: '站上MA10', v: s.price > ma10 * 1.02 ? 12 : 7 },
        { k: '今日未涨停', v: s.pct >= 2 ? 10 : 4 },
        { k: '换手活跃', v: s.turnover >= 5 ? 10 : s.turnover >= 3 ? 6 : 2 },
      ]);
    }
  }
}

function scanBiaoge(sweepRows, C, pick, out, opts = {}) {
  const bg = {
    ma_bullish: [], macd_golden: [], volume_breakout: [], one_yang: [],
    momentum_quality: [], rsi_reversal: [], box_breakout: [], limit_up_gene: [],
  };
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
  const volScale = intradayVolMultiplier(opts.phase);
  for (const s of sweepRows.rows) {
    if (!Number.isFinite(s.price) || s.price < C.minPrice) continue;
    if (C.excludeST && s.isST) continue;
    if (riskOf(s).pass) continue;   // 统一避雷：ST/退市/业绩暴雷/新闻严重风险
    if (!Number.isFinite(s.volume) || s.volume <= 0) continue;
    const hist = historyState.bars[s.code];
    if (!hist || hist.length < 35) continue;
    let h = hist;
    const histHasToday = h.length && h.at(-1)[0] === today;
    if (histHasToday) h = h.slice(0, -1);
    if (h.length < 35) continue;
    const closes = h.map((b) => b[2]);
    const vols = h.map((b) => b[5]);
    const maN = (n) => closes.length >= n ? closes.slice(-n).reduce((a, b) => a + b, 0) / n : null;
    const ma5 = maN(5), ma10 = maN(10), ma20 = maN(20);
    if (!ma5 || !ma10 || !ma20) continue;
    const vol5 = vols.slice(-5).reduce((a, b) => a + b, 0) / 5;
    const vr = vol5 > 0 ? (s.volume * (histHasToday ? 1.0 : volScale)) / vol5 : null;
    const pctChg = (n) => closes.length > n ? (closes.at(-1) / closes.at(-1 - n) - 1) * 100 : null;
    const emaArr = (arr, n) => { const k = 2 / (n + 1); const o = [arr[0]]; for (let i = 1; i < arr.length; i++) o.push(arr[i] * k + o[i - 1] * (1 - k)); return o; };
    const rsi = (n = 14) => {
      if (closes.length < n + 1) return null;
      let up = 0, dn = 0;
      for (let i = closes.length - n; i < closes.length; i++) {
        const ch = closes[i] - closes[i - 1];
        if (ch > 0) up += ch; else dn -= ch;
      }
      if (dn === 0) return 100;
      return 100 - 100 / (1 + (up / n) / (dn / n));
    };
    const pushB = (key, reasons2, breakdown2) => {
      const score = Math.min(99, breakdown2.reduce((a, b) => a + b.v, 45));
      bg[key].push(row(s, score, vr, reasons2, breakdown2));
    };
    biaogeChecks({ s, closes, h, ma5, ma10, ma20, vr, pctChg, emaArr, rsi, pushB });
  }
  for (const k of Object.keys(bg)) bg[k] = pick(bg[k]);
  out.biaoge = bg;
}

// ============ 经典量化策略 6 则（2026-11-17 移植自 sngyai/Sequoia-X · MIT） ============
// 来源：https://github.com/sngyai/Sequoia-X（A股量化选股系统，baostock+SQLite，8.6k star）
// 原作为 Python/pandas 向量化实现，此处按 kanpan 口径移植，差异点：
//   ① 数据源：本地日线库 historyState（腾讯/新浪不复权 160 根）+ 全市场快照，不引入 baostock/SQLite；
//   ② 参数化：SEQ_PARAMS 与原作默认值一致，后续可做前端滑杆；
//   ③ 板别适配：涨/跌停判定改用 limitUpRatio（20cm=20% / 10cm=10% / ST=5%），
//      原作硬编码 1.095/0.905 只覆盖 10cm 主板（20cm 板漏判、非跌停票误判）；
//   ④ 盘中口径：涉及"今日量"的缩量判定按 asOfToday 约定（盘中取昨日完整量，防半日量误判，
//      同堆量块）；其余"今日量/额"直接用快照实时值（同彪哥策略口径）；
//   ⑤ 不复权注意：除权日的价格序列会扭曲"20日新高/120日高点"类判定，高送转窗口期需人工留意。
export const SEQ_PARAMS = {
  turtle: { window: 20, minAmount: 1e8 },                              // 海龟：破前20日高 + 成交额过亿 + 阳线
  maVolume: { volTimes: 1.5 },                                         // 均线放量：MA5金叉MA20 + 量>均量×1.5
  htf: { momentum: 1.6, consol: 1.15, holdRatio: 0.8, shrink: 0.6 },   // 高窄旗：40日动量>60% + 10日振幅<15% + 缩量至60%
  shakeout: { volTimes: 2.0 },                                         // 涨停洗盘：昨涨停 + 今阴 + 放量2倍 + 不破昨收
  limitDown: { volTimes: 2.0 },                                        // 上升跌停：MA20>MA60 + 跌停 + 放量2倍
  rps: { period: 120, threshold: 90, nearHigh: 0.9 },                  // RPS：120日涨幅排名前10% + 贴近120日高点
};

/** 经典量化策略 6 则（Sequoia-X 移植）：输出 out.sequoia = { turtle, ma_volume, htf, shakeout, limit_down, rps } */
function scanSequoia(sweepRows, C, pick, out, opts = {}) {
  const seq = { turtle: [], ma_volume: [], htf: [], shakeout: [], limit_down: [], rps: [] };
  if (!sweepRows || !historyState.bars || historyState.meta.count < 100) { out.sequoia = seq; return; }
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });

  // ---- RPS 横截面排名预计算（欧奈尔相对强度：必须全市场统一排名后再逐票判定，故提前一遍） ----
  // 口径对齐 pandas rank(pct=True)：最强票 100 分位；只统计有 ≥period+1 根历史的票（次新股无 120 日涨幅）
  const rpsMap = new Map();
  {
    const P = SEQ_PARAMS.rps;
    const gains = [];
    for (const s of sweepRows.rows) {
      const hist = historyState.bars[s.code];
      if (!hist || hist.length < P.period + 1) continue;
      const h = hist.at(-1)[0] === today ? hist.slice(0, -1) : hist;
      if (h.length < P.period + 1) continue;
      const c0 = h.at(-1 - P.period)[2];
      if (!(c0 > 0)) continue;
      gains.push({ code: s.code, gain: h.at(-1)[2] / c0 - 1 });
    }
    gains.sort((a, b) => b.gain - a.gain);
    const n = gains.length;
    gains.forEach((g, i) => rpsMap.set(g.code, {
      rps: +(((n - i) / n) * 100).toFixed(1), gain: g.gain, rank: i + 1, total: n,
    }));
  }

  const sum = (arr) => arr.reduce((a, b) => a + b, 0);
  const mean = (arr) => (arr.length ? sum(arr) / arr.length : 0);
  // 连续微调分（0~max）：打分维度分档后同分严重会并列（102 只候选全 98 分 → 只能按快照顺序截断，
  // 2026-11-17 实测踩坑），给每个策略再挂 2 项连续指标，总分仍封顶 99 但排名可区分
  const lin = (v, lo, hi, max) => Math.max(0, Math.min(1, (v - lo) / (hi - lo))) * max;

  for (const s of sweepRows.rows) {
    if (!Number.isFinite(s.price) || s.price < C.minPrice) continue;
    if (C.excludeST && s.isST) continue;
    if (riskOf(s).pass) continue;
    if (!Number.isFinite(s.volume) || s.volume <= 0) continue;
    const hist = historyState.bars[s.code];
    if (!hist || hist.length < 25) continue;
    const histHasToday = hist.at(-1)[0] === today;
    const h = histHasToday ? hist.slice(0, -1) : hist;   // 历史不含今日
    if (h.length < 25) continue;

    const closes = h.map((b) => b[2]);
    const vols = h.map((b) => b[5]);
    const maN = (n) => (closes.length >= n ? sum(closes.slice(-n)) / n : null);
    const ma5 = maN(5), ma20 = maN(20), ma60 = maN(60);
    const vol5 = sum(vols.slice(-5)) / 5;
    const volScaleSeq = histHasToday ? 1.0 : intradayVolMultiplier(opts.phase);
    const vr = vol5 > 0 ? (s.volume * volScaleSeq) / vol5 : null;
    const pctChg = (n) => (closes.length > n ? (closes.at(-1) / closes.at(-1 - n) - 1) * 100 : null);
    // "今日量"完整日口径（同堆量块 asOfToday）：收盘后/跨零点旧快照 → 快照实时量；盘中 → 昨日完整量
    const lastBar0 = h.at(-1);
    const staleSnapshot = lastBar0[5] > 0 && Math.abs(s.volume - lastBar0[5]) / lastBar0[5] < 0.02;
    const asOfToday = histHasToday || staleSnapshot || opts.phase === 'closed';
    const todayVol = asOfToday ? s.volume : lastBar0[5];
    const openOk = Number.isFinite(s.open) && s.open > 0;
    const pushSeq = (key, reasons2, breakdown2, bonus = 0) => {
      const score = Math.min(99, Math.round(45 + breakdown2.reduce((a, b) => a + b.v, 0) + bonus));
      seq[key].push(row(s, score, vr, reasons2, breakdown2));
    };

    // ---- ① turtle 海龟突破：今日破前20日高点 + 成交额过亿 + 实体阳线真涨（防诱多） ----
    {
      const P = SEQ_PARAMS.turtle;
      if (h.length >= P.window && Number.isFinite(s.amount)) {
        const high20 = Math.max(...h.slice(-P.window).map((b) => b[3]));
        const isYang = openOk ? s.price > s.open : s.pct > 0;      // 实体阳线（快照无 open 时退化为收涨）
        if (s.price > high20 && s.amount > P.minAmount && isYang && s.price > h.at(-1)[2]) {
          const over = (s.price / high20 - 1) * 100;               // 突破幅度%
          const body = openOk ? (s.price / s.open - 1) * 100 : null; // 阳线实体%
          const m20 = pctChg(20);
          const reasons = [
            `突破前20日高点 ${high20.toFixed(2)}（+${over.toFixed(1)}%）`,
            `成交额 ${(s.amount / 1e8).toFixed(2)} 亿（流动性达标）`,
            body != null ? `实体阳线 +${body.toFixed(1)}%（真涨防诱多）` : '实体阳线（真涨防诱多）',
          ];
          if (m20 != null) reasons.push(`20日动量 +${m20.toFixed(1)}%`);
          if (ma5 && s.price >= ma5) reasons.push(`站上MA5(${ma5.toFixed(2)})`);
          pushSeq('turtle', reasons, [
            { k: '突破幅度', v: over >= 6 ? 12 : over >= 3 ? 9 : over >= 1.5 ? 6 : 4 },
            { k: '流动性', v: s.amount >= 10e8 ? 8 : s.amount >= 3e8 ? 6 : 5 },
            { k: '阳线实体', v: body == null ? 4 : body >= 5 ? 8 : body >= 2 ? 6 : 4 },
            { k: '趋势位置', v: ma5 && s.price >= ma5 ? (ma20 && s.price >= ma20 ? 10 : 6) : 0 },
            { k: '20日动量', v: m20 == null ? 0 : m20 >= 15 ? 8 : m20 >= 5 ? 6 : m20 >= 0 ? 3 : 0 },
          ], lin(over, 0, 10, 3) + lin(body ?? 0, 0, 8, 3));
        }
      }
    }

    // ---- ② ma_volume 均线放量金叉：MA5 上穿 MA20 + 今日量 > 20日均量×1.5 ----
    {
      const P = SEQ_PARAMS.maVolume;
      if (h.length >= 20) {
        const ma5Prev = sum(closes.slice(-5)) / 5;
        const ma20Prev = sum(closes.slice(-20)) / 20;
        const ma5Now = (sum(closes.slice(-4)) + s.price) / 5;      // 今日收盘=快照实时价
        const ma20Now = (sum(closes.slice(-19)) + s.price) / 20;
        const ma10Now = (sum(closes.slice(-9)) + s.price) / 10;
        const volMA20 = mean(vols.slice(-20));
        const volRatio = volMA20 > 0 ? (s.volume * volScaleSeq) / volMA20 : null;
        if (ma5Prev < ma20Prev && ma5Now > ma20Now && volRatio != null && volRatio > P.volTimes) {
          const reasons = [
            `MA5(${ma5Now.toFixed(2)}) 金叉 MA20(${ma20Now.toFixed(2)})`,
            `放量 ${volRatio.toFixed(1)} 倍（>20日均量×${P.volTimes}）`,
            `今日 ${s.pct >= 0 ? '+' : ''}${s.pct.toFixed(1)}%`,
          ];
          pushSeq('ma_volume', reasons, [
            { k: '放量确认', v: volRatio >= 3 ? 12 : volRatio >= 2 ? 9 : 7 },
            { k: '今日涨幅', v: s.pct >= 5 ? 8 : s.pct >= 2 ? 6 : s.pct >= 0 ? 4 : 2 },
            { k: '价站MA20', v: s.price >= ma20Now ? 8 : 6 },
            { k: 'MA5>MA10', v: ma5Now > ma10Now ? 7 : 0 },
            { k: '换手活跃', v: s.turnover >= 10 ? 8 : s.turnover >= 5 ? 6 : s.turnover >= 3 ? 4 : 0 },
          ], lin(volRatio, P.volTimes, 5, 3) + lin(s.pct, 0, 8, 3));
        }
      }
    }

    // ---- ③ htf 高窄旗整理：40日涨幅>60% 强动量 + 10日振幅<15% 收敛 + 缩量至60% ----
    {
      const P = SEQ_PARAMS.htf;
      if (h.length >= 40) {
        const t40 = h.slice(-40), t10 = h.slice(-10);
        const hi40 = Math.max(...t40.map((b) => b[3])), lo40 = Math.min(...t40.map((b) => b[4]));
        const hi10 = Math.max(...t10.map((b) => b[3])), lo10 = Math.min(...t10.map((b) => b[4]));
        if (lo40 > 0 && lo10 > 0) {
          const momRatio = hi40 / lo40;                            // 40日动量（最高/最低）
          const amp = hi10 / lo10 - 1;                             // 10日振幅
          // 均量窗口随 asOfToday 切换：收盘后含今日，盘中只用到昨日为止的完整量
          const volWin = asOfToday ? vols.slice(-20) : vols.slice(-21, -1);
          const volMA20 = mean(volWin);
          const shrinkRatio = volMA20 > 0 ? todayVol / volMA20 : null;
          if (momRatio > P.momentum && amp < P.consol - 1
            && lo10 >= hi40 * P.holdRatio && shrinkRatio != null && shrinkRatio < P.shrink) {
            const mom = (momRatio - 1) * 100;
            const hold = lo10 / hi40;
            const reasons = [
              `40日动量 +${mom.toFixed(0)}%（强动量）`,
              `10日振幅 ${(amp * 100).toFixed(1)}%（极度收敛）`,
              `10日低点守住40日高点 ${(hold * 100).toFixed(0)}%`,
              `${asOfToday ? '今日' : '昨日'}缩量至 ${(shrinkRatio * 100).toFixed(0)}%`,
            ];
            pushSeq('htf', reasons, [
              { k: '动量强度', v: mom >= 150 ? 12 : mom >= 100 ? 10 : 7 },
              { k: '收敛度', v: amp <= 0.05 ? 12 : amp <= 0.08 ? 9 : amp <= 0.12 ? 6 : 4 },
              { k: '高位抗跌', v: hold >= 0.9 ? 8 : hold >= 0.85 ? 6 : 4 },
              { k: '缩量程度', v: shrinkRatio <= 0.3 ? 10 : shrinkRatio <= 0.45 ? 8 : 6 },
            ], lin(mom, 60, 150, 3) + lin(P.shrink - shrinkRatio, 0, P.shrink - 0.2, 3));
          }
        }
      }
    }

    // ---- ④ shakeout 涨停洗盘：昨日涨停 + 今日放量收阴 + 不破昨收 ----
    {
      const P = SEQ_PARAMS.shakeout;
      if (h.length >= 3) {
        const yy = h.at(-2), y = h.at(-1);          // 前日 / 昨日（历史口径；今日=快照）
        const limRate = limitUpRatio(s.code, s.isST);
        const limitUpYest = yy[2] > 0 && y[2] >= yy[2] * (1 + limRate - 0.007); // 按板别判定真实涨停（10cm/20cm）
        const bearish = openOk ? s.price < s.open : s.pct < 0;     // 今日收阴
        const hold = Number.isFinite(s.low) && s.low >= y[2];       // 支撑不破昨收
        const volRatio = y[5] > 0 ? (s.volume * volScaleSeq) / y[5] : null;
        if (limitUpYest && bearish && hold && volRatio != null && volRatio > P.volTimes) {
          const lb10 = maxLianban(h, 10, s.code);
          const reasons = [
            `昨日涨停 +${((y[2] / yy[2] - 1) * 100).toFixed(1)}%`,
            `今日放量 ${volRatio.toFixed(1)} 倍洗盘`,
            `最低 ${s.low.toFixed(2)} 未破昨收 ${y[2].toFixed(2)}`,
            `今日 ${s.pct.toFixed(1)}%（阴线不破位）`,
          ];
          if (lb10 >= 2) reasons.push(`近10日 ${lb10} 连板基因`);
          pushSeq('shakeout', reasons, [
            { k: '洗盘放量', v: volRatio >= 4 ? 12 : volRatio >= 3 ? 10 : 7 },
            { k: '支撑强度', v: !Number.isFinite(s.low) ? 6 : s.low / y[2] >= 1 ? 10 : s.low / y[2] >= 0.995 ? 8 : 6 },
            { k: '洗盘充分', v: s.pct <= -3 ? 9 : s.pct <= -1 ? 7 : 4 },
            { k: '站稳MA5', v: ma5 && s.price >= ma5 ? 7 : 0 },
            { k: '连板基因', v: lb10 >= 3 ? 7 : lb10 >= 2 ? 4 : 0 },
          ], lin(volRatio, P.volTimes, 5, 3) + lin(-s.pct, 0, 6, 3));
        }
      }
    }

    // ---- ⑤ limit_down 上升趋势跌停反包：MA20>MA60 + 跌停 + 放量2倍 ----
    {
      const P = SEQ_PARAMS.limitDown;
      if (h.length >= 60 && ma20 != null && ma60 != null) {
        const volMA20 = mean(vols.slice(-20));
        const volRatio = volMA20 > 0 ? (s.volume * volScaleSeq) / volMA20 : null;
        const ld = limitUpRatio(s.code, s.isST);                  // 板别适配（20cm/10cm/ST）
        const drop = (1 - s.price / h.at(-1)[2]) * 100;            // 今日跌幅%
        const isLimitDown = s.price <= h.at(-1)[2] * (1 - ld) + 0.01;
        if (ma20 > ma60 && isLimitDown && volRatio != null && volRatio > P.volTimes) {
          const seg60 = h.slice(-60);
          const l60 = Math.min(...seg60.map((b) => b[4])), h60 = Math.max(...seg60.map((b) => b[3]));
          const pos = h60 > l60 ? (s.price - l60) / (h60 - l60) : null;
          const trendPct = (ma20 / ma60 - 1) * 100;
          const reasons = [
            `MA20 ${ma20.toFixed(2)} > MA60 ${ma60.toFixed(2)}（上升趋势）`,
            `今日 -${drop.toFixed(1)}%（跌停）`,
            `放量 ${volRatio.toFixed(1)} 倍（>均量×${P.volTimes}）`,
          ];
          if (pos != null) reasons.push(`60日位置 ${(pos * 100).toFixed(0)}%（趋势中错杀）`);
          const reclaim = Number.isFinite(s.high) && s.high > s.low ? (s.price - s.low) / (s.high - s.low) : null;
          pushSeq('limit_down', reasons, [
            { k: '趋势强度', v: trendPct >= 3 ? 12 : trendPct >= 1 ? 9 : 6 },
            { k: '放量确认', v: volRatio >= 4 ? 11 : volRatio >= 3 ? 9 : 7 },
            { k: '超跌幅度', v: drop >= ld * 130 ? 9 : 7 },
            { k: '位置偏低', v: pos != null && pos <= 0.5 ? 7 : 4 },
            { k: '下影收复', v: reclaim == null ? 2 : reclaim >= 0.5 ? 6 : reclaim >= 0.25 ? 4 : 2 },
          ], lin(volRatio, P.volTimes, 5, 3) + lin(drop, ld * 100, ld * 150, 3));
        }
      }
    }

    // ---- ⑥ rps RPS 极强动量突破：120日涨幅全市场前10% + 现价 ≥120日高点×0.9 ----
    {
      const P = SEQ_PARAMS.rps;
      const r = rpsMap.get(s.code);
      if (r && r.rps >= P.threshold && h.length >= P.period) {
        const hi120 = Math.max(...h.slice(-P.period).map((b) => b[3]));
        const near = hi120 > 0 ? s.price / hi120 : null;
        if (near != null && near >= P.nearHigh) {
          const m20 = pctChg(20);
          const reasons = [
            `RPS ${r.rps}（120日涨幅 +${(r.gain * 100).toFixed(0)}%，全市场前 ${Math.max(1, Math.round(r.rank / r.total * 100))}%）`,
            `现价距120日高点 ${(near * 100).toFixed(0)}%`,
          ];
          if (m20 != null) reasons.push(`20日动量 +${m20.toFixed(1)}%`);
          if (vr != null) reasons.push(`量比 ${vr.toFixed(2)}`);
          pushSeq('rps', reasons, [
            { k: 'RPS强度', v: r.rps >= 97 ? 15 : r.rps >= 93 ? 11 : 9 },
            { k: '贴近高点', v: near >= 1 ? 13 : near >= 0.97 ? 10 : 8 },
            { k: '20日动量', v: m20 == null ? 0 : m20 >= 15 ? 8 : m20 >= 5 ? 6 : m20 >= 0 ? 3 : 0 },
            { k: '量能配合', v: vr == null ? 2 : vr >= 2 ? 6 : vr >= 1.2 ? 5 : vr >= 1 ? 4 : 2 },
          ], lin(near, P.nearHigh, 1.05, 3) + lin(m20 ?? 0, 0, 25, 3));
        }
      }
    }
  }

  for (const k of Object.keys(seq)) seq[k] = pick(seq[k]);
  out.sequoia = seq;
}

// ============ 彪哥 ETF 策略 4 则（2026-11-08 补充，异步：ETF 日K 按需拉取） ============
// etf_trend_takeoff 趋势起飞 / etf_cold_rebound 冷门反弹 / etf_bottom_volume 底部放量 / etf_momentum_rotation 动量轮动
// 彪哥参数面板无专属参数（通用量能过滤），按语义实现；标的池 = 国家队篮子16只 + 宽基主流ETF（日K 腾讯/新浪按需拉）
// 磁盘缓存 60 分钟，避免每次 /api/scan 全量拉取
import { getKline as etfKline } from './history.js';
const ETF_POOL = [
  '510300', '510330', '510310', '159919', // 沪深300
  '510050', '510180',                      // 上证50/180
  '512050', '563360',                      // A500
  '510500', '159922', '512500',            // 中证500
  '512100', '159845', '560010',            // 中证1000
  '563300', '159531',                      // 中证2000
  '588000', '588080',                      // 科创50
  '159915', '159952',                      // 创业板
  '510880', '510170',                      // 红利/商品
  '512880', '512690', '515790',            // 证券/光伏/食品
  '512010', '512660', '515030',            // 医药/军工/新能源车
  '518880', '513100',                      // 黄金/纳指
];
const ETF_NAMES = {
  '510300': '沪深300ETF', '510330': '沪深300ETF华夏', '510310': '沪深300ETF易方达', '159919': '沪深300ETF嘉实',
  '510050': '上证50ETF', '510180': '上证180ETF', '512050': 'A500ETF', '563360': 'A500ETF',
  '510500': '中证500ETF', '159922': '中证500ETF嘉实', '512500': '中证500ETF',
  '512100': '中证1000ETF', '159845': '中证1000ETF华夏', '560010': '中证1000ETF',
  '563300': '中证2000ETF', '159531': '中证2000ETF南方',
  '588000': '科创50ETF', '588080': '科创50ETF易方达',
  '159915': '创业板ETF', '159952': '创业板ETF',
  '510880': '红利ETF', '510170': '商品ETF',
  '512880': '证券ETF', '512690': '酒ETF', '515790': '光伏ETF',
  '512010': '医药ETF', '512660': '军工ETF', '515030': '新能源车ETF',
  '518880': '黄金ETF', '513100': '纳指ETF',
};
let etfCache = { at: 0, data: null };
let etfFetching = false;

export async function scanEtfStrategies() {
  if (Date.now() - etfCache.at < 60 * 60_000 && etfCache.data) return etfCache.data;
  if (etfFetching) return etfCache.data;
  etfFetching = true;
  try {
    const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
    const out2 = { trend_takeoff: [], cold_rebound: [], bottom_volume: [], momentum_rotation: [] };
    const barsList = await Promise.all(ETF_POOL.map((code) => etfKline(code, 70).catch(() => null)));
    for (let idx = 0; idx < ETF_POOL.length; idx++) {
      const code = ETF_POOL[idx];
      const bars = barsList[idx];
      if (!bars || bars.length < 30) continue;
      let h = bars;
      if (h.length && h.at(-1)[0] === today) h = h.slice(0, -1); // 剔除今日（信号基于昨日确认）
      if (h.length < 30) continue;
      const closes = h.map((b) => b[2]);
      const vols = h.map((b) => b[5]);
      const last = h.at(-1);
      const pctYest = +((last[2] / h.at(-2)[2] - 1) * 100).toFixed(2);
      const maN = (n) => closes.slice(-n).reduce((a, b) => a + b, 0) / n;
      const ma5 = maN(5), ma10 = maN(10), ma20 = maN(20);
      if (!ma5 || !ma10 || !ma20) continue;
      const vol5 = vols.slice(-5).reduce((a, b) => a + b, 0) / 5;
      const vr = vol5 > 0 ? last[5] / vol5 : null;
      const base = { code, name: ETF_NAMES[code] || code, price: last[2], pct: pctYest, volTimes: vr != null ? +vr.toFixed(2) : null, turnover: null, floatCap: null, breakdown: [], reasons: [] };
      const m20 = closes.length > 20 ? (closes.at(-1) / closes.at(-21) - 1) * 100 : null;
      const m60 = closes.length > 60 ? (closes.at(-1) / closes.at(-61) - 1) * 100 : null;
      const h60 = closes.length > 60 ? Math.max(...closes.slice(-60)) : null;
      const l60 = closes.length > 60 ? Math.min(...closes.slice(-60)) : null;
      // ① etf_trend_takeoff 趋势起飞：多头排列 + 价>MA20 + 20日动量>0 + 量比≥1（趋势中顺势持有）
      if (ma5 > ma10 && ma10 > ma20 && last[2] > ma20 && m20 > 0 && vr != null && vr >= 1) {
        out2.trend_takeoff.push({ ...base, score: Math.min(99, 50 + (m20 > 5 ? 20 : 10) + (vr >= 1.5 ? 15 : 8) + (m60 > 10 ? 10 : 4)), reasons: [`MA5>MA10>MA20 多头`, `20日动量 +${m20.toFixed(1)}%`, `量比 ${vr.toFixed(2)}`] });
      }
      // ② etf_cold_rebound 冷门反弹：60日跌≥15% + 昨日缩量收阳（反转尝试）
      if (l60 && h60 && m60 != null && m60 <= -15 && pctYest > 0 && vr != null && vr < 0.9) {
        out2.cold_rebound.push({ ...base, score: Math.min(99, 50 + (m60 <= -25 ? 20 : 12) + (pctYest >= 1 ? 12 : 6) + 8), reasons: [`60日回撤 ${m60.toFixed(1)}%（超跌）`, `昨日缩量收阳 +${pctYest}%（反转尝试）`] });
      }
      // ③ etf_bottom_volume 底部放量：60日低位（位置≤40%）+ 昨日放量≥1.8倍 + 收涨
      if (l60 && h60 && (last[2] - l60) / (h60 - l60) <= 0.4 && vr != null && vr >= 1.8 && pctYest > 0) {
        out2.bottom_volume.push({ ...base, score: Math.min(99, 50 + (vr >= 2.5 ? 20 : 12) + 12 + 8), reasons: [`60日低位区（位置 ${(((last[2] - l60) / (h60 - l60)) * 100).toFixed(0)}%）`, `昨日放量 ${vr.toFixed(2)}倍 + 收涨 +${pctYest}%`] });
      }
      // ④ etf_momentum_rotation 动量轮动：20日动量 Top 排名（轮动买入前 N）
      if (m20 != null) {
        out2.momentum_rotation.push({ ...base, score: Math.min(99, 50 + Math.max(0, Math.round(m20))) + 0, m20, reasons: [`20日动量 +${m20.toFixed(1)}%（全池排名后取前8）`] });
      }
    }
    // 动量轮动：按 20 日动量降序取前 8（只保留正动量——负动量的"轮动持有"无意义，空仓信号）
    out2.momentum_rotation = out2.momentum_rotation
      .filter((x) => x.m20 > 0)
      .sort((a, b) => b.m20 - a.m20).slice(0, 8)
      .map((x, i) => ({ ...x, score: Math.min(99, 60 + (8 - i) * 3), reasons: [`20日动量 +${x.m20.toFixed(1)}%（全池第 ${i + 1} 名）`] }));
    if (!out2.momentum_rotation.length) out2.momentum_rotation = [{ code: '-', name: '全池动量为负', price: null, pct: null, volTimes: null, turnover: null, floatCap: null, breakdown: [], reasons: ['30 只 ETF 20日动量全部 ≤0 → 轮动策略空仓信号，防守等待'], score: 0 }];
    etfCache = { at: Date.now(), data: out2 };
    return out2;
  } finally { etfFetching = false; }
}

function row(s, score, volTimes, reasons, breakdown) {
  return {
    code: s.code, name: s.name, price: s.price, pct: s.pct,
    volTimes: volTimes != null ? +volTimes.toFixed(2) : null,
    turnover: s.turnover, floatCap: s.floatCap, industry: s.industry,
    direction: industryOf(s.code) || s.industry || null,
    score, breakdown: breakdown || [], reasons,
  };
}

// ---- 回流扫描的公共分析：断板天数（最近一次近涨停在几天前，按板别区分 10cm/20cm） ----
function daysSinceLimit(hist, code = '') {
  const thresh = limitUpRatio(code, false) - 0.007;
  for (let i = hist.length - 1, d = 1; i >= 1 && d <= 6; i--, d++) {
    const prev = hist[i - 1][2];
    if (prev > 0 && hist[i][2] / prev - 1 >= thresh) return d;
  }
  return 99;
}

// ---- 龙头回流预期扫描：连板龙头断板 1~3 天 + 缩量回调 + 未破 MA10 ----
function maxLianban(h, withinBars = 10, code = '') {
  const tail = h.slice(-withinBars);
  const thresh = limitUpRatio(code, false) - 0.007;
  let best = 0, cur = 0;
  for (let i = 0; i < tail.length; i++) {
    const prev = i > 0 ? tail[i - 1][2] : null;
    const isLim = prev > 0 && tail[i][2] / prev - 1 >= thresh;
    cur = isLim ? cur + 1 : 0;
    if (cur > best) best = cur;
  }
  return best;
}

export function reflowScan(sweepRows, pools, phase = 'open') {
  const out = [];
  if (!sweepRows || historyState.meta.count < 100) return out;
  // 题材活口：今日涨停池的行业集合
  const liveIndustries = new Map();
  for (const z of pools?.zt || []) {
    if (z.industry) liveIndustries.set(z.industry, (liveIndustries.get(z.industry) || 0) + 1);
  }
  // 龙头高度参考：昨日连板池
  const prevLianban = new Map((pools?.prevZt || []).map((z) => [z.code, z.lianban || 1]));

  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
  const volScaleReflow = intradayVolMultiplier(phase);
  for (const s of sweepRows.rows) {
    if (!Number.isFinite(s.price) || s.price < 3) continue;
    if (s.isST || riskOf(s).pass) continue;
    const hist0 = historyState.bars[s.code];
    if (!hist0 || hist0.length < 25) continue;
    const histHasToday = hist0.length && hist0.at(-1)[0] === today;
    let h = histHasToday ? hist0.slice(0, -1) : hist0;
    if (h.length < 25) continue;

    const a = analyzeHistory(h);
    if (!a.ma5 || !a.ma10 || !a.vol5) continue;
    const gap = daysSinceLimit(h, s.code);
    if (gap < 1 || gap > 3) continue;               // 断板 1~3 天
    const isLimitToday = s.prevClose > 0 && s.price >= s.prevClose * (1 + limitUpRatio(s.code, s.isST)) - 0.001;
    if (isLimitToday) continue;                      // 今天已板，不算回流候选
    // 龙头基因门槛：近10日走过 2 连板，或昨日连板池 2 板+（单板票不算龙头）
    const lb10 = maxLianban(h, 10, s.code);
    const lb = prevLianban.get(s.code);
    if (lb10 < 2 && !(lb && lb >= 2)) continue;
    if (!(s.pct >= -4 && s.pct <= 3.5)) continue;    // 回调区间
    if (s.price < a.ma10 * 0.97) continue;           // 未有效跌破 MA10
    const volTimes = (s.volume * (histHasToday ? 1.0 : volScaleReflow)) / a.vol5;
    if (volTimes > 1.1) continue;                    // 回调期不放量（盘中按全天折算防放量砸盘误判为缩量）

    const reasons = [`断板第 ${gap} 天`, `回撤中 缩量${Math.round(volTimes * 100)}%`, `距MA10 ${((s.price / a.ma10 - 1) * 100).toFixed(1)}%`, `近10日最高${lb10}连板`];
    let score = 55;
    if (lb && lb >= 3) { score += 20; reasons.push(`昨日${lb}板龙头`); }
    else if (lb && lb === 2) { score += 12; reasons.push('昨日2板'); }
    if (lb10 >= 3) { score += Math.min(12, (lb10 - 2) * 4); reasons.push(`近10日${lb10}连板基因`); }
    if (a.strongDay >= 2) { score += 12; reasons.push(`近10日强势${a.strongDay}天`); }
    if (a.ma5 >= a.ma10) { score += 6; reasons.push('MA5仍在MA10上'); }
    const live = s.industry ? liveIndustries.get(s.industry) || 0 : 0;
    if (live > 0) { score += Math.min(10, live * 3); reasons.push(`题材活口 ${live} 家`); }
    if (volTimes <= 0.6) { score += 6; reasons.push('极度缩量'); }

    out.push({ ...row(s, Math.min(99, score), volTimes, reasons), gapDays: gap, prevLianban: lb || null });
  }
  out.sort((x, y) => y.score - x.score);
  return out.slice(0, 12);
}

// ---- 竞价雷达 ----
// mode: auction=9:15-9:25 真实竞价数据；preview=非竞价时段（上一交易日收盘快照，仅供预演）
// 只选有涨停基因的超短票（昨日涨停 或 近10日强势）；输出含方向聚合与龙头排序字段
import { industryOf } from './industries.js';
import { riskOf } from './riskgate.js';
import { getEarningsForecast } from './em.js';

export async function auctionScan(sweepRows, pools, phase, extras = {}) {
  let earnMap = new Map();
  try { const earn = await getEarningsForecast(3); for (const e of earn) earnMap.set(e.code, e); } catch { /* 可选数据 */ }
  const mode = phase === 'auction' || phase === 'auction_end' ? 'auction' : 'preview';
  const empty = { mode, rows: [], directions: [], note: '', lhbDate: extras.lhbDate || null, oneWord: [], weak: [] };
  if (!sweepRows) return { ...empty, note: '等待全市场快照' };
  const prevZtMap = new Map((pools?.prevZt || []).map((z) => [z.code, z.lianban || 1]));
  const todayZtMap = new Map((pools?.zt || []).map((z) => [z.code, z]));
  const zbSet = new Set((pools?.zb || []).map((z) => z.code)); // 炸板池：弱转强/防坑的基因来源
  const lhbSet = extras.lhbCodes || new Set();
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });

  for (const s of sweepRows.rows) {
    if (!Number.isFinite(s.price) || s.price < 3) continue;
    if (s.isST || riskOf(s).pass) continue; // 统一排除 ST/退市/业绩暴雷/严重风险
    // 历史与强势基因
    const hist0 = historyState.bars[s.code];
    let a = null;
    if (hist0 && hist0.length >= 25) {
      let h = hist0;
      if (h.length && h.at(-1)[0] === today) h = h.slice(0, -1);
      if (h.length >= 25) a = analyzeHistory(h);
    }
    const strongDay = a ? a.strongDay : 0;
    const lianbanPrev = prevZtMap.get(s.code) || null;
    // 超短资格预筛：必须有涨停基因（昨日涨停 / 昨日炸板 / 近10日大涨）
    if (!lianbanPrev && !zbSet.has(s.code) && strongDay < 1) continue;
    if (!Number.isFinite(s.pct)) continue;
    const isLimitOpen = s.prevClose > 0 && s.price >= s.prevClose * (1 + limitUpRatio(s.code, s.isST)) - 0.001;
    const dir0 = industryOf(s.code) || s.industry || null;
    // 竞价量强度 = 竞价撮合量 / 5日全天均量（小数；0.08 = 8倍 = 极强抢筹档）
    const vr = a && a.vol5 && s.volume ? s.volume / a.vol5 : null;

    // 辅助收集 A：一字预期股（竞价涨停价）——战术是「防坑」不是买入
    const openTurnover = Number.isFinite(s.amount) && s.floatCap > 0 ? +((s.amount / s.floatCap) * 100).toFixed(2) : null;
    if (isLimitOpen && Number.isFinite(s.amount) && s.amount >= 5e6) {
      empty.oneWord.push({ code: s.code, name: s.name, gap: s.pct, prevPct: a?.prevPct ?? null, gapAhead: a?.prevPct != null ? +(s.pct - a.prevPct).toFixed(2) : null, openTurnoverPct: openTurnover, amount: s.amount, volRatio: vr, lianban: lianbanPrev, direction: dir0 });
    }
    // 辅助收集 B：竞价弱于预期（昨日涨停/炸板股，今日高开不足 1.5%）——剔除名单
    if (!isLimitOpen && s.pct < 1.5 && (lianbanPrev || zbSet.has(s.code))) {
      empty.weak.push({ code: s.code, name: s.name, gap: s.pct, prevPct: a?.prevPct ?? null, gapAhead: a?.prevPct != null ? +(s.pct - a.prevPct).toFixed(2) : null, openTurnoverPct: openTurnover, amount: Number.isFinite(s.amount) ? s.amount : null, volRatio: vr, lianban: lianbanPrev, direction: dir0 });
    }

    if (!(s.pct >= 1.5 && s.pct <= 7.5)) continue; // 竞价甜区（主候选）
    if (isLimitOpen) continue; // 一字买不进
    if (!Number.isFinite(s.amount) || s.amount < 1e7) continue; // 金额≥1000万，要求活跃

    const reasons = [];
    let score = 40;
    // 首盘涨幅对标（2026-11-08）：昨日涨幅 prevPct vs 竞价涨幅 gap，先算好供打分与 reason 复用
    const prevPct = a?.prevPct ?? null;
    const gapAhead = prevPct != null && Number.isFinite(s.pct) ? +(s.pct - prevPct).toFixed(2) : null;
    if (mode === 'auction') {
      reasons.push(`竞价高开 ${s.pct.toFixed(1)}%`, `竞价金额 ${(s.amount / 1e4).toFixed(0)}万`);
      score += Math.min(15, s.amount / 1e7);
      // 竞价换手口径（2026-11-08）：竞价成交额/流通市值，量级符合直觉（正常竞价换手<0.5%）
      // <0.2% 平淡 / 0.2~0.8% 活跃 / 0.8~2% 抢筹 / ≥2% 极强（巨量承接）
      const ot = Number.isFinite(s.amount) && s.floatCap > 0 ? (s.amount / s.floatCap) * 100 : null;
      if (ot != null) {
        if (ot >= 2) { score += 10; reasons.push(`竞价换手 ${ot.toFixed(2)}%（极强承接）`); }
        else if (ot >= 0.8) { score += 6; reasons.push(`竞价换手 ${ot.toFixed(2)}%（抢筹）`); }
        else if (ot >= 0.2) { score += 2; reasons.push(`竞价换手 ${ot.toFixed(2)}%`); }
      }
      // 对标解读：竞价涨幅 vs 昨日涨幅（首盘涨幅对标）
      if (gapAhead != null && prevPct != null) {
        if (gapAhead >= 3) { score += 6; reasons.push(`越过昨日实体 +${gapAhead.toFixed(1)}%（情绪升级，注意透支）`); }
        else if (gapAhead >= 0) { score += 3; reasons.push(`高开越过昨日涨幅 +${gapAhead.toFixed(1)}%`); }
        else if (gapAhead >= -3) { reasons.push(`仍在昨日涨幅内（差 ${gapAhead.toFixed(1)}%，补涨确认）`); }
        else { score -= 5; reasons.push(`竞价弱于昨日实体 ${gapAhead.toFixed(1)}%（高位兑现盘）`); }
      }
    } else {
      reasons.push(`昨日涨幅 ${s.pct.toFixed(1)}%（模拟高开）`, `昨日成交额 ${(s.amount / 1e8).toFixed(1)}亿`);
      score += Math.min(8, s.amount / 2e7);
    }
    if (lianbanPrev) { score += 12; reasons.push(`昨日${lianbanPrev}板`); }
    if (strongDay > 0) { score += 8; reasons.push(`近10日强势${strongDay}天`); }
    const lhb = lhbSet.has(s.code);
    if (lhb) { score += 8; reasons.push('昨日龙虎榜'); }

    // 今日若已涨停 → 龙头排序字段（首封早/封单大者优先）
    const zt = todayZtMap.get(s.code);
    if (zt) reasons.push(`今日${zt.lianban || 1}板封单${(zt.sealFund / 1e8).toFixed(1)}亿`);

    const direction = industryOf(s.code) || zt?.industry || null;
    // 竞价换手（2026-11-08 重新选型，替换原 auctionVolRatio 倍数口径）：
    // 竞价成交额 ÷ 流通市值 ×100%——直接回答"9:25 就换手了全天 X%"，量级符合直觉
    // （正常竞价换手 <0.5%，抢筹 0.8%~2%，≥2% 巨量承接；原"竞价量/5日全天均量"正常票只有 0.0x 倍，标定别扭）
    const openTurnoverPct = Number.isFinite(s.amount) && s.floatCap > 0 ? +((s.amount / s.floatCap) * 100).toFixed(2) : null;
    empty.rows.push({
      ...row(s, Math.min(99, Math.round(score)), null, reasons),
      direction, amount: s.amount,
      gap: s.pct,               // 竞价涨幅（预演=昨日涨幅）
      prevPct,                  // 昨日涨幅（首盘对标基准）
      gapAhead,                 // 竞价涨幅 − 昨日涨幅（正=越过昨日实体，负=仍在昨日涨幅内）
      openTurnoverPct,          // 竞价换手 = 竞价成交额/流通市值（%，主展示口径）
      auctionVolRatio: vr,      // 竞价量/5日均量（战法分组阈值沿用；兼容旧数据）
      lianban: lianbanPrev,
      firstSeal: zt?.firstSeal || null,
      sealFund: zt?.sealFund || null,
      lhb,
      closePct: null, correct: null,
    });
  }

  // 方向聚合：竞价强弱 = 家数 × 平均高开 × 金额（确认今日主攻方向）
  const dmap = new Map();
  for (const r of empty.rows) {
    const key = r.direction || '其他';
    const d = dmap.get(key) || { direction: key, count: 0, sumGap: 0, sumAmount: 0, maxGap: 0, top: null, sealCount: 0 };
    d.count++;
    d.sumGap += r.pct;
    d.sumAmount += r.amount || 0;
    if (r.pct > d.maxGap) { d.maxGap = r.pct; d.top = r.name; d.topCode = r.code; }
    if (r.firstSeal) d.sealCount++;
    dmap.set(key, d);
  }
  empty.directions = [...dmap.values()]
    .map((d) => ({
      direction: d.direction, count: d.count,
      avgGap: +(d.sumGap / d.count).toFixed(2), maxGap: +d.maxGap.toFixed(2),
      amount: Math.round(d.sumAmount), top: d.top, topCode: d.topCode || null, sealed: d.sealCount,
      strength: Math.round(d.count * 2 + (d.sumGap / d.count) * 8 + d.sumAmount / 5e7),
    }))
    .sort((a, b) => b.strength - a.strength)
    .slice(0, 10);
  empty.rows.sort((x, y) => y.score - x.score);
  empty.rows = empty.rows.slice(0, 40);
  // 竞价行异动标注（2026-11-08 跨模块：临近核查线/监管期的票在竞价页也要亮牌）
  for (const r of empty.rows) {
    try { const t = yidongOf(r.code, Number.isFinite(r.pct) ? r.pct : null, Number.isFinite(r.price) ? r.price : null); if (t) Object.assign(r, { dev10: t.dev10, dev30: t.dev30, trigGain: t.trigGain, trigRule: t.trigRule, trigPrice: t.trigPrice }); } catch { /* 可选 */ }
  }
  empty.note = mode === 'auction'
    ? '竞价实时数据 · 只含有涨停基因的超短票 · 竞价强度=竞价撮合量/近5日全天均量（倍）'
    : '预演模式（昨日收盘快照）：只显示有涨停基因的超短票；9:15 起自动切换为真实竞价';
  return empty;
}
