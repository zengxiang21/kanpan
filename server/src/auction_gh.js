// GitHub 竞价策略集合（移植开源项目，独立产出，不影响原竞价雷达）
//   wanglonggg/ashare-auction-quant-lab → 7因子可解释评分
//     (竞价流动性/开盘位置/竞价强度/涨停记忆/回撤缓冲/前收质量/拥挤惩罚)
//   navisfint/quant-auction-screener → 六条件漏斗(①②③④⑤⑥；①②由 auctionsample.js 三点采样提供)
//   xps520/jingjia-stock-selector → 免费源同口径(本项目本就腾讯+东财)
import { historyState } from './history.js';
import { auctionSampleCheck, auctionSampleStatus, AUCTION_SAMPLE_GATE } from './auctionsample.js';
import { riskOf } from './riskgate.js';

// navisfint 原版阈值（screener.py 文档头为准；config.json 的注释有错，已按代码文档头校正）
//   ① 9:25竞价量 / 9:20竞价量 > 12倍
//   ② 9:25竞价量比 >= 9:24竞价量比
//   ③ -1.5% < 当日竞价涨幅 < 6%，且 9:25竞价成交量 > 350手
//   ④ 3.5% < 当日换手率 < 20%，且 当日量能持续在60日均量附近
//   ⑤ 近30日有过涨停；股价<50元；市值<120亿；非ST
//   ⑥ 上个交易日涨幅 < 6%，且 上个交易日成交量/当日成交量 > 110%
const NAVI_GATE = {
  chgMin: -1.5, chgMax: 6.0,
  minAuctionAmount: 3500e4,   // 原版 350 手/350万；A股竞价额门槛偏低，沿用本项目口径 3500万
  turnoverMin: 3.5, turnoverMax: 20.0,
  maPeriod: 60,
  ztLookbackDays: 30, ztThresholdPct: 9.8,
  maxPrice: 50.0, maxMarketCap: 120e8,
  mainBoardOnly: true, excludeST: true,
  t2ChgMax: 6.0, minT2OverT1AmountRatio: 1.10,
};

function limitRate(code) { const c = String(code); return (c.startsWith('30') || c.startsWith('68')) ? 0.2 : 0.1; }
function barsOf(code) {
  const b = historyState.bars[code];
  if (!b || b.length < 25) return null;
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' }).replace(/-/g, '');
  let rows = b.map((x) => ({ d: String(x[0]).replace(/-/g, ''), o: +x[1], c: +x[2], h: +x[3], l: +x[4], v: +x[5] }));
  if (rows.length && rows[rows.length - 1].d === today) rows = rows.slice(0, -1);
  return rows.length >= 22 ? rows : null;
}

