// ⚡ 多源竞速极速快讯引擎（6 路并行 + 跨源语义去重 + 英文自动中译 + 关键词精准 Bark 推送）：
//   1. 方程式新闻 (eqn.news)：原生 WS 毫秒级主频道 + 2.5s ETag 零流量全 15 频道（中英双语 + AI摘要）
//   2. Synoptic (synoptic.com)：已接入 Reader API Key 0秒实时 WS + 6路高价值公开流直连（特朗普 Truth Social / 白宫行政令 / 关税 / CPI·PPI·非农 / 上新币 / 彭博路透FT）
//   3. 交易所官网 0ms 直连：Binance CMS (catalogId=48) + Bithumb Notices（物理一手，跳过任何中转）
//   4. SEC EDGAR 8-K 实时 Atom 流：按核心美股 CIK 白名单零噪音直收（CEO变动/重大协议/业绩预警物理一手）
//   5. 美股通稿一手源：GlobeNewswire + PR Newswire 科技通稿 RSS（仅收录命中自选美股/关键词的高价值通稿）
//   6. TreeNews (news.treeofalpha.com)：免 Key WS 直连 2,000+ 欧美核心 X 账号与项目博客
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ProxyAgent, WebSocket as UndiciWS, fetch as undiciFetch } from 'undici';
import { sendPush } from './push.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, '..', 'data');
const CFG_FILE = path.join(DATA_DIR, 'eqn-config.json');
const CACHE_FILE = path.join(DATA_DIR, 'eqn-news.json');
const PUSH_STATE_FILE = path.join(DATA_DIR, 'eqn-push-state.json');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36';
const SEC_UA = 'KanpanMonitor research@kanpan.io';

const EQN_REST_URL = 'https://api.eqn.news/public/v1/news?channel=all&limit=45';
const EQN_WS_URL = 'wss://api.eqn.news/public/ws';

const TREENEWS_WS_URL = 'wss://news.treeofalpha.com/ws';
const TREENEWS_REST_URL = 'https://news.treeofalpha.com/api/news?limit=25';

const BINANCE_LISTING_URL = 'https://www.binance.com/bapi/composite/v1/public/cms/article/list/query?type=1&catalogId=48&pageNo=1&pageSize=8';
const BITHUMB_NOTICE_URL = 'https://api.bithumb.com/v1/notices?count=8';
const SEC_8K_ATOM_URL = 'https://www.sec.gov/cgi-bin/browse-edgar?action=getcurrent&type=8-K&count=20&output=atom';
const GLOBENEWSWIRE_RSS = 'https://www.globenewswire.com/RssFeed/orgclass/1/feedTitle/GlobeNewswire%20-%20News%20about%20Public%20Companies';
const PRNEWSWIRE_TECH_RSS = 'https://www.prnewswire.com/rss/technology-latest-news/technology-latest-news-list.rss';

// Synoptic 精选 6 路高价值流（均已实测 HTTP 200 & WS 连通）
const SYNOPTIC_STREAMS = [
  { id: '01JEYDKB3PH1WJ1BANH2V0H9HP', label: '特朗普 Truth Social', channels: ['synoptic', 'trump', 'macro', 'tradfi'], strictFilter: false },
  { id: '01JEBJDBPPDYDSVRYM4SKT8XY7', label: '白宫/行政令', channels: ['synoptic', 'macro', 'tradfi'], strictFilter: false },
  { id: '01JR64FD6DR3W9ZPETYTDVPH7C', label: '关税动态', channels: ['synoptic', 'macro', 'tradfi'], strictFilter: false },
  { id: '01J366F54MX6HBQHATHN7CHS06', label: '美国宏观数据(CPI/PPI/非农)', channels: ['synoptic', 'macro', 'tradfi'], strictFilter: false },
  { id: '01JTJJHTN2G6P6MDTMHB42JBYA', label: '交易所上新(Synoptic)', channels: ['synoptic', 'binance', 'korea'], strictFilter: false },
  { id: '01KWY8AA9Y1H62Z34JVJ8P1KZ1', label: '海外主流财经(彭博/路透/FT)', channels: ['synoptic_media', 'tradfi'], strictFilter: true, noPush: true },
];
const SYNOPTIC_STREAM_MAP = new Map(SYNOPTIC_STREAMS.map((s) => [s.id, s]));

// 核心美股 CIK -> Ticker 映射（SEC EDGAR 8-K 零噪音一手监控）
const TICKER_TO_CIK = {
  NVDA: '0001045810',
  TSLA: '0001318605',
  AAPL: '0000320193',
  MSFT: '0000789019',
  AMZN: '0001018724',
  GOOGL: '0001652044',
  GOOG: '0001652044',
  META: '0001326801',
  AMD: '0000002488',
  MU: '0000723125',
  AVGO: '0001730168',
  PLTR: '0001321655',
  COIN: '0001679788',
  MSTR: '0001050446',
  ORCL: '0001341439',
  INTC: '0000050863',
  QCOM: '0000804328',
  SMCI: '0001375365',
  ARM: '0001973239',
  TSM: '0001046179',
  NFLX: '0001065280',
  BABA: '0001577552',
  PDD: '0001737806',
  CRWD: '0001535527',
  SNOW: '0001640147',
  HOOD: '0001783879',
  MRVL: '0001835632',
  SNDK: '0002023554',
};
const CIK_TO_TICKER = new Map();
for (const [ticker, cik] of Object.entries(TICKER_TO_CIK)) {
  CIK_TO_TICKER.set(cik.replace(/^0+/, ''), ticker);
}

const SEC_ITEM_DESC = {
  '1.01': '重大协议/合同',
  '1.02': '终止重大协议',
  '1.03': '破产/接管',
  '1.05': '重大网络安全事件',
  '2.01': '重大收购/资产出售',
  '2.02': '财报/经营业绩',
  '2.05': '裁员/重组',
  '2.06': '重大资产减值',
  '3.01': '退市/不合规通知',
  '4.02': '财报重述警告',
  '5.01': '控制权变更',
  '5.02': 'CEO/高管/董事变动',
  '7.01': 'FD重大信息披露',
  '8.01': '重大突发事件',
};

const DEFAULT_CFG = {
  pushEnabled: true,
  allowNightPush: false, // 22:30~08:45 默认不吵醒（熬鹰跟单与S级内幕单独穿透）
  pushChannels: ['main', 'binance', 'korea', 'tfmoves', 'synoptic', 'trump', 'macro', 'direct', 'sec'],
  keywords: [
    'NVDA', '英伟达', '黄仁勋', 'Jensen',
    'TSLA', '特斯拉', '美联储', 'Fed', '降息', '加息', 'CPI', 'PPI', '非农',
    '关税', 'tariff', '特朗普', 'Trump',
    '币安上线', 'Binance Will List', 'Upbit', 'Bithumb', 'Hyperliquid', 'OpenAI', 'DeepSeek', 'Anthropic',
  ],
  secWatchlist: [
    'NVDA', 'TSLA', 'AMD', 'MU', 'META', 'AAPL', 'MSFT', 'AMZN', 'GOOGL',
    'AVGO', 'PLTR', 'COIN', 'MSTR', 'TSM', 'ORCL', 'SMCI', 'ARM', 'HOOD',
  ],
  pushExchangeListing: true,
  pushSecWatchlist: true,
  dailyPushMax: 8,
  cooldownSec: 600,
  globalGapSec: 300,
  enableSynoptic: true,
  enableDirectExchange: true,
  enableSec8k: true,
  enableNewswires: true,
  enableTreeNews: true,
  autoTranslateZh: true,
  synopticApiKey: '',
};

const proxyCandidates = [
  process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy || '',
  'http://127.0.0.1:7897',
  '',
].filter((v, i, a) => a.indexOf(v) === i);

let preferredProxyIdx = 0;

