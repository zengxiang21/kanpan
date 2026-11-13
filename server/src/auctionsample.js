// 竞价三点采样（移植 navisfint/quant-auction-screener 的 multi-source snapshot sampling）
//
// 背景：竞价雷达原来只有 9:25 单点数据，导致 navisfint 漏斗的 ①② 两个条件无法计算
// （你项目里注释写的「①②需9:20/9:24快照,暂缺」）。本模块在竞价窗内把每一轮全市场快照的
// 竞价撮合量按代码记下来，计算时取最接近 9:20 / 9:24 / 9:25 的三份，从而补上：
//   ① 9:25竞价量 / 9:20竞价量 ≥ minRatio（默认12倍）= 量能是最后5分钟真实爆出来的，
//      不是开盘前就堆好的（防「一字/脉冲」假强）
//   ② 9:25竞价量 ≥ 9:24竞价量（单调确认）= 9:24 之后没有人撤单，筹码是干净的
//
// 采集不新增网络请求：复用 runSweep() 已有的全市场快照（竞价窗东财扫描 ~25-35s 一轮），
// 零额外开销。采不到（如服务 9:22 才启动）则优雅降级：条件置 null，不参与判定。

const TARGET_MIN = { v920: 560, v924: 564, v925: 565 }; // 9:20 / 9:24 / 9:25（分钟数）
const MAX_DRIFT_MIN = 2;   // 与目标时刻允许的最大漂移（分钟）；超出视为没采到
const WIN_START = 555;     // 9:15
const WIN_END = 570;       // 9:30
const MAX_SAMPLES = 60;

/** 集合竞价采样阈值（可调；默认沿用 navisfint 原版） */
export const AUCTION_SAMPLE_GATE = {
  minRatio925_920: 12,     // ① 9:25量 / 9:20量 ≥ 12 倍
  requireMonotonic: true,  // ② 9:25量 ≥ 9:24量
};

let samples = [];   // [{ ts, minutes, vols: Map<code, volume>, prices: Map<code, price> }]
let sampleDay = '';

function nowParts(d = new Date()) {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  });
  const p = Object.fromEntries(fmt.formatToParts(d).filter((x) => x.type !== 'literal').map((x) => [x.type, x.value]));
  return { ymd: `${p.year}${p.month}${p.day}`, minutes: Number(p.hour) * 60 + Number(p.minute) };
}

/**
 * 记录一轮竞价快照（由 runSweep 在更新 marketSweep 后调用）
 * @param {{rows:Array}} sweep 全市场快照
 */
export function recordAuctionSample(sweep) {
  if (!sweep || !Array.isArray(sweep.rows) || !sweep.rows.length) return;
  const { ymd, minutes } = nowParts();
  if (ymd !== sampleDay) { sampleDay = ymd; samples = []; }
  if (minutes < WIN_START || minutes >= WIN_END) return; // 只在 9:15-9:30 记录
  const vols = new Map();
  const prices = new Map(); // 2026-11-12 增：navisfint ② 原版口径是「9:25竞价价格 ≥ 9:24竞价价格」，价格也要采样
  for (const r of sweep.rows) {
    if (Number.isFinite(r.volume) && r.volume > 0) vols.set(String(r.code), r.volume);
    if (Number.isFinite(r.price) && r.price > 0) prices.set(String(r.code), r.price);
  }
  if (!vols.size) return;
  samples.push({ ts: Date.now(), minutes, vols, prices });
  if (samples.length > MAX_SAMPLES) samples.shift();
}

/** 取最接近目标分钟的那份采样 */
function sampleNear(targetMin) {
  let best = null;
  let bestDrift = Infinity;
  for (const s of samples) {
    const drift = Math.abs(s.minutes - targetMin);
    if (drift < bestDrift) { bestDrift = drift; best = s; }
  }
  return bestDrift <= MAX_DRIFT_MIN ? best : null;
}

/** 当前采样状态（供健康检查/前端展示） */
export function auctionSampleStatus() {
  return {
    day: sampleDay,
    count: samples.length,
    has920: !!sampleNear(TARGET_MIN.v920),
    has924: !!sampleNear(TARGET_MIN.v924),
    has925: !!sampleNear(TARGET_MIN.v925),
    lastMinutes: samples.length ? samples[samples.length - 1].minutes : null,
  };
}

/**
 * 单票三点采样判定（navisfint ①②）
 * @param {string} code 股票代码
 * @returns {{ok:boolean|null, ratio:number|null, monotonic:boolean|null, note:string}}
 *   ok=null 表示采样缺失、条件不参与判定（优雅降级）
 */
export function auctionSampleCheck(code) {
  const c = String(code);
  const s20 = sampleNear(TARGET_MIN.v920);
  const s24 = sampleNear(TARGET_MIN.v924);
  const s25 = sampleNear(TARGET_MIN.v925);
  const v20 = s20 ? s20.vols.get(c) : undefined;
  const v24 = s24 ? s24.vols.get(c) : undefined;
  const v25 = s25 ? s25.vols.get(c) : undefined;
  // 2026-11-12 增：价格采样（navisfint ② 原版口径 9:25价 ≥ 9:24价，价格不回落=承接强）
  const p24 = s24 && s24.prices ? s24.prices.get(c) : undefined;
  const p25 = s25 && s25.prices ? s25.prices.get(c) : undefined;

  // 采样缺失（服务启动晚 / 该票当时不在快照里）→ 不判定
  if (v20 == null || v25 == null || !(v20 > 0)) {
    return { ok: null, ratio: null, monotonic: null, priceMonotonic: null, note: '9:20/9:25 采样缺失，①②不判定' };
  }
  const ratio = v25 / v20;
  const monotonic = v24 == null ? null : v25 >= v24;
  const priceMonotonic = (p24 == null || p25 == null) ? null : p25 >= p24;
  const g = AUCTION_SAMPLE_GATE;
  let ok = ratio >= g.minRatio925_920;
  let note = `9:25量/9:20量 ${ratio.toFixed(1)}倍（≥${g.minRatio925_920}倍线）`;
  if (g.requireMonotonic && monotonic === false) {
    ok = false;
    note += `；9:25量<9:24量（9:24后有撤单，筹码不干净）`;
  } else if (monotonic === true) {
    note += '；9:25≥9:24 单调确认';
  }
  return { ok, ratio: +ratio.toFixed(2), monotonic, priceMonotonic, note };
}