// ---------- wanglonggg 7因子 + 可解释评分 ----------
// 原版 features.py 归一化口径：limit_memory=clamp(limit_up_10d/3)、drawdown_buffer=clamp(-dd20/0.35)、
// crowding=clamp(max(runup_20d, recent_heat)/0.80)，其中 recent_heat = max(r3,0)*0.45 + max(r10,0)*0.55
// 本项目旧移植漏了 open_to_prev_high（开盘价/昨日最高价），且 crowding 只取 max(g3,g10,g20) 未加权，此处补齐
function whScore(row, bars) {
  const rate = limitRate(row.code), cl = bars.map((b) => b.c), hi = bars.map((b) => b.h), lo = bars.map((b) => b.l), last = cl[cl.length - 1];
  const reasons = []; let s = 40;
  const ot = row.openTurnoverPct; // 竞价强度=竞价额/流通市值
  if (ot != null) { if (ot >= 2) { s += 14; reasons.push(`竞价换手${ot}%极强`); } else if (ot >= 0.8) { s += 9; reasons.push(`竞价换手${ot}%抢筹`); } else if (ot >= 0.2) { s += 3; } else { s -= 4; reasons.push('竞价偏淡'); } }
  const gap = row.gap; // 开盘位置(反包区间)
  // 2026-11-12 调：gap 6~7% 由 +4 改 0、≥7% 由 -6 改 -8 —— 大幅高开是日内大面高发区（11-11 慈文 gap6.1% 日内-9.6%）
  if (gap != null) { if (gap >= 1 && gap <= 5) { s += 10; reasons.push(`高开${gap.toFixed(1)}%承接健康`); } else if (gap > 5 && gap < 7) { s += 0; } else if (gap >= 7) { s -= 8; reasons.push('逼近一字难买'); } else if (gap >= 0) { s += 2; } }
  // 原版因子 open_to_prev_high：开盘价 / 昨日最高价（>1 = 高开已越过昨日高点，真突破；<1 = 仍在昨日实体内承压）
  const yb = bars[bars.length - 1];
  let o2h = null;
  if (yb && yb.h > 0 && Number.isFinite(row.price)) {
    o2h = row.price / yb.h;
    if (o2h >= 1) { s += 8; reasons.push(`高开越过昨日高点${((o2h - 1) * 100).toFixed(1)}%(真突破)`); }
    else if (o2h >= 0.97) { s += 2; reasons.push('贴近昨日高点'); }
    else { s -= 6; reasons.push(`高开仍在昨日实体内${((1 - o2h) * 100).toFixed(1)}%(承压)`); }
  }
  let zt = 0; for (let i = Math.max(1, cl.length - 10); i < cl.length; i++) { if (cl[i - 1] > 0 && cl[i] / cl[i - 1] - 1 >= rate - 0.001) zt++; } // 涨停记忆
  if (zt >= 2) { s += 10; reasons.push(`近10日涨停${zt}次`); } else if (zt === 1) { s += 5; }
  const pq = (yb && yb.h > yb.l) ? (yb.c - yb.l) / (yb.h - yb.l) : null; // 前收质量
  if (pq != null) { if (pq >= 0.7) { s += 7; reasons.push('昨收高位(承接强)'); } else if (pq <= 0.3) { s -= 5; reasons.push('昨收低位(承接弱)'); } }
  const hi20 = Math.max(...hi.slice(-20)); const dd = hi20 > 0 ? (last - hi20) / hi20 * 100 : null; // 回撤缓冲
  if (dd != null && dd <= -15) { s += 4; reasons.push(`距20日高${Math.abs(dd).toFixed(0)}%(反包空间)`); }
  // 拥挤惩罚（原版加权口径）：recent_heat = max(r3,0)*0.45 + max(r10,0)*0.55，再与 runup_20d 取大
  const g3 = cl.length > 3 ? (last / cl[cl.length - 4] - 1) * 100 : 0;
  const g10 = cl.length > 10 ? (last / cl[cl.length - 11] - 1) * 100 : 0;
  const g20 = cl.length > 20 ? (last / cl[cl.length - 21] - 1) * 100 : 0;
  const recentHeat = Math.max(g3, 0) * 0.45 + Math.max(g10, 0) * 0.55;
  const crowd = Math.max(g20, recentHeat);
  // 2026-11-12 调：新增 ≥60% 顶格档 -18（连续化惩罚的高位近似，≥85% 由硬风控直接拒绝）
  if (crowd >= 60) { s -= 18; reasons.push(`加权拥挤${crowd.toFixed(0)}%过热(顶格)`); } else if (crowd >= 40) { s -= 12; reasons.push(`加权拥挤${crowd.toFixed(0)}%过热`); } else if (crowd >= 25) { s -= 6; reasons.push(`加权拥挤${crowd.toFixed(0)}%偏热`); }
  return { score: Math.max(0, Math.min(100, Math.round(s))), reasons, ctx: { g3, g10, g20, o2h, zt, pq, dd, crowd } };
}

// ---------- 防大面硬风控（2026-11-12）----------
// 原版 wanglonggg「风险先于排名」+ BLOCK/SEVERE 硬风控在移植时缺失。11-11 竞价 Top8 实盘：
//   闽发铝业 7板高位×竞价换手2.24%极强 → 开→收 -3%（兑现区）；慈文传媒 gap6.1% 仍在昨日实体内 → 日内 -9.6%（大面）。
// 命中任一条即从 Top8 剔除（进 wanglongggVetoed 供透明展示）。
function hardRiskVeto(row, ctx) {
  const v = [];
  if (ctx.g20 != null && ctx.g20 >= 85) v.push(`20日涨幅${ctx.g20.toFixed(0)}%拥挤硬拒`);                    // 原版 runup_20d_max=0.85
  if ((row.lianban || 0) >= 5 && (row.openTurnoverPct || 0) >= 1.2) v.push(`${row.lianban}板高位×竞价换手${row.openTurnoverPct}%=兑现风险`);
  if ((row.gap || 0) >= 5 && ctx.o2h != null && ctx.o2h < 0.97) v.push(`高开${(row.gap || 0).toFixed(1)}%仍在昨日实体内=承压高开`);
  if ((row.lianban || 0) >= 2 && (row.gap || 0) >= 6.5) v.push(`${row.lianban}板加速高开${(row.gap || 0).toFixed(1)}%=透支区`); // 11-11 泰尔股份 2板 gap7% → -10.7%
  if ((row.amount || 0) < 18e6) v.push('竞价额<1800万');                                                     // 原版 amount_min
  return v;
}

