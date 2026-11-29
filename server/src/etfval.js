// ETF 买入方案引擎（2026-11-16 用户："etf 也想知道啥时候买赚钱，可以短线可以长线，要有方案"）
// 长线 = 近3年价格分位 + 距250日高点回撤 + 年线 → 五档动作（与红利择时同款规则）
// 短线 = 复用 ETF作战顺势表的分时信号（前端 join /api/etfops），此处只提供位置/拥挤度上下文
// 拥挤度 = 近60日平均成交量在近3年成交量序列的分位（拥挤度高=交易过热，追高风险）
// 逆势埋伏 = YTD 倒数 + 拥挤度分位低 + 国家未来产业方向（用户实盘观察的量化落地）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sinaDaily } from './etfops.js';
import { sendPush } from './push.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CACHE_FILE = path.join(__dirname, '..', 'data', 'etfval-daily.json');
const PUSHED_FILE = path.join(__dirname, '..', 'data', 'etfval-pushed.json');

// 行业主题关键词（命中保留；宽基/跨境/商品/债券/货币被排除）
const THEME_KW = ['半导体', '芯片', '集成电路', '军工', '国防', '医药', '医疗', '生物', '创新药', '中药', '证券', '银行', '保险', '地产', '基建', '煤炭', '钢铁', '有色', '稀土', '化工', '电力', '光伏', '新能源', '电池', '汽车', '机器人', '人工智能', 'AI', '算力', '大数据', '云计算', '通信', '5G', '计算机', '软件', '信创', '传媒', '游戏', '影视', '消费', '白酒', '食品', '家电', '农业', '养殖', '旅游', '环保', '碳中和', '机械', '物流', '建材', '交通', '有色', '物联网', '数字经济', '数据要素', '低空', '卫星', '航天', '核聚变', '固态', '脑机'];
const WIDE_EXCLUDE = /300|500|1000|双创|A50|综\.?ETF|180|800|科创50|上证50|国债|货币|债|黄金|原油|石油|豆粕|纳指|标普|道琼|美国|恒生|港|中概|日经|法国|德国|沙特|亚|全球|龙头$|MSCI/;
// 国家未来产业方向（十五五规划 2026-03 官方口径：未来产业=量子/生物制造/氢能核聚变/脑机/具身智能/6G；新兴=商业航天/低空/新能源新材料/AI算力）
const FUTURE_KW = ['半导体', '芯片', '人工智能', 'AI', '算力', '机器人', '具身', '低空', '卫星', '航天', '生物', '生物制造', '创新药', '信创', '数据要素', '数字经济', '核聚变', '氢能', '固态', '量子', '脑机', '6G', '通信', '军工', '新能源', '电池', '云计算', '物联网', '新材料'];

const classify = (name) => {
  const n = String(name || '');
  if (!n) return null;
  if (WIDE_EXCLUDE.test(n)) return null;
  return THEME_KW.some((k) => n.includes(k)) ? n : null;
};

const shDay = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' }).replace(/-/g, '');

const pctile = (series, cur) => {
  if (!series.length) return null;
  let pos = 0;
  for (const v of series) if (v <= cur) pos++;
  return Math.round((pos / series.length) * 100);
};

function valOf(bars) {
  const closes = bars.map((b) => b.close).filter((v) => Number.isFinite(v) && v > 0);
  const vols = bars.map((b) => b.volume).filter((v) => Number.isFinite(v) && v >= 0);
  if (closes.length < 200) return null; // 至少 ~10 个月历史
  const last = closes.at(-1);
  const sorted = [...closes].sort((a, b) => a - b);
  const p3y = pctile(sorted, last);
  const high250 = Math.max(...closes.slice(-250));
  const dd250 = +((last / high250 - 1) * 100).toFixed(1);
  const ma250 = +(closes.slice(-250).reduce((s, x) => s + x, 0) / Math.min(250, closes.length)).toFixed(3);
  const maDev = +((last / ma250 - 1) * 100).toFixed(1);
  // YTD：今年首根 close 基准
  const yearIdx = bars.findIndex((b) => String(b.date) >= '20260101');
  const ytd = yearIdx >= 0 && bars[yearIdx].close > 0 ? +((last / bars[yearIdx].close - 1) * 100).toFixed(1) : null;
  // 拥挤度：近60日均量在全部日均量序列的分位
  const volAvg60 = vols.slice(-60).reduce((s, x) => s + x, 0) / Math.max(1, Math.min(60, vols.length));
  const crowdPct = pctile([...vols], volAvg60);
  // 长线档位（与红利择时同款）
  let level, act, first = false;
  if (p3y <= 20 || dd250 <= -30) { level = '🟢 一次性买入区间'; act = '分 2~3 笔、1~2 周内建仓 70%，余额定投'; first = true; }
  else if (p3y <= 40 || dd250 <= -20) { level = '🟢 定投加倍'; act = '每期 2 倍金额，越跌越买'; }
  else if (p3y <= 70) { level = '🟡 常规定投'; act = '每期固定金额，不看盘不择时'; }
  else if (p3y <= 85) { level = '🟠 定投减半'; act = '只收息不加码，新钱去更便宜的资产'; }
  else { level = '🔴 停止买入'; act = '历史高位：持有为主，考虑再平衡'; }
  // 短线窗口提示（位置决定短线打法）
  const shortHint = dd250 <= -20 ? '短线只做反抽不重仓抄底，等放量右侧'
    : p3y >= 85 ? '短线顺势但严设止盈，拥挤/高位不追第一笔'
    : maDev >= 0 ? '年线上方：顺势信号可参与，破年线即走'
    : '年线下方：只做超跌反抽+低吸买，突破买等站稳年线';
  return { price: last, p3y, dd250, maDev, ytd, crowdPct, level, act, first, shortHint };
}

