// 异动提醒 v2：临近核查/在线触发/热门偏离/重点监控三段清晰呈现，历史记录折叠
import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';

const TABS = [['severe', '严重异动'], ['hot', '热门偏离'], ['monitor', '重点监控']];
const fmtD8 = (d) => (d && d.length === 8 ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}` : d || '—');
const BondTag = () => <em className="lb lb-high" style={{ marginLeft: 4, fontSize: 10 }}>转债</em>;

export default function YidongPage({ onOpenStock }) {
  const [d, setD] = useState(null);
  const [tab, setTab] = useState('severe');
  useEffect(() => {
    const load = () => api('yidong').then((x) => x && setD(x)).catch(() => {});
    load();
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, []);

  const near = d?.near || [];
  const triggered = d?.triggered || [];
  const trigHist = d?.monitorHistory || [];
  const hot = d?.hot || [];
  const monitor = d?.monitor || [];

  return (
    <div className="page">
      <h2 className="page-title">
        ⚠ 异动提醒
        <span className="page-tag">10日偏离+100% / 30日+200%（扣对应基准指数）· {fmtD8(d?.benchDay || d?.day)}</span>
      </h2>

      <div className="sub-nav-bar" style={{ marginBottom: 10 }}>
        {TABS.map(([k, label]) => (
          <button key={k} className={`sub-nav-btn ${tab === k ? 'active' : ''}`} onClick={() => setTab(k)}>
            {label} <span className="muted">{k === 'severe' ? near.length + triggered.length : k === 'hot' ? hot.length : monitor.length}</span>
          </button>
        ))}
      </div>

      {tab === 'severe' && (
        <>
          <div className="panel" style={{ marginBottom: 10, borderColor: triggered.length > 0 ? 'var(--up)' : undefined }}>
            <h3>已触发严重异动（监管期内）<span className="page-tag">{triggered.length} 只 · 近10日过线或官方严重异动公告</span></h3>
            {triggered.length > 0 ? (
              <table className="tbl compact">
                <thead><tr><th>股票</th><th>触发日 / 监管期</th><th>触发口径</th><th>当前10日 / 30日偏离</th><th>近10日板数</th><th>来源</th></tr></thead>
                <tbody>
                  {triggered.map((x) => (
                    <tr key={x.code}>
                      <td className="name">
                        <span className="name-link" onClick={() => onOpenStock?.(x.code, x.name)}>{x.name}</span>
                        <small> {x.code}</small>
                        {x.kind === 'bond' && <BondTag />}
                      </td>
                      <td className="muted" style={{ fontSize: 11 }}>
                        <b className="up">{fmtD8(x.triggerDate)}</b>
                        {x.end && <> → <span className="down">{fmtD8(x.end)}</span></>}
                      </td>
                      <td className="up bold" style={{ fontSize: 11.5 }} title={x.title || ''}>
                        {x.rule || '严重异常波动'}
                        {x.devAt != null && <span className="muted" style={{ fontWeight: 400 }}> ({x.devAt}%)</span>}
                      </td>
                      <td className="muted" style={{ fontSize: 11 }}>
                        {x.dev10 != null ? `${x.dev10}%` : '—'} / {x.dev30 != null ? `${x.dev30}%` : '—'}
                      </td>
                      <td>{x.lims ?? '—'}</td>
                      <td className="muted" style={{ fontSize: 11 }}>{x.source === 'ann' ? '✓ 交易所公告' : '自算(扣指数)'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : <div className="empty">当前无监管期内严重异动个股</div>}
          </div>

          <div className="panel" style={{ marginBottom: 10 }}>
            <h3>临近严重异动（距触发 ≤25%）<span className="page-tag">{near.length} 只 · 已排除监管期内个股</span></h3>
            <table className="tbl compact">
              <thead><tr><th>股票</th><th>距触发</th><th>明日口径</th><th>触发价</th><th>规则线</th><th>10日/30日偏离</th><th>板数</th></tr></thead>
              <tbody>
                {near.map((x) => (
                  <tr key={x.code}>
                    <td className="name"><span className="name-link" onClick={() => onOpenStock?.(x.code, x.name)}>{x.name}</span><small> {x.code}</small>{x.kind === 'bond' && <BondTag />}</td>
                    <td className="bold" style={{ color: x.trigGain <= 8 ? '#f85151' : '#f0883e' }}>{x.trigGain != null ? `再涨${x.trigGain}%` : '—'}</td>
                    <td className="muted" style={{ fontSize: 11 }}>{x.trigGainTom != null ? `${x.trigGainTom}%` : '—'}</td>
                    <td className="muted">{x.trigPrice ?? '—'}</td>
                    <td className="muted" style={{ fontSize: 11 }} title={x.bench ? `基准指数：${x.bench}` : ''}>{x.trigRule || '—'}</td>
                    <td className="muted" style={{ fontSize: 11 }}>{x.dev10 ?? '—'}% / {x.dev30 ?? '—'}%</td>
                    <td>{x.lims}</td>
                  </tr>
                ))}
                {near.length === 0 && <tr><td colSpan={7} className="empty">暂无临近核查个股</td></tr>}
              </tbody>
            </table>
          </div>

          {trigHist.length > 0 && (
            <details className="panel v2-fold">
              <summary>历史触发记录（{trigHist.length} 只）</summary>
              <table className="tbl compact" style={{ marginTop: 6 }}>
                <thead><tr><th>股票</th><th>触发日</th><th>规则</th><th>偏离</th><th>监控期</th></tr></thead>
                <tbody>
                  {trigHist.map((x) => (
                    <tr key={x.code}>
                      <td className="name"><span className="name-link" onClick={() => onOpenStock?.(x.code, x.name)}>{x.name}</span><small> {x.code}</small></td>
                      <td className="muted">{fmtD8(x.date)}</td><td className="muted">{x.rule}</td>
                      <td className="muted">{x.devAt != null ? `${x.devAt}%` : '—'}</td>
                      <td className="muted" style={{ fontSize: 11 }}>{fmtD8(x.start)} → {fmtD8(x.end)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          )}
        </>
      )}

      {tab === 'hot' && (
        <div className="panel">
          <h3>热门股偏离值<span className="page-tag">偏离≥35%</span></h3>
          <table className="tbl compact">
            <thead><tr><th>股票</th><th>距触发</th><th>偏离(归一)</th><th>10日</th><th>30日</th><th>板数</th></tr></thead>
            <tbody>
              {hot.map((x) => (
                <tr key={x.code}>
                  <td className="name"><span className="name-link" onClick={() => onOpenStock?.(x.code, x.name)}>{x.name}</span><small> {x.code}</small>{x.kind === 'bond' && <BondTag />}</td>
                  <td className="bold" style={{ color: (x.inSevere || x.triggered || x.trigGain <= 8) ? '#f85151' : '#f0883e' }}>
                    {x.inSevere || x.triggered ? '已进严重异动' : (x.trigGain != null ? `再涨${x.trigGain}%` : '已过线')}
                  </td>
                  <td className="bold" style={{ color: x.hotDev >= 88 ? '#f85151' : x.hotDev >= 60 ? '#f0883e' : undefined }}>{x.hotDev}%</td>
                  <td className="up">{x.dev10}%</td><td className="up">{x.dev30}%</td><td>{x.lims}</td>
                </tr>
              ))}
              {hot.length === 0 && <tr><td colSpan={6} className="empty">暂无</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'monitor' && (
        <>
          <div className="panel" style={{ marginBottom: 10 }}>
            <h3>监管期证券<span className="page-tag">{monitor.length} 只在册 · 严重异动置顶</span></h3>
            {monitor.length > 0 ? (
              <table className="tbl compact">
                <thead><tr><th>股票</th><th>起止</th><th>规则</th><th>来源</th></tr></thead>
                <tbody>
                  {monitor.map((m) => (
                    <tr key={m.code + (m.rule || '')}>
                      <td className="name">
                        <span className="name-link" onClick={() => onOpenStock?.(m.code, m.name)}>{m.name}</span>
                        <small> {m.code}</small>
                        {m.severe && <em className="lb lb-high" style={{ marginLeft: 4, fontSize: 10 }}>严重</em>}
                      </td>
                      <td className="muted">{fmtD8(m.start)} → <b className="down">{fmtD8(m.end)}</b></td>
                      <td className={m.severe ? 'up bold' : 'muted'}>{m.rule || '—'}</td>
                      <td className="muted" style={{ fontSize: 11 }}>{m.source === 'ann' ? '✓ 交易所公告' : m.manual ? '公告(手工)' : '自算(扣指数)'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : <div className="empty">当前无监管期证券</div>}
          </div>

          {trigHist.length > 0 && (
            <details className="panel v2-fold">
              <summary>历史监管记录（{trigHist.length}）</summary>
              <table className="tbl compact" style={{ marginTop: 6 }}>
                <thead><tr><th>股票</th><th>触发日</th><th>监控期</th><th>规则</th></tr></thead>
                <tbody>
                  {trigHist.map((x) => (
                    <tr key={x.code}>
                      <td className="name muted"><span className="name-link" onClick={() => onOpenStock?.(x.code, x.name)}>{x.name}</span></td>
                      <td className="muted">{fmtD8(x.date)}</td>
                      <td className="muted" style={{ fontSize: 11 }}>{fmtD8(x.start)} → {fmtD8(x.end)}</td>
                      <td className="muted">{x.rule}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          )}
        </>
      )}
    </div>
  );
}
