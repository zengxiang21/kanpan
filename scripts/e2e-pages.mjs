// 一次性端到端巡检（交付前自检）：6 入口 + 全部 tab + 完整模式 + 全局搜索 + hash 恢复 + 截图
// 用 Chrome DevTools Protocol，直接连已经在 9222 端口的 headless Chrome。
import { writeFileSync } from 'node:fs';

const OUT = 'D:/2026-11-04-20-21-58/outputs/';
const APP = 'http://127.0.0.1:8000/';
const CDP = 'http://127.0.0.1:9222';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getJson(path, method = 'GET') {
  const r = await fetch(CDP + path, { method });
  return r.json();
}

const targets = await getJson('/json/list');
let page = targets.find((t) => t.type === 'page');
if (!page) page = await getJson('/json/new?' + encodeURIComponent(APP), 'PUT');

const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });

let seq = 0;
const pending = new Map();
const logs = { console: [], exceptions: [], browserLog: [], badResponses: [], failedRequests: [] };
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
  const p = m.params || {};
  if (m.method === 'Runtime.consoleAPICalled') {
    if (['error', 'warning'].includes(p.type)) logs.console.push({ type: p.type, text: (p.args || []).map(a => a.value ?? a.description ?? '').join(' ').slice(0, 300) });
  } else if (m.method === 'Runtime.exceptionThrown') {
    logs.exceptions.push((p.exceptionDetails?.text || '') + ' ' + (p.exceptionDetails?.exception?.description || '').slice(0, 300));
  } else if (m.method === 'Log.entryAdded') {
    const e = p.entry || {};
    if (['error', 'warning'].includes(e.level)) logs.browserLog.push({ level: e.level, text: (e.text || '').slice(0, 300), url: e.url });
  } else if (m.method === 'Network.responseReceived') {
    const r = p.response || {};
    if (r.status >= 400 && (r.url || '').includes('/api/')) logs.badResponses.push({ status: r.status, url: r.url });
  } else if (m.method === 'Network.loadingFailed') {
    logs.failedRequests.push({ error: p.errorText, type: p.type });
  }
};
const send = (method, params = {}) => new Promise((resolve) => {
  const id = ++seq;
  pending.set(id, resolve);
  ws.send(JSON.stringify({ id, method, params }));
});

async function evaluate(expression) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.text);
  return r.result?.result?.value;
}

const SNAP = `(() => {
  const mb = [...document.querySelectorAll('.menu-item')];
  const menus = mb.map(b => (b.querySelector('.menu-label')?.textContent || b.textContent).trim());
  const active = mb.find(b => b.classList.contains('active'))?.querySelector('.menu-label')?.textContent?.trim() || '';
  const tb = [...document.querySelectorAll('.tabbar-item')];
  const tabs = tb.map(b => b.textContent.trim());
  const activeTab = tb.find(b => b.classList.contains('active'))?.textContent.trim() || '';
  const title = document.querySelector('.page-title')?.textContent?.trim() || '';
  const content = document.querySelector('.content');
  const text = content?.innerText || '';
  return {
    menuCount: menus.length, menus, active, title, tabs, activeTab,
    len: text.length,
    tables: document.querySelectorAll('.content table').length,
    rows: document.querySelectorAll('.content tbody tr').length,
    hash: location.hash,
    navMode: [...document.querySelectorAll('.nav-mode button')].find(b => b.classList.contains('on'))?.textContent.trim() || '',
    errOverlay: document.querySelectorAll('vite-error-overlay').length,
    gate: /不构成买入指令/.test(text),
    head: text.slice(0, 420),
  };
})()`;
const snap = () => evaluate(SNAP);

const clickMenu = (label) => evaluate(`(() => {
  const b = [...document.querySelectorAll('.menu-item')].find(x => (x.querySelector('.menu-label')?.textContent || '').trim() === ${JSON.stringify(label)});
  if (!b) return false; b.click(); return true;
})()`);
const clickTab = (label) => evaluate(`(() => {
  const b = [...document.querySelectorAll('.tabbar-item')].find(x => x.textContent.trim() === ${JSON.stringify(label)});
  if (!b) return false; b.click(); return true;
})()`);
const clickNav = (label) => evaluate(`(() => {
  const b = [...document.querySelectorAll('.nav-mode button')].find(x => x.textContent.trim() === ${JSON.stringify(label)});
  if (!b) return false; b.click(); return true;
})()`);
const shot = async (name) => {
  const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  if (r.result?.data) writeFileSync(OUT + name, Buffer.from(r.result.data, 'base64'));
};

for (const d of ['Runtime.enable', 'Log.enable', 'Network.enable', 'Page.enable']) await send(d);
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 960, deviceScaleFactor: 1, mobile: false });

