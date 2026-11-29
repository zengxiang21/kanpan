// 策略回测：在本地日线历史库上重放形态条件，统计信号后的收益分布
// 买入 = 信号次日开盘价；统计 买入当日收盘 / 第3日收盘 / 第5日收盘 / 3日内最大冲高
// 2026-11-12：堆量两分支的判定门与扫描器共用（duiliangGate/duiliangEarlyGate，来自 scan.js PARAMS），
// 指标函数返回裸指标供分桶回测（验证评分方向 / 定位毒性尾部），聚合统计只计过门信号。
import { historyState } from './history.js';
import { duiliangGate, duiliangEarlyGate } from './scan.js';

const avg = (arr) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0);
const limitRateOf = (code) => (/^(30|68)/.test(String(code)) ? 0.2 : /^(4|8|92)/.test(String(code)) ? 0.3 : 0.1);

// ---- 顺势光头底部放量（信号bar = i，5年回测升级：放量≥2.2× + 光头强收≥75%） ----
function checkDifang(h, i, code) {
  if (i < 45) return false;
  const bar = h[i], prev = h[i - 1];
  const vol5 = avg(h.slice(i - 5, i).map((b) => b[5]));
  if (!vol5 || bar[5] < vol5 * 2.2) return false;
  const pct = (bar[2] / prev[2] - 1) * 100;
  if (pct < 3 || pct > 9.5) return false;
  if (bar[2] >= prev[2] * (1 + limitRateOf(code) - 0.003)) return false;
  const cp = bar[3] > bar[4] ? (bar[2] - bar[4]) / (bar[3] - bar[4]) : 0;
  if (cp < 0.75) return false;
  const seg = h.slice(Math.max(0, i - 59), i + 1);
  const l60 = Math.min(...seg.map((b) => b[4]));
  const h60 = Math.max(...seg.map((b) => b[3]));
  if (h60 <= l60) return false;
  if ((bar[2] - l60) / (h60 - l60) > 0.4) return false;
  const ma5 = avg(h.slice(i - 4, i + 1).map((b) => b[2]));
  if (bar[2] < ma5 * 0.995) return false;
  return true;
}

// ---- 超跌放量首阳（5年回测 5日胜率64% / 5日均+4.32% / 牛熊双正） ----
function checkOversoldVolYang(h, i, code) {
  if (i < 60) return false;
  const bar = h[i], prev = h[i - 1];
  const prevRet5 = h[i - 6][2] > 0 ? (prev[2] / h[i - 6][2] - 1) * 100 : 0;
  if (prevRet5 > -10) return false;
  const pct = (bar[2] / prev[2] - 1) * 100;
  if (pct < 3.5 || bar[2] <= bar[1]) return false;
  if (bar[2] >= prev[2] * (1 + limitRateOf(code) - 0.003)) return false;
  const cp = bar[3] > bar[4] ? (bar[2] - bar[4]) / (bar[3] - bar[4]) : 0;
  if (cp < 0.7) return false;
  const vol5 = avg(h.slice(i - 5, i).map((b) => b[5]));
  if (!vol5 || bar[5] < vol5 * 1.5) return false;
  const seg = h.slice(i - 59, i + 1);
  const l60 = Math.min(...seg.map((b) => b[4]));
  const h60 = Math.max(...seg.map((b) => b[3]));
  if (h60 <= l60 || (bar[2] - l60) / (h60 - l60) > 0.4) return false;
  return true;
}

// ---- 低位大阴反包（5年回测 5日胜率64% / 10日等权第1） ----
function checkBigYinRev(h, i, code) {
  if (i < 60) return false;
  const bar = h[i], prev = h[i - 1], prev2 = h[i - 2];
  if (!prev2[2] || !prev[2]) return false;
  const prevPct = (prev[2] / prev2[2] - 1) * 100;
  if (prevPct > -7) return false;
  const pct = (bar[2] / prev[2] - 1) * 100;
  if (pct < 4 || bar[2] >= prev[2] * (1 + limitRateOf(code) - 0.003)) return false;
  if (bar[2] <= prev[1] || bar[5] < prev[5] * 1.1) return false;
  const closes = h.slice(i - 59, i + 1).map((b) => b[2]);
  const ma20 = avg(closes.slice(-20));
  const ma60 = avg(closes);
  return ma20 < ma60;
}

