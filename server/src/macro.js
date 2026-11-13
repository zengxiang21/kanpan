// 美国经济数据日历（C4）
//
// 调研结论（2026-10-29，试过 14 个源全部失败）：
//   东财数据中心 RPT_ECONOMIC_CALENDAR / RPT_ECONOMICS_CALENDAR / ... → "报表配置不存在"
//   新浪 EconomicCalendarService / CNService.getCalendarData          → "Service not valid"
//   金十 cdn-rili.jin10.com / rili.jin10.com                          → DNS 失败 / 404
//   Investing.com api.investing.com                                    → 403
//   TradingView economic-calendar.tradingview.com                      → 无法连接
//   FRED api.stlouisfed.org                                            → 需有效 API key
//   （补充：同站的 fredgraph.csv 是公开端点、无需 key，美债收益率已用它实现，
//     见 server/src/treasury.js——当初据此条误判「美债无免费源」）
//   东财 api-dc-winner GetEconomicCalendar                             → 返回 HTML 首页
//   新浪 7x24 / 东财快讯                                                → 快讯流，needCalender 全 false
//   BLS 发布日程页                                                      → 403
//
// 没有稳定的免费结构化日历源。这里改用「官方固定规则推算」：
//   FOMC 日期来自美联储官网公布的日程（每年 8 次，日期固定）
//   非农 = 每月第一个周五；CPI = 每月 10-15 号（BLS 通常 13 号前后）
//   GDP / PMI / 零售 等按各自固定发布规律推算
// 这不是爬虫，没有前值/预期值/实际值，但日期准确、对"盘前要不要规避"足够。
// 注：美债收益率（含历史百分位）不在此文件，已由 server/src/treasury.js 用 FRED 公开端点实现。
// 若日后找到可用源，替换 buildMacroCalendar 内部实现即可，接口不用变。

// FOMC 日程（美联储官网，含 SEP 的会议标 *）
// 来源: https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm
const FOMC = {
  2026: [
    ['01-27', '01-28'], ['03-17', '03-18'], ['04-28', '04-29'], ['06-16', '06-17'],
    ['07-28', '07-29'], ['09-15', '09-16'], ['10-27', '10-28'], ['12-08', '12-09'],
  ],
  2027: [
    ['01-26', '01-27'], ['03-16', '03-17'], ['04-27', '04-28'], ['06-08', '06-09'],
    ['07-27', '07-28'], ['09-14', '09-15'], ['10-26', '10-27'], ['12-07', '12-08'],
  ],
  2028: [['01-25', '01-26']],
};

// 每月第一个周五（非农）
function firstFriday(y, m) {
  const d = new Date(Date.UTC(y, m - 1, 1));
  const dow = d.getUTCDay(); // 0=Sun
  const add = (5 - dow + 7) % 7;
  return new Date(Date.UTC(y, m - 1, 1 + add));
}

const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;

// 北京时间 → UTC 日期（美东公布的宏观数据，按北京日期展示更实用）
function bjNow() {
  return new Date(Date.now() + 8 * 3600 * 1000);
}

// 北京当天的年月日
function bjToday() {
  const bj = bjNow();
  return { y: bj.getUTCFullYear(), m: bj.getUTCMonth() + 1, d: bj.getUTCDate(), hh: bj.getUTCHours(), mm: bj.getUTCMinutes() };
}

// 美东时间 → 北京时间（DST 自适应：夏令时=3月第二个周日起、11月第一个周日前，相差 12h；冬令时 13h）
function etToBj(dateStr, timeET) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const [hh, mm] = timeET.split(':').map(Number);
  const t = Date.UTC(y, m - 1, d, hh, mm);
  const firstSun = (ym) => { const f = new Date(Date.UTC(y, ym - 1, 1)); return Date.UTC(y, ym - 1, 1 + ((7 - f.getUTCDay()) % 7)); };
  const dstStart = firstSun(3) + 7 * 86400000; // 3月第二个周日
  const dstEnd = firstSun(11);                 // 11月第一个周日
  const off = t >= dstStart && t < dstEnd ? 4 : 5;
  const bj = new Date(t + (off + 8) * 3600000);
  return { date: iso(bj), time: `${pad(bj.getUTCHours())}:${pad(bj.getUTCMinutes())}` };
}