// ---------- navisfint 六条件漏斗（①②③④⑤⑥ 全量） ----------
// ①② 依赖 9:20/9:24/9:25 三点采样（auctionsample.js）；采样缺失时该条件置 null 不参与判定，
// 通过数门槛按「可判定条件」动态折算，避免采样缺失把票全毙掉（navisfint 的 graceful degradation）
function navi(row, bars) {
  const cl = bars.map((b) => b.c), last = cl[cl.length - 1], rate = limitRate(row.code);
  const c = [];
  const push = (k, ok, v) => c.push({ k, ok: ok === null ? null : !!ok, v: v == null ? undefined : v });

  // ① 9:25竞价量 / 9:20竞价量 ≥ 12 倍（量能是最后5分钟真实爆出来的）
  const s1 = auctionSampleCheck(row.code);
  push('①9:25量/9:20量≥12倍', s1.ok, s1.ratio ?? undefined);

  // ② 2026-11-12 修正为原版口径：9:25竞价**价格** ≥ 9:24竞价价格（价格不回落=承接强）；
  //    旧移植用的是量的单调性（撤单检测），两者语义不同，量的单调性降级为参考字段 monotonic
  push('②9:25价≥9:24价', s1.priceMonotonic, s1.priceMonotonic == null ? undefined : (s1.priceMonotonic ? 1 : 0));

  // ③ -1.5% < 竞价涨幅 < 6% 且竞价额 ≥ 门槛
  push('③竞价-1.5~6%&额≥门槛',
    row.gap != null && row.gap > NAVI_GATE.chgMin && row.gap < NAVI_GATE.chgMax && (row.amount || 0) >= NAVI_GATE.minAuctionAmount,
    row.amount ? +(row.amount / 1e8).toFixed(2) : undefined);

  // ④ 2026-11-12 修正为原版口径：「昨日换手率」3.5%~20%（全天），旧移植误用竞价时点换手
  //    （竞价换手 3.5% 几乎不存在 → ④ 基本恒挂）。昨日换手 = 昨日量(股)×昨收 / 流通市值 ×100
  const prevBar = bars[bars.length - 1];
  const prevTurnover = prevBar && row.floatCap > 0 && prevBar.c > 0 ? prevBar.v * prevBar.c / row.floatCap * 100 : null;
  push('④昨换手3.5~20%', prevTurnover != null && prevTurnover >= NAVI_GATE.turnoverMin && prevTurnover <= NAVI_GATE.turnoverMax, prevTurnover != null ? +prevTurnover.toFixed(2) : undefined);
  const maN = cl.length >= NAVI_GATE.maPeriod ? cl.slice(-NAVI_GATE.maPeriod).reduce((a, b) => a + b, 0) / NAVI_GATE.maPeriod : null;
  push('④昨收>MA60', maN != null && last >= maN);
  // 量能持续在均量附近：近5日均量 / 近20日均量 落在 0.6~1.8（不放巨量也不极度缩量）
  const v5 = bars.slice(-5).map((b) => b.v).filter((v) => v > 0);
  const v20 = bars.slice(-20).map((b) => b.v).filter((v) => v > 0);
  const m5 = v5.length ? v5.reduce((a, b) => a + b, 0) / v5.length : null;
  const m20 = v20.length ? v20.reduce((a, b) => a + b, 0) / v20.length : null;
  const volSteady = m5 && m20 ? m5 / m20 : null;
  push('④量能贴均量', volSteady != null && volSteady >= 0.6 && volSteady <= 1.8, volSteady != null ? +volSteady.toFixed(2) : undefined);

  // ⑤ 近30日涨停 + 价<50 + 流通市值<120亿 + 非ST
  let zt30 = 0;
  for (let i = Math.max(1, cl.length - NAVI_GATE.ztLookbackDays); i < cl.length; i++) {
    if (cl[i - 1] > 0 && cl[i] / cl[i - 1] - 1 >= rate - 0.001) zt30++;
  }
  const px = row.price || last;
  push('⑤30日涨停', zt30 >= 1, zt30);
  push('⑤价<50&市值<120亿', px < NAVI_GATE.maxPrice && (row.floatCap == null || row.floatCap < NAVI_GATE.maxMarketCap));

  // ⑥ 2026-11-12 修正为原版口径：上上个交易日(T-2)涨跌幅 < 6%，且 T-2量/T-1量 ≥ 110%
  //    （旧移植把涨幅错算在 T-1 上）
  const t2g = cl.length >= 3 ? (cl[cl.length - 2] / cl[cl.length - 3] - 1) : 0;
  const volT1 = bars[bars.length - 1]?.v || 0;
  const volT2 = bars[bars.length - 2]?.v || 0;
  push('⑥T-2涨幅<6%', t2g < NAVI_GATE.t2ChgMax / 100, +(t2g * 100).toFixed(2));
  push('⑥T-2量/T-1量≥110%', volT1 > 0 && volT2 / volT1 >= NAVI_GATE.minT2OverT1AmountRatio,
    volT1 > 0 ? +(volT2 / volT1).toFixed(2) : undefined);

  // 动态门槛：可判定条件里通过数 ≥ 2/3 即入选（采样缺失不连坐）
  const decidable = c.filter((x) => x.ok !== null);
  const passed = decidable.filter((x) => x.ok).length;
  const need = Math.ceil(decidable.length * 2 / 3);
  return { checks: c, pass: decidable.length > 0 && passed >= need, passed, decidable: decidable.length, need };
}

