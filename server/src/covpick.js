// 可转债追击：大盘「强势方向」里「快速涨停(10:00前封板)」的正股 → 若其在 COV_MAP 有转债，则推对应转债（T+0）
// 逻辑：强势方向按今日涨停池行业家数取 Top；正股需 10:00 前封板 + 所属强势方向 + 在建表内。
// 2026-11-10 转债维度升级（调研见 ctmp/ling-test/可转债追击_调研与优化方案.md）：
//   转债现价/当日涨幅/实时溢价率 上桌；追击过滤（当日>8%已兑现不追 · 溢价≥30%联动弱降分 · 双高剔除）；
//   存档回测闭环（次日回填转债 gapOpen/nextHigh/ret1 → 高开率/涨停触及率统计）。
import { fileURLToPath } from 'node:url';
import { getCovMap } from './covmap.js';
import { sinaQuotesBatch, premiumOf, covAllRank, bondSymOf } from './covbond.js';
import { historyState } from './history.js';
import { sendPush } from './push.js';
import { fetchGBK } from './em.js';
import { riskOf } from './riskgate.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ARCHIVE_DIR = path.join(__dirname, '..', 'data', 'covpick');
import fs from 'node:fs';
import path from 'node:path';

function sealMin(firstSeal) {
  if (!firstSeal) return null;
  const [h, m] = String(firstSeal).split(':').map(Number);
  return h * 60 + (m || 0);
}

// 存档 + 次日回填 + 胜率统计
function archiveFile(day) { return path.join(ARCHIVE_DIR, day + '.json'); }
function loadArchive(day) {
  try { return JSON.parse(fs.readFileSync(archiveFile(day), 'utf8')); } catch { return null; }
}
function saveArchive(a) {
  fs.mkdirSync(ARCHIVE_DIR, { recursive: true });
  fs.writeFileSync(archiveFile(a.day), JSON.stringify(a));
}
const shDay = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' }).replace(/-/g, '');

