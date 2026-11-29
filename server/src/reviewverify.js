// 复盘 → 次日竞价验证：复盘选出的标的，次日 9:25 竞价后按 if-then 条件打 OK(可上)/X(不合格，划叉不删)
//
// 两个方向（2026-11-11 用户需求：晚上要看的是「为明天准备」，不只是「今天验证昨天」）：
//   retro  昨日复盘 -> 今日竞价（已发生的记分卡，告诉你昨天的判断对不对）
//   forward 今日复盘 -> 明日竞价（待验证，把 if-then 条件预置好，明天 9:25 自动打勾）
//
// 依据（同明日应对「如果...就...」）：
//   低开(<0%)        -> 放弃
//   高开 0~2%        -> 观察，不急于上手
//   高开 2~5%        -> 需 竞价量强度>=3% 且 竞价额>=2000万 才 OK（弱转强确认）
//   高开 5~7%        -> 强一致 OK
//   高开 >7% / 一字  -> 不追 X
//
// 2026-11-11 修 bug：原写法 `volRatio >= 3` 把 auctionVolRatio（比率，0.138=13.82%）
// 当成倍数比较，永远不成立 -> 量强度 13.82% 的强票也被判「量比不足」，OK 数恒为 0。
// 现改为与 auctionstrategy.js 同口径：auctionVolRatio >= 0.03（3% 抢筹线）。
import { reviewDates, reviewByDate } from './review.js';
import { evalAuctionRule, conditionText, nextTradingDay } from './auctionrule.js';
import { getAuctionByDate } from './auctionstore.js';
import { getQuotes } from './em.js';
import { historyState } from './history.js';
import { marketPhase } from './state.js';

const shDay = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' }).replace(/-/g, '');

