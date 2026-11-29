// 集合竞价战法（9:15-9:25）：四套经典战法的分组选票
//
//   高开抢筹     热点题材 + 高开 2%~7% + 竞价量强度>=3% + 竞价金额>=2000万 -> 开盘直接买，赌当日加速
//   弱转强       昨日烂板/炸板股，今日竞价高开>=2% 且带量（>=1%）-> 分歧转一致经典买点
//   一字防坑     一字板买不进；开板一字（涨停价大量成交）才有关注价值 -> 别挂一字单占资金
//   竞价弱于预期 昨日强势股竞价低开/高开不足 1% -> 直接从自选剔除，当日不看
//
// 量能口径：竞价量强度 = 竞价撮合量 / 近5日全天平均成交量（单位：倍）。
// 全天基准比同分钟口径保守：3倍 ~ 10分钟竞价撮合了全天均量的 3 倍，已是极强抢筹；
// 战法阈值（>=3倍 抢筹 / >=1倍 带量）按实盘分布标定，档位参考：>=8 极强 / 2~8 抢筹 / 0.5~2 活跃。
//
// 2026-11-11 四项增强（目标：选出竞价后买入大概率涨停、而不是被套的票）
//   A. 同题材方向强度闸门：只做强方向（强度排名前 N）内的票，弱方向一律标 X
//   B. 排重：1) 同板块只留龙一（移植 xps520「擒龙只做龙一」）2) 跨组去重（一票只归一组）
//   C. 全部接入竞价结论同口径划叉（auctionVeto：独苗活口/梯队单薄/板块不认/竞价排雷）
//   D. 弱转强加「断板<=4天反包」时间窗 + 「昨日最高价距收盘<=3%」承接判据（移植 Davidj2027）

import { historyState } from './history.js';
import { auctionVeto } from './auctionverdict.js';
import { gateRows } from './riskgate.js';
// 2026-11-12：量强度阈值统一走 auctionrule.js 单一真源。
// 原先这里硬编码 0.03 / 0.01，与 auctionrule.js 的 VOL_STRONG 各写一遍——
// 正是 auctionrule.js:4-5 注释里记的那次事故（规则散落导致 volRatio 被当倍数比较）的同类风险。
import { VOL_STRONG, VOL_FANBAO } from './auctionrule.js';

const pct = (v) => (v == null ? null : +(v * 100).toFixed(2));
const yi = (v) => (v == null ? null : +(v / 1e8).toFixed(2));

// ---------- 可调闸门 ----------
const GATE = {
  topDirRank: 3,           // A. 同题材方向强度：只做强度排名前 N 的方向（0=不限制）
  leaderOnlyPerDir: true,  // B. 排重1：同板块只留龙一
  fanbaoMaxDays: 4,        // D. FANBAO_MAX_DAYS：断板后最多几天内反包
  hiCloseGapMax: 3,        // D. 昨日最高价距收盘价 <=3% 才算承接强
  hiCloseGapBad: 8,        // D. >8% = 昨日冲高回落，直接弱化
  minFloatCap: 20e8,       // xps520 硬性排除：流通市值 < 20亿
  minGap: 0.05,            // xps520 硬性排除：竞价高开 < 0.05% 视为没高开
};

function limitRate(code) { const c = String(code); return (c.startsWith('30') || c.startsWith('68')) ? 0.2 : 0.1; }

function barsOf(code) {
  const b = historyState.bars[code];
  if (!b || b.length < 25) return null;
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' }).replace(/-/g, '');
  let rows = b.map((x) => ({ d: String(x[0]).replace(/-/g, ''), o: +x[1], c: +x[2], h: +x[3], l: +x[4], v: +x[5] }));
  if (rows.length && rows[rows.length - 1].d === today) rows = rows.slice(0, -1);
  return rows.length >= 22 ? rows : null;
}

/** 最近一次涨停距今几天（0=昨日涨停）；无涨停返回 null */
function daysSinceLastZT(code) {
  const bars = barsOf(code);
  if (!bars) return null;
  const rate = limitRate(code);
  for (let i = bars.length - 1; i >= 1; i--) {
    const prev = bars[i - 1].c;
    if (prev > 0 && bars[i].c / prev - 1 >= rate - 0.001) return bars.length - 1 - i;
  }
  return null;
}

