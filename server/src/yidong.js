// 异动提醒核心模块（2026-11-08 参考同花顺「异动提醒」三段式：严重异动 / 热门股偏离值 / 重点监控）
// 规则线：10日累计偏离+100%、30日累计偏离+200%（偏离值≈涨幅的保守口径，未减基准指数）。
// 每票画像：dev10/dev30 + trigGain（距触发涨幅%）+ trigPrice（触发价）+ trigRule（哪条线先到）。
// 触发持久化：跨越规则线的票记入 data/yidong-triggered.json；手工公告名单 data/yidong-manual.json 可覆盖。
// 监控期推导：触发日次日起 10 个自然日（自算口径），手工名单用其给的起止日。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { historyState } from './history.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TRIG_FILE = path.join(__dirname, '..', 'data', 'yidong-triggered.json');
const MANUAL_FILE = path.join(__dirname, '..', 'data', 'yidong-manual.json');
let annFetching = false; // 公告抓取进行中标记（防重入）

const shDay = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' }).replace(/-/g, '');

function countLims(bars, day) {
  const hasToday = day && bars.at(-1)[0] && String(bars.at(-1)[0]).replace(/-/g, '') === day;
  const tail = bars.slice(hasToday ? -11 : -10);
  if (tail.length < 10) return 0;
  let lims = 0;
  for (let i = 1; i < tail.length; i++) {
    if (tail[i - 1][2] && tail[i][2] / tail[i - 1][2] >= 1.093) lims++;
  }
  return lims;
}

// 单票异动画像（livePct：盘中实时涨幅，历史库当日 bar 未入库时补今日段；price：现价算触发价）
// trigGain = 从现价再涨多少破线（静态）；trigGainTom = 明日口径（下个交易日最早一段出窗后需涨多少，
// 即同花顺「明日涨幅至涨停能触发」的算法）。r1 = 窗口内最早一段的涨幅比，用于滚动。
export function yidongOf(code, livePct = null, price = null) {
  const bars = historyState.bars[code];
  if (!bars || bars.length < 12) return null;
  const day = shDay();
  const devN = (n) => {
    const hasToday = day && bars.at(-1)[0] && String(bars.at(-1)[0]).replace(/-/g, '') === day;
    if (bars.length < (hasToday ? n + 1 : n)) return null;
    let ratio = 1, r1 = null;
    if (hasToday) {
      const tail = bars.slice(-(n + 1));
      for (let i = 1; i < tail.length; i++) { if (!tail[i - 1][2]) return null; if (i === 1) r1 = tail[1][2] / tail[0][2]; ratio *= tail[i][2] / tail[i - 1][2]; }
    } else {
      const tail = bars.slice(-n);
      for (let i = 1; i < tail.length; i++) { if (!tail[i - 1][2]) return null; if (i === 1) r1 = tail[1][2] / tail[0][2]; ratio *= tail[i][2] / tail[i - 1][2]; }
      if (Number.isFinite(livePct)) ratio *= 1 + livePct / 100;
    }
    const dev = (ratio - 1) * 100;
    return Number.isFinite(dev) ? { dev: +dev.toFixed(1), r1 } : null;
  };
  const d10 = devN(10);
  const d30 = devN(30);
  const dev10 = d10 ? d10.dev : null;
  const dev30 = d30 ? d30.dev : null;
  const R10 = dev10 != null ? 1 + dev10 / 100 : null;
  const R30 = dev30 != null ? 1 + dev30 / 100 : null;
  // 静态口径：从现价再涨多少破线
  const cands = [];
  if (R10 != null && R10 < 2) cands.push({ g: (2 / R10 - 1) * 100, rule: '10日100%' });
  if (R30 != null && R30 < 3) cands.push({ g: (3 / R30 - 1) * 100, rule: '30日200%' });
  cands.sort((a, b) => a.g - b.g);
  const trigGain = cands.length ? +cands[0].g.toFixed(1) : null;
  const trigRule = cands.length ? cands[0].rule : null;
  const trigPrice = trigGain != null && Number.isFinite(price) && price > 0 ? +(price * (1 + cands[0].g / 100)).toFixed(2) : null;
  // 明日滚动口径：下个交易日最早一段滚出窗口后需涨多少（同花顺「明日涨幅至涨停能触发」）
  const candsTom = [];
  if (d10 && d10.r1 && R10 != null && R10 < 2) candsTom.push({ g: (2 * d10.r1 / R10 - 1) * 100, rule: '10日100%' });
  if (d30 && d30.r1 && R30 != null && R30 < 3) candsTom.push({ g: (3 * d30.r1 / R30 - 1) * 100, rule: '30日200%' });
  candsTom.sort((a, b) => a.g - b.g);
  const trigGainTom = candsTom.length ? +Math.max(0, candsTom[0].g).toFixed(1) : null;
  const trigRuleTom = candsTom.length ? candsTom[0].rule : null;
  const triggered = (dev10 != null && dev10 >= 100) || (dev30 != null && dev30 >= 200);
  return { dev10, dev30, trigGain, trigRule, trigPrice, trigGainTom, trigRuleTom, triggered };
}

