// 开盘啦涨停池/涨停原因（2026-11-15 功能补充调研 P1-1，接口经源码+实测双重验证）
// ⚠️ appv2.kplphp.com 已死（NXDOMAIN）；实际可用=开盘啦官方 longhuvip.com 系列，无需签名，DeviceID 随机 uuid 即可
// 字段为数组下标，含义随版本漂移——按长度+类型做防御，非官方接口随时可变
const KPL_URL = 'https://apphwhq.longhuvip.com/w1/api/index.php';
const H_KPL = { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', 'User-Agent': 'Dalvik/2.1.0 (Linux; U; Android 9)' };

const shDay = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' }).replace(/-/g, '');

async function kplPost(body) {
  const r = await fetch(KPL_URL, {
    method: 'POST', headers: H_KPL,
    body: new URLSearchParams(body).toString(),
    signal: AbortSignal.timeout(12000),
  });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}

// 涨停池（首板~5板合并）：code → { reason 涨停原因, tags 概念标签, sealAmt 封单额, mainNet 主力净额, ztTime, lianban, boardText }
let kplCache = { at: 0, day: '', map: {} };
export async function getKplMap(force = false) {
  const day = shDay();
  if (!force && kplCache.day === day && Date.now() - kplCache.at < 90_000) return kplCache;
  const map = {};
  const uuid = 'kanpan-' + Math.random().toString(36).slice(2, 12);
  for (const pid of [1, 2, 3, 4, 5]) { // PidType 1~5 = 首板~5板
    try {
      const j = await kplPost({ a: 'DailyLimitPerformance', c: 'HomeDingPan', PidType: pid, Type: 4, Order: 0, st: 2000, Index: 0, PhoneOSNew: 1, DeviceID: uuid, VerSion: '5.21.0.2', apiv: 'w42' });
      const list = (j?.info && Array.isArray(j.info[0])) ? j.info[0] : [];
      for (const it of list) {
        if (!Array.isArray(it) || String(it[0] || '').length !== 6) continue;
        const code = String(it[0]);
        const num = (v) => { const x = +v; return Number.isFinite(x) ? x : 0; };
        map[code] = {
          reason: String(it[5] || '').slice(0, 40),            // 涨停原因
          tags: String(it[12] || '').slice(0, 40),             // 概念标签
          sealAmt: num(it[11]),                                // 封单额（元）
          mainNet: num(it[10]),                                // 主力净额（元）
          ztTime: num(it[4]) ? new Date(num(it[4]) * 1000).toLocaleTimeString('zh-CN', { hour12: false, timeZone: 'Asia/Shanghai' }).slice(0, 5) : '',
          lianban: num(it[15]),
          boardText: String(it[18] || ''),                     // "5天4板"
        };
      }
    } catch { /* 单页失败继续（下标漂移/接口变更时宁缺勿错） */ }
  }
  if (Object.keys(map).length > 20) kplCache = { at: Date.now(), day, map };
  return kplCache;
}

// 涨停原因/题材复盘（按板块聚合，历史任意日）：板块 → { 原因, 题材说明, 个股列表 }
export async function getKplPlates(dateStr) {
  const day = (dateStr || shDay()).replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');
  const j = await kplPost({ a: 'GetPlateInfo_w38', c: 'DailyLimitResumption', Day: day, st: 100, Index: 0, PhoneOSNew: 1, DeviceID: 'kanpan-' + Math.random().toString(36).slice(2, 12), VerSion: '5.21.0.2', apiv: 'w42' });
  const plates = j?.PlateInfo || [];
  return plates.map((p) => {
    const stocks = (p.StockList || []).map((s) => ({
      code: String(s[0] || ''), name: String(s[1] || ''),
      boardText: String(s[9] || ''), lianban: +s[10] || 0,
      tags: String(s[11] || '').slice(0, 40), sealAmt: +s[13] || 0,
      reason: String(s[16] || '').slice(0, 60),
    }));
    return { name: p.PlateName || '', reason: String(p.PlateReason || '').slice(0, 80), stocks };
  });
}