// ---- 美国官方发布日程硬表（2026-11-12 对 BLS/BEA 官网核对，全部 8:30 ET）----
// BLS CPI  bls.gov/schedule/news_release/cpi.htm ：10月CPI=11-10、11月CPI=12-10、12月CPI=2027-01-13
// BLS PPI  bls.gov/schedule/news_release/ppi.htm ：10月PPI=11-13、11月PPI=12-15、12月PPI=2027-01-14
// BLS 非农 bls.gov/schedule/news_release/empsit.htm：11月报告=12-04、12月报告=2027-01-08（1号逢周五/六/日→第二周五）
// BEA PCE/GDP bea.gov/news/schedule：10月PCE+GDP三季二估=11-25、11月PCE+三估=12-23
// （旧的"规律推算"版：CPI≈13号曾把 10 月 CPI 排到 11-13（实际 11-10）、PCE 22:30/ISM 22:00 时刻也是错的）
const US_CAL = {
  cpi: [['2026-11-10', '10月'], ['2026-12-10', '11月'], ['2027-01-13', '12月']],
  ppi: [['2026-11-13', '10月'], ['2026-12-15', '11月'], ['2027-01-14', '12月']],
  jobs: [['2026-12-04', '11月'], ['2027-01-08', '12月']],
  pce: [['2026-11-25', '10月'], ['2026-12-23', '11月']],
  gdp: [['2026-11-25', '三季度二次估算'], ['2026-12-23', '三季度终值']],
};

/**
 * 生成未来 N 天的美国宏观数据日程
 * @param {number} days 天数（默认 30；<=0 或非数字回落默认值，不强制裁剪大值，
 *                      调用方（HTTP 层）负责限制上限）
 * @returns {{events:Array, note:string, source:string}}
 */
