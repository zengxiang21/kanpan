// 🚨 早期异动雷达 v4（真内幕 & 真拐点 + 6路极速快讯交叉验证）：
//   1. Polymarket 真内幕雷达：
//      - 彻底踢掉体育/电竞、马斯克推文数、当日币价二元盘、天气/娱乐等 4 类噪音盘
//      - 扩大至全站前 100 盘（精筛高价值政治/科技/AI/CEO人事/并购/监管/上币事件）
//      - 命中大单自动查 Data API v2 钱包画像（是否新钱包首押 / 单事件资金集中度 / 扫盘占24h成交比）
//      - 同一多选项事件赔率暴动自动合并为单条（绝不拆成一涨一跌刷两条）
//   2. 美股暗盘真拐点（Hyperliquid HIP-3 xyz）：
//      - 区分「🌙 美股休市突袭（盘前/盘后/周末）」与「☀️ 常规盘中严滤（高占比或≥2独立钱包同向共振）」
//      - 过滤 SP500/NDX100 指数做市与盘中多空对倒
//   3. 币圈真启动（Hyperliquid 主盘 14 个核心+山寨龙头）：
//      - 按真实保证金（剔除 40x 高杠杆小保证金高频单）+ 潜伏期「价未动·OI先暴增」判定
//   4. 联动 6 路极速快讯：自动判断「🤫 全网无新闻（疑似抢跑/内幕）」vs「📰 突发新闻催化」，并实时追踪事后涨跌验证
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ProxyAgent, fetch as undiciFetch } from 'undici';
import { sendPush } from './push.js';
import { findRelatedNews } from './eqnnews.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, '..', 'data');
const EVENTS_FILE = path.join(DATA_DIR, 'whales.json');
const ANOMALIES_FILE = path.join(DATA_DIR, 'whale-anomalies.json');
const CFG_FILE = path.join(DATA_DIR, 'whale-config.json');
const ZH_FILE = path.join(DATA_DIR, 'whale-zh.json');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36';

const STOCK_COINS = [
  { coin: 'xyz:NVDA', sym: 'NVDA', name: '英伟达', aMap: '算力/CPO/液冷', aliases: ['NVDA', 'NVIDIA', '英伟达', '黄仁勋', 'Jensen'] },
  { coin: 'xyz:TSLA', sym: 'TSLA', name: '特斯拉', aMap: '智驾/机器人', aliases: ['TSLA', 'Tesla', '特斯拉', '马斯克', 'Musk'] },
  { coin: 'xyz:AMD', sym: 'AMD', name: '超威半导体', aMap: 'AI芯片/算力', aliases: ['AMD', '苏姿丰'] },
  { coin: 'xyz:MU', sym: 'MU', name: '美光', aMap: 'HBM/存储芯片', aliases: ['MU', 'Micron', '美光'] },
  { coin: 'xyz:TSM', sym: 'TSM', name: '台积电', aMap: '晶圆/先进封装', aliases: ['TSM', 'TSMC', '台积电'] },
  { coin: 'xyz:META', sym: 'META', name: 'Meta', aMap: 'AI眼镜/大模型', aliases: ['META', '扎克伯格', 'Zuckerberg'] },
  { coin: 'xyz:AAPL', sym: 'AAPL', name: '苹果', aMap: '果链/端侧AI', aliases: ['AAPL', 'Apple', '苹果'] },
  { coin: 'xyz:MSFT', sym: 'MSFT', name: '微软', aMap: 'AI云/OpenAI生态', aliases: ['MSFT', 'Microsoft', '微软'] },
  { coin: 'xyz:PLTR', sym: 'PLTR', name: 'Palantir', aMap: 'AI应用/数据', aliases: ['PLTR', 'Palantir'] },
  { coin: 'xyz:COIN', sym: 'COIN', name: 'Coinbase', aMap: '加密金融', aliases: ['COIN', 'Coinbase'] },
  { coin: 'xyz:XYZ100', sym: 'NDX100', name: '纳斯达克100', aMap: '科技成长风向', aliases: ['NASDAQ', '纳斯达克'] },
  { coin: 'xyz:SP500', sym: 'SP500', name: '标普500', aMap: '美股大盘', aliases: ['SP500', '标普'] },
];

const CRYPTO_COINS = [
  { coin: 'BTC', sym: 'BTC', name: '比特币', aMap: '全球风险偏好/加密龙头', aliases: ['BTC', 'Bitcoin', '比特币'] },
  { coin: 'ETH', sym: 'ETH', name: '以太坊', aMap: '加密二哥/链上生态', aliases: ['ETH', 'Ethereum', '以太坊'] },
  { coin: 'SOL', sym: 'SOL', name: 'Solana', aMap: '高弹性公链', aliases: ['SOL', 'Solana'] },
  { coin: 'HYPE', sym: 'HYPE', name: 'Hyperliquid', aMap: '链上衍生品龙头', aliases: ['HYPE', 'Hyperliquid'] },
  { coin: 'XRP', sym: 'XRP', name: '瑞波币', aMap: '跨境支付', aliases: ['XRP', 'Ripple'] },
  { coin: 'DOGE', sym: 'DOGE', name: '狗狗币', aMap: '马斯克/情绪风向', aliases: ['DOGE', 'Dogecoin'] },
  { coin: 'SUI', sym: 'SUI', name: 'Sui', aMap: '新公链热点', aliases: ['SUI'] },
  { coin: 'AVAX', sym: 'AVAX', name: 'Avalanche', aMap: '公链/RWA', aliases: ['AVAX', 'Avalanche'] },
  { coin: 'LINK', sym: 'LINK', name: 'Chainlink', aMap: '预言机/RWA', aliases: ['LINK', 'Chainlink'] },
  { coin: 'AAVE', sym: 'AAVE', name: 'Aave', aMap: 'DeFi龙头', aliases: ['AAVE'] },
  { coin: 'ARB', sym: 'ARB', name: 'Arbitrum', aMap: 'L2龙头', aliases: ['ARB', 'Arbitrum'] },
  { coin: 'TAO', sym: 'TAO', name: 'Bittensor', aMap: 'AI+Crypto龙头', aliases: ['TAO', 'Bittensor'] },
  { coin: 'WLD', sym: 'WLD', name: 'Worldcoin', aMap: 'OpenAI概念', aliases: ['WLD', 'Worldcoin'] },
  { coin: 'OP', sym: 'OP', name: 'Optimism', aMap: 'L2生态', aliases: ['OP', 'Optimism'] },
];

const COIN_META = new Map([...STOCK_COINS, ...CRYPTO_COINS].map((x) => [x.coin, x]));

const DEFAULT_CFG = {
  pushEnabled: true,
  allowNightPush: true,
  usRecordUsd: 250_000,
  usPushUsd: 1_500_000,        // 美股休市突袭门槛；常规盘中自动提至 1.6 倍且需高占比或同向共振
  cryptoRecordUsd: 600_000,
  cryptoPushUsd: 8_000_000,    // 币圈名义仓位门槛（同时校验真实保证金，剔除40x高频）
  cryptoMinMarginUsd: 1_200_000,
  pmRecordUsd: 25_000,
  pmPushUsd: 35_000,           // Polymarket 内幕/冷门重注门槛（新钱包首押可降至 $20K）
  pushCooldownMin: 60,
  globalGapSec: 300,
  dailyPushMax: 100,
  pushUs: true,
  pushCrypto: true,
  pushPolymarket: true,
  pushOiSurge: true,
};

const CFG_VERSION = 4; // v4：真内幕钱包画像 + 4类垃圾盘剔除 + 美股休市加权 + 6路新闻交叉验证

function loadCfg() {
  try {
    if (fs.existsSync(CFG_FILE)) {
      const saved = JSON.parse(fs.readFileSync(CFG_FILE, 'utf8'));
      if ((saved._v || 1) >= CFG_VERSION) return { ...DEFAULT_CFG, ...saved };
      const upgraded = {
        ...DEFAULT_CFG,
        pushEnabled: saved.pushEnabled ?? true,
        allowNightPush: saved.allowNightPush ?? true,
        pushUs: saved.pushUs ?? true,
        pushCrypto: saved.pushCrypto ?? true,
        pushPolymarket: saved.pushPolymarket ?? true,
        pushOiSurge: saved.pushOiSurge ?? true,
        _v: CFG_VERSION,
      };
      try {
        fs.mkdirSync(DATA_DIR, { recursive: true });
        fs.writeFileSync(CFG_FILE, JSON.stringify(upgraded, null, 2));
      } catch { /* ignore */ }
      return upgraded;
    }
  } catch { /* ignore */ }
  return { ...DEFAULT_CFG, _v: CFG_VERSION };
}
let whaleCfg = loadCfg();