const addDays = (ymd, n) => {
  const d = new Date(ymd.slice(0, 4) + '-' + ymd.slice(4, 6) + '-' + ymd.slice(6, 8));
  d.setDate(d.getDate() + n);
  return d.toLocaleDateString('sv-SE').replace(/-/g, '');
};

// 全市场扫 + 触发持久化 + 监控期推导 + 跨模块标注 map（state.refreshPools 每轮调用，纯内存）
// bondRows：可转债行情 [{code,name,price,pct}]（来自 covbond.covAllRank，sweep 只含股票）
export function buildYidong(sweepRows, liveNow = false, bondRows = null) {
  const day = shDay();
  const isBond = (code) => /^(11|12|13)/.test(String(code));
  const nameMap = new Map((sweepRows || []).map((r) => [r.code, r.name]));
  const priceMap = new Map((sweepRows || []).filter((r) => Number.isFinite(r.price)).map((r) => [r.code, r.price]));
  const pctMap = new Map((sweepRows || []).filter((r) => Number.isFinite(r.pct)).map((r) => [r.code, r.pct]));
  // 转债名称/价格/涨幅：全市场快照不含转债，改由 covAllRank 提供
  const bondName = new Map((bondRows || []).map((b) => [String(b.code), b.name]));
  const bondPrice = new Map((bondRows || []).filter((b) => Number.isFinite(b.price)).map((b) => [String(b.code), b.price]));
  const bondPct = new Map((bondRows || []).filter((b) => Number.isFinite(b.pct)).map((b) => [String(b.code), b.pct]));
  const hot = [], near = [], climb = [], triggeredNow = [];
  for (const [code, bars] of Object.entries(historyState.bars || {})) {
    if (!bars || bars.length < 12) continue;
    const bond = isBond(code);
    const nm = (bond ? bondName.get(code) : nameMap.get(code)) || '';
    if (/ST/i.test(nm)) continue;
    // liveNow（open/auction_end）才传盘中实时涨幅，否则盘中 dev 一直停在昨收口径、今日越线票永远漏记
    const t = yidongOf(code, liveNow ? ((bond ? bondPct.get(code) : pctMap.get(code)) ?? null) : null, bond ? bondPrice.get(code) : priceMap.get(code));
    if (!t || (t.dev10 == null && t.dev30 == null)) continue;
    const lims = countLims(bars, day);
    const base = { code, name: nm || code, kind: bond ? 'bond' : 'stock', ...t, lims };
    if (t.triggered) { triggeredNow.push(base); continue; }
    // 热门股偏离值榜：10日/30日两条线取归一后的较大者（30日/2 折算到 100% 尺度）
    const hotDev = Math.max(t.dev10 ?? -999, (t.dev30 ?? -999) / 2);
    if (hotDev >= 35) hot.push({ ...base, hotDev: +hotDev.toFixed(1) });
    if (t.trigGain != null && t.trigGain <= 25) near.push(base);
    else if (t.trigGainTom != null && t.trigGainTom <= 25) near.push(base); // 明日滚动口径也达标的（同花顺「明日涨停能触发」）
    if (t.dev10 != null && t.dev10 >= 40 && lims <= 2) climb.push(base);
  }
  hot.sort((a, b) => b.hotDev - a.hotDev);
  near.sort((a, b) => a.trigGain - b.trigGain);
  climb.sort((a, b) => a.trigGain - b.trigGain);

  // 触发持久化（首次跨越规则线记录；历史保留）
  let trigDb = {};
  try { trigDb = JSON.parse(fs.readFileSync(TRIG_FILE, 'utf8')); } catch { /* 首次 */ }
  for (const t of triggeredNow) {
    if (!trigDb[t.code]) {
      trigDb[t.code] = { code: t.code, name: t.name, date: day, rule: (t.dev10 ?? 0) >= 100 ? '10日100%' : '30日200%', devAt: (t.dev10 ?? 0) >= 100 ? t.dev10 : t.dev30 };
    }
  }
  try { fs.writeFileSync(TRIG_FILE, JSON.stringify(trigDb)); } catch { /* 忽略 */ }

  // ---------- 交易所公告自动抓取（2026-11-08 补，用户反馈：其他软件有官方名单我们看不到） ----------
  // 数据源：东财公告 np-anotice-stock（全市场「异常波动」类公告，含"严重异常波动"）。
  // 公告 = 交易所官方确认的异动事实 → 监控期 = 公告日次日起 10 自然日（比自算口径权威）。
  // 落盘缓存：每日抓一轮即可，失败沿用昨日缓存（宁旧勿空）。
  const ANN_FILE = path.join(__dirname, '..', 'data', 'yidong-announcements.json');
  let announcements = {};
  const loadAnn = () => { try { announcements = JSON.parse(fs.readFileSync(ANN_FILE, 'utf8')); } catch { announcements = {}; } };
  const saveAnn = () => { try { fs.mkdirSync(path.dirname(ANN_FILE), { recursive: true }); fs.writeFileSync(ANN_FILE, JSON.stringify(announcements)); } catch { /* 忽略 */ } };
  loadAnn();
  const annToday = announcements.fetchedAt ? new Date(announcements.fetchedAt).toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' }) === new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' }) : false;
  // （旧写法 String(Date.now()).slice(0,10) 是毫秒截断，永远不等于日期 → 每轮 sweep 都重复抓）
  if (!annToday && !annFetching) {
    annFetching = true;
    (async () => {
      try {
        const found = {};
        // ann_type=A 是全量公告流且 100 条/页封顶（page_size=500 实测仍回 100，≈1 个交易日/页）
        // → 深翻到 13 自然日前（覆盖"公告日起 10 自然日"监管期），一天一次后台跑
        const cutoff = addDays(shDay(), -13);
        for (let p = 1; p <= 90; p++) {
          const u = 'https://np-anotice-stock.eastmoney.com/api/security/ann?sr=-1&page_size=100&page_index=' + p + '&ann_type=A&client_source=web';
          const j = await fetch(u, { headers: { Referer: 'https://so.eastmoney.com/', 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(12000) }).then((r2) => r2.json());
          const list = j?.data?.list || [];
          if (!list.length) break;
          let oldest = null;
          for (const a of list) {
            const d2 = String(a.notice_date || '').slice(0, 10).replace(/-/g, '');
            if (d2 && (!oldest || d2 < oldest)) oldest = d2;
            if (!/异常波动/.test(a.title || '')) continue;
            const code = a.codes?.[0]?.stock_code, name = a.codes?.[0]?.short_name;
            if (code && !found[code]) {  // 按时间倒序翻页 → 首次见到的即最新公告
              found[code] = { code, name: name || code, title: a.title, date: d2, severe: /严重/.test(a.title) };
            }
          }
          if (oldest && oldest < cutoff) break;
        }
        announcements = { fetchedAt: Date.now(), items: found };
        saveAnn();
        console.log('[yidong] 异动公告深抓 ' + Object.keys(found).length + ' 只（13 天窗口）');
      } catch (e) { console.warn('[yidong] 公告抓取失败（沿用缓存）:', e.message); }
      finally { annFetching = false; }
    })();
  }

  // 监控期推导：公告名单（官方，最权威）> 手工名单 > 触发记录推导（自算口径）
  let manual = {};
  try { manual = JSON.parse(fs.readFileSync(MANUAL_FILE, 'utf8')); } catch { /* 可选 */ }
  const monitor = [], monitorHistory = [];
  const all = { ...trigDb };
  // 公告来源：权重最高，来源标记 ann（自动抓取）/ manual（手工录入）
  for (const [code, a] of Object.entries(announcements.items || {})) {
    all[code] = { code, name: a.name, date: a.date, rule: a.severe ? '严重异常波动(公告)' : '异常波动(公告)', source: 'ann', title: a.title };
  }
  for (const [code, m] of Object.entries(manual)) all[code] = { ...m, code, source: 'manual' };
  for (const t of Object.values(all)) {
    // 交易所口径：公告日当天即异动确认日（原写法 start=公告日次日 → 当天公告的票全部不显示=「应该有却是 0」的根因）
    const start = t.startDate || (t.source === 'ann' ? String(t.date) : addDays(String(t.date), 1));
    const end = t.endDate || addDays(String(start), 9);
    const item = { ...t, start, end, active: day >= start && day <= end };
    (item.active ? monitor : monitorHistory).push(item);
  }
  // 同票多来源时官方公告排前
  const srcRank = { ann: 0, manual: 1, calc: 2 };
  monitor.sort((a, b) => (srcRank[a.source] ?? 3) - (srcRank[b.source] ?? 3) || String(a.end).localeCompare(String(b.end)));
  monitorHistory.sort((a, b) => String(b.end).localeCompare(String(a.end)));

  // 跨模块标注 map：code → 徽标（监管期 > 已触发 > 临近核查 > 爬升）
  const yidongMap = {};
  for (const t of monitor) yidongMap[t.code] = { level: 'monitor', label: '监管期至' + t.end, cls: 'yd-severe' };
  for (const t of triggeredNow) if (!yidongMap[t.code]) yidongMap[t.code] = { level: 'triggered', label: '严重异动核查', cls: 'yd-severe' };
  for (const t of near.slice(0, 80)) if (!yidongMap[t.code]) yidongMap[t.code] = { level: 'near', label: `距核查差${t.trigGain}%`, cls: t.trigGain <= 8 ? 'yd-severe' : 'yd-warn' };
  for (const t of climb.slice(0, 80)) if (!yidongMap[t.code]) yidongMap[t.code] = { level: 'climb', label: `10日偏离${t.dev10}%`, cls: 'yd-info' };

  return {
    day,
    near: near.slice(0, 30),
    hot: hot.slice(0, 30),
    climb: climb.slice(0, 30),
    triggered: triggeredNow.slice(0, 30),
    monitor, monitorHistory,
    yidongMap,
  };
}
// reload marker 1794107192