export function buildMacroCalendar(days = 30) {
  const n = Number(days);
  const win = Number.isFinite(n) && n > 0 ? Math.floor(n) : 30;
  const events = [];
  const today = bjToday();
  const end = new Date(Date.UTC(today.y, today.m - 1, today.d + win));

  const push = (dateStr, time, title, importance, kind, note) => {
    const [y, m, d] = dateStr.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    // 2026-11-12 用户：刚过去一周的也要保留（配利好/利空结果标注）→ 下限放宽到 -7 天；
    // "今天但时刻已过"也不再隐藏——有结果标注后对复盘有用
    const t0 = Date.UTC(today.y, today.m - 1, today.d);
    if (dt.getTime() < t0 - 7 * 86400000 || dt > end) return;
    events.push({ date: dateStr, time, title, importance, kind, note, daysAhead: Math.round((dt - t0) / 86400000) });
  };

  // ---- FOMC（决议=会期第2天 14:00 ET → 北京次日 02:00 夏令时 / 03:00 冬令时）----
  for (const [year, list] of Object.entries(FOMC)) {
    for (const [, end2] of list) {
      const dec = etToBj(year + '-' + end2, '14:00');
      push(dec.date, dec.time, '美联储 FOMC 利率决议', 3, 'fomc', '影响全球风险偏好与美债收益率；A股开盘前需看结果');
      // 会议纪要：决议后三周（14:00 ET）
      const [mm2, dd2] = end2.split('-').map(Number);
      const rel = new Date(Date.UTC(+year, mm2 - 1, dd2 + 21));
      const min = etToBj(iso(rel), '14:00');
      push(min.date, min.time, '美联储会议纪要', 2, 'fedminutes', '会后三周发布，反映内部分歧与下一步政策讨论细节');
    }
  }

  // ---- 非农：官方硬表优先；表外月份=第一个周五推算（1号逢周五/六/日→第二周五）----
  for (let i = 0; i <= 3; i++) {
    const ny = today.m + i > 12 ? today.y + 1 : today.y;
    const nm = today.m + i > 12 ? today.m + i - 12 : today.m + i;
    const hit = US_CAL.jobs.find(([d2]) => d2.startsWith(`${ny}-${pad(nm)}`));
    if (hit) push(hit[0], etToBj(hit[0], '08:30').time, '美国非农就业报告', 3, 'jobs', `${hit[1]}非农 · 最强宏观数据，超预期→加息预期升温→压制成长股`);
    else {
      const ff = firstFriday(ny, nm);
      if (ff.getUTCDate() <= 3) ff.setUTCDate(ff.getUTCDate() + 7); // BLS 规则：首周五落在 1-3 号 → 顺延到第二周五（如 2027-01）
      const tb = etToBj(iso(ff), '08:30');
      push(tb.date, tb.time, '美国非农就业报告', 3, 'jobs', '（推算）最强宏观数据，超预期→加息预期升温→压制成长股');
    }
  }

  // ---- CPI/PPI：BLS 官方日程硬表（8:30 ET）；表外月份按 13/11 号推算并标注 ----
  for (let i = 0; i <= 3; i++) {
    const cy = today.m + i > 12 ? today.y + 1 : today.y;
    const cm = today.m + i > 12 ? today.m + i - 12 : today.m + i;
    const isoM = `${cy}-${pad(cm)}`;
    const cHit = US_CAL.cpi.find(([d2]) => d2.startsWith(isoM));
    if (cHit) push(cHit[0], etToBj(cHit[0], '08:30').time, '美国 CPI', 3, 'cpi', `${cHit[1]}CPI · 通胀核心数据，直接影响降息路径与美债收益率`);
    else push(`${isoM}-13`, '21:30', '美国 CPI', 3, 'cpi', '（推算）通胀核心数据，直接影响降息路径与美债收益率');
    const pHit = US_CAL.ppi.find(([d2]) => d2.startsWith(isoM));
    if (pHit) push(pHit[0], etToBj(pHit[0], '08:30').time, '美国核心 PPI', 2, 'ppi', `${pHit[1]}PPI · CPI 前瞻指标`);
    else push(`${isoM}-11`, '21:30', '美国核心 PPI', 2, 'ppi', '（推算）CPI 前瞻指标');
  }

  // ---- GDP：BEA 官方日程硬表（11-25/12-23 都有官方日期，不受季度月门槛限制）；表外才按 1/4/7/10 月底推算 ----
  for (let i = 0; i <= 3; i++) {
    const gy = today.m + i > 12 ? today.y + 1 : today.y;
    const gm = today.m + i > 12 ? today.m + i - 12 : today.m + i;
    const gHit = US_CAL.gdp.find(([d2]) => d2.startsWith(`${gy}-${pad(gm)}`));
    if (gHit) push(gHit[0], etToBj(gHit[0], '08:30').time, '美国 GDP', 2, 'gdp', `美国${gHit[1]} · 经济增长总览`);
    else if ([1, 4, 7, 10].includes(gm)) push(`${gy}-${pad(gm)}-28`, '21:30', '美国 GDP 年化季率', 2, 'gdp', '（推算）经济增长总览');
  }

  // ---- PCE：BEA 官方日程硬表（8:30 ET=北京 21:30，旧版 22:30 是错的）；表外月份按 25 日推算 ----
  for (let i = 0; i <= 3; i++) {
    const gy = today.m + i > 12 ? today.y + 1 : today.y;
    const gm = today.m + i > 12 ? today.m + i - 12 : today.m + i;
    const pHit = US_CAL.pce.find(([d2]) => d2.startsWith(`${gy}-${pad(gm)}`));
    if (pHit) push(pHit[0], etToBj(pHit[0], '08:30').time, '美国 PCE 物价指数', 3, 'pce', `${pHit[1]}PCE · 美联储最看重的通胀口径；直接影响降息路径定价`);
    else push(`${gy}-${pad(gm)}-25`, '21:30', '美国 PCE 物价指数', 3, 'pce', '（推算）美联储最看重的通胀口径，月末发布；直接影响降息路径定价');
  }

  // ---- ISM 制造业 PMI：每月首个工作日 10:00 ET（北京 23:00 冬令时/22:00 夏令时，旧版写死 22:00）----
  for (let i = 0; i <= 3; i++) {
    const py = today.m + i > 12 ? today.y + 1 : today.y;
    const pm = today.m + i > 12 ? today.m + i - 12 : today.m + i;
    let dd = new Date(Date.UTC(py, pm - 1, 1));
    while (dd.getUTCDay() === 0 || dd.getUTCDay() === 6) dd.setUTCDate(dd.getUTCDate() + 1);
    const tb = etToBj(iso(dd), '10:00');
    push(tb.date, tb.time, 'ISM 制造业 PMI', 2, 'pmi', '50 为荣枯线，领先指标');
  }

  events.sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));

  return {
    events,
    note: '美国宏观=BLS/BEA 官方日程硬表（2026-11-12 核对官网），表外月份按规律推算并标（推算）；FOMC=美联储官网日程。无前值/预期值/实际值；时刻已按冬/夏令时换算北京时间。',
    source: 'BLS/BEA 官方发布日程 + 美联储官网 FOMC 日程',
    unavailable: '结构化免费日历源调研 14 个全部不可用（东财/新浪/金十/Investing/TradingView/FRED/BLS），详见 server/src/macro.js 注释',
  };
}