function getDispatcher(idx = preferredProxyIdx) {
  const p = proxyCandidates[idx] || proxyCandidates[0] || '';
  return p ? new ProxyAgent(p) : undefined;
}

async function fetchWithProxy(url, opts = {}) {
  const order = [
    preferredProxyIdx,
    ...proxyCandidates.map((_, i) => i).filter((i) => i !== preferredProxyIdx),
  ];
  let lastErr = null;
  for (const idx of order) {
    const p = proxyCandidates[idx];
    try {
      const dispatcher = p ? new ProxyAgent(p) : undefined;
      const r = await undiciFetch(url, { ...opts, dispatcher });
      preferredProxyIdx = idx;
      return r;
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error('fetch failed');
}

function maskKey(k) {
  const s = String(k || '').trim();
  if (!s) return '';
  if (s.length <= 8) return `${s.slice(0, 2)}***`;
  return `${s.slice(0, 4)}…${s.slice(-4)}`;
}

function loadCfg() {
  try {
    if (fs.existsSync(CFG_FILE)) {
      const saved = JSON.parse(fs.readFileSync(CFG_FILE, 'utf8'));
      const merged = { ...DEFAULT_CFG, ...saved };
      // 自动补齐新增通道到旧配置，避免老用户收不到新源推送
      const chSet = new Set(merged.pushChannels || []);
      for (const extra of ['synoptic', 'trump', 'macro', 'direct', 'sec', 'wire', 'treenews']) {
        if (!saved._v2Channels) chSet.add(extra);
      }
      merged.pushChannels = [...chSet];
      return merged;
    }
  } catch { /* ignore */ }
  return { ...DEFAULT_CFG };
}
let eqnCfg = loadCfg();

export function getEqnConfig() {
  const { synopticApiKey, _v2Channels, ...pub } = eqnCfg;
  return {
    ...pub,
    hasSynopticKey: !!String(synopticApiKey || '').trim(),
    synopticApiKeyMasked: maskKey(synopticApiKey),
  };
}

export function setEqnConfig(patch = {}) {
  const next = { ...eqnCfg, _v2Channels: true };
  for (const k of [
    'pushEnabled', 'allowNightPush', 'pushExchangeListing', 'pushSecWatchlist',
    'enableSynoptic', 'enableDirectExchange', 'enableSec8k', 'enableNewswires', 'enableTreeNews', 'autoTranslateZh',
  ]) {
    if (k in patch) next[k] = !!patch[k];
  }
  if (Array.isArray(patch.pushChannels)) {
    next.pushChannels = patch.pushChannels.map((s) => String(s).trim()).filter(Boolean);
  }
  if (Array.isArray(patch.keywords)) {
    next.keywords = [...new Set(patch.keywords.map((s) => String(s).trim()).filter(Boolean))].slice(0, 80);
  } else if (typeof patch.keywordsText === 'string') {
    next.keywords = [...new Set(patch.keywordsText.split(/[,，\n、;；]+/).map((s) => s.trim()).filter(Boolean))].slice(0, 80);
  }
  if (Array.isArray(patch.secWatchlist)) {
    next.secWatchlist = [...new Set(patch.secWatchlist.map((s) => String(s).trim().toUpperCase()).filter(Boolean))].slice(0, 40);
  } else if (typeof patch.secWatchlistText === 'string') {
    next.secWatchlist = [...new Set(patch.secWatchlistText.split(/[,，\n、;；\s]+/).map((s) => s.trim().toUpperCase()).filter(Boolean))].slice(0, 40);
  }
  if ('dailyPushMax' in patch && Number.isFinite(Number(patch.dailyPushMax))) {
    next.dailyPushMax = Math.max(1, Math.min(80, Math.round(Number(patch.dailyPushMax))));
  }
  if ('cooldownSec' in patch && Number.isFinite(Number(patch.cooldownSec))) {
    next.cooldownSec = Math.max(15, Math.min(1800, Math.round(Number(patch.cooldownSec))));
  }
  let synKeyChanged = false;
  if (patch.clearSynopticKey) {
    next.synopticApiKey = '';
    synKeyChanged = true;
  } else if (typeof patch.synopticApiKey === 'string' && patch.synopticApiKey.trim()) {
    const trimmed = patch.synopticApiKey.trim();
    if (trimmed !== next.synopticApiKey) {
      next.synopticApiKey = trimmed;
      synKeyChanged = true;
    }
  }
  eqnCfg = next;
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(CFG_FILE, JSON.stringify(eqnCfg, null, 2));
  } catch { /* ignore */ }
  if (synKeyChanged && started) {
    reconnectSynopticAuthWs();
  }
  return getEqnConfig();
}

// ---------- 轻量并发受控 EN -> ZH 自动机翻（免费 Google Translate GTX，带缓存） ----------
const trCache = new Map();
let trInFlight = 0;
const trQueue = [];

function runTrQueue() {
  while (trInFlight < 2 && trQueue.length > 0) {
    const job = trQueue.shift();
    trInFlight += 1;
    doTranslate(job.text)
      .then((zh) => job.resolve(zh))
      .catch(() => job.resolve(''))
      .finally(() => {
        trInFlight -= 1;
        runTrQueue();
      });
  }
}

async function doTranslate(text) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 360);
  if (!clean) return '';
  if (/[\u4e00-\u9fa5]{4,}/.test(clean)) return clean;
  if (trCache.has(clean)) return trCache.get(clean);
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=zh-CN&dt=t&q=${encodeURIComponent(clean)}`;
  const r = await fetchWithProxy(url, {
    headers: { 'User-Agent': UA },
    signal: AbortSignal.timeout(4500),
  });
  if (!r.ok) return '';
  const j = await r.json();
  const zh = Array.isArray(j?.[0]) ? j[0].map((p) => p?.[0] || '').join('').trim() : '';
  if (zh) {
    trCache.set(clean, zh);
    if (trCache.size > 400) {
      const first = trCache.keys().next().value;
      trCache.delete(first);
    }
  }
  return zh;
}

function enqueueTranslate(text) {
  if (!eqnCfg.autoTranslateZh) return Promise.resolve('');
  const clean = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 360);
  if (!clean || /[\u4e00-\u9fa5]{4,}/.test(clean)) return Promise.resolve('');
  if (trCache.has(clean)) return Promise.resolve(trCache.get(clean));
  if (trQueue.length > 35) return Promise.resolve('');
  return new Promise((resolve) => {
    trQueue.push({ text: clean, resolve });
    runTrQueue();
  });
}

// ---------- 新闻内存库（最多留 260 条） ----------
let items = (() => {
  try {
    const arr = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'));
    return Array.isArray(arr)
      ? arr.slice(0, 260).map((x) => (x && !x.engine ? { ...x, engine: 'eqn' } : x))
      : [];
  } catch { return []; }
})();

let saveTimer = null;
function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.writeFileSync(CACHE_FILE, JSON.stringify(items.slice(0, 260)));
    } catch { /* ignore */ }
  }, 2000);
}

const seenKeys = new Set(items.map((x) => x.key));
const persistedPush = (() => {
  try {
    if (fs.existsSync(PUSH_STATE_FILE)) return JSON.parse(fs.readFileSync(PUSH_STATE_FILE, 'utf8'));
  } catch { /* ignore */ }
  return {};
})();
const pushedKeys = new Set(Array.isArray(persistedPush.pushedKeys) ? persistedPush.pushedKeys.slice(-1000) : []);
const kwCooldown = new Map();
const pushState = {
  dayKey: String(persistedPush.dayKey || ''),
  todayCount: Number(persistedPush.todayCount || 0),
  lastAt: Number(persistedPush.lastAt || 0),
};
function savePushState() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(PUSH_STATE_FILE, JSON.stringify({
      dayKey: pushState.dayKey,
      todayCount: pushState.todayCount,
      lastAt: pushState.lastAt,
      pushedKeys: [...pushedKeys].slice(-1000),
    }));
  } catch { /* ignore */ }
}

const status = {
  wsConnected: false,
  wsMsgs: 0,
  wsReconnects: 0,
  restPolls: 0,
  rest304s: 0,
  lastRestAt: 0,
  lastNewsAt: 0,
  lastErr: null,
  engines: {
    eqn: { ok: false, mode: 'WS+ETag', count: 0, lastAt: 0, note: '初始化中' },
    synoptic: { ok: false, mode: '6路流WS', authRealtime: false, count: 0, lastAt: 0, note: '初始化中' },
    direct: { ok: false, mode: '0ms官网直连', count: 0, lastAt: 0, note: 'Binance+Bithumb' },
    sec: { ok: false, mode: '8-K Atom', count: 0, lastAt: 0, note: '核心美股一手' },
    wire: { ok: false, mode: '美股通稿', count: 0, lastAt: 0, note: 'GNW+PRN' },
    treenews: { ok: false, mode: 'WS', count: 0, lastAt: 0, note: '2000+ X/博客' },
  },
};

const primedByEngine = {
  eqn: false,
  synoptic: false,
  direct: false,
  sec: false,
  wire: false,
  treenews: false,
};

const LISTING_RE = /\b(will list|new listing|futures will launch|perpetual contract|stock options|listing on upbit|listed on bithumb|market support)\b|上线.*(现货|永续合约|交易对|期权)|新增.*交易对|上币公告|원화 마켓 추가|거래지원/i;

// 过滤海外综合媒体中的体育/娱乐噪音（保留财经、宏观、科技、芯片、AI、加密、地缘、政策）
const FINANCE_TECH_RE = /\b(fed|fomc|powell|cpi|ppi|gdp|payroll|tariff|trump|white house|treasury|sec|nasdaq|s&p|dow|stock|shares|earnings|revenue|merger|acquire|antitrust|chip|semiconductor|ai|nvidia|nvda|tesla|tsla|apple|aapl|microsoft|msft|meta|amazon|amzn|google|alphabet|amd|broadcom|avgo|micron|tsmc|openai|anthropic|deepseek|bitcoin|btc|ethereum|eth|crypto|binance|coinbase|solana|oil|opec|gold|bond|yield|china|taiwan|iran|russia|ukraine|sanction|rate cut|rate hike|inflation|recession|bank|ipo|layoff|ceo|fda)\b/i;
const SPORTS_NOISE_RE = /\/athletic\/|\b(premier league|champions league|west ham|club brugge|nfl|nba|mlb|nhl|fifa|world cup|quarterback|touchdown|box office|grammy|oscar|album review|recipe|crossword|horoscope)\b/i;

function keywordMatches(hay, rawKw) {
  const k = String(rawKw || '').trim();
  if (!k) return false;
  // 纯英文/数字关键词必须走单词边界 \b...\b，彻底杜绝 skipping 命中 PPI、federal 命中 Fed！
  if (/^[A-Za-z0-9][A-Za-z0-9 ._-]*$/.test(k)) {
    const esc = k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?<![A-Za-z0-9])${esc}(?![A-Za-z0-9])`, 'i').test(hay);
  }
  return hay.toLowerCase().includes(k.toLowerCase());
}

