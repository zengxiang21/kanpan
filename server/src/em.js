// 数据源层：东财(主) + 新浪/腾讯(备) 三源容灾，带熔断与自动恢复
// 东财 push2 被风控临时封禁时自动切换备源，每 10 分钟探测一次恢复情况
// 连接池治理：大池+短保活，杜绝 CLOSE_WAIT 死连接堆积导致的全部请求挂起
import { Agent, setGlobalDispatcher } from 'undici';
import { execFile } from 'node:child_process';
setGlobalDispatcher(new Agent({ connections: 256, pipelining: 1, keepAliveTimeout: 30_000, keepAliveMaxTimeout: 60_000, headersTimeout: 12000, bodyTimeout: 12000 }));

const HEADERS_EM = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36',
  Referer: 'https://quote.eastmoney.com/',
};
const HEADERS_SINA = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36',
  Referer: 'https://finance.sina.com.cn/',
};


// ---------- push2 主机故障转移（2026-11-20：push2 连续 6h+ 失联，push2delay 同 API 可用） ----------
// delay 集群同 API 契约；A 股盘中实时性实测与 push2 一致（行情快照逐秒对齐）。10 分钟回探一次主源。
let P2_PIN = null;           // 'push2' | 'push2delay'，None=未定
let P2_RECHECK = 0;          // 主源回探时间戳
export function p2Url(pathAndQuery) {
  if (P2_PIN == null) P2_PIN = 'push2';
  return `https://${P2_PIN}.eastmoney.com${pathAndQuery}`;
}
async function fetchJSONP2(fullUrl, headers, timeoutMs = 8000) {
  if (Date.now() - P2_RECHECK > 10 * 60_000 && P2_PIN === 'push2delay') {
    P2_PIN = 'push2'; // 定期回探主源（可能已恢复）
  }
  const withHost = () => fullUrl.replace('push2.eastmoney.com', `${P2_PIN}.eastmoney.com`);
  try {
    const r = await fetchJSON(withHost(), headers, timeoutMs);
    P2_RECHECK = Date.now();
    return r;
  } catch (e) {
    if (P2_PIN === 'push2delay') throw e; // 备源也挂
    console.warn('[p2] push2 失联 → 切 push2delay：', e.message);
    P2_PIN = 'push2delay';
    P2_RECHECK = Date.now();
    return fetchJSON(withHost(), headers, timeoutMs);
  }
}

async function fetchText(url, headers, timeoutMs = 8000) {
  let lastErr;
  for (let i = 0; i < 2; i++) {
    try {
      const r = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.text();
    } catch (e) {
      lastErr = e;
      await new Promise((res) => setTimeout(res, 400));
    }
  }
  throw lastErr;
}

const fetchJSON = async (url, headers, t = 8000) => JSON.parse(await fetchText(url, headers, t));
export const fetchGBK = async (url, headers, t = 8000) => new TextDecoder('gbk').decode(await (await fetch(url, { headers, signal: AbortSignal.timeout(t) })).arrayBuffer());

// ---------- 源健康：东财失败 2 次即熔断 10 分钟 ----------
const health = { emDownUntil: 0, emFails: 0, emLastError: null, lastEmOkAt: null };
export function sourceStatus() {
  return {
    emBlocked: Date.now() < health.emDownUntil,
    emLastError: health.emLastError,
    lastEmOkAt: health.lastEmOkAt,
  };
}
function markEmOk() {
  health.emFails = 0;
  health.lastEmOkAt = Date.now();
  // 2026-11-12 修：恢复成功后必须清掉错误信息，否则 /api/health 会永久残留
  // 第一次失败的 emLastError（实测：数据已正常返回，health 却一直显示 UND_ERR_SOCKET，
  // 排查数据源问题时这个字段会骗人）。emBlocked 由熔断窗口独立决定，不受影响。
  health.emLastError = null;
}
function markEmDown(e) {
  health.emFails++;
  health.emLastError = e.cause?.code || e.message;
  if (health.emFails >= 2) {
    health.emDownUntil = Date.now() + 10 * 60_000;
    health.emFails = 0;
    console.warn('[source] 东财 push2 熔断 10 分钟 →', health.emLastError);
  }
}

async function withEm(tag, primary, fallback) {
  if (Date.now() >= health.emDownUntil) {
    try {
      const r = await primary();
      markEmOk();
      return { data: r, degraded: false };
    } catch (e) {
      markEmDown(e);
    }
  }
  const fb = await fallback();
  return { data: fb, degraded: true };
}

// ---------- 沪深主板+创业板+科创板（东财 fs 语法） ----------
export const A_SHARES_FS = 'm:0+t:6,m:0+t:80,m:1+t:2,m:1+t:23';

// ================= 指数 =================
async function emIndices() {
  const url =
    p2Url('/api/qt/ulist.np/get?fltt=2&secids=1.000001,0.399001,0.399006,1.000688') +
    '&fields=f2,f3,f4,f6,f12,f14,f104,f105,f106';
  const d = await fetchJSONP2(url, HEADERS_EM);
  const diff = d?.data?.diff || [];
  if (!diff.length) throw new Error('东财指数空响应（软封禁）');
  return diff.map((x) => ({
    code: x.f12, name: x.f14, price: x.f2, pct: x.f3, change: x.f4,
    amount: x.f6, advancers: x.f104, decliners: x.f105, flat: x.f106,
  }));
}

// 新浪指数（无涨跌家数，用 null 占位，由全市场扫描补齐）
const SINA_INDEX_LIST = 's_sh000001,s_sz399001,s_sz399006,s_sh000688';
async function sinaIndices() {
  const txt = await fetchGBK(`https://hq.sinajs.cn/list=${SINA_INDEX_LIST}`, HEADERS_SINA);
  const out = [];
  for (const m of txt.matchAll(/hq_str_(s_\w+)="([^"]*)"/g)) {
    const f = m[2].split(',');
    if (f.length < 6) continue;
    const code = m[1].replace(/^s_/, '').slice(2);
    out.push({
      code,
      name: f[0],
      price: parseFloat(f[1]),
      change: parseFloat(f[2]),
      pct: parseFloat(f[3]),
      volume: parseFloat(f[4]),
      amount: parseFloat(f[5]) * 1e4,
      advancers: null, decliners: null, flat: null,
    });
  }
  return out;
}

export async function getIndices() {
  return withEm('indices', emIndices, sinaIndices);
}

// ================= 排行榜 =================
async function emRank(fid, pz = 50) {
  const url =
    p2Url(`/api/qt/clist/get?pn=1&pz=${pz}&po=1&np=1&fltt=2&invt=2&fid=${fid}`) +
    `&fs=${A_SHARES_FS}&fields=f2,f3,f5,f6,f8,f10,f12,f14,f15,f16,f18,f21,f100`;
  const d = await fetchJSONP2(url, HEADERS_EM);
  const diff = d?.data?.diff || [];
  if (!diff.length) throw new Error('东财榜单空响应（软封禁）');
  return diff.map((x) => ({
    code: x.f12, name: x.f14, price: x.f2, pct: x.f3, volume: Number.isFinite(x.f5) ? x.f5 * 100 : null, amount: x.f6,
    turnover: x.f8, volRatio: x.f10, high: x.f15, low: x.f16, prevClose: x.f18,
    floatCap: x.f21, industry: x.f100,
  }));
}