export function getWhaleConfig() {
  const { _v, ...rest } = whaleCfg;
  return rest;
}

export function setWhaleConfig(patch = {}) {
  const next = { ...whaleCfg, _v: CFG_VERSION };
  for (const k of ['pushEnabled', 'allowNightPush', 'pushUs', 'pushCrypto', 'pushPolymarket', 'pushOiSurge']) {
    if (k in patch) next[k] = !!patch[k];
  }
  for (const k of ['usRecordUsd', 'usPushUsd', 'cryptoRecordUsd', 'cryptoPushUsd', 'cryptoMinMarginUsd', 'pmRecordUsd', 'pmPushUsd']) {
    if (k in patch && Number.isFinite(Number(patch[k])) && Number(patch[k]) >= 1000) {
      next[k] = Math.round(Number(patch[k]));
    }
  }
  if ('pushCooldownMin' in patch && Number.isFinite(Number(patch.pushCooldownMin))) {
    next.pushCooldownMin = Math.max(10, Math.min(240, Math.round(Number(patch.pushCooldownMin))));
  }
  if ('globalGapSec' in patch && Number.isFinite(Number(patch.globalGapSec))) {
    next.globalGapSec = Math.max(30, Math.min(3600, Math.round(Number(patch.globalGapSec))));
  }
  if ('dailyPushMax' in patch && Number.isFinite(Number(patch.dailyPushMax))) {
    next.dailyPushMax = Math.max(1, Math.min(200, Math.round(Number(patch.dailyPushMax))));
  }
  whaleCfg = next;
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(CFG_FILE, JSON.stringify(whaleCfg, null, 2));
  } catch { /* ignore */ }
  return getWhaleConfig();
}

// ---------- 美股休市判断（纽约时间 America/New_York） ----------
function getUsSessionInfo(nowMs = Date.now()) {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(new Date(nowMs));
    const wd = parts.find((p) => p.type === 'weekday')?.value || 'Mon';
    const hh = Number(parts.find((p) => p.type === 'hour')?.value || 0);
    const mm = Number(parts.find((p) => p.type === 'minute')?.value || 0);
    const mins = hh * 60 + mm;
    const isWeekend = wd === 'Sat' || wd === 'Sun';
    const isRth = !isWeekend && mins >= 570 && mins < 960; // 09:30 ~ 16:00 ET
    return {
      isClosed: !isRth,
      isWeekend,
      label: isWeekend ? '🌙 美股周末休市（纯暗盘窗口）' : (!isRth ? '🌙 美股盘前/盘后休市窗口' : '☀️ 美股常规盘中（高门槛严滤）'),
      shortLabel: isWeekend ? '周末暗盘' : (!isRth ? '休市暗盘' : '常规盘中'),
    };
  } catch {
    return { isClosed: false, isWeekend: false, label: '美股盘中', shortLabel: '盘中' };
  }
}

// ---------- 代理链工具 ----------
const proxyCandidates = [
  process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy || '',
  'http://127.0.0.1:7897',
  '',
].filter((v, i, a) => a.indexOf(v) === i);

let preferredProxyIdx = 0;

async function fetchNet(url, opts = {}) {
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

// ---------- Polymarket 4 类垃圾噪音盘过滤器 ----------
const SPORTS_RE = /\b(dota ?2|cs2|csgo|valorant|league of legends|lol|nba|nfl|nhl|mlb|ncaa|ufc|atp|wta|epl|ucl|fifa|f1|pga|tennis|soccer|hockey|basketball|baseball|cricket|rugby|boxing|esports|premier league|champions league|la liga|serie a|bundesliga|ligue 1|grand slam|world series|super bowl|stanley cup|pgl major|blast slam|iem|esl|bo3|bo5|vs\.?)\b|game \d+ winner|map \d+ winner|spread:|o\/u \d/i;
const SPORTS_SLUG_RE = /^(dota2|lol|cs2|val|nba|nfl|nhl|mlb|atp|wta|ufc|epl|ucl|ncaab|ncaaf|soccer|tennis|cbb|cfb|esports|elc|bun|sea|fl1|lal|kbo|npb|pgl|blast)-/i;
const TWEET_COUNT_RE = /#\s*tweets|\btweets\b.*\b(from|between|november|december|january|february|march|april|may|june|july|august|september|october)\b|truth social posts|how many (tweets|posts)|tweet count|推文/i;
const SHORT_PRICE_RE = /\b(bitcoin|btc|ethereum|eth|solana|sol|xrp|doge|dogecoin|bnb|s&p|nasdaq|gold|silver|oil)\b.*(\babove\b|\bbelow\b|\bup or down\b|\bprice on\b|\bhit on\b|\bclose above\b|\bclose below\b|\bprice between\b|\b___\b)|价格高于|价格低于|涨跌/i;
const WEATHER_ENT_RE = /\b(highest temperature|lowest temperature|temperature in|rainfall|snowfall|precipitation|weather|box office|rotten tomatoes|spotify|billboard|grammy|oscar|love island|the bachelor|gta vi trailer|eurovision)\b/i;

function isJunkPolymarket(title, slug = '', eventSlug = '') {
  const t = String(title || '');
  const s = String(slug || '');
  const es = String(eventSlug || '');
  return (
    SPORTS_SLUG_RE.test(s) ||
    SPORTS_SLUG_RE.test(es) ||
    SPORTS_RE.test(t) ||
    TWEET_COUNT_RE.test(t) ||
    SHORT_PRICE_RE.test(t) ||
    WEATHER_ENT_RE.test(t)
  );
}

// ---------- 推送节流闸门 ----------
const whalePushState = { lastAt: 0, dayKey: '', todayCount: 0 };
const symbolCooldown = new Map();

function tryAcquireWhalePush(topicKey, { mega = false } = {}) {
  if (!whaleCfg.pushEnabled) return false;
  const now = Date.now();
  const dayKey = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date(now));
  if (whalePushState.dayKey !== dayKey) {
    whalePushState.dayKey = dayKey;
    whalePushState.todayCount = 0;
  }
  const maxDay = whaleCfg.dailyPushMax ?? 100;
  if (whalePushState.todayCount >= maxDay) return false;

  const cdMs = (whaleCfg.pushCooldownMin ?? 60) * 60_000;
  const lastTopic = symbolCooldown.get(topicKey) || 0;
  if (now - lastTopic < cdMs) return false;

  const minGapMs = mega ? Math.min(60_000, (whaleCfg.globalGapSec ?? 300) * 1000) : (whaleCfg.globalGapSec ?? 300) * 1000;
  if (whalePushState.lastAt && now - whalePushState.lastAt < minGapMs) return false;

  symbolCooldown.set(topicKey, now);
  whalePushState.lastAt = now;
  whalePushState.todayCount += 1;
  return true;
}

// ---------- 持久化「早期异动雷达」(v4，加载时自动清理旧版垃圾噪音) ----------
let anomalies = (() => {
  try {
    const arr = JSON.parse(fs.readFileSync(ANOMALIES_FILE, 'utf8'));
    if (!Array.isArray(arr)) return [];
    // 自动清洗历史推文计数 / 当日币价二元盘 / 非 v4 低质量记录
    const cleaned = arr.filter((a) => {
      if (!a || (a.v || 0) < 4) return false;
      if (a.cat === 'polymarket' && isJunkPolymarket(a.enTitle || a.headline || a.name)) return false;
      return true;
    });
    if (cleaned.length !== arr.length) {
      try { fs.writeFileSync(ANOMALIES_FILE, JSON.stringify(cleaned.slice(0, 40))); } catch { /* ignore */ }
    }
    return cleaned.slice(0, 40);
  } catch { return []; }
})();

let anomalySaveTimer = null;
function scheduleSaveAnomalies() {
  clearTimeout(anomalySaveTimer);
  anomalySaveTimer = setTimeout(() => {
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.writeFileSync(ANOMALIES_FILE, JSON.stringify(anomalies.slice(0, 40)));
    } catch { /* ignore */ }
  }, 1500);
}

