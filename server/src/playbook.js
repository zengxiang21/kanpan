// 开盘前操作手册（9:15-9:25 实时生成）
// 综合：昨日收盘复盘结论 × 今日竞价实况 × 大盘环境 → 场景化操作方案
import { resolveYesterdayPlan } from './reviewfinal.js';
import { buildLeaderPool } from './leaderpool.js';
import { buildAuctionVerdict } from './auctionverdict.js';
import { buildFirstBanPlan, deriveAuctionStrongest } from './firstbanplan.js';
import { gapTier, pickFollowStocks, trapNotes } from './follow.js';
import { buildDirectionBridge, expandMainDirections, BRIDGE_NOTE } from './directionkey.js';
import { buildDecision } from './decision.js';
import { riskOf } from './riskgate.js';

// ================= 选票：打分 + 可见理由 =================
// 维度：空间高度 / 竞价高开档位 / 封单与成交额 / 龙虎榜 / 今日最强方向 / 主线延续
function scoreCandidate(r, ctx) {
  const reasons = [];
  let score = 0;
  const gap = r.gap == null ? null : Number(r.gap);
  if ((r.lianban || 0) >= 3) { score += 30; reasons.push(`空间高度 ${r.lianban} 板，板块地位明确`); }
  else if (r.lianban === 2) { score += 18; reasons.push('2 板位置，上有空间下有小弟'); }
  else if (r.lianban === 1) { score += 8; reasons.push('首板，试错成本最低'); }
  if (gap != null && Number.isFinite(gap)) {
    if (gap >= 7) { score += 2; reasons.push(`高开 ${gap.toFixed(1)}% 接近一字，买不到`); }
    else if (gap >= 5) { score += 10; reasons.push(`高开 ${gap.toFixed(1)}% 强势，需防冲高回落`); }
    else if (gap >= 2) { score += 15; reasons.push(`高开 ${gap.toFixed(1)}% 承接健康`); }
    else if (gap >= 0) { score += 5; reasons.push(`平开 ${gap.toFixed(1)}% 有预期差`); }
    else if (gap >= -5) { score += 6; reasons.push(`低开 ${gap.toFixed(1)}% 分歧低吸窗口`); }
    else { score -= 8; reasons.push(`大幅低开 ${gap.toFixed(1)}%（防核按钮，谨慎）`); }
  }
  if (r.sealFund) { score += Math.min(15, (r.sealFund / 1e8) * 3); reasons.push(`封单 ${(r.sealFund / 1e8).toFixed(2)} 亿`); }
  if (r.amount) { score += Math.min(12, r.amount / 1e8); reasons.push(`成交 ${(r.amount / 1e8).toFixed(2)} 亿`); }
  if (r.lhb) { score += 8; reasons.push('昨日龙虎榜，资金留痕'); }
  if (r.direction && ctx.hotDirs.has(r.direction)) { score += 12; reasons.push(`${r.direction} 今日最强方向`); }
  if (r.direction && ctx.yesterdayMain.includes(r.direction)) { score += 10; reasons.push('主线延续，有连续性'); }
  return { score: Math.round(score), reasons };
}

/** 从候选里选最佳票（带理由） */
function pickBest(cands, ctx) {
  if (!cands.length) return null;
  const scored = cands.map((r) => ({ r, ...scoreCandidate(r, ctx) })).sort((a, b) => b.score - a.score);
  const best = scored[0];
  return { code: best.r.code, name: best.r.name, score: best.score, reasons: best.reasons.slice(0, 5) };
}