// ---------- 主入口：对竞价候选跑 GitHub 策略 ----------
export function buildGhAuction(state, auction) {
  // 竞价渐进存档同一代码可能有多条快照 → 按代码去重，留竞价金额最大(最完整)的一条
  const byCode = new Map();
  for (const r of (auction && auction.rows) || []) {
    const c = String(r.code); const prev = byCode.get(c);
    if (!prev || (r.amount || 0) > (prev.amount || 0)) byCode.set(c, r);
  }
  const rows = [...byCode.values()];
  const wl = [], nv = [], wlVeto = [];
  for (const r of rows) {
    const bars = barsOf(r.code); if (!bars) continue;
    if (riskOf(r).pass) continue;   // 统一避雷：命中的票不进 GitHub 策略榜
    const w = whScore(r, bars);
    // 防大面硬风控（2026-11-12）：命中即从 wanglonggg Top8 剔除，进 Vetoed 名单；不影响独立的 navisfint 漏斗
    const vetoes = hardRiskVeto(r, w.ctx);
    if (vetoes.length) {
      wlVeto.push({ code: r.code, name: r.name, gap: r.gap, openTurnoverPct: r.openTurnoverPct, lianban: r.lianban, whScore: w.score, vetoes });
    } else {
      wl.push({ code: r.code, name: r.name, gap: r.gap, openTurnoverPct: r.openTurnoverPct, amount: r.amount, lianban: r.lianban, whScore: w.score, reasons: w.reasons.slice(0, 4) });
    }
    if (!NAVI_GATE.mainBoardOnly || !/^(30|68|4|8|92)/.test(String(r.code))) {
      const n = navi(r, bars);
      if (n.pass) nv.push({ code: r.code, name: r.name, gap: r.gap, openTurnoverPct: r.openTurnoverPct, checks: n.checks });
    }
  }
  wl.sort((a, b) => b.whScore - a.whScore);
  nv.sort((a, b) => (b.openTurnoverPct || 0) - (a.openTurnoverPct || 0));
  return {
    ok: true,
    wanglonggg: wl.slice(0, 8),
    wanglongggVetoed: wlVeto.sort((a, b) => b.whScore - a.whScore).slice(0, 8),
    navisfint: nv.slice(0, 8),
    sample: auctionSampleStatus(),
    note: '开源移植: wanglonggg 7因子(含 open_to_prev_high/加权拥挤) + navisfint 六条件漏斗(①②③④⑤⑥，①②靠三点采样，采样缺失则动态降级)。独立产出，不影响原竞价雷达。2026-11-12:修正②(价格口径)/④(昨日换手)/⑥(T-2涨幅)移植偏差；新增防大面硬风控(拥挤≥85%/高位连板×极强竞价/承压高开/竞价额下限)，命中者进 wanglongggVetoed。',
  };
}
