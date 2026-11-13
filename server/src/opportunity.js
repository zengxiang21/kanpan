// 今日机会榜：把「昨日复盘主线 × 今日竞价验证 × 首板优选/连板候选/竞价强票」
// 合并成一张按机会分排序的榜单——盘前/竞价一屏选出最强势、有机会的票，
// 不用在复盘页、竞价雷达、市场扫描、操作手册之间来回跳。
//
// 机会分 = 基础分（首板/连板质量）+ 主线加成（昨日复盘 go 方向）+ 竞价验证
//         （方向强度 + 个股高开档位）+ 环境/周期加成
import { resolveYesterdayPlan } from './reviewfinal.js';
import { classifyPick } from './emotiontype.js';
import { buildLianbanPicks } from './lianban.js';
import { buildFirstBanPicks } from './firstban.js';
import { buildDirectionBridge, resolveDirection, BRIDGE_NOTE } from './directionkey.js';
import { buildDecision } from './decision.js';
import { gateRows } from './riskgate.js';
import { getPlanCache } from './plancache.js';
import { scanAll } from './scan.js';

// 输出条数：机会榜是「一屏选票」，宁缺毋滥。历史上 8 只一屏放不下且稀释注意力，
// 2026-11-11 按用户要求收紧到 3 只（与首板优选 3 方向 × 3 只、竞价结论口径一致）；
// 完整候选数通过 totalCandidates 透出，前端显示「候选 N 只 · 取前 3」。
const TOP_N = 3;

/** 买入提示：按竞价高开档位 + 板数给可执行动作。
 *  freeze 时全站决策禁止出手，改为观察提示，绝不下达买入/仓位/止损指令；
 *  cool 时只给低吸口径，不下打板/追高指令。 */
function buyHint(c, decision) {
  if (!decision.allowBuy) {
    return { buy: `观察池 · 全站决策【${decision.action}】，今日不执行买入`, position: null, stop: null, observeOnly: true };
  }
  if (decision.buyStyle === 'lowonly') {
    return { buy: '只看低吸：强势股缩量回踩分时均价企稳再接，不打板/不追高', position: decision.maxPosition, stop: '破分时均价即走', lowOnly: true };
  }
  const pos = decision.maxPosition;
  if (c.auctionGap != null && c.auctionGap >= 7) {
    return { buy: '竞价一字：排队意义不大，看 10 点前开板回封，不开不碰', position: '0-1 成', stop: '开板不回封即走' };
  }
  if ((c.lianban || 1) >= 3) {
    return { buy: '高位板只低吸：分时均价 -2% 限价，不打板', position: pos, stop: '-5% 或破 MA5' };
  }
  if (c.auctionGap != null && c.auctionGap >= 2) {
    return { buy: '竞价/开盘回踩分时均价 -1% 限价，不市价追', position: pos, stop: '-3% 或跌破分时均价 10 分钟' };
  }
  if (c.auctionGap != null && c.auctionGap < 0) {
    return { buy: '低开分歧：站上分时均价且量比 >2 再低吸', position: pos, stop: '破分时均价即走' };
  }
  return { buy: '竞价后验证：高开 2-5% 承接健康再上，一字不追', position: pos, stop: '-3% 或破分时均价' };
}

/**
 * 今日机会榜
 * @param {object} state 服务端 state
 * @param {object} auction 竞价雷达结果（rows/directions/mode），可为空
 */
