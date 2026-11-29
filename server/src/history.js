// 全市场日线历史库：腾讯 ifzq 日K(主) + 新浪(备)，JSON 落盘，每日增量
// 供形态扫描器计算均线/量能/强势基因
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchGBK } from './em.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIR = path.join(__dirname, '..', 'data', 'history');
const FILE = path.join(DIR, 'kline.json');
const BARS = 160; // 每只保留 160 根日K（2026-11-12 由 80 加深：60 日回看类策略需要更长基线，回测样本深度×2）

export const historyState = {
  bars: {},        // code -> [[date, open, close, high, low, vol股], ...]
  meta: { updatedAt: null, lastBarDate: null, count: 0 },
  progress: { running: false, done: 0, total: 0, ok: 0, fail: 0 },
  loaded: false,
};

export function loadHistory() {
  try {
    const raw = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    historyState.bars = raw.bars || {};
    historyState.meta = raw.meta || historyState.meta;
    historyState.loaded = true;
    console.log('[history] 载入', Object.keys(historyState.bars).length, '只 · 最新bar', historyState.meta.lastBarDate);
  } catch {
    console.log('[history] 无历史文件，待首次下载');
  }
}

function saveHistory() {
  try {
    fs.mkdirSync(DIR, { recursive: true });
    historyState.meta.count = Object.keys(historyState.bars).length;
    const tmp = FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ meta: historyState.meta, bars: historyState.bars }));
    fs.renameSync(tmp, FILE); // 原子写入：进程被杀也不会产生半个损坏文件
  } catch (e) {
    console.error('[history] 落盘失败', e.message);
  }
}

// 沪市前缀含 5 开头场内基金ETF（2026-11-08 修复：与 em.js 同款问题，510300 等被错配 sz 导致空K线）
// 沪市前缀含 5 开头场内基金ETF（2026-11-08 修复：与 em.js 同款问题，510300 等被错配 sz 导致空K线）
// 沪市前缀：5/6/9（ETF/主板/B股）+ 11（沪市可转债）；其余深市（含 12/13 深转债）
// 2026-11-11 修：原写法 /^(5|6|9)/ 把沪市转债 11xxxx 判成 sz → 转债日线全拉空，
// 导致异动提醒等依赖日线的模块完全看不到转债（用户实测：福新转债已提示而我们没有）。
function txCode(code) {
  return (/^(5|6|9|11)/.test(code) ? 'sh' : 'sz') + code;
}

async function fetchKlineTencent2(code, bars) {
  const c = txCode(code);
  const url = `https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=${c},day,,,${bars},qfq`;
  const d = JSON.parse(await fetchGBK(url, {}, 9000));
  const node = d?.data?.[c];
  const raw = node?.qfqday || node?.day;
  if (!Array.isArray(raw) || !raw.length) throw new Error('空K线');
  return raw.map((b) => [b[0], +b[1], +b[2], +b[3], +b[4], Math.round(+b[5] * 100)]);
}

async function fetchKlineSina2(code, bars) {
  const c = txCode(code);
  const d = JSON.parse(await fetchGBK(`https://quotes.sina.cn/cn/api/json_v2.php/CN_MarketDataService.getKLineData?symbol=${c}&scale=240&ma=no&datalen=${bars}`, { Referer: 'https://finance.sina.com.cn/' }, 9000));
  if (!Array.isArray(d) || !d.length) throw new Error('空K线');
  return d.map((b) => [b.day, +b.open, +b.close, +b.high, +b.low, +b.volume]);
}

// 腾讯熔断：连续失败即切新浪（反爬触发时避免逐只等待超时）
const breaker = { txFails: 0, txDownUntil: 0 };

// 按需取单只日K（个股详情页用）：本地历史库优先 → 腾讯 → 新浪
export async function getKline(code, bars = 80) {
  const mine = historyState.bars[code];
  if (mine && mine.length >= Math.min(30, bars)) return mine.slice(-bars);
  if (Date.now() < breaker.txDownUntil) return fetchKlineSina2(code, bars);
  try {
    const r = await fetchKlineTencent2(code, bars);
    breaker.txFails = 0;
    return r;
  } catch (e) {
    breaker.txFails++;
    if (breaker.txFails >= 3) {
      breaker.txDownUntil = Date.now() + 30 * 60_000;
      console.warn('[history] 腾讯K线熔断 30 分钟 → 切新浪:', e.message);
    }
    return fetchKlineSina2(code, bars);
  }
}