// 新浪备源：按 changepercent / amount 排序（无量比字段，量比榜降级为换手榜）
const SINA_SORT = { f3: { sort: 'changepercent', key: 'pct' }, f10: { sort: 'turnoverratio', key: 'turnover' }, f6: { sort: 'amount', key: 'amount' } };
const isBJ = (code) => /^(8|4|92)/.test(String(code));

async function sinaRank(fid, pz = 50) {
  const cfg = SINA_SORT[fid];
  const txt = await fetchText(
    `https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeData` +
      `?page=1&num=80&sort=${cfg.sort}&asc=0&node=hs_a&symbol=&_s_r_a=page`,
    HEADERS_SINA
  );
  let rows;
  try {
    rows = JSON.parse(txt) || [];
  } catch {
    rows = [];
  }
  if (!rows.length) {
    console.warn(`[sinaRank:${fid}] 空响应 len=${txt.length} head=`, txt.slice(0, 100));
    return [];
  }
  return rows
    .filter((x) => !isBJ(x.code))
    .map((x) => ({
      code: x.code, name: x.name, price: parseFloat(x.trade), pct: parseFloat(x.changepercent),
      volume: parseFloat(x.volume), amount: parseFloat(x.amount),
      turnover: parseFloat(x.turnoverratio), volRatio: null,
      high: parseFloat(x.high), low: parseFloat(x.low), prevClose: parseFloat(x.settlement),
      floatCap: parseFloat(x.nmc) * 1e4, industry: null,
      isST: /ST/i.test(x.name || ''),
    }))
    .sort((a, b) => (b[cfg.key] || -1e9) - (a[cfg.key] || -1e9))
    .slice(0, pz);
}

// fid='f10' 在备源下降级为换手榜
export async function getRank(fid, pz = 50) {
  const r = await withEm('rank:' + fid, () => emRank(fid, pz), () => sinaRank(fid, pz));
  return { data: r.data, degraded: r.degraded && fid === 'f10' };
}

// ================= 自选股快照 =================
export function codeToSecid(code) {
  const c = String(code).trim();
  // 6/9 为沪市股票，5 为沪市基金/ETF；其余（0/3/1）为深市。
  return /^(6|9|5)/.test(c) ? `1.${c}` : `0.${c}`;
}

async function emQuotes(codes) {
  const url =
    p2Url(`/api/qt/ulist.np/get?fltt=2&secids=${codes.map(codeToSecid).join(',')}`) +
    '&fields=f2,f3,f4,f5,f6,f8,f10,f12,f14,f15,f16,f17,f18,f21,f100';
  const d = await fetchJSONP2(url, HEADERS_EM);
  const diff = d?.data?.diff || [];
  if (!diff.length) throw new Error('东财快照空响应（软封禁）');
  return diff.map((x) => ({
    code: x.f12, name: x.f14, price: x.f2, pct: x.f3, change: x.f4,
    volume: Number.isFinite(x.f5) ? x.f5 * 100 : null, amount: x.f6,
    turnover: x.f8, volRatio: x.f10, high: x.f15, low: x.f16,
    open: Number.isFinite(x.f17) ? x.f17 : null, prevClose: x.f18,
    floatCap: x.f21, industry: x.f100,
  }));
}

// 腾讯备源（含量比[49]，无行业字段）
async function tencentQuotes(codes) {
  const q = codes
    .map((c) => String(c).trim())
    .filter((c) => /^(0|3|5|6|9)/.test(c))
    .map((c) => (/^(5|6|9)/.test(c) ? 'sh' : 'sz') + c)
    .join(',');
  if (!q) return codes.map((c) => ({ code: c, name: c, price: null }));
  const txt = await fetchGBK(`https://qt.gtimg.cn/q=${q}`);
  const byCode = new Map();
  for (const m of txt.matchAll(/v_(?:s_)?(sh|sz|bj)?(\d{6})="([^"]*)"/g)) {
    const f = m[3].split('~');
    if (f.length < 50) continue;
    byCode.set(m[2], {
      code: m[2], name: f[1], price: parseFloat(f[3]), change: parseFloat(f[31]),
      pct: parseFloat(f[32]), volume: parseFloat(f[36]) * 100, amount: parseFloat(f[37]) * 1e4,
      turnover: parseFloat(f[38]), volRatio: parseFloat(f[49]),
      open: parseFloat(f[5]), high: parseFloat(f[33]), low: parseFloat(f[34]), prevClose: parseFloat(f[4]),
      floatCap: parseFloat(f[44]) * 1e8, industry: null,
    });
  }
  return codes.map((c) => byCode.get(String(c).trim()) || { code: String(c), name: String(c), price: null });
}

export async function getQuotes(codes) {
  if (!codes.length) return [];
  const r = await withEm('quotes', () => emQuotes(codes), () => tencentQuotes(codes));
  // 停牌股归一（2026-11-17 修）：上游对停牌返回 price=0/high=0/low=0 但 prevClose 有效
  // （实测 605255 天普股份停牌日：新浪全零 + prevClose 73.82）——原样下发会让全站 46 处
  // 「现价」显示 0.00(0.00%)，看着像暴跌。回填昨收 + 0% + suspended 标记（前端可徽标停牌）。
  // sweep 侧本就跳过 price===0 的停牌股（marketBreadth），不受影响。
  return r.data.map((q) => {
    const hasPrice = q.price != null && q.price > 0;
    if (hasPrice || !(q.prevClose > 0)) return q;
    return {
      ...q, price: q.prevClose, pct: 0, change: 0,
      high: q.prevClose, low: q.prevClose, open: q.prevClose,
      volume: 0, amount: 0, suspended: true,
    };
  });
}


// 知名游资/活跃营业部名单（人工整理；席位风格会随时间变化，仅供参考）
// 席位名归一：东财全称"XX证券股份有限公司YY营业部"与简称"XX证券YY"都能对上 KNOWN_SEATS 的短键
export function normSeat(name) {
  return String(name || '').replace(/(股份|有限责任)?有限公司/g, '');
}
export function knownSeatOf(name) {
  const n = normSeat(name);
  return KNOWN_SEATS.find((k) => n.includes(k.match)) || null;
}

export const KNOWN_SEATS = [
  { match: '拉萨团结路', label: '拉萨天团', style: '散户/量化' },
  { match: '拉萨东环路', label: '拉萨天团', style: '散户/量化' },
  { match: '华鑫证券上海分公司', label: '量化席位', style: '量化' },
  { match: '中金公司上海分公司', label: '中金上海', style: '机构/量化' },
  { match: '桑田路', label: '桑田路', style: '敢死队' },
  { match: '上塘路', label: '上塘路', style: '杭州游资' },
  { match: '杭州延安路', label: '杭州延安路', style: '老牌游资' },
  { match: '银河绍兴', label: '绍兴帮', style: '敢死队' },
  { match: '浙商绍兴', label: '绍兴帮', style: '敢死队' },
  { match: '厦禾路', label: '厦门帮', style: '敢死队' },
  { match: '深南东路', label: '深南东路', style: '深圳游资' },
  { match: '太平南路', label: '南京太平南', style: '游资' },
  { match: '高盛高华证券上海浦东', label: '高盛高华', style: '外资' },
  { match: '高盛(中国)证券', label: '高盛中国', style: '外资' },
  { match: '摩根大通证券', label: '摩根大通', style: '外资' },
  { match: '国泰海通上海分公司', label: '国泰海通总部', style: '机构/量化' },
  { match: '开源证券西安', label: '开源西安', style: '活跃席位' },
  { match: '龙井路', label: '龙井路', style: '杭州游资' },
];

