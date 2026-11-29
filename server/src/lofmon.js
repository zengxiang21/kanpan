// LOF 套利监控（策略照搬用户自有项目 zengxiang21/lof-monitor 的五关，2026-11-13 对齐）
//
// 2026-11-13 重要更正：本项目早期版本在上面五关之外自行加了 4 条限制
//   （溢价上限 6% / 份额Δ>5% 一票否决 / 周五禁手 / 大盘 freeze 禁手）
// 且把每日精选从 TOP1 扩成 Top3。用户反馈「和我原来的不太一样、选出来的胜率不好」，
// 实测确认：加限制后周五当天选出 0 只，而原版五关能选出 1 只。
// 现按用户「别加限制」的要求全部撤掉，选股口径与原版 app/pick.py 一致：
//   ① 估算溢价 ≥ +2%（不设上限）
//   ② 申购状态开放（sgzt 不含"暂停"且非空）
//   ③ 日成交额 ≥ 2000 万
//   ④ 净值新鲜度（普通 ≤5 天；QDII ≤2 天）
//   排序分 = 溢价 − 拥挤惩罚（份额Δ>5% 扣 1 分，不否决）
// 原版的「日限额 ≥1 万」一关未移植：本地净值接口不返回限额字段，需另抓基金页。
// 产出仍保留 Top3 展示（仅展示层多列，不改筛选门槛），原版为 TOP1。
// 数据源全免费：深交所 ShowReport + 上交所 LOFGMTJ（场内份额/份额Δ）、
// 腾讯 qt.gtimg.cn + 东财 clist（行情，腾讯兜底）、东财 f10 lsjz（官方净值+申购状态）、
// 本地历史库（T+2 开盘价回填）。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { historyState } from './history.js';
import { sendPush } from './push.js';
import { nextTradingDay } from './auctionrule.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, '..', 'data', 'lofmon');
const NAV_FILE = path.join(DATA_DIR, 'lofmon-nav.json');
const SHARES_HIST = path.join(DATA_DIR, 'lofmon-shares-hist.json');
const QUOTES_FILE = path.join(DATA_DIR, 'lofmon-quotes.json');
const LIMITS_FILE = path.join(DATA_DIR, 'lofmon-limits.json');
const archiveFile = (day) => path.join(DATA_DIR, `archive-${day}.json`);

const shDay = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' }).replace(/-/g, '');
const bjParts = (d = new Date()) => {
  const s = new Date(d.getTime() + 8 * 3600e3).toISOString();
  return { day: s.slice(0, 10).replace(/-/g, ''), iso: s.slice(0, 10), mins: (+s.slice(11, 13)) * 60 + (+s.slice(14, 16)), dow: new Date(s).getUTCDay() };
};

const _get = async (url, headers = {}, t = 15000) => {
  const r = await fetch(url, { headers, signal: AbortSignal.timeout(t) });
  const buf = await r.arrayBuffer();
  let s = new TextDecoder('utf-8', { fatal: false }).decode(buf);
  if (s.slice(0, 300).includes('\uFFFD')) s = new TextDecoder('gbk').decode(buf);
  return s;
};

// ---------- 门槛常量（对齐原版 app/pick.py）----------
const PREM_MIN = 2.0;                       // 溢价门槛 %（原版只设下限，不设上限）
const AMT_MIN = 2e7;                        // 成交额 2000 万
const SHARE_CROWD = 5.0;                    // 份额Δ 拥挤线 %（超过扣 1 分，不否决）
const CROWD_PENALTY = 1.0;                  // 原版：score = prem - (1.0 if crowded else 0)
const NAV_LAG_MAX = 5, NAV_LAG_QDII = 2;
const FEE = 0.0018;                        // 申购一折 0.15% + 卖出 0.03%
const QDII_KW = ['原油', '油气', '美元', '纳指', '纳斯达克', '标普', '道琼', '美国', '全球', '海外', '欧洲', '德国', '法国', '日经', '日本', '香港', '恒生', '黄金', '白银', '商品', '大中华', '亚洲', '新兴', 'REITs'];
const isQdii = (name) => QDII_KW.some((k) => (name || '').includes(k));

// ---------- 深交所/上交所 场内份额（份额Δ 的源头） ----------
async function fetchSzse() {
  const out = {};
  const H = { Referer: 'https://fund.szse.cn/marketdata/fundslist/index.html', 'User-Agent': 'Mozilla/5.0' };
  for (let page = 1; page <= 20; page++) {
    const s = await _get(`https://fund.szse.cn/api/report/ShowReport/data?SHOWTYPE=JSON&CATALOGID=1000_lf&TABKEY=tab1&selectJjlb=LOF&PAGENO=${page}&random=${Math.random()}`, H);
    let d; try { d = JSON.parse(s); } catch { break; }
    if (!Array.isArray(d) || !Array.isArray(d[0]?.data)) break;
    for (const row of d[0].data) {
      if (String(row.jjlb || '').toUpperCase() !== 'LOF') continue;
      const m = /code=(\d{6})/.exec(String(row.sys_key || ''));
      const g = />\s*([\d,.]+)\s*</.exec(String(row.dqgm || ''));
      if (m && g) out[m[1]] = parseFloat(g[1].replace(/,/g, '')) * 1e4; // 万份→份
    }
    const pages = +(d[0].metadata?.pagecount || 1);
    if (page >= pages) break;
  }
  return out;
}

