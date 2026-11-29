// ---------- E1 复盘深度：题材生命周期 / 炸板归因 / 明日主线推演 ----------
import { buildVolRatioMap, volMetricOf, volFields } from './volmetrics.js';

// 辅助：提取个股Concept概念标签（优先 kplTags 开盘啦题材标签，其次 themes 词库匹配），
// 当某一跨行业大题材（如"机器人"/"AI算力"/"华为链"）今日涨停 >= 3 家且超过其单一东财二级行业家数时，
// 支持以概念题材聚合主线，避免跨行业主线被拆碎。
function extractConceptTags(z) {
  const tags = [];
  if (Array.isArray(z?.kplTags)) tags.push(...z.kplTags);
  else if (typeof z?.kplTags === 'string' && z.kplTags) tags.push(...z.kplTags.split(/[、,，/ ]+/).filter(Boolean));
  if (Array.isArray(z?.themes)) tags.push(...z.themes);
  return [...new Set(tags.map((t) => String(t).trim()).filter((t) => t.length >= 2 && t !== '其他'))];
}

// 题材生命周期：按"涨停家数 + 最高板 + 平均连板 + 炸板数 + 龙头是否断板"判定
// 每个题材独立判定，而不是全市场一个阶段——这才是复盘要看的"哪个方向在哪个阶段"
export function themeLifecycle(zt, zb, prevZt) {
  const prevSet = new Set((prevZt || []).map((z) => z.code));
  const byInd = new Map();
  const ensure = (k) => {
    if (!byInd.has(k)) byInd.set(k, { industry: k, zt: [], zb: [] });
    return byInd.get(k);
  };
  for (const z of zt) ensure(z.industry || '其他').zt.push(z);
  for (const z of zb) ensure(z.industry || '其他').zb.push(z);
  // 昨日涨停的题材也要进 map：今天 0 涨停 0 炸板 = 整个方向退潮，
  // 这正是复盘最需要提示的情况，不能因为今天没数据就漏掉
  for (const p of prevZt || []) ensure(p.industry || '其他');

  // 跨行业概念题材聚合：若某概念标签（如 AI算力 / 机器人 / 固态电池）在涨停池中命中 >= 3 只且跨 >= 2 个行业，加入生命周期与主线推演
  const conceptMap = new Map();
  for (const z of zt) {
    for (const tag of extractConceptTags(z)) {
      if (byInd.has(tag)) continue; // 与行业同名不重复计
      if (!conceptMap.has(tag)) conceptMap.set(tag, { zt: [], zb: [], inds: new Set() });
      const cg = conceptMap.get(tag);
      cg.zt.push(z);
      if (z.industry) cg.inds.add(z.industry);
    }
  }
  for (const z of zb) {
    for (const tag of extractConceptTags(z)) {
      if (conceptMap.has(tag)) conceptMap.get(tag).zb.push(z);
    }
  }
  for (const [tag, cg] of conceptMap) {
    if (cg.zt.length >= 3 && cg.inds.size >= 2) {
      const g = ensure(tag);
      g.zt = cg.zt;
      g.zb = cg.zb;
      g.isConcept = true;
    }
  }

  const todayZtCodes = new Set(zt.map((z) => z.code));
  const out = [];
  for (const [ind, g] of byInd) {
    const n = g.zt.length;
    const zhaN = g.zb.length;
    // 今日既无涨停也无炸板，且昨日该题材没涨停 → 完全无关，跳过
    // （昨日有涨停的必须保留：今天全断板 = 退潮，是复盘重点）
    if (n === 0 && zhaN === 0 && !(prevZt || []).some((p) => (p.industry || '其他') === ind)) continue;
    const heights = g.zt.map((z) => z.lianban || 1);
    const maxLb = heights.length ? Math.max(...heights) : 0;
    const avgLb = heights.length ? heights.reduce((a, b) => a + b, 0) / heights.length : 0;
    const sealTotal = g.zt.reduce((s, z) => s + (z.sealFund || 0), 0);
    // 龙头断板：昨日在该题材涨停、今日不在涨停池
    const broken = (prevZt || []).filter((p) => (p.industry || '其他') === ind && !todayZtCodes.has(p.code)).length;

    let phase, note;
    if (broken > 0 && n === 0) { phase = '退潮'; note = `昨日 ${broken} 只涨停今日全断板，方向走完`; }
    // 分歧优先于高潮：高位 + 炸板多 = 已经在分歧，不是顶点
    else if (zhaN >= 2 && maxLb >= 3) { phase = '分歧'; note = `${zhaN} 只炸板 + ${maxLb} 板高位，只做分歧转一致`; }
    // 高潮 = 高度 + 广度 + 封板质量好（炸板少）
    else if (maxLb >= 5 || (n >= 4 && maxLb >= 4)) { phase = '高潮'; note = `${n} 家涨停 + ${maxLb} 板高度，情绪顶点，持有为主`; }
    else if (n >= 3 && maxLb >= 2) { phase = '发酵'; note = `${n} 家涨停梯队完整，可打龙头与跟风`; }
    else if (n >= 1) { phase = '启动'; note = `${n} 家涨停试盘，控制仓位参与`; }
    else { phase = '分歧'; note = `${zhaN} 只炸板但无涨停接力，方向存疑`; }

    out.push({
      industry: ind,
      phase,
      note,
      ztCount: n,
      zhaCount: zhaN,
      maxLianban: maxLb,
      avgLianban: +avgLb.toFixed(1),
      sealFund: +(sealTotal / 1e8).toFixed(2),
      broken,
      top: g.zt.slice().sort((a, b) => (b.lianban || 1) - (a.lianban || 1))[0]?.name || null,
    });
  }
  // 排序：先按阶段（高潮→分歧→发酵→启动→退潮），同阶段内按"有涨停的在前"，
  // 再按涨停家数 / 最高板。否则一堆 0 涨停 1 炸板的杂音题材会排在真正的主线前面。
  const order = { 高潮: 0, 分歧: 1, 发酵: 2, 启动: 3, 退潮: 4 };
  return out.sort((a, b) =>
    order[a.phase] - order[b.phase] ||
    (b.ztCount > 0 ? 1 : 0) - (a.ztCount > 0 ? 1 : 0) ||
    b.ztCount - a.ztCount ||
    b.maxLianban - a.maxLianban ||
    b.sealFund - a.sealFund);
}

// 炸板归因：把炸板池按成因分类，复盘时才知道是"龙头正常分歧"还是"方向性退潮"
function zhaAttribution(zb, zt) {
  const ztIndustry = new Map();
  for (const z of zt) ztIndustry.set(z.industry || '其他', (ztIndustry.get(z.industry || '其他') || 0) + 1);
  // 同行业炸板家数，用于识别板块性退潮
  const zbIndustry = new Map();
  for (const z of zb) zbIndustry.set(z.industry || '其他', (zbIndustry.get(z.industry || '其他') || 0) + 1);

  const buckets = { highDivergence: [], sectorFade: [], weakSeal: [], trialPan: [], totalFail: [] };
  for (const z of zb) {
    const ind = z.industry || '其他';
    const zc = z.zhaCount || 0;
    const lb = z.lianban || 0;
    const early = /^09:(3\d|4\d|5\d)/.test(z.firstSeal || '');
    const row = { code: z.code, name: z.name, industry: ind, lianban: lb, zhaCount: zc, firstSeal: z.firstSeal, pct: z.pct != null ? +z.pct.toFixed(2) : null, turnover: z.turnover != null ? +z.turnover.toFixed(1) : null };

    if (lb >= 3) buckets.highDivergence.push({ ...row, why: `${lb} 板高位炸板${zc} 次，龙头正常分歧，看次日能否弱转强` });
    else if ((zbIndustry.get(ind) || 0) >= 2) buckets.sectorFade.push({ ...row, why: `${ind} 今日 ${zbIndustry.get(ind)} 只炸板，方向性退潮信号` });
    else if (zc >= 3) buckets.weakSeal.push({ ...row, why: `开板 ${zc} 次，封板意愿弱，资金不认` });
    else if (zc === 1 && early) buckets.trialPan.push({ ...row, why: '早盘首次封板后开板 1 次，偏试盘，次日可能回封' });
    else buckets.totalFail.push({ ...row, why: `开板 ${zc} 次后仅涨 ${row.pct}%，承接失败` });
  }

  const named = {
    highDivergence: { label: '高位分歧', desc: '3 板以上炸板，龙头正常换手，看次日弱转强' },
    sectorFade: { label: '板块退潮', desc: '同行业多只炸板，方向性问题，回避该板块' },
    weakSeal: { label: '封板意愿弱', desc: '反复开板，资金不认，次日不接力' },
    trialPan: { label: '试盘型', desc: '早盘一封即开、仅 1 次，次日可能回封，可留意' },
    totalFail: { label: '承接失败', desc: '开板后承接无力，资金出逃' },
  };
  return Object.fromEntries(
    Object.entries(buckets).map(([k, list]) => [k, { ...named[k], count: list.length, stocks: list }])
  );
}