export async function buildCovPicks(state, opts = {}) {
  const map = await getCovMap();
  const pools = state?.pools || {};
  const zt = pools.zt || [];
  const env = state?.tick?.env || {};
  const level = env.level || 'cool';

  // 强势方向：今日涨停池按行业家数排序取 Top8
  const indCount = new Map();
  for (const z of zt) { const k = z.industry || '其他'; indCount.set(k, (indCount.get(k) || 0) + 1); }
  const strongDirs = [...indCount.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([industry, count]) => ({ industry, count }));
  const strongSet = new Set(strongDirs.map((d) => d.industry));

  const picks = [];
  const bondCodes = []; // [sh113698,...]
  const pending = [];
  const seenStock = new Set();
  for (const z of zt) {
    if (/ST/i.test(z.name || '') || riskOf(z).pass) continue;
    const cov = map[z.code];
    if (!cov) continue;                                   // 只推映射表里有的正股
    const ind = z.industry || '其他';
    const sm = sealMin(z.firstSeal);
    const quick = sm != null && sm <= 10 * 60;            // 10:00 前封板 = 快速涨停
    if (!strongSet.has(ind) || !quick) continue;          // 需 强势方向 + 快速涨停
    seenStock.add(String(z.code));
    const dc = indCount.get(ind) || 1;
    let score = 40;
    score += dc >= 5 ? 20 : dc >= 3 ? 12 : 6;             // 方向热度
    if (sm <= 9 * 60 + 40) score += 20; else if (sm <= 9 * 60 + 50) score += 12;  // 封板越早越强
    if (!z.zhaCount) score += 10;                         // 未炸板
    if ((z.sealFund || 0) / 1e8 >= 0.5) score += 8;       // 封单雄厚
    const reasons = [`${ind} 今日 ${dc} 家涨停（强势方向）`];
    if (z.firstSeal) reasons.push(`${z.firstSeal.slice(0, 5)} 快速封板`);
    if (!z.zhaCount) reasons.push('未炸板');
    if (z.sealFund) reasons.push(`封单 ${(z.sealFund / 1e8).toFixed(2)} 亿`);
    picks.push({
      bond: cov.bond, code: cov.code || null,
      stock: z.name, stockCode: z.code, direction: ind,
      signalType: '正股已封板',
      firstSeal: z.firstSeal ? z.firstSeal.slice(0, 5) : null,
      sealFundYi: z.sealFund ? +(z.sealFund / 1e8).toFixed(2) : null,
      zhaCount: z.zhaCount || 0, dirCount: dc,
      score: Math.min(100, score), reasons,
      stockPrice: z.price ?? null,
      stockPct: z.pct ?? 10,
      convPrice: cov.convPrice ?? null,
      scale: cov.scale ?? null,
      bondSym: cov.code ? bondSymOf(cov.code) : null,
    });
    if (cov.code) bondCodes.push(cov.code);
    pending.push(picks[picks.length - 1]);
  }

  // 新增「正股冲板半路先手（主板+6.5%~9.7% / 双创+13%~19.7%）」：避免正股封死后转债已被量化顶到脉冲最高点才追高
  for (const r of state?.marketSweep?.rows || []) {
    const code = String(r.code || '');
    if (seenStock.has(code) || !map[code] || r.isST || riskOf(r).pass) continue;
    const lim = /^(30|68)/.test(code) ? 20 : 10;
    if (!Number.isFinite(r.pct) || r.pct < lim * 0.65 || r.pct >= lim - 0.3) continue;
    const ind = r.industry || '其他';
    if (strongSet.size && !strongSet.has(ind)) continue;
    const cov = map[code];
    const dc = indCount.get(ind) || 1;
    const score = Math.min(92, 42 + (dc >= 3 ? 12 : 6) + Math.round((r.pct - 6) * 6));
    picks.push({
      bond: cov.bond, code: cov.code || null,
      stock: r.name, stockCode: code, direction: ind,
      signalType: '🚀 冲板半路先手',
      firstSeal: '冲板中',
      sealFundYi: null,
      zhaCount: 0, dirCount: dc,
      score,
      reasons: [`正股冲板半路 +${r.pct.toFixed(1)}%（封板前先手潜伏，防封板瞬间脉冲尖顶）`, `${ind} 强势方向（${dc} 家涨停）`],
      stockPrice: r.price ?? null,
      stockPct: r.pct,
      convPrice: cov.convPrice ?? null,
      scale: cov.scale ?? null,
      bondSym: cov.code ? bondSymOf(cov.code) : null,
    });
    if (cov.code) bondCodes.push(cov.code);
  }
  picks.sort((a, b) => b.score - a.score);

  // ── 转债维度：现价/当日涨幅/实时溢价率/分时均价线 VWAP 乖离率与回踩低吸提示 ──
  try {
    const syms = [...new Set(picks.map((p) => p.bondSym).filter(Boolean))];
    const qMap = await sinaQuotesBatch(syms);
    for (const p of picks) {
      const q = qMap.get(p.code);
      if (!q) { p.bondPrice = null; p.bondPct = null; p.premium = null; p.status = '行情缺'; continue; }
      p.bondPrice = q.price;
      p.bondPct = q.pct;
      p.premium = premiumOf(q.price, p.stockPrice, p.convPrice);
      // 估算转债日内分时均价线 VWAP（修复原读不存在的 q.amount/q.volume，改用 sinaQuotesBatch 返回的 amountYi/vol）
      const amtYuan = q.amountYi > 0 ? q.amountYi * 1e8 : 0;
      const rawVwap = amtYuan > 0 && q.vol > 0 ? amtYuan / q.vol : 0;
      const vwap = (rawVwap > 50 && rawVwap < 500)
        ? +rawVwap.toFixed(2)
        : (q.high > 0 && q.low > 0 ? +((q.high + q.low + q.price * 2) / 4).toFixed(2) : q.price);
      const vwapBias = vwap > 0 ? +(((q.price - vwap) / vwap) * 100).toFixed(2) : 0;
      p.bondVwap = vwap;
      p.vwapBias = vwapBias;

      // 追击过滤与 VWAP 回踩低吸提示（含双低值 + 强赎/妖债过滤）
      const convVal = p.stockPrice > 0 && p.convPrice > 0 ? +((p.stockPrice / p.convPrice) * 100).toFixed(2) : null;
      p.convValue = convVal;
      p.doubleLow = q.price > 0 && p.premium != null ? +(q.price + p.premium).toFixed(1) : null;
      p.redeemRisk = !!(q.price >= 130 && convVal != null && convVal >= 130);

      if (q.price >= 155) {
        p.status = '高价妖债·回避'; p.score = 0;
        p.t0Action = `🚫 债价 ${q.price} 元过高（≥155），回撤风险极大，放弃追高`;
      } else if (q.price >= 130 && p.premium != null && p.premium >= 25) {
        p.status = '双高剔除'; p.score = 0;
        p.t0Action = '🚫 双高转债（价≥130且溢价≥25%），放弃';
      } else if (p.bondPct != null && p.bondPct > 8) {
        p.status = '已兑现·不追'; p.score = Math.max(0, p.score - 30);
        p.t0Action = `⚠️ 转债已大涨 +${p.bondPct}% 透支，严禁追高，仅看回踩均价线 ${vwap} 企稳`;
      } else if (vwapBias >= 3.2) {
        p.status = '脉冲偏离·等回踩'; p.score = Math.max(0, p.score - 10);
        p.t0Action = `⏳ 偏离分时均价线 +${vwapBias}%，勿追脉冲尖顶，等回踩均价线 ${vwap} 附近低吸`;
      } else if (p.premium != null && p.premium >= 30) {
        p.status = '联动弱·溢价高'; p.score = Math.max(0, p.score - 15);
        p.t0Action = `溢价偏高(${p.premium}%)，仅在贴近均价线 ${vwap} 时轻仓套利`;
      } else if (p.premium != null && p.premium < 0) {
        p.status = '折价强联动'; p.score = Math.min(100, p.score + 10);
        p.t0Action = `🎯 折价强弹性 · 贴近均价线 ${vwap}（乖离${vwapBias}%）可低吸，破均价线-1.5%止损`;
      } else if (p.premium != null && p.premium < 10) {
        p.status = '低溢价·弹性好'; p.score = Math.min(100, p.score + 8);
        p.t0Action = `🎯 低溢价 · 分时均价线 ${vwap} 附近低吸（乖离${vwapBias}%），冲高+3~5%分批止盈`;
      } else {
        p.status = '可跟踪';
        p.t0Action = `围绕分时均价线 ${vwap} 低吸高抛，正股若炸板立即离场`;
      }
    }
    picks.sort((a, b) => b.score - a.score);
  } catch { /* 转债行情失败：保留正股维度并标注 */ }

  // ── 存档回测闭环：转债次日 gapOpen/nextHigh/ret1/ret5 ──
  let backtest = null;
  try {
    const day = shDay();
    const prev = loadArchive(day);
    const archRows = picks.map((p) => ({
      code: p.code, bond: p.bond, stock: p.stock, stockCode: p.stockCode,
      kind: 'covpick', signal: '正股快速涨停→转债追击',
      price: p.stockPrice ?? null,                      // 正股现价（次日回填 stockGapOpen 分母）
      bondPrice: p.bondPrice ?? null, score: p.score, premium: p.premium ?? null,
    })).filter((r) => r.bondPrice > 0);
    if (archRows.length) saveArchive({ day, rows: archRows, builtAt: now2(), backfilled: false, prevRows: prev ? prev.rows : null });
    backtest = await covBackfillAndStats();
  } catch { /* 回测失败不影响页面 */ }
  function now2() { return Date.now(); }

  // 构建正股实时价映射 → 丰富全部转债（溢价率/双低值/强赎预警）+ 独立筛选「双低防守池」
  const stockPriceMap = new Map();
  for (const r of state?.marketSweep?.rows || []) {
    if (r?.code && r.price > 0) stockPriceMap.set(String(r.code), { price: r.price, pct: r.pct ?? null, name: r.name || null });
  }
  const allRank = await covAllRank(map, stockPriceMap);
  const doubleLow = allRank
    .filter((r) => r.price >= 95 && r.price <= 130 && r.doubleLow != null && r.doubleLow <= 140 && (r.amountYi || 0) >= 0.1 && !r.redeemRisk)
    .sort((a, b) => a.doubleLow - b.doubleLow)
    .slice(0, 15);
  const redeemRiskCount = allRank.filter((r) => r.redeemRisk).length;

  return {
    day: state?.tradingDay || null,
    regime: { level, label: env.label || '—' },
    strongDirs,
    picks: picks.filter((p) => p.score > 0).slice(0, 6),
    doubleLow,
    doubleLowCount: doubleLow.length,
    redeemRiskCount,
    total: picks.length,
    backtest,
    allRank,
    covAuction: await covAuctionPick3(state, { readOnly: state?.tick?.phase !== 'auction_end' }).catch(() => null),
    note: picks.length
      ? `可转债追击：强势方向里「快速涨停(10:00前封板)/冲板半路」的正股 → 推其转债做 T+0；已剔除≥155元妖债与双高转债，并新增「双低防守池（债价≤130+双低≤140+无强赎）」。`
      : `当前无「强势方向 + 快速涨停」联动标的，可优先关注下方「双低防守池」低吸配置。`,
  };
}