function matchKeywords(item) {
  const hay = `${item.zh || ''}\n${item.en || ''}\n${(item.coins || []).join(' ')}`;
  const hits = [];
  for (const kw of eqnCfg.keywords || []) {
    const k = String(kw || '').trim();
    if (!k) continue;
    if (keywordMatches(hay, k)) hits.push(k);
  }
  const chs = item.channels || [];
  if (eqnCfg.pushExchangeListing && (chs.includes('binance') || chs.includes('korea') || item.engine === 'direct') && LISTING_RE.test(hay)) {
    if (!hits.includes('交易所上新')) hits.push('交易所上新');
  }
  if (eqnCfg.pushSecWatchlist && item.engine === 'sec') {
    const tk = item.coins?.[0];
    if (tk && !hits.includes(`SEC:${tk}`)) hits.push(`SEC:${tk}`);
  }
  return hits;
}

// 报刊专栏/脱口秀/八卦小报不触发 Bark（仍在网页信息流里展示）
const TABLOID_NO_PUSH_RE = /\b(dailymail|jimmy kimmel|late night|forbes\.com|fortune\.com|theguardian\.com|abcnews\.com|people\.com|tmz|variety|hollywood|op-ed|opinion:|podcast|newsletter)\b/i;

function maybePushItem(item) {
  if (!primedByEngine[item.engine || 'eqn'] || !eqnCfg.pushEnabled) return;
  if (pushedKeys.has(item.key)) return;
  if (Date.now() - (item.time || 0) > 180_000) return;

  // 杂志媒体流（Synoptic News Outlets Free）与 TreeNews 仅作网页流浏览，不轰炸 Bark
  const chs = item.channels || [];
  if (chs.includes('synoptic_media') || item.engine === 'treenews' || item.engine === 'wire') return;
  if (TABLOID_NO_PUSH_RE.test(`${item.en || ''} ${item.sourceUrl || ''}`)) return;

  const allowedChs = new Set(eqnCfg.pushChannels || []);
  if (chs.length > 0 && !chs.some((c) => allowedChs.has(c))) return;

  const hits = matchKeywords(item);
  if (hits.length === 0) return;

  const now = Date.now();
  const dayKey = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date(now));
  if (pushState.dayKey !== dayKey) {
    pushState.dayKey = dayKey;
    pushState.todayCount = 0;
  }
  if (pushState.todayCount >= (eqnCfg.dailyPushMax ?? 8)) return;

  // 全局间隔防连轰（默认 5 分钟；交易所官网直连上新 / SEC 8-K 例外缩至 60 秒）
  const isUrgentPrimary = item.engine === 'direct' || item.engine === 'sec' || hits.includes('交易所上新');
  const minGapMs = isUrgentPrimary ? 60_000 : ((eqnCfg.globalGapSec ?? 300) * 1000);
  if (pushState.lastAt && now - pushState.lastAt < minGapMs) return;

  const topicKey = hits[0].toLowerCase();
  const lastK = kwCooldown.get(topicKey) || 0;
  if (now - lastK < (eqnCfg.cooldownSec ?? 600) * 1000) return;

  pushedKeys.add(item.key);
  if (pushedKeys.size > 1500) {
    const first = pushedKeys.values().next().value;
    pushedKeys.delete(first);
  }
  kwCooldown.set(topicKey, now);
  pushState.todayCount += 1;
  pushState.lastAt = now;
  item.pushed = true;
  item.matchedKeywords = hits;
  savePushState();

  const bodyText = (item.zh || item.en || '').replace(/\s+/g, ' ').trim();
  const engineBadge = ENGINE_LABELS[item.engine] || item.engine || '快讯';
  const srcTag = item.source ? `[${engineBadge}·${item.source}] ` : `[${engineBadge}] `;
  const title = `⚡ 极速快讯 · ${hits.slice(0, 2).join('/')}`;
  const body = `${srcTag}${bodyText.slice(0, 145)}`;
  sendPush({
    title,
    body,
    url: item.sourceUrl || item.url || 'https://eqn.news/',
    priority: isUrgentPrimary ? 'critical' : 'normal',
    bypassQuiet: isUrgentPrimary || eqnCfg.allowNightPush,
    force: false, // 不再绕过 push.js 全局节流与防重推闸门！
  }).catch(() => {});
}

const ENGINE_LABELS = {
  eqn: 'EQN',
  synoptic: 'Synoptic',
  direct: '官网直连',
  sec: 'SEC 8-K',
  wire: '一手通稿',
  treenews: 'TreeNews',
};

