// 每日宏观速览：盘前页结构化简报（数据由 server/data/macro-brief.json 提供）
// 2026-11-17 排版优化（用户：盘前页信息排序/排版不行 + 宏观速览放后面）：默认折叠成一行摘要，
// 点标题展开——原 783px 全展开的背景信息不再压在主决策区之后
import { useEffect, useState } from 'react';

const fmt = (v, unit = '%') => (v == null ? '—' : `${v > 0 ? '+' : ''}${v}${unit}`);
const diffText = (a, e) => (a == null || e == null ? '—' : `${a > e ? '+' : ''}${(a - e).toFixed(1)}pp`);
const diffCls = (a, e) => (a == null || e == null ? 'muted' : a >= e ? 'up' : 'down');

export default function MacroBriefPanel() {
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let stop = false;
    fetch('/api/macrobrief').then((r) => r.ok ? r.json() : Promise.reject(new Error('HTTP ' + r.status)))
      .then((x) => { if (!stop) { setD(x); setErr(''); } })
      .catch((e) => { if (!stop) setErr(e.message); });
    return () => { stop = true; };
  }, []);

  if (err) return null;

  return (
    <div className="panel" style={{ marginBottom: 12, borderColor: 'var(--accent)' }}>
      <h3 style={{ cursor: 'pointer' }} onClick={() => setOpen((v) => !v)}>
        📊 每日宏观速览
        <span className="page-tag">{d?.date || '加载中'} · {d?.subtitle || '核心数据快照'}</span>
        {d && <button className="mini" onClick={(e) => { e.stopPropagation(); setOpen((v) => !v); }}>{open ? '▲ 收起' : '▼ 展开'}</button>}
      </h3>
      {!d ? (
        <div className="empty">宏观速览加载中…</div>
      ) : !open ? (
        <div className="muted" style={{ fontSize: 11 }}>
          {(d.cards || []).map((c) => `${c.label} ${fmt(c.value, c.unit)}`).join(' · ')} · 点击展开看明细
        </div>
      ) : (
        <>
          <div className="cards" style={{ marginBottom: 10 }}>
            {(d.cards || []).map((c, i) => (
              <div className="card" key={i}>
                <div className="k">{c.label}</div>
                <div className={`v ${diffCls(c.value, c.expect)}`}>{fmt(c.value, c.unit)}</div>
                <div className="note">预期 {fmt(c.expect, c.unit)} · 前值 {fmt(c.prev, c.unit)}</div>
              </div>
            ))}
          </div>

          <div style={{ fontSize: 13, fontWeight: 700, margin: '4px 0 6px' }}>核心指标 · 实际值 vs 预期值</div>
          <table className="tbl compact" style={{ marginBottom: 10 }}>
            <thead>
              <tr><th>指标</th><th>期间</th><th>实际值</th><th>预期值</th><th>前值</th><th>变化与信号</th></tr>
            </thead>
            <tbody>
              {(d.core || []).map((r, i) => (
                <tr key={i}>
                  <td className="name">{r.name}</td>
                  <td className="muted" style={{ fontSize: 10 }}>{r.period}</td>
                  <td className={diffCls(r.actual, r.expect) + ' bold'}>{fmt(r.actual)}</td>
                  <td className="muted">{fmt(r.expect)}</td>
                  <td className="muted">{fmt(r.prev)}</td>
                  <td className="muted" style={{ fontSize: 10 }}>{r.note}（{diffText(r.actual, r.expect)}）</td>
                </tr>
              ))}
            </tbody>
          </table>

          <div style={{ fontSize: 13, fontWeight: 700, margin: '4px 0 6px' }}>结构亮点 · 新动能仍强于大盘</div>
          <div className="cards" style={{ marginBottom: 10 }}>
            {(d.structure || []).map((s, i) => (
              <div className="card" key={i} style={{ borderColor: 'var(--accent)' }}>
                <div className="k">{s.label}</div>
                <div className="v up">{fmt(s.value)}</div>
                <div className="note">{s.note}</div>
              </div>
            ))}
          </div>

          {d.japan && (
            <>
              <div style={{ fontSize: 13, fontWeight: 700, margin: '4px 0 6px' }}>
                日本GDP分项 · 实际 {fmt(d.japan.actual)} / 预期 {fmt(d.japan.expect)} / 前值 {fmt(d.japan.prev)}
              </div>
              <div className="cards" style={{ marginBottom: 10 }}>
                {(d.japan.items || []).map((s, i) => (
                  <div className="card" key={i}>
                    <div className="k">{s.label}</div>
                    <div className={`v ${diffCls(s.value, s.expect)}`}>{fmt(s.value, s.label === '净出口拉动' ? 'pp' : '%')}</div>
                    <div className="note">{s.note}</div>
                  </div>
                ))}
              </div>
            </>
          )}

          <div style={{ fontSize: 13, fontWeight: 700, margin: '4px 0 6px' }}>关键趋势与影响</div>
          <ol style={{ margin: 0, paddingLeft: 20, fontSize: 12, lineHeight: 1.9 }}>
            {(d.trends || []).map((t, i) => <li key={i}>{t}</li>)}
          </ol>
          <div className="hint" style={{ fontSize: 10, marginTop: 8 }}>
            {d.source} · {d.note}
          </div>
        </>
      )}
    </div>
  );
}