// （旧 covSinaDaily 已由上方 bondDaily 取代：bondSymOf 前缀规则正确处理 11/12/13 沪深转债）

// 转债日K缓存（新浪，回填用）：sym -> [{date,open,close,high}]；datalen=30 覆盖近一月存档
const bondDailyCache = new Map();
async function bondDaily(code) {
  const sym = bondSymOf(code);
  if (bondDailyCache.has(sym)) return bondDailyCache.get(sym);
  const url = `https://quotes.sina.cn/cn/api/json_v2.php/CN_MarketDataService.getKLineData?symbol=${sym}&scale=240&ma=no&datalen=30`;
  const d = JSON.parse(await fetchGBK(url, { Referer: 'https://finance.sina.com.cn/' }, 12000));
  const bars = Array.isArray(d) ? d.map((x) => ({ date: String(x.day).replace(/-/g, ''), open: +x.open, close: +x.close, high: +x.high })) : [];
  bondDailyCache.set(sym, bars);
  return bars;
}

async function covBackfillAndStats() {
  const day = shDay();
  const files = fs.existsSync(ARCHIVE_DIR) ? fs.readdirSync(ARCHIVE_DIR).filter((f) => /^\d{8}\.json$/.test(f)) : [];
  for (const f of files) {
    const d0 = f.slice(0, 8);
    if (d0 === day) continue;
    const a = loadArchive(d0);
    if (!a || a.backfilled) continue;
    let dirty = false;
    for (const r of a.rows) {
      // 正股侧：本地历史库（免费、已覆盖）
      // 2026-11-15 修：history bars 日期是 YYYY-MM-DD、d0 是 YYYYMMDD——串比较 '-'<'1' 永不命中（回填空转）
      if (Number.isFinite(r.price) && r.price > 0 && !Number.isFinite(r.stockGapOpen)) {
        const bars = historyState.bars[r.stockCode] || [];
        const after = bars.filter((b) => String(b[0]).replace(/-/g, '') > d0);
        if (after.length >= 1) {
          r.stockGapOpen = +((after[0][1] / r.price - 1) * 100).toFixed(2);
          r.stockNextHigh = +((after[0][3] / r.price - 1) * 100).toFixed(2); // 次日最高（打板触及率）
          dirty = true;
        }
      }
      // 转债侧（2026-11-13 补全 P1 回测闭环）：新浪转债日K → T+0 次日真实表现
      if (Number.isFinite(r.bondPrice) && r.bondPrice > 0 && r.code && !Number.isFinite(r.bondGapOpen)) {
        try {
          const bars = await bondDaily(r.code);
          const after = bars.filter((b) => b.date > d0);
          if (after.length >= 1) {
            r.bondGapOpen = +((after[0].open / r.bondPrice - 1) * 100).toFixed(2);
            r.bondNextHigh = +((after[0].high / r.bondPrice - 1) * 100).toFixed(2);
            r.bondRet1 = +((after[0].close / r.bondPrice - 1) * 100).toFixed(2);
            dirty = true;
          }
        } catch { /* 转债日K拉取失败留待下轮，不阻塞 */ }
      }
    }
    a.backfilled = a.rows.every((r) => (r.price == null || Number.isFinite(r.stockGapOpen))
      && (!r.code || !Number.isFinite(r.bondPrice) || Number.isFinite(r.bondGapOpen))) && a.rows.length > 0;
    if (dirty) saveArchive(a);
  }
  // 统计：正股侧 + 转债侧
  let n = 0, gapWin = 0, gapSum = 0, maxHits = 0, limitHits = 0;
  let bn = 0, bGapWin = 0, bGapSum = 0, b5Hits = 0, bRetSum = 0, bRetN = 0;
  const days = new Set();
  for (const f of files) {
    const a = loadArchive(f.slice(0, 8));
    if (!a || !a.backfilled) continue;
    days.add(a.day);
    for (const r of a.rows || []) {
      if (Number.isFinite(r.stockGapOpen)) {
        n++;
        if (r.stockGapOpen > 0) gapWin++;
        gapSum += r.stockGapOpen;
        if (Number.isFinite(r.stockNextHigh) && r.stockNextHigh >= 5) maxHits++;
        if (Number.isFinite(r.stockNextHigh) && r.stockNextHigh >= 9.7) limitHits++;
      }
      if (Number.isFinite(r.bondGapOpen)) {
        bn++;
        if (r.bondGapOpen > 0) bGapWin++;
        bGapSum += r.bondGapOpen;
        if (Number.isFinite(r.bondNextHigh) && r.bondNextHigh >= 5) b5Hits++;
        if (Number.isFinite(r.bondRet1)) { bRetSum += r.bondRet1; bRetN++; }
      }
    }
  }
  return {
    days: days.size, n,
    gapRate: n ? Math.round((gapWin / n) * 100) : null,
    avgGap: n ? +(gapSum / n).toFixed(2) : null,
    max5Rate: n ? Math.round((maxHits / n) * 100) : null,
    limitRate: n ? Math.round((limitHits / n) * 100) : null,
    // 转债侧（T+0 真实表现：高开率/冲高率/次日收盘收益）
    bondN: bn,
    bondGapRate: bn ? Math.round((bGapWin / bn) * 100) : null,
    bondAvgGap: bn ? +(bGapSum / bn).toFixed(2) : null,
    bondMax5Rate: bn ? Math.round((b5Hits / bn) * 100) : null,
    bondAvgRet: bRetN ? +(bRetSum / bRetN).toFixed(2) : null,
  };
}