// 明日主线推演：连板梯队 × 舆论词频 × 板块资金 三维交叉验证
export function mainlineForecast(themes, lifecycle, sentimentThemes, sectors, t, sectorLife) {
  const scores = new Map();
  const bump = (name, pts, why) => {
    if (!name) return;
    const k = String(name);
    const s = scores.get(k) || { direction: k, score: 0, reasons: [] };
    s.score += pts;
    if (why) s.reasons.push(why);
    scores.set(k, s);
  };

  // 1) 连板梯队：题材涨停家数 + 高度（权重最高，最硬的信号）
  for (const th of themes) {
    bump(th.industry, th.count * 3, `${th.count} 家涨停`);
    if (th.maxLianban) bump(th.industry, th.maxLianban * 4, `最高 ${th.maxLianban} 板`);
  }
  // 2) 生命周期阶段：高潮/发酵加分，退潮/分歧扣分
  for (const lc of lifecycle) {
    if (lc.phase === '高潮') bump(lc.industry, 12, '题材处于高潮');
    else if (lc.phase === '发酵') bump(lc.industry, 10, '题材处于发酵');
    else if (lc.phase === '启动') bump(lc.industry, 4, '题材启动');
    else if (lc.phase === '分歧') bump(lc.industry, -6, '题材分歧');
    else if (lc.phase === '退潮') bump(lc.industry, -15, '题材退潮');
  }
  // 3) 舆论词频（可选，无数据时跳过）
  for (const s of sentimentThemes || []) {
    bump(s.name, Math.min(10, (s.count || 1) * 2), `快讯词频 ${s.count} 次`);
  }
  // 4) 板块资金/涨幅（可选）
  for (const s of sectors || []) {
    if (s.pct != null && s.pct > 0) bump(s.name, Math.min(8, Math.round(s.pct)), `板块涨 ${s.pct.toFixed ? s.pct.toFixed(1) : s.pct}%`);
  }

  const ranked = [...scores.values()]
    .map((s) => ({ ...s, score: Math.round(s.score), reasons: [...new Set(s.reasons)] }))
    .sort((a, b) => b.score - a.score);

  // 只保留有真实涨停支撑的方向（纯舆论/纯涨幅的不算主线）
  const ztIndustries = new Set(themes.map((t2) => t2.industry));
  const solid = ranked.filter((r) => ztIndustries.has(r.direction));
  const hype = ranked.filter((r) => !ztIndustries.has(r.direction));

  // 5) 反包候选：近期持续活跃（连续上涨）但今日缩量回踩的板块，博弈明日反包
  //    数据来源：sectorLife.__full（全市场板块历史，含今日回踩的板块，而非仅 TOP25 上涨榜）
  const reboundCandidates = [];
  const full = sectorLife && sectorLife.__full;
  if (full && sectors && sectors.length) {
    const boardMap = new Map(sectors.map((s) => [s.name, s]));
    for (const [name, info] of Object.entries(full)) {
      if (info.risingDays < 2) continue;               // 必须近期持续上涨（资金持续聚焦）
      const board = boardMap.get(name);
      if (!board || board.pct == null) continue;
      const todayPct = board.pct;
      if (todayPct >= 0) continue;                     // 今日未回踩，不纳入反包候选
      // 缩量：今日成交额 < 近几日均量（老存档无 amount 则标记 unknown）
      let volShrink = 'unknown';
      const amts = (info.amounts || []).filter((a) => a && a.amount != null).map((a) => a.amount);
      if (amts.length >= 2) {
        const priorAmt = amts.slice(0, -1);
        const avg = priorAmt.reduce((a, b) => a + b, 0) / priorAmt.length;
        volShrink = board.amount != null && avg > 0 ? (board.amount < avg ? true : false) : 'unknown';
      }
      const reasons = [
        `近期连续 ${info.risingDays} 天上涨（持续活跃）`,
        `今日回踩 ${todayPct.toFixed(1)}%`,
      ];
      reasons.push(volShrink === true ? '量能较近期萎缩（缩量回踩）' : volShrink === false ? '量能未明显萎缩' : '量能数据不足（新跟踪）');
      const score = info.risingDays * 5 + (volShrink === true ? 8 : 0) - Math.min(6, Math.abs(todayPct));
      reboundCandidates.push({ direction: name, risingDays: info.risingDays, todayPct: +todayPct.toFixed(2), volShrink, score: Math.round(score), reasons });
    }
  }
  reboundCandidates.sort((a, b) => b.score - a.score);

  return {
    mainlines: solid.slice(0, 5),
    watchOnly: hype.slice(0, 5),
    reboundCandidates: reboundCandidates.slice(0, 5),
    note: solid.length
      ? `主线 = 有涨停梯队支撑的方向；"仅观察" = 只有舆论/涨幅、无涨停接力，不动手`
      : '今日无 2 板以上梯队，明日以观察为主',
  };
}


import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanAll, reflowScan } from './scan.js';
import { historyState } from './history.js';
import { getQuotes } from './em.js';
import { marketPhase } from './state.js';
import { cycleStage } from './emotion.js';
import { buildLeaderPool } from './leaderpool.js';
import { buildSectorLifecycle } from './sectorlife.js';
import { riskOf } from './riskgate.js';
import { yidongOf } from './yidong.js';
import { buildRiskCalendar } from './riskcalendar.js';
import { computeCyq, computeStockGene, buildBullBearCase } from './stockgene.js';
import { buildCrossBoardLeaders } from './crossboard.js';
import {
  computeMarketMicro,
  classifyEmotionPro,
  readFutuIntel,
  readMarginIntel,
  readLhbIntel,
  readHoldingsAndAccountGate,
  readRightTrackPicks,
  readCatalystIntel,
  buildDebateAndScenarios,
} from './review_intel.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIR = path.join(__dirname, '..', 'data', 'review');

