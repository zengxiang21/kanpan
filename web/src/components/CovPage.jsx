// 可转债追击 v2：精选与竞价置顶，全榜精简，回测折叠，去除冗长脚注
import { useEffect, useState, Fragment } from 'react';
import { api } from '../lib/api.js';
import CandleChart from './CandleChart.jsx';

export default function CovPage({ onOpenStock }) {
  const [d, setD] = useState(null);
  const [bondKline, setBondKline] = useState(null);
  const [allQ, setAllQ] = useState('');
  const [allSort, setAllSort] = useState('pctDown');
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    const load = () => api('covpick').then((x) => x && !x.error && setD(x)).catch(() => {});
    load();
    const t = setInterval(load, 30_000);
    return () => clearInterval(t);
  }, []);

  const toggleK = (code, name, where) => setBondKline(bondKline?.code === code ? null : { code, name, where });
  const regime = d?.regime || {};
  const picks = d?.picks || [];
  const doubleLow = d?.doubleLow || [];
  const rColor = regime.level === 'hot' || regime.level === 'warm' ? 'var(--up)' : regime.level === 'cool' ? '#f0883e' : 'var(--muted)';

  return (
    <div className="page">
      <h2 className="page-title">
        💎 可转债追击 · 双低防守 + 正股联动
        <span className="page-tag">双低防守池 ({doubleLow.length}) + 正股T+0联动 · {d?.day || '—'}</span>
      </h2>

      <div className="v2-strip" style={{ marginBottom: 10, borderColor: rColor }}>
        <span>大盘 <b style={{ color: rColor }}>{regime.label || '加载中'}</b></span>
        <span className="muted">强势方向：{(d?.strongDirs || []).slice(0, 6).map((x) => `${x.industry}(${x.count})`).join(' · ') || '—'}</span>
        {d?.redeemRiskCount > 0 && <span className="down" style={{ fontSize: 11 }}>⚠️ 强赎预警 {d.redeemRiskCount} 只已自动过滤</span>}
      </div>

      <div className="panel" style={{ marginBottom: 10 }}>
        <h3>⚡ 正股联动追击<span className="page-tag">命中 {picks.length} 只 · 已剔除≥155元妖债与双高 · 点名看日K</span></h3>
        {picks.length === 0 ? (
          <div className="empty">{d?.day ? (d?.note || '当前无符合条件标的') : '加载中…'}</div>
        ) : (
          <table className="tbl compact">
            <thead><tr><th>#</th><th>转债</th><th>正股</th><th>债价/溢价</th><th>分</th><th>方向/首封</th><th>T+0 策略</th></tr></thead>
            <tbody>
              {picks.map((r, i) => (
                <tr key={r.bond + r.stockCode}>
                  <td className="muted">{i + 1}</td>
                  <td className="name">
                    <span className="name-link" onClick={() => toggleK(r.code, r.bond, 'picks')}><b>{r.bond}</b><small> {r.code || ''}</small></span>
                    {r.redeemRisk && <span className="down" style={{ marginLeft: 4, fontSize: 10 }}>⚠️强赎</span>}
                  </td>
                  <td className="name"><span className="name-link" onClick={() => onOpenStock?.(r.stockCode, r.stock)}>{r.stock}</span></td>
                  <td style={{ fontSize: 11 }}>
                    <b>{r.bondPrice ?? '—'}</b>
                    {r.premium != null && <span className={r.premium < 10 ? 'up' : r.premium >= 25 ? 'down' : 'muted'}> ({r.premium > 0 ? '+' : ''}{r.premium}%)</span>}
                  </td>
                  <td className="bold" style={{ color: r.score >= 80 ? 'var(--up)' : r.score >= 60 ? '#f0883e' : 'var(--muted)' }}>{r.score}</td>
                  <td className="muted" style={{ fontSize: 11 }}>{r.direction} · {r.firstSeal || '—'}</td>
                  <td style={{ fontSize: 11 }}>{r.t0Action || (r.reasons || []).join('；')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {bondKline?.where === 'picks' && (
        <div className="panel" style={{ marginBottom: 10, borderColor: 'rgba(88,166,255,.5)' }}>
          <h3>📈 {bondKline.name} 日K<span className="flex-sp" /><button className="mini" onClick={() => setBondKline(null)}>收起</button></h3>
          <CandleChart code={bondKline.code} name={bondKline.name} src={'/api/bond/kline?code=' + bondKline.code} />
        </div>
      )}

      {doubleLow.length > 0 && (
        <div className="panel" style={{ marginBottom: 10, borderColor: 'rgba(63,185,80,.4)' }}>
          <h3>🛡 双低防守池 Top{doubleLow.length}<span className="page-tag">债价95~130 · 双低值≤140 · 成交≥1000万 · 剔除强赎预警</span></h3>
          <table className="tbl compact">
            <thead><tr><th>#</th><th>转债</th><th>正股</th><th>债价</th><th>溢价率</th><th>双低值</th><th>涨幅</th><th>成交(亿)</th></tr></thead>
            <tbody>
              {doubleLow.map((x, i) => (
                <Fragment key={x.code}>
                  <tr>
                    <td className="muted">{i + 1}</td>
                    <td className="name">
                      <span className="name-link" onClick={() => toggleK(x.code, x.name, 'dl')}>
                        <b>{x.name}</b><small> {x.code}</small>{bondKline?.code === x.code && bondKline?.where === 'dl' ? ' ▾' : ' ▸'}
                      </span>
                    </td>
                    <td className="name">
                      {x.stockCode ? <span className="name-link" onClick={() => onOpenStock?.(x.stockCode, x.stockName || x.stockCode)}>{x.stockName || x.stockCode}</span> : '—'}
                    </td>
                    <td className="bold">{x.price}</td>
                    <td className={x.premium <= 10 ? 'up' : 'muted'}>{x.premium != null ? `${x.premium}%` : '—'}</td>
                    <td className="bold" style={{ color: x.doubleLow <= 125 ? 'var(--up)' : '#f0883e' }}>{x.doubleLow}</td>
                    <td className={(x.pct ?? 0) >= 0 ? 'up' : 'down'}>{x.pct != null ? `${x.pct >= 0 ? '+' : ''}${x.pct.toFixed(2)}%` : '—'}</td>
                    <td className="muted">{x.amountYi ?? '—'}</td>
                  </tr>
                  {bondKline?.where === 'dl' && bondKline.code === x.code && (
                    <tr><td colSpan={8} style={{ padding: '6px 4px', background: 'rgba(88,166,255,.06)' }}><CandleChart code={x.code} name={x.name} src={'/api/bond/kline?code=' + x.code} /></td></tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {d?.covAuction?.rows?.length > 0 && (
        <div className="panel" style={{ marginBottom: 10, borderColor: 'rgba(88,166,255,.5)' }}>
          <h3>🎯 转债竞价套利 Top3<span className="page-tag">9:25 定稿 · 温和高开 + 放量</span></h3>
          <table className="tbl compact">
            <thead><tr><th>#</th><th>转债</th><th>竞价</th><th>现价</th><th>成交(亿)</th><th>预案</th></tr></thead>
            <tbody>
              {d.covAuction.rows.map((r) => (
                <tr key={r.code}>
                  <td className="muted">{r.rank}</td>
                  <td className="name"><span className="name-link" onClick={() => toggleK(r.code, r.name, 'auction')}><b>{r.name}</b><small> {r.code}</small></span></td>
                  <td className="up bold">+{r.pct}%</td>
                  <td className="bold">{r.price}</td>
                  <td className="muted">{r.amountYi ?? '—'}</td>
                  <td style={{ fontSize: 11 }}>{r.plan}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {bondKline?.where === 'auction' && (
        <div className="panel" style={{ marginBottom: 10, borderColor: 'rgba(88,166,255,.5)' }}>
          <h3>📈 {bondKline.name} 日K<span className="flex-sp" /><button className="mini" onClick={() => setBondKline(null)}>收起</button></h3>
          <CandleChart code={bondKline.code} name={bondKline.name} src={'/api/bond/kline?code=' + bondKline.code} />
        </div>
      )}

      <div className="panel" style={{ marginBottom: 10 }}>
        <h3>📊 全部转债<span className="page-tag">{(d?.allRank || []).length} 只 · 含实时溢价/双低值/强赎标记 · 点名展开日K</span></h3>
        <div className="toolbar" style={{ gap: 6, marginBottom: 8 }}>
          <input className="date-select" style={{ flex: 1, minWidth: 120 }} placeholder="搜索名称/代码" value={allQ} onChange={(e) => setAllQ(e.target.value)} />
          <button className={`mini ${allSort === 'doubleLow' ? 'active-mini' : ''}`} onClick={() => setAllSort('doubleLow')}>双低↑</button>
          <button className={`mini ${allSort.startsWith('pct') ? 'active-mini' : ''}`} onClick={() => setAllSort(allSort === 'pctDown' ? 'pctUp' : 'pctDown')}>涨幅{allSort === 'pctUp' ? '↑' : '↓'}</button>
          <button className={`mini ${allSort.startsWith('amount') ? 'active-mini' : ''}`} onClick={() => setAllSort(allSort === 'amount' ? 'amountUp' : 'amount')}>成交额{allSort === 'amountUp' ? '↑' : '↓'}</button>
        </div>
        <table className="tbl compact">
          <thead><tr><th>#</th><th>转债</th><th>现价</th><th>涨幅</th><th>溢价率</th><th>双低</th><th>成交(亿)</th></tr></thead>
          <tbody>
            {(() => {
              let rows = (d?.allRank || []).slice();
              if (allQ.trim()) {
                const k = allQ.trim().toLowerCase();
                rows = rows.filter((x) => (x.name || '').toLowerCase().includes(k) || (x.code || '').includes(k) || (x.stockName || '').toLowerCase().includes(k));
              }
              if (allSort === 'doubleLow') rows.sort((a, b) => (a.doubleLow ?? 9999) - (b.doubleLow ?? 9999));
              if (allSort === 'pctDown') rows.sort((a, b) => (b.pct ?? -99) - (a.pct ?? -99));
              if (allSort === 'pctUp') rows.sort((a, b) => (a.pct ?? -99) - (b.pct ?? -99));
              if (allSort === 'amount') rows.sort((a, b) => (b.amountYi || 0) - (a.amountYi || 0));
              if (allSort === 'amountUp') rows.sort((a, b) => (a.amountYi || 0) - (b.amountYi || 0));
              const limit = allQ.trim() || showAll ? 150 : 30;
              const shown = rows.slice(0, limit);
              if (!shown.length) return <tr><td colSpan={7} className="empty">{d?.allRank ? '无匹配' : '加载中…'}</td></tr>;
              return shown.map((x, i) => (
                <Fragment key={x.code}>
                  <tr className={(x.pct ?? 0) >= 10 ? 'row-up' : ''}>
                    <td className="muted">{i + 1}</td>
                    <td className="name">
                      <span className="name-link" onClick={() => toggleK(x.code, x.name, 'all')}>
                        <b>{x.name}</b><small> {x.code}</small>{bondKline?.code === x.code && bondKline?.where === 'all' ? ' ▾' : ' ▸'}
                      </span>
                      {x.redeemRisk && <span className="down" style={{ marginLeft: 4, fontSize: 10 }} title="债价≥130且转股价值≥130，存在强赎风险">⚠️强赎</span>}
                    </td>
                    <td className="bold">{x.price}</td>
                    <td className={(x.pct ?? 0) >= 0 ? 'up bold' : 'down bold'}>{x.pct != null ? `${x.pct >= 0 ? '+' : ''}${x.pct.toFixed(2)}%` : '—'}</td>
                    <td className={x.premium != null && x.premium < 10 ? 'up' : x.premium >= 30 ? 'down' : 'muted'}>{x.premium != null ? `${x.premium}%` : '—'}</td>
                    <td className="bold" style={{ color: x.doubleLow != null && x.doubleLow <= 130 ? 'var(--up)' : x.doubleLow >= 165 ? 'var(--down)' : undefined }}>{x.doubleLow ?? '—'}</td>
                    <td className="muted">{x.amountYi ?? '—'}</td>
                  </tr>
                  {bondKline?.where === 'all' && bondKline.code === x.code && (
                    <tr><td colSpan={7} style={{ padding: '6px 4px', background: 'rgba(88,166,255,.06)' }}><CandleChart code={x.code} name={x.name} src={'/api/bond/kline?code=' + x.code} /></td></tr>
                  )}
                </Fragment>
              ));
            })()}
          </tbody>
        </table>
        {!allQ.trim() && (d?.allRank || []).length > 30 && (
          <div style={{ textAlign: 'center', marginTop: 6 }}>
            <button className="mini" onClick={() => setShowAll((v) => !v)}>{showAll ? '▲ 收起' : `▼ 展开更多（共 ${(d?.allRank || []).length} 只）`}</button>
          </div>
        )}
      </div>

      {d?.backtest && ((d.backtest.days || 0) > 0 || (d.backtest.bondN || 0) > 0) && (
        <details className="panel v2-fold">
          <summary>📈 追击回测（存档 {d.backtest.days ?? 0} 天 · 转债高开率 {d.backtest.bondGapRate ?? '—'}%）</summary>
          <div className="cards" style={{ marginTop: 8 }}>
            <div className="card"><div className="k">正股次日高开</div><div className="v">{d.backtest.gapRate != null ? d.backtest.gapRate + '%' : '—'}</div><div className="note">均开 {d.backtest.avgGap ?? '—'}% · {d.backtest.n ?? 0}笔</div></div>
            <div className="card"><div className="k">正股冲高≥5%</div><div className="v">{d.backtest.max5Rate != null ? d.backtest.max5Rate + '%' : '—'}</div><div className="note">触板 {d.backtest.limitRate ?? '—'}%</div></div>
            <div className="card"><div className="k">转债次日高开</div><div className="v">{d.backtest.bondGapRate != null ? d.backtest.bondGapRate + '%' : '—'}</div><div className="note">均开 {d.backtest.bondAvgGap ?? '—'}% · {d.backtest.bondN ?? 0}笔</div></div>
            <div className="card"><div className="k">转债冲高≥5%</div><div className="v">{d.backtest.bondMax5Rate != null ? d.backtest.bondMax5Rate + '%' : '—'}</div><div className="note">均收 {d.backtest.bondAvgRet != null ? `${d.backtest.bondAvgRet > 0 ? '+' : ''}${d.backtest.bondAvgRet}%` : '—'}</div></div>
          </div>
        </details>
      )}
    </div>
  );
}
