// 统一避雷闸门（2026-11-11 用户需求：所有模块选出的票都要避雷，命中直接 pass）
//
// 目标：形态选股 / 竞价分组 / 机会榜 / 首板优选 / 连板候选 / 尾盘选股 / 20-30cm 龙头 /
//       GitHub 策略 —— 所有出榜的票，出榜前必须过这一关。
//
// 命中即 pass（不进榜）：
//   ① ST / *ST / 退市整理期        名称判定（sweep.isST + 名称含"退"）
//   ② 业绩暴雷                      东财业绩预告 PREDICT_TYPE：首亏/续亏/预亏/亏损
//   ③ 新闻严重风险词                新浪财经新闻标题命中 [本票股名 + 严重风险词]
//                                    财务造假/造假/立案/行政处罚/违规担保/资金占用/
//                                    终止上市/暂停上市/风险警示/索赔/爆雷/涉嫌
// 只标注不出局（level=warn）：
//   ④ 异动核查线临近                yidongOf（龙头常在高位，不能因此毙掉）
//   ⑤ 一般风险词                    问询/关注函/监管函/减持/商誉减值/股权质押/解禁/预减/大减
//
// 数据来源全部复用现有接口（getEarningsForecast / getNews / marketSweep），零新增依赖。
// 名字→代码映射用 marketSweep.rows（5000+ 只，含 code+name），不需要额外股票表。

import { getEarningsForecast, getNews } from './em.js';

// 严重风险词（命中即 pass）
const PASS_WORDS = [
  '财务造假', '造假', '立案', '行政处罚', '违规担保', '资金占用', '违规占用',
  '终止上市', '暂停上市', '风险警示', '退市', '索赔', '爆雷', '涉嫌', '被查',
  '无法表示意见', '保留意见', '造假案', '欺诈',
];
// 一般风险词（只标注）
const WARN_WORDS = [
  '问询', '关注函', '监管函', '警示函', '减持', '商誉减值', '股权质押', '解禁',
  '预减', '大减', '略减', '亏损', '下调', '诉讼', '仲裁',
];
// 业绩预告暴雷类型（命中即 pass）
const EARN_PASS = /首亏|续亏|预亏|亏损/;
// 业绩预告降温类型（只标注）
const EARN_WARN = /预减|大减|略减|不确定/;

const REFRESH_MS = 15 * 60_000;   // 15 分钟刷新一次
const MIN_NAME_LEN = 3;           // 股名最短匹配长度，防"平安"这类短名误伤

let riskMap = new Map();          // code -> [{level, text, source}]
let lastRefresh = 0;
let refreshing = false;

/** 刷新避雷名单（业绩暴雷 + 新闻风险词）。失败静默，不影响主流程。 */
export async function refreshRiskGate(state) {
  if (refreshing) return;
  if (Date.now() - lastRefresh < REFRESH_MS && riskMap.size >= 0 && lastRefresh > 0) return;
  refreshing = true;
  try {
    // 股名 -> 代码（用全市场快照，零额外请求）
    const name2code = new Map();
    for (const r of state?.marketSweep?.rows || []) {
      if (r.name && r.code) name2code.set(String(r.name), String(r.code));
    }
    const map = new Map();
    const add = (code, level, text, source) => {
      if (!code) return;
      const k = String(code);
      if (!map.has(k)) map.set(k, []);
      const arr = map.get(k);
      if (!arr.some((x) => x.text === text)) arr.push({ level, text, source });
    };

    // ② 业绩暴雷 / 降温
    try {
      const fc = await getEarningsForecast(3);
      for (const x of fc || []) {
        const t = x.type || '';
        if (EARN_PASS.test(t)) add(x.code, 'pass', `业绩预告「${t}」${x.noticeDate || ''}`, '业绩预告');
        else if (EARN_WARN.test(t)) add(x.code, 'warn', `业绩预告「${t}」${x.noticeDate || ''}`, '业绩预告');
      }
    } catch { /* 业绩数据失败不阻塞 */ }

    // ③ 新闻风险词（标题含股名 + 风险词）
    if (name2code.size > 100) {
      try {
        const news = await getNews(150, 3);
        const names = [...name2code.keys()].filter((n) => n.length >= MIN_NAME_LEN);
        for (const n of news) {
          const title = String(n.title || '');
          if (title.length < 6) continue;
          const pw = PASS_WORDS.find((w) => title.includes(w));
          const ww = pw ? null : WARN_WORDS.find((w) => title.includes(w));
          if (!pw && !ww) continue;
          for (const nm of names) {
            if (title.includes(nm)) {
              add(name2code.get(nm), pw ? 'pass' : 'warn', `新闻${pw ? '严重' : '一般'}风险：「${title.slice(0, 40)}」`, '新闻');
            }
          }
        }
      } catch { /* 新闻失败不阻塞 */ }
    }

    riskMap = map;
    lastRefresh = Date.now();
    console.log('[riskgate] 避雷名单刷新：', map.size, '只（pass', [...map.values()].filter((v) => v.some((x) => x.level === 'pass')).length, '）');
  } finally {
    refreshing = false;
  }
}

/** 当前避雷状态（供健康检查/前端展示） */
export function riskGateStatus() {
  let pass = 0, warn = 0;
  for (const v of riskMap.values()) {
    if (v.some((x) => x.level === 'pass')) pass++; else warn++;
  }
  return { codes: riskMap.size, pass, warn, refreshedAt: lastRefresh || null, stale: Date.now() - lastRefresh > REFRESH_MS * 2 };
}

/**
 * 单票避雷判定（同步，零 IO）
 * @param {object} row 需含 code/name；有 isST 则一并判定
 * @returns {{pass:boolean, warn:boolean, reasons:Array<{level,text,source}>}}
 */
export function riskOf(row) {
  const reasons = [];
  const name = String(row?.name || '');
  const code = String(row?.code || '');
  // ① ST / 退市（名称判定，最快也最硬）
  if (row?.isST || /\*?ST/i.test(name)) reasons.push({ level: 'pass', text: 'ST/*ST（5% 板玩法不同、退市风险不可比）', source: 'ST' });
  if (/退/i.test(name) && !/ST/i.test(name)) reasons.push({ level: 'pass', text: '名称含"退"（退市/退市整理期）', source: '退市' });
  // ②③ 缓存名单
  const hit = riskMap.get(code);
  if (hit) reasons.push(...hit);
  return {
    pass: reasons.some((r) => r.level === 'pass'),
    warn: reasons.some((r) => r.level === 'warn'),
    reasons,
  };
}

/**
 * 批量过闸：把命中 pass 的票剔出去（保留 warn 的，仅标注）
 * @param {Array} rows
 * @returns {{safe:Array, blocked:Array, warned:Array}}
 */
export function gateRows(rows) {
  const safe = [], blocked = [], warned = [];
  for (const r of rows || []) {
    const g = riskOf(r);
    if (g.pass) blocked.push({ ...r, riskReasons: g.reasons.filter((x) => x.level === 'pass').map((x) => x.text) });
    else if (g.warn) warned.push({ ...r, riskReasons: g.reasons.filter((x) => x.level === 'warn').map((x) => x.text) });
    else safe.push(r);
  }
  return { safe, blocked, warned };
}