// ---------- 明日应对方案 v3（三轨共振总定调 + 启动/透支高潮分型 + 5关排雷 + 多空对抗辩论 + 三情景If-Then剧本 + 双轨标的池） ----------
function buildTomorrowPlan({
  t, state, stage, stageDesc, emoPro, micro, futuIntel, marginIntel, lhbIntel,
  lifecycle, zhaAttr, forecast, leaders, themes, reflow, volCtx, roiStyle,
}) {
  const env = t.env;
  const st = leaders?.stats || {};
  const chiefBroken = !!st.chiefBroken;
  const heightChange = st.heightChange ?? 0;
  const gapThemes = st.gapThemes || [];
  const sweepByCode = volCtx?.sweepMap || new Map();
  const riskCalMap = buildRiskCalendar._cache?.data?.riskMap || {};
  const lhbByCode = lhbIntel?.byCode || new Map();

  // 持仓处置单 + 账户回撤风控闸门（先守后攻）
  const { positions: holdings, accountGate } = readHoldingsAndAccountGate(state, emoPro, futuIntel, riskCalMap, lhbByCode);
  const catalyst = readCatalystIntel();

  // ========== 一、三轨共振总定调（彻底消灭上下半屏打架 + 区分启动放量高潮 vs 高位透支高潮） ==========
  const reasons = [];
  const ztCnt = t.ztCount || 0;
  const premAvg = t.premium?.avg ?? null;
  const lowCycleBoom = ztCnt >= 40 && (premAvg == null || premAvg >= 1.5) && (env?.total ?? 0) >= 48 && forecast.mainlines.length > 0;
  const isHighLowSwitch = chiefBroken && stage !== '退潮' && stage !== '冰点' && emoPro.proKey !== 'fade' && lowCycleBoom;
  const futuBearHard = futuIntel && futuIntel.score <= -2;
  const futuBullStrong = futuIntel && futuIntel.score >= 2;

  let level, action, posHint, subTag, judgeLine;
  if (emoPro.proKey === 'fade' || (env && env.total < 30) || (chiefBroken && !isHighLowSwitch)) {
    level = 'freeze';
    action = '空仓观望';
    posHint = '总仓 0~1 成 · 严守防守，只看不做';
    subTag = '退潮熔断';
    judgeLine = '亏钱效应扩散或高度断板，管住手等情绪冰点出清与国家队/抄底信号。';
  } else if (emoPro.proKey === 'true_ice') {
    level = 'cool';
    action = '冰点备修复';
    posHint = '总仓 ≤2 成 · 明早看核按钮收敛后试错破冰首板/低吸';
    subTag = '冰点物极必反';
    judgeLine = '情绪已至真冰点，恐慌接近出清；绝不杀跌，明早 9:25 核验昨板溢价转正即按剧本 B 轻仓破冰。';
  } else if (emoPro.proKey === 'breakout_climax') {
    // 关键纠偏：启动放量高潮 ≠ 透支高潮！但若机构期指高置信偏空，则提示“不追早盘高开、等盘中分歧低吸”
    level = futuBearHard ? 'warm' : 'hot';
    action = futuBearHard ? '放量启动·分歧低吸' : '放量主升·去弱留强';
    posHint = futuBearHard
      ? '总仓 ≤5 成 · 单票 ≤2 成（忌早盘追高，等盘中分歧回踩低吸核心）'
      : '总仓 ≤6 成 · 单票 ≤2.5 成（分歧承接主线前排与容量中军）';
    subTag = futuBearHard ? '启动高潮 × 期指防回踩' : '启动放量高潮';
    judgeLine = futuBearHard
      ? `今日属调整出清后的放量启动高潮（历史次日延续率 60%~75%），但机构期指偏空(${futuIntel.score}分)提示早盘套保兑现压力大 → 严禁早盘无脑追高，把盘中分歧回踩当作核心低吸买点。`
      : '指数与情绪同步放量启动，主升延续概率高；坚持去弱留强、不追一字，聚焦主线前排换手与容量中军。';
  } else if (emoPro.proKey === 'exhaustion_climax') {
    level = 'cool';
    action = '高潮防分化';
    posHint = '总仓 ≤3 成 · 持仓逢高兑现为主，严禁追高接力高位板';
    subTag = emoPro.streak >= 2 ? '连续高潮极危' : '高位透支高潮';
    judgeLine = '短线情绪已处高位透支区，历史次日炸板率与跟风大面骤增 → 先兑现手里利润，新仓只做低位高低切或右轨 ETF 低吸。';
  } else if (isHighLowSwitch) {
    level = 'cool';
    action = '避高就低';
    posHint = '总仓 ≤3 成 · 只做低位发酵主线 1~2 板或首阴反包，严禁接力高位板';
    subTag = '老龙死·新龙生';
    judgeLine = '高标断板但低位赚钱效应尚强，进入新老周期高低切换，严格回避老高标补跌。';
  } else if (emoPro.proKey === 'fading_div') {
    level = 'cool';
    action = '缩仓防守';
    posHint = '总仓 ≤2 成 · 仅做强势股缩量回踩或 ETF 低吸，不打板';
    subTag = '退潮型弱分歧';
    judgeLine = '炸板增多且溢价转弱，接力胜率显著下滑，缩仓防守优先右轨 ETF/低吸。';
  } else if (emoPro.proKey === 'ferment' && (env?.total ?? 0) >= 70 && !futuBearHard) {
    level = 'hot';
    action = '顺势主攻';
    posHint = '总仓 ≤7 成 · 单票 ≤3 成，主攻主线龙头与低位补涨';
    subTag = '主升发酵期';
    judgeLine = '情绪处于健康的发酵主升中段、机构未现明显抛压，积极拥抱主线核心。';
  } else if ((env?.total ?? 0) >= 50) {
    level = 'warm';
    action = futuBearHard ? '控仓低吸' : '轻仓试错';
    posHint = futuBearHard ? '总仓 ≤3 成 · 期指偏空压制，只做分歧低吸不追高' : '总仓 ≤4~5 成 · 单票 ≤2 成，聚焦主线低位核心与首阴反包';
    subTag = emoPro.proStage;
    judgeLine = futuBearHard
      ? `盘面尚可但机构期指偏空(${futuIntel.score}分)，控制总仓 ≤3 成，买点后移至盘中分歧低吸。`
      : '震荡/良性分歧格局，去弱留强、以低位核心与回踩承接为主。';
  } else {
    level = 'cool';
    action = '只看低吸';
    posHint = '总仓 ≤2 成 · 仅做强势股缩量回踩低吸，不打板';
    subTag = emoPro.proStage;
    judgeLine = '环境偏弱，管住追高冲动，只做有安全垫的低吸或观望。';
  }

  // Minervini 账户回撤风控强制降一档
  if (accountGate?.active && level !== 'freeze') {
    if (level === 'hot') { level = 'warm'; posHint = '总仓 ≤3 成（已触发账户回撤减半红线）'; }
    else if (level === 'warm') { level = 'cool'; posHint = '总仓 ≤2 成（已触发账户回撤减半红线）'; }
    else { posHint = '总仓 ≤1 成（连亏风控：先稳住节奏）'; }
    reasons.push(accountGate.reason);
  }
  if (futuBullStrong && level === 'cool' && emoPro.proKey === 'true_ice') {
    reasons.push(`机构期指共振偏多(${futuIntel.tag}) + 冰点位置，增强次日修复胜率`);
  }

  reasons.unshift(`情绪分型【${emoPro.proStage}】· ${emoPro.quad.label}`);
  if (futuIntel) reasons.push(`机构期指：${futuIntel.tag}`);
  if (micro?.volPrice?.label) reasons.push(`量价：${micro.volPrice.label}${micro.medianPct != null ? `（全A中位数 ${micro.medianPct > 0 ? '+' : ''}${micro.medianPct}%）` : ''}`);
  if (t.premium) reasons.push(`昨日涨停溢价 ${t.premium.avg > 0 ? '+' : ''}${t.premium.avg}%（翻红率 ${t.premium.redRate}%）`);

  const topReasons = reasons.slice(0, 3);

  // 4 轨共振灯
  const lamps = [
    {
      k: '短线情绪',
      v: `${emoPro.proStage}`,
      sub: `${ztCnt}涨停 · 炸板${t.zhaRate != null ? Math.round(t.zhaRate * 100) + '%' : '—'}`,
      tone: emoPro.proTone,
    },
    {
      k: '机构期指(2年实测)',
      v: futuIntel ? `${futuIntel.score > 0 ? '+' : ''}${futuIntel.score}分 · ${futuIntel.level === 'bull' ? '偏多' : futuIntel.level === 'bear' ? '偏空防回踩' : '中性'}` : '待盘后更新',
      sub: futuIntel?.natflowAnchor ? `国家队:${futuIntel.natflowAnchor.label}` : (futuIntel?.styleLabel || '15:30后更新'),
      tone: futuIntel?.level === 'bull' ? 'up' : futuIntel?.level === 'bear' ? 'down' : 'muted',
    },
    {
      k: '指数×情绪象限',
      v: emoPro.quad.label,
      sub: micro?.volPrice?.label || '—',
      tone: emoPro.quad.tone,
    },
    {
      k: '近期最灵打法(ROI)',
      v: roiStyle?.bestLabel ? `${roiStyle.bestLabel} (${roiStyle.bestWinRate}%)` : '主线低位核心',
      sub: roiStyle?.preferStyle === 'etf_dip' ? '优先右轨ETF/低吸' : '双轨均衡配置',
      tone: roiStyle?.preferStyle === 'etf_dip' ? 'info' : 'up',
    },
  ];

  // ========== 二、方向：做哪个题材、回避哪个 ==========
  const avoidMap = new Map();
  for (const lc of lifecycle) {
    if (lc.phase === '退潮') avoidMap.set(lc.industry, { industry: lc.industry, why: `题材退潮（${lc.note}）` });
    else if (lc.phase === '分歧' && lc.zhaCount >= 2) avoidMap.set(lc.industry, { industry: lc.industry, why: `高位分歧（${lc.zhaCount} 只炸板）` });
  }
  for (const s of zhaAttr.sectorFade.stocks) {
    if (!avoidMap.has(s.industry)) avoidMap.set(s.industry, { industry: s.industry, why: '板块性炸板退潮' });
  }
  const avoid = [...avoidMap.values()].slice(0, 5);
  const avoidDirSet = new Set(avoid.map((a) => a.industry));

  const go = level === 'freeze'
    ? []
    : forecast.mainlines
        .filter((m) => !avoidDirSet.has(m.direction))
        .slice(0, 3)
        .map((m) => ({ direction: m.direction, score: m.score, reasons: m.reasons }));
  const watch = forecast.watchOnly.slice(0, 5).map((m) => ({ direction: m.direction, score: m.score }));
  const rebound = (forecast.reboundCandidates || []).slice(0, 4).map((m) => ({
    direction: m.direction, risingDays: m.risingDays, todayPct: m.todayPct,
    volShrink: m.volShrink, score: m.score, reasons: m.reasons,
  }));

  // ========== 三、5 关排雷 + 方向一致 + 红蓝对抗 → 双轨标的池 ==========
  const rawTargets = [];
  const avoidTargets = [];
  const seenCodes = new Set();
  const vf = (code) => volFields(volMetricOf(code, volCtx || {}), null);

  const enrichAndPush = (item, forceAvoid = false) => {
    if (!item?.code || seenCodes.has(item.code)) return;
    const code = String(item.code);
    const sw = sweepByCode.get(code);
    // 关1：全站硬排雷（ST/退市/业绩暴雷/新闻严重风险直接剔除，绝不入买池）
    const rg = riskOf({ code, name: item.name, isST: sw?.isST });
    if (rg.pass) return;
    seenCodes.add(code);

    // 关2：监管严重异动红线（已触发或临近红线的高标 → 自动降级为情绪风向标，不接力）
    const yd = yidongOf(code, sw?.pct ?? null, sw?.price ?? null);
    const yidongDanger = !!(yd && (yd.triggered || yd.near));

    // 关3：方向一致铁律（所属行业在「回避雷区」里 → 绝不进买池，自动移入风向标警示！）
    const dirConflict = !!(item.industry && avoidDirSet.has(item.industry));

    // 关4：雷/利好日历 + 龙虎榜席位结构 + CYQ 筹码 + 股性红蓝对抗
    const rc = riskCalMap[code] || null;
    const lhb = lhbByCode.get(code) || null;
    const cyq = computeCyq(code, sw?.price ?? null, sw?.floatCap ?? null);
    const gene = computeStockGene(code);
    const bb = buildBullBearCase(
      { code, name: item.name, lianban: item.lianban || 1, direction: item.industry, reasons: [item.why].filter(Boolean) },
      cyq,
      gene,
      { vetoRisks: [...(rc?.bad ? [`风险日历：${rc.label}`] : []), ...(lhb?.risk ? [lhb.risk] : [])] }
    );
    if (lhb?.bull) bb.bullCase = [lhb.bull, ...(bb.bullCase || [])].slice(0, 2);

    const ztHit = (state?.pools?.zt || []).find((z) => String(z.code) === code);
    const enriched = {
      ...item,
      sealFundYi: ztHit?.sealFund ? +(ztHit.sealFund / 1e8).toFixed(2) : null,
      firstSeal: ztHit?.firstSeal || null,
      yidongLabel: yidongDanger ? (yd.label || '临近严重异动') : null,
      riskLabel: rc?.bad ? rc.label : null,
      lhbTag: lhb?.tag || null,
      lhbTone: lhb?.tone || null,
      cyq: cyq ? { winnerPct: cyq.winnerPct, overheadTrapPct: cyq.overheadTrapPct, chipLabel: cyq.chipLabel } : null,
      gene: gene ? { sealSuccessRate: gene.sealSuccessRate, avgNextOpenPremium: gene.avgNextOpenPremium } : null,
      bullCase: bb.bullCase,
      bearCase: bb.bearCase,
    };

    const highBoardRisk = (emoPro.proKey === 'exhaustion_climax' || isHighLowSwitch) && (item.lianban || 0) >= 3;
    const shouldAvoid = forceAvoid || level === 'freeze' || item.nextDay?.level === 'avoid' || yidongDanger || dirConflict || highBoardRisk || (lhb?.lasaBuy >= 2 && lhb?.instBuy === 0);

    if (shouldAvoid) {
      const avoidWhy = dirConflict
        ? `所属【${item.industry}】已在回避雷区，仅作情绪风向标，不接力`
        : yidongDanger
          ? `触及/临近监管严重异动红线（${yd.label || '重点监控'}），防停牌与核按钮`
          : (lhb?.lasaBuy >= 2 && lhb?.instBuy === 0)
            ? `龙虎榜拉萨天团接盘(${lhb.lasaBuy}席)，防次日负溢价`
            : (item.brief || '高位风向标，不盲目接力');
      avoidTargets.push({ ...enriched, brief: avoidWhy });
    } else {
      rawTargets.push(enriched);
    }
  };

  // 先处理高标总龙/卡位龙（经过 5 关，若踩雷/异动/行业回避自动归入风向标警示）
  const kawci = leaders?.chief?.find((c) => c.isKawci);
  if (kawci) {
    enrichAndPush({
      code: kawci.code, name: kawci.name, role: '卡位总龙',
      lianban: kawci.lianban, quality: kawci.quality, industry: kawci.industry,
      sealRatio: kawci.sealRatio, nextDay: kawci.nextDay,
      brief: kawci.nextDay?.text || '高开带量看分歧承接，冲高不封兑现',
      ...vf(kawci.code),
      why: `全场最高 ${kawci.lianban} 板中质量分最高（${kawci.quality}）`,
    }, isHighLowSwitch || emoPro.proKey === 'exhaustion_climax');
  }
  for (const c of leaders?.chief || []) {
    if (c.isKawci) continue;
    enrichAndPush({
      code: c.code, name: c.name, role: '高位总龙',
      lianban: c.lianban, quality: c.quality, industry: c.industry,
      sealRatio: c.sealRatio, nextDay: c.nextDay,
      brief: c.nextDay?.text || '高位参考风向标，严禁盲目接力',
      ...vf(c.code),
      why: `${c.lianban} 板质量分 ${c.quality}${c.sealRatio != null ? `（封流比 ${c.sealRatio}%）` : ''}`,
    }, true); // 非卡位总龙一律先放风向标警示，防高位接盘
  }

  // 主线低位核心（发酵/高潮主线的 2 板核心 + 1 板套利）
  const mainSet = new Set(go.map((g) => g.direction));
  for (const lc of lifecycle) {
    if (!mainSet.has(lc.industry)) continue;
    if (lc.phase !== '发酵' && lc.phase !== '高潮' && lc.phase !== '启动') continue;
    const thStocks = themes.find((th) => th.industry === lc.industry)?.stocks || [];
    const twoBoard = thStocks
      .filter((s) => (s.lianban || 1) === 2)
      .sort((a, b) => (b.sealFund || 0) - (a.sealFund || 0))[0];
    if (twoBoard) {
      enrichAndPush({
        code: twoBoard.code, name: twoBoard.name, role: '主线核心(2板)',
        lianban: 2, quality: null, industry: lc.industry, sealRatio: null,
        nextDay: { level: 'chase', text: '主线2板换手核心：明早忌大幅高开追高，等 2%~5% 带量弱转强或回踩均价承接' },
        brief: '主线2板核心：竞价高开 2%~5% 带量看承接，跌破分时均价放弃',
        ...vf(twoBoard.code),
        why: `${lc.industry}（${lc.ztCount}家涨停·${lc.phase}）低位 2 板领涨核心`,
      }, false);
    }
    const oneBoard = thStocks
      .filter((s) => (s.lianban || 1) === 1)
      .sort((a, b) => (b.sealFund || 0) - (a.sealFund || 0))[0];
    if (oneBoard && rawTargets.length < 3) {
      enrichAndPush({
        code: oneBoard.code, name: oneBoard.name, role: '主线首板(套利)',
        lianban: 1, quality: null, industry: lc.industry, sealRatio: null,
        nextDay: { level: 'chase', text: '低位首板套利：竞价高开带量回踩均价低吸，冲高不封兑现一半' },
        brief: '低位首板套利：分歧回踩分时均价承接上车，不追一字',
        ...vf(oneBoard.code),
        why: `${lc.industry} 处于${lc.phase}，低位首板吃板块溢价`,
      }, false);
    }
  }

  // 提格战法：首阴反包 / 龙头回流（reflow）+ 同主线 20cm 弹性（crossboard）
  if (Array.isArray(reflow) && reflow.length && rawTargets.length < 3 && level !== 'freeze') {
    const rf = reflow.find((x) => !seenCodes.has(String(x.code)) && !riskOf(x).pass);
    if (rf) {
      enrichAndPush({
        code: String(rf.code), name: rf.name, role: '首阴反包/回流',
        lianban: 0, quality: rf.score ?? null, industry: rf.industry || '龙头回流',
        sealRatio: null,
        nextDay: { level: 'chase', text: '首阴/分歧回流战法：明早高开翻红带量弱转强或缩量回踩 MA5 企稳低吸' },
        brief: '首阴反包候选：弱转强站稳分时均价介入，跌破 MA5 放弃',
        ...vf(rf.code),
        why: (rf.reasons || []).slice(0, 2).join(' · ') || '前期强势股缩量首阴分歧，博弈次日反包',
      }, false);
    }
  }
  try {
    if (go.length && rawTargets.length < 3 && level !== 'freeze' && state?.marketSweep) {
      const cb = buildCrossBoardLeaders(state.marketSweep, go.map((g) => ({ direction: g.direction, strength: g.score, count: 3 })), 2);
      const best20 = cb?.[0]?.leaders?.[0];
      if (best20 && !seenCodes.has(String(best20.code))) {
        enrichAndPush({
          code: String(best20.code), name: best20.name, role: `主线${best20.board}弹性`,
          lianban: 0, quality: best20.leaderScore ?? null, industry: cb[0].direction,
          sealRatio: null,
          nextDay: { level: 'chase', text: `${best20.board}高弹性套利：不追早盘脉冲，等回踩分时均价缩量低吸` },
          brief: `${best20.board}高弹性龙头（今日 ${best20.pct > 0 ? '+' : ''}${best20.pct}% · ${best20.amountYi ?? '—'}亿）：回踩均价低吸`,
          ...vf(best20.code),
          why: `同主线【${cb[0].direction}】高弹性 ${best20.board} 领涨标的`,
        }, false);
      }
    }
  } catch { /* 跨板块可选增强，不阻塞 */ }

  // 数值化总仓天花板（0~8 成，供前端可视化仓位刻度尺使用）
  const posNumMatch = String(posHint || '').match(/(\d+(?:\.\d+)?)\s*成/);
  const posMax = level === 'freeze' ? 0 : (posNumMatch ? Math.min(10, Math.round(Number(posNumMatch[1]))) : (level === 'hot' ? 7 : level === 'warm' ? 5 : 3));

  // ========== 四、TradingAgents 多空对抗辩论 + 明日 A/B/C 三情景剧本 + 4 节点分时节奏 ==========
  const targets = rawTargets.slice(0, 3);
  const rightTrack = readRightTrackPicks(state, avoidDirSet, go, emoPro);

  const verdictObj = { level, action, posHint, posMax, subTag, judgeLine, reasons: topReasons, lamps };
  const { debate, scenarios, timeline } = buildDebateAndScenarios({
    verdict: verdictObj, emoPro, micro, futuIntel, marginIntel, accountGate, roiStyle, goDirs: go, leaders, catalyst,
  });

  // ========== 五、失败预案与风控红线（保留兼容 + 升级） ==========
  const contingency = [
    { trigger: '竞价高开但量比 < 3', action: '不参与，观察至 9:40', detail: '高开无量 = 虚假强势，站不上分时均价线绝不动手。' },
    { trigger: '打板后当日炸板', action: '无条件走，不留过夜', detail: '封单被砸穿必须当天处理，不留弱势票过夜。' },
    { trigger: '低吸后跌破入场价 -3% 或破 MA5', action: '硬止损，不摊平', detail: '做错立认，保护本金。' },
    { trigger: '盘中炸板率升破 35% 或跌停反超涨停', action: '全面降仓，只卖不买', detail: '盘中退潮实时信号，不等收盘确认。' },
    { trigger: '连亏 2 笔', action: '当日停手 + 次日仓位减半', detail: '防止情绪上头扩大回撤。' },
  ];
  if (chiefBroken) {
    contingency.unshift({ trigger: `总龙头（原 ${leaders.prevMaxLianban} 板）已断板`, action: '不接力高位，看低位新龙', detail: '高度真空期严防补跌。' });
  }
  if (go.length) {
    contingency.splice(1, 0, { trigger: `主线（${go.map((g) => g.direction).slice(0, 2).join('/')}）集体低开 >2%`, action: '放弃该方向，不接飞刀', detail: '主线低开说明资金撤离，直接切防守或右轨 ETF。' });
  }
  if (gapThemes.length) {
    contingency.push({ trigger: `题材断层（${gapThemes.slice(0, 2).join('/')} 缺中间板）`, action: '降级观察，不加仓', detail: '梯队不完整持续性差。' });
  }

  const risk = [
    `当前总仓天花板【${posHint}】`,
    '单票仓位不超总仓一半；绝不追一字板与临近严重异动高标',
    '先处置持仓、再看新开仓；打板炸板与破 -3% 无条件执行纪律',
    '不碰 ST / 业绩暴雷 / 退市整理期标的',
  ];

  return {
    verdict: verdictObj,
    directions: { go, avoid, watch, rebound },
    targets,
    avoidTargets: avoidTargets.slice(0, 4),
    rightTrack,
    holdings,
    accountGate,
    catalyst,
    debate,
    scenarios,
    timeline,
    contingency,
    risk,
    text: [
      ...topReasons.map((r) => `· ${r}`),
      `→ 明日定性：${action}（${posHint}）`,
      ...(go.length ? [`· 主线方向：${go.map((g) => g.direction).join('、')}`] : []),
      ...(avoid.length ? [`· 回避方向：${avoid.map((a) => a.industry).join('、')}`] : []),
      ...risk,
    ],
  };
}

