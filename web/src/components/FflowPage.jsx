// 主力资金流排行 v2：净流入/流出排行置顶，全市场两融 30 日明细折叠收纳
import { useEffect, useState } from 'react';

export default function FflowPage({ onOpenStock }) {
  const [d, setD] = useState(null);
  const [side, setSide] = useState('in');
  useEffect(() => {
    const load = () => fetch('/api/fflow/rank').then((r) => r.json()).then((x) => !x.error && setD(x)).catch(() => {});
    load();
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, []);
  const rows = side === 'in' ? (d?.inRows || []) : (d?.outRows || []);
  const mm = d?.marketMargin;

  return (
    <div className="page">
      <h2 className="page-title">
        💸 主力资金流
        <span className="page-tag">超大单+大单净额 · {d?.at ? new Date(d.at).toLocaleTimeString('zh-CN', { hour12: false }) : '—'}</span>
      </h2>

      {mm && (
        <div className="panel" style={{ marginBottom: 10 }}>
          <div className="v2-kpi-row">
            <div className="v2-kpi"><span className="k">两融余额</span><span className="v">{mm.totalYi}亿</span><span className="s">{mm.date} · 占比 {mm.zhanbi}%</span></div>
            <div className="v2-kpi"><span className="k">融资5日变化</span><span className={`v ${mm.chg5 >= 0 ? 'up' : 'down'}`}>{mm.chg5 >= 0 ? '+' : ''}{mm.chg5}%</span><span className="s">20日 {mm.chg20 >= 0 ? '+' : ''}{mm.chg20}%</span></div>
            <div className="v2-kpi"><span className="k">5日净买入</span><span className={`v ${mm.jme5 >= 0 ? 'up' : 'down'}`}>{mm.jme5 >= 0 ? '+' : ''}{mm.jme5}亿</span><span className="s">20日 {mm.jme20 >= 0 ? '+' : ''}{mm.jme20}亿</span></div>
            <div className="v2-kpi"><span className="k">杠杆读数</span><span className="v" style={{ fontSize: 13 }}>{mm.verdict}</span><span className="s">{mm.act}</span></div>
          </div>
          <details className="v2-fold" style={{ marginTop: 8 }}>
            <summary>展开近 30 日融资净买入柱状图</summary>
            <div style={{ marginTop: 6 }}>
              {mm.series.slice(-30).map((x) => {
                const max = Math.max(...mm.series.slice(-30).map((y) => Math.abs(y.jmeYi || 0))) || 1;
                return (
                  <div key={x.date} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 11, marginBottom: 2 }}>
                    <span className="muted" style={{ width: 44 }}>{x.date.slice(5)}</span>
                    <div style={{ flex: 1, height: 7, background: 'var(--panel2)', borderRadius: 3, position: 'relative' }}>
                      <div style={{ position: 'absolute', left: '50%', height: '100%', width: (Math.abs(x.jmeYi || 0) / max * 50) + '%', background: (x.jmeYi || 0) >= 0 ? '#ff5252aa' : '#2ecc8faa', borderRadius: 2, transform: (x.jmeYi || 0) >= 0 ? 'none' : 'translateX(-100%)' }} />
                    </div>
                    <span className={(x.jmeYi || 0) >= 0 ? 'up' : 'down'} style={{ width: 56, textAlign: 'right' }}>{x.jmeYi >= 0 ? '+' : ''}{x.jmeYi}亿</span>
                  </div>
                );
              })}
            </div>
          </details>
        </div>
      )}

      <div className="panel">
        <div className="toolbar" style={{ marginBottom: 8, gap: 6 }}>
          <button className={`mini ${side === 'in' ? 'active-mini' : ''}`} onClick={() => setSide('in')}>🔴 净流入 Top60</button>
          <button className={`mini ${side === 'out' ? 'active-mini' : ''}`} onClick={() => setSide('out')}>🟢 净流出 Top60</button>
        </div>
        <table className="tbl compact">
          <thead><tr><th>#</th><th>股票</th><th>现价</th><th>涨幅</th><th>成交(亿)</th><th>主力净流(亿)</th></tr></thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.code}>
                <td className="muted">{i + 1}</td>
                <td className="name"><span className="name-link" onClick={() => onOpenStock?.(r.code, r.name)}>{r.name}</span><small> {r.code}</small></td>
                <td className="bold">{r.price}</td>
                <td className={r.pct >= 0 ? 'up' : 'down'}>{r.pct != null ? `${r.pct.toFixed(2)}%` : '—'}</td>
                <td className="muted">{r.amountYi ?? '—'}</td>
                <td className={r.mainYi >= 0 ? 'up bold' : 'down bold'}>{r.mainYi.toFixed(2)}</td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={6} className="empty">加载中…</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
