// 信号闭环：把每天实际给出的信号（竞价候选 / 扫描结果）存档，
// 次日用本地日线库回填「次日开盘买→收盘卖」的收益，统计各类信号的胜率。
// 口径与回测页一致：不含手续费；样本只来自实际产生过信号的交易日。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { historyState } from './history.js';
import { listAuctionDates, getAuctionByDate } from './auctionstore.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIR = path.join(__dirname, '..', 'data', 'signals');

const ymd = (day) => `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6, 8)}`;

function ensureDir() {
  try { fs.mkdirSync(DIR, { recursive: true }); } catch { /* ignore */ }
}

/** /api/scan 成功后调用：存档当日扫描信号（覆盖写，保留最新一轮） */
export function archiveScanSignals(day, scan) {
  if (!day || !scan) return;
  const d = ymd(day);
  try {
    ensureDir();
    const pick = (rows) => (rows || []).slice(0, 10).map((s) => ({ code: s.code, name: s.name, score: s.score }));
    fs.writeFileSync(
      path.join(DIR, `scan-${d}.json`),
      JSON.stringify({
        day: d,
        fangliang: pick(scan.fangliang),
        oversoldVolYang: pick(scan.oversoldVolYang),
        bigYinRev: pick(scan.bigYinRev),
        vcp: pick(scan.vcp),
        huita: pick(scan.huita),
        maClimb: pick(scan.maClimb),
        reflow: pick(scan.reflow),
        duiliang: pick(scan.duiliang),
        duiliangEarly: pick(scan.duiliangEarly),
      })
    );
  } catch { /* ignore */ }
}

/**
 * P1-F：9:25 不可变作战单定稿时，把当天真正选出来的票写入信号档案。
 * 与作战单一致只写一次（不可变），次日由 buildSignalStats() 用本地日线库回填收益，
 * 从而能回答「按 T-1 复盘 + 竞价选出来的情绪票，到底赚没赚」。
 */
export function archiveBattlePicks(day, card) {
  if (!day || !card) return false;
  const d = ymd(day);
  const file = path.join(DIR, `battle-${d}.json`);
  if (fs.existsSync(file)) return false; // 已定稿，不覆盖
  try {
    ensureDir();
    fs.writeFileSync(file, JSON.stringify({
      day: d,
      frozenAt: card.frozenAt || null,
      immutable: true,
      decision: {
        level: card.decision?.level || null,
        action: card.decision?.action || null,
        allowBuy: !!card.decision?.allowBuy,
      },
      picks: (card.picks || []).map((p) => ({
        code: p.code, name: p.name, score: p.score ?? null,
        emotionType: p.emotionType || null, verified: !!p.verified,
        direction: p.direction || null, observeOnly: !!p.observeOnly,
      })),
    }), { flag: 'wx' });
    return true;
  } catch { return false; }
}

/** 下一个交易日的 bar：[date, open, close, high, low, vol] */
function nextDayBar(code, afterDay) {
  const bars = historyState.bars[code];
  if (!bars || !bars.length) return null;
  for (const b of bars) {
    if (String(b[0]) > afterDay) return b;
  }
  return null;
}

/**
 * 早盘信号（9:25 作战单 / 9:25 竞价雷达）的真实 T+1 交割 bar 对：
 *   barT  = 信号当日 T（9:25 竞价/开盘买入，买价 = barT[1]）
 *   barT1 = 信号次日 T+1（T+1 制度下最早可卖出日，开盘价 = barT1[1]，最高价 = barT1[3]，收盘价 = barT1[2]）
 */
function morningTradeBars(code, signalDay) {
  const bars = historyState.bars[code];
  if (!bars || !bars.length) return null;
  let idxT = -1;
  for (let i = 0; i < bars.length; i++) {
    if (String(bars[i][0]) === signalDay) { idxT = i; break; }
  }
  if (idxT >= 0) {
    const barT = bars[idxT];
    const barT1 = idxT + 1 < bars.length ? bars[idxT + 1] : null;
    if (barT[1] > 0) return { barT, barT1 };
  }
  // 兼容：若本地历史库缺失 T 当日 bar，回退到 T+1 bar
  const barT1 = nextDayBar(code, signalDay);
  return barT1 ? { barT: null, barT1 } : null;
}