let reviewMemCache = { key: null, at: 0, data: null };

export function buildReview(state, phase, opts = {}) {
  const t = state.tick || {};
  const cacheKey = `${state.tradingDay || ''}|${phase || ''}|${t.updatedAt || ''}|${state.pools?.zt?.length || 0}|${opts.roiStyle?.bestLabel || ''}`;
  if (!opts.noCache && reviewMemCache.key === cacheKey && Date.now() - reviewMemCache.at < 30_000 && reviewMemCache.data) {
    return reviewMemCache.data;
  }
  const pools = state.pools;
  const sweep = state.marketSweep;

  // 读取近 2 份历史复盘（严格 < tradingDay）用于成交额环比兜底与连续高潮/出清判定
  const curDay = String(state.tradingDay || '');
  const prevDates = reviewDates().filter((d) => !curDay || d < curDay).slice(0, 2);
  const recentReviews = prevDates.map((d) => reviewByDate(d)).filter(Boolean);
  const prevReview = recentReviews[0] || null;

  // 题材热度：按涨停池行业 + 跨行业主流概念标签（>=3只涨停且跨>=2个行业）双轨分组
  const themeMap = new Map();
  for (const z of pools.zt || []) {
    const key = z.industry || '其他';
    if (!themeMap.has(key)) themeMap.set(key, { industry: key, count: 0, stocks: [], sealFund: 0 });
    const g = themeMap.get(key);
    g.count++;
    g.sealFund += z.sealFund || 0;
    g.stocks.push({ name: z.name, code: z.code, lianban: z.lianban || 1, sealFund: z.sealFund || 0 });
  }
  const conceptHot = new Map();
  for (const z of pools.zt || []) {
    for (const tag of extractConceptTags(z)) {
      if (themeMap.has(tag)) continue;
      if (!conceptHot.has(tag)) conceptHot.set(tag, { industry: tag, isConcept: true, count: 0, stocks: [], sealFund: 0, inds: new Set() });
      const cg = conceptHot.get(tag);
      cg.count++;
      cg.sealFund += z.sealFund || 0;
      if (z.industry) cg.inds.add(z.industry);
      cg.stocks.push({ name: z.name, code: z.code, lianban: z.lianban || 1, sealFund: z.sealFund || 0 });
    }
  }
  for (const [tag, cg] of conceptHot) {
    if (cg.count >= 3 && cg.inds.size >= 2) {
      delete cg.inds;
      themeMap.set(tag, cg);
    }
  }
  const themes = [...themeMap.values()]
    .map((g) => ({
      ...g,
      maxLianban: g.stocks.reduce((m, s) => Math.max(m, s.lianban || 1), 0),
      stocks: g.stocks.sort((a, b) => b.lianban - a.lianban),
      top: g.stocks[0]?.name,
    }))
    .sort((a, b) => b.count - a.count || b.sealFund - a.sealFund)
    .slice(0, 15);

  // 连板梯队
  const ladder = [];
  for (const z of [...(pools.zt || [])].sort((a, b) => (b.lianban || 1) - (a.lianban || 1))) {
    const h = z.lianban || 1;
    let row = ladder.find((x) => x.height === h);
    if (!row) { row = { height: h, stocks: [] }; ladder.push(row); }
    row.stocks.push({ name: z.name, code: z.code, firstSeal: z.firstSeal, sealFund: z.sealFund });
  }
  ladder.sort((a, b) => b.height - a.height);

  // 明日关注：扫描器结果
  const base = sweep ? scanAll(sweep, { phase }) : null;
  const reflow = sweep ? reflowScan(sweep, pools, phase) : [];
  const watchTomorrow = {
    fangliang: (base?.fangliang || []).slice(0, 6),
    huita: (base?.huita || []).slice(0, 6),
    maClimb: (base?.maClimb || []).slice(0, 6),
    reflow: reflow.slice(0, 6),
  };

  const { stage, desc: stageDesc } = cycleStage({
    ztCount: t.ztCount || 0, dtCount: t.dtCount || 0,
    zhaRate: t.zhaRate, maxLianban: t.maxLianban || 0,
    premium: t.premium,
  });

  // ---------- 全景情报聚合（全部纯本地同步秒算，零外网阻塞） ----------
  const micro = computeMarketMicro(state, prevReview);
  const emoPro = classifyEmotionPro({ t, stage, stageDesc, micro, tradingDay: curDay, recentReviews });
  const futuIntel = readFutuIntel(state);
  const marginIntel = readMarginIntel();
  const lhbIntel = readLhbIntel();

  // ---------- E1 深度复盘 ----------
  const lifecycle = themeLifecycle(pools.zt || [], pools.zb || [], pools.prevZt || []);
  const zhaAttr = zhaAttribution(pools.zb || [], pools.zt || []);
  const sectorLife = buildSectorLifecycle();
  const forecast = mainlineForecast(
    themes, lifecycle,
    state.sentiment?.themes || null,
    state.sectors || null,
    t,
    sectorLife,
  );

  // ---------- 明日应对方案 v3 ----------
  const leaders = buildLeaderPool(pools, state.tradingDay, false);
  const tomorrowPlan = buildTomorrowPlan({
    t, state, stage, stageDesc, emoPro, micro, futuIntel, marginIntel, lhbIntel,
    lifecycle, zhaAttr, forecast, leaders, themes, reflow,
    volCtx: { volMap: buildVolRatioMap(state), sweepMap: new Map((state?.marketSweep?.rows || []).map((r) => [r.code, r])) },
    roiStyle: opts.roiStyle || null,
  });
  const strategy = tomorrowPlan.text;

  const out = {
    date: state.tradingDay,
    generatedAt: Date.now(),
    version: 3,
    market: {
      indices: t.indices || [],
      amount2m: t.amount2m,
      amountDeltaPct: micro.amountDeltaPct,
      advancers: t.advancers, decliners: t.decliners, flat: t.flat,
      medianPct: micro.medianPct,
      arms: micro.arms,
      armsText: micro.armsText,
      volPrice: micro.volPrice,
    },
    emotion: {
      ztCount: t.ztCount, dtCount: t.dtCount, zbCount: t.zbCount,
      zhaRate: t.zhaRate, maxLianban: t.maxLianban,
      lianbanDist: t.lianbanDist,
      premium: t.premium, jinji: t.jinji, env: t.env,
      cycleStage: stage, cycleDesc: stageDesc,
      pro: emoPro,
    },
    micro,
    intel: {
      futu: futuIntel,
      margin: marginIntel,
      lhbDate: lhbIntel?.date || null,
    },
    themes, ladder, watchTomorrow, strategy,
    tomorrowPlan,
    deep: { lifecycle, zhaAttr, forecast },
  };
  reviewMemCache = { key: cacheKey, at: Date.now(), data: out };
  return out;
}

