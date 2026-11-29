// 国家队ETF托底信号：宽基ETF篮子（中央汇金/国家队历史主买标的）的
// 成交额 / 净流入 / 份额 监控，判定「托底日」与「逆势抄底日」。
//
// 数据（全部东财免费源，探针验证于 2026-11-04）：
//   日度成交额历史 ← K线接口 push2his kline（f57 成交额），每只一次请求，可取数年
//   当日主力净流入 ← fflow daykline（仅当日，盘中实时刷新）
//   ETF 份额       ← 行情 f84（仅当日快照）；日度变化进本地存档 = 真正的「申购」
//   沪深300日涨跌  ← 指数K线（1.000300），用于判定「逆势抄底」
//
// 信号口径（在通行做法上优化）：
//   托底日 = 篮子合计成交额 > 前20日中位数 × 1.8（相对阈值，适应ETF规模增长，
//            避开「330亿绝对阈值」在ETF大扩容后失灵的问题）
//   抄底日 = 托底日 且 沪深300当日跌 ≥0.5%（资金逆势进场才是国家队抄底；
//            大涨日的高成交只是情绪，不标记）
//   强托底 = 当日篮子主力净流入 > 330亿（参考市场通行口径）
//   申购   = 篮子合计份额单日增加（存档累积，最硬的「申购」证据）
//
// 存档 data/nationaletf.json：每日定稿写入（turnover/netInflow/share/hs300Pct），
// 与 liquiditylog 同模式；历史净流入/份额自存档建立起累积，K线成交额历史立即可用。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { marketPhase } from './state.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ARCHIVE_FILE = path.join(__dirname, '..', 'data', 'nationaletf.json');
const H = { Referer: 'https://data.eastmoney.com/', 'User-Agent': 'Mozilla/5.0' };

// 篮子：汇金/国家队两次护盘（2024-01/2024-09 起）的主战场宽基（16 只 / 9 类指数）
export const ETF_BASKET = [
  { code: '510300', name: '沪深300ETF华泰柏瑞', secid: '1.510300', group: '沪深300' },
  { code: '510330', name: '沪深300ETF华夏', secid: '1.510330', group: '沪深300' },
  { code: '510310', name: '沪深300ETF易方达', secid: '1.510310', group: '沪深300' },
  { code: '159919', name: '沪深300ETF嘉实', secid: '0.159919', group: '沪深300' },
  { code: '510050', name: '上证50ETF华夏', secid: '1.510050', group: '上证50' },
  { code: '512050', name: '中证A500ETF华夏', secid: '1.512050', group: '中证A500' },
  { code: '510180', name: '上证180ETF华安', secid: '1.510180', group: '上证180' },
  { code: '510500', name: '中证500ETF南方', secid: '1.510500', group: '中证500' },
  { code: '159922', name: '中证500ETF嘉实', secid: '0.159922', group: '中证500' },
  { code: '588000', name: '科创50ETF华夏', secid: '1.588000', group: '科创50' },
  { code: '588080', name: '科创50ETF易方达', secid: '1.588080', group: '科创50' },
  { code: '159915', name: '创业板ETF易方达', secid: '0.159915', group: '创业板' },
  { code: '159845', name: '中证1000ETF华夏', secid: '0.159845', group: '中证1000' },
  { code: '512100', name: '中证1000ETF南方', secid: '1.512100', group: '中证1000' },
  { code: '563300', name: '中证2000ETF华泰柏瑞', secid: '1.563300', group: '中证2000' },
  { code: '159531', name: '中证2000ETF南方', secid: '0.159531', group: '中证2000' },
];
const HS300_SECID = '1.000300';
export const SH_IDX_SECID = '1.000001'; // 上证指数（疑似托底判定用）

const DAYS = 130;           // 历史窗口（交易日约 130 根 ≈ 近6个月，对齐 Wind「近6月」口径）
const SUPPORT_MULT = 1.8;   // 托底日阈值倍数（成交额口径）
const DIP_PCT = -0.5;       // 抄底日：沪深300跌幅阈值
const STRONG_NET_IN = 330;  // 强托底：篮子单日主力净流入（亿，二级口径）
const SUB_NET_IN = 100;     // 托底日：申赎口径单日净流入（亿，份额变化×净值，参考通行口径）
const MILD_VOL = 1.3;       // 温和放量倍数（盘中）
const CLEAR_VOL = 1.8;      // 明显放量倍数（盘中）
const DIP_IDX = -0.8;       // 疑似托底：上证盘中跌幅阈值
const TRADING_MINUTES = 240; // 全天交易分钟数（用于盘中成交额 pace 折算）
const KLINE_TTL = 5 * 60_000;
const LIVE_TTL = 30_000;

// ---------- 底层抓取 ----------
async function jget(url, timeoutMs = 4500) {
  const r = await fetch(url, { headers: H, signal: AbortSignal.timeout(timeoutMs) });
  if (!r.ok) throw new Error(`EM ${r.status}`);
  return r.json();
}

// 季度规模变动（2026-11-07 增）：天天基金 F10 gmbd——期间申购/赎回/期末总份额（亿份）/期末净资产（亿元），
// 覆盖 2012 年至今（14 年），是「国家队持仓总数」的长期锚点；日度份额由 f84 快照积累。
export async function fetchGmbdHistory(code) {
  const url = 'https://fundf10.eastmoney.com/FundArchivesDatas.aspx?type=gmbd&code=' + code;
  const txt = await fetch(url, { headers: { Referer: 'https://fundf10.eastmoney.com/', 'User-Agent': 'Mozilla/5.0' } }).then((r) => r.text());
  const rows = [...txt.matchAll(/<td>(\d{4}-\d{2}-\d{2})<\/td><td class='tor'>([\d.]+)<\/td><td class='tor'>([\d.]+)<\/td><td class='tor'>([\d.]+)<\/td><td class='tor'>([\d.]+)</g)];
  return rows.map((r) => ({ date: r[1], sup: +r[2], nor: +r[3], total: +r[4], navWorth: +r[5] }));
}