// 自动抽提关键词去 6 路极速快讯交叉比对（判断无新闻抢跑 vs 有新闻催化）
function extractSearchTerms(text, extra = []) {
  const stop = new Set(['will', 'what', 'when', 'where', 'which', 'with', 'from', 'that', 'this', 'have', 'been', 'into', 'over', 'after', 'before', 'about', 'named', 'again', 'through', 'december', 'november', 'january', 'february', 'march', 'april', 'june', 'july', 'august', 'september', 'october', '2025', '2026', '2027', '2028', 'price', 'market', 'decision', 'continues']);
  const out = [...extra];
  const words = String(text || '').match(/[A-Za-z]{3,16}|[\u4e00-\u9fa5]{2,6}/g) || [];
  for (const w of words) {
    if (!stop.has(w.toLowerCase())) out.push(w);
  }
  return [...new Set(out)].slice(0, 10);
}

function recordEarlyAnomaly(anom, { topicKey, mergeKey, allowPush = true, newsTerms = [] } = {}) {
  const now = Date.now();
  // 跨源查 6 路极速快讯（近 45 分钟）
  const relNews = findRelatedNews(newsTerms, { withinMin: 45, limit: 2 });
  const noNews = relNews.length === 0;

  let score = Number(anom.score || 60);
  const tags = [...(anom.tags || [])];
  if (noNews) {
    score = Math.min(99, score + 12);
    if (!tags.some((t) => t.includes('无新闻'))) tags.unshift('🤫 全网无新闻·疑似抢跑');
  } else {
    if (!tags.some((t) => t.includes('新闻催化'))) tags.push('📰 有突发新闻催化');
  }
  const grade = score >= 76 ? 'S' : 'A';

  const enriched = {
    ...anom,
    v: 4,
    score,
    grade,
    tags: [...new Set(tags)].slice(0, 6),
    noNews,
    relatedNews: relNews,
    mergeKey: mergeKey || topicKey || anom.id,
  };

  // 同事件 2 小时窗口内原地更新合并（绝不刷重复卡）
  const idx = anomalies.findIndex((x) =>
    x.id === enriched.id ||
    (enriched.mergeKey && x.mergeKey === enriched.mergeKey && Math.abs((x.time || 0) - (enriched.time || now)) < 2 * 3600_000)
  );

  let pushed = false;
  if (idx >= 0) {
    const prev = anomalies[idx];
    const upgradedToS = prev.grade !== 'S' && enriched.grade === 'S';
    anomalies[idx] = {
      ...prev,
      ...enriched,
      firstTime: prev.firstTime || prev.time,
      entryPx: prev.entryPx ?? enriched.entryPx,
      entryProbPct: prev.entryProbPct ?? enriched.entryProbPct,
      score: Math.max(prev.score || 0, enriched.score || 0),
      grade: (prev.grade === 'S' || enriched.grade === 'S') ? 'S' : 'A',
      updates: (prev.updates || 1) + 1,
      pushed: prev.pushed,
    };
    // 如果从 A 级升级成 S 级且尚未推过，补发一次重磅提醒
    if (upgradedToS && !prev.pushed && allowPush && tryAcquireWhalePush(topicKey || enriched.mergeKey, { mega: true })) {
      pushed = true;
      anomalies[idx].pushed = true;
      sendPush({
        title: enriched.pushTitle || `🚨 [S级重磅] ${enriched.headline}`,
        body: `${noNews ? '[全网无新闻] ' : ''}${enriched.reason}`,
        url: enriched.url || undefined,
        priority: 'critical',
        bypassQuiet: whaleCfg.allowNightPush,
        force: true,
      }).catch(() => {});
    }
    // 移到顶部
    const updated = anomalies.splice(idx, 1)[0];
    anomalies.unshift(updated);
  } else {
    if (allowPush && tryAcquireWhalePush(topicKey || enriched.mergeKey, { mega: grade === 'S' })) {
      pushed = true;
      enriched.pushed = true;
      sendPush({
        title: enriched.pushTitle || `🚨 [${grade}级异动] ${enriched.headline}`,
        body: `${noNews ? '[全网无新闻] ' : ''}${enriched.reason}`,
        url: enriched.url || undefined,
        priority: grade === 'S' ? 'critical' : 'normal',
        bypassQuiet: whaleCfg.allowNightPush,
        force: grade === 'S',
      }).catch(() => {});
    }
    anomalies.unshift({ ...enriched, firstTime: enriched.time || now, updates: 1 });
    if (anomalies.length > 40) anomalies = anomalies.slice(0, 40);
  }
  scheduleSaveAnomalies();
  return pushed;
}

// ---------- 持久化底表流水 ----------
let events = (() => {
  try {
    const arr = JSON.parse(fs.readFileSync(EVENTS_FILE, 'utf8'));
    return Array.isArray(arr) ? arr.slice(0, 160) : [];
  } catch { return []; }
})();
let saveTimer = null;
function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.writeFileSync(EVENTS_FILE, JSON.stringify(events.slice(0, 160)));
    } catch { /* ignore */ }
  }, 2000);
}

function addEvent(ev) {
  const idx = events.findIndex((x) => x.id === ev.id);
  if (idx >= 0) {
    events[idx] = { ...events[idx], ...ev };
  } else {
    events.unshift(ev);
    if (events.length > 160) events = events.slice(0, 160);
  }
  scheduleSave();
}