async function fetchKlineTencent(code) {
  const c = txCode(code);
  const url = `https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=${c},day,,,${BARS},qfq`;
  const d = JSON.parse(await fetchGBK(url, {}, 9000));
  const node = d?.data?.[c];
  const raw = node?.qfqday || node?.day;
  if (!Array.isArray(raw) || !raw.length) throw new Error('空K线');
  return raw.map((b) => [b[0], +b[1], +b[2], +b[3], +b[4], Math.round(+b[5] * 100)]);
}

async function fetchKlineSina(code) {
  const c = txCode(code);
  const url = `https://quotes.sina.cn/cn/api/json_v2.php/CN_MarketDataService.getKLineData?symbol=${c}&scale=240&ma=no&datalen=${BARS}`;
  const d = JSON.parse(await fetchGBK(url, { Referer: 'https://finance.sina.com.cn/' }, 9000));
  if (!Array.isArray(d) || !d.length) throw new Error('空K线');
  return d.map((b) => [b.day, +b.open, +b.close, +b.high, +b.low, +b.volume]);
}

// 探测远端真实最新交易日（用高流动性标杆股探测，避免拿本地旧 lastBarDate 判重导致永久跳过更新）
async function probeLatestBarDate() {
  for (const probeCode of ['000001', '600519']) {
    try {
      const bars = Date.now() < breaker.txDownUntil
        ? await fetchKlineSina2(probeCode, 5)
        : await fetchKlineTencent2(probeCode, 5).catch(() => fetchKlineSina2(probeCode, 5));
      const d = bars?.at(-1)?.[0];
      if (d && /^\d{4}-\d{2}-\d{2}$/.test(d)) return d;
    } catch { /* try next */ }
  }
  return null;
}

// 下载/更新一批股票；targetDate: 已有该日期最新bar且足量的股票跳过（增量）
async function downloadBatch(codes, targetDate, delayMs, concurrency = 4) {
  let ok = 0, fail = 0, fetched = 0;
  let idx = 0;
  const worker = async () => {
    while (idx < codes.length) {
      const code = codes[idx++];
      const mine = historyState.bars[code];
      // 2026-11-12 修：新鲜度除日期外还需 bar 数量达标
      if (targetDate && mine && mine.length && mine.at(-1)[0] >= targetDate && mine.length >= BARS - 5) {
        ok++;
        historyState.progress.done++;
        continue;
      }
      if (!targetDate && mine && mine.length >= BARS - 5) {
        ok++;
        historyState.progress.done++;
        continue;
      }
      try {
        if (Date.now() < breaker.txDownUntil) throw new Error('tx熔断中');
        historyState.bars[code] = await fetchKlineTencent(code);
        breaker.txFails = 0;
        ok++;
        fetched++;
      } catch (e) {
        if (Date.now() >= breaker.txDownUntil) {
          breaker.txFails++;
          if (breaker.txFails >= 5) {
            breaker.txDownUntil = Date.now() + 30 * 60_000;
            console.warn('[history] 批量同步腾讯K线熔断 30 分钟 → 切新浪:', e.message);
          }
        }
        try {
          historyState.bars[code] = await fetchKlineSina(code);
          ok++;
          fetched++;
        } catch {
          fail++;
        }
      }
      historyState.progress.done++;
      if (fetched > 0 && fetched % 300 === 0) saveHistory(); // 阶段性落盘
      if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, concurrency) }, worker));
  historyState.progress.ok += ok;
  historyState.progress.fail += fail;
  return { ok, fail, fetched };
}

