// ETF 作战：保留并优化原动量轮动(前复权+拥挤度+分时VWAP执行价) + 新增独立「核心卫星(长线组合)」Tab
import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import EtfValPanel from './EtfValPanel.jsx';
import CandleChart from './CandleChart.jsx';
import TempPanel from './TempPanel.jsx';

const TABS = [
  ['rotation', '🎯 动量轮动'],
  ['core_sat', '🛡 核心卫星（长线组合）'],
  ['dip_long', '📉 低吸与长线'],
  ['all_bt', '📊 全部ETF与回测'],
];

const SLEEVES = ['全部', 'A股进攻', 'A股价值', '跨境T+0', '避险T+0'];
const REGIME_COLOR = { hot: 'var(--up)', warm: 'var(--up)', cool: '#f0883e', freeze: 'var(--down)' };

function SigBadge({ s }) {
  if (!s || s === '观望' || s === '分时不可用') return <span className="muted" style={{ fontSize: 11 }}>{s || '—'}</span>;
  const buy = s.includes('买');
  return (
    <em className={'yd-badge ' + (s === '低吸买' ? 'yd-warn' : s === '突破买' ? 'yd-severe' : 'yd-info')}
      style={buy ? { background: 'rgba(248,81,73,.18)', color: '#f85151' } : {}}>{s}</em>
  );
}

function TBadge({ k }) {
  return <span className={'db-badge ' + (k === 'T+0' ? 'db-high' : '')} style={{ fontSize: 10 }}>{k}</span>;
}

function SrMini({ sr, alert: al }) {
  if (!sr) return <span className="muted">—</span>;
  const fmt = (lv, tag, side) => {
    if (!lv) return null;
    const urgent = al?.side === side;
    return (
      <span className={urgent ? (side === 'support' ? 'up bold' : 'down bold') : 'muted'} style={{ fontSize: 11 }}>
        {tag}{lv.price}({lv.dist >= 0 ? '+' : ''}{lv.dist}%){urgent ? '!' : ''}
      </span>
    );
  };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
      {fmt(sr.support, '支 ', 'support')}
      {fmt(sr.pressure, '压 ', 'pressure')}
    </div>
  );
}

