// 第 3 批交付前端到端自检：新形态 / 反包候选 / 数据时效 / 纪律提醒中心 + 控制台错误 + 截图
// 复用项目既有方式：CDP 连 9222 端口的 headless Chrome，每次开全新标签页避免历史日志回放。
import { writeFileSync } from 'node:fs';

const OUT = 'D:/2026-11-04-20-21-58/outputs/';
const APP = 'http://127.0.0.1:8000/';
const CDP = 'http://127.0.0.1:9222';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const START_MS = Date.now();

async function getJson(path, method = 'GET') {
  const r = await fetch(CDP + path, { method });
  return r.json();
}

const page = await getJson('/json/new?' + encodeURIComponent('about:blank'), 'PUT');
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
    if (e.timestamp && e.timestamp * 1000 < START_MS - 1500) return;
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
const shot = async (name) => {
  const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  if (r.result?.data) writeFileSync(OUT + name, Buffer.from(r.result.data, 'base64'));
};
const clickMenu = (label) => evaluate(`(() => {
  const b = [...document.querySelectorAll('.menu-item')].find(x => (x.querySelector('.menu-label')?.textContent || '').trim() === ${JSON.stringify(label)});
  if (!b) return false; b.click(); return true;
})()`);
const clickTab = (label) => evaluate(`(() => {
  const b = [...document.querySelectorAll('.tabbar-item')].find(x => x.textContent.trim() === ${JSON.stringify(label)});
  if (!b) return false; b.click(); return true;
})()`);

for (const d of ['Runtime.enable', 'Log.enable', 'Network.enable', 'Page.enable']) await send(d);
await send('Log.clear');
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 960, deviceScaleFactor: 1, mobile: false });

await send('Page.navigate', { url: APP });
await sleep(1500);
await evaluate(`localStorage.setItem('kanpan.navMode','compact'); location.hash=''; true`);
await send('Page.navigate', { url: APP });
await sleep(1800);

const report = { checks: {}, screenshots: [], logs: null, timestamp: new Date().toISOString() };

// ---------- 1) 形态与验证 → 形态扫描：新形态面板 + 真实数据行 ----------
await clickMenu('形态与验证');
await sleep(700);
await clickTab('形态扫描');
await sleep(1400);
report.checks.scanPage = await evaluate(`(() => {
  const t = document.querySelector('.content')?.innerText || '';
  const heads = [...document.querySelectorAll('.content .panel h3')].map(h => h.textContent.trim());
  const maPanel = heads.find(h => h.includes('沿着均线小阳'));
  // 找到该面板内的表格行数
  let maRows = 0;
  const panel = [...document.querySelectorAll('.content .panel')].find(p => (p.querySelector('h3')?.textContent || '').includes('沿着均线小阳'));
  if (panel) maRows = panel.querySelectorAll('tbody tr').length;
  return {
    title: document.querySelector('.page-title')?.textContent?.trim() || '',
    hasMaClimbPanel: !!maPanel,
    maPanelHead: maPanel || null,
    maRows,
    hasBacktest: /策略回测/.test(t),
    backtestHasMaClimb: /沿着均线小阳/.test(t),
    badText: /undefined|NaN|\\[object Object\\]/.test(t),
    len: t.length,
  };
})()`);
await shot('第3批1-形态扫描-沿着均线小阳.png'); report.screenshots.push('第3批1-形态扫描-沿着均线小阳.png');
// 滚到新形态面板单独截图，确认数据行
report.checks.scanScrolled = await evaluate(`(() => {
  const p = [...document.querySelectorAll('.content .panel')].find(x => (x.querySelector('h3')?.textContent || '').includes('沿着均线小阳'));
  if (p && p.scrollIntoView) p.scrollIntoView({ block: 'center' });
  return !!p;
})()`);
await sleep(400);
await shot('第3批2-沿着均线小阳-数据行.png'); report.screenshots.push('第3批2-沿着均线小阳-数据行.png');

