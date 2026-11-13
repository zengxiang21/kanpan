// 竞价 if-then 规则共享模块（2026-11-11 抽取）
//
// 背景：复盘验证（reviewverify）与尾盘验证（tailpick）都要「次日竞价后按条件打勾」。
// 之前规则散在各文件里，导致 reviewverify 的 `volRatio >= 3` 把比率当倍数比较、
// 量强度 13.82% 的强票也被判「量比不足」，✓可上恒为 0。现抽成单一真源，避免再漂移。

export const VOL_STRONG = 0.03;   // 竞价量强度抢筹线（竞价量/5日全天均量 = 3%）
export const AMT_MIN_YI = 0.2;    // 竞价额门槛 2000 万
export const VOL_FANBAO = 0.01;   // 反包/弱转强战法的带量线（=1%，比抢筹线松）

/** 下一交易日（仅跳过周末；全项目统一口径，未含节假日） */
export function nextTradingDay(ymd) {
  const d = new Date(`${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}T00:00:00+08:00`);
  do { d.setDate(d.getDate() + 1); } while (d.getDay() === 0 || d.getDay() === 6);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`;
}

/**
 * 复盘/预案口径的 if-then 判定（同明日应对「如果…就…」）
 *   低开(<0%)        -> false 放弃
 *   高开 0~2%        -> false 观察
 *   高开 2~5%        -> 量强度≥3% 且 竞价额≥2000万 才 true（弱转强确认）
 *   高开 5~7%        -> true 强一致
 *   高开 >7% / 一字  -> false 不追
 * @param {object} row 竞价雷达行（gap/auctionVolRatio/volRatio/amount）
 * @returns {{ok:boolean|null, gap:number|null, volRatio:number|null, amountYi:number|null, reason:string}}
 */
export function evalAuctionRule(row) {
  if (!row) return { ok: null, gap: null, volRatio: null, amountYi: null, reason: '今日竞价未出现/无数据' };
  const gap = Number.isFinite(row.gap) ? +row.gap : null;
  // auctionVolRatio 是比率（0.138 = 13.82%），统一按 % 展示，避免原始浮点泄露到前端
  const vrRaw = Number.isFinite(row.auctionVolRatio) ? +row.auctionVolRatio : (Number.isFinite(row.volRatio) ? +row.volRatio : null);
  const volRatio = vrRaw == null ? null : +(vrRaw * 100).toFixed(2);
  const amountYi = row.amount != null ? +(row.amount / 1e8).toFixed(2) : null;
  const base = { gap, volRatio, amountYi };
  if (gap == null) return { ...base, ok: null, reason: '无竞价涨幅数据' };
  if (gap < 0) return { ...base, ok: false, reason: `低开 ${gap.toFixed(1)}% · 强转弱，放弃` };
  if (gap > 7) return { ...base, ok: false, reason: `高开 ${gap.toFixed(1)}% · 一字/过高，不追` };
  if (gap < 2) return { ...base, ok: false, reason: `高开 ${gap.toFixed(1)}% · 不及预期，观察不急于上手` };
  if (gap <= 5) {
    const volOk = volRatio != null && volRatio >= VOL_STRONG * 100;
    const amtOk = amountYi != null && amountYi >= AMT_MIN_YI;
    if (volOk && amtOk) return { ...base, ok: true, reason: `高开 ${gap.toFixed(1)}% · 量强度${volRatio}% · 竞价${amountYi}亿 · 弱转强确认，可上` };
    // 文案不写死单位：实时行情口径下 volRatio 是「倍」，竞价存档口径下是「%」，
    // 单位由前端按数据源标注，这里只说明「量强度不够」
    return { ...base, ok: false, reason: `高开 ${gap.toFixed(1)}% · 量强度${volRatio != null ? volRatio : '—'}或金额不足 · 等9:40站上分时均价` };
  }
  return { ...base, ok: true, reason: `高开 ${gap.toFixed(1)}% · 强一致，可参与` };
}

/** if-then 条件文案（前瞻用：告诉用户明天 9:25 看什么） */
export function conditionText(t) {
  const lb = t.lianban || 1;
  const head = lb >= 3 ? `${lb}板高位，只低吸不打板` : lb === 2 ? '2板看分歧转一致' : '首板/低位看弱转强';
  return `${head}；低开放弃 · 高开0-2%观察 · 高开2-5%需量强度≥3%且竞价额≥2000万 · 高开5-7%强一致可上 · >7%/一字不追`;
}
