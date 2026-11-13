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
      JSON.stringify({ day: d, fangliang: pick(scan.fangliang), huita: pick(scan.huita), maClimb: pick(scan.maClimb), reflow: pick(scan.reflow), duiliang: pick(scan.duiliang), duiliangEarly: pick(scan.duiliangEarly) })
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

const nextRet = (bar) => +(((bar[2] - bar[1]) / bar[1]) * 100).toFixed(2);

/** 汇总各类信号的次日表现 */
export function buildSignalStats() {
  // battle = 9:25 定稿作战单选出的情绪票，是用户「选票赚钱」主线的唯一验证样本
  const types = { battle: [], auction: [], fangliang: [], huita: [], maClimb: [], reflow: [], duiliang: [], duiliangEarly: [] };
  const battleFiles = { count: 0, picks: 0, byType: {} };

  for (const day of listAuctionDates()) {
    const a = getAuctionByDate(day);
    if (!a || !a.rows) continue;
    const d = ymd(day);
    for (const r of a.rows.slice(0, 10)) {
      const bar = nextDayBar(r.code, d);
      if (!bar) continue;
      types.auction.push({ day: d, code: r.code, name: r.name, score: r.score, nextRet: nextRet(bar), nextDate: bar[0] });
    }
  }

  try {
    for (const f of fs.readdirSync(DIR)) {
      if (!f.startsWith('scan-') || !f.endsWith('.json')) continue;
      const j = JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'));
      for (const key of ['fangliang', 'huita', 'maClimb', 'reflow', 'duiliang', 'duiliangEarly']) {
        for (const s of j[key] || []) {
          const bar = nextDayBar(s.code, j.day);
          if (!bar) continue;
          types[key].push({ day: j.day, code: s.code, name: s.name, score: s.score, nextRet: nextRet(bar), nextDate: bar[0] });
        }
      }
    }
  } catch { /* 无扫描存档 */ }

  // 作战单定稿票：只有本地日线库出现「信号日之后」的 bar 才能算出次日收益
  try {
    for (const f of fs.readdirSync(DIR)) {
      if (!f.startsWith('battle-') || !f.endsWith('.json')) continue;
      const j = JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'));
      battleFiles.count++;
      for (const p of j.picks || []) {
        battleFiles.picks++;
        const t = p.emotionType || '未分类';
        battleFiles.byType[t] = (battleFiles.byType[t] || 0) + 1;
        const bar = nextDayBar(p.code, j.day);
        if (!bar) continue;
        types.battle.push({
          day: j.day, code: p.code, name: p.name, score: p.score,
          emotionType: t, action: j.decision?.action || null,
          nextRet: nextRet(bar), nextDate: bar[0],
        });
      }
    }
  } catch { /* 无作战单存档 */ }

  const agg = (rows) => {
    if (!rows.length) return null;
    const wins = rows.filter((r) => r.nextRet > 0).length;
    return {
      count: rows.length,
      avg: +(rows.reduce((a, r) => a + r.nextRet, 0) / rows.length).toFixed(2),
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
  out.note = '次日收益 = 信号日次日开盘买入→收盘卖出的涨跌幅（本地日线库回填，不含手续费）。样本仅来自实际产生过信号的交易日；「作战单定稿票」来自 9:25 不可变 BattleCard.picks，历史不代表未来。';
  return out;
}

const EMOTION_LABELS = ['空间板', '一进二', '连板晋级', '弱转强', '断板回流', '主线跟风', '新方向首板', '未分类'];