export function buildOpportunity(state, auction) {
  // 1) 昨日复盘主线（go 方向 + 分数 + 理由）
  // P0-B：昨日主线必须来自 T-1 定稿复盘，不再用 T 日实时盘面冒充。
  const anchor = resolveYesterdayPlan(state);
  const plan = anchor.plan;
  const goDirs = new Map((plan?.directions?.go || []).map((g) => [g.direction, g]));

  // 2) 今日竞价验证
  const aDirs = auction?.directions || [];
  const rowsByCode = new Map((auction?.rows || []).map((r) => [String(r.code), r]));
  // 复盘方向（细分名）与竞价方向（门类名）是两套分类，按字符串永远匹配不上。
  // 这里按同批涨停股的两套标签共现建立桥接，详见 directionkey.js。
  const { co, detail, paired, total } = buildDirectionBridge(state);

  // 3) 候选池：首板优选 + 连板候选 + 竞价强票（按 code 合并去重）
  const cands = new Map();
  const add = (code, name, direction, base, source, reasons, lianban) => {
    const k = String(code);
    const c = cands.get(k) || { code: k, name, direction, baseScore: 0, sources: [], reasons: [], lianban: lianban || 1 };
    c.baseScore = Math.max(c.baseScore, base || 0);
    if (!c.sources.includes(source)) c.sources.push(source);
    // 基础理由只留 3 条，把位置让给「主线/竞价验证/高开档位」等机会上下文
    for (const r of (reasons || []).slice(0, 3)) if (c.reasons.length < 3 && !c.reasons.includes(r)) c.reasons.push(r);
    if ((lianban || 1) > (c.lianban || 1)) c.lianban = lianban;
    cands.set(k, c);
  };

  try {
    const fb = buildFirstBanPicks(state);
    for (const x of [...(fb.top || []), ...(fb.all || [])]) {
      add(x.code, x.name, x.industry, x.score, '首板优选', x.reasons, 1);
    }
  } catch { /* 首板数据异常不阻塞榜单 */ }
  try {
    const lb = buildLianbanPicks(state);
    for (const x of [...(lb.oneToTwo || []), ...(lb.highPos || [])]) {
      add(x.code, x.name, x.industry, x.score, x.kind || '连板候选', x.parts || x.reasons || [], x.lianban);
    }
  } catch { /* 连板数据异常不阻塞榜单 */ }
  // 竞价强票：始终参与合并（与首板/连板同票时叠加来源与竞价数据，不覆盖基础分）
  for (const r of auction?.rows || []) {
    add(r.code, r.name, r.direction, 50, '竞价强票', [`竞价高开 ${r.gap != null ? (+r.gap).toFixed(1) : '—'}%`], r.lianban);
  }

  // 形态选股：把 /api/scan 的五种形态（放量突破/缩量回踩/沿着均线小阳/堆量/起爆点）并入候选池。
  // 这些票已经过「量价形态 + 评分」筛选；进入机会榜后再按「昨日主线方向 + 今日竞价验证 + 高开档位」加分，
  // 即「根据竞价结果筛选可操作票」。复用 plancache 的 60 秒扫描缓存，避免每次 10 秒轮询都全市场重扫。
  try {
    const cached = getPlanCache();
    const scan = cached?.scan || (state.marketSweep ? scanAll(state.marketSweep) : null);
    if (scan) {
      const META = {
        fangliang: { label: '放量突破', base: 40 },
        huita: { label: '缩量回踩', base: 38 },
        maClimb: { label: '沿着均线小阳', base: 36 },
        duiliang: { label: '堆量·持续放量平台', base: 44 },
        duiliangEarly: { label: '刚开始堆量·起爆点', base: 42 },
      };
      for (const [key, m] of Object.entries(META)) {
        for (const x of scan[key] || []) {
          add(
            x.code, x.name, x.direction || null, m.base,
            `形态·${m.label}`,
            [`形态选股「${m.label}」评分 ${x.score ?? '-'}${x.turnover != null ? ` · 换手${x.turnover.toFixed(1)}%` : ''}${x.volTimes != null ? ` · 量能${x.volTimes}×` : ''}`],
            x.lianban,
          );
        }
      }
    }
  } catch { /* 形态扫描异常不阻塞榜单 */ }

  // 4) 综合机会分（机会上下文理由优先展示，基础理由兜底）
  // 档位与出手许可一律取自全站唯一决策引擎，避免候选票给出与结论相反的买入指令。
  const decision = buildDecision(state);
  const envLevel = decision.level;
  const cycle = decision.cycle || state?.tick?.cycleStage || null;
  const list = [...cands.values()].map((c) => {
    let score = c.baseScore;
    const ctxReasons = [];
    let verified = false;

    const go = goDirs.get(c.direction);
    if (go) { score += 20; ctxReasons.push(`昨日复盘主线「${c.direction}」（方向分 ${go.score}）`); }

    const hit = resolveDirection(c.direction, co, aDirs);
    if (hit) {
      const ad = hit.dir;
      verified = true;
      const rank = aDirs.indexOf(ad) + 1;
      score += Math.min(15, Math.round(ad.strength / 30));
      const via = hit.via === 'bridge' ? `（方向桥接「${hit.long}」· 共现 ${hit.hits} 只）` : '';
      ctxReasons.push(`竞价验证：${ad.count} 只 · 强度 ${ad.strength}（第 ${rank} 强方向）${via}`);
    }

    const r = rowsByCode.get(c.code);
    if (r?.gap != null && Number.isFinite(+r.gap)) {
      c.auctionGap = +r.gap;
      if (c.auctionGap >= 7) { score -= 12; ctxReasons.push(`竞价高开 ${c.auctionGap.toFixed(1)}% 一字，买不进`); }
      else if (c.auctionGap >= 2) { score += 15; ctxReasons.push(`竞价高开 ${c.auctionGap.toFixed(1)}% 承接健康`); }
      else if (c.auctionGap >= 0) { score += 5; }
    }

    if (envLevel === 'hot') score += 10;
    else if (envLevel === 'warm') score += 6;
    if (cycle === '发酵' || cycle === '高潮') score += 8;

    return {
      code: c.code, name: c.name, direction: c.direction,
      lianban: c.lianban || 1,
      sources: c.sources,
      baseScore: c.baseScore,
      auctionGap: c.auctionGap ?? null,
      verified,
      emotionType: classifyPick({ ...c, verified }).type,
      score: Math.max(0, Math.round(score)),
      reasons: [...ctxReasons, ...c.reasons].slice(0, 5),
      buy: buyHint(c, decision),
      observeOnly: !decision.allowBuy,
    };
  });

  // 统一避雷：ST/退市/业绩暴雷/新闻严重风险 直接出局（warn 的保留但标注）
  const gated = gateRows(list);
  const list2 = gated.safe.concat(gated.warned);
  list2.sort((a, b) => b.score - a.score);

  return {
    ok: list.length > 0,
    mode: auction?.mode || 'preview',
    list: list2.slice(0, TOP_N),
    totalCandidates: list2.length,
    topN: TOP_N,
    planDirs: (plan?.directions?.go || []).slice(0, 3).map((g) => {
      const hit = resolveDirection(g.direction, co, aDirs);
      return {
        direction: g.direction, score: g.score,
        reasons: (g.reasons || []).slice(0, 2),
        // 前端「昨日主线 × 今日竞价验证」直接读这里，不再自己做字符串匹配
        verification: hit ? {
          verified: true, via: hit.via, bridgedTo: hit.long || null,
          hits: hit.hits || null, count: hit.dir.count, strength: hit.dir.strength,
          rank: aDirs.indexOf(hit.dir) + 1,
        } : { verified: false },
      };
    }),
    auctionDirs: aDirs.slice(0, 3).map((d) => ({ direction: d.direction, count: d.count, strength: d.strength, avgGap: d.avgGap })),
    reviewAnchor: { ...anchor.anchor, note: anchor.note, liveFallback: anchor.liveFallback },
    directionBridge: { note: BRIDGE_NOTE, paired, total, detail },
    env: { level: envLevel, cycle },
    decision: {
      score: decision.score ?? null,
      level: decision.level, action: decision.action, maxPosition: decision.maxPosition,
      allowBuy: decision.allowBuy, vetoes: decision.vetoes, headline: decision.headline,
    },
    note: list.length
      ? `机会分 = 基础分（首板/连板质量）+ 主线加成（昨日复盘 go 方向 +20）+ 竞价验证（方向强度 + 高开档位）+ 环境周期加成。${auction?.mode === 'auction' ? '竞价实时口径。' : '盘前预演口径：竞价 9:25 定稿后自动替换为真实高开与方向强度。'}${decision.allowBuy ? `全站决策【${decision.action}】，单票不超过 ${decision.maxPosition}。` : `全站决策【${decision.action}】：本榜为观察池，不下达买入指令。`}打板有炸板风险。`
      : '暂无候选（等涨停池/竞价数据；交易日 9:15 后竞价候选进入榜单）',
  };
}