export async function fetchKline(secid, days = DAYS) {
  try {
    // 主源：东财 push2his kline（f57 成交额原生字段）
    const url = `https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=${secid}&klt=101&fqt=1&beg=0&end=20500101`
      + '&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61';
    const r = await jget(url);
    return (r?.data?.klines || []).slice(-days).map((line) => {
      const f = line.split(',');
      return { date: f[0], close: +f[2], amount: +f[6], pct: +f[8] };
    });
  } catch {
    // 备源（2026-11-08）：东财 push2his 被风控 RST 时降级。
    // 首选新浪日K（带 volume 份，量×close≈成交额，误差<1%；对倍数阈值判定无影响）；
    // 新浪失败再试腾讯 ifzq（量单位为手=100份）。腾讯并发 17 个会触发 WAF 501，调用方需串行。
    const m = secid.split('.');
    const sym = (m[0] === '1' ? 'sh' : 'sz') + m[1];
    const parseSina = (arr) => arr.map((b, i) => ({ date: b.day, close: +b.close, amount: (+b.volume || 0) * (+b.close || 0), pct: null }));
    const linkPct = (out) => { for (let i = 1; i < out.length; i++) { if (out[i - 1].close > 0) out[i].pct = +((out[i].close / out[i - 1].close - 1) * 100).toFixed(2); } return out; };
    try {
      const d = JSON.parse(await fetch(`https://quotes.sina.cn/cn/api/json_v2.php/CN_MarketDataService.getKLineData?symbol=${sym}&scale=240&ma=no&datalen=${days}`, { headers: { Referer: 'https://finance.sina.com.cn/', 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(9000) }).then((x) => x.text()));
      if (!Array.isArray(d) || !d.length) throw new Error('sina empty');
      return linkPct(parseSina(d));
    } catch {
      const r = await fetch(`https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=${sym},day,,,${days},qfq`, { signal: AbortSignal.timeout(9000) }).then((x) => x.json());
      const arr = r?.data?.[sym]?.qfqday || r?.data?.[sym]?.day || [];
      const out = arr.map((b) => {
        const vol = parseFloat(b[5]) || 0; // 手
        return { date: b[0], close: +b[2], amount: vol * 100 * (+b[2] || 0), pct: null };
      });
      return linkPct(out);
    }
  }
}

export async function fetchQuotes() {
  const secids = ETF_BASKET.map((e) => e.secid).join(',');
  // fltt=2：小数价格（否则 f2/f3 是 ×100 的整数，加权净值会大 100 倍）
  const url = `https://push2.eastmoney.com/api/qt/ulist.np/get?fltt=2&secids=${secids}&fields=f2,f3,f6,f12,f14`;
  const r = await jget(url);
  const out = {};
  for (const d of r?.data?.diff || []) {
    out[String(d.f12)] = { price: d.f2, pct: d.f3, amount: d.f6, name: d.f14 };
  }
  return out;
}

// ---------- 腾讯备源（2026-11-08 增）：东财 push2 ulist/stock-get 被风控 RST 时降级 ----------
// 一次批量请求拿 16 只的 价格/涨跌/成交额/份额（份额 = f44 总市值亿 ÷ f3 现价，
// 与 natflow-shares.json 真值全篮子吻合：510300=466.4、510050=163.3、588000=1077.2 等）。
// 腾讯行情字段：f[3]=现价 f[32]=涨跌% f[37]=成交额(万元) f[44]=总市值(亿)
const TX_PREFIX = { '510300': 'sh', '510330': 'sh', '510310': 'sh', '159919': 'sz', '510050': 'sh', '512050': 'sh', '510180': 'sh', '510500': 'sh', '159922': 'sz', '588000': 'sh', '588080': 'sh', '159915': 'sz', '159845': 'sz', '512100': 'sh', '563300': 'sh', '159531': 'sz' };

export async function fetchTencentLive() {
  const q = ETF_BASKET.map((e) => (TX_PREFIX[e.code] || (/^(5|6|9)/.test(e.code) ? 'sh' : 'sz')) + e.code).join(',');
  const buf = await fetch(`https://qt.gtimg.cn/q=${q}`, { headers: { Referer: 'https://gu.qq.com/', 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(9000) }).then((r) => r.arrayBuffer());
  const txt = new TextDecoder('gbk').decode(buf);
  const out = {};
  for (const m of txt.matchAll(/v_(\w+)="([^"]*)"/g)) {
    const f = m[2].split('~');
    const code = f[2], price = parseFloat(f[3]), pct = parseFloat(f[32]), amountWan = parseFloat(f[37]), mvYi = parseFloat(f[44]);
    if (!code || !Number.isFinite(price)) continue;
    out[code] = {
      price,
      pct: Number.isFinite(pct) ? pct : null,
      amount: Number.isFinite(amountWan) ? amountWan * 1e4 : null, // 万元 → 元（与东财 f6 对齐）
      shares: price > 0 && Number.isFinite(mvYi) ? mvYi / price : null, // 亿份
      name: f[1] || null,
    };
  }
  if (Object.keys(out).length < ETF_BASKET.length / 2) throw new Error('腾讯备源数据不全');
  return out;
}

// 东财当日分时资金流（klt=1 路径未被日线路径风控波及；末根 f52 = 当日累计主力净流入，元）
async function fetchTodayFlowMinute(secid) {
  const url = `https://push2.eastmoney.com/api/qt/stock/fflow/kline/get?lmt=0&klt=1&secid=${secid}`
    + '&fields1=f1,f2,f3,f7&fields2=f51,f52';
  const r = await jget(url);
  const kl = r?.data?.klines || [];
  if (!kl.length) return null;
  const f = kl.at(-1).split(',');
  return { date: f[0].slice(0, 10), mainIn: +f[1] };
}

export async function fetchTodayFlow(secid) {
  try {
    // 主源：日线资金流（盘中实时刷新）
    const url = `https://push2.eastmoney.com/api/qt/stock/fflow/daykline/get?lmt=1&klt=101&secid=${secid}`
      + '&fields1=f1,f2,f3,f7&fields2=f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61,f62,f63,f64,f65';
    const r = await jget(url);
    const kl = r?.data?.klines || [];
    if (!kl.length) return null;
    const f = kl[0].split(',');
    return { date: f[0], mainIn: +f[1], superIn: +f[5] }; // f52 主力净流入 / f56 超大单净流入
  } catch {
    // 备源：分时资金流末根（2026-11-08 东财对 klt=101 路径风控 RST 时启用）
    return fetchTodayFlowMinute(secid).catch(() => null);
  }
}

export async function fetchShares(secid) {
  const url = `https://push2.eastmoney.com/api/qt/stock/get?secid=${secid}&fields=f57,f58,f84`;
  const r = await jget(url);
  return r?.data?.f84 ? +r.data.f84 : null;
}

// ---------- 聚合与信号（纯函数，可单测） ----------
const median = (arr) => {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** 按日聚合篮子成交额 + 贴沪深300涨跌 */
export function aggregateDaily(klineByCode, hs300Kline = []) {
  const byDate = new Map();
  for (const bars of Object.values(klineByCode || {})) {
    for (const b of bars) {
      if (!byDate.has(b.date)) byDate.set(b.date, { date: b.date, turnover: 0 });
      byDate.get(b.date).turnover += b.amount || 0;
    }
  }
  const idxPct = new Map(hs300Kline.map((b) => [b.date, b.pct]));
  return [...byDate.values()]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((g) => ({
      date: g.date,
      turnoverYi: +(g.turnover / 1e8).toFixed(1),
      hs300Pct: idxPct.has(g.date) ? +idxPct.get(g.date) : null,
    }));
}

/** 标记 托底/抄底/强托底（托底用前20日中位数相对阈值，不含当日） */
export function detectSignals(daily) {
  const amts = daily.map((d) => d.turnoverYi);
  for (let i = 0; i < daily.length; i++) {
    const d = daily[i];
    const win = amts.slice(Math.max(0, i - 20), i);
    const med = win.length >= 5 ? median(win) : null;
    d.support = !!med && d.turnoverYi > med * SUPPORT_MULT;
    d.dip = d.hs300Pct != null && d.hs300Pct <= DIP_PCT;
    d.bottom = !!(d.support && d.dip);
    d.strong = d.netInflowYi != null && d.netInflowYi >= STRONG_NET_IN;
  }
  return daily;
}

/**
 * 申赎口径净流入（2026-11-13 对齐 Wind Alice「主力指数ETF资金看板」通行口径）
 *   净流入 = Σᵢ( Δ份额ᵢ × 当日价格ᵢ )        ← 逐只算完再求和
 *
 * 为什么不能先加总份额再乘篮子加权均价：
 *   份额变动高度集中在低价 ETF（如 588000 价格 1.381，而 16 只篮子加权价约 2.29），
 *   用加权均价去乘等于把低价 ETF 的流量放大 65%。用 Wind 2026-11-12 真实数据实测：
 *   510300 Δ份额 -2.87亿份(-11.811亿) / 159915 +1.57亿份(+3.963亿) / 588000 -31.35亿份(-43.294亿)
 *   Wind 口径 = -51.14亿（与其公布值一致）；旧口径 = -74.63亿，误差 +46.0%。
 *   且方向可能反号，直接影响 subSupport（≥100亿）托底日判定。
 *
 * @param {Array<{code:string,shareYi:number,price:number}>} prev 前一交易日逐只快照（shareYi 单位亿份）
 * @param {Array<{code:string,shareYi:number,price:number}>} cur  当日逐只快照
 * @returns {{inflowYi:number, compared:number, rows:Array<{code:string,shareChgYi:number,inflowYi:number}>}|null}
 *          rows 只含份额有变动的标的；compared = 成功比对的标的数。
 *          compared === 0 才返回 null（快照不可比，调用方应兜底）——「份额确实没动」不是 null，
 *          而是 compared>0 且 rows 为空，那种情况正确答案是 0，绝不能拿旧口径填（会造出幻影流量）。
 */
export function subInflowFromPer(prev, cur) {
  if (!Array.isArray(prev) || !Array.isArray(cur) || !prev.length || !cur.length) return null;
  const pmap = new Map(prev.filter((x) => x && x.shareYi != null).map((x) => [x.code, x]));
  const rows = [];
  let inflow = 0;
  let compared = 0;
  for (const c of cur) {
    const p = pmap.get(c.code);
    if (!p || c.shareYi == null || !(c.price > 0)) continue;
    compared++;
    const chg = c.shareYi - p.shareYi;
    if (Math.abs(chg) < 0.005) continue; // 份额未动（存档精度 0.001亿份，0.005 以内视为噪声）
    const v = chg * c.price;
    inflow += v;
    rows.push({ code: c.code, shareChgYi: +chg.toFixed(3), inflowYi: +v.toFixed(2) });
  }
  if (!compared) return null;
  return { inflowYi: +inflow.toFixed(1), compared, rows };
}

// ---------- 逐只份额历史真值（2026-11-13 接入） ----------
// 来自 data/natflow-shares.json（natflow.js 从 GitHub 参考站每工作日 20:00 同步，与 Wind 份额
// 真值逐只零误差：实测 510300=458.177 / 159915=447.835 / 588000=1042.977 亿份，Wind 同值）。
// 申赎口径 2026-11-13 改为 Σ(Δ份额ᵢ×价格ᵢ) 后必须有逐只份额；本地 nationaletf.json 存档只从
// 2026-11-13 起才存 per，之前的日子靠这个文件补齐，否则整段历史只能退回有偏差的旧口径。
const SHARES_HIST_FILE = path.join(__dirname, '..', 'data', 'natflow-shares.json');
let sharesHistCache = { at: 0, data: null };
function loadShareHistory() {
  if (sharesHistCache.data && Date.now() - sharesHistCache.at < 30 * 60_000) return sharesHistCache.data;
  let data = {};
  try {
    const raw = JSON.parse(fs.readFileSync(SHARES_HIST_FILE, 'utf8'));
    data = raw.shares || {};
  } catch { data = {}; }
  sharesHistCache = { at: Date.now(), data };
  return data;
}

// ---------- 存档 ----------
function loadArchive(file = ARCHIVE_FILE) {
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    return raw && typeof raw === 'object' && raw.days ? raw : { days: {} };
  } catch { return { days: {} }; }
}

function saveArchive(arc, file = ARCHIVE_FILE) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(arc));
    fs.renameSync(tmp, file);
  } catch (e) { console.error('[nationaletf] 存档失败', e.message); }
}