// 两段式盘后定稿：
//   v1 (15:05+)：收盘快报第一时间落盘，保证复盘立即可看；
//   v2 (17:30+)：中金所期指席位(15:30+)、龙虎榜(16:30+)、公告解禁齐备后自动升级完整终稿（保留 v1Verdict 审计留痕）。
export function saveReviewIfNeeded(state, phase) {
  try {
    if (phase !== 'closed') return null;
    const { ymd, minutes, dow } = (() => {
      const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false, weekday: 'short' });
      const p = Object.fromEntries(fmt.formatToParts(new Date()).filter((x) => x.type !== 'literal').map((x) => [x.type, x.value]));
      const dowMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
      return { ymd: `${p.year}${p.month}${p.day}`, minutes: Number(p.hour) * 60 + Number(p.minute), dow: dowMap[p.weekday] };
    })();
    if (dow === 0 || dow === 6 || minutes < 905) return null;
    fs.mkdirSync(DIR, { recursive: true });
    const file = path.join(DIR, `${ymd}.json`);

    if (!fs.existsSync(file)) {
      const review = buildReview(state, phase);
      if (!review.emotion.ztCount && !review.market.indices.length) return null;
      const finalStage = minutes >= 1050 ? 'v2-1730' : 'v1-1505';
      const final = { ...review, final: true, finalStage, finalizedAt: Date.now(), finalSource: `auto-${finalStage}` };
      fs.writeFileSync(file, JSON.stringify(final), { flag: 'wx' });
      console.log(`[review] 已生成收盘定稿复盘(${finalStage})`, ymd);
      return review.tomorrowPlan?.verdict?.action || '已生成';
    }

    // 17:30 后若已有 v1-1505 初稿，则合入盘后期指/龙虎榜自动升级为 v2-1730 完整终稿（仅升级一次）
    if (minutes >= 1050) {
      const existing = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (existing.finalStage !== 'v2-1730' && existing.date === ymd) {
        const review = buildReview(state, phase);
        if (!review.emotion.ztCount && !review.market.indices.length) return null;
        const upgraded = {
          ...review,
          final: true,
          finalStage: 'v2-1730',
          finalizedAt: Date.now(),
          finalSource: 'auto-v2-1730',
          v1FinalizedAt: existing.finalizedAt || null,
          v1Verdict: existing.tomorrowPlan?.verdict?.action || null,
        };
        fs.writeFileSync(file, JSON.stringify(upgraded));
        console.log('[review] 已合入盘后期指/龙虎榜，升级完整终稿(v2-1730)', ymd);
        return null; // v2 静默升级，不重复推送打扰
      }
    }
    return null;
  } catch (e) {
    console.error('[review]', e.message);
  }
}