/** 营业部榜单：近一月/近三月净买入 TOP（RPT_BILLBOARD_OPERATEDEPT） */
export async function getHotMoney(cycle = '01') {
  const url = 'https://datacenter-web.eastmoney.com/api/data/v1/get'
    + '?reportName=RPT_BILLBOARD_OPERATEDEPT&columns=ALL'
    + '&pageNumber=1&pageSize=500&sortColumns=NET_BUY_AMT&sortTypes=-1'
    + '&filter=(STATISTICSCYCLE%3D%22' + cycle + '%22)';
  const d = await fetchJSON(url, HEADERS_EM);
  const rows = d?.result?.data || [];
  if (!rows.length) throw new Error('东财营业部榜空响应');
  // 通道/汇总类不是游资席位，剔除
  const skip = /股通专用|投资者分类|机构专用|沪深300/;
  const bySeat = new Map();
  const bySeatStock = new Map();
  for (const r of rows) {
    const seatName = r.ORG_NAME_ABBR || r.ORG_NAME || '';
    if (skip.test(seatName)) continue;
    const key = r.OPERATEDEPT_CODE || seatName;
    if (!bySeat.has(key)) {
      const knownHit = knownSeatOf((r.ORG_NAME || '') + ' ' + seatName);
      bySeat.set(key, {
        seat: seatName,
        known: knownHit ? knownHit.label : null,
        style: knownHit ? knownHit.style : null,
        netBuy: 0, buy: 0, sell: 0, onListTimes: 0, stocks: [],
      });
      bySeatStock.set(key, new Map());
    }
    const g = bySeat.get(key);
    g.netBuy += r.NET_BUY_AMT || 0;
    g.buy += r.ACT_BUY || 0;
    g.sell += r.ACT_SELL || 0;
    g.onListTimes += r.ONLIST_TIMES || 0;
    // 同一席位同一股票可能多行，按股票聚合
    const sm = bySeatStock.get(key);
    const prev = sm.get(r.SECURITY_CODE) || { code: r.SECURITY_CODE, name: r.SECURITY_NAME_ABBR, netBuy: 0 };
    prev.netBuy += r.NET_BUY_AMT || 0;
    sm.set(r.SECURITY_CODE, prev);
  }
  for (const [key, g] of bySeat) {
    g.stocks = [...bySeatStock.get(key).values()].sort((x, y) => y.netBuy - x.netBuy).slice(0, 5);
  }
  const list = [...bySeat.values()].sort((a, b) => b.netBuy - a.netBuy).slice(0, 30);
  for (const g of list) { g.netBuy = +(g.netBuy / 1e8).toFixed(2); g.buy = +(g.buy / 1e8).toFixed(2); g.sell = +(g.sell / 1e8).toFixed(2); }
  return { cycleName: cycle === '01' ? '近一月' : cycle === '03' ? '近三月' : '近一年', seats: list };
}

// ================= 全市场扫描（新浪分页，约 70 页；供涨跌家数与后续形态扫描用） =================
export async function sinaFullSweep(onProgress) {
  const DEADLINE = process.hrtime.bigint() + 90_000_000_000n; // 总时限：超时返回已抓部分（部分数据也够用）
  const countTxt = await fetchText(
    'https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeStockCount?node=hs_a',
    HEADERS_SINA
  );
  const total = parseInt(String(countTxt).replace(/[^0-9]/g, ''), 10) || 5300;
  const pages = Math.ceil(total / 80);
  const rows = [];
  const CONC = 4;
  for (let p = 1; p <= pages; p += CONC) {
    const chunk = [];
    for (let k = p; k < p + CONC && k <= pages; k++) chunk.push(k);
    const batches = await Promise.all(
      chunk.map(async (pageNo) => {
        try {
          const txt = await fetchText(
            `https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeData` +
              `?page=${pageNo}&num=80&sort=changepercent&asc=0&node=hs_a&symbol=&_s_r_a=page`,
            HEADERS_SINA
          );
          return JSON.parse(txt) || [];
        } catch {
          return null;
        }
      })
    );
    let anyValid = false;
    for (const batch of batches) {
      if (!batch || !batch.length) continue;
      anyValid = true;
      for (const x of batch) {
        if (isBJ(x.code)) continue;
        // 2026-11-20 修：竞价期 sina changepercent 恒 0（11-05 实测踩坑）→ 撮合价/昨收现算真实竞价涨幅
        // （push2 停服期间竞价窗回退到本源时，pct 不再是全 0，竞价雷达/存档/一进二不再空转）
        const _t = parseFloat(x.trade), _s = parseFloat(x.settlement);
        let _pct = parseFloat(x.changepercent);
        if ((!Number.isFinite(_pct) || _pct === 0) && Number.isFinite(_t) && Number.isFinite(_s) && _s > 0) {
          _pct = +((_t / _s - 1) * 100).toFixed(2);
        }
        rows.push({
          code: x.code, name: x.name, price: _t, pct: _pct,
          open: parseFloat(x.open), high: parseFloat(x.high), low: parseFloat(x.low),
          prevClose: _s, volume: parseFloat(x.volume), amount: parseFloat(x.amount),
          turnover: parseFloat(x.turnoverratio), floatCap: parseFloat(x.nmc) * 1e4, isST: /ST/i.test(x.name || ''),
        });
      }
    }
    if (!anyValid) break;
    onProgress?.(Math.min(p + CONC - 1, pages), pages);
    if (process.hrtime.bigint() > DEADLINE) { console.warn('[sweep] 90秒时限到，返回部分数据 ' + rows.length + ' 只'); break; }
    await new Promise((res) => setTimeout(res, 100));
  }
  return { rows, ...marketBreadth(rows), updatedAt: Date.now() };
}

// 涨跌家数/成交额宽度；advAmount/decAmount：上涨/下跌成交额，供 ARMS（TRIN 市场宽度）使用
function marketBreadth(rows) {
  let advancers = 0, decliners = 0, flat = 0, amount = 0, advAmount = 0, decAmount = 0;
  for (const r of rows) {
    if (!Number.isFinite(r.pct) || r.price === 0) continue; // 停牌
    if (r.pct > 0) {
      advancers++;
      if (Number.isFinite(r.amount)) advAmount += r.amount;
    } else if (r.pct < 0) {
      decliners++;
      if (Number.isFinite(r.amount)) decAmount += r.amount;
    } else flat++;
    if (Number.isFinite(r.amount)) amount += r.amount;
  }
  return { total: rows.length, advancers, decliners, flat, amount, advAmount, decAmount };
}