// ── 盘中联动推送（P1）：正股封板瞬间 → 对应转债 T+0 即时 Bark ──
const covSeenZt = new Map(); // code → day（今日已提醒过的正股）
let covPushCycle = 0;

// 涨速提醒（2026-11-10 用户：正股涨得快提前提醒对应转债）——60s 一轮 diff 全市场快照 pct
const covSpeedPrev = new Map(); // 正股code → { day, pct }
const covSpeedLog = new Map();  // code → 上次涨速推送 ts（2h 冷却）

export function covSpeedCheck(state) {
  const day = shDay();
  const sweep = state?.marketSweep?.rows || [];
  if (!sweep.length) return [];
  const alerts = [];
  for (const r of sweep) {
    const bond = covMapCache[r.code];
    if (!bond) continue;
    const prev = covSpeedPrev.get(r.code);
    if (prev && prev.day === day && Number.isFinite(prev.pct) && Number.isFinite(r.pct)) {
      const jump = +(r.pct - prev.pct).toFixed(2);
      if (jump >= 2.5) {
        const t0 = covSpeedLog.get(r.code) || 0;
        if (Date.now() - t0 > 2 * 3600_000) {
          covSpeedLog.set(r.code, Date.now());
          alerts.push({ code: r.code, stock: r.name, jump, pct: r.pct, bond: bond.bond, bondCode: bond.code, convPrice: bond.convPrice ?? null });
        }
      }
    }
    covSpeedPrev.set(r.code, { day, pct: r.pct });
  }
  return alerts;
}

