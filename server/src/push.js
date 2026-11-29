// 盘中提醒外推模块：把命中纪律 / 预警的告警实时推送到手机（Bark / pushplus）。
// 设计原则：命中即推，不依赖盯屏幕；失败静默，绝不拖累行情与前端。
// 2026-11-06 用户要求「不要一直弹消息，最重要的弹给我」→ 加三级优先级 + 全局节流：
//   critical（纪律触发/炸板/冰点/涨停家数阈值）→ 必推，可突破最小间隔
//   normal（自选股涨幅/放量）                    → 受最小间隔与每日上限约束
//   low（新涨停/大单，页内可看）                  → 默认不推，防刷屏
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CFG = path.join(__dirname, '..', 'data', 'push.json');
const LOG_FILE = path.join(__dirname, '..', 'data', 'push-log.json');
const STATE_FILE = path.join(__dirname, '..', 'data', 'push-state.json');

// 默认关闭；用户填 key 后把 enabled 置 true 即自动开启
const DEFAULT = {
  enabled: false,
  provider: 'bark',                 // 'bark' | 'pushplus'
  barkKey: '',
  barkServer: 'https://api.day.app',
  pushplusToken: '',
  pushplusChannel: 'wechat',        // wechat=微信公众号 / 企业微信 / 钉钉 等由 pushplus 决定
  group: 'kanpan',                  // Bark 消息分组
  minGapSec: 300,                   // 两条推送最小间隔（秒），critical 可突破
  dailyMax: 12,                     // 每日推送上限（严控防刷屏），critical 最多溢出 4 条
  quietStart: 1350,                 // 静默开始（北京分钟）22:30
  quietEnd: 525,                    // 静默结束 08:45（竞价 9:15 前已结束）
};

function loadConfig() {
  let cfg = { ...DEFAULT };
  try {
    if (fs.existsSync(CFG)) cfg = { ...cfg, ...JSON.parse(fs.readFileSync(CFG, 'utf8')) };
  } catch { /* 配置损坏则回退默认 */ }
  // 环境变量覆盖（方便一键部署 / 容器）
  if (process.env.BARK_KEY) cfg.barkKey = process.env.BARK_KEY;
  if (process.env.PUSHPLUS_TOKEN) cfg.pushplusToken = process.env.PUSHPLUS_TOKEN;
  if (process.env.PUSH_PROVIDER) cfg.provider = process.env.PUSH_PROVIDER;
  if (process.env.PUSH_ENABLED === '1' || process.env.PUSH_ENABLED === 'true') cfg.enabled = true;
  if (process.env.BARK_SERVER) cfg.barkServer = process.env.BARK_SERVER;
  return cfg;
}

function mask(s) {
  if (!s) return '';
  return s.length > 4 ? s.slice(0, 2) + '****' + s.slice(-2) : '****';
}

export function getPushConfig() {
  const c = loadConfig();
  return {
    enabled: c.enabled,
    provider: c.provider,
    barkServer: c.barkServer,
    pushplusChannel: c.pushplusChannel,
    barkKey: mask(c.barkKey),
    pushplusToken: mask(c.pushplusToken),
    hasKey: c.provider === 'bark' ? !!c.barkKey : !!c.pushplusToken,
    group: c.group,
    minGapSec: c.minGapSec,
    dailyMax: c.dailyMax,
    quietStart: c.quietStart,
    quietEnd: c.quietEnd,
  };
}

export function setPushConfig(patch) {
  const c = loadConfig();
  if (patch.provider) c.provider = patch.provider;
  if ('barkKey' in patch) c.barkKey = String(patch.barkKey || '');
  if ('barkServer' in patch) c.barkServer = String(patch.barkServer || 'https://api.day.app');
  if ('pushplusToken' in patch) c.pushplusToken = String(patch.pushplusToken || '');
  if ('pushplusChannel' in patch) c.pushplusChannel = String(patch.pushplusChannel || 'wechat');
  if ('enabled' in patch) c.enabled = !!patch.enabled;
  try {
    fs.mkdirSync(path.dirname(CFG), { recursive: true });
    fs.writeFileSync(CFG, JSON.stringify(c, null, 2));
  } catch (e) {
    throw new Error('写入推送配置失败：' + (e?.message || e));
  }
  return getPushConfig();
}