function extractNoFromUrl(u) {
  const m = String(u || '').match(/\/(\d+)(?:$|\?)/);
  return m ? Number(m[1]) : null;
}

// 跨源语义指纹 & 相似度去重（15 分钟窗口内同事件合并，保留首发源，同时用后到源的中文/AI摘要补全）
function tokenizeForDedupe(str) {
  const s = String(str || '')
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/\[[^\]]{1,30}\]/g, ' ')
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, ' ')
    .trim();
  if (!s) return new Set();
  const parts = s.split(/\s+/).filter((w) => w.length >= 2);
  // 对中文短语切 2-gram，方便跨源中英/中文比对
  const out = new Set();
  for (const w of parts) {
    if (/[\u4e00-\u9fa5]/.test(w)) {
      for (let i = 0; i < w.length - 1; i++) out.add(w.slice(i, i + 2));
    } else if (!STOP_WORDS.has(w)) {
      out.add(w);
    }
  }
  return out;
}

const STOP_WORDS = new Set(['the', 'and', 'for', 'with', 'from', 'that', 'this', 'will', 'has', 'have', 'are', 'was', 'were', 'been', 'into', 'over', 'after', 'says', 'said', 'news', 'update', 'breaking', 'alert']);

function jaccardSim(a, b) {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const t of a) if (b.has(t)) inter += 1;
  const union = a.size + b.size - inter;
  return union ? inter / union : 0;
}

function normUrl(u) {
  return String(u || '').trim().replace(/^https?:\/\/(www\.)?/, '').replace(/[?#].*$/, '').replace(/\/+$/, '').toLowerCase();
}

function findExistingIndex(key, no, raw) {
  // 1. 精确 key 或 eqn no 命中
  const exact = items.findIndex((x) => x.key === key || (no && x.no === no));
  if (exact >= 0) return exact;

  // 2. 相同原文 URL 命中（15分钟~2小时内）
  const u1 = normUrl(raw.sourceUrl || raw.url);
  if (u1 && u1.length > 16) {
    const byUrl = items.findIndex((x) => {
      const xu = normUrl(x.sourceUrl || x.url);
      return xu && xu === u1;
    });
    if (byUrl >= 0) return byUrl;
  }

  // 3. 15 分钟窗口内高语义重合跨源去重
  const ts = raw.time || Date.now();
  const toks = tokenizeForDedupe(`${raw.en || ''} ${raw.zh || ''}`);
  if (toks.size < 4) return -1;
  for (let i = 0; i < Math.min(items.length, 60); i++) {
    const x = items[i];
    if (Math.abs((x.time || 0) - ts) > 15 * 60_000) continue;
    const xToks = tokenizeForDedupe(`${x.en || ''} ${x.zh || ''}`);
    if (xToks.size < 4) continue;
    if (jaccardSim(toks, xToks) >= 0.56) return i;
  }
  return -1;
}

function upsertItem(raw, { engine = 'eqn', via = 'REST', skipTranslate = false } = {}) {
  const no = raw.no != null ? Number(raw.no) : (engine === 'eqn' ? extractNoFromUrl(raw.url) : null);
  const key = raw.key
    || (no ? `no_${no}` : `${engine}_${(raw.id || raw.sourceUrl || raw.url || raw.en || raw.zh || '').slice(0, 88)}`);
  const idx = findExistingIndex(key, no, raw);

  const incomingChannels = Array.isArray(raw.channels) && raw.channels.length ? raw.channels : ['main'];
  const merged = idx >= 0
    ? {
        ...items[idx],
        no: no || items[idx].no,
        // 竞速：保留更早到达/发布时间与首发引擎
        time: Math.min(raw.time || Date.now(), items[idx].time || Date.now()),
        channels: [...new Set([...(items[idx].channels || []), ...incomingChannels])],
        source: items[idx].source || raw.source || '',
        zh: items[idx].zh || raw.zh || '',
        en: items[idx].en || raw.en || '',
        coins: [...new Set([...(items[idx].coins || []), ...(raw.coins || [])])].slice(0, 8),
        url: items[idx].url || raw.url || '',
        sourceUrl: items[idx].sourceUrl || raw.sourceUrl || '',
        ai: items[idx].ai || raw.ai || null,
        engine: items[idx].engine || engine,
        via: items[idx].via || via,
        alsoVia: items[idx].engine && items[idx].engine !== engine
          ? [...new Set([...(items[idx].alsoVia || []), engine])]
          : (items[idx].alsoVia || []),
      }
    : {
        key,
        no,
        time: raw.time || Date.now(),
        receivedAt: Date.now(),
        channels: [...new Set(incomingChannels)],
        source: raw.source || ENGINE_LABELS[engine] || '',
        zh: raw.zh || '',
        en: raw.en || '',
        coins: Array.isArray(raw.coins) ? raw.coins.slice(0, 8) : [],
        url: raw.url || '',
        sourceUrl: raw.sourceUrl || '',
        ai: raw.ai || null,
        engine,
        via,
        alsoVia: [],
        pushed: false,
        matchedKeywords: [],
      };

  // 如果 EQN 后到且带有高质量人工中文，覆盖此前机翻
  if (idx >= 0 && engine === 'eqn' && raw.zh && items[idx].autoTranslated) {
    merged.zh = raw.zh;
    merged.autoTranslated = false;
  }

  merged.matchedKeywords = matchKeywords(merged);

  const isBrandNew = idx < 0 && !seenKeys.has(key);
  seenKeys.add(key);
  if (seenKeys.size > 3000) {
    const first = seenKeys.values().next().value;
    seenKeys.delete(first);
  }

  if (idx >= 0) {
    items[idx] = merged;
  } else {
    items.unshift(merged);
    items.sort((a, b) => (b.time || 0) - (a.time || 0));
    if (items.length > 260) items = items.slice(0, 260);
  }

  status.lastNewsAt = Math.max(status.lastNewsAt, merged.time || 0);
  if (status.engines[engine]) {
    status.engines[engine].lastAt = Date.now();
    if (isBrandNew) status.engines[engine].count += 1;
  }
  scheduleSave();

  // 英文源异步自动机翻（仅对新条目且近 6 小时内，翻译完后顺便再跑一次中文关键词检测）
  if (!skipTranslate && !merged.zh && merged.en && (Date.now() - (merged.time || 0) < 6 * 3600_000)) {
    const targetKey = merged.key;
    enqueueTranslate(merged.en).then((zh) => {
      if (!zh) return;
      const cur = items.find((x) => x.key === targetKey);
      if (!cur || cur.zh) return;
      cur.zh = zh;
      cur.autoTranslated = true;
      cur.matchedKeywords = matchKeywords(cur);
      scheduleSave();
      if (!cur.pushed && Date.now() - (cur.time || 0) < 120_000) {
        maybePushItem(cur);
      }
    });
  }

  if (isBrandNew || !merged.pushed) {
    if (isBrandNew || (Date.now() - (merged.time || 0) < 90_000)) {
      maybePushItem(merged);
    }
  }
}

// =========================================================================
// 引擎 1：方程式新闻 (eqn.news) — WS 毫秒级 + 2.5s ETag 全频道
// =========================================================================
let eqnWsPing = null;
let eqnWsDelay = 3000;

function connectEqnWs() {
  try {
    const dispatcher = getDispatcher();
    const ws = new UndiciWS(EQN_WS_URL, dispatcher ? { dispatcher } : undefined);
    ws.addEventListener('open', () => {
      status.wsConnected = true;
      status.engines.eqn.ok = true;
      status.engines.eqn.note = 'WS秒级+ETag在线';
      eqnWsDelay = 3000;
      clearInterval(eqnWsPing);
      eqnWsPing = setInterval(() => {
        try { if (ws.readyState === 1) ws.send('ping'); } catch { /* ignore */ }
      }, 28_000);
    });
    ws.addEventListener('message', (ev) => {
      const txt = String(ev.data || '').trim();
      if (!txt || txt === 'pong') return;
      try {
        const d = JSON.parse(txt);
        status.wsMsgs += 1;
        const tsMs = d.timestamp ? (Number(d.timestamp) > 1e12 ? Number(d.timestamp) : Number(d.timestamp) * 1000) : Date.now();
        const title = String(d.news_title || '').trim();
        const isZh = /[\u4e00-\u9fa5]/.test(title);
        upsertItem({
          time: tsMs,
          channels: ['main'],
          source: d.source_name || 'EquationNews',
          zh: isZh ? title : '',
          en: isZh ? '' : title,
          coins: Array.isArray(d.coins_included) ? d.coins_included : [],
          url: d.url || '',
        }, { engine: 'eqn', via: 'WS' });
      } catch { /* ignore */ }
    });
    ws.addEventListener('close', () => {
      status.wsConnected = false;
      clearInterval(eqnWsPing);
      status.wsReconnects += 1;
      setTimeout(connectEqnWs, eqnWsDelay);
      eqnWsDelay = Math.min(30_000, Math.round(eqnWsDelay * 1.5));
    });
    ws.addEventListener('error', () => {
      try { ws.close(); } catch { /* ignore */ }
    });
  } catch {
    setTimeout(connectEqnWs, eqnWsDelay);
  }
}

let lastEtag = '';
let restInFlight = false;

export async function pollEqnRest(force = false) {
  if (restInFlight) return;
  restInFlight = true;
  try {
    const order = [
      preferredProxyIdx,
      ...proxyCandidates.map((_, i) => i).filter((i) => i !== preferredProxyIdx),
    ];
    let ok = false;
    for (const idx of order) {
      const p = proxyCandidates[idx];
      try {
        const dispatcher = p ? new ProxyAgent(p) : undefined;
        const headers = { 'User-Agent': UA, Accept: 'application/json' };
        if (lastEtag && !force) headers['If-None-Match'] = lastEtag;
        const r = await undiciFetch(EQN_REST_URL, { dispatcher, headers, signal: AbortSignal.timeout(8000) });
        status.restPolls += 1;
        status.lastRestAt = Date.now();
        if (r.status === 304) {
          status.rest304s += 1;
          preferredProxyIdx = idx;
          status.lastErr = null;
          status.engines.eqn.ok = true;
          ok = true;
          break;
        }
        if (!r.ok) continue;
        const etag = r.headers.get('etag');
        if (etag) lastEtag = etag;
        const j = await r.json();
        const list = Array.isArray(j?.items) ? j.items : [];
        for (const x of [...list].reverse()) {
          const ts = x.time ? Date.parse(x.time) : Date.now();
          upsertItem({
            no: x.no,
            time: Number.isFinite(ts) ? ts : Date.now(),
            channels: Array.isArray(x.channels) ? x.channels : ['main'],
            source: x.source || '',
            zh: x.zh || '',
            en: x.en || '',
            coins: Array.isArray(x.coins) ? x.coins : [],
            url: x.url || '',
            sourceUrl: x.source_url || '',
            ai: x.ai || null,
          }, { engine: 'eqn', via: 'REST' });
        }
        primedByEngine.eqn = true;
        preferredProxyIdx = idx;
        status.lastErr = null;
        status.engines.eqn.ok = true;
        ok = true;
        break;
      } catch (e) {
        status.lastErr = String(e?.message || e);
      }
    }
    if (!ok && !primedByEngine.eqn) primedByEngine.eqn = true;
  } finally {
    restInFlight = false;
  }
}

// =========================================================================
// 引擎 2：Synoptic (synoptic.com) — 认证 0 秒实时 WS + 6 路精选流 WS 兜底
// =========================================================================
let synPreviewWs = null;
let synPreviewDelay = 4000;
let synAuthWs = null;
let synAuthTimer = null;

function cleanSynopticText(rawText) {
  let s = String(rawText || '');
  let extractedUrl = '';
  const mdLink = s.match(/\[[^\]]*\]\((https?:\/\/[^)\s]+)\)/);
  if (mdLink) extractedUrl = mdLink[1];
  else {
    const bare = s.match(/https?:\/\/[^\s<>"')]+/);
    if (bare) extractedUrl = bare[0];
  }
  s = s
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\[[^\]]*\]\(https?:\/\/[^)\s]+\)/g, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/https?:\/\/[^\s]+/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{2,}/g, '\n')
    .trim();
  return { text: s, url: extractedUrl };
}