async function fetchSse() {
  const H = { Referer: 'https://www.sse.com.cn/market/funddata/volumn/lofvolumn/', 'User-Agent': 'Mozilla/5.0' };
  const s = await _get('https://query.sse.com.cn/commonQuery.do?sqlId=COMMON_SSE_SJ_JJSJ_JJGM_LOFGMTJ_L&pageHelp.pageSize=500&pageHelp.pageNo=1&pageHelp.beginPage=1&pageHelp.endPage=1&isPagination=true', H);
  const d = JSON.parse(s);
  const rows = d?.pageHelp?.data || [];
  const out = { shares: {}, date: String(rows[0]?.TRADE_DATE || '').slice(0, 8), names: {} };
  for (const r of rows) {
    const code = String(r.FUND_CODE || '');
    const vol = parseFloat(String(r.INTERNAL_VOL || '').replace(/,/g, ''));
    if (/^\d{6}$/.test(code) && Number.isFinite(vol)) {
      out.shares[code] = vol * 1e4; // 万份→份
      if (r.FUND_ABBR) out.names[code] = r.FUND_ABBR;
    }
  }
  return out;
}

// 份额快照：按交易所数据日滚动保存，Δ = 最新数据日 vs 上一个数据日
let sharesCache = null;
async function ensureShares(day) {
  if (sharesCache && sharesCache.day === day) return sharesCache;
  let szse = {}, sse = { shares: {}, names: {}, date: '' };
  try { szse = await fetchSzse(); } catch (e) { console.warn('[lofmon] 深市份额失败', e.message); }
  try { sse = await fetchSse(); } catch (e) { console.warn('[lofmon] 沪市份额失败', e.message); }
  const cur = {};
  for (const [c, v] of Object.entries(szse)) cur[c] = v;
  for (const [c, v] of Object.entries(sse.shares || {})) cur[c] = v;
  const dataDate = sse.date || day;
  // 合并历史（保留最近 12 个数据日），Δ 用上一个数据日
  let entries = [];
  try { entries = JSON.parse(fs.readFileSync(SHARES_HIST, 'utf8')); } catch { /* 首次 */ }
  if (!Array.isArray(entries)) entries = [];
  const last = entries[entries.length - 1];
  if (!last || last.date !== dataDate) {
    entries.push({ date: dataDate, shares: cur, at: Date.now() });
    entries = entries.slice(-12);
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(SHARES_HIST, JSON.stringify(entries));
  }
  const prevEntry = entries.length >= 2 ? entries[entries.length - 2] : null;
  const chg = {};
  if (prevEntry) {
    for (const [c, v] of Object.entries(cur)) {
      const p = prevEntry.shares[c];
      if (p > 0 && v > 0) chg[c] = +(((v - p) / p) * 100).toFixed(1);
    }
  }
  sharesCache = { day, dataDate, shares: cur, chg, names: sse.names || {}, at: Date.now() };
  return sharesCache;
}

// ---------- 行情获取：东财 clist(盘中主源) + 腾讯 qt.gtimg(全天候24h兜底) + 磁盘缓存（告别凌晨0条空白）----------
let quotesCache = (() => {
  try {
    const s = JSON.parse(fs.readFileSync(QUOTES_FILE, 'utf8'));
    if (s?.map && Object.keys(s.map).length > 50) return { at: 0, map: s.map, src: (s.src || 'cache') + ':disk' };
  } catch { /* 无缓存 */ }
  return { at: 0, map: {}, src: '' };
})();

async function ensureQuotes(force = false, codes = []) {
  if (!force && quotesCache.map && Object.keys(quotesCache.map).length > 50 && Date.now() - quotesCache.at < 300_000) return quotesCache;
  const bj = bjParts();
  const H = { Referer: 'https://quote.eastmoney.com/', 'User-Agent': 'Mozilla/5.0' };
  const map = {};
  // 东财凌晨维护窗（00:00-05:30）跳过 clist 直接走腾讯 24h 全天候接口，杜绝页面全空！
  if (force || bj.mins >= 330) {
    for (let pn = 1; pn <= 25; pn++) {
      let data = null;
      for (let i = 0; i < 2 && !data; i++) {
        try {
          const s = await _get(`https://push2.eastmoney.com/api/qt/clist/get?po=1&np=1&fltt=2&invt=2&fid=f6&fs=b:MK0021,b:MK0022,b:MK0023,b:MK0024&fields=f12,f14,f2,f3,f6&pz=100&pn=${pn}`, H, 6000);
          data = JSON.parse(s);
        } catch { /* 重试 */ }
      }
      const diff = data?.data?.diff || [];
      if (!diff.length) break;
      for (const x of diff) {
        const c = String(x.f12 || '');
        if (/^(16|50[126])/.test(c)) map[c] = { name: x.f14, price: x.f2, pct: x.f3, amount: x.f6 };
      }
      if (Object.keys(map).length >= 380 && pn >= 17) break;
    }
  }
  let src = 'eastmoney';
  if (Object.keys(map).length < 50 && codes && codes.length) {
    try {
      const tx = await fetchQuotesTencent(codes);
      if (Object.keys(tx).length > Object.keys(map).length) {
        for (const [k, v] of Object.entries(tx)) map[k] = v;
        src = 'tencent';
      }
    } catch { /* 腾讯也失败保持已有缓存 */ }
  }
  if (Object.keys(map).length > 50) {
    quotesCache = { at: Date.now(), map, src };
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.writeFileSync(QUOTES_FILE, JSON.stringify({ at: Date.now(), src, map }));
    } catch { /* 忽略 */ }
  }
  return quotesCache;
}

