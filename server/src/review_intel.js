// 收盘复盘增强情报引擎（纯本地缓存 + 内存快照同步计算，零阻塞外网，保证桌面/手机 <200ms 秒开）
// 聚合：量价结构/中位数/ARMS/亏钱效应/容量中军/情绪二阶分型(启动放量高潮 vs 高位透支高潮)/
//       机构期指2年评分/两融杠杆/龙虎榜席位结构/持仓处置与账户回撤闸门/多空对抗辩论/三情景If-Then剧本/4节点分时节奏
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { armsLabel, armsTag } from './emotion.js';
import { buildFutuPos, buildFutuScorecard } from './futupos.js';
import { historyState } from './history.js';
import { riskOf } from './riskgate.js';
import { yidongOf } from './yidong.js';
import { industryOf } from './industries.js';
import { todayTomorrow } from './eventalert.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, '..', 'data');

// ---------- 轻量 mtime 文件缓存（避免重复 JSON.parse，零外网阻塞） ----------
const fileCache = new Map();
export function readJsonFast(absPath) {
  try {
    if (!fs.existsSync(absPath)) return null;
    const st = fs.statSync(absPath);
    const hit = fileCache.get(absPath);
    if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) return hit.data;
    const data = JSON.parse(fs.readFileSync(absPath, 'utf8'));
    fileCache.set(absPath, { mtimeMs: st.mtimeMs, size: st.size, data });
    return data;
  } catch {
    return null;
  }
}

function readLatestInDir(subDir, regex = /\.json$/) {
  try {
    const dir = path.join(DATA_DIR, subDir);
    if (!fs.existsSync(dir)) return null;
    const files = fs.readdirSync(dir).filter((f) => regex.test(f)).sort();
    if (!files.length) return null;
    return { name: files.at(-1), data: readJsonFast(path.join(dir, files.at(-1))) };
  } catch {
    return null;
  }
}

// ---------- 1. 期指交割日/交割周检测（每月第三个周五） ----------
export function computeDeliveryAlert(ymdStr) {
  try {
    const s = String(ymdStr || '');
    const now = /^\d{8}$/.test(s)
      ? new Date(`${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}T12:00:00+08:00`)
      : new Date();
    const y = now.getFullYear(), m = now.getMonth();
    const first = new Date(y, m, 1);
    const firstFri = 1 + ((5 - first.getDay() + 7) % 7);
    const thirdFri = firstFri + 14;
    const day = now.getDate();
    const diff = thirdFri - day;
    if (diff === 0) return { active: true, level: 'high', label: '今日为期指交割日（每月第3个周五）', tip: '权重与尾盘易受交割移仓扰动，防尾盘脉冲/偷袭' };
    if (diff === 1) return { active: true, level: 'warn', label: '明日为期指交割日', tip: '明早与尾盘防权重洗盘及风格突切，控仓位不追高' };
    if (diff === 2) return { active: true, level: 'info', label: '本周进入期指交割周', tip: '移仓换月期风格波动放大' };
    return { active: false, level: 'none', label: null, tip: null };
  } catch {
    return { active: false, level: 'none', label: null, tip: null };
  }
}