function handleSynopticPost(post, isRealtimeAuth = false) {
  if (!post || !eqnCfg.enableSynoptic) return;
  const streamId = post.streamId || post.stream_id || '';
  const meta = SYNOPTIC_STREAM_MAP.get(streamId) || {
    label: post.streamName || 'Synoptic',
    channels: ['synoptic', 'tradfi'],
    strictFilter: false,
  };
  const { text, url } = cleanSynopticText(post.text || post.content || '');
  if (!text || text.length < 6) return;

  // 过滤综合媒体里的体育/娱乐噪音，避免洗版
  if (meta.strictFilter) {
    const fullCheck = `${text} ${url}`;
    if (SPORTS_NOISE_RE.test(fullCheck)) return;
    const hitsUserKw = (eqnCfg.keywords || []).some((k) => k && fullCheck.toLowerCase().includes(k.toLowerCase()));
    if (!hitsUserKw && !FINANCE_TECH_RE.test(fullCheck)) return;
  }

  const ts = post.createdAt ? Date.parse(post.createdAt) : Date.now();
  const coins = [...text.matchAll(/\$([A-Z]{2,8})\b/g)].map((m) => m[1]);
  upsertItem({
    key: post.id ? `syn_${post.id}` : undefined,
    id: post.id,
    time: Number.isFinite(ts) ? ts : Date.now(),
    channels: meta.channels,
    source: meta.label,
    en: text.slice(0, 500),
    zh: '',
    coins,
    sourceUrl: url || `https://synoptic.com/p/streams/${streamId}`,
  }, {
    engine: 'synoptic',
    via: isRealtimeAuth ? '0s实时WS' : 'Synoptic WS',
    skipTranslate: !primedByEngine.synoptic && (Date.now() - ts > 3 * 3600_000),
  });
}

async function seedSynopticPreviews() {
  if (!eqnCfg.enableSynoptic) return;
  const key = String(eqnCfg.synopticApiKey || '').trim();
  const headers = { 'User-Agent': UA, Accept: 'application/json' };
  if (key) headers['x-api-key'] = key;
  let anyOk = false;
  await Promise.all(SYNOPTIC_STREAMS.map(async (st) => {
    try {
      const r = await fetchWithProxy(`https://api.synoptic.com/v1/streams/${st.id}/preview`, {
        headers,
        signal: AbortSignal.timeout(8000),
      });
      if (!r.ok) return;
      const j = await r.json();
      const arr = Array.isArray(j?.items) ? j.items : [];
      anyOk = true;
      // 仅取最近 5 条做初始化底噪（最旧不超过 7 天）
      for (const p of arr.slice(0, 5).reverse()) {
        const ts = p.createdAt ? Date.parse(p.createdAt) : 0;
        if (ts && Date.now() - ts > 7 * 86400_000) continue;
        handleSynopticPost({ ...p, streamId: p.streamId || st.id }, false);
      }
    } catch { /* ignore */ }
  }));
  primedByEngine.synoptic = true;
  if (anyOk) {
    status.engines.synoptic.ok = true;
    status.engines.synoptic.lastAt = Date.now();
  }
}