// ── 正股炸板 → 转债兑现提醒（2026-11-13 P1 收尾）：映射内正股进了炸板池 → 持仓转债冲高兑现/离场 ──
const covSeenZb = new Map(); // code → day（今日已提醒过的炸板正股）

export function covZhaCheck(state) {
  const day = shDay();
  const zb = state?.pools?.zb || [];
  if (!zb.length) return null;
  const fresh = [];
  for (const z of zb) {
    if (covSeenZb.has(z.code)) continue;
    covSeenZb.set(z.code, day);
    if (covMapCache[z.code]) fresh.push({ name: z.name, price: z.price, bond: covMapCache[z.code].bond });
  }
  if (!fresh.length) return null;
  // 日切清理（防 Map 无限增长）
  for (const [c, d0] of covSeenZb) if (d0 !== day) covSeenZb.delete(c);
  sendPush({
    title: '⚠️ 正股炸板 → 转债兑现 · ' + fresh.slice(0, 2).map((x) => x.name).join('/'),
    body: fresh.map((x) => `${x.name} 炸板（${x.price}）→ ${x.bond} 冲高兑现/离场`).join(' | ') + ' · T+0 不恋战，联动结束',
    priority: 'normal',
  }).catch(() => {});
  return fresh.length;
}

// 竞价套利 Top3（auction_end 9:25-9:30 竞价定稿价排序；文件幂等一天一次）
let covAuctionDay = '';
export async function covAuctionPick3(state, opts = {}) {
  const day = shDay();
  const f = path.join(ARCHIVE_DIR, 'cov-auction-' + day + '.json');
  if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, 'utf8'));
  // 非竞价定稿时段（9:25-9:30）只读历史定稿，绝不拿盘中/昨日数据冒充竞价套利并推 Bark
  if (opts.readOnly) {
    try {
      const latest = fs.readdirSync(ARCHIVE_DIR).filter((x) => /^cov-auction-\d{8}\.json$/.test(x)).sort().at(-1);
      return latest ? JSON.parse(fs.readFileSync(path.join(ARCHIVE_DIR, latest), 'utf8')) : null;
    } catch { return null; }
  }
  const map = await getCovMap();
  const all = await covAllRank(map);
  // 套利口径：温和高开 0.5~8%（排除已疯）+ 成交额 ≥3000万
  const rows = all.filter((r) => r.pct >= 0.5 && r.pct <= 8 && (r.amountYi || 0) >= 0.3)
    .sort((a, b) => (b.amountYi || 0) - (a.amountYi || 0)).slice(0, 3);
  if (!rows.length) return null;
  const out = { day, rows: rows.map((r, i) => ({ ...r, rank: i + 1, plan: r.pct >= 5 ? '高开偏强：正股确认后转债跟随，冲高兑现' : '温和：正股站稳分时均价线 → 转债跟' })), builtAt: Date.now() };
  fs.writeFileSync(f, JSON.stringify(out));
  sendPush({
    title: '🎯 转债竞价套利 Top3 · ' + rows.map((r) => r.name).slice(0, 2).join('/'),
    body: rows.map((r) => `${r.name} +${r.pct}%（额 ${r.amountYi}亿）→ ${r.plan}`).join(' | '),
    priority: 'normal',
  }).catch(() => {});
  return out;
}

