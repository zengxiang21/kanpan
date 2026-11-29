// 寡头护城河 v2：去除重复底部脚注，聚焦今日低估区与 16 家核心估值表
import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';

const TYPE_ICON = { 独占资源: '⛏️', 技术壁垒: '🔬', 客户绑定: '🤝' };

export default function MoatPage({ onOpenStock }) {
  const [d, setD] = useState(null);
  useEffect(() => {
    const load = () => api('moat').then((x) => x && !x.error && setD(x)).catch(() => {});
    load();
    const t = setInterval(load, 300_000);
    return () => clearInterval(t);
  }, []);
  const rows = (d?.rows || []).slice().sort((a, b) => (b.lowVal ? 1 : 0) - (a.lowVal ? 1 : 0) || (b.score ?? 0) - (a.score ?? 0));

  return (
    <div className="page">
      <h2 className="page-title">
        💎 寡头护城河
        <span className="page-tag">16 家真护城河 · 分位≤30% / 回撤≥25% / 股息分位≥70% 触发低估 · {d?.day || '—'}</span>
      </h2>

      <div className="panel" style={{ marginBottom: 10, borderColor: (d?.lowCount || 0) > 0 ? 'var(--up)' : undefined }}>
        <h3>🟢 今日低估名单<span className="page-tag">{d?.lowCount || 0} / {d?.count || 16} 只</span></h3>
        {(d?.low || []).length === 0 ? (
          <div className="muted" style={{ fontSize: 12 }}>当前均在合理/偏高区，等待分位≤30% 或回撤≥25% 窗口</div>
        ) : (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {d.low.map((r) => (
              <div key={r.code} className="v2-pick-card" style={{ borderColor: 'var(--up)', minWidth: 210, cursor: 'pointer' }} onClick={() => onOpenStock?.(r.code, r.name)}>
                <div className="v2-pick-head">
                  <b>{r.name}</b><small className="muted">{r.code}</small><em className="yd-badge yd-severe">{r.signal}</em>
                </div>
                <div className="muted" style={{ fontSize: 11 }}>分位 {r.p3y ?? '—'}% · 股息 {r.yieldNow ?? '—'}% · 回撤 {r.dd250 ?? '—'}%</div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="panel">
        <h3>🏛 16 家护城河全景</h3>
        <table className="tbl compact">
          <thead><tr><th>公司</th><th>类型</th><th>核心壁垒</th><th>现价</th><th>3年分位</th><th>回撤250</th><th>股息(分位)</th><th>状态</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.code} className={r.lowVal ? 'row-up' : ''}>
                <td className="name"><span className="name-link" onClick={() => onOpenStock?.(r.code, r.name)}>{r.name}</span><small> {r.code}</small></td>
                <td className="muted" style={{ fontSize: 11 }}>{TYPE_ICON[r.moatType] || ''} {r.moatType}</td>
                <td className="muted" style={{ fontSize: 11, maxWidth: 280 }}>{r.moat}</td>
                <td className="bold">{r.price ?? '—'}</td>
                <td className="bold" style={{ color: r.p3y <= 30 ? 'var(--up)' : r.p3y > 85 ? 'var(--down)' : undefined }}>{r.p3y != null ? `${r.p3y}%` : '—'}</td>
                <td className={r.dd250 < 0 ? 'down' : 'up'}>{r.dd250 != null ? `${r.dd250}%` : '—'}</td>
                <td className={r.yieldNow >= 3 ? 'up bold' : 'muted'}>{r.yieldNow != null ? `${r.yieldNow}%` : '—'}{r.yieldPctile != null ? <small className="muted"> ({r.yieldPctile}%)</small> : null}</td>
                <td>{r.lowVal ? <em className="yd-badge yd-severe">低估</em> : r.p3y > 85 ? <em className="yd-badge yd-warn">高位</em> : <span className="muted">观察</span>}</td>
              </tr>
            ))}
            {!d && <tr><td colSpan={8} className="empty">加载中…</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
