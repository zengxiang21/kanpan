// 长线躺平 v2：3 个清晰分区（择时底仓 / 红利个股池 / 回测与测算），去除长篇免责脚注
import { useEffect, useMemo, useState } from 'react';
import { api } from '../lib/api.js';

const FALLBACK_STRATEGIES = [
  { key: '930955', name: '红利低波100', fit: '最匹配', rule: '连分红3年 + 高息前300 + 低波100 + 行业≤20%', use: '个股增强 + ETF底仓' },
  { key: 'H30269', name: '中证红利低波', fit: '高', rule: '连分红3年 + 股息增长 + 低波50只', use: '512890 单一ETF' },
  { key: '000922', name: '中证红利', fit: '中', rule: '连分红3年 + 高息100只', use: '纯高息对照' },
  { key: '931468', name: '中证红利质量', fit: '补充', rule: '股息 + ROE + 现金流 + 派息率', use: '质量红利增强' },
];
const FALLBACK_ETFS = [
  { code: '515100', name: '红利低波100ETF(景顺)', index: '930955', role: '主推底仓', note: '分散度最好、历史完整' },
  { code: '159549', name: '红利低波100ETF(天弘)', index: '930955', role: '主推备选', note: '同跟踪930955，按515100校准' },
  { code: '512890', name: '红利低波ETF(华泰)', index: 'H30269', role: '成熟龙头', note: '流动性最好' },
  { code: '515080', name: '中证红利ETF(招商)', index: '000922', role: '纯红利', note: '高股息加权' },
  { code: '510880', name: '红利ETF(华泰)', index: '000015', role: '老牌对照', note: '上证红利' },
];

const yieldOf = (r) => r?.realYield ?? r?.yieldNow ?? r?.yieldPct ?? null;
const fmtNum = (v, d = 2, suffix = '') => (v == null ? '—' : `${Number(v).toFixed(d)}${suffix}`);
const fmtPct = (v, d = 2) => (v == null ? '—' : `${v > 0 ? '+' : ''}${Number(v).toFixed(d)}%`);
const fmtMoney = (v) => (v == null ? '—' : v >= 1e8 ? `${(v / 1e8).toFixed(2)}亿` : v >= 1e4 ? `${(v / 1e4).toFixed(2)}万` : `${Math.round(v)}元`);
const cls = (v) => (v == null ? '' : v >= 0 ? 'up' : 'down');