// ================= 全市场快照（东财 clist 版，集合竞价窗专用） =================
// 为什么需要它：新浪 getHQNodeData 在 9:05-9:25（盘前重置→集合竞价）changepercent 恒为 0
// （2026-11-05 决策日志实证：9:19/9:24 昨日涨停股溢价全部为 0，竞价雷达整个竞价窗口空转，
// 9:24 还把 0 候选写进存档 → 9:25 冻结后整页看不到竞价雷达）。
// 东财 clist 9:15 起就带真实撮合价 f2 / 撮合涨幅 f3 / 撮合金额 f6；按代码 f12 排序保证翻页稳定。
// 注意：f5 量单位是手，×100 对齐新浪/历史日线的股口径，竞价量强度（量/5日均量）才正确。
const EM_SWEEP_FIELDS = 'f2,f3,f5,f6,f8,f10,f12,f14,f15,f16,f17,f18,f21,f100';
export async function emFullSweep(onProgress) {
  const DEADLINE = process.hrtime.bigint() + 90_000_000_000n; // 总时限：超时返回已抓部分（部分数据也够用）
  const rows = [];
  let total = 0;
  for (let p = 1; p <= 80; p++) {
    let diff = null;
    try {
      const d = await fetchJSONP2(
        p2Url(`/api/qt/clist/get?pn=${p}&pz=100&po=0&np=1&fltt=2&invt=2&fid=f12`) +
          `&fs=${A_SHARES_FS}&fields=${EM_SWEEP_FIELDS}`,
        HEADERS_EM
      );
      diff = d?.data?.diff || null;
      if (p === 1) total = d?.data?.total || 0;
    } catch { /* 单页失败用已抓部分继续（翻页失败比整体失败好） */ }
    if (!diff || !diff.length) break;
    const num = (v) => (Number.isFinite(v) ? v : 0);
    for (const x of diff) {
      if (!x.f12 || !Number.isFinite(x.f2) || !Number.isFinite(x.f3)) continue; // 停牌/无效行
      if (/^(4|8|92)/.test(String(x.f12))) continue; // 北交所，与新浪 hs_a 口径对齐
      rows.push({
        code: String(x.f12), name: x.f14, price: x.f2, pct: x.f3,
        open: num(x.f17), high: num(x.f15), low: num(x.f16),
        prevClose: num(x.f18), volume: num(x.f5) * 100, amount: num(x.f6),
        turnover: num(x.f8), volRatio: Number.isFinite(x.f10) ? x.f10 : null, floatCap: num(x.f21), isST: /ST/i.test(x.f14 || ''),
        // 2026-11-19 修：补 f100 行业——此前缺字段，尾盘选股 cool 档按行业 Top6 过滤时
        // `ind=''` 永不在 Top6 → 连续 cool 日产出 0 候选、存档断流（11-13~11-18）
        industry: x.f100 || null,
      });
    }
    onProgress?.(p, Math.ceil((total || 5300) / 100));
    if (total && rows.length >= total) break;
    if (process.hrtime.bigint() > DEADLINE) { console.warn('[sweep] 东财90秒时限到，返回部分数据 ' + rows.length + ' 只'); break; }
    await new Promise((res) => setTimeout(res, 120));
  }
  if (rows.length < 1000) throw new Error('东财全市场抓取不足 rows=' + rows.length);
  return { rows, ...marketBreadth(rows), updatedAt: Date.now() };
}

// ================= 涨停/炸板/跌停池（push2ex，独立主机，当前不受 push2 封禁影响） =================
const POOL_UT = '7eea3edcaed734bea9cbfc24409ed989';

function poolUrl(kind, date) {
  return (
    `https://push2ex.eastmoney.com/getTopic${kind}Pool?ut=${POOL_UT}&dpt=wz.ztzt` +
    `&Pageindex=0&pagesize=1000&sort=fbt%3Aasc&date=${date}`
  );
}

function sealTime(t) {
  if (t === undefined || t === null) return null;
  const s = String(t).padStart(6, '0');
  return `${s.slice(0, 2)}:${s.slice(2, 4)}:${s.slice(4, 6)}`;
}

function mapPool(p) {
  return {
    code: String(p.c), name: p.n,
    price: typeof p.p === 'number' ? p.p / 1000 : null,
    pct: p.zdp ?? null, amount: p.amount ?? null, floatCap: p.ltsz ?? null,
    turnover: p.hs ?? null, sealFund: p.fund ?? null,
    firstSeal: sealTime(p.fbt), lastSeal: sealTime(p.lbt),
    zhaCount: p.zbc ?? 0, lianban: p.lbc ?? null, industry: p.hybk ?? null,
  };
}

export async function getPool(kind, date) {
  const d = await fetchJSON(poolUrl(kind, date), HEADERS_EM);
  return (d?.data?.pool || []).map(mapPool);
}

// 游资龙虎榜详情（2026-11-07）：个股榜 + 买卖营业部明细 + 知名游资标记 + 规则点评。
// 数据源：东财数据中心（独立域名）。date=YYYYMMDD，历史日期可回看多年。
export async function fetchLhbDetail(date) {
  const iso = date.slice(0, 4) + '-' + date.slice(4, 6) + '-' + date.slice(6, 8);
  const dc = (report, columns, ps, page) => 'https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=' + report + '&columns=' + columns + '&filter=' + encodeURIComponent("(TRADE_DATE='" + iso + "')") + '&pageSize=' + ps + '&pageNumber=' + page + '&source=WEB';
  // 1) 个股榜
  const listTxt = await fetchText(dc('RPT_DAILYBILLBOARD_DETAILS', 'SECURITY_CODE,SECURITY_NAME_ABBR,CHANGE_RATE,EXPLANATION,BILLBOARD_NET_AMT,BILLBOARD_BUY_AMT', 300, 1), HEADERS_EM, 15000);
  const stocks = (JSON.parse(listTxt)?.result?.data || []).map((x) => ({
    code: String(x.SECURITY_CODE), name: x.SECURITY_NAME_ABBR,
    pct: x.CHANGE_RATE != null ? +x.CHANGE_RATE : null,
    reason: x.EXPLANATION || '',
    netBuy: x.BILLBOARD_NET_AMT ?? 0, buy: x.BILLBOARD_BUY_AMT ?? 0,
  }));
  // 2) 买入/卖出营业部明细（翻页，上限 8 页/侧 = 4000 条）
  const seatRows = [];
  for (const [report, side] of [['RPT_BILLBOARD_DAILYDETAILSBUY', 'buy'], ['RPT_BILLBOARD_DAILYDETAILSSELL', 'sell']]) {
    let page = 1, pages = 1;
    do {
      let rows = [];
      try {
        const d = JSON.parse(await fetchText(dc(report, 'SECURITY_CODE,OPERATEDEPT_NAME,BUY,SELL,NET', 500, page), HEADERS_EM, 15000));
        rows = d?.result?.data || [];
        pages = d?.result?.pages || 1;
      } catch { break; }
      for (const r of rows) seatRows.push({ code: String(r.SECURITY_CODE), side, seat: r.OPERATEDEPT_NAME || '', buy: r.BUY ?? 0, sell: r.SELL ?? 0 });
      page++;
      if (page > 8) break;
      await new Promise((r2) => setTimeout(r2, 200));
    } while (page <= pages);
  }
  // 3) 按股票分组 + 知名游资匹配
  const byStock = new Map();
  for (const r of seatRows) {
    if (!byStock.has(r.code)) byStock.set(r.code, { buy: [], sell: [] });
    const known = KNOWN_SEATS.find((k) => (r.seat || '').includes(k.match));
    byStock.get(r.code)[r.side].push({ seat: r.seat, amount: r.side === 'buy' ? r.buy : r.sell, known: known ? known.label : null });
  }
  // 4) 游资聚合（当日净买 Top3）
  const seatAgg = new Map();
  for (const r of seatRows) {
    const known = KNOWN_SEATS.find((k) => (r.seat || '').includes(k.match));
    if (!known) continue;
    const cur = seatAgg.get(known.label) || { label: known.label, stocks: new Set(), net: 0 };
    cur.stocks.add(r.code);
    cur.net += r.side === 'buy' ? r.buy : -r.sell;
    seatAgg.set(known.label, cur);
  }
  const topSeats = [...seatAgg.values()].map((v) => ({ label: v.label, stocks: v.stocks.size, net: +(v.net / 1e8).toFixed(2) })).sort((a, b) => Math.abs(b.net) - Math.abs(a.net)).slice(0, 3);
  // 5) 每股：席位明细 + famous + 规则点评
  for (const st of stocks) {
    const g = byStock.get(st.code);
    st.seatsBuy = (g?.buy || []).sort((a, b) => b.amount - a.amount).slice(0, 5);
    st.seatsSell = (g?.sell || []).sort((a, b) => b.amount - a.amount).slice(0, 5);
    st.famous = [...new Set([...(g?.buy || []), ...(g?.sell || [])].map((x) => x.known).filter(Boolean))];
    const netYi = Math.abs(st.netBuy / 1e8).toFixed(2);
    const fam = st.famous.length ? st.famous.slice(0, 2).join('、') : null;
    if (fam) st.comment = fam + ' 上榜，龙虎榜净' + (st.netBuy >= 0 ? '买' : '卖') + ' ' + netYi + ' 亿，' + (st.netBuy >= 0 ? '资金承接明显，明日关注分歧与兑现节奏' : '资金离场，明日回避追高');
    else if (st.netBuy >= 0) st.comment = '龙虎榜净买 ' + netYi + ' 亿（无知名游资），关注承接质量与板块联动';
    else st.comment = '龙虎榜净卖 ' + netYi + ' 亿（无知名游资），资金离场，回避';
  }
  stocks.sort((a, b) => b.buy - a.buy);
  const totalNet = stocks.reduce((s2, x) => s2 + x.netBuy, 0);
  return { date, savedAt: Date.now(), totals: { netBuy: +(totalNet / 1e8).toFixed(2), count: stocks.length, topSeats }, stocks };
}
// 涨停天梯历史归档（2026-11-07）：任意交易日从 push2ex 回溯涨停池+炸板池（支持多年历史）
export async function fetchZtPoolArchive(date) {
  const zt = await getPool('ZT', date).catch(() => []);
  const fzb = (kind) => 'https://push2ex.eastmoney.com/getTopic' + kind + 'Pool?ut=7eea3edcaed734bea9cbfc24409ed989&dpt=wz.ztzt&Pageindex=0&pagesize=1000&sort=fbt%3Aasc&date=' + date;
  let zb = [];
  try {
    const dz = JSON.parse(await fetchText(fzb('ZB'), HEADERS_EM, 10000));
    zb = (dz?.data?.pool || []).map((p) => ({ code: String(p.c), name: p.n, price: typeof p.p === 'number' ? p.p / 1000 : null, pct: p.zdp ?? null, zhaCount: p.zbc ?? 1, industry: p.hybk ?? null }));
  } catch { /* 炸板池可选 */ }
  if (!zt.length && !zb.length) return null;
  return { date, savedAt: Date.now(), zt, zb, prevDate: null };
}

