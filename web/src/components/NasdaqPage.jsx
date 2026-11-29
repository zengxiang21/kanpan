// 纳指/标普 QDII 信号 v2：温度结论一行直读，场内/场外清晰分层，情景与限额细节折叠
import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import UsDarkPanel from './UsDarkPanel.jsx';

export default function NasdaqPage({ onOpenStock }) {
  const [d, setD] = useState(null);
  useEffect(() => {
    const load = () => api('nasdaq').then((x) => x && !x.error && setD(x)).catch(() => {});
    load();
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, []);

  const t = d?.temperature || {};
  const tempColor = t.level === '过热' ? 'var(--down)' : t.level === '过冷' ? 'var(--up)' : '#f0883e';
  const mk = d?.market || {};
  const funds = d?.funds || [];
  const onMarket = funds.filter((f) => f.market);
  const otc = funds.filter((f) => !f.market);
  const limMap = new Map((d?.limits || []).map((l) => [l.code, l]));

  const conclusion = t.temp == null ? '数据加载中…'
    : t.temp >= 70 ? `过热紧缺（溢价中位 ${t.premiumMedian ?? '—'}% · 拥挤 ${t.crowdRatio ?? '—'}%）→ 新钱观望，不追高溢价`
    : t.temp <= 25 ? '低估宽松窗口 → 可分批建仓纳指 QDII'
    : '中性区间 → 按定投计划正常执行';

  return (
    <div className="page">
      <h2 className="page-title">
        🇺🇸 纳指信号
        <span className="page-tag">QDII 择时与溢价 · {d?.day || '—'} · <a href={d?.siteUrl || 'http://100.111.139.1:8511/'} target="_blank" rel="noreferrer" style={{ color: 'var(--accent)' }}>完整版 ↗</a></span>
      </h2>

      {/* ① 温度计 + 美股指一栏直读 */}
      <div className="panel" style={{ marginBottom: 10, borderColor: tempColor, padding: '10px 12px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
            <span className="muted" style={{ fontSize: 11 }}>温度</span>
            <b style={{ fontSize: 24, color: tempColor }}>{t.temp ?? '—'}</b>
            <b style={{ fontSize: 12, color: tempColor }}>{t.level || ''}</b>
          </div>
          <span style={{ fontSize: 12, flex: 1, minWidth: 200 }}>{conclusion}</span>
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', fontSize: 12 }}>
            {[['纳100', mk.ndx100], ['纳指', mk.ndx], ['标普', mk.spx]].map(([lb, x]) => x && (
              <span key={lb}><span className="muted">{lb}</span> <b className={x.pct >= 0 ? 'up' : 'down'}>{x.pct >= 0 ? '+' : ''}{x.pct?.toFixed?.(2)}%</b></span>
            ))}
            {mk.usdcnh && <span><span className="muted">汇率</span> <b>{mk.usdcnh.price}</b></span>}
          </div>
        </div>
      </div>

      <UsDarkPanel compact />

      {/* ② 一次性买入还是定投 */}
      {d?.timing && (
        <div className="panel" style={{ marginBottom: 10 }}>
          <h3>⏱ 择时档位<span className="page-tag">Shiller PE {d.timing.shillerPct ?? '—'}% · 溢价≥8%降档 / ≥10%否决</span></h3>
          <table className="tbl compact">
            <thead><tr><th>ETF</th><th>现价</th><th>3年分位</th><th>距高点</th><th>溢价</th><th>档位</th><th>动作</th></tr></thead>
            <tbody>
              {(d.timing.etfs || []).map((x) => (
                <tr key={x.code} className={x.first ? 'row-up' : ''}>
                  <td className="name"><span className="name-link" onClick={() => onOpenStock?.(x.code, x.name)}><b>{x.name}</b></span><small> {x.code}</small></td>
                  <td className="bold">{x.price ?? '—'}</td>
                  <td className="bold" style={{ color: x.p3y <= 20 ? 'var(--up)' : x.p3y > 85 ? 'var(--down)' : undefined }}>{x.p3y != null ? `${x.p3y}%` : '—'}</td>
                  <td className={x.dd250 < 0 ? 'down' : 'up'}>{x.dd250 != null ? `${x.dd250}%` : '—'}</td>
                  <td className={(x.prem ?? 0) >= 8 ? 'down bold' : (x.prem ?? 0) >= 3 ? '' : 'up'}>{x.prem != null ? `${x.prem.toFixed(2)}%` : '—'}</td>
                  <td className="bold">{x.level || '—'}</td>
                  <td style={{ fontSize: 11 }}>{x.act || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* ③ 场内 ETF/LOF 信号 */}
      <div className="panel" style={{ marginBottom: 10 }}>
        <h3>📡 场内 ETF/LOF 溢价信号<span className="page-tag">{onMarket.length} 只</span></h3>
        <table className="tbl compact">
          <thead><tr><th>基金</th><th>分</th><th>动作</th><th>现价/涨跌</th><th>实时溢价</th><th>RSI</th><th>60日回撤</th></tr></thead>
          <tbody>
            {onMarket.map((f) => (
              <tr key={f.code} className={!f.veto && f.score >= 60 ? 'row-up' : ''}>
                <td className="name"><span className="name-link" onClick={() => onOpenStock?.(f.code, f.name)}><b>{f.name}</b></span><small> {f.code}</small></td>
                <td className="bold" style={{ color: (f.score ?? 0) >= 60 ? 'var(--up)' : (f.score ?? 0) >= 40 ? '#f0883e' : 'var(--down)' }}>{f.score ?? '—'}</td>
                <td style={{ fontSize: 11 }}><span className={f.rating?.includes('🚫') ? 'down bold' : ''}>{f.rating || '—'}</span></td>
                <td><b>{f.price ?? '—'}</b> <span className={f.pct >= 0 ? 'up' : 'down'} style={{ fontSize: 11 }}>{f.pct != null ? `${f.pct >= 0 ? '+' : ''}${f.pct.toFixed(1)}%` : ''}</span></td>
                <td className={(f.premiumNow ?? 0) >= 10 ? 'down bold' : (f.premiumNow ?? 0) >= 3 ? '' : 'up'}>{f.premiumNow != null ? `${f.premiumNow.toFixed(2)}%` : '—'}</td>
                <td className="muted">{f.rsi ?? '—'}</td>
                <td className="down">{f.dd60 != null ? `${f.dd60}%` : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* ④ 场外联接基金（自带限额状态） */}
      <div className="panel" style={{ marginBottom: 10 }}>
        <h3>🏦 场外联接基金 · 评分与限购<span className="page-tag">{otc.length} 只 · 无溢价</span></h3>
        <table className="tbl compact">
          <thead><tr><th>基金</th><th>分</th><th>动作</th><th>净值</th><th>60日回撤</th><th>申购/限额</th></tr></thead>
          <tbody>
            {otc.map((f) => {
              const l = limMap.get(f.code);
              return (
                <tr key={f.code} className={f.score >= 60 ? 'row-up' : ''}>
                  <td className="name"><b>{f.name}</b><small> {f.code}</small></td>
                  <td className="bold" style={{ color: (f.score ?? 0) >= 60 ? 'var(--up)' : (f.score ?? 0) >= 40 ? '#f0883e' : 'var(--down)' }}>{f.score ?? '—'}</td>
                  <td style={{ fontSize: 11 }}>{f.rating || '—'}</td>
                  <td className="muted" style={{ fontSize: 11 }}>{f.nav ?? '—'}</td>
                  <td className="down">{f.dd60 != null ? `${f.dd60}%` : '—'}</td>
                  <td style={{ fontSize: 11 }} className={l?.statusBuy?.includes('暂停') ? 'down bold' : ''}>
                    {l ? `${l.statusBuy || '—'}${l.dailyLimit != null ? ` · ${l.dailyLimit >= 10000 ? (l.dailyLimit / 10000) + '万' : l.dailyLimit}元` : ''}` : '—'}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* ⑤ 短线 T+0 三情景 & 限额卡（折叠） */}
      {d?.timing?.short && (
        <details className="panel v2-fold">
          <summary>⚡ 短线 T+0 隔夜三情景（隔夜纳100 {d.timing.short.overnightPct != null ? `${d.timing.short.overnightPct > 0 ? '+' : ''}${d.timing.short.overnightPct}%` : '—'}）</summary>
          <table className="tbl compact" style={{ marginTop: 6 }}>
            <thead><tr><th>情景</th><th>T+0 打法</th></tr></thead>
            <tbody>
              <tr><td className="up bold">大涨 ≥+1.5%</td><td>高开冲高是卖点，不追买</td></tr>
              <tr><td className="down bold">大跌 ≤-1.5%</td><td>溢价回落 + 分时企稳再低吸反抽</td></tr>
              <tr><td className="muted">隔夜平稳</td><td>按顺势表分时信号操作，溢价&gt;3%不开新多</td></tr>
            </tbody>
          </table>
        </details>
      )}
    </div>
  );
}
