// 美国大选周期 · 阶段胜率参考
//
// 为什么单独一个模块：盘前决策要看「全局位置」——大选/中期选举是美国政策
// 不确定性最大的时点，历史上对美股（及 A 股映射方向）有统计显著的阶段性影响。
// 与 macro.js 的日历互补：日历回答「哪天有数据」，本模块回答「现在处于周期
// 什么位置、什么方向历史胜率高」。
//
// 口径与免责（务必保留）：
//   1. 选举日按法定规则精确推算（11 月第一个星期一后的第一个星期二）。
//   2. 阶段均涨幅/胜率为公开研究口径（标普500，1950 年以来），不同样本区间
//      略有出入，四舍五入展示；「中期选举后 12 个月全胜」是该口径下的著名统计。
//   3. 标的胜率等级（高/中高/中/低）是历史规律 + 政策逻辑的综合判断，不是回测
//      精确值，仅供盘前定方向参考，不构成投资建议。

// 总统周期四阶段：大选年(E) → 后大选年(E+1) → 中期年(E+2) → 前大选年(E+3)
const PHASES = ['大选年', '后大选年', '中期年', '前大选年'];

// 标普500 各阶段年均涨幅 / 上涨概率（1950 年以来公开统计，约数）
const STAGE_STATS = {
  大选年: { avgReturn: 13, winRate: 80, note: '结果落地前波动放大；选后 3 个月历史上偏强' },
  后大选年: { avgReturn: 7, winRate: 65, note: '总统周期最弱阶段：政策空窗 + 紧缩常见' },
  中期年: { avgReturn: 5, winRate: 60, note: '年内波动最大、深调常现；但投票后 12 个月是全周期最强窗口' },
  前大选年: { avgReturn: 16, winRate: 92, note: '总统任期第三年，历史上最强的一年' },
};

const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;

/** 11 月第一个星期一后的第一个星期二（美国大选/中期选举法定日） */
export function electionDay(y) {
  const nov1 = new Date(Date.UTC(y, 10, 1));
  const dow = nov1.getUTCDay(); // 0=Sun
  const firstMonday = 1 + ((1 - dow + 7) % 7);
  return new Date(Date.UTC(y, 10, firstMonday + 1));
}

/** 日期的北京「今天」基准（与 macro.js 一致：美东事件按北京日期展示） */
function bjToday(now = new Date()) {
  const bj = new Date(now.getTime() + 8 * 3600 * 1000);
  return { y: bj.getUTCFullYear(), m: bj.getUTCMonth() + 1, d: bj.getUTCDate() };
}

/** 日历年在总统周期中的阶段 */
export function cyclePhaseOf(y) {
  if (y % 4 === 0) return '大选年';
  if ((y - 1) % 4 === 0) return '后大选年';
  if ((y - 2) % 4 === 0) return '中期年';
  return '前大选年';
}

/** 下一场选举（大选或中期，取今天之后最近的一个投票日） */
function nextElection(today) {
  const base = new Date(Date.UTC(today.y, today.m - 1, today.d));
  for (let y = today.y; y <= today.y + 4; y += 2) {
    const d = electionDay(y);
    if (d >= base) {
      return {
        type: y % 4 === 0 ? '总统大选' : '中期选举',
        date: iso(d),
        daysAhead: Math.round((d - base) / 86400000),
        year: y,
      };
    }
  }
  return null;
}

/** 下一场总统大选日（fixed 4 年锚点，与当前阶段无关） */
function nextGeneral(today) {
  const base = new Date(Date.UTC(today.y, today.m - 1, today.d));
  for (let y = today.y; y <= today.y + 4; y++) {
    if (y % 4 !== 0) continue;
    const d = electionDay(y);
    if (d >= base) return { date: iso(d), daysAhead: Math.round((d - base) / 86400000) };
  }
  return null;
}