// ---------- 东财移动端 FundMNBasicInformation：真实单日申购限额(MAXSG) + 一折费率(RATE) ----------
let limitsState = (() => {
  try {
    const s = JSON.parse(fs.readFileSync(LIMITS_FILE, 'utf8'));
    if (s?.map) return { date: s.date || '', map: s.map, running: false };
  } catch { /* 无缓存 */ }
  return { date: '', map: {}, running: false };
})();

function parseLimitWan(raw) {
  if (raw == null || raw === '' || raw === '--') return null;
  const v = parseFloat(String(raw).replace(/,/g, ''));
  if (!Number.isFinite(v) || v <= 0) return null;
  if (v >= 100000) return Infinity; // ≥10亿视为不限购
  return v; // 单位：万元（0.01 = 100元，0.1 = 1000元，1 = 1万元）
}

function fmtLimitText(wan, sgzt) {
  if ((sgzt || '').includes('暂停')) return '暂停申购';
  if (wan == null) return (sgzt || '').includes('限大额') ? '限大额' : '开放';
  if (!Number.isFinite(wan)) return '不限购';
  const yuan = Math.round(wan * 10000);
  if (yuan < 10000) return `限${yuan}元`;
  if (wan < 10000) return `限${+wan.toFixed(1)}万`;
  return '不限购';
}

let limitsInflight = null;
async function ensureLimits(day, codes = []) {
  if (!codes.length) return limitsState.map;
  const need = codes.filter((c) => !limitsState.map[c] || limitsState.map[c].day !== day).slice(0, 80);
  if (!need.length) return limitsState.map;
  if (limitsInflight) return limitsInflight;
  limitsInflight = (async () => {
    const H = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126.0' };
    const CONC = 6;
    for (let i = 0; i < need.length; i += CONC) {
      await Promise.all(need.slice(i, i + CONC).map(async (code) => {
        try {
          const u = `https://fundmobapi.eastmoney.com/FundMNewApi/FundMNBasicInformation?FCODE=${code}&deviceid=123456&plat=Android&product=EFund&version=6.2.4`;
          const j = JSON.parse(await _get(u, H, 7000));
          const d = j?.Datas;
          if (d) {
            const maxSgWan = parseLimitWan(d.MAXSG);
            const rateNum = parseFloat(String(d.RATE || '').replace('%', ''));
            const srcRateNum = parseFloat(String(d.SOURCERATE || '').replace('%', ''));
            limitsState.map[code] = {
              day,
              sgzt: d.SGZT || '',
              maxSgWan: Number.isFinite(maxSgWan) ? maxSgWan : (maxSgWan === Infinity ? 1e7 : null),
              maxSgYuan: Number.isFinite(maxSgWan) ? Math.round(maxSgWan * 10000) : null,
              unlimited: maxSgWan === Infinity,
              buyFeePct: Number.isFinite(rateNum) ? +rateNum.toFixed(2) : (Number.isFinite(srcRateNum) ? +(srcRateNum * 0.1).toFixed(2) : 0.15),
              sourceRatePct: Number.isFinite(srcRateNum) ? +srcRateNum.toFixed(2) : null,
              nav: d.DWJZ ? +d.DWJZ : null,
              navDate: d.FSRQ || null,
            };
          }
        } catch { /* 单只失败跳过 */ }
      }));
    }
    limitsState.date = day;
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.writeFileSync(LIMITS_FILE, JSON.stringify({ date: day, map: limitsState.map }));
    } catch { /* 忽略 */ }
    return limitsState.map;
  })().finally(() => { limitsInflight = null; });
  return limitsInflight;
}

// ---------- 底层锚定实时估算净值（解决天天基金 fundgz 下线后 T-1 净值算假溢价痛点）----------
const ANCHOR_RULES = [
  { kw: ['纳斯达克', '纳指'], etf: '513100', label: '纳指ETF', beta: 0.95 },
  { kw: ['标普500', '标普'], etf: '513500', label: '标普ETF', beta: 0.95 },
  { kw: ['恒生科技'], etf: '513130', label: '恒生科技', beta: 0.95 },
  { kw: ['中概', '中国互联'], etf: '513050', label: '中概互联', beta: 0.95 },
  { kw: ['恒生', '香港', '港股'], etf: '159920', label: '恒生ETF', beta: 0.92 },
  { kw: ['黄金'], etf: '518880', label: '黄金ETF', beta: 0.96 },
  { kw: ['原油', '油气', '石油'], etf: '501018', label: '原油基准', beta: 0.90 },
  { kw: ['沪深300', '300'], etf: '510300', label: '沪深300', beta: 0.95 },
  { kw: ['中证500', '500'], etf: '510500', label: '中证500', beta: 0.95 },
  { kw: ['中证1000', '1000'], etf: '512100', label: '中证1000', beta: 0.95 },
  { kw: ['创业板'], etf: '159915', label: '创业板', beta: 0.95 },
  { kw: ['科创50', '科创'], etf: '588000', label: '科创50', beta: 0.95 },
  { kw: ['半导体', '芯片'], etf: '512480', label: '半导体', beta: 0.95 },
  { kw: ['医药', '医疗', '生物'], etf: '512010', label: '医药', beta: 0.92 },
  { kw: ['白酒', '酒'], etf: '512690', label: '酒ETF', beta: 0.95 },
  { kw: ['军工', '国防'], etf: '512660', label: '军工', beta: 0.95 },
  { kw: ['证券', '券商'], etf: '512880', label: '证券', beta: 0.95 },
  { kw: ['银行'], etf: '512800', label: '银行', beta: 0.95 },
  { kw: ['煤炭'], etf: '515220', label: '煤炭', beta: 0.95 },
  { kw: ['有色'], etf: '512400', label: '有色', beta: 0.95 },
  { kw: ['新能源', '光伏', '电池'], etf: '515030', label: '新能源', beta: 0.92 },
  { kw: ['红利'], etf: '510880', label: '红利', beta: 0.95 },
];
let anchorCache = { at: 0, map: {} };
async function getAnchorQuotes() {
  if (Object.keys(anchorCache.map).length && Date.now() - anchorCache.at < 120_000) return anchorCache.map;
  const codes = [...new Set(ANCHOR_RULES.map((r) => r.etf))];
  const map = await fetchQuotesTencent(codes).catch(() => ({}));
  if (Object.keys(map).length) anchorCache = { at: Date.now(), map };
  return anchorCache.map;
}