function connectSynopticPreviewWs() {
  if (!eqnCfg.enableSynoptic) {
    setTimeout(connectSynopticPreviewWs, 30_000);
    return;
  }
  try {
    const ids = SYNOPTIC_STREAMS.map((s) => s.id).join(',');
    const url = `wss://ws-preview.api.synoptic.com/v1/on-stream-post?streamIds=${encodeURIComponent(ids)}`;
    const dispatcher = getDispatcher();
    const ws = new UndiciWS(url, dispatcher ? { dispatcher } : undefined);
    synPreviewWs = ws;
    ws.addEventListener('open', () => {
      synPreviewDelay = 4000;
      status.engines.synoptic.ok = true;
      if (!status.engines.synoptic.authRealtime) {
        status.engines.synoptic.note = eqnCfg.synopticApiKey
          ? '6路流WS在线（在synoptic.com点Follow可升0秒）'
          : '6路流WS在线(10s)';
      }
    });
    ws.addEventListener('message', (ev) => {
      try {
        const msg = JSON.parse(String(ev.data || ''));
        if (msg?.event === 'stream.post.created' || msg?.data?.text) {
          handleSynopticPost(msg.data || msg, false);
        }
      } catch { /* ignore */ }
    });
    ws.addEventListener('close', () => {
      synPreviewWs = null;
      setTimeout(connectSynopticPreviewWs, synPreviewDelay);
      synPreviewDelay = Math.min(30_000, Math.round(synPreviewDelay * 1.5));
    });
    ws.addEventListener('error', () => {
      try { ws.close(); } catch { /* ignore */ }
    });
  } catch {
    setTimeout(connectSynopticPreviewWs, synPreviewDelay);
  }
}

function reconnectSynopticAuthWs() {
  clearTimeout(synAuthTimer);
  try { synAuthWs?.close(); } catch { /* ignore */ }
  synAuthWs = null;
  connectSynopticAuthWs();
}

function connectSynopticAuthWs() {
  const key = String(eqnCfg.synopticApiKey || '').trim();
  if (!eqnCfg.enableSynoptic || !key) {
    status.engines.synoptic.authRealtime = false;
    return;
  }
  try {
    const url = `wss://ws.api.synoptic.com/v1/on-stream-post?apiKey=${encodeURIComponent(key)}`;
    const dispatcher = getDispatcher();
    const ws = new UndiciWS(url, dispatcher ? { dispatcher } : undefined);
    synAuthWs = ws;
    let noStreams = false;
    ws.addEventListener('message', (ev) => {
      try {
        const msg = JSON.parse(String(ev.data || ''));
        const txt = String(msg?.data?.message || '');
        if (/No readable streams/i.test(txt)) {
          noStreams = true;
          status.engines.synoptic.authRealtime = false;
          status.engines.synoptic.note = 'Key已验通 · 去synoptic.com关注流即可0秒实时（现走6路流WS）';
        } else if (msg?.event === 'sub_ack' || (msg?.event === 'ack' && !noStreams)) {
          // 如果 4 秒内没被 server 以 No readable streams 断开，就说明已进入 0 秒实时模式
          setTimeout(() => {
            if (ws.readyState === 1 && !noStreams) {
              status.engines.synoptic.ok = true;
              status.engines.synoptic.authRealtime = true;
              status.engines.synoptic.note = 'Key 0秒实时WS在线';
            }
          }, 3500);
        } else if (msg?.event === 'stream.post.created' || msg?.data?.text) {
          status.engines.synoptic.authRealtime = true;
          status.engines.synoptic.note = 'Key 0秒实时WS在线';
          handleSynopticPost(msg.data || msg, true);
        }
      } catch { /* ignore */ }
    });
    ws.addEventListener('close', () => {
      synAuthWs = null;
      status.engines.synoptic.authRealtime = false;
      // 如果账号还没在官网 Follow 任何流，每 3 分钟检查一次（用户一点 Follow 自动切 0 秒）
      const waitMs = noStreams ? 180_000 : 15_000;
      synAuthTimer = setTimeout(connectSynopticAuthWs, waitMs);
    });
    ws.addEventListener('error', () => {
      try { ws.close(); } catch { /* ignore */ }
    });
  } catch {
    synAuthTimer = setTimeout(connectSynopticAuthWs, 30_000);
  }
}

// =========================================================================
// 引擎 3：交易所官网 0ms 直连（Binance catalogId=48 + Bithumb Notices）
// =========================================================================
let directInFlight = false;
async function pollDirectExchanges() {
  if (directInFlight || !eqnCfg.enableDirectExchange) return;
  directInFlight = true;
  try {
    let anyOk = false;
    const now = Date.now();
    // 1) Binance 上新公告（catalogId=48）
    try {
      const r = await fetchWithProxy(BINANCE_LISTING_URL, {
        headers: { 'User-Agent': UA, Accept: 'application/json' },
        signal: AbortSignal.timeout(7000),
      });
      if (r.ok) {
        const j = await r.json();
        const arts = j?.data?.catalogs?.[0]?.articles || [];
        anyOk = true;
        for (const a of arts.slice(0, 6).reverse()) {
          const ts = Number(a.releaseDate) || now;
          if (!primedByEngine.direct && now - ts > 72 * 3600_000) continue;
          const title = String(a.title || '').trim();
          if (!title) continue;
          const coins = [...title.matchAll(/\(([A-Z0-9]{2,10})\)/g)].map((m) => m[1]);
          upsertItem({
            key: `bn_${a.code || a.id}`,
            time: ts,
            channels: ['direct', 'binance'],
            source: '币安官网直连',
            en: title,
            zh: '',
            coins,
            sourceUrl: a.code ? `https://www.binance.com/en/support/announcement/detail/${a.code}` : 'https://www.binance.com/en/support/announcement/new-cryptocurrency-listing?c=48',
          }, { engine: 'direct', via: '0ms直连' });
        }
      }
    } catch { /* ignore */ }

    // 2) Bithumb 官方公告直连
    try {
      const r = await fetchWithProxy(BITHUMB_NOTICE_URL, {
        headers: { 'User-Agent': UA, Accept: 'application/json' },
        signal: AbortSignal.timeout(7000),
      });
      if (r.ok) {
        const list = await r.json();
        if (Array.isArray(list)) {
          anyOk = true;
          for (const n of list.slice(0, 6).reverse()) {
            const title = String(n.title || '').trim();
            if (!title) continue;
            // 仅收上币/交易支持/下架/重大公告，过滤日常维护噪音
            if (!/마켓|거래지원|상장|유의|종료|listing|delist|airdrop|에어드랍/i.test(title)) continue;
            const ts = n.published_at ? Date.parse(n.published_at.replace(' ', 'T') + '+09:00') : now;
            if (!primedByEngine.direct && now - ts > 72 * 3600_000) continue;
            const coins = [...title.matchAll(/\(([A-Z0-9]{2,10})\)/g)].map((m) => m[1]);
            upsertItem({
              key: `bt_${n.url || title.slice(0, 40)}`,
              time: Number.isFinite(ts) ? ts : now,
              channels: ['direct', 'korea'],
              source: 'Bithumb官网直连',
              en: title,
              zh: '',
              coins,
              sourceUrl: n.url || 'https://feed.bithumb.com/notice',
            }, { engine: 'direct', via: '0ms直连' });
          }
        }
      }
    } catch { /* ignore */ }

    primedByEngine.direct = true;
    if (anyOk) {
      status.engines.direct.ok = true;
      status.engines.direct.lastAt = Date.now();
      status.engines.direct.note = 'Binance+Bithumb 直连在线';
    }
  } finally {
    directInFlight = false;
  }
}

