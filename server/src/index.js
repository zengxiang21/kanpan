// 短线看盘服务：行情聚合 + SSE 实时推送 + 静态托管前端构建产物
import express from 'express';
import compression from 'compression';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { state, startScheduler, marketPhase, runSweep, emotionTrend } from './state.js';
import { getQuotes, getNews, getGlobal, getMinute, getUSStocks, getSentiment, getSectorBoard, getLHBCodes, getEarningsForecast, getArticle, sourceStatus, getHotMoney, fetchGBK , knownSeatOf } from './em.js';
import { saveAuctionSnapshot, getAuctionByDate, listAuctionDates, updateAuctionCloses } from './auctionstore.js';
import { getDecisionByDate, listDecisionDates } from './decisionlog.js';
import { getElectionOutlook } from './election.js';
import { runBigOrderScan, getBigOrderStatus } from './bigorder.js';
import { buildAuctionVerdict } from './auctionverdict.js';
import { buildCrossBoardLeaders, buildCrossBoardFromAuctionRows } from './crossboard.js';
import { buildAuctionStrategies } from './auctionstrategy.js';
import { captureSectorSnapshot, getSectorLogByDate, predictRotation, listSectorLogDates } from './sectorlog.js';
import { captureLiquidityDay, getLiquidityArchive } from './liquiditylog.js';
import { buildLianbanPicks } from './lianban.js';
import { buildFirstBanPicks } from './firstban.js';
import { buildCovPicks } from './covpick.js';
import { buildLofmon } from './lofmon.js';
import { buildNasdaqSignal } from './nasdaq.js';
import { buildUsDark } from './usdark.js';
import { buildCrossMarket, crossMinline, startCryptoSurgeScheduler } from './crossmarket.js';
import { computeCyq, computeStockGene, dynamicSealThreshold, buildBullBearCase } from './stockgene.js';
import { getFflowDay, getFflowRank, getMarginTrend } from './fflow.js';
import { buildSignalRoi } from './signalroi.js';
import { buildRiskCalendar } from './riskcalendar.js';
import { buildHoldings } from './holdingsmon.js';
import { getKplMap, getKplPlates } from './kpl.js';
import { getPopRank } from './poprank.js';
import { getTelegraph } from './cls.js';
import { buildEtfVal } from './etfval.js';
import { buildMoat, moatDailyCheck } from './moat.js';
import { todayTomorrow } from './eventalert.js';
import { buildMarginHeavy } from './margin.js';
import { buildYiJinEr, yijinerBacktest, saveYijinerArchive } from './yijiner.js';
import { getOptionPCR, getOptionPCRSWR, pcrHistory } from './pcr.js';
import { buildDataHealth } from './datahealth.js';
import { buildConverge } from './converge.js';
import { getMarginTotal } from './fflow.js';
import { getBloombergNews } from './bloomberg.js';
import { getMacroBrief } from './macrobrief.js';
import { buildDividend } from './dividend.js';
import { buildEtfBacktest } from './etfbacktest.js';
import { scanAll, reflowScan, auctionScan, scanEtfStrategies } from './scan.js';
import { dabanScan, backfillDabanArchive, dabanArchive } from './intraday_daban.js';
import { saveDabanSnapshot } from './dabanstore.js';
import { buildGhAuction } from './auction_gh.js';
import { buildTailGh } from './tail_gh.js';
import { buildTailDaban } from './tail_daban.js';
import { buildPremarketDecision } from './premarket_decision.js';
import { historyState, getKline, ensureHistoryFresh, ensureBondHistoryStarted } from './history.js';
import { buildReview, saveReviewIfNeeded, latestSavedReview, buildPlans, reviewDates, reviewByDate } from './review.js';
import { buildReviewVerify } from './reviewverify.js';
import { runBacktest } from './backtest.js';
import { peersAnalysis } from './peers.js';
import { getPlanCache, buildPlansWithTimeout, refreshPlanCache } from './plancache.js';
import { industryOf, industryState } from './industries.js';
import { buildHeatmap } from './heatmap.js';
import { buildLeaderPool } from './leaderpool.js';
import { buildMacroCalendar, buildCentralBankCalendar } from './macro.js';
import { fetchZtPoolArchive, fetchLhbDetail } from './em.js';
import { buildSealTrend } from './sealtrend.js';
import { buildEtfFlowDaily, buildIntradaySnapshot } from './etfflow.js';
import { buildNatFlow } from './natflow.js';
import { yidongOf } from './yidong.js';
import { covPushCheck } from './covpick.js';
import { buildTailpick, buildTailVerify } from './tailpick.js';
import { riskGateStatus } from './riskgate.js';
import { buildEtfops, buildWatchAuctionAlert, sinaDaily } from './etfops.js';
import { buildEtftemp } from './etftemp.js';
import { buildTradelog, addTrade as tlAddTrade, updateTrade as tlUpdateTrade, deleteTrade as tlDeleteTrade } from './tradelog.js';
import { buildEarningsCalendar, getHKEarningsCalendar } from './earnings.js';
import { buildSignalStats, archiveScanSignals } from './signals.js';
import { archiveSectors, buildSectorLifecycle } from './sectorlife.js';
import { buildUsMapStats } from './usmap.js';
import { getFng, getFearGreedAll } from './fng.js';
import { getAlerts } from './alerts.js';
import { ensureSeatSnapshot, buildSeatStats } from './seatflow.js';
import { ensureFutuPosSnapshot, buildFutuPos, buildFutuScorecard, futuPosDates, buildFutuTrend, getMainContract, backfillFutuPos } from './futupos.js';
// 别名导入：history.js 已导出 getKline（A股日K），重名会直接 SyntaxError 起不来
import { getKline as getOuterKline, getQuote as getOuterQuote } from './futures.js';
import { buildMarginSummary, buildLiquidationRisk } from './margin.js';
import { buildLeekIndex } from './leek.js';
import { buildNationalEtf, ETF_BASKET, fetchGmbdHistory } from './nationaletf.js';
import { buildOpportunity } from './opportunity.js';
import { buildSealupCandidates } from './sealup.js';
import { buildEtfMinute } from './etfminute.js';
import { buildTreasury } from './treasury.js';
import { buildFedDashboard } from './fed.js';
import { todayEvents, anomalyDates, buildAnomalyReview, dayOf } from './anomaly.js';
import { buildPlaybook } from './playbook.js';
import { getUser, saveUser } from './userstore.js';
import { getDiscipline, getDisciplineLog, listTrades, addTrade, clearTrades } from './discipline.js';
import { getPushConfig, setPushConfig, sendPush } from './push.js';
// 第 2 批：T-1 定稿复盘锚 + 9:25 不可变作战单
import { finalReviewByDate, prevFinalReview, finalizeReview } from './reviewfinal.js';
import { getBattleCard, listBattleCardDates, freezeBattleCard, battleCardState, freezeGate, buildBattleLive, isBrokenBattleCard } from './battlecard.js';
import { buildGuazhai, loadGuazhaiSnapshot, refreshAllGuazhai, resolveEqKey, EQ_INDEXES, DEFAULT_EQ } from './guazhai.js';
import { startWhaleMonitor, getWhaleSnapshot, getWhaleConfig, setWhaleConfig, fetchHlWalletState } from './whales.js';
import { startCopyTradeMonitor, getCopyTradeSnapshot, pollAllCopyTraders, searchBinanceTraders, upsertWatchTrader, removeWatchTrader, setCopyProfile } from './copytrade.js';
import { startEqnMonitor, getEqnSnapshot, setEqnConfig } from './eqnnews.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 8000;
const app = express();
// gzip 压缩：JS 包 389KB → ~118KB。手机 4G 走 Tailscale 中继时链路差、传大会超时，
// 压缩后传输量降到 1/3，「无法打开页面」的出现概率大幅下降。
app.use(express.json());

// 未捕获异常兜底：打印并存活，绝不静默死亡
process.on('uncaughtException', (e) => console.error(`[${new Date().toLocaleTimeString('zh-CN', { hour12: false })}] [uncaught]`, e.message, (e.stack || '').split('\n')[1] || ''));
process.on('unhandledRejection', (e) => console.error(`[${new Date().toLocaleTimeString('zh-CN', { hour12: false })}] [unhandledRejection]`, String(e).slice(0, 200)));

// SSE 不能被 gzip 缓冲：compression 默认会缓冲 text/event-stream，
// 结果是 EventSource 能 open 却永远收不到 data（首屏快照失败时整页空白）。
// 按请求路径排除 /api/stream，其余资源照常 gzip（JS 包 389KB → ~118KB）。
app.use(compression({
  filter: (req, res) => req.path !== '/api/stream' && compression.filter(req, res),
}));

// ---------- SSE 客户端管理 ----------
const clients = new Set();

function broadcast(type, payload) {
  const msg = `event: data\ndata: ${JSON.stringify({ type, payload })}\n\n`;
  for (const res of clients) {
    try {
      res.write(msg);
    } catch {
      clients.delete(res);
    }
  }
}

// ---------- API ----------
app.get('/api/debug', (req, res) => {
  const handles = {};
  for (const h of process._getActiveHandles()) handles[h.constructor.name] = (handles[h.constructor.name] || 0) + 1;
  res.json({ handles, memoryMB: Math.round(process.memoryUsage().rss / 1e6), stats: state.stats || null, clients: clients.size });
});

app.get('/api/health', (req, res) => {
  // build = dist/index.html 的 mtime：每次重新构建前端都会变，服务重启不会变。
  // 前端靠它做「新版本自动刷新」——手机标签页若是部署前打开的，会一直跑旧版。
  let build = null;
  try { build = fs.statSync(path.join(webDist, 'index.html')).mtimeMs; } catch { /* dist 未构建时忽略 */ }
  res.json({ ok: true, build, updatedAt: state.updatedAt, tradingDay: state.tradingDay, sources: sourceStatus() });
});

app.get('/api/emotion/trend', (req, res) => res.json(emotionTrend() || { points: [], scorePoints: [] }));

app.get('/api/snapshot', (req, res) =>
  res.json({ tick: state.tick, pools: state.pools, tradingDay: state.tradingDay, updatedAt: state.updatedAt, sources: sourceStatus() })
);

app.get('/api/pools', (req, res) => res.json(state.pools));

app.get('/api/quotes', async (req, res) => {
  const codes = String(req.query.codes || '').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 80);
  try {
    const list = await getQuotes(codes);
    // vwap = 日内均价（成交额/成交量），供「价上均/价下均」信号灯判断多空主导
    res.json(list.map((q) => ({ ...q, vwap: q.volume > 0 && q.amount > 0 ? +((q.amount / q.volume)).toFixed(2) : null })));
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});

// 形态选股（放量突破/缩量回踩）+ 龙头回流预期
// 2026-11-12 加 TTL 缓存：scanAll() 对全市场约 5000 只逐只算形态（每只要 closes/highs/vols
// 三个 160 长度数组），实测单次约 3.9s。但它依赖的 state.marketSweep 由 sweepOnce()
// 每 15s 才刷新一次（state.js:796），所以 10s TTL 足够跟上数据，且避免每次轮询都重算。
// key 含 sweep.updatedAt + ageMin/ageMax + phase：参数或快照任一变化即重算。
// archiveScanSignals 只写 top10 很廉价，且要保证收盘时存档到的是最新一轮，故留在缓存外每轮都跑。
const SCAN_TTL = 10_000;
let scanCache = { key: null, at: 0, data: null };

app.get('/api/scan', async (req, res) => {
  const sweep = state.marketSweep;
  const phase = marketPhase();
  const key = `${sweep?.updatedAt || 0}|${req.query.ageMin ?? ''}|${req.query.ageMax ?? ''}|${phase}`;
  let out;
  const now = Date.now();
  if (scanCache.key === key && now - scanCache.at < SCAN_TTL) {
    out = scanCache.data;
  } else {
    const base = scanAll(sweep, { ageMin: req.query.ageMin, ageMax: req.query.ageMax, phase });
    // 彪哥 ETF 策略 4 则（异步：ETF 日K 按需拉取，60 分钟缓存；失败返回空不影响主扫描）
    base.biaoge = { ...base.biaoge, ...(await scanEtfStrategies().catch(() => ({}))) };
    const reflow = reflowScan(sweep, state.pools);
    out = { ...base, reflow };
    scanCache = { key, at: now, data: out };
  }
  // 信号闭环：存档当日扫描信号，次日由 /api/signals/stats 回填收益
  if (state.tradingDay) archiveScanSignals(state.tradingDay, out);
  res.json({ ...out, phase });
});

// 连板候选：从涨停池按「一进二/高位晋级/弱转强」打分选股
app.get('/api/lianban', (req, res) => {
  res.json(buildLianbanPicks(state));
});

// 首板优选：今日首板综合打分排序，精选 Top3
app.get('/api/firstban', (req, res) => {
  res.json(buildFirstBanPicks(state));
});
app.get('/api/covpick', async (req, res) => {
  try { res.json(await swrMem('covpick', 'live', () => buildCovPicks(state))); } catch (e) { res.status(502).json({ error: e.message }); }
});

// LOF 套利监控（2026-11-13 集成用户 zengxiang21/lof-monitor 策略 + 六关胜率改进）
app.get('/api/lofmon', async (req, res) => {
  try { res.json(await buildLofmon(state)); } catch (e) { res.status(502).json({ error: e.message }); }
});

// 纳指/标普 QDII 信号（2026-11-15 集成用户 nasdaq-signal 项目，溢价实时化）
app.get('/api/nasdaq', async (req, res) => {
  try { res.json(await swrMem('nasdaq', 'live', () => buildNasdaqSignal())); } catch (e) { res.status(502).json({ error: e.message }); }
});

// 外盘暗盘与 7×24 夜盘实时雷达（2026-11-22 新增：纳指/英伟达/AI算力/存储 7×24 暗盘实时涨跌 + 跌幅收复率）
app.get('/api/usdark', async (req, res) => {
  try { res.json(await buildUsDark(req.query.force === '1')); } catch (e) { res.status(502).json({ error: e.message }); }
});

app.get('/api/crossmarket', async (req, res) => {
  try { res.json(await buildCrossMarket(req.query.force === '1')); } catch (e) { res.status(502).json({ error: e.message }); }
});

// 期货/币圈对标分钟线（2026-11-30 用户：对标要分钟线可视化）——期货主连/币圈永续 + 对标 ETF 同锚点对照
app.get('/api/crossmarket/minline', async (req, res) => {
  try {
    const kind = String(req.query.kind || '');
    const key = String(req.query.key || '').trim();
    if (!['futures', 'crypto', 'etf'].includes(kind) || !/^[A-Za-z0-9]{2,12}$/.test(key)) {
      return res.status(400).json({ error: 'bad kind/key' });
    }
    res.json(await crossMinline(kind, key));
  } catch (e) { res.status(502).json({ error: e.message }); }
});

// 个股 CYQ 筹码分布 + 160日历史涨停股性记忆 + 多空红蓝对抗排雷（2026-11-23 借鉴 GitHub 开源游资项目新增）
app.get('/api/stockgene', (req, res) => {
  const code = String(req.query.code || '').trim();
  if (!/^\d{6}$/.test(code)) return res.status(400).json({ error: 'bad code' });
  const sw = (state.marketSweep?.rows || []).find((r) => String(r.code) === code) || null;
  const cyq = computeCyq(code, sw?.price, sw?.floatCap);
  const gene = computeStockGene(code);
  const sealThreshold = dynamicSealThreshold(state.tick?.emotionScore ?? 50);
  const { bullCase, bearCase } = buildBullBearCase(
    { code, name: sw?.name || code, lianban: 1, auctionGap: sw && sw.open > 0 && sw.prevClose > 0 ? +(((sw.open - sw.prevClose) / sw.prevClose) * 100).toFixed(2) : null },
    cyq,
    gene,
  );
  res.json({
    ok: true,
    code,
    name: sw?.name || null,
    price: sw?.price ?? null,
    pct: sw?.pct ?? null,
    cyq,
    gene,
    sealThreshold,
    bullCase,
    bearCase,
  });
});

// 主力/大单资金流（2026-11-15 功能补充 P0-1，东财 fflow 数据源实测通）
app.get('/api/fflow/rank', async (req, res) => {
  try {
    const data = await swrMem('fflowrank', 'slow', async () => {
      const d = await getFflowRank();
      d.marketMargin = await getMarginTotal().catch(() => null);
      return d;
    });
    // 全市场两融余额趋势（2026-11-20）：资金流页情绪卡（T-1 发布，失败不影响榜单）
    res.json(data);
  } catch (e) { res.status(502).json({ error: e.message }); }
});
app.get('/api/fflow', async (req, res) => {
  const code = String(req.query.code || '').trim();
  if (!/^\d{6}$/.test(code)) return res.status(400).json({ error: 'bad code' });
  try {
    const days = Math.min(60, Math.max(5, parseInt(req.query.days, 10) || 20));
    const data = await getFflowDay(code, days);
    // 两融趋势合并（2026-11-15 P1：杠杆资金确认指标；失败不影响资金流主数据）
    data.margin = await getMarginTrend(code, 10).catch(() => null);
    res.json(data);
  } catch (e) { res.status(502).json({ error: e.message }); }
});

// 信号源 ROI 总表（2026-11-15 P0-2）：各模块存档横向聚合——"今天该信谁"
app.get('/api/signalroi', async (req, res) => {
  try { res.json(await buildSignalRoi()); } catch (e) { res.status(502).json({ error: e.message }); }
});

