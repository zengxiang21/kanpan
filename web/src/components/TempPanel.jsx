// 🌡 指数温度计 tab（2026-11-13 参考小红书「指数温度卡/估值观察」：取其精华——分位/回撤/三区分布/判读教育；
// 去其糟粕——装饰图形、「种花」黑话、不透明目标价、外部 FundDB 依赖。轨道速览复用 /api/etfops 顺势行前端本地计算。）
import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';

const EVA_LABEL = { low: '低估', normal: '正常', high: '高估' };
const ZONES = [
  { min: 70, label: '低估区 · 71-100 分', sub: '历史相对便宜', color: 'var(--up)' },
  { min: 30, label: '合理区 · 31-70 分', sub: '中性区间', color: 'var(--accent)' },
  { min: -999, label: '高估区 · 0-30 分', sub: '历史相对偏贵', color: 'var(--down)' },
];

function PctBar({ pct, color }) {
  return (
    <div style={{ height: 5, background: 'var(--panel)', borderRadius: 3, overflow: 'hidden', marginTop: 3 }}>
      <div style={{ height: '100%', width: Math.max(0, Math.min(100, pct || 0)) + '%', background: color, borderRadius: 3 }} />
    </div>
  );
}

export default function TempPanel({ d, onOpenStock }) {
  const [temp, setTemp] = useState(null);
  const [sel, setSel] = useState('');
  useEffect(() => {
    const load = () => api('etftemp').then((x) => x && !x.error && setTemp(x)).catch(() => {});
    load();
    const t = setInterval(load, 300_000);
    return () => clearInterval(t);
  }, []);

  // 轨道速览：复用 etfops 顺势行的 pbBuy/chaseMax（分时均价 ±0.3%/1.5%），距下轨近的在前
  const track = (d?.short || [])
    .filter((r) => r.price > 0 && r.pbBuy > 0 && r.chaseMax > 0)
    .map((r) => ({ ...r, toPb: +((r.price / r.pbBuy - 1) * 100).toFixed(2), toChase: +((r.chaseMax / r.price - 1) * 100).toFixed(2) }))
    .sort((a, b) => a.toPb - b.toPb);

  if (!temp) return <div className="panel" style={{ marginBottom: 12 }}><div className="empty">🌡 温度数据加载中…（首次构建约 2-5 秒）</div></div>;
  const items = temp.items || [];
  const cur = items.find((x) => x.code === sel) || items.find((x) => x.sym) || items[0];
  if (!cur) return <div className="panel" style={{ marginBottom: 12 }}><div className="empty">蛋卷估值暂不可用，几分钟后自动重试</div></div>;
  const zones = ZONES.map((z, i) => ({
    ...z,
    list: items.filter((x) => x.score != null && (i === 0 ? x.score >= 70 : i === 1 ? x.score >= 30 && x.score < 70 : x.score < 30)),
  }));

  return (
    <>
      {/* ═══ 温度卡 ═══ */}
      <div className="panel" style={{ marginBottom: 12 }}>
        <h3>🌡 {cur.name} · 温度
          <span className="page-tag">{cur.score != null ? cur.score + ' 分 · ' + cur.word : '—'}{cur.eva && EVA_LABEL[cur.eva] ? ' · 蛋卷判' + EVA_LABEL[cur.eva] : ''}</span>
        </h3>
        {/* 指数切换 */}
        <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', marginBottom: 10 }}>
          {items.map((x) => (
            <button key={x.code} className={'mini ' + (cur.code === x.code ? 'active-mini' : '')} style={{ fontSize: 11 }} onClick={() => setSel(x.code)}>{x.name}</button>
          ))}
        </div>
        {/* 大字温度 + 估值指标 */}
        <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'flex-start' }}>
          <div style={{ minWidth: 96 }}>
            <div style={{ fontSize: 10, color: 'var(--muted)' }}>温度分 · 越高越便宜</div>
            <div style={{ fontSize: 32, fontWeight: 900, color: cur.score >= 70 ? 'var(--up)' : cur.score >= 30 ? 'var(--accent)' : 'var(--down)' }}>
              {cur.score ?? '—'}<span style={{ fontSize: 13 }}>{cur.word ? ' ' + cur.word : ''}</span>
            </div>
          </div>
          <div style={{ flex: 1, minWidth: 170, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px 16px' }}>
            <div>
              <div style={{ fontSize: 10, color: 'var(--muted)' }}>PE{cur.usePb ? '（亏损·温度按PB）' : ''}</div>
              <div style={{ fontSize: 15, fontWeight: 700 }}>{cur.pe ?? '—'} <small style={{ color: 'var(--muted)', fontSize: 10 }}>分位 {cur.pePct != null ? cur.pePct + '%' : '—'}</small></div>
              <PctBar pct={cur.pePct} color="var(--accent)" />
            </div>
            <div>
              <div style={{ fontSize: 10, color: 'var(--muted)' }}>PB</div>
              <div style={{ fontSize: 15, fontWeight: 700 }}>{cur.pb ?? '—'} <small style={{ color: 'var(--muted)', fontSize: 10 }}>分位 {cur.pbPct != null ? cur.pbPct + '%' : '—'}</small></div>
              <PctBar pct={cur.pbPct} color="#8b5cf6" />
            </div>
            <div>
              <div style={{ fontSize: 10, color: 'var(--muted)' }}>股息率</div>
              <div style={{ fontSize: 15, fontWeight: 700 }}>{cur.dv != null ? cur.dv + '%' : '—'}</div>
            </div>
            <div>
              <div style={{ fontSize: 10, color: 'var(--muted)' }}>指数点位</div>
              <div style={{ fontSize: 15, fontWeight: 700 }}>
                {cur.close ?? '—'} <small style={{ color: (cur.dayChg ?? 0) >= 0 ? 'var(--up)' : 'var(--down)', fontSize: 10 }}>{cur.dayChg != null ? (cur.dayChg >= 0 ? '+' : '') + cur.dayChg + '%' : ''}</small>
              </div>
            </div>
          </div>
        </div>
        {/* 回撤 / 价格分位 */}
        {cur.close != null && (
          <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', marginTop: 10, paddingTop: 8, borderTop: '1px dashed var(--border)' }}>
            <div>
              <div style={{ fontSize: 10, color: 'var(--muted)' }}>当前回撤 · 距近6年峰值</div>
              <div style={{ fontSize: 18, fontWeight: 800, color: 'var(--down)' }}>{cur.curDd}%</div>
            </div>
            <div>
              <div style={{ fontSize: 10, color: 'var(--muted)' }}>区间最大回撤（谷底）</div>
              <div style={{ fontSize: 18, fontWeight: 800, color: 'var(--down)' }}>
                {cur.maxDd}% <small style={{ color: 'var(--muted)', fontSize: 10 }}>{cur.maxDdDate ? '(' + cur.maxDdDate.slice(4, 6) + '-' + cur.maxDdDate.slice(6, 8) + ' 见底)' : ''}</small>
              </div>
            </div>
            <div style={{ flex: 1, minWidth: 130 }}>
              <div style={{ fontSize: 10, color: 'var(--muted)' }}>价格分位 · 近5年收盘</div>
              <div style={{ fontSize: 18, fontWeight: 800 }}>{cur.pricePct5y}%</div>
              <PctBar pct={cur.pricePct5y} color="#f0b90b" />
            </div>
          </div>
        )}
        <div className="hint" style={{ marginTop: 8, fontSize: 11 }}>💡 <b>判读</b>：{cur.verdict}</div>
        <div className="hint" style={{ fontSize: 10 }}>口径：估值分位=蛋卷（2016 年以来）· 价格分位/回撤=新浪日K 近~6年窗口 · 口径不同仅供互相印证。{cur.close == null ? '该指数无 A 股 K 线源，仅估值。' : ''}</div>
      </div>

      {/* ═══ 篮子温度分布（三区）═══ */}
      <div className="panel" style={{ marginBottom: 12 }}>
        <h3>篮子温度分布<span className="page-tag">分数越高越便宜 · 点行切换温度卡</span></h3>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
          {zones.map((z, i) => (
            <div key={i} style={{ border: '1px solid var(--border)', borderRadius: 8, padding: '8px 10px', background: 'var(--panel)' }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: z.color }}>{z.label}</div>
              <div style={{ fontSize: 10, color: 'var(--muted)', marginBottom: 6 }}>{z.sub}</div>
              {z.list.length === 0 && <div className="muted" style={{ fontSize: 11 }}>无</div>}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                {z.list.map((x) => (
                  <button key={x.code} onClick={() => setSel(x.code)} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12, padding: '3px 8px', borderRadius: 6, border: cur.code === x.code ? '1px solid var(--accent)' : '1px solid transparent', background: 'var(--panel2)', color: 'var(--text)', cursor: 'pointer' }}>
                    <span>{x.name}</span><b style={{ color: z.color }}>{x.score}</b>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* ═══ 今日轨道速览（盘中分时就绪后自动出数据；深夜只显示空态说明）═══ */}
      <div className="panel" style={{ marginBottom: 12 }}>
        <h3>今日 ETF 轨道速览<span className="page-tag">距下轨（回踩买点）近的在前</span></h3>
        {track.length === 0 ? (
          <div className="empty">暂无轨道数据——分时行情就绪后自动出现（盘中 9:30-15:00 / 收盘后行情缓存可用时）</div>
        ) : (
          <>
            <table className="tbl compact">
              <thead><tr><th>ETF</th><th>现价</th><th>下轨·回踩买点</th><th>上轨·不追价</th><th>状态</th></tr></thead>
              <tbody>
                {track.map((r) => (
                  <tr key={r.code}>
                    <td className="name"><span className="name-link" onClick={() => onOpenStock?.(r.code, r.name)}>{r.name}</span><small>{r.code}</small></td>
                    <td>{r.price}</td>
                    <td className={r.toPb <= 0.5 ? 'up bold' : ''}>{r.pbBuy}<small style={{ color: 'var(--muted)' }}> ({r.toPb >= 0 ? '+' : ''}{r.toPb}%)</small></td>
                    <td className={r.toChase <= 0 ? 'down bold' : ''}>{r.chaseMax}<small style={{ color: 'var(--muted)' }}> ({r.toChase >= 0 ? '+' : ''}{r.toChase}%)</small></td>
                    <td>{r.toPb <= 0.5 ? <em className="yd-badge yd-severe">到下轨·可低吸</em> : r.toChase <= 0 ? <em className="yd-badge yd-warn">已过不追</em> : <span className="muted" style={{ fontSize: 11 }}>—</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="hint" style={{ fontSize: 10 }}>下轨=分时均价×0.997（收盘后退化 MA10 口径）· 上轨=分时均价×1.015 · 括号内=现价距轨道 %（负=已越过）·「到下轨」=进入买点±0.5%。</div>
          </>
        )}
      </div>

      {/* ═══ 怎么用（判读教育，参考图1/2 精华）═══ */}
      <div className="panel" style={{ marginBottom: 12, borderColor: '#f0b90b' }}>
        <h3>🧭 这张表怎么用</h3>
        <div style={{ fontSize: 12, lineHeight: 1.9 }}>
          ✅ 分位低，不代表明天就涨——分数只是「相对历史贵不贵」，不是择时信号<br />
          ✅ 分位高，别急着往上加——尤其温度 &lt;30 分（沸腾/偏热）时等回撤到位<br />
          ✅ 配着大盘档位和轨道一起看——档位 freeze 禁止低吸；低吸认下轨、止步认上轨
        </div>
        <div className="hint" style={{ fontSize: 10 }}>数据：蛋卷估值（30 分钟缓存）· 新浪指数日K（6h 缓存）· 仅个人记录参考，不构成投资建议。</div>
      </div>
    </>
  );
}
