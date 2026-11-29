// 上交所 ETF 期权 PCR（2026-11-19，功能补充调研 P1 项）
// 数据源：query.sse.com.cn COMMON_SSE_ZQPZ_YSP_QQ_SJTJ_MRTJ_CX（免登录，需 Referer www.sse.com.cn）
//   返回最新交易日 5 只期权标的：510050/510300/510500/588000/588080
//   CP_RATE = 成交量 PCR（认沽÷认购×100，实测与字段吻合）；持仓 PCR 自算 = LEAVES_PUT_QTY ÷ LEAVES_CALL_QTY
// 判读（常规口径）：PCR 高 = 认沽活跃/恐慌情绪浓（逆向看）；PCR 低 = 认购热/追涨情绪（警惕过热）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIR = path.join(__dirname, '..', 'data', 'pcr');
const NAMES = { 510050: '50ETF', 510300: '300ETF', 510500: '500ETF', 588000: '科创50', 588080: '科创50易', 159915: '创业板ETF' };
let mem = { at: 0, data: null };
let pcrInflight = null;

// 自动推算当前活跃的 4 个期权到期月份（当月/下月/下季/隔季，形如 2612, 2701, 2703, 2706）
function activeOptionYYMMs() {
  const bj = new Date(Date.now() + 8 * 3600_000);
  const y = bj.getUTCFullYear();
  const m = bj.getUTCMonth() + 1; // 1..12
  const addM = (baseY, baseM, k) => {
    const total = (baseY * 12 + (baseM - 1)) + k;
    const ny = Math.floor(total / 12);
    const nm = (total % 12) + 1;
    return String(ny).slice(-2) + String(nm).padStart(2, '0');
  };
  const out = new Set([addM(y, m, 0), addM(y, m, 1)]);
  // 补齐后续两个季月（3/6/9/12）
  for (let k = 2; k <= 9 && out.size < 4; k++) {
    const ym = addM(y, m, k);
    const mm = Number(ym.slice(2, 4));
    if (mm % 3 === 0) out.add(ym);
  }
  return [...out];
}

// 创业板 ETF 期权（159915，深交所）实时认购/认沽汇总（新浪 OP_UP_159915* / CON_OP_* 免登录接口）
async function fetchCyb159915PCR() {
  try {
    const H = { Referer: 'https://finance.sina.com.cn/', 'User-Agent': 'Mozilla/5.0' };
    const yms = activeOptionYYMMs();
    const listKeys = yms.flatMap((ym) => [`OP_UP_159915${ym}`, `OP_DOWN_159915${ym}`]).join(',');
    const txt = await fetch(`https://hq.sinajs.cn/list=${listKeys}`, { headers: H, signal: AbortSignal.timeout(8000) }).then((r) => r.text());
    const ids = [];
    for (const line of txt.split('\n')) {
      const m = line.match(/="([^"]+)"/);
      if (!m) continue;
      for (const c of m[1].split(',')) if (c.startsWith('CON_OP_')) ids.push(c.trim());
    }
    if (!ids.length) return null;
    let call = 0, put = 0, holdCall = 0, holdPut = 0, money = 0;
    const chunks = [];
    for (let i = 0; i < ids.length; i += 80) chunks.push(ids.slice(i, i + 80).join(','));
    const bodies = await Promise.all(chunks.map((chunk) =>
      fetch(`https://hq.sinajs.cn/list=${chunk}`, { headers: H, signal: AbortSignal.timeout(8000) })
        .then((r) => r.arrayBuffer()).then((b) => new TextDecoder('gbk').decode(b)).catch(() => '')
    ));
    for (const body of bodies) {
      for (const line of body.split('\n')) {
        const m = line.match(/="([^"]+)"/);
        if (!m) continue;
        const f = m[1].split(',');
        if (f.length < 46) continue;
        const oi = Number(f[5]) || 0;
        const vol = Number(f[41]) || 0;
        const amt = Number(f[42]) || 0;
        const side = f[45];
        if (side === 'C') { call += vol; holdCall += oi; money += amt; }
        else if (side === 'P') { put += vol; holdPut += oi; money += amt; }
      }
    }
    if (call <= 0 && holdCall <= 0) return null;
    return {
      code: '159915',
      name: '创业板ETF',
      call,
      put,
      pcrVol: call > 0 ? +((put / call) * 100).toFixed(2) : null,
      holdCall,
      holdPut,
      pcrHold: holdCall > 0 ? +((holdPut / holdCall) * 100).toFixed(1) : null,
      moneyYi: +(money / 1e8).toFixed(2),
    };
  } catch { return null; }
}

const n = (s) => { const v = parseFloat(String(s || '').replace(/,/g, '')); return Number.isFinite(v) ? v : null; };

