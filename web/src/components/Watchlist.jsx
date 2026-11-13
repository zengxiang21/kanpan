import { Fragment, useEffect, useRef, useState } from 'react';
import { fmtPrice, fmtPct, pctCls, fmtAmount, fmtCap } from '../lib/format.js';
import MinuteChart from './MinuteChart.jsx';

// 紧凑盯盘行：一行一票（现价/涨幅/量比/信号灯），手机上不用横滚
function CompactRow({ s, onOpenStock, onRemove }) {
  const tags = [];
  if (s.pct >= 9.8) tags.push({ t: '涨停', c: 'lb-high' });
  else if (s.pct <= -9.8) tags.push({ t: '跌停', c: 'lb-green' });
  else if (s.pct >= 5) tags.push({ t: '强势', c: 'lb-high' });
  else if (s.pct <= -5) tags.push({ t: '弱势', c: 'lb-green' });
  if ((s.volRatio ?? 0) >= 3) tags.push({ t: '放量', c: 'lb-warn' });
  if ((s.turnover ?? 0) >= 15) tags.push({ t: '高换手', c: 'lb-warn' });
  return (
    <div className="panel" style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 10px', marginBottom: 6 }}>
      <div style={{ flex: 1, minWidth: 0 }} onClick={() => onOpenStock(s.code, s.name)}>
        <div style={{ fontWeight: 600, fontSize: 14 }}>{s.name}<small className="muted" style={{ marginLeft: 6, fontSize: 11 }}>{s.code}</small></div>
        <div style={{ fontSize: 11 }} className="muted">量比 {s.volRatio ?? '-'} · 换手 {s.turnover != null ? s.turnover.toFixed(1) + '%' : '-'}</div>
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
  const [rows, setRows] = useState([]);
  const [compact, setCompact] = useState(true);
  const [input, setInput] = useState('');
  const [expanded, setExpanded] = useState(null);
  const [lhb, setLhb] = useState(new Set());
  const [earn, setEarn] = useState(new Map());
  useEffect(() => {
    fetch('/api/lhb').then((r) => r.json()).then((d) => setLhb(new Set(d.codes || []))).catch(() => {});
    fetch('/api/earnings?days=3').then((r) => r.json()).then((d) => { const m = new Map(); (d || []).forEach((x) => m.set(x.code, x)); setEarn(m); }).catch(() => {});
  }, []);
  const codes = watch.map((x) => x.code).join(',');
  const names = useRef(new Map(watch.map((x) => [x.code, x.name])));

  useEffect(() => {
    let stop = false;
    const load = async () => {
      if (!codes) {
        setRows([]);
        return;
      }
      try {
        const r = await fetch('/api/quotes?codes=' + codes);
        const d = await r.json();
        if (!stop && Array.isArray(d)) setRows(d);
      } catch {
        /* 忽略，下轮重试 */
      }
    };
    load();
    const t = setInterval(load, 3000);
    return () => {
      stop = true;
      clearInterval(t);
    };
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
      <form className="toolbar" onSubmit={submit}>
        <input
          placeholder="输入 6 位代码回车添加（如 600519）"
          value={input}
          onChange={(e) => setInput(e.target.value)}
        />
        <span className="hint">3 秒自动刷新 · 共 {rows.length} 只</span>
      </form>
      <div className="toolbar" style={{ marginBottom: 8 }}>
        <button className={`mini ${compact ? 'active-mini' : ''}`} onClick={() => setCompact(true)}>紧凑盯盘</button>
        <button className={`mini ${!compact ? 'active-mini' : ''}`} onClick={() => setCompact(false)}>详细表格</button>
        <span className="hint">{compact ? '一行一票 + 信号灯，适合盘中扫视' : '全字段表格，适合深度查看'}</span>
      </div>
      {compact ? (
        <div>
          {rows.length === 0 && <div className="empty">暂无自选股，点击扫描榜/涨停池里的"+自选"，或输入代码添加</div>}
          {rows.map((s) => (
            <CompactRow key={s.code} s={s} onOpenStock={onOpenStock} onRemove={onRemove} />
          ))}
        </div>
      ) : (
      <table className="tbl">
        <thead>
          <tr><th>名称</th><th>现价</th><th>涨幅</th><th>量比</th><th>换手</th><th>成交额</th><th>最高/最低</th><th>流通市值</th><th>行业</th><th></th></tr>
        </thead>
        <tbody>
          {rows.length === 0 && (
            <tr><td colSpan={10} className="empty">暂无自选股，点击扫描榜/涨停池里的"+自选"，或输入代码添加</td></tr>
          )}
          {rows.map((s) => (
            <Fragment key={s.code}>
              <tr className="clickable" onClick={() => setExpanded(expanded === s.code ? null : s.code)} title="点击展开分时图">
                <td className="name"><span className="name-link" onClick={(e) => { e.stopPropagation(); onOpenStock(s.code, s.name); }}>{s.name}<small>{s.code}</small></span></td>
                <td className={pctCls(s.pct)}>{fmtPrice(s.price)}</td>
                <td className={`bold ${pctCls(s.pct)}`}>{fmtPct(s.pct)}</td>
                <td>{s.volRatio ?? '-'}</td>
                <td>{s.turnover != null ? s.turnover.toFixed(2) + '%' : '-'}</td>
                <td>{fmtAmount(s.amount)}</td>
                <td><span className="up">{fmtPrice(s.high)}</span> / <span className="down">{fmtPrice(s.low)}</span></td>
                <td>{fmtCap(s.floatCap)}</td>
                <td>{s.industry}</td>
                <td><button className="mini danger" onClick={(e) => { e.stopPropagation(); onRemove(s.code); }}>移除</button></td>
              </tr>
              {expanded === s.code && (
                <tr>
                  <td colSpan={10} style={{ padding: '8px 4px', background: '#10151c' }}>
                    <MinuteChart code={s.code} name={s.name} />
                  </td>
                </tr>
              )}
            </Fragment>
          ))}
        </tbody>
      </table>
      )}
    </div>
  );
}
