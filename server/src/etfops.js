// ETF 作战（2026-11-09/10 落地，方案见 ctmp/ling-test/ETF作战_功能设计与实现方案.md + 策略库.md）：
// 双方案：A 顺势跟强（大盘档位→方向赛马→组内最佳→T+0/T+1）｜B 回踩低吸（强势后缩量回踩 MA10 清单）
// 时点：分时 VWAP（低吸买/突破买/高抛卖/跌破卖/观望）；提醒：买入+卖出信号都推 Bark（各 45 分钟冷却）
// 长线：技术面+蛋卷估值双确认；量化：每日存档→次日回填→胜率
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchGBK, getQuotes } from './em.js';
import { sendPush } from './push.js';
import { buildEtfMinute } from './etfminute.js';
import { getUser } from './userstore.js';
import { buildPlansWithTimeout } from './plancache.js';
import { getQdiiPremiums } from './nasdaq.js';
import { latestSavedReview } from './review.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ARCHIVE_DIR = path.join(__dirname, '..', 'data', 'etfops');

// ── ETF 推送总开关（2026-11-11 用户要求：「etf 不要推送了」）──
// 覆盖：卖出信号 / 回踩到位 / 已过不追价 / 今日最优 / 明日观察单 / 竞价三剑客 / 自选竞价可买
// 只静音 Bark 通知；扫描、存档、页面数据（watchToday/auction3/picks 等）全部照常，随时可看。
// 想恢复推送：把下面改成 true 即可。
const ETF_PUSH_ENABLED = false;
const pushEtf = (payload) => (ETF_PUSH_ENABLED
  ? sendPush(payload).catch(() => {})
  : Promise.resolve({ skipped: 'etf-push-disabled' }));
const KCACHE = new Map();          // code_n → { at, bars } 新浪日K缓存 30 分钟
const PUSH_BUY = new Map();        // code → 上次买入信号推送 ts
const PUSH_SELL = new Map();       // code → 上次卖出信号推送 ts
const PULL_LOG = new Map();        // code → 上次「回踩到位」推送 ts（2 小时冷却）
const CHASE_LOG = new Map();       // code → 上次「已过不追价」推送 ts（4 小时冷却，修复未声明 ReferenceError）
const SR_LOG = new Map();          // code → 上次「压力/支撑逼近」推送 ts（1 小时冷却，2026-11-13）
let lastPushCycle = 0;
let picksPushDay = '';
let lastChaseCycle = 0;
let lastPullCycle = 0;

// 全市场 ETF 实时行情（涨幅排序用；fs=b:MK0021~24 场内基金，按代码前缀过滤纯 ETF）
// 2026-11-11 修复：东财 clist pz 上限 100（pz=3000 实测只回 100 行→过滤后 97 只永远过不了 >100 门槛）→ 按 total 分页抓全
const RANK_URL = 'https://push2.eastmoney.com/api/qt/clist/get?po=1&np=1&fltt=2&invt=2&fid=f6'
  + '&fs=b:MK0021,b:MK0022,b:MK0023,b:MK0024&fields=f12,f14,f2,f3,f6&pz=100&pn=';
let rankCache = { at: 0, rows: [] };
export async function etfAllRank() {
  if (rankCache.rows.length && Date.now() - rankCache.at < 60_000) return rankCache.rows;
  const fetchOnePage = async (pn) => {
    const r = await fetch(RANK_URL + pn, { headers: { Referer: 'https://quote.eastmoney.com/', 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(4000) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  };
  const diffs = [];
  let total = 0;
  try {
    // 首页失败立刻降级磁盘缓存（避免 25 页 × 2 重试 × 9 秒卡死整页）
    const p1 = await fetchOnePage(1);
    const d1 = p1?.data?.diff || [];
    if (d1.length) {
      total = p1.data.total || d1.length;
      diffs.push(...d1);
      const maxPn = Math.min(25, Math.ceil(total / 100));
      for (let pn = 2; pn <= maxPn; pn += 5) {
        const batch = [];
        for (let k = pn; k < pn + 5 && k <= maxPn; k++) batch.push(fetchOnePage(k).catch(() => null));
        const res = await Promise.all(batch);
        let gotAny = false;
        for (const d of res) {
          const arr = d?.data?.diff || [];
          if (arr.length) { diffs.push(...arr); gotAny = true; }
        }
        if (!gotAny) break;
      }
    }
  } catch { /* 首页超时/502 直接走磁盘缓存 */ }
  const rows = diffs
    .filter((x) => /^(5(1|6|8)|15)/.test(String(x.f12))) // 只留 ETF（去 LOF/分级）
    .map((x) => ({ code: String(x.f12), name: x.f14, price: x.f2, pct: x.f3, amountYi: x.f6 != null ? +(x.f6 / 1e8).toFixed(2) : null }))
    .filter((x) => Number.isFinite(x.price) && Number.isFinite(x.pct))
    .sort((a, b) => b.pct - a.pct);
  if (rows.length > 300) {
    rankCache = { at: Date.now(), rows };
    try { fs.writeFileSync(path.join(__dirname, '..', 'data', 'etf-rank-cache.json'), JSON.stringify({ at: Date.now(), rows })); } catch { /* 忽略 */ }
    return rows;
  }
  // 深夜维护窗/接口失败：读上次成功的磁盘缓存（cached 标记诚实展示）
  try {
    const saved = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'etf-rank-cache.json'), 'utf8'));
    if (saved.rows?.length) {
      rankCache = { at: Date.now() - 30_000, rows: saved.rows.map((r) => ({ ...r, cached: true })) };
      return rankCache.rows;
    }
  } catch { /* 无缓存 */ }
  return [];
}

const shDay = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' }).replace(/-/g, '');
const secidOf = (code) => (/^(5|6|9)/.test(code) ? '1.' : '0.') + code;
const symOf = (code) => (/^(5|6|9)/.test(code) ? 'sh' : 'sz') + code;

// ── 方向 → ETF 映射表（83 行业对照后的关键词匹配版；每方向候选按优先级排列，赛马选最优）──
const DIR_ETF_MAP = [
  { kw: '计算机', etfs: [{ code: '588200', name: '科创芯片ETF' }, { code: '512480', name: '半导体ETF' }, { code: '159995', name: '芯片ETF' }, { code: '159998', name: '计算机ETF' }] },
  { kw: '通信', etfs: [{ code: '515050', name: '5G通信ETF' }] },
  { kw: '电气机械', etfs: [{ code: '515030', name: '新能源车ETF' }, { code: '515790', name: '光伏ETF' }, { code: '159755', name: '电池ETF' }] },
  { kw: '医药', etfs: [{ code: '512010', name: '医药ETF' }] },
  { kw: '卫生', etfs: [{ code: '512170', name: '医疗ETF' }] },
  { kw: '酒', etfs: [{ code: '512690', name: '酒ETF' }] },
  { kw: '食品', etfs: [{ code: '515170', name: '食品饮料ETF' }] },
  { kw: '农业', etfs: [{ code: '159865', name: '养殖ETF' }] },
  { kw: '畜牧业', etfs: [{ code: '159865', name: '养殖ETF' }] },
  { kw: '汽车', etfs: [{ code: '516110', name: '汽车ETF' }] },
  { kw: '有色金属', etfs: [{ code: '512400', name: '有色金属ETF' }] },
  { kw: '煤炭', etfs: [{ code: '515220', name: '煤炭ETF' }] },
  { kw: '黑色金属', etfs: [{ code: '515210', name: '钢铁ETF' }] },
  { kw: '化学', etfs: [{ code: '159870', name: '化工ETF' }] },
  { kw: '橡胶和塑料', etfs: [{ code: '159870', name: '化工ETF' }] },
  { kw: '非金属矿物', etfs: [{ code: '159745', name: '建材ETF' }] },
  { kw: '电力', etfs: [{ code: '159611', name: '电力ETF' }] },
  { kw: '燃气', etfs: [{ code: '159611', name: '电力ETF' }] },
  { kw: '货币金融服务', etfs: [{ code: '512800', name: '银行ETF' }, { code: '512880', name: '证券ETF' }] },
  { kw: '资本市场', etfs: [{ code: '512880', name: '证券ETF' }] },
  { kw: '保险', etfs: [{ code: '512070', name: '保险ETF' }] },
  { kw: '房地产', etfs: [{ code: '512200', name: '房地产ETF' }] },
  { kw: '土木工程', etfs: [{ code: '512200', name: '房地产ETF' }] },
  { kw: '建筑装饰', etfs: [{ code: '512200', name: '房地产ETF' }] },
  { kw: '房屋建筑', etfs: [{ code: '512200', name: '房地产ETF' }] },
  { kw: '铁路、船舶、航空航天', etfs: [{ code: '512660', name: '军工ETF' }] },
  { kw: '专用设备', etfs: [{ code: '512660', name: '军工ETF' }] },
  { kw: '通用设备', etfs: [{ code: '512660', name: '军工ETF' }] },
  { kw: '仪器仪表', etfs: [{ code: '512660', name: '军工ETF' }] },
  { kw: '软件', etfs: [{ code: '159998', name: '计算机ETF' }] },
  { kw: '互联网', etfs: [{ code: '513050', name: '中概互联ETF', t0: true }] },
  { kw: '电信', etfs: [{ code: '515050', name: '5G通信ETF' }] },
  { kw: '广播', etfs: [{ code: '512980', name: '传媒ETF' }] },
  { kw: '电影', etfs: [{ code: '512980', name: '传媒ETF' }] },
  { kw: '生态保护', etfs: [{ code: '512580', name: '环保ETF' }] },
  { kw: '零售', etfs: [{ code: '159928', name: '消费ETF' }] },
  { kw: '批发', etfs: [{ code: '159928', name: '消费ETF' }] },
  { kw: '纺织', etfs: [{ code: '159928', name: '消费ETF' }] },
  { kw: '家具', etfs: [{ code: '159928', name: '消费ETF' }] },
  { kw: '文体', etfs: [{ code: '159928', name: '消费ETF' }] },
];

// ETF → 蛋卷指数名精确映射（2026-11-09 实测蛋卷 63 指数名单后逐个对齐；未列出的标「估值缺」）
const DJ_NAME_MAP = {
  512480: '中证电子', 159995: '中证电子', 159998: '全指信息', 515050: '5G通讯',
  513050: '中概互联50', 513130: '恒生科技', 513100: '纳指100', 513500: '标普500', 159920: '恒生指数',
  512010: '全指医药', 512170: '中证医疗',
  512690: '中证白酒', 515170: '国证食品', 159928: '主要消费',
  515220: '中证煤炭', 512800: '中证银行', 512880: '证券公司', 512200: '国证地产',
  512660: '中证军工', 512580: '中证环保', 515030: '新能源车',
  510300: '沪深300', 510050: '上证50', 510500: '中证500', 159915: '创业板', 588000: '科创50',
  159845: '中证1000', 510880: '中证红利',
};

// T+0 品种池（硬编码：跨境/商品/债券 = 当日回转交易；规则稳定，新品种手工补）
export const T0_POOL = [
  { code: '513130', name: '恒生科技', market: '跨境' },
  { code: '513050', name: '中概互联', market: '跨境' },
  { code: '159920', name: '恒生ETF', market: '跨境' },
  { code: '513100', name: '纳指ETF', market: '跨境' },
  { code: '513500', name: '标普500', market: '跨境' },
  { code: '518880', name: '黄金ETF', market: '商品' },
  { code: '501018', name: '南方原油', market: '商品' },
  { code: '511260', name: '十年国债', market: '债券' },
];

// 回踩低吸扫描池（方向映射全量 + 主流宽基/稀缺标的兜底）
const DIP_EXTRA = [
  { code: '510300', name: '沪深300ETF' }, { code: '159915', name: '创业板ETF' },
  { code: '588000', name: '科创50ETF' }, { code: '518880', name: '黄金ETF' },
  { code: '513130', name: '恒生科技' }, { code: '510880', name: '红利ETF' },
];

// ── 数据获取 ──
const QKCACHE = new Map(); // code_n → { at, bars } 前复权日K缓存 30 分钟

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const i = cursor++;
      try { out[i] = await fn(items[i], i); } catch { out[i] = null; }
    }
  }));
  return out;
}

// 新浪日K（保留导出兼容外部调用方）：[{date, open, close, high, low, volume}]
export async function sinaDaily(code, n = 90) {
  const key = code + '_' + n;
  const c = KCACHE.get(key);
  if (c && Date.now() - c.at < 30 * 60_000) return c.bars;
  const url = `https://quotes.sina.cn/cn/api/json_v2.php/CN_MarketDataService.getKLineData?symbol=${symOf(code)}&scale=240&ma=no&datalen=${n}`;
  const d = JSON.parse(await fetchGBK(url, { Referer: 'https://finance.sina.com.cn/' }, 12000));
  const bars = Array.isArray(d) ? d.map((x) => ({
    date: String(x.day).replace(/-/g, ''),
    open: +x.open, close: +x.close, high: +x.high, low: +x.low, volume: +x.volume,
    amount: (+x.volume || 0) * (+x.close || 0),
  })) : [];
  KCACHE.set(key, { at: Date.now(), bars });
  return bars;
}