// =========================================================================
// 引擎 4：SEC EDGAR 8-K 核心美股一手 Atom 流（0 噪音白名单）
// =========================================================================
function decodeXml(s) {
  return String(s || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

let secInFlight = false;
async function pollSec8k() {
  if (secInFlight || !eqnCfg.enableSec8k) return;
  secInFlight = true;
  try {
    const r = await fetchWithProxy(SEC_8K_ATOM_URL, {
      headers: { 'User-Agent': SEC_UA, Accept: 'application/atom+xml,application/xml,text/xml' },
      signal: AbortSignal.timeout(9000),
    });
    if (r.ok) {
      const xml = await r.text();
      status.engines.sec.ok = true;
      status.engines.sec.lastAt = Date.now();
      const watchSet = new Set((eqnCfg.secWatchlist || []).map((t) => t.toUpperCase()));
      status.engines.sec.note = `监控 ${watchSet.size} 只美股 8-K`;
      const entries = [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map((m) => m[1]);
      for (const e of entries.reverse()) {
        const title = decodeXml(e.match(/<title[^>]*>([\s\S]*?)<\/title>/)?.[1] || '');
        const summary = decodeXml(e.match(/<summary[^>]*>([\s\S]*?)<\/summary>/)?.[1] || '');
        const link = e.match(/<link[^>]*href="([^"]+)"/)?.[1] || '';
        const updated = e.match(/<updated>([^<]+)<\/updated>/)?.[1] || '';
        const id = e.match(/<id>([^<]+)<\/id>/)?.[1] || link;

        // 提取 CIK：形如 "8-K - NVIDIA CORP (0001045810) (Filer)"
        const cikM = title.match(/\((\d{7,10})\)/);
        const cikNorm = cikM ? cikM[1].replace(/^0+/, '') : '';
        const ticker = cikNorm ? CIK_TO_TICKER.get(cikNorm) : '';
        const kwHit = (eqnCfg.keywords || []).some((k) => k && k.length >= 2 && `${title} ${summary}`.toLowerCase().includes(k.toLowerCase()));
        if ((!ticker || !watchSet.has(ticker)) && !kwHit) continue;

        const itemCodes = [...summary.matchAll(/\b(\d\.\d{2})\b/g)].map((m) => m[1]);
        const itemTags = [...new Set(itemCodes)].map((c) => SEC_ITEM_DESC[c] ? `${c}(${SEC_ITEM_DESC[c]})` : c);
        const ts = updated ? Date.parse(updated) : Date.now();
        const company = title.replace(/^8-K(?:\/A)?\s*-\s*/i, '').replace(/\s*\(\d+\).*$/, '').trim();
        const zhText = `【SEC 8-K 突发】${ticker ? `$${ticker} ` : ''}${company}${itemTags.length ? ` · 披露事项：${itemTags.join('、')}` : ''}`;

        upsertItem({
          key: `sec_${id.slice(-48)}`,
          time: Number.isFinite(ts) ? ts : Date.now(),
          channels: ['sec', 'tradfi'],
          source: 'SEC EDGAR 8-K',
          zh: zhText,
          en: `${title}${itemTags.length ? ` | Items: ${itemTags.join(', ')}` : ''}`,
          coins: ticker ? [ticker] : [],
          sourceUrl: link || 'https://www.sec.gov/edgar/searchedgar/currentevents',
        }, { engine: 'sec', via: 'SEC一手', skipTranslate: true });
      }
    }
    primedByEngine.sec = true;
  } catch {
    if (!primedByEngine.sec) primedByEngine.sec = true;
  } finally {
    secInFlight = false;
  }
}

// =========================================================================
// 引擎 5：美股通稿一手 RSS（GlobeNewswire + PR Newswire 科技）
// =========================================================================
let wireInFlight = false;
async function pollNewswires() {
  if (wireInFlight || !eqnCfg.enableNewswires) return;
  wireInFlight = true;
  try {
    const watchRegexParts = [
      ...(eqnCfg.secWatchlist || []),
      ...(eqnCfg.keywords || []).filter((k) => k.length >= 2),
      'NVIDIA', 'Tesla', 'Apple', 'Microsoft', 'Meta', 'Amazon', 'Google', 'Alphabet',
      'AMD', 'Broadcom', 'Micron', 'Palantir', 'Coinbase', 'OpenAI', 'Anthropic', 'Binance',
    ].map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const wireFilterRe = watchRegexParts.length ? new RegExp(`\\b(${watchRegexParts.join('|')})\\b`, 'i') : null;

    let anyOk = false;
    const feeds = [
      { url: GLOBENEWSWIRE_RSS, name: 'GlobeNewswire' },
      { url: PRNEWSWIRE_TECH_RSS, name: 'PR Newswire' },
    ];
    for (const f of feeds) {
      try {
        const r = await fetchWithProxy(f.url, {
          headers: { 'User-Agent': UA, Accept: 'application/rss+xml,application/xml,text/xml' },
          signal: AbortSignal.timeout(8000),
        });
        if (!r.ok) continue;
        anyOk = true;
        const xml = await r.text();
        const rssItems = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => m[1]).slice(0, 20);
        for (const it of rssItems.reverse()) {
          const title = decodeXml(it.match(/<title[^>]*>([\s\S]*?)<\/title>/)?.[1] || '');
          const link = decodeXml(it.match(/<link[^>]*>([\s\S]*?)<\/link>/)?.[1] || '');
          const pub = decodeXml(it.match(/<pubDate[^>]*>([\s\S]*?)<\/pubDate>/)?.[1] || '');
          if (!title) continue;
          // 强过滤：只收录命中自选美股/核心关键词的高价值通稿，杜绝公关软文刷屏
          if (wireFilterRe && !wireFilterRe.test(title)) continue;
          const ts = pub ? Date.parse(pub) : Date.now();
          if (!primedByEngine.wire && Date.now() - ts > 12 * 3600_000) continue;
          const tickers = [...title.matchAll(/\b(?:NASDAQ|NYSE):\s*([A-Z]{2,6})\b/g)].map((m) => m[1]);
          upsertItem({
            key: `wire_${(link || title).slice(-72)}`,
            time: Number.isFinite(ts) ? ts : Date.now(),
            channels: ['wire', 'tradfi'],
            source: f.name,
            en: title,
            zh: '',
            coins: tickers,
            sourceUrl: link,
          }, { engine: 'wire', via: '通稿一手' });
        }
      } catch { /* ignore */ }
    }
    primedByEngine.wire = true;
    if (anyOk) {
      status.engines.wire.ok = true;
      status.engines.wire.lastAt = Date.now();
      status.engines.wire.note = 'GNW+PRN 按自选过滤在线';
    }
  } finally {
    wireInFlight = false;
  }
}

// =========================================================================
// 引擎 6：TreeNews (news.treeofalpha.com) — 免 Key WS + REST 启动种子
// =========================================================================
let treeWsPing = null;
let treeWsDelay = 4000;

function handleTreeNewsItem(d, via = 'WS') {
  if (!d || !eqnCfg.enableTreeNews) return;
  const title = String(d.title || '').trim();
  const body = String(d.body || '').trim();
  const full = body && body !== title ? `${title}${title ? ' — ' : ''}${body}` : title;
  if (!full || full.length < 6) return;

  const tsRaw = Number(d.time || 0);
  const ts = tsRaw > 1e12 ? tsRaw : (tsRaw > 1e9 ? tsRaw * 1000 : Date.now());
  const src = String(d.source || d.info?.twitterId || 'TreeNews').trim();
  const coins = [];
  if (Array.isArray(d.suggestions)) {
    for (const sg of d.suggestions) if (sg?.coin) coins.push(String(sg.coin).toUpperCase());
  }
  if (Array.isArray(d.symbols)) {
    for (const sb of d.symbols) coins.push(String(sb).replace(/_.*$/, '').replace(/USDT$/i, '').toUpperCase());
  }
  const chs = ['treenews'];
  const low = `${src} ${full}`.toLowerCase();
  if (/binance/i.test(low)) chs.push('binance');
  if (/upbit|bithumb/i.test(low)) chs.push('korea');
  if (/bloomberg|reuters|wsj|sec|fed|trump|white house|tariff|cpi|nvda|tsla/i.test(low)) chs.push('tradfi');
  if (/elonmusk|cz_binance|heyibinance/i.test(low)) chs.push('elon');

  upsertItem({
    key: d._id ? `tree_${d._id}` : undefined,
    id: d._id,
    time: ts,
    channels: chs,
    source: src,
    en: full.slice(0, 500),
    zh: '',
    coins: [...new Set(coins)].slice(0, 6),
    sourceUrl: d.url || d.link || '',
  }, {
    engine: 'treenews',
    via,
    skipTranslate: !primedByEngine.treenews && (Date.now() - ts > 3 * 3600_000),
  });
}

async function seedTreeNews() {
  if (!eqnCfg.enableTreeNews) return;
  try {
    const r = await fetchWithProxy(TREENEWS_REST_URL, {
      headers: { 'User-Agent': UA, Accept: 'application/json' },
      signal: AbortSignal.timeout(8000),
    });
    if (r.ok) {
      const arr = await r.json();
      if (Array.isArray(arr)) {
        const now = Date.now();
        for (const d of arr.slice(0, 15).reverse()) {
          const ts = Number(d.time || 0);
          if (ts && now - ts > 6 * 3600_000) continue;
          handleTreeNewsItem(d, 'REST');
        }
        status.engines.treenews.ok = true;
      }
    }
  } catch { /* ignore */ }
  primedByEngine.treenews = true;
}

function connectTreeNewsWs() {
  if (!eqnCfg.enableTreeNews) {
    setTimeout(connectTreeNewsWs, 30_000);
    return;
  }
  try {
    const dispatcher = getDispatcher();
    const ws = new UndiciWS(TREENEWS_WS_URL, dispatcher ? { dispatcher } : undefined);
    ws.addEventListener('open', () => {
      treeWsDelay = 4000;
      status.engines.treenews.ok = true;
      status.engines.treenews.note = 'WS在线 (2000+ X/博客)';
      clearInterval(treeWsPing);
      treeWsPing = setInterval(() => {
        try { if (ws.readyState === 1) ws.send('ping'); } catch { /* ignore */ }
      }, 25_000);
    });
    ws.addEventListener('message', (ev) => {
      const txt = String(ev.data || '').trim();
      if (!txt || txt === 'pong') return;
      try {
        const d = JSON.parse(txt);
        if (d.title || d.body) handleTreeNewsItem(d, 'WS');
      } catch { /* ignore */ }
    });
    ws.addEventListener('close', () => {
      clearInterval(treeWsPing);
      status.engines.treenews.ok = false;
      setTimeout(connectTreeNewsWs, treeWsDelay);
      treeWsDelay = Math.min(30_000, Math.round(treeWsDelay * 1.5));
    });
    ws.addEventListener('error', () => {
      try { ws.close(); } catch { /* ignore */ }
    });
  } catch {
    setTimeout(connectTreeNewsWs, treeWsDelay);
  }
}

// =========================================================================
// 跨模块新闻交叉验证接口（供「早期异动雷达」判断有新闻催化 vs 无新闻抢跑）
// =========================================================================
export function findRelatedNews(terms = [], { withinMin = 45, limit = 2 } = {}) {
  const cleanTerms = [...new Set(
    (Array.isArray(terms) ? terms : [terms])
      .map((t) => String(t || '').trim().toLowerCase())
      .filter((t) => t.length >= 2)
  )];
  if (!cleanTerms.length) return [];
  const cutoff = Date.now() - withinMin * 60_000;
  const matched = [];
  for (const it of items) {
    if ((it.time || 0) < cutoff) continue;
    const hay = `${it.zh || ''} ${it.en || ''} ${(it.coins || []).join(' ')}`.toLowerCase();
    const hit = cleanTerms.find((t) => {
      if (/^[a-z0-9]{2,5}$/.test(t)) {
        return new RegExp(`(?:^|[^a-z0-9])${t}(?:$|[^a-z0-9])`, 'i').test(hay);
      }
      return hay.includes(t);
    });
    if (hit) {
      matched.push({
        engine: it.engine || 'eqn',
        source: it.source || '',
        time: it.time,
        zh: it.zh || '',
        en: it.en || '',
        url: it.sourceUrl || it.url || '',
        hitTerm: hit,
      });
      if (matched.length >= limit) break;
    }
  }
  return matched;
}

// =========================================================================
// 快照查询与启动入口
// =========================================================================
export function getEqnSnapshot({ channel = 'all', q = '', onlyMatched = false } = {}) {
  const ch = String(channel || 'all').trim();
  const kw = String(q || '').trim().toLowerCase();
  let list = items;
  if (ch && ch !== 'all') {
    if (ch === 'kol') {
      list = list.filter((x) => x.engine === 'treenews' || (x.channels || []).some((c) => c === 'elon' || c === 'cz' || c === 'treenews'));
    } else if (ch === 'macro_syn') {
      list = list.filter((x) => x.engine === 'synoptic' || (x.channels || []).some((c) => c === 'synoptic' || c === 'trump' || c === 'macro'));
    } else if (ch === 'us_direct') {
      list = list.filter((x) => x.engine === 'sec' || x.engine === 'wire' || (x.channels || []).some((c) => c === 'tradfi' || c === 'tfmoves' || c === 'sec' || c === 'wire'));
    } else if (ch === 'listing') {
      list = list.filter((x) => x.engine === 'direct' || (x.channels || []).some((c) => c === 'binance' || c === 'korea' || c === 'direct'));
    } else {
      list = list.filter((x) => (x.channels || []).includes(ch) || x.engine === ch);
    }
  }
  if (onlyMatched) {
    list = list.filter((x) => (x.matchedKeywords || []).length > 0);
  }
  if (kw) {
    list = list.filter((x) => `${x.zh || ''} ${x.en || ''} ${x.source || ''} ${x.engine || ''} ${(x.coins || []).join(' ')}`.toLowerCase().includes(kw));
  }
  return {
    updatedAt: Date.now(),
    status,
    config: getEqnConfig(),
    pushStats: {
      todayCount: pushState.todayCount,
      dailyMax: eqnCfg.dailyPushMax ?? 20,
      lastAt: pushState.lastAt,
    },
    totalCount: items.length,
    items: list.slice(0, 120),
  };
}

let started = false;
export function startEqnMonitor() {
  if (started) return;
  started = true;

  // 1. EQN 方程式新闻（WS + 2.5s ETag）
  pollEqnRest(true).catch(() => {});
  connectEqnWs();
  setInterval(() => pollEqnRest(false).catch(() => {}), 2500);

  // 2. Synoptic（初始化 6 路流预览 + 6 路流 WS + Key 0秒实时 WS）
  seedSynopticPreviews().catch(() => {});
  connectSynopticPreviewWs();
  connectSynopticAuthWs();

  // 3. Binance & Bithumb 官网 0ms 直连（每 12 秒）
  pollDirectExchanges().catch(() => {});
  setInterval(() => pollDirectExchanges().catch(() => {}), 12_000);

  // 4. SEC EDGAR 8-K 核心美股一手（每 30 秒）
  pollSec8k().catch(() => {});
  setInterval(() => pollSec8k().catch(() => {}), 30_000);

  // 5. GlobeNewswire + PR Newswire 美股通稿（每 35 秒）
  pollNewswires().catch(() => {});
  setInterval(() => pollNewswires().catch(() => {}), 35_000);

  // 6. TreeNews 免 Key WS + 启动种子
  seedTreeNews().catch(() => {});
  connectTreeNewsWs();

  console.log('[eqnnews] 多源竞速极速快讯已启动（EQN + Synoptic + 币安/Bithumb直连 + SEC 8-K + 美股通稿 + TreeNews WS）');
}