// 雷/利好日历（2026-11-15 P0-3）：解禁/业绩预告/增减持/大宗交易
// + 融资重仓 Top30 合并（2026-11-17 用户：危险度排序的融资重仓股要标注到其他模块）
let marginHeavyCache = { at: 0, data: null };
app.get('/api/riskcalendar', async (req, res) => {
  const days = Math.min(30, Math.max(3, parseInt(req.query.days, 10) || 14));
  try {
    const cal = await buildRiskCalendar(days);
    // 融资重仓（强平压力 critical/high）并入 riskMap → 气泡自动出现在自选/持仓等模块
    try {
      if (!marginHeavyCache.data || Date.now() - marginHeavyCache.at > 30 * 60_000) {
        marginHeavyCache = { at: Date.now(), data: await buildMarginHeavy(state.tradingDay, state.marketSweep?.rows || [], 30).catch(() => null) };
      }
      const heavy = (marginHeavyCache.data?.rows || []).filter((r) => r.riskLevel && r.riskLevel !== 'low')
        .sort((a, b) => ({ critical: 0, high: 1, mid: 2, watch: 3 }[a.riskLevel] ?? 9) - ({ critical: 0, high: 1, mid: 2, watch: 3 }[b.riskLevel] ?? 9))
        .slice(0, 20); // 与杠杆页 Top20 同口径
      for (const r of heavy) {
        const cur = cal.riskMap[r.code] || (cal.riskMap[r.code] = { code: r.code, items: [], worst: 0, bad: false, good: false });
        cur.items.unshift({ kind: `融资重仓·${r.riskLevel === 'critical' ? '强平临界' : r.riskLevel === 'high' ? '高危' : r.riskLevel === 'mid' ? '偏高' : '关注'}`, date: marginHeavyCache.data.date, sev: r.riskLevel === 'critical' || r.riskLevel === 'high' ? 2 : 1, dir: 'bad', detail: `融资余额 ${r.marginYi} 亿 · 占比 ${r.ratio}%${r.repayRatio != null ? ` · 偿还比 ${r.repayRatio}` : ''}${r.pct != null ? ` · 今日 ${r.pct}%` : ''}` });
        cur.items.sort((a, b) => b.sev - a.sev);
        cur.worst = Math.max(...cur.items.map((x) => x.sev));
        cur.bad = true;
        cur.label = cur.items.map((x) => `${x.kind}${x.date ? ' ' + String(x.date).slice(5) : ''}`).join(' · ');
      }
    } catch { /* margin 可选源失败不影响日历 */ }
    res.json(cal);
  } catch (e) { res.status(502).json({ error: e.message }); }
});

// 当前持仓监控（2026-11-15 P0-4）：交易日志未平仓 + 实时浮盈 + 止损/目标位
app.get('/api/holdings', async (req, res) => {
  try { res.json(await buildHoldings()); } catch (e) { res.status(502).json({ error: e.message }); }
});

// 开盘啦涨停池：涨停原因/题材/封单/主力净额（2026-11-15 P1，longhuvip 官方接口）
app.get('/api/kpl', async (req, res) => {
  try {
    const kForce = req.query.force === '1';
    const k = await swrMem('kpl', 'slow', () => getKplMap(kForce), { force: kForce });
    let plates = null;
    if (req.query.plates === '1') {
      const pDay = String(req.query.day || '');
      plates = await swrMem(`kplplates:${pDay}`, 'slow', () => getKplPlates(pDay), { force: kForce }).catch(() => null);
    }
    res.json({ map: k.map, count: Object.keys(k.map).length, day: k.day, plates });
  } catch (e) { res.status(502).json({ error: e.message }); }
});

// 股吧人气排名 Top100（2026-11-15 P1；2026-11-26 补全股票名称/涨跌幅/现价，不再只返回代码）
app.get('/api/poprank', async (req, res) => {
  try {
    const raw = await swrMem('poprank', 'live', () => getPopRank());
    const infoMap = new Map();
    for (const r of state.marketSweep?.rows || []) {
      if (r?.code) infoMap.set(String(r.code), { name: r.name, pct: r.pct, price: r.price });
    }
    for (const list of [state.pools?.zt, state.pools?.zb, state.pools?.dt, state.pools?.prevZt]) {
      for (const r of list || []) {
        if (r?.code && !infoMap.has(String(r.code))) {
          infoMap.set(String(r.code), { name: r.name, pct: r.pct, price: r.price });
        }
      }
    }
    // 启动初期 sweep 未就绪时，对 Top20 补抓实时行情拿名称和涨跌幅
    const missingTop = (raw.rows || []).slice(0, 20).filter((r) => !infoMap.get(r.code)?.name).map((r) => r.code);
    if (missingTop.length) {
      const qs = await getQuotes(missingTop).catch(() => []);
      for (const q of qs || []) {
        if (q?.code) infoMap.set(String(q.code), { name: q.name, pct: q.pct, price: q.price });
      }
    }
    const rows = (raw.rows || []).map((r) => {
      const info = infoMap.get(r.code);
      return info ? { ...r, name: info.name || r.code, pct: info.pct ?? null, price: info.price ?? null } : r;
    });
    const map = {};
    for (const r of rows) map[r.code] = r;
    res.json({ at: raw.at, rows, map });
  } catch (e) { res.status(502).json({ error: e.message }); }
});

// 财联社电报（2026-11-15 P1，A=加急红/B=重要/C=普通）
app.get('/api/cls', async (req, res) => {
  const pages = Math.min(5, Math.max(1, parseInt(req.query.pages, 10) || 1));
  try { res.json({ rows: await getTelegraph(pages), at: Date.now() }); } catch (e) { res.status(502).json({ error: e.message }); }
});

// ETF 买入方案引擎（2026-11-16）：行业主题 ETF 全景 位置分位/拥挤度/YTD/长线档位/逆势埋伏
app.get('/api/etfval', async (req, res) => {
  try { res.json(await buildEtfVal(req.query.force === '1')); } catch (e) { res.status(502).json({ error: e.message }); }
});