// ================= 各阶段 · 方向胜率参考 =================
// level: 高 / 中高 / 中 / 低 —— 历史规律 + 政策逻辑综合判断（非精确回测值）
// short: 1-3 个月；medium: 6-12 个月
const PHASE_TARGETS = {
  中期年: {
    // 投票前：不确定性顶点，避险与自主可控占优
    pre: [
      { name: '黄金 / 贵金属', short: '高', medium: '中', logic: '选举不确定性推升避险，金价历史上在中期选举前 3 个月偏强' },
      { name: '国产替代（半导体设备/信创）', short: '高', medium: '中高', logic: '对华科技管制预期强化自主可控逻辑，事件驱动明确' },
      { name: '防御红利（高股息/公用事业）', short: '中', medium: '中', logic: '波动放大期的防守选择，跟跌不跟涨' },
    ],
    // 投票后 12 个月：总统周期最强窗口
    post: [
      { name: '科技成长（算力/CPO/半导体）', short: '中', medium: '高', logic: '中期后 12 个月标普历史全胜，成长风格在不确定性出清后占优' },
      { name: '出口链（跨境电商/消费电子/家电）', short: '高', medium: '中', logic: '关税与贸易政策落地即利空出尽，估值修复' },
      { name: '纳指映射（英伟达链/AI）', short: '中', medium: '高', logic: '美股映射主线，中期后一年美股财报+流动性双改善' },
    ],
  },
  前大选年: {
    pre: [
      { name: '风险资产（宽基/成长）', short: '高', medium: '高', logic: '总统任期第三年历史上最强，连任压力下政策友好' },
      { name: '纳指映射（英伟达链/AI）', short: '高', medium: '中高', logic: '美股大年 + 产业周期共振' },
    ],
    post: [],
  },
  大选年: {
    pre: [
      { name: '黄金 / 贵金属', short: '中高', medium: '中', logic: '投票前 3 个月不确定性溢价，对冲政策跳空' },
      { name: '防御红利（高股息/必需消费）', short: '中', medium: '中', logic: '降低组合波动，等结果落地' },
    ],
    post: [
      { name: '风险资产（宽基/成长）', short: '高', medium: '中', logic: '选后 3 个月历史上偏强，结果落地即反弹' },
    ],
  },
  后大选年: {
    pre: [
      { name: '债券 / 类现金', short: '中', medium: '中高', logic: '总统周期最弱阶段，久期与票息占优' },
      { name: '必需消费 / 医疗', short: '中', medium: '中高', logic: '紧缩与政策空窗期的防守板块' },
      { name: '科技成长', short: '低', medium: '低', logic: '历史胜率最低窗口，宁可错过' },
    ],
    post: [],
  },
};

/**
 * 大选周期总览（盘前决策页用）
 * @param {Date} [now] 可注入的「现在」（测试用）
 */
export function getElectionOutlook(now = new Date()) {
  const today = bjToday(now);
  const phase = cyclePhaseOf(today.y);
  const next = nextElection(today);
  const general = nextGeneral(today);
  const stats = STAGE_STATS[phase];

  // 本届（日历年）投票日：偶数年都有，已过则 daysAhead 为负。
  // 阶段逻辑（投票前/后）必须锚定本届，不能用「下一场」——否则投票一结束
  // 就跳到大选年，中期年投票后 12 个月窗口永远不显示。
  const base = new Date(Date.UTC(today.y, today.m - 1, today.d));
  let currentElection = null;
  if (today.y % 2 === 0) {
    const d = electionDay(today.y);
    currentElection = {
      type: today.y % 4 === 0 ? '总统大选' : '中期选举',
      date: iso(d),
      daysAhead: Math.round((d - base) / 86400000),
      year: today.y,
    };
  }
  const ev = currentElection || next; // 阶段逻辑锚定本届，缺省回落下一场

  // 关键窗口：按当前阶段生成可执行的时间段
  const windows = [];
  if (phase === '中期年' && ev) {
    const voted = ev.daysAhead <= 0;
    if (!voted) {
      windows.push({ name: '投票日前（不确定性顶点）', from: iso(base), to: ev.date, note: '避险+自主可控占优，控制总仓位' });
    }
    const postEnd = new Date(Date.UTC(ev.year + 1, 10, Number(ev.date.slice(8))));
    windows.push({
      name: '投票后 12 个月（总统周期最强窗口）',
      from: ev.date,
      to: iso(postEnd),
      note: '标普 1950 年以来该窗口全胜（平均约 +15%）；科技成长/出口链胜率高',
      active: voted && now >= new Date(Date.UTC(ev.year, 10, Number(ev.date.slice(8)))),
    });
  } else if (phase === '大选年' && ev) {
    windows.push({ name: '投票前 3 个月（波动放大）', from: iso(new Date(Date.UTC(ev.year, 7, 1))), to: ev.date, note: '不确定性溢价，降低仓位或对冲' });
    windows.push({ name: '选后 3 个月', from: ev.date, to: iso(new Date(Date.UTC(ev.year + 1, 1, 1))), note: '历史上偏强，结果落地即反弹' });
  } else if (phase === '前大选年') {
    windows.push({ name: '全年（任期第三年）', from: `${today.y}-01-01`, to: `${today.y}-12-31`, note: '历史上最强年份，风险资产胜率高' });
  } else if (phase === '后大选年') {
    windows.push({ name: '全年（周期最弱）', from: `${today.y}-01-01`, to: `${today.y}-12-31`, note: '政策空窗+紧缩常见，防守优先' });
  }

  // 当前可用标的表：中期年按本届投票前后拆分，大选年同理，其余阶段用 pre
  let targets = [];
  if ((phase === '中期年' || phase === '大选年') && ev) {
    targets = ev.daysAhead <= 0 ? PHASE_TARGETS[phase].post : PHASE_TARGETS[phase].pre;
  } else {
    targets = PHASE_TARGETS[phase].pre;
  }

  return {
    phase,
    cycleYear: today.y,
    currentElection,
    nextElection: next,
    nextGeneral: general,
    stats,
    windows,
    targets,
    allPhases: PHASES.map((p) => ({ phase: p, ...STAGE_STATS[p] })),
    note: '选举日按法定规则精确推算；阶段均涨幅/胜率为标普500 1950 年以来公开统计口径（约数，样本区间不同略有出入）；标的胜率为历史规律+政策逻辑综合判断，非回测精确值，不构成投资建议。',
  };
}

