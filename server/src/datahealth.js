// 数据源体检（2026-11-19）：扫全部关键存档/缓存的"最后更新日期"，判 ✅/⚠/❌
// 动机：用户多次问"XX 为什么没更新"——把每条数据链的健康度变成一眼可见
// 口径：文件名日期 > 文件 mtime；交易日容忍度（lagOk）按各源固有 T-1 特性配置
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA = path.join(__dirname, '..', 'data');
const NASDAQ_DIR = 'C:\\Users\\Administrator\\nasdaq-signal\\web\\dist\\data';

const shDay = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' }).replace(/-/g, '');
// 最近一个交易日（周一~周五简化口径，节假日按落后 1 天算⚠ 不误伤）
function lastTradeDay() {
  const d = new Date(Date.now() + 8 * 3600_000); // 北京时间
  const dow = d.getUTCDay();
  const back = dow === 0 ? 3 : dow === 6 ? 2 : 1; // 周一算周五
  d.setUTCDate(d.getUTCDate() - back);
  return d.toISOString().slice(0, 10).replace(/-/g, '');
}
function prevTradeDayOf(day) {
  const d = new Date(`${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6, 8)}T00:00:00Z`);
  do { d.setUTCDate(d.getUTCDate() - 1); } while (d.getUTCDay() === 0 || d.getUTCDay() === 6);
  return d.toISOString().slice(0, 10).replace(/-/g, '');
}

// dir 内文件名携带日期（YYYYMMDD 或 YYYY-MM-DD，任意位置）的最新值
function latestDated(dir) {
  let best = null;
  try {
    for (const f of fs.readdirSync(dir)) {
      let m = /(\d{8})/.exec(f);
      if (!m) { const d = /(\d{4})-(\d{2})-(\d{2})/.exec(f); if (d) m = [d[0], d[1] + d[2] + d[3]]; }
      if (m && (!best || m[1] > best)) best = m[1];
    }
  } catch { return null; }
  return best;
}

// ITEMS：key/名称/取数函数/容忍落后交易日数/说明
const ITEMS = [
  { key: 'auction', name: '竞价存档（9:25 定稿）', dir: 'auction', lagOk: 2, note: '每日 9:25 自动定稿；周末落后属正常' },
  { key: 'battlecard', name: '9:25 不可变作战单', dir: 'battlecard', lagOk: 2, note: '每日 9:25 自动冻结定稿' },
  { key: 'signals', name: '信号收益回填档案', dir: 'signals', lagOk: 2, note: '作战单与形态扫描信号档案' },
  { key: 'yijiner', name: '一进二存档（9:26）', dir: 'yijiner', lagOk: 2, note: '2026-11-19 起每日 9:26 落盘' },
  { key: 'daban', name: '盘中打板存档', dir: 'daban', lagOk: 3, note: '9:31-10:30 半路打板信号存档' },
  { key: 'sweep-cache', name: '全市场快照持久化缓存', file: 'market-sweep-cache.json', lagOk: 2, note: '5190+ 只全市场快照本地持久化' },
  { key: 'tailpick', name: '尾盘选股存档', dir: 'tailpick', lagOk: 3, note: '14:45-15:00 生成；宁缺勿错' },
  { key: 'covpick', name: '转债追击存档', dir: 'covpick', lagOk: 3, note: '14:50 生成' },
  { key: 'etfops', name: 'ETF作战存档', dir: 'etfops', lagOk: 3, note: '盘中信号+回测闭环' },
  { key: 'lofmon', name: 'LOF套利存档', dir: 'lofmon', lagOk: 3, note: '14:45 精选+sgzt 状态' },
  { key: 'moat', name: '寡头护城河', dir: 'moat', lagOk: 2, note: '每日 15:10 重算' },
  { key: 'pcr', name: '期权 PCR', dir: 'pcr', lagOk: 2, note: '2026-11-19 起 每日累积' },
  { key: 'review', name: '收盘复盘', dir: 'review', lagOk: 2, note: '15:05 定稿' },
  { key: 'decision', name: '决策快照（4节点）', dir: 'decision', lagOk: 2, note: '9:15/9:25/10:00/10:30' },
  { key: 'lhb', name: '游资龙虎榜', dir: 'lhb', lagOk: 4, note: '按需拉取（点开页面才抓），东财 T-1 发布' },
  { key: 'weekly', name: '周报', dir: 'weekly', lagOk: 7, note: '周六 10:00' },
  { key: 'etfval', name: 'ETF买入方案缓存', file: 'etfval-daily.json', lagOk: 2, note: 'ETF 买入方案 当日缓存' },
  { key: 'natflow-shares', name: '国家队份额缓存', file: 'natflow-shares.json', lagOk: 3, note: '参考站上游（wwww1998 repo）2h 轮询；上游断更则静止' },
  { key: 'natflow-calc', name: '国家队净买入缓存', file: 'natflow-calc.json', lagOk: 3, note: '国家队净买入计算缓存' },
  { key: 'etf-rank', name: '全ETF排名兜底缓存', file: 'etf-rank-cache.json', lagOk: 3, note: '全ETF排名 磁盘兜底缓存' },
  { key: 'cny10', name: '中国10Y国债', file: 'cny10.json', lagOk: 2, note: '中国10Y国债（investing.com）6h 缓存' },
  { key: 'converge', name: '股债交汇监测', file: 'converge.json', lagOk: 2, note: '金融×全A 交汇监测 6h 缓存（日更序列）' },
  { key: 'bloomberg-zh', name: '彭博翻译缓存', file: 'bloomberg-zh.json', lagOk: 7, note: '彭博标题翻译缓存（永久累积）' },
  { key: 'tradelog', name: '交易日志', file: 'tradelog.json', lagOk: 30, note: '交易日志（手动录入）' },
  { key: 'nasdaq', name: '纳指信号（外项目）', file: NASDAQ_DIR + '\\summary.json', lagOk: 2, note: 'nasdaq-signal 项目 计划任务每晚 21:20' },
  { key: 'futupos', name: '机构多空', dir: 'futupos', lagOk: 1, note: '机构多空（东财 17:00 出齐）' },
];

function judge(item) {
  let last = null, how = '';
  try {
    if (item.dir) { last = latestDated(path.join(DATA, item.dir)); how = '文件名'; }
    if (item.file) {
      const p = item.file.includes('\\') ? item.file : path.join(DATA, item.file);
      const st = fs.statSync(p);
      const m = /(\d{8})\.json$/.exec(p);
      last = m ? m[1] : String(st.mtime.toISOString().slice(0, 10)).replace(/-/g, '');
      how = 'mtime';
    }
  } catch { last = null; }
  if (!last) return { ...item, status: 'missing', last: null, age: null };
  const expect = lastTradeDay();
  // 容忍：expect 往回 lagOk 个交易日
  let okLine = expect;
  for (let i = 0; i < (item.lagOk || 0); i++) okLine = prevTradeDayOf(okLine);
  const status = last >= okLine ? 'ok' : last >= prevTradeDayOf(okLine) ? 'warn' : 'stale';
  const age = Math.round((Date.parse(`${last.slice(0, 4)}-${last.slice(4, 6)}-${last.slice(6, 8)}T00:00:00Z`) - Date.now()) / 86400_000 * -1);
  return { ...item, status, last, how, age };
}

export function buildDataHealth() {
  const items = ITEMS.map(judge);
  const bad = items.filter((x) => x.status !== 'ok').length;
  return {
    at: Date.now(), today: shDay(), expect: lastTradeDay(),
    ok: items.length - bad, total: items.length,
    items,
  };
}