// ---------- 节流：分级 + 最小间隔 + 每日上限 + 静默时段 ----------
// 纯函数便于离线验证；st = { lastAt, dayKey, todayCount } 由模块内维护
export function shouldPush(priority, now, st, cfg, opts = {}) {
  const p = priority === 'critical' || priority === 'normal' ? priority : 'low';
  if (p === 'low') return { ok: false, reason: 'low-priority' };
  // 静默时段（北京时间）：nowMin >= quietStart 或 < quietEnd；bypassQuiet=true 允许外盘/巨鲸夜间直推
  if (!opts.bypassQuiet) {
    const bjMin = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hour12: false })
      .format(new Date(now)).split(':').reduce((h, m) => Number(h) * 60 + Number(m)));
    if (bjMin >= (cfg.quietStart ?? 1350) || bjMin < (cfg.quietEnd ?? 525)) return { ok: false, reason: 'quiet-hours' };
  }
  const dayKey = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date(now));
  const count = st.dayKey === dayKey ? st.todayCount : 0;
  if (count >= (cfg.dailyMax ?? 12)) {
    if (p === 'critical' && count < (cfg.dailyMax ?? 12) + 4) return { ok: true, reason: 'critical-overflow' };
    return { ok: false, reason: 'daily-limit' };
  }
  const gap = (cfg.minGapSec ?? 300) * 1000;
  if (st.lastAt && now - st.lastAt < gap && p !== 'critical') return { ok: false, reason: 'min-gap' };
  return { ok: true, reason: p === 'critical' ? 'critical' : 'normal' };
}

const pushSt = (() => {
  try {
    if (fs.existsSync(STATE_FILE)) {
      const s = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
      return { lastAt: Number(s.lastAt || 0), dayKey: String(s.dayKey || ''), todayCount: Number(s.todayCount || 0) };
    }
  } catch { /* ignore */ }
  return { lastAt: 0, dayKey: '', todayCount: 0 };
})();

const recentSentTitles = new Map(); // normTitle -> ts（30分钟全局防重推）
let pushLog = (() => {
  try {
    const arr = JSON.parse(fs.readFileSync(LOG_FILE, 'utf8'));
    return Array.isArray(arr) ? arr.slice(0, 100) : [];
  } catch { return []; }
})();

function persistPushState(entry) {
  try {
    fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
    fs.writeFileSync(STATE_FILE, JSON.stringify(pushSt));
    if (entry) {
      pushLog.unshift(entry);
      if (pushLog.length > 100) pushLog = pushLog.slice(0, 100);
      fs.writeFileSync(LOG_FILE, JSON.stringify(pushLog));
    }
  } catch { /* ignore */ }
}

function barkUrl(cfg, title, body, url, priority) {
  const base = (cfg.barkServer || 'https://api.day.app').replace(/\/+$/, '');
  const enc = (s) => encodeURIComponent(String(s ?? ''));
  let u = `${base}/${enc(cfg.barkKey)}/${enc(title)}/${enc(body)}`;
  const q = [];
  if (url) q.push('url=' + enc(url));
  if (cfg.group) q.push('group=' + enc(cfg.group));
  // critical 用 timeSensitive 绕过专注模式；normal 用 active 不打扰
  q.push('level=' + (priority === 'critical' ? 'timeSensitive' : 'active'));
  if (q.length) u += '?' + q.join('&');
  return u;
}