// ---------- 2. 盘面微观结构：量价结构 / 中位数 / ARMS / 亏钱效应 / 容量中军Top20 ----------
export function computeMarketMicro(state, prevReview = null) {
  const t = state?.tick || {};
  const pools = state?.pools || {};
  const rows = state?.marketSweep?.rows || [];
  const zt = pools.zt || [];
  const zb = pools.zb || [];
  const dt = pools.dt || [];
  const prevZt = pools.prevZt || [];

  // 2.1 全市场中位数涨跌幅 + 6 档涨跌分布直方图 + ARMS 兜底
  const pcts = [];
  const dist = { dt: 0, bigDn: 0, smDn: 0, smUp: 0, bigUp: 0, zt: 0 };
  let upCnt = 0, dnCnt = 0, upAmt = 0, dnAmt = 0;
  for (const r of rows) {
    if (!Number.isFinite(r?.pct)) continue;
    pcts.push(r.pct);
    const amt = Number.isFinite(r.amount) ? r.amount : 0;
    if (r.pct > 0) { upCnt++; upAmt += amt; }
    else if (r.pct < 0) { dnCnt++; dnAmt += amt; }
    if (r.pct <= -9.5) dist.dt++;
    else if (r.pct <= -5) dist.bigDn++;
    else if (r.pct < 0) dist.smDn++;
    else if (r.pct < 5) dist.smUp++;
    else if (r.pct < 9.5) dist.bigUp++;
    else dist.zt++;
  }
  const distribution = [
    { key: 'dt', label: '跌停', count: dist.dt, tone: 'down' },
    { key: 'bigDn', label: '<-5%', count: dist.bigDn, tone: 'down' },
    { key: 'smDn', label: '-5~0', count: dist.smDn, tone: 'down-soft' },
    { key: 'smUp', label: '0~+5', count: dist.smUp, tone: 'up-soft' },
    { key: 'bigUp', label: '>+5%', count: dist.bigUp, tone: 'up' },
    { key: 'zt', label: '涨停', count: dist.zt, tone: 'up-strong' },
  ];
  pcts.sort((a, b) => a - b);
  const medianPct = pcts.length ? +pcts[Math.floor(pcts.length / 2)].toFixed(2) : null;
  const adv = Number(t.advancers ?? upCnt);
  const dec = Number(t.decliners ?? dnCnt);
  const tot = adv + dec;
  const advRatio = tot > 0 ? adv / tot : 0.5;

  let arms = Number.isFinite(t.arms) ? +Number(t.arms).toFixed(2) : null;
  if (arms == null && upCnt > 0 && dnCnt > 0 && upAmt > 0 && dnAmt > 0) {
    arms = +((upCnt / dnCnt) / (upAmt / dnAmt)).toFixed(2);
  }
  const armsText = armsLabel(arms, advRatio);
  const armsBadge = armsTag(arms, advRatio);

  // 2.2 成交额放缩兜底（解决 amountDeltaPct 为空导致无法判量价结构的 bug）
  let amountDeltaPct = Number.isFinite(t.amountDeltaPct) ? +Number(t.amountDeltaPct).toFixed(1) : null;
  const curAmt = Number(t.amount2m || 0);
  const prevAmt = Number(prevReview?.market?.amount2m || 0);
  if (amountDeltaPct == null && curAmt > 0 && prevAmt > 0) {
    amountDeltaPct = +(((curAmt - prevAmt) / prevAmt) * 100).toFixed(1);
  }

  // 上证/主要指数平均涨幅
  const idxList = t.indices || [];
  const shIdx = idxList.find((x) => /上证/.test(x.name || ''));
  const shPct = Number.isFinite(shIdx?.pct) ? +shIdx.pct : (idxList.length ? +idxList[0].pct : 0);
  const cybIdx = idxList.find((x) => /创业板/.test(x.name || ''));
  const cybPct = Number.isFinite(cybIdx?.pct) ? +cybIdx.pct : null;
  const kcIdx = idxList.find((x) => /科创/.test(x.name || ''));
  const kcPct = Number.isFinite(kcIdx?.pct) ? +kcIdx.pct : null;

  // 2.3 量价结构判定
  let volPrice = { label: '震荡均衡', tone: 'muted', desc: '量能与涨跌相对平稳，按主线强弱操作' };
  const isVolUp = (amountDeltaPct != null && amountDeltaPct >= 8) || curAmt >= 1.8e12;
  const isVolDown = amountDeltaPct != null && amountDeltaPct <= -8;
  if (isVolUp && (shPct >= 1.2 || advRatio >= 0.72)) {
    volPrice = { label: '放量普涨突破', tone: 'up', desc: '增量资金实质入场，趋势具备延续基础，次日看分歧承接' };
  } else if (isVolUp && shPct > -0.3 && shPct < 0.7 && advRatio < 0.5) {
    volPrice = { label: '放量滞涨派发', tone: 'down', desc: '放量但涨不动且跌多涨少，高位派发/分歧沉重，防次日回踩' };
  } else if (isVolDown && advRatio >= 0.65) {
    volPrice = { label: '缩量普涨（易回踩）', tone: 'warn', desc: '抛压减轻但增量不足，持续性存疑，次日忌盲目追高' };
  } else if (isVolUp && (shPct <= -1.0 || advRatio <= 0.28)) {
    volPrice = { label: '放量杀跌恐慌', tone: 'down', desc: '恐慌盘集中出逃，先防惯性下杀，盯次日是否现冰点反抽' };
  } else if (isVolDown && advRatio <= 0.35) {
    volPrice = { label: '缩量阴跌无承接', tone: 'down', desc: '资金观望情绪浓、无主动抄底盘，严控仓位少动' };
  } else if (shPct >= 0.5 && medianPct != null && medianPct <= -0.5) {
    volPrice = { label: '权重拉指数·个股抽血', tone: 'warn', desc: `上证 +${shPct.toFixed(2)}% 但全市场中位数 ${medianPct}%，短线接力容错率低` };
  } else if (shPct <= -0.3 && medianPct != null && medianPct >= 0.6) {
    volPrice = { label: '指数弱·题材抱团', tone: 'up', desc: `指数偏弱但个股中位数 +${medianPct}%，轻指数重主线核心` };
  }

  // 2.4 亏钱效应精细量化（大面家数 / 核按钮 / 断板负反馈 / 尾盘偷袭占比）
  const sweepByCode = new Map(rows.map((r) => [String(r.code), r]));
  const todayZtCodes = new Set(zt.map((z) => String(z.code)));
  const bigLossCodes = new Set();
  const brokenPcts = [];
  for (const p of prevZt) {
    const code = String(p.code);
    const sw = sweepByCode.get(code);
    if (sw && Number.isFinite(sw.pct)) {
      if (sw.pct <= -5) bigLossCodes.add(code);
      if ((p.lianban || 1) >= 2 && !todayZtCodes.has(code)) brokenPcts.push(sw.pct);
    }
  }
  for (const z of zb) {
    if (Number.isFinite(z.pct) && z.pct <= 0.5) bigLossCodes.add(String(z.code));
  }
  const bigLossCount = bigLossCodes.size;
  const nuclearCount = dt.length || rows.filter((r) => Number.isFinite(r.pct) && r.pct <= -9.5 && !r.isST).length;
  const brokenCount = brokenPcts.length;
  const brokenAvgPct = brokenCount ? +(brokenPcts.reduce((a, b) => a + b, 0) / brokenCount).toFixed(2) : null;

  const tailSneakCount = zt.filter((z) => /^14:(4[5-9]|5\d)/.test(String(z.firstSeal || ''))).length;
  const tailSneakRatio = zt.length ? Math.round((tailSneakCount / zt.length) * 100) : 0;

  let lossLevel = 'low', lossSummary = '亏钱效应温和，短线容错率尚可';
  if (nuclearCount >= 20 || bigLossCount >= 25 || (brokenAvgPct != null && brokenAvgPct <= -5)) {
    lossLevel = 'extreme';
    lossSummary = `极端亏钱效应（跌停/核按钮 ${nuclearCount} 只 · 大面 ${bigLossCount} 只${brokenAvgPct != null ? ` · 断板均跌 ${brokenAvgPct}%` : ''}），接力生态极差`;
  } else if (nuclearCount >= 10 || bigLossCount >= 12 || (brokenAvgPct != null && brokenAvgPct <= -2.5)) {
    lossLevel = 'high';
    lossSummary = `亏钱效应扩散（跌停 ${nuclearCount} · 大面 ${bigLossCount}${brokenAvgPct != null ? ` · 断板均 ${brokenAvgPct}%` : ''}），防范高位补跌`;
  } else if (bigLossCount >= 5 || tailSneakRatio >= 25) {
    lossLevel = 'mid';
    lossSummary = `局部出现分歧回撤（大面 ${bigLossCount} 只${tailSneakRatio >= 25 ? ` · 尾盘偷袭占 ${tailSneakRatio}%` : ''}），忌盲目追后排`;
  }

  // 2.5 成交额 Top20 容量中军
  const top20 = rows
    .filter((r) => Number.isFinite(r.amount) && r.amount > 0 && Number.isFinite(r.pct))
    .slice()
    .sort((a, b) => b.amount - a.amount)
    .slice(0, 20);
  const top20Red = top20.filter((r) => r.pct > 0).length;
  const top20AvgPct = top20.length ? +(top20.reduce((s, r) => s + r.pct, 0) / top20.length).toFixed(2) : null;
  const capIndCnt = new Map();
  for (const r of top20) {
    const ind = industryOf(r.code) || r.industry || '其他';
    capIndCnt.set(ind, (capIndCnt.get(ind) || 0) + 1);
  }
  const topCapDirs = [...capIndCnt.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, v]) => `${k}(${v})`);

  return {
    medianPct,
    distribution,
    advRatio: +(advRatio * 100).toFixed(1),
    amountDeltaPct,
    shPct,
    cybPct,
    kcPct,
    arms,
    armsText,
    armsBadge,
    volPrice,
    lossEffect: {
      bigLossCount,
      nuclearCount,
      brokenCount,
      brokenAvgPct,
      tailSneakCount,
      tailSneakRatio,
      level: lossLevel,
      summary: lossSummary,
    },
    top20Capacity: {
      redCount: top20Red,
      total: top20.length,
      avgPct: top20AvgPct,
      topDirs: topCapDirs,
      stocks: top20.slice(0, 8).map((r) => ({
        code: r.code, name: r.name, pct: +r.pct.toFixed(2),
        amountYi: +(r.amount / 1e8).toFixed(1),
        industry: industryOf(r.code) || r.industry || '',
      })),
    },
    deliveryAlert: computeDeliveryAlert(state?.tradingDay),
  };
}