// ================= 分时（腾讯 ifzq；累计量差分 + 均价线） =================
// 沪市前缀：6(股票)/9(B股)/5(场内基金ETF·LOF)/688(科创板含6) → 5 开头必须归沪市，
// 否则 510300 等ETF被错配 sz 前缀，腾讯返回 pv_none_match 空数据（2026-11-08 修复）
function txCode(code) {
  return (/^(5|6|9)/.test(code) ? 'sh' : 'sz') + code;
}

export async function getMinute(code) {
  // 2026-11-13 修：腾讯分时源 web.ifzq.gtimg.cn/appstock/app/minute/query 已返回
  // HTTP 501 + JS 反爬验证页（<!DOCTYPE html>...window.btoa），JSON.parse 直接炸，
  // 前端分时图全挂。改主源为新浪 1 分钟 K（CN_MarketDataService.getKLineData, scale=1），
  // 实测 HTTP 200 / JSON / 240 条；腾讯降为兜底（万一新浪挂了还能出图）。
  // 新浪字段：day="YYYY-MM-DD HH:MM:SS" / open,high,low,close / volume(每分钟独立量，非累计) / amount
  const rows = await minuteFromSina(code);
  if (rows.length) return buildMinute(code, rows, await prevCloseOf(code));
  // 新浪不可用 → 腾讯兜底（该源 2026-11-13 起返回 501 反爬页，正常不会走到）
  const tx = await minuteFromTx(code).catch(() => []);
  if (!tx.length) throw new Error('空分时');
  return buildMinute(code, tx, await prevCloseOf(code));
}

/** 新浪 1 分钟 K -> 分时点（price=close, vol=该分钟量, avg=累计成交额/累计量） */
async function minuteFromSina(code) {
  const sym = txCode(code);
  const url = `https://quotes.sina.cn/cn/api/json_v2.php/CN_MarketDataService.getKLineData?symbol=${sym}&scale=1&ma=no&datalen=240`;
  const d = JSON.parse(await fetchGBK(url, { Referer: 'https://finance.sina.com.cn/' }, 9000));
  if (!Array.isArray(d) || !d.length) return [];
  // 2026-11-13：datalen=240 会跨日（盘后取到昨天+今天两段），分时图只能画一个交易日。
  // 取「最后一条的日期」为当日，只保留当天的点；这样昨收虚线、量柱、均价位才对得上。
  const lastDay = String(d[d.length - 1]?.day || '').slice(0, 10);
  const sameDay = lastDay ? d.filter((b) => String(b.day || '').startsWith(lastDay)) : d;
  let cumVol = 0, cumAmt = 0;
  const out = [];
  for (const b of sameDay) {
    const price = parseFloat(b.close);
    if (!Number.isFinite(price) || price <= 0) continue;
    const vol = Math.max(0, Math.round(parseFloat(b.volume) || 0));
    const amt = parseFloat(b.amount) || 0;
    cumVol += vol;
    cumAmt += amt;
    const avg = cumVol > 0 ? +(cumAmt / cumVol).toFixed(3) : price;
    // 分时横轴只要 HH:MM；dt 保留完整时间戳，便于排查与「是否当日」判断
    out.push({ t: String(b.day || '').slice(11, 16) || null, dt: String(b.day || ''), price, vol, avg });
  }
  return out;
}

/** 腾讯分时源（兜底）：字段与旧版一致，保留以便新浪不可用时降级 */
async function minuteFromTx(code) {
  const c = txCode(code);
  const d = JSON.parse(await fetchGBK(`https://web.ifzq.gtimg.cn/appstock/app/minute/query?code=${c}`, {}, 9000));
  const node = d?.data?.[c];
  const rows = node?.data?.data || [];
  if (!rows.length) return [];
  let cumVol = 0, cumAmt = 0;
  const out = [];
  for (const r of rows) {
    const f = String(r).split(/\s+/);
    const t = f[0], price = parseFloat(f[1]);
    if (!Number.isFinite(price) || price <= 0) continue;
    const vol = Math.max(0, Math.round(parseFloat(f[2])));   // 累计(手)
    const amount = parseFloat(f[3]) || 0;
    const dVol = vol - cumVol;
    cumVol = vol;
    cumAmt += (price * dVol * 100);
    const avg = cumVol > 0 ? +(cumAmt / (cumVol * 100)).toFixed(2) : price;
    out.push({ t, dt: null, price, vol: dVol, avg });
  }
  return out;
}