/**
 * 计算早盘信号（T日 9:25 开盘买 → T日收盘浮盈 + T+1 次日开盘/冲高/收盘兑现）多维收益
 */
function evalMorningReturn(code, signalDay) {
  const pair = morningTradeBars(code, signalDay);
  if (!pair) return null;
  const { barT, barT1 } = pair;
  if (barT && barT[1] > 0) {
    const buy = barT[1]; // T日 9:25 开盘成交价
    const dayRet = +(((barT[2] - buy) / buy) * 100).toFixed(2); // T日收盘日内浮盈
    if (!barT1) return null; // 尚无 T+1 次日K线时等待次日回填，保持样本严谨
    const openRet1 = +(((barT1[1] - buy) / buy) * 100).toFixed(2);  // T+1 次日开盘隔夜收益
    const highRet1 = +(((barT1[3] - buy) / buy) * 100).toFixed(2);  // T+1 次日冲高最高收益
    const closeRet1 = +(((barT1[2] - buy) / buy) * 100).toFixed(2); // T+1 次日收盘收益
    // 超短实战标准兑现口径：次日开盘与冲高均值（开盘兑现一半 + 冲高兑现一半）
    const nextRet = +(((openRet1 + highRet1) / 2)).toFixed(2);
    return {
      nextRet,
      dayRet,
      openRet1,
      highRet1,
      closeRet1,
      nextDate: barT1[0],
    };
  }
  if (barT1 && barT1[1] > 0) {
    const r = +(((barT1[2] - barT1[1]) / barT1[1]) * 100).toFixed(2);
    return { nextRet: r, dayRet: null, openRet1: 0, highRet1: +(((barT1[3] - barT1[1]) / barT1[1]) * 100).toFixed(2), closeRet1: r, nextDate: barT1[0] };
  }
  return null;
}

const nextRet = (bar) => +(((bar[2] - bar[1]) / bar[1]) * 100).toFixed(2);

let statsCache = { at: 0, data: null };