// 历史存档日期列表 / 读取指定日期
export function reviewDates() {
  try {
    return fs.readdirSync(DIR).filter((f) => f.endsWith('.json')).map((f) => f.replace('.json', '')).sort().reverse();
  } catch {
    return [];
  }
}

export function normalizeSavedReview(rev) {
  if (!rev || !rev.tomorrowPlan?.verdict) return rev;
  const tp = rev.tomorrowPlan;
  if (tp.verdict.posHint && Array.isArray(tp.avoidTargets)) return rev;

  // 兼容旧版 15:05 存档：消除「空仓观望却同时挂着不接力/可上选票」的自相矛盾
  const em = rev.emotion || {};
  const ztCnt = em.ztCount || 0;
  const premAvg = em.premium?.avg ?? null;
  const envTotal = em.env?.total ?? 0;
  const go = tp.directions?.go || [];
  const isSwitch = tp.verdict.level === 'freeze'
    && em.cycleStage !== '退潮' && em.cycleStage !== '冰点'
    && ztCnt >= 40 && (premAvg == null || premAvg >= 1.5) && envTotal >= 48 && go.length > 0;

  const nextVerdict = isSwitch
    ? {
        level: 'cool',
        action: '避高就低',
        posHint: '总仓 ≤3 成 · 只做低位发酵主线 1~2 板，严禁接力高位板',
        reasons: [
          `高标断板但低位赚钱效应仍强（涨停 ${ztCnt} 家 · 昨涨停溢价 +${premAvg ?? 0}%）→ 高低切换`,
          ...(tp.verdict.reasons || []).slice(1, 3),
        ],
      }
    : {
        ...tp.verdict,
        posHint: tp.verdict.action === '空仓观望' ? '总仓 0 · 严守空仓，只看不做' : undefined,
      };

  const actionable = [];
  const avoidTargets = [];
  const seen = new Set();
  for (const t of tp.targets || []) {
    if (!t?.code || seen.has(t.code)) continue;
    seen.add(t.code);
    if (nextVerdict.level === 'freeze' || t.nextDay?.level === 'avoid' || (isSwitch && (t.lianban || 0) >= 3)) {
      avoidTargets.push(t);
    } else {
      actionable.push(t);
    }
  }
  // 高低切换期，从发酵主线自动补入最强 2 板核心
  if (isSwitch) {
    const mainSet = new Set(go.map((g) => g.direction));
    for (const th of rev.themes || []) {
      if (!mainSet.has(th.industry)) continue;
      const two = (th.stocks || []).find((s) => (s.lianban || 1) === 2 && !seen.has(s.code));
      if (two) {
        seen.add(two.code);
        actionable.unshift({
          code: two.code, name: two.name, role: '主线低位核心(2板)',
          lianban: 2, quality: null, industry: th.industry,
          nextDay: { level: 'chase', text: '主线2板换手龙：竞价高开 2%~5% 带量看弱转强，跌破均价线放弃' },
          brief: '主线2板核心：竞价高开 2%~5% 带量看弱转强，跌破分时均价放弃',
        });
      }
    }
  }
  return {
    ...rev,
    tomorrowPlan: {
      ...tp,
      verdict: nextVerdict,
      targets: actionable.slice(0, 5),
      avoidTargets: avoidTargets.slice(0, 4),
    },
  };
}