export default function EtfOpsPage({ onOpenStock }) {
  const [d, setD] = useState(null);
  const [tab, setTab] = useState('rotation');
  const [sleeve, setSleeve] = useState('全部');
  const [baseMode, setBaseMode] = useState('timing'); // timing=乖离择时(10~40%) | perm=等权25% | rp=风险平价
  const [acctStage, setAcctStage] = useState('new'); // new=首次建仓/新资金 | hold=已有持仓维护
  const [budgetWan, setBudgetWan] = useState(() => {
    try { const v = Number(localStorage.getItem('kanpan_cs_budget_wan')); return v > 0 ? v : 10; } catch { return 10; }
  });
  const [tranches, setTranches] = useState(() => {
    try { const v = Number(localStorage.getItem('kanpan_cs_tranches')); return v >= 2 && v <= 20 ? v : 8; } catch { return 8; }
  });
  const saveBudget = (v) => {
    const n = Math.max(0.5, Math.min(10000, Number(v) || 10));
    setBudgetWan(n);
    try { localStorage.setItem('kanpan_cs_budget_wan', String(n)); } catch { /* ignore */ }
  };
  const saveTranches = (v) => {
    const n = Math.max(2, Math.min(20, Math.round(Number(v) || 8)));
    setTranches(n);
    try { localStorage.setItem('kanpan_cs_tranches', String(n)); } catch { /* ignore */ }
  };
  const [dipMode, setDipMode] = useState('rsi2'); // rsi2=强趋势RSI(2)低吸(默认正期望) | ma10=原缩量回踩MA10
  const [longSub, setLongSub] = useState('dip'); // dip=长线抄底 | temp=温度计 | plan=行业方案
  const [allQ, setAllQ] = useState('');
  const [allSort, setAllSort] = useState('pctDown');
  const [etfKline, setEtfKline] = useState(null);

  useEffect(() => {
    const load = () => api('etfops').then((x) => x && !x.error && setD(x)).catch(() => {});
    load();
    const t = setInterval(load, 45_000);
    return () => clearInterval(t);
  }, []);

  const regime = d?.regime || {};
  const rColor = REGIME_COLOR[regime.level] || 'var(--muted)';
  const rot = d?.rotation || null;
  const rotRows = (rot?.rows || []).filter((r) => sleeve === '全部' || r.sleeve === sleeve);
  const cs = d?.coreSatellite || null;
  const coreBaseRows = cs?.coreBase?.rows || [];
  const sat = cs?.satellite || null;
  const satAct = sat?.action || null;
  const satTarget = sat?.target || null;
  const satRows = sat?.rows || [];
  const shortRows = d?.short || [];
  const dipRows = d?.dip || [];
  const dipRsi2Rows = d?.dipRsi2 || [];
  const longRows = d?.long || [];
  const bt = d?.backtest || {};

  const modeBadge = rot?.mode === 'rotate'
    ? { txt: '🟢 动量轮动进攻', cls: 'lb-high' }
    : rot?.mode === 'defensive_mix'
      ? { txt: '🟡 防御配比', cls: 'lb-warn' }
      : rot?.mode === 'safe_haven'
        ? { txt: '🛡 自动切避险', cls: 'lb-warn' }
        : { txt: '⚪ 空仓防守', cls: '' };

  const satBadge = satAct?.type === 'rebalance' || satAct?.type === 'init'
    ? { txt: '🔄 触发调仓', cls: 'lb-high' }
    : satAct?.type === 'stop_to_bond' || satAct?.type === 'safe_haven'
      ? { txt: '🛡 国债避险', cls: 'lb-warn' }
      : satAct?.type === 'buffer_hold'
        ? { txt: '🛡 缓冲护仓', cls: 'lb-green' }
        : satAct?.type === 'wait_friday'
          ? { txt: '⏳ 待周五确认', cls: 'lb-warn' }
          : { txt: '✅ 持仓不动', cls: 'lb-green' };

  return (
    <div className="page">
      <h2 className="page-title">
        🚀 ETF 作战
        <span className="page-tag">斜率×R²动量轮动(前复权) · 核心卫星长线组合 · {d?.day || '—'}</span>
      </h2>

      {/* 顶部大盘 + RSRS 择时状态条 */}
      <div className="panel" style={{ marginBottom: 10, borderLeft: `4px solid ${rColor}`, padding: '10px 12px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <b style={{ fontSize: 17, color: rColor }}>{regime.label || '加载中'}</b>
          {regime.score != null && <span className="v2-pill">大盘环境 <b>{regime.score}</b>分</span>}
          {rot?.rsrs && (
            <span className="v2-pill" title="沪深300 18日高低价 RSRS 修正标准分">
              沪深300 RSRS <b className={rot.rsrs.modZ >= 0.6 ? 'up' : rot.rsrs.modZ <= -0.6 ? 'down' : ''}>{rot.rsrs.modZ}</b>（{rot.rsrs.signal}）
            </span>
          )}
          <span className="muted" style={{ fontSize: 11.5 }}>
            周期 {regime.cycleStage || '—'}{regime.advancers != null ? ` · 涨${regime.advancers}/跌${regime.decliners}` : ''}
          </span>
        </div>
      </div>

      {/* 4 个清晰工作区（原 3 个完整保留 + 新增独立「核心卫星」长线组合） */}
      <div className="sub-nav-bar" style={{ marginBottom: 10 }}>
        {TABS.map(([k, label]) => (
          <button key={k} className={`sub-nav-btn ${tab === k ? 'active' : ''}`} onClick={() => setTab(k)}>{label}</button>
        ))}
      </div>

      {/* ① 动量轮动（23只全天候 · 同集群去重 + 25%防打脸提示 + 刚转强雷达 + 具体买点） */}
      {tab === 'rotation' && (
        <>
          {d?.todaysBook?.rows?.length > 0 && (
            <div className="panel" style={{ marginBottom: 10, borderColor: 'var(--up)' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>
                <h3 style={{ margin: 0 }}>📋 今日作战清单<span className="page-tag">去重合并 · 同赛道只取一只 · 最多 6 只</span></h3>
                <span className="flex-sp" />
                <span className="muted" style={{ fontSize: 11 }}>买不过来时只看这一张卡</span>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: 6 }}>
                {d.todaysBook.rows.map((b) => (
                  <div key={b.code} className="v2-pick-card" style={{ padding: '7px 9px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
                      <span className="lb lb-high">{b.role}</span>
                      <span className="name-link bold" onClick={() => onOpenStock?.(b.code, b.name)}>{b.name}</span>
                      {b.reboundQ && <span className="lb lb-warn" title="动量转负但 V 型重启豁免入池">⟳</span>}
                      <span className="flex-sp" />
                      <b>{b.price ?? '—'}</b>
                    </div>
                    {b.hint && <div style={{ fontSize: 11, marginTop: 2 }}>{b.hint}</div>}
                  </div>
                ))}
              </div>
              <div className="muted" style={{ fontSize: 10.5, marginTop: 5 }}>{d.todaysBook.note}</div>
            </div>
          )}
          <div className="panel" style={{ marginBottom: 10, borderColor: rot?.mode === 'rotate' ? 'var(--up)' : '#f0883e' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>
              <span className={`lb ${modeBadge.cls}`}>{modeBadge.txt}</span>
              <b style={{ fontSize: 14 }}>{rot?.headline || '正在计算核心 ETF 动量轮动…'}</b>
              <span className="flex-sp" />
              <span className="muted" style={{ fontSize: 11 }}>
                达标权益 {rot?.qualifiedCount ?? 0} 只 · 避险 {rot?.havenCount ?? 0} 只
              </span>
            </div>
            {rot?.bufferNote && (
              <div style={{ fontSize: 12, padding: '5px 9px', marginBottom: 8, borderRadius: 6, background: 'rgba(128,128,128,.08)' }}>
                <b>今日指令：</b>{rot.bufferNote}
              </div>
            )}
            {rot?.reboundWatch?.length > 0 && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginBottom: 8, fontSize: 11.5 }}>
                <span className="lb lb-warn">⚡ 刚转强观察（站MA20且5日≥4%，20日斜率待翻正）</span>
                {rot.reboundWatch.map((w) => (
                  <span key={w.code} className="v2-pill" style={{ cursor: 'pointer' }} onClick={() => onOpenStock?.(w.code, w.name)}>
                    <b>{w.name}</b> <span className="up">5日+{w.ret5}%</span>
                  </span>
                ))}
              </div>
            )}

            {rot?.targets?.length > 0 ? (
              <div className="v2-pick-grid">
                {rot.targets.map((t, i) => (
                  <div key={t.code} className="v2-pick-card" style={{ borderColor: i === 0 ? 'var(--up)' : undefined }}>
                    <div className="v2-pick-head">
                      <span className="lb lb-high">{i === 0 ? '🥇 主仓' : '🥈 辅仓'}</span>
                      <span className="name-link bold" onClick={() => onOpenStock?.(t.code, t.name)}>{t.name}</span>
                      <small className="muted">{t.code}</small>
                      <TBadge k={t.kind} />
                      <span className="muted" style={{ fontSize: 11 }}>{t.cluster || t.sleeve}</span>
                      <span className="flex-sp" />
                      <b className="up" style={{ fontSize: 13 }}>动量 {t.momScore}</b>
                    </div>
                    <div className="v2-pick-meta">
                      <span>现价 <b>{t.price}</b>（<b className={(t.pct ?? 0) >= 0 ? 'up' : 'down'}>{t.pct != null ? `${t.pct >= 0 ? '+' : ''}${t.pct}%` : '—'}</b>）</span>
                      <span>20日 <b className={(t.ret20 ?? 0) >= 0 ? 'up' : 'down'}>{t.ret20 != null ? `${t.ret20 >= 0 ? '+' : ''}${t.ret20}%` : '—'}</b></span>
                      <span>距MA20 <b className="up">+{t.ma20Dist}%</b></span>
                      <span>盘中 <SigBadge s={t.signal} /></span>
                    </div>
                    <div style={{ fontSize: 11.5, marginTop: 2 }}>
                      {t.execHint || `低吸 ≤${t.pbBuy ?? '—'} · 不追 ${t.chaseMax ?? '—'} · 破 MA20(${t.ma20}) 轮出`}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="empty">当前所有权益及避险资产均未站稳 MA20，建议空仓或货币基金防守</div>
            )}
          </div>

          <div className="panel" style={{ marginBottom: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
              <h3 style={{ margin: 0 }}>📊 23 只轮动排位<span className="page-tag">前复权 20日斜率×R² · 主/辅仓跨集群去重 · 破MA20/溢价&gt;3%/拥挤&gt;90%过滤</span></h3>
              <span className="flex-sp" />
              <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                {SLEEVES.map((s) => (
                  <button key={s} className={`mini ${sleeve === s ? 'active-mini' : ''}`} onClick={() => setSleeve(s)}>{s}</button>
                ))}
              </div>
            </div>
            <div className="usd-table-wrap">
              <table className="tbl compact">
                <thead>
                  <tr><th>#</th><th>ETF</th><th>现价 / 涨跌</th><th>动量分 (R²)</th><th>20日 / 5日</th><th>距MA20</th><th>状态</th></tr>
                </thead>
                <tbody>
                  {rotRows.map((r, idx) => (
                    <tr key={r.code} className={r.qualified && idx < 2 ? 'row-up' : ''}>
                      <td className="muted">{idx + 1}</td>
                      <td className="name">
                        <span className="name-link" onClick={() => onOpenStock?.(r.code, r.name)}><b>{r.name}</b></span>
                        <small> {r.code}</small> <TBadge k={r.kind} />
                        <span className="muted" style={{ marginLeft: 4, fontSize: 10.5 }}>{r.cluster}</span>
                        {r.qdiiPrem != null && <em className={`yd-badge ${r.qdiiPrem > 3 ? 'yd-severe' : 'yd-info'}`} style={{ marginLeft: 3, fontSize: 10 }}>溢{r.qdiiPrem}%</em>}
                      </td>
                      <td>
                        <b>{r.price}</b>{' '}
                        <span className={(r.pct ?? 0) >= 0 ? 'up' : 'down'} style={{ fontSize: 11 }}>
                          {r.pct != null ? `${r.pct >= 0 ? '+' : ''}${r.pct}%` : '—'}
                        </span>
                      </td>
                      <td className={r.momScore > 0 ? 'up bold' : 'down'}>
                        {r.momScore > -900 ? r.momScore : '—'}
                        <small className="muted"> ({r.r2 ?? '—'})</small>
                      </td>
                      <td style={{ fontSize: 11 }}>
                        <span className={(r.ret20 ?? 0) >= 0 ? 'up' : 'down'}>{r.ret20 != null ? `${r.ret20 >= 0 ? '+' : ''}${r.ret20}%` : '—'}</span>
                        {' / '}
                        <span className={(r.ret5 ?? 0) >= 0 ? 'up' : 'down'}>{r.ret5 != null ? `${r.ret5 >= 0 ? '+' : ''}${r.ret5}%` : '—'}</span>
                      </td>
                      <td className={r.aboveMa20 ? 'up' : 'down'} style={{ fontSize: 11 }}>
                        {r.ma20Dist >= 0 ? '+' : ''}{r.ma20Dist}%
                      </td>
                      <td>
                        {r.qualified && r.reboundQ
                          ? <span className="lb lb-warn">⟳ V型重启</span>
                          : r.qualified
                            ? <span className="lb lb-green">✓ 达标</span>
                            : (r.aboveMa20 && !r.premWarn && (r.ret5 ?? 0) >= 4)
                              ? <span className="lb lb-warn">⚡ 刚转强</span>
                              : <span className="muted" style={{ fontSize: 11 }}>✗ {r.blockReason}</span>}
                      </td>
                    </tr>
                  ))}
                  {rotRows.length === 0 && <tr><td colSpan={7} className="empty">加载轮动数据中…</td></tr>}
                </tbody>
              </table>
            </div>
          </div>

          <details className="panel v2-fold">
            <summary>⚡ 盘中分时 VWAP 信号 · 竞价三剑客 ({d?.auction3?.rows?.length || 0}) · 观察单 ({d?.watch?.rows?.length || 0})</summary>
            <div style={{ marginTop: 8 }}>
              {shortRows.length > 0 && (
                <table className="tbl compact" style={{ marginBottom: 8 }}>
                  <thead><tr><th>ETF</th><th>现价/涨幅</th><th>分时信号/偏离</th><th>不追 / 回踩</th><th>支撑/压力</th></tr></thead>
                  <tbody>
                    {shortRows.map((r) => (
                      <tr key={r.code}>
                        <td className="name"><span className="name-link" onClick={() => onOpenStock?.(r.code, r.name)}>{r.name}</span><small> {r.code}</small> <TBadge k={r.kind} /></td>
                        <td><b>{r.price ?? '—'}</b> <span className={(r.pct ?? 0) >= 0 ? 'up' : 'down'} style={{ fontSize: 11 }}>{r.pct != null ? `${r.pct >= 0 ? '+' : ''}${r.pct.toFixed(2)}%` : '—'}</span></td>
                        <td><SigBadge s={r.signal} /> {r.dev != null && <span className="muted" style={{ fontSize: 11 }}>{r.dev >= 0 ? '+' : ''}{r.dev}%</span>}</td>
                        <td style={{ fontSize: 11 }}><span className="down">不追{r.chaseMax ?? '—'}</span> · <span className="up">回踩{r.pbBuy ?? '—'}</span></td>
                        <td><SrMini sr={r.sr} alert={r.srAlert} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {d?.auction3?.rows?.length > 0 && (
                <table className="tbl compact">
                  <thead><tr><th>#</th><th>竞价三剑客</th><th>竞价</th><th>量比</th><th>预案</th></tr></thead>
                  <tbody>
                    {d.auction3.rows.map((r) => (
                      <tr key={r.code}>
                        <td className="muted">{r.rank}</td>
                        <td className="name"><span className="name-link" onClick={() => onOpenStock?.(r.code, r.name)}>{r.name}</span></td>
                        <td className={r.gap >= 0 ? 'up bold' : 'down bold'}>{r.gap >= 0 ? '+' : ''}{r.gap}%</td>
                        <td className="muted">{r.volRatio ?? '—'}</td>
                        <td style={{ fontSize: 11 }}>{r.plan}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </details>
        </>
      )}

      {/* ② 独立长线组合：简洁 + 可直接照着下单的具体方案 */}
      {tab === 'core_sat' && (() => {
        const totalYuan = budgetWan * 10000;
        const baseYuan = totalYuan * 0.5;
        const satYuan = totalYuan * 0.5;
        const fmtY = (y) => y >= 10000 ? `${(y / 10000).toFixed(2)}万` : `${Math.round(y)}元`;
        const lotsOf = (y, p) => (p > 0 && y > 0 ? Math.floor(y / p / 100) * 100 : 0);
        // 计算因高溢价禁买而暂泊十年国债的资金（仅首次建仓模式）
        let parkedYuan = 0;
        for (const r of coreBaseRows) {
          if (r.premWarn) {
            const wb = baseMode === 'timing' ? (r.timingWeight ?? 25) : baseMode === 'perm' ? r.permWeight : r.rpWeight;
            parkedYuan += baseYuan * (wb / 100);
          }
        }
        return (
          <>
            {/* 顶部一行控制条：预算 + 建仓/持仓切换 + 底仓模式 */}
            <div className="panel" style={{ marginBottom: 10, padding: '8px 12px', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 12 }}>
                总资金
                <input
                  type="number"
                  step="1"
                  min="1"
                  value={budgetWan}
                  onChange={(e) => saveBudget(e.target.value)}
                  style={{ width: 54, margin: '0 4px', padding: '2px 6px', borderRadius: 4, border: '1px solid var(--border)', background: 'var(--bg)', color: 'var(--text)', textAlign: 'right', fontWeight: 700 }}
                />
                <b>万</b> · 分
                <input
                  type="number"
                  step="1"
                  min="2"
                  max="20"
                  value={tranches}
                  onChange={(e) => saveTranches(e.target.value)}
                  style={{ width: 44, margin: '0 4px', padding: '2px 5px', borderRadius: 4, border: '1px solid var(--border)', background: 'var(--bg)', color: 'var(--text)', textAlign: 'right', fontWeight: 700 }}
                />
                <b>笔</b>慢建/慢减（底仓 {fmtY(baseYuan)} + 卫星 {fmtY(satYuan)}）
              </span>
              <span className="flex-sp" />
              <div style={{ display: 'flex', gap: 4 }}>
                <button className={`mini ${acctStage === 'new' ? 'active-mini' : ''}`} onClick={() => setAcctStage('new')}>🆕 首次建仓方案</button>
                <button className={`mini ${acctStage === 'hold' ? 'active-mini' : ''}`} onClick={() => setAcctStage('hold')}>💼 已有持仓调仓</button>
              </div>
              <div style={{ display: 'flex', gap: 4 }}>
                <button className={`mini ${baseMode === 'timing' ? 'active-mini' : ''}`} onClick={() => setBaseMode('timing')}>乖离择时</button>
                <button className={`mini ${baseMode === 'perm' ? 'active-mini' : ''}`} onClick={() => setBaseMode('perm')}>等权25%</button>
                <button className={`mini ${baseMode === 'rp' ? 'active-mini' : ''}`} onClick={() => setBaseMode('rp')}>风险平价</button>
              </div>
            </div>

            {/* 块 1：50% 核心底仓 · 今日具体下单执行单 */}
            <div className="panel" style={{ marginBottom: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
                <span className="lb lb-green">🛡 底仓 50% ({fmtY(baseYuan)})</span>
                <b style={{ fontSize: 13 }}>{cs?.coreBase?.dailyBrief || '加载中…'}</b>
              </div>
              <div className="usd-table-wrap">
                <table className="tbl compact">
                  <thead>
                    <tr>
                      <th>ETF</th>
                      <th>目标金额 / 占比</th>
                      <th>现价 / 距年线</th>
                      <th>挂单参考价</th>
                      <th>{acctStage === 'new' ? '今日具体建仓方案（按上面本金算）' : '今日具体持仓操作方案'}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {coreBaseRows.map((r) => {
                      const wBase = baseMode === 'timing' ? (r.timingWeight ?? 25) : baseMode === 'perm' ? r.permWeight : r.rpWeight;
                      const amt = baseYuan * (wBase / 100);
                      const effAmt = acctStage === 'new' && r.safeHaven ? amt + parkedYuan : (r.premWarn && acctStage === 'new' ? 0 : amt);
                      const da = r.dailyAction || {};
                      const ep = r.execPlan || {};
                      const blocked = r.premWarn || (r.ma250Dev != null && r.ma250Dev >= 20);
                      const effTranches = r.safeHaven ? Math.max(2, Math.round(tranches / 2)) : tranches;
                      const stepAmt = !blocked && effAmt > 0 ? effAmt / effTranches : 0;
                      const stepLots = lotsOf(stepAmt, ep.buy1 || r.price);
                      const toneCls = da.tone === 'buy' ? 'lb-green'
                        : da.tone === 'danger' ? 'lb-high'
                          : da.tone === 'trim' || da.tone === 'warn' ? 'lb-warn' : '';
                      return (
                        <tr key={r.code} className={da.tone === 'buy' && ep.buyToday ? 'row-up' : ''}>
                          <td className="name">
                            <span className="name-link" onClick={() => onOpenStock?.(r.code, r.name)}><b>{r.name}</b></span>
                            <small> {r.code}</small>
                            {r.premWarn && <em className="yd-badge yd-severe" style={{ marginLeft: 4, fontSize: 10 }}>溢{r.qdiiPrem}%</em>}
                          </td>
                          <td>
                            <b>{fmtY(amt)}</b>
                            <div className="muted" style={{ fontSize: 10.5 }}>
                              底仓 {wBase}% · 总仓 {(wBase * 0.5).toFixed(1)}%
                              {acctStage === 'new' && r.safeHaven && parkedYuan > 0 && <span className="up"> (+暂泊{fmtY(parkedYuan)})</span>}
                            </div>
                          </td>
                          <td>
                            <b>{r.price}</b>{' '}
                            <span className={(r.pct ?? 0) >= 0 ? 'up' : 'down'} style={{ fontSize: 11 }}>
                              {r.pct != null ? `${r.pct >= 0 ? '+' : ''}${r.pct}%` : '—'}
                            </span>
                            <div style={{ fontSize: 10.5 }} className={r.ma250Dev != null ? (r.ma250Dev <= -10 ? 'up' : r.ma250Dev >= 20 ? 'down' : 'muted') : 'muted'}>
                              年线 {r.ma250Dev != null ? `${r.ma250Dev >= 0 ? '+' : ''}${r.ma250Dev}%` : '—'}
                            </div>
                          </td>
                          <td style={{ fontSize: 11, lineHeight: 1.45 }}>
                            <div>低吸 <b className="up">{ep.buy1 ?? r.pbBuy ?? '—'}</b> · 不追 <b className="down">{ep.noChase ?? r.chaseMax ?? '—'}</b></div>
                            {!r.safeHaven && (
                              <div className="muted">补仓 {ep.buy2 ?? '—'}{ep.trimPx ? ` · 止盈 ${ep.trimPx}` : ''}</div>
                            )}
                          </td>
                          <td style={{ whiteSpace: 'normal', lineHeight: 1.45, maxWidth: 380 }}>
                            <div>
                              {da.badge && <span className={`lb ${toneCls}`} style={{ marginRight: 6, fontSize: 10.5 }}>{da.badge}</span>}
                              {stepAmt > 0 && (
                                <span className={ep.buyToday ? 'up bold' : 'muted'} style={{ fontSize: 11.5 }}>
                                  每笔(1/{effTranches}) {fmtY(stepAmt)}{stepLots > 0 ? ` ≈ ${stepLots} 份` : ''}
                                </span>
                              )}
                            </div>
                            <div style={{ fontSize: 11.5, marginTop: 2 }} className={da.tone === 'danger' ? 'down' : ''}>
                              {acctStage === 'new' ? (ep.newPlan || da.action) : (ep.holdPlan || da.action)}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                    {coreBaseRows.length === 0 && <tr><td colSpan={5} className="empty">加载底仓数据中…</td></tr>}
                  </tbody>
                </table>
              </div>
            </div>

            {/* 块 2：50% 卫星波段 · 今日具体执行 + 核心 4 池排位 */}
            <div className="panel" style={{ marginBottom: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>
                <span className="lb lb-high">⚔️ 卫星 50% ({fmtY(satYuan)})</span>
                <span className={`lb ${satBadge.cls}`}>{satBadge.txt}</span>
                <b style={{ fontSize: 13 }}>{satAct?.label || '加载中…'}</b>
                {satTarget && (
                  <span className="muted" style={{ fontSize: 11.5 }}>
                    · 目标 {fmtY(satYuan)}（约 {lotsOf(satYuan, satTarget.pbBuy || satTarget.price)} 份）
                  </span>
                )}
              </div>
              {satTarget?.execPlan && (
                <div style={{ fontSize: 12, padding: '6px 10px', marginBottom: 8, borderRadius: 6, background: 'rgba(128,128,128,.08)', lineHeight: 1.5 }}>
                  <b>今日执行：</b>
                  {acctStage === 'new' ? satTarget.execPlan.newPlan : satTarget.execPlan.holdPlan}
                </div>
              )}
              <div className="usd-table-wrap">
                <table className="tbl compact">
                  <thead>
                    <tr>
                      <th>核心4池 + 兜底</th>
                      <th>现价 / 涨跌</th>
                      <th>25日动量分</th>
                      <th>距MA20</th>
                      <th>盘中低吸 / 止损线</th>
                      <th>状态</th>
                    </tr>
                  </thead>
                  <tbody>
                    {satRows.map((r) => {
                      const isHeld = satTarget?.code === r.code;
                      return (
                        <tr key={r.code} className={isHeld ? 'row-up' : ''}>
                          <td className="name">
                            <span className="name-link" onClick={() => onOpenStock?.(r.code, r.name)}><b>{r.name}</b></span>
                            <small> {r.code}</small>
                            {isHeld && <span className="lb lb-high" style={{ marginLeft: 4, fontSize: 10 }}>当前持有</span>}
                            {r.premWarn && <em className="yd-badge yd-severe" style={{ marginLeft: 4, fontSize: 10 }}>溢{r.qdiiPrem}%</em>}
                          </td>
                          <td>
                            <b>{r.price}</b>{' '}
                            <span className={(r.pct ?? 0) >= 0 ? 'up' : 'down'} style={{ fontSize: 11 }}>
                              {r.pct != null ? `${r.pct >= 0 ? '+' : ''}${r.pct}%` : '—'}
                            </span>
                          </td>
                          <td className={r.momScore > 0 ? 'up bold' : 'down'}>
                            {r.momScore > -900 ? r.momScore : '—'}
                          </td>
                          <td className={r.aboveMa20 ? 'up' : 'down'} style={{ fontSize: 11.5 }}>
                            {r.ma20Dist >= 0 ? '+' : ''}{r.ma20Dist}%
                          </td>
                          <td style={{ fontSize: 11.5 }}>
                            低吸 <b className="up">{r.pbBuy ?? '—'}</b> · 破 <span className="muted">{r.ma20 ?? '—'}</span> 走
                          </td>
                          <td>
                            {r.safeHaven
                              ? <span className="lb lb-warn">避险兜底</span>
                              : r.qualified
                                ? <span className="lb lb-green">✓ 达标</span>
                                : <span className="muted" style={{ fontSize: 11 }}>✗ {r.blockReason}</span>}
                          </td>
                        </tr>
                      );
                    })}
                    {satRows.length === 0 && <tr><td colSpan={6} className="empty">加载核心 4 池数据中…</td></tr>}
                  </tbody>
                </table>
              </div>
            </div>

            <details className="panel v2-fold">
              <summary>📖 调仓规则与 11.3 年实测依据</summary>
              <div className="muted" style={{ fontSize: 12, lineHeight: 1.65, marginTop: 8 }}>
                <div>• <b>底仓 50%（年线乖离择时）</b>：跌破 250 日年线 ≤-10% 多买（40%）、高于 +20% 止盈减仓（10%，永不清零）、十年国债保留 ≥15% 做蓄水池；月末合计偏离 ≥8% 才动。11.3 年实测年化 <b>12.1%</b> / 夏普 <b>1.01</b> / 1 年胜率 <b>96%</b>。</div>
                <div>• <b>卫星 50%（核心 4 池周频轮动）</b>：纳指/黄金/创业板/沪深300 取 25 日斜率×R² 最强者，每周五 14:45 评估且新第一领先 ≥25% 才换；全破 MA20 立刻切十年国债。11.3 年实测年化 <b>17.6%</b> / 2018 仅 -2% / 2022 +15.6%。</div>
                <div>• <b>通用风控</b>：QDII 场内溢价 &gt;3% 一律禁买（对应资金暂泊十年国债）；买入/定投优先等盘中分时均价线低吸价。</div>
              </div>
            </details>
          </>
        );
      })()}

      {/* ③ 低吸与长线（默认正期望 RSI2 短线低吸 + 250日年线/企稳防飞刀的长线抄底） */}
      {tab === 'dip_long' && (
        <>
          <div className="panel" style={{ marginBottom: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
              <h3 style={{ margin: 0 }}>
                {dipMode === 'rsi2' ? '📥 强趋势 RSI(2) 短线低吸' : '📥 缩量回踩 MA10（旧版参考）'}
                <span className="page-tag">
                  {dipMode === 'rsi2'
                    ? '站稳MA60且MA20>MA60 · RSI(2)急跌反抽（5年正期望 · 仅≤10%小仓）'
                    : '5日动量>0 · 回调2~8% · 站稳MA10（破MA60易接飞刀，仅作参考）'}
                </span>
              </h3>
              <span className="flex-sp" />
              <button className={`mini ${dipMode === 'rsi2' ? 'active-mini' : ''}`} onClick={() => setDipMode('rsi2')}>强趋势RSI2 ({dipRsi2Rows.length})</button>
              <button className={`mini ${dipMode === 'ma10' ? 'active-mini' : ''}`} onClick={() => setDipMode('ma10')}>回踩MA10 ({dipRows.length})</button>
            </div>
            {dipMode === 'rsi2' ? (
              <table className="tbl compact">
                <thead>
                  <tr><th>ETF</th><th>现价 / 涨跌</th><th>RSI(2) / 3日</th><th>盘中信号</th><th>今日具体买法与止损</th></tr>
                </thead>
                <tbody>
                  {dipRsi2Rows.map((r) => (
                    <tr key={r.code}>
                      <td className="name"><span className="name-link" onClick={() => onOpenStock?.(r.code, r.name)}><b>{r.name}</b></span><small> {r.code}</small></td>
                      <td>
                        <b>{r.price ?? '—'}</b>{' '}
                        <span className={(r.pct ?? 0) >= 0 ? 'up' : 'down'} style={{ fontSize: 11 }}>
                          {r.pct != null ? `${r.pct >= 0 ? '+' : ''}${r.pct}%` : '—'}
                        </span>
                      </td>
                      <td style={{ fontSize: 11.5 }}><b className="up">{r.rsi2}</b> / <span className="down">{r.ret3}%</span></td>
                      <td><SigBadge s={r.signal} /></td>
                      <td style={{ fontSize: 11.5, whiteSpace: 'normal' }}>{r.execHint || `≤10%小仓 · 破5日低 ${r.stop5d} 止损`}</td>
                    </tr>
                  ))}
                  {dipRsi2Rows.length === 0 && (
                    <tr><td colSpan={5} className="empty">当前无符合「多头趋势(MA20&gt;MA60) + RSI(2)急跌超卖」的 ETF（宁可空手，绝不接下跌趋势飞刀）</td></tr>
                  )}
                </tbody>
              </table>
            ) : (
              <table className="tbl compact">
                <thead>
                  <tr><th>ETF</th><th>现价 / 5日</th><th>回踩 / 量比</th><th>MA60趋势</th><th>今日建议</th></tr>
                </thead>
                <tbody>
                  {dipRows.map((r) => (
                    <tr key={r.code}>
                      <td className="name">
                        <span className="name-link" onClick={() => onOpenStock?.(r.code, r.name)}><b>{r.name}</b></span>
                        <small> {r.code}</small>
                        {r.premWarn && <em className="yd-badge yd-severe" style={{ marginLeft: 4, fontSize: 10 }}>溢{r.qdiiPrem}%</em>}
                      </td>
                      <td><b>{r.price ?? '—'}</b> <span className="up" style={{ fontSize: 11 }}>+{r.mom5}%</span></td>
                      <td style={{ fontSize: 11 }}><span className="down">-{r.pullback}%</span> · <span className="muted">{r.volRatio}×</span></td>
                      <td style={{ fontSize: 11 }}>
                        {r.aboveMa60 === true ? <span className="up">✓ 站MA60</span> : r.aboveMa60 === false ? <span className="down">⚠ 破MA60</span> : '—'}
                      </td>
                      <td style={{ fontSize: 11.5, whiteSpace: 'normal' }} className={r.premWarn || r.aboveMa60 === false ? 'down' : ''}>
                        {r.execHint || '轻仓低吸'}
                      </td>
                    </tr>
                  ))}
                  {dipRows.length === 0 && <tr><td colSpan={5} className="empty">当前无符合缩量回踩 MA10 条件的 ETF</td></tr>}
                </tbody>
              </table>
            )}
          </div>

          <div className="toolbar" style={{ gap: 6, marginBottom: 8 }}>
            {[['dip', `🛡 长线抄底 (${longRows.length})`], ['temp', '🌡 估值温度计'], ['plan', '📌 行业3年分位方案']].map(([k, lb]) => (
              <button key={k} className={`mini ${longSub === k ? 'active-mini' : ''}`} onClick={() => setLongSub(k)}>{lb}</button>
            ))}
          </div>
          {longSub === 'dip' && (
            <div className="panel">
              <h3>长线抄底<span className="page-tag">250日年线 + 蛋卷估值双确认 + 右侧企稳防接飞刀（已自动屏蔽高溢价 QDII）</span></h3>
              <table className="tbl compact">
                <thead><tr><th>ETF</th><th>低估分 / 确认</th><th>现价 / 距年线</th><th>企稳状态</th><th>估值</th><th>具体慢建方案</th></tr></thead>
                <tbody>
                  {longRows.map((r) => (
                    <tr key={r.code} className={r.doubleOk && r.stabilized ? 'row-up' : ''}>
                      <td className="name"><span className="name-link" onClick={() => onOpenStock?.(r.code, r.name)}><b>{r.name}</b></span><small> {r.code}</small></td>
                      <td>
                        <b style={{ color: r.score >= 70 ? 'var(--up)' : '#f0883e' }}>{r.score}</b>{' '}
                        {r.doubleOk ? <em className="yd-badge yd-severe">双确认</em> : <em className="yd-badge yd-info">技术</em>}
                      </td>
                      <td>
                        <b>{r.price}</b>
                        <div style={{ fontSize: 10.5 }} className={(r.ma250Dev ?? 0) <= -10 ? 'up' : 'muted'}>
                          年线 {r.ma250Dev != null ? `${r.ma250Dev >= 0 ? '+' : ''}${r.ma250Dev}%` : `回撤${r.drawdown}%`}
                        </div>
                      </td>
                      <td style={{ fontSize: 11.5 }}>
                        {r.stabilized
                          ? <span className="lb lb-green">✓ 初企稳</span>
                          : <span className="muted">⏳ 仍在阴跌</span>}
                      </td>
                      <td style={{ fontSize: 11 }}>{r.dj ? `${r.dj.eva || '—'} · PE ${r.dj.pePct != null ? (r.dj.pePct * 100).toFixed(0) + '%' : '—'}` : '—'}</td>
                      <td style={{ fontSize: 11.5, whiteSpace: 'normal', maxWidth: 320, lineHeight: 1.4 }}>{r.plan || r.suggestion || '—'}</td>
                    </tr>
                  ))}
                  {longRows.length === 0 && <tr><td colSpan={6} className="empty">当前无达到低估门槛且无高溢价的 ETF</td></tr>}
                </tbody>
              </table>
            </div>
          )}
          {longSub === 'temp' && <TempPanel d={d} onOpenStock={onOpenStock} />}
          {longSub === 'plan' && <EtfValPanel onOpenStock={onOpenStock} shortRows={d?.short || []} />}
        </>
      )}

      {/* ④ 原全部 ETF 搜索 + 历史回测 */}
      {tab === 'all_bt' && (() => {
        let rows = (d?.allRank || []).slice();
        if (allQ.trim()) {
          const k = allQ.trim().toLowerCase();
          rows = rows.filter((x) => x.name.toLowerCase().includes(k) || x.code.includes(k));
        }
        if (allSort === 'pctUp') rows.sort((a, b) => a.pct - b.pct);
        if (allSort === 'amount') rows.sort((a, b) => (b.amountYi || 0) - (a.amountYi || 0));
        const shown = rows.slice(0, 150);
        return (
          <>
            <div className="panel" style={{ marginBottom: 10 }}>
              <h3>📈 历史信号回测 & 轮动纪律<span className="page-tag">存档 {bt.days ?? 0} 天</span></h3>
              <div className="cards" style={{ marginBottom: 8 }}>
                <div className="card"><div className="k">分时低吸买</div><div className="v up">{bt.signals?.[0] ? `${bt.signals[0].win}%` : '—'}</div><div className="note">{bt.signals?.[0] ? `${bt.signals[0].n}次 · 均${bt.signals[0].avg1 > 0 ? '+' : ''}${bt.signals[0].avg1}%` : '积累中'}</div></div>
                <div className="card"><div className="k">回踩低吸胜率</div><div className="v up">{bt.dip ? `${bt.dip.win}%` : '—'}</div><div className="note">{bt.dip ? `${bt.dip.n}次 · 均${bt.dip.avg1 > 0 ? '+' : ''}${bt.dip.avg1}%` : '积累中'}</div></div>
                <div className="card"><div className="k">旧版短线对照</div><div className="v">{bt.short ? `${bt.short.win}%` : '—'}</div><div className="note">{bt.short ? `${bt.short.n}次 · 均${bt.short.avg1 > 0 ? '+' : ''}${bt.short.avg1}%` : '—'}</div></div>
                <div className="card"><div className="k">长线低估</div><div className="v">{bt.long ? `${bt.long.win}%` : '—'}</div><div className="note">{bt.long ? `${bt.long.n}次 · 均${bt.long.avg1 > 0 ? '+' : ''}${bt.long.avg1}%` : '—'}</div></div>
              </div>
              <div className="muted" style={{ fontSize: 11.5 }}>
                📌 <b>轮动铁律</b>：周频或趋势破位调仓（不频繁日内乱换）· 跌破 MA20 无条件轮出 · QDII 溢价 &gt;3% / 拥挤度 &gt;90% 不追 · 权益全线破位自动切黄金/国债避险 · 长线大仓位优先走「🛡 核心卫星」Tab。
              </div>
            </div>

            <div className="panel">
              <div className="toolbar" style={{ flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
                <input className="date-select" style={{ flex: 1, minWidth: 120 }} placeholder="搜索全市场 ETF 名称/代码" value={allQ} onChange={(e) => setAllQ(e.target.value)} />
                <button className={'mini ' + (allSort === 'pctDown' ? 'active-mini' : '')} onClick={() => setAllSort('pctDown')}>涨幅↓</button>
                <button className={'mini ' + (allSort === 'pctUp' ? 'active-mini' : '')} onClick={() => setAllSort('pctUp')}>涨幅↑</button>
                <button className={'mini ' + (allSort === 'amount' ? 'active-mini' : '')} onClick={() => setAllSort('amount')}>成交额↓</button>
              </div>
              {etfKline && (
                <div style={{ marginBottom: 10 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                    <b>📈 {etfKline.name} 日K</b>
                    <span className="flex-sp" />
                    <button className="mini" onClick={() => setEtfKline(null)}>收起</button>
                  </div>
                  <CandleChart code={etfKline.code} name={etfKline.name} />
                </div>
              )}
              <table className="tbl compact">
                <thead><tr><th>#</th><th>ETF（点名看K线）</th><th>现价</th><th>涨幅</th><th>成交额(亿)</th></tr></thead>
                <tbody>
                  {shown.map((x, i) => (
                    <tr key={x.code} className={(x.pct ?? 0) >= 5 ? 'row-up' : ''}>
                      <td className="muted">{i + 1}</td>
                      <td className="name">
                        <span className="name-link" onClick={() => setEtfKline(etfKline?.code === x.code ? null : { code: x.code, name: x.name })}>{x.name}</span>
                        <small className="name-link" onClick={() => onOpenStock?.(x.code, x.name)}> {x.code}</small>
                      </td>
                      <td className="bold">{x.price}</td>
                      <td className={(x.pct ?? 0) >= 0 ? 'up bold' : 'down bold'}>{x.pct != null ? `${x.pct >= 0 ? '+' : ''}${x.pct.toFixed(2)}%` : '—'}</td>
                      <td className="muted">{x.amountYi ?? '-'}</td>
                    </tr>
                  ))}
                  {shown.length === 0 && <tr><td colSpan={5} className="empty">暂无匹配</td></tr>}
                </tbody>
              </table>
            </div>
          </>
        );
      })()}
    </div>
  );
}