// ---------- 3. 情绪周期二阶分型（核心纠偏：启动放量高潮 vs 高位透支高潮 + 真冰点 + 连续天数 + 2x2象限） ----------
export function classifyEmotionPro({ t, stage, stageDesc, micro, tradingDay, recentReviews = [] }) {
  const eh = readJsonFast(path.join(DATA_DIR, 'emotion-history.json'));
  const hist = Array.isArray(eh?.history) ? eh.history.filter((x) => x.day && x.day < String(tradingDay || '99999999')) : [];
  const prev1 = hist.at(-1) || null;
  const prev2 = hist.at(-2) || null;
  const prevRev1 = recentReviews[0] || null;
  const prevRev2 = recentReviews[1] || null;

  // 连续同阶段天数
  let streak = 1;
  for (let i = hist.length - 1; i >= 0; i--) {
    if (hist[i].stage === stage) streak++;
    else break;
  }

  // 近 2 日是否刚经历恐慌/退潮/冰点出清
  const prevWasWashout = [prev1, prev2].some((h) => h && (h.stage === '退潮' || h.stage === '冰点' || (h.score != null && h.score <= 55)))
    || [prevRev1, prevRev2].some((r) => r && ((r.emotion?.dtCount || 0) >= 20 || (r.emotion?.premium?.avg ?? 0) <= -1.0));

  const zt = Number(t?.ztCount || 0);
  const dt = Number(t?.dtCount || 0);
  const zr = t?.zhaRate ?? null;
  const prem = t?.premium?.avg ?? null;
  const shPct = micro?.shPct ?? 0;
  const advPct = micro?.advRatio ?? 50;

  let proKey = 'neutral';
  let proStage = stage || '震荡';
  let proDesc = stageDesc || '';
  let proTone = 'muted';

  if (stage === '退潮' || (dt > zt && dt >= 10)) {
    proKey = 'fade';
    proStage = streak >= 2 ? `连续退潮(第${streak}天)` : '退潮期';
    proDesc = '跌停与亏钱效应占主导，严防 A 杀补跌，等待冰点出清信号';
    proTone = 'down';
  } else if (stage === '冰点' || (zt < 32 && prem != null && prem <= -1.5) || (zt < 25 && dt >= 15)) {
    proKey = 'true_ice';
    proStage = streak >= 2 ? `连续冰点(第${streak}天)` : '情绪真冰点';
    proDesc = '短线赚钱效应降至谷底，物极必反前夕：盯次日核按钮收敛与破冰修复窗口';
    proTone = 'info';
  } else if (stage === '高潮') {
    // 关键纠偏：严格区分「启动放量高潮」与「高位透支高潮」
    const isBreakout = streak === 1
      && dt <= 10
      && (zr == null || zr < 0.22)
      && (shPct >= 1.5 || advPct >= 72 || (micro?.cybPct != null && micro.cybPct >= 3.0))
      && (prevWasWashout || micro?.volPrice?.label === '放量普涨突破');
    if (isBreakout) {
      proKey = 'breakout_climax';
      proStage = '启动放量高潮';
      proDesc = '调整出清后首次放量普涨爆发（历史次日延续率 60%~75%）；忌早盘无脑追高，分歧回踩是主线上车良机';
      proTone = 'up';
    } else {
      proKey = 'exhaustion_climax';
      proStage = streak >= 2 ? `连续高潮(第${streak}天·极危)` : '高位透支高潮';
      proDesc = streak >= 2
        ? '连续高潮后全市场A杀/大退潮概率超 70%，只出不进、高抛兑现为主'
        : '短线情绪达到局部顶点且缺乏指数放量启动支撑，次日极易剧烈分化与炸板，严禁追高接力';
      proTone = 'warn';
    }
  } else if (stage === '分歧') {
    const isHealthy = zt >= 45 && (prem == null || prem >= 1.5) && dt < 15 && micro?.lossEffect?.level !== 'extreme';
    if (isHealthy) {
      proKey = 'healthy_div';
      proStage = '良性上升分歧';
      proDesc = '高标有分歧但赚钱效应仍在，去弱留强：聚焦前排弱转强与主线首阴反包';
      proTone = 'warm';
    } else {
      proKey = 'fading_div';
      proStage = '退潮型弱分歧';
      proDesc = '炸板率高且溢价转弱，中位股大面风险大，缩仓防守不乱接力';
      proTone = 'down';
    }
  } else if (stage === '发酵') {
    proKey = 'ferment';
    proStage = '主升发酵期';
    proDesc = '梯队完整、主线扩散且未到透支顶点，顺势做主线龙头与低位补涨';
    proTone = 'up';
  } else if (stage === '启动') {
    proKey = 'start';
    proStage = '新周期启动';
    proDesc = '新主线首板/2板试盘增多，控制仓位试错最强先锋';
    proTone = 'warm';
  }

  // 指数 × 情绪 2×2 象限
  const emoStrong = ['breakout_climax', 'exhaustion_climax', 'ferment', 'healthy_div'].includes(proKey) || zt >= 60;
  const emoWeak = ['fade', 'true_ice', 'fading_div'].includes(proKey) || zt < 35;
  let quad = { label: '震荡平衡', tone: 'muted', hint: '指数与情绪均偏中性，精选结构性主线' };
  if (shPct >= 1.0 && emoStrong) {
    quad = proKey === 'breakout_climax'
      ? { label: '放量共振启动', tone: 'up', hint: '指数与情绪同步放量爆发，次日重点盯盘中分歧低吸核心，不追早盘一致高开' }
      : { label: '指数×情绪共振高潮', tone: 'warn', hint: '一致性拉满，次日防兑现回踩与强分化，先兑现再择强承接' };
  } else if (shPct >= 0.6 && emoWeak) {
    quad = { label: '权重吸金·短线抽血', tone: 'warn', hint: '指数红但短线接力生态差，禁止打连板，切换大盘权重或 ETF' };
  } else if (shPct <= -0.5 && emoStrong) {
    quad = { label: '指数弱·题材独立抱团', tone: 'up', hint: '存量资金抱团活跃主线，轻指数重核心，但防指数破位时高位补跌' };
  } else if (shPct <= -0.8 && emoWeak) {
    quad = { label: '指数×情绪共振冰点', tone: 'info', hint: '恐慌集中宣泄，管住手不杀跌，结合国家队/抄底顾问准备次日修复窗口' };
  }

  // 近 15 日情绪周期历史轨迹（供前端直接画 SVG 情绪曲线，一目了然当前所处位置）
  const curScore = t?.env?.total ?? null;
  const trendBase = hist.slice(-14).map((x) => ({
    day: String(x.day),
    score: Number(x.score ?? 50),
    stage: x.stage || '震荡',
  }));
  if (tradingDay && curScore != null) {
    trendBase.push({ day: String(tradingDay), score: Number(curScore), stage: stage || '震荡', isToday: true });
  }

  return {
    rawStage: stage,
    proKey,
    proStage,
    proDesc,
    proTone,
    streak,
    prevStage: prev1?.stage || null,
    prevWasWashout,
    quad,
    trend15: trendBase,
  };
}