// v4 前复权日K（优先东财 push2his fqt=1，消除红利/银行分红除息假缺口；按 code 复用缓存 + 2次失败熔断降级新浪）
let qfqFailStreak = 0;
let qfqBrokenUntil = 0;
export async function etfDailyQfq(code, n = 130) {
  const c = QKCACHE.get(code);
  if (c && Date.now() - c.at < 30 * 60_000 && c.bars.length >= Math.min(n, 240)) {
    return c.bars.slice(-n);
  }
  const fetchN = Math.max(n, 260);
  if (Date.now() >= qfqBrokenUntil) {
    try {
      const url = `https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=${secidOf(code)}&klt=101&fqt=1&beg=0&end=20500101`
        + '&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56,f57';
      const r = await fetch(url, { headers: { Referer: 'https://data.eastmoney.com/', 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(3000) });
      if (r.ok) {
        const j = await r.json();
        const klines = j?.data?.klines || [];
        if (klines.length >= 20) {
          qfqFailStreak = 0;
          const bars = klines.slice(-fetchN).map((line) => {
            const f = line.split(',');
            return {
              date: String(f[0]).replace(/-/g, ''),
              open: +f[1], close: +f[2], high: +f[3], low: +f[4],
              volume: (+f[5] || 0) * 100, // 手 → 份，对齐新浪量纲
              amount: +f[6] || 0,
              qfq: true,
            };
          }).filter((b) => b.close > 0);
          if (bars.length >= 20) {
            QKCACHE.set(code, { at: Date.now(), bars });
            return bars.slice(-n);
          }
        }
      }
      qfqFailStreak++;
      if (qfqFailStreak >= 2) qfqBrokenUntil = Date.now() + 10 * 60_000;
    } catch {
      qfqFailStreak++;
      if (qfqFailStreak >= 2) qfqBrokenUntil = Date.now() + 10 * 60_000;
    }
  }
  const bars = await sinaDaily(code, fetchN);
  if (bars.length) QKCACHE.set(code, { at: Date.now(), bars });
  return bars.slice(-n);
}

// 东财 trends2 分时 + 新浪 1 分钟 K 兜底（带 2 次失败熔断 10 分钟，避免全员等待超时）
let trendsFailStreak = 0;
let trendsBrokenUntil = 0;
async function trendsOne(code, ndays = 1) {
  if (Date.now() >= trendsBrokenUntil) {
    try {
      const url = `https://push2his.eastmoney.com/api/qt/stock/trends2/get?secid=${secidOf(code)}&fields1=f1,f2,f3,f4,f5,f6,f7,f8&fields2=f51,f53,f56,f57,f58&iscr=0&ndays=${ndays}`;
      const r = await fetch(url, { headers: { Referer: 'https://quote.eastmoney.com/', 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(3000) });
      if (r.ok) {
        const j = await r.json();
        const rows = (j?.data?.trends || []).map((line) => {
          const f = line.split(',');
          return { dt: f[0], hm: f[0].slice(11, 16), price: +f[1] || null, vol: +f[2] || 0, amount: +f[3] || 0 };
        });
        if (rows.length >= 5) { trendsFailStreak = 0; return rows; }
      }
      trendsFailStreak++;
      if (trendsFailStreak >= 2) trendsBrokenUntil = Date.now() + 10 * 60_000;
    } catch {
      trendsFailStreak++;
      if (trendsFailStreak >= 2) trendsBrokenUntil = Date.now() + 10 * 60_000;
    }
  }
  const sUrl = `https://quotes.sina.cn/cn/api/json_v2.php/CN_MarketDataService.getKLineData?symbol=${symOf(code)}&scale=1&ma=no&datalen=240`;
  const d = JSON.parse(await fetchGBK(sUrl, { Referer: 'https://finance.sina.com.cn/' }, 8000));
  if (!Array.isArray(d) || d.length < 5) return [];
  const lastDay = String(d.at(-1)?.day || '').slice(0, 10);
  const sameDay = lastDay ? d.filter((b) => String(b.day || '').startsWith(lastDay)) : d;
  return sameDay.map((b) => {
    const price = +b.close || null;
    const vol = Math.round((+b.volume || 0) / 100); // 股 -> 手，对齐 trends2
    return { dt: String(b.day || ''), hm: String(b.day || '').slice(11, 16), price, vol, amount: price ? vol * 100 * price : 0 };
  }).filter((x) => x.price > 0);
}

// ── v4 核心-卫星双轨资产池（基于 11.3 年 2015~2026 跨三轮牛熊实测重构）──
// 1) 核心底仓（50% 总仓）：4 大互不相关大类资产（改良永久各25% / 全天候风险平价按60日波动率倒数加权）
//    11.3 年实测：永久组合年化 10.6%、2年胜率 100%；风险平价 12/12 年全正收益、最大回撤仅 -4.9%
const CORE_BASE_POOL = [
  { code: '513100', name: '纳指ETF', role: '海外成长引擎', sleeve: '跨境T+0', kind: 'T+0' },
  { code: '512890', name: '红利低波ETF', role: 'A股现金牛压舱', sleeve: 'A股价值', kind: 'T+1' },
  { code: '518880', name: '黄金ETF', role: '通胀/地缘对冲', sleeve: '避险T+0', kind: 'T+0' },
  { code: '511260', name: '十年国债ETF', role: '衰退/熊市护盾', sleeve: '避险T+0', kind: 'T+0', safeHaven: true },
];

// 2) 卫星波段主池（50% 总仓）：聚宽 11.3 年实测年化 17.6% 核心 4 池 + 十年国债避险兜底
//    精简剔除高相关 A 股行业内卷，改 25 日斜率×R² + 周频 + 25% 防打脸换仓缓冲 + 溢价/拥挤度双刹车
const CORE_ROTATION_POOL = [
  { code: '513100', name: '纳指ETF', sleeve: '海外成长', kind: 'T+0' },
  { code: '518880', name: '黄金ETF', sleeve: '商品避险', kind: 'T+0' },
  { code: '159915', name: '创业板ETF', sleeve: 'A股成长', kind: 'T+1' },
  { code: '510300', name: '沪深300ETF', sleeve: 'A股价值', kind: 'T+1' },
  { code: '511260', name: '十年国债ETF', sleeve: '避险兜底', kind: 'T+0', safeHaven: true },
];
const CORE_ROT_CODES = new Set(CORE_ROTATION_POOL.map((x) => x.code));
const ROT_STATE_FILE = path.join(ARCHIVE_DIR, 'rotation-state.json');

// 3) 23 只行业全景动量轮动池（带 cluster 细分集群，主/辅仓强制不同集群防重复押注）
const ROT23_STATE_FILE = path.join(ARCHIVE_DIR, 'rot23-state.json');
const ROTATION_POOL = [
  { code: '159915', name: '创业板ETF', sleeve: 'A股进攻', cluster: 'A股成长宽基', kind: 'T+1' },
  { code: '588000', name: '科创50ETF', sleeve: 'A股进攻', cluster: '芯片科技', kind: 'T+1' },
  { code: '588200', name: '科创芯片ETF', sleeve: 'A股进攻', cluster: '芯片科技', kind: 'T+1' },
  { code: '512480', name: '半导体ETF', sleeve: 'A股进攻', cluster: '芯片科技', kind: 'T+1' },
  { code: '159998', name: '计算机ETF', sleeve: 'A股进攻', cluster: '软件AI', kind: 'T+1' },
  { code: '515050', name: '5G通信ETF', sleeve: 'A股进攻', cluster: '通信算力', kind: 'T+1' },
  { code: '512660', name: '军工ETF', sleeve: 'A股进攻', cluster: '军工', kind: 'T+1' },
  { code: '512010', name: '医药ETF', sleeve: 'A股进攻', cluster: '医药', kind: 'T+1' },
  { code: '515030', name: '新能源车ETF', sleeve: 'A股进攻', cluster: '新能源', kind: 'T+1' },
  { code: '512880', name: '证券ETF', sleeve: 'A股进攻', cluster: '非银金融', kind: 'T+1' },
  { code: '510300', name: '沪深300ETF', sleeve: 'A股价值', cluster: 'A股蓝筹宽基', kind: 'T+1' },
  { code: '510500', name: '中证500ETF', sleeve: 'A股价值', cluster: 'A股中盘宽基', kind: 'T+1' },
  { code: '512890', name: '红利低波ETF', sleeve: 'A股价值', cluster: '红利价值', kind: 'T+1' },
  { code: '510880', name: '红利ETF', sleeve: 'A股价值', cluster: '红利价值', kind: 'T+1' },
  { code: '512800', name: '银行ETF', sleeve: 'A股价值', cluster: '红利价值', kind: 'T+1' },
  { code: '515220', name: '煤炭ETF', sleeve: 'A股价值', cluster: '能源周期', kind: 'T+1' },
  { code: '159928', name: '消费ETF', sleeve: 'A股价值', cluster: '消费', kind: 'T+1' },
  { code: '513100', name: '纳指ETF', sleeve: '跨境T+0', cluster: '美股', kind: 'T+0' },
  { code: '513500', name: '标普500ETF', sleeve: '跨境T+0', cluster: '美股', kind: 'T+0' },
  { code: '513130', name: '恒生科技ETF', sleeve: '跨境T+0', cluster: '港股科技', kind: 'T+0' },
  { code: '513050', name: '中概互联ETF', sleeve: '跨境T+0', cluster: '港股科技', kind: 'T+0' },
  { code: '518880', name: '黄金ETF', sleeve: '避险T+0', cluster: '黄金', kind: 'T+0', safeHaven: true },
  { code: '511260', name: '十年国债ETF', sleeve: '避险T+0', cluster: '国债', kind: 'T+0', safeHaven: true },
];

// 线性回归：对数收盘价 N 日 OLS → 年化收益率 × R²（v4 核心4池默认 25 日等权，抗单日毛刺）
function calcSlopeR2(closes, win = 25, weighted = false) {
  if (!closes || closes.length < win) return null;
  const sub = closes.slice(-win).map((c) => Math.log(c));
  const n = sub.length;
  let sw = 0, swx = 0, swy = 0, swxx = 0, swxy = 0;
  for (let i = 0; i < n; i++) {
    const w = weighted ? (1 + (i / (n - 1))) : 1;
    sw += w; swx += w * i; swy += w * sub[i];
    swxx += w * i * i; swxy += w * i * sub[i];
  }
  const denom = sw * swxx - swx * swx;
  if (Math.abs(denom) < 1e-12) return null;
  const slope = (sw * swxy - swx * swy) / denom;
  const intercept = (swy - slope * swx) / sw;
  const yMean = swy / sw;
  let ssRes = 0, ssTot = 0;
  for (let i = 0; i < n; i++) {
    const w = weighted ? (1 + (i / (n - 1))) : 1;
    const pred = intercept + slope * i;
    ssRes += w * (sub[i] - pred) ** 2;
    ssTot += w * (sub[i] - yMean) ** 2;
  }
  const r2 = ssTot > 1e-12 ? Math.max(0, Math.min(1, 1 - ssRes / ssTot)) : 0;
  const annRet = (Math.exp(slope * 250) - 1) * 100; // 年化收益率 %
  const score = +(annRet * r2).toFixed(1);
  return { annRet: +annRet.toFixed(1), r2: +r2.toFixed(2), score };
}

function calcAnnVol(closes, win = 60) {
  if (!closes || closes.length < Math.min(20, win)) return null;
  const sub = closes.slice(-(win + 1));
  const rets = [];
  for (let k = 1; k < sub.length; k++) {
    if (sub[k - 1] > 0 && sub[k] > 0) rets.push(Math.log(sub[k] / sub[k - 1]));
  }
  if (rets.length < 10) return null;
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const sd = Math.sqrt(rets.reduce((a, b) => a + (b - mean) ** 2, 0) / rets.length);
  return +(sd * Math.sqrt(244) * 100).toFixed(1);
}

// 成交拥挤度：近 20 日均成交额在近 120 日序列中的百分位（券商金工共识：>90% 为过热刹车信号）
function calcCrowdPct(bars) {
  if (!bars || bars.length < 40) return null;
  const amts = bars.slice(-120).map((b) => b.amount || (b.volume * b.close) || 0).filter((v) => v > 0);
  if (amts.length < 30) return null;
  const avg20 = amts.slice(-20).reduce((a, b) => a + b, 0) / Math.min(20, amts.length);
  let below = 0;
  for (const v of amts) if (v <= avg20) below++;
  return Math.round((below / amts.length) * 100);
}

function weekKeyOf(ymd) {
  const s = String(ymd || shDay());
  const d = new Date(`${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}T12:00:00+08:00`);
  if (Number.isNaN(d.getTime())) return { week: s.slice(0, 6), dow: 5 };
  const dow = d.getDay(); // 0=Sun..6=Sat
  const jan1 = new Date(d.getFullYear(), 0, 1);
  const days = Math.floor((d - jan1) / 86400000);
  const wk = Math.ceil((days + jan1.getDay() + 1) / 7);
  return { week: `${d.getFullYear()}-W${String(wk).padStart(2, '0')}`, dow };
}

function loadRotState() {
  try { return JSON.parse(fs.readFileSync(ROT_STATE_FILE, 'utf8')); } catch { return null; }
}
function saveRotState(st) {
  try {
    fs.mkdirSync(ARCHIVE_DIR, { recursive: true });
    fs.writeFileSync(ROT_STATE_FILE, JSON.stringify(st));
  } catch { /* ignore */ }
}

// 沪深300 RSRS 择时（18日高低价滚动斜率，近 60 日标准分 × R²）
function calcRsrs(bars, n = 18, m = 60) {
  if (!bars || bars.length < n + 15) return null;
  const betas = [];
  let lastR2 = 0;
  const start = Math.max(n, bars.length - m);
  for (let end = start; end <= bars.length; end++) {
    const seg = bars.slice(end - n, end);
    let sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (const b of seg) {
      sx += b.low; sy += b.high; sxx += b.low * b.low; sxy += b.low * b.high;
    }
    const den = n * sxx - sx * sx;
    if (Math.abs(den) < 1e-12) continue;
    const beta = (n * sxy - sx * sy) / den;
    const alpha = (sy - beta * sx) / n;
    const ym = sy / n;
    let sr = 0, st = 0;
    for (const b of seg) {
      sr += (b.high - (alpha + beta * b.low)) ** 2;
      st += (b.high - ym) ** 2;
    }
    const r2 = st > 1e-12 ? Math.max(0, 1 - sr / st) : 0;
    betas.push(beta);
    if (end === bars.length) lastR2 = r2;
  }
  if (betas.length < 10) return null;
  const mean = betas.reduce((a, b) => a + b, 0) / betas.length;
  const sd = Math.sqrt(betas.reduce((a, b) => a + (b - mean) ** 2, 0) / betas.length);
  if (!(sd > 1e-6)) return null;
  const z = (betas.at(-1) - mean) / sd;
  const modZ = +(z * lastR2).toFixed(2);
  const signal = modZ >= 0.6 ? '偏多进攻' : modZ <= -0.6 ? '防御避险' : '震荡轮动';
  return { z: +z.toFixed(2), r2: +lastR2.toFixed(2), modZ, signal };
}

async function buildRotation(qdiiPrem = {}, envLevel = 'cool', day = shDay()) {
  const baseCodeSet = new Set(CORE_BASE_POOL.map((e) => e.code));
  const allCodes = [...new Set([...CORE_BASE_POOL.map((e) => e.code), ...ROTATION_POOL.map((e) => e.code)])];
  const [quotes, barsArr] = await Promise.all([
    getQuotes(allCodes).catch(() => []),
    // 底仓 4 只拉 260 根前复权日K以精确计算 250 日年线乖离率，其余拉 130 根
    mapLimit(allCodes, 4, (c) => etfDailyQfq(c, baseCodeSet.has(c) ? 260 : 130).catch(() => null)),
  ]);
  const qMap = new Map((quotes || []).map((q) => [q.code, q]));
  const barsMap = new Map(allCodes.map((c, i) => [c, barsArr[i]]));
  const hs300Rsrs = calcRsrs(barsMap.get('510300'));

  // 辅助：计算单只 ETF 完整指标（统一前复权口径 + 拥挤度 + 250日年线乖离）
  const evalItem = (item, win = 20, weighted = true) => {
    const bars = barsMap.get(item.code);
    if (!bars || bars.length < 25) return null;
    const closes = bars.map((b) => b.close);
    const q = qMap.get(item.code) || {};
    const lastBar = bars.at(-1);
    const prevBar = bars.at(-2);
    const price = q.price > 0 ? q.price : lastBar.close;
    const pct = Number.isFinite(q.pct) ? +q.pct.toFixed(2)
      : (prevBar?.close > 0 ? +(((lastBar.close / prevBar.close) - 1) * 100).toFixed(2) : null);
    const ret5 = closes.length >= 6 ? +(((price / closes.at(-6)) - 1) * 100).toFixed(2) : null;
    const ret20 = closes.length >= 21 ? +(((price / closes.at(-21)) - 1) * 100).toFixed(2) : null;
    const ret60 = closes.length >= 61 ? +(((price / closes.at(-61)) - 1) * 100).toFixed(2) : null;
    const ma20 = +(closes.slice(-20).reduce((a, b) => a + b, 0) / 20).toFixed(3);
    const ma60 = closes.length >= 60 ? +(closes.slice(-60).reduce((a, b) => a + b, 0) / 60).toFixed(3) : null;
    const ma250Win = closes.length >= 200 ? closes.slice(-Math.min(250, closes.length)) : null;
    const ma250 = ma250Win ? +(ma250Win.reduce((a, b) => a + b, 0) / ma250Win.length).toFixed(3) : null;
    const ma250Dev = ma250 > 0 ? +(((price / ma250) - 1) * 100).toFixed(1) : null;
    const ma20Dist = +(((price / ma20) - 1) * 100).toFixed(2);
    const aboveMa20 = price >= ma20;
    const reg = calcSlopeR2(closes, win, weighted);
    const vol20 = calcAnnVol(closes, 20);
    const vol60 = calcAnnVol(closes, 60);
    const crowdPct = calcCrowdPct(bars);
    const prem = qdiiPrem[item.code] ?? null;
    const sr = srLevels(bars, price);

    // 统一过滤（前复权 + 溢价>3% + 过热/高拥挤刹车）
    // 2026-11-30 集成 V5「V型重启豁免」(walk-forward 886 日验证,docs/ETF动量优化walk-forward-20261129.md):
    // 站稳 MA20 ∧ ret5≥4 ∧ ret20≥2 时豁免「动量转负」,允许 V 型重启标的入围(排名仍由 20 日加权 OLS 说了算,
    // 豁免只补入围资格)。过热/拥挤/溢价闸保留不豁免;实盘 886 日回测累计 159.3% vs 基线 115.1%,回撤 21.9% vs 30.0%。
    // 闸门顺序调整:溢价/过热/拥挤前置(豁免后仍需逐项过闸),对原先被挡标的的「挡/放」结果不变,仅拦截标签更准确。
    let blockReason = null;
    let reboundQ = false;
    if (!aboveMa20) blockReason = '破MA20';
    else if (prem != null && prem > 3.0) blockReason = `溢价${prem}%过高`;
    else if (ret20 != null && ret20 > 25) blockReason = '20日过热防追高';
    else if (crowdPct != null && crowdPct > 90 && (ret20 ?? 0) > 18) blockReason = `拥挤${crowdPct}%防接棒`;
    else if (!reg || reg.score <= 0) {
      if ((ret5 ?? 0) >= 4 && (ret20 ?? -1) >= 2) reboundQ = true;
      else blockReason = '动量转负';
    }
    else if (reg.score > 500) blockReason = '斜率过热(>500)';

    return {
      code: item.code,
      name: item.name,
      role: item.role || null,
      sleeve: item.sleeve,
      cluster: item.cluster || item.sleeve,
      kind: item.kind,
      safeHaven: !!item.safeHaven,
      qfq: !!lastBar.qfq,
      price: +Number(price).toFixed(3),
      pct,
      ret5,
      ret20,
      ret60,
      ma20,
      ma60,
      ma250,
      ma250Dev,
      ma20Dist,
      aboveMa20,
      annRet: reg?.annRet ?? null,
      r2: reg?.r2 ?? null,
      momScore: reg?.score ?? -999,
      vol20,
      vol60,
      crowdPct,
      qdiiPrem: prem,
      premWarn: prem != null && prem > 3.0,
      sr,
      qualified: !blockReason,
      reboundQ,
      blockReason,
    };
  };

  // ════════════════════════════════════════════════════════════════
  // 路子 1：原有 ETF 作战（23 只全天候斜率×R² 动量轮动 · 优化同集群去重+刚转强雷达+25%缓冲+执行计划）
  // ════════════════════════════════════════════════════════════════
  const rows = ROTATION_POOL.map((it) => evalItem(it, 20, true)).filter(Boolean);
  rows.sort((a, b) => b.momScore - a.momScore);
  const riskQualified = rows.filter((r) => !r.safeHaven && r.qualified);
  const havenQualified = rows.filter((r) => r.safeHaven && r.qualified);
  const defensiveMacro = envLevel === 'freeze' || (hs300Rsrs && hs300Rsrs.modZ <= -0.6);

  // 同集群去重选 Top2（避免主仓科创芯片+辅仓半导体重复单押同一板块）
  const pickDiversifiedTop = (list, limit = 2) => {
    const out = [];
    const seenCluster = new Set();
    for (const r of list) {
      if (out.length >= limit) break;
      if (seenCluster.has(r.cluster)) continue;
      seenCluster.add(r.cluster);
      out.push(r);
    }
    return out;
  };

  // 刚转强观察池：站稳 MA20 + 5日涨幅 >= 4% + 非高溢价，但 20日斜率暂未翻正（解决 V 型急拉 OLS 滞后问题）
  const reboundWatch = rows
    .filter((r) => !r.safeHaven && !r.qualified && r.aboveMa20 && !r.premWarn && (r.ret5 ?? 0) >= 4)
    .sort((a, b) => (b.ret5 ?? 0) - (a.ret5 ?? 0))
    .slice(0, 3)
    .map((r) => ({ code: r.code, name: r.name, cluster: r.cluster, pct: r.pct, ret5: r.ret5, ma20: r.ma20, price: r.price }));

  let mode = 'rotate';
  let headline = '';
  let targets = [];
  if (riskQualified.length > 0 && !defensiveMacro) {
    targets = pickDiversifiedTop(riskQualified, 2);
    mode = 'rotate';
    headline = `持有动量最强 Top${targets.length}（跨集群分散）：${targets.map((x) => `${x.name}(${x.momScore})`).join(' + ')}`;
  } else if (riskQualified.length > 0 && defensiveMacro) {
    const bestRisk = riskQualified.find((r) => r.sleeve === '跨境T+0' || r.sleeve === 'A股价值') || riskQualified[0];
    const bestHaven = havenQualified[0];
    targets = [bestHaven, bestRisk].filter(Boolean);
    mode = 'defensive_mix';
    headline = `大盘防御期 · 避险为主：${targets.map((x) => x.name).join(' + ')}`;
  } else if (havenQualified.length > 0) {
    targets = havenQualified.slice(0, 2);
    mode = 'safe_haven';
    headline = `权益全线破位 → 自动切换避险：${targets.map((x) => `${x.name}（20日 ${x.ret20 > 0 ? '+' : ''}${x.ret20}%）`).join(' / ')}`;
  } else {
    targets = [];
    mode = 'cash';
    headline = '全池无标的站稳 MA20 → 空仓观望 / 货币基金防守';
  }

  // 23池主仓换仓防打脸参考（25% 缓冲状态记录）
  let rot23BufferNote = '';
  try {
    const prev23 = fs.existsSync(ROT23_STATE_FILE) ? JSON.parse(fs.readFileSync(ROT23_STATE_FILE, 'utf8')) : null;
    const t0 = targets[0] || null;
    if (!t0) {
      rot23BufferNote = '全池不达标：空仓或货币基金观望，等待新主线站稳 MA20';
    } else if (!prev23?.code) {
      fs.mkdirSync(ARCHIVE_DIR, { recursive: true });
      fs.writeFileSync(ROT23_STATE_FILE, JSON.stringify({ code: t0.code, name: t0.name, day }));
      rot23BufferNote = `主仓目标 ${t0.name}（动量分 ${t0.momScore}），按分批节奏在回踩买点建仓，破 MA20 无条件轮出`;
    } else if (prev23.code === t0.code) {
      rot23BufferNote = `主仓继续持有 ${t0.name}（动量稳居第 1），未破 MA20(${t0.ma20}) 无需折腾`;
    } else {
      const oldRow = rows.find((x) => x.code === prev23.code);
      if (!oldRow || !oldRow.qualified) {
        fs.writeFileSync(ROT23_STATE_FILE, JSON.stringify({ code: t0.code, name: t0.name, day }));
        rot23BufferNote = `⚡ 原主仓 ${prev23.name} 已破位/触发刹车 → 立即轮出并切入 ${t0.name}`;
      } else {
        const ratio = oldRow.momScore > 0 ? t0.momScore / oldRow.momScore : 99;
        const gap = +((ratio - 1) * 100).toFixed(0);
        if (ratio < 1.25) {
          rot23BufferNote = `🛡 防打脸缓冲：新第1 ${t0.name} 仅领先原主仓 ${oldRow.name} +${gap}%（<25%），已有原仓可暂不动`;
        } else {
          fs.writeFileSync(ROT23_STATE_FILE, JSON.stringify({ code: t0.code, name: t0.name, day }));
          rot23BufferNote = `🔄 触发换仓：${t0.name} 领先原主仓 ${oldRow.name} +${gap}%（≥25%），尾盘切换`;
        }
      }
    }
  } catch { /* ignore */ }

  // ════════════════════════════════════════════════════════════════
  // 路子 2：新增独立「核心-卫星长线组合」（11.3年 2015~2026 实测）
  //   50% 核心底仓（逆向乖离择时 10%~40% / 改良永久 4×25% / 全天候风险平价）+ 50% 核心4池周频 25% 缓冲轮动
  // ════════════════════════════════════════════════════════════════
  const baseRaw = CORE_BASE_POOL.map((it) => evalItem(it, 25, false)).filter(Boolean);
  let invSum = 0;
  let riskRawSum = 0;
  for (const r of baseRaw) {
    const v = r.vol60 > 0.5 ? r.vol60 : 15;
    r._invVol = 1 / v;
    invSum += r._invVol;
    if (!r.safeHaven) {
      // 11.3年最优逆向乖离择时：破250日年线<=-10%重仓40%，高于年线>=+20%减仓至10%（永不清零），否则25%
      const dev = r.ma250Dev;
      r._timingRaw = dev != null && dev <= -10 ? 0.40 : (dev != null && dev >= 20 ? 0.10 : 0.25);
      riskRawSum += r._timingRaw;
    }
  }
  const bondTarget = Math.max(0.15, 1 - riskRawSum); // 国债硬下限 15%，绝不被归一化压破
  const riskBudget = 1 - bondTarget;
  const coreBaseRows = baseRaw.map((r) => {
    const rpWeight = invSum > 0 ? +(r._invVol / invSum * 100).toFixed(1) : 25;
    const timingWeight = r.safeHaven
      ? +(bondTarget * 100).toFixed(1)
      : (riskRawSum > 0 ? +((r._timingRaw / riskRawSum) * riskBudget * 100).toFixed(1) : 25);
    delete r._invVol;
    delete r._timingRaw;
    return {
      ...r,
      permWeight: 25,
      rpWeight,
      timingWeight,
    };
  });

  const coreRows = CORE_ROTATION_POOL.map((it) => evalItem(it, 25, false)).filter(Boolean);
  coreRows.sort((a, b) => (a.safeHaven ? 1 : 0) - (b.safeHaven ? 1 : 0) || b.momScore - a.momScore);
  const coreRiskQ = coreRows.filter((r) => !r.safeHaven && r.qualified).sort((a, b) => b.momScore - a.momScore);
  const bondRow = coreRows.find((r) => r.safeHaven) || null;
  const top1 = coreRiskQ[0] || null;

  const { week: curWeek, dow } = weekKeyOf(day);
  const prevSt = loadRotState();
  const heldRow = prevSt?.heldCode ? coreRows.find((r) => r.code === prevSt.heldCode) : null;
  const isFridayOrWeekend = dow === 5 || dow === 0 || dow === 6;
  const sameWeek = prevSt?.lastRebalanceWeek === curWeek;

  let satTarget = null;
  let actionType = 'hold';
  let actionLabel = '';
  let actionDetail = '';
  let bufferGapPct = null;

  if (!top1) {
    satTarget = bondRow;
    actionType = prevSt?.heldCode && prevSt.heldCode !== bondRow?.code ? 'stop_to_bond' : 'safe_haven';
    actionLabel = prevSt?.heldCode && prevSt.heldCode !== bondRow?.code
      ? '🛡 破位避险 · 全切十年国债'
      : '🛡 防守模式 · 持有十年国债';
    actionDetail = '核心 4 池均未站稳 MA20 或触发风控，卫星仓自动转入十年国债ETF防守，绝不硬扛熊市';
  } else if (!heldRow) {
    satTarget = top1;
    actionType = 'init';
    actionLabel = `🆕 初始建仓 · 买入 ${top1.name}`;
    actionDetail = `核心 4 池动量第 1（25日斜率×R² = ${top1.momScore}），按 50% 卫星仓位建仓，盘中优先等分时均价线低吸`;
  } else if (heldRow.safeHaven) {
    satTarget = top1;
    actionType = 'rebalance';
    actionLabel = `🚀 重新进攻 · 国债切入 ${top1.name}`;
    actionDetail = `${top1.name} 已重新站稳 MA20 且动量转正（${top1.momScore}），结束避险切回卫星主攻`;
  } else if (!heldRow.qualified) {
    satTarget = top1;
    actionType = 'rebalance';
    actionLabel = `⚡ 破位止损换仓 · ${heldRow.name} → ${top1.name}`;
    actionDetail = `原持仓 ${heldRow.name} 触发「${heldRow.blockReason}」，风控优先不等周五，立即切换至当前最强 ${top1.name}（${top1.momScore}）`;
  } else if (heldRow.code === top1.code) {
    satTarget = heldRow;
    actionType = 'hold';
    actionLabel = `✅ 继续持有 ${heldRow.name}（动量第 1）`;
    actionDetail = `站稳 MA20(+${heldRow.ma20Dist}%)、动量分 ${heldRow.momScore} 稳居首位，无需折腾`;
  } else {
    const ratio = heldRow.momScore > 0 ? top1.momScore / heldRow.momScore : 99;
    bufferGapPct = +((ratio - 1) * 100).toFixed(1);
    if (ratio < 1.25) {
      satTarget = heldRow;
      actionType = 'buffer_hold';
      actionLabel = `🛡 25%缓冲保护 · 维持 ${heldRow.name}`;
      actionDetail = `新第一 ${top1.name}(${top1.momScore}) 仅领先原仓 ${heldRow.name}(${heldRow.momScore}) ${bufferGapPct}%，未达 25% 换仓阈值，拒绝震荡左右打脸`;
    } else if (!sameWeek && isFridayOrWeekend) {
      satTarget = top1;
      actionType = 'rebalance';
      actionLabel = `🔄 周频换仓 · ${heldRow.name} → ${top1.name}`;
      actionDetail = `${top1.name}(${top1.momScore}) 领先原仓 +${bufferGapPct}%（突破 25% 门槛），周五尾盘 14:45 确认切换`;
    } else if (!sameWeek) {
      satTarget = heldRow;
      actionType = 'wait_friday';
      actionLabel = `⏳ 暂持 ${heldRow.name} · 待周五尾盘确认切 ${top1.name}`;
      actionDetail = `${top1.name}(${top1.momScore}) 已领先原仓 +${bufferGapPct}%，按周频纪律先观察，若周五 14:45 仍领先 ≥25% 再执行切换`;
    } else {
      satTarget = heldRow;
      actionType = 'hold';
      actionLabel = `⏸ 本周已调仓 · 维持 ${heldRow.name}`;
      actionDetail = `本周已完成调仓，原仓未破 MA20，按周频纪律下周五再评估（新第一 ${top1.name} 领先 +${bufferGapPct}%）`;
    }
  }

  if (satTarget && (actionType === 'init' || actionType === 'rebalance' || actionType === 'stop_to_bond' || !prevSt)) {
    saveRotState({
      heldCode: satTarget.code,
      heldName: satTarget.name,
      entryDay: day,
      entryPrice: satTarget.price,
      lastCheckDay: day,
      lastRebalanceWeek: curWeek,
    });
  } else if (prevSt && prevSt.lastCheckDay !== day) {
    saveRotState({ ...prevSt, lastCheckDay: day });
  }

  // 为原轮动 Top2 + 核心底仓 4 只 + 卫星目标补拉盘中分时 VWAP 执行价
  const vwapCodes = [...new Set([
    ...targets.map((r) => r.code),
    ...coreBaseRows.map((r) => r.code),
    ...(satTarget ? [satTarget.code] : []),
    ...(top1 ? [top1.code] : []),
  ])];
  const tArr = await mapLimit(vwapCodes, 4, (c) => trendsOne(c).catch(() => null));
  const vwapMap = new Map(vwapCodes.map((c, i) => [c, tArr[i] && tArr[i].length ? vwapSignal(tArr[i]) : null]));
  const attachExec = (r) => {
    if (!r) return;
    const vs = vwapMap.get(r.code);
    r.signal = vs?.signal || '观望';
    r.dev = vs?.dev ?? null;
    r.vwap = vs?.vwap ?? null;
    r.signalNote = vs?.note || '';
    r.pbBuy = r.vwap ? +(r.vwap * 0.997).toFixed(3) : (r.ma20 ?? null);
    r.chaseMax = r.vwap ? +(r.vwap * 1.015).toFixed(3) : (r.ma20 ? +(r.ma20 * 1.05).toFixed(3) : null);
  };
  for (const r of targets) {
    attachExec(r);
    const b1 = r.pbBuy ?? r.price;
    const nc = r.chaseMax ?? +(b1 * 1.015).toFixed(3);
    r.execHint = (r.pct ?? 0) >= 2
      ? `今日已涨 +${r.pct}% 勿追市价 · 回踩 ≤${b1} 分批低吸（超 ${nc} 不买）· 破 MA20(${r.ma20}) 轮出`
      : `回踩 ≤${b1} 分批建仓（超 ${nc} 不追）· 趋势未破 MA20(${r.ma20}) 持有`;
  }
  for (const r of coreBaseRows) attachExec(r);
  for (const r of coreRows) attachExec(r);

  // 结合今日实时行情（年线乖离 + 当日涨跌 + 分时VWAP + QDII溢价）生成「具体可执行下单方案」
  const hasGoldPit = coreBaseRows.some((r) => !r.safeHaven && !r.premWarn && r.ma250Dev != null && r.ma250Dev <= -10);
  const hasOverheat = coreBaseRows.some((r) => !r.safeHaven && r.ma250Dev != null && r.ma250Dev >= 20);
  const premBlockedNames = coreBaseRows.filter((r) => r.premWarn).map((r) => `${r.name}(溢${r.qdiiPrem}%)`);
  const briefBits = [];
  for (const r of coreBaseRows) {
    const dev = r.ma250Dev;
    const buy1 = r.pbBuy ?? r.price;
    const sup2 = r.sr?.support?.price && r.sr.support.price < buy1 * 0.992 ? r.sr.support.price : +(buy1 * 0.97).toFixed(3);
    const buy2 = +Math.min(sup2, buy1 * 0.975).toFixed(3);
    const noChase = r.chaseMax ?? +(buy1 * 1.015).toFixed(3);
    const goldPitPx = r.ma250 ? +(r.ma250 * 0.90).toFixed(3) : null;
    const trimPx = r.ma250 ? +(r.ma250 * 1.20).toFixed(3) : null;

    let badge = '⚪ 不急着买', tone = 'neutral', action = '';
    let newPlan = '', holdPlan = '', buyToday = false;

    if (r.premWarn) {
      badge = '🔴 溢价禁买';
      tone = 'danger';
      action = `溢价 ${r.qdiiPrem}% > 3%，严禁买入`;
      newPlan = `今日不买（0元）；该份资金先放货币基金/十年国债吃息，等溢价回落 <3% 再按分批节奏慢慢建`;
      holdPlan = `不加仓；若仓位超标可分 3~4 笔逢高慢减至目标占比，等溢价 <3% 再回补`;
      buyToday = false;
      briefBits.push(`${r.name}溢价禁买`);
    } else if (r.safeHaven) {
      const extraNote = premBlockedNames.length ? `（含暂泊 ${premBlockedNames.join('/')} 的闲置资金）` : '';
      buyToday = (r.pct ?? 0) <= 0.1;
      if (hasOverheat && !hasGoldPit) {
        badge = '🛡 承接止盈'; tone = 'info';
        action = `接纳过热止盈资金吃息`;
        newPlan = `不必一天打满：可分批在 ≤${buy1} 买入，未买资金先放货基/逆回购吃息${extraNote}`;
        holdPlan = `把过热资产分批止盈的资金转入本债吃息`;
      } else if (hasGoldPit) {
        badge = '💰 弹药库备战'; tone = 'info';
        action = `留底线 ≥15%，余钱随时抄底黄金坑`;
        newPlan = `先分批买一部分打底（挂 ≤${buy1}），其余留现金/货基随时低吸黄金坑${extraNote}`;
        holdPlan = `保留 ≥15% 底线，超出部分等黄金坑回调到买点时再分批调拨`;
      } else {
        badge = '🛡 压舱吃息'; tone = 'neutral';
        action = `稳健吃息，随时可分批买`;
        newPlan = `波动极小不急着全买：按节奏分批在 ≤${buy1} 买入，未买部分放货基吃息${extraNote}`;
        holdPlan = `安心持有不动；月末合计偏离 ≥8% 再统一调仓`;
      }
    } else if (dev != null && dev <= -10) {
      if ((r.pct ?? 0) <= -0.5 || r.signal === '低吸买') {
        badge = '🟢 今日可接1笔'; tone = 'buy'; buyToday = true;
        action = `低于年线 ${Math.abs(dev)}%，今日回调满足低吸条件`;
        newPlan = `按分批节奏慢慢建：今日可先接 1 笔（挂 ≤${buy1}，超 ${noChase} 不追）；之后每周绿盘接 1 笔，若再跌至 ≤${buy2}（每跌 3~5%）可加速多接 1 笔`;
        holdPlan = `今日可先补 1 笔（挂 ≤${buy1}），若继续下探 ≤${buy2} 再接下一笔，资金从十年国债分批调拨`;
      } else if ((r.pct ?? 0) >= 1.5) {
        badge = '⏳ 黄金坑 · 今日可不买'; tone = 'buy'; buyToday = false;
        action = `低于年线 ${Math.abs(dev)}%，但今日已涨 +${r.pct}%，不追高`;
        newPlan = `今日完全可以不买；若想挂单只在回踩 ≤${buy1} 试接 1 笔（不成交就等明天/下周），跌到 ≤${buy2} 再接下一笔`;
        holdPlan = `已低估但今日大涨不追，今天不动，等回踩 ≤${buy1} 再慢补 1 笔`;
      } else {
        badge = '🟢 黄金坑 · 到价接1笔'; tone = 'buy'; buyToday = true;
        action = `低于年线 ${Math.abs(dev)}%，按分批梯度慢建`;
        newPlan = `到价才买：回踩 ≤${buy1} 接 1 笔（不到价今天买 0 元）；后续按周绿盘定投，跌破 ≤${buy2}（每跌 3~5%）再补 1 笔`;
        holdPlan = `回踩 ≤${buy1} 时补 1 笔，不到价就等，不急于一次补齐`;
      }
      briefBits.push(`${r.name}黄金坑(≤${buy1}分批慢接)`);
    } else if (dev != null && dev >= 20) {
      badge = (r.pct ?? 0) >= 1.0 || r.signal === '高抛卖' ? '🟠 今日可慢减1笔' : '🟠 过热 · 今日不买';
      tone = 'trim'; buyToday = false;
      action = `超年线 +${dev}%，只卖不买`;
      newPlan = `今日不买（偏贵）；等回调至年线附近再开始分批建，资金先放货基/十年国债吃息`;
      holdPlan = `不一次性卖飞，分 3~4 笔逢高慢减至目标（现价或冲高 ≥${noChase} 先减 1/3 超配，每涨 3~5% 再减一笔），保留底仓不清零，利润转国债`;
      briefBits.push(`${r.name}过热不买/逢高慢减`);
    } else if (dev != null && dev <= -3) {
      const dipNow = (r.pct ?? 0) <= -0.3 || r.signal === '低吸买';
      buyToday = dipNow;
      badge = dipNow ? '🔵 偏低位可接1笔' : '⏳ 偏低位 · 等回踩';
      tone = 'info';
      action = `略低于年线 ${Math.abs(dev)}%，逢绿盘分批慢建`;
      newPlan = `仅在绿盘回踩 ≤${buy1} 时接 1 笔（不到价不买），之后每周或每跌 3~5%（≤${buy2}）再接下一笔`;
      holdPlan = `维持目标占比；有新钱定投时优先在 ≤${buy1} 慢接 1 笔本标的`;
    } else if (dev != null && dev >= 12) {
      badge = '⏳ 偏高 · 今日不买'; tone = 'warn'; buyToday = false;
      action = `高于年线 +${dev}%，今日观望不追`;
      newPlan = `今日建议不买；位置偏高，等回踩 ≤${buy1} 再开始按月小笔慢建，绝不追高`;
      holdPlan = `今日不动不加仓；若后续涨破 ${trimPx}（年线+20%）再分 3~4 笔慢减`;
    } else {
      const dipNow = (r.pct ?? 0) <= -0.5 || r.signal === '低吸买';
      buyToday = dipNow;
      badge = dipNow ? '⚪ 绿盘可接1笔' : '⏳ 健康区 · 今日可不买';
      tone = 'neutral';
      action = `距年线 ${dev != null ? `${dev >= 0 ? '+' : ''}${dev}%` : '—'}，按周/月分批慢建`;
      newPlan = dipNow
        ? `今日绿盘可在 ≤${buy1} 先接 1 笔（超 ${noChase} 不追），其余按周绿盘或回踩 ≤${buy2} 慢慢接完`
        : `今天没回调可以不买；按周/每两周逢绿盘 ≤${buy1} 接 1 笔，跌至 ≤${buy2} 可多接 1 笔`;
      holdPlan = `今日不动；跌破 ${goldPitPx ?? '年线-10%'} 再分批多买，涨破 ${trimPx ?? '年线+20%'} 再分批慢减`;
    }
    r.execPlan = { buy1, buy2, noChase, goldPitPx, trimPx, buyToday, newPlan, holdPlan };
    r.dailyAction = { badge, tone, action };
    r.buyAdvice = `${badge} · ${action}`;
  }

  // 卫星端也改为按批慢建/慢减
  if (satTarget) {
    const sBuy1 = satTarget.pbBuy ?? satTarget.price;
    const sNoChase = satTarget.chaseMax ?? +(sBuy1 * 1.015).toFixed(3);
    satTarget.execPlan = satTarget.safeHaven
      ? {
          buy1: sBuy1, noChase: sNoChase,
          newPlan: `当前核心 4 池全破位，卫星 50% 不买权益：资金先放货币基金/逆回购，或分批在 ≤${sBuy1} 买十年国债吃息，等有标的站稳 MA20 且动量转正再分批进场`,
          holdPlan: `继续持十年国债/货基防守，每日收盘看核心 4 池是否达标，不提前抄底`,
        }
      : {
          buy1: sBuy1, noChase: sNoChase,
          newPlan: `不用一次打满，分 3~5 笔慢建 ${satTarget.name}：盘中回踩 ≤${sBuy1} 先接 1 笔（高于 ${sNoChase} 今天就等），确认站稳 MA20(${satTarget.ma20}) 再逐笔补齐`,
          holdPlan: `${actionDetail}；收盘跌破 MA20(${satTarget.ma20}) 次日止损切十年国债`,
        };
  }

  const dailyBrief = briefBits.length
    ? `${briefBits.join(' · ')}（不到低吸价今日买 0 元，分批慢建/慢减）`
    : '今日无急迫操作 · 不必强行下单，等回调到低吸价再接 1 笔';

  const coreSatellite = {
    version: 'v2-core-satellite-timing',
    splitLabel: '推荐 50% 核心底仓 + 50% 卫星波段',
    coreBase: {
      dailyBrief,
      rebalanceNote: '月检一次、合计偏离 ≥8% 才动手；破年线 -10% 多买至 40%，超年线 +20% 减至 10% 存进国债（永不清零）；QDII 溢价 >3% 禁买',
      backtestNote: '11.3年(2015~2026)实测：逆向乖离择时(10~40%) 单底仓总收益 +261% / 年化 12.1% / 夏普 1.01 / 1年胜率 96%（11年仅调仓48次）',
      rows: coreBaseRows,
    },
    satellite: {
      target: satTarget,
      qualifiedCount: coreRiskQ.length,
      action: {
        type: actionType,
        label: actionLabel,
        detail: actionDetail,
        bufferThresholdPct: 25,
        bufferGapPct,
        heldCode: satTarget?.code || null,
        heldName: satTarget?.name || null,
        top1Code: top1?.code || null,
        top1Name: top1?.name || null,
        entryDay: loadRotState()?.entryDay || day,
        rebalanceRule: '周频（每周五 14:45 评估）· 新第一领先 ≥25% 才换 · 破 MA20 随时止损',
      },
      rows: coreRows,
    },
  };

  return {
    rotation: {
      mode,
      headline,
      bufferNote: rot23BufferNote,
      reboundWatch,
      rsrs: hs300Rsrs,
      targets,
      rows,
      qualifiedCount: riskQualified.length,
      havenCount: havenQualified.length,
    },
    coreSatellite,
  };
}

// ── 长线低估分（技术面 + 250日年线 + 蛋卷估值双确认 + 企稳防接飞刀 + 溢价过滤）──
function techScore(bars, dj, prem = null) {
  if (!bars || bars.length < 25) return null;
  const closes = bars.map((b) => b.close);
  const c = closes.at(-1);
  const win = closes.slice(-60);
  const max60 = Math.max(...win), min60 = Math.min(...win);
  const drawdown = +((1 - c / max60) * 100).toFixed(1);
  const pos = max60 > min60 ? +((c - min60) / (max60 - min60)).toFixed(2) : 0.5;
  const ma = (n) => closes.slice(-n).reduce((a, b) => a + b, 0) / Math.min(n, closes.length);
  const ma5 = +ma(5).toFixed(3);
  const ma20 = +ma(20).toFixed(3), ma60 = bars.length >= 60 ? +ma(60).toFixed(3) : null;
  const ma250 = bars.length >= 200 ? +ma(Math.min(250, bars.length)).toFixed(3) : null;
  const ma250Dev = ma250 > 0 ? +(((c / ma250) - 1) * 100).toFixed(1) : null;
  const below = c < ma20 && (ma60 == null || c < ma60);
  const low5 = Math.min(...closes.slice(-5));
  const stabilized = c >= ma5 && c > low5 * 1.002;
  let g = 0, l = 0;
  for (let i = closes.length - 14; i < closes.length; i++) {
    if (i <= 0) continue;
    const ch = closes[i] - closes[i - 1];
    if (ch > 0) g += ch; else l -= ch;
  }
  const rsi = g + l > 0 ? Math.round((g / (g + l)) * 100) : 50;
  const amtAvg = bars.slice(-20).reduce((a, b) => a + b.volume * b.close, 0) / Math.min(20, bars.length);
  let s = 0;
  s += drawdown >= 15 ? 25 + Math.min(20, (drawdown - 15) * 2) : drawdown >= 10 ? 10 : 0;
  if (ma250Dev != null) s += ma250Dev <= -15 ? 22 : ma250Dev <= -8 ? 14 : ma250Dev <= 0 ? 6 : -6;
  s += pos <= 0.25 ? 20 : pos <= 0.4 ? 12 : 0;
  s += rsi < 30 ? 18 : rsi < 40 ? 10 : rsi < 50 ? 4 : 0;
  if (stabilized) s += 8; // 右侧初企稳加分，不再盲目奖励“越跌越买”
  let estLabel = '—', doubleOk = false, djInfo = null;
  if (dj) {
    const pct = Math.min(dj.pePct ?? 1, dj.pbPct ?? 1);
    djInfo = { index: dj.name, pePct: dj.pePct, pbPct: dj.pbPct, eva: dj.eva };
    if (dj.eva === 'low') { s += 22; estLabel = '低估'; }
    else if (dj.eva === 'mid') { s += 4; estLabel = '中位'; }
    else { s -= 18; estLabel = '高估'; }
    if (pct < 0.3) s += 12;
    doubleOk = estLabel === '低估' || pct < 0.3;
  }
  const premWarn = prem != null && prem > 3.0;
  if (premWarn) s -= 25;
  const score = Math.max(0, Math.min(100, Math.round(s)));
  const suggestion = amtAvg < 3e7 || premWarn ? null
    : score >= 70 && (doubleOk || !dj) ? (stabilized ? '🟢 双确认+初企稳 · 分批慢接1笔' : '🟡 低估但仍在阴跌 · 等站稳MA5或小笔慢投')
    : score >= 50 ? (stabilized ? '🔵 偏低企稳 · 轻仓分批' : '⚪ 偏低未止跌 · 暂观望') : null;
  const plan = premWarn
    ? `🔴 溢价 ${prem}% > 3% 禁买，等溢价回落`
    : stabilized
      ? `已站回 MA5(${ma5}) 初企稳：可分 6~8 笔慢建，回踩 ≤${ma5} 接 1 笔，每再跌 5% 补 1 笔`
      : `仍在 MA5(${ma5}) 下方阴跌：不急于接飞刀，等放量站回 MA5 或只做极小额定投`;
  return {
    score, drawdown, pos, rsi14: rsi, ma5, ma20, ma60, ma250, ma250Dev,
    below, stabilized, estLabel, doubleOk, dj: djInfo,
    qdiiPrem: prem, premWarn, suggestion, plan,
  };
}

// ── 分时 VWAP 信号（买：低吸/突破；卖：高抛/跌破）──
function vwapSignal(mins) {
  if (!mins || mins.length < 5) return { signal: '分时不可用', vwap: null, dev: null, note: '' };
  const today = mins.filter((m) => m.hm >= '09:30');
  const ms = today.length >= 5 ? today : mins;
  if (ms.length < 5) return { signal: '分时不可用', vwap: null, dev: null, note: '' };
  let amt = 0, vol = 0;
  const prices = ms.map((m) => m.price).filter((p) => p > 0);
  for (const m of ms) { amt += m.amount; vol += m.vol; }
  let vwap = vol > 0 ? amt / (vol * 100) : null;
  const meanP = prices.reduce((a, b) => a + b, 0) / prices.length;
  if (vwap == null || vwap < meanP * 0.5 || vwap > meanP * 2) vwap = meanP; // 量纲兜底
  const price = prices.at(-1);
  const dev = +((price / vwap - 1) * 100).toFixed(2);
  const prevM = ms.at(-2);
  const prevVwap = (() => {
    let a = 0, v = 0;
    for (const m of ms.slice(0, -1)) { a += m.amount; v += m.vol; }
    return v > 0 ? a / (v * 100) : vwap;
  })();
  const volLast = ms.at(-1).vol, volAvg = vol / ms.length;
  const lows = prices.slice(-6);
  const rising = lows.length && price > Math.min(...lows) * 1.001;
  const stall = lows.length >= 2 ? Math.abs(price / lows.at(-2) - 1) * 100 < 0.3 : false;
  let signal = '观望', note = '';
  if (prevM && prevM.price != null && prevM.price <= prevVwap && price > vwap && volLast > volAvg * 1.3) { signal = '突破买'; note = '放量上穿分时均价'; }
  else if (dev <= -0.8 && rising) { signal = '低吸买'; note = `低于均价线 ${Math.abs(dev)}% 且止跌`; }
  else if (dev >= 1.5 && stall) { signal = '高抛卖'; note = `高于均价线 ${dev}% 且滞涨`; }
  else if (prevM && prevM.price != null && prevM.price >= prevVwap && price < vwap) { signal = '跌破卖'; note = '跌破分时均价线'; }
  return { signal, vwap: +vwap.toFixed(3), dev, note };
}

// ── 方案B 回踩低吸扫描（原缩量回踩 MA10，新增 MA60 趋势标注避免下跌趋势接飞刀）──
function dipScan(bars) {
  if (!bars || bars.length < 21) return null;
  const closes = bars.map((b) => b.close);
  const c = closes.at(-1);
  const h10 = Math.max(...closes.slice(-10));
  const pullback = +((1 - c / h10) * 100).toFixed(1);
  const ma10 = closes.slice(-10).reduce((a, b) => a + b, 0) / 10;
  const ma60 = closes.length >= 60 ? closes.slice(-60).reduce((a, b) => a + b, 0) / 60 : null;
  const ma10Dist = +((c / ma10 - 1) * 100).toFixed(1);
  const mom5 = +((c / closes.at(-6) - 1) * 100).toFixed(2);
  const vols = bars.map((b) => b.volume);
  const volAvg5 = vols.slice(-6, -1).reduce((a, b) => a + b, 0) / 5;
  const volRatio = volAvg5 > 0 ? +(vols.at(-1) / volAvg5).toFixed(2) : null;
  const strong = mom5 > 0;
  const pbOk = pullback >= 2 && pullback <= 8;
  const stand = ma10Dist >= -1;
  const shrink = volRatio != null && volRatio <= 1.05;
  if (!(strong && pbOk && stand && shrink)) return null;
  let s = 0;
  s += Math.min(30, Math.max(0, mom5) * 6);
  s += pullback >= 3 && pullback <= 6 ? 30 : 20;
  s += stand && ma10Dist >= 0 ? 25 : 15;
  s += volRatio != null && volRatio <= 0.8 ? 15 : 8;
  return {
    dipScore: Math.round(Math.min(100, s)),
    mom5, pullback, ma10Dist, volRatio,
    aboveMa60: ma60 != null ? c > ma60 : null,
  };
}

// ── 强趋势 RSI(2) 短线低吸（5年正期望，补充参考，不替代原回踩低吸）──
function dipRsi2Scan(bars) {
  if (!bars || bars.length < 62) return null;
  const closes = bars.map((b) => b.close);
  const c = closes.at(-1);
  const ma20 = closes.slice(-20).reduce((a, b) => a + b, 0) / 20;
  const ma60 = closes.slice(-60).reduce((a, b) => a + b, 0) / 60;
  if (!(c > ma60 && ma20 > ma60)) return null;
  let g = 0, l = 0;
  for (let k = closes.length - 2; k < closes.length; k++) {
    const d = closes[k] - closes[k - 1];
    if (d > 0) g += d; else l -= d;
  }
  const rsi2 = g + l > 0 ? Math.round((g / (g + l)) * 100) : 50;
  const ret3 = +((c / closes.at(-4) - 1) * 100).toFixed(2);
  if (!(rsi2 <= 15 || (rsi2 <= 25 && ret3 <= -2.5))) return null;
  const mom5 = +((c / closes.at(-6) - 1) * 100).toFixed(2);
  const ma60Dist = +((c / ma60 - 1) * 100).toFixed(1);
  const stop5d = +Math.min(...bars.slice(-5).map((b) => b.low || b.close)).toFixed(3);
  let s = 40 + (rsi2 <= 5 ? 30 : rsi2 <= 10 ? 24 : rsi2 <= 15 ? 18 : 10) + (ret3 <= -3 ? 15 : ret3 <= -1.5 ? 10 : 4);
  return { dipScore: Math.round(Math.min(100, s)), rsi2, ret3, mom5, ma60Dist, stop5d };
}

// ── ETF 压力位 / 支撑位（2026-11-13 用户需求：加压力位和支撑位提醒）──
// 多源取整，只保留与现价同侧有效的位：
//   支撑 = 现价下方：MA5/MA10/MA20/MA60、20/60日最低、布林下轨(20,2σ)
//   压力 = 现价上方：MA5/MA10/MA20/MA60、20/60日最高、布林上轨(20,2σ)
// 取「最近的一条」+ 距离%，另附 top3 备选。ETF 是宽基/行业指数工具，
// 均线与区间高低点比个股的筹码密集区更稳，故不引入成交量分布（VWAP 已在分时信号里）。
function srLevels(bars, price) {
  if (!bars || bars.length < 25) return null;
  const closes = bars.map((b) => b.close);
  const c = price != null && price > 0 ? price : closes.at(-1);
  if (!(c > 0)) return null;
  const ma = (n) => (closes.length >= n ? +(closes.slice(-n).reduce((a, b) => a + b, 0) / n).toFixed(3) : null);
  const hi = (n) => (bars.length >= n ? +Math.max(...bars.slice(-n).map((b) => b.high)).toFixed(3) : null);
  const lo = (n) => (bars.length >= n ? +Math.min(...bars.slice(-n).map((b) => b.low)).toFixed(3) : null);
  // 布林带（20日，2σ）
  let bollUp = null, bollDn = null;
  const ma20v = ma(20);
  if (ma20v != null && closes.length >= 20) {
    const sd = Math.sqrt(closes.slice(-20).reduce((a, b) => a + (b - ma20v) ** 2, 0) / 20);
    bollUp = +(ma20v + 2 * sd).toFixed(3);
    bollDn = +(ma20v - 2 * sd).toFixed(3);
  }
  const cands = [];
  const push = (name, p) => { if (p != null && p > 0 && Number.isFinite(p)) cands.push({ name, price: p }); };
  push('MA5', ma(5)); push('MA10', ma(10)); push('MA20', ma(20)); push('MA60', ma(60));
  push('20日高', hi(20)); push('60日高', hi(60));
  push('20日低', lo(20)); push('60日低', lo(60));
  push('布林上轨', bollUp); push('布林下轨', bollDn);
  // 同侧过滤：支撑须低于现价，压力须高于现价（0.1% 缓冲避免贴脸误判）
  const supports = cands.filter((x) => x.price < c * 0.999).sort((a, b) => b.price - a.price);
  const pressures = cands.filter((x) => x.price > c * 1.001).sort((a, b) => a.price - b.price);
  const near = (arr) => (arr.length ? { ...arr[0], dist: +((arr[0].price / c - 1) * 100).toFixed(2) } : null);
  return {
    price: +c.toFixed(3),
    support: near(supports),
    pressure: near(pressures),
    supports: supports.slice(0, 3),
    pressures: pressures.slice(0, 3),
  };
}

const SR_ALERT_PCT = 1.5;   // 进入 1.5% 带内才提醒（ETF 日内波动通常 <2%，1.5% 够灵敏又不噪）

/** 接近压力/支撑的提醒；同侧只报最近的一条。返回 null = 不在提醒带内
 *  注意：字段名用 srName/srPrice/srDist 而非 name/price，避免和 ETF 行自身的
 *        name（ETF 名）/price（现价）在 {...r, ...al} 展开时互相覆盖 */
function srAlert(sr) {
  if (!sr) return null;
  if (sr.support && Math.abs(sr.support.dist) <= SR_ALERT_PCT) {
    return { side: 'support', srName: sr.support.name, srPrice: sr.support.price, dist: sr.support.dist,
      msg: `逼近支撑 ${sr.support.name} ${sr.support.price}（${sr.support.dist}%）· 回踩到位可低吸` };
  }
  if (sr.pressure && Math.abs(sr.pressure.dist) <= SR_ALERT_PCT) {
    return { side: 'pressure', srName: sr.pressure.name, srPrice: sr.pressure.price, dist: sr.pressure.dist,
      msg: `逼近压力 ${sr.pressure.name} ${sr.pressure.price}（+${sr.pressure.dist}%）· 冲高注意兑现` };
  }
  return null;
}

// ── 信号存档 + 次日回填 + 胜率统计 ──
function archiveFile(day) { return path.join(ARCHIVE_DIR, day + '.json'); }
function loadArchive(day) {
  try { return JSON.parse(fs.readFileSync(archiveFile(day), 'utf8')); } catch { return null; }
}
function saveArchive(a) {
  fs.mkdirSync(ARCHIVE_DIR, { recursive: true });
  fs.writeFileSync(archiveFile(a.day), JSON.stringify(a));
}

function backfillArchives() {
  if (!fs.existsSync(ARCHIVE_DIR)) return;
  for (const f of fs.readdirSync(ARCHIVE_DIR)) {
    if (!/^\d{8}\.json$/.test(f)) continue;
    const day = f.slice(0, 8);
    if (day === shDay()) continue;
    const a = loadArchive(day);
    if (!a) continue;
    // 2026-11-15 修：backfilled 不再无条件置 true（bars 拉不到也算完成 → ret1 全空）
    // 只有「有 price 的行都拿到 ret1」才算完成；未完成的档会被重试
    const refillable = a.rows.some((r) => r.price != null && r.ret1 == null);
    if (a.backfilled && !refillable) continue;
    const codes = [...new Set(a.rows.map((r) => r.code))];
    Promise.all(codes.map((c) => sinaDaily(c, 30).catch(() => null))).then((arr) => {
      const barsBy = new Map(codes.map((c, i) => [c, arr[i]]));
      for (const r of a.rows) {
        const bars = barsBy.get(r.code);
        if (!bars || r.price == null) continue;
        const after = bars.filter((b) => b.date > day);
        if (after.length >= 1) r.ret1 = +((after[0].close / r.price - 1) * 100).toFixed(2);
        if (after.length >= 5) r.ret5 = +((after[4].close / r.price - 1) * 100).toFixed(2);
      }
      a.backfilled = a.rows.every((r) => r.ret1 != null || r.price == null);
      saveArchive(a);
    }).catch(() => {});
  }
}

function backtestStats() {
  const files = fs.existsSync(ARCHIVE_DIR) ? fs.readdirSync(ARCHIVE_DIR).filter((f) => /^\d{8}\.json$/.test(f)) : [];
  const agg = new Map();
  const add = (key, ret) => {
    if (ret == null) return;
    const k = agg.get(key) || { n: 0, win: 0, sum: 0 };
    k.n++; if (ret > 0) k.win++; k.sum += ret;
    agg.set(key, k);
  };
  for (const f of files) {
    const a = loadArchive(f.slice(0, 8));
    if (!a || !a.backfilled) continue;
    for (const r of a.rows) {
      if (r.kind === 'pick') add('综合选优', r.ret1);
      if (r.kind === 'long') add('long', r.ret1 ?? null);
      else if (r.kind === 'dip') add('回踩低吸', r.ret1);
      else if (r.signal === '低吸买') add('低吸买', r.ret1);
      else if (r.signal === '突破买') add('突破买', r.ret1);
      if (r.kind !== 'long') add('shortAll', r.ret1);
    }
  }
  const fmt = (k) => {
    const v = agg.get(k);
    if (!v) return null;
    return { n: v.n, win: Math.round((v.win / v.n) * 100), avg1: +(v.sum / v.n).toFixed(2) };
  };
  return {
    days: files.length,
    short: fmt('shortAll'),
    pick: fmt('综合选优'),
    long: fmt('long'),
    dip: fmt('回踩低吸'),
    signals: ['低吸买', '突破买'].map((k) => ({ signal: k, ...fmt(k) })).filter((x) => x.n),
  };
}

let btCache = { at: 0, map: new Map() };
function backtestSignalMap() {
  if (btCache.map.size && Date.now() - btCache.at < 60_000) return btCache.map;
  const bt = backtestStats();
  const m = new Map();
  for (const s of bt.signals || []) m.set(s.signal, s);
  if (bt.short) m.set('shortAll', bt.short);
  if (bt.dip) m.set('回踩低吸', bt.dip);
  btCache = { at: Date.now(), map: m };
  return m;
}

// 蛋卷估值（30 分钟缓存）
let djCache = { at: 0, items: [] };
function getDanjuan() {
  if (djCache.items.length && Date.now() - djCache.at < 30 * 60_000) return djCache;
  fetch('https://danjuanfunds.com/djapi/index_eva/dj', { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(9000) })
    .then((r) => r.json())
    .then((j) => {
      const items = (j?.data?.items || []).map((x) => ({
        code: x.index_code, name: x.name, pe: x.pe, pb: x.pb,
        pePct: x.pe_percentile != null ? +x.pe_percentile.toFixed(3) : null,
        pbPct: x.pb_percentile != null ? +x.pb_percentile.toFixed(3) : null,
        eva: x.eva_type || null,
      }));
      if (items.length) djCache = { at: Date.now(), items };
    })
    .catch(() => {});
  return djCache;
}

// ── 主流程 ──
let lastBuild = { at: 0, data: null };

export async function buildEtfops(state, opts = {}) {
  const now = Date.now();
  if (!opts.force && lastBuild.data && now - lastBuild.at < 45_000) return lastBuild.data;

  const day = state?.tradingDay || shDay();
  const tick = state.tick || {};
  const savedRev = tick.env?.total == null ? latestSavedReview() : null;
  const env = tick.env?.total != null ? tick.env : (savedRev?.emotion?.env || {});
  const level = env.level || 'cool';
  const regime = {
    level,
    score: env.total ?? null,
    label: env.label || '—',
    advice: env.advice || '',
    cycleStage: tick.cycleStage || savedRev?.emotion?.cycleStage || null,
    advancers: tick.advancers ?? savedRev?.market?.advancers ?? null,
    decliners: tick.decliners ?? savedRev?.market?.decliners ?? null,
    mode: level === 'hot' || level === 'warm' ? '积极轮动 · 可配进攻型 ETF'
      : level === 'cool' ? '防御偏轻 · 优先动量强/低吸/T+0'
      : '冰点防御 · 切换黄金/国债避险或空仓',
  };

  const { buildHeatmap } = await import('./heatmap.js');
  const hm = state.marketSweep ? buildHeatmap(state.marketSweep, state.pools) : null;
  // 2026-11-26 修：只保留真正上涨（avgPct > 0）且领涨股非 ST 的强势方向，杜绝暴跌 -5% 板块被标成“今日强势”
  const strongDirs = (hm?.groups || [])
    .filter((g) => Number.isFinite(g.avgPct) && g.avgPct > 0)
    .slice(0, 6)
    .map((g) => ({
      industry: g.industry, heat: g.heat, avgPct: g.avgPct, limitUp: g.limitUp,
      leader: g.leader && !/ST/i.test(g.leader.name || '') ? `${g.leader.name} ${g.leader.pct?.toFixed(1)}%` : null,
    }));

  const qdiiPrem = await getQdiiPremiums().catch(() => ({}));
  const rotPack = await buildRotation(qdiiPrem, level, day).catch(() => null);
  const rotation = rotPack?.rotation || null;
  const coreSatellite = rotPack?.coreSatellite || null;

  // ═══ 方案A 顺势跟强：先选方向 → 同方向内赛马选最好的一只 ═══
  // 组内打分 = 当日涨幅排名 + 近5日动量排名 + 成交额排名（rank 加总，越小越好）
  const short = [];
  const dip = [];
  const dipRsi2 = [];
  const pushCands = [];
  const srCands = [];   // 压力位/支撑位逼近候选（2026-11-13）
  const srSeen = new Set(); // code → 已入 srCands，避免同一 ETF 在 short/dip/picks 重复入队
  const phase = tick.phase || '';
  const live = phase === 'open' || phase === 'auction_end';

  if (level !== 'freeze' && strongDirs.length) {
    const groups = [];
    for (const d of strongDirs) {
      const cand = [];
      for (const m of DIR_ETF_MAP.filter((m) => d.industry.includes(m.kw))) {
        for (const e of m.etfs) if (!cand.find((x) => x.code === e.code)) cand.push({ ...e, t0: !!e.t0 });
      }
      if (cand.length) groups.push({ dir: d, cand });
    }
    const union = [];
    for (const g of groups) for (const e of g.cand) if (!union.find((x) => x.code === e.code)) union.push(e.code);
    const quotes = await getQuotes(union).catch(() => []);
    const qMap = new Map((quotes || []).map((q) => [q.code, q]));
    const momMap = new Map();
    await Promise.all(union.map(async (c) => {
      try {
        const bars = await sinaDaily(c, 30);
        if (bars && bars.length >= 6) momMap.set(c, +((bars.at(-1).close / bars.at(-6).close - 1) * 100).toFixed(2));
      } catch { /* 可选 */ }
    }));
    for (const g of groups) {
      const scored = g.cand.map((e) => {
        const q = qMap.get(e.code) || {};
        return { ...e, pct: q.pct ?? null, amountYi: q.amount != null ? +(q.amount / 1e8).toFixed(2) : null, mom5: momMap.get(e.code) ?? null };
      });
      const rk = (vals) => {
        const idx = vals.map((v, i) => [v ?? -1e9, i]).sort((a, b) => b[0] - a[0]);
        const out = new Array(vals.length);
        idx.forEach(([, i], rank) => { out[i] = rank + 1; });
        return out;
      };
      const rPct = rk(scored.map((x) => x.pct));
      const rMom = rk(scored.map((x) => x.mom5));
      const rLiq = rk(scored.map((x) => x.amountYi));
      let best = null;
      scored.forEach((x, i) => {
        x.rankSum = rPct[i] + rMom[i] + rLiq[i];
        if (!best || x.rankSum < best.rankSum) best = x;
      });
      if (!best) continue;
      short.push({
        code: best.code, name: best.name,
        kind: best.t0 ? 'T+0' : 'T+1',
        industries: [g.dir.industry],
        heat: g.dir.heat, dirAvgPct: g.dir.avgPct, dirLimitUp: g.dir.limitUp, leader: g.dir.leader,
        mom5: best.mom5 ?? null,
        altNames: scored.filter((x) => x.code !== best.code).map((x) => x.name),
        preferT0: false,
      });
    }
    let rows = short.slice(0, 5);
    // regime 决定参与方式：cool → T+1 标「不隔夜」+ T0 池置顶；warm → 尾部 2 只 T0 备选；hot → 纯 T+1
    if (level === 'cool') {
      for (const r of rows) if (r.kind === 'T+1') r.preferT0 = true;
      const t0rows = T0_POOL.slice(0, 3).map((t) => ({ code: t.code, name: t.name, kind: 'T+0', industries: ['T+0池·' + t.market], heat: null, qdiiPrem: qdiiPrem[t.code] ?? null }));
      rows = [...t0rows, ...rows].slice(0, 6);
    } else if (level === 'warm') {
      const t0rows = T0_POOL.slice(0, 2).map((t) => ({ code: t.code, name: t.name, kind: 'T+0', industries: ['T+0备选'], heat: null, qdiiPrem: qdiiPrem[t.code] ?? null }));
      rows = [...rows, ...t0rows].slice(0, 7);
    }
    // 补拉注入的 T0_POOL 行情，避免其 price/pct/amountYi 恒为 null 且永不触发买卖信号
    const missingQ = rows.map((r) => r.code).filter((c) => !qMap.has(c));
    if (missingQ.length) {
      const extraQs = await getQuotes(missingQ).catch(() => []);
      for (const q of extraQs || []) qMap.set(q.code, q);
    }
    const tArr = await Promise.all(rows.map((r) => trendsOne(r.code).catch(() => null)));
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const q = qMap.get(r.code) || {};
      r.price = q.price ?? null;
      r.pct = q.pct ?? null;
      r.amountYi = q.amount != null ? +(q.amount / 1e8).toFixed(2) : null;
      const vs = tArr[i] && tArr[i].length ? vwapSignal(tArr[i]) : { signal: '分时不可用', vwap: null, dev: null, note: '' };
      r.signal = vs.signal;
      r.dev = vs.dev;
      r.vwap = vs.vwap;
      r.signalNote = vs.note || '';
      // 价位确认 + 压力位/支撑位（2026-11-10 价位；2026-11-13 支撑压力）
      try {
        const bars = await sinaDaily(r.code, 60);
        if (bars && bars.length >= 10) {
          if (r.price == null) r.price = bars.at(-1).close;
          if (r.pct == null && bars.length >= 2 && bars.at(-2).close > 0) {
            r.pct = +(((bars.at(-1).close / bars.at(-2).close) - 1) * 100).toFixed(2);
          }
          r.ma10 = +(bars.slice(-10).reduce((acc, b) => acc + b.close, 0) / 10).toFixed(3);
          r.ma10Dist = r.price ? +((r.price / r.ma10 - 1) * 100).toFixed(1) : null;
          const sr = srLevels(bars, r.price);
          if (sr) {
            r.sr = sr;
            const al = srAlert(sr);
            if (al && !srSeen.has(r.code)) {
              r.srAlert = al;
              srSeen.add(r.code);
              srCands.push({ ...r, ...al });
            }
          }
        }
      } catch { /* 可选 */ }
      // 盘中用分时均价线；收盘后/分时不可用回退日线级（MA10 支撑）：不追=远离 MA10 6%，回踩买点=MA10
      r.chaseMax = r.vwap ? +(r.vwap * 1.015).toFixed(3) : (r.ma10 ? +(r.ma10 * 1.06).toFixed(3) : null);
      r.pbBuy = r.vwap ? +(r.vwap * 0.997).toFixed(3) : (r.ma10 ?? null);
      r.pbSrc = r.vwap ? '分时均价线' : 'MA10(日线级)';
      const bt = backtestSignalMap().get(r.signal);
      r.win = bt ? bt.win : null;
      r.winN = bt ? bt.n : null;
      if ((r.signal === '低吸买' || r.signal === '突破买') && r.price > 0) pushCands.push({ ...r, side: 'buy' });
      if ((r.signal === '高抛卖' || r.signal === '跌破卖') && r.price > 0) pushCands.push({ ...r, side: 'sell' });
    }
    short.length = 0;
    short.push(...rows);
  }

  // ═══ 方案B 强趋势 RSI(2) 超跌低吸（前复权 90 日 K 线，要求站稳 MA60 且 MA20>MA60）═══
  try {
    const pool = new Map();
    for (const m of DIR_ETF_MAP) for (const e of m.etfs) if (!pool.has(e.code)) pool.set(e.code, e.name);
    for (const t of T0_POOL) if (!pool.has(t.code)) pool.set(t.code, t.name);
    for (const e of DIP_EXTRA) if (!pool.has(e.code)) pool.set(e.code, e.name);
    const codes = [...pool.keys()];
    const arr = await mapLimit(codes, 4, (c) => etfDailyQfq(c, 90).catch(() => null));
    const barsByCode = new Map(codes.map((c, idx) => [c, arr[idx]]));
    const dipRows = [];
    const rsiRows = [];
    for (let i = 0; i < codes.length; i++) {
      const prem = qdiiPrem[codes[i]] ?? null;
      const premWarn = prem != null && prem > 3.0;
      const d = dipScan(arr[i]);
      if (d) dipRows.push({ code: codes[i], name: pool.get(codes[i]), qdiiPrem: prem, premWarn, ...d });
      const r2 = dipRsi2Scan(arr[i]);
      if (r2 && !premWarn) rsiRows.push({ code: codes[i], name: pool.get(codes[i]), qdiiPrem: prem, price: arr[i]?.at(-1)?.close ?? null, ...r2 });
    }
    rsiRows.sort((a, b) => b.dipScore - a.dipScore);
    const topRsi = rsiRows.slice(0, 6);
    // 原缩量回踩排序：优先把「非高溢价 + 站稳MA60」排在前面，破MA60沉底警示
    dipRows.sort((a, b) => (a.premWarn ? 1 : 0) - (b.premWarn ? 1 : 0) || (b.aboveMa60 ? 1 : 0) - (a.aboveMa60 ? 1 : 0) || b.dipScore - a.dipScore);
    const top = dipRows.slice(0, 5);
    const allDipCodes = [...new Set([...top.map((x) => x.code), ...topRsi.map((x) => x.code)])];
    const dq = await getQuotes(allDipCodes).catch(() => []);
    const qMap = new Map((dq || []).map((q) => [q.code, q]));
    const tArr = await mapLimit(allDipCodes, 4, (c) => trendsOne(c).catch(() => null));
    const tMap = new Map(allDipCodes.map((c, idx) => [c, tArr[idx]]));
    for (const x of topRsi) {
      const q = qMap.get(x.code) || {};
      if (q.price > 0) x.price = q.price;
      x.pct = q.pct ?? null;
      const tm = tMap.get(x.code);
      const vs = tm && tm.length ? vwapSignal(tm) : { signal: '观望', vwap: null, dev: null, note: '' };
      x.signal = vs.signal;
      x.vwap = vs.vwap;
      x.pbBuy = x.vwap ? +(x.vwap * 0.997).toFixed(3) : x.price;
      x.chaseMax = x.vwap ? +(x.vwap * 1.015).toFixed(3) : (x.price ? +(x.price * 1.015).toFixed(3) : null);
      x.execHint = `≤10%小仓 · 回踩 ≤${x.pbBuy} 试接 1 笔（超 ${x.chaseMax} 不追）· 破5日低 ${x.stop5d} 硬止损`;
    }
    dipRsi2.push(...topRsi);
    for (let i = 0; i < top.length; i++) {
      const x = top[i];
      const q = qMap.get(x.code) || {};
      x.price = q.price ?? null;
      x.pct = q.pct ?? null;
      const tm = tMap.get(x.code);
      const vs = tm && tm.length ? vwapSignal(tm) : { signal: '分时不可用', vwap: null, dev: null, note: '' };
      x.signal = vs.signal;
      x.dev = vs.dev;
      x.vwap = vs.vwap;
      x.chaseMax = x.vwap ? +(x.vwap * 1.015).toFixed(3) : (x.ma10Dist != null && x.price ? +(x.price / (1 + x.ma10Dist / 100) * 1.06).toFixed(3) : null);
      x.pbBuy = x.vwap ? +(x.vwap * 0.997).toFixed(3) : (x.ma10Dist != null && x.price ? +(x.price / (1 + x.ma10Dist / 100)).toFixed(3) : null);
      x.ma10 = x.ma10Dist != null && x.price ? +(x.price / (1 + x.ma10Dist / 100)).toFixed(3) : null;
      x.execHint = x.premWarn
        ? `🔴 溢价 ${x.qdiiPrem}% > 3% 禁买`
        : x.aboveMa60 === false
          ? `⚠ 破MA60 下跌趋势慎接飞刀，建议放弃`
          : `回踩 ≤${x.pbBuy} 轻仓低吸 · 破 MA10(${x.ma10}) 止损`;
      const bt = backtestSignalMap().get('回踩低吸');
      x.win = bt ? bt.win : null;
      x.winN = bt ? bt.n : null;
      // 压力位 / 支撑位（修复原 arr[i] 拿全池下标错配其他 ETF K 线的 Bug）
      try {
        const sr = srLevels(barsByCode.get(x.code), x.price);
        if (sr) {
          x.sr = sr;
          const al = srAlert(sr);
          if (al && !srSeen.has(x.code)) {
            x.srAlert = al;
            srSeen.add(x.code);
            srCands.push({ ...x, ...al });
          }
        }
      } catch { /* 可选 */ }
      if ((x.signal === '低吸买' || x.signal === '突破买') && x.price > 0) pushCands.push({ ...x, side: 'buy', kind: 'dip' });
    }
    dip.push(...top);
  } catch { /* 回踩扫描失败不影响方案A */ }

  // ═══ 提醒：买入 + 卖出 都推（各 45 分钟冷却，买卖各一条聚合推送）═══
  if (live) {
    const buys = pushCands.filter((x) => x.side === 'buy');
    const sells = pushCands.filter((x) => x.side === 'sell');
    if (buys.length && now - (PUSH_BUY.get('*') || 0) > 45 * 60_000) {
      const fresh = buys.filter((r) => {
        const t0 = PUSH_BUY.get(r.code) || 0;
        if (now - t0 < 45 * 60_000) return false;
        PUSH_BUY.set(r.code, now);
        return true;
      });
      if (fresh.length) {
        PUSH_BUY.set('*', now);
        pushEtf({
          title: '🚀 ETF买入信号 · ' + fresh[0].signal + ' ' + fresh[0].name,
          body: fresh.map((r) => `${r.name} ${r.signal}（偏离均价 ${r.dev >= 0 ? '+' : ''}${r.dev}%）${r.signalNote}`).join(' | ')
            + ` · 大盘${regime.label} · ${regime.mode}`,
          priority: 'normal',
        }).catch(() => {});
      }
    }
    if (sells.length && now - (PUSH_SELL.get('*') || 0) > 45 * 60_000) {
      const fresh = sells.filter((r) => {
        const t0 = PUSH_SELL.get(r.code) || 0;
        if (now - t0 < 45 * 60_000) return false;
        PUSH_SELL.set(r.code, now);
        return true;
      });
      if (fresh.length) {
        PUSH_SELL.set('*', now);
        pushEtf({
          title: '📉 ETF卖出信号 · ' + fresh[0].signal + ' ' + fresh[0].name,
          body: fresh.map((r) => `${r.name} ${r.signal}（偏离均价 ${r.dev >= 0 ? '+' : ''}${r.dev}%）${r.signalNote} · 持仓者执行高抛/减仓`).join(' | '),
          priority: 'normal',
        }).catch(() => {});
      }
    }

    // 回踩到位提醒（2026-11-10 用户：回踩到合适点位再用 Bark 提醒买入）
    const pullHits = [];
    const chaseHits = [];
    for (const r of [...short, ...dip]) {
      if (!(r.price > 0) || !(r.pbBuy > 0)) continue;
      if (r.price <= r.pbBuy * 1.005 && r.price >= r.pbBuy * 0.985 && r.signal !== '高抛卖' && r.signal !== '跌破卖') {
        const t0 = PULL_LOG.get(r.code) || 0;
        if (now - t0 > 2 * 3600_000) { PULL_LOG.set(r.code, now); pullHits.push(r); }
      }
      if (r.chaseMax && r.price > r.chaseMax) {
        const t0 = CHASE_LOG.get(r.code) || 0;
        if (now - t0 > 4 * 3600_000) { CHASE_LOG.set(r.code, now); chaseHits.push(r); }
      }
    }
    if (pullHits.length && now - lastPullCycle > 30 * 60_000) {
      lastPullCycle = now;
      pushEtf({
        title: '📥 ETF回踩到位 · ' + pullHits.slice(0, 2).map((r) => r.name).join('/'),
        body: pullHits.slice(0, 3).map((r) => `${r.name} 回踩买点 ${r.pbBuy}（现价 ${r.price}）${r.signalNote || ''}`).join(' | ')
          + ' · 贴近回踩买点，分时止跌后分批接',
        priority: 'normal',
      }).catch(() => {});
    }
    if (chaseHits.length && now - lastChaseCycle > 60 * 60_000) {
      lastChaseCycle = now;
      pushEtf({
        title: '⚠ 已过不追价 · 等回踩',
        body: chaseHits.slice(0, 3).map((r) => `${r.name} 现价 ${r.price} 已高于不追价 ${r.chaseMax}（高于分时均价 1.5%）· 不追，回踩买点 ${r.pbBuy} 到位再提醒`).join(' | '),
        priority: 'low',
      }).catch(() => {});
    }

    // 压力位 / 支撑位逼近提醒（2026-11-13）：进入 1.5% 带内按侧别聚合推送，每侧一条
    const srHits = srCands.filter((r) => {
      const t0 = SR_LOG.get(r.code) || 0;
      if (now - t0 < 60 * 60_000) return false;
      SR_LOG.set(r.code, now);
      return true;
    });
    for (const side of ['support', 'pressure']) {
      const hit = srHits.filter((r) => r.side === side).slice(0, 3);
      if (!hit.length) continue;
      const sup = side === 'support';
      pushEtf({
        title: sup ? `📥 ETF逼近支撑位 · ${hit[0].name}` : `🎯 ETF逼近压力位 · ${hit[0].name}`,
        body: hit.map((r) => `${r.name} 现价 ${r.price} → ${sup ? '支撑' : '压力'} ${r.srName} ${r.srPrice}（${r.dist >= 0 ? '+' : ''}${r.dist}%）`).join(' | ')
          + ` · ${sup ? '回踩到位可低吸，分时止跌后分批接' : '冲高注意兑现，别在此位追高'}`,
        priority: 'normal',
      }).catch(() => {});
    }
  }

  // ═══ 存档

  // ═══ 长线低估（250日年线+技术面+蛋卷估值双确认+溢价过滤）═══
  try { await scanLong(qdiiPrem); } catch { /* 长线扫描失败不影响其他方案 */ }

  // ═══ 综合选优（2026-11-10 用户目标：融合全部信号，输出「今天最可能赚钱的 ETF」排名）═══
  // 七分量：方向强度 / 自身强度(当日+5日动量) / 时点(分时VWAP·日线回踩) / 长线低估 / 竞价确认 / 大盘环境 / 国家队护盘
  let picks = [];
  try {
    const minute = await buildEtfMinute().catch(() => null);
    const suspected = minute?.suspected || false; // 篮子放量 + 上证急跌 = 疑似国家队护盘窗口
    // 汇总宇宙：顺势行 + 回踩行 + 长线行（去重）
    const uni = new Map();
    for (const r of short) uni.set(r.code, { r, src: 'short' });
    for (const r of dip) if (!uni.has(r.code)) uni.set(r.code, { r, src: 'dip' });
    for (const r of stateLong.slice(0, 10)) if (!uni.has(r.code)) uni.set(r.code, { r, src: 'long' });
    // 竞价数据（当日 auction 三剑客档案里有 gap/量比）
    const auc = auctionToday();
    const aucMap = new Map((auc?.rows || []).map((x) => [x.code, x]));
    // 方向 heat → 分值（Top1=25 … Top6=10）
    const heatRank = new Map(strongDirs.map((d, i) => [d.industry, 25 - i * 3]));
    // 支撑/压力兜底补算（2026-11-13）：short/dip 行在各自循环里已算过，但 long 行没有；
    // 收盘后 strongDirs 为空时 short 也为空，picks 会全来自 long，这里保证每行都有 sr
    await Promise.all([...uni.values()].map(async ({ r }) => {
      if (r.sr) return;
      try {
        const bars = await sinaDaily(r.code, 60);
        const sr = srLevels(bars, r.price);
        if (!sr) return;
        r.sr = sr;
        const al = srAlert(sr);
        if (al && !srSeen.has(r.code)) {
          r.srAlert = al;
          srSeen.add(r.code);
          srCands.push({ ...r, ...al });
        }
      } catch { /* 可选 */ }
    }));
    // 护盘加分对象：疑似托底日的宽基/行业 T+1（国家队买的是宽基，行业也受益企稳）
    for (const [code, item] of uni) {
      const r = item.r;
      const qExtra = aucMap.get(code) || null;
      // ① 方向强度 0-25
      const dirInd = (r.industries || [])[0] || null;
      let dirScore = heatRank.get(dirInd) ?? 6;
      if (item.src === 'dip') dirScore = Math.max(dirScore * 0.8, 10);
      if (item.src === 'long') dirScore = 4; // 长线票不靠当日方向
      // ② 自身强度 0-20：当日涨幅 + 5日动量
      const pctV = Number.isFinite(qExtra?.gap) ? qExtra.gap : r.pct;
      const mom5 = r.mom5 ?? (item.src === 'dip' ? r.mom5 : null);
      let momScore = 0;
      if (mom5 != null) momScore += mom5 >= 5 ? 10 : mom5 >= 2 ? 7 : mom5 > 0 ? 4 : 0;
      if (pctV != null) momScore += pctV >= 2 ? 10 : pctV >= 0.5 ? 7 : pctV >= 0 ? 4 : 0;
      if (item.src === 'long') momScore = Math.round((r.score / 100) * 14); // 长线用低估分折算
      // ③ 时点 0-25：分时信号优先，缺失用日线回踩分兜底
      let timeScore = 0;
      if (r.signal === '低吸买') timeScore = 25;
      else if (r.signal === '突破买') timeScore = 22;
      else if (r.signal === '观望') timeScore = 8;
      else if (r.signal === '高抛卖' || r.signal === '跌破卖') timeScore = 0;
      else if (r.dipScore != null) timeScore = r.dipScore >= 70 ? 18 : r.dipScore >= 50 ? 10 : 4;
      else if (item.src === 'long') timeScore = 6; // 长线分批无盘中时点
      else if (r.signal === '分时不可用') timeScore = 10;
      // ④ 长线低估 0-10
      const estScore = r.doubleOk ? 10 : (r.score ?? 0) >= 50 ? 6 : 0;
      // ⑤ 竞价确认 0-10（有竞价档案时）
      let gapScore = 5;
      if (qExtra) gapScore = qExtra.gap >= 1 && (qExtra.volRatio ?? 0) >= 1.2 ? 10 : qExtra.gap >= 0.3 ? 6 : qExtra.gap < 0 ? 0 : 4;
      // ⑥ 大盘环境 0-10
      const regScore = level === 'hot' ? 10 : level === 'warm' ? 7 : level === 'cool' ? 3 : 0;
      // ⑦ 国家队护盘加分 0-10（疑似托底日：宽基/行业 T+1 加分；T0 跨境不受益）
      const natScore = suspected && r.kind !== 'T+0' ? 10 : 0;
      const total = Math.min(100, Math.round(dirScore + momScore + timeScore + estScore + gapScore + regScore + natScore));
      const sellSignal = r.signal === '高抛卖' || r.signal === '跌破卖';
      const verdict = sellSignal ? '持仓者减仓'
        : total >= 75 ? '重点关注 · 买点已现'
        : total >= 60 ? '候选 · 等买点确认'
        : total >= 45 ? '观察' : '回避';
      const mode = r.kind === 'T+0' ? 'T+0 当日了结'
        : item.src === 'long' && r.doubleOk ? '长线分批（与短线仓分开）'
        : level === 'cool' ? 'T+1 · 不隔夜' : 'T+1 博次日';
      const reasonBits = [];
      if (dirInd && heatRank.has(dirInd)) reasonBits.push(`方向【${dirInd.slice(0, 8)}】今日强势`);
      if (mom5 != null && mom5 > 0) reasonBits.push(`5日动量 +${mom5}%`);
      if (r.signal === '低吸买' || r.signal === '突破买') reasonBits.push(`分时${r.signal}·${r.signalNote}`);
      if (r.dipScore != null && r.dipScore >= 50) reasonBits.push(`缩量回踩 ${r.pullback}%`);
      if (r.doubleOk) reasonBits.push(`估值双确认(${r.dj?.eva || ''})`);
      if (qExtra && qExtra.gap != null) reasonBits.push(`竞价 ${qExtra.gap >= 0 ? '+' : ''}${qExtra.gap}%`);
      if (suspected && r.kind !== 'T+0') reasonBits.push('国家队疑似护盘');
      picks.push({
        code: r.code, name: r.name, kind: r.kind || 'T+1',
        total,
        parts: { dir: dirScore, mom: momScore, time: timeScore, est: estScore, gap: gapScore, reg: regScore, nat: natScore },
        verdict, mode,
        reason: reasonBits.join(' · ') || '—',
        signal: r.signal ?? null, dev: r.dev ?? null, price: qExtra?.price ?? r.price ?? null,
        src: item.src, sellSignal,
        sr: r.sr ?? null, srAlert: r.srAlert ?? null,
      });
    }
    picks.sort((a, b) => b.total - a.total);
    // 卖出信号票压到后面（不是买点，是持仓提醒）
    picks.sort((a, b) => (a.sellSignal ? 1 : 0) - (b.sellSignal ? 1 : 0));
    picks = picks.slice(0, 6);
    // 每日首推「今日最优」：09:30 后首个总分 ≥70 的 Top1，一天一次
    const top = picks[0];
    if (live && top && top.total >= 70 && picksPushDay !== day) {
      picksPushDay = day;
      pushEtf({
        title: '🎯 今日最优 ETF · ' + top.name + '（' + top.total + '分）',
        body: top.reason + ' · ' + top.mode + top.verdict,
        priority: 'normal',
      }).catch(() => {});
    }
  } catch (e) { console.log('[etfops] picks fail:', e.message); picks = []; }

  // ═══ 存档（当日一次）+ 回填 + 统计 ═══
  try {
    const prev = loadArchive(day);
    const rows = [
      ...short.filter((r) => r.signal === '低吸买' || r.signal === '突破买' || r.signal === '高抛卖').map((r) => ({ code: r.code, name: r.name, kind: 'short', signal: r.signal, price: r.price })),
      ...dip.map((r) => ({ code: r.code, name: r.name, kind: 'dip', signal: '回踩低吸', price: r.price, score: r.dipScore })),
      ...stateLong.slice(0, 10).map((r) => ({ code: r.code, name: r.name, kind: 'long', signal: '低估分批', price: r.price, score: r.score })),
      ...(picks || []).slice(0, 3).map((p) => ({ code: p.code, name: p.name, kind: 'pick', signal: '综合选优', price: p.price, score: p.total })),
    ];
    if (rows.length) {
      // 2026-11-15 修：夜间访问 /api/etfops 也会走到这里，行情失败的 price=null 行会覆盖白天好档
      // → 只在新档非空 price 数 ≥ 旧档时才覆盖（宁缺勿错）
      const validNew = rows.filter((r) => r.price != null).length;
      const validOld = (prev?.rows || []).filter((r) => r.price != null).length;
      if (validNew >= validOld) saveArchive({ day, rows, builtAt: now, backfilled: false, prevRows: prev ? prev.rows : null });
    }
    backfillArchives();
  } catch { /* 存档失败不影响页面 */ }

  // ── 今日作战清单（2026-11-30 用户：各板块推荐重复严重——28 个槽位去重后仅 ~18 只、~10 条赛道，买不过来）──
  // 合并 主仓/辅仓/低吸/短线/长线 五路候选，同 ETF 只出现一次（角色优先级取靠前者），
  // 再做赛道级去重：rotation 池用 cluster，池外基金按 BET_MAP 映射（纳指/标普=美股、恒科/中概/恒生=港股科技、
  // 电池/新能源车=新能源、南方原油=原油……）。输出 ≤6 条，每条一句执行提示；下方各板块明细保留不动。
  const BET_MAP = {
    '513100': '美股', '513500': '美股',
    '513130': '港股科技', '513050': '港股科技', '159920': '港股科技',
    '501018': '原油', '162411': '原油',
    '159755': '新能源', '516160': '新能源', '159875': '新能源',
    '515790': '光伏',
  };
  const betKeyOf = (code, fallback) => {
    const rot = ROTATION_POOL.find((x) => x.code === code);
    if (rot?.cluster) return rot.cluster;
    if (BET_MAP[code]) return BET_MAP[code];
    return fallback || code;
  };
  const bookSeen = new Set();
  const book = [];
  const bookPush = (r, role, hint) => {
    if (!r?.code || book.length >= 6) return;
    const bet = betKeyOf(r.code, r.cluster);
    if (bookSeen.has(r.code) || bookSeen.has(bet)) return;
    bookSeen.add(r.code); bookSeen.add(bet);
    book.push({
      code: r.code, name: r.name, role, bet,
      price: r.price ?? null,
      signal: r.signal || r.suggestion || null,
      hint: hint || null,
      reboundQ: !!r.reboundQ,
    });
  };
  for (const t of (rotation?.targets || []).slice(0, 2)) {
    bookPush(t, t?.safeHaven ? '避险仓' : (book.length === 0 ? '主仓' : '辅仓'),
      t?.execHint || (t === rotation?.targets?.[0] ? rotation?.bufferNote : null));
  }
  // 低吸候选按分取优,但系统自身已劝退的(提示含「放弃/慎接/勿买」)不进买入清单——宁缺勿错
  const bookHintBad = (h) => /放弃|慎接|勿买|禁买|慎追|破位/.test(String(h || ''));
  const dipSorted = [...(dip || [])].sort((a, b) => (b.dipScore ?? -1) - (a.dipScore ?? -1));
  const dipBest = dipSorted.find((r) => !bookHintBad(r.execHint) && !bookHintBad(r.signal));
  bookPush(dipBest, '低吸', dipBest?.execHint || (dipBest ? `回踩 ≤${dipBest.pbBuy ?? '—'} 分批` : null));
  const shortBuy = (short || []).find((r) => r.signal === '低吸买' || r.signal === '突破买');
  bookPush(shortBuy, '短线', shortBuy ? (shortBuy.execHint || shortBuy.signalNote || shortBuy.signal) : null);
  const longBest = [...(stateLong || [])].sort((a, b) => (b.score ?? -1) - (a.score ?? -1))[0];
  bookPush(longBest, '长线观察', longBest ? String(longBest.suggestion || longBest.plan || '').split('·')[0].trim() : null);
  const todaysBook = {
    rows: book,
    note: '同赛道只取一只（角色优先级：主仓>辅仓>低吸>短线>长线观察）；⟳=V型重启豁免入池。明细与执行位见下方各板块。',
  };

  const out = {
    day,
    updatedAt: now,
    regime,
    rotation,
    coreSatellite,
    strongDirs,
    short,
    dip,
    dipRsi2,
    long: longRowsOut(),
    backtest: backtestStats(),
    picks,
    todaysBook,
    allRank: await etfAllRank().catch(() => []),
    watch: watchToday(),
    auction3: auctionToday(),
    note: '原ETF作战（前复权23池斜率×R²+拥挤度刹车+分时VWAP执行）保留并优化；新增独立「核心卫星长线组合」（50%永久/全天候底仓 + 50%核心4池周频25%缓冲轮动）。',
  };
  lastBuild = { at: now, data: out };
  return out;
}

// ── 明日观察单（2026-11-10 用户需求：每天收盘后复盘，给 2~3 只明日观察 ETF + 方案）──
// 选取：①顺势票（heat 最高方向的组内最佳）②回踩低吸票（dipScore 最高）③长线双确认票，合计 2~3 只
// 每只写明日预案（高开/平开/低开怎么办）+ 仓位口径。文件幂等：一天一次，15:05 后由调度器触发。
let watchPushDay = '';
export async function buildTomorrowWatch(state, force = false) {
  const day = state?.tradingDay || shDay();
  const f = path.join(ARCHIVE_DIR, 'watch-' + day + '.json');
  if (!force && fs.existsSync(f)) {
    const saved = JSON.parse(fs.readFileSync(f, 'utf8'));
    if (watchPushDay !== day) { watchPushDay = day; pushWatch(saved); }
    return saved;
  }
  const d = lastBuild.data && lastBuild.data.day === day ? lastBuild.data : await buildEtfops(state, { force: true }).catch(() => null);
  if (!d) return null;
  const rows = [];
  const s0 = (d.short || []).filter((r) => r.heat != null)[0] || (d.short || [])[0];
  if (s0 && rows.length < 3) rows.push({
    code: s0.code, name: s0.name, type: '顺势跟强',
    reason: `今日强势方向（heat ${s0.heat} · 行业涨 ${s0.dirAvgPct ?? '—'}% · 龙头 ${s0.leader || '—'}）`,
    plan: '明日高开>1%：不追，等回踩分时均价线出现「低吸买」再接；平开/微低开：出现「低吸买」信号执行；跌破均价线 1% 放弃',
    pos: '单只 ≤2 成',
  });
  const d0 = (d.dip || [])[0];
  if (d0 && d0.dipScore >= 60 && rows.length < 3 && !(s0 && s0.code === d0.code)) rows.push({
    code: d0.code, name: d0.name, type: '回踩低吸',
    reason: `5日动量 +${d0.mom5}% · 缩量回踩 ${d0.pullback}% · MA10 上方 ${d0.ma10Dist}%（低吸分 ${d0.dipScore}）`,
    plan: '明日继续缩量回踩且不破 MA10(-1%)、分时止跌 → 「低吸买」执行；放量破位放弃',
    pos: '单只 ≤1.5 成',
  });
  const l0 = (d.long || []).find((r) => r.doubleOk && r.score >= 70);
  if (l0 && rows.length < 3) rows.push({
    code: l0.code, name: l0.name, type: '长线分批',
    reason: `低估分 ${l0.score}（双确认：60日回撤 ${l0.drawdown}% + 估值 ${l0.dj?.eva || '—'}）`,
    plan: '明日不看盘口，按计划分批 1/3；越跌越买（同票累计 ≤1 成封顶）',
    pos: '单只 ≤1 成',
  });
  const out = { day, rows, note: '预案为计划，竞价/分时信号确认后才执行；明日 9:25 会推「竞价三剑客」复核' };
  fs.mkdirSync(ARCHIVE_DIR, { recursive: true });
  fs.writeFileSync(f, JSON.stringify(out));
  if (rows.length && watchPushDay !== day) {
    watchPushDay = day;
    pushWatch(out);
  }
  return out;
}

function pushWatch(watch) {
  if (!watch.rows?.length) return;
  pushEtf({
    title: '📋 ETF明日观察单 ' + watch.rows.length + ' 只',
    body: watch.rows.map((r, i) => `${i + 1}.${r.name}（${r.type}）${r.plan.split('；')[0]}`).join(' | ')
      + ' · 详见 ETF作战页',
    priority: 'normal',
  }).catch(() => {});
}

// ── 竞价三剑客（2026-11-10 用户需求：9:25 竞价定稿后按竞价选三只 ETF）──
// 候选 = 顺势表候选池 + T0 流动品种；竞价口径 = auction_end 阶段 quotes.pct（集合竞价确定涨幅）+ volRatio
let auctionPushDay = '';
export async function auctionPick3(state) {
  const day = state?.tradingDay || shDay();
  const f = path.join(ARCHIVE_DIR, 'auction-' + day + '.json');
  if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, 'utf8'));
  const d = lastBuild.data || await buildEtfops(state).catch(() => null);
  const cand = [];
  for (const r of d?.short || []) if (!cand.includes(r.code)) cand.push(r.code);
  for (const t of T0_POOL.slice(0, 3)) if (!cand.includes(t.code)) cand.push(t.code);
  if (cand.length < 3) return null;
  const quotes = await getQuotes(cand).catch(() => []);
  const rows = (quotes || [])
    .map((q) => ({ code: q.code, name: q.name || q.code, gap: q.pct, volRatio: q.volRatio ?? null, price: q.price }))
    .filter((r) => r.gap != null)
    .sort((a, b) => ((b.gap || 0) * 0.7 + (b.volRatio || 1) * 0.3) - ((a.gap || 0) * 0.7 + (a.volRatio || 1) * 0.3))
    .slice(0, 3);
  if (rows.length < 2) return null;
  const planOf = (gap) => gap > 2 ? '高开不追，等回踩分时均价线出现低吸买再接'
    : gap >= 0.3 ? '顺势参与，突破买/低吸买信号执行'
    : '低开只做回踩低吸或放弃';
  const out = { day, rows: rows.map((r, i) => ({ ...r, rank: i + 1, plan: planOf(r.gap) })), builtAt: Date.now() };
  fs.writeFileSync(f, JSON.stringify(out));
  if (auctionPushDay !== day) {
    auctionPushDay = day;
    pushEtf({
      title: '🎯 ETF竞价三剑客 · ' + rows.map((r) => r.name).join('/'),
      body: rows.map((r) => `${r.name} ${r.gap >= 0 ? '+' : ''}${r.gap}%${r.volRatio ? ' 量比' + r.volRatio : ''} → ${r.plan}`).join(' | '),
      priority: 'normal',
    }).catch(() => {});
  }
  return out;
}