/**
 * 腾讯 qt.gtimg.cn 批量行情（原版 quotes.py 的第三源）。
 * 字段下标照原版 _parse_tencent：f[1]名称 f[2]代码 f[3]现价 f[32]涨跌幅%
 * f[35]="现价/成交量(手)/成交额(元)"（取 parts[2] 为成交额元）。
 */
async function fetchQuotesTencent(codes) {
  const map = {};
  const secids = codes.map((c) => (/^(5|6|9|11)/.test(String(c)) ? 'sh' : 'sz') + c);
  for (let i = 0; i < secids.length; i += 60) {
    try {
      const txt = await _get('https://qt.gtimg.cn/q=' + secids.slice(i, i + 60).join(','), { Referer: 'https://gu.qq.com/', 'User-Agent': 'Mozilla/5.0' }, 12000);
      for (const m of txt.matchAll(/v_(\w+)="([^"]*)"/g)) {
        const f = m[2].split('~');
        if (f.length < 40) continue;
        const price = parseFloat(f[3]);
        if (!(price > 0)) continue;                    // 停牌/无报价
        const parts = String(f[35] || '').split('/');
        const amount = parts.length === 3 ? parseFloat(parts[2]) : NaN;
        const code = String(f[2] || '').padStart(6, '0');
        const pct = parseFloat(f[32]);
        map[code] = { name: f[1] || '', price, pct: Number.isFinite(pct) ? pct : null, amount: Number.isFinite(amount) ? amount : null };
      }
    } catch { /* 批失败跳过 */ }
  }
  return map;
}

// ---------- 东财 f10 lsjz：官方净值 + 申购状态（一次给齐） ----------
let navState = { map: {}, at: 0, running: false, date: '' };
const loadNav = () => { try { navState.map = JSON.parse(fs.readFileSync(NAV_FILE, 'utf8')); navState.date = shDay(); navState.at = Date.now(); } catch { navState.map = {}; } };
const saveNav = () => { try { fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(NAV_FILE, JSON.stringify(navState.map)); } catch { /* 忽略 */ } };
loadNav();

async function navPass(codes) {
  if (navState.running) return;
  navState.running = true;
  try {
    let done = 0;
    // 2026-11-13 修：原为串行 + 120ms 节流，400 只要 48 秒，首页打开时净值还没到齐、
    // 溢价全是 null。改并发 6（原版 config.NAV_FETCH_CONCURRENCY=6），约 8 秒跑完。
    const CONC = 6;
    for (let i = 0; i < codes.length; i += CONC) {
      await Promise.all(codes.slice(i, i + CONC).map(async (code) => {
        try {
          const s = await _get(`https://api.fund.eastmoney.com/f10/lsjz?fundCode=${code}&pageIndex=1&pageSize=2`, { Referer: 'http://fundf10.eastmoney.com/' }, 9000);
          const j = JSON.parse(s);
          const r0 = j?.Data?.LSJZList?.[0];
          if (r0 && r0.DWJZ) {
            navState.map[code] = { nav: +r0.DWJZ, navDate: String(r0.FSRQ || ''), sgzt: r0.SGZT || '', shzt: r0.SHZT || '', jzzzl: r0.JZZZL != null ? +r0.JZZZL : null };
            done++;
          }
        } catch { /* 单只失败跳过 */ }
      }));
    }
    saveNav();
    console.log('[lofmon] 净值刷新', done, '/', codes.length, '只');
  } finally { navState.running = false; }
}
let navInflight = null;
async function ensureNav(day, codes) {
  const bj = bjParts();
  if (navState.date === day || bj.mins < 555) return;          // 当日已刷 / 未开盘不刷
  // 2026-11-13 修：原来「正在刷新就直接 return」，并发请求空手返回 → 首页看到溢价全 null。
  // 改为复用同一轮 in-flight promise，等它跑完再返回。
  if (navInflight) return navInflight;
  // 申购状态变化检测（2026-11-16：暂停→恢复申购 = LOF 套利窗口开启，这是本策略最关键的择时信号）
  const prevSg = {};
  for (const [c, v] of Object.entries(navState.map)) prevSg[c] = v.sgzt || '';
  const target = (codes && codes.length ? codes : Object.keys(navState.map)).slice(0, 400);
  navInflight = navPass(target).finally(() => { navInflight = null; });
  try {
    await navInflight;
    navState.date = day;
    // 刷完对比：暂停↔开放 的变化（QDII 额度风向：恢复申购=可以套利了，新暂停=溢价将持续）
    const nameOf = (c) => quotesCache.map[c]?.name || sharesCache?.names?.[c] || c;
    const changes = [];
    for (const [c, v] of Object.entries(navState.map)) {
      const old = prevSg[c];
      if (!old || old === v.sgzt) continue;
      const openNow = !(v.sgzt || '').includes('暂停');
      const wasOpen = !old.includes('暂停');
      if (openNow !== wasOpen) changes.push({ code: c, name: nameOf(c), from: old, to: v.sgzt, openNow });
    }
    if (changes.length) {
      const dayF = path.join(DATA_DIR, `sgzt-${day}.json`);
      try { fs.writeFileSync(dayF, JSON.stringify({ day, at: Date.now(), changes })); } catch { /* 忽略 */ }
      for (const ch of changes.slice(0, 3)) {
        sendPush({
          title: ch.openNow ? '🔓 套利窗口开启 · ' + ch.name : '🔒 暂停申购 · ' + ch.name,
          body: `${ch.name}(${ch.code}) 申购状态：${ch.from} → ${ch.to}${ch.openNow ? ' · 若场内溢价高，套利窗口已打开' : ' · 高溢价将持续（申购通道关闭，套利资金进不去）'}`,
          priority: ch.openNow ? 'normal' : 'low',
        }).catch(() => {});
      }
      console.log('[lofmon] 申购状态变化', changes.length, '只');
    }
  } finally { /* date 已置 */ }
}