// ---------- 2) 收盘复盘：反包候选区 + 数据时效 ----------
await clickMenu('复盘与成长');
await sleep(700);
await clickTab('收盘复盘');
await sleep(2000);
report.checks.reviewPage = await evaluate(`(() => {
  const t = document.querySelector('.content')?.innerText || '';
  const recap = document.querySelector('.tp-disc-recap');
  return {
    title: document.querySelector('.page-title')?.textContent?.trim() || '',
    hasDataStamp: !!document.querySelector('.data-stamp'),
    dataStampText: document.querySelector('.data-stamp')?.textContent?.trim() || null,
    hasRebound: /反包候选/.test(t),
    hasTomorrowFocus: /明日关注/.test(t),
    hasMaClimbSource: /均线小阳/.test(t),
    hasMainline: /明日主线推演/.test(t),
    hasDisciplineRecap: !!recap,
    discChips: recap ? recap.querySelectorAll('.tp-disc-chip').length : 0,
    discBadges: recap ? [...recap.querySelectorAll('.disc-badge')].map(x => x.textContent.trim()) : [],
    discLogRows: recap ? recap.querySelectorAll('.tp-disc-log-row').length : 0,
    recapText: recap ? recap.innerText.replace(/\\n/g, ' | ').slice(0, 260) : null,
    badText: /undefined|NaN|\\[object Object\\]/.test(t),
    len: t.length,
  };
})()`);
await shot('第3批3-收盘复盘-反包候选.png'); report.screenshots.push('第3批3-收盘复盘-反包候选.png');
// 滚动到盘中纪律执行回看区，单独留证
await evaluate(`(() => { const b = document.querySelector('.tp-disc-recap'); if (b) b.scrollIntoView({ block: 'center' }); return !!b; })()`);
await sleep(400);
await shot('第3批8-复盘页-盘中纪律执行回看.png'); report.screenshots.push('第3批8-复盘页-盘中纪律执行回看.png');

// ---------- 3) 提醒中心：纪律 tab ----------
report.checks.alertBell = await evaluate(`(() => {
  const bell = document.querySelector('.alert-bell');
  return { bellExists: !!bell, bellText: bell ? bell.textContent.trim().slice(0, 120) : null };
})()`);
// 点击铃铛展开
await evaluate(`(() => { const b = document.querySelector('.alert-bell button, .alert-bell'); if (b) b.click(); return true; })()`);
await sleep(600);
report.checks.disciplinePanel = await evaluate(`(() => {
  const t = document.body.innerText || '';
  return {
    hasDisciplineTab: /纪律/.test(t),
    hasRules: /竞价高开|总龙头|连亏|硬止损/.test(t),
    hasTradeEntry: /录入|交易|代码/.test(t),
    tabbarCount: document.querySelectorAll('.disc-tabbar').length,
    ruleRows: document.querySelectorAll('.disc-row').length,
  };
})()`);
await shot('第3批4-提醒中心-纪律Tab.png'); report.screenshots.push('第3批4-提醒中心-纪律Tab.png');

// ---------- 4) 情绪面板数据时效戳（市场全景 → 情绪） ----------
await clickMenu('市场全景');
await sleep(700);
await clickTab('情绪');
await sleep(1000);
report.checks.emotionStamp = await evaluate(`(() => {
  const s = document.querySelector('.data-stamp');
  return { exists: !!s, text: s ? s.textContent.trim() : null, stale: s ? s.classList.contains('stale') : null };
})()`);
await shot('第3批5-情绪面板-数据时效戳.png'); report.screenshots.push('第3批5-情绪面板-数据时效戳.png');

report.logs = logs;
writeFileSync(OUT + '验证报告-第3批.json', JSON.stringify(report, null, 2));

console.log('=== 第 3 批自检汇总 ===');
console.log('形态扫描:', JSON.stringify(report.checks.scanPage));
console.log('收盘复盘:', JSON.stringify(report.checks.reviewPage));
console.log('铃铛:', JSON.stringify(report.checks.alertBell));
console.log('纪律面板:', JSON.stringify(report.checks.disciplinePanel));
console.log('情绪时效戳:', JSON.stringify(report.checks.emotionStamp));
console.log('控制台错误/异常/坏响应:', logs.console.length, logs.exceptions.length, logs.browserLog.length, logs.badResponses.length, logs.failedRequests.length);
console.log('截图:', report.screenshots.join(', '));
ws.close();
try { await getJson('/json/close/' + page.id); } catch { /* 忽略 */ }
