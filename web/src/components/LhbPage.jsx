// 游资龙虎榜 v2：每日龙虎榜首屏直出，多日游资热榜与席位胜率切换 Tab 独立查看
import { useEffect, useState } from 'react';
import { fmtPct, pctCls } from '../lib/format.js';
import { api } from '../lib/api.js';
import { devTag, ydTitle } from '../lib/yidong.js';

const amt = (v) => {
  const s = Number(v);
  if (!Number.isFinite(s)) return '--';
  const a = Math.abs(s);
  return a >= 1e8 ? `${(s / 1e8).toFixed(2)}亿` : a >= 1e4 ? `${(s / 1e4).toFixed(1)}万` : s.toFixed(0);
};
const amtSigned = (v) => (Number.isFinite(Number(v)) ? `${Number(v) >= 0 ? '+' : ''}${amt(v)}` : '--');
const shortSeat = (n) => {
  if (!n) return '—';
  const t = String(n).replace(/(证券股份?有限公司|证券有限公司|证券有限责任公司)/g, '');
  return t.length > 20 ? `${t.slice(0, 9)}…${t.slice(-8)}` : t;
};
const clsOf = (v) => (!Number.isFinite(Number(v)) || Number(v) === 0 ? 'muted' : Number(v) > 0 ? 'up' : 'down');

function SeatTags({ names }) {
  const list = names.length > 0 ? names : ['普通席位'];
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
      {list.map((n, j) => (
        <em key={n + j} style={{
          fontStyle: 'normal', fontSize: 10, fontWeight: 700, padding: '1px 6px', borderRadius: 4,
          background: n === '机构' ? 'rgba(59,130,246,.12)' : n === '普通席位' ? 'var(--panel2)' : 'rgba(248,81,81,.12)',
          color: n === '机构' ? '#58a6ff' : n === '普通席位' ? 'var(--muted)' : '#f85151',
        }}>{n}</em>
      ))}
    </div>
  );
}

function prevWeekday(iso) {
  const d = new Date(iso + 'T12:00:00Z');
  do { d.setUTCDate(d.getUTCDate() - 1); } while (d.getUTCDay() === 0 || d.getUTCDay() === 6);
  return d.toISOString().slice(0, 10);
}

function defaultDate() {
  const d = new Date(Date.now() + 8 * 3600 * 1000);
  const dow = d.getUTCDay();
  const bjMin = d.getUTCHours() * 60 + d.getUTCMinutes();
  // 工作日 17:30 后龙虎榜已公布，默认看今日；其余时间默认看上一交易日
  if (dow >= 1 && dow <= 5 && bjMin >= 17 * 60 + 30) return d.toISOString().slice(0, 10);
  d.setUTCDate(d.getUTCDate() - (dow === 1 ? 3 : dow === 0 ? 2 : 1));
  return d.toISOString().slice(0, 10);
}

