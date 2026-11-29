// 异动监控 v2：去除冗长说明横幅，聚焦即将封板与全市场实时异动流
import { useEffect, useRef, useState } from 'react';
import { fmtPrice, fmtPct, pctCls } from '../lib/format.js';
import { api, CLOUD } from '../lib/api.js';

const TYPE_LB = { 急拉: 'lb-high', 跳水: 'lb-green', 触板: 'lb-high', 跌停: 'lb-green', 炸板: 'lb-warn', 封单骤减: 'lb-warn' };
const fmtInterval = (ms) => (ms == null ? '-' : ms < 60_000 ? `${Math.round(ms / 1000)}秒` : `${(ms / 60_000).toFixed(1)}分`);

function notify(title, body) {
  try {
    if (localStorage.getItem('notify-on') === '1' && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      new Notification(title, { body, silent: false });
    }
  } catch {}
}

function LiveTable({ events, onOpenStock }) {
  const [typeFilter, setTypeFilter] = useState('all');
  const types = [...new Set(events.map((e) => e.type))];
  const rows = typeFilter === 'all' ? events : events.filter((e) => e.type === typeFilter);
  return (
    <div className="panel">
      <div className="toolbar" style={{ marginBottom: 8, flexWrap: 'wrap', gap: 5 }}>
        <button className={`mini ${typeFilter === 'all' ? 'active-mini' : ''}`} onClick={() => setTypeFilter('all')}>全部 {events.length}</button>
        {types.map((t) => (
          <button key={t} className={`mini ${typeFilter === t ? 'active-mini' : ''}`} onClick={() => setTypeFilter(t)}>{t} {events.filter((e) => e.type === t).length}</button>
        ))}
      </div>
      <table className="tbl compact">
        <thead><tr><th>时间</th><th>类型</th><th>名称</th><th>现价</th><th>变化</th><th>涨幅</th><th>间隔</th></tr></thead>
        <tbody>
          {events.length === 0 && <tr><td colSpan={7} className="empty">暂无异动（全市场实时帧对比中）</td></tr>}
          {rows.map((e) => (
            <tr key={e.t + '-' + e.code + '-' + e.type} className={e.type === '急拉' || e.type === '触板' ? 'row-up' : e.type === '跳水' || e.type === '跌停' ? 'row-down' : ''}>
              <td className="muted">{new Date(e.t).toLocaleTimeString('zh-CN', { hour12: false })}</td>
              <td><span className={`lb ${TYPE_LB[e.type] || ''}`}>{e.type}</span></td>
              <td className="name"><span className="name-link" onClick={() => onOpenStock(e.code, e.name)}>{e.name}<small> {e.code}</small></span></td>
              <td>{fmtPrice(e.price)}</td>
              <td className={pctCls(e.delta)}>
                {e.from != null && e.to != null ? `${e.from}% → ${e.to}%` : e.type === '炸板' ? '涨停→炸板' : `封单 ${e.sealBefore}→${e.sealNow}亿`}
              </td>
              <td className={`bold ${pctCls(e.to)}`}>{e.to != null ? fmtPct(e.to) : '-'}</td>
              <td className="muted">{fmtInterval(e.intervalMs)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ReviewPanel({ date, onOpenStock }) {
  const [r, setR] = useState(null);
  useEffect(() => {
    let stop = false;
    api('anomaly/review?date=' + date).then((d) => { if (!stop) setR(d); }).catch(() => {});
    return () => { stop = true; };
  }, [date]);

  if (!r) return <div className="empty">加载中…</div>;
  if (!r.total) return <div className="empty">该日无异动记录</div>;
  const maxHour = Math.max(...r.byHour.map((h) => h.count), 1);

  return (
    <>
      <div className="cards" style={{ marginBottom: 10 }}>
        <div className="card"><div className="k">异动总数</div><div className="v">{r.total}</div><div className="note">{r.date}</div></div>
        {Object.entries(r.byType).map(([t, n]) => <div className="card" key={t}><div className="k">{t}</div><div className="v">{n}</div></div>)}
      </div>
      <div className="panel" style={{ marginBottom: 10 }}>
        <h3>强异动 Top<span className="page-tag">|波动|≥3%</span></h3>
        <table className="tbl compact">
          <thead><tr><th>时间</th><th>类型</th><th>名称</th><th>现价</th><th>波动</th><th>变化</th></tr></thead>
          <tbody>
            {r.topMovers.map((m) => (
              <tr key={m.code} className={m.type === '急拉' ? 'row-up' : 'row-down'}>
                <td className="muted">{new Date(m.time).toLocaleTimeString('zh-CN', { hour12: false })}</td>
                <td><span className={`lb ${TYPE_LB[m.type] || ''}`}>{m.type}</span></td>
                <td className="name"><span className="name-link" onClick={() => onOpenStock(m.code, m.name)}>{m.name}<small> {m.code}</small></span></td>
                <td>{fmtPrice(m.price)}</td>
                <td className={`bold ${pctCls(m.delta)}`}>{m.delta > 0 ? '+' : ''}{m.delta}%</td>
                <td className="muted">{m.from}% → {m.to}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <details className="panel v2-fold">
        <summary>时段分布 · 炸板({r.zhaTop.length}) · 封单骤减({r.sealDrop.length})</summary>
        <div className="bars" style={{ marginTop: 8 }}>
          {r.byHour.map((h) => (
            <div className="bar-row" key={h.hour}><span className="bar-label">{h.hour}时</span><div className="bar-track"><div className="bar-fill" style={{ width: `${(h.count / maxHour) * 100}%` }}><em>{h.count}</em></div></div></div>
          ))}
        </div>
        {r.zhaTop.length > 0 && (
          <table className="tbl compact" style={{ marginTop: 8 }}>
            <thead><tr><th>炸板时间</th><th>名称</th><th>涨幅</th><th>首封</th><th>炸次</th></tr></thead>
            <tbody>
              {r.zhaTop.map((z) => (
                <tr key={z.time + '-' + z.code}><td className="muted">{new Date(z.time).toLocaleTimeString('zh-CN', { hour12: false })}</td><td className="name"><span className="name-link" onClick={() => onOpenStock(z.code, z.name)}>{z.name}</span></td><td className={pctCls(z.pct)}>{fmtPct(z.pct)}</td><td className="muted">{z.firstSeal || '-'}</td><td className="warn">{z.zhaCount}</td></tr>
              ))}
            </tbody>
          </table>
        )}
      </details>
    </>
  );
}

function SealupPanel({ onOpenStock }) {
  const [d, setD] = useState(null);
  useEffect(() => {
    let stop = false;
    const load = () => api('sealup').then((x) => { if (!stop && x && !x.error) setD(x); }).catch(() => {});
    load();
    if (CLOUD) return () => { stop = true; };
    const t = setInterval(load, 15_000);
    return () => { stop = true; clearInterval(t); };
  }, []);
  if (!d?.list?.length) return null;
  return (
    <div className="panel" style={{ marginBottom: 10, borderColor: 'var(--up)' }}>
      <h3>🔥 即将封板候选<span className="page-tag">15秒刷新 · 扫 {d.scanned} 只</span></h3>
      <table className="tbl compact">
        <thead><tr><th>股票</th><th>涨幅/距板</th><th>板块</th><th>量比</th><th>大单</th><th>分</th><th>买法</th></tr></thead>
        <tbody>
          {d.list.map((c) => (
            <tr key={c.code}>
              <td className="name"><span className="name-link" onClick={() => onOpenStock?.(c.code, c.name)}>{c.name}</span><small className="muted"> {c.industry}</small></td>
              <td><b className="up">{c.pct}%</b> <small className="muted">差{c.toLimitPct}%</small></td>
              <td>{c.indMaxLb >= 3 ? <span className="lb lb-high">{c.indMaxLb}板带队</span> : c.indZtCount >= 2 ? <span className="lb lb-warn">{c.indZtCount}家</span> : '—'}</td>
              <td className={c.volRatio >= 3 ? 'up bold' : ''}>{c.volRatio ?? '—'}</td>
              <td>{c.bigOrder === 'bigbuy2' ? <span className="lb lb-high">扫货{c.streak}m</span> : c.bigOrder === 'bigbuy' ? <span className="lb lb-warn">主买</span> : c.bigOrder?.startsWith('bigsell') ? <span className="lb lb-green">出货</span> : '—'}</td>
              <td className="bold">{c.score}</td>
              <td style={{ fontSize: 11 }}>{c.buy}{c.risks?.length > 0 && <div className="down" style={{ fontSize: 10 }}>⚠ {c.risks.join('；')}</div>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function AnomalyPage({ onOpenStock }) {
  const [tab, setTab] = useState('live');
  const [events, setEvents] = useState([]);
  const [dates, setDates] = useState([]);
  const [reviewDate, setReviewDate] = useState('');
  const [notifyOn, setNotifyOn] = useState(() => localStorage.getItem('notify-on') === '1');
  const seenRef = useRef(new Set());

  useEffect(() => {
    let stop = false;
    const load = () => {
      api('anomaly/today').then((d) => {
        if (stop || !d) return;
        setEvents(d.events || []);
        for (const e of (d.events || []).slice(0, 20)) {
          const key = e.t + '-' + e.code + '-' + e.type;
          if (seenRef.current.has(key)) continue;
          seenRef.current.add(key);
          if (e.delta != null && Math.abs(e.delta) >= 3) notify(`${e.type === '急拉' ? '🔥' : '💧'} ${e.name} ${e.type}`, `${e.from}% → ${e.to}%`);
          else if (e.type === '炸板') notify(`⚠ 炸板：${e.name}`, `首封 ${e.firstSeal || '-'}`);
          else if (e.type === '封单骤减') notify(`⚠ 封单骤减：${e.name}`, `${e.sealBefore}→${e.sealNow}亿`);
        }
      }).catch(() => {});
    };
    load();
    if (CLOUD) return () => { stop = true; };
    const t = setInterval(load, 5000);
    return () => { stop = true; clearInterval(t); };
  }, []);

  useEffect(() => {
    api('anomaly/dates').then((d) => { if (Array.isArray(d) && d.length) { setDates(d); setReviewDate((c) => c || d[0]); } }).catch(() => {});
  }, []);

  const toggleNotify = async () => {
    if (notifyOn) { localStorage.setItem('notify-on', '0'); setNotifyOn(false); return; }
    try { if (typeof Notification !== 'undefined' && Notification.permission !== 'granted') await Notification.requestPermission(); } catch {}
    localStorage.setItem('notify-on', '1');
    setNotifyOn(true);
  };

  return (
    <div className="page">
      <h2 className="page-title">
        🚨 盘中异动
        <span className="page-tag">全市场帧对比 · 强异动自动推</span>
        <button className={`mini ${notifyOn ? 'active-mini' : ''}`} onClick={toggleNotify}>{notifyOn ? '🔔 通知开' : '🔕 开通知'}</button>
        <span className="flex-sp" />
        <button className={`mini ${tab === 'live' ? 'active-mini' : ''}`} onClick={() => setTab('live')}>实时</button>
        <button className={`mini ${tab === 'review' ? 'active-mini' : ''}`} onClick={() => setTab('review')}>复盘</button>
      </h2>

      {tab === 'live' ? (
        <>
          <SealupPanel onOpenStock={onOpenStock} />
          <LiveTable events={events} onOpenStock={onOpenStock} />
        </>
      ) : (
        <>
          <div className="toolbar" style={{ marginBottom: 8 }}>
            <select className="date-select" value={reviewDate} onChange={(e) => setReviewDate(e.target.value)}>
              {dates.length === 0 && <option value="">无记录</option>}
              {dates.map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
          </div>
          {reviewDate ? <ReviewPanel date={reviewDate} onOpenStock={onOpenStock} /> : <div className="empty">暂无记录</div>}
        </>
      )}
    </div>
  );
}