// ---------- 4. 同步读取机构期指多空 2 年实测评分（零网络 IO） ----------
export function readFutuIntel(state) {
  try {
    const built = buildFutuPos();
    if (!built?.date) return null;
    const natflow = readJsonFast(path.join(DATA_DIR, 'natflow-calc.json'));
    const pcrLatest = readLatestInDir('pcr', /^\d{8}\.json$/);
    const t = state?.tick || {};
    const spot = (t.indices?.length && state?.tradingDay === built.date)
      ? {
          indices: t.indices,
          advancers: t.advancers, decliners: t.decliners,
          amount2m: t.amount2m, ztCount: t.ztCount, dtCount: t.dtCount,
          zbCount: t.zbCount, zhaRate: t.zhaRate, maxLianban: t.maxLianban,
        }
      : null;
    const sc = buildFutuScorecard(built, {
      spot,
      natflow,
      pcr: pcrLatest?.data || null,
    });
    return {
      date: built.date,
      matchesToday: built.date === String(state?.tradingDay || ''),
      netChg: built.totals?.netChg ?? null,
      styleLabel: built.styleSignal?.label || null,
      score: sc?.score ?? 0,
      level: sc?.level || 'neutral',
      tag: sc?.tag || '中性',
      summary: sc?.summary || '',
      advice: sc?.advice || '',
      factors: (sc?.factors || []).slice(0, 5),
      natflowAnchor: sc?.natflowAnchor || null,
      dipAdvisor: sc?.dipAdvisor ? {
        title: sc.dipAdvisor.title,
        level: sc.dipAdvisor.level,
        safetyScore: sc.dipAdvisor.score ?? sc.dipAdvisor.safetyScore ?? null,
        summary: sc.dipAdvisor.summary || sc.dipAdvisor.reason || '',
      } : null,
      dualTech: sc?.dualTech || null,
    };
  } catch {
    return null;
  }
}

// ---------- 5. 两融杠杆资金快照（swr-margin.json，明确标注 T-1 日期防误导） ----------
export function readMarginIntel() {
  const swr = readJsonFast(path.join(DATA_DIR, 'swr-margin.json'));
  const d = swr?.data;
  if (!d) return null;
  const net1 = d.netBuyYi ?? null;
  const net5 = d.netBuy5dYi ?? null;
  const negStreak = d.negStreak ?? 0;
  const dtTag = d.date ? `截至 ${String(d.date).slice(5)} T-1` : 'T-1口径';
  let tone = 'muted';
  let summary = `两融(${dtTag}) 余额 ${d.balanceWanYi ?? '—'} 万亿（水位分位 ${d.pctAll ?? '—'}%）`;
  if (negStreak >= 3 || (net5 != null && net5 <= -150)) {
    tone = 'down';
    summary = `两融(${dtTag}) 连${negStreak}日流出 · 5日 ${net5}亿，杠杆资金尚未大规模回流`;
  } else if (net1 != null && net1 >= 80) {
    tone = 'up';
    summary = `两融(${dtTag}) 净买入 +${net1}亿（5日 ${net5 >= 0 ? '+' : ''}${net5}亿），杠杆加仓`;
  } else if (net1 != null) {
    summary = `两融(${dtTag}) 净变动 ${net1 >= 0 ? '+' : ''}${net1}亿（5日 ${net5 >= 0 ? '+' : ''}${net5}亿）`;
  }
  return {
    date: d.date || null,
    dtTag,
    balanceWanYi: d.balanceWanYi ?? null,
    netBuyYi: net1,
    netBuy5dYi: net5,
    negStreak,
    pctAll: d.pctAll ?? null,
    tone,
    summary,
  };
}

