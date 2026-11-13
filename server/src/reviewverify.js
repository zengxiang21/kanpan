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

export async function buildReviewVerify() {
  const today = shDay();
  const dates = reviewDates();                       // 日期降序
  const prevDate = dates.find((d) => d < today) || null; // 上一个交易日（其标的即今日要验证的）
  const prevReview = prevDate ? reviewByDate(prevDate) : null;
  const todayReview = reviewByDate(today);

  // ---- ① retro：昨日复盘 -> 今日竞价（已发生的记分卡）----
  const retroTargets = (prevReview?.tomorrowPlan?.targets || []).slice(0, 6);
  const auction = getAuctionByDate(today);
  // 2026-11-12 修「昨日验证数据不对」：竞价渐进存档可能停在 9:15:24（竞价刚开始 24 秒，
  // 东财还在返回昨日收盘价）-> 把「昨日涨幅」当成「今日高开」；且存档只在 /api/auction
  // 被请求时才刷新/定稿，没人开页面就一直停在陈旧值。
  // 现用实时行情合成竞价行喂给 evalAuctionRule（规则仍是单一真源，只换数据源）：
  // 东财量比 q.volRatio（倍）换算到 auctionVolRatio 比例口径（3% 折算线 -> 量比3倍）。
  const quoteMap = new Map();
  if (retroTargets.length) {
    const _qs = await getQuotes(retroTargets.map((t) => t.code)).catch(() => []);
    for (const _q of _qs || []) quoteMap.set(String(_q.code), _q);
  }
  // 竞价定稿存档行：gap=9:25 真竞价涨幅、auctionVolRatio=量强度比率、amount=竞价额
  const rowMap = new Map(((auction && (auction.rows || [])) || []).map((r) => [String(r.code), r]));
  const dayGap = (code, day) => {
    const bars = historyState.bars[code] || [];
    const i = bars.findIndex((b) => String(b[0]).replace(/-/g, '') === day);
    if (i < 1) return null;
    return +((bars[i][1] / bars[i - 1][2] - 1) * 100).toFixed(2);
  };
  const evalTarget = (t) => {
    // 竞价验证的 gap 必须是 9:25 竞价口径（2026-11-12 用户：新坐标/日发精机实际高开，
    // 上一版用盘中实时涨幅合成竞价行 → 高开票盘中回落被写成「低开 -4.5% 强转弱」结论全错）。
    // 优先级：① 9:25 定稿存档 ② 日线开盘缺口（开盘价=集合竞价定价，等于真实竞价涨幅）
    // ③ 实时行情仅在竞价时段兜底（auction/auction_end 内 q.pct 就是竞价价）；盘中不拿实时涨幅冒充竞价。
    const row = rowMap.get(String(t.code));
    if (row && Number.isFinite(row.gap)) return evalAuctionRule({ ...row, dataSrc: 'auction' });
    const dg = dayGap(t.code, today);
    if (dg != null) return evalAuctionRule({ code: t.code, name: t.name, gap: dg, dataSrc: 'daily' });
    const _ph = marketPhase();
    const q = quoteMap.get(String(t.code));
    if (q && Number.isFinite(q.pct) && (_ph === 'auction' || _ph === 'auction_end')) {
      return evalAuctionRule({
        code: t.code, name: t.name, gap: +q.pct,
        auctionVolRatio: Number.isFinite(q.volRatio) ? +(q.volRatio / 100).toFixed(4) : null,
        amount: q.amount ?? null, dataSrc: 'realtime',
      });
    }
    return evalAuctionRule(null);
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

  return {
    day: today,
    reviewDay: prevDate,
    auctionReady: !!(auction && (auction.rows || []).length),
    verdict: prevReview?.tomorrowPlan?.verdict?.action || null,
    targets: evaluated,
    okCount: evaluated.filter((e) => e.ok).length,
    forward,
    note: evaluated.length
      ? `昨日(${prevDate})复盘选的票 -> 今日(${today}) 9:25 竞价定稿验证（存档优先，无档用开盘缺口口径）：可上 / 划叉不删。低开或高开无量->不上；高开2-5%且量强度达标且竞价额≥2000万->弱转强可上。`
      : '昨日复盘无选出标的，或今日行情尚未生成。',
  };
}