/** 昨收：新浪快照第 3 字段（GBK，fetchGBK 已解码） */
async function prevCloseOf(code) {
  try {
    const sym = txCode(code);
    const txt = await fetchGBK(`https://hq.sinajs.cn/list=${sym}`, { Referer: 'https://finance.sina.com.cn/' }, 6000);
    const m = txt.match(/="([^"]*)"/);
    if (!m) return null;
    const f = m[1].split(',');
    // 新浪字段：0名称 1今开 2昨收 3最新 4最高 5最低 ...
    const v = parseFloat(f[2]);
    return Number.isFinite(v) && v > 0 ? v : null;
  } catch { return null; }
}

/** 组装分时响应（字段与旧版腾讯口径保持一致，前端 MinuteChart 不用改） */
function buildMinute(code, points, prevClose) {
  return {
    code: String(code),
    prevClose,
    points,
    // 新浪按 datalen 回看，可能跨日；带上实际区间便于排查
    from: points.length ? points[0].dt : null,
    to: points.length ? points[points.length - 1].dt : null,
  };
}

// ================= 隔夜外围（美股三指数走腾讯实时；恒指/日经走新浪；A50 期货） =================
async function tencentGlobal() {
  const txt = await fetchGBK('https://qt.gtimg.cn/q=usIXIC,usDJI,usINX', {}, 8000);
  const nameMap = { IXIC: '纳斯达克', DJI: '道琼斯', INX: '标普500' };
  const out = [];
  for (const m of txt.matchAll(/v_us(\w+)="([^"]*)"/g)) {
    const f = m[2].split('~');
    if (f.length < 33 || !f[3]) continue;
    const price = parseFloat(f[3]);
    out.push({
      key: m[1].toLowerCase(), name: nameMap[m[1]] || f[1], price,
      change: parseFloat(f[31]), pct: parseFloat(f[32]), time: f[30] || null,
    });
  }
  return out;
}

// 外盘期货（hf_ 前缀）：A50、纳指、标普、道指期货，字段格式相同
//   f[0]=现价 f[2]/f[3]=买卖价 f[4]=最高 f[5]=最低 f[6]=行情时间
//   f[7]=昨收（涨跌幅基准） f[8]=昨结 f[12]=日期 f[13]=中文名称
// 纳指/标普/道指期货近乎 23.5 小时连续交易，A股开盘时它已综合了隔夜美股
// 与亚盘情绪，是比美股现货收盘价更实用的盘前风向标。
const FUTURES = [
  ['hf_NQ', 'nq', '纳斯达克期货'],
  ['hf_ES', 'es', '标普500期货'],
  ['hf_YM', 'ym', '道琼斯期货'],
  ['hf_CHA50CFD', 'a50', '富时A50期货'],
  ['hf_CL', 'wti', 'WTI原油'],
  ['hf_OIL', 'brent', '布伦特原油'],
];

function parseFuture(code, key, fallbackName, f) {
  if (f.length < 9) return null;
  const price = parseFloat(f[0]);
  const prev = parseFloat(f[7]);
  if (!price) return null;
  return {
    key,
    name: f[13] || fallbackName,
    price,
    change: +(price - prev).toFixed(2),
    pct: prev ? +(((price - prev) / prev) * 100).toFixed(2) : 0,
    time: f[6] || null,
    date: f[12] || null,
  };
}

async function sinaGlobal() {
  const txt = await fetchGBK(
    `https://hq.sinajs.cn/list=int_hangseng,${FUTURES.map(([c]) => c).join(',')}`,
    HEADERS_SINA,
  );
  const out = [];
  for (const m of txt.matchAll(/hq_str_(\w+)="([^"]*)"/g)) {
    const f = m[2].split(',');
    if (m[1].startsWith('int_')) {
      if (f.length < 4) continue;
      out.push({ key: m[1], name: f[0], price: parseFloat(f[1]), change: parseFloat(f[2]), pct: parseFloat(f[3]) });
      continue;
    }
    const spec = FUTURES.find(([c]) => c === m[1]);
    if (!spec) continue;
    const row = parseFuture(m[1], spec[1], spec[2], f);
    if (row) out.push(row);
  }
  return out;
}

// 日经225：新浪 int_nikkei 数据源已坏（返回陈旧错值，曾出现价格差约26%/方向反）。
// 正确源为 Yahoo ^N225；但本机(中国大陆) node 直连 Yahoo 被 TLS 反爬(403)、东财 push2 亦被 WAF 拦，
// 故 node 直连优先，失败回退 Windows PowerShell(.NET 客户端可过 Yahoo 反爬)，并缓存 60s 限流。
// 注意：Yahoo 的 chartPreviousClose 随 range 变化不可靠（实测 ^N225 返回 5 天前收盘），
// 改用日线 close 数组末两根自洽算涨跌幅。
//
// 2026-11-12 修「有时有点问题」：
//   ① 昨收判定原用 0.1% 容差启发式（|last-price| < price*0.001），盘中涨跌刚好在 0.1%
//      附近时会误判，把昨收取成前前一交易日，pct 瞬间虚高数倍。改用 timestamp 确定性判断：
//      最后一根日线的日历日（UTC+9）== 今天 → 它就是当前 bar，昨收取 closes[-2]；否则取 closes[-1]。
//   ② Yahoo 免费数据对亚洲指数延迟 15-20 分钟，把 regularMarketTime 带出去供前端标注。
//   ③ 加合理性闸门：指数单日 |pct| > 15% 视为脏数据，拒绝（防再出现 26% 那种错值）。
function parseYahooMeta(d, key, name) {
  const res = d?.chart?.result?.[0];
  const price = res?.meta?.regularMarketPrice;
  if (price == null || !Number.isFinite(+price) || !(+price > 0)) return null;
  const ts = (res?.timestamp || []).filter((t) => Number.isFinite(t));
  const closes = (res?.indicators?.quote?.[0]?.close || []).filter((c) => c != null);
  const jstDay = (sec) => new Date(sec * 1000 + 9 * 3600 * 1000).toISOString().slice(0, 10);
  const nowJst = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
  let prev = null;
  if (ts.length === closes.length && ts.length >= 2) {
    // 最后一根日线是「今天」→ 它就是当前 bar（盘中），昨收取其前一根；否则昨收就是末根本身
    prev = jstDay(ts[ts.length - 1]) === nowJst ? closes[closes.length - 2] : closes[closes.length - 1];
  } else if (closes.length >= 2) {
    // 兜底：timestamp 与 close 不等长时退回原启发式
    const last = closes[closes.length - 1];
    prev = Math.abs(last - price) < Math.abs(price) * 0.001 ? (closes[closes.length - 2] ?? null) : last;
  }
  prev = prev ?? res?.meta?.previousClose ?? null;
  if (!(prev > 0)) return null;
  const pct = +(((price - prev) / prev) * 100).toFixed(2);
  if (Math.abs(pct) > 15) return null; // 脏数据闸门：指数单日不可能波动超 15%
  return {
    key, name, price: +price,
    change: +(price - prev).toFixed(2),
    pct,
    marketTime: res?.meta?.regularMarketTime ? new Date(res.meta.regularMarketTime * 1000).toISOString() : null,
    delayed: true, // Yahoo 免费源对亚洲指数有 15-20 分钟延迟
  };
}
async function yahooIndexViaPS(symbol, key, name) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&range=5d`;
  const cmd = `(Invoke-WebRequest -Uri '${url}' -Headers @{'User-Agent'='Mozilla/5.0'} -UseBasicParsing -TimeoutSec 12).Content`;
  const out = await new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-Command', cmd], { timeout: 16000, windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (e, so) => resolve(e ? '' : so));
  });
  const s = (out || '').trim();
  if (!s) return null;
  try { return parseYahooMeta(JSON.parse(s), key, name); } catch { return null; }
}
const _yhCache = {};
async function yahooGlobalIndex(symbol, key, name, ttl = 60_000) {
  const c = _yhCache[key];
  const now = Date.now();
  if (c && now - c.at < ttl) return c.data;
  let row = null;
  try {
    row = parseYahooMeta(await fetchJSON(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&range=5d`, { 'User-Agent': 'Mozilla/5.0' }, 8000), key, name);
  } catch { /* node 直连 403，回退 PowerShell */ }
  if (!row) row = await yahooIndexViaPS(symbol, key, name);
  if (row) _yhCache[key] = { at: now, data: row };
  return row;
}

