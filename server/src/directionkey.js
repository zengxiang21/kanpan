// 方向口径桥接（P0-A）
//
// 问题：复盘 / 首板优选 / 机会榜用的是东财细分行业短名（半导体、贵金属、光学光电），
//       竞价雷达用的是新浪证监会门类长名（计算机、通信和其他电子设备制造业…）。
//       两套分类粒度不同，按字符串匹配永远命中不了，导致
//       「昨日复盘主线 × 今日竞价验证」这条产品主线从未真正生效（实测 verified 恒为 0）。
//
// 做法：不改动任何数据源与展示名称（避免影响已有页面），只在匹配层做桥接。
//       同一批涨停股同时带有两套标签：z.industry（细分）与 industryOf(code)（门类）。
//       统计共现，得到「细分名 → 可能的门类名 + 命中只数」；匹配时按
//       命中只数 × 竞价方向强度 选最优方向，避免把分散行业硬套到错误的门类名上。
import { industryOf } from './industries.js';

export const BRIDGE_NOTE =
  '方向口径桥接：复盘用东财细分行业、竞价用新浪证监会门类，按同批涨停股两套标签共现建立映射；' +
  '匹配时按「共现只数 × 竞价方向强度」取最优，verified 为桥接结果而非同名精确命中。';

/** 从今日/昨日涨停池建立细分名 → 门类名候选列表 */
export function buildDirectionBridge(state) {
  const rows = [...(state?.pools?.zt || []), ...(state?.pools?.prevZt || [])];
  const co = new Map();
  let paired = 0;
  for (const z of rows) {
    const long = industryOf(z.code);
    if (!long || !z.industry) continue;
    paired++;
    const m = co.get(z.industry) || new Map();
    m.set(long, (m.get(long) || 0) + 1);
    co.set(z.industry, m);
  }
  const detail = {};
  for (const [short, m] of co) {
    const ranked = [...m.entries()].sort((a, b) => b[1] - a[1]);
    const total = [...m.values()].reduce((a, b) => a + b, 0);
    detail[short] = {
      candidates: ranked.map(([long, hits]) => ({ long, hits, ratio: +(hits / total).toFixed(2) })),
      total,
    };
  }
  return { co, detail, paired, total: rows.length };
}

/**
 * 在竞价方向列表里找一个方向：先精确同名，再按桥接候选加权择优。
 * @returns {{dir:object, via:'exact'|'bridge', long?:string, hits?:number}|null}
 */
export function resolveDirection(name, co, dirs) {
  const list = dirs || [];
  if (!name) return null;
  const exact = list.find((d) => d.direction === name);
  if (exact) return { dir: exact, via: 'exact' };
  const m = co?.get?.(name);
  if (!m) return null;
  const hits = [...m.entries()]
    .map(([long, n]) => ({ long, hits: n, dir: list.find((d) => d.direction === long) }))
    .filter((x) => x.dir);
  if (!hits.length) return null;
  hits.sort((a, b) => (b.hits * (Number(b.dir.strength) || 1)) - (a.hits * (Number(a.dir.strength) || 1)));
  return { dir: hits[0].dir, via: 'bridge', long: hits[0].long, hits: hits[0].hits };
}

/** 把昨日主线（细分名）扩成「细分名 + 可能的门类名」集合，供 playbook 的 includes 判断使用 */
export function expandMainDirections(mainShort, co) {
  const out = new Set(mainShort || []);
  for (const s of mainShort || []) {
    const m = co?.get?.(s);
    if (m) for (const long of m.keys()) out.add(long);
  }
  return [...out];
}