export function watchToday() {
  try {
    const f = path.join(ARCHIVE_DIR, 'watch-' + shDay() + '.json');
    if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, 'utf8'));
    const files = fs.readdirSync(ARCHIVE_DIR).filter((x) => /^watch-\d{8}\.json$/.test(x)).sort();
    return files.length ? JSON.parse(fs.readFileSync(path.join(ARCHIVE_DIR, files.at(-1)), 'utf8')) : null;
  } catch { return null; }
}
export function auctionToday() {
  try {
    const f = path.join(ARCHIVE_DIR, 'auction-' + shDay() + '.json');
    if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, 'utf8'));
    const files = fs.readdirSync(ARCHIVE_DIR).filter((x) => /^auction-\d{8}\.json$/.test(x)).sort();
    return files.length ? JSON.parse(fs.readFileSync(path.join(ARCHIVE_DIR, files.at(-1)), 'utf8')) : null;
  } catch { return null; }
}

// 长线计算抽成惰性段（复用 buildEtfops 内部数据管线，简化：长线池独立扫描）
function longRowsArchive() {
  return stateLong.slice(0, 10).map((r) => ({ code: r.code, name: r.name, kind: 'long', signal: '低估分批', price: r.price, score: r.score }));
}
function longRowsOut() {
  return stateLong.slice(0, 10);
}
let stateLong = [];