const cnDate = (d = new Date()) => d.toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });

// ---------- 带缓存的实时包 ----------
const klineCache = { at: 0, data: null };
const liveCache = { at: 0, data: null };

const KLINE_DISK_FILE = path.join(__dirname, '..', 'data', 'nationaletf-kline.json');
let klineRefreshing = false;

async function fetchAllKlinesLive() {
  const targets = [...ETF_BASKET.map((e) => e.secid), HS300_SECID];
  const results = new Array(targets.length).fill([]);
  let nextIdx = 0;
  const worker = async () => {
    while (nextIdx < targets.length) {
      const i = nextIdx++;
      results[i] = await fetchKline(targets[i]).catch(() => []);
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  const out = {};
  ETF_BASKET.forEach((e, i) => { out[e.code] = results[i] || []; });
  const data = { klineByCode: out, hs300: results[ETF_BASKET.length] || [] };
  const okCount = Object.values(out).filter((a) => a.length > 10).length;
  if (okCount >= ETF_BASKET.length / 2) {
    try {
      fs.mkdirSync(path.dirname(KLINE_DISK_FILE), { recursive: true });
      fs.writeFileSync(KLINE_DISK_FILE, JSON.stringify({ at: Date.now(), data }));
    } catch { /* ignore */ }
  }
  return data;
}

async function fetchAllKlines() {
  try {
    if (fs.existsSync(KLINE_DISK_FILE)) {
      const saved = JSON.parse(fs.readFileSync(KLINE_DISK_FILE, 'utf8'));
      if (saved?.data?.klineByCode && Object.keys(saved.data.klineByCode).length >= 10) {
        if (Date.now() - (saved.at || 0) > 30 * 60_000 && !klineRefreshing) {
          klineRefreshing = true;
          fetchAllKlinesLive().then((d) => { klineCache.data = d; klineCache.at = Date.now(); }).catch(() => {}).finally(() => { klineRefreshing = false; });
        }
        return saved.data;
      }
    }
  } catch { /* ignore */ }
  return fetchAllKlinesLive();
}

async function fetchLive() {
  const [quotesRes, flows, sharesRes] = await Promise.all([
    fetchQuotes().then((v) => ({ ok: true, v })).catch(() => ({ ok: false, v: {} })),
    Promise.all(ETF_BASKET.map((e) => fetchTodayFlow(e.secid).catch(() => null))),
    Promise.all(ETF_BASKET.map((e) => fetchShares(e.secid).catch(() => null))),
  ]);
  // 备源（2026-11-08）：东财 ulist/stock-get 被风控时，一次腾讯批量请求补齐 行情+份额
  let quotes = quotesRes.v;
  let shares = sharesRes;
  let srcNote = quotesRes.ok ? null : '东财行情封禁·腾讯备源';
  if (!quotesRes.ok) {
    try {
      const tx = await fetchTencentLive();
      quotes = {};
      shares = ETF_BASKET.map((e) => {
        const t = tx[e.code];
        if (!t) return null;
        quotes[e.code] = { price: t.price, pct: t.pct, amount: t.amount, name: t.name };
        return t.shares != null ? t.shares * 1e8 : null; // 亿份 → 份（与东财 f84 口径一致）
      });
      srcNote = '腾讯备源';
    } catch { /* 双源皆败：保持空 quotes/shares，字段照常返回 null */ }
  }
  // 份额独立补源（2026-11-13）：东财退化有两种形态——
  //   (a) ulist/stock-get 整体失败 → 上面 !quotesRes.ok 分支接住
  //   (b) quotes 正常但 f44 归零 / stock-get 被禁 → quotesRes.ok 为 true，上面的分支不触发，
  //       份额会静默全变 null。而申赎口径（2026-11-13 起）完全依赖逐只份额，一 null 就算不出。
  // 故按「份额缺失率」独立判断，缺过半就从腾讯补（腾讯 f44÷现价 与 Wind 份额真值逐只一致：
  //   实测 510300=458.18 / 159915=447.83 / 588000=1042.98，与 Wind 2026-11-12 完全相同）。
  const shareMissing = shares.filter((s) => s == null || !Number.isFinite(s)).length;
  if (shareMissing > ETF_BASKET.length / 2) {
    try {
      const tx = await fetchTencentLive();
      const filled = ETF_BASKET.map((e, i) => {
        if (shares[i] != null && Number.isFinite(shares[i])) return shares[i]; // 已有的不覆盖
        const t = tx[e.code];
        if (!t) return null;
        if (!quotes[e.code]) quotes[e.code] = { price: t.price, pct: t.pct, amount: t.amount, name: t.name };
        return t.shares != null ? t.shares * 1e8 : null;
      });
      if (filled.filter((s) => s != null).length > ETF_BASKET.length - shareMissing) {
        shares = filled;
        srcNote = srcNote ? srcNote + '+腾讯补份额' : '东财份额缺失·腾讯补源';
      }
    } catch { /* 腾讯也败：保持原样，字段照常返回 null */ }
  }
  let turnover = 0;
  let netIn = 0;
  let hasFlow = false;
  let shareSum = 0;
  let hasShare = false;
  let navWsum = 0; // Σ(份额×价格)，用于算篮子加权净值
  const per = [];
  ETF_BASKET.forEach((e, i) => {
    const q = quotes[e.code];
    const fl = flows[i];
    const sh = shares[i];
    if (q?.amount) turnover += q.amount;
    if (fl?.mainIn != null && Number.isFinite(fl.mainIn)) { netIn += fl.mainIn; hasFlow = true; }
    if (sh != null && Number.isFinite(sh)) { shareSum += sh; hasShare = true; }
    if (sh != null && q?.price) navWsum += sh * q.price;
    per.push({
      code: e.code, name: e.name, group: e.group,
      amountYi: q?.amount ? +(q.amount / 1e8).toFixed(2) : null,
      pct: q?.pct ?? null,
      netInYi: fl?.mainIn != null ? +(fl.mainIn / 1e8).toFixed(2) : null,
      shareYi: sh != null ? +(sh / 1e8).toFixed(3) : null,
      price: q?.price ?? null,
    });
  });
  return {
    turnoverYi: +(turnover / 1e8).toFixed(1),
    netInflowYi: hasFlow ? +(netIn / 1e8).toFixed(1) : null,
    shareYi: hasShare ? +(shareSum / 1e8).toFixed(0) : null,
    nav: hasShare && navWsum > 0 ? +(navWsum / shareSum).toFixed(4) : null, // 篮子加权单位净值（申赎口径用）
    flowDate: flows.find((f) => f?.date)?.date || null,
    srcNote, // 数据源标记（腾讯备源时非 null，前端可提示）
    per,
  };
}

// ---------- 主入口 ----------
/**
 * 国家队ETF托底信号汇总
 * @param {object} _state 服务端 state（占位，与其它 build* 签名一致）
 * @param {object} opts { fetchers:{fetchKlines,fetchLive}, archiveFile, now }
 */
export async function buildNationalEtf(_state, opts = {}) {
  const archiveFile = opts.archiveFile || ARCHIVE_FILE;
  const now = opts.now instanceof Date ? opts.now : new Date(opts.now || Date.now());
  const phase = marketPhase(now);
  const trading = phase === 'open' || phase === 'auction' || phase === 'auction_end';
  const shClock = now.toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai', hour12: false }); // 2026-11-04 14:30:05
  const today = shClock.slice(0, 10);

  // 1) K线历史（缓存；盘中 60 秒保持今日柱新鲜）
  const klineTtl = trading ? 60_000 : KLINE_TTL;
  if (opts.force || !klineCache.data || Date.now() - klineCache.at > klineTtl) {
    klineCache.data = await (opts.fetchers?.fetchKlines || fetchAllKlines)().catch(() => ({ klineByCode: {}, hs300: [] }));
    klineCache.at = Date.now();
  }
  const { klineByCode, hs300 } = klineCache.data;

  // 2) 当日实时包（30 秒缓存）
  if (opts.force || !liveCache.data || Date.now() - liveCache.at > LIVE_TTL) {
    liveCache.data = await (opts.fetchers?.fetchLive || fetchLive)().catch(() => null);
    liveCache.at = Date.now();
  }
  const live = liveCache.data;

  // 3) 聚合 + 信号
  const daily = detectSignals(aggregateDaily(klineByCode, hs300));
  const lastBar = daily[daily.length - 1] || null;
  const isTodayTrading = !!lastBar && lastBar.date === today; // 今天是否已开盘/已收盘
  const archive = loadArchive(archiveFile);
  const archDates = Object.keys(archive.days).sort();
  const archArr = archDates.map((dt) => ({ date: dt, ...archive.days[dt] }));

  // 4) 收盘定稿存档：fflow/份额实时数据在非交易时段描述的是「最后交易日」，
  //    按该日归档（周末/盘前/服务器错过当天都能补上；交易中不存，数据未定稿）
  const liveDate = live?.flowDate || lastBar?.date;
  if (live && lastBar && !trading && liveDate === lastBar.date && !archive.days[lastBar.date]
    && (live.netInflowYi != null || live.shareYi != null)) {
    archive.days[lastBar.date] = {
      turnoverYi: lastBar.turnoverYi,
      netInflowYi: live.netInflowYi ?? null,
      shareYi: live.shareYi ?? null,
      nav: live.nav ?? null,
      hs300Pct: lastBar.hs300Pct ?? null,
      // 逐只快照（2026-11-13）：申赎口径改为 Σ(Δ份额ᵢ×价格ᵢ)，必须有逐只份额才能算。
      // 精度取 0.001亿份（旧 shareYi 只到整数亿，Δ 的 rounding 噪声可达 ±2亿）。
      per: live.per?.length
        ? live.per.map((p) => ({ code: p.code, shareYi: p.shareYi, price: p.price }))
        : null,
    };
    archive.updatedAt = Date.now();
    saveArchive(archive, archiveFile);
    archDates.push(lastBar.date);
    archArr.push({ date: lastBar.date, ...archive.days[lastBar.date] });
  }

  // 5) 存档回填（历史净流入/份额自存档建立起）
  for (const d of daily) {
    const a = archive.days[d.date];
    if (a) {
      if (a.netInflowYi != null) d.netInflowYi = a.netInflowYi;
      if (a.shareYi != null) d.shareYi = a.shareYi;
      if (a.nav != null) d.nav = a.nav; // legacy 申赎兜底要用
      if (a.per?.length) d.per = a.per; // 逐只快照（2026-11-13 起）
    }
  }
  // 份额日变化 + 申赎口径净流入
  // 新口径（2026-11-13，对齐 Wind）：Σᵢ(Δ份额ᵢ × 当日价格ᵢ)，逐只算完再求和
  // 逐只快照来源优先级：本地存档 per（2026-11-13 起，含当日实时）> natflow-shares.json 份额真值
  //   + 日K收盘价（覆盖 2021-08 至今的整段历史，与 Wind 零误差）
  // 旧口径（legacy，subLegacy 标记）：(篮子合计Δ份额) × 篮子加权均价 —— 份额集中在低价 ETF 时
  //   系统性偏差，用 Wind 2026-11-12 真值实测 +46%，仅在前两者都缺时兜底
  const shareHist = loadShareHistory();
  const closeByCode = {};
  for (const e of ETF_BASKET) {
    const m = {};
    for (const b of klineByCode[e.code] || []) if (b.close > 0) m[b.date] = b.close;
    closeByCode[e.code] = m;
  }
  // 日K为前复权价，ETF 除权日与 Wind 的「不复权收盘价」有微小差异（分红≈1-2%/年，影响可忽略）
  // 注意：daily 的 date 是 '2026-11-12'（带横线），而份额历史 key 是 '20261112'，必须归一化
  const perOf = (date) => {
    const sh = shareHist[String(date).replace(/-/g, '')];
    if (!sh) return null;
    const out = [];
    for (const e of ETF_BASKET) {
      const v = sh[e.code];
      const px = closeByCode[e.code][date];
      if (v == null || px == null) continue;
      out.push({ code: e.code, shareYi: +(v / 1e8).toFixed(4), price: px });
    }
    return out.length >= ETF_BASKET.length - 2 ? out : null; // 容忍个别新 ETF 缺历史
  };
  // 逐日算申赎口径：遍历日K全窗口（不是只遍历存档——存档只有最近几天，
  // 而份额真值历史有 2021-08 至今 1271 个交易日，整段都能算）
  for (let i = 1; i < daily.length; i++) {
    const prev = daily[i - 1];
    const cur = daily[i];
    if (prev.shareYi != null && cur.shareYi != null) {
      cur.shareChgYi = +(cur.shareYi - prev.shareYi).toFixed(0);
    }
    // 存档 per（2026-11-13 起，含当日实时）优先，否则用份额真值历史 + 日K收盘价
    const prevPer = prev.per?.length ? prev.per : perOf(prev.date);
    const curPer = cur.per?.length ? cur.per : perOf(cur.date);
    const s = prevPer && curPer ? subInflowFromPer(prevPer, curPer) : null;
    if (s && s.rows.length) {
      cur.subInflowYi = s.inflowYi;
      cur.subRows = s.rows;
    } else if (s && !s.rows.length) {
      // 快照可比但份额一只都没动。此时绝不能回退旧口径——当日份额很可能就是「还没更新」
      // （份额 T+1 才出，参考站 20:00 同步），拿 baskets 合计差去乘加权价会造出幻影流量：
      // 2026-11-13 实测旧口径算出 -175.4亿，实际是东财/腾讯两个源的基准差，不是真赎回。
      if (!shareHist[String(cur.date).replace(/-/g, '')]) cur.subPending = true; // 份额未更新 → 不出数
      else cur.subInflowYi = 0;                                                  // 真·无变动日
    } else if (prev.shareYi != null && cur.shareYi != null && cur.nav != null) {
      // 兜底：逐只快照完全不可比（份额历史缺当日且无存档 per）→ 旧口径，别把值丢掉
      cur.subInflowYi = +((cur.shareYi - prev.shareYi) * cur.nav).toFixed(1);
      cur.subLegacy = true;
    }
  }

  // 5b) 放量倍数（成交额 ÷ 前20日均值，不含当日）+ 双口径托底标记
  const amtsAll = daily.map((d) => d.turnoverYi);
  for (let i = 0; i < daily.length; i++) {
    const d = daily[i];
    const win = amtsAll.slice(Math.max(0, i - 20), i);
    const med = win.length >= 5 ? median(win) : null;
    d.volMult = med && med > 0 ? +(d.turnoverYi / med).toFixed(2) : null;
    d.volumeSpike = d.volMult != null && d.volMult >= SUPPORT_MULT;
    // 申赎口径托底日（参考通行口径：单日净流入≥100亿）
    d.subSupport = d.subInflowYi != null && d.subInflowYi >= SUB_NET_IN;
  }

  // 6) 今日/最新交易日行：实时数据覆盖（仅当 K线最新柱就是今天，避免周末把周五数据当"今天"）
  const latest = lastBar;
  if (live && isTodayTrading && latest) {
    latest.turnoverYi = live.turnoverYi; // 盘中 ulist 实时额覆盖 kline 累计柱
    latest.live = true;
    if (live.netInflowYi != null) latest.netInflowYi = live.netInflowYi;
    if (live.nav != null) latest.nav = live.nav; // 持仓规模 = 份额×净值，盘中要用实时净值
    if (live.shareYi != null) {
      const prevArch = archArr.filter((a) => a.date !== latest.date).pop() || null; // 排除刚归档的今天自己
      latest.shareYi = live.shareYi;
      if (prevArch?.shareYi != null) {
        latest.shareChgYi = +(live.shareYi - prevArch.shareYi).toFixed(0);
        // 当日申赎口径实时推算（2026-11-13 新口径：逐只 Δ份额×各自价格 再求和）
        // prevPer 优先用存档 per，否则份额真值历史 + 日K收盘价（前一日不必等归档）
        const prevDaily = daily.filter((x) => x.date !== latest.date).pop() || null;
        const prevPer = prevArch?.per?.length ? prevArch.per : (prevDaily?.per?.length ? prevDaily.per : perOf(prevArch?.date || prevDaily?.date));
        const s = live.per?.length && prevPer ? subInflowFromPer(prevPer, live.per) : null;
        if (s && s.rows.length) {
          latest.subInflowYi = s.inflowYi;
          latest.subRows = s.rows;
          latest.subSupport = s.inflowYi >= SUB_NET_IN;
        } else if (s && !s.rows.length) {
          // 份额尚未更新（T+1 口径）→ 不出数，别用旧口径造幻影
          latest.subPending = true;
        } else if (live.nav != null) {
          // 兜底：逐只快照完全不可比 → 旧口径
          latest.subInflowYi = +((live.shareYi - prevArch.shareYi) * live.nav).toFixed(1);
          latest.subLegacy = true;
          latest.subSupport = latest.subInflowYi >= SUB_NET_IN;
        }
      }
    }
    const prevAmts = daily.filter((d) => d !== latest).map((d) => d.turnoverYi);
    const med = prevAmts.length >= 5 ? median(prevAmts.slice(-20)) : null;
    latest.support = !!med && latest.turnoverYi > med * SUPPORT_MULT;
    latest.dip = latest.hs300Pct != null && latest.hs300Pct <= DIP_PCT;
    latest.bottom = !!(latest.support && latest.dip);
    latest.strong = latest.netInflowYi != null && latest.netInflowYi >= STRONG_NET_IN;
  }

  // 7a) 持仓规模（2026-11-13 用户：国家队持仓规模标明相对昨日）
  //     规模 = 篮子合计份额 × 篮子加权单位净值 = Σᵢ(份额ᵢ × 净值ᵢ)，单位亿元。
  //     与 Wind「参考规模 = 流通份额 × 单位净值」同口径（Wind 用 11-06 快照近似值，
  //     这里用当日实时净值，比快照更准）。份额/净值任一缺失的日子不算，避免造出假规模。
  //     同时给「相对昨日」的绝对变化与百分比——持仓规模是国家队体量的直接刻度，
  //     只看绝对值看不出是在加仓还是撤退，必须带昨日对比。
  const scaleOf = (r) => (r?.shareYi != null && r?.nav != null && r.nav > 0 ? +(r.shareYi * r.nav).toFixed(0) : null);
  for (const d of daily) d.scaleYi = scaleOf(d);
  // 逐日算环比（不只是 latest）——点任意一根柱子都要能看到当天的「相对昨日」
  // Δ规模 = 份额_昨 × (净值_今 − 净值_昨)  +  (份额_今 − 份额_昨) × 净值_今
  //         └──── 净值效应（市场涨跌，永远真实）──┘  └──── 份额效应（申赎，需份额可比）──┘
  // 拆开是必要的：持仓规模变化里混着「市场自己跌的」和「国家队真买的」，
  // 不拆开就看不出国家队到底有没有动手。份额 T+1 才更新，且数据源可能在
  // 东财/腾讯间切换（两家份额基准不同），份额不可比那部分必须标出来，不能当真实申赎读。
  for (let i = 1; i < daily.length; i++) {
    const prev = daily[i - 1];
    const cur = daily[i];
    if (cur.scaleYi == null || prev.scaleYi == null) continue;
    cur.scaleChgYi = +(cur.scaleYi - prev.scaleYi).toFixed(0);
    cur.scaleChgPct = +((cur.scaleYi / prev.scaleYi - 1) * 100).toFixed(2);
    cur.scalePrevYi = prev.scaleYi;
    cur.scalePrevDate = prev.date;
    cur.scaleNavYi = +(prev.shareYi * (cur.nav - prev.nav)).toFixed(0);   // 净值效应
    cur.scaleShareYi = +((cur.shareYi - prev.shareYi) * cur.nav).toFixed(0); // 份额效应
    // 份额效应是否可信：当日申赎已判定「份额未更新」时不可信
    cur.scaleShareUnreliable = !!cur.subPending;
  }
  const scaleSeries = daily.filter((d) => d.scaleYi != null);
  const prevScale = scaleSeries.length >= 2 ? scaleSeries.at(-2) : null;
  if (latest) {
    latest.scaleYi = scaleOf(latest);
    // latest 的 scaleChg 上面循环已算过（latest 就是 daily 最后一行）；
    // 这里只在它没算出来时用「有规模的序列」兜底（比如中间某天缺份额造成断档）
    if (latest.scaleChgYi == null && latest.scaleYi != null && prevScale?.scaleYi != null) {
      latest.scaleChgYi = +(latest.scaleYi - prevScale.scaleYi).toFixed(0);
      latest.scaleChgPct = +((latest.scaleYi / prevScale.scaleYi - 1) * 100).toFixed(2);
      latest.scalePrevYi = prevScale.scaleYi;
      latest.scalePrevDate = prevScale.date;
    }
  }

  // 7) 汇总输出
  const withFlow = daily.filter((d) => d.netInflowYi != null);
  const topInflow = [...withFlow].sort((a, b) => b.netInflowYi - a.netInflowYi).slice(0, 5);
  const topShare = daily.filter((d) => d.shareChgYi != null).sort((a, b) => b.shareChgYi - a.shareChgYi).slice(0, 5);
  const topSub = daily.filter((d) => d.subInflowYi != null).sort((a, b) => b.subInflowYi - a.subInflowYi).slice(0, 5);
  const bottomDays = daily.filter((d) => d.bottom).slice(-10);
  // 历史放量最猛的日子（成交额 ÷ 前20日均值 排行）
  const topVolumeDays = daily.filter((d) => d.volMult != null).sort((a, b) => b.volMult - a.volMult).slice(0, 5);

  // 7b) 区间累计申赎净流入 + 逐只累计（2026-11-13，对齐 Wind「区间累计估算净流入」）
  //     回答「国家队这半年是在吸筹还是在撤退」——单日数字看不出来，累计才看得出来
  const subSeries = daily.filter((d) => d.subInflowYi != null);
  let cum = 0;
  const perCum = new Map(); // code → 累计净流入（亿）
  for (const d of subSeries) {
    cum += d.subInflowYi;
    d.subCumYi = +cum.toFixed(1);
    for (const r of d.subRows || []) perCum.set(r.code, +((perCum.get(r.code) || 0) + r.inflowYi).toFixed(2));
  }
  const windowStart = subSeries.length ? subSeries[0].date : null;
  const windowEnd = subSeries.length ? subSeries.at(-1).date : null;
  const legacyDays = subSeries.filter((d) => d.subLegacy).length;
  const subCum = {
    inflowYi: +cum.toFixed(1),
    days: subSeries.length,
    from: windowStart,
    to: windowEnd,
    legacyDays, // 其中用旧口径算的天数（缺逐只快照）
    perCode: [...perCum.entries()].map(([code, inflowYi]) => ({ code, inflowYi })).sort((a, b) => b.inflowYi - a.inflowYi),
  };

  // 7c) 最新交易日逐只拆解（Δ份额 / 估算净买入），让「哪只被买/被卖」可见
  const latestSubRows = (latest?.subRows || []).map((r) => {
    const b = (live?.per || []).find((p) => p.code === r.code) || {};
    return { ...r, name: b.name || r.code, group: b.group || null };
  }).sort((a, b) => Math.abs(b.inflowYi) - Math.abs(a.inflowYi));

  // 按指数汇总（今日实时 or 最新交易日）
  const byIndex = [];
  if (live?.per?.length) {
    const gmap = new Map();
    for (const p of live.per) {
      const g = gmap.get(p.group) || { index: p.group, etfCount: 0, turnoverYi: 0, netInYi: 0, hasFlow: false, shareYi: 0, hasShare: false };
      g.etfCount++;
      g.turnoverYi = +(g.turnoverYi + (p.amountYi || 0)).toFixed(1);
      if (p.netInYi != null) { g.netInYi = +(g.netInYi + p.netInYi).toFixed(1); g.hasFlow = true; }
      if (p.shareYi != null) { g.shareYi = +(g.shareYi + p.shareYi).toFixed(0); g.hasShare = true; }
      gmap.set(p.group, g);
    }
    byIndex.push(...[...gmap.values()].sort((a, b) => b.turnoverYi - a.turnoverYi));
  }

  // 盘中 pace：把当前成交额折算全天预测，回答「今天会不会是托底日」
  let pace = null;
  if (live && trading && isTodayTrading && latest) {
    let elapsed = 0;
    const hh = Number(shClock.slice(11, 13));
    const mm = Number(shClock.slice(14, 16));
    if (hh >= 13) elapsed = Math.min(TRADING_MINUTES, 120 + (hh - 13) * 60 + mm);
    else if (hh > 9 || (hh === 9 && mm >= 30)) elapsed = Math.min(120, (hh - 9) * 60 + mm - 30);
    const frac = Math.max(0.02, elapsed / TRADING_MINUTES);
    pace = { elapsedMin: Math.round(elapsed), frac: +frac.toFixed(3), projectedYi: +(latest.turnoverYi / frac).toFixed(0) };
  }

  const verdict = !latest
    ? { level: 'unknown', text: '暂无数据' }
    : latest.bottom
      ? { level: 'bottom', text: '逆势抄底' }
      : latest.subSupport
        ? { level: 'strong', text: '申赎托底' }
        : latest.strong
          ? { level: 'strong', text: '强托底' }
          : latest.support
            ? { level: 'support', text: '托底异动' }
            : { level: 'calm', text: '无异动' };

  const prevAmtsAll = daily.filter((d) => d !== latest).map((d) => d.turnoverYi);
  return {
    tradingDay: latest?.date || null,
    phase,
    live: !!live,
    isTodayTrading,
    verdict,
    srcNote: live?.srcNote || null, // 数据源降级标记（腾讯备源时非 null）
    latest,
    pace,
    daily: daily.slice(-DAYS),
    basket: live?.per || [],
    byIndex,
    topInflow,
    topSub,
    topShare,
    topVolumeDays,
    bottomDays,
    subCum,
    latestSubRows,
    stats: {
      median20: prevAmtsAll.length >= 5 ? +median(prevAmtsAll.slice(-20)).toFixed(0) : null,
      strongThreshold: STRONG_NET_IN,
      subThreshold: SUB_NET_IN,
      supportMult: SUPPORT_MULT,
      archiveDays: archDates.length,
      firstArchiveDate: archDates[0] || null,
    },
    note: '篮子 = 16 只宽基ETF（沪深300×4 / 上证50 / A500 / 180 / 中证500×2 / 科创50×2 / 创业板 / 中证1000×2 / 中证2000×2，汇金护盘主战场）。成交额历史来自日K（实时可用）。申赎口径净流入（2026-11-13 起对齐 Wind Alice「主力指数ETF资金看板」通行口径）= Σᵢ(当日份额ᵢ − 前一交易日份额ᵢ) × 当日价格ᵢ，逐只算完再求和——ETF 一级市场以实物申购为主，份额变动即非现金流入，是最硬的申购证据；逐只份额取自 data/natflow-shares.json（GitHub 参考站每工作日 20:00 同步，与 Wind 份额真值逐只零误差），当日实时份额走腾讯备源。区间累计见 subCum，最新交易日逐只拆解见 latestSubRows。二级口径主力净流入为当日实时。托底日双口径：成交额 > 前20日均值×1.8 或 申赎净流入 ≥100亿；抄底日 = 托底日且沪深300跌≥0.5%；强托底 = 二级口径主力净流入 ≥330亿。盘中每 60 秒刷新；东财行情被风控时自动切换腾讯备源。注意：份额 T+1 才更新，当日若份额尚无变动会标 subPending（不出数，不用旧口径填——旧口径 (篮子合计Δ份额 × 加权均价) 在份额集中于低价 ETF 时会系统性偏差，用 Wind 2026-11-12 真值实测 +46%，仅在同日快照完全不可比时兜底并标 subLegacy）。',
  };
}