async function sendBark(cfg, title, body, url, priority) {
  // 2026-11-06 用户反馈推送乱码 → 从 GET 路径拼接改为官方 POST /push JSON 端点：
  // GET 路径对长中文/emoji 的编码解码链路不稳；POST JSON 由 charset=utf-8 保证，
  // 无路径编码环节。POST 失败时降级 GET（旧链路兜底）。
  const payload = {
    device_key: cfg.barkKey,
    title,
    body,
    group: cfg.group || 'kanpan',
    level: priority === 'critical' ? 'timeSensitive' : 'active',
  };
  if (url) payload.url = url;
  try {
    const r = await fetch((cfg.barkServer || 'https://api.day.app').replace(/\/+$/, '') + '/push', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(6000),
    });
    let msg = '';
    try { const j = await r.json(); msg = j?.message || ''; } catch { /* 忽略解析 */ }
    if (r.ok) return { ok: true, status: r.status, provider: 'bark', message: msg };
  } catch { /* POST 失败走 GET 兜底 */ }
  const u = barkUrl(cfg, title, body, url, priority);
  const r2 = await fetch(u, { method: 'GET', signal: AbortSignal.timeout(6000) });
  let msg2 = '';
  try { const j2 = await r2.json(); msg2 = j2?.message || ''; } catch { /* 忽略解析 */ }
  return { ok: r2.ok, status: r2.status, provider: 'bark', message: msg2, degraded: true };
}

async function sendPushplus(cfg, title, body, url) {
  const r = await fetch('http://www.pushplus.plus/send', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      token: cfg.pushplusToken,
      title,
      content: body + (url ? `\n\n${url}` : ''),
      channel: cfg.pushplusChannel || 'wechat',
      template: 'txt',
    }),
  });
  let msg = '';
  try { const j = await r.json(); msg = j?.msg || ''; } catch { /* 忽略解析 */ }
  return { ok: r.ok, status: r.status, provider: 'pushplus', message: msg };
}

// 统一入口：纪律/预警命中即调用。失败静默，绝不抛到行情主流程。
// force: 手动测试用，跳过节流但仍尊重 enabled/key 配置
export async function sendPush({ title, body, url, priority = 'normal', force = false, bypassQuiet = false } = {}) {
  const cfg = loadConfig();
  if (!cfg.enabled) return { skipped: true, reason: 'disabled' };
  if (cfg.provider === 'bark' && !cfg.barkKey) return { skipped: true, reason: 'no-bark-key' };
  if (cfg.provider === 'pushplus' && !cfg.pushplusToken) return { skipped: true, reason: 'no-pushplus-token' };
  if (!force) {
    // 全局 30 分钟同标题/同内容防重推
    const normSig = `${String(title || '').trim()}|${String(body || '').slice(0, 40).trim()}`.toLowerCase();
    const prevTs = recentSentTitles.get(normSig) || 0;
    if (Date.now() - prevTs < 30 * 60_000) return { skipped: true, reason: 'duplicate' };

    const gate = shouldPush(priority, Date.now(), pushSt, cfg, { bypassQuiet });
    if (!gate.ok) return { skipped: true, reason: gate.reason };
    recentSentTitles.set(normSig, Date.now());
    if (recentSentTitles.size > 200) {
      const first = recentSentTitles.keys().next().value;
      recentSentTitles.delete(first);
    }
  }
  // 记账并落盘（重启不丢每日计数，彻底防重推）
  const now = Date.now();
  const dayKey = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date(now));
  if (pushSt.dayKey !== dayKey) { pushSt.dayKey = dayKey; pushSt.todayCount = 0; }
  pushSt.todayCount++;
  pushSt.lastAt = now;
  persistPushState({
    time: new Date(now).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }),
    ts: now,
    priority,
    force: !!force,
    title: String(title || '').slice(0, 80),
    body: String(body || '').slice(0, 140),
  });
  try {
    if (cfg.provider === 'bark') return await sendBark(cfg, title, body, url, priority);
    if (cfg.provider === 'pushplus') return await sendPushplus(cfg, title, body, url);
    return { skipped: true, reason: 'unknown-provider' };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
}