// 重构：buildEtfops 内长线段改为填充 stateLong（统一复用 260 根前复权日K + 溢价过滤）
export async function scanLong(qdiiPrem = {}) {
  const pool = new Map();
  for (const m of DIR_ETF_MAP) for (const e of m.etfs) if (!pool.has(e.code)) pool.set(e.code, e.name);
  for (const t of T0_POOL) if (!pool.has(t.code)) pool.set(t.code, t.name);
  const djCache = getDanjuan();
  const djMap = new Map((djCache.items || []).map((x) => [x.name, x]));
  const codes = [...pool.keys()];
  const arr = await mapLimit(codes, 4, (c) => etfDailyQfq(c, 260).catch(() => null));
  const out = [];
  for (let i = 0; i < codes.length; i++) {
    const bars = arr[i];
    if (!bars || bars.length < 25) continue;
    const name = pool.get(codes[i]);
    const dj = (DJ_NAME_MAP[codes[i]] && djMap.get(DJ_NAME_MAP[codes[i]])) || null;
    const t = techScore(bars, dj, qdiiPrem[codes[i]] ?? null);
    if (!t || !t.suggestion) continue;
    out.push({ code: codes[i], name, ...t, price: bars.at(-1).close });
  }
  out.sort((a, b) => (b.doubleOk ? 1 : 0) - (a.doubleOk ? 1 : 0) || (b.stabilized ? 1 : 0) - (a.stabilized ? 1 : 0) || b.score - a.score);
  stateLong = out;
  return out;
}