// 单只官方净值查询（回填申购成本=信号日净值用，绕过日缓存；统一去横杠比对，修复 YYYY-MM-DD vs YYYYMMDD 永不命中 Bug）
async function navOfDay(code, dayStr) {
  try {
    const target = String(dayStr || '').replace(/-/g, '');
    const s = await _get(`https://api.fund.eastmoney.com/f10/lsjz?fundCode=${code}&pageIndex=1&pageSize=10`, { Referer: 'http://fundf10.eastmoney.com/' }, 9000);
    const list = JSON.parse(s)?.Data?.LSJZList || [];
    const hit = list.find((r) => String(r.FSRQ || '').replace(/-/g, '') === target);
    return hit && hit.DWJZ ? +hit.DWJZ : null;
  } catch { return null; }
}

// ---------- 筛选 + 实时估算溢价 + 限额/拖拉机分级（v3）----------
function evaluate(universe, quotes, navMap, shares, envLevel, dayInfo, limitMap = {}, anchorMap = {}) {
  const rows = [];
  for (const [code, u] of Object.entries(universe)) {
    const q = quotes.map[code];
    const nv = navState.map[code];
    const lm = limitMap[code] || null;
    if (!q || !Number.isFinite(q.price) || !Number.isFinite(q.amount)) continue;
    const name = q.name || u.name || code;
    const cat = isQdii(name) ? 'QDII/商品' : u.mkt === 'sh' ? '沪市' : '深市';
    const navVal = (lm?.nav > 0 && (!nv?.navDate || (lm.navDate && lm.navDate >= nv.navDate))) ? lm.nav : (nv?.nav ?? null);
    const navDate = (lm?.navDate && (!nv?.navDate || lm.navDate >= nv.navDate)) ? lm.navDate : (nv?.navDate || null);
    const sgzt = lm?.sgzt || nv?.sgzt || '';
    const navLag = navDate ? Math.max(0, Math.round((new Date(dayInfo.iso) - new Date(navDate)) / 864e5)) : null;
    const t1Prem = navVal > 0 ? +((q.price / navVal - 1) * 100).toFixed(2) : null;

    // 底层锚定实时估算净值：当净值滞后于今日（如 QDII 或盘中 A 股 LOF），按锚定 ETF 涨跌幅×β 估算实时净值
    let estNav = null, estPrem = null, estAnchor = null;
    if (navVal > 0 && navLag != null && navLag >= 1) {
      const rule = ANCHOR_RULES.find((ar) => ar.kw.some((k) => name.includes(k)));
      const aq = rule ? anchorMap[rule.etf] : null;
      if (aq && Number.isFinite(aq.pct) && rule.etf !== code) {
        estNav = +(navVal * (1 + (aq.pct * rule.beta) / 100)).toFixed(4);
        estPrem = +(((q.price / estNav) - 1) * 100).toFixed(2);
        estAnchor = `${rule.label}${aq.pct >= 0 ? '+' : ''}${aq.pct.toFixed(1)}%`;
      }
    }
    const prem = estPrem != null ? estPrem : t1Prem;
    const buyFeePct = lm?.buyFeePct ?? +(FEE * 100 - 0.03).toFixed(2);
    const totalFeePct = +(buyFeePct + 0.03).toFixed(2);
    const netPrem = prem != null ? +(prem - totalFeePct).toFixed(2) : null;

    const maxSgYuan = lm?.unlimited ? null : (lm?.maxSgYuan ?? null);
    const maxSgWan = lm?.unlimited ? Infinity : (lm?.maxSgWan ?? null);
    const limitText = fmtLimitText(maxSgWan, sgzt);
    const isOpen = !!(sgzt && !sgzt.includes('暂停'));
    // 拖拉机套利池：深市(支持一拖六)或限购 ≤ 2000 元 + 净溢价 ≥ 1.8% + 成交额 ≥ 200 万
    const isTractor = isOpen && maxSgYuan != null && maxSgYuan > 0 && maxSgYuan <= 2000 && netPrem != null && netPrem >= 1.8 && q.amount >= 2e6;
    const singleProfitYuan = isTractor ? +(maxSgYuan * (netPrem / 100)).toFixed(1) : null;
    const tractor6ProfitYuan = isTractor ? +(singleProfitYuan * (u.mkt === 'sz' ? 6 : 1)).toFixed(1) : null;

    const chg = shares.chg ? shares.chg[code] : undefined;
    const lagMax = cat === 'QDII/商品' ? NAV_LAG_QDII : NAV_LAG_MAX;
    const g = {
      prem: prem != null && prem >= PREM_MIN,
      sgzt: isOpen,
      amt: q.amount >= AMT_MIN,
      nav: navLag != null && navLag <= lagMax,
    };
    const ok = Object.values(g).every(Boolean);
    const crowded = chg != null && chg > SHARE_CROWD;
    const score = prem != null ? +(prem - (crowded ? CROWD_PENALTY : 0)).toFixed(2) : -99;
    rows.push({
      code, name, cat, mkt: u.mkt, price: q.price, pct: q.pct,
      amountYi: +(q.amount / 1e8).toFixed(2),
      nav: navVal, navDate, navLag,
      estNav, estPrem, estAnchor, t1Prem,
      sgzt, shzt: nv?.shzt || '',
      maxSgYuan, limitText, unlimited: !!lm?.unlimited,
      buyFeePct, totalFeePct, netPrem,
      isTractor, singleProfitYuan, tractor6ProfitYuan,
      prem, shareWan: shares.shares[code] != null ? +(shares.shares[code] / 1e4).toFixed(1) : null,
      shareChg: chg ?? null, gates: g, ok, score, envLevel,
    });
  }
  rows.sort((a, b) => b.score - a.score);
  return rows;
}

