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
    const t = setInterval(() => load(false), 10_000);
    return () => clearInterval(t);
  }, []);

  if (loading && !data) return <div className="empty" style={{ padding: 24 }}>正在拉取 A 股期指、外盘、大宗与币圈 7×24 行情…</div>;
  if (err && !data) return <div className="empty" style={{ padding: 24 }}>加载失败：{err}</div>;

  const idxFuts = data?.indexFutures || [];
  const bondFuts = data?.bondFutures || [];
  const globalFuts = data?.globalFutures || [];
  const fx = data?.fxCnh;
  const comms = data?.commodities || [];
  const crypto = data?.crypto || { coins: [], proxies: [] };
  const alerts = data?.alerts || [];
  const hasHot = alerts.some((a) => a.level === 'hot');
  const hasDanger = alerts.some((a) => a.level === 'danger');

  return (
    <div className="page">
      <div className="toolbar" style={{ marginBottom: 10 }}>
        <h2 className="page-title" style={{ margin: 0 }}>📡 期指与币圈对标</h2>
        <span className="muted" style={{ fontSize: 12 }}>
          A股期指抢跑/涨停雷达 · 股债跷跷板 · 境外大宗 · 币圈 7×24 风险偏好
        </span>
        <span style={{ flex: 1 }} />
        <span className="muted" style={{ fontSize: 11 }}>{fmtTime(data?.updatedAt)}</span>
        <button type="button" className="mini" onClick={() => load(true)}>↻ 刷新</button>
      </div>

      {/* 顶部一句话综合抢跑判定 */}
      <div
        className="panel"
        style={{
          marginBottom: 12,
          borderLeft: `4px solid ${hasHot ? 'var(--up)' : hasDanger ? 'var(--down)' : 'var(--accent, #3b82f6)'}`,
          background: hasHot ? 'rgba(239,68,68,.09)' : hasDanger ? 'rgba(34,197,94,.08)' : undefined,
        }}
      >
        <div style={{ fontSize: 13.5, fontWeight: 700, lineHeight: 1.55 }}>{data?.headline}</div>
        {data?.styleSpread && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, marginTop: 6, fontSize: 12 }}>
            <span>
              <b>大小盘风格（IM vs IH）：</b>
              <span className={pctCls(data.styleSpread.diff)} style={{ fontWeight: 700 }}>
                {data.styleSpread.verdict}
              </span>
            </span>
            {data?.tlNote && <span className="muted">｜ {data.tlNote}</span>}
          </div>
        )}
      </div>

      {/* 区块 1：国内四大股指期货（盘中领先现货核心） */}
      <div className="panel" style={{ marginBottom: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
          <h3 style={{ margin: 0 }}>1. A股股指期货（盘中抢跑 / 提前涨跌停雷达）</h3>
          <span className="muted" style={{ fontSize: 11 }}>按中金所昨结算价计涨跌 · 抢跑差 = 期指涨幅 − 现货涨幅</span>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 10 }}>
          {idxFuts.map((f) => {
            const borderCol = f.isLimitUp || f.isNearLimitUp
              ? 'rgba(239,68,68,.75)'
              : f.isLimitDown || f.isNearLimitDown
                ? 'rgba(34,197,94,.75)'
                : f.level === 'lead'
                  ? 'rgba(245,158,11,.65)'
                  : 'var(--border)';
            const bgCol = f.isLimitUp || f.isNearLimitUp
              ? 'rgba(239,68,68,.08)'
              : f.isLimitDown || f.isNearLimitDown
                ? 'rgba(34,197,94,.08)'
                : 'rgba(255,255,255,.02)';
            return (
              <div
                key={f.code}
                style={{
                  border: `1px solid ${borderCol}`,
                  background: bgCol,
                  borderRadius: 8,
                  padding: '10px 12px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                  <div>
                    <b
                      className="name-link"
                      style={{ fontSize: 14 }}
                      onClick={() => onOpenStock?.(f.code, f.name)}
                      title="点击看期货日K线"
                    >
                      {f.short} · {f.name}
                    </b>
                    <div className="muted" style={{ fontSize: 11 }}>{f.style}</div>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div className={pctCls(f.pct)} style={{ fontSize: 18, fontWeight: 800, lineHeight: 1.1 }}>
                      {fmtPct(f.pct)}
                    </div>
                    <div className="muted" style={{ fontSize: 11 }}>{fmtPrice(f.price)}</div>
                  </div>
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', fontSize: 11.5 }}>
                  <span style={{
                    padding: '1px 6px',
                    borderRadius: 4,
                    fontWeight: 700,
                    background: f.isLimitUp || f.isNearLimitUp ? 'var(--up)' : f.isLimitDown ? 'var(--down)' : 'rgba(255,255,255,.08)',
                    color: (f.isLimitUp || f.isNearLimitUp || f.isLimitDown) ? '#fff' : 'inherit',
                  }}>
                    {f.tag}
                  </span>
                  <span className="muted">
                    现货 <b className={pctCls(f.spotPct)}>{f.spotPct != null ? fmtPct(f.spotPct) : '—'}</b>
                  </span>
                  <span className="muted">
                    抢跑差 <b className={pctCls(f.leadPct)}>{f.leadPct != null ? `${f.leadPct >= 0 ? '+' : ''}${f.leadPct}%` : '—'}</b>
                  </span>
                  {f.limitUp && <span className="muted">涨停 {fmtPrice(f.limitUp)}</span>}
                </div>

                <div style={{ fontSize: 12, lineHeight: 1.45, color: 'var(--text)' }}>{f.action}</div>

                <div style={{ display: 'flex', gap: 8, marginTop: 2 }}>
                  <button type="button" className="mini" onClick={() => onOpenStock?.(f.code, f.name)}>
                    📈 {f.short} 日K
                  </button>
                  <button type="button" className="mini active-mini" onClick={() => onOpenStock?.(f.etfCode, f.etfName)}>
                    🎯 对标 {f.etfName}({f.etfCode})
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {/* 国债期货股债跷跷板 */}
        {bondFuts.length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
            {bondFuts.map((b) => (
              <div
                key={b.code}
                style={{
                  flex: '1 1 280px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  padding: '6px 10px',
                  borderRadius: 6,
                  border: '1px solid var(--border)',
                  background: 'rgba(255,255,255,.02)',
                  fontSize: 12,
                }}
              >
                <div>
                  <span className="name-link bold" onClick={() => onOpenStock?.(b.code, b.name)}>
                    {b.short} · {b.name}
                  </span>
                  <span className="muted" style={{ marginLeft: 8, fontSize: 11 }}>{b.style}</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span>{fmtPrice(b.price)}</span>
                  <b className={pctCls(b.pct)}>{fmtPct(b.pct)}</b>
                  <button type="button" className="mini" onClick={() => onOpenStock?.(b.etfCode, b.etfName)}>
                    {b.etfName}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 区块 2：境外先行 + 汇率 + 国内大宗商品（对标 A 股板块/ETF） */}
      <div className="panel" style={{ marginBottom: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
          <h3 style={{ margin: 0 }}>2. 境外先行 &amp; 大宗商品期货（对标 A 股板块与 ETF）</h3>
          <span className="muted" style={{ fontSize: 11 }}>点品种看期货日K · 点右侧按钮看对应 A 股 ETF</span>
        </div>
        <div style={{ overflowX: 'auto' }}>
          <table className="tbl compact">
            <thead>
              <tr>
                <th>品种</th>
                <th>分类</th>
                <th className="num">现价</th>
                <th className="num">涨跌幅</th>
                <th>A 股对标方向</th>
                <th>快捷看盘</th>
              </tr>
            </thead>
            <tbody>
              {[...globalFuts, ...(fx ? [fx] : []), ...comms].map((r) => (
                <tr key={r.code}>
                  <td>
                    {r.code.startsWith('fx_') ? (
                      <b>{r.name}</b>
                    ) : (
                      <span className="name-link bold" onClick={() => onOpenStock?.(r.code, r.name)}>{r.name}</span>
                    )}
                    <small className="muted" style={{ marginLeft: 6 }}>{r.sym || r.code}</small>
                  </td>
                  <td><span className="tag">{r.cat}</span></td>
                  <td className="num">{r.price}</td>
                  <td className={`num bold ${r.code === 'fx_susdcnh' ? pctCls(-r.pct) : pctCls(r.pct)}`}>
                    {fmtPct(r.pct)}
                    {r.code === 'fx_susdcnh' && <small className="muted" style={{ marginLeft: 4 }}>{r.pct < 0 ? '(升值)' : r.pct > 0 ? '(贬值)' : ''}</small>}
                  </td>
                  <td style={{ fontSize: 12 }}>{r.aMap}</td>
                  <td>
                    {r.etfCode && /^\d{6}$/.test(r.etfCode) ? (
                      <button type="button" className="mini" onClick={() => onOpenStock?.(r.etfCode, r.etfName)}>
                        {r.etfName}({r.etfCode})
                      </button>
                    ) : <span className="muted">—</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* 区块 3：币圈 7×24 风向标 & 港/美/A股对标 */}
      <div className="panel" style={{ marginBottom: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
          <h3 style={{ margin: 0 }}>3. 币圈 7×24 风险偏好 &amp; 港/美/A股对标</h3>
          <span className="muted" style={{ fontSize: 11 }}>Hyperliquid 实时永续（周末/盘前先行于纳指与科技成长）</span>
        </div>
        <div style={{ fontSize: 12.5, marginBottom: 10, padding: '6px 10px', borderRadius: 6, background: 'rgba(255,255,255,.03)', border: '1px solid var(--border)' }}>
          {crypto.summary}
        </div>

        <div style={{ overflowX: 'auto', marginBottom: 10 }}>
          <table className="tbl compact">
            <thead>
              <tr>
                <th>币种</th>
                <th className="num">现价 ($)</th>
                <th className="num">24h 涨跌</th>
                <th className="num">年化资金费率</th>
                <th className="num">持仓 OI</th>
                <th>港/美/A 股对标映射</th>
              </tr>
            </thead>
            <tbody>
              {(crypto.coins || []).map((c) => (
                <tr key={c.sym}>
                  <td><b>{c.sym}</b> <small className="muted">{c.name}</small></td>
                  <td className="num bold">${c.price.toLocaleString()}</td>
                  <td className={`num bold ${pctCls(c.pct24h)}`}>{fmtPct(c.pct24h)}</td>
                  <td className="num" style={{ fontSize: 12 }}>
                    {c.fundingAnn != null ? `${c.fundingAnn > 0 ? '+' : ''}${c.fundingAnn}%` : '—'}
                    <small className="muted" style={{ marginLeft: 4 }}>{c.crowdTag}</small>
                  </td>
                  <td className="num muted">{c.oiYiUsd != null ? `$${c.oiYiUsd}亿` : '—'}</td>
                  <td style={{ fontSize: 12 }}>
                    {c.hkMap !== '—' && <span className="tag" style={{ marginRight: 4 }}>港 {c.hkMap}</span>}
                    <span className="tag" style={{ marginRight: 4 }}>美 {c.usMap}</span>
                    <span className="muted">{c.aMap}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* 港股现货加密 ETF 与美股加密龙头代理条 */}
        {(crypto.proxies || []).length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {crypto.proxies.map((p) => (
              <div
                key={p.listKey}
                style={{
                  padding: '5px 10px',
                  borderRadius: 6,
                  border: '1px solid var(--border)',
                  background: 'rgba(255,255,255,.02)',
                  fontSize: 12,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                }}
                title={`${p.mapTo} · ${p.time || ''}`}
              >
                <span className="tag" style={{ fontSize: 10 }}>{p.market}</span>
                <b>{p.name}</b>
                <span className="muted" style={{ fontSize: 11 }}>{p.code}</span>
                <span>{p.price}</span>
                <b className={pctCls(p.pct)}>{fmtPct(p.pct)}</b>
                {p.extPct != null && (
                  <small className="muted">夜盘 <span className={pctCls(p.extPct)}>{fmtPct(p.extPct)}</span></small>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="muted" style={{ fontSize: 11.5, padding: '0 4px' }}>{data?.note}</div>
    </div>
  );
}