// ── 买点提醒（2026-11-16 用户：可以买入时要有提醒）──
// 每交易日 08:35 / 14:30 / 15:10 由 state.js 触发强制重算，与上次快照对比：
// 新进入长线买点区（first 或 分位≤40）的 ETF → 聚合推 Bark；每票每天最多一次（pushed 文件幂等）。
let prevZone = {}; // code → 上次快照是否在买点区

function loadPushed() {
  try { return JSON.parse(fs.readFileSync(PUSHED_FILE, 'utf8')); } catch { return { day: '', codes: {} }; }
}

export async function etfvalBuyCheck() {
  const day = shDay();
  const cur = await buildEtfVal(true);
  if (!cur?.rows?.length) return null;
  const pushed = loadPushed();
  if (pushed.day !== day) { // 跨日：沿用上一日已推名单（跨日同一票不重复轰炸），开新日档
    pushed.day = day;
    // codes 保留（按票冷却跨日有效）
  }
  const fresh = [];
  for (const r of cur.rows) {
    const inZone = !!(r.first || (r.p3y != null && r.p3y <= 40));
    const was = prevZone[r.code];
    prevZone[r.code] = inZone;
    const already = pushed.codes[r.code] === day; // 当日已推过
    if (inZone && was === false && !already) fresh.push(r);
    if (inZone && !pushed.codes[r.code]) pushed.codes[r.code] = day; // 首次入区也记档
  }
  fs.writeFileSync(PUSHED_FILE, JSON.stringify(pushed));
  if (fresh.length) {
    sendPush({
      title: '🟢 ETF 进入长线买点 · ' + fresh.length + ' 只',
      body: fresh.slice(0, 6).map((r) => `${r.name} 分位${r.p3y}% 回撤${r.dd250}%（${r.level.replace('🟢 ', '')}）`).join(' | ') + ' · 长线分批纪律不变',
      priority: 'normal',
    }).catch(() => {});
  }
  return { fresh: fresh.map((r) => ({ code: r.code, name: r.name, p3y: r.p3y, dd250: r.dd250, level: r.level })), count: fresh.length };
}

let buildBusy = false;
export async function buildEtfVal(force = false) {
  const day = shDay();
  // Stale-While-Revalidate：磁盘有缓存（含昨日）先秒回，跨日/陈旧在后台异步重算，绝不阻塞页面 40 秒
  if (!force) {
    try {
      const saved = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'));
      if (saved.rows?.length) {
        if (saved.day !== day && !buildBusy) {
          buildEtfVal(true).catch(() => {});
        }
        return { ...saved, cached: true, stale: saved.day !== day };
      }
    } catch { /* 无缓存 */ }
  }
  if (buildBusy) {
    try {
      const saved = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'));
      if (saved.rows?.length) return { ...saved, cached: true, building: true };
    } catch { /* 构建中且无缓存 */ }
    return { day, rows: [], building: true, note: '全景构建中（首次约 30-40 秒），稍后刷新' };
  }
  buildBusy = true;
  try {
    const { etfAllRank } = await import('./etfops.js');
    const rank = await etfAllRank().catch(() => []);
    const universe = rank.filter((r) => classify(r.name) && Number.isFinite(r.pct)).slice(0, 120);
    const rows = [];
    for (const r of universe) {
      const bars = await sinaDaily(r.code, 750).catch(() => null);
      const v = bars && bars.length >= 200 ? valOf(bars) : null;
      const name = r.name || '';
      rows.push({
        code: r.code, name,
        cat: (THEME_KW.find((k) => name.includes(k)) || '主题'),
        price: r.price, pct: r.pct, amountYi: r.amountYi,
        future: FUTURE_KW.some((k) => name.includes(k)),
        ...(v || { price: r.price, p3y: null, dd250: null, maDev: null, ytd: null, crowdPct: null, level: '—', act: 'K线不足', first: false, shortHint: '—' }),
      });
    }
    // 逆势埋伏候选：YTD 倒数 + 排除高拥挤（拥挤度研报共识：拥挤度当排除项，低拥挤单独无超额，
    // 需景气拐点/右侧信号确认才加码——中金 2026-06 轮动体系）+ 国家产业方向
    for (const r of rows) {
      r.ambush = r.future && r.ytd != null && r.ytd < -10 && r.crowdPct != null && r.crowdPct <= 90 && r.crowdPct != null;
    }
    rows.sort((a, b) => (b.ytd ?? 0) - (a.ytd ?? 0)); // YTD 降序（倒数在后，配合筛选）
    const out = {
      day, at: Date.now(), universe: universe.length,
      ambushCount: rows.filter((r) => r.ambush).length,
      buyZoneCount: rows.filter((r) => r.first).length,
      rows,
      note: '长线档位=近3年价格分位+回撤+年线（红利同款规则）；拥挤度=近60日均量在3年分位，**只作排除项**（研报共识：高拥挤显著负超额，低拥挤单独无超额，需景气拐点/右侧信号确认才加码）；周期行业（银行/煤炭/券商）PE 分位易失真，价格分位代理口径更稳；逆势埋伏=YTD<-10%+排除高拥挤+国家产业方向（十五五官方清单），左侧小仓+右侧加码。行业指数 PE/PB 全覆盖下一步接韭圈儿 funddb（数百指数 PE/PB 日频）。',
      ambushRule: 'YTD<-10% + 排除高拥挤(拥挤度>90%剔除) + 国家产业方向(十五五清单)；左侧小仓试探，右侧信号出现才加码',
    };
    fs.mkdirSync(path.dirname(CACHE_FILE), { recursive: true });
    fs.writeFileSync(CACHE_FILE, JSON.stringify(out));
    return out;
  } finally {
    buildBusy = false;
  }
}