function fmtUsd(v) {
  const n = Math.abs(Number(v) || 0);
  const s = Number(v) < 0 ? '-' : '';
  if (n >= 1e8) return `${s}$${(n / 1e8).toFixed(2)}亿`;
  if (n >= 1e6) return `${s}$${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e4) return `${s}$${(n / 1e4).toFixed(1)}万`;
  return `${s}$${Math.round(n)}`;
}

function shortAddr(addr) {
  if (!addr || addr.length < 10) return addr || '';
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

// ---------- 英文标题机翻中文 ----------
const zhCache = (() => { try { return JSON.parse(fs.readFileSync(ZH_FILE, 'utf8')); } catch { return {}; } })();
let zhSaveTimer = null;
function saveZh() {
  clearTimeout(zhSaveTimer);
  zhSaveTimer = setTimeout(() => {
    try { fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(ZH_FILE, JSON.stringify(zhCache)); } catch { /* ignore */ }
  }, 2000);
}

async function translateEn(text) {
  const key = String(text || '').trim();
  if (!key) return '';
  if (zhCache[key]) return zhCache[key];
  try {
    const r = await fetchNet(
      'https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=zh-CN&dt=t&q=' + encodeURIComponent(key),
      { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(5500) }
    );
    if (!r.ok) return '';
    const j = await r.json();
    const zh = (j?.[0] || []).map((x) => x?.[0] || '').join('').trim();
    if (zh) {
      zhCache[key] = zh;
      saveZh();
      return zh;
    }
  } catch { /* ignore */ }
  return '';
}

// ---------- Hyperliquid 钱包持仓查询 ----------
const walletPosCache = new Map();
export async function fetchHlWalletState(user, dex = 'main') {
  if (!user || !user.startsWith('0x')) return null;
  const ck = `${dex}:${user.toLowerCase()}`;
  const hit = walletPosCache.get(ck);
  if (hit && Date.now() - hit.at < 30_000) return hit.data;
  try {
    const body = dex === 'main' ? { type: 'clearinghouseState', user } : { type: 'clearinghouseState', user, dex };
    const r = await fetchNet('https://api.hyperliquid.xyz/info', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': UA },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(6000),
    });
    if (!r.ok) return null;
    const j = await r.json();
    const acctValUsd = Number(j?.marginSummary?.accountValue || 0);
    const positions = (j?.assetPositions || [])
      .map((x) => x?.position)
      .filter((p) => p && Number(p.szi || 0) !== 0)
      .map((p) => ({
        coin: p.coin,
        dir: Number(p.szi) > 0 ? '做多' : '做空',
        szi: Number(p.szi),
        posUsd: Math.round(Math.abs(Number(p.positionValue || 0))),
        entryPx: Number(p.entryPx || 0),
        leverage: Number(p.leverage?.value || 0),
        pnlUsd: Math.round(Number(p.unrealizedPnl || 0)),
        liqPx: p.liquidationPx != null ? Number(p.liquidationPx) : null,
      }))
      .sort((a, b) => b.posUsd - a.posUsd);
    const data = { user, dex, acctValUsd: Math.round(acctValUsd), positions };
    walletPosCache.set(ck, { at: Date.now(), data });
    return data;
  } catch {
    return null;
  }
}

// ---------- Polymarket Data API v2 内幕钱包画像查询 ----------
const pmWalletCache = new Map(); // wallet -> { at, tradeCount, portfolioUsd, positionsCount, posByCond }
async function fetchPmWalletProfile(wallet, conditionId, tradeUsd) {
  if (!wallet || !wallet.startsWith('0x')) return null;
  const wk = wallet.toLowerCase();
  let cached = pmWalletCache.get(wk);
  if (!cached || Date.now() - cached.at > 10 * 60_000) {
    try {
      const [rTr, rPos, rVal] = await Promise.all([
        fetchNet(`https://data-api.polymarket.com/v2/trades?user=${wallet}&limit=30`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(6000) }).catch(() => null),
        fetchNet(`https://data-api.polymarket.com/v2/positions?user=${wallet}&limit=30`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(6000) }).catch(() => null),
        fetchNet(`https://data-api.polymarket.com/v2/value?user=${wallet}`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(5000) }).catch(() => null),
      ]);
      const trArr = rTr?.ok ? ((await rTr.json())?.data || []) : [];
      const posArr = rPos?.ok ? ((await rPos.json())?.data || []) : [];
      const valObj = rVal?.ok ? ((await rVal.json())?.data || {}) : {};

      const posByCond = new Map();
      let sumPosUsd = 0;
      for (const p of posArr) {
        const curV = Number(p.current_value ?? p.initial_value ?? (Number(p.size || 0) * Number(p.cur_price || p.avg_price || 0)));
        if (curV > 0) {
          sumPosUsd += curV;
          const cid = String(p.condition_id || '');
          posByCond.set(cid, (posByCond.get(cid) || 0) + curV);
        }
      }
      const portfolioUsd = Math.max(Number(valObj.value || 0), sumPosUsd, tradeUsd);
      // 计算该钱包参与过的不同事件数
      const uniqueConds = new Set(trArr.map((x) => x.condition_id).filter(Boolean));
      cached = {
        at: Date.now(),
        tradeCount: trArr.length,
        uniqueMarkets: uniqueConds.size,
        positionsCount: posArr.length,
        portfolioUsd: Math.round(portfolioUsd),
        posByCond,
      };
      pmWalletCache.set(wk, cached);
      if (pmWalletCache.size > 400) {
        const first = pmWalletCache.keys().next().value;
        pmWalletCache.delete(first);
      }
    } catch {
      return null;
    }
  }
  const condVal = Math.max(cached.posByCond.get(String(conditionId || '')) || 0, tradeUsd);
  const concentrationPct = cached.portfolioUsd > 0 ? Math.min(100, Math.round((condVal / cached.portfolioUsd) * 100)) : 0;
  return {
    tradeCount: cached.tradeCount,
    uniqueMarkets: cached.uniqueMarkets,
    portfolioUsd: cached.portfolioUsd,
    condVal: Math.round(condVal),
    concentrationPct,
    isFreshWallet: cached.tradeCount > 0 && cached.tradeCount <= 6 && cached.uniqueMarkets <= 2,
    isLowActivity: cached.tradeCount > 0 && cached.tradeCount <= 15 && cached.uniqueMarkets <= 4,
    isAllIn: concentrationPct >= 70 && condVal >= 20_000,
  };
}

// ---------- 1 & 2. Hyperliquid 实时逐笔 WS + 同向共振聚合 ----------
const hlAcc = new Map();
const hlCoinFlow = new Map(); // coin -> [{ at, side, wallet, usd }] 15m 同向共振池
const pushCooldown = new Map();
const wsStatus = { connected: false, lastMsgAt: 0, tradesSeen: 0, reconnects: 0 };

function pruneAcc() {
  const cutoff = Date.now() - 5 * 60_000;
  for (const [k, v] of hlAcc.entries()) if (v.lastAt < cutoff) hlAcc.delete(k);
  const fCut = Date.now() - 15 * 60_000;
  for (const [c, arr] of hlCoinFlow.entries()) {
    const kept = arr.filter((x) => x.at >= fCut);
    if (kept.length) hlCoinFlow.set(c, kept);
    else hlCoinFlow.delete(c);
  }
}

let oiBoard = [];
const oiByCoin = new Map(); // coin -> latest row
const oiHist = new Map();

