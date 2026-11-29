// 主力/大单资金流（2026-11-15 功能补充调研 P0-1，数据源逐条实测通）
// 日级：push2his stock/fflow/daykline（f52 主力净额/f53 小单/f54 中单/f55 大单/f56 超大单，元）
// 排行：clist fid=f62 全市场主力净流入降序（pz 上限 100，分页只取前 2 页=Top200 足够）
// 用途：打板/接力"主力态度"佐证——与 kanpan 已有的分钟量差分（etfminute）互补
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RANK_DISK_FILE = path.join(__dirname, '..', 'data', 'fflow-rank-cache.json');
const secidOf = (code) => (/^(6|9)/.test(code) ? '1.' : '0.') + code; // 个股口径：6/9 开头沪市

const H_EM = { Referer: 'https://quote.eastmoney.com/', 'User-Agent': 'Mozilla/5.0' };

// 个股近 N 日主力资金流（日级序列）
export async function getFflowDay(code, days = 20) {
  const url = `https://push2his.eastmoney.com/api/qt/stock/fflow/daykline/get?lmt=0&klt=101&fields1=f1,f2,f3,f7&fields2=f51,f52,f53,f54,f55,f56,f62&secid=${secidOf(code)}`;
  const r = await fetch(url, { headers: H_EM, signal: AbortSignal.timeout(9000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const j = await r.json();
  const klines = j?.data?.klines || [];
  const rows = klines.map((s) => {
    const p = s.split(',');
    return { date: p[0], main: +p[1], small: +p[2], mid: +p[3], big: +p[4], super: +p[5] }; // 元
  }).slice(-days);
  const last = rows.at(-1) || null;
  const sum5 = rows.slice(-5).reduce((s, x) => s + (x.main || 0), 0);
  return {
    code,
    name: j?.data?.name || null,
    today: last ? { main: last.main, big: last.big, super: last.super, date: last.date } : null,
    sum5Main: sum5 || null,
    rows,
  };
}

// 新浪主力资金流 24/7 备源（东财 push2 夜间维护/限流时无缝兜底）
async function fetchSinaFflowRank() {
  const fetchSide = async (asc) => {
    const url = `https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/MoneyFlow.ssl_bkzj_ssggzj?page=1&num=100&sort=r0_net&asc=${asc}&bankuai=&shichang=`;
    const r = await fetch(url, {
      headers: { Referer: 'https://vip.stock.finance.sina.com.cn/', 'User-Agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(7000),
    });
    if (!r.ok) throw new Error('Sina HTTP ' + r.status);
    const list = await r.json();
    if (!Array.isArray(list)) return [];
    return list
      .filter((x) => /^(sh60|sh68|sz00|sz30)\d{4}$/.test(String(x.symbol || '')))
      .map((x) => {
        const net = Number(x.r0_net ?? x.netamount);
        const amt = Number(x.amount);
        const chg = Number(x.changeratio);
        return {
          code: String(x.symbol).slice(2),
          name: String(x.name || ''),
          price: Number.isFinite(Number(x.trade)) ? +Number(x.trade).toFixed(2) : null,
          pct: Number.isFinite(chg) ? +(chg * 100).toFixed(2) : null,
          amountYi: Number.isFinite(amt) ? +(amt / 1e8).toFixed(2) : null,
          mainYi: Number.isFinite(net) ? +(net / 1e8).toFixed(2) : null,
        };
      })
      .filter((x) => Number.isFinite(x.mainYi));
  };
  const [inRows, outRows] = await Promise.all([fetchSide(0), fetchSide(1)]);
  return { inRows: inRows.slice(0, 60), outRows: outRows.slice(0, 60) };
}

// 全市场主力净流入排行（Top 流入 + Top 流出，支持东财主源 → 东财延迟源 → 新浪24/7备源 → 磁盘缓存四重兜底）
let rankCache = { at: 0, inRows: [], outRows: [] };
export async function getFflowRank() {
  if (rankCache.inRows.length && Date.now() - rankCache.at < 120_000) return rankCache;
  const fetchEmHost = async (host) => {
    const fetchPage = async (po) => {
      const url = `https://${host}/api/qt/clist/get?pn=1&pz=100&po=${po}&np=1&fltt=2&invt=2&fid=f62&fs=m:0+t:6,m:0+t:80,m:1+t:2,m:1+t:23&fields=f12,f14,f2,f3,f6,f62`;
      const r = await fetch(url, { headers: H_EM, signal: AbortSignal.timeout(4500) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json();
      return (j?.data?.diff || []).map((x) => ({
        code: String(x.f12), name: x.f14, price: x.f2, pct: x.f3,
        amountYi: x.f6 != null ? +(x.f6 / 1e8).toFixed(2) : null,
        mainYi: x.f62 != null ? +(x.f62 / 1e8).toFixed(2) : null, // 主力净流入(亿)
      })).filter((x) => Number.isFinite(x.mainYi));
    };
    const [inRows, outRows] = await Promise.all([fetchPage(1), fetchPage(0)]);
    return { inRows: inRows.slice(0, 60), outRows: outRows.slice(0, 60) };
  };
  for (const [src, fn] of [
    ['eastmoney', () => fetchEmHost('push2.eastmoney.com')],
    ['eastmoney-delay', () => fetchEmHost('push2delay.eastmoney.com')],
    ['sina', () => fetchSinaFflowRank()],
  ]) {
    try {
      const res = await fn();
      if (res.inRows.length || res.outRows.length) {
        rankCache = { at: Date.now(), source: src, inRows: res.inRows, outRows: res.outRows };
        try { fs.writeFileSync(RANK_DISK_FILE, JSON.stringify(rankCache)); } catch { /* ignore */ }
        return rankCache;
      }
    } catch { /* 切换下一数据源 */ }
  }
  if (rankCache.inRows.length) return { ...rankCache, cached: true };
  try {
    const saved = JSON.parse(fs.readFileSync(RANK_DISK_FILE, 'utf8'));
    if (saved?.inRows?.length) {
      rankCache = saved;
      return { ...saved, cached: true };
    }
  } catch { /* ignore */ }
  return { at: Date.now(), inRows: [], outRows: [], cached: true, note: '主力排行接口暂不可达，稍后自动恢复' };
}

// 个股融资融券趋势（2026-11-15 P1：RPTA_WEB_RZRQ_GGMX，实测数据新鲜到 T-1）
// RZYE 融资余额 / RZJME 融资净买入（元）/ RZMRE3D·RZMRE5D 三五日聚合
const marginCache = new Map(); // code → { at, rows }
export async function getMarginTrend(code, days = 10) {
  const c = marginCache.get(code);
  if (c && Date.now() - c.at < 600_000) return c;
  const u = `https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPTA_WEB_RZRQ_GGMX&columns=ALL`
    + `&filter=${encodeURIComponent(`(SCODE="${code}")`)}&sortColumns=DATE&sortTypes=-1&pageNumber=1&pageSize=${days}&source=WEB&client=WEB`;
  const r = await fetch(u, { headers: { Referer: 'https://data.eastmoney.com/', 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(12000) });
  const j = await r.json();
  const list = (j?.result && typeof j.result === 'object' && Array.isArray(j.result.data)) ? j.result.data : [];
  const rows = list.map((x) => ({
    date: String(x.DATE || '').slice(0, 10),
    rzye: +x.RZYE || 0,                 // 融资余额（元）
    rzjme: +x.RZJME || 0,               // 融资净买入（元）
  })).reverse();                        // 升序
  const last = rows.at(-1) || null;
  const out = {
    code,
    rzyeYi: last ? +(last.rzye / 1e8).toFixed(2) : null,
    todayNet: last ? last.rzjme : null,                                  // 最新一日融资净买入（元）
    net3: rows.slice(-3).reduce((s, x) => s + x.rzjme, 0),
    net5: rows.slice(-5).reduce((s, x) => s + x.rzjme, 0),
    rows,
  };
  marginCache.set(code, { at: Date.now(), ...out });
  return out;
}

// ── 全市场两融余额趋势（2026-11-20，RPTA_RZRQ_LSHJ 破解：1347页×自2010，T-1 发布）──
// 杠杆情绪周期：融资余额 5 日增速 + 占流通市值比分位 → 升温/降温读数（复盘与资金流页共用）
const mtCache = { at: 0, data: null };
export async function getMarginTotal(force = false) {
  if (!force && mtCache.data && Date.now() - mtCache.at < 60 * 60_000) return mtCache.data;
  const u = 'https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPTA_RZRQ_LSHJ&columns=ALL'
    + '&sortColumns=DIM_DATE&sortTypes=-1&pageNumber=1&pageSize=260&source=WEB&client=WEB';
  const r = await fetch(u, { headers: { Referer: 'https://data.eastmoney.com/', 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(15000) });
  const j = await r.json();
  const list = (j?.result && typeof j.result === 'object' && Array.isArray(j.result.data)) ? j.result.data : [];
  if (!list.length) throw new Error('两融汇总空');
  const rows = list.map((x) => ({
    date: String(x.DIM_DATE || '').slice(0, 10),
    totalYi: +(x.RZRQYE / 1e8 || 0).toFixed(0),   // 两融余额（亿）
    rzYi: +(x.RZYE / 1e8 || 0).toFixed(0),        // 融资余额（亿）
    rqYi: +(x.RQYE / 1e8 || 0).toFixed(1),        // 融券余额（亿）
    zhanbi: x.RZYEZB != null ? +(+x.RZYEZB).toFixed(2) : null, // 融资余额占流通市值 %
    jmeYi: +(x.RZJME / 1e8 || 0).toFixed(1),      // 当日融资净买入（亿）
  })).reverse(); // 升序
  const last = rows.at(-1);
  const back = (n) => rows.length > n ? rows.at(-1 - n) : null;
  const chg = (n) => { const b = back(n); return b && b.rzYi > 0 ? +((last.rzYi / b.rzYi - 1) * 100).toFixed(2) : null; };
  const jme5 = rows.slice(-5).reduce((s, x) => s + (x.jmeYi || 0), 0);
  const jme20 = rows.slice(-20).reduce((s, x) => s + (x.jmeYi || 0), 0);
  // 占比在近 250 日内的分位
  const zbSeries = rows.map((x) => x.zhanbi).filter((v) => v != null && v > 0);
  const zbPct = zbSeries.length > 30 && last.zhanbi != null
    ? Math.round(zbSeries.filter((v) => v <= last.zhanbi).length / zbSeries.length * 100) : null;
  const chg5 = chg(5), chg20 = chg(20);
  let verdict, act = '';
  if (chg5 == null) verdict = '数据不足';
  else if (chg5 >= 1.5) { verdict = '🟠 杠杆加速升温'; act = '融资盘快速进场：顺风期动量强，但 5 日增速过快后防抱团松动，追高控制仓位'; }
  else if (chg5 >= 0.3) { verdict = '🟢 温和加杠杆'; act = '杠杆资金稳步进场：趋势友好期，顺势持仓为主'; }
  else if (chg5 > -0.3) { verdict = '🟡 杠杆走平'; act = '融资盘观望：无增量也无踩踏，按个股信号执行'; }
  else if (chg5 > -1.5) { verdict = '🟠 温和降杠杆'; act = '融资盘开始撤退：反弹打折扣，减仓优先于抄底'; }
  else { verdict = '🔴 快速去杠杆'; act = '融资盘踩踏式撤退：强平连锁风险，空仓或只做对冲性机会'; }
  const data = {
    date: last.date, totalYi: last.totalYi, rzYi: last.rzYi, rqYi: last.rqYi,
    zhanbi: last.zhanbi, zbPct, chg5, chg20, jme5: +jme5.toFixed(1), jme20: +jme20.toFixed(1),
    verdict, act,
    series: rows.slice(-120).map((x) => ({ date: x.date, rzYi: x.rzYi, zhanbi: x.zhanbi, jmeYi: x.jmeYi })),
  };
  mtCache.at = Date.now(); mtCache.data = data;
  return data;
}