// 干净起步：固定精简模式，回到根地址
await send('Page.navigate', { url: APP });
await sleep(1600);
await evaluate(`localStorage.setItem('kanpan.navMode','compact'); location.hash=''; true`);
await send('Page.navigate', { url: APP });
await sleep(1800);

const report = { boot: null, classic: null, searchOpen: null, searchResults: null, afterSearch: null, beforeReload: null, afterReload: null, results: [], screenshots: [], logs: null, timestamp: new Date().toISOString() };
report.boot = await snap();
await shot('复验1-精简模式默认页.png'); report.screenshots.push('复验1-精简模式默认页.png');

const PAGES = [
  ['今日作战', []],
  ['盘前与竞价', ['盘前环境', '竞价雷达', '昨日预案与推演']],
  ['市场全景', ['情绪', '云图', '板块', '流动性']],
  ['选股与盯盘', ['候选榜', '涨停天梯', '龙头分层', '打板监控', '自选盯盘', '异动监控']],
  ['形态与验证', ['形态扫描', '龙头回流']],
  ['复盘与成长', ['收盘复盘', '交易日志', '超短知识库']],
];

for (const [label, tabs] of PAGES) {
  const ok = await clickMenu(label);
  await sleep(750);
  report.results.push({ level: 'page', label, clicked: ok, ...(await snap()) });
  if (label === '今日作战') { await shot('复验2-今日作战收口页.png'); report.screenshots.push('复验2-今日作战收口页.png'); }
  if (label === '选股与盯盘') { await shot('复验3-选股与盯盘TabBar.png'); report.screenshots.push('复验3-选股与盯盘TabBar.png'); }
  for (const t of tabs) {
    const tok = await clickTab(t);
    await sleep(650);
    report.results.push({ level: 'tab', label: `${label} / ${t}`, clicked: tok, ...(await snap()) });
  }
}

// 完整模式：18 项原菜单
await clickNav('完整');
await sleep(700);
report.classic = await snap();
await shot('复验4-完整模式18菜单.png'); report.screenshots.push('复验4-完整模式18菜单.png');

// 回到精简模式 + Ctrl+K 搜索旧菜单名「操作手册」
await clickNav('精简');
await sleep(500);
await evaluate(`window.dispatchEvent(new KeyboardEvent('keydown',{key:'k',ctrlKey:true,bubbles:true})); true`);
await sleep(450);
report.searchOpen = await evaluate(`(() => ({ open: !!document.querySelector('.search-mask'), items: document.querySelectorAll('.search-item').length }))()`);
await evaluate(`(() => {
  const i = document.querySelector('.search-input'); if (!i) return false;
  const s = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  s.call(i, '操作手册'); i.dispatchEvent(new Event('input', { bubbles: true })); return true;
})()`);
await sleep(450);
report.searchResults = await evaluate(`[...document.querySelectorAll('.search-item')].map(x => x.innerText.replace(/\\n/g,' | '))`);
await shot('复验5-CtrlK全局搜索.png'); report.screenshots.push('复验5-CtrlK全局搜索.png');
await evaluate(`(() => { const i=document.querySelector('.search-input'); if(i) i.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true})); return true; })()`);
await sleep(900);
report.afterSearch = await snap();

// hash 恢复：reload 后应仍停留在同一 page/tab
report.beforeReload = await evaluate('location.hash');
await send('Page.reload', { ignoreCache: false });
await sleep(1900);
report.afterReload = await snap();

writeFileSync(OUT + '验证报告-复验.json', JSON.stringify(report, null, 2));

// 汇总
const short = report.results.filter(r => r.len < 250);
const badHash = report.results.filter(r => r.errOverlay > 0);
console.log('=== 复验汇总 ===');
console.log('巡检项:', report.results.length, '| 内容过短(<250):', short.length, short.map(x => x.label).join(', ') || '无');
console.log('错误遮罩:', badHash.length);
console.log('默认页:', report.boot?.active, report.boot?.activeTab, '| 菜单数:', report.boot?.menuCount, '| hash:', report.boot?.hash);
console.log('完整模式菜单数:', report.classic?.menuCount);
console.log('搜索框:', JSON.stringify(report.searchOpen), '| 命中:', JSON.stringify(report.searchResults));
console.log('搜索跳转:', report.afterSearch?.active, report.afterSearch?.activeTab, report.afterSearch?.hash);
console.log('reload 前:', report.beforeReload, '| reload 后:', report.afterReload?.active, report.afterReload?.activeTab, report.afterReload?.hash);
console.log('freeze 门禁文案出现:', report.results.filter(r => r.gate).map(r => r.label).join(', ') || '无（当前非 freeze 档，符合预期）');
console.log('logs:', JSON.stringify(logs));
console.log('截图:', report.screenshots.join(', '));
ws.close();