// ---------- 6. 龙虎榜席位结构识别（机构共振 / 华鑫量化 / 拉萨天团接盘 / 机构大卖） ----------
export function readLhbIntel() {
  const latest = readLatestInDir('lhb', /^\d{8}\.json$/);
  const byCode = new Map();
  if (!latest?.data?.stocks) return { date: null, byCode };

  for (const s of latest.data.stocks) {
    const code = String(s.code || '');
    if (!code) continue;
    const buys = s.seatsBuy || [];
    const sells = s.seatsSell || [];
    const instBuy = buys.filter((x) => /机构专用/.test(x.seat || '')).length;
    const instSell = sells.filter((x) => /机构专用/.test(x.seat || '')).length;
    const lasaBuy = buys.filter((x) => /拉萨|东方财富证券/.test(x.seat || '')).length;
    const quantBuy = buys.filter((x) => /华鑫|中金.*上海|华泰.*总部|开源.*西安|量化/.test(x.seat || '')).length;
    const netYi = s.netBuy != null ? +(s.netBuy / 1e8).toFixed(2) : null;

    let tag = null, tone = 'muted', risk = null, bull = null;
    if (instBuy >= 2 && instSell === 0 && (netYi == null || netYi > 0)) {
      tag = `机构共振(${instBuy}席)`;
      tone = 'up';
      bull = `龙虎榜 ${instBuy} 家机构专用净买入${netYi != null ? `(${netYi > 0 ? '+' : ''}${netYi}亿)` : ''}，次日溢价与持续性偏高`;
    } else if (lasaBuy >= 2 && instBuy === 0) {
      tag = `拉萨接盘(${lasaBuy}席)`;
      tone = 'down';
      risk = `龙虎榜买方含 ${lasaBuy} 席东财拉萨散户席位且无机构主买，防散户接盘次日负溢价`;
    } else if (instSell >= 2 && instBuy === 0) {
      tag = `机构大卖(${instSell}席)`;
      tone = 'down';
      risk = `龙虎榜卖方现 ${instSell} 席机构出逃，次日抛压沉重`;
    } else if (quantBuy >= 2) {
      tag = '量化主导(防砸)';
      tone = 'warn';
      risk = '龙虎榜高频量化通道主导，次日极易高开快砸，只宜高抛不追高';
    } else if (netYi != null && netYi >= 0.5) {
      tag = `榜净买+${netYi}亿`;
      tone = 'up';
      bull = `龙虎榜资金净买入 +${netYi} 亿`;
    } else if (netYi != null && netYi <= -0.5) {
      tag = `榜净卖${netYi}亿`;
      tone = 'down';
      risk = `龙虎榜净流出 ${netYi} 亿，主力明拉暗出嫌疑`;
    }

    byCode.set(code, {
      date: latest.data.date || latest.name.replace('.json', ''),
      netYi, instBuy, instSell, lasaBuy, quantBuy,
      famous: s.famous || [],
      tag, tone, bull, risk,
    });
  }
  return { date: latest.data.date || latest.name.replace('.json', ''), byCode };
}

// ---------- 7. 持仓明日处置单 + 个人账户连亏/回撤风控闸门（纯本地秒算） ----------
export function readHoldingsAndAccountGate(state, emoPro, futuIntel, riskCalMap = {}, lhbByCode = new Map()) {
  const trades = readJsonFast(path.join(DATA_DIR, 'tradelog.json'));
  if (!Array.isArray(trades) || !trades.length) {
    return { positions: [], accountGate: { active: false, lossStreak: 0, label: null, reason: null } };
  }

  // 计算未平仓与已平仓盈亏序列（FIFO 简化）
  const openMap = new Map();
  const closedRets = [];
  const sorted = trades.slice().sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  for (const tr of sorted) {
    const code = String(tr.code || '');
    if (!/^\d{6}$/.test(code)) continue;
    const qty = Number(tr.qty || 0);
    const price = Number(tr.price || 0);
    if (!(qty > 0 && price > 0)) continue;
    const cur = openMap.get(code) || { code, name: tr.name || code, qty: 0, costSum: 0, firstDate: tr.date };
    if (tr.side === 'buy') {
      cur.qty += qty;
      cur.costSum += qty * price;
      if (tr.name) cur.name = tr.name;
      openMap.set(code, cur);
    } else if (tr.side === 'sell' && cur.qty > 0) {
      const avg = cur.costSum / cur.qty;
      const sellQty = Math.min(qty, cur.qty);
      const retPct = +(((price / avg) - 1) * 100).toFixed(2);
      closedRets.push({ code, date: tr.date, retPct });
      cur.qty -= sellQty;
      cur.costSum = cur.qty > 0 ? cur.qty * avg : 0;
      if (cur.qty <= 0) openMap.delete(code);
      else openMap.set(code, cur);
    }
  }

  // 账户连亏/回撤风控闸门（Minervini 动态降档）
  let lossStreak = 0;
  for (let i = closedRets.length - 1; i >= 0; i--) {
    if (closedRets[i].retPct < 0) lossStreak++;
    else break;
  }
  const recent5 = closedRets.slice(-5);
  const recent5Avg = recent5.length ? +(recent5.reduce((s, x) => s + x.retPct, 0) / recent5.length).toFixed(2) : null;
  let accountGate = { active: false, lossStreak, recent5Avg, label: null, reason: null };
  if (lossStreak >= 2 || (recent5.length >= 3 && recent5Avg != null && recent5Avg <= -3)) {
    accountGate = {
      active: true,
      lossStreak,
      recent5Avg,
      label: '账户风控降档',
      reason: lossStreak >= 2
        ? `近期交易日志已连亏 ${lossStreak} 笔 → 触发 Minervini 回撤闸门，明日总仓位上限强制减半`
        : `近 ${recent5.length} 笔平均亏损 ${recent5Avg}% → 触发回撤风控，明日缩仓找回节奏`,
    };
  }

  const sweepByCode = new Map((state?.marketSweep?.rows || []).map((r) => [String(r.code), r]));
  const isClimaxOrBear = emoPro?.proKey === 'exhaustion_climax' || emoPro?.proKey === 'fade' || (futuIntel?.score != null && futuIntel.score <= -2);
  const positions = [];
  for (const p of openMap.values()) {
    const avgCost = +(p.costSum / p.qty).toFixed(2);
    const sw = sweepByCode.get(p.code);
    const bars = historyState.bars?.[p.code] || [];
    const lastBar = bars.at(-1);
    const price = Number.isFinite(sw?.price) ? +sw.price : (lastBar ? +lastBar[2] : null);
    const pct = Number.isFinite(sw?.pct) ? +sw.pct.toFixed(2) : null;
    const name = sw?.name || p.name || p.code;
    const gain = (price && avgCost > 0) ? +(((price / avgCost) - 1) * 100).toFixed(2) : null;
    const stopPrice = +(avgCost * 0.97).toFixed(2);
    const targetPrice = +(avgCost * 1.06).toFixed(2);
    const yd = yidongOf(p.code, pct, price);
    const rc = riskCalMap?.[p.code] || null;
    const lhb = lhbByCode.get(p.code) || null;

    let statusTag = '正常持有', statusTone = 'muted', action = '守住 -3% 止损线，看明早竞价承接定去留';
    if (gain != null && gain <= -3) {
      statusTag = '触发止损线';
      statusTone = 'down';
      action = `浮亏 ${gain}% 已破 -3% 红线：明早 9:45 前反抽不回成本/分时均价无条件止损，不摊平`;
    } else if (rc?.bad && rc.worst >= 2) {
      statusTag = '命中事件雷';
      statusTone = 'down';
      action = `命中【${rc.label}】：明早高开或平开优先落袋避雷`;
    } else if (gain != null && gain >= 5 && isClimaxOrBear) {
      statusTag = '高潮逢高兑现';
      statusTone = 'warn';
      action = `浮盈 +${gain}% 且明日防回踩分化：9:45 前冲高不封板先兑现一半锁定利润，余仓守分时均价`;
    } else if (gain != null && gain >= 3) {
      statusTag = '盈利锁仓';
      statusTone = 'up';
      action = `浮盈 +${gain}% 具备安全垫：明早不破分时均价继续格局，冲高回落过半减半`;
    } else if (emoPro?.proKey === 'fade' || emoPro?.proKey === 'fading_div') {
      statusTag = '弱势防守';
      statusTone = 'warn';
      action = '环境偏弱：明早竞价低开或破分时均价果断减仓防守';
    }

    positions.push({
      code: p.code, name, qty: p.qty, avgCost, price, pct, gain,
      stopPrice, targetPrice,
      statusTag, statusTone, action,
      yidongWarn: yd?.near || yd?.triggered ? (yd.label || '临近异动') : null,
      riskLabel: rc?.bad ? rc.label : null,
      lhbTag: lhb?.tag || null,
    });
  }
  return { positions, accountGate };
}

