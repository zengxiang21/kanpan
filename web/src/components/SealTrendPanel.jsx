// 封单强度趋势 v2：精简 6 KPI + 8列结构表 + 可点股封单 Top10
import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';

const f = (v, d = 2) => (v == null || !Number.isFinite(Number(v)) ? '-' : Number(v).toFixed(d));
const clsOf = (v) => (v == null ? '' : v >= 0 ? 'up' : 'down');

export default function SealTrendPanel({ onOpenStock }) {
  const [days, setDays] = useState(10);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  async function load() {
    setLoading(true);
    try {
      const d = await api(`sealtrend?days=${days}`);
      if (!d || d.error) throw new Error(d?.error || '无数据');
      setData(d); setError('');
    } catch (e) { setError(e.message || '加载失败'); }
    finally { setLoading(false); }
  }

  useEffect(() => {
    load();
    const id = setInterval(load, 5 * 60_000);
    return () => clearInterval(id);
  }, [days]); // eslint-disable-line react-hooks/exhaustive-deps

  const rows = data?.rows || [];
  const top = data?.topSeal || [];
  const s = data?.summary || {};
  const maxSeal = Math.max(1, ...rows.map((r) => r.sealTotalYi || 0));

  return (
    <div className="page">
      <h2 className="page-title">
        🧱 封单强度趋势
        <span className="page-tag">{s.date || '—'} · 5分钟刷新</span>
        <span className="flex-sp" />
        {[5, 10, 20].map((n) => (
          <button key={n} className={`mini ${days === n ? 'active-mini' : ''}`} onClick={() => setDays(n)}>{n}日</button>
        ))}
        <button className="mini" onClick={load} disabled={loading}>{loading ? '…' : '刷新'}</button>
      </h2>

      {error && <div className="v2-strip down">加载失败：{error}</div>}

      <div className="v2-kpi-row" style={{ marginBottom: 10 }}>
        <div className="v2-kpi"><span className="k">封单总额</span><span className="v">{s.sealTotalYi != null ? `${f(s.sealTotalYi)}亿` : '-'}</span><span className="s">{s.mood || '-'}</span></div>
        <div className="v2-kpi"><span className="k">较5日均量</span><span className={`v ${clsOf(s.changePct)}`}>{s.changePct != null ? `${s.changePct >= 0 ? '+' : ''}${f(s.changePct, 1)}%` : '-'}</span><span className="s">资金态度</span></div>
        <div className="v2-kpi"><span className="k">强封 / 薄封</span><span className="v"><b className="up">{s.strongSealCount ?? '-'}</b> / {s.thinSealCount ?? '-'}</span><span className="s">≥1亿 vs &lt;2000万</span></div>
        <div className="v2-kpi"><span className="k">炸板率</span><span className="v">{s.zbRate != null ? `${f(s.zbRate, 1)}%` : '-'}</span><span className="s">平均首封 {s.avgFirstSeal || '-'}</span></div>
      </div>

      <div className="panel" style={{ marginBottom: 10 }}>
        <h3>每日封单结构</h3>
        <table className="tbl compact">
          <thead><tr><th>日期</th><th>封单总额</th><th>强度</th><th>涨/炸</th><th>强/薄</th><th>封流中位</th><th>首封</th><th>最高</th></tr></thead>
          <tbody>
            {rows.length ? rows.map((r) => (
              <tr key={r.date}>
                <td>{r.date}</td>
                <td className="bold">{f(r.sealTotalYi)}亿</td>
                <td><div style={{ height: 7, minWidth: 60, background: 'var(--panel2)', borderRadius: 4, overflow: 'hidden' }}><div style={{ width: `${Math.max(4, ((r.sealTotalYi || 0) / maxSeal) * 100)}%`, height: '100%', background: 'linear-gradient(90deg,#f0a020,#ff5b5b)' }} /></div></td>
                <td>{r.ztCount}/{r.zbCount}</td>
                <td><span className="up">{r.strongSealCount}</span>/<span className="muted">{r.thinSealCount}</span></td>
                <td>{f(r.sealRatioMedian)}%</td>
                <td className="muted">{r.avgFirstSeal || '-'}</td>
                <td>{r.maxLianban || '-'}板</td>
              </tr>
            )) : <tr><td colSpan={8} className="empty">{loading ? '加载中…' : '暂无数据'}</td></tr>}
          </tbody>
        </table>
      </div>

      <div className="panel">
        <h3>最新封单 Top10</h3>
        <table className="tbl compact">
          <thead><tr><th>名称</th><th>板块</th><th>封单</th><th>封流比</th><th>首封</th><th>连板</th><th>炸次</th></tr></thead>
          <tbody>
            {top.length ? top.map((x) => (
              <tr key={x.code}>
                <td className="name"><span className="name-link" onClick={() => onOpenStock?.(x.code, x.name)}>{x.name}</span><small> {x.code}</small></td>
                <td className="muted">{x.industry || '-'}</td>
                <td className="up bold">{f(x.sealFundYi)}亿</td>
                <td>{f(x.sealRatio)}%</td>
                <td className="muted">{x.firstSeal || '-'}</td>
                <td><span className={`lb ${x.lianban >= 3 ? 'lb-high' : ''}`}>{x.lianban}板</span></td>
                <td className={x.zhaCount > 0 ? 'warn' : 'muted'}>{x.zhaCount}</td>
              </tr>
            )) : <tr><td colSpan={7} className="empty">暂无个股封单数据</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
