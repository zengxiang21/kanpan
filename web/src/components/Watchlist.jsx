// 自选盯盘 v2：单行顶栏（输入+计数+模式切换），紧凑卡片与详细表格干净切换
import { Fragment, useEffect, useRef, useState } from 'react';
import { fmtPrice, fmtPct, pctCls, fmtAmount, fmtCap } from '../lib/format.js';
import MinuteChart from './MinuteChart.jsx';
import { useRiskMap } from '../lib/risk.jsx';

function CompactRow({ s, onOpenStock, onRemove, riskMap, lhbTags }) {
  const tags = [];
  if (s.pct >= 9.8) tags.push({ t: '涨停', c: 'lb-high' });
  else if (s.pct <= -9.8) tags.push({ t: '跌停', c: 'lb-green' });
  else if (s.pct >= 5) tags.push({ t: '强势', c: 'lb-high' });
  else if (s.pct <= -5) tags.push({ t: '弱势', c: 'lb-green' });
  if ((s.volRatio ?? 0) >= 3) tags.push({ t: '放量', c: 'lb-warn' });
  if ((s.turnover ?? 0) >= 15) tags.push({ t: '高换', c: 'lb-warn' });
  if (s.suspended) tags.push({ t: '停牌', c: 'lb-warn' });
  const rk = riskMap?.[s.code];
  const seatTags = lhbTags?.tags?.[s.code];
  if (rk) tags.push({ t: (rk.bad ? '⚡雷' : '✨利好'), c: rk.bad ? 'lb-high' : 'lb-green' });
  return (
    <div className="panel" style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 10px', marginBottom: 6 }}>
      <div style={{ flex: 1, minWidth: 0, cursor: 'pointer' }} onClick={() => onOpenStock(s.code, s.name)}>
        <div style={{ fontWeight: 600, fontSize: 14 }}>{s.name}<small className="muted" style={{ marginLeft: 6, fontSize: 11 }}>{s.code}</small></div>
        <div style={{ fontSize: 11 }} className="muted">量比 {s.volRatio ?? '-'} · 换手 {s.turnover != null ? s.turnover.toFixed(1) + '%' : '-'}</div>
        {rk && <div style={{ fontSize: 10, color: rk.bad ? '#f85152' : '#2ea043' }}>⚠ {rk.label}</div>}
        {seatTags && <div style={{ fontSize: 10, color: '#d29922' }}>🎖 {seatTags.join('/')}</div>}
      </div>
      <div style={{ textAlign: 'right' }}>
        <div className={`bold ${pctCls(s.pct)}`} style={{ fontSize: 15 }}>{fmtPrice(s.price)}</div>
        <div className={`bold ${pctCls(s.pct)}`} style={{ fontSize: 12 }}>{fmtPct(s.pct)}</div>
      </div>
      <div style={{ display: 'flex', gap: 3, flexWrap: 'wrap', justifyContent: 'flex-end', maxWidth: 90 }}>
        {tags.map((x) => <span key={x.t} className={`lb ${x.c}`}>{x.t}</span>)}
      </div>
      <button className="mini danger" onClick={() => onRemove(s.code)}>移除</button>
    </div>
  );
}

export default function Watchlist({ watch, onRemove, onWatch, onOpenStock }) {
  const riskMap = useRiskMap();
  const [lhbTags, setLhbTags] = useState(null);
  const [rows, setRows] = useState([]);
  const [compact, setCompact] = useState(true);
  const [input, setInput] = useState('');
  const [expanded, setExpanded] = useState(null);
  const codes = watch.map((x) => x.code).join(',');
  const names = useRef(new Map(watch.map((x) => [x.code, x.name])));

  useEffect(() => {
    fetch('/api/lhb/tags').then((r) => r.json()).then((d) => d?.tags && setLhbTags(d)).catch(() => {});
  }, []);

  useEffect(() => {
    let stop = false;
    const load = async () => {
      if (!codes) { setRows([]); return; }
      try {
        const d = await fetch('/api/quotes?codes=' + codes).then((r) => r.json());
        if (!stop && Array.isArray(d)) setRows(d);
      } catch {}
    };
    load();
    const t = setInterval(load, 3000);
    return () => { stop = true; clearInterval(t); };
  }, [codes]);

  const submit = (e) => {
    e.preventDefault();
    const code = input.trim();
    if (!/^\d{6}$/.test(code)) return;
    onWatch(code, names.current.get(code) || code);
    setInput('');
  };

  return (
    <div className="watch">
      <form className="toolbar" onSubmit={submit} style={{ flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
        <input placeholder="输入 6 位代码回车添加" value={input} onChange={(e) => setInput(e.target.value)} style={{ maxWidth: 190 }} />
        <span className="muted" style={{ fontSize: 11 }}>{rows.length} 只 · 3秒刷新</span>
        <span className="flex-sp" />
        <button type="button" className={`mini ${compact ? 'active-mini' : ''}`} onClick={() => setCompact(true)}>紧凑</button>
        <button type="button" className={`mini ${!compact ? 'active-mini' : ''}`} onClick={() => setCompact(false)}>表格</button>
      </form>

      {compact ? (
        <div>
          {rows.length === 0 && <div className="empty">暂无自选股，输入 6 位代码或在选股页点「+自选」</div>}
          {rows.map((s) => <CompactRow key={s.code} s={s} onOpenStock={onOpenStock} onRemove={onRemove} riskMap={riskMap} lhbTags={lhbTags} />)}
        </div>
      ) : (
        <div className="panel">
          <table className="tbl compact">
            <thead><tr><th>名称</th><th>现价</th><th>涨幅</th><th>量比</th><th>换手</th><th>成交额</th><th>高低</th><th>流通</th><th></th></tr></thead>
            <tbody>
              {rows.length === 0 && <tr><td colSpan={9} className="empty">暂无自选股</td></tr>}
              {rows.map((s) => (
                <Fragment key={s.code}>
                  <tr className="clickable" onClick={() => setExpanded(expanded === s.code ? null : s.code)}>
                    <td className="name"><span className="name-link" onClick={(e) => { e.stopPropagation(); onOpenStock(s.code, s.name); }}>{s.name}<small> {s.code}</small></span></td>
                    <td className={pctCls(s.pct)}>{fmtPrice(s.price)}</td>
                    <td className={`bold ${pctCls(s.pct)}`}>{fmtPct(s.pct)}</td>
                    <td>{s.volRatio ?? '-'}</td>
                    <td>{s.turnover != null ? `${s.turnover.toFixed(1)}%` : '-'}</td>
                    <td>{fmtAmount(s.amount)}</td>
                    <td><span className="up">{fmtPrice(s.high)}</span>/<span className="down">{fmtPrice(s.low)}</span></td>
                    <td className="muted">{fmtCap(s.floatCap)}</td>
                    <td><button className="mini danger" onClick={(e) => { e.stopPropagation(); onRemove(s.code); }}>移除</button></td>
                  </tr>
                  {expanded === s.code && (
                    <tr><td colSpan={9} style={{ padding: '8px 4px', background: '#10151c' }}><MinuteChart code={s.code} name={s.name} /></td></tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