export default function DividendPage({ onOpenStock }) {
  const [tab, setTab] = useState('timing'); // timing | stocks | calc
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(true);
  const [minYield, setMinYield] = useState(3);
  const [minYears, setMinYears] = useState(5);
  const [maxPayout, setMaxPayout] = useState(80);
  const [onlyCore, setOnlyCore] = useState(true);
  const [sort, setSort] = useState('score');
  const [targetMonthly, setTargetMonthly] = useState(5000);
  const [bt, setBt] = useState(null);
  const [btLoading, setBtLoading] = useState(true);
  const [btYears, setBtYears] = useState(5);
  const [btMonthly, setBtMonthly] = useState(1000);

  useEffect(() => {
    let stop = false;
    setBtLoading(true);
    api(`etfbacktest?years=${btYears}&monthly=${btMonthly}`)
      .then((x) => { if (!stop && !x?.error) setBt(x); })
      .catch(() => {})
      .finally(() => { if (!stop) setBtLoading(false); });
    return () => { stop = true; };
  }, [btYears, btMonthly]);

  useEffect(() => {
    let stop = false;
    const load = () => {
      setLoading(true);
      api('dividend').then((x) => {
        if (stop) return;
        if (x?.error) setErr(x.error); else { setErr(''); setD(x); }
      }).catch((e) => { if (!stop) setErr(String(e?.message || e)); })
        .finally(() => { if (!stop) setLoading(false); });
    };
    load();
    return () => { stop = true; };
  }, []);

  const rows = useMemo(() => {
    const list = (d?.rows || []).filter((x) =>
      x.pass && (yieldOf(x) ?? 0) >= minYield && x.years >= minYears
      && (x.payout == null || x.payout <= maxPayout)
      && (!onlyCore || x.core),
    );
    const keyOf = {
      score: (x) => x.score || 0, yield: (x) => yieldOf(x) || 0, stable: (x) => x.stabilityScore ?? -1,
      dd: (x) => -(Math.abs(x.maxDrawdownPct ?? 999)), vol: (x) => -(x.annualVolPct ?? 999), years: (x) => x.years || 0,
    }[sort] || ((x) => x.score || 0);
    return [...list].sort((a, b) => keyOf(b) - keyOf(a));
  }, [d, minYield, minYears, maxPayout, onlyCore, sort]);

  const strategies = d?.strategies?.length ? d.strategies : FALLBACK_STRATEGIES;
  const etfs = d?.etfs?.length ? d.etfs : FALLBACK_ETFS;
  const top10 = rows.slice(0, 10);
  const avgYield = top10.length ? top10.reduce((s, x) => s + (yieldOf(x) || 0), 0) / top10.length : 0;
  const annual = Math.round(1_000_000 * avgYield / 100);
  const monthly = Math.round(annual / 12);
  const needPrincipal = avgYield > 0 ? Math.round(targetMonthly * 12 / (avgYield / 100)) : null;

  return (
    <div className="page">
      <h2 className="page-title">
        💰 长线躺平 · 红利低波
        <span className="page-tag">ETF底仓 + 个股增强{d?.dataDate ? ` · ${d.dataDate.slice(0, 4)}分红` : ''}</span>
      </h2>

      {loading && <div className="empty">正在拉取红利数据…</div>}
      {err && <div className="v2-strip down">加载失败：{err}</div>}

      <div className="sub-nav-bar" style={{ marginBottom: 10 }}>
        <button className={`sub-nav-btn ${tab === 'timing' ? 'active' : ''}`} onClick={() => setTab('timing')}>🎯 择时与底仓</button>
        <button className={`sub-nav-btn ${tab === 'stocks' ? 'active' : ''}`} onClick={() => setTab('stocks')}>📋 红利个股池 ({rows.length})</button>
        <button className={`sub-nav-btn ${tab === 'calc' ? 'active' : ''}`} onClick={() => setTab('calc')}>📊 回测与现金流</button>
      </div>

      {/* 顶部核心 4 KPI */}
      {d && (
        <div className="cards" style={{ marginBottom: 10 }}>
          <div className="card">
            <div className="k">股债利差</div>
            <div className={`v ${d.spread?.spread >= 2.5 ? 'up' : d.spread?.spread < 1.5 ? 'down' : ''}`}>
              {d.spread?.spread != null ? `${d.spread.spread >= 0 ? '+' : ''}${d.spread.spread}%` : '—'}
            </div>
            <div className="note">{d.spread?.level || '股息率 − 10Y国债'}</div>
          </div>
          <div className="card"><div className="k">Top10 实时股息</div><div className="v up">{avgYield ? `${avgYield.toFixed(2)}%` : '—'}</div><div className="note">100万约 {annual ? `${(annual / 10000).toFixed(2)}万/年` : '—'}</div></div>
          <div className="card"><div className="k">核心池</div><div className="v">{rows.length}</div><div className="note">红利低波100 思路</div></div>
          <div className="card"><div className="k">10Y 国债</div><div className="v">{d.spread?.cn10 != null ? `${d.spread.cn10}%` : '—'}</div><div className="note">组合股息 {d.spread?.combo ?? '—'}%</div></div>
        </div>
      )}

      {tab === 'timing' && d && (
        <>
          {d.timing && (
            <div className="panel" style={{ marginBottom: 10 }}>
              <h3>⏱ 一次性买入还是定投？<span className="page-tag">近3年价格分位 · 回撤 · 年线</span></h3>
              <table className="tbl compact">
                <thead><tr><th>ETF</th><th>现价</th><th>3年分位</th><th>距高点</th><th>vs年线</th><th>档位</th><th>动作</th></tr></thead>
                <tbody>
                  {d.timing.map((x) => (
                    <tr key={x.code} className={x.first ? 'row-up' : ''}>
                      <td className="name"><b>{x.name}</b><small> {x.code}</small></td>
                      <td className="bold">{x.price ?? '—'}</td>
                      <td className="bold" style={{ color: x.pctile <= 20 ? 'var(--up)' : x.pctile > 85 ? 'var(--down)' : undefined }}>{x.pctile != null ? `${x.pctile}%` : '—'}</td>
                      <td className={x.dd250 < 0 ? 'down' : 'up'}>{x.dd250 != null ? `${x.dd250}%` : '—'}</td>
                      <td className={x.maDev >= 0 ? 'up' : 'down'}>{x.maDev != null ? `${x.maDev >= 0 ? '+' : ''}${x.maDev}%` : '—'}</td>
                      <td className="bold">{x.level || '—'}</td>
                      <td style={{ fontSize: 11 }}>{x.act || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="panel" style={{ marginBottom: 10 }}>
            <h3>ETF 底仓观察<span className="page-tag">点名看日K</span></h3>
            <table className="tbl compact">
              <thead><tr><th>ETF</th><th>定位</th><th>现价</th><th>涨跌</th><th>成交额</th><th>特点</th></tr></thead>
              <tbody>
                {etfs.map((e) => (
                  <tr key={`${e.code}-${e.index}`}>
                    <td className="name"><span className="name-link" onClick={() => onOpenStock?.(e.code, e.name)}>{e.name}</span><small> {e.code}</small></td>
                    <td><span className="label">{e.role}</span></td>
                    <td>{fmtNum(e.price)}</td>
                    <td className={cls(e.pct)}>{fmtPct(e.pct)}</td>
                    <td className="muted">{fmtMoney(e.amount)}</td>
                    <td className="muted" style={{ fontSize: 11 }}>{e.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <details className="panel v2-fold">
            <summary>🗺 红利策略方案对比（4 大主流指数）</summary>
            <div className="plan-grid" style={{ marginTop: 8 }}>
              {strategies.map((s) => (
                <div className={`plan-card ${s.key === '930955' ? 'rec' : ''}`} key={s.key}>
                  <div className="plan-head"><span className="plan-name">{s.name}</span><span className={`plan-fit ${s.key === '930955' ? 'rec' : ''}`}>{s.fit}</span></div>
                  <div className="plan-rule">{s.rule}</div>
                  <div className="plan-foot">{s.use}</div>
                </div>
              ))}
            </div>
          </details>
        </>
      )}

      {tab === 'stocks' && d && (
        <div className="panel">
          <div className="toolbar" style={{ flexWrap: 'wrap', gap: 8, marginBottom: 8, fontSize: 12 }}>
            <label>股息 <select className="date-select" value={minYield} onChange={(e) => setMinYield(+e.target.value)}><option value={3}>≥3%</option><option value={4}>≥4%</option><option value={5}>≥5%</option><option value={6}>≥6%</option></select></label>
            <label>连分红 <select className="date-select" value={minYears} onChange={(e) => setMinYears(+e.target.value)}><option value={5}>≥5年</option><option value={8}>≥8年</option><option value={10}>≥10年</option></select></label>
            <label>派息 <select className="date-select" value={maxPayout} onChange={(e) => setMaxPayout(+e.target.value)}><option value={60}>≤60%</option><option value={80}>≤80%</option><option value={100}>≤100%</option></select></label>
            <label>排序 <select className="date-select" value={sort} onChange={(e) => setSort(e.target.value)}><option value="score">综合分</option><option value="yield">股息率</option><option value="stable">抗跌分</option><option value="dd">回撤小</option></select></label>
            <label className="auto-label"><input type="checkbox" checked={onlyCore} onChange={(e) => setOnlyCore(e.target.checked)} /> 核心池</label>
          </div>
          {rows.length === 0 ? <div className="empty">当前条件下无候选</div> : (
            <table className="tbl compact">
              <thead><tr><th>股票</th><th>行业</th><th>现价</th><th>实时股息</th><th>分红</th><th>抗跌分</th><th>回撤</th><th>派息率</th></tr></thead>
              <tbody>
                {rows.slice(0, 60).map((r) => (
                  <tr key={r.code}>
                    <td className="name"><span className="name-link" onClick={() => onOpenStock?.(r.code, r.name)}>{r.name}</span><small> {r.code}</small></td>
                    <td className="muted">{r.industry || '—'}</td>
                    <td>{fmtNum(r.price)}</td>
                    <td className="up bold">{fmtNum(yieldOf(r), 2, '%')}</td>
                    <td>{r.years}年</td>
                    <td className="bold">{r.stabilityScore ?? '—'}</td>
                    <td className={r.maxDrawdownPct < -25 ? 'down' : 'muted'}>{fmtPct(r.maxDrawdownPct, 1)}</td>
                    <td className={r.payout > 70 ? 'warn' : 'muted'}>{fmtNum(r.payout, 0, '%')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {tab === 'calc' && d && (
        <>
          <div className="panel" style={{ marginBottom: 10 }}>
            <h3>现金流测算</h3>
            <div className="cash-grid">
              <label>目标月股息（元）<input className="date-select" type="number" min="100" step="500" value={targetMonthly} onChange={(e) => setTargetMonthly(Math.max(0, +e.target.value || 0))} /></label>
              <div>按 Top10 股息 <b className="up">{fmtNum(avgYield, 2, '%')}</b> 需本金 <b className="up">{needPrincipal == null ? '—' : `${(needPrincipal / 10000).toFixed(1)}万`}</b></div>
              <div className="muted">100万约 <b>{annual ? `${(annual / 10000).toFixed(2)}万/年` : '—'}</b>（月均 {monthly ? `${(monthly / 1000).toFixed(1)}千` : '—'}）</div>
            </div>
          </div>

          <div className="panel">
            <h3>长线回测 · 一次性 vs 月定投{btLoading && <span className="page-tag">计算中…</span>}</h3>
            <div className="toolbar" style={{ gap: 10, marginBottom: 8, fontSize: 12 }}>
              <label>年限 <select className="date-select" value={btYears} onChange={(e) => setBtYears(+e.target.value)}><option value={3}>3年</option><option value={5}>5年</option><option value={10}>10年</option></select></label>
              <label>月定投 <input className="date-select" type="number" min="100" step="100" value={btMonthly} onChange={(e) => setBtMonthly(Math.max(100, +e.target.value || 100))} style={{ width: 80 }} /></label>
            </div>
            <table className="tbl compact">
              <thead><tr><th>ETF</th><th>一次总收/年化</th><th>一次回撤</th><th>定投期末/年化</th><th>定投回撤</th><th>结论</th></tr></thead>
              <tbody>
                {(bt?.rows || []).filter((r) => r.ok).map((r) => (
                  <tr key={r.code}>
                    <td className="name"><span className="name-link" onClick={() => onOpenStock?.(r.code, r.name)}>{r.name}</span><small> {r.code}</small></td>
                    <td className={cls(r.hold.totalReturn)}>{fmtPct(r.hold.totalReturn, 1)} / {fmtPct(r.hold.cagr, 1)}</td>
                    <td className="down">{fmtPct(r.hold.maxDrawdown, 1)}</td>
                    <td className={cls(r.dca.totalReturn)}><b>{fmtMoney(r.dca.finalValue)}</b> ({fmtPct(r.dca.cagr, 1)})</td>
                    <td className="down">{fmtPct(r.dca.maxDrawdown, 1)}</td>
                    <td className="bold">{r.conclusion}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