async function handleHlTrade(tr) {
  const coin = String(tr?.coin || '');
  const meta = COIN_META.get(coin);
  if (!meta) return;
  const px = Number(tr.px);
  const sz = Number(tr.sz);
  if (!(px > 0) || !(sz > 0)) return;
  const usd = px * sz;
  if (usd < 10_000) return;

  const side = tr.side === 'B' ? 'BUY' : 'SELL';
  const users = Array.isArray(tr.users) ? tr.users : [];
  const taker = (side === 'B' ? users[0] : users[1]) || users[0] || '';
  if (!taker) return;

  const now = Number(tr.time) || Date.now();
  const isStock = coin.startsWith('xyz:');
  const recTh = isStock ? whaleCfg.usRecordUsd : whaleCfg.cryptoRecordUsd;

  const key = `${coin}:${taker.toLowerCase()}:${side}`;
  let acc = hlAcc.get(key);
  if (!acc || now - acc.firstAt > 5 * 60_000) {
    acc = { usd: 0, qty: 0, fills: 0, lastPx: px, firstAt: now, lastAt: now, eventId: `hl_${coin}_${taker.slice(2, 8)}_${side}_${Math.floor(now / 300_000)}` };
    hlAcc.set(key, acc);
  }
  acc.usd += usd;
  acc.qty += sz;
  acc.fills += 1;
  acc.lastPx = px;
  acc.lastAt = now;

  // 写入 15 分钟同向共振池
  if (usd >= 50_000) {
    let fl = hlCoinFlow.get(coin);
    if (!fl) { fl = []; hlCoinFlow.set(coin, fl); }
    fl.push({ at: now, side, wallet: taker.toLowerCase(), usd });
    if (fl.length > 200) fl.shift();
  }

  if (acc.usd < recTh) return;

  const totalUsd = Math.round(acc.usd);
  const cat = isStock ? 'us' : 'crypto';
  const actionLabel = side === 'BUY' ? '主动买入/做多' : '主动卖出/做空';

  const dex = isStock ? 'xyz' : 'main';
  const wState = await fetchHlWalletState(taker, dex);
  const coinPos = wState?.positions?.find((p) => p.coin === coin) || null;
  const oiRow = oiByCoin.get(coin);
  const curOiUsd = oiRow?.oiUsd || 0;

  const ev = {
    id: acc.eventId,
    cat,
    source: isStock ? 'Hyperliquid·美股暗盘' : 'Hyperliquid·币圈合约',
    time: now,
    coin,
    sym: meta.sym,
    name: meta.name,
    aMap: meta.aMap,
    side,
    actionLabel,
    usd: totalUsd,
    price: +px.toFixed(px < 10 ? 4 : 2),
    fills: acc.fills,
    windowSec: Math.max(1, Math.round((now - acc.firstAt) / 1000)),
    wallet: taker,
    dex,
    walletPos: coinPos ? {
      dir: coinPos.dir,
      posUsd: coinPos.posUsd,
      entryPx: coinPos.entryPx,
      leverage: coinPos.leverage,
      pnlUsd: coinPos.pnlUsd,
      liqPx: coinPos.liqPx,
      acctValUsd: wState?.acctValUsd || 0,
    } : null,
    url: `https://hypurrscan.io/address/${taker}`,
  };
  addEvent(ev);

  // ---------- v4 严滤早期异动判定 ----------
  const isIndexPerp = coin === 'xyz:SP500' || coin === 'xyz:XYZ100';
  if (isIndexPerp) return;

  const expectedDir = side === 'BUY' ? '做多' : '做空';
  const isTrueBuild = coinPos && coinPos.dir === expectedDir && coinPos.posUsd >= totalUsd * 0.85;
  if (!isTrueBuild) return;

  const allowCat = isStock ? whaleCfg.pushUs : whaleCfg.pushCrypto;
  const lev = Math.max(1, Number(coinPos.leverage || 1));
  const estMarginUsd = Math.round(coinPos.posUsd / lev);
  const oiSharePct = curOiUsd > 0 ? +((totalUsd / curOiUsd) * 100).toFixed(2) : 0;

  // 计算 15m 同向共振（同侧钱包数 & 同侧净占比）
  const recentFlow = (hlCoinFlow.get(coin) || []).filter((x) => now - x.at <= 15 * 60_000);
  const sameWallets = new Set(recentFlow.filter((x) => x.side === side && x.usd >= 80_000).map((x) => x.wallet));
  const sameSum = recentFlow.filter((x) => x.side === side).reduce((s, x) => s + x.usd, 0);
  const oppSum = recentFlow.filter((x) => x.side !== side).reduce((s, x) => s + x.usd, 0);
  const oneSidedRatio = oppSum > 0 ? sameSum / oppSum : (sameSum > 0 ? 9 : 1);
  const hasConsensus = sameWallets.size >= 2 && oneSidedRatio >= 2.8;

  if (isStock) {
    const sess = getUsSessionInfo(now);
    // 休市暗盘窗口门槛 = usPushUsd；常规盘中必须 1.6 倍且（占 OI≥1.2% 或 多钱包单边共振）
    const minUsd = sess.isClosed ? whaleCfg.usPushUsd : Math.round(whaleCfg.usPushUsd * 1.6);
    if (totalUsd < minUsd) return;
    if (!sess.isClosed && oiSharePct < 1.2 && !hasConsensus) return;

    let score = 58;
    const tags = [];
    if (sess.isClosed) {
      score += 20;
      tags.push(sess.isWeekend ? '🌙 周末暗盘突袭' : '🌙 美股休市突袭');
    } else {
      tags.push('☀️ 美股盘中单边扫单');
    }
    if (hasConsensus) {
      score += 14;
      tags.push(`👥 ${sameWallets.size}钱包同向共振`);
    }
    if (oiSharePct >= 1.5) {
      score += 12;
      tags.push(`💥 占总OI ${oiSharePct}%`);
    }
    if (coinPos.posUsd >= 8_000_000) score += 10;
    tags.push(`实付保证金 ${fmtUsd(estMarginUsd)}`);

    const dirWord = side === 'BUY' ? '大举做多' : '大举做空';
    const headline = `${meta.name}(${meta.sym}) ${dirWord} ${fmtUsd(totalUsd)}`;
    const reason = `${sess.shortLabel}真建仓：单钱包 ${ev.windowSec} 秒内扫单 ${fmtUsd(totalUsd)}（${acc.fills}笔 · 价$${ev.price}），当前总${coinPos.dir}仓位 ${fmtUsd(coinPos.posUsd)}（${lev}x · 保证金约${fmtUsd(estMarginUsd)}）${oiSharePct ? `，单笔占总OI ${oiSharePct}%` : ''}${meta.aMap ? ` · A股映射:${meta.aMap}` : ''}`;

    recordEarlyAnomaly({
      id: `anom_us_${coin}_${side}_${Math.floor(now / 7200_000)}`,
      cat: 'us',
      kind: 'us_build',
      kindLabel: sess.isClosed ? '🌙 美股休市暗盘突袭' : '🇺🇸 美股暗盘单边建仓',
      time: now,
      coin,
      sym: meta.sym,
      name: meta.name,
      side,
      usd: totalUsd,
      entryPx: ev.price,
      aMap: meta.aMap,
      wallet: taker,
      dex,
      walletPos: ev.walletPos,
      score,
      tags,
      headline,
      reason,
      pushTitle: `🚨 ${score >= 76 ? 'S级重磅' : 'A级异动'}·${sess.shortLabel} ${headline}`,
      url: ev.url,
    }, {
      topicKey: `hl_${coin}`,
      mergeKey: `us_${coin}_${side}`,
      allowPush: allowCat,
      newsTerms: meta.aliases || [meta.sym, meta.name],
    });
  } else {
    // 币圈：不仅看名义仓位，更校验真实保证金，彻底屏蔽 40x 高杠杆小本金高频单
    const isMajor = coin === 'BTC' || coin === 'ETH';
    const minNominal = isMajor ? whaleCfg.cryptoPushUsd : Math.round(whaleCfg.cryptoPushUsd * 0.45);
    const minMargin = isMajor ? (whaleCfg.cryptoMinMarginUsd || 1_200_000) : Math.round((whaleCfg.cryptoMinMarginUsd || 1_200_000) * 0.45);
    if (totalUsd < minNominal || estMarginUsd < minMargin) return;
    if (oneSidedRatio < 1.6 && !hasConsensus && estMarginUsd < minMargin * 2) return;

    let score = 56;
    const tags = [`💰 真实保证金 ${fmtUsd(estMarginUsd)} (${lev}x)`];
    if (estMarginUsd >= minMargin * 2.5) score += 18;
    if (hasConsensus) {
      score += 14;
      tags.push(`👥 ${sameWallets.size}钱包同向共振`);
    }
    if (oiSharePct >= 1.0) {
      score += 12;
      tags.push(`💥 占总OI ${oiSharePct}%`);
    }

    const dirWord = side === 'BUY' ? '重金做多' : '重金做空';
    const headline = `${meta.name}(${meta.sym}) ${dirWord} ${fmtUsd(totalUsd)}`;
    const reason = `币圈真巨鲸建仓（已过滤高杠杆小保证金刷单）：${ev.windowSec} 秒内扫单 ${fmtUsd(totalUsd)}（价$${ev.price}），总${coinPos.dir}仓位 ${fmtUsd(coinPos.posUsd)}，真实保证金约 ${fmtUsd(estMarginUsd)}（${lev}x）`;

    recordEarlyAnomaly({
      id: `anom_cr_${coin}_${side}_${Math.floor(now / 7200_000)}`,
      cat: 'crypto',
      kind: 'crypto_build',
      kindLabel: '🪙 币圈真巨鲸建仓',
      time: now,
      coin,
      sym: meta.sym,
      name: meta.name,
      side,
      usd: totalUsd,
      entryPx: ev.price,
      aMap: meta.aMap,
      wallet: taker,
      dex,
      walletPos: ev.walletPos,
      score,
      tags,
      headline,
      reason,
      pushTitle: `🚨 ${score >= 76 ? 'S级重磅' : 'A级异动'}·币圈真巨鲸 ${headline}`,
      url: ev.url,
    }, {
      topicKey: `hl_${coin}`,
      mergeKey: `cr_${coin}_${side}`,
      allowPush: allowCat,
      newsTerms: meta.aliases || [meta.sym, meta.name],
    });
  }
}

let wsPingTimer = null;
let wsReconnectDelay = 3000;

function connectHlWs() {
  if (typeof WebSocket === 'undefined') return;
  try {
    const ws = new WebSocket('wss://api.hyperliquid.xyz/ws');
    ws.onopen = () => {
      wsStatus.connected = true;
      wsReconnectDelay = 3000;
      for (const c of [...STOCK_COINS, ...CRYPTO_COINS]) {
        ws.send(JSON.stringify({ method: 'subscribe', subscription: { type: 'trades', coin: c.coin } }));
      }
      clearInterval(wsPingTimer);
      wsPingTimer = setInterval(() => {
        try { if (ws.readyState === 1) ws.send(JSON.stringify({ method: 'ping' })); } catch { /* ignore */ }
      }, 25_000);
    };
    ws.onmessage = (msg) => {
      wsStatus.lastMsgAt = Date.now();
      try {
        const d = JSON.parse(msg.data);
        if (d.channel === 'trades' && Array.isArray(d.data)) {
          wsStatus.tradesSeen += d.data.length;
          for (const tr of d.data) handleHlTrade(tr).catch(() => {});
        }
      } catch { /* ignore */ }
    };
    ws.onclose = () => {
      wsStatus.connected = false;
      clearInterval(wsPingTimer);
      wsStatus.reconnects += 1;
      setTimeout(connectHlWs, wsReconnectDelay);
      wsReconnectDelay = Math.min(30_000, wsReconnectDelay * 1.5);
    };
    ws.onerror = () => {
      try { ws.close(); } catch { /* ignore */ }
    };
  } catch {
    setTimeout(connectHlWs, wsReconnectDelay);
  }
}