// ---------- 8. 右轨：机构容量中军 + 主线联动 ETF（主升/启动期优先匹配主线科技/成长 ETF，退潮期再推防守/超跌 ETF） ----------
const MAIN_ETF_KW = {
  半导体: ['芯片', '半导体', '科创'],
  算力: ['芯片', '半导体', '人工智能', 'AI', '通信', '云计算', '大数据', '科创'],
  IT服务: ['软件', '计算机', '人工智能', '大数据', '云计算', '信创', '科创'],
  软件: ['软件', '计算机', '信创', '人工智能'],
  机器人: ['机器人', '智能制造', '机床', '高端装备', '科创'],
  通用设备: ['机器人', '机械', '装备', '制造'],
  通信: ['通信', '5G', '人工智能', '算力'],
  电子: ['消费电子', '电子', '芯片', '半导体'],
  军工: ['军工', '国防', '航空'],
  医药: ['医药', '创新药', '医疗', '生物'],
  新能源: ['新能源', '电池', '光伏', '创业板'],
  券商: ['证券', '券商', '金融'],
};

export function readRightTrackPicks(state, avoidDirSet = new Set(), goDirs = [], emoPro = null) {
  const fflow = readJsonFast(path.join(DATA_DIR, 'fflow-rank-cache.json'));
  const etfops = readJsonFast(path.join(DATA_DIR, 'swr-etfops.json'))?.data;
  const capacity = [];
  for (const r of (fflow?.inRows || []).slice(0, 25)) {
    if (capacity.length >= 2) break;
    if (!r?.code || riskOf(r).pass) continue;
    const ind = industryOf(r.code) || '';
    if (ind && avoidDirSet.has(ind)) continue;
    if ((r.amountYi || 0) < 20 || (r.mainYi || 0) < 2) continue;
    capacity.push({
      code: String(r.code),
      name: r.name,
      industry: ind || '容量中军',
      price: r.price ?? null,
      pct: r.pct != null ? +Number(r.pct).toFixed(2) : null,
      amountYi: r.amountYi ?? null,
      mainYi: r.mainYi ?? null,
      role: '机构容量中军',
      brief: `成交 ${r.amountYi}亿 · 主力 +${r.mainYi}亿 · 回踩分时均价/MA5 承接低吸`,
    });
  }

  // 主线关键词集合（用于把右轨 ETF 对齐今日真主线，避免科技爆发日推原油/地产）
  const mainKws = new Set();
  for (const g of goDirs || []) {
    const dir = String(g.direction || '');
    for (const [k, words] of Object.entries(MAIN_ETF_KW)) {
      if (dir.includes(k)) words.forEach((w) => mainKws.add(w));
    }
    if (dir.length >= 2) mainKws.add(dir.replace(/[ⅡⅠ概念]+$/g, ''));
  }
  const matchesMain = (name, reason = '') => {
    if (!mainKws.size) return false;
    const hay = `${name || ''} ${reason || ''}`;
    for (const kw of mainKws) if (kw && hay.includes(kw)) return true;
    return false;
  };
  const isDefensive = emoPro && ['fade', 'true_ice', 'fading_div', 'exhaustion_climax'].includes(emoPro.proKey);

  const etfs = [];
  const seenEtf = new Set();
  const pushPick = (p, tagLabel) => {
    if (!p?.code || seenEtf.has(String(p.code)) || etfs.length >= 2) return;
    seenEtf.add(String(p.code));
    etfs.push({
      code: String(p.code),
      name: p.name,
      kind: tagLabel,
      score: p.total ?? p.dipScore ?? null,
      price: p.price ?? null,
      pct: p.pct ?? null,
      buyRef: p.pbBuy || p.sr?.support?.price || p.ma10 || null,
      winRate: p.win ?? null,
      brief: p.srAlert?.msg
        || (p.pbBuy ? `低吸参考 ${p.pbBuy}${p.ma10 ? ` · MA10 ${p.ma10}` : ''}（规避个股炸板）` : (p.reason || p.verdict || '主线顺势回踩低吸')),
    });
  };

  if (!isDefensive) {
    // 主升/启动/发酵期：第 1 优先 = 命中今日主线的 picks / allRank；第 2 优先 = 命中主线的 dip；再兜底高分 picks
    const allPicks = [...(etfops?.picks || []), ...(etfops?.allRank || [])];
    for (const p of allPicks) {
      if (matchesMain(p.name, p.reason)) pushPick(p, '主线ETF·顺势');
    }
    for (const d of (etfops?.dip || [])) {
      if (matchesMain(d.name)) pushPick(d, '主线ETF·低吸');
    }
    for (const p of (etfops?.picks || [])) pushPick(p, 'ETF顺势');
  }
  // 退潮/冰点期或名额未满：补高胜率回踩低吸 ETF
  for (const d of (etfops?.dip || [])) pushPick(d, 'ETF回踩低吸');
  for (const p of (etfops?.picks || [])) pushPick(p, 'ETF顺势');

  return { capacity, etfs, etfRegime: etfops?.regime || null };
}

