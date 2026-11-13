// 可转债追击：大盘强势方向里「快速涨停」的正股 → 推其对应转债（T+0 当日可回转）
import { useEffect, useState, Fragment } from 'react';
import { api } from '../lib/api.js';
import CandleChart from './CandleChart.jsx';

export default function CovPage({ onOpenStock }) {
  const [d, setD] = useState(null);
  const [bondKline, setBondKline] = useState(null); // {code, name, where} → 在对应表下方展开该转债日K
  const [allQ, setAllQ] = useState('');
  const [allSort, setAllSort] = useState('pctDown');
  useEffect(() => {
    const load = () => api('covpick').then((x) => x && !x.error && setD(x)).catch(() => {});
    load();
    const t = setInterval(load, 30000);
    return () => clearInterval(t);
  }, []);
  const toggleK = (code, name, where) => setBondKline(bondKline && bondKline.code === code ? null : { code, name, where });
  const regime = d?.regime || {};
  const picks = d?.picks || [];
  const rColor = regime.level === 'hot' || regime.level === 'warm' ? 'var(--up)' : regime.level === 'cool' ? '#f0883e' : 'var(--muted)';
  return (
    <div className="page">
      <h2 className="page-title">
        💎 可转债追击
        <span className="page-tag">强势方向 · 正股快速涨停 → 对应转债 T+0 · 数据日 {d?.day || '—'}</span>
        <label className="auto-label">每30秒自动刷新</label>
      </h2>
      <div className="panel" style={{ marginBottom: 12, borderColor: rColor }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
          <div>
            <div style={{ fontSize: 10, color: 'var(--muted)' }}>大盘档位</div>
            <div style={{ fontSize: 20, fontWeight: 800, color: rColor }}>{regime.label || '加载中'}</div>
          </div>
          <div style={{ flex: 1, minWidth: 220 }}>
            <div style={{ fontSize: 12, fontWeight: 700 }}>今日强势方向（涨停家数）</div>
            <div style={{ fontSize: 11, color: 'var(--muted)' }}>{(d?.strongDirs || []).slice(0, 6).map((x) => `${x.industry} ${x.count}`).join(' · ') || '—'}</div>
          </div>
        </div>
      </div>
      <div className="panel" style={{ marginBottom: 12 }}>
        <h3>💎 可转债候选<span className="page-tag">正股强势方向快速涨停 → 推转债 · 命中 {picks.length} 只</span></h3>
        {picks.length === 0 ? (
          <div className="empty">{d?.day ? (d?.note || '当前无符合条件标的') : '加载中…'}</div>
        ) : (
          <table className="tbl compact">
            <thead><tr><th>#</th><th>转债</th><th>正股</th><th>评分</th><th>方向</th><th>首封</th><th>封单(亿)</th><th>炸板</th><th>理由</th></tr></thead>
            <tbody>
              {picks.map((r, i) => (
                <tr key={r.bond + r.stockCode}>
                  <td className="muted">{i + 1}</td>
                  <td className="name">
                    <span className="name-link" onClick={() => toggleK(r.code, r.bond, 'picks')} title="点击展开/收起该转债日K线">
                      <b>{r.bond}</b>{r.code ? <small> {r.code}</small> : null}
                    </span>
                    <div className="muted" style={{ fontSize: 10 }}>T+0 当日可回转 · 点名看K线</div>
                  </td>
                  <td className="name"><span className="name-link" onClick={() => onOpenStock?.(r.stockCode, r.stock)}>{r.stock}</span><small>{r.stockCode}</small></td>
                  <td className="bold" style={{ color: r.score >= 80 ? 'var(--up)' : r.score >= 60 ? '#f0883e' : 'var(--muted)' }}>{r.score}</td>
                  <td className="muted" style={{ fontSize: 11 }}>{r.direction}({r.dirCount}家)</td>
                  <td className="muted">{r.firstSeal || '—'}</td>
                  <td className="muted">{r.sealFundYi ?? '—'}</td>
                  <td className="muted">{r.zhaCount || 0}</td>
                  <td style={{ fontSize: 11 }}>{(r.reasons || []).join('；')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <div className="hint" style={{ fontSize: 10 }}>{d?.note}</div>
      </div>
      {/* 追击回测（2026-11-13 补全展示：正股=历史库 · 转债=新浪日K T+0 真实表现） */}
      {d?.backtest && ((d.backtest.days || 0) > 0 || (d.backtest.bondN || 0) > 0) && (
        <div className="panel" style={{ marginBottom: 12 }}>
          <h3>📈 追击回测<span className="page-tag">每日存档 → 次日回填 · 存档 {d.backtest.days ?? 0} 天</span></h3>
          <div className="cards">
            <div className="card"><div className="k">正股 · 次日高开率</div><div className="v">{d.backtest.gapRate != null ? d.backtest.gapRate + '%' : '—'}</div><div className="note">均开 {d.backtest.avgGap ?? '—'}% · 样本 {d.backtest.n ?? 0}</div></div>
            <div className="card"><div className="k">正股 · 次日冲高≥5%</div><div className="v">{d.backtest.max5Rate != null ? d.backtest.max5Rate + '%' : '—'}</div><div className="note">涨停触及 {d.backtest.limitRate ?? '—'}%</div></div>
            <div className="card"><div className="k">转债 · 次日高开率</div><div className="v">{d.backtest.bondGapRate != null ? d.backtest.bondGapRate + '%' : '—'}</div><div className="note">均开 {d.backtest.bondAvgGap ?? '—'}% · 样本 {d.backtest.bondN ?? 0}</div></div>
            <div className="card"><div className="k">转债 · 次日冲高≥5%</div><div className="v">{d.backtest.bondMax5Rate != null ? d.backtest.bondMax5Rate + '%' : '—'}</div><div className="note">次日均收 {d.backtest.bondAvgRet != null ? (d.backtest.bondAvgRet > 0 ? '+' : '') + d.backtest.bondAvgRet + '%' : '—'}</div></div>
          </div>
          <div className="hint" style={{ fontSize: 10 }}>正股口径=本地历史库日K；转债口径=新浪转债日K（T+0 品种当日可了结，次日收益仅作追高参考）。样本随存档积累，历史不代表未来，不构成投资建议。</div>
        </div>
      )}
      {bondKline?.where === 'picks' && (
        <div className="panel" style={{ marginBottom: 12, borderColor: 'rgba(88,166,255,.5)' }}>
          <h3>📈 {bondKline.name} 日K<span className="page-tag">新浪通道 · 转债 T+0</span><span className="flex-sp" /><button className="mini" onClick={() => setBondKline(null)}>收起</button></h3>
          <CandleChart code={bondKline.code} name={bondKline.name} src={'/api/bond/kline?code=' + bondKline.code} />
        </div>
      )}

      {/* 竞价套利 Top3（9:25 竞价定稿价排序） */}
      {d?.covAuction && (d.covAuction.rows || []).length > 0 && (
        <div className="panel" style={{ marginBottom: 12, borderColor: 'rgba(88,166,255,.5)' }}>
          <h3>🎯 转债竞价套利 Top3<span className="page-tag">9:25 竞价定稿价 · 温和高开+成交额排序</span></h3>
          <table className="tbl compact">
            <thead><tr><th>#</th><th>转债</th><th>竞价涨幅</th><th>现价</th><th>成交额(亿)</th><th>预案</th></tr></thead>
            <tbody>
              {d.covAuction.rows.map((r) => (
                <tr key={r.code}>
                  <td className="muted">{r.rank}</td>
                  <td className="name">
                    <span className="name-link" onClick={() => toggleK(r.code, r.name, 'auction')}>
                      <b>{r.name}</b><small> {r.code}</small>
                    </span>
                  </td>
                  <td className="up bold">+{r.pct}%</td>
                  <td className="bold">{r.price}</td>
                  <td className="muted">{r.amountYi ?? '—'}</td>
                  <td style={{ fontSize: 11 }}>{r.plan}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="hint" style={{ fontSize: 10 }}>9:25 竞价定稿价排序（温和高开 0.5~8% + 成交额≥3000万）· T+0 品种当日可回转 · 明日预案照分时执行</div>
        </div>
      )}
      {bondKline?.where === 'auction' && (
        <div className="panel" style={{ marginBottom: 12, borderColor: 'rgba(88,166,255,.5)' }}>
          <h3>📈 {bondKline.name} 日K<span className="page-tag">新浪通道 · 点名收起</span><span className="flex-sp" /><button className="mini" onClick={() => setBondKline(null)}>收起</button></h3>
          <CandleChart code={bondKline.code} name={bondKline.name} src={'/api/bond/kline?code=' + bondKline.code} />
        </div>
      )}

      {/* 全部转债涨幅榜 */}
      <div className="panel" style={{ marginBottom: 12 }}>
        <h3>📊 全部转债涨幅排行<span className="page-tag">{(d?.allRank || []).length} 只 · 点名看K线 · 30秒刷新</span></h3>
        <div className="toolbar" style={{ flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
          <input className="date-select" style={{ flex: 1, minWidth: 120 }} placeholder="搜索名称/代码" value={allQ} onChange={(ev) => setAllQ(ev.target.value)} />
        </div>
        <table className="tbl compact">
          <thead><tr><th>#</th><th>转债</th><th>现价</th><th style={{ cursor: 'pointer' }} title="点击按涨幅排序" onClick={() => setAllSort(allSort === 'pctDown' ? 'pctUp' : 'pctDown')}>涨幅{allSort === 'pctUp' ? ' ↑' : ' ↓'}</th><th style={{ cursor: 'pointer' }} title="点击按成交额排序" onClick={() => setAllSort(allSort === 'amount' ? 'amountUp' : 'amount')}>成交额(亿){allSort === 'amountUp' ? ' ↑' : allSort === 'amount' ? ' ↓' : ''}</th></tr></thead>
          <tbody>
            {(() => {
              let rows = (d?.allRank || []).slice();
              if (allQ.trim()) {
                const k = allQ.trim().toLowerCase();
                rows = rows.filter((x) => (x.name || '').toLowerCase().includes(k) || (x.code || '').includes(k));
              }
              if (allSort === 'pctDown') rows = rows.slice().sort((a, b) => (b.pct ?? -99) - (a.pct ?? -99));
              if (allSort === 'pctUp') rows = rows.slice().sort((a, b) => (a.pct ?? -99) - (b.pct ?? -99));
              if (allSort === 'amount') rows = rows.slice().sort((a, b) => (b.amountYi || 0) - (a.amountYi || 0));
              if (allSort === 'amountUp') rows = rows.slice().sort((a, b) => (a.amountYi || 0) - (b.amountYi || 0));
              const shown = rows.slice(0, 150);
              if (shown.length === 0) return <tr><td colSpan={5} className="empty">{d?.allRank ? '无匹配' : '转债行情数据源维护中（盘后/白天自动恢复）'}</td></tr>;
              return shown.map((x, i) => (
                <Fragment key={x.code}>
                  <tr className={(x.pct ?? 0) >= 10 ? 'row-up' : ''}>
                    <td className="muted">{i + 1}</td>
                    <td className="name">
                      <span className="name-link" onClick={() => toggleK(x.code, x.name, 'all')} title="点击展开/收起该转债日K">
                        <b>{x.name}</b><small> {x.code}</small>{bondKline?.code === x.code ? ' ▾' : ' ▸'}
                      </span>
                    </td>
                    <td className="bold">{x.price}</td>
                    <td className={(x.pct ?? 0) >= 0 ? 'up bold' : 'down bold'} style={{ fontSize: 13 }}>{x.pct != null ? (x.pct >= 0 ? '+' : '') + x.pct.toFixed(2) + '%' : '—'}</td>
                    <td className="muted" style={{ fontSize: 11 }}>{x.amountYi ?? '—'}</td>
                  </tr>
                  {bondKline?.where === 'all' && bondKline.code === x.code && (
                    <tr>
                      <td colSpan={5} style={{ padding: '6px 4px', background: 'rgba(88,166,255,.06)' }}>
                        <CandleChart code={x.code} name={x.name} src={'/api/bond/kline?code=' + x.code} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              ));
            })()}
          </tbody>
        </table>
        {(d?.allRank || []).length > 150 && <div className="hint" style={{ fontSize: 10 }}>仅显示前 150 只，搜索可精确定位</div>}
      </div>

      <div className="hint" style={{ fontSize: 11, borderLeft: '3px solid var(--border)', padding: '6px 10px' }}>
        💡 只推「covmap.js 建表内」的正股对应转债。想监控更多转债，按 正股代码→转债 加进 server/src/covmap.js 即可。转债 T+0、有涨跌幅限制与溢价风险，注意正股封单变化。点转债名展开日K线。
      </div>
    </div>
  );
}
