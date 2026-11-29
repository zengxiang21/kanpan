import { useEffect, useState, Fragment } from 'react';
import { api } from '../lib/api.js';
import { fmtPct } from '../lib/format.js';
import CandleChart from './CandleChart.jsx';

export default function DabanPage({ onOpenStock }) {
  const [d, setD] = useState(null);
  const [structGroup, setStructGroup] = useState('flat'); // 结构闸池分组: flat / neg(连跌) / ind(行业)
  const [kline, setKline] = useState(null); // 展开某只半路信号的日K
  useEffect(() => {
    let stop = false;
    const load = () => api('daban').then((x) => { if (!stop && x) setD(x); }).catch(() => {});
    load();
    const t = setInterval(load, 15000); // 盘中 15 秒一刷
    return () => { stop = true; clearInterval(t); };
  }, []);

  if (!d) return <div className="page"><h2 className="page-title">盘中打板 · 半路抓板</h2><div className="empty">加载中…</div></div>;
  const v = d.verdict || {};
  const tag = d.inWindow ? '🔴 09:31–10:30 买入窗' : d.mode === 'intraday' ? '已过买入窗' : '盘前预演';
  return (
    <div className="page">
      <h2 className="page-title">盘中打板 · 半路抓板<span className="page-tag">{tag}</span></h2>

      <div className="panel" style={{ marginBottom: 12, borderColor: v.act === '可半路' ? 'var(--up)' : 'var(--accent)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span style={{ fontWeight: 800, fontSize: 16, color: v.act === '可半路' ? 'var(--up)' : 'var(--accent)' }}>{v.label}</span>
          <span className="muted">{v.note}</span>
        </div>
        <div className="hint" style={{ marginTop: 6 }}>
          结构闸候选池 <b>{d.structCount}</b> 只（全市场可算 {d.marketTotal}）· 移植自 ticai-daban「两层打板」：盘前结构闸筛"筹码干净"，盘中早盘追半路封板（<b>不是竞价选股</b>）。
        </div>
      </div>

      {d.emotion?.warn && (
        <div className="panel" style={{ marginBottom: 12, borderColor: 'var(--down)' }}>
          <h3>🌡️ 情绪/退潮提示</h3>
          <div className="muted">全站情绪周期：<b>{d.emotion.cycle}</b> · 决策档位 <b>{d.emotion.action}</b></div>
          <div className="hint">{d.emotion.warn}</div>
        </div>
      )}

      <div className="panel" style={{ marginBottom: 12 }}>
        <h3>⚡ 盘中半路信号（L组颠簸 / G组高开）</h3>
        {(d.signals || []).length > 0 ? (
          <table className="tbl">
            <thead><tr><th>V5</th><th>股票</th><th>现幅</th><th>信号</th><th>理由</th><th>结构(连跌/量比/炸板/行业#)</th><th>日K</th></tr></thead>
            <tbody>
              {d.signals.map((s) => (
                <Fragment key={s.code}>
                  <tr>
                    <td className="bold">{s.v5}</td>
                    <td className="name"><span className="name-link" onClick={() => onOpenStock?.(s.code, s.name)}>{s.name}</span><small>{s.code}</small></td>
                    <td className="up">{fmtPct(s.pct)}</td>
                    <td>{s.sigs.map((g) => `${g.group}组·${g.type}`).join(' / ')}</td>
                    <td className="muted" style={{ fontSize: 11 }}>{s.sigs.map((g) => g.why).join('；')}</td>
                    <td className="muted" style={{ fontSize: 11 }}>{s.neg} / {s.volr5 ?? '—'} / {s.zb} / {s.indRank ?? '—'}</td>
                    <td><button className="mini" onClick={() => setKline(kline === s.code ? null : s.code)}>{kline === s.code ? '收起' : '📈K'}</button></td>
                  </tr>
                  {kline === s.code && (
                    <tr>
                      <td colSpan={7} style={{ padding: '6px 4px', background: 'rgba(88,166,255,.06)' }}>
                        <CandleChart code={s.code} name={s.name} src={'/api/kline?code=' + s.code} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        ) : <div className="empty">{d.inWindow ? '窗口内暂无票触发 L/G 信号（结构闸池已就绪，等待拉升）' : '盘中信号在 09:31–10:30 自动激活（当前非交易窗，仅展示盘前结构闸池）'}</div>}
      </div>

      {/* 盘中实时 · 同题材 20cm/30cm 龙头（从竞价雷达拆分至此，严格对应盘中实时行情） */}
      {(d.crossBoard || []).length > 0 && (
        <div className="panel" style={{ marginBottom: 12, borderColor: 'var(--up)' }}>
          <h3>⚡ 盘中实时 · 同题材 20cm/30cm 龙头<span className="page-tag">按主线方向实时追踪高弹性龙头 · 15秒刷新</span></h3>
          {(d.crossBoard || []).map((x) => (
            <div key={x.direction} style={{ marginBottom: 8 }}>
              <div className="muted" style={{ fontSize: 11, marginBottom: 4 }}>
                <b>第{x.dirRank}强 {x.direction}</b>（{x.dirCount}只 · {x.dirTopBoard}带领 {x.dirTop || '-'}）— {x.reason}
              </div>
              <div className="us-grid">
                {x.leaders.map((l) => (
                  <button className="us-card dir-btn" key={l.code} onClick={() => onOpenStock?.(l.code, l.name)} title={`${l.board} · 点击看K线`}>
                    <div className="us-head">
                      <b>{l.name}</b>
                      <span className={`bold ${l.pct > 0 ? 'up' : l.pct < 0 ? 'down' : ''}`}>{l.pct > 0 ? '+' : ''}{l.pct}%</span>
                    </div>
                    <div className="muted" style={{ fontSize: 11 }}>
                      <em className="lb lb-high" style={{ marginRight: 4 }}>{l.board}</em>
                      {l.amountYi != null ? ` 额${l.amountYi}亿` : ''}{l.volRatio != null ? ` · 量比${l.volRatio}` : ''}{l.turnover != null ? ` · 换手${(+l.turnover).toFixed(1)}%` : ''}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="panel" style={{ marginBottom: 12 }}>
        <h3>🧱 结构闸候选池（盘前，4项≥3）<span className="page-tag">行业非前3 · 近20炸板≤1 · 昨日量比0.55–2.2 · 连跌≥3</span></h3>
        <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
          {[['flat', '按V5分'], ['neg', '按连跌天数'], ['ind', '按行业']].map(([k, lb]) => (
            <button key={k} className={`mini ${structGroup === k ? 'lb-high' : ''}`} onClick={() => setStructGroup(k)}>{lb}</button>
          ))}
        </div>
        {structGroup === 'flat' && (
          <table className="tbl compact">
            <thead><tr><th>#</th><th>代码</th><th>行业</th><th>连跌</th><th>昨日量比</th><th>近20炸板</th><th>行业排名</th><th>g_chip</th><th>日K</th></tr></thead>
            <tbody>
              {(d.structPool || []).map((s, i) => (
                <Fragment key={s.code}>
                  <tr>
                    <td className="muted">{i + 1}</td>
                    <td className="name"><span className="name-link" onClick={() => onOpenStock?.(s.code, s.code)}>{s.code}</span></td>
                    <td className="muted">{s.ind || '—'}</td>
                    <td className={s.neg >= 3 ? 'up' : ''}>{s.neg}</td>
                    <td className="muted">{s.volr5 ?? '—'}</td>
                    <td className="muted">{s.zb}</td>
                    <td className="muted">{s.indRank ?? '—'}</td>
                    <td className="bold">{s.gChip}</td>
                    <td><button className="mini" onClick={() => setKline(kline === s.code ? null : s.code)}>{kline === s.code ? '收起' : '📈K'}</button></td>
                  </tr>
                  {kline === s.code && (
                    <tr>
                      <td colSpan={9} style={{ padding: '6px 4px', background: 'rgba(88,166,255,.06)' }}>
                        <CandleChart code={s.code} name={s.code} src={'/api/kline?code=' + s.code} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        )}
        {structGroup !== 'flat' && (() => {
          const groups = {};
          for (const s of (d.structPool || [])) {
            const key = structGroup === 'neg' ? (s.neg >= 8 ? '连跌8天+' : s.neg >= 5 ? '连跌5-7天' : '连跌3-4天') : (s.ind || '其他');
            (groups[key] ||= []).push(s);
          }
          return Object.entries(groups).sort((a, b) => b[1].length - a[1].length).map(([k, arr]) => (
            <div key={k} style={{ marginBottom: 8 }}>
              <div className="k">{k}（{arr.length} 只）</div>
              <table className="tbl compact">
                <thead><tr><th>代码</th><th>行业</th><th>连跌</th><th>量比</th><th>炸板</th><th>行业#</th><th>g_chip</th></tr></thead>
                <tbody>
                  {arr.map((s) => (
                    <tr key={s.code}>
                      <td className="name"><span className="name-link" onClick={() => onOpenStock?.(s.code, s.code)}>{s.code}</span></td>
                      <td className="muted">{s.ind || '—'}</td>
                      <td className={s.neg >= 3 ? 'up' : ''}>{s.neg}</td>
                      <td className="muted">{s.volr5 ?? '—'}</td>
                      <td className="muted">{s.zb}</td>
                      <td className="muted">{s.indRank ?? '—'}</td>
                      <td className="bold">{s.gChip}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ));
        })()}
      </div>

      <div className="panel" style={{ marginBottom: 12 }}>
        <h3>📅 信号复盘 · 次日溢价<span className="page-tag">命中自动存档 → 次日回填</span></h3>
        {(d.archive || []).length ? (d.archive || []).map((a) => (
          <div key={a.date} style={{ marginBottom: 10 }}>
            <div className="k">{a.date}（{(a.picks || []).length} 只）</div>
            <table className="tbl compact">
              <thead><tr><th>股票</th><th>触发价</th><th>V5</th><th>次日开盘%</th><th>次日收盘%</th></tr></thead>
              <tbody>
                {(a.picks || []).map((p) => (
                  <tr key={p.code}>
                    <td className="name"><span className="name-link" onClick={() => onOpenStock?.(p.code, p.name)}>{p.name}</span><small>{p.code}</small></td>
                    <td className="muted">{p.price}</td>
                    <td className="muted">{p.v5}</td>
                    <td className={p.nxOpenPct != null ? (p.nxOpenPct >= 0 ? 'up' : 'down') : 'muted'}>{p.nxOpenPct != null ? fmtPct(p.nxOpenPct) : '待回填'}</td>
                    <td className={p.nxClosePct != null ? (p.nxClosePct >= 0 ? 'up' : 'down') : 'muted'}>{p.nxClosePct != null ? fmtPct(p.nxClosePct) : '待回填'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )) : <div className="empty">暂无存档（盘中信号命中后自动存档，次日回填溢价）</div>}
      </div>

      <div className="panel">
        <h3>🛡️ 风控与执行口径</h3>
        <ul style={{ lineHeight: 2, fontSize: 13, paddingLeft: 18 }}>
          <li>买入窗：{d.rules?.buyWindow}</li>
          <li>止损：{d.rules?.stop}</li>
          <li>清仓：{d.rules?.clear}</li>
          <li>仓位：{d.rules?.pos}</li>
          <li>成交假设：{d.rules?.fill}</li>
        </ul>
        <div className="hint">⚠️ 移植自开源项目 ticai-daban 的研究口径，仅供策略研究，不构成投资建议。</div>
      </div>
    </div>
  );
}