export function buildPlaybook(state, auction) {
  const t = state.tick || {};
  const pools = state.pools;
  const env = t.env;

  // P0-B：优先读 T-1 已落盘的定稿复盘；缺失时明确标注为实时重算推演，不冒充昨日。
  const anchor = resolveYesterdayPlan(state);
  const plan = anchor.plan;
  const leaders = buildLeaderPool(pools, state.tradingDay, false);

  const mode = auction?.mode || 'preview';
  const isLive = mode === 'auction';
  const dirs = (auction?.directions || []).slice(0, 6);
  const rows = auction?.rows || [];

  // 昨日主线是细分行业名，竞价方向是证监会门类名，直接 includes 永远为 false。
  // 扩成「细分名 + 桥接门类名」集合，让 mainRows 的主线延续判断真正生效。
  const { co: dirCo } = buildDirectionBridge(state);
  const yesterdayMain = expandMainDirections((plan?.directions?.go || []).map((g) => g.direction), dirCo);
  const continued = dirs.filter((d) => yesterdayMain.includes(d.direction));
  const newDirs = dirs.filter((d) => !yesterdayMain.includes(d.direction));

  const envScore = env?.total ?? null;
  const envLabel = env?.label || '等待数据';
  // 档位统一取自全站唯一决策引擎（本文件过去自己算一套，与竞价结论/机会榜打架）。
  const decision = buildDecision(state);
  const envLevel = decision.level;
  const cycle = decision.cycle || t.cycleStage || '震荡';
  const heightChange = decision.heightChange ?? leaders.stats?.heightChange ?? 0;
  const chiefBroken = decision.chiefBroken ?? !!leaders.stats?.chiefBroken;

  const scenes = [];

  // 场景 A：龙头高度板
  const kawci = leaders.chief?.find((c) => c.isKawci) || leaders.chief?.[0] || null;
  if (kawci) {
    const gap = rows.find((r) => r.code === kawci.code)?.gap ?? null;
    const tier = gapTier(gap);
    let act;
    let detail;
    if (tier === 'yizi') {
      act = '买不进，不挂单';
      detail = `一字/接近一字（高开 ${gap}%）。占资金没意义；看开板后能否快速回封，回封失败=出货。`;
    } else if (tier === 'strong') {
      act = (envLevel === 'hot' || envLevel === 'warm') ? '可竞价参与' : '观察至 9:40';
      detail = `高开 ${gap}% 属强一致。环境好可直接竞价；环境一般等 9:40 站稳分时均价线再上。`;
    } else if (tier === 'ok') {
      act = '弱转强确认区';
      detail = `高开 ${gap}% 在 2%~5% 区间。竞价量比 ≥3 且竞价金额 ≥2000万 → 开盘直接参与；否则等 9:40。`;
    } else if (tier === 'weak') {
      act = '不及预期';
      detail = `高开不足 ${gap}%。开盘观察 10 分钟承接，站上分时均价线不破再考虑，不急动手。`;
    } else if (tier === 'low') {
      act = '强转弱，当日放弃';
      detail = `低开 ${gap}%。破 MA5 无条件走；隔日看回流页候选。`;
    } else {
      act = '等竞价数据';
      detail = '竞价时段（9:15-9:25）才有真实高开幅度。';
    }
    const chiefSteps = [
      { t: '9:15-9:20', do: '只看不买：虚拟匹配盘，量大价假，记录高开幅度即可' },
      { t: '9:20-9:25', do: '可撤单后的真实委托：盯匹配量是否持续放大，撤单多=承接差' },
      { t: '9:25', do: `定开盘价：高开 ${gap != null ? gap + '%' : '—'}，对照档位执行（一字不追/强势可打/正常回踩/低开放弃）` },
      {
        t: '9:30-9:35',
        do: tier === 'ok'
          ? '开盘平缓上行：挂分时均价下方 1% 限价买入，不追急拉'
          : tier === 'strong'
            ? '高开不炸：打板价排队或回踩分时均价半路，只看 5 分钟'
            : tier === 'yizi'
              ? '一字板排队意义不大，看 10 点前能否开板回封，不开不碰'
              : '弱开/低开：站不上分时均价不买，10 分钟内定向',
      },
      { t: '9:35-10:00', do: '买入后 15 分钟不封板/破分时均价 → 先走一半' },
      { t: '尾盘/次日', do: '断板或亏 5% 无条件止损；封板持股待溢' },
    ];
    const chiefParams = {
      buy: tier === 'ok' ? '分时均价 -1% 限价' : tier === 'strong' ? '打板价排队 / 分时均价半路' : '不买入',
      position: envLevel === 'hot' ? '3 成' : envLevel === 'warm' ? '2 成' : '1 成',
      stop: '-5% 或破 MA5',
      window: '9:25-9:40',
    };
    scenes.push({
      key: 'chief',
      title: `场景 A · 龙头高度板（${kawci.name} ${kawci.lianban}板 · 质量分 ${kawci.quality}）`,
      level: tier === 'yizi' ? 'warn' : ((tier === 'ok' || tier === 'strong') ? 'go' : 'stop'),
      action: act,
      detail,
      steps: chiefSteps,
      best: { code: kawci.code, name: kawci.name, reasons: [`${kawci.lianban} 板空间高度`, `质量分 ${kawci.quality}`, `竞价高开 ${gap != null ? gap + '%' : '—'}`] },
      params: chiefParams,
      stock: { code: kawci.code, name: kawci.name },
    });
  }

  // 场景 B：一字防坑 —— 龙头一字买不进 → 同方向跟随强票
  const yiziRows = rows.filter((r) => gapTier(r.gap) === 'yizi');
  if (yiziRows.length > 0) {
    const hotDirs = new Set(dirs.slice(0, 3).map((d) => d.direction));
    const { follows, traps, total } = pickFollowStocks(new Set(yiziRows.map((r) => r.direction)), rows, pools, { hotDirs, yesterdayMain });
    const arbBest = follows.length
      ? { code: follows[0].code, name: follows[0].name, score: follows[0].score, reasons: follows[0].reasons }
      : null;
    const trapNotesArr = trapNotes(traps);

    scenes.push({
      key: 'arb',
      title: `场景 B · 一字防坑：跟随强票（${yiziRows.length} 只一字 · ${follows.length} 只可买）`,
      level: follows.length ? 'go' : 'warn',
      action: follows.length
        ? `一字（${yiziRows[0].name} 等 ${yiziRows.length} 只）买不进 → 打同方向最强跟随 ${follows[0].name}`
        : `一字集中在 ${[...new Set(yiziRows.map((r) => r.direction))].slice(0, 2).join('/')}，同方向无干净跟随票，不勉强`,
      detail: follows.length
        ? `一字板（${yiziRows.map((r) => r.name).slice(0, 3).join('/')}）封死在涨停，排队成交率接近零——硬排一字是给对手盘送流动性。正确打法：打同方向「买得到且强」的跟随票，吃板块溢价的确定性部分。已按强度排序 ${total} 只候选，取前 ${follows.length} 只：${follows.map((f) => `${f.name}${f.lianban > 1 ? f.lianban + '板' : ''}(高开${f.gap != null ? (+f.gap).toFixed(1) : '—'}%·${f.score}分)`).join('、')}。${trapNotesArr.length ? `防坑已排雷——${trapNotesArr.join('；')}。` : ''}`
        : `一字板集中在 ${[...new Set(yiziRows.map((r) => r.direction))].slice(0, 2).join('/')}，但同方向其余票要么低开退潮、要么带昨日炸板/尾盘基因——这时候空仓看戏也是正确操作，别为了交易而交易。${trapNotesArr.length ? trapNotesArr.join('；') + '。' : ''}`,
      steps: [
        { t: '9:25', do: `先验一字成色：封单 ≥5000万 且封单/流通 ≥1% 才是真一字；弱一字（<5000万）开板概率大，跟随逻辑整体打折${follows.length ? `。今日一字：${yiziRows.slice(0, 3).map((r) => r.name).join('/')}` : ''}` },
        { t: '9:25-9:30', do: follows.length ? `锁定跟随首选 ${follows[0].name}（${follows[0].reasons[0] || '强度第一'}），挂分时均价 -1% 限价，不市价追` : '确认无干净跟随票 → 今日不交易，记录一字方向等次日' },
        { t: '9:30-9:40', do: '跟随票站上分时均价且量比 >2 → 买入；一字板 10 点前不开板 → 板块加强，可加一档' },
        { t: '9:40-10:30', do: '冲高 5% 不板先兑现一半；一字板突然开板不回封 → 全部撤退（龙头出货，跟风先死）' },
        { t: '14:00 后', do: '未板且跌破分时均价 → 全部兑现，套利不过夜' },
      ],
      best: arbBest,
      follows,
      traps: trapNotesArr,
      params: {
        buy: follows.length ? `${follows[0].name} 分时均价附近半路` : '不买入',
        position: '1-2 成',
        stop: '-3% 或跌破分时均价 10 分钟',
        window: '9:30-10:30',
      },
      stocks: follows.map((f) => ({ code: f.code, name: f.name })),
    });
  }

  // 场景 C：大盘环境好
  if (envLevel === 'hot' || envLevel === 'warm') {
    const mainDirs = continued.length ? continued : dirs.slice(0, 3);
    const hotDirs = new Set(mainDirs.map((d) => d.direction));
    const mainRows = rows.filter((r) => hotDirs.has(r.direction) && !riskOf(r).pass);
    const goodBest = pickBest(mainRows, { hotDirs, yesterdayMain });
    scenes.push({
      key: 'good',
      title: `场景 C · 大盘环境好（评分 ${envScore} · ${envLabel}）`,
      level: 'go',
      action: '可上主线龙头，注意分歧日兑现',
      detail: `环境支持进攻。优先方向：${mainDirs.map((d) => `${d.direction}(${d.count}只/强度${d.strength})`).join('、')}。仓位按环境档位：${envLevel === 'hot' ? '可到 8 成' : '5 成以内'}。只做主线内的龙头与低位套利，不碰边缘题材。`,
      steps: [
        { t: '9:25', do: `锁定主线 ${mainDirs[0]?.direction || '-'}，只在这个方向里选票` },
        { t: '9:30-9:45', do: goodBest ? `首选 ${goodBest.name}：${goodBest.reasons[0]}；高开 2-5% 回踩分时均价买入` : '主线龙头高开 2-5% 回踩分时均价买入' },
        { t: '10:00 前', do: '涨停则锁仓；未板但量价健康持有，破分时均价减半' },
        { t: '14:30-15:00', do: '分歧日（炸板率>30%）尾盘兑现次日弱转强预期' },
      ],
      best: goodBest,
      params: {
        buy: '主线内回踩分时均价 / 打板',
        position: envLevel === 'hot' ? '5-8 成' : '3-5 成',
        stop: '-5% 或主线方向整体走弱',
        window: '9:30-10:00',
      },
    });
  }

  // 场景 D：大盘环境不好
  if (envLevel === 'cool' || envLevel === 'freeze') {
    scenes.push({
      key: 'bad',
      title: `场景 D · 大盘环境不好（评分 ${envScore} · ${envLabel} · 周期【${cycle}】）`,
      level: 'stop',
      action: envLevel === 'freeze' ? '空仓观望，看盘学习即可' : '只看低吸，不打板',
      detail: envLevel === 'freeze'
        ? `高度真空 + 龙头断板 = 退潮确认。不出手，等新周期启动信号（首板数量回升 + 新题材出现）。若手痒，只做超跌股缩量回踩 MA5 的低吸，1 成以内。`
        : `偏弱环境。仅做强势股缩量回踩低吸，不打板不追高。单票 2 成以内，破位即走。`,
      steps: [
        { t: '全天', do: '不打板、不追高、不碰高位股' },
        { t: '14:00 后', do: '只做两类：强势股缩量回踩 MA5 / 昨日涨停今日错杀票，限价埋单' },
        { t: '风控', do: '单票 2 成以内，破位即走，不隔夜博反弹' },
        { t: '复盘', do: '记录今天的分歧信号，为下一周期启动做准备' },
      ],
      params: {
        buy: '仅 MA5 缩量回踩限价',
        position: envLevel === 'freeze' ? '0-1 成' : '1-2 成',
        stop: '-3% 或买入逻辑当天证伪',
        window: '14:00-14:50',
      },
    });
  }

  // 场景 E：竞价抢筹（高开 3-7% + 竞价金额大 → 竞价/开盘直接参与）
  const qiangCands = rows
    .filter((r) => !riskOf(r).pass && r.gap != null && r.gap >= 3 && r.gap < 7)
    .sort((a, b) => (b.amount || 0) - (a.amount || 0))
    .slice(0, 3);
  if (qiangCands.length > 0) {
    const qBest = pickBest(qiangCands, { hotDirs: new Set(dirs.slice(0, 3).map((d) => d.direction)), yesterdayMain });
    scenes.push({
      key: 'qiangchou',
      title: `场景 E · 竞价抢筹（${qiangCands.length} 只高开 3-7% 且放量）`,
      level: 'go',
      action: qBest ? `开盘直接参与 ${qBest.name}，不犹豫` : '开盘后看承接',
      detail: `竞价高开 3-7% + 成交额居前 = 资金真金白银抢筹。这类票开盘不回调最强势，回调不破分时均价是黄金买点。候选：${qiangCands.map((r) => `${r.name}(高开${(+r.gap).toFixed(1)}%·${(r.amount / 1e8).toFixed(2)}亿)`).join('、')}。`,
      steps: [
        { t: '9:15-9:25', do: '记录候选竞价金额与匹配量，排除撤单剧烈的' },
        { t: '9:25', do: '高开>5% 直接挂开盘价买入（抢筹不等回调）' },
        { t: '9:30-9:35', do: '高开 3-5% 的等回踩分时均价不破再买' },
        { t: '9:35 后', do: '15 分钟不创新高/破分时均价 → 减半' },
      ],
      best: qBest,
      params: {
        buy: qBest ? `${qBest.name} 开盘价/分时均价` : '候选票开盘价',
        position: '2 成',
        stop: '-4% 或高开低走翻绿',
        window: '9:25-9:40',
      },
      stocks: qiangCands.map((r) => ({ code: r.code, name: r.name })),
    });
  }

  // 场景 F：分歧低吸（昨日涨停 → 今日温和低开/翻绿 -6%~-1.5%，排除核按钮深水）
  const prevZtMap = new Map((pools.prevZt || []).map((z) => [z.code, z]));
  const sweepRows = state.marketSweep?.rows || [];
  const fenqiCands = sweepRows
    .filter((r) => prevZtMap.has(r.code) && !riskOf(r).pass && r.pct != null && r.pct <= -1.5 && r.pct >= -6)
    .sort((a, b) => (b.amount || 0) - (a.amount || 0))
    .slice(0, 4);
  if (fenqiCands.length > 0 && envLevel !== 'freeze') {
    const fBest = pickBest(fenqiCands.map((r) => ({ code: r.code, name: r.name, gap: r.pct, lianban: prevZtMap.get(r.code)?.lianban || 1, direction: null, amount: r.amount })), { hotDirs: new Set(dirs.slice(0, 3).map((d) => d.direction)), yesterdayMain });
    scenes.push({
      key: 'fenqi',
      title: `场景 F · 分歧低吸（昨日涨停今日翻绿 ${fenqiCands.length} 只）`,
      level: envLevel === 'hot' || envLevel === 'warm' ? 'go' : 'warn',
      action: fBest ? `低吸首选 ${fBest.name}` : '等企稳信号',
      detail: `昨日涨停今天低开/翻绿：环境好=错杀低吸机会（资金没走，只是洗盘）；环境差=真分化，只看不做。候选：${fenqiCands.map((r) => `${r.name}(${r.pct}%·${prevZtMap.get(r.code)?.lianban || 1}板)`).join('、')}。低吸只在缩量回踩时分批接，不接下跌中继。`,
      steps: [
        { t: '9:30-10:00', do: '只看不买：确认是缩量下跌（量比<1）还是放量出逃' },
        { t: '10:00-11:00', do: '缩量回踩分时均价/MA5 企稳 → 埋第一笔（1 成）' },
        { t: '13:00-14:00', do: '翻红且量能恢复 → 加第二笔；继续跌 → 不补' },
        { t: '尾盘', do: '未收回分时均价 → 次日竞价处理，不扛' },
      ],
      best: fBest,
      params: {
        buy: fBest ? `${fBest.name} 分时均价/MA5 缩量企稳` : '缩量企稳后限价',
        position: '1-2 成（分两笔）',
        stop: '-3% 或放量破 MA5',
        window: '10:00-14:00',
      },
      stocks: fenqiCands.map((r) => ({ code: r.code, name: r.name })),
    });
  }

  // 场景 G：打板介入（高开 5-9.7% 未板 + 板块联动 → 封板前排队）
  const dabancands = rows
    .filter((r) => !riskOf(r).pass && r.gap != null && r.gap >= 5 && r.gap < 9.7 && (r.lianban || 1) <= 3)
    .sort((a, b) => (b.amount || 0) - (a.amount || 0))
    .slice(0, 3);
  if (dabancands.length > 0 && (envLevel === 'hot' || envLevel === 'warm')) {
    const gBest = pickBest(dabancands, { hotDirs: new Set(dirs.slice(0, 3).map((d) => d.direction)), yesterdayMain });
    scenes.push({
      key: 'daban',
      title: `场景 G · 打板介入（${dabancands.length} 只冲板中）`,
      level: 'go',
      action: gBest ? `打 ${gBest.name}，封单不够就撤` : '看板块联动再决定',
      detail: `涨幅 5-9.7% 未板 = 封板前的黄金窗口。打板三条件：①板块有高度板/多只跟风 ②封板瞬间封单>5000万 ③大盘环境 warm 以上。三个缺一就放弃，炸板代价是 -10%。候选：${dabancands.map((r) => `${r.name}(${(+r.gap).toFixed(1)}%)`).join('、')}。`,
      steps: [
        { t: '盘中', do: '盯候选涨幅 7-9%：挂涨停价排队，不市价追' },
        { t: '封板瞬间', do: '看封单：>5000万 且板块≥2 只跟风 → 留着；否则秒撤' },
        { t: '封板后', do: '开板回封成功持有；二次开板 → 走' },
        { t: '次日', do: '高开 3% 以上不快速走人；低开破分时均价 → 竞价走' },
      ],
      best: gBest,
      params: {
        buy: gBest ? `${gBest.name} 涨停价排队` : '涨停价排队',
        position: '1-2 成',
        stop: '炸板次日 -5% 或低开破分时均价',
        window: '9:45-14:30',
      },
      stocks: dabancands.map((r) => ({ code: r.code, name: r.name })),
    });
  }

  const directionTable = dirs.map((d) => ({
    direction: d.direction,
    count: d.count,
    strength: d.strength,
    avgGap: d.avgGap,
    top: d.top,
    topCode: d.topCode || null,
    relation: yesterdayMain.includes(d.direction) ? '主线延续' : (newDirs.includes(d) ? '新方向' : '—'),
    advice: yesterdayMain.includes(d.direction) ? '可做，主线有连续性' : (d.strength >= 200 ? '强度够，可试错首板' : '观察为主'),
  }));

  // 一句话结论统一由决策引擎生成，避免同页「空仓观望」与「可出手」并存。
  const mainLine = (continued[0] || dirs[0])?.direction || null;
  const oneLiner = decision.headline
    + (decision.allowBuy && mainLine ? ` 主线 ${mainLine} 优先。` : '');

  // 决策门禁：freeze 时场景方案仍保留（教学推演不删），但撤掉所有买入/仓位/止损指令，
  // 避免「一句话结论说空仓观望，下面的场景却让人 2 成打板」。
  // cool（只看低吸）保留原有低吸场景，仅标注「不打板」，不误删功能。
  if (!decision.allowBuy) {
    for (const s of scenes) {
      s.observeOnly = true;
      s.gateNote = `全站决策【${decision.action}】：本场景仅作盘面推演，今日不执行。`;
      s.action = `【仅推演 · 不执行】${String(s.action || '').replace(/^【仅推演 · 不执行】/, '')}`;
      if (s.params) {
        s.params = { ...s.params, buy: '不买入（仅观察）', position: '0 成', stop: '—' };
      }
    }
  } else if (decision.buyStyle === 'lowonly') {
    for (const s of scenes) {
      s.gateNote = `全站决策【${decision.action}】：只做低吸，不打板/不追高。`;
      if (s.params) s.params = { ...s.params, window: (s.params.window || '') + '（仅低吸）' };
    }
  }

  // 盘前首板优选：3 方向 × 3 只 + 竞价后最强板块验证
  const firstBanPlan = buildFirstBanPlan(state);
  const auctionCheck = deriveAuctionStrongest(firstBanPlan, auction, dirCo);

  return {
    tradingDay: state.tradingDay,
    mode,
    isLive,
    generatedAt: Date.now(),
    env: { score: envScore, label: envLabel, level: envLevel, cycle, heightChange, chiefBroken },
    decision: {
      score: decision.score ?? null,
      level: decision.level, baseLevel: decision.baseLevel, downgraded: decision.downgraded,
      action: decision.action, maxPosition: decision.maxPosition, allowBuy: decision.allowBuy,
      play: decision.play, vetoes: decision.vetoes, headline: decision.headline, note: decision.note,
    },
    oneLiner,
    reviewAnchor: { ...anchor.anchor, note: anchor.note, liveFallback: anchor.liveFallback },
    directionBridge: { note: BRIDGE_NOTE },
    auctionVerdict: buildAuctionVerdict(state, auction),
    firstBanPlan,
    auctionCheck,
    scenes,
    directionTable,
    leaders: {
      kawci: kawci ? { code: kawci.code, name: kawci.name, lianban: kawci.lianban, quality: kawci.quality } : null,
      second: leaders.second?.[0] ? { code: leaders.second[0].code, name: leaders.second[0].name, lianban: leaders.second[0].lianban } : null,
      mainThemes: leaders.stats?.mainThemes || [],
    },
    yesterdayPlan: plan ? {
      action: plan.verdict.action,
      level: plan.verdict.level,
      reasons: plan.verdict.reasons || [],
      go: (plan.directions.go || []).map((g) => g.direction),
      goDetail: (plan.directions.go || []).slice(0, 3).map((g) => ({ direction: g.direction, score: g.score, reasons: (g.reasons || []).slice(0, 2) })),
      avoid: (plan.directions.avoid || []).map((a) => a.industry),
      watch: (plan.directions.watch || []).map((w) => w.direction),
      risk: (plan.risk || []).slice(0, 4),
      targets: (plan.targets || []).slice(0, 5).map((t) => ({ code: t.code, name: t.name, reason: t.reason || (t.reasons || []).join(' · ') || '', volRatio: t.volRatio ?? null, volTimes: t.volTimes ?? null, auctionVolPct: t.auctionVolPct ?? null })),
      contingency: (plan.contingency || []).slice(0, 4).map((c) => ({ trigger: c.trigger, action: c.action, detail: c.detail })),
    } : null,
  };
}