export async function buildReviewVerify(date) {
  const calDay = shDay();
  const dates = reviewDates();                       // 日期降序
  const ph = marketPhase();
  // 周末/节假日/盘前未开盘时，若未显式指定 date，且当日既无复盘也无竞价存档（且不在竞价/交易时段），
  // 自动锚定到最近一个已完成复盘日 dates[0]：
  // 这样 forward 展示「最新复盘 -> 下一交易日待验证」，retro 展示「上一轮已完成验证」，不会拿周日去判周五预案 0/3 失败。
  const today = (!date && ph === 'closed' && !reviewByDate(calDay) && !getAuctionByDate(calDay) && dates.length > 0)
    ? dates[0]
    : (date || calDay);
  const isToday = today === calDay;
  // 午夜后至次日开盘前（ph==='closed' 且锚定在最近交易日 dates[0]），东财实时行情仍保存着该最近交易日的开/收盘价
  const canUseQuotes = isToday || (!date && ph === 'closed' && dates.length > 0 && today === dates[0]);
  const prevDate = dates.find((d) => d < today) || null; // 上一个交易日（其标的即今日要验证的）
  const prevReview = prevDate ? reviewByDate(prevDate) : null;
  const todayReview = reviewByDate(today);

  // ---- ① retro：昨日复盘 -> 今日竞价（已发生的记分卡）----
  const retroTargets = (prevReview?.tomorrowPlan?.targets || []).slice(0, 6);
  const auction = getAuctionByDate(today);
  const quoteMap = new Map();
  // 历史存档用日线缺口验证，不拿当前实时行情冒充历史当日竞价；限定 2.5s 超时，绝不因外网抖动拖慢复盘页
  if (canUseQuotes && retroTargets.length) {
    const _qs = await Promise.race([
      getQuotes(retroTargets.map((t) => t.code)).catch(() => []),
      new Promise((r) => setTimeout(() => r([]), 2500)),
    ]);
    for (const _q of _qs || []) quoteMap.set(String(_q.code), _q);
  }
  // 竞价定稿存档行：gap=9:25 真竞价涨幅、auctionVolRatio=量强度比率、amount=竞价额
  const rowMap = new Map(((auction && (auction.rows || [])) || []).map((r) => [String(r.code), r]));
  const dayBar = (code, day) => {
    const bars = historyState.bars[code] || [];
    const i = bars.findIndex((b) => String(b[0]).replace(/-/g, '') === day);
    if (i < 1) return null;
    const prevC = bars[i - 1][2];
    if (!(prevC > 0)) return null;
    return {
      gap: +((bars[i][1] / prevC - 1) * 100).toFixed(2),
      closePct: +((bars[i][2] / prevC - 1) * 100).toFixed(2),
      closePrice: bars[i][2],
    };
  };
  const evalTarget = (t) => {
    // 优先级：① 9:25 定稿存档 ② 日线开盘缺口 ③ 当日行情里的真实开盘价 q.open / q.prevClose（开盘价 = 9:25 集合竞价定价！）
    // 同时附带今日收盘/当前实盘涨跌幅 closePct，让记分卡既看竞价达不达标，也看今天到底赚没赚钱！
    const row = rowMap.get(String(t.code));
    const db = dayBar(t.code, today);
    const q = quoteMap.get(String(t.code));
    const closePct = (canUseQuotes && q && Number.isFinite(q.pct))
      ? +Number(q.pct).toFixed(2)
      : (db?.closePct ?? null);
    const closePrice = (canUseQuotes && q && Number.isFinite(q.price))
      ? +Number(q.price).toFixed(2)
      : (db?.closePrice ?? null);

    let res;
    if (row && Number.isFinite(row.gap)) {
      res = evalAuctionRule({ ...row, dataSrc: 'auction' });
    } else if (db != null) {
      res = evalAuctionRule({ code: t.code, name: t.name, gap: db.gap, dataSrc: 'daily' });
    } else if (canUseQuotes && q && q.open > 0 && q.prevClose > 0) {
      const openGap = +((q.open / q.prevClose - 1) * 100).toFixed(2);
      res = evalAuctionRule({
        code: t.code, name: t.name, gap: openGap,
        auctionVolRatio: Number.isFinite(q.volRatio) ? +(q.volRatio / 100).toFixed(4) : null,
        amount: null, dataSrc: 'daily',
      });
    } else if (isToday && q && Number.isFinite(q.pct) && (ph === 'auction' || ph === 'auction_end')) {
      res = evalAuctionRule({
        code: t.code, name: t.name, gap: +q.pct,
        auctionVolRatio: Number.isFinite(q.volRatio) ? +(q.volRatio / 100).toFixed(4) : null,
        amount: q.amount ?? null, dataSrc: 'realtime',
      });
    } else {
      res = evalAuctionRule(null);
    }
    return { ...res, closePct, closePrice };
  };
  const evaluated = retroTargets.map((t) => {
    const res = evalTarget(t);
    // evalAuctionRule 只回判定字段，name/code 由这里补（前端 ReviewPage 要渲染股票名，
    // 原实现漏了这层合并，复盘 retro 面板的股票名/代码一直是空白）
    return { ...res, code: t.code, name: t.name, role: t.role || '', lianban: t.lianban ?? null, dataSrc: res.dataSrc || 'none' };
  });

  // ---- ② forward：今日复盘 -> 明日竞价（待验证，条件预置）----
  const fwdTargets = (todayReview?.tomorrowPlan?.targets || []).slice(0, 6);
  const fwdDay = nextTradingDay(today);
  const forward = {
    day: fwdDay,
    reviewDay: today,
    verdict: todayReview?.tomorrowPlan?.verdict?.action || null,
    targets: fwdTargets.map((t) => ({
      code: t.code, name: t.name, role: t.role || '', lianban: t.lianban ?? null,
      condition: conditionText(t),
      status: 'pending',
    })),
    note: `今日(${today})复盘选的票 -> 明日(${fwdDay})9:25 竞价定稿后按条件自动验证：低开放弃；高开0-2%观察；高开2-5% 需量强度≥3%且竞价额≥2000万才可上；高开5-7% 强一致可上；>7%/一字不追。`,
  };

  // ---- ③ 剧本命中复核（昨日主推 A/B/C vs 今日实盘实际走出的剧本）----
  let scenarioCheck = null;
  if (todayReview?.emotion && prevReview?.tomorrowPlan) {
    const em = todayReview.emotion;
    const shPct = (todayReview.market?.indices || []).find((x) => /上证/.test(x.name || ''))?.pct ?? 0;
    const zr = em.zhaRate ?? 0;
    const prem = em.premium?.avg ?? 0;
    const dt = em.dtCount ?? 0;
    let actualKey = 'B', actualLabel = '剧本 B · 分化/高低切';
    if (dt >= 25 || (zr >= 0.40 && prem < 0) || shPct <= -1.5) {
      actualKey = 'C';
      actualLabel = '剧本 C · 退潮/核按钮防守';
    } else if (zr < 0.25 && prem >= 2.0 && (em.ztCount || 0) >= 60 && dt <= 10) {
      actualKey = 'A';
      actualLabel = '剧本 A · 强承接/主升延续';
    }
    const prevPrimary = (prevReview.tomorrowPlan.scenarios || []).find((s) => s.primary) || null;
    scenarioCheck = {
      actualKey,
      actualLabel,
      predictedKey: prevPrimary?.key || null,
      predictedLabel: prevPrimary?.tag || null,
      hit: prevPrimary ? prevPrimary.key === actualKey : null,
      evidence: `今日上证 ${shPct > 0 ? '+' : ''}${Number(shPct).toFixed(2)}% · 涨停 ${em.ztCount ?? 0} / 跌停 ${dt} · 炸板率 ${Math.round(zr * 100)}% · 昨板溢价 ${prem > 0 ? '+' : ''}${prem}%`,
    };
  }

  return {
    day: today,
    reviewDay: prevDate,
    auctionReady: !!(auction && (auction.rows || []).length),
    verdict: prevReview?.tomorrowPlan?.verdict?.action || null,
    targets: evaluated,
    okCount: evaluated.filter((e) => e.ok).length,
    scenarioCheck,
    forward,
    note: evaluated.length
      ? `昨日(${prevDate})复盘选的票 -> 今日(${today}) 9:25 竞价定稿验证（存档优先，无档用开盘缺口口径）：可上 / 划叉不删。低开或高开无量->不上；高开2-5%且量强度达标且竞价额≥2000万->弱转强可上。`
      : '昨日复盘无选出标的，或今日行情尚未生成。',
  };
}