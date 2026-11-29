// 板块轮动 v2：行业涨跌与题材涨停首屏直出，预测置顶紧凑，时间线与杠杆拥挤切 Tab/折叠
import { useEffect, useState } from 'react';
import { fmtPct, pctCls, fmtAmount } from '../lib/format.js';
import { api, CLOUD } from '../lib/api.js';

export default function SectorsPage({ pools, onOpenStock }) {
  const [tab, setTab] = useState('live'); // live | leek
  const [sectors, setSectors] = useState([]);
  const [lifecycle, setLifecycle] = useState({});
  const [openTheme, setOpenTheme] = useState(null);
  const [err, setErr] = useState(null);
  const [at, setAt] = useState(null);
  const [slog, setSlog] = useState(null);
  const [leek, setLeek] = useState(null);

  useEffect(() => {
    let stop = false;
    const load = async () => {
      try {
        const d = await api('sectors');
        if (!stop) {
          if (d.error) setErr(d.error);
          else { setErr(null); setSectors(d); setAt(Date.now()); }
        }
      } catch {}
    };
    const loadSlog = () => api('sectorlog').then((d) => d && !d.error && setSlog(d)).catch(() => {});
    load(); loadSlog();
    const t = setInterval(load, 30_000);
    const t2 = setInterval(loadSlog, 30_000);
    return () => { stop = true; clearInterval(t); clearInterval(t2); };
  }, []);

  useEffect(() => {
    const loadLc = () => api('sectors/lifecycle').then((d) => d && !d.error && setLifecycle(d)).catch(() => {});
    const loadLk = () => api('leek').then((d) => d && !d.error && setLeek(d)).catch(() => {});
    loadLc(); loadLk();
    if (CLOUD) return;
    const t1 = setInterval(loadLc, 5 * 60_000);
    const t2 = setInterval(loadLk, 3 * 60_000);
    return () => { clearInterval(t1); clearInterval(t2); };
  }, []);

  const themeMap = new Map();
  for (const z of pools?.zt || []) {
    if (!z.industry) continue;
    const g = themeMap.get(z.industry) || { industry: z.industry, count: 0, top: z.name, lianban: 0 };
    g.count++;
    if ((z.lianban || 1) > g.lianban) { g.lianban = z.lianban; g.top = z.name; }
    themeMap.set(z.industry, g);
  }
  const themes = [...themeMap.values()].sort((a, b) => b.count - a.count).slice(0, 15);
  const up = sectors.filter((s) => s.pct > 0).length;
  const snaps = slog?.snapshots || [];
  const lastSnap = snaps.length ? snaps[snaps.length - 1] : null;
  const rotMap = new Map((lastSnap?.changes || []).map((c) => [c.name, c]));
  const enteredSet = new Set(lastSnap?.entered || []);

  return (
    <div className="page">
      <h2 className="page-title">
        🧭 板块轮动
        <span className="page-tag">
          {err ? `重试中` : `上涨 ${up}/${sectors.length}`}{at ? ` · ${new Date(at).toLocaleTimeString('zh-CN', { hour12: false })}` : ''}
        </span>
      </h2>

      <div className="sub-nav-bar" style={{ marginBottom: 10 }}>
        <button className={`sub-nav-btn ${tab === 'live' ? 'active' : ''}`} onClick={() => setTab('live')}>🔥 实时轮动与热度</button>
        <button className={`sub-nav-btn ${tab === 'leek' ? 'active' : ''}`} onClick={() => setTab('leek')}>🌶 杠杆拥挤度 ({leek?.industries?.length || 0})</button>
      </div>

      {tab === 'live' && (
        <>
          {slog?.predict?.length > 0 && (
            <div className="panel" style={{ marginBottom: 10, borderColor: 'var(--accent)' }}>
              <h3>下一时段轮动预测<span className="page-tag">量能领先于涨幅 · 10分钟档</span></h3>
              <div className="rot-predicts">
                {slog.predict.map((p, i) => (
                  <div className={`rot-pred ${i === 0 ? 'rot-pred1' : ''}`} key={p.name}>
                    <div className="rot-pred-head">
                      <b>{i === 0 ? '🎯 ' : ''}{p.name}</b>
                      <span className={`lb ${p.confidence === '高' ? 'lb-high' : 'lb-warn'}`}>{p.confidence}</span>
                    </div>
                    <div className="rot-pred-meta">
                      <span className={p.pct > 0 ? 'up' : 'down'}>{p.pct > 0 ? '+' : ''}{p.pct}%</span> · #{p.rank} · {fmtAmount(p.amount)}
                    </div>
                    <div className="rot-pred-signals">{p.signals.slice(0, 3).map((s, j) => <em key={j}>{s}</em>)}</div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="row2" style={{ marginBottom: 10 }}>
            <div className="panel" style={{ marginBottom: 0 }}>
              <h3>行业涨幅 Top15</h3>
              <table className="tbl compact">
                <thead><tr><th>板块</th><th>涨幅</th><th>轮动</th><th>成交额</th><th>领涨股</th></tr></thead>
                <tbody>
                  {sectors.slice(0, 15).map((s) => (
                    <tr key={s.code}>
                      <td className="name">
                        {s.name}
                        {lifecycle[s.name] && (
                          <small className="theme-tag" style={lifecycle[s.name].days >= 4 ? { color: 'var(--down)' } : undefined}>第{lifecycle[s.name].days}天</small>
                        )}
                      </td>
                      <td className={`bold ${pctCls(s.pct)}`}>{fmtPct(s.pct)}</td>
                      <td className="muted">
                        {enteredSet.has(s.name) ? <span className="up">新进</span>
                          : rotMap.get(s.name) ? (rotMap.get(s.name).delta > 0 ? <span className="up">↑{rotMap.get(s.name).delta}</span> : <span className="down">↓{-rotMap.get(s.name).delta}</span>)
                          : '-'}
                      </td>
                      <td className="muted">{fmtAmount(s.amount)}</td>
                      <td className="muted">
                        {s.leaderCode ? <span className="name-link" onClick={() => onOpenStock?.(s.leaderCode, s.leader)}>{s.leader}</span> : s.leader} {fmtPct(s.leaderPct)}
                      </td>
                    </tr>
                  ))}
                  {sectors.length === 0 && <tr><td colSpan={5} className="empty">加载中…</td></tr>}
                </tbody>
              </table>
            </div>

            <div className="panel" style={{ marginBottom: 0 }}>
              <h3>行业跌幅 Top10</h3>
              <table className="tbl compact">
                <thead><tr><th>板块</th><th>涨幅</th><th>领涨股</th></tr></thead>
                <tbody>
                  {sectors.slice(-10).reverse().map((s) => (
                    <tr key={s.code}>
                      <td className="name">{s.name}</td>
                      <td className={`bold ${pctCls(s.pct)}`}>{fmtPct(s.pct)}</td>
                      <td className="muted">
                        {s.leaderCode ? <span className="name-link" onClick={() => onOpenStock?.(s.leaderCode, s.leader)}>{s.leader}</span> : s.leader}
                      </td>
                    </tr>
                  ))}
                  {sectors.length === 0 && <tr><td colSpan={3} className="empty">加载中…</td></tr>}
                </tbody>
              </table>
            </div>
          </div>

          <div className="panel" style={{ marginBottom: 10 }}>
            <h3>题材涨停热度<span className="page-tag">点击展开涨停股</span></h3>
            <div className="tianti-stocks">
              {themes.map((t) => (
                <button className="us-card dir-btn" key={t.industry} onClick={() => setOpenTheme(openTheme === t.industry ? null : t.industry)}>
                  <div className="us-head"><b>{t.industry}</b><span className="up bold">{t.count}家</span></div>
                  <div className="muted" style={{ fontSize: 11 }}>最高 {t.lianban}板 · {t.top}</div>
                  {openTheme === t.industry && (
                    <div style={{ marginTop: 6, textAlign: 'left' }}>
                      {(pools?.zt || []).filter((z) => z.industry === t.industry).map((z) => (
                        <div key={z.code} style={{ fontSize: 12 }}>
                          {z.lianban > 1 ? `${z.lianban}板·` : ''}
                          <span className="name-link" onClick={(e) => { e.stopPropagation(); onOpenStock?.(z.code, z.name); }}>{z.name}</span>
                          <span className="muted"> {z.firstSeal || ''}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </button>
              ))}
              {themes.length === 0 && <div className="empty">暂无涨停数据</div>}
            </div>
          </div>

          {snaps.length > 0 && (
            <details className="panel v2-fold">
              <summary>⏱ 轮动时间线回看（今日 {snaps.length} 档 · 最新 {snaps[snaps.length - 1]?.hm || ''}）</summary>
              <div className="rot-timeline" style={{ marginTop: 8 }}>
                {snaps.slice().reverse().map((sn, i) => (
                  <div className={`rot-tl-row ${i === 0 ? 'rot-tl-latest' : ''}`} key={sn.slot}>
                    <span className="rot-tl-time">{sn.hm}</span>
                    <span className="rot-tl-top">
                      {sn.sectors.slice(0, 5).map((s, j) => (
                        <em key={s.name} className={j === 0 ? 'rot-tl-first' : ''}>{j + 1}.{s.name}<span className={s.pct > 0 ? 'up' : 'down'}> {s.pct > 0 ? '+' : ''}{s.pct}%</span></em>
                      ))}
                    </span>
                    <span className="rot-tl-changes">
                      {sn.changes?.slice(0, 3).map((c) => <em key={c.name} className={c.delta > 0 ? 'up' : 'down'}>{c.name}{c.delta > 0 ? `↑${c.delta}` : `↓${-c.delta}`}</em>)}
                    </span>
                  </div>
                ))}
              </div>
            </details>
          )}
        </>
      )}

      {tab === 'leek' && (
        <div className="panel">
          <h3>🌶 板块杠杆/投机拥挤榜<span className="page-tag">两融 T+1 · 分高防踩踏{leek?.marginDate ? ` · ${leek.marginDate}` : ''}</span></h3>
          {leek?.industries?.length ? (
            <table className="tbl compact leek-tbl">
              <thead><tr><th>#</th><th>板块</th><th>浓度</th><th>融资/流通</th><th>换手</th><th>套牢比</th><th>担保比</th><th>强平预警</th></tr></thead>
              <tbody>
                {leek.industries.map((g, i) => (
                  <tr key={g.industry}>
                    <td className="muted">{i + 1}</td>
                    <td className="name">{g.industry}<div className="leek-label">{g.tier}</div></td>
                    <td className="leek-score-cell">
                      <span className={`bold ${g.score >= 60 ? 'down' : g.score >= 45 ? '' : 'up'}`}>{g.score}</span>
                      <div className="leek-bar"><i className={g.score >= 60 ? 'hi' : g.score >= 45 ? 'mid' : 'lo'} style={{ width: `${g.score}%` }} /></div>
                    </td>
                    <td className={g.ratio >= 3 ? 'down bold' : ''}>{g.ratio}%</td>
                    <td>{g.turnoverAvg != null ? `${g.turnoverAvg}%` : '—'}</td>
                    <td className={g.trappedPct >= 80 ? 'down' : ''}>{g.trappedPct != null ? `${g.trappedPct}%` : '—'}</td>
                    <td className={g.cascade?.current <= 150 ? 'down bold' : ''}>{g.cascade ? `${g.cascade.current}%` : '—'}</td>
                    <td className="leek-wave">
                      {g.cascade?.waves.map((w) => <em key={w.line} className={w.broken ? 'w-broken' : ''}>{w.line}%{w.broken ? '破' : `-${w.dropPct}%`}</em>)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <div className="empty">计算中…</div>}
        </div>
      )}
    </div>
  );
}
