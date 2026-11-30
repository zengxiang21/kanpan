// 杠杆与流动性 v2：6 KPI 一览 + 3 分区 Tab（总览极值 / 两融爆仓 / 全球锚），消除重复展示与长文说明
import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import { fmtPct, pctCls } from '../lib/format.js';
import LiquidityGuide from './LiquidityGuide.jsx';
import PctTrendChart from './PctTrendChart.jsx';

function Sparkline({ points, height = 56, color = 'var(--accent)' }) {
  if (!points || points.length < 2) return <div className="muted" style={{ fontSize: 12 }}>暂无趋势</div>;
  const vals = points.map((p) => p[1]);
  const min = Math.min(...vals), max = Math.max(...vals), span = max - min || 1;
  const W = 300, H = height, step = W / (points.length - 1);
  const d = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${(i * step).toFixed(1)},${(H - ((p[1] - min) / span) * (H - 6) - 3).toFixed(1)}`).join(' ');
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} preserveAspectRatio="none" style={{ display: 'block' }}>
      <path d={`${d} L${W},${H} L0,${H} Z`} fill={color} opacity="0.10" />
      <path d={d} fill="none" stroke={color} strokeWidth="1.6" />
      <text x={W - 2} y={11} textAnchor="end" fontSize="11" fill="var(--muted)">{points[points.length - 1][1]}</text>
    </svg>
  );
}

function LeverageBullet({ ratio, min, max }) {
  const AXIS_MAX = 3.2, W = 300, H = 56, padL = 32, padR = 40, padT = 6, iw = W - padL - padR;
  const x = (v) => padL + ((Math.min(Math.max(v, min), AXIS_MAX) - min) / (AXIS_MAX - min)) * iw;
  const zones = [{ from: min, to: 2.3, fill: 'var(--down)', label: '出清' }, { from: 2.3, to: 2.8, fill: 'var(--muted)', label: '中性' }, { from: 2.8, to: AXIS_MAX, fill: 'var(--up)', label: '过热' }];
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} style={{ display: 'block' }}>
      {zones.map((z) => <rect key={z.label} x={x(z.from)} y={padT} width={Math.max(0, x(z.to) - x(z.from))} height={14} fill={z.fill} opacity="0.16" />)}
      <rect x={padL} y={padT} width={Math.max(0, x(ratio) - padL)} height={14} fill="var(--accent)" opacity="0.9" rx="2" />
      <line x1={x(ratio)} y1={padT - 2} x2={x(ratio)} y2={padT + 16} stroke="var(--accent)" strokeWidth="1.8" />
      {zones.map((z) => <text key={z.label} x={(x(z.from) + x(z.to)) / 2} y={padT + 27} textAnchor="middle" fontSize="9" fill="var(--muted)">{z.label}</text>)}
      <text x={padL} y={H - 4} fontSize="9" fill="var(--muted)">{min}%</text>
      <text x={x(AXIS_MAX)} y={H - 4} textAnchor="end" fontSize="9" fill="var(--muted)">{AXIS_MAX}%</text>
      {max > AXIS_MAX && <text x={W - 2} y={padT + 11} textAnchor="end" fontSize="9" fill="var(--up)">»{max}%</text>}
      <text x={x(ratio)} y={padT + 44} textAnchor="middle" fontSize="11" fill="var(--accent)">当前 {ratio}%</text>
    </svg>
  );
}

function PctBar({ pct, label }) {
  if (pct == null) return <span className="muted">-</span>;
  return <span className={pct >= 90 ? 'up' : pct >= 70 ? 'warn' : pct >= 30 ? '' : 'down'} style={{ fontWeight: 600 }}>{pct}%{label ? ` · ${label}` : ''}</span>;
}

const RISK_ORDER = { critical: 4, high: 3, mid: 2, watch: 1, low: 0 };
const RISK_LABEL = { critical: <span className="up bold">危险</span>, high: <span className="up">高</span>, mid: <span className="warn">偏高</span>, watch: <span className="warn">观察</span>, low: <span className="muted">—</span> };

function globalVerdict(tsy) {
  if (!tsy) return '';
  const y10 = (tsy.rows || []).find((r) => r.id === 'DGS10');
  const dxy = (tsy.globals || []).find((g) => g.id === 'DTWEXBGS');
  const vix = (tsy.globals || []).find((g) => g.id === 'VIXCLS');
  const tight = [];
  if (y10?.pct1y >= 80) tight.push(`美债10Y ${y10.value}%`);
  if (dxy?.pct1y >= 85) tight.push(`美元高位(${dxy.pct1y}%)`);
  if (vix?.value >= 25) tight.push(`VIX ${vix.value}`);
  return tight.length ? `外围偏紧（${tight.join(' + ')}）→ 竞价不追高` : '全球流动性正常，按国内情绪周期节奏操作';
}

function liquidityScore({ amountDeltaPct, buyYi, buyVs20dPct, ratio, tsy }) {
  const parts = [];
  const volScore = amountDeltaPct != null ? (amountDeltaPct >= 5 ? 40 : amountDeltaPct >= 0 ? 32 : amountDeltaPct >= -10 ? 20 : 8)
    : buyVs20dPct != null ? (buyVs20dPct >= 10 ? 38 : buyVs20dPct >= 0 ? 32 : buyVs20dPct >= -10 ? 20 : 10) : 24;
  const volNote = amountDeltaPct != null ? `较昨 ${amountDeltaPct > 0 ? '+' : ''}${amountDeltaPct.toFixed(1)}%`
    : buyVs20dPct != null ? `融资买 ${buyYi ?? '-'}亿 (${buyVs20dPct > 0 ? '+' : ''}${buyVs20dPct}%)` : '中性';
  parts.push({ name: '量能', weight: 40, score: volScore, note: volNote });

  const levScore = ratio == null ? 20 : ratio <= 2.3 ? 26 : ratio <= 2.6 ? 35 : ratio <= 2.8 ? 20 : 8;
  parts.push({ name: '杠杆', weight: 35, score: levScore, note: ratio != null ? `水位 ${ratio}%` : '—' });

  const vix = (tsy?.globals || []).find((g) => g.id === 'VIXCLS');
  const dxy = (tsy?.globals || []).find((g) => g.id === 'DTWEXBGS');
  let outScore = vix?.value >= 25 ? 5 : vix?.value >= 18 ? 14 : 25;
  if (dxy?.pct1y >= 85 && outScore > 14) outScore = 18;
  parts.push({ name: '外围', weight: 25, score: outScore, note: vix?.value != null ? `VIX ${vix.value}` : '平稳' });

  const total = parts.reduce((a, p) => a + p.score, 0);
  const level = total >= 75 ? { label: '充沛', cls: 'down' } : total >= 50 ? { label: '正常', cls: '' } : total >= 30 ? { label: '偏紧', cls: 'warn' } : { label: '枯竭', cls: 'up' };
  return { total, level, parts };
}

export default function LiquidityPage({ tick, onOpenPage }) {
  const [tab, setTab] = useState('overview'); // overview | margin | global
  const [margin, setMargin] = useState(null);
  const [liq, setLiq] = useState(null);
  const [tsy, setTsy] = useState(null);
  const [fed, setFed] = useState(null);
  const [archive, setArchive] = useState(null);

  useEffect(() => {
    const load = () => {
      api('margin').then((d) => d && !d.error && setMargin(d)).catch(() => {});
      api('liquidation').then((d) => d && !d.error && setLiq(d)).catch(() => {});
      api('treasury?limit=120').then((d) => d && !d.error && setTsy(d)).catch(() => {});
      api('fed').then((d) => d && !d.error && setFed(d)).catch(() => {});
      api('liquidity/archive').then((d) => d && !d.error && setArchive(d)).catch(() => {});
    };
    load();
    const t = setInterval(load, 5 * 60_000);
    return () => clearInterval(t);
  }, []);

  const sc = liquidityScore({ amountDeltaPct: tick?.amountDeltaPct, buyYi: margin?.buyYi, buyVs20dPct: margin?.buyVs20dPct, ratio: margin?.ratio, tsy });
  const vix = (tsy?.globals || []).find((g) => g.id === 'VIXCLS');
  const amt = tick?.amount2m || tick?.prevAmount || 0;

  return (
    <div className="page">
      <h2 className="page-title">💧 杠杆与流动性<span className="page-tag">量能 · 两融 · 爆仓压力 · 全球锚</span></h2>

      {/* 顶部 6 KPI 一览 */}
      <div className="v2-kpi-row" style={{ marginBottom: 10 }}>
        <div className="v2-kpi"><span className="k">流动性评分</span><span className={`v ${sc.level.cls}`}>{sc.total} <small>{sc.level.label}</small></span><span className="s">量能+杠杆+外围</span></div>
        <div className="v2-kpi"><span className="k">两市成交额</span><span className="v">{amt ? `${(amt / 1e12).toFixed(2)}万亿` : '-'}</span><span className="s">{tick?.amountDeltaPct != null ? `较昨 ${tick.amountDeltaPct > 0 ? '+' : ''}${tick.amountDeltaPct.toFixed(1)}%` : '上一交易日'}</span></div>
        <div className="v2-kpi"><span className="k">融资余额</span><span className="v">{margin?.balanceWanYi ?? '-'}万亿</span><span className="s">{margin?.date || '--'}</span></div>
        <div className="v2-kpi"><span className="k">杠杆水位</span><span className={`v ${margin?.ratio >= 2.8 ? 'up' : margin?.ratio >= 2.6 ? 'warn' : ''}`}>{margin?.ratio ?? '-'}%</span><span className="s">历史分位 {margin?.pctAll ?? '--'}%</span></div>
        <div className="v2-kpi"><span className="k">爆仓压力</span><span className={`v ${liq?.level?.cls || ''}`}>{liq?.score ?? '-'}/100</span><span className="s">{liq?.level?.label || '—'}</span></div>
        <div className="v2-kpi"><span className="k">VIX 恐慌</span><span className={`v ${vix?.value >= 25 ? 'up' : vix?.value >= 18 ? 'warn' : ''}`}>{vix?.value ?? '-'}</span><span className="s">美债10Y {tsy?.rows?.[0]?.value ?? '-'}%</span></div>
      </div>

      {/* 3 分区 Tab */}
      <div className="sub-nav-bar" style={{ marginBottom: 10 }}>
        <button className={`sub-nav-btn ${tab === 'overview' ? 'active' : ''}`} onClick={() => setTab('overview')}>💧 总览与极值</button>
        <button className={`sub-nav-btn ${tab === 'margin' ? 'active' : ''}`} onClick={() => setTab('margin')}>⚡ 两融与爆仓</button>
        <button className={`sub-nav-btn ${tab === 'global' ? 'active' : ''}`} onClick={() => setTab('global')}>🌍 全球锚与托底</button>
      </div>

      {tab === 'overview' && (
        <>
          <div className="panel" style={{ marginBottom: 10 }}>
            <h3>评分构成<span className="page-tag">预测全天 {tick?.amountForecast ? `${(tick.amountForecast / 1e12).toFixed(2)}万亿` : '—'} · 较20日均 {tick?.amountVsAvg20 != null ? `${tick.amountVsAvg20 > 0 ? '+' : ''}${tick.amountVsAvg20}%` : '—'}</span></h3>
            <div className="env-parts">
              {sc.parts.map((p) => (
                <div className="env-part" key={p.name}>
                  <div className="env-part-head"><span>{p.name} <small className="muted">{p.note}</small></span><span className="muted">{p.score}/{p.weight}</span></div>
                  <div className="bar-track slim"><div className="bar-fill" style={{ width: `${(p.score / p.weight) * 100}%` }} /></div>
                </div>
              ))}
            </div>
          </div>

          <div className="panel" style={{ marginBottom: 10 }}>
            <h3>距历史极值刻度<span className="page-tag">2015 至今两融水位</span></h3>
            {!margin?.extremes ? <div className="empty">计算中…</div> : (
              <>
                <div className="cards" style={{ marginBottom: 8 }}>
                  <div className="card"><div className="k">区间位置</div><div className="v">{margin.extremes.ratioPosition}%</div><div className="note">底 {margin.extremes.ratioMin.value}% ~ 顶 {margin.extremes.ratioMax.value}%</div></div>
                  <div className="card"><div className="k">距历史顶</div><div className="v down">{margin.extremes.distToTop.pct}%</div><div className="note">差 {margin.extremes.distToTop.yi.toLocaleString()} 亿</div></div>
                  <div className="card"><div className="k">距历史底</div><div className="v up">+{margin.extremes.distToBottom.pct}%</div><div className="note">高 {margin.extremes.distToBottom.yi.toLocaleString()} 亿</div></div>
                </div>
                <LeverageBullet ratio={margin.ratio} min={margin.extremes.ratioMin.value} max={margin.extremes.ratioMax.value} />
                <div style={{ marginTop: 10 }}>
                  <PctTrendChart points={margin.extremes.ratioPctTrend} />
                </div>
              </>
            )}
          </div>

          <details className="panel v2-fold">
            <summary>📅 每日流动性档案（共 {archive?.total ?? 0} 天 · 近 15 日明细）</summary>
            <div style={{ marginTop: 8 }}>
              {(archive?.days || []).length > 0 ? (
                <table className="tbl compact">
                  <thead><tr><th>两融日</th><th>余额(万亿)</th><th>较上日</th><th>水位</th><th>爆仓分</th><th>美债10Y</th><th>VIX</th></tr></thead>
                  <tbody>
                    {archive.days.slice().reverse().slice(0, 15).map((d, i, arr) => {
                      const prev = arr[i + 1];
                      const dBal = prev && d.balanceYi != null && prev.balanceYi != null ? d.balanceYi - prev.balanceYi : null;
                      return (
                        <tr key={d.marginDate} className={i === 0 ? 'row-today' : ''}>
                          <td className="name">{d.marginDate}</td>
                          <td className="bold">{d.balanceWanYi ?? '-'}</td>
                          <td className={dBal > 0 ? 'up' : dBal < 0 ? 'down' : 'muted'}>{dBal != null ? `${dBal > 0 ? '+' : ''}${dBal}亿` : '-'}</td>
                          <td>{d.ratio ?? '-'}%</td>
                          <td>{d.liqScore ?? '-'}</td>
                          <td>{d.tsy?.['美债10Y']?.value ?? '-'}%</td>
                          <td className="muted">{d.globals?.VIX?.value ?? '-'}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              ) : <div className="empty">档案建立中…</div>}
            </div>
          </details>
        </>
      )}

      {tab === 'margin' && (
        <>
          <div className="panel" style={{ marginBottom: 10 }}>
            <h3>融资盘强平压力<span className="page-tag">{liq?.marginDate || '—'} · 评分 {liq?.score ?? '-'}/100</span></h3>
            {!liq ? <div className="empty">加载中…</div> : (
              <>
                {liq.impacts?.length > 0 && (
                  <div className="v2-strip" style={{ marginBottom: 8 }}>{liq.impacts.join(' · ')}</div>
                )}
                {liq.heavyStocks?.length > 0 && (
                  <table className="tbl compact">
                    <thead><tr><th>重仓股</th><th>压力</th><th>融资额</th><th>占流通</th><th>偿还/买入</th><th>净买</th><th>涨跌</th></tr></thead>
                    <tbody>
                      {[...liq.heavyStocks].sort((a, b) => (RISK_ORDER[b.riskLevel] ?? 0) - (RISK_ORDER[a.riskLevel] ?? 0)).map((h) => (
                        <tr key={h.code} className={h.riskLevel === 'critical' ? 'row-today' : ''}>
                          <td className="name">{h.name}<small> {h.code}</small></td>
                          <td>{RISK_LABEL[h.riskLevel] || RISK_LABEL.low}</td>
                          <td>{h.marginYi}亿</td>
                          <td className={h.ratio >= 5 ? 'warn' : ''}>{h.ratio}%</td>
                          <td className={(h.repayRatio ?? 0) >= 1.5 ? 'up' : ''}>{h.repayRatio ?? '-'}</td>
                          <td className={h.netYi >= 0 ? 'up' : 'down'}>{h.netYi != null ? `${h.netYi}亿` : '-'}</td>
                          <td className={pctCls(h.pct)}>{h.pct != null ? fmtPct(h.pct) : '-'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </>
            )}
          </div>

          {margin && (
            <div className="panel">
              <h3>两融余额 & 买入趋势<span className="page-tag">净买 {margin.netBuyYi}亿 · 5日 {margin.chg5d > 0 ? '+' : ''}{margin.chg5d}% · 融券 {margin.shortBalYi ?? '-'}亿</span></h3>
              <div className="row2">
                <div>
                  <div className="muted" style={{ fontSize: 11, marginBottom: 4 }}>融资余额趋势（亿）</div>
                  <Sparkline points={margin.trend} />
                </div>
                <div>
                  <div className="muted" style={{ fontSize: 11, marginBottom: 4 }}>融资买入额趋势（亿）</div>
                  <Sparkline points={margin.buyTrend} />
                </div>
              </div>
            </div>
          )}
        </>
      )}

      {tab === 'global' && (
        <>
          {fed && (
            <div className="panel" style={{ marginBottom: 10 }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, fontSize: 12.5 }}>
                <b>🏛 美联储 FOMC</b>
                <span>利率 <b>{fed.latestMeeting?.range || '—'}%</b>（{fed.latestMeeting?.actionZh} · {fed.latestMeeting?.tally}）</span>
                <span>
                  鹰鸽指数{' '}
                  <b className={fed.hawkDove?.tone === 'hawk' ? 'up' : fed.hawkDove?.tone === 'dove' ? 'down' : ''}>
                    {fed.hawkDove?.latest != null ? `${fed.hawkDove.latest > 0 ? '+' : ''}${fed.hawkDove.latest} ${fed.hawkDove.label}` : '—'}
                  </b>
                </span>
                <span>票委中位 <b>{fed.dotSummary?.voterMedianText || '—'}</b>（年底 {fed.dotSummary?.voterMedianRange || '—'}%）</span>
                <span style={{ flex: 1 }} />
                <button type="button" className="mini active-mini" onClick={() => onOpenPage?.('fed')}>
                  完整 FOMC 追踪 →
                </button>
              </div>
            </div>
          )}
          <div className="panel" style={{ marginBottom: 10 }}>
            <h3>🌍 全球流动性锚<span className="page-tag">美债 · 美元 · VIX · 汇率</span></h3>
            {!tsy ? <div className="empty">加载中…</div> : (
              <>
                <div className="v2-strip" style={{ marginBottom: 8 }}>{globalVerdict(tsy)}</div>
                {tsy.globals?.length > 0 && (
                  <div className="cards" style={{ marginBottom: 10 }}>
                    {tsy.globals.map((g) => (
                      <div className="card" key={g.id}>
                        <div className="k">{g.name}</div>
                        <div className={`v ${g.id === 'VIXCLS' && g.value >= 25 ? 'up' : ''}`}>{g.value}</div>
                        <div className="note">日变 {g.change != null ? `${g.change > 0 ? '+' : ''}${g.change}` : '-'}{g.pct1y != null ? ` · 1年 ${g.pct1y}%` : ''}</div>
                      </div>
                    ))}
                  </div>
                )}
                <table className="tbl compact" style={{ marginBottom: 8 }}>
                  <thead><tr><th>品种</th><th>最新</th><th>日变</th><th>1年分位</th><th>10年分位</th><th>位置</th></tr></thead>
                  <tbody>
                    {(tsy.rows || []).map((r) => (
                      <tr key={r.id}>
                        <td className="name">{r.short}<small> {r.date}</small></td>
                        <td className="bold">{r.value}%</td>
                        <td className={r.change >= 0 ? 'up' : 'down'}>{r.change != null ? `${r.change > 0 ? '+' : ''}${r.change}` : '-'}</td>
                        <td><PctBar pct={r.pct1y} /></td>
                        <td><PctBar pct={r.pct10y} /></td>
                        <td className={r.level?.cls}>{r.level?.label}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {tsy.pctTrend && <PctTrendChart points={tsy.pctTrend.points} />}
              </>
            )}
          </div>
          <LiquidityGuide margin={margin} />
        </>
      )}
    </div>
  );
}
