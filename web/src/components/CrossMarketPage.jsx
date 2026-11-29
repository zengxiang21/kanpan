import { useEffect, useState } from 'react';
import { fmtPct, fmtPrice, fmtTime, pctCls } from '../lib/format.js';

export default function CrossMarketPage({ onOpenStock }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState(null);

  const load = async (force = false) => {
    try {
      const r = await fetch(`/api/crossmarket${force ? '?force=1' : ''}`);
      const j = await r.json();
      if (j.error) setErr(j.error);
      else { setData(j); setErr(null); }
    } catch (e) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load(false);
    const t = setInterval(() => load(false), 3_000);
    return () => clearInterval(t);
  }, []);

  if (loading && !data) return <div className="empty" style={{ padding: 24 }}>拉取期货与 7×24 币圈股指中…</div>;
  if (err && !data) return <div className="empty" style={{ padding: 24 }}>加载失败：{err}</div>;

  const plan = data?.etfPlan;
  const isBuy = plan?.status === 'hot_buy' || plan?.status === 'buy';
  const isAvoid = plan?.status === 'avoid';
  const aRows = [...(data?.indexFutures || []), ...(data?.a50 ? [{
    code: data.a50.code, short: 'A50', name: '富时中国A50', price: data.a50.price, pct: data.a50.pct,
    surge1m: data.a50.surge1m, etfCode: '510300', etfName: '沪深300ETF', etfPrice: data.a50.etfPrice,
    etfPct: data.a50.etfPct, lagGap: data.a50.lagGap,
    badge: data.a50.surge1m >= 0.4 ? `⚡ 1分+${data.a50.surge1m}%` : data.a50.pct >= 1.5 ? '🌏 走强' : data.a50.pct <= -1.5 ? '🌏 承压' : '平稳',
    tip: '9:00 早盘 & 夜盘外资定价',
  }] : [])];
  const ciRows = data?.cryptoIndices || [];
  const more = data?.more || {};

  return (
    <div className="page">
      <div className="toolbar" style={{ marginBottom: 10 }}>
        <h2 className="page-title" style={{ margin: 0 }}>⚡ 期指抢跑 · 币圈股指对标</h2>
        <span className="muted" style={{ fontSize: 12 }}>只看「期货已拉、国内 ETF 还没跟上」的快机会</span>
        <span style={{ flex: 1 }} />
        <span className="muted" style={{ fontSize: 11 }}>{fmtTime(data?.updatedAt)}</span>
        <button type="button" className="mini" onClick={() => load(true)}>↻ 刷新</button>
      </div>

      {/* 1. 极简结论卡：发现异动直接亮出买哪只 ETF */}
      <div
        className="panel"
        style={{
          marginBottom: 12,
          borderLeft: `4px solid ${isBuy ? 'var(--up)' : isAvoid ? 'var(--down)' : 'var(--border)'}`,
          background: isBuy ? 'rgba(239,68,68,.10)' : isAvoid ? 'rgba(34,197,94,.09)' : undefined,
        }}
      >
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
          <b style={{ fontSize: 15, color: isBuy ? 'var(--up)' : isAvoid ? 'var(--down)' : undefined }}>
            {plan?.title}
          </b>
          <span style={{ flex: 1 }} />
          {(plan?.buyBtns || []).map((b) => (
            <button
              key={`b_${b.code}`}
              type="button"
              className="mini active-mini"
              style={{ fontSize: 12.5, fontWeight: 700, padding: '4px 10px' }}
              onClick={() => onOpenStock?.(b.code, b.name)}
            >
              🎯 买 {b.name}({b.code})
            </button>
          ))}
          {(plan?.avoidBtns || []).map((b) => (
            <button
              key={`a_${b.code}`}
              type="button"
              className="mini"
              style={{ fontSize: 12, padding: '4px 10px', borderColor: 'rgba(34,197,94,.65)', color: 'var(--down)' }}
              onClick={() => onOpenStock?.(b.code, b.name)}
            >
              🛑 避 {b.name}({b.code})
            </button>
          ))}
        </div>

        {plan?.picks?.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 8, fontSize: 12.5 }}>
            {plan.picks.map((p, i) => (
              <div key={i} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
                <span style={{
                  padding: '1px 6px', borderRadius: 4, fontSize: 11, fontWeight: 700,
                  background: p.dir === 'buy' ? 'var(--up)' : 'var(--down)', color: '#fff',
                }}>
                  {p.tag}
                </span>
                <b>{p.trigger}</b>
                <span className="muted">→ {p.how}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 2. 核心表一：A股期指 vs 国内对标 ETF（5行，一眼看出谁先拉、差多少） */}
      <div className="panel" style={{ marginBottom: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
          <h3 style={{ margin: 0 }}>1. A股期指 vs 国内 ETF（未跟上差值 = 期指 − ETF）</h3>
          {data?.styleSpread && (
            <span className="muted" style={{ fontSize: 11.5 }}>
              IM vs IH：<b className={pctCls(data.styleSpread.diff)}>{data.styleSpread.verdict}</b>
            </span>
          )}
        </div>
        <div style={{ overflowX: 'auto' }}>
          <table className="tbl compact">
            <thead>
              <tr>
                <th>期货</th>
                <th className="num">期货涨跌</th>
                <th className="num">1分急拉</th>
                <th>对标国内 ETF（实时）</th>
                <th className="num">未跟上差值</th>
                <th>状态 / 一键看盘</th>
              </tr>
            </thead>
            <tbody>
              {aRows.map((r) => (
                <tr key={r.code} style={r.status === 'rush_buy' ? { background: 'rgba(239,68,68,.08)' } : undefined}>
                  <td>
                    <span className="name-link bold" onClick={() => onOpenStock?.(r.code, r.name)}>
                      {r.short} · {r.name}
                    </span>
                    <small className="muted" style={{ marginLeft: 6 }}>{fmtPrice(r.price)}</small>
                  </td>
                  <td className={`num bold ${pctCls(r.pct)}`}>{fmtPct(r.pct)}</td>
                  <td className={`num bold ${r.surge1m != null ? pctCls(r.surge1m) : 'muted'}`} title={r.surge3m != null ? `3分急拉: ${fmtPct(r.surge3m)}` : ''}>
                    {r.surge1m != null ? fmtPct(r.surge1m) : '—'}
                  </td>
                  <td>
                    <span className="name-link bold" onClick={() => onOpenStock?.(r.etfCode, r.etfName)}>
                      {r.etfName}({r.etfCode})
                    </span>
                    <span className={pctCls(r.etfPct)} style={{ marginLeft: 6, fontWeight: 700 }}>
                      {r.etfPct != null ? fmtPct(r.etfPct) : '—'}
                    </span>
                  </td>
                  <td className={`num bold ${r.lagGap != null ? pctCls(r.lagGap) : 'muted'}`}>
                    {r.lagGap != null ? `${r.lagGap >= 0 ? '+' : ''}${r.lagGap}%` : '—'}
                  </td>
                  <td>
                    <span style={{
                      marginRight: 8, padding: '1px 6px', borderRadius: 4, fontSize: 11, fontWeight: 700,
                      background: r.status === 'rush_buy' ? 'var(--up)' : r.status === 'avoid' ? 'var(--down)' : 'rgba(255,255,255,.08)',
                      color: (r.status === 'rush_buy' || r.status === 'avoid') ? '#fff' : 'inherit',
                    }}>
                      {r.badge}
                    </span>
                    <button type="button" className="mini" onClick={() => onOpenStock?.(r.etfCode, r.etfName)}>
                      买/看 {r.etfCode}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* 3. 核心表二：中 / 韩 / 美 7×24 币圈股指 USDT 永续（周末与盘前大A先行锚） */}
      <div className="panel" style={{ marginBottom: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
          <h3 style={{ margin: 0 }}>2. 币圈 7×24 股指期货 USDT（中国 · 韩国 · 美国对照）</h3>
          <span className="muted" style={{ fontSize: 11 }}>Bitget / Gate USDT 永续 + HL · 7×24 实时跳动</span>
        </div>
        <div style={{ overflowX: 'auto' }}>
          <table className="tbl compact">
            <thead>
              <tr>
                <th>市场</th>
                <th>合约（USDT/USDC）</th>
                <th className="num">24h 涨跌</th>
                <th className="num">1分急拉</th>
                <th>对标 A 股 ETF</th>
                <th>联动说明</th>
              </tr>
            </thead>
            <tbody>
              {ciRows.map((r) => (
                <tr key={r.id}>
                  <td style={{ whiteSpace: 'nowrap', fontWeight: 600 }}>{r.region}</td>
                  <td>
                    <b>{r.name}</b>
                    <small className="muted" style={{ marginLeft: 6 }}>{r.source}</small>
                  </td>
                  <td className={`num bold ${pctCls(r.pct)}`}>{fmtPct(r.pct)}</td>
                  <td className={`num bold ${r.surge1m != null ? pctCls(r.surge1m) : 'muted'}`} title={r.surge3m != null ? `3分急拉: ${fmtPct(r.surge3m)}` : ''}>
                    {r.surge1m != null ? fmtPct(r.surge1m) : '—'}
                  </td>
                  <td>
                    <button type="button" className="mini" style={{ fontWeight: 600 }} onClick={() => onOpenStock?.(r.etfCode, r.etfName)}>
                      {r.etfName}({r.etfCode})
                    </button>
                    {r.etfPct != null && (
                      <small className={pctCls(r.etfPct)} style={{ marginLeft: 5 }}>{fmtPct(r.etfPct)}</small>
                    )}
                  </td>
                  <td className="muted" style={{ fontSize: 11.5 }}>{r.aMap}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* 4. 默认折叠：国债跷跷板 / 大宗商品 / BTC 主流币（按需展开，不干扰主视线） */}
      <details className="v2-fold panel" style={{ padding: '8px 12px' }}>
        <summary style={{ cursor: 'pointer', fontWeight: 600, fontSize: 12.5 }}>
          更多参考（国债跷跷板 · 黄金/铜/碳酸锂/原油 · 离岸人民币 · BTC/ETH）
        </summary>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 10, fontSize: 12 }}>
          {(more.bondFutures || []).map((b) => (
            <span key={b.code} className="tag" style={{ cursor: 'pointer', padding: '4px 8px' }} onClick={() => onOpenStock?.(b.code, b.name)}>
              {b.name} <b className={pctCls(b.pct)}>{fmtPct(b.pct)}</b>
            </span>
          ))}
          {more.fxCnh && (
            <span className="tag" style={{ padding: '4px 8px' }}>
              离岸人民币 {more.fxCnh.price} <b className={pctCls(-more.fxCnh.pct)}>{fmtPct(more.fxCnh.pct)}</b>
            </span>
          )}
          {(more.commodities || []).map((c) => (
            <span key={c.code} className="tag" style={{ cursor: 'pointer', padding: '4px 8px' }} onClick={() => onOpenStock?.(c.code, c.name)}>
              {c.name} <b className={pctCls(c.pct)}>{fmtPct(c.pct)}</b> → {c.etfName}
            </span>
          ))}
          {(more.coins || []).map((c) => (
            <span key={c.sym} className="tag" style={{ padding: '4px 8px' }}>
              {c.sym} ${c.price.toLocaleString()} <b className={pctCls(c.pct24h)}>{fmtPct(c.pct24h)}</b>
            </span>
          ))}
        </div>
      </details>
    </div>
  );
}