function top3Of(rows) {
  return rows.filter((r) => r.ok).slice(0, 3).map((r, i) => ({
    ...r, rank: i + 1,
    plan: `${r.prem}% 溢价 · 14:30 复核溢价未收敛 → 15:00 前申购（按当日净值）· T+2 开盘卖出（预估净赚 ${+((r.prem - FEE * 100)).toFixed(2)}%，未计两日波动）${r.shareChg != null ? ` · 份额Δ${r.shareChg > 0 ? '+' : ''}${r.shareChg}%` : ''}`,
  }));
}

// ---------- 存档 + T+2 回填 + 胜率 ----------
let pickedDay = '';
export async function buildLofPick(state, force = false) {
  const day = state?.tradingDay || shDay();
  if (!force && pickedDay === day) return null;
  const shares = await ensureShares(day);
  await ensureQuotes(true, Object.keys(universeOf(shares)));
  await ensureNav(day);
  const dayInfo = bjParts();
  const rows = evaluate(universeOf(shares), quotesCache, navState.map, shares, '', dayInfo);
  // 行情为空（东财维护窗/熔断）绝不落盘：会把"空精选"锁死一天，下轮 tick 再试（宁缺勿错）
  if (!rows.length) return null;
  const top3 = top3Of(rows);
  // 空结果诊断（2026-11-16 用户"LOF套利有问题"：过关 0 时不解释原因 = 看起来像坏了）：
  // 溢价带内有多少只、被哪几关拦下、高溢价+暂停申购的"看得见吃不着"清单
  const gateFail = {};
  for (const r of rows) {
    if (r.prem == null || r.prem < 2) continue;
    for (const [k, v] of Object.entries(r.gates || {})) if (v === false) gateFail[k] = (gateFail[k] || 0) + 1;
  }
  const diag = {
    inBand: rows.filter((r) => r.prem != null && r.prem >= 2).length,
    gateFail,
    locked: rows.filter((r) => r.prem != null && r.prem >= 6 && (r.sgzt || '').includes('暂停'))
      .slice(0, 6).map((r) => `${r.name} 溢价${r.prem}%`),
  };
  const payload = {
    day, builtAt: Date.now(),
    rows: top3.map((r) => ({ code: r.code, name: r.name, cat: r.cat, prem: r.prem, nav: r.nav, navDate: r.navDate, price: r.price, amountYi: r.amountYi, sgzt: r.sgzt, shareChg: r.shareChg, score: r.score, plan: r.plan })),
    passed: rows.filter((r) => r.ok).length,
    diag,
    backfilled: false,
  };
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(archiveFile(day), JSON.stringify(payload));
  pickedDay = day;
  if (top3.length) {
    sendPush({
      title: '🧃 LOF套利 Top' + top3.length + ' · ' + top3.map((r) => r.name).slice(0, 2).join('/'),
      body: top3.map((r) => `${r.name} 溢价${r.prem}%（额${r.amountYi}亿${r.shareChg != null ? ` · 份额Δ${r.shareChg > 0 ? '+' : ''}${r.shareChg}%` : ''}）`).join(' | ') + ' · 14:30 复核溢价，15:00 前申购，T+2 开盘卖',
      priority: 'normal',
    }).catch(() => {});
  }
  return payload;
}

function universeOf(shares) {
  const uni = {};
  for (const [c] of Object.entries(shares.shares || {})) uni[c] = { mkt: c.startsWith('16') ? 'sz' : 'sh', name: shares.names?.[c] || '' };
  return uni;
}