function verdictOf(pcrVol, pcrHold) {
  const p = pcrVol == null ? null : pcrVol;
  if (p == null) return { level: '—', act: '数据不足' };
  if (p >= 80) return { level: '🔴 恐慌浓（逆向观察）', act: '认沽成交占绝对主导，恐慌情绪见顶常是阶段底信号；等恐慌回落再介入' };
  if (p >= 60) return { level: '🟠 偏谨慎', act: '认沽明显活跃，避险情绪升温；持仓观望为主，抄底分批不抢跑' };
  if (p >= 40) return { level: '🟡 中性', act: '认购认沽均衡，情绪无极端；按既定纪律执行' };
  if (p >= 25) return { level: '🟢 偏乐观', act: '认购活跃，情绪偏暖；顺势但留意 PCR 继续走低后的过热' };
  return { level: '🔴 过热（逆向警惕）', act: '认沽几乎无人买，追涨情绪极浓；反向指标——提防情绪反转' };
}

export async function getOptionPCR(force = false) {
  if (!force && mem.data && Date.now() - mem.at < 30 * 60_000) return mem.data;
  const r = await fetch('https://query.sse.com.cn/commonQuery.do?sqlId=COMMON_SSE_ZQPZ_YSP_QQ_SJTJ_MRTJ_CX&isPagination=false&pageHelp.pageSize=25&start=0&limit=25', {
    headers: { Referer: 'http://www.sse.com.cn/', 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0 Safari/537.36' },
    signal: AbortSignal.timeout(15000),
  }).then((x) => x.json());
  const rows = (r?.result || []).filter((x) => /^\d{6}$/.test(String(x.SECURITY_CODE || '')));
  if (!rows.length) throw new Error('SSE 期权接口返回空');
  const day = String(rows[0].TRADE_DATE || '').slice(0, 10).replace(/-/g, '');
  const etfs = rows.map((x) => {
    const code = String(x.SECURITY_CODE);
    const call = n(x.CALL_VOLUME), put = n(x.PUT_VOLUME), money = n(x.TOTAL_MONEY);
    const holdC = n(x.LEAVES_CALL_QTY), holdP = n(x.LEAVES_PUT_QTY);
    return {
      code, name: NAMES[code] || code,
      call, put, pcrVol: n(x.CP_RATE),
      holdCall: holdC, holdPut: holdP,
      pcrHold: holdC > 0 && holdP != null ? +(holdP / holdC * 100).toFixed(1) : null,
      moneyYi: money != null ? +(money / 1e4).toFixed(1) : null, // 万元→亿
    };
  });
  const cyb = await fetchCyb159915PCR();
  if (cyb) etfs.push(cyb);
  const sumCall = etfs.reduce((s, x) => s + (x.call || 0), 0);
  const sumPut = etfs.reduce((s, x) => s + (x.put || 0), 0);
  const sumHoldC = etfs.reduce((s, x) => s + (x.holdCall || 0), 0);
  const sumHoldP = etfs.reduce((s, x) => s + (x.holdPut || 0), 0);
  const pcrVol = sumCall > 0 ? +(sumPut / sumCall * 100).toFixed(1) : null;
  const pcrHold = sumHoldC > 0 ? +(sumHoldP / sumHoldC * 100).toFixed(1) : null;
  const data = {
    at: Date.now(), day,
    etfs,
    market: { call: sumCall, put: sumPut, pcrVol, pcrHold, ...verdictOf(pcrVol, pcrHold) },
  };
  // 每日累积存档（本地自建历史；新增 159915 创业板期权时允许升级覆盖当日旧档）
  try {
    fs.mkdirSync(DIR, { recursive: true });
    const f = path.join(DIR, `${day}.json`);
    let shouldWrite = !fs.existsSync(f);
    if (!shouldWrite) {
      try {
        const old = JSON.parse(fs.readFileSync(f, 'utf8'));
        if ((old?.etfs?.length || 0) < etfs.length) shouldWrite = true;
      } catch { shouldWrite = true; }
    }
    if (shouldWrite) fs.writeFileSync(f, JSON.stringify(data));
  } catch { /* 存档失败不影响响应 */ }
  mem = { at: Date.now(), data };
  return data;
}

/** 非阻塞 SWR 读取期权 PCR（首读优先加载本地最新存档秒回，同时后台刷新） */
export function getOptionPCRSWR() {
  if (!mem.data) {
    try {
      const files = fs.readdirSync(DIR).filter((f) => /^\d{8}\.json$/.test(f)).sort();
      if (files.length) mem = { at: 0, data: JSON.parse(fs.readFileSync(path.join(DIR, files.at(-1)), 'utf8')) };
    } catch { /* 无存档 */ }
  }
  if (!pcrInflight && (!mem.data || Date.now() - mem.at >= 30 * 60_000)) {
    pcrInflight = getOptionPCR(false).catch(() => {}).finally(() => { pcrInflight = null; });
  }
  return mem.data;
}

export async function pcrHistory() {
  let days = [];
  try { days = fs.readdirSync(DIR).filter((f) => /^\d{8}\.json$/.test(f)).sort().slice(-60); } catch { return []; }
  const out = [];
  for (const f of days) {
    try { const j = JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')); out.push({ day: j.day, pcrVol: j.market?.pcrVol, pcrHold: j.market?.pcrHold }); } catch { }
  }
  return out;
}
