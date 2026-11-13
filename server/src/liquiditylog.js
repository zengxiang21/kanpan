// 杠杆流动性每日档案：把「两融杠杆 + 爆仓压力 + 美债流动性」按日落盘
//
// 为什么需要：这三个数据源都是低频日更（两融 T+1 盘后发布、FRED 日频滞后 1 天、
// 美元指数周更），页面上只显示「当前值」看不出每日演变。这里每个「两融数据日期」
// 存档一条（源发布新数据才追加，天然按数据日去重），形成可回看的每日时间线。
//
// 存档：server/data/liquidity/daily.json = { days: [...], updatedAt }
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FILE = process.env.KANPAN_LIQUIDITY_DIR
  ? path.join(process.env.KANPAN_LIQUIDITY_DIR, 'daily.json')
  : path.join(__dirname, '..', 'data', 'liquidity', 'daily.json');
const MAX_DAYS = 400;

function load() {
  try {
    return JSON.parse(fs.readFileSync(FILE, 'utf8'));
  } catch {
    return { days: [], updatedAt: null };
  }
}

function save(data) {
  try {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    const tmp = FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(data));
    fs.renameSync(tmp, FILE); // 原子写入
    return true;
  } catch (e) {
    console.error('[liquidity-log] 保存失败', e.message);
    return false;
  }
}

/**
 * 存档一天（按两融数据日期去重：同一天的数据重复抓取不追加；
 * 源发布了新交易日的数据才追加一条）
 * @param {object} margin /api/margin 的返回
 * @param {object} liquidation /api/liquidation 的返回（爆仓评分）
 * @param {object} treasury /api/treasury 的返回
 * @returns {object|null} 新存档的记录；数据未就绪/已存在返回 null
 */
export function captureLiquidityDay(margin, liquidation, treasury) {
  if (!margin?.date) return null;
  const data = load();
  const marginDate = String(margin.date).slice(0, 10);
  if (data.days.some((d) => d.marginDate === marginDate)) return null;

  const tsy = {};
  for (const r of treasury?.rows || []) {
    tsy[r.short] = { value: r.value, date: r.date, pct10y: r.pct10y ?? null };
  }
  const globals = {};
  for (const g of treasury?.globals || []) globals[g.short] = { value: g.value, date: g.date };

  const rec = {
    marginDate,
    capturedAt: Date.now(),
    balanceYi: margin.balanceYi ?? null,
    balanceWanYi: margin.balanceWanYi ?? null,
    ratio: margin.ratio ?? null,
    pctAll: margin.pctAll ?? null,
    level: margin.level?.label ?? null,
    netBuyYi: margin.netBuyYi ?? null,
    negStreak: margin.negStreak ?? null,
    chg5d: margin.chg5d ?? null,
    drawdownPct: margin.drawdownPct ?? null,
    liqScore: liquidation?.score ?? null,
    liqLevel: liquidation?.level?.label ?? null,
    tsy,
    spread: treasury?.spread?.value ?? null,
    globals,
  };
  data.days.push(rec);
  if (data.days.length > MAX_DAYS) data.days = data.days.slice(-MAX_DAYS);
  data.updatedAt = Date.now();
  if (save(data)) return rec;
  return null;
}

/** 每日档案 + 数据新鲜度（给前端展示「每天更新到哪了」） */
export function getLiquidityArchive(current = {}) {
  const data = load();
  const days = data.days || [];
  const latest = days[days.length - 1] || null;
  // 新鲜度：以当前抓到的两融数据日期为准（T+1 发布，盘后才会有新数据）
  const curMarginDate = current?.margin?.date ? String(current.margin.date).slice(0, 10) : latest?.marginDate || null;
  const ageDays = curMarginDate && latest ? daysBetween(latest.marginDate, curMarginDate) : null;
  return {
    days: days.slice(-90),
    total: days.length,
    latest,
    freshness: {
      marginDate: curMarginDate,
      marginArchivedDate: latest?.marginDate || null,
      pendingNewData: curMarginDate != null && latest?.marginDate !== curMarginDate,
      treasuryDate: current?.treasury?.rows?.[0]?.date || latest?.tsy?.['美债10Y']?.date || null,
      note: '两融为 T+1 盘后发布（当日数据当晚更新）；美债 FRED 日频滞后约 1 天；美元指数周更。档案按「两融数据日期」逐日追加。',
    },
  };
}

function daysBetween(a, b) {
  if (!a || !b) return null;
  const ms = new Date(b + 'T00:00:00Z') - new Date(a + 'T00:00:00Z');
  return Number.isFinite(ms) ? Math.round(ms / 86400000) : null;
}