// ---------- 2b. Hyperliquid 潜伏期 OI 突增监控（每 60 秒） ----------
async function scanHlOi() {
  try {
    const fetchDex = async (dex) => {
      const body = dex === 'main' ? { type: 'metaAndAssetCtxs' } : { type: 'metaAndAssetCtxs', dex };
      const r = await fetchNet('https://api.hyperliquid.xyz/info', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'User-Agent': UA },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(8000),
      });
      if (!r.ok) return [];
      const j = await r.json();
      const u = j?.[0]?.universe || [];
      const ctx = j?.[1] || [];
      const rows = [];
      for (let i = 0; i < u.length; i++) {
        const raw = String(u[i]?.name || '');
        const coin = dex === 'main' ? raw : (raw.includes(':') ? raw : `${dex}:${raw}`);
        const meta = COIN_META.get(coin);
        if (!meta) continue;
        const c = ctx[i] || {};
        const px = Number(c.markPx || c.midPx || 0);
        const oi = Number(c.openInterest || 0);
        const oiUsd = px > 0 ? oi * px : 0;
        const vlm24h = Number(c.dayNtlVlm || 0);
        const fundingHr = Number(c.funding || 0);
        const fundingAnn = +(fundingHr * 24 * 365 * 100).toFixed(1);
        const prevDay = Number(c.prevDayPx || 0);
        const chg24h = prevDay > 0 && px > 0 ? +(((px - prevDay) / prevDay) * 100).toFixed(2) : null;
        rows.push({
          coin,
          sym: meta.sym,
          name: meta.name,
          cat: dex === 'xyz' ? 'us' : 'crypto',
          px: +px.toFixed(px < 10 ? 4 : 2),
          chg24h,
          oiUsd: Math.round(oiUsd),
          vlm24h: Math.round(vlm24h),
          fundingAnn,
          aMap: meta.aMap,
          aliases: meta.aliases,
        });
      }
      return rows;
    };

    const [usRows, crRows] = await Promise.all([fetchDex('xyz'), fetchDex('main')]);
    const all = [...usRows, ...crRows];
    const now = Date.now();
    const enriched = [];

    for (const r of all) {
      let hist = oiHist.get(r.coin);
      if (!hist) { hist = []; oiHist.set(r.coin, hist); }
      hist.push({ at: now, oiUsd: r.oiUsd, px: r.px });
      while (hist.length > 25 || (hist.length > 1 && now - hist[0].at > 20 * 60_000)) hist.shift();
      const base = hist[0];
      const deltaUsd = r.oiUsd - base.oiUsd;
      const deltaPct = base.oiUsd > 0 ? +((deltaUsd / base.oiUsd) * 100).toFixed(2) : 0;
      const pxDeltaPct = base.px > 0 ? +(((r.px - base.px) / base.px) * 100).toFixed(2) : 0;
      const rowOut = { ...r, oiDelta15mUsd: Math.round(deltaUsd), oiDelta15mPct: deltaPct, pxDelta15mPct: pxDeltaPct };
      enriched.push(rowOut);
      oiByCoin.set(r.coin, rowOut);

      const isStock = r.cat === 'us';
      const isIndexPerp = r.coin === 'xyz:SP500' || r.coin === 'xyz:XYZ100';
      if (isIndexPerp) continue;

      const isMajorCrypto = r.coin === 'BTC' || r.coin === 'ETH';
      const sess = isStock ? getUsSessionInfo(now) : null;
      const minDeltaUsd = isStock ? (sess.isClosed ? 2_500_000 : 4_000_000) : (isMajorCrypto ? 50_000_000 : 8_000_000);
      const minDeltaPct = isStock ? (sess.isClosed ? 5.5 : 8.0) : (isMajorCrypto ? 4.5 : 9.0);
      const enoughSpan = hist.length >= 3 && (now - base.at) >= 180_000;

      if (enoughSpan && deltaUsd >= minDeltaUsd && deltaPct >= minDeltaPct) {
        const cdKey = `oi_${r.coin}`;
        const lastP = pushCooldown.get(cdKey) || 0;
        if (now - lastP > 60 * 60_000) {
          pushCooldown.set(cdKey, now);
          const isStealth = Math.abs(pxDeltaPct) <= 1.8;
          const dirHint = pxDeltaPct >= 0.35 ? '偏多潜伏' : pxDeltaPct <= -0.35 ? '偏空潜伏' : '多空暗战蓄力';
          let score = 58;
          const tags = [`📈 15m OI +${deltaPct}%`];
          if (isStealth) {
            score += 14;
            tags.push('⚡ 价未动·OI先暴增');
          }
          if (isStock && sess.isClosed) {
            score += 14;
            tags.push('🌙 美股休市吸筹');
          }
          if (deltaPct >= 14) score += 12;

          const headline = `${r.name}(${r.sym}) 持仓量 15m 突增 +${fmtUsd(deltaUsd)} (+${deltaPct}%)`;
          const reason = `${isStealth ? '典型启动前夕：价格仅微动' : '放量建仓：价格变动'} ${pxDeltaPct >= 0 ? '+' : ''}${pxDeltaPct}%（现价$${r.px}），但资金集中进场把总OI推升至 ${fmtUsd(r.oiUsd)}（${dirHint} · 年化费率 ${r.fundingAnn}%）${isStock && r.aMap ? ` · A股映射:${r.aMap}` : ''}`;

          recordEarlyAnomaly({
            id: `anom_oi_${r.coin}_${Math.floor(now / 7200_000)}`,
            cat: r.cat,
            kind: 'oi_surge',
            kindLabel: isStock ? '🇺🇸 美股暗盘 OI 刚启动' : '🪙 币圈 OI 潜伏启动',
            time: now,
            coin: r.coin,
            sym: r.sym,
            name: r.name,
            side: pxDeltaPct >= 0 ? 'BUY' : 'SELL',
            usd: Math.round(deltaUsd),
            entryPx: r.px,
            aMap: r.aMap,
            score,
            tags,
            headline,
            reason,
            pushTitle: `🚨 ${score >= 76 ? 'S级重磅' : 'A级异动'}·OI突增 ${r.name}(${r.sym}) +${deltaPct}%`,
          }, {
            topicKey: `oi_${r.coin}`,
            mergeKey: `oi_${r.coin}`,
            allowPush: whaleCfg.pushOiSurge && (isStock ? whaleCfg.pushUs : whaleCfg.pushCrypto),
            newsTerms: r.aliases || [r.sym, r.name],
          });
        }
      }
    }
    oiBoard = enriched.sort((a, b) => b.oiUsd - a.oiUsd);
  } catch { /* ignore */ }
}

// ---------- 3. Polymarket 全站前 100 高价值盘精扫 + 钱包画像内幕识别 ----------
const pmSeenTx = new Set();
const pmAcc = new Map();
const pmEventMeta = new Map(); // slug/eventSlug -> { title, zh, vol24h, liquidity, markets }
const pmProbLatest = new Map(); // eventSlug -> { q, pct }
const pmProbHist = new Map();
let pmHotEvents = [];
let pmMonitoredCount = 0;
let pmPrimed = false;