export function reviewByDate(date) {
  try {
    if (!/^\d{8}$/.test(date)) return null;
    return normalizeSavedReview(JSON.parse(fs.readFileSync(path.join(DIR, `${date}.json`), 'utf8')));
  } catch {
    return null;
  }
}

// 最近一份已保存的复盘
export function latestSavedReview() {
  try {
    const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.json')).sort();
    if (!files.length) return null;
    return normalizeSavedReview(JSON.parse(fs.readFileSync(path.join(DIR, files.at(-1)), 'utf8')));
  } catch {
    return null;
  }
}

// ---------- 交易计划：关注股的作战卡（最多 3 只，结合情绪周期与套利知识） ----------
function limitRatio(code, isST) {
  if (/^(30|68)/.test(code)) return 0.2;
  if (isST) return 0.05;
  return 0.1;
}

const CHECKPOINTS = [
  ['9:25', '竞价定参与度：高开幅度+竞价量比对照下表；量比 <3 的抢筹一律视为无效'],
  ['9:30-9:40', '只做一件事：看能否站稳分时均价线。站不稳不动手，站上了再对照情景执行'],
  ['10:00', '确认量能：继续放量=主力在场；缩量回落=兑现盘出，持仓减半'],
  ['14:30', '过夜决策：强于所属板块=留；弱于板块或炸板=走，不留弱势票过夜'],
];