/** 汇总各类信号的次日表现 */
export function buildSignalStats(force = false) {
  if (!force && statsCache.data && Date.now() - statsCache.at < 30_000) return statsCache.data;
  // battle = 9:25 定稿作战单选出的情绪票，是用户「选票赚钱」主线的唯一验证样本
  const types = {
    battle: [], auction: [], fangliang: [], oversoldVolYang: [], bigYinRev: [], vcp: [],
    huita: [], maClimb: [], reflow: [], duiliang: [], duiliangEarly: [],
  };
  const battleFiles = { count: 0, picks: 0, byType: {} };

  for (const day of listAuctionDates()) {
    const a = getAuctionByDate(day);
    if (!a || !a.rows) continue;
    const d = ymd(day);
    for (const r of a.rows.slice(0, 10)) {
      const ev = evalMorningReturn(r.code, d);
      if (!ev) continue;
      types.auction.push({ day: d, code: r.code, name: r.name, score: r.score, ...ev });
    }
  }

  try {
    for (const f of fs.readdirSync(DIR)) {
      if (!f.startsWith('scan-') || !f.endsWith('.json')) continue;
      const j = JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'));
      for (const key of ['fangliang', 'oversoldVolYang', 'bigYinRev', 'vcp', 'huita', 'maClimb', 'reflow', 'duiliang', 'duiliangEarly']) {
        for (const s of j[key] || []) {
          const bar = nextDayBar(s.code, j.day);
          if (!bar) continue;
          types[key].push({ day: j.day, code: s.code, name: s.name, score: s.score, nextRet: nextRet(bar), nextDate: bar[0] });
        }
      }
    }
  } catch { /* 无扫描存档 */ }

  // 作战单定稿票：按 T日 9:25 开盘买入 → T日收盘浮盈 + T+1 次日开盘/冲高兑现真实 T+1 交割口径回填
  try {
    for (const f of fs.readdirSync(DIR)) {
      if (!f.startsWith('battle-') || !f.endsWith('.json')) continue;
      const j = JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'));
      battleFiles.count++;
      for (const p of j.picks || []) {
        battleFiles.picks++;
        const t = p.emotionType || '未分类';
        battleFiles.byType[t] = (battleFiles.byType[t] || 0) + 1;
        const ev = evalMorningReturn(p.code, j.day);
        if (!ev) continue;
        types.battle.push({
          day: j.day, code: p.code, name: p.name, score: p.score,
          emotionType: t, action: j.decision?.action || null,
          ...ev,
        });
      }
    }
  } catch { /* 无作战单存档 */ }

  const agg = (rows) => {
    if (!rows.length) return null;
    const wins = rows.filter((r) => r.nextRet > 0).length;
    const avgOf = (field) => {
      const vals = rows.map((r) => r[field]).filter(Number.isFinite);
      return vals.length ? +(vals.reduce((a, v) => a + v, 0) / vals.length).toFixed(2) : null;
    };
    const recent5 = rows.slice(-5);
    const recentAvg = recent5.length ? +(recent5.reduce((a, r) => a + r.nextRet, 0) / recent5.length).toFixed(2) : null;
    return {
      count: rows.length,
      avg: +(rows.reduce((a, r) => a + r.nextRet, 0) / rows.length).toFixed(2),
      recentAvg,
      avgDayRet: avgOf('dayRet'),
      avgOpenRet1: avgOf('openRet1'),
      avgHighRet1: avgOf('highRet1'),
      avgCloseRet1: avgOf('closeRet1'),
      winRate: +((wins / rows.length) * 100).toFixed(1),
      best: Math.max(...rows.map((r) => r.nextRet)),
      worst: Math.min(...rows.map((r) => r.nextRet)),
      days: [...new Set(rows.map((r) => r.day))].length,
    };
  };

  const out = {};
  for (const k of Object.keys(types)) {
    out[k] = { stat: agg(types[k]), rows: types[k].slice(-30).reverse() };
  }
  // 作战单额外给「已存档但未回填」的进度，避免盘后看起来像功能没生效
  out.battle.archived = battleFiles;
  out.battle.byType = Object.fromEntries(
    EMOTION_LABELS.map((label) => {
      const rows = types.battle.filter((r) => r.emotionType === label);
      return [label, { stat: agg(rows), archived: battleFiles.byType[label] || 0 }];
    }).filter(([, v]) => v.stat || v.archived),
  );
  out.note = '早盘信号（9:25作战单/竞价强票）采用真实 A 股 T+1 交割口径：T日9:25开盘价买入 → T+1次日开盘与冲高分批兑现（同时展示 T日日内浮盈 / T+1开盘隔夜 / T+1最高冲高 / T+1收盘）；盘后形态扫描采用 T+1开盘买→收盘卖口径。';
  statsCache = { at: Date.now(), data: out };
  return out;
}

/**
 * 动态 ROI 反馈调权（供 opportunity.js 选股自动优胜劣汰）：
 * 根据各信号源 & 情绪票类型近期真实表现，返回加减分（[-6, +8]），近期赚钱的策略自动升权、连亏策略自动降权。
 */
export function getSignalFeedbackBonus() {
  try {
    const st = buildSignalStats();
    const bonusOf = (statObj) => {
      if (!statObj || (statObj.count || 0) < 3) return 0;
      const metric = statObj.recentAvg ?? statObj.avg ?? 0;
      if (metric >= 2.5 && statObj.winRate >= 55) return 8;
      if (metric >= 1.0 && statObj.winRate >= 50) return 5;
      if (metric > 0) return 2;
      if (metric <= -2.0) return -6;
      if (metric < 0) return -3;
      return 0;
    };
    const sourceBonus = {
      '竞价强票': bonusOf(st.auction?.stat),
      '形态·放量突破': bonusOf(st.fangliang?.stat),
      '形态·缩量回踩': bonusOf(st.huita?.stat),
      '形态·沿着均线小阳': bonusOf(st.maClimb?.stat),
      '形态·堆量·持续放量平台': bonusOf(st.duiliang?.stat),
      '形态·刚开始堆量·起爆点': bonusOf(st.duiliangEarly?.stat),
    };
    const typeBonus = {};
    for (const [k, v] of Object.entries(st.battle?.byType || {})) {
      typeBonus[k] = bonusOf(v?.stat);
    }
    return { sourceBonus, typeBonus };
  } catch {
    return { sourceBonus: {}, typeBonus: {} };
  }
}

const EMOTION_LABELS = ['空间板', '一进二', '连板晋级', '弱转强', '断板回流', '主线跟风', '新方向首板', '未分类'];