// ── 自选盯盘 · 竞价可买判定（2026-11-10 用户：自选票竞价若可买推送提醒）──
// 时点：auction_end（9:25-9:30 竞价定稿）评估一次/天。判定口径 = 复盘页作战卡竞价情景的同款规则：
//   连板票：高开2~5%+量比>3+金额>2000万=竞价直买；5~7%+量比>3=强一致加码；低开=放弃
//   非连板：高开≥2% 放量=突破参与；平开=等9:40站均价线；低开≤2%=等MA5企稳低吸；低开>2%=不看
let watchAuctionDay = '';
export async function buildWatchAuctionAlert(state) {
  const day = shDay();
  if (watchAuctionDay === day) return null;
  const phase = state?.tick?.phase || '';
  if (phase !== 'auction_end') return null;
  const picks = (getUser()?.picks || []).filter((c) => /^\d{6}$/.test(c));
  if (!picks.length) return null;
  watchAuctionDay = day;
  const [plans, quotes] = await Promise.all([
    buildPlansWithTimeout(picks, state).catch(() => []),
    getQuotes(picks).catch(() => []),
  ]);
  const pMap = new Map((plans || []).map((p) => [p.code, p]));
  const qMap = new Map((quotes || []).map((q) => [q.code, q]));
  const rows = [];
  for (const code of picks) {
    const p = pMap.get(code);
    const q = qMap.get(code);
    if (!p) continue;
    const gap = q?.pct ?? null;
    const vr = q?.volRatio ?? null;
    const amt = q?.amount ?? null;
    const lianban = p.lianban || 0;
    let verdict = '观望', act = '';
    if (lianban) {
      if (gap > 7) { verdict = '放弃'; act = '一字/超高开买不进，不挂单'; }
      else if (gap >= 5) { verdict = vr > 3 ? '✓ 强一致加码' : '观望'; act = vr > 3 ? '竞价量比>3，开盘持仓/加码' : '强一致持有为主，不追价'; }
      else if (gap >= 2) { verdict = (vr > 3 && amt > 2000e4) ? '✓ 竞价直买' : '观望'; act = (vr > 3 && amt > 2000e4) ? '弱转强确认：量比+金额达标，开盘直接参与' : '量比不足，等 9:40 站上分时均价线再上'; }
      else if (gap >= 0) { verdict = '观望'; act = '不及预期：开盘观察承接 10 分钟'; }
      else { verdict = '放弃'; act = '低开强转弱，当日放弃接力'; }
    } else {
      if (gap >= 2) { verdict = '✓ 突破参与'; act = '放量半路参与，跌破分时均价线止损'; }
      else if (Math.abs(gap) <= 1) { verdict = '观望'; act = '9:40 前不预测：放量上攻站上分时均价线再跟'; }
      else if (gap >= -2) { verdict = '低吸'; act = `等回踩 MA5(${p.ma5 || '-'}) 缩量企稳（不创分时新低）低吸；破 MA10 放弃`; }
      else { verdict = '放弃'; act = '弱势当日不看'; }
    }
    rows.push({ code, name: p.name || code, gap: gap != null ? +gap.toFixed(2) : null, volRatio: vr, amountYi: amt != null ? +(amt / 1e8).toFixed(2) : null, verdict, act, stop: p.stop || '', position: p.position || '' });
  }
  const buyable = rows.filter((r) => r.verdict.includes('✓'));
  const out = { day, rows, buyableCount: buyable.length, generatedAt: Date.now() };
  try { fs.mkdirSync(ARCHIVE_DIR, { recursive: true }); fs.writeFileSync(path.join(ARCHIVE_DIR, 'watch-auction-' + day + '.json'), JSON.stringify(out)); } catch { /* 忽略 */ }
  if (buyable.length) {
    pushEtf({
      title: '⚔️ 自选竞价可买 ' + buyable.length + ' 只 · ' + buyable.map((r) => r.name).slice(0, 2).join('/'),
      body: rows.map((r) => `${r.name} ${r.gap >= 0 ? '+' : ''}${r.gap}% → ${r.verdict}`).join(' | ')
        + ' · 按作战卡执行，注意止损',
      priority: 'normal',
    }).catch(() => {});
  }
  return out;
}