export async function backfillLofArchive() {
  const day = shDay();
  const files = fs.existsSync(DATA_DIR) ? fs.readdirSync(DATA_DIR).filter((f) => /^archive-\d{8}\.json$/.test(f)) : [];
  for (const f of files) {
    const d0 = f.slice(8, 16);
    if (d0 >= day) continue;
    let a; try { a = JSON.parse(fs.readFileSync(path.join(DATA_DIR, f), 'utf8')); } catch { continue; }
    if (a.backfilled) continue;
    let dirty = false, allSet = a.rows.length > 0;
    // 行级回填（Top3 信号）
    for (const r of a.rows || []) {
      // 申购成本 = 信号日官方净值（信号时只有 T-1，收盘后补取）
      if (!Number.isFinite(r.entryNav)) {
        const navDay = await navOfDay(r.code, d0);
        if (navDay > 0) { r.entryNav = navDay; dirty = true; }
        else { allSet = false; continue; }
      }
      if (!Number.isFinite(r.exitOpen)) {
        const bars = historyState.bars[r.code] || [];
        const d0iso = `${d0.slice(0, 4)}-${d0.slice(4, 6)}-${d0.slice(6, 8)}`;
        const after = bars.filter((b) => b[0] > d0iso);
        if (after.length >= 2) {
          const t2 = after[1]; // T+1 确认、T+2 开盘卖
          r.exitOpen = t2[1];
          r.gross = +((t2[1] / r.entryNav - 1) * 100).toFixed(2);
          r.net = +(r.gross - FEE * 100).toFixed(2);
          r.high = +((t2[3] / r.entryNav - 1) * 100).toFixed(2);
          r.t1ClosePct = +((after[0][2] / r.entryNav - 1) * 100).toFixed(2); // T+1 收盘浮盈参考（中途可赎回?场内只能卖份额）
          dirty = true;
        } else allSet = false;
      }
    }
    if (allSet && a.rows.every((r) => Number.isFinite(r.net))) a.backfilled = true;
    if (dirty) fs.writeFileSync(path.join(DATA_DIR, f), JSON.stringify(a));
  }
  // 统计：Top3 信号 + 类别分层
  let n = 0, win = 0, netSum = 0, grossSum = 0, h5 = 0;
  const byCat = {};
  let best = null, worst = null;
  const days = new Set();
  for (const f of files) {
    let a; try { a = JSON.parse(fs.readFileSync(path.join(DATA_DIR, f), 'utf8')); } catch { continue; }
    if (!a.backfilled) continue;
    days.add(a.day);
    for (const r of a.rows || []) {
      if (!Number.isFinite(r.net)) continue;
      n++; win += r.net > 0 ? 1 : 0;
      netSum += r.net; grossSum += r.gross;
      if (r.high >= 5) h5++;
      const c = byCat[r.cat] || (byCat[r.cat] = { n: 0, win: 0, netSum: 0 });
      c.n++; c.win += r.net > 0 ? 1 : 0; c.netSum += r.net;
      if (!best || r.net > best.net) best = { name: r.name, day: a.day, net: r.net };
      if (!worst || r.net < worst.net) worst = { name: r.name, day: a.day, net: r.net };
    }
  }
  const catStats = {};
  for (const [k, c] of Object.entries(byCat)) catStats[k] = { n: c.n, winRate: Math.round((c.win / c.n) * 100), avgNet: +(c.netSum / c.n).toFixed(2) };
  return {
    days: days.size, n,
    winRate: n ? Math.round((win / n) * 100) : null,
    avgNet: n ? +(netSum / n).toFixed(2) : null,
    avgGross: n ? +(grossSum / n).toFixed(2) : null,
    high5Rate: n ? Math.round((h5 / n) * 100) : null,
    byCat: catStats,
    best, worst,
  };
}

// T+2 卖出提醒（2026-11-13 交易闭环补全）：9:25-9:35 窗口，当日恰为某档的 T+2 → 推 Bark（一次）
let exitPushKey = '';
export async function lofExitCheck() {
  const day = shDay();
  const bj = bjParts();
  if (bj.mins < 565 || bj.mins > 575) return;      // 9:25-9:35
  if (exitPushKey === day) return;
  const files = fs.existsSync(DATA_DIR) ? fs.readdirSync(DATA_DIR).filter((f) => /^archive-\d{8}\.json$/.test(f)) : [];
  const due = [];
  for (const f of files) {
    const d0 = f.slice(8, 16);
    if (d0 >= day) continue;
    let a; try { a = JSON.parse(fs.readFileSync(path.join(DATA_DIR, f), 'utf8')); } catch { continue; }
    for (const r of a.rows || []) {
      if (r.exitPushed) continue;
      // 9:25 盘前日线库尚未包含今日 K 线，改用交易日历 T+2（nextTradingDay 两次）判定，修复提醒永不触发 Bug
      const t2Day = nextTradingDay(nextTradingDay(d0));
      if (t2Day === day) due.push({ ...r, entryDay: d0 });
    }
  }
  if (!due.length) return;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  for (const f of files) {
    const fp = path.join(DATA_DIR, f);
    let a; try { a = JSON.parse(fs.readFileSync(fp, 'utf8')); } catch { continue; }
    let dirty = false;
    for (const r of a.rows || []) {
      if (due.some((x) => x.code === r.code && x.entryDay === a.day)) { r.exitPushed = true; dirty = true; }
    }
    if (dirty) fs.writeFileSync(fp, JSON.stringify(a));
  }
  exitPushKey = day;
  sendPush({
    title: '🧃 今日 T+2 卖出 · ' + due.slice(0, 2).map((r) => r.name).join('/'),
    body: due.map((r) => `${r.name}（${r.entryDay.slice(4, 6)}/${r.entryDay.slice(6, 8)} 申购 溢价${r.prem}%）→ 开盘集合竞价卖出`).join(' | ') + ' · 高开直接走，低开按纪律执行',
    priority: 'normal',
  }).catch(() => {});
}