export async function covPushCheck(state) {
  const covMapNow = await getCovMap();
  Object.assign(covMapCache, covMapNow);
  const day = shDay();
  if (covSeenZt.size && [...covSeenZt.values()][0] !== day) covSeenZt.clear();
  const zt = state?.pools?.zt || [];
  if (!zt.length) return null;
  const fresh = [];
  for (const z of zt) {
    if (covSeenZt.has(z.code)) continue;
    covSeenZt.set(z.code, day);
    if (covMapNow[z.code]) fresh.push(z);
  }
  if (!fresh.length) return null;
  // 有映射的封板 → 拉转债现价 + 溢价率 → 推送
  const picks = [];
  for (const z of fresh.slice(0, 3)) {
    const bond = covMapCache[z.code];
    if (!bond) continue;
    picks.push({ stock: z.name, bond: bond.bond, code: bond.code });
  }
  if (!picks.length) return null;
  sendPush({
    title: '💎 可转债追击 · ' + picks.map((p) => p.stock).slice(0, 2).join('/'),
    body: picks.map((p) => `${p.stock} 封板 → ${p.bond} T+0 联动`).join(' | ') + ' · 注意转债溢价与封单变化',
    priority: 'normal',
  }).catch(() => {});
  return { fresh: picks.length };
}

const covMapCache = {};
export async function covWarm(state) {
  const map = await getCovMap();
  Object.assign(covMapCache, map);
  return Object.keys(map).length;
}