// ---- VCP 波动收缩突破（5年 5/5 年年正收益，牛熊通吃） ----
function checkVcp(h, i, code) {
  if (i < 60) return false;
  const bar = h[i], prev = h[i - 1];
  const closes = h.slice(i - 59, i + 1).map((b) => b[2]);
  const ma10 = avg(closes.slice(-10)), ma20 = avg(closes.slice(-20)), ma60 = avg(closes);
  if (!(bar[2] > ma20 && ma20 > ma60)) return false;
  const seg10 = h.slice(i - 10, i), seg20 = h.slice(i - 30, i - 10);
  const h10 = Math.max(...seg10.map((b) => b[3])), l10 = Math.min(...seg10.map((b) => b[4]));
  const h20 = Math.max(...seg20.map((b) => b[3])), l20 = Math.min(...seg20.map((b) => b[4]));
  const rng10 = (h10 - l10) / ma10, rng20 = (h20 - l20) / ma20;
  if (!(rng20 > 0.12 && rng10 < 0.09 && rng10 < rng20 * 0.55)) return false;
  const pct = (bar[2] / prev[2] - 1) * 100;
  const vol5 = avg(h.slice(i - 5, i).map((b) => b[5]));
  return bar[2] > h10 && vol5 > 0 && bar[5] >= vol5 * 1.8 && pct >= 3 && bar[2] < prev[2] * (1 + limitRateOf(code) - 0.003);
}

// ---- 缩量回踩 ----
function checkHuita(h, i, code) {
  if (i < 25) return false;
  const bar = h[i], prev = h[i - 1];
  // 近10日（不含信号日）强势基因
  let strong = 0;
  for (let k = i - 10; k < i; k++) {
    if (k >= 1 && h[k - 1][2] > 0) {
      const chg = h[k][2] / h[k - 1][2] - 1;
      if (chg >= 0.05 || chg >= 0.093) strong++;
    }
  }
  if (!strong) return false;
  const pct = (bar[2] / prev[2] - 1) * 100;
  if (pct < -2.5 || pct > 3) return false;
  const closes = h.slice(0, i + 1).map((b) => b[2]);
  const ma5 = avg(closes.slice(-5)), ma10 = avg(closes.slice(-10)), ma20 = avg(closes.slice(-20));
  if (!(ma5 >= ma10 && ma10 >= ma20 * 0.99)) return false;
  if (bar[2] < ma20) return false;
  if (Math.abs(bar[2] / ma5 - 1) > 0.025 && Math.abs(bar[2] / ma10 - 1) > 0.025) return false;
  const vol5 = avg(h.slice(i - 5, i).map((b) => b[5]));
  if (!vol5 || bar[5] > vol5 * 0.85) return false;
  if (bar[2] >= prev[2] * (1 + limitRateOf(code) - 0.003)) return false;
  return true;
}

// ---- 沿着均线小阳（连续小阳沿 MA 温和爬升，典型吸筹形态） ----
function checkMaClimb(h, i) {
  if (i < 25) return false;
  const bar = h[i];
  // 阈值与扫描器 PARAMS.maClimb 保持一致
  const lookback = 5, minStreak = 3, chgMin = 0.003, chgMax = 0.035, bodyMax = 0.03, maBand = 0.06, volMax = 2.0;
  // 连续小阳：从信号日 i 向前数，单日小涨 + 阳线 + 实体小
  let tail = 0;
  for (let j = i; j >= i - lookback + 1 && j >= 1; j--) {
    const pc = h[j - 1][2];
    const chg = pc > 0 ? h[j][2] / pc - 1 : 0;
    const open = h[j][1];
    const body = open > 0 ? (h[j][2] - open) / open : 0;
    const isSmallYang = chg > chgMin && chg <= chgMax && body >= 0 && body <= bodyMax;
    if (isSmallYang) tail++; else break;
  }
  if (tail < minStreak) return false;
  const closes = h.slice(0, i + 1).map((b) => b[2]);
  const ma5 = avg(closes.slice(-5)), ma10 = avg(closes.slice(-10)), ma20 = avg(closes.slice(-20));
  if (!(ma5 > ma10 && ma10 > ma20)) return false;
  if (bar[2] < ma20) return false;
  if (!(bar[2] >= ma5 * 0.99 && bar[2] <= ma5 * (1 + maBand))) return false;
  const vol5 = avg(h.slice(i - 5, i).map((b) => b[5]));
  if (!vol5 || bar[5] > vol5 * volMax) return false;
  return true;
}

