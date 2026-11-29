// LOF 套利 v3：对齐集思录实战口径（实时锚定估算溢价 + 东财真实单日限额 + 拖拉机一拖六收益测算 + 大额套利池）
import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';

const GATE_LABELS = { prem: '溢价<2%', sgzt: '暂停申购', amt: '成交<2千万', nav: '净值滞后' };

function GateBadge({ gates, isTractor }) {
  if (isTractor) return <em className="yd-badge yd-warn">🚜 拖拉机可套</em>;
  const fail = Object.entries(gates || {}).filter(([, v]) => !v);
  if (!fail.length) return <em className="yd-badge yd-severe">✓ 四关全过</em>;
  return (
    <span style={{ fontSize: 10 }}>
      {fail.map(([k]) => <em key={k} className="yd-badge" style={{ background: 'rgba(248,81,73,.15)', color: '#f85152', marginRight: 3 }}>✗{GATE_LABELS[k] || k}</em>)}
    </span>
  );
}

export default function LofPage({ onOpenStock }) {
  const [d, setD] = useState(null);
  const [q, setQ] = useState('');
  const [sort, setSort] = useState('prem');
  const [onlyOk, setOnlyOk] = useState(false);
  const [onlyOpen, setOnlyOpen] = useState(false);
  const [onlyWatch, setOnlyWatch] = useState(false);
  const [watch, setWatch] = useState(() => { try { return JSON.parse(localStorage.getItem('lof-watch') || '[]'); } catch { return []; } });

  const toggleWatch = (code) => {
    setWatch((w) => {
      const next = w.includes(code) ? w.filter((x) => x !== code) : [...w, code];
      try { localStorage.setItem('lof-watch', JSON.stringify(next)); } catch {}
      return next;
    });
  };

  useEffect(() => {
    const load = () => api('lofmon').then((x) => x && !x.error && setD(x)).catch(() => {});
    load();
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, []);

  let rows = d?.rows || [];
  if (q.trim()) {
    const k = q.trim().toLowerCase();
    rows = rows.filter((r) => (r.name || '').toLowerCase().includes(k) || r.code.includes(k));
  }
  if (onlyOk) rows = rows.filter((r) => r.ok || r.isTractor);
  if (onlyOpen) rows = rows.filter((r) => r.gates?.sgzt);
  if (onlyWatch) rows = rows.filter((r) => watch.includes(r.code));
  if (sort === 'prem') rows = [...rows].sort((a, b) => (b.prem ?? -99) - (a.prem ?? -99));
  if (sort === 'amount') rows = [...rows].sort((a, b) => (b.amountYi || 0) - (a.amountYi || 0));
  if (sort === 'share') rows = [...rows].sort((a, b) => (b.shareChg ?? -99) - (a.shareChg ?? -99));

  const th = d?.thresholds || {};
  const bt = d?.backtest;
  const tractorPool = d?.tractorPool || [];
  const largePool = d?.largePool || [];
  const lockedHigh = d?.lockedHigh || [];
  const dueToday = d?.dueToday || [];

  return (
    <div className="page">
      <h2 className="page-title">
        🧃 LOF 套利
        <span className="page-tag">15:00前场内申购 → T+2 开盘卖 · 实时限额+穿透估值 · {d?.day || '—'}</span>
      </h2>

      {/* ⓪ 今日 T+2 到账待卖提醒 */}
      {dueToday.length > 0 && (
        <div className="panel" style={{ marginBottom: 10, borderColor: 'var(--up)' }}>
          <b>⏰ 今日 T+2 份额到账待卖（建议 9:25 集合竞价兑现）：</b>
          {dueToday.map((r) => (
            <span key={r.code} style={{ marginLeft: 10 }}>
              <span className="name-link bold" onClick={() => onOpenStock?.(r.code, r.name)}>{r.name}</span>
              <small className="muted"> ({r.entryDay?.slice(4, 6)}/{r.entryDay?.slice(6, 8)} 申购 · 溢价 {r.prem}%)</small>
            </span>
          ))}
        </div>
      )}

      {/* ① 限购拖拉机池（小额高溢价 · 套利盘少溢价稳 · 算好单户/一拖六预估利润） */}
      <div className="panel" style={{ marginBottom: 10, borderColor: tractorPool.length ? '#f0883e' : undefined }}>
        <h3>🚜 限购拖拉机套利池<span className="page-tag">限额 ≤2000元 · 净溢价 ≥1.8% · 深市支持一拖六</span></h3>
        {tractorPool.length === 0 ? (
          <div className="muted" style={{ fontSize: 12 }}>当前无满足条件的限购拖拉机套利标的（高溢价热门 QDII 多为暂停申购）</div>
        ) : (
          <div className="v2-pick-grid">
            {tractorPool.map((r) => (
              <div key={r.code} className="v2-pick-card" style={{ borderColor: r.netPrem >= 4 ? 'var(--up)' : undefined }}>
                <div className="v2-pick-head">
                  <span className="name-link bold" onClick={() => onOpenStock?.(r.code, r.name)}>{r.name}</span>
                  <small className="muted">{r.code} · {r.cat}</small>
                  <span className="lb lb-warn">{r.limitText}</span>
                  <span className="flex-sp" />
                  <b className="up">净溢价 +{r.netPrem}%</b>
                </div>
                <div className="v2-pick-meta">
                  <span>现价 <b>{r.price}</b></span>
                  <span>单户估赚 <b className="up">¥{r.singleProfitYuan}</b></span>
                  <span>{r.mkt === 'sz' ? '一拖六(6户)' : '沪市(单户)'}估赚 <b className="up">¥{r.tractor6ProfitYuan}</b></span>
                  <span className="muted">费率 {r.totalFeePct}%</span>
                  {r.estAnchor && <span className="muted">锚 {r.estAnchor}</span>}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* ② 大额可套利池（四关全过 · 成交≥2000万） */}
      <div className="panel" style={{ marginBottom: 10, borderColor: largePool.length ? 'var(--up)' : undefined }}>
        <h3>💰 大额可套利精选<span className="page-tag">溢价 ≥2% · 开放申购 · 成交 ≥2000万 · {largePool.length} 只</span></h3>
        {largePool.length === 0 ? (
          <div className="v2-strip">
            <span>当前无符合大额四关门槛的 LOF</span>
            {lockedHigh.length > 0 && (
              <span className="muted"> · 关门高溢价（暂停申购）：{lockedHigh.slice(0, 4).map((x) => `${x.name}(+${x.prem}%)`).join('、')}</span>
            )}
          </div>
        ) : (
          <div className="v2-pick-grid">
            {largePool.map((r, i) => (
              <div key={r.code} className="v2-pick-card" style={{ borderColor: i === 0 ? 'var(--up)' : undefined }}>
                <div className="v2-pick-head">
                  <b>{i === 0 ? '🥇' : i === 1 ? '🥈' : '🥉'} <span className="name-link" onClick={() => onOpenStock?.(r.code, r.name)}>{r.name}</span></b>
                  <small className="muted">{r.code} · {r.cat}</small>
                  <span className="lb">{r.limitText}</span>
                  <span className="flex-sp" />
                  <b className="up">溢价 +{r.prem}%</b>
                  <small className="muted">净估 +{r.netPrem}%</small>
                </div>
                <div className="v2-pick-meta">
                  <span>现价 <b>{r.price}</b></span>
                  <span>成交 <b>{r.amountYi}亿</b></span>
                  <span className={r.shareChg > (th.shareCrowd || 5) ? 'down bold' : 'muted'}>
                    份额Δ {r.shareChg != null ? `${r.shareChg > 0 ? '+' : ''}${r.shareChg}%` : '—'}
                  </span>
                  <span className="muted">费率 {r.totalFeePct}%</span>
                  {r.estAnchor && <span className="muted">锚 {r.estAnchor}</span>}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* ③ 全市场 LOF 溢价全景表 */}
      <div className="panel" style={{ marginBottom: 10 }}>
        <h3>📊 全市场 LOF 溢价全景<span className="page-tag">覆盖 {d?.quotesCount || 0} 只 · 可套利 {tractorPool.length + largePool.length} 只</span></h3>
        <div className="toolbar" style={{ flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
          <input className="date-select" style={{ flex: 1, minWidth: 120 }} placeholder="搜索名称/代码" value={q} onChange={(e) => setQ(e.target.value)} />
          <button className={`mini ${sort === 'prem' ? 'active-mini' : ''}`} onClick={() => setSort('prem')}>溢价↓</button>
          <button className={`mini ${sort === 'amount' ? 'active-mini' : ''}`} onClick={() => setSort('amount')}>成交额↓</button>
          <button className={`mini ${sort === 'share' ? 'active-mini' : ''}`} onClick={() => setSort('share')}>份额Δ↓</button>
          <button className={`mini ${onlyOpen ? 'active-mini' : ''}`} onClick={() => setOnlyOpen(!onlyOpen)}>仅开放</button>
          <button className={`mini ${onlyOk ? 'active-mini' : ''}`} onClick={() => setOnlyOk(!onlyOk)}>可套利</button>
          <button className={`mini ${onlyWatch ? 'active-mini' : ''}`} onClick={() => setOnlyWatch(!onlyWatch)}>自选({watch.length})</button>
        </div>
        <div className="usd-table-wrap">
          <table className="tbl compact">
            <thead>
              <tr><th style={{ width: 22 }}>☆</th><th>LOF</th><th>现价/涨跌</th><th>成交(亿)</th><th>净值/估算</th><th>溢价(净)</th><th>限额/申购</th><th>份额Δ</th><th>状态</th></tr>
            </thead>
            <tbody>
              {rows.slice(0, 100).map((r) => (
                <tr key={r.code} className={r.ok || r.isTractor ? 'row-up' : ''}>
                  <td><span className="name-link" style={{ color: watch.includes(r.code) ? '#f7a354' : 'var(--muted)' }} onClick={() => toggleWatch(r.code)}>{watch.includes(r.code) ? '★' : '☆'}</span></td>
                  <td className="name">
                    <span className="name-link" onClick={() => onOpenStock?.(r.code, r.name)}><b>{r.name}</b></span>
                    <small> {r.code}</small>
                    {r.cat === 'QDII/商品' && <em className="yd-badge yd-warn" style={{ fontSize: 9, marginLeft: 3 }}>QDII</em>}
                  </td>
                  <td>
                    <b>{r.price}</b>{' '}
                    <span className={(r.pct ?? 0) >= 0 ? 'up' : 'down'} style={{ fontSize: 11 }}>
                      {r.pct != null ? `${r.pct >= 0 ? '+' : ''}${r.pct.toFixed(1)}%` : ''}
                    </span>
                  </td>
                  <td className="muted">{r.amountYi ?? '—'}</td>
                  <td className="muted" style={{ fontSize: 11 }}>
                    {r.estNav ? (
                      <span title={`T-1官方净值 ${r.nav}（${r.navDate}）· 按 ${r.estAnchor} 锚定估算`}>
                        <b>{r.estNav}</b> <small>估</small>
                      </span>
                    ) : (
                      <span>{r.nav ?? '—'}{r.navLag > 0 ? <small>(-{r.navLag}d)</small> : null}</span>
                    )}
                  </td>
                  <td className={(r.prem ?? 0) >= (th.premMin || 2) ? 'up bold' : (r.prem ?? 0) <= -1 ? 'down' : ''}>
                    {r.prem != null ? `${r.prem >= 0 ? '+' : ''}${r.prem.toFixed(2)}%` : '—'}
                    {r.netPrem != null && r.prem >= 2 && <small className="muted"> (净{r.netPrem}%)</small>}
                  </td>
                  <td style={{ fontSize: 11 }} className={(r.sgzt || '').includes('暂停') && (r.prem ?? 0) >= 5 ? 'down bold' : r.maxSgYuan && r.maxSgYuan <= 1000 ? 'warn bold' : 'muted'}>
                    {r.limitText}
                  </td>
                  <td className={r.shareChg > (th.shareCrowd || 5) ? 'down bold' : 'muted'} style={{ fontSize: 11 }}>
                    {r.shareChg != null ? `${r.shareChg > 0 ? '+' : ''}${r.shareChg}%` : '—'}
                  </td>
                  <td><GateBadge gates={r.gates} isTractor={r.isTractor} /></td>
                </tr>
              ))}
              {rows.length === 0 && <tr><td colSpan={9} className="empty">加载中或无匹配</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      {/* ④ 回测与实战说明（折叠） */}
      {bt && (bt.days || 0) > 0 && (
        <details className="panel v2-fold" style={{ marginBottom: 8 }}>
          <summary>📈 T+2 信号回测（存档 {bt.days} 天 · 胜率 {bt.winRate ?? '—'}% · 均净收 {bt.avgNet != null ? `${bt.avgNet > 0 ? '+' : ''}${bt.avgNet}%` : '—'}）</summary>
          <div className="cards" style={{ marginTop: 8 }}>
            <div className="card"><div className="k">T+2 胜率</div><div className="v">{bt.winRate != null ? bt.winRate + '%' : '—'}</div><div className="note">{bt.n}笔 · 均净{bt.avgNet > 0 ? '+' : ''}{bt.avgNet}%</div></div>
            <div className="card"><div className="k">T+2 冲高≥5%</div><div className="v">{bt.high5Rate != null ? bt.high5Rate + '%' : '—'}</div><div className="note">毛利均 {bt.avgGross ?? '—'}%</div></div>
            {bt.best && <div className="card"><div className="k">最佳单笔</div><div className="v up">+{bt.best.net}%</div><div className="note">{bt.best.name} ({bt.best.day})</div></div>}
          </div>
        </details>
      )}

      <details className="panel v2-fold">
        <summary>🧪 实战套利规则说明（拖拉机 vs 大额套利）</summary>
        <table className="tbl compact" style={{ marginTop: 6 }}>
          <thead><tr><th>玩法</th><th>核心条件</th><th>风控要点</th></tr></thead>
          <tbody>
            <tr><td className="name">🚜 限购拖拉机</td><td>限购 ≤2000元 · 净溢价 ≥1.8% · 成交≥200万</td><td className="muted">限购越严套利盘越少、溢价越稳；深市支持券商「一拖六」放大 6 倍额度</td></tr>
            <tr><td className="name">💰 大额套利</td><td>溢价 ≥2% · 开放申购 · 成交≥2000万 · 净值鲜</td><td className="muted">重点盯「份额Δ」：超过 +5% 说明套利盘已涌入，警惕 T+2 砸盘踩踏</td></tr>
            <tr><td className="name">⏱ 操作时点</td><td>14:30 复核溢价未收敛 → 15:00 前场内申购</td><td className="muted">T+1 确认份额，T+2 开盘集合竞价直接卖出（QDII 注意隔夜波动风险）</td></tr>
          </tbody>
        </table>
      </details>
    </div>
  );
}