// 情绪周期 → 该票的建议参与模式（套利知识写进计划）
function modeFor(stage, lianban, isTheme, strongDay) {
  if (stage === '退潮' || stage === '冰点') {
    return ['空仓观望', '环境差，钱再热也不出手；最多轻仓超跌反抽（1 成以内）'];
  }
  if (lianban && lianban >= 3) {
    if (stage === '高潮') return ['龙头锁仓', '情绪顶点：持有为主，不新开仓；断板/大分歧日兑现一半'];
    if (stage === '分歧') return ['龙头低吸', '分歧日只做低吸不追高：回踩分时均价/5日线缩量企稳接'];
    return ['打板/半路', '主流龙头：打板排单或放量半路，仓位按环境档位执行'];
  }
  if (lianban && lianban <= 2) {
    if (stage === '高潮') return ['谨慎接力', '高位分歧风险大：只做弱转强确认，否则观望'];
    return ['接力/半路', '梯队中段：确认分时站上均价线后参与，不追一字'];
  }
  if (isTheme) {
    if (stage === '发酵' || stage === '高潮') return ['套利板', `主线题材低位首板套利：板块有高度板压制时，半路打其首板或竞价抢筹，吃板块溢价的确定性部分`];
    return ['主线低吸', '主线方向但情绪一般：等缩量回踩 MA5 企稳再接'];
  }
  if (strongDay > 0) return ['低吸回踩', '独立强势股：只做缩量回踩企稳的低吸，不追盘中急拉'];
  return ['观望', '无涨停基因且非主线：放入观察池，出形态再谈'];
}

export async function buildPlans(codes, state) {
  const rows = await Promise.race([
    getQuotes(codes.slice(0, 6)).catch(() => []),
    new Promise((r) => setTimeout(() => r([]), 3500)),
  ]);
  const byCode = new Map((rows || []).map((r) => [r.code, r]));
  const prevZtMap = new Map((state.pools.prevZt || []).map((z) => [z.code, z.lianban || 1]));
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });

  // 主线题材 = 今日涨停家数前3的行业
  const themeMap = new Map();
  for (const z of state.pools.zt || []) {
    if (!z.industry) continue;
    themeMap.set(z.industry, (themeMap.get(z.industry) || 0) + 1);
  }
  const mainThemes = [...themeMap.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map((x) => x[0]);

  const t = state.tick || {};
  const stage = buildReview(state, marketPhase()).emotion.cycleStage;
  const env = t.env;
  const posByEnv = { 重仓出击: '单票 3 成', 轻仓试错: '单票 2 成', 只看低吸: '单票 1 成', 空仓观望: '0（空仓）' };

  const out = [];
  for (const code of codes.slice(0, 6)) {
    const q = byCode.get(code);
    const name = q?.name || code;
    const isST = /ST/i.test(name);
    const hist0 = historyState.bars[code] || [];
    let h = hist0;
    if (h.length && h.at(-1)[0] === today) h = h.slice(0, -1);
    const closes = h.map((b) => b[2]);
    const ma5 = closes.length >= 5 ? +(closes.slice(-5).reduce((a, b) => a + b, 0) / 5).toFixed(2) : null;
    const ma10 = closes.length >= 10 ? +(closes.slice(-10).reduce((a, b) => a + b, 0) / 10).toFixed(2) : null;
    const ma20 = closes.length >= 20 ? +(closes.slice(-20).reduce((a, b) => a + b, 0) / 20).toFixed(2) : null;
    const vols = h.map((b) => b[5]);
    const vol5 = vols.length >= 5 ? Math.round(vols.slice(-5).reduce((a, b) => a + b, 0) / 5) : null;

    const lianban = prevZtMap.get(code) || null; // 昨日连板高度（null=昨日非涨停）
    const lr = limitRatio(code, isST);
    const prevClose = q?.prevClose ?? (closes.length ? closes.at(-1) : null);
    const limitPrice = prevClose ? +(prevClose * (1 + lr)).toFixed(2) : null;
    const industry = (state.pools.zt || []).concat(state.pools.prevZt || []).find((z) => z.code === code)?.industry || null;
    const isTheme = industry ? mainThemes.includes(industry) : false;
    let strongDay = 0;
    for (let k = Math.max(1, h.length - 10); k < h.length; k++) {
      if (h[k - 1][2] > 0) {
        const chg = h[k][2] / h[k - 1][2] - 1;
        if (chg >= 0.05 || chg >= 0.093) strongDay++;
      }
    }

    const [mode, modeNote] = modeFor(stage, lianban, isTheme, strongDay);
    const f = (x) => (x != null ? x.toFixed(2) : '-');

    // 竞价情景（带具体价格带）
    const scenarios = [];
    const lo5 = prevClose ? +(prevClose * 1.02).toFixed(2) : null;
    const hi5 = prevClose ? +(prevClose * 1.05).toFixed(2) : null;
    if (lianban) {
      scenarios.push({ cond: `一字/高开>7%（≥${prevClose ? f(prevClose * 1.07) : '-'})`, action: '买不进不挂单；开板放量（封单快速减少）再看回封，回封失败=兑现' });
      scenarios.push({ cond: `高开 5%~7%（${prevClose ? f(prevClose * 1.05) : '-'}~${prevClose ? f(prevClose * 1.07) : '-'}）`, action: '强一致：持有为主；竞价量比>3 可持仓加码；冲高不回封兑现一半' });
      scenarios.push({ cond: `高开 2%~5%（${lo5 ? f(lo5) : '-'}~${hi5 ? f(hi5) : '-'}）`, action: '弱转强确认区：竞价量比>3 且竞价金额>2000万 → 开盘直接参与；否则等 9:40 站上分时均价线再上' });
      scenarios.push({ cond: `高开 0~2%（<${lo5 ? f(lo5) : '-'}）`, action: '不及预期：开盘观察 10 分钟承接，站上分时均价线不破再考虑，不急动手' });
      scenarios.push({ cond: '低开', action: `强转弱：当日放弃接力${ma5 ? `，破 MA5(${ma5}) 无条件走` : ''}；隔日看回流页候选` });
    } else {
      scenarios.push({ cond: `高开 2%+（≥${prevClose ? f(prevClose * 1.02) : '-'}）+ 放量`, action: mode.includes('套利') ? '套利板执行：板块高度板仍在 → 开盘半路上，封板则拿溢价；大盘环境低于轻仓档则放弃' : '突破确认：半路参与，跌破分时均价线止损' });
      scenarios.push({ cond: '平开 ±1%', action: '9:40 前不预测：放量上攻站上分时均价线 → 跟；回落破均价 → 删除' });
      scenarios.push({ cond: `低开 ≤2%（${prevClose ? f(prevClose * 0.98) : '-'}附近）`, action: ma5 ? `等回踩 MA5(${ma5}) 附近缩量企稳（不创分时新低）低吸；破 MA10(${ma10 ?? '-'}) 放弃` : '等企稳信号再谈' });
      scenarios.push({ cond: '低开 >2%', action: '弱势当日不看，除非 10 点前快速翻红带量' });
    }

    // 止损/目标/仓位
    const stopBits = [];
    if (lianban) stopBits.push('炸板回封失败无条件走');
    if (ma5) stopBits.push(`破 MA5(${ma5}) 走`);
    stopBits.push('入场价 -3% 硬止损');
    const targetBits = [];
    if (lianban) targetBits.push(`明日涨停价参考 ${limitPrice ?? '-'}`);
    if (ma10) targetBits.push(`强势期沿 MA10(${ma10}) 持有`);
    targetBits.push('冲高回落至涨幅一半 = 兑现一半');

    out.push({
      code, name,
      price: q?.price ?? null, pct: q?.pct ?? null,
      lianban, ma5, ma10, ma20, vol5,
      volRatio: q?.volRatio ?? null,
      industry, isTheme, stage,
      role: lianban ? (lianban >= 3 ? '龙头候选' : '连板接力') : isTheme ? '主线套利' : strongDay > 0 ? '强势独立' : '观察票',
      mode, modeNote,
      position: env ? (posByEnv[env.label] || '单票 1 成') : '单票 1 成',
      stop: stopBits.join('；'),
      target: targetBits.join('；'),
      checkpoints: CHECKPOINTS,
      scenarios,
    });
  }
  return out;
}