// ================= 各国央行利率决议（加息/降息观察锚点，2026-11-06 增） =================
// 欧央行/日央行/英央行 = 官方行事历（2026 排期已核对嵌入；2027 年各行尚未全部公布，
// 公布后往对应年份表里补即可）；中国 LPR = 每月 20 日规律推算（节假日顺延）；
// 美联储复用上方 FOMC 表。没有实时加息概率数据（CME FedWatch 等无免费结构化源），
// 决议日就是观察预期的锚点：会前看利率期货隐含预期，会后看声明与发布会措辞。
const ECB = { 2026: [['02-03', '02-04'], ['03-11', '03-12'], ['04-29', '04-30'], ['06-10', '06-11'], ['07-22', '07-23'], ['09-09', '09-10'], ['10-28', '10-29'], ['12-16', '12-17']] };
const BOJ = { 2026: [['01-22', '01-23'], ['03-18', '03-19'], ['04-30', '05-01'], ['06-15', '06-16'], ['07-30', '07-31'], ['09-17', '09-18'], ['10-29', '10-30'], ['12-17', '12-18']] };
const BOE = { 2026: [['02-05'], ['03-19'], ['05-07'], ['06-18'], ['08-06'], ['09-17'], ['11-05'], ['12-17']] };

export function buildCentralBankCalendar(days = 180) {
  const bj = bjToday();
  const t0 = Date.UTC(bj.y, bj.m - 1, bj.d);
  const tEnd = t0 + days * 86400000;
  const out = [];
  const push = (date, title, bank, importance, note) => {
    const p = date.split('-').map(Number);
    const t = Date.UTC(p[0], p[1] - 1, p[2]);
    if (t < t0 - 7 * 86400000 || t > tEnd) return; // 2026-11-12：过去一周也保留（配结果标注）
    out.push({ date, kind: 'centralbank', title, bank, importance, note, daysAhead: Math.round((t - t0) / 86400000) });
  };
  const fromSched = (sched, title, bank, imp, note) => {
    for (const [year, list] of Object.entries(sched)) {
      for (const ds of list) push(year + '-' + ds[ds.length - 1], title, bank, imp, note); // 决议=会期最后一天
    }
  };
  fromSched(ECB, '欧洲央行利率决议', '欧央行', 3, '影响欧元与全球流动性预期；2027 年排期待官方公布');
  fromSched(BOJ, '日本央行利率决议', '日央行', 3, '日元套息交易与全球流动性锚点；2027 年排期待官方公布');
  fromSched(BOE, '英国央行利率决议', '英央行', 2, '2027 年排期待官方公布');
  // 中国 LPR：每月 20 日 09:00 发布（节假日顺延，此处按 20 日规律推算）
  const months = Math.ceil(days / 30) + 1;
  for (let i = 0; i <= months; i++) {
    const d = new Date(Date.UTC(bj.y, bj.m - 1 + i, 20));
    if (d.getUTCDay() === 6) d.setUTCDate(d.getUTCDate() + 2);      // 逢周六 → 顺延周一
    else if (d.getUTCDay() === 0) d.setUTCDate(d.getUTCDate() + 1); // 逢周日 → 顺延周一
    const date = iso(d);
    const t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
    if (t >= t0 - 7 * 86400000 && t <= tEnd) push(date, '中国 LPR 报价（1年/5年期）', '中国央行', 2, 'LPR 每月 20 日发布（节假日顺延）· 降息预期影响地产/成长股估值');
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}