// 期货排在最前：对 A 股开盘的指导价值高于已收盘的美股现货。
// 注意 key 必须用真实值——tencentGlobal 的 key 是 m[1].toLowerCase()，
// 即 ixic/dji/inx，不是 nasdaq/sp500（曾因此让纳指/标普掉到排序末尾）。
const GLOBAL_ORDER = { nq: 0, es: 1, ym: 2, a50: 3, wti: 4, brent: 5, ixic: 6, dji: 7, inx: 8, int_hangseng: 9, int_nikkei: 10, int_kospi: 11 };

export async function getGlobal() {
  const [tx, sn, nk, kr] = await Promise.all([
    tencentGlobal().catch(() => []),
    sinaGlobal().catch(() => []),
    yahooGlobalIndex('^N225', 'int_nikkei', '日经指数').catch(() => null),
    yahooGlobalIndex('^KS11', 'int_kospi', '韩国综合指数').catch(() => null),
  ]);
  // 期货与现货是两类数据，都要保留：现货是「昨晚收盘结果」，期货是「此刻的预期」。
  // 只按 key 去重（腾讯的 sp500 与新浪 int_sp500 同源会重复），不再按 name 去重，
  // 否则「纳斯达克指数期货」和「纳斯达克」这类本应共存的条目会被误判。
  const seen = new Set();
  const all = [];
  for (const x of [...tx, ...sn]) {
    if (x.key === 'int_sp500') continue; // 与腾讯 sp500 重复
    if (seen.has(x.key)) continue;
    seen.add(x.key);
    all.push(x);
  }
  if (nk && !seen.has('int_nikkei')) { seen.add('int_nikkei'); all.push(nk); }
  if (kr && !seen.has('int_kospi')) { seen.add('int_kospi'); all.push(kr); }
  return all.sort((a, b) => (GLOBAL_ORDER[a.key] ?? 99) - (GLOBAL_ORDER[b.key] ?? 99));
}

// ================= 7×24 快讯（新浪滚动财经） =================
export async function getNews(num = 30, pages = 1) {
  // 翻页拉取：单页上限 50 条（约 3 小时）。2026-11-12 深拉一周（56 页≈7 天）改并行分批（8 页/批），
  // 否则串行 56 页要 20-30 秒；批内并行、批间顺延，空页=拉穿到底即停。
  const P = Math.max(1, Math.min(Math.floor(pages), 80));
  const out = [];
  const seen = new Set();
  for (let i = 1; i <= P; i += 8) {
    const chunk = [];
    for (let p = i; p <= Math.min(i + 7, P); p++) chunk.push(p);
    const results = await Promise.all(chunk.map(async (p) => {
      try {
        const d = JSON.parse(
          await fetchText(`https://feed.mix.sina.com.cn/api/roll/get?pageid=153&lid=2516&num=50&page=${p}`, HEADERS_SINA)
        );
        return (d?.result?.data || []).map((x) => ({
          title: x.title,
          time: x.ctime ? x.ctime * 1000 : null,
          url: x.url || null,
          media: x.media_name || null,
        }));
      } catch { return []; }
    }));
    let exhausted = false;
    for (const batch of results) {
      if (!batch.length) exhausted = true;
      for (const n of batch) {
        const k = n.url || n.title;
        if (k && !seen.has(k)) { seen.add(k); out.push(n); }
        if (out.length >= num) break;
      }
      if (out.length >= num) break;
    }
    if (exhausted || out.length >= num) break;
    await new Promise((r) => setTimeout(r, 120));
  }
  return out.sort((a, b) => (b.time || 0) - (a.time || 0));
}

// ================= 龙虎榜（东财数据中心，独立域名不受 push2 风控影响） =================
export async function getLHBCodes(date) {
  // date: YYYYMMDD → yyyy-mm-dd；接口对 == 过滤报错，用 >= 再按日期精确筛选
  const iso = `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}`;
  const url =
    'https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_DAILYBILLBOARD_DETAILS' +
    `&columns=SECURITY_CODE,SECURITY_NAME_ABBR,TRADE_DATE&filter=(TRADE_DATE%3E%3D%27${iso}%27)&pageSize=500&source=WEB`;
  const d = JSON.parse(await fetchText(url, HEADERS_EM, 10000));
  const rows = d?.result?.data || [];
  return rows.filter((x) => String(x.TRADE_DATE || '').startsWith(iso)).map((x) => String(x.SECURITY_CODE));
}

// ================= 美股明星股（隔夜方向 → A股概念映射） =================
export const US_MAP = [
  { key: 'NVDA', map: '算力 / CPO / 液冷' },
  { key: 'AMD', map: '芯片 / 算力' },
  { key: 'TSM', map: '半导体 / 先进制程' },
  { key: 'ASML', map: '光刻机' },
  { key: 'AAPL', map: '苹果链 / 消费电子' },
  { key: 'TSLA', map: '特斯拉链 / 人形机器人' },
  { key: 'MSFT', map: 'AI 应用 / 软件' },
  { key: 'BABA', map: '阿里概念 / 云计算' },
  { key: 'PDD', map: '电商 / 跨境' },
  { key: 'BIDU', map: '百度概念 / AI' },
  { key: 'NIO', map: '新能源车' },
  { key: 'COIN', map: '加密货币概念' },
];

export async function getUSStocks() {
  const q = US_MAP.map((s) => 'us' + s.key).join(',');
  const txt = await fetchGBK(`https://qt.gtimg.cn/q=${q}`, {}, 8000);
  const byKey = new Map();
  for (const m of txt.matchAll(/v_us(\w+)="([^"]*)"/g)) {
    const f = m[2].split('~');
    if (f.length < 5 || !f[3]) continue;
    const price = parseFloat(f[3]), prev = parseFloat(f[4]);
    byKey.set(m[1], {
      key: m[1], name: f[1], price,
      pct: prev ? +(((price - prev) / prev) * 100).toFixed(2) : null,
    });
  }
  return US_MAP.map((s) => ({ ...(byKey.get(s.key) || { key: s.key, name: s.key, price: null, pct: null }), map: s.map }));
}

