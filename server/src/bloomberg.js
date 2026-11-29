// 彭博新闻标题聚合（Google News RSS 限定 site:bloomberg.com/news）
// 合规口径：只取标题/时间/原文链接，不抓正文、不缓存正文、不镜像彭博页面。
// 用户选择：仅展示，不接推送。
// 2026-11-16 加中文翻译：Google gtx 免费端点走同一条代理链（实测 Clash 7897 可达），
// 标题→中文 永久缓存 data/bloomberg-zh.json（同一标题只译一次），失败保留原文不阻塞。
import { ProxyAgent, fetch as undiciFetch } from 'undici';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const FEED = 'https://news.google.com/rss/search?q=site%3Abloomberg.com%2Fnews+when%3A7d&hl=en-US&gl=US&ceid=US%3Aen';
const CACHE_MS = 5 * 60 * 1000;
const cache = { at: 0, rows: [] };

// 代理候选：环境变量优先；本机常见 Clash 端口兜底；最后直连。
// 服务端进程未必继承 IDE 的代理环境变量，所以保留 127.0.0.1:7897 兜底。
const proxyCandidates = [
  process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy || '',
  'http://127.0.0.1:7897',
  '',
].filter((v, i, a) => a.indexOf(v) === i);

async function fetchFeed() {
  let last;
  for (const p of proxyCandidates) {
    try {
      const dispatcher = p ? new ProxyAgent(p) : undefined;
      const r = await undiciFetch(FEED, {
        dispatcher,
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
        signal: AbortSignal.timeout(15000),
      });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.text();
    } catch (e) { last = e; }
  }
  throw last || new Error('RSS 抓取失败');
}

function decode(s = '') {
  return String(s)
    .replace(/<!\[CDATA\[|\]\]>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n))
    .trim();
}

function pick(tag, xml) {
  const m = String(xml).match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i'));
  return m ? decode(m[1]) : '';
}

function pickAttr(tag, attr, xml) {
  const m = String(xml).match(new RegExp(`<${tag}\\s+[^>]*${attr}="([^"]*)"`, 'i'));
  return m ? decode(m[1]) : '';
}

export async function getBloombergNews(force = false) {
  if (!force && cache.rows.length && Date.now() - cache.at < CACHE_MS) return cache.rows;
  const xml = await fetchFeed();
  const items = xml.match(/<item>[\s\S]*?<\/item>/gi) || [];
  const rows = items.map((it) => {
    const rawTitle = pick('title', it);
    const title = rawTitle.replace(/\s+-\s+Bloomberg\.com$/i, '').trim();
    const url = pick('link', it);
    const source = pick('source', it) || 'Bloomberg.com';
    const sourceUrl = pickAttr('source', 'url', it);
    const pub = pick('pubDate', it);
    const time = pub ? Date.parse(pub) || 0 : 0;
    return {
      id: pick('guid', it) || url,
      title,
      url,
      source,
      sourceUrl,
      time,
    };
  }).filter((x) => x.title && x.url && !/Bloomberg LEI/i.test(x.title) && !/lei\.bloomberg\.com/i.test(x.sourceUrl))
    .sort((a, b) => b.time - a.time)
    .slice(0, 30);
  await translateRows(rows);
  cache.at = Date.now();
  cache.rows = rows;
  return rows;
}

// ---------- 中文翻译（2026-11-16 用户"增加翻译"）----------
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ZH_FILE = path.join(__dirname, '..', 'data', 'bloomberg-zh.json');
const zhCache = (() => { try { return JSON.parse(fs.readFileSync(ZH_FILE, 'utf8')); } catch { return {}; } })();
let zhSaveTimer = null;
const saveZh = () => {
  clearTimeout(zhSaveTimer);
  zhSaveTimer = setTimeout(() => {
    try { fs.mkdirSync(path.dirname(ZH_FILE), { recursive: true }); fs.writeFileSync(ZH_FILE, JSON.stringify(zhCache)); } catch { /* 忽略 */ }
  }, 1500);
};

async function gtxTranslate(text) {
  let last;
  for (const p of proxyCandidates) {
    try {
      const dispatcher = p ? new ProxyAgent(p) : undefined;
      const r = await undiciFetch('https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=zh-CN&dt=t&q=' + encodeURIComponent(text), {
        dispatcher,
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
        signal: AbortSignal.timeout(8000),
      });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json();
      const zh = (j?.[0] || []).map((x) => x?.[0] || '').join('').trim();
      if (zh) return zh;
      throw new Error('空翻译');
    } catch (e) { last = e; }
  }
  throw last || new Error('翻译失败');
}

async function translateRows(rows) {
  // 只翻译没有缓存的标题；并发 3 控速；失败保留原文（下次再试）
  const todo = rows.filter((r) => !zhCache[r.title]);
  for (let i = 0; i < todo.length; i += 3) {
    const chunk = todo.slice(i, i + 3);
    const done = await Promise.all(chunk.map(async (r) => {
      try { return [r.title, await gtxTranslate(r.title)]; } catch { return null; }
    }));
    for (const pair of done) if (pair) { zhCache[pair[0]] = pair[1]; saveZh(); }
  }
  for (const r of rows) if (zhCache[r.title]) r.zh = zhCache[r.title];
}