async function pollPolymarketTrades() {
  try {
    const minAmt = Math.min(10_000, whaleCfg.pmRecordUsd);
    const url = `https://data-api.polymarket.com/v2/trades?limit=80&filter_type=CASH&filter_amount=${minAmt}`;
    const r = await fetchNet(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(10_000) });
    if (!r.ok) return;
    const j = await r.json();
    const list = Array.isArray(j?.data) ? j.data : [];
    const now = Date.now();

    for (const [k, v] of pmAcc.entries()) {
      if (now - v.lastAt > 10 * 60_000) pmAcc.delete(k);
    }

    const ordered = [...list].sort((a, b) => (Number(a.timestamp) || 0) - (Number(b.timestamp) || 0));
    const newlyTriggered = [];

    for (const t of ordered) {
      const txKey = `${t.transaction_hash || ''}_${t.token_id || ''}_${t.size || ''}`;
      if (pmSeenTx.has(txKey)) continue;
      pmSeenTx.add(txKey);
      if (pmSeenTx.size > 2000) {
        const first = pmSeenTx.values().next().value;
        pmSeenTx.delete(first);
      }

      const size = Number(t.size || 0);
      const price = Number(t.price || 0);
      const usd = size * price;
      if (!(usd >= 5000)) continue;

      const ts = (Number(t.timestamp) || Math.floor(now / 1000)) * 1000;
      const wallet = String(t.proxy_wallet || '');
      const title = String(t.title || '');
      const slug = String(t.slug || '');
      const eventSlug = String(t.event_slug || slug || '');
      const outcome = String(t.outcome || '');
      const side = String(t.side || 'BUY').toUpperCase();
      const junk = isJunkPolymarket(title, slug, eventSlug);

      const ak = `${wallet}:${t.condition_id || slug}:${outcome}:${side}`;
      let acc = pmAcc.get(ak);
      if (!acc || ts - acc.firstAt > 10 * 60_000) {
        acc = {
          usd: 0,
          fills: 0,
          firstAt: ts,
          lastAt: ts,
          price,
          eventId: `pm_${wallet.slice(2, 8)}_${(t.condition_id || slug).slice(0, 10)}_${outcome}_${side}_${Math.floor(ts / 600_000)}`,
        };
        pmAcc.set(ak, acc);
      }
      acc.usd += usd;
      acc.fills += 1;
      acc.lastAt = ts;
      acc.price = price;

      if (acc.usd < 20_000) continue;
      newlyTriggered.push({ acc: { ...acc }, t, wallet, title, slug, eventSlug, outcome, side, junk, ts });
    }

    for (const item of newlyTriggered) {
      const { acc, t, wallet, title, eventSlug, outcome, side, junk, ts } = item;
      const totalUsd = Math.round(acc.usd);
      const probPct = Math.round(acc.price * 100);
      const isLiveBet = acc.price >= 0.04 && acc.price <= 0.94;
      const zhTitle = !junk ? await translateEn(title) : '';
      const traderName = t.name || t.pseudonym || shortAddr(wallet);

      if (totalUsd >= whaleCfg.pmRecordUsd) {
        addEvent({
          id: acc.eventId,
          cat: 'polymarket',
          source: junk ? 'Polymarket·常规/体育' : 'Polymarket·高价值盘',
          isSports: junk,
          isLiveBet,
          time: ts,
          sym: outcome,
          name: zhTitle || title,
          enTitle: title,
          side,
          actionLabel: `${side === 'BUY' ? '押注买入' : '卖出平仓'} ${outcome} @ ${probPct}¢`,
          usd: totalUsd,
          price: +acc.price.toFixed(3),
          probPct,
          fills: acc.fills,
          wallet,
          traderName,
          url: eventSlug ? `https://polymarket.com/event/${eventSlug}` : 'https://polymarket.com/',
        });
      }

      // v4 内幕画像检测：仅针对非垃圾盘 + 主动买入 + 非稳赢盘(5%~75%)
      if (!pmPrimed || junk || side !== 'BUY' || acc.price < 0.05 || acc.price > 0.75) continue;

      const evMeta = pmEventMeta.get(eventSlug);
      const vol24h = evMeta?.vol24h || 0;
      const impactPct = vol24h > 0 ? Math.min(100, Math.round((totalUsd / vol24h) * 100)) : 0;

      // 查钱包画像（$20K 以上冷门盘或 $35K 以上都查画像）
      const shouldProfile = (acc.price <= 0.55 && totalUsd >= 20_000) || totalUsd >= whaleCfg.pmPushUsd;
      if (!shouldProfile) continue;

      const profile = await fetchPmWalletProfile(wallet, t.condition_id, totalUsd);

      let score = 42;
      const tags = [];
      if (acc.price <= 0.35) {
        score += 14;
        tags.push(`📉 极冷门赔率 ${probPct}%`);
      } else if (acc.price <= 0.55) {
        score += 8;
        tags.push(`⚖️ 悬念赔率 ${probPct}%`);
      }
      if (profile?.isFreshWallet) {
        score += 26;
        tags.push(`🆕 新钱包(仅${profile.tradeCount}笔)`);
      } else if (profile?.isLowActivity) {
        score += 12;
        tags.push(`🆕 低频小号(${profile.tradeCount}笔)`);
      }
      if (profile?.isAllIn) {
        score += 18;
        tags.push(`🎯 单押占比 ${profile.concentrationPct}%`);
      }
      if (impactPct >= 12) {
        score += 14;
        tags.push(`💥 吃掉24h成交 ${impactPct}%`);
      }
      if (totalUsd >= whaleCfg.pmPushUsd * 3) score += 16;
      else if (totalUsd >= whaleCfg.pmPushUsd) score += 8;

      // 门槛：必须达到 60 分以上（例如：新钱包重仓 / 高集中度冷门重注 / 扫穿小盘 / 巨额冷门单），彻底踢掉普通散户跟风单
      const qualifies =
        score >= 60 &&
        (
          (profile?.isFreshWallet && totalUsd >= 20_000 && acc.price <= 0.55) ||
          (acc.price <= 0.50 && totalUsd >= whaleCfg.pmPushUsd) ||
          (acc.price <= 0.75 && totalUsd >= whaleCfg.pmPushUsd * 3)
        );
      if (!qualifies) continue;

      const isInsiderLook = !!(profile?.isFreshWallet || (profile?.isAllIn && acc.price <= 0.45));
      const headline = `${zhTitle || title}`;
      const profTxt = profile
        ? `钱包画像：历史共 ${profile.tradeCount} 笔交易、总仓位 ${fmtUsd(profile.portfolioUsd)}，本事件集中度 ${profile.concentrationPct}%`
        : `交易员 ${traderName}`;
      const reason = `${isInsiderLook ? '疑似内幕新号抢跑' : '冷门/悬念重金扫盘'}：赔率 ${probPct}% 时砸入 ${fmtUsd(totalUsd)} 买入「${outcome}」（${acc.fills}笔）· ${profTxt}${impactPct >= 10 ? ` · 单笔占该盘24h成交 ${impactPct}%` : ''}`;

      recordEarlyAnomaly({
        id: `anom_pm_${t.condition_id || eventSlug}_${outcome}_${Math.floor(now / 7200_000)}`,
        cat: 'polymarket',
        kind: isInsiderLook ? 'pm_insider' : 'pm_whale',
        kindLabel: isInsiderLook ? '🕵️ PM 疑似内幕新号' : '🎲 PM 冷门重金扫盘',
        time: ts,
        eventSlug,
        sym: outcome,
        name: zhTitle || title,
        enTitle: title,
        side: 'BUY',
        usd: totalUsd,
        probPct,
        entryProbPct: probPct,
        traderName,
        wallet,
        walletProfile: profile ? {
          tradeCount: profile.tradeCount,
          concentrationPct: profile.concentrationPct,
          portfolioUsd: profile.portfolioUsd,
          isFreshWallet: profile.isFreshWallet,
        } : null,
        score,
        tags,
        headline,
        reason,
        pushTitle: `🚨 ${score >= 76 ? 'S级疑似内幕' : 'A级PM异动'} ${fmtUsd(totalUsd)} 押「${outcome}」(${probPct}%)`,
        url: eventSlug ? `https://polymarket.com/event/${eventSlug}` : 'https://polymarket.com/',
      }, {
        topicKey: `pm_${eventSlug || t.condition_id}`,
        mergeKey: `pm_bet_${eventSlug || t.condition_id}_${outcome}`,
        allowPush: whaleCfg.pushPolymarket,
        newsTerms: extractSearchTerms(`${title} ${zhTitle}`),
      });
    }
    pmPrimed = true;
  } catch { /* ignore */ }
}