// ================= 板块轮动（新浪行业板块，一次请求全市场板块涨跌） =================
export async function getSectorBoard() {
  const txt = await fetchGBK('https://vip.stock.finance.sina.com.cn/q/view/newSinaHy.php', HEADERS_SINA);
  const json = txt.slice(txt.indexOf('{'), txt.lastIndexOf('}') + 1);
  const obj = JSON.parse(json);
  const sectors = Object.values(obj).map((raw) => {
    const f = String(raw).split(',');
    return {
      code: f[0], name: f[1], count: parseInt(f[2], 10) || 0,
      pct: parseFloat(f[5]) || 0, amount: parseFloat(f[7]) || 0,
      leader: f[12] || null, leaderCode: (f[8] || '').replace(/^[a-z]{2}/, ''),
      leaderPct: parseFloat(f[11]) || 0,
    };
  }).filter((s) => s.name);
  return sectors.sort((a, b) => b.pct - a.pct);
}
export const THEME_WORDS = {
  算力AI: ['算力', 'CPO', '光模块', '英伟达', '大模型', 'AI应用', 'OpenAI'],
  机器人: ['机器人', '人形', '具身智能'],
  半导体: ['芯片', '半导体', '光刻', '存储', '晶圆'],
  汽车链: ['汽车', '智能驾驶', '自动驾驶', '车企', '新势力'],
  军工: ['军工', '导弹', '军贸', '国防'],
  医药: ['医药', '创新药', '减肥药', '疫苗', '医疗器械'],
  券商金融: ['券商', '证券', '并购', '金融'],
  地产基建: ['房地产', '地产', '基建', '城改'],
  光伏储能: ['光伏', '硅料', '储能', '风电'],
  锂电: ['锂电', '电池', '固态电池', '锂矿'],
  低空经济: ['低空', 'eVTOL', '无人机'],
  数据要素: ['数据要素', '数据资产', '东数西算'],
  华为链: ['华为', '鸿蒙', '昇腾'],
  黄金有色: ['黄金', '金价', '有色', '稀土'],
  原油: ['原油', '油价', 'OPEC'],
  消费: ['消费', '白酒', '零售', '旅游'],
  农业: ['农业', '种业', '粮食'],
  航运港口: ['航运', '港口', '集运'],
};

// 题材 → 新浪行业板块关键词（词频热度与板块实时涨幅联动的桥；模糊 includes 匹配）
const THEME_SECTOR = {
  // 关键词按新浪行业板块实际名单（getSectorBoard 返回的 49 个行业名）精确适配
  算力AI: ['电子信息', '传媒娱乐'],
  机器人: ['机械行业', '仪器仪表'],
  半导体: ['电子器件', '电子信息'],
  汽车链: ['汽车制造', '摩托车'],
  军工: ['飞机制造', '船舶制造'],
  医药: ['生物制药', '医疗器械'],
  券商金融: ['金融行业'],
  地产基建: ['房地产', '建筑建材'],
  光伏储能: ['发电设备', '电器行业'],
  锂电: ['电器行业', '化工行业'],
  低空经济: ['飞机制造', '交通运输'],
  数据要素: ['电子信息'],
  华为链: ['电子器件', '电子信息'],
  黄金有色: ['有色金属', '煤炭行业'],
  原油: ['石油行业', '化工行业'],
  消费: ['食品行业', '商业百货', '酿酒行业', '酒店旅游', '服装鞋类'],
  农业: ['农林牧渔', '农药化肥'],
  航运港口: ['交通运输', '物资外贸'],
};

// 增强：存量词频 + 近1小时增速 + 最新一条距现在多久 + 对应板块实时涨幅（联动）
export async function getSentiment(sectors = null) {
  const news = await getNews(60);
  const now = Date.now();
  const themes = Object.entries(THEME_WORDS).map(([name, words]) => {
    const hits = news.filter((n) => words.some((w) => (n.title || '').includes(w)));
    const recent = hits.filter((n) => n.time && now - n.time < 3600_000);
    const latest = hits.reduce((m, n) => Math.max(m, n.time || 0), 0);
    let sector = null;
    if (sectors?.length) {
      const keys = THEME_SECTOR[name] || [];
      sector = sectors.find((s2) => keys.some((k) => (s2.name || '').includes(k))) || null;
    }
    return {
      name,
      count: hits.length,
      recent1h: recent.length,
      latestMin: latest ? Math.round((now - latest) / 60000) : null,
      sector: sector ? { name: sector.name, pct: sector.pct, leader: sector.leader, leaderPct: sector.leaderPct } : null,
      score: hits.length + recent.length * 3, // 存量 + 增速加权
      examples: hits.slice(0, 2).map((h) => (h.title || '').slice(0, 40)),
    };
  }).filter((t) => t.count > 0).sort((a, b) => b.score - a.score);
  return { themes, newsCount: news.length, at: Date.now() };
}

// ================= 业绩预告（东财数据中心：未来 N 天即将披露 + 近 4 天已披露） =================
export async function getEarningsForecast(days = 3) {
  const today = new Date();
  const fmt = (d) => d.toISOString().slice(0, 10);
  const from = new Date(today.getTime() - 4 * 86400000);
  const to = new Date(today.getTime() + days * 86400000);
  const url =
    'https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_PUBLIC_OP_NEWPREDICT' +
    '&columns=SECURITY_CODE,SECURITY_NAME_ABBR,NOTICE_DATE,PREDICT_TYPE,ADD_AMP_UPPER,ADD_AMP_LOWER,PREDICT_CONTENT' +
    `&filter=(NOTICE_DATE%3E%3D%27${fmt(from)}%27)(NOTICE_DATE%3C%3D%27${fmt(to)}%27)&pageSize=500&source=WEB`;
  const d = JSON.parse(await fetchText(url, HEADERS_EM, 10000));
  return (d?.result?.data || []).map((x) => ({
    code: String(x.SECURITY_CODE), name: x.SECURITY_NAME_ABBR,
    noticeDate: String(x.NOTICE_DATE || '').slice(0, 10),
    type: x.PREDICT_TYPE || '',
    addUpper: x.ADD_AMP_UPPER != null ? +x.ADD_AMP_UPPER : null,
    addLower: x.ADD_AMP_LOWER != null ? +x.ADD_AMP_LOWER : null,
    content: String(x.PREDICT_CONTENT || '').slice(0, 120),
    superExpect: (x.ADD_AMP_UPPER != null && x.ADD_AMP_UPPER >= 30) || /预增|扭亏|大增/.test(x.PREDICT_TYPE || ''),
  }));
}

// ================= 文章正文代理（白名单域名，本站内阅读） =================
const ARTICLE_HOSTS = ['xueqiu.com', 'douban.com', '163.com', 'zhihu.com', 'jiemian.com', 'wallstreetcn.com', 'sina.com.cn', 'eastmoney.com'];
export async function getArticle(url) {
  let u;
  try { u = new URL(url); } catch { throw new Error('URL 无效'); }
  if (!/^https?:$/.test(u.protocol)) throw new Error('仅支持 http/https 链接');
  // 精确域匹配：endsWith 可被 evil-xueqiu.com 这类拼接域名绕过（2026-11-06 修复）
  const host = u.hostname.toLowerCase();
  const ok = ARTICLE_HOSTS.some((h) => host === h || host.endsWith('.' + h));
  if (!ok) throw new Error('域名不在白名单');
  const html = await fetchText(url, { 'User-Agent': HEADERS_EM['User-Agent'], Referer: 'https://www.sina.com.cn/' }, 12000);
  return html;
}