// ---------- 9. 明日大事件摘要（纯本地秒读；实时美股映射由 index.js SWR 实时拉取 getUSStocks 提供，绝不读过期存档） ----------
export function readCatalystIntel() {
  let events = { today: [], tomorrow: [] };
  try { events = todayTomorrow(); } catch { /* ignore */ }
  return {
    tomorrowEvents: (events.tomorrow || []).slice(0, 4),
    todayEvents: (events.today || []).slice(0, 3),
  };
}

// ---------- 10. TradingAgents 式「多空对抗辩论」+ 明日 A/B/C 三情景 If-Then 剧本 + 4 节点节奏 ----------
export function buildDebateAndScenarios({
  verdict, emoPro, micro, futuIntel, marginIntel, accountGate, roiStyle, goDirs, leaders, catalyst,
}) {
  const bulls = [];
  const bears = [];

  // 多头席证据
  if (micro.volPrice.tone === 'up') bulls.push(`量价：${micro.volPrice.label}（${micro.volPrice.desc.split('，')[0]}）`);
  if (micro.advRatio >= 65) bulls.push(`广度：上涨家数占比 ${micro.advRatio}%${micro.medianPct != null ? `（中位数 ${micro.medianPct > 0 ? '+' : ''}${micro.medianPct}%）` : ''}`);
  if (emoPro.proKey === 'breakout_climax') bulls.push('周期：调整出清后首次放量启动高潮，历史次日延续概率 60%~75%');
  else if (emoPro.proKey === 'ferment' || emoPro.proKey === 'healthy_div') bulls.push(`周期：${emoPro.proStage}，主线赚钱效应尚存`);
  else if (emoPro.proKey === 'true_ice') bulls.push('周期：情绪真冰点，恐慌接近出清，次日破冰/低吸盈亏比极佳');
  if (futuIntel?.level === 'bull') bulls.push(`机构期指：${futuIntel.tag}（${futuIntel.summary.slice(0, 36)}）`);
  if (futuIntel?.natflowAnchor?.tone === 'up') bulls.push(`国家队ETF：${futuIntel.natflowAnchor.label}，底部存在托底安全垫`);
  if (marginIntel?.tone === 'up') bulls.push(marginIntel.summary);
  if (goDirs.length) bulls.push(`主线梯队：${goDirs.slice(0, 2).map((g) => g.direction).join(' / ')} 资金高度聚焦`);
  if (!bulls.length) bulls.push('暂无强势多头共振证据，市场以局部轮动与超跌反抽为主');

  // 空头席排雷证据
  if (futuIntel?.level === 'bear') bears.push(`机构期指：${futuIntel.tag}（${futuIntel.advice || futuIntel.summary}）`);
  if (emoPro.proKey === 'exhaustion_climax') bears.push(`周期过热：${emoPro.proStage}，获利盘极重，次日炸板率与跟风大面风险骤增`);
  else if (emoPro.proKey === 'breakout_climax') bears.push('短线抛压：普涨高潮后获利盘集中，明早若大幅高开极易冲高回落洗盘');
  else if (emoPro.proKey === 'fade' || emoPro.proKey === 'fading_div') bears.push(`周期退潮：${emoPro.proStage}，中位接力与高位补跌杀伤力大`);
  if (micro.lossEffect.level === 'extreme' || micro.lossEffect.level === 'high') bears.push(`亏钱效应：${micro.lossEffect.summary}`);
  else if (micro.lossEffect.tailSneakRatio >= 25) bears.push(`尾盘偷袭占比 ${micro.lossEffect.tailSneakRatio}%，谨防次日低开兑现`);
  if (micro.volPrice.tone === 'down' || micro.volPrice.tone === 'warn') bears.push(`量价警示：${micro.volPrice.label}（${micro.volPrice.desc.split('，')[0]}）`);
  if (marginIntel?.tone === 'down') bears.push(marginIntel.summary);
  if (micro.deliveryAlert?.active) bears.push(`${micro.deliveryAlert.label}：${micro.deliveryAlert.tip}`);
  if (accountGate?.active) bears.push(accountGate.reason);
  if (catalyst?.tomorrowEvents?.length) {
    const e0 = catalyst.tomorrowEvents[0];
    bears.push(`明日事件：${e0.time ? e0.time + ' ' : ''}${e0.title}（防提前大涨方向见光死）`);
  }
  if (!bears.length) bears.push('盘面暂无极端空头雷点，重点盯明早 9:25 竞价量能是否达标防假强势');

  // 裁判席综合裁决
  let styleBias = '主线低位核心 + 容量中军均衡';
  if (roiStyle?.preferStyle === 'etf_dip') {
    styleBias = `近期 ETF 低吸胜率(${roiStyle.bestWinRate}%) 显著跑赢连板接力 → 优先右轨 ETF/容量中军低吸`;
  } else if (verdict.level === 'freeze') {
    styleBias = '绝对防守（空仓/极轻仓观察），只等冰点破局或抄底顾问亮灯';
  } else if (emoPro.proKey === 'breakout_climax') {
    styleBias = '放量启动次日：严禁早盘无脑追高，聚焦分歧回踩低吸主线前排 & 容量中军';
  } else if (emoPro.proKey === 'exhaustion_climax') {
    styleBias = '高位高潮次日：持仓逢高兑现为主，新仓只做主线低位 1~2 板高低切或右轨 ETF 低吸';
  }

  // 多空力量天平数值（供前端画直观的红绿力量对抗进度条）
  let bullPts = 0, bearPts = 0;
  if (micro.volPrice.tone === 'up') bullPts += 25;
  if (micro.advRatio >= 65) bullPts += 20;
  if (['breakout_climax', 'ferment', 'healthy_div'].includes(emoPro.proKey)) bullPts += 25;
  if (futuIntel?.level === 'bull') bullPts += 20;
  if (futuIntel?.natflowAnchor?.tone === 'up') bullPts += 15;
  if (marginIntel?.tone === 'up') bullPts += 10;

  if (futuIntel?.level === 'bear') bearPts += Math.min(40, Math.round(Math.abs(futuIntel.score || 2) * 9));
  if (emoPro.proKey === 'exhaustion_climax') bearPts += 35;
  else if (emoPro.proKey === 'breakout_climax') bearPts += 18;
  else if (emoPro.proKey === 'fade' || emoPro.proKey === 'fading_div') bearPts += 35;
  if (micro.lossEffect.level === 'extreme') bearPts += 30;
  else if (micro.lossEffect.level === 'high') bearPts += 18;
  if (marginIntel?.tone === 'down') bearPts += 12;
  if (accountGate?.active) bearPts += 20;
  const totalPts = Math.max(1, bullPts + bearPts);
  const bullPct = Math.max(15, Math.min(85, Math.round((bullPts / totalPts) * 100)));

  const debate = {
    bulls: bulls.slice(0, 3),
    bears: bears.slice(0, 3),
    bullPct,
    bearPct: 100 - bullPct,
    judge: {
      action: verdict.action,
      posCap: verdict.posHint,
      styleBias,
      conclusion: verdict.judgeLine || `${verdict.action}：${verdict.posHint}`,
    },
  };

  // ---------- 明日 A / B / C 三情景 If-Then 应对剧本 ----------
  const mainNames = goDirs.slice(0, 2).map((g) => g.direction).join(' / ') || '新启动主线';
  const chiefName = leaders?.chief?.[0]?.name || '空间高标';

  // 决定主推剧本（A=强承接 / B=分化高低切 / C=退潮熔断）
  let primaryKey = 'B';
  if (verdict.level === 'freeze' || emoPro.proKey === 'fade') primaryKey = 'C';
  else if (emoPro.proKey === 'ferment' && futuIntel?.level !== 'bear') primaryKey = 'A';
  else primaryKey = 'B';

  const scenarios = [
    {
      key: 'A',
      primary: primaryKey === 'A',
      tag: '剧本 A · 超预期强承接',
      tone: 'up',
      probHint: primaryKey === 'A' ? '主推剧本' : '超预期备选',
      trigger925: `9:25 ${chiefName} 及主线(${mainNames}) ≥3 只高开 2%~5% 且量比达标、无核按钮，外盘/A50 不低于 -0.5%`,
      posCap: emoPro.proKey === 'exhaustion_climax' || verdict.level === 'freeze' ? '≤4 成（防冲高回落）' : '5~6 成（单票 ≤2.5 成）',
      actions: [
        '放弃买不进的一字板，聚焦主线低位核心 2 板弱转强或 9:35 回踩分时均价承接买点',
        '持仓盈利票若稳站分时均价上方则顺势锁仓，博弈主升溢价',
      ],
    },
    {
      key: 'B',
      primary: primaryKey === 'B',
      tag: emoPro.proKey === 'breakout_climax'
        ? '剧本 B · 高潮后分歧承接 / 黄金低吸'
        : emoPro.proKey === 'true_ice'
          ? '剧本 B · 冰点次日破冰试错'
          : '剧本 B · 分化洗盘 / 高低切换',
      tone: 'warn',
      probHint: primaryKey === 'B' ? '主推剧本（最高概率）' : '常态备选',
      trigger925: emoPro.proKey === 'true_ice'
        ? '9:25 昨跌停核按钮显著收敛、昨涨停溢价转正、盘中涌现新主线首板'
        : `9:25 指数/高标高开后早盘冲高回落分歧，${mainNames} 前排强而后排掉队、炸板增多`,
      posCap: emoPro.proKey === 'breakout_climax' ? '≤5 成（分批低吸不追高）' : '≤3 成（单票 ≤1.5 成）',
      actions: emoPro.proKey === 'breakout_climax'
        ? [
            '严禁 9:30 开盘无脑追高！等 9:40~10:15 获利盘兑现回踩分时均价/MA5 企稳时低吸主线前排或容量中军',
            '手头大赚持仓冲高不封板先兑现一半，留底仓做 T 降成本',
          ]
        : [
            '持仓冲高无力或破分时均价先兑现落袋，绝不接力 3 板以上缩量高位股',
            '新仓只做「主线低位核心 / 首阴反包低吸」或直接切换右轨高胜率 ETF 低吸',
          ],
    },
    {
      key: 'C',
      primary: primaryKey === 'C',
      tag: '剧本 C · 不及预期 / 核按钮熔断',
      tone: 'down',
      probHint: primaryKey === 'C' ? '主推防守剧本' : '尾部风控熔断',
      trigger925: `9:25 ${chiefName} 低开 ≤-5%/核按钮，或 ${mainNames} 集体低开 >2%，或盘中炸板率骤破 35% / 外盘暴跌 ≤-2%`,
      posCap: '0~1 成（强制空仓熔断）',
      actions: [
        '立即作废全部盘前买入计划，严禁抄底下跌中继与跟风杂毛',
        '现有持仓跌破分时均价或 -3% 止损线无条件止损，静待抄底顾问/国家队护盘出安全信号',
      ],
    },
  ];

  // ---------- 4 节点分时节奏作战表 ----------
  const timeline = [
    { time: '09:25', title: '竞价定剧本', do: `对照上方 A/B/C 触发条件对号入座，锁定今日仓位天花板（量比 <3 的高开一律判伪强势）` },
    { time: '09:35-09:45', title: '持仓处置 & 承接', do: '先处理旧持仓（冲高不板兑现/破均线止损）；新票只看能否站稳分时均价线，站不稳绝不提前下手' },
    { time: '10:00-10:30', title: '量能与主线确认', do: '确认是否放量且炸板率 <30%：健康则按低吸/弱转强执行；若主线跳水或炸板率破 35% 立刻降仓' },
    { time: '14:30', title: '尾盘过夜决策', do: '强于板块且站稳均价=留；弱于板块或炸板回封失败=无条件走，不留弱势票过夜' },
  ];

  return { debate, scenarios, timeline };
}
