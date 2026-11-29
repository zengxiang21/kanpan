// 盘前授权（移植 quant-forge：A~D 开仓权限 + 仓位上限 + 外围/新闻风险闸门 + 数据缺失强制禁手）
// 基于本站全站唯一决策 buildDecision(state) 的基础档位；外围闸门只降级不升级，避免与竞价结论口径冲突。
import { getGlobal } from './em.js';
import { buildDecision } from './decision.js';
import { buildUsDark } from './usdark.js';

const AUTH_META = { A: '可重仓主线', B: '轻仓试错', C: '只低吸/观察', D: '禁止出手·空仓' };
const BASE_AUTH = { hot: 'A', warm: 'B', cool: 'C', freeze: 'D' };
const DOWN = { A: 'B', B: 'C', C: 'D', D: 'D' };
const DOWN_POS = { '5-8 成': '3-5 成', '3-5 成': '1 成', '1 成': '0 成', '0 成': '0 成' };

export async function buildPremarketDecision(state) {
  const dec = buildDecision(state);
  const dataReady = dec.score != null;
  const baseAuth = BASE_AUTH[dec.level] || 'D';
  // 外围风险闸门：A50 + 美股期货 + 7×24 外盘暗盘修正（解决周末/盘前期货停在周五收盘而 7×24 暗盘已大幅反弹的口径滞后）
  let ext = { level: 'na', note: '外围数据缺失（降级处理，不阻断）', hit: null };
  try {
    const [g, dark] = await Promise.all([
      getGlobal().catch(() => []),
      buildUsDark().catch(() => null),
    ]);
    const rows = (g || []).filter((x) => ['a50', 'nq', 'es', 'ym'].includes(x.key) && x.pct != null);
    const qqqDark = dark?.summary?.qqq;
    const nvdaDark = dark?.summary?.nvda;
    if (rows.length) {
      const worst = Math.min(...rows.map((x) => x.pct));
      const a50 = rows.find((x) => x.key === 'a50');
      // 若传统期指显示重挫（如周五收盘数据），但 7×24 场外暗盘纳指已反弹 >= +1.5% 或收复 >= 40% 跌幅，解除外围强制降档
      const darkRebounded = qqqDark && (qqqDark.darkPct >= 1.5 || (qqqDark.recoverPct != null && qqqDark.recoverPct >= 40));
      if (worst <= -2 && darkRebounded) {
        ext = {
          level: 'ok',
          note: `周五正盘虽跌（${worst}%），但7×24外盘暗盘已大幅反攻（纳指暗盘 +${qqqDark.darkPct}% · 收复${qqqDark.recoverPct || '—'}%跌幅${nvdaDark ? ` · 英伟达 +${nvdaDark.darkPct}%` : ''}），解除外围降档`,
          hit: qqqDark.darkPct,
        };
      } else if (worst <= -2) {
        ext = { level: 'risk', note: `外围重挫（最弱 ${worst}%${a50 ? ' · A50 ' + a50.pct + '%' : ''}）`, hit: worst };
      } else if (worst <= -1 && !darkRebounded) {
        ext = { level: 'warn', note: `外围偏弱（最弱 ${worst}%）`, hit: worst };
      } else {
        ext = {
          level: 'ok',
          note: `外围平稳（最弱 ${worst}%${qqqDark && Math.abs(qqqDark.darkPct) >= 0.5 ? ` · 纳指暗盘 ${qqqDark.darkPct > 0 ? '+' : ''}${qqqDark.darkPct}%` : ''}）`,
          hit: worst,
        };
      }
    }
  } catch { /* 外围取数失败 → na，不阻断 */ }

  let auth = baseAuth;
  let pos = dec.maxPosition;
  const gates = [];
  if (!dataReady) { auth = 'D'; pos = '0 成'; gates.push('核心行情数据缺失 → 强制空仓（安全降级）'); }
  if (dec.level === 'freeze') { auth = 'D'; pos = '0 成'; if (dec.vetoes.length) gates.push(`基础否决：${dec.vetoes.join('、')}`); }
  else if (ext.level === 'risk') { auth = DOWN[auth]; pos = DOWN_POS[pos] || '0 成'; gates.push(`外围风险闸门：${ext.note} → 降一档`); }
  else if (ext.level === 'warn') gates.push(`外围提示：${ext.note}`);
  if (ext.level === 'na') gates.push(ext.note);

  return {
    ok: true, auth, baseAuth, pos, basePos: dec.maxPosition,
    action: dec.action, level: dec.level, cycle: dec.cycle, score: dec.score,
    vetoes: dec.vetoes, ext, gates, authMeta: AUTH_META,
    note: 'quant-forge 式盘前授权：基础档位(全站决策) × 外围风险闸门 × 数据缺失禁手；只降级不升级，与竞价结论同口径。',
  };
}