async function pollPolymarketHotEvents() {
  try {
    // 扩大扫描面到前 100 活跃盘，过滤掉全部 4 类垃圾噪音盘后监控最多 45 个高含金量事件
    const url = 'https://gamma-api.polymarket.com/events?limit=100&active=true&closed=false&order=volume24hr&ascending=false';
    const r = await fetchNet(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(14_000) });
    if (!r.ok) return;
    const arr = await r.json();
    if (!Array.isArray(arr)) return;

    const clean = arr.filter((e) => !isJunkPolymarket(e.title, e.slug, e.slug)).slice(0, 45);
    pmMonitoredCount = clean.length;
    const out = [];
    const now = Date.now();

    for (let idx = 0; idx < clean.length; idx++) {
      const e = clean[idx];
      const mkts = Array.isArray(e.markets) ? e.markets : [];
      const activeMkts = mkts
        .filter((m) => !m.closed && m.outcomePrices)
        .map((m) => {
          let probs = [];
          try { probs = JSON.parse(m.outcomePrices).map(Number); } catch { /* ignore */ }
          let outs = [];
          try { outs = JSON.parse(m.outcomes); } catch { /* ignore */ }
          return {
            q: m.groupItemTitle || m.question || '',
            yesPct: probs[0] != null && Number.isFinite(probs[0]) ? Math.round(probs[0] * 100) : null,
            outcome0: outs[0] || 'Yes',
            vol: Number(m.volume24hr || m.volumeNum || 0),
          };
        })
        .filter((m) => m.yesPct != null && m.yesPct > 1 && m.yesPct < 99)
        .sort((a, b) => b.vol - a.vol)
        .slice(0, 4);

      const vol24h = Math.round(Number(e.volume24hr || 0));
      const liquidity = Math.round(Number(e.liquidity || 0));
      pmEventMeta.set(e.slug, { title: e.title, vol24h, liquidity });
      if (activeMkts[0]) {
        pmProbLatest.set(e.slug, { q: activeMkts[0].q, pct: activeMkts[0].yesPct });
      }

      // 同一事件所有子选项只取「变动幅度最大」的 1 条，杜绝多选项盘同时报 +30% 和 -25%！
      let bestMove = null;
      for (const m of activeMkts) {
        if (m.vol < 60_000 && vol24h < 100_000) continue;
        const pk = `${e.slug}:${m.q || m.outcome0}`;
        let h = pmProbHist.get(pk);
        if (!h) { h = []; pmProbHist.set(pk, h); }
        h.push({ at: now, pct: m.yesPct });
        while (h.length > 20 || (h.length > 1 && now - h[0].at > 30 * 60_000)) h.shift();
        const base = h[0];
        const diff = m.yesPct - base.pct;
        if (h.length >= 2 && Math.abs(diff) >= 12) {
          if (!bestMove || Math.abs(diff) > Math.abs(bestMove.diff)) {
            bestMove = { m, base, diff, spanMin: Math.max(2, Math.round((now - base.at) / 60_000)) };
          }
        }
      }

      if (bestMove) {
        const zh = await translateEn(e.title);
        const { m, base, diff, spanMin } = bestMove;
        const up = diff > 0;
        const subName = m.q && m.q !== e.title ? `「${m.q}」` : '';
        let score = 56 + Math.min(26, Math.round((Math.abs(diff) - 10) * 1.4));
        if (vol24h >= 500_000) score += 8;
        const tags = [
          `📊 ${spanMin}分钟 ${base.pct}% → ${m.yesPct}%`,
          `💵 24h成交 ${fmtUsd(vol24h)}`,
        ];

        recordEarlyAnomaly({
          id: `anom_pmprob_${e.slug}_${Math.floor(now / 7200_000)}`,
          cat: 'polymarket',
          kind: 'pm_prob_jump',
          kindLabel: '🔥 PM 高价值盘赔率暴动',
          time: now,
          eventSlug: e.slug,
          sym: `${base.pct}%→${m.yesPct}%`,
          name: zh || e.title,
          enTitle: e.title,
          side: up ? 'BUY' : 'SELL',
          usd: vol24h,
          probPct: m.yesPct,
          entryProbPct: m.yesPct,
          score,
          tags,
          headline: `${zh || e.title}${subName} 赔率${up ? '暴涨' : '暴跌'} ${up ? '+' : ''}${diff}%`,
          reason: `近 ${spanMin} 分钟高价值预测盘概率从 ${base.pct}% 突变至 ${m.yesPct}%（24h成交 ${fmtUsd(vol24h)} · 流动性 ${fmtUsd(liquidity)}）`,
          pushTitle: `🚨 ${score >= 76 ? 'S级重磅' : 'A级异动'}·PM赔率${up ? '暴涨' : '暴跌'} ${base.pct}%→${m.yesPct}%`,
          url: `https://polymarket.com/event/${e.slug}`,
        }, {
          topicKey: `pmprob_${e.slug}`,
          mergeKey: `pmprob_${e.slug}`,
          allowPush: whaleCfg.pushPolymarket,
          newsTerms: extractSearchTerms(`${e.title} ${zh} ${m.q}`),
        });
      }

      // 仅翻译前 10 个展示用高价值事件，省掉无谓翻译耗时
      if (idx < 10) {
        const zh = await translateEn(e.title);
        out.push({
          id: e.id,
          slug: e.slug,
          title: zh || e.title,
          enTitle: e.title,
          vol24h,
          liquidity,
          markets: activeMkts.slice(0, 3),
          url: `https://polymarket.com/event/${e.slug}`,
        });
      }
    }
    pmHotEvents = out;
  } catch { /* ignore */ }
}

// ---------- 事后实时验证：给每条异动附带「发现时 → 当前实时」价格/赔率变化 ----------
function enrichOutcome(a) {
  if (a.coin && a.entryPx && oiByCoin.has(a.coin)) {
    const curPx = oiByCoin.get(a.coin).px;
    if (curPx > 0) {
      const chgPct = +(((curPx - a.entryPx) / a.entryPx) * 100).toFixed(2);
      const fav = a.side === 'SELL' ? -chgPct : chgPct;
      return { ...a, liveCheck: { kind: 'px', from: `$${a.entryPx}`, to: `$${curPx}`, chgText: `${chgPct >= 0 ? '+' : ''}${chgPct}%`, favorable: fav > 0.3, adverse: fav < -0.5 } };
    }
  }
  if (a.eventSlug && a.entryProbPct != null && pmProbLatest.has(a.eventSlug)) {
    const curPct = pmProbLatest.get(a.eventSlug).pct;
    const diff = curPct - a.entryProbPct;
    const fav = a.side === 'SELL' ? -diff : diff;
    return { ...a, liveCheck: { kind: 'prob', from: `${a.entryProbPct}%`, to: `${curPct}%`, chgText: `${diff >= 0 ? '+' : ''}${diff}pp`, favorable: fav >= 2, adverse: fav <= -3 } };
  }
  return a;
}

// ---------- 启动后台监控 ----------
let started = false;
export function startWhaleMonitor() {
  if (started) return;
  started = true;
  connectHlWs();
  scanHlOi().catch(() => {});
  pollPolymarketHotEvents().catch(() => {});
  setTimeout(() => pollPolymarketTrades().catch(() => {}), 3500); // 先让 Gamma 100 事件元信息进来再扫 trades

  setInterval(() => { pruneAcc(); scanHlOi().catch(() => {}); }, 60_000);
  setInterval(() => { pollPolymarketTrades().catch(() => {}); }, 25_000);
  setInterval(() => { pollPolymarketHotEvents().catch(() => {}); }, 2 * 60_000);
  console.log('[whales] 早期异动雷达 v4 已启动（PM钱包内幕画像 + 美股休市暗盘 + 币圈真实保证金/OI + 6路快讯交叉验证）');
}

export function getWhaleSnapshot({ includeSports = false } = {}) {
  const list = includeSports ? events : events.filter((e) => !e.isSports);
  const cutoff24h = Date.now() - 24 * 3600 * 1000;
  const enrichedAnoms = anomalies.slice(0, 35).map(enrichOutcome);
  const recentAnomalies = enrichedAnoms.filter((a) => (a.time || 0) >= cutoff24h);
  const sCount24h = recentAnomalies.filter((a) => a.grade === 'S').length;
  const usSession = getUsSessionInfo();
  return {
    updatedAt: Date.now(),
    version: 4,
    ws: wsStatus,
    usSession,
    telemetry: {
      pmMonitoredCount,
      usCoinsCount: STOCK_COINS.length - 2,
      cryptoCoinsCount: CRYPTO_COINS.length,
    },
    config: getWhaleConfig(),
    pushStats: {
      todayCount: whalePushState.todayCount,
      dailyMax: whaleCfg.dailyPushMax ?? 6,
      lastAt: whalePushState.lastAt,
    },
    anomalies: enrichedAnoms,
    recentAnomalyCount: recentAnomalies.length,
    sCount24h,
    counts: {
      all: list.length,
      us: list.filter((e) => e.cat === 'us').length,
      polymarket: list.filter((e) => e.cat === 'polymarket').length,
      crypto: list.filter((e) => e.cat === 'crypto').length,
    },
    events: list.slice(0, 60),
    oiBoard,
    pmHotEvents,
  };
}