// ---------- 每分钟调度入口 ----------
let lofInflight = false;
export async function lofmonTick(state) {
  if (lofInflight) return;
  lofInflight = true;
  try {
    const day = shDay();
    const bj = bjParts();
    const ph = state?.tick?.phase || '';
    const shares = await ensureShares(day);
    const uni = universeOf(shares);
  await ensureQuotes(false, Object.keys(uni));
    await ensureNav(day, Object.keys(uni));
    // 14:45 精选（15:00 前申购窗口）；收盘后 closed 也兜底补一次（文件幂等）
    if (bj.mins >= 885 && (ph === 'open' || ph === 'auction_end' || ph === 'closed')) {
      try { await buildLofPick(state); } catch { /* 幂等重试 */ }
    }
    // T+2 卖出提醒（9:25-9:35 窗口内自门控，幂等）
    try { await lofExitCheck(); } catch { /* 失败下轮再试 */ }
    try { await backfillLofArchive(); } catch { /* 回填失败下轮再试 */ }
  } catch { /* 不影响主行情 */ } finally { lofInflight = false; }
}

// 查询今日 T+2 到账待卖标的（页面顶部提醒用）
function listDueToday(day) {
  const due = [];
  try {
    const files = fs.existsSync(DATA_DIR) ? fs.readdirSync(DATA_DIR).filter((f) => /^archive-\d{8}\.json$/.test(f)) : [];
    for (const f of files) {
      const d0 = f.slice(8, 16);
      if (d0 >= day) continue;
      const a = JSON.parse(fs.readFileSync(path.join(DATA_DIR, f), 'utf8'));
      const t2Day = nextTradingDay(nextTradingDay(d0));
      if (t2Day === day) {
        for (const r of a.rows || []) due.push({ ...r, entryDay: d0, exitDay: day });
      }
    }
  } catch { /* ignore */ }
  return due;
}

// ---------- HTTP 组装 ----------
export async function buildLofmon(state) {
  const day = state?.tradingDay || shDay();
  const shares = sharesCache || (await ensureShares(day));
  const uni = universeOf(shares);
  const allCodes = Object.keys(uni);
  await ensureQuotes(false, allCodes);
  const anchorMap = await getAnchorQuotes().catch(() => ({}));
  // 对活跃/高溢价前 60 只按日拉取东财真实单日申购限额与费率（带当日磁盘缓存，不阻塞后续请求）
  const preRanked = allCodes
    .filter((c) => quotesCache.map[c]?.price > 0)
    .map((c) => {
      const q = quotesCache.map[c];
      const nv = navState.map[c];
      const prem = nv?.nav > 0 ? ((q.price / nv.nav - 1) * 100) : -99;
      return { c, prem, amt: q.amount || 0 };
    })
    .filter((x) => x.prem >= 0.8 || x.amt >= 5e6)
    .sort((a, b) => b.prem - a.prem)
    .slice(0, 60)
    .map((x) => x.c);
  const limitMap = await ensureLimits(day, preRanked).catch(() => limitsState.map);

  const dayInfo = bjParts();
  const envLevel = state?.tick?.env?.level || '';
  const rows = evaluate(uni, quotesCache, navState.map, shares, envLevel, dayInfo, limitMap, anchorMap);
  let pick = null;
  try { pick = JSON.parse(fs.readFileSync(archiveFile(day), 'utf8')); } catch { /* 未生成 */ }
  let backtest = null;
  try { backtest = await backfillLofArchive(); } catch { /* 忽略 */ }
  const okRows = rows.filter((r) => r.ok).length;
  const tractorPool = rows.filter((r) => r.isTractor).sort((a, b) => (b.tractor6ProfitYuan || 0) - (a.tractor6ProfitYuan || 0)).slice(0, 8);
  const largePool = rows.filter((r) => r.ok && !r.isTractor).slice(0, 6);
  const lockedHigh = rows.filter((r) => (r.prem ?? 0) >= 5 && (r.sgzt || '').includes('暂停')).slice(0, 6);
  const dueToday = listDueToday(day);
  return {
    day,
    sharesDate: shares.dataDate,
    navAt: navState.map && Object.keys(navState.map).length ? navState.at : null,
    universe: allCodes.length,
    quotesCount: Object.keys(quotesCache.map || {}).length,
    quoteSrc: quotesCache.src || '',
    thresholds: { premMin: PREM_MIN, amtMinYi: AMT_MIN / 1e8, shareCrowd: SHARE_CROWD, navLagMax: NAV_LAG_MAX, navLagQdii: NAV_LAG_QDII, feePct: +(FEE * 100).toFixed(2) },
    envLevel,
    rows: rows.slice(0, 120),
    tractorPool,
    largePool,
    lockedHigh,
    dueToday,
    okRows, pick, backtest,
    note: 'v3 对齐集思录实战口径：接入东财移动端真实单日申购限额(MAXSG)与一折费率 + 底层指数/ETF锚定估算实时溢价 + 24h腾讯行情兜底，拆分「限购拖拉机池（含一拖六预估赚）」与「大额可套利池」。',
  };
}