export default function LhbPage({ onOpenStock, onWatch }) {
  const [tab, setTab] = useState('daily'); // daily | seats
  const [date, setDate] = useState(defaultDate());
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState(null);
  const [hot, setHot] = useState(null);
  const [seatStats, setSeatStats] = useState(null);

  const load = (d, allowFallback = false) => {
    setLoading(true);
    setErr(null);
    api('lhbdetail?date=' + d.replace(/-/g, ''))
      .then((x) => {
        if (allowFallback && (!x?.stocks || x.stocks.length === 0)) {
          const prev = prevWeekday(d);
          setDate(prev);
          return;
        }
        setData(x && x.stocks ? x : null);
      })
      .catch(() => setErr('加载失败'))
      .finally(() => setLoading(false));
  };
  useEffect(() => { load(date, date === defaultDate()); }, [date]);
  useEffect(() => {
    api('lhbhot?days=6').then((x) => x && x.seats !== undefined && setHot(x)).catch(() => {});
    api('lhbseatstats').then((x) => x && x.seats && setSeatStats(x)).catch(() => {});
  }, []);

  return (
    <div className="lhbpage">
      <div className="toolbar" style={{ flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
        <button className={`mini ${tab === 'daily' ? 'active-mini' : ''}`} onClick={() => setTab('daily')}>🐉 每日龙虎榜</button>
        <button className={`mini ${tab === 'seats' ? 'active-mini' : ''}`} onClick={() => setTab('seats')}>🔥 游资热榜与胜率</button>
        <span className="flex-sp" />
        {tab === 'daily' && (
          <>
            <input type="date" className="date-select" value={date} max={new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' })}
              onChange={(e) => e.target.value && setDate(e.target.value)} />
            <button className="mini" onClick={() => load(date)}>刷新</button>
            {loading && <span className="muted" style={{ fontSize: 11 }}>加载中…</span>}
          </>
        )}
      </div>

      {tab === 'daily' && (
        <>
          {err && <div className="empty">{err}</div>}
          {data && (
            <>
              <div className="cards" style={{ marginBottom: 10 }}>
                <div className="card">
                  <div className="k">净买总额</div>
                  <div className={`v ${(data.totals.netBuy || 0) >= 0 ? 'up' : 'down'}`} style={{ fontSize: 20 }}>
                    {data.totals.netBuy >= 0 ? '+' : ''}{data.totals.netBuy} 亿
                  </div>
                  <div className="note">{data.totals.count} 只上榜</div>
                </div>
                <div className="card wide-card">
                  <div className="k">当日最活跃游资 Top3</div>
                  <div style={{ display: 'grid', gap: 6, marginTop: 4, gridTemplateColumns: 'repeat(3, 1fr)' }}>
                    {(data.totals.topSeats || []).length ? data.totals.topSeats.map((t, i) => (
                      <div key={t.label} style={{ background: 'rgba(240,136,62,.08)', borderRadius: 6, padding: '4px 8px' }}>
                        <div style={{ fontWeight: 700, fontSize: 12, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>#{i + 1} {t.label}</div>
                        <div style={{ fontSize: 11 }} className={t.net >= 0 ? 'up' : 'down'}>{t.stocks}股 · 净{t.net >= 0 ? '买' : '卖'}{Math.abs(t.net)}亿</div>
                      </div>
                    )) : <span className="muted">暂无知名游资</span>}
                  </div>
                </div>
              </div>

              <div className="panel">
                <table className="tbl compact">
                  <thead>
                    <tr><th>股票</th><th>涨跌</th><th>席位</th><th style={{ textAlign: 'right' }}>买入</th><th style={{ textAlign: 'right' }}>净买</th><th>上榜原因 / 点评</th><th></th></tr>
                  </thead>
                  <tbody>
                    {(data.stocks || []).map((st) => {
                      const dv = devTag(st);
                      return (
                        <tr key={st.code + (st.reason || '')}>
                          <td className="name">
                            <span className="name-link" onClick={() => onOpenStock(st.code, st.name)}>{st.name}</span><small> {st.code}</small>
                            {st.resonance && <em className="yd-badge yd-severe" style={{ marginLeft: 4 }}>🤝机游</em>}
                            {dv && <em className={`yd-badge ${dv.cls}`} style={{ marginLeft: 4 }} title={ydTitle(st)}>⚠{dv.text}</em>}
                          </td>
                          <td className={`bold ${pctCls(st.pct)}`}>{st.pct != null ? fmtPct(st.pct) : '--'}</td>
                          <td><SeatTags names={st.famous || []} /></td>
                          <td style={{ textAlign: 'right' }} className="muted">{amt(st.buy)}</td>
                          <td className={`bold ${clsOf(st.netBuy)}`} style={{ textAlign: 'right' }}>{amtSigned(st.netBuy)}</td>
                          <td style={{ maxWidth: 340, fontSize: 11 }}>
                            <div className="muted" style={{ fontSize: 10 }}>{st.reason}</div>
                            {st.comment && <div style={{ marginTop: 2 }}>{st.comment}</div>}
                          </td>
                          <td><button className="mini" onClick={() => onWatch(st.code, st.name)}>+自选</button></td>
                        </tr>
                      );
                    })}
                    {!data.stocks?.length && <tr><td colSpan={7} className="empty">该日无龙虎榜数据</td></tr>}
                  </tbody>
                </table>
              </div>
            </>
          )}
          {!data && !loading && !err && <div className="empty">加载中…</div>}
        </>
      )}

      {tab === 'seats' && (
        <>
          {hot && hot.dayCount > 0 && (
            <div className="panel" style={{ marginBottom: 10 }}>
              <h3>🔥 近 {hot.dayCount} 日席位净额榜<span className="page-tag">净买 &gt;3000万 · 剔除陆股通</span></h3>
              <div className="row2">
                <table className="tbl compact">
                  <thead><tr><th>净买入 Top</th><th>净买</th><th>次数</th></tr></thead>
                  <tbody>
                    {(hot.topBuy || []).map((a) => (
                      <tr key={a.seat}><td className="name">{shortSeat(a.seat)}</td><td className="up bold">+{(a.net / 1e8).toFixed(2)}亿</td><td className="muted">{a.stocks}</td></tr>
                    ))}
                  </tbody>
                </table>
                <table className="tbl compact">
                  <thead><tr><th>净卖出 Top</th><th>净卖</th><th>次数</th></tr></thead>
                  <tbody>
                    {(hot.topSell || []).map((a) => (
                      <tr key={a.seat}><td className="name">{shortSeat(a.seat)}</td><td className="down bold">{(a.net / 1e8).toFixed(2)}亿</td><td className="muted">{a.stocks}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {seatStats && seatStats.seats.length > 0 && (
            <div className="panel">
              <h3>🎯 席位次日胜率榜<span className="page-tag">{seatStats.days} 日 · {seatStats.events} 笔回填</span></h3>
              <table className="tbl compact">
                <thead><tr><th>席位</th><th>出手</th><th>次日胜率</th><th>均收</th><th>近5次</th></tr></thead>
                <tbody>
                  {seatStats.seats.slice(0, 15).map((g) => (
                    <tr key={g.seat}>
                      <td className="name">{shortSeat(g.seat)}</td>
                      <td className="muted">{g.events}</td>
                      <td className={g.winRate >= 50 ? 'up bold' : 'down bold'}>{g.winRate}%</td>
                      <td className={g.avg >= 0 ? 'up' : 'down'}>{g.avg >= 0 ? '+' : ''}{g.avg}%</td>
                      <td className="muted" style={{ fontSize: 11 }}>{g.recent5.map((v) => (v >= 0 ? '+' : '') + v).join(' / ')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}
