// 定稿复盘锚（P0-B）
// ---------------------------------------------------------------------------
// 问题：playbook.js / opportunity.js 过去都调 buildReview(state,'closed') 实时重算，
// T 日早上算出来的其实是「当下这一刻的盘面」，却被当成「昨日复盘结论」用。
// 同一日相隔几分钟结论就能从「空仓观望」翻成「轻仓试错」，Yesterday's plan 根本不可信。
//
// 方案：15:05 落盘的 data/review/YYYYMMDD.json 本来就是「一次写入、不再覆盖」，
// 天然就是定稿。这里把它升格为唯一可信的 T-1 锚点：
//   - prevFinalReview(asOfDay) 严格取 date < asOfDay 的最近一份；
//   - 超过 4 个自然日视为过期，不当昨日定稿用；
//   - 缺失/过期时明确返回 ok:false + reason，不静默冒充昨日；
//   - 为了「功能不删」，另给一份明确标注 liveFallback 的实时重算结果供推演使用。
// ---------------------------------------------------------------------------
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { reviewDates, reviewByDate, buildReview } from './review.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIR = path.join(__dirname, '..', 'data', 'review');
const DAY_RE = /^\d{8}$/;

function daysBetween(a, b) {
  const ms = (s) => Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8));
  return Math.round((ms(b) - ms(a)) / 86400000);
}

/** 读取某日定稿复盘。历史存档（15:05 自动落盘、一次写入）即视为定稿；显式 final 标记优先。 */
export function finalReviewByDate(date) {
  const d = String(date || '');
  if (!DAY_RE.test(d)) return null;
  const r = reviewByDate(d);
  if (!r || !r.tomorrowPlan) return null;
  return {
    date: d,
    review: r,
    plan: r.tomorrowPlan,
    finalizedAt: r.finalizedAt || null,
    source: r.final === true ? 'final' : 'archive-legacy',
    immutable: true,
  };
}

/** 相对 asOfDay 的上一份定稿复盘，严格 date < asOfDay。 */
export function prevFinalReview(asOfDay) {
  const day = String(asOfDay || '');
  if (!DAY_RE.test(day)) return { ok: false, reason: '交易日格式错误（需 yyyyMMdd）' };
  const dates = reviewDates().filter((d) => DAY_RE.test(d) && d < day).sort().reverse();
  if (!dates.length) return { ok: false, reason: `未找到 ${day} 之前的定稿复盘存档` };

  // 老存档可能缺 tomorrowPlan（历史版本写的）。跳过继续往前找，而不是直接失败；
  // 同时把「最近一份相隔几天」算出来，供 stale 判断与前端提示使用。
  const skipped = [];
  for (const date of dates) {
    const gapDays = daysBetween(date, day);
    const f = finalReviewByDate(date);
    if (!f) { skipped.push(`${date}(缺 tomorrowPlan)`); continue; }
    const stale = gapDays > 4; // 跨周末最长 3 天，>4 说明中间缺了交易日
    return {
      ok: true, date, gapDays, stale, skipped, ...f,
      note: stale
        ? `最近定稿是 ${date}，与 ${day} 相隔 ${gapDays} 天（已过期），不能当作昨日定稿`
        : `T-1 定稿复盘 ${date}（相隔 ${gapDays} 天）`,
    };
  }
  const gapDays = daysBetween(dates[0], day);
  return {
    ok: false, date: dates[0], gapDays, stale: gapDays > 4, skipped,
    reason: `${day} 之前无可用定稿复盘（检查 ${dates.length} 份存档：${skipped.join('、') || '均不可解析'}）`,
  };
}

/**
 * 盘前模块用的「昨日预案」解析器。
 * @returns {{ok:boolean, source:string, plan:object|null, anchor:object, liveFallback:boolean, note:string}}
 */
export function resolveYesterdayPlan(state, opts = {}) {
  const asOfDay = String(opts.asOfDay || state?.tradingDay || '');
  const prev = prevFinalReview(asOfDay);

  if (prev.ok && !prev.stale) {
    return {
      ok: true, source: 'final', date: prev.date, gapDays: prev.gapDays,
      finalizedAt: prev.finalizedAt, plan: prev.plan,
      note: prev.note, liveFallback: false,
      anchor: { ok: true, source: 'final', date: prev.date, gapDays: prev.gapDays, stale: false },
    };
  }

  // 不静默冒充昨日：ok=false + 明确 reason；实时重算单独标记为 fallback，保住原有页面不空。
  let live = null;
  try { live = buildReview(state, 'closed')?.tomorrowPlan || null; } catch { live = null; }
  const reason = prev.stale
    ? `最近定稿 ${prev.date} 已过期（相隔 ${prev.gapDays} 天）`
    : (prev.reason || '无 T-1 定稿复盘');
  return {
    ok: false,
    source: live ? 'live-fallback' : 'none',
    date: null, gapDays: null, finalizedAt: null, plan: live,
    reason, liveFallback: !!live,
    note: `${reason}；当前展示为 T 日实时重算，不代表昨日定稿，仅供推演`,
    anchor: {
      ok: false, source: live ? 'live-fallback' : 'none', date: null,
      reason, stale: !!prev.stale, latest: prev.date || null,
    },
  };
}

/**
 * 把某日收盘复盘显式定稿。幂等 + 不可变：已存在且可解析则原样返回，绝不覆盖。
 * 正常情况由 saveReviewIfNeeded() 在 15:05 自动完成；此入口用于补录/演练。
 */
export function finalizeReview(state, opts = {}) {
  const day = String(opts.day || state?.tradingDay || '');
  if (!DAY_RE.test(day)) return { ok: false, reason: 'day 需为 yyyyMMdd' };

  try { fs.mkdirSync(DIR, { recursive: true }); } catch (e) {
    return { ok: false, reason: '复盘目录不可写：' + e.message };
  }
  const file = path.join(DIR, `${day}.json`);
  if (fs.existsSync(file)) {
    const existing = finalReviewByDate(day);
    if (existing) return { ok: true, ...existing, reused: true, note: `${day} 已定稿/已存档，按不可变原则原样返回` };
    return { ok: false, reason: `${day} 存档已存在但无法解析，已拒绝覆盖` };
  }

  const review = buildReview(state, 'closed');
  if (!review.emotion.ztCount && !review.market.indices.length) {
    return { ok: false, reason: '行情数据未就绪，拒绝写入空复盘' };
  }
  const final = { ...review, final: true, finalizedAt: Date.now(), finalSource: opts.source || 'manual' };
  try {
    fs.writeFileSync(file, JSON.stringify(final), { flag: 'wx' });
  } catch (e) {
    if (e.code === 'EEXIST') {
      const existing = finalReviewByDate(day);
      if (existing) return { ok: true, ...existing, reused: true };
    }
    return { ok: false, reason: '写盘失败：' + e.message };
  }
  return {
    ok: true, date: day, review: final, plan: final.tomorrowPlan,
    finalizedAt: final.finalizedAt, source: 'final', immutable: true, reused: false,
    note: `${day} 复盘已定稿（不可变）`,
  };
}