// 指数日K（2026-11-17：全局指数条点击进 K 线；sina 支持指数 sym sh000001/sz399001）
// 注意：sinaDaily(code) 内部用 symOf 映射个股前缀，指数 sym（带 sh/sz 前缀）需直连新浪
app.get('/api/indexkline', async (req, res) => {
  const sym = String(req.query.sym || '').trim();
  if (!/^(sh|sz)\d{6}$/.test(sym)) return res.status(400).json({ error: 'sym 需为 sh/sz+6位' });
  const days = Math.min(500, Math.max(20, parseInt(req.query.days, 10) || 120));
  try {
    const r = await fetch(`https://quotes.sina.cn/cn/api/json_v2.php/CN_MarketDataService.getKLineData?symbol=${sym}&scale=240&ma=no&datalen=${days}`, {
      headers: { Referer: 'https://finance.sina.com.cn/', 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(15000),
    });
    const j = JSON.parse(await r.text());
    const bars = (Array.isArray(j) ? j : []).map((x) => [String(x.day).replace(/-/g, ''), +x.open, +x.close, +x.high, +x.low, +x.volume]);
    res.json({ sym, bars });
  } catch (e) { res.status(502).json({ error: e.message }); }
});

// 一进二竞价专项（2026-11-17 P0.5 落地）：昨日首板 × 今日竞价 + 爆量对标（首板清单=本地昨日涨停池 lianban=1）
// 2026-11-19：响应挂 backtest（触板/封板/当日/次日收益，10min 缓存）；当日档缺失时兜底补存（错过 9:26 门控也补）
app.get('/api/yijiner', async (req, res) => {
  try {
    const dayQ = String(req.query.day || '');
    res.json(await swrMem(`yijiner:${dayQ}`, dayQ ? 'slow' : 'live', async () => {
    const build = await buildYiJinEr(dayQ || undefined);
    if (build.isGenuineAuction && !build.fallbackFromMissingToday && build.candidates?.length && build.day === new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' }).replace(/-/g, '')) {
      saveYijinerArchive().catch(() => {});
    }
    return { ...build, backtest: await yijinerBacktest().catch(() => null) };
    }));
  } catch (e) { res.status(502).json({ error: e.message }); }
});

// 股债交汇监测（2026-11-20）：金融线×全A线 累计重合（用户"复盘6次交汇时刻"图）
app.get('/api/converge', async (req, res) => {
  try { res.json(await buildConverge(req.query.force === '1')); } catch (e) { res.status(502).json({ error: e.message }); }
});

// 数据源体检（2026-11-19）：所有关键存档/缓存健康度
app.get('/api/datahealth', async (req, res) => {
  try { res.json(buildDataHealth()); } catch (e) { res.status(502).json({ error: e.message }); }
});

// ETF 期权 PCR（2026-11-19）：上交所 5 只期权标的 认沽/认购 比 + 情绪判读
app.get('/api/pcr', async (req, res) => {
  try { const d = await getOptionPCR(req.query.force === '1'); res.json({ ...d, history: await pcrHistory() }); }
  catch (e) { res.status(502).json({ error: e.message }); }
});

// 寡头护城河（2026-11-17）：16 家真护城河 低估判定 + 提醒
app.get('/api/moat', async (req, res) => {
  try { res.json(await buildMoat(req.query.force === '1')); } catch (e) { res.status(502).json({ error: e.message }); }
});

// 今日/明日大事件 + 操作影响提示（2026-11-17 作战页横幅用）
app.get('/api/events/today', (req, res) => {
  try { res.json(todayTomorrow()); } catch (e) { res.status(502).json({ error: e.message }); }
});

// 彭博新闻标题（Google News RSS 限定 bloomberg.com/news，仅标题+时间+链接，不抓正文）
app.get('/api/bloomberg', async (req, res) => {
  try { res.json({ rows: await getBloombergNews(req.query.force === '1'), at: Date.now() }); }
  catch (e) { res.status(502).json({ error: e.message, rows: [] }); }
});

// 长线/躺平：红利养老攒股息筛选（连续分红/股息率/派息率/ROE代理）
app.get('/api/dividend', async (req, res) => {
  try { res.json(await buildDividend()); } catch (e) { res.status(502).json({ error: e.message, rows: [] }); }
});

// 长线/躺平：ETF 买入持有 + 月定投回测
app.get('/api/etfbacktest', async (req, res) => {
  try {
    const years = Math.min(10, Math.max(1, Number(req.query.years) || 5));
    const monthly = Math.min(100000, Math.max(100, Number(req.query.monthly) || 1000));
    res.json(await buildEtfBacktest(years, monthly));
  } catch (e) { res.status(502).json({ error: e.message, rows: [] }); }
});

// 游资席位榜（东财营业部统计，15 分钟缓存；知名席位名单为人工整理，仅供参考）
const hotMoneyCache = { at: 0, data: null, cycle: null };
app.get('/api/hotmoney', async (req, res) => {
  const cycle = String(req.query.cycle || '01');
  try {
    if (hotMoneyCache.data && Date.now() - hotMoneyCache.at < 15 * 60_000 && hotMoneyCache.cycle === cycle) {
      return res.json(hotMoneyCache.data);
    }
    const data = await getHotMoney(cycle);
    hotMoneyCache.at = Date.now();
    hotMoneyCache.data = data;
    hotMoneyCache.cycle = cycle;
    res.json(data);
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});

// 游资接力闭环：营业部快照差分 → 新买入事件次日收益统计（从接入日起积累）
const seatCache = { at: 0, data: null };
app.get('/api/seats/stats', async (req, res) => {
  try {
    if (seatCache.data && Date.now() - seatCache.at < 15 * 60_000) return res.json(seatCache.data);
    if (state.tradingDay) await ensureSeatSnapshot(state.tradingDay).catch(() => {});
    const data = buildSeatStats();
    seatCache.at = Date.now();
    seatCache.data = data;
    res.json(data);
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});

// 期指持仓趋势（RPT_FUTU_NET_POSITION：单合约近N日多空合计+现货指数+基差，go-stock 同款主源）
const futuTrendCache = new Map(); // key: variety|contract|days → { at, data }
app.get('/api/futupos/trend', async (req, res) => {
  try {
    const variety = String(req.query.variety || 'IF').toUpperCase();
    const days = Number(req.query.days) || 60;
    const contract = String(req.query.contract || '').toUpperCase();
    const key = variety + '|' + contract + '|' + days;
    const hit = futuTrendCache.get(key);
    if (hit && Date.now() - hit.at < 30 * 60_000) return res.json(hit.data);
    const data = await buildFutuTrend(variety, { contract, days });
    if (!data.error) futuTrendCache.set(key, { at: Date.now(), data });
    res.json(data);
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});

// 期指会员多空持仓（中信期货等重点机构净空单/净多单；东财数据中心，T 日盘后落盘）
// 附带现货快照摘要（spot）供前端做「期指 × 现货」交叉验证
function spotSummary() {
  const t = state.tick;
  if (!t) return null;
  return {
    phase: state.phase || null,
    indices: (t.indices || []).map((i) => ({ name: i.name, pct: i.pct })),
    advancers: t.advancers ?? null, decliners: t.decliners ?? null,
    amount2m: t.amount2m ?? null, amountDeltaPct: t.amountDeltaPct ?? null,
    ztCount: t.ztCount ?? null, dtCount: t.dtCount ?? null, zbCount: t.zbCount ?? null,
    zhaRate: t.zhaRate ?? null, maxLianban: t.maxLianban ?? null,
    cycleStage: t.emotionLabel || null,
  };
}
let globalQuickCache = { at: 0, data: null };
let globalQuickInflight = null;
function getGlobalSWR() {
  if (!globalQuickInflight && (!globalQuickCache.data || Date.now() - globalQuickCache.at >= 180_000)) {
    globalQuickInflight = getGlobal().then((d) => {
      if (Array.isArray(d) && d.length) globalQuickCache = { at: Date.now(), data: d };
    }).catch(() => {}).finally(() => { globalQuickInflight = null; });
  }
  return globalQuickCache.data;
}

app.get('/api/futupos', async (req, res) => {
  try {
    const date = String(req.query.date || '');
    if (date && !/^\d{8}$/.test(date)) return res.status(400).json({ error: 'date 需为 yyyyMMdd' });
    if (!date && state.tradingDay) await ensureFutuPosSnapshot(state.tradingDay).catch(() => {});
    const built = buildFutuPos(date || undefined);
    // 仅当查看最新交易日时附带实时现货/外盘/国家队ETF联动，避免切历史日期错配
    const isLatest = !date || (built.date && state.tradingDay && built.date === state.tradingDay);
    const spot = isLatest ? spotSummary() : null;
    const natflow = isLatest ? await buildNatFlow(false).catch(() => null) : null;
    const ifTrend = isLatest ? (futuTrendCache.get('IF||60')?.data || null) : null;
    if (isLatest && !ifTrend) {
      buildFutuTrend('IF', { days: 60 }).then((d) => { if (!d.error) futuTrendCache.set('IF||60', { at: Date.now(), data: d }); }).catch(() => {});
    }
    const globalQuotes = isLatest ? getGlobalSWR() : null;
    const pcr = isLatest ? getOptionPCRSWR() : null;
    const scorecard = buildFutuScorecard(built, { spot, natflow, ifTrend, globalQuotes, pcr });
    res.json({ ...built, spot, scorecard });
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});

// 交易日志（2026-11-14 参考 vibe-astock）：手动录入买卖流水，自动标注入场日情绪/板位，FIFO 配对分组胜率
app.get('/api/tradelog', async (req, res) => {
  try { res.json(await buildTradelog()); } catch (e) { res.status(502).json({ error: e.message }); }
});
app.post('/api/tradelog', async (req, res) => {
  try {
    const r = await tlAddTrade(req.body || {});
    if (r.error) return res.status(400).json(r);
    res.json(r);
  } catch (e) { res.status(502).json({ error: e.message }); }
});
app.put('/api/tradelog', async (req, res) => {
  try {
    const r = await tlUpdateTrade(String(req.body?.id || ''), req.body || {});
    if (r.error) return res.status(400).json(r);
    res.json(r);
  } catch (e) { res.status(502).json({ error: e.message }); }
});
app.delete('/api/tradelog', (req, res) => {
  const r = tlDeleteTrade(String(req.query.id || ''));
  if (r.error) return res.status(400).json(r);
  res.json(r);
});

// 手动回溯填充近 N 个交易日存档（东财失败自动降级中金所 CSV）
app.get('/api/futupos/backfill', async (req, res) => {
  try {
    const days = Math.min(Number(req.query.days) || 10, 30);
    const out = await backfillFutuPos(days);
    res.json({ ok: true, backfilled: out, dates: futuPosDates() });
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});

// 信号闭环统计：各类信号的次日收益与胜率
app.get('/api/signals/stats', (req, res) => {
  try {
    res.json(buildSignalStats());
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// 竞价雷达（9:15-9:25 真实竞价；其余为预演；9:25 定稿存档，收盘回填复盘）
const lhbCache = { date: null, codes: [] };
const auctionCache = { at: 0, data: null };
let lastAuctionSnapSave = 0; // 竞价存档节流（竞价中每 30 秒一存，保证 9:25 定稿有数据）

// 首盘涨幅对标动态补齐（2026-11-08）：旧竞价存档没有 prevPct/gapAhead 字段，
// 返回前用日线历史库现算填充（不落盘）——昨收/前收固定不变，与采集时点无关，结果与实时扫描一致
// openPct = 首盘涨幅（当日开盘至今实时涨幅；盘后=当天收盘涨幅）——sweep 实时快照按 code 取，
// 与竞价涨幅 gap 并排：「竞价强 → 首盘延续=确认，首盘回落=骗炮」（2026-11-08 用户需求）
function withBenchmark(rows, snapDate = null) {
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
  const sameDayAsSweep = !snapDate || snapDate === state.tradingDay;
  const sweepMap = (sameDayAsSweep && state.marketSweep) ? new Map(state.marketSweep.rows.map((x) => [x.code, x])) : null;
  const closeAt = (() => {
    if (!state.tradingDay) return 0;
    const y = +state.tradingDay.slice(0, 4), m = +state.tradingDay.slice(4, 6), d = +state.tradingDay.slice(6, 8);
    return new Date(`${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}T15:00:00+08:00`).getTime();
  })();
  const sweepFresh = !!(sameDayAsSweep && state.marketSweep && state.marketSweep.updatedAt >= closeAt);
  for (const r of rows || []) {
    // 首盘涨幅：当日实时快照的涨幅（快照时间 ≥ 存档日收盘才有效，防止把过期涨幅错配当首盘）
    if (r.openPct == null && sweepFresh && sweepMap) {
      const s = sweepMap.get(r.code);
      if (s && Number.isFinite(s.pct)) r.openPct = +s.pct.toFixed(2);
    }
    // 竞价换手补齐（2026-11-08 新口径）：旧存档行用 amount/floatCap 现算——两者都是采集时固化的，
    // 换手值与实时计算完全一致
    if (r.openTurnoverPct == null && Number.isFinite(r.amount) && r.floatCap > 0) {
      r.openTurnoverPct = +((r.amount / r.floatCap) * 100).toFixed(2);
    }
    if (r.prevPct != null) continue;
    const hist = historyState.bars[r.code];
    if (!hist || hist.length < 2) continue;
    let h = hist;
    if (h.length && h.at(-1)[0] === today) h = h.slice(0, -1); // 剔除今日柱（盘中/竞价时段）
    if (h.length < 2 || h.at(-1)[2] <= 0 || h.at(-2)[2] <= 0) continue;
    const prevPct = +((h.at(-1)[2] / h.at(-2)[2] - 1) * 100).toFixed(2);
    r.prevPct = prevPct;
    if (r.gap != null) r.gapAhead = +(r.gap - prevPct).toFixed(2);
  }
  return rows;
}
let auctionFinalDay = null;  // 已做 9:25 定稿刷新的日期（每日一次）
const earnCache = { at: 0, data: null };

// 竞价数据带缓存获取（/api/auction、/api/playbook、/api/opportunity 共用同一份，保证口径一致）
async function getAuctionCached() {
  const phase = marketPhase();
  const lhbDate = state.pools.prevDate;
  if (lhbDate && lhbCache.date !== lhbDate) {
    try {
      lhbCache.codes = await getLHBCodes(lhbDate);
      lhbCache.date = lhbDate;
      console.log('[lhb] 昨日龙虎榜', lhbDate, '·', lhbCache.codes.length, '只');
    } catch { /* 失败用空集，下轮重试 */ }
  }
  if (Date.now() - auctionCache.at > 10_000 || !auctionCache.data) {
    auctionCache.data = await auctionScan(state.marketSweep, state.pools, phase, { lhbCodes: new Set(lhbCache.codes), lhbDate }).catch(() => auctionCache.data);
    auctionCache.at = Date.now();
  }
  return auctionCache.data;
}
// 竞价快照统一解析（2026-11-11 修复：操作手册/机会榜此前直接用 getAuctionCached() 的实时扫描，
// 而雷达在盘中/盘后优先返回「当日 9:25 竞价定稿存档」→ 同一套打分规则喂不同数据，
// 手册与雷达的竞价结论必然不一致。现三处共用本函数，保证口径完全同源（保留雷达口径）。
// 解析顺序：① 9:25-9:30 定稿冻结（每日一次实时刷新换成真定稿）
//           ② 盘中/盘后优先当日竞价定稿存档（rows>0）
//           ③ 都没有才回退实时扫描（预演口径：pct=当日实时涨幅，非 9:25 竞价涨幅）
async function resolveAuctionSnapshot() {
  const phase = marketPhase();
  if (phase === 'auction_end' && state.tradingDay) {
    const snap = getAuctionByDate(state.tradingDay);
    if (snap && (snap.rows || []).length > 0) {
      // 每日一次定稿刷新：竞价中的渐进存档用的是 9:24:xx 数据，而 9:25-9:30
      // 东财/新浪返回的就是定稿价——用一次实时扫描换成真正的 9:25 定稿再冻结
      // （扫描失败/为空则保留竞价存档，绝不把用户留在空页面）
      if (auctionFinalDay !== state.tradingDay) {
        auctionFinalDay = state.tradingDay;
        try {
          const fresh = await auctionScan(state.marketSweep, state.pools, phase, { lhbCodes: new Set(lhbCache.codes), lhbDate: state.pools.prevDate });
          if (fresh && fresh.rows.length > 0) {
            const payload = {
              date: state.tradingDay, savedAt: Date.now(), mode: fresh.mode,
              lhbDate: state.pools.prevDate, rows: fresh.rows.map((r) => ({ ...r })), directions: fresh.directions,
            };
            // 9:25 定稿时同步固化竞价口径的 20cm/30cm 同题材龙头（绝不盘后被收盘行情覆盖）
            try { payload.crossBoard = buildCrossBoardLeaders(state.marketSweep, fresh.directions || []); } catch { /* ignore */ }
            // 竞价结论定格（2026-11-12 用户：竞价结束就应该固定的，到明天再改动）——
            // verdict/strategies 只在 9:25 定稿这一刻算一次存进档，盘中/盘后/次日回看全读这份，
            // 不再随 state（大盘环境/龙头池/分时量）盘中漂移。
            try { payload.verdict = { ...buildAuctionVerdict(state, payload, state.tradingDay), frozenAt: Date.now() }; } catch { /* 结论算失败不阻塞定稿 */ }
            try { payload.strategies = buildAuctionStrategies(state, payload); } catch { /* 同上 */ }
            saveAuctionSnapshot(state.tradingDay, payload, true);
            const fin = getAuctionByDate(state.tradingDay);
            if (fin) return { snap: fin, mode: fin.mode, frozen: true };
          }
        } catch { /* 刷新失败用竞价存档 */ }
      }
      return { snap, mode: snap.mode, frozen: true };
    }
  }
  // 非竞价时段（盘中 open / 盘后 closed）优先返回当日竞价定稿存档（2026-11-08 修复）：
  // 此前直接落实时扫描（mode=preview），sweep 的 pct 是「开盘至今实时涨幅」，却在前端
  // 被标成「昨日涨幅(预演)」→ 用户看到的竞价涨幅列全是当天实时涨幅填充（周末=当天收盘涨幅）。
  // 当日有竞价定稿（rows>0）就用定稿数据——那才是 9:25 的真竞价涨幅；没有存档才回退预演扫描。
  if (phase !== 'auction' && phase !== 'auction_end') {
    const todayKey = state.tradingDay || new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' }).replace(/-/g, '');
    const snap = getAuctionByDate(todayKey);
    if (snap && snap.mode === 'auction' && (snap.rows || []).length > 0) {
      if (!snap.verdict && phase === 'open') {
        try {
          snap.verdict = { ...buildAuctionVerdict(state, snap, todayKey), frozenAt: Date.now(), lazyFrozen: true };
          snap.strategies = buildAuctionStrategies(state, snap);
          saveAuctionSnapshot(todayKey, snap, true);
        } catch { /* 补算失败退回实时计算 */ }
      }
      return { snap: { ...snap, mode: 'archive' }, mode: 'archive', frozen: !!snap.verdict };
    }
    // 竞价雷达只展示真正的 9:25 竞价快照：非竞价时段且当日漏采竞价快照时，
    // 自动回看最近一份真实竞价快照，绝不用盘中/收盘全天数据冒充竞价
    for (const d of (listAuctionDates() || [])) {
      const s = getAuctionByDate(d);
      if (s && s.mode === 'auction' && (s.rows || []).length > 0) {
        return {
          snap: {
            ...s,
            mode: 'archive',
            fallbackFromMissingToday: true,
            note: `今日(${todayKey})无 9:25 竞价快照，已自动回看最近一份 9:25 竞价存档（${d}）`,
          },
          mode: 'archive',
          frozen: !!s.verdict,
        };
      }
    }
    return {
      snap: { mode: 'archive', rows: [], directions: [], note: '暂无 9:25 竞价快照（交易日 9:15-9:25 自动采集定稿）' },
      mode: 'archive',
      frozen: false,
    };
  }
  const result = await getAuctionCached();
  // 同步给 plan 推荐用：竞价方向强度加成依赖它（此前只存在模块局部变量里，加成恒为 0）
  state.auctionCache = result;
  // 竞价渐进存档：竞价中（9:15-9:25）按 30 秒节流渐进保存（可覆盖），保证 9:25 定稿
  // 冻结时一定有最后一份竞价数据；但空结果绝不落盘（0 候选的坏档会在 9:25 被冻结锁死）
  // 2026-11-12 修：9:15-9:20 东财/新浪还在返回昨日收盘价（实测 9:15:24 落盘的存档里
  // price=前收盘、gap=昨日涨幅），此刻存盘会在「没人开页面、9:25 定稿没跑到」时留下一个
  // 把昨日涨幅当成今日竞价的坏档（尾盘/复盘次日验证读它就是错的：德龙汇能 +6.42% 实为 -3.16%）。
  // 统一从 9:20 起才允许渐进存档（9:20 也是各家策略的标准采集点），9:25 定稿照旧覆盖。
  // 同时只存竞价时段（auction/auction_end）的真竞价档：盘中 open/盘后 closed 的扫描是
  // mode='preview'（gap=当日实时涨幅），存下来会被 resolveAuctionSnapshot 改标 archive
  // 冒充 9:25 定稿，前端就把收盘涨幅显示成竞价高开。
  const _sp = new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai' });
  const _mins = Number(_sp.slice(11, 13)) * 60 + Number(_sp.slice(14, 16));
  if ((phase === 'auction' || phase === 'auction_end') && state.tradingDay && result.rows.length > 0 && _mins >= 9 * 60 + 20) {
    const now = Date.now();
    if (now - lastAuctionSnapSave > 30_000) {
      lastAuctionSnapSave = now;
      const overwrite = phase === 'auction' || phase === 'auction_end'; // 定稿前可覆盖，定稿后锁定
      let cb = [];
      try { cb = buildCrossBoardLeaders(state.marketSweep, result.directions || []); } catch { /* ignore */ }
      saveAuctionSnapshot(state.tradingDay, {
        date: state.tradingDay, savedAt: now, mode: result.mode,
        lhbDate: state.pools.prevDate, rows: result.rows.map((r) => ({ ...r })), directions: result.directions, crossBoard: cb,
      }, overwrite);
    }
  }
  return { snap: result, mode: result.mode, frozen: false };
}

app.get('/api/auction', async (req, res) => {
  const date = String(req.query.date || '');
  if (/^\d{8}$/.test(date)) {
    const snap = getAuctionByDate(date);
    // 历史回看：严格只用该日 9:25 竞价快照数据（含固化 crossBoard，旧存档则仅从 snap.rows 推导，不混入今日收盘）
    const crossBoard = snap
      ? ((snap.crossBoard && snap.crossBoard.length) ? snap.crossBoard : buildCrossBoardFromAuctionRows(snap.rows, snap.directions || []))
      : [];
    return res.json(snap
      ? { ...snap, rows: withBenchmark([...(snap.rows || [])], snap.date || date), crossBoard, verdict: snap.verdict || buildAuctionVerdict(state, snap, date), strategies: snap.strategies || buildAuctionStrategies(state, snap) }
      : { mode: 'archive', rows: [], directions: [], crossBoard: [], note: '该日无竞价存档' });
  }
  const { snap, mode, frozen } = await resolveAuctionSnapshot();
  const phase = marketPhase();
  const inLiveAuction = phase === 'auction' || phase === 'auction_end';
  // 跨板块龙头提醒：竞价雷达严格只给竞价口径（9:15-9:30 实时竞价或 9:25 固化快照），盘中实时版移至「盘中打板」
  let crossBoard = [];
  try {
    if (inLiveAuction) crossBoard = buildCrossBoardLeaders(state.marketSweep, snap.directions || []);
    else if (snap.crossBoard?.length) crossBoard = snap.crossBoard;
    else crossBoard = buildCrossBoardFromAuctionRows(snap.rows, snap.directions || []);
  } catch { /* 快照缺失时降级为空 */ }
  res.json({
    ...snap, rows: withBenchmark([...(snap.rows || [])], snap.date || null), mode,
    ...(frozen ? { frozen: true } : {}),
    ...(mode === 'preview' ? { previewGapLive: phase === 'open' } : {}),
    crossBoard,
    verdict: snap.verdict || buildAuctionVerdict(state, snap),
    strategies: snap.strategies || buildAuctionStrategies(state, snap),
  });
});

// 盘中打板（ticai-daban 两层打板移植）：盘前结构闸候选池 + 盘中 09:31-10:30 L/G 半路信号 + V5融合分 + 盘中实时同题材 20cm/30cm 龙头
const dabanCache = { at: 0, data: null };
app.get('/api/daban', async (req, res) => {
  try {
    const phase = marketPhase();
    if (Date.now() - dabanCache.at > 15_000 || !dabanCache.data) {
      dabanCache.data = await dabanScan(state, phase).catch((e) => ({ error: e.message, structPool: [], signals: [], picks: [] }));
      dabanCache.at = Date.now();
    }
    const result = dabanCache.data;
    // ① 盘中信号命中 → 存档（买入窗内渐进覆盖）
    if (state.tradingDay && result.inWindow && (result.signals || []).length > 0) {
      saveDabanSnapshot(state.tradingDay, { date: state.tradingDay, savedAt: Date.now(), picks: result.picks, signals: result.signals }, true);
    }
    // ② 盘中实时同题材 20cm/30cm 龙头（从竞价雷达拆分到此，严格对应盘中实时行情）
    let crossBoard = [];
    try {
      const { snap } = await resolveAuctionSnapshot();
      crossBoard = buildCrossBoardLeaders(state.marketSweep, snap?.directions || []);
    } catch { /* 降级为空 */ }
    // ③ 回填已存档信号的次日溢价 + 附带存档列表（复盘闭环）
    backfillDabanArchive();
    res.json({ ...result, crossBoard, archive: dabanArchive() });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// 竞价雷达 · GitHub 开源策略（独立产出，不影响原竞价雷达）
app.get('/api/auction/gh', async (req, res) => {
  try {
    const phase = marketPhase();
    let snap = null, src = 'live';
    // 与原竞价雷达同口径：当日有存档优先用存档（休市/盘后实时扫描可能为空）
    if ((phase === 'open' || phase === 'closed') && state.tradingDay) snap = getAuctionByDate(state.tradingDay);
    if (snap && (snap.rows || []).length) src = 'today';
    if (!snap || !(snap.rows || []).length) snap = await getAuctionCached();
    // 今日无存档且实时为空（如盘前/休市）：回退最近一个有数据的竞价存档，保证面板有产出
    if (!snap || !(snap.rows || []).length) {
      for (const d of (listAuctionDates() || [])) { const s = getAuctionByDate(d); if (s && (s.rows || []).length) { snap = s; src = 'archive:' + d; break; } }
    }
    const out = buildGhAuction(state, snap);
    out._src = src;
    res.json(out);
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

// 统一避雷闸门状态（哪些票被 ST/退市/业绩暴雷/新闻风险 拦下了）
app.get('/api/riskgate', (req, res) => {
  try { res.json({ ok: true, ...riskGateStatus() }); } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

// 尾盘选股 · 次日竞价验证（昨日三票 → 今日竞价 记分卡 + 今日三票 → 明日竞价 待验证）
app.get('/api/tailpick/verify', async (req, res) => {
  try { res.json(await buildTailVerify()); } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

// 尾盘选股补充（GitHub 三家精华，独立产出，不影响原尾盘战法 TailPick）
const tailGhCache = { at: 0, data: null };
app.get('/api/tailgh', async (req, res) => {
  try {
    if (Date.now() - tailGhCache.at > 20_000 || !tailGhCache.data) {
      tailGhCache.data = await buildTailGh(state).catch((e) => ({ ok: false, error: e.message, picks: [] }));
      tailGhCache.at = Date.now();
    }
    res.json(tailGhCache.data);
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

// 尾盘打板 · 冷门补涨（移植 dabanv2 Alpha：涨停股按 z量比+z截面ATV 最低取 Top3）
const tailDabanCache = { at: 0, data: null };
app.get('/api/taildaban', (req, res) => {
  try {
    if (Date.now() - tailDabanCache.at > 20_000 || !tailDabanCache.data) {
      tailDabanCache.data = buildTailDaban(state);
      tailDabanCache.at = Date.now();
    }
    res.json(tailDabanCache.data);
  } catch (e) { res.status(500).json({ ok: false, error: e.message, picks: [] }); }
});

// 盘前授权（quant-forge 式：A~D 授权 + 仓位上限 + 外围闸门 + 数据缺失禁手）
const pmdCache = { at: 0, data: null };
app.get('/api/premarket-decision', async (req, res) => {
  try {
    if (Date.now() - pmdCache.at > 20_000 || !pmdCache.data) {
      pmdCache.data = await buildPremarketDecision(state).catch((e) => ({ ok: false, error: e.message }));
      pmdCache.at = Date.now();
    }
    res.json(pmdCache.data);
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

// 盘前决策快照：今日/历史某日的决策时间线（8:00-10:00 每 5 分钟一档）
app.get('/api/decision/dates', (req, res) => res.json(listDecisionDates()));
app.get('/api/decision', (req, res) => {
  const date = String(req.query.date || '');
  if (/^\d{8}$/.test(date)) {
    return res.json(getDecisionByDate(date) || { date, snapshots: [], note: '该日无决策快照' });
  }
  const today = state.tradingDay ? getDecisionByDate(state.tradingDay) : null;
  res.json({
    tradingDay: state.tradingDay,
    snapshots: today?.snapshots || [],
    dates: listDecisionDates().slice(0, 10),
    note: today ? null : '今日暂无快照（交易日 8:00 起自动记录，覆盖盘前+首盘）',
  });
});

// 大盘云图：全市场按行业分格的涨跌热力图（基于本地全市场快照，无额外请求）
app.get('/api/heatmap', (req, res) => {
  const hm = buildHeatmap(state.marketSweep, state.pools);
  if (!hm) return res.json({ groups: [], meta: { total: 0, industries: 0, updatedAt: null, note: '等待全市场快照' } });
  res.json(hm);
});

// 美国经济数据日历（C4）：官方固定规律推算，无免费结构化源
app.get('/api/macro', (req, res) => {
  const days = Math.min(90, Math.max(1, Number(req.query.days) || 30));
  res.json(buildMacroCalendar(days));
});

// 每日宏观速览：盘前页顶部展示的结构化简报
app.get('/api/macrobrief', (req, res) => {
  const d = getMacroBrief(String(req.query.date || '').trim());
  if (!d) return res.status(404).json({ error: '暂无该日期宏观速览' });
  res.json(d);
});

// 美国大选周期 · 阶段胜率参考（总统周期位置 + 各阶段方向胜率）
app.get('/api/election', (req, res) => {
  res.json(getElectionOutlook());
});

// 大单监控：分钟量能推断的主动大单（监控列表=自选+picks+涨停池，服务端 30 秒一轮）
app.get('/api/bigorder', (req, res) => {
  res.json(getBigOrderStatus());
});

// 美股大公司财报日历（SEC EDGAR 驱动，含缓存+限流；日期为推算区间非官方确认日）

// 事件结果标注（2026-11-06）：刚过（-3~0 天）的大事件用 7×24 快讯回溯，
// 标题关键词判利好/利空。判定保守：无明显信号词只给快讯不给方向；
// 超出快讯覆盖窗（约 2 天）的老事件不标，不伪造结果。
const EV_GOOD = ['降息', '超预期', '大增', '预增', '大涨', '利好', '提振', '回暖', '新高', '中标', '突破'];
const EV_BAD = ['加息', '不及预期', '大跌', '下滑', '萎缩', '利空', '立案', '减持', '衰退', '暴跌', '重挫', '上调'];
function eventResultOf(e, news) {
  const keys = [];
  if (e.bank) { const m = { 美联储: ['美联储', 'Fed', 'FOMC'], 欧央行: ['欧洲央行', '欧银'], 日央行: ['日本央行', '日银'], 英央行: ['英国央行', '英银'], 中国央行: ['LPR'] }; keys.push(...(m[e.bank] || [e.bank])); }
  if (e.title) for (const w of ['非农', 'CPI', 'PPI', 'PCE', '纪要', 'GDP', 'PMI']) if (String(e.title).includes(w)) keys.push(w);
  if (e.company) keys.push(e.company);
  if (!keys.length) return null;
  // 有明确时刻的事件（如 CPI 21:30）从事件时刻起算——避免匹配到"今晚揭晓"这类会前预告稿
  const d0 = new Date(e.date + 'T00:00:00+08:00').getTime();
  let startMs = d0;
  if (e.time && /^\d{2}:\d{2}$/.test(String(e.time))) startMs = d0 + (+String(e.time).slice(0, 2)) * 3600000 + (+String(e.time).slice(3, 5)) * 60000;
  const hits = news.filter((n) => n.time && n.time >= startMs && n.time <= startMs + 4 * 86400000 && keys.some((k) => (n.title || '').includes(k)));
  if (!hits.length) return null;
  // 取事件后最早一条（最贴近事件本身的定性报道），而不是最新一条——老事件的后续追踪稿常跑题
  const first = [...hits].sort((a, b) => (a.time || 0) - (b.time || 0))[0];
  const title = first.title || '';
  const good = EV_GOOD.filter((w) => title.includes(w)).length;
  const bad = EV_BAD.filter((w) => title.includes(w)).length;
  let verdict = good > bad ? '利好' : bad > good ? '利空' : '';
  if (!verdict) {
    // 信号词打平时（如"超预期+加息预期升温"互相抵消），用方向明确的短语裁决：
    // 鹰派表述=利空 / 鸽派表述=利好（"暂停加息/不加息"是宽松方向，不算鹰派）
    if (/加息(预期)?升温|强化[^，。]{0,6}加息|鹰派/.test(title)) verdict = '利空';
    else if (/降息(预期)?升温|鸽派|暂停加息|年内不[^，。]{0,2}加息|放鸽|转向宽松/.test(title)) verdict = '利好';
  }
  // 实际/预期值抽取（2026-11-13 用户：结果要定期抓出来）：只在标题明确带 同比/环比/公布/报/升至/降至/预期
  // 上下文时才取数，避免把行情稿里的金价涨幅误当数据实际值；抽不到就不填（诚实）
  let actual = null, expect = null;
  const expM = title.match(/预期[约是为]?\s*([-+]?\d+\.?\d*)\s*%/);
  if (expM) expect = expM[1] + '%';
  const actM = title.match(/(?:同比|环比|公布[为值]?|报|升至|降至|涨至)\s*([-+]?\d+\.?\d*)\s*%/);
  if (actM) actual = actM[1] + '%';
  return { verdict, headline: title, at: first.time, ...(actual ? { actual } : {}), ...(expect ? { expect } : {}) };
}

// 重要事件线：美国宏观 + 美股财报 + 港股财报 排成一条时间线（2026-11-06 合并，替代原两个面板）
const eventsCache = { at: 0, data: null };
app.get('/api/events/calendar', async (req, res) => {
  const days = Math.min(240, Math.max(30, Number(req.query.days) || 180));
  try {
    if (Date.now() - eventsCache.at > 10 * 60_000 || !eventsCache.data || eventsCache.days !== days) {
      const [macro, cb, usearn] = await Promise.all([
        Promise.resolve(buildMacroCalendar(days)),
        Promise.resolve(buildCentralBankCalendar(days)),
        buildEarningsCalendar(days).catch(() => ({ events: [] })),
      ]);
      const events = [
        // FOMC 决议不再丢弃（此前被 filter 掉且央行表未补 → 面板上从没有过美联储决议），与纪要一样归入央行类
        ...(macro.events || []).map((e) => e.kind === 'fomc' || e.kind === 'fedminutes' ? { ...e, kind: 'centralbank', bank: '美联储', region: '美联储' } : { ...e, origKind: e.kind, kind: 'macro', region: '美国' }),
        ...cb.map((e) => ({ ...e, region: e.bank })),
        ...((usearn.events || []).map((e) => ({ ...e, kind: 'usEarnings', region: '美股' }))),
        ...getHKEarningsCalendar(days).map((e) => ({ ...e, region: '港股' })),
      ].sort((a, b) => String(a.date).localeCompare(String(b.date)));
      // 刚过一周（-7~0 天）的事件回溯结果（快讯匹配 + 关键词判利好/利空，2026-11-12 用户：过去一周也要保留并给结论）
      const newsNow = await getNews(3000, 56).catch(() => []); // 并行深拉 56 页≈7 天（8 页/批，约 5 秒）
      for (const e of events) { const r = eventResultOf(e, newsNow); if (r) e.result = r; }
      // 人工维护的宏观结果覆盖（美国宏观无免费自动源）：填了 actual/verdict 就按 kind+日期(±5天)匹配，校正日期并挂结果
      try {
        const macroResults = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'macro-results.json'), 'utf8'));
        const MACRO_KINDS = ['jobs', 'cpi', 'ppi', 'gdp', 'pce', 'pmi'];
        for (const e of events) {
          const ek = e.origKind || e.kind;
          if (!MACRO_KINDS.includes(ek)) continue;
          let best = null, bestDiff = 999;
          for (const r of (Array.isArray(macroResults) ? macroResults : [])) {
            if (!r || r.kind !== ek || !r.date) continue;
            const diff = Math.abs((new Date(r.date + 'T00:00:00+08:00') - new Date(e.date + 'T00:00:00+08:00')) / 86400000);
            if (diff <= 5 && diff < bestDiff) { best = r; bestDiff = diff; }
          }
          if (best && (best.verdict || best.actual)) {
            const parts = [];
            if (best.actual) parts.push('实际 ' + best.actual);
            if (best.expect) parts.push('预期 ' + best.expect);
            if (best.note) parts.push(best.note);
            e.result = { verdict: best.verdict || '', actual: best.actual || '', expect: best.expect || '', headline: parts.join(' · '), manual: true };
            if (best.date !== e.date) { e.date = best.date; e.daysAhead = Math.round((new Date(best.date + 'T00:00:00+08:00') - Date.now()) / 86400000); }
          }
        }
      } catch { /* 无结果文件则跳过 */ }
      eventsCache.data = {
        days, events,
        note: '过去7天 + 未来180天：宏观=BLS/BEA 官方日程硬表（2026-11 核对，表外月份推算并标注）；央行决议=官方行事历（欧/日/英 2026 已核，2027 待公布；LPR=20日逢周末顺延）；美股财报=SEC EDGAR 8-K 历史推算；港股财报=披露规律推算窗口 ±5 天。刚过一周内的事件由 7×24 快讯回溯标注 利好/利空（保守：无信号词只给快讯不强行给方向）',
        sources: { macro: macro.source, us: 'SEC EDGAR', hk: '披露规律推算' },
      };
      eventsCache.days = days;
      eventsCache.at = Date.now();
    }
    res.json(eventsCache.data);
  } catch (e) { res.status(502).json({ error: e.message }); }
});

app.get('/api/earnings/us', async (req, res) => {
  const days = Math.min(180, Math.max(1, Number(req.query.days) || 45));
  try {
    res.json(await buildEarningsCalendar(days));
  } catch (e) {
    console.warn('[earnings] 接口失败', e.message);
    res.json({ events: [], note: '财报日历拉取失败：' + e.message, source: 'SEC EDGAR', unavailable: [] });
  }
});

// 异动监控：当日实时事件（服务端全市场帧对比，持久化）
app.get('/api/anomaly/today', (req, res) => {
  const events = todayEvents();
  // 用服务端 dayOf 口径推日期，避免 UTC toISOString 在凌晨算出前一天
  const day = events.length ? dayOf(events[events.length - 1].t) : dayOf();
  res.json({ date: day, count: events.length, events: events.slice(-300).reverse() });
});

// 异动记录日期列表（倒序，供复盘选择）
app.get('/api/anomaly/dates', (req, res) => res.json(anomalyDates()));

// 某日异动复盘（聚合统计 + 次日参考）
app.get('/api/anomaly/review', (req, res) => {
  const date = String(req.query.date || '');
  if (!/^\d{8}$/.test(date)) return res.status(400).json({ error: 'bad date, want yyyyMMdd' });
  res.json(buildAnomalyReview(date));
});

// 开盘前操作手册：昨日复盘 + 今日竞价实况 + 大盘环境 → 场景化操作方案
app.get('/api/playbook', async (req, res) => {
  try {
    // 与 /api/auction 共用同一份快照解析（2026-11-11 修复：此前手册直接用实时扫描，
    // 与雷达的 9:25 定稿存档不同源 → 竞价结论不一致）
    const { snap } = await resolveAuctionSnapshot();
    res.json(buildPlaybook(state, snap));
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});

// 今日机会榜：昨日复盘主线 × 今日竞价验证 × 首板/连板/竞价强票 → 一屏选票
app.get('/api/opportunity', async (req, res) => {
  try {
    // 同上：与竞价雷达共用快照解析，保证口径一致
    const { snap } = await resolveAuctionSnapshot();
    res.json(buildOpportunity(state, snap));
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});

// 封板候选：盘中实时扫描「即将封板」的票（异动监控页快速买入辅助）
app.get('/api/sealup', (req, res) => {
  try {
    res.json(buildSealupCandidates(state, { bigorder: getBigOrderStatus() }));
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});

// ETF盘中分钟观测：篮子分时成交 vs 前5日同时刻、放量倍数、异动分钟、疑似托底
app.get('/api/etfminute', async (req, res) => {
  try {
    const force = req.query.force === '1';
    res.json(await swrMem('etfminute', 'live', () => buildEtfMinute({ force }), { force }));
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});

// 龙头分层动态池（总龙头/龙二/分支龙头 + 进出状态）
app.get('/api/leaders', (req, res) => {
  res.json(buildLeaderPool(state.pools, state.tradingDay));
});

// 板块内对比：同行业排名 + 能不能买评价
app.get('/api/peers', (req, res) => {
  const code = String(req.query.code || '').trim();
  if (!/^[0-9]{6}$/.test(code)) return res.status(400).json({ error: 'bad code' });
  res.json(peersAnalysis(code, state.marketSweep, state.pools, state.tick));
});

// 用户数据：自选/计划/日志（跨设备共享）
app.get('/api/user', (req, res) => res.json(getUser()));
app.post('/api/user', (req, res) => {
  try {
    res.json(saveUser(req.body || {}));
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// 业绩预告（即将披露 + 近期已披露，含超预期判断）
app.get('/api/earnings', async (req, res) => {
  try {
    if (Date.now() - earnCache.at > 10 * 60_000 || !earnCache.data) {
      earnCache.data = await getEarningsForecast(parseInt(req.query.days, 10) || 3).catch(() => earnCache.data || []);
      earnCache.at = Date.now();
    }
    res.json(earnCache.data);
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});

// 文章正文代理（白名单）
app.get('/api/article', async (req, res) => {
  try {
    const html = await getArticle(String(req.query.url || ''));
    res.type('text/plain').send(html);
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});

// 龙虎榜代码列表（优先拉最新交易日，当日未公布时自动回退前一日）
app.get('/api/lhb', async (req, res) => {
  const candidates = [...new Set([state.tradingDay, state.pools.prevDate].filter(Boolean))];
  try {
    for (const d of candidates) {
      const codes = await getLHBCodes(d).catch(() => []);
      if (codes.length > 0) return res.json({ date: d, codes });
    }
    const fallbackDate = candidates[0] || '';
    res.json({ date: fallbackDate, codes: [] });
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});

// 竞价存档日期列表
app.get('/api/auction/dates', (req, res) => res.json(listAuctionDates()));

// 隔夜外围
app.get('/api/global', async (req, res) => {
  try {
    res.json(await swrMem('global', 'live', () => getGlobal()));
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});

// 7×24 快讯
app.get('/api/news', async (req, res) => {
  try {
    res.json(await swrMem('news', 'live', () => getNews(30)));
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});

// 分时图（腾讯源）
app.get('/api/minute', async (req, res) => {
  const code = String(req.query.code || '').trim();
  if (!/^\d{6}$/.test(code)) return res.status(400).json({ error: 'bad code' });
  try {
    res.json(await getMinute(code));
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});

// 日K线（个股详情页）：本地历史库优先，缺了现拉腾讯
app.get('/api/kline', async (req, res) => {
  const code = String(req.query.code || '').trim();
  const limit = Math.min(120, Math.max(20, parseInt(req.query.limit, 10) || 80));
  if (!/^\d{6}$/.test(code)) return res.status(400).json({ error: 'bad code' });
  try {
    res.json({ code, bars: await getKline(code, limit) });
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});

// 两融余额与爆仓风险（东财数据中心）
// 转债日K（新浪通道；history 库不含转债，CandleChart src 覆盖用）
app.get('/api/bond/kline', async (req, res) => {
  const code = String(req.query.code || '').trim();
  const limit = Math.min(120, Math.max(20, parseInt(req.query.limit, 10) || 80));
  if (!/^\d{6}$/.test(code)) return res.status(400).json({ error: 'bad code' });
  try {
    const sym = (/^11/.test(code) ? 'sh' : /^(12|13)/.test(code) ? 'sz' : (/^(5|6|9)/.test(code) ? 'sh' : 'sz')) + code;
    const url = `https://quotes.sina.cn/cn/api/json_v2.php/CN_MarketDataService.getKLineData?symbol=${sym}&scale=240&ma=no&datalen=${limit}`;
    const d = JSON.parse(await fetchGBK(url, { Referer: 'https://finance.sina.com.cn/' }, 12000));
    const bars = Array.isArray(d) ? d.map((x) => [String(x.day).replace(/-/g, ''), +x.open, +x.close, +x.high, +x.low, +x.volume]) : [];
    if (!bars.length) return res.status(404).json({ error: '空K线' });
    res.json({ code, bars });
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});

// 通用 Stale-While-Revalidate 磁盘缓存（防慢接口阻塞前端「加载中…」：有旧档秒回，后台异步刷新）
const SWR_MEM = new Map();
const SWR_INFLIGHT = new Map();
function swrFile(key) {
  return path.join(__dirname, '..', 'data', `swr-${key}.json`);
}
async function swrDisk(key, ttlMs, fn, { force = false } = {}) {
  const now = Date.now();
  let cur = SWR_MEM.get(key);
  if (!cur) {
    try {
      const f = swrFile(key);
      if (fs.existsSync(f)) {
        const saved = JSON.parse(fs.readFileSync(f, 'utf8'));
        if (saved && saved.data) { cur = saved; SWR_MEM.set(key, cur); }
      }
    } catch { /* ignore */ }
  }
  const run = () => {
    if (SWR_INFLIGHT.has(key)) return SWR_INFLIGHT.get(key);
    const p = Promise.resolve().then(fn).then((data) => {
      if (data) {
        const rec = { at: Date.now(), data };
        SWR_MEM.set(key, rec);
        try { fs.writeFileSync(swrFile(key), JSON.stringify(rec)); } catch { /* ignore */ }
      }
      return data;
    }).finally(() => { SWR_INFLIGHT.delete(key); });
    SWR_INFLIGHT.set(key, p);
    return p;
  };
  if (!force && cur?.data) {
    if (now - (cur.at || 0) >= ttlMs) run().catch(() => {});
    return cur.data;
  }
  return run();
}

// 页面级内存 SWR（2026-11-29 治理「每个页面都卡」二期）：
// 实测这些接口每次进入都现拉外网 3~9s（二次进入也一样）。
// 盘中（含竞价）：TTL 内直接回；超 TTL 但未超最大陈旧上限 → 先回旧档、后台刷新；超上限 → 等新数据。
// 收盘态（盘后/午休/周末/盘前）：旧档若也是收盘态取得的（数据已不再变化）→ 先回旧档、后台刷新。
// 刷新失败时有旧档则回旧档；同 key 并发合并为一次上游请求。
const PAGE_SWR = new Map();
const PAGE_SWR_INFLIGHT = new Map();
const PAGE_SWR_TIERS = {
  live: { liveTtl: 15_000, liveMaxStale: 60_000, closedTtl: 3 * 60_000 },
  slow: { liveTtl: 2 * 60_000, liveMaxStale: 10 * 60_000, closedTtl: 15 * 60_000 },
};
function swrMem(key, tier, fn, { force = false } = {}) {
  const cfg = PAGE_SWR_TIERS[tier] || PAGE_SWR_TIERS.live;
  const live = marketPhase() !== 'closed';
  const cur = PAGE_SWR.get(key);
  const run = () => {
    if (PAGE_SWR_INFLIGHT.has(key)) return PAGE_SWR_INFLIGHT.get(key);
    const p = Promise.resolve().then(fn).then((data) => {
      if (data) PAGE_SWR.set(key, { at: Date.now(), phase: marketPhase(), data });
      return data;
    }).finally(() => { PAGE_SWR_INFLIGHT.delete(key); });
    PAGE_SWR_INFLIGHT.set(key, p);
    return p;
  };
  if (force || !cur) return run();
  const age = Date.now() - cur.at;
  if (age < (live ? cfg.liveTtl : cfg.closedTtl)) return Promise.resolve(cur.data);
  const canServeStale = live ? age < cfg.liveMaxStale : (cur.phase === 'closed' && age < 18 * 3600_000);
  if (canServeStale) {
    run().catch(() => {});
    return Promise.resolve(cur.data);
  }
  return run().catch((e) => { if (cur.data) return cur.data; throw e; });
}

app.get('/api/margin', async (req, res) => {
  try {
    res.json(await swrDisk('margin', 30 * 60_000, () => buildMarginSummary(), { force: req.query.force === '1' }));
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});

app.get('/api/liquidation', async (req, res) => {
  const date = String(req.query.date || state.tradingDay || '').trim();
  const isOpen = marketPhase() === 'open';
  try {
    res.json(await swrDisk('liquidation', isOpen ? 5 * 60_000 : 30 * 60_000, () => buildLiquidationRisk(state, date), { force: req.query.force === '1' }));
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});

// 美联储 FOMC 追踪（MacroMargin 公开数据：最新决议 / 鹰鸽指数 / 19位票委立场 / 讲话动态）
app.get('/api/fed', async (req, res) => {
  try {
    res.json(await buildFedDashboard(req.query.force === '1'));
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});

// 美债收益率 + 历史百分位（FRED 公开 CSV）
app.get('/api/treasury', async (req, res) => {
  const limit = Math.min(500, Math.max(30, parseInt(req.query.limit, 10) || 120));
  try {
    res.json(await buildTreasury(limit));
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});

// 杠杆流动性每日档案（两融/爆仓评分/美债 按日演变）+ 数据新鲜度
app.get('/api/liquidity/archive', async (req, res) => {
  try {
    const [margin, treasury] = await swrMem('liqarchive', 'slow', () => Promise.all([
      buildMarginSummary().catch(() => null),
      buildTreasury(120).catch(() => null),
    ]));
    res.json(getLiquidityArchive({ margin, treasury }));
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});

// 外盘品种（期货 hf_ 前缀 + 美股指数 us 前缀）：实时报价 + 日K
// 只有日K，无分时——分钟线源实测全部不可用，见 server/src/futures.js 注释
app.get('/api/future/quote', async (req, res) => {
  const code = String(req.query.code || '').trim();
  try {
    res.json(await getOuterQuote(code));
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});

app.get('/api/future/kline', async (req, res) => {
  const code = String(req.query.code || '').trim();
  const limit = Math.min(400, Math.max(20, parseInt(req.query.limit, 10) || 120));
  try {
    res.json({ code, bars: await getOuterKline(code, limit) });
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});

// 复盘轻量化 SWR 缓存（绝不阻塞 /api/review，后台静默刷新：策略ROI风格 + 盘后A/B财联社电报 + 实时美股映射 + 7×24暗盘 + 风险日历）
const reviewOverlaySWR = { at: 0, busy: false, roiStyle: null, clsAlerts: [], usDark: null, usLive: null };
function refreshReviewOverlaySWR() {
  if (reviewOverlaySWR.busy || Date.now() - reviewOverlaySWR.at < 2 * 60_000) return;
  reviewOverlaySWR.busy = true;
  Promise.allSettled([
    buildSignalRoi().then((roi) => {
      const gs = roi?.groups || [];
      if (!gs.length) return;
      const top = gs[0];
      const etfDip = gs.find((g) => /ETF作战/.test(g.module || '') && /低吸/.test(g.label || ''));
      const board = gs.find((g) => /一进二|9:25/.test(g.module || ''));
      const preferEtf = !!(etfDip && etfDip.winRate >= 55 && (!board || etfDip.winRate - board.winRate >= 15));
      reviewOverlaySWR.roiStyle = {
        bestLabel: `${top.module}·${top.label}`,
        bestWinRate: top.winRate,
        bestRecentAvg: top.recentAvg,
        preferStyle: preferEtf ? 'etf_dip' : 'balanced',
      };
    }),
    getTelegraph(1).then((rows) => {
      const imp = (rows || []).filter((r) => r.level === 'A' || r.level === 'B').slice(0, 4);
      reviewOverlaySWR.clsAlerts = imp.map((r) => ({ time: r.time || '', level: r.level, title: (r.title || r.brief || '').slice(0, 72) }));
    }),
    getUSStocks().then((us) => {
      const valid = (us || []).filter((x) => Number.isFinite(x?.pct));
      if (!valid.length) return;
      const hot = valid
        .slice()
        .sort((a, b) => Math.abs(b.pct) - Math.abs(a.pct))
        .slice(0, 5)
        .map((x) => ({ key: x.key, name: x.name, price: x.price, pct: +Number(x.pct).toFixed(2), map: x.map || '' }));
      reviewOverlaySWR.usLive = { updatedAt: Date.now(), stocks: hot };
    }),
    buildUsDark().then((d) => {
      if (d?.summary) {
        reviewOverlaySWR.usDark = {
          headline: d.headline || null,
          qqq: d.summary.qqq ? { darkPct: d.summary.qqq.darkPct, regularPct: d.summary.qqq.regularPct } : null,
          nvda: d.summary.nvda ? { darkPct: d.summary.nvda.darkPct } : null,
        };
      }
    }),
    buildRiskCalendar(14),
  ]).finally(() => {
    reviewOverlaySWR.at = Date.now();
    reviewOverlaySWR.busy = false;
  });
}
setTimeout(() => refreshReviewOverlaySWR(), 4000);

// 收盘复盘 + 明日应对（实时生成；收盘后两段式定稿 data/review/）
// 冷启动或休市尚无实时池数据时，优先回退到最近一份定稿存档，避免页面出现「交易日 null」或全「-」空白卡
app.get('/api/review', (req, res) => {
  refreshReviewOverlaySWR();
  const phase = marketPhase();
  const overnight = {
    clsAlerts: reviewOverlaySWR.clsAlerts,
    usDark: reviewOverlaySWR.usDark,
    usLive: reviewOverlaySWR.usLive,
  };
  if (!state.tradingDay || !state.tick) {
    const saved = latestSavedReview();
    if (saved) return res.json({ ...saved, overnight });
  }
  const live = buildReview(state, phase, { roiStyle: reviewOverlaySWR.roiStyle });
  if (phase === 'closed' && !live?.emotion?.ztCount && !live?.market?.indices?.length) {
    const saved = latestSavedReview();
    if (saved) return res.json({ ...saved, overnight });
  }
  res.json({ ...live, overnight });
});
app.get('/api/review/verify', async (req, res) => {
  const date = String(req.query.date || '');
  if (date && !/^\d{8}$/.test(date)) return res.status(400).json({ error: 'date 需为 yyyyMMdd' });
  try { res.json(await buildReviewVerify(date || undefined)); } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

// 个人每日盘后复盘笔记 + 9:25 核验勾选（本机存储 data/review-notes.json）
const REVIEW_NOTES_FILE = path.join(__dirname, '..', 'data', 'review-notes.json');
function readReviewNotes() {
  try { return JSON.parse(fs.readFileSync(REVIEW_NOTES_FILE, 'utf8')); } catch { return {}; }
}
app.get('/api/review/note', (req, res) => {
  const date = String(req.query.date || state.tradingDay || '');
  const all = readReviewNotes();
  res.json({ date, note: all[date] || { best: '', mistake: '', tomorrowFocus: '', checks: {} } });
});
app.post('/api/review/note', (req, res) => {
  try {
    const date = String(req.body?.date || state.tradingDay || '');
    if (!/^\d{8}$/.test(date)) return res.status(400).json({ ok: false, error: 'date 需为 yyyyMMdd' });
    const all = readReviewNotes();
    const prev = all[date] || {};
    all[date] = {
      best: req.body?.best !== undefined ? String(req.body.best).slice(0, 300) : (prev.best || ''),
      mistake: req.body?.mistake !== undefined ? String(req.body.mistake).slice(0, 300) : (prev.mistake || ''),
      tomorrowFocus: req.body?.tomorrowFocus !== undefined ? String(req.body.tomorrowFocus).slice(0, 300) : (prev.tomorrowFocus || ''),
      checks: req.body?.checks && typeof req.body.checks === 'object' ? req.body.checks : (prev.checks || {}),
      updatedAt: Date.now(),
    };
    fs.mkdirSync(path.dirname(REVIEW_NOTES_FILE), { recursive: true });
    fs.writeFileSync(REVIEW_NOTES_FILE, JSON.stringify(all, null, 2));
    res.json({ ok: true, date, note: all[date] });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// 交易计划：系统自动推荐 3 只（空间板龙头/回流/放量/回踩）或指定关注股
app.get('/api/plan', async (req, res) => {
  const codes = String(req.query.codes || '').split(',').map((x) => x.trim()).filter((c) => /^\d{6}$/.test(c)).slice(0, 6);
  try {
    const plans = codes.length ? await buildPlansWithTimeout(codes, state) : (getPlanCache()?.plans || []);
    res.json({ auto: !codes.length, plans });
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});

// 板块轮动（新浪行业板块实时涨跌 + 领涨股）+ 生命周期存档
app.get('/api/sectors', async (req, res) => {
  try {
    const sectors = await swrMem('sectors', 'live', async () => {
      const s = await getSectorBoard();
      if (state.tradingDay) archiveSectors(state.tradingDay, s);
      return s;
    });
    res.json(sectors);
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});

// 板块韭菜浓度总榜（融资杠杆+换手+炸板+小盘+连板高度代理口径）+ 套牢指标 + 强平多米诺
app.get('/api/leek', async (req, res) => {
  try {
    res.json(await buildLeekIndex(state));
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});

// 国家队ETF托底信号：宽基ETF篮子成交额/净流入/份额，托底日与逆势抄底日（盘中约30秒刷新）
// 国家队ETF持仓总数：各基金最新「期末总份额」合计（季度锚点，并发拉取 + 12 小时 SWR 磁盘缓存）
async function getHoldingsSummary() {
  return swrDisk('holdings-summary', 12 * 3600_000, async () => {
    const funds = [];
    const allGmbd = new Map(); // date → { totalNAV, totalShares, count }
    let idx = 0;
    const worker = async () => {
      while (idx < ETF_BASKET.length) {
        const e = ETF_BASKET[idx++];
        try {
          const rows = await Promise.race([
            fetchGmbdHistory(e.code),
            new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 6000)),
          ]);
          if (rows.length) {
            const latest = rows[0];
            funds.push({ code: e.code, name: e.name, group: e.group, total: latest.total, sup: latest.sup, nor: latest.nor, asOf: latest.date });
            for (const r of rows) {
              const cur = allGmbd.get(r.date) || { totalNAV: 0, totalShares: 0, count: 0 };
              cur.totalNAV += r.navWorth; cur.totalShares += r.total; cur.count++;
              allGmbd.set(r.date, cur);
            }
          }
        } catch { /* 单只失败跳过 */ }
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    const navSeries = [...allGmbd.entries()]
      .filter(([, v]) => v.count >= 3)
      .map(([date, v]) => ({ date, navYi: +v.totalNAV.toFixed(0), sharesYi: +v.totalShares.toFixed(0), etfCount: v.count }))
      .sort((a, b) => a.date.localeCompare(b.date));
    return { funds, totalShares: +funds.reduce((s2, f) => s2 + f.total, 0).toFixed(0), asOf: funds.map((f) => f.asOf).sort().at(-1) || null, navSeries };
  });
}
// ETF 资金看板：日度成交额全景 + 放量标记（磁盘缓存兜底夜间维护窗）
// 国家队ETF每日净买入历史（份额差×收盘价，2021 年至今 1267 交易日）
// 盘中实时快照（放量倍数 + 脉冲流水 + 定调，60 秒缓存）
let intraCache = { at: 0, data: null };
let intraInflight = null;
function refreshIntraCache() {
  if (intraInflight) return intraInflight;
  intraInflight = buildIntradaySnapshot().then((d) => {
    if (d) intraCache = { at: Date.now(), data: d };
    return d;
  }).catch(() => intraCache.data).finally(() => { intraInflight = null; });
  return intraInflight;
}
// 异动提醒（2026-11-08 参考同花顺三段式）：near/hot/climb/triggered/monitor + 跨模块标注 map
app.get('/api/yidong', (req, res) => {
  res.json(state.yidong || { day: null, near: [], hot: [], climb: [], triggered: [], monitor: [], monitorHistory: [], yidongMap: {} });
});
// 单票异动画像（个股详情用）
app.get('/api/yidong/stock', (req, res) => {
  const code = String(req.query.code || '').trim();
  if (!/^[0-9]{6}$/.test(code)) return res.status(400).json({ error: 'bad code' });
  const priceRow = (state.marketSweep?.rows || []).find((r) => r.code === code);
  const ph = marketPhase();
  const info = yidongOf(code, ph !== 'pre' && Number.isFinite(priceRow?.pct) ? priceRow.pct : null, Number.isFinite(priceRow?.price) ? priceRow.price : null, { liveNow: ph === 'open' || ph === 'auction_end', useQuote: ph !== 'pre' }) || { dev10: null, dev30: null, trigGain: null, trigRule: null, trigPrice: null, triggered: false, inSevere: false };
  const y = state.yidong || {};
  const mon = (y.monitor || []).find((m) => m.code === code) || (y.monitorHistory || []).find((m) => m.code === code) || null;
  const tag = (y.yidongMap || {})[code] || null;
  res.json({ ...info, monitor: mon, tag });
});
app.get('/api/natetf-intraday', async (req, res) => {
  try {
    if (intraCache.data) {
      if (Date.now() - intraCache.at >= 60_000) refreshIntraCache();
      return res.json(intraCache.data);
    }
    const d = await Promise.race([
      refreshIntraCache(),
      new Promise((r) => setTimeout(() => r(null), 6000)),
    ]);
    if (d) return res.json(d);
    res.json({ phase: marketPhase(), time: '', cumYi: 0, baseYi: null, mult: null, times: [], bars: [], events: [] });
  } catch (e) { res.status(502).json({ error: e.message }); }
});
app.get('/api/natflow', async (req, res) => {
  try {
    const force = req.query.force === '1';
    res.json(await buildNatFlow(force));
  } catch (e) { res.status(502).json({ error: e.message }); }
});
app.get('/api/natetfboard', async (req, res) => {
  try {
    const days = Math.min(900, Math.max(30, Number(req.query.days) || 800));
    const flow = await swrMem(`natetfboard:${days}`, 'slow', () => buildEtfFlowDaily(days)).catch(() => ({ daily: [], cached: false }));
    res.json({ ...flow, flowSource: flow.cached ? '缓存' : '实时' });
  } catch (e) { res.status(502).json({ error: e.message }); }
});
app.get('/api/nationaletf', async (req, res) => {
  const isOpen = marketPhase() === 'open';
  try {
    const data = await swrDisk('nationaletf', isOpen ? 60_000 : 30 * 60_000, async () => {
      const base = await buildNationalEtf(state);
      let holdings = null;
      const gmbd = {};
      try {
        holdings = await Promise.race([
          getHoldingsSummary(),
          new Promise((r) => setTimeout(() => r(null), 8000)),
        ]);
      } catch { /* 可选 */ }
      return { ...base, holdings, gmbd };
    }, { force: req.query.force === '1' });
    res.json(data);
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});

// 板块生命周期：每个在榜板块的连续上榜天数（1天=启动，2-3天=发酵，4天+=高位）
app.get('/api/sectors/lifecycle', (req, res) => {
  try {
    res.json(buildSectorLifecycle());
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// 板块轮动快照（10 分钟一档）+ 下一时段轮动方向预测
app.get('/api/sectorlog', (req, res) => {
  const date = String(req.query.date || '');
  const day = /^\d{8}$/.test(date) ? date : state.tradingDay;
  const log = day ? getSectorLogByDate(day) : null;
  const themes = {};
  for (const z of state.pools?.zt || []) if (z.industry) themes[z.industry] = (themes[z.industry] || 0) + 1;
  res.json({
    tradingDay: day,
    snapshots: log?.snapshots || [],
    predict: predictRotation(log?.snapshots || [], themes),
    dates: listSectorLogDates().slice(0, 10),
    note: log?.snapshots?.length
      ? `今日 ${log.snapshots.length} 档快照（每 10 分钟一档）· 预测基于最近 3 档的量能份额/涨幅加速度/排名爬升`
      : '今日暂无快照（交易时段 9:30 起每 10 分钟自动记录）',
  });
});

// 美股明星股（隔夜方向）+ 隔夜映射存档
app.get('/api/us', async (req, res) => {
  try {
    const us = await getUSStocks();
    // archiveUsMap 存档已随「隔夜映射战绩」下线停用（2026-11-06），恢复见 usmap.js
    res.json(us);
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});

// 打板监控：昨日涨停今日晋级候选 + 首板候选 + 炸板高危 + 空间梯队（规则聚合，非推荐）
const banCache = { at: 0, data: null };
// 轮次间对比：新涨停/新炸板/封单骤减（重启后首轮为基线，不出变化）
const banPrev = { ztSet: new Set(), zbSet: new Set(), seal: new Map(), primed: false };
app.get('/api/ban', async (req, res) => {
  try {
    if (banCache.data && Date.now() - banCache.at < 10_000) return res.json(banCache.data);
    const pools = state.pools || {};
    const zt = pools.zt || [];
    const zb = pools.zb || [];
    const prevZt = pools.prevZt || [];
    const phase = marketPhase();
    // A: 昨日涨停 × 今日竞价强势 = 晋级候选
    const auction = await auctionScan(state.marketSweep, pools, phase);
    const prevMap = new Map(prevZt.map((x) => [x.code, x]));
    const jinji = (auction.rows || [])
      .filter((r) => prevMap.has(r.code))
      .map((r) => {
        const p = prevMap.get(r.code);
        return {
          code: r.code, name: r.name, score: r.score, dir: r.direction, gap: r.gap,
          lianban: p.lianban, industry: p.industry, themes: p.themes, reasons: r.reasons,
        };
      })
      .sort((a, b) => (b.score || 0) - (a.score || 0))
      .slice(0, 15);
    // B: 首板候选：放量突破里还没涨停的
    const ztSet = new Set(zt.map((x) => x.code));
    const scan = scanAll(state.marketSweep, { phase: marketPhase() });
    const shouban = (scan.fangliang || [])
      .filter((s) => !ztSet.has(s.code))
      .slice(0, 12)
      .map((s) => ({ code: s.code, name: s.name, score: s.score, pct: s.pct, price: s.price, industry: s.industry, reasons: s.reasons }));
    // C: 炸板高危
    const risk = zb.slice(0, 12).map((s) => ({ code: s.code, name: s.name, pct: s.pct, zhaCount: s.zhaCount, industry: s.industry, themes: s.themes }));
    // D: 空间梯队
    const byLb = new Map();
    for (const s of zt) {
      const lb = s.lianban || 1;
      const g = byLb.get(lb) || { lianban: lb, count: 0, sealFund: 0, stocks: [] };
      g.count++;
      g.sealFund += s.sealFund || 0;
      if (g.stocks.length < 4) g.stocks.push({ code: s.code, name: s.name });
      byLb.set(lb, g);
    }
    const ladder = [...byLb.values()].sort((a, b) => b.lianban - a.lianban);

    // E: 触板监控（打板选手盘中核心盯盘表）：未进涨停/炸板池但逼近涨停线
    const zbSetNow = new Set(zb.map((x) => x.code));
    const approaching = (state.marketSweep?.rows || [])
      .filter((r) => {
        if (ztSet.has(r.code) || zbSetNow.has(r.code)) return false;
        if (!Number.isFinite(r.pct) || !r.price) return false;
        const lim = /^(30|68)/.test(r.code) ? 20 : /^(8|4)/.test(r.code) ? 30 : 10;
        return r.pct >= lim * 0.7 && r.pct < lim - 0.3;
      })
      .sort((a, b) => b.pct - a.pct)
      .slice(0, 10)
      .map((r) => ({ code: r.code, name: r.name, pct: r.pct, price: r.price, industry: r.industry, turnover: r.turnover }));

    // F: 实时变化（vs 上一轮）：新涨停 / 新炸板 / 封单骤减（持仓者盯）
    let changes = { newZt: [], newZb: [], sealDrop: [] };
    if (banPrev.primed) {
      changes = {
        newZt: zt.filter((x) => !banPrev.ztSet.has(x.code)).map((x) => ({ code: x.code, name: x.name, lianban: x.lianban || 1 })),
        newZb: zb.filter((x) => !banPrev.zbSet.has(x.code)).map((x) => ({ code: x.code, name: x.name })),
        sealDrop: zt
          .filter((x) => {
            const prev = banPrev.seal.get(x.code);
            return prev && x.sealFund && prev > 5e6 && x.sealFund < prev * 0.7;
          })
          .map((x) => ({ code: x.code, name: x.name, sealFund: x.sealFund, dropPct: +((1 - x.sealFund / banPrev.seal.get(x.code)) * 100).toFixed(0) }))
          .slice(0, 10),
      };
    }
    banPrev.ztSet = ztSet;
    banPrev.zbSet = zbSetNow;
    banPrev.seal = new Map(zt.map((x) => [x.code, x.sealFund || 0]));
    banPrev.primed = true;

    // G: 盘中实时 · 同题材 20cm/30cm 弹性龙头（原「盘中打板」已下线，合入打板监控统一查看）
    let crossBoard = [];
    try {
      const { snap } = await resolveAuctionSnapshot();
      crossBoard = buildCrossBoardLeaders(state.marketSweep, snap?.directions || auction?.directions || []);
    } catch { /* 降级为空 */ }

    const data = {
      phase,
      jinji, shouban, risk, ladder, approaching, changes, crossBoard,
      stats: { ztCount: zt.length, zbCount: zb.length, prevZtCount: prevZt.length, maxLianban: ladder[0]?.lianban || 0, approachingCount: approaching.length, sealDropCount: changes.sealDrop.length },
      note: '候选为规则聚合非推荐：晋级候选=昨日涨停∩竞价强势；首板候选=放量突破未涨停；炸板高危=炸板池；触板监控=未板但逼近涨停线。短线盈亏自负。',
    };
    banCache.at = Date.now();
    banCache.data = data;
    res.json(data);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// 盘中预警流（炸板/新涨停/自选异动/冰点/大盘里程碑）
app.get('/api/alerts', (req, res) => {
  try {
    res.json(getAlerts());
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// 盘中纪律引擎：把复盘「如果…就…」升级为实时监控 + 命中提醒（GET 状态 / 交易记录录入）
app.get('/api/discipline', (req, res) => {
  try { res.json(getDiscipline(marketPhase())); } catch (e) { res.status(500).json({ error: e.message }); }
});
app.get('/api/discipline/log', (req, res) => {
  try { res.json({ log: getDisciplineLog() }); } catch (e) { res.status(500).json({ error: e.message }); }
});
app.get('/api/discipline/trades', (req, res) => {
  try { res.json({ trades: listTrades() }); } catch (e) { res.status(500).json({ error: e.message }); }
});
app.post('/api/discipline/trade', (req, res) => {
  try {
    const t = req.body || {};
    if (t.action === 'clear') { clearTrades(); return res.json({ ok: true, trades: [] }); }
    if (!t.code) return res.status(400).json({ error: 'code 必填' });
    res.json(addTrade(t));
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// 盘中提醒外推：手机推送配置（Bark / pushplus）。命中纪律/预警即推，不依赖盯屏幕
app.get('/api/push/config', (req, res) => {
  try { res.json(getPushConfig()); } catch (e) { res.status(500).json({ error: e.message }); }
});
app.post('/api/push/config', (req, res) => {
  try { res.json(setPushConfig(req.body || {})); } catch (e) { res.status(500).json({ error: e.message }); }
});
app.post('/api/push/test', async (req, res) => {
  try {
    const { title, body } = req.body || {};
    // force=true：手动测试不受节流/静默时段限制（这是用户主动行为，一天最多几次）
    const r = await sendPush({
      title: title || '盘前闹钟测试',
      body: body || '如果你看到这条推送，说明手机提醒已接通 ✅',
      priority: 'critical',
      force: true,
    });
    res.json({ result: r });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// 恐慌&贪婪指数（加密货币口径 · alternative.me 免费源，外围风险偏好代理）
// 恐惧贪婪指数三地总览：币圈（alternative.me）+ 美股（CNN 官方）+ A股（代理口径）
app.get('/api/fng', async (req, res) => {
  try {
    res.json(await getFearGreedAll(state));
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});

// 隔夜映射战绩：美股明星股 → A股映射板块的次日方向一致率
app.get('/api/usmap/stats', (req, res) => {
  try {
    res.json(buildUsMapStats());
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// 舆论热度（快讯 × 题材词典词频）
app.get('/api/sentiment', async (req, res) => {
  try {
    res.json(await swrMem('sentiment', 'live', () => getSentiment(state.sectors))); // 传板块：题材热度与板块涨幅联动
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});

// 历史复盘日期列表
app.get('/api/review/dates', (req, res) => {
  res.json(reviewDates());
});

// 读取指定日期的已存复盘
app.get('/api/review/bydate', (req, res) => {
  const date = String(req.query.date || '');
  res.json(reviewByDate(date));
});

// ---------- P0-B：T-1 定稿复盘锚 ----------
// 某日定稿复盘（不可变；历史 15:05 存档同样视为定稿）
app.get('/api/review/final', (req, res) => {
  const date = String(req.query.date || state.tradingDay || '');
  const f = finalReviewByDate(date);
  res.json(f ? { ok: true, ...f } : { ok: false, date, reason: `${date} 无定稿复盘存档（或存档缺少 tomorrowPlan）` });
});

// 相对 asOf（默认今日）的上一份定稿复盘：严格 date < asOf，过期会标 stale，绝不冒充昨日
app.get('/api/review/prev', (req, res) => {
  const asOf = String(req.query.asOf || state.tradingDay || '');
  res.json(prevFinalReview(asOf));
});

// 显式定稿（补录/演练用）；幂等且不可变，已存在则原样返回
app.post('/api/review/final', (req, res) => {
  const r = finalizeReview(state, { day: String(req.body?.day || state.tradingDay || ''), source: 'api' });
  res.status(r.ok ? 200 : 400).json(r);
});

// ---------- P1-E：9:25 不可变作战单 BattleCard ----------
app.get('/api/battlecard/dates', (req, res) => res.json(listBattleCardDates()));

// 游资龙虎榜详情（2026-11-07）：任意日期回看，磁盘缓存
// ETF 作战（2026-11-09：强势方向→ETF + 大盘切 T+0/T+1 + 分时VWAP时点 + 长线低估双确认 + 胜率回测）
let etfopsCache = { at: 0, data: null };
// 尾盘选股（2026-11-10：八步法量化版，14:45 推送 Top3 明日预案）
let tailpickCache = { at: 0, data: null };
app.get('/api/tailpick', async (req, res) => {
  try {
    if (Date.now() - tailpickCache.at < 45_000 && tailpickCache.data) return res.json(tailpickCache.data);
    const d = await buildTailpick(state, { force: req.query.force === '1', push: false });
    tailpickCache = { at: Date.now(), data: d };
    res.json(d);
  } catch (e) { res.status(502).json({ error: e.message }); }
});

// ---------- 明日关注（尾盘选股）：构建 + Bark 推送（定时/手动共用） ----------
async function pushTailWatch(force = true) {
  const d = await buildTailpick(state, { force, push: false });
  const top = (d.rows || []).slice(0, 3);
  const regime = d.regime || {};
  const title = `📅 明日关注 · 尾盘Top3（${regime.label || regime.level || '—'}）`;
  let body;
  if (top.length) {
    body = `档位：${regime.mode || ''}（环境分${regime.score ?? '—'}）\n候选 ${d.candidates ?? 0} 只 → Top3：\n`
      + top.map((r, i) => `${i + 1}. ${r.name} ${r.code} +${r.pct}%｜尾盘分${r.score}\n   量比${r.volRatio ?? '—'}× 换手${r.turnover ?? '—'}% 流通${r.floatCapYi}亿 强于大盘${r.rel != null ? '+' + r.rel + '%' : '—'}${r.industry ? ' ' + r.industry : ''}\n   预案：${r.plan || '—'}｜仓位：${r.pos || '—'}`).join('\n');
    if (d.t0rows?.length) body += `\nT+0（当日可回转）：\n` + d.t0rows.map((r) => `· ${r.name} +${r.pct}% 分${r.score} 5日动量+${r.mom5}% 成交${r.amountYi ?? '—'}亿`).join('\n');
    body += `\n执行：尾盘 14:50-14:55 市价买入，明日按预案操作。`;
  } else {
    body = regime.level === 'freeze' ? '冰点档，隔夜溢价失效，明日不新增关注。' : '今日无符合八步法硬门槛的票，明日不新增（宁缺勿错）。';
  }
  const pushed = await sendPush({ title, body, priority: 'normal', force: true });
  return { title, body, rows: top.length, candidates: d.candidates ?? 0, regime: regime.level ?? null, pushed };
}

// ---------- 竞价雷达 / 操作手册 / 今日复盘：构建 + Bark 推送 ----------
async function pushAuctionRadar() {
  const snap = getAuctionByDate(state.tradingDay);
  const rows = snap?.rows || [];
  if (!rows.length) return { skipped: 'no-auction' };
  const v = snap.verdict || {};
  const dec = v.decision || {};
  const en = v.energy || {};
  const title = `📡 竞价雷达 ${snap.date || state.tradingDay}`;
  let body = `${dec.headline || v.act || ''}\n档位：${dec.action || ''} · 仓位 ${dec.maxPosition || ''}${dec.buyStyle ? ' · ' + dec.buyStyle : ''}`;
  if (en.ratio) body += `\n竞价能量：${en.label || ''} ${en.ratio}x`;
  if (v.reasons?.length) body += `\n理由：${v.reasons.join('；')}`;
  const dirs = (v.topDirs && v.topDirs.length ? v.topDirs : snap.directions) || [];
  if (dirs.length) body += `\n主攻方向：\n` + dirs.map((x) => `· ${x.sector?.cross ? '✗' : '✓'} ${x.direction} ${x.count != null ? x.count + '只' : ''}${x.avgGap != null ? ' 均+' + x.avgGap + '%' : ''}${x.top ? ' 龙头' + x.top : ''}`).join('\n');
  // 板块方向盘：无主线/独苗活口必须写在推送里，避免只看个股高开就接盘
  if (v.sectorGate) {
    body += v.sectorGate.sectorAlive
      ? `\n板块方向盘：最强方向跟风 ${v.sectorGate.bestBreadth} 只（≥${v.sectorGate.minBreadth} 只有主线）`
      : `\n板块方向盘：全市场跟风最多仅 ${v.sectorGate.bestBreadth} 只，无主线——独苗活口一律不追`;
  }
  if (v.picks?.length) {
    body += `\n推荐票（✗=板块不成立，别接）：\n` + v.picks.map((p, i) => `${i + 1}. ${p.cross ? '✗' : '✓'} ${p.name} ${p.gap > 0 ? '+' : ''}${(+p.gap).toFixed(1)}% 分${p.score}${p.sector ? ` · ${p.sector.count}只跟风` : ''}${p.lianban ? ' ' + p.lianban + '板' : ''}`).join('\n');
  }
  // 跨板块龙头提醒：主线若由 10cm 主板带领，推送里点出同题材 20cm/30cm 高弹性龙头
  try {
    const cb = buildCrossBoardLeaders(state.marketSweep, snap.directions || [], 2);
    const hot = cb.filter((x) => x.leaders.some((l) => l.pct > 0));
    if (hot.length) {
      body += `\n⚡ 同题材20/30cm龙头：\n` + hot.map((x) => `· ${x.direction}（${x.dirTopBoard}带领）→ ` + x.leaders.map((l) => `${l.name}[${l.board}] ${l.pct > 0 ? '+' : ''}${l.pct}%`).join(' / ')).join('\n');
    }
  } catch { /* 快照缺失则跳过 */ }
  body += `\n候选明细（${rows.length}只）：\n` + rows.map((r, i) => `${i + 1}. ${r.name}${r.gap > 0 ? '+' : ''}${(+r.gap).toFixed(1)}% 分${r.score}${r.direction ? ' ' + r.direction : ''}${r.lianban ? ' ' + r.lianban + '板' : ''}`).join('\n');
  const pushed = await sendPush({ title, body, priority: 'critical', force: true });
  return { title, body, rows: rows.length, pushed };
}
async function pushPlaybook() {
  const auction = await getAuctionCached();
  const pb = buildPlaybook(state, auction);
  if (!pb || !pb.oneLiner) return { skipped: 'no-playbook' };
  const d = pb.decision || {};
  const title = `📖 操作手册 ${pb.tradingDay || state.tradingDay}`;
  let body = `${pb.oneLiner}\n档位：${d.action || ''} · 仓位 ${d.maxPosition || ''}${d.play ? ' · ' + d.play : ''}`;
  if (d.note) body += `\n${d.note}`;
  if (pb.scenes?.length) {
    body += `\n── 场景方案 ──`;
    for (const s of pb.scenes) {
      body += `\n◆ ${s.title || s.key || ''}（${s.action || ''}）\n  ${s.detail || ''}`;
      if (s.best) body += `\n  最佳：${s.best.name}${s.best.reasons?.length ? '（' + s.best.reasons.join('/') + '）' : ''}`;
      if (s.params) body += `\n  参数：买[${s.params.buy || ''}] 仓[${s.params.position || ''}] 止损[${s.params.stop || ''}] 窗口[${s.params.window || ''}]`;
      if (s.steps?.length) body += `\n  步骤：` + s.steps.map((st) => `${st.t} ${st.do}`).join('；');
    }
  }
  const ld = (pb.leaders || [])[0];
  if (ld && ld.kawci) body += `\n── 龙头 ──\n${ld.kawci.name} ${ld.kawci.lianban || 1}板（质量${ld.kawci.quality ?? '—'}）${ld.mainThemes?.length ? ' 主线：' + ld.mainThemes.join('/') : ''}`;
  const pushed = await sendPush({ title, body, priority: 'normal', force: true });
  return { title, body, pushed };
}
async function pushReviewDigest() {
  const rv = buildReview(state, marketPhase());
  const bjDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date()).replace(/-/g, '');
  if (!rv || rv.date !== bjDay) return { skipped: 'not-today' };
  const title = `📊 今日复盘 ${rv.date}`;
  const mk = rv.market || {};
  let body = `【指数】` + (mk.indices || []).map((x) => `${x.name} ${x.pct > 0 ? '+' : ''}${(+x.pct).toFixed(2)}%`).join('  ')
    + `\n【涨跌】${mk.advancers ?? '—'}涨 / ${mk.decliners ?? '—'}跌 / ${mk.flat ?? '—'}平`;
  const em = rv.emotion || {};
  body += `\n【情绪】涨停${em.ztCount ?? '—'} 跌停${em.dtCount ?? '—'} 炸板${em.zbCount ?? '—'}（${em.zhaRate != null ? (em.zhaRate * 100).toFixed(0) + '%' : '—'}）最高${em.maxLianban ?? '—'}板`;
  if (em.lianbanDist) body += `\n【连板分布】` + Object.entries(em.lianbanDist).map(([k, n]) => `${k}板×${n}`).join(' ');
  if (em.premium && em.premium.count != null) body += `\n【昨日溢价】${em.premium.count}只 均${em.premium.avg > 0 ? '+' : ''}${em.premium.avg}%`;
  const wt = rv.watchTomorrow || {};
  const cats = [['fangliang', '放量'], ['huita', '回踏'], ['maClimb', '爬均线'], ['reflow', '回流']];
  const wtLines = [];
  for (const [k, label] of cats) {
    const arr = Array.isArray(wt[k]) ? wt[k] : [];
    if (arr.length) wtLines.push(`【${label}】` + arr.map((w) => `${w.name}(${w.score})`).join(' '));
  }
  if (wtLines.length) body += `\n【明日关注】\n` + wtLines.join('\n');
  if (typeof rv.strategy === 'string' && rv.strategy) body += `\n【策略】${rv.strategy}`;
  if (typeof rv.tomorrowPlan === 'string' && rv.tomorrowPlan) body += `\n【明日预案】${rv.tomorrowPlan}`;
  const pushed = await sendPush({ title, body, priority: 'normal', force: true });
  return { title, body, pushed };
}

async function pushCovBond() {
  const d = buildCovPicks(state);
  const picks = (d.picks || []).slice(0, 6);
  if (!picks.length) return { skipped: 'no-cov' };   // 无符合则不推（避免每日空推噪音）
  const regime = d.regime || {};
  const title = `💎 可转债追击（${regime.label || regime.level || '—'}）`;
  const body = `大盘 ${regime.label || '—'} · 强势方向：${(d.strongDirs || []).slice(0, 3).map((x) => x.industry).join('/') || '—'}\n`
    + picks.map((p, i) => `${i + 1}. ${p.bond}${p.code ? '(' + p.code + ')' : ''} ← ${p.stock} 分${p.score}｜${p.direction} ${p.firstSeal || ''}封 封单${p.sealFundYi ?? '—'}亿 炸板${p.zhaCount}`).join('\n')
    + `\n正股快速涨停→转债T+0博弈；注意溢价与封单变化。`;
  const pushed = await sendPush({ title, body, priority: 'normal', force: true });
  return { title, body, rows: picks.length, pushed };
}
// 手动测试/补推：GET /api/debug/tailwatch（默认 force 重算；?force=0 用当日存档）
app.get('/api/debug/tailwatch', async (req, res) => {
  try {
    const r = await pushTailWatch(req.query.force !== '0');
    res.json({ ok: true, ...r });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});
// 手动测试竞价雷达/操作手册/今日复盘/尾盘：GET /api/debug/pushdigest?kind=auction|playbook|review|tail
app.get('/api/debug/pushdigest', async (req, res) => {
  const kind = String(req.query.kind || '');
  try {
    let r;
    if (kind === 'auction') r = await pushAuctionRadar();
    else if (kind === 'playbook') r = await pushPlaybook();
    else if (kind === 'review') r = await pushReviewDigest();
    else if (kind === 'cov') r = await pushCovBond();
    else if (kind === 'tail') r = await pushTailWatch(req.query.force !== '0');
    else return res.status(400).json({ ok: false, error: 'kind 需为 auction|playbook|review|tail' });
    res.json({ ok: true, kind, ...r });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

app.get('/api/etfops', async (req, res) => {
  const isOpen = marketPhase() === 'open' || marketPhase() === 'auction_end';
  try {
    const d = await swrDisk('etfops', isOpen ? 45_000 : 30 * 60_000, async () => {
      const out = await buildEtfops(state, { force: req.query.force === '1' });
      out.watchAuction = await buildWatchAuctionAlert(state).catch(() => null);
      etfopsCache = { at: Date.now(), data: out };
      return out;
    }, { force: req.query.force === '1' });
    res.json(d);
  } catch (e) { res.status(502).json({ error: e.message }); }
});
// 指数温度计（2026-11-13 参考小红书温度卡：蛋卷估值分位 + 新浪指数K线价格分位/回撤）
app.get('/api/etftemp', async (req, res) => {
  try { res.json(await buildEtftemp(req.query.force === '1')); } catch (e) { res.status(502).json({ error: e.message }); }
});
// 股债交汇 × 股债性价比（ERP + 中证全指交汇双视图，支持自动更新与手动强制刷新）
// ?eq=000985|000300|000905（兼容旧 sh000001/sh000300/sh000906）；?force=1 强制刷新
app.get('/api/guazhai', async (req, res) => {
  const eq = resolveEqKey(req.query.eq || DEFAULT_EQ);
  try { res.json(await buildGuazhai(eq, req.query.force === '1')); } catch (e) { res.status(502).json({ error: e.message }); }
});

// 全球巨鲸实时雷达（美股暗盘 + Polymarket + 币圈大鲸建仓监控 + Bark 实时推送配置）
app.get('/api/whales', (req, res) => {
  res.json(getWhaleSnapshot({ includeSports: req.query.sports === '1' }));
});
app.get('/api/whales/config', (req, res) => {
  res.json(getWhaleConfig());
});
app.post('/api/whales/config', (req, res) => {
  res.json({ ok: true, config: setWhaleConfig(req.body || {}) });
});
app.get('/api/whales/wallet', async (req, res) => {
  const user = String(req.query.user || '').trim();
  const dex = req.query.dex === 'xyz' ? 'xyz' : 'main';
  if (!/^0x[a-fA-F0-9]{40}$/.test(user)) return res.status(400).json({ error: 'invalid wallet address' });
  const data = await fetchHlWalletState(user, dex);
  if (!data) return res.status(502).json({ error: '查询巨鲸持仓失败' });
  res.json(data);
});
app.post('/api/whales/test-push', async (req, res) => {
  const r = await sendPush({
    title: '🚨 早期异动雷达 v4 推送测试成功',
    body: 'PM内幕新号 / 美股休市暗盘突袭 / 币圈真保证金与OI潜伏（联动6路快讯交叉验证）将通过此通道推送',
    priority: 'critical',
    force: true,
    bypassQuiet: true,
  });
  res.json(r);
});

// 币安实盘跟单监控（默认监控熬鹰资本等头部带单员，减仓/清仓秒推 Bark）
app.get('/api/copytrade', (req, res) => {
  res.json(getCopyTradeSnapshot());
});
app.post('/api/copytrade/refresh', async (req, res) => {
  await pollAllCopyTraders().catch(() => {});
  res.json(getCopyTradeSnapshot());
});
app.get('/api/copytrade/search', async (req, res) => {
  try {
    const list = await searchBinanceTraders(String(req.query.q || ''));
    res.json({ ok: true, list });
  } catch (e) {
    res.status(502).json({ ok: false, error: e.message, list: [] });
  }
});
app.post('/api/copytrade/watch', async (req, res) => {
  try {
    const snap = await upsertWatchTrader(req.body || {});
    res.json({ ok: true, ...snap });
  } catch (e) {
    res.status(400).json({ ok: false, error: e.message });
  }
});
app.delete('/api/copytrade/watch/:id', (req, res) => {
  res.json({ ok: true, ...removeWatchTrader(req.params.id) });
});
app.post('/api/copytrade/profile', (req, res) => {
  const profile = setCopyProfile(req.body || {});
  res.json({ ok: true, profile, ...getCopyTradeSnapshot() });
});
app.post('/api/copytrade/test-push', async (req, res) => {
  const r = await sendPush({
    title: '🚨 熬鹰资本 减仓提醒测试（币安跟单）',
    body: '币安合约跟单监控已联通：一旦熬鹰资本发生减仓或清仓，将 20 秒内强推到你的 Bark',
    url: 'https://www.binance.com/zh-CN/copy-trading/lead-details/5075281354358777856',
    priority: 'critical',
    force: true,
    bypassQuiet: true,
  });
  res.json(r);
});

// 方程式新闻 (eqn.news) 免费极速快讯（WS 毫秒级 + 2.5s ETag 全频道 + 关键词 Bark 推送）
app.get('/api/eqn', (req, res) => {
  res.json(getEqnSnapshot({
    channel: String(req.query.channel || 'all'),
    q: String(req.query.q || ''),
    onlyMatched: req.query.matched === '1',
  }));
});
app.post('/api/eqn/config', (req, res) => {
  res.json({ ok: true, config: setEqnConfig(req.body || {}) });
});
app.post('/api/eqn/test-push', async (req, res) => {
  const r = await sendPush({
    title: '⚡ 极速快讯关键词推送测试',
    body: '6 路多源竞速通道（EQN + Synoptic + 币安/Bithumb直连 + SEC 8-K + 美股通稿 + TreeNews）已联通',
    url: 'https://eqn.news/',
    priority: 'critical',
    force: true,
    bypassQuiet: true,
  });
  res.json(r);
});
// 龙虎榜行异动标注（跨模块，2026-11-08）
function enrichYidong(rows) {
  const ph = marketPhase();
  const ydOpts = { liveNow: ph === 'open' || ph === 'auction_end', useQuote: ph !== 'pre' };
  for (const r of rows || []) {
    try {
      const t = yidongOf(r.code, ydOpts.useQuote && Number.isFinite(r.pct) ? r.pct : null, Number.isFinite(r.price) ? r.price : null, ydOpts);
      if (t) Object.assign(r, { dev10: t.dev10, dev30: t.dev30, bench: t.bench, trigGain: t.trigGain, trigRule: t.trigRule, trigPrice: t.trigPrice, ytriggered: t.triggered, inSevere: t.inSevere, severeInfo: t.severeInfo });
    } catch { /* 可选 */ }
  }
}
// 机游共振标记（2026-11-15 功能补充 P1）：龙虎榜个股 机构专用 + 知名游资 同日各自净买 ≥2000 万
// → 共振票次日溢价显著更高（席位结构 × 资金共识）。读侧聚合，不改动存档结构。
function enrichResonance(stocks) {
  for (const s of stocks || []) {
    const orgBuy = (s.seatsBuy || []).filter((x) => (x.seat || '').includes('机构专用')).reduce((a, b) => a + (b.amount || 0), 0);
    // 2026-11-20 修：旧档案烘焙的 known 大面积漏标（子串对不上全称）→ 读时自主归一匹配
    const knownBuy = (s.seatsBuy || []).filter((x) => knownSeatOf(x.seat)).reduce((a, b) => a + (b.amount || 0), 0);
    s.orgBuyYi = +(orgBuy / 1e8).toFixed(2);
    s.knownBuyYi = +(knownBuy / 1e8).toFixed(2);
    s.resonance = orgBuy >= 2e7 && knownBuy >= 2e7;
  }
  return stocks;
}

// 游资热榜（2026-11-19）：近 N 个有档日 营业部席位 聚合净买——谁在持续出手
function buildLhbHot(days = 6) {
  const dir = path.join(__dirname, '..', 'data', 'lhb');
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => /^\d{8}\.json$/.test(f)).sort().slice(-days); } catch { return { days: [], seats: [] }; }
  const agg = new Map();
  const dayList = [];
  for (const f of files) {
    let d;
    try { d = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch { continue; }
    dayList.push(d.date || f.slice(0, 8));
    for (const s of d.stocks || []) {
      const net = new Map(); // seat -> 该股净买
      for (const x of s.seatsBuy || []) net.set(x.seat, (net.get(x.seat) || 0) + (x.amount || 0));
      for (const x of s.seatsSell || []) net.set(x.seat, (net.get(x.seat) || 0) - (x.amount || 0));
      for (const [seat, amt] of net) {
        const a = agg.get(seat) || { seat, net: 0, stocks: 0, buy: 0, sell: 0, known: null };
        a.net += amt; a.stocks += 1;
        if (amt > 0) a.buy += amt; else a.sell += -amt;
        if (!a.known && s.famous && s.famous.includes && s.famous.includes(seat)) a.known = true;
        agg.set(seat, a);
      }
    }
  }
  const seats = [...agg.values()]
    .filter((a) => Math.abs(a.net) > 3e7 && !/(深股通|沪股通)/.test(a.seat)) // 北向通道单列无意义
    .sort((a, b) => b.net - a.net);
  return { days: dayList, dayCount: files.length, topBuy: seats.slice(0, 12), topSell: seats.slice(-12).reverse() };
}


// 游资席位胜率（2026-11-20）：lhb 档案 known 席位 × 次日收益（本地K线回填）→ 跟单价值榜
// 数据随龙虎榜自动补档每日累积（15:15 gate），样本自然增长
function lhbSeatStats() {
  const dir = path.join(__dirname, '..', 'data', 'lhb');
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => /^\d{8}\.json$/.test(f)).sort(); } catch { return { days: 0, seats: [] }; }
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' }).replace(/-/g, '');
  const iso = (d) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
  let events = 0;
  const agg = new Map();
  for (const f of files) {
    const fp = path.join(dir, f);
    let a;
    try { a = JSON.parse(fs.readFileSync(fp, 'utf8')); } catch { continue; }
    const day = String(a.date || f.slice(0, 8));
    if (day === today) continue; // 当日无次日不可回填
    let touched = false;
    for (const st of a.stocks || []) {
      if (st.ret1 == null) {
        const bars = historyState.bars[String(st.code)] || [];
        const idx = bars.findIndex((b) => b[0] === iso(day));
        if (idx >= 0 && idx + 1 < bars.length && (Date.parse(bars[idx + 1][0]) - Date.parse(bars[idx][0])) / 86400_000 <= 12 && bars[idx][2] > 0) {
          st.ret1 = +((bars[idx + 1][2] / bars[idx][2] - 1) * 100).toFixed(2);
          touched = true;
        }
      }
      if (st.ret1 == null) continue;
      events++;
      // 2026-11-20 修：不依赖档案烘焙的 known（旧档 KNOWN_SEATS 子串对不上全称全部漏标）→ 聚合时自主归一匹配
      const seats = new Set((st.seatsBuy || []).filter((x) => knownSeatOf(x.seat)).map((x) => x.seat));
      for (const seat of seats) {
        const g = agg.get(seat) || { seat, events: 0, wins: 0, sum: 0, recent: [] };
        g.events++; g.wins += st.ret1 > 0 ? 1 : 0; g.sum += st.ret1; g.recent.push(st.ret1);
        agg.set(seat, g);
      }
    }
    if (touched) { try { fs.writeFileSync(fp, JSON.stringify(a)); } catch { } }
  }
  const seats = [...agg.values()]
    .filter((g) => g.events >= 3)
    .map((g) => ({ seat: g.seat, events: g.events, winRate: Math.round(g.wins / g.events * 100), avg: +(g.sum / g.events).toFixed(2), recent5: g.recent.slice(-5) }))
    .sort((a, b) => b.avg - a.avg || b.winRate - a.winRate);
  return { days: files.length, events, seats };
}


// 自选页 T-1 席位标签（2026-11-20）：最新龙虎榜档案里 自选票被哪些知名席位买了 → 🎖 徽标
app.get('/api/lhb/tags', (req, res) => {
  try {
    const dir = path.join(__dirname, '..', 'data', 'lhb');
    const files = fs.readdirSync(dir).filter((f) => /^\d{8}\.json$/.test(f)).sort();
    const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' }).replace(/-/g, '');
    const f = [...files].reverse().find((x) => x.slice(0, 8) !== today); // 最新一个非当日档
    if (!f) return res.json({ day: null, tags: {} });
    const d = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    const tags = {};
    for (const st of d.stocks || []) {
      const labels = [...new Set((st.seatsBuy || []).map((x) => knownSeatOf(x.seat)).filter(Boolean).map((k) => k.label))];
      if (labels.length) tags[String(st.code)] = labels.slice(0, 3);
    }
    res.json({ day: d.date || f.slice(0, 8), tags });
  } catch (e) { res.status(502).json({ error: e.message }); }
});

app.get('/api/lhbseatstats', async (req, res) => {
  try { res.json(lhbSeatStats()); } catch (e) { res.status(502).json({ error: e.message }); }
});

app.get('/api/lhbhot', async (req, res) => {
  try { res.json(buildLhbHot(Number(req.query.days) || 6)); } catch (e) { res.status(502).json({ error: e.message }); }
});

app.get('/api/lhbdetail', async (req, res) => {
  const date = String(req.query.date || '');
  if (!/^\d{8}$/.test(date)) return res.status(400).json({ error: 'date 需为 yyyyMMdd' });
  const f = path.join(__dirname, '..', 'data', 'lhb', date + '.json');
  if (fs.existsSync(f)) { const d = JSON.parse(fs.readFileSync(f, 'utf8')); enrichResonance(d.stocks); enrichYidong(d.stocks); return res.json(d); }
  try {
    const data = await fetchLhbDetail(date);
    if (!data.stocks.length) return res.status(404).json({ error: '该日无龙虎榜数据' });
    fs.mkdirSync(path.join(__dirname, '..', 'data', 'lhb'), { recursive: true });
    fs.writeFileSync(f, JSON.stringify(data));
    enrichResonance(data.stocks);
    enrichYidong(data.stocks);
    res.json(data);
  } catch (e) { res.status(502).json({ error: e.message }); }
});

app.get('/api/ztpool/dates', (req, res) => {
  try {
    const dir = path.join(__dirname, '..', 'data', 'ztpool');
    res.json(fs.readdirSync(dir).filter((f2) => f2.endsWith('.json')).map((f2) => f2.replace('.json', '')).sort().reverse());
  } catch { res.json([]); }
});

// 封单强度趋势（借鉴 Rockyzsu/stock）：封单总额、封流比/封成比代理、强弱封结构。
app.get('/api/sealtrend', async (req, res) => {
  try {
    const days = Math.min(30, Math.max(3, Number(req.query.days) || 10));
    res.json(await buildSealTrend(days));
  } catch (e) { res.status(502).json({ error: e.message, rows: [], summary: null }); }
});

app.get('/api/ztpool', async (req, res) => {
  try {
    const date = String(req.query.date || '');
    if (!/^\d{8}$/.test(date)) return res.status(400).json({ error: 'date 需为 yyyyMMdd' });
    const f = path.join(__dirname, '..', 'data', 'ztpool', date + '.json');
    if (fs.existsSync(f)) return res.json(JSON.parse(fs.readFileSync(f, 'utf8')));
    // 未来/未开盘日期直接空
    const dt = new Date(date.slice(0, 4) + '-' + date.slice(4, 6) + '-' + date.slice(6, 8) + 'T15:00:00+08:00').getTime();
    if (dt > Date.now()) return res.json({ date, savedAt: Date.now(), zt: [], zb: [], prevDate: null, note: '该日未开盘' });
    const data = await fetchZtPoolArchive(date);
    if (!data) return res.status(404).json({ error: '该日无梯队数据（停牌日或超出数据源范围）' });
    try { fs.mkdirSync(path.join(__dirname, '..', 'data', 'ztpool'), { recursive: true }); fs.writeFileSync(f, JSON.stringify(data)); } catch { /* 缓存失败不影响返回 */ }
    res.json(data);
  } catch (e) { res.status(502).json({ error: e.message }); }
});

app.get('/api/battlecard/live', (req, res) => {
  try {
    const date = String(req.query.date || '');
    if (date && !/^\d{8}$/.test(date)) return res.status(400).json({ ok: false, error: 'date 需为 yyyyMMdd' });
    res.json(buildBattleLive(state, { date: date || undefined }));
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

app.get('/api/battlecard', (req, res) => {
  const day = String(req.query.date || state.tradingDay || '');
  const card = getBattleCard(day);
  res.json({
    ok: !!card, day,
    state: battleCardState(card, state),
    gate: freezeGate(state, { mode: null }),
    card,
  });
});

app.post('/api/battlecard/freeze', async (req, res) => {
  try {
    const auction = await getAuctionCached();
    const r = freezeBattleCard(state, auction, {
      day: String(req.body?.day || state.tradingDay || ''),
      force: !!req.body?.force,
      reason: String(req.body?.reason || ''),
    });
    res.status(r.ok ? 200 : (r.status || 400)).json(r);
  } catch (e) {
    res.status(502).json({ ok: false, reason: e.message });
  }
});

// 策略回测（本地历史库重放）
app.get('/api/backtest', (req, res) => {
  try {
    res.json(runBacktest());
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});

// 历史库状态
app.get('/api/history/status', (req, res) => {
  res.json({
    ready: historyState.meta.count > 0,
    count: historyState.meta.count,
    lastBarDate: historyState.meta.lastBarDate,
    updatedAt: historyState.meta.updatedAt,
    progress: historyState.progress,
  });
});

app.get('/api/stream', (req, res) => {
  res.set({
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders?.();
  res.write('retry: 3000\n\n');
  clients.add(res);
  if (state.tick) res.write(`event: data\ndata: ${JSON.stringify({ type: 'tick', payload: state.tick })}\n\n`);
  if (state.pools) res.write(`event: data\ndata: ${JSON.stringify({ type: 'pools', payload: state.pools })}\n\n`);
  req.on('close', () => clients.delete(res));
});

// SSE 心跳，防止代理层断开
setInterval(() => {
  for (const res of clients) {
    try {
      res.write(': hb\n\n');
    } catch {
      clients.delete(res);
    }
  }
}, 15000).unref();

// ---------- 静态托管前端构建产物 ----------
const webDist = path.join(__dirname, '..', '..', 'web', 'dist');
app.use(express.static(webDist, {
  // 手机白屏根治（2026-10-31：iOS Safari 缓存旧 index.html，而它引用的旧哈希资源
  // 已被新构建删除，请求 404 → 整页白屏，用户反馈「手机打不开」）。
  // HTML 一律 no-cache 每次重新验证；/assets/ 下是内容哈希文件、内容永不变，给一年 immutable。
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('.html')) {
      res.setHeader('Cache-Control', 'no-cache');
    } else if (filePath.includes(`${path.sep}assets${path.sep}`) || filePath.includes('/assets/')) {
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    }
  },
}));
// 云端数据文件兜底
app.use('/cloud', express.static(path.join(__dirname, '..', '..', 'docs', 'cloud')));
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api/')) return next();
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(webDist, 'index.html'));
});

// ---------- 交易计划自动推荐缓存（此前 refreshPlanCache 从未被调用，/api/plan 恒返回空） ----------
async function refreshPlans() {
  try {
    await refreshPlanCache(state);
  } catch (e) {
    console.error('[plan]', e.message);
  }
}
setInterval(refreshPlans, 60_000);

// ---------- 诊断：手动触发交易计划计算 ----------
app.get('/api/debug/plan', async (req, res) => {
  const t0 = Date.now();
  try {
    const { buildAutoPlans } = await import('./plancache.js');
    const r = await buildAutoPlans(state);
    res.json({
      ok: true, ms: Date.now() - t0,
      tickNull: state.tick == null, sweepNull: state.marketSweep == null,
      sweepRows: state.marketSweep?.rows?.length ?? 0,
      ztCount: state.pools.zt.length,
      plans: (r.plans || []).map((p) => ({ code: p.code, name: p.name, stage: p.stage, from: p.from })),
    });
  } catch (e) {
    res.status(500).json({ ok: false, ms: Date.now() - t0, error: e.message, stack: String(e.stack).split('\n').slice(0, 5) });
  }
});

// ---------- 诊断：手动触发收盘复盘落盘 ----------
app.get('/api/debug/savereview', (req, res) => {
  try {
    const before = reviewDates().length;
    saveReviewIfNeeded(state, marketPhase());
    const after = reviewDates().length;
    res.json({
      ok: true, phase: marketPhase(), before, after,
      tickNull: state.tick == null,
      ztCount: state.tick?.ztCount ?? null,
      indicesLen: state.tick?.indices?.length ?? 0,
      tradingDay: state.tradingDay,
    });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

const server = app.listen(PORT, '0.0.0.0', () => {
  console.log(`[kanpan] http://127.0.0.1:${PORT}`);
  startScheduler(broadcast);
  startWhaleMonitor();
  startCopyTradeMonitor();
  startEqnMonitor();
  startCryptoSurgeScheduler(); // 币圈 7×24 急拉快速推送（收盘/周末 15s 自驱采样，交易时段复用 3s tick）
  // 后台错峰预热重型慢接口（落盘 SWR 缓存），彻底杜绝首点页面卡在「加载中…」
  setTimeout(() => {
    swrDisk('nationaletf', 60_000, async () => {
      const base = await buildNationalEtf(state);
      const holdings = await Promise.race([getHoldingsSummary().catch(() => null), new Promise((r) => setTimeout(() => r(null), 3500))]);
      return { ...base, holdings, gmbd: {} };
    }).catch(() => {});
    swrDisk('etfops', 60_000, async () => {
      const out = await buildEtfops(state, {});
      out.watchAuction = await buildWatchAuctionAlert(state).catch(() => null);
      return out;
    }).catch(() => {});
    swrDisk('margin', 30 * 60_000, () => buildMarginSummary()).catch(() => {});
    swrDisk('liquidation', 30 * 60_000, () => buildLiquidationRisk(state, state.tradingDay || '')).catch(() => {});
    buildEtftemp(false).catch(() => {});
    buildDividend(false).catch(() => {});
    buildEtfVal(false).catch(() => {});
    buildLeekIndex(state).catch(() => {});
  }, 5_000);
  // 杠杆流动性每日档案：每 30 分钟抓一次，两融源（T+1 盘后发布）发布新数据日才追加
  setInterval(async () => {
    try {
      const [margin, liquidation, treasury] = await Promise.all([
        buildMarginSummary().catch(() => null),
        buildLiquidationRisk(state, state.tradingDay).catch(() => null),
        buildTreasury(120).catch(() => null),
      ]);
      if (margin?.date) captureLiquidityDay(margin, liquidation, treasury);
    } catch { /* 抓取失败下轮重试 */ }
  }, 30 * 60_000);
  // ===== 期指会员多空持仓每日快照（机构多空单页数据源）=====
  // 东财 T 日约 15:30-18:00 更新；收盘后（15:40 起）每 15 分钟试拉，落盘即止。
  // 首次启动存档不足 6 天时，回溯填充近 10 个交易日（让「按前几天数据判断」立即可用）。
  if (futuPosDates().length < 6) {
    backfillFutuPos(10).then((out) => { if (out.length) console.log('[futupos] 回溯填充', out.join(',')); }).catch(() => {});
  }
  setInterval(async () => {
    try {
      const day = state.tradingDay;
      if (!day) return;
      const bjMin = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hour12: false })
        .format(new Date()).split(':').reduce((h, m) => Number(h) * 60 + Number(m)));
      if (bjMin >= 940) await ensureFutuPosSnapshot(day).catch(() => {});
    } catch { /* 抓取失败下轮重试 */ }
  }, 15 * 60_000);

  // ===== 股债交汇 × ERP 自动更新（首启预热 + 交易日 15:30~22:30 每 30 分钟自动增量检测）=====
  // buildGuazhai 内部采用智能新鲜度判断：收盘后若缓存日期落后于当日自动拉新（中证官网 + 东财10Y国债 + 中债综合），
  // 拿到当日数据后进入冷却不重复打上游；三个指数（中证全指/沪深300/中证500）全部自动保鲜。
  const guazhaiWarm = () => refreshAllGuazhai(false).then((rs) => {
    const ok = rs.filter((x) => !x.error).map((x) => `${x.key}(${x.day})`).join(', ');
    if (ok) console.log('[guazhai] 自动同步完成:', ok);
  }).catch((e) => console.log('[guazhai] 自动同步失败', e.message));
  guazhaiWarm();
  setInterval(async () => {
    try {
      const bjMin = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hour12: false })
        .format(new Date()).split(':').reduce((h, m) => Number(h) * 60 + Number(m)));
      if (bjMin >= 930 && bjMin <= 1350) await guazhaiWarm();
    } catch { /* 抓取失败下轮重试 */ }
  }, 30 * 60_000);

  // ===== 9:25 作战单自动定稿 + 竞价 Top3 推送（2026-11-06 用户授权自动化）=====
  // 此前定稿必须手动点按钮——早上忙起来忘点 = 全天没有作战单，整条"定稿→验证"链断掉。
  // 现为：auction_end/open 窗口 + 数据就绪即自动定稿（幂等，失败 30 秒后重试）；
  // 定稿成功 / 竞价 Top3 落地 / 9:35 仍未定稿，三个关键时点都推手机（critical）。
  let battleAutoDoneDay = '';
  let battleMissPushedDay = '';
  let top3PushedDay = '';
  setInterval(async () => {
    try {
      const ph = marketPhase();
      const day = state.tradingDay;
      if (!day) return;
      const bjMin = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hour12: false })
        .format(new Date()).split(':').reduce((h, m) => Number(h) * 60 + Number(m)));
      // ① 竞价雷达推送已移至下方独立定时任务（9:26，见 pushAuctionRadar）
      // ② 作战单自动定稿：严格等待 09:26:00+ 且真实竞价行 >= 5（彻底根治 09:25:06 抢跑锁死 0 行/-100% 空档！）
      const curCard = getBattleCard(day);
      const needAuto = !curCard || isBrokenBattleCard(curCard);
      if ((ph === 'auction_end' || ph === 'open') && bjMin >= 566 && state.tick?.env?.total != null && (battleAutoDoneDay !== day || needAuto)) {
        const auction = await getAuctionCached();
        if ((auction?.rows?.length || 0) >= 5) {
          const r = freezeBattleCard(state, auction, { day });
          if (r.ok) {
            battleAutoDoneDay = day;
            if (!r.reused) sendPush({ title: r.repaired ? '⚔️ 作战单已修复定稿' : '⚔️ 作战单已定稿', body: String(r.card?.oneLiner || '').slice(0, 90), priority: 'critical' }).catch(() => {});
          } else {
            battleAutoFailReason = r.reason || '未知';
          }
        }
      }
      // ③ 9:35 后仍未定稿 → 提醒一次（避免无声失败）
      if (ph === 'open' && bjMin >= 575 && battleAutoDoneDay !== day && battleMissPushedDay !== day && !getBattleCard(day)) {
        battleMissPushedDay = day;
        sendPush({ title: '⚠️ 作战单未自动定稿', body: String(battleAutoFailReason || '数据未就绪或定稿异常').slice(0, 90) + '。请打开「今日作战」页手动处理', priority: 'critical' }).catch(() => {});
      }
    } catch { /* 自动定稿失败不影响行情 */ }
  }, 30_000);
  let battleAutoFailReason = '';

  // ===== 明日关注（尾盘选股）定时推送 Bark（2026-11-10 用户要求）=====
  // 每个交易日 14:45-14:57（open 尾盘窗）强制重算尾盘选股并推送“明日关注（含选出的 Top3/T+0）”，
  // 同时顺带根治“盘前空档卡死全天”。once/日去重；force 推送确保送达。
  let tailWatchPushDay = '';
  setInterval(async () => {
    try {
      const ph = marketPhase();
      const day = state.tradingDay;
      if (!day || ph !== 'open' || tailWatchPushDay === day) return;
      const bjMin = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hour12: false })
        .format(new Date()).split(':').reduce((h, m) => Number(h) * 60 + Number(m)));
      if (bjMin < 885 || bjMin > 897) return;   // 14:45 ~ 14:57 尾盘窗
      tailWatchPushDay = day;
      await pushTailWatch(true);
    } catch { /* 推送失败不影响行情 */ }
  }, 30_000);

  // ===== 竞价雷达(9:26) / 操作手册(9:27) / 打板盘中自动存档(9:31-10:30) / 今日复盘(收盘后) 定时任务 =====
  let arPushDay = '', pbPushDay = '', rvPushDay = '', covPushDay = '', histFreshDay = '', dabanBackfillDay = '', fflowCloseDay = '';
  let lastDabanAutoAt = 0;
  setInterval(async () => {
    try {
      const ph = marketPhase();
      const day = state.tradingDay;
      if (!day) return;
      const bjMin = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hour12: false })
        .format(new Date()).split(':').reduce((h, m) => Number(h) * 60 + Number(m)));
      if (ph === 'auction_end' && bjMin >= 566 && arPushDay !== day) {
        const r = await pushAuctionRadar().catch(() => null);
        if (r && !r.skipped) arPushDay = day;
      }
      if (ph === 'auction_end' && bjMin >= 567 && pbPushDay !== day) {
        const r = await pushPlaybook().catch(() => null);
        if (r && !r.skipped) pbPushDay = day;
      }
      // 打板监控 09:31-10:30 无人值守后台自动扫盘存档（无需打开 BanPage 也能保留每日战绩）
      if (ph === 'open' && bjMin >= 571 && bjMin <= 630 && Date.now() - lastDabanAutoAt >= 120_000) {
        lastDabanAutoAt = Date.now();
        const r = await dabanScan(state, ph).catch(() => null);
        if (r && ((r.signals || []).length > 0 || (r.picks || []).length > 0)) {
          dabanCache.data = r;
          dabanCache.at = Date.now();
          saveDabanSnapshot(day, { date: day, savedAt: Date.now(), picks: r.picks, signals: r.signals }, true);
        }
      }
      if (bjMin >= 905 && bjMin <= 950 && rvPushDay !== day) {
        const r = await pushReviewDigest().catch(() => null);
        if (r && !r.skipped) rvPushDay = day;
      }
      if (bjMin >= 905 && bjMin <= 950 && fflowCloseDay !== day) {
        fflowCloseDay = day;
        getFflowRank().catch(() => {});
      }
      if (bjMin >= 910 && bjMin <= 970 && histFreshDay !== day) {
        histFreshDay = day;
        ensureHistoryFresh(() => {
          const fromMap = Object.keys(industryState.map || {});
          if (fromMap.length > 1000) return fromMap;
          return state.marketSweep ? state.marketSweep.rows.map((r) => r.code) : null;
        });
        ensureBondHistoryStarted(() => (state.bondRows?.length ? state.bondRows.map((b) => String(b.code)) : null), { forceFresh: true });
      }
      if (bjMin >= 915 && bjMin <= 970 && dabanBackfillDay !== day) {
        dabanBackfillDay = day;
        try { backfillDabanArchive(); } catch { /* ignore */ }
      }
      if (ph === 'open' && bjMin >= 590 && bjMin <= 615 && covPushDay !== day) {
        const r = await pushCovBond().catch(() => null);
        if (r && !r.skipped) covPushDay = day;
      }
    } catch { /* 推送失败不影响行情 */ }
  }, 30_000);

  // 首帧行情就绪后立刻算一次推荐 & 预热主力资金流磁盘缓存，不用等 60 秒
  setTimeout(refreshPlans, 20_000);
  setTimeout(() => { getFflowRank().catch(() => {}); }, 12_000);
});
server.on('error', (err) => {
  console.error(`[${new Date().toLocaleTimeString('zh-CN', { hour12: false })}] [listen] 启动监听失败 (${err.code || err.message}) → 退出交由守护进程重启`);
  process.exit(1);
});