// 内部执行一次全量/增量同步（由启动或收盘后刷新触发）
function runHistorySync(getCodes, { isFresh = false } = {}) {
  if (historyState.progress.running) return;
  historyState.progress.running = true;
  (async () => {
    try {
      // 等待全市场扫描给出股票清单
      let codes = null;
      for (let i = 0; i < 120 && !codes; i++) {
        codes = getCodes();
        if (!codes) await new Promise((r) => setTimeout(r, 5000));
      }
      if (!codes || !codes.length) {
        console.error('[history] 拿不到全市场清单，放弃');
        return;
      }
      const remoteDate = await probeLatestBarDate();
      const targetDate = remoteDate || (isFresh ? null : historyState.meta.lastBarDate);
      historyState.progress = { running: true, done: 0, total: codes.length, ok: 0, fail: 0 };
      console.log(`[history] 开始${isFresh ? '收盘增量' : '启动'}同步 ${codes.length} 只日线 · 远端最新=${remoteDate || '未知'} · 本地最新=${historyState.meta.lastBarDate || '无'}`);
      const p = historyState.progress;
      const CHUNK = 500;
      let totalFetched = 0;
      for (let i = 0; i < codes.length; i += CHUNK) {
        const res = await downloadBatch(codes.slice(i, i + CHUNK), targetDate, 0, 4);
        totalFetched += res.fetched;
        if (res.fetched > 0 || i + CHUNK >= codes.length) {
          console.log(`[history] ${p.done}/${p.total} ok=${p.ok} fail=${p.fail} fetched=${totalFetched}`);
        }
      }
      const dates = Object.values(historyState.bars).map((b) => (b.length ? b.at(-1)[0] : '')).sort();
      historyState.meta.lastBarDate = dates.at(-1) || historyState.meta.lastBarDate || null;
      historyState.meta.updatedAt = Date.now();
      if (totalFetched > 0 || !historyState.loaded) saveHistory();
      console.log('[history] 完成 · 最新bar', historyState.meta.lastBarDate, '· 覆盖', Object.keys(historyState.bars).length, '只 · 本次更新', totalFetched, '只');
    } finally {
      historyState.progress.running = false;
    }
  })();
}

// 用全市场股票清单触发全量/增量更新（清单来自备源全市场扫描）
let started = false;
export function ensureHistoryStarted(getCodes) {
  if (started) return;
  started = true;
  // 先载磁盘缓存（2026-11-06）：此前每次重启都从零下载，启动后 3-5 分钟历史功能全瞎；
  // 载入后 downloadBatch 按远端最新交易日增量更新，已最新的秒级跳过
  loadHistory();
  runHistorySync(getCodes, { isFresh: false });
}

// 收盘后补当日bar（供调度器调用；2026-11-26 修：不再被 started 锁死，可跨日重复触发）
export function ensureHistoryFresh(getCodes) {
  if (!historyState.loaded && !Object.keys(historyState.bars).length) loadHistory();
  if (historyState.progress.running) return;
  runHistorySync(getCodes, { isFresh: true });
}

// 转债日线补充与每日增量更新通道（2026-11-26 修：同时校验最新交易日，避免旧bar永久不更新）
let bondRunning = false;
let bondSyncedDate = null;
export function ensureBondHistoryStarted(getBondCodes, { forceFresh = false } = {}) {
  if (bondRunning) return;
  if (!historyState.loaded) loadHistory();
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
  if (!forceFresh && bondSyncedDate === today) return;
  bondRunning = true;
  (async () => {
    try {
      let codes = null;
      for (let i = 0; i < 60 && !codes; i++) {
        codes = getBondCodes();
        if (!codes) await new Promise((r) => setTimeout(r, 3000));
      }
      if (!codes || !codes.length) { console.log('[history] 拿不到转债清单，跳过转债日线'); return; }
      const remoteDate = await probeLatestBarDate();
      const targetDate = remoteDate || historyState.meta.lastBarDate || null;
      // 缺线或最后交易日落后远端最新日 → 增量更新
      const todo = codes.filter((c) => {
        const mine = historyState.bars[c];
        if (!mine || !mine.length) return true;
        if (targetDate && mine.at(-1)[0] < targetDate) return true;
        return mine.length < Math.min(60, BARS - 5);
      });
      if (!todo.length) {
        bondSyncedDate = today;
        console.log('[history] 转债日线已是最新', codes.length, '只 ·', targetDate || '');
        return;
      }
      console.log(`[history] 开始增量更新转债日线 ${todo.length}/${codes.length} 只 · 目标日=${targetDate || '无'}…`);
      const CHUNK = 150;
      let totalFetched = 0;
      for (let i = 0; i < todo.length; i += CHUNK) {
        const res = await downloadBatch(todo.slice(i, i + CHUNK), targetDate, 0, 4);
        totalFetched += res.fetched;
        if (res.fetched > 0) saveHistory();
      }
      bondSyncedDate = today;
      console.log(`[history] 转债日线完成 · 本次更新 ${totalFetched} 只 · 总覆盖 ${Object.keys(historyState.bars).length} 只（股+债）`);
    } finally {
      bondRunning = false;
    }
  })();
}
