// 第 3 批精准补测：纪律 tab 7 条规则 + 反包候选区块渲染（注入 mock 数据）+ 控制台日志复查
// 复用 CDP 连 9222 headless Chrome。
import { writeFileSync } from 'node:fs';

const OUT = 'D:/2026-11-04-20-21-58/outputs/';
const APP = 'http://127.0.0.1:8000/';
const CDP = 'http://127.0.0.1:9222';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const START_MS = Date.now();

const getJson = async (p, method = 'GET') => (await fetch(CDP + p, { method })).json();
const page = await getJson('/json/new?' + encodeURIComponent('about:blank'), 'PUT');
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });

let seq = 0;
const pending = new Map();
const logs = { console: [], exceptions: [], browserLog: [], badResponses: [] };
let intercept = true;

ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
  const p = m.params || {};

  // 拦截 /api/review 响应，注入反包候选，验证前端渲染链路
  if (m.method === 'Fetch.requestPaused') {
    (async () => {
      try {
        const bodyResp = await send('Fetch.getResponseBody', { requestId: p.requestId });
        let raw = bodyResp.result?.body || '';
        if (bodyResp.result?.base64Encoded) raw = Buffer.from(raw, 'base64').toString('utf8');
        let j = {};
        try { j = JSON.parse(raw); } catch { /* 保持原样 */ }
        if (j.deep && j.deep.forecast) {
          j.deep.forecast.reboundCandidates = [
            { direction: '半导体', risingDays: 3, todayPct: -1.8, volShrink: true, score: 21, reasons: ['近期连续 3 天上涨（持续活跃）', '量能较近期萎缩（缩量回踩）'] },
            { direction: '贵金属', risingDays: 2, todayPct: -2.4, volShrink: 'unknown', score: 12, reasons: ['近期连续 2 天上涨（持续活跃）', '量能数据不足（新跟踪）'] },
          ];
        }
        const out = JSON.stringify(j);
        await send('Fetch.fulfillRequest', {
          requestId: p.requestId,
          responseCode: 200,
          responseHeaders: [{ name: 'Content-Type', value: 'application/json; charset=utf-8' }, { name: 'Access-Control-Allow-Origin', value: '*' }],
          body: Buffer.from(out, 'utf8').toString('base64'),
        });
      } catch {
        try { await send('Fetch.continueRequest', { requestId: p.requestId }); } catch { /* ignore */ }
      }
    })();
    return;
  }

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
  }
};
const send = (method, params = {}) => new Promise((resolve) => {
  const id = ++seq;
  pending.set(id, resolve);
  ws.send(JSON.stringify({ id, method, params }));
});
const evaluate = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.text);
  return r.result?.result?.value;
};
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

for (const d of ['Runtime.enable', 'Log.enable', 'Network.enable', 'Page.enable', 'Fetch.enable']) {
  await send(d, d === 'Fetch.enable' ? { patterns: [{ urlPattern: '*/api/review*', requestStage: 'Response' }] } : {});
}
await send('Log.clear');
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 960, deviceScaleFactor: 1, mobile: false });

const report = { checks: {}, screenshots: [], logs: null, timestamp: new Date().toISOString() };

await send('Page.navigate', { url: APP });
await sleep(1500);
await evaluate(`localStorage.setItem('kanpan.navMode','compact'); location.hash=''; true`);
await send('Page.navigate', { url: APP });
await sleep(1900);

// ---------- A) 纪律 tab：点铃铛 → 切「纪律」→ 数规则行 ----------
await evaluate(`(() => { const b = document.querySelector('.alert-bell'); if (b) b.click(); return true; })()`);
await sleep(450);
await evaluate(`(() => { const b = [...document.querySelectorAll('.disc-tabbar button')].find(x => x.textContent.trim() === '纪律'); if (b) b.click(); return !!b; })()`);
await sleep(500);
report.checks.discipline = await evaluate(`(() => {
  const rows = [...document.querySelectorAll('.disc-row')];
  return {
    tabbarExists: !!document.querySelector('.disc-tabbar'),
    ruleRows: rows.length,
    badges: [...document.querySelectorAll('.disc-badge')].map(x => x.textContent.trim()),
    triggers: rows.map(r => (r.querySelector('.dr-trigger')?.textContent || '').trim()),
    hasTradeForm: !!document.querySelector('.disc-trade'),
    hasNaTip: /需在下方录入今日交易后才生效/.test(document.body.innerText || ''),
    tradeInputs: document.querySelectorAll('.disc-trade input, .disc-trade select').length,
  };
})()`);
await shot('第3批6-纪律Tab-7条规则.png'); report.screenshots.push('第3批6-纪律Tab-7条规则.png');

// 关掉面板，避免遮挡复盘页
await evaluate(`(() => { const b = document.querySelector('.alert-bell'); if (b) b.click(); return true; })()`);
await sleep(300);

// ---------- B) 反包候选：注入 mock 数据后重新进入收盘复盘 ----------
await clickMenu('复盘与成长');
await sleep(700);
await clickTab('收盘复盘');
await sleep(1600);
report.checks.rebound = await evaluate(`(() => {
  const t = document.querySelector('.content')?.innerText || '';
  const box = document.querySelector('.fc-rebound');
  return {
    hasReboundBox: !!box,
    reboundText: box ? box.innerText.replace(/\\n/g, ' | ').slice(0, 300) : null,
    hasSemi: /半导体/.test(box?.innerText || ''),
    hasGold: /贵金属/.test(box?.innerText || ''),
    hasShrinkLabel: /缩量回踩/.test(box?.innerText || ''),
    hasUnknownLabel: /量未知/.test(box?.innerText || ''),
    hasRisingDays: /连涨 3 天/.test(box?.innerText || ''),
    badText: /undefined|NaN|\\[object Object\\]/.test(t),
  };
})()`);
// 把反包候选卡片滚到视野中央，确保截图能直接证明渲染结果
await evaluate(`(() => { const b = document.querySelector('.fc-rebound'); if (b) b.scrollIntoView({ block: 'center' }); return !!b; })()`);
await sleep(400);
await shot('第3批7-收盘复盘-反包候选注入验证.png'); report.screenshots.push('第3批7-收盘复盘-反包候选注入验证.png');

report.logs = logs;
writeFileSync(OUT + '验证报告-第3批-补测.json', JSON.stringify(report, null, 2));

console.log('=== 第 3 批精准补测 ===');
console.log('纪律 tab:', JSON.stringify(report.checks.discipline, null, 2));
console.log('反包候选（注入 mock）:', JSON.stringify(report.checks.rebound, null, 2));
console.log('控制台错误/异常/警告/坏响应:', logs.console.length, logs.exceptions.length, logs.browserLog.length, logs.badResponses.length);
console.log('browserLog 明细:', JSON.stringify(logs.browserLog));
console.log('截图:', report.screenshots.join(', '));

// 收尾：关闭拦截，避免遗留
await send('Fetch.disable');
ws.close();
try { await getJson('/json/close/' + page.id); } catch { /* ignore */ }