/** 昨日承接质量：(最高-收盘)/最高 x100%；越小说明越接近封板/承接越强 */
function yesterHiCloseGap(code) {
  const bars = barsOf(code);
  if (!bars || !bars.length) return null;
  const yb = bars[bars.length - 1];
  return yb.h > 0 ? +((yb.h - yb.c) / yb.h * 100).toFixed(2) : null;
}

function stockOf(r, extra = {}) {
  return {
    code: r.code, name: r.name,
    gap: r.gap != null ? +(+r.gap).toFixed(2) : null,
    volPct: pct(r.auctionVolRatio ?? r.volRatio ?? null),
    openTurnoverPct: r.openTurnoverPct ?? null,
    amountYi: yi(r.amount),
    lianban: r.lianban || null,
    direction: r.direction || null,
    ...extra,
  };
}

/**
 * 四战法分组
 * @param {object} state 服务端 state（pools）
 * @param {object} auction auctionScan 结果（rows/oneWord/weak/directions/mode）
 */
export function buildAuctionStrategies(state, auction) {
  const rows = auction?.rows || [];
  const oneWord = auction?.oneWord || [];
  const weak = auction?.weak || [];
  const dirs = auction?.directions || [];
  const live = auction?.mode === 'auction';
  const hotDirs = new Set(dirs.slice(0, GATE.topDirRank).map((d) => d.direction));
  const zbSet = new Set((state?.pools?.zb || []).map((z) => z.code));
  const prevZtSet = new Set((state?.pools?.prevZt || []).map((z) => z.code));
  // 方向强度表（同题材方向强度决定）：rank 1 = 最强
  const dirRank = new Map(dirs.map((d, i) => [d.direction, i + 1]));
  const dirStrength = new Map(dirs.map((d) => [d.direction, d.strength]));
  const dirCount = new Map(dirs.map((d) => [d.direction, d.count]));
  const dirMeta = (r) => ({
    dirRank: dirRank.get(r.direction) ?? null,
    dirStrength: dirStrength.get(r.direction) ?? null,
    dirCount: dirCount.get(r.direction) ?? null,
  });

  // 统一划叉判定 + 方向强度附加分（与竞价结论同口径）
  const decorate = (r) => {
    const v = auctionVeto(r, dirs);
    const m = dirMeta(r);
    // 方向强度加分：最强方向 +12，第二 +8，第三 +4；未上榜 -10（弱方向不追）
    let dirBonus = 0;
    if (m.dirRank != null && m.dirRank <= GATE.topDirRank) dirBonus = Math.max(0, 13 - m.dirRank * 4);
    else if (m.dirRank != null) dirBonus = -10;
    return { v, m, dirBonus };
  };

  // ============ 1) 高开抢筹 ============
  // 热点题材 + 高开2-7% + 量强度>=3% + 金额>=2000万；再叠加方向强度闸门与硬性排除
  let qiangchou = rows
    .filter((r) => {
      const gap = r.gap;
      if (gap == null || gap < 2 || gap >= 7) return false;
      if ((r.auctionVolRatio ?? 0) < VOL_STRONG) return false;
      if ((r.amount ?? 0) < 2000e4) return false;
      if (gap < GATE.minGap) return false;                                   // xps520：高开形同没高开
      if (r.floatCap != null && r.floatCap < GATE.minFloatCap) return false;  // xps520：流通市值过小
      if (hotDirs.size > 0 && !hotDirs.has(r.direction)) return false;        // A. 方向强度闸门
      return true;
    })
    .map((r) => {
      const { v, m, dirBonus } = decorate(r);
      const hg = yesterHiCloseGap(r.code);
      const reasons = [
        `竞价强度 ${pct(r.auctionVolRatio)}倍（极强抢筹，>=3倍线）`,
        `竞价金额 ${yi(r.amount)} 亿（>=2000万）`,
        `方向强度 ${m.dirStrength ?? '-'}（第${m.dirRank ?? '-'}强 - ${m.dirCount ?? 0}只跟风）`,
      ];
      if (hg != null && hg <= GATE.hiCloseGapMax) reasons.push(`昨日最高距收 ${hg}%（承接强）`);
      else if (hg != null && hg > GATE.hiCloseGapBad) reasons.push(`昨日冲高回落 ${hg}%（承接弱）`);
      if (v.crossSector) reasons.push(`✗ ${v.sector.note}`);
      reasons.push(...v.riskItems.filter((z) => z.w > 0).map((z) => `✗ ${z.text}`), ...v.riskItems.filter((z) => z.w === 0).map((z) => `⚠ ${z.text}`));
      return { ...stockOf(r, { reasons }), ...m, veto: v, dirBonus };
    });

  // B. 排重1：同板块只留龙一（移植 xps520「擒龙只做龙一」，龙二龙三不做）
  if (GATE.leaderOnlyPerDir) {
    const bestOfDir = new Map();
    for (const s of qiangchou) {
      const k = s.direction || '其他';
      const cur = bestOfDir.get(k);
      // 龙一 = 同方向里竞价金额最大者（真金白银的最强）
      if (!cur || (s.amountYi ?? 0) > (cur.amountYi ?? 0)) bestOfDir.set(k, s);
    }
    qiangchou = qiangchou.filter((s) => bestOfDir.get(s.direction || '其他').code === s.code);
  }
  const qcGated = gateRows(qiangchou);
  qiangchou = qcGated.safe.concat(qcGated.warned);   // 避雷：仅剔除 pass，保留 warn（只提示不出局）
  qiangchou = qiangchou.sort((a, b) => (b.amountYi ?? 0) - (a.amountYi ?? 0)).slice(0, 6);

  // ============ 2) 弱转强 ============
  // 昨日烂板/炸板（zb池）或断板（prevZt 未一字），竞价高开>=2% 且带量>=1%
  // 叠加：断板<=4天反包时间窗 + 昨日承接判据 + 跨组去重
  const qcCodes = new Set(qiangchou.map((s) => s.code));
  let ruanzhuanqiang = rows
    .filter((r) => {
      const isZb = zbSet.has(r.code);
      const isDuanban = prevZtSet.has(r.code) && (r.gap ?? 0) < 9.5;
      if (!(isZb || isDuanban)) return false;
      if ((r.gap ?? 0) < 2) return false;
      if ((r.auctionVolRatio ?? 0) < VOL_FANBAO) return false;
      if (qcCodes.has(r.code)) return false;                       // B. 排重2：已归入高开抢筹
      const days = daysSinceLastZT(r.code);                        // D. 断板<=4天反包
      if (days != null && days > GATE.fanbaoMaxDays) return false;
      return true;
    })
    .map((r) => {
      const { v, m, dirBonus } = decorate(r);
      const days = daysSinceLastZT(r.code);
      const hg = yesterHiCloseGap(r.code);
      const kind = zbSet.has(r.code) ? '炸板修复' : '断板反包';
      const reasons = [
        zbSet.has(r.code) ? '昨日炸板（烂板）今日重新走强' : `昨日 ${r.lianban || 1} 板断板后反包`,
        `竞价高开 ${(+r.gap).toFixed(1)}%`,
        `竞价强度 ${pct(r.auctionVolRatio)}倍（带量）`,
        `断板第 ${days ?? '-'} 天反包（<=${GATE.fanbaoMaxDays}天线）`,
        `方向强度 ${m.dirStrength ?? '-'}（第${m.dirRank ?? '-'}强）`,
      ];
      let bonus = dirBonus;
      if (hg != null) {
        if (hg <= GATE.hiCloseGapMax) { bonus += 6; reasons.push(`昨日最高距收 ${hg}%（承接强）`); }
        else if (hg > GATE.hiCloseGapBad) { bonus -= 8; reasons.push(`昨日冲高回落 ${hg}%（承接弱）`); }
      }
      if (v.crossSector) reasons.push(`✗ ${v.sector.note}`);
      reasons.push(...v.riskItems.filter((z) => z.w > 0).map((z) => `✗ ${z.text}`), ...v.riskItems.filter((z) => z.w === 0).map((z) => `⚠ ${z.text}`));
      return { ...stockOf(r, { kind, reasons }), ...m, veto: v, dirBonus: bonus, daysSinceZT: days };
    })
    .sort((a, b) => (b.volPct ?? 0) - (a.volPct ?? 0));
  const rzGated = gateRows(ruanzhuanqiang);
  ruanzhuanqiang = rzGated.safe.concat(rzGated.warned);   // 避雷：仅剔除 pass，保留 warn
  ruanzhuanqiang = ruanzhuanqiang.slice(0, 6);

  // ============ 3) 一字防坑 ============
  const oneWordDead = oneWord
    .filter((r) => (r.volRatio ?? 0) < 0.01)
    .map((r) => stockOf(r, { kind: '死一字', reasons: [`涨停价成交仅 ${yi(r.amount)} 亿`, '撮合量极小 = 买不进，挂单只会占资金'] }))
    .slice(0, 8);
  const oneWordOpen = oneWord
    .filter((r) => (r.volRatio ?? 0) >= 0.01)
    .map((r) => stockOf(r, { reasons: [`开板一字：涨停价成交 ${yi(r.amount)} 亿`, `竞价量强度 ${pct(r.volRatio)}%`, '抛压释放中，看回封机会'] }))
    .sort((a, b) => (b.volPct ?? 0) - (a.volPct ?? 0))
    .slice(0, 6);

  // ============ 4) 竞价弱于预期 ============
  const weakExpect = weak
    .filter((r) => (r.gap ?? 99) < 1)
    .map((r) => stockOf(r, {
      kind: r.gap < 0 ? '低开' : '高开不足',
      reasons: [
        r.lianban ? `昨日 ${r.lianban} 板` : (zbSet.has(r.code) ? '昨日炸板股' : '昨日强势股'),
        r.gap < 0 ? `竞价低开 ${(+r.gap).toFixed(1)}%` : `高开仅 ${(+r.gap).toFixed(1)}%`,
        '低于预期 -> 当日剔除不看',
      ],
    }))
    .sort((a, b) => (a.gap ?? 0) - (b.gap ?? 0))
    .slice(0, 10);

  // 汇总划叉统计（供前端标题展示）
  const allPicks = [...qiangchou, ...ruanzhuanqiang];
  const crossCount = allPicks.filter((s) => s.veto.cross).length;

  return {
    live,
    mode: auction?.mode || 'preview',
    gate: { ...GATE, note: `同题材方向强度只做前${GATE.topDirRank}强；同板块只留龙一；跨组不重复；划叉口径与竞价结论一致` },
    crossCount,
    groups: {
      qiangchou: {
        key: 'qiangchou', name: '高开抢筹', tone: 'up',
        rule: `热点题材(方向强度前${GATE.topDirRank}强) + 高开 2%~7% + 竞价量强度>=3% + 竞价金额>=2000万 + 同板块只留龙一`,
        action: '开盘直接竞价买入，赌当日加速',
        stocks: qiangchou,
      },
      ruanzhuanqiang: {
        key: 'ruanzhuanqiang', name: '弱转强', tone: 'accent',
        rule: `昨日烂板/炸板股，今日竞价高开>=2% 且带量（量强度>=1%）+ 断板<=${GATE.fanbaoMaxDays}天反包 + 昨日承接强`,
        action: '分歧转一致的经典买点，溢价率高',
        stocks: ruanzhuanqiang,
      },
      oneWord: {
        key: 'oneWord', name: '一字防坑', tone: 'warn',
        rule: '一字板买不进；开板一字（涨停价大量成交）才有关注价值',
        action: '别挂一字单占资金；开板一字看回封',
        dead: oneWordDead, open: oneWordOpen,
        stocks: [...oneWordOpen, ...oneWordDead],
      },
      weakExpect: {
        key: 'weakExpect', name: '竞价弱于预期', tone: 'down',
        rule: '昨日强势股竞价低开 / 高开不足 1%',
        action: '直接从自选剔除，当日不看',
        stocks: weakExpect,
      },
    },
    note: live
      ? `战法分组基于 9:15-9:25 实时竞价：量强度=竞价量/5日均量（>=3% 为抢筹线）。已叠加同题材方向强度闸门 + 同板块龙一排重 + 竞价结论划叉；X=不能进。`
      : '预演模式（非竞价时段）：战法分组以 9:15-9:25 实时竞价为准，盘前请迟些再看。',
  };
}