// ---- 堆量（持续放量平台）· 裸指标（无阈值，供分桶 + 共享判定门） ----
function duiliangMetrics(h, i) {
  if (i < 59) return null; // 需要 n=i+1 ≥ lookback(60) 才能定位爆量前基线
  const bar = h[i];
  const lookback = 60, earlyLen = 20, recent = 10;
  const vols = h.slice(0, i + 1).map((b) => b[5]);
  const n = vols.length;
  const med = (arr) => { const s = [...arr].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const early = med(vols.slice(n - lookback, n - lookback + earlyLen));
  const recentSeg = vols.slice(n - recent);
  const recentMed = med(recentSeg);
  if (!(early > 0) || !(recentMed > 0)) return null;
  const peak = Math.max(...vols.slice(n - lookback));
  const seg = h.slice(Math.max(0, i - 59), i + 1);
  const l60 = Math.min(...seg.map((b) => b[4]));
  const h60 = Math.max(...seg.map((b) => b[3]));
  const pos = h60 > l60 ? (bar[2] - l60) / (h60 - l60) : null;
  // 锚定日（窗口内量最大日）涨幅：验证"爆量须有方向"
  let av = -1, ai = -1;
  for (let k = n - lookback; k < n; k++) if (vols[k] > av) { av = vols[k]; ai = k; }
  const anchorGain = ai > 0 && h[ai - 1][2] > 0 ? h[ai][2] / h[ai - 1][2] - 1 : null;
  // Wyckoff Phase B：近10日 上涨日总量 / 下跌日总量（>1 偏吸筹，<1 偏派发）
  let up = 0, dn = 0;
  for (let k = n - recent; k < n; k++) {
    if (k >= 1 && h[k - 1][2] > 0) {
      if (h[k][2] > h[k - 1][2]) up += h[k][5];
      else if (h[k][2] < h[k - 1][2]) dn += h[k][5];
    }
  }
  const upDownVol = dn > 0 ? up / dn : (up > 0 ? 9.99 : null);
  return { ratio: recentMed / early, floorRatio: Math.min(...recentSeg) / early, stillRatio: recentMed / peak, pos, anchorGain, upDownVol };
}

// ---- 刚开始堆量（起爆点）· 裸指标（无阈值，供分桶 + 共享判定门） ----
function earlyMetrics(h, i) {
  if (i < 30) return null;
  const bar = h[i];
  const baseWindow = 20, recent = 6, lowFrac = 0.4;
  const vols = h.slice(0, i + 1).map((b) => b[5]);
  const n = vols.length;
  if (n < baseWindow + recent + 5) return null;
  const med = (arr) => { const s = [...arr].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const recentLevel = med(vols.slice(n - recent));
  if (!(recentLevel > 0)) return null;
  let lastLow = -1;
  for (let k = n - 1; k >= baseWindow; k--) { if (vols[k] < recentLevel * lowFrac) { lastLow = k; break; } }
  if (lastLow < 0) return null;
  const spikeIdx = lastLow + 1;
  const age = n - 1 - spikeIdx; // vols[n-1]=信号日本身，故 age = 爆量日距信号日几天
  const baseline = med(vols.slice(Math.max(0, spikeIdx - baseWindow), spikeIdx));
  if (!(baseline > 0)) return null;
  const plateauSeg = vols.slice(spikeIdx);
  const seg = h.slice(Math.max(0, i - 59), i + 1);
  const l60 = Math.min(...seg.map((b) => b[4]));
  const h60 = Math.max(...seg.map((b) => b[3]));
  const pos = h60 > l60 ? (bar[2] - l60) / (h60 - l60) : null;
  const spikeGain = spikeIdx > 0 && h[spikeIdx - 1][2] > 0 ? h[spikeIdx][2] / h[spikeIdx - 1][2] - 1 : null;
  let up = 0, dn = 0;
  for (let k = spikeIdx; k < n; k++) {
    if (k >= 1 && h[k - 1][2] > 0) {
      if (h[k][2] > h[k - 1][2]) up += h[k][5];
      else if (h[k][2] < h[k - 1][2]) dn += h[k][5];
    }
  }
  const upDownVol = dn > 0 ? up / dn : (up > 0 ? 9.99 : null);
  return { ratio: med(plateauSeg) / baseline, spikeRatio: vols[spikeIdx] / baseline, age, floorRatio: Math.min(...plateauSeg) / baseline, pos, spikeGain, upDownVol };
}

let cache = { key: null, data: null };

export function runBacktest() {
  const key = `${historyState.meta.count}-${historyState.meta.lastBarDate}-${historyState.meta.updatedAt}`;
  if (cache.key === key) return cache.data;

  const mk = (name, extra = {}) => ({ name, count: 0, t1: [], t3: [], t5: [], t10: [], hi: [], wins: [], wins5: [], ...extra });
  const stats = {
    market: mk('全市场基线'),
    difang: mk('顺势光头底放量'),
    oversoldVolYang: mk('超跌放量首阳'),
    bigYinRev: mk('低位大阴反包'),
    vcp: mk('VCP波动收缩'),
    maClimb: mk('沿着均线小阳'),
    duiliang: mk('堆量·持续放量平台', { m: [] }),
    duiliangEarly: mk('刚开始堆量·起爆点(旧)', { m: [] }),
    huita: mk('缩量回踩(旧)'),
  };
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });

  // 堆量两分支：先算裸指标（进分桶），再过共享判定门（进聚合统计）；其余策略 check 直接返回布尔
  const fns = {
    difang: checkDifang,
    oversoldVolYang: checkOversoldVolYang,
    bigYinRev: checkBigYinRev,
    vcp: checkVcp,
    huita: checkHuita,
    maClimb: checkMaClimb,
    duiliang: duiliangMetrics,
    duiliangEarly: earlyMetrics,
  };
  for (const [code, bars] of Object.entries(historyState.bars)) {
    if (!/^(00|30|60|68)/.test(String(code))) continue; // 仅回测沪深 A 股（排除 ETF/可转债）
    if (bars.length < 50) continue;
    const limRate = limitRateOf(code);
    for (let i = 45; i < bars.length - 6; i++) {
      // 信号日若是"今天"，次日尚未存在，天然跳过（循环上界已保证 i+6 有效）
      const barDate = bars[i][0];
      if (barDate >= today) continue;
      const nextBar = bars[i + 1];
      // 排除停牌断档(>12天) 与 次日开盘一字涨停买不进
      const gapDays = Math.abs((Date.parse(nextBar[0]) - Date.parse(barDate)) / 86400_000);
      if (gapDays > 12) continue;
      const entry = nextBar[1]; // 次日开盘买入
      if (!entry || entry <= 0) continue;
      if (nextBar[1] === nextBar[4] && entry >= bars[i][2] * (1 + limRate - 0.003)) continue;
      const r1 = bars[i + 1][2] / entry - 1;
      const r3 = bars[i + 3][2] / entry - 1;
      const r5 = bars[i + 5][2] / entry - 1;
      const r10 = i + 10 < bars.length ? bars[i + 10][2] / entry - 1 : null;
      const mx3 = Math.max(...bars.slice(i + 1, i + 4).map((b) => b[3])) / entry - 1;
      // 抽样计入全市场基线（每5日取1根，兼顾速度与精度）
      if (i % 5 === 0) {
        const m = stats.market;
        m.count++; m.t1.push(r1); m.t3.push(r3); m.t5.push(r5);
        if (r10 != null) m.t10.push(r10);
        m.hi.push(mx3); m.wins.push(r3 > 0 ? 1 : 0); m.wins5.push(r5 > 0 ? 1 : 0);
      }
      for (const [key2, fn] of Object.entries(fns)) {
        const res = fn(bars, i, code);
        if (!res) continue;
        const s = stats[key2];
        // 裸指标全量进分桶（不论是否过门，用于持续验证阈值方向）
        if (res !== true) s.m.push({ ...res, t3: r3 });
        // 共享判定门：堆量两分支与扫描器同口径；其余策略 check 已通过
        if (key2 === 'duiliang' && !duiliangGate(res)) continue;
        if (key2 === 'duiliangEarly' && !duiliangEarlyGate(res)) continue;
        s.count++;
        s.t1.push(r1);
        s.t3.push(r3);
        s.t5.push(r5);
        if (r10 != null) s.t10.push(r10);
        s.hi.push(mx3);
        s.wins.push(r3 > 0 ? 1 : 0);
        s.wins5.push(r5 > 0 ? 1 : 0);
      }
    }
  }

  const pack = (s) => {
    const w = s.wins.filter(Boolean).length;
    const w5 = s.wins5.filter(Boolean).length;
    const aw = avg(s.t3.filter((r) => r > 0));
    const al = Math.abs(avg(s.t3.filter((r) => r <= 0)));
    return {
      name: s.name,
      count: s.count,
      r1: +(avg(s.t1) * 100).toFixed(2),
      r3: +(avg(s.t3) * 100).toFixed(2),
      r5: +(avg(s.t5) * 100).toFixed(2),
      r10: s.t10.length ? +(avg(s.t10) * 100).toFixed(2) : null,
      max3: +(avg(s.hi) * 100).toFixed(2),
      win3: s.t3.length ? Math.round((w / s.t3.length) * 100) : null,
      win5: s.t5.length ? Math.round((w5 / s.t5.length) * 100) : null,
      pl: al > 0 ? +(aw / al).toFixed(2) : null,
    };
  };

  // 分桶回测（2026-11-12）：按命中指标分档统计 3 日表现，验证"高分=高期望"、定位毒性尾部
  const bucket = (rows, key, edges, lo) => {
    const bounds = [[lo, edges[0]], ...edges.slice(0, -1).map((e, idx) => [e, edges[idx + 1]]), [edges[edges.length - 1], null]];
    return bounds.map(([a, b]) => {
      const sel = rows.filter((r) => r[key] != null && r[key] >= a && (b == null || r[key] < b));
      const t3 = sel.map((r) => r.t3);
      const w = t3.filter((x) => x > 0).length;
      return {
        range: b == null ? `≥${a}` : `${a}~${b}`,
        n: sel.length,
        win3: t3.length ? Math.round((w / t3.length) * 100) : null,
        r3: t3.length ? +(avg(t3) * 100).toFixed(2) : null,
        r5: null,
      };
    });
  };

  const out = {
    market: pack(stats.market),
    difang: pack(stats.difang),
    oversoldVolYang: pack(stats.oversoldVolYang),
    bigYinRev: pack(stats.bigYinRev),
    vcp: pack(stats.vcp),
    huita: pack(stats.huita),
    maClimb: pack(stats.maClimb),
    duiliang: pack(stats.duiliang),
    duiliangEarly: pack(stats.duiliangEarly),
    buckets: {
      // 分桶基于"裸指标全宇宙"（未过门），用于持续验证阈值方向；聚合统计只含过门信号
      duiliang: {
        ratio: bucket(stats.duiliang.m, 'ratio', [2.5, 5, 10, 20], 0),
        pos: bucket(stats.duiliang.m, 'pos', [0.5, 0.8, 1], 0),
        stillRatio: bucket(stats.duiliang.m, 'stillRatio', [0.4, 0.55, 0.7], 0),
        upDownVol: bucket(stats.duiliang.m, 'upDownVol', [1], 0),
        anchorGain: bucket(stats.duiliang.m, 'anchorGain', [0.05, 0.095], -1),
      },
      duiliangEarly: {
        spikeRatio: bucket(stats.duiliangEarly.m, 'spikeRatio', [3, 5, 6, 8], 0),
        age: bucket(stats.duiliangEarly.m, 'age', [2, 3], 1),
        pos: bucket(stats.duiliangEarly.m, 'pos', [0.4, 0.6, 0.8, 1], 0),
        spikeGain: bucket(stats.duiliangEarly.m, 'spikeGain', [0, 0.05, 0.095], -1),
      },
    },
    stockCount: Object.keys(historyState.bars).length,
    lastDate: historyState.meta.lastBarDate,
  };
  cache = { key, data: out };
  return out;
}
