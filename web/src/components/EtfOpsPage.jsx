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
  const [baseMode, setBaseMode] = useState('timing'); // timing=逆向乖离择时(10~40%) | perm=改良永久(4×25%) | rp=全天候风险平价
  const [dipMode, setDipMode] = useState('ma10'); // ma10=原缩量回踩MA10 | rsi2=强趋势RSI(2)低吸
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

      {/* ① 原主战区：23 只核心轮动（保留原逻辑 + 优化前复权/拥挤度刹车/分时VWAP执行价） */}
      {tab === 'rotation' && (
        <>
          <div className="panel" style={{ marginBottom: 10, borderColor: rot?.mode === 'rotate' ? 'var(--up)' : '#f0883e' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
              <span className={`lb ${modeBadge.cls}`}>{modeBadge.txt}</span>
              <b style={{ fontSize: 14 }}>{rot?.headline || '正在计算核心 ETF 动量轮动…'}</b>
              <span className="flex-sp" />
              <span className="muted" style={{ fontSize: 11 }}>
                达标权益 {rot?.qualifiedCount ?? 0} 只 · 避险达标 {rot?.havenCount ?? 0} 只
              </span>
            </div>

            {rot?.targets?.length > 0 ? (
              <div className="v2-pick-grid">
                {rot.targets.map((t, i) => (
                  <div key={t.code} className="v2-pick-card" style={{ borderColor: i === 0 ? 'var(--up)' : undefined }}>
                    <div className="v2-pick-head">
                      <span className="lb lb-high">{i === 0 ? '🥇 主仓' : '🥈 辅仓'}</span>
                      <span className="name-link bold" onClick={() => onOpenStock?.(t.code, t.name)}>{t.name}</span>
                      <small className="muted">{t.code}</small>
                      <TBadge k={t.kind} />
                      <span className="muted" style={{ fontSize: 11 }}>{t.sleeve}</span>
                      <span className="flex-sp" />
                      <b className="up" style={{ fontSize: 13 }}>动量分 {t.momScore}</b>
                    </div>
                    <div className="v2-pick-meta">
                      <span>现价 <b>{t.price}</b>（<b className={(t.pct ?? 0) >= 0 ? 'up' : 'down'}>{t.pct != null ? `${t.pct >= 0 ? '+' : ''}${t.pct}%` : '—'}</b>）</span>
                      <span>20日 <b className={(t.ret20 ?? 0) >= 0 ? 'up' : 'down'}>{t.ret20 != null ? `${t.ret20 >= 0 ? '+' : ''}${t.ret20}%` : '—'}</b></span>
                      <span>R² <b>{t.r2 ?? '—'}</b></span>
                      <span>距MA20 <b className="up">+{t.ma20Dist}%</b></span>
                      {t.crowdPct != null && <span className={t.crowdPct > 90 ? 'down' : 'muted'}>拥挤 {t.crowdPct}%</span>}
                      {t.qdiiPrem != null && <span className={t.qdiiPrem > 2 ? 'down' : 'muted'}>溢价 {t.qdiiPrem}%</span>}
                    </div>
                    <div className="muted" style={{ fontSize: 11 }}>
                      盘中 <SigBadge s={t.signal} /> · 低吸 <b className="up">{t.pbBuy ?? '—'}</b> · 不追 <b className="down">{t.chaseMax ?? '—'}</b>
                      {' · '}{t.sr?.support ? `支撑 ${t.sr.support.name} ${t.sr.support.price}（破MA20 ${t.ma20} 轮出）` : `站稳 MA20(${t.ma20})`}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="empty">当前所有权益及避险资产均未站稳 MA20，建议空仓或货币基金防守（绝不硬买破位品种）</div>
            )}
          </div>

          <div className="panel" style={{ marginBottom: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
              <h3 style={{ margin: 0 }}>📊 核心轮动排位表<span className="page-tag">前复权 20日加权斜率×R² · 破MA20/溢价&gt;3%/拥挤&gt;90%自动过滤</span></h3>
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
                  <tr><th>#</th><th>ETF</th><th>类别</th><th>现价/涨幅</th><th>动量分(斜率×R²)</th><th>20日 / 5日</th><th>距MA20</th><th>拥挤度</th><th>支撑/压力</th><th>状态</th></tr>
                </thead>
                <tbody>
                  {rotRows.map((r, idx) => (
                    <tr key={r.code} className={r.qualified && idx < 2 ? 'row-up' : ''}>
                      <td className="muted">{idx + 1}</td>
                      <td className="name">
                        <span className="name-link" onClick={() => onOpenStock?.(r.code, r.name)}><b>{r.name}</b></span>
                        <small> {r.code}</small> <TBadge k={r.kind} />
                        {r.qdiiPrem != null && <em className={`yd-badge ${r.qdiiPrem > 3 ? 'yd-severe' : 'yd-info'}`} style={{ marginLeft: 3, fontSize: 10 }}>溢{r.qdiiPrem}%</em>}
                      </td>
                      <td className="muted" style={{ fontSize: 11 }}>{r.sleeve}</td>
                      <td>
                        <b>{r.price}</b>{' '}
                        <span className={(r.pct ?? 0) >= 0 ? 'up' : 'down'} style={{ fontSize: 11 }}>
                          {r.pct != null ? `${r.pct >= 0 ? '+' : ''}${r.pct}%` : '—'}
                        </span>
                      </td>
                      <td className={r.momScore > 0 ? 'up bold' : 'down'}>
                        {r.momScore > -900 ? r.momScore : '—'}
                        <small className="muted"> (R² {r.r2 ?? '—'})</small>
                      </td>
                      <td style={{ fontSize: 11 }}>
                        <span className={(r.ret20 ?? 0) >= 0 ? 'up' : 'down'}>{r.ret20 != null ? `${r.ret20 >= 0 ? '+' : ''}${r.ret20}%` : '—'}</span>
                        {' / '}
                        <span className={(r.ret5 ?? 0) >= 0 ? 'up' : 'down'}>{r.ret5 != null ? `${r.ret5 >= 0 ? '+' : ''}${r.ret5}%` : '—'}</span>
                      </td>
                      <td className={r.aboveMa20 ? 'up' : 'down'} style={{ fontSize: 11 }}>
                        {r.ma20Dist >= 0 ? '+' : ''}{r.ma20Dist}%
                      </td>
                      <td className={(r.crowdPct ?? 0) > 90 ? 'down bold' : 'muted'} style={{ fontSize: 11 }}>
                        {r.crowdPct != null ? `${r.crowdPct}%` : '—'}
                      </td>
                      <td><SrMini sr={r.sr} /></td>
                      <td>
                        {r.qualified
                          ? <span className="lb lb-green">✓ 达标</span>
                          : <span className="muted" style={{ fontSize: 11 }}>✗ {r.blockReason}</span>}
                      </td>
                    </tr>
                  ))}
                  {rotRows.length === 0 && <tr><td colSpan={10} className="empty">加载轮动数据中…</td></tr>}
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

      {/* ② 新增独立工作区：核心-卫星长线 ETF 组合（与短线/行业动量分仓独立运作） */}
      {tab === 'core_sat' && (
        <>
          {/* 顶部今日一句话操作指令条幅 */}
          {cs?.coreBase?.dailyBrief && (
            <div className="panel" style={{ marginBottom: 10, borderLeft: '4px solid var(--up)', padding: '9px 12px', fontSize: 12.5 }}>
              <b>📋 今日底仓操作总览：</b>
              <span>{cs.coreBase.dailyBrief}</span>
            </div>
          )}

          <div className="v2-pick-grid" style={{ marginBottom: 10 }}>
            <div className="panel" style={{ marginBottom: 0, borderColor: 'rgba(34,197,94,.45)' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginBottom: 6 }}>
                <span className="lb lb-green">🛡 50% 核心底仓（长线压舱）</span>
                <span className="flex-sp" />
                <button className={`mini ${baseMode === 'timing' ? 'active-mini' : ''}`} onClick={() => setBaseMode('timing')}>逆向乖离择时</button>
                <button className={`mini ${baseMode === 'perm' ? 'active-mini' : ''}`} onClick={() => setBaseMode('perm')}>改良永久4×25%</button>
                <button className={`mini ${baseMode === 'rp' ? 'active-mini' : ''}`} onClick={() => setBaseMode('rp')}>全天候风险平价</button>
              </div>
              <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 4 }}>
                {baseMode === 'timing'
                  ? '年线逆向乖离加减仓：破MA250≤-10% 多买(40%) · 超+20% 止盈减仓(10%) · 永不清零'
                  : baseMode === 'perm'
                    ? '纳指 + 红利低波 + 黄金 + 十年国债 各 25%（季度 / ±5% 再平衡）'
                    : '四资产按 60 日波动率倒数动态配权（11.3年 12/12 全正收益 · 回撤仅 -4.9%）'}
              </div>
              <div className="muted" style={{ fontSize: 11.5, marginBottom: 6 }}>
                {baseMode === 'timing'
                  ? '11.3年实测最优：年化 12.1%（总+261%）/ 夏普 1.01 / 1年胜率 96%，11年仅调仓 48 次（月末偏离≥8%才动）。'
                  : baseMode === 'perm'
                    ? '11.3年实测：年化 10.6%、2年胜率 100%；配 50% 卫星仓后年化 14.6%、回撤 -16.3%、1年胜率 96%。'
                    : '极稳档：高波动股票轻仓、国债重仓，任意买入拿 3 个月胜率 90%、拿 1 年胜率 100%。'}
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {coreBaseRows.map((r) => {
                  const wb = baseMode === 'timing' ? (r.timingWeight ?? 25) : baseMode === 'perm' ? r.permWeight : r.rpWeight;
                  return (
                    <span key={r.code} className="v2-pill" style={{ cursor: 'pointer', borderColor: r.premWarn ? 'var(--down)' : undefined }}
                      onClick={() => onOpenStock?.(r.code, r.name)}>
                      <b>{r.name}</b> {wb}%
                      {r.ma250Dev != null && <span className={r.ma250Dev <= -10 ? 'up' : r.ma250Dev >= 20 ? 'down' : 'muted'}> ({r.ma250Dev >= 0 ? '+' : ''}{r.ma250Dev}%)</span>}
                      {r.premWarn && <span className="down"> 溢{r.qdiiPrem}%</span>}
                    </span>
                  );
                })}
              </div>
            </div>

            <div className="panel" style={{ marginBottom: 0, borderColor: satTarget && !satTarget.safeHaven ? 'var(--up)' : '#f0883e' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginBottom: 6 }}>
                <span className="lb lb-high">⚔️ 50% 卫星波段（核心4池周频）</span>
                <span className={`lb ${satBadge.cls}`}>{satBadge.txt}</span>
                <span className="flex-sp" />
                <span className="muted" style={{ fontSize: 11 }}>建仓日 {satAct?.entryDay || '—'}</span>
              </div>
              <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 4 }}>
                {satAct?.label || '正在计算核心 4 池周频状态…'}
              </div>
              <div className="muted" style={{ fontSize: 11.5, marginBottom: 6 }}>
                {satAct?.detail || '25日等权斜率×R² · 每周五 14:45 评估 · 新第一领先 ≥25% 才换 · 破 MA20 切十年国债'}
              </div>
              {satTarget && (
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', fontSize: 11.5 }}>
                  <span>现价 <b>{satTarget.price}</b>（<b className={(satTarget.pct ?? 0) >= 0 ? 'up' : 'down'}>{satTarget.pct != null ? `${satTarget.pct >= 0 ? '+' : ''}${satTarget.pct}%` : '—'}</b>）</span>
                  <span>分时 <SigBadge s={satTarget.signal} /></span>
                  <span>低吸价 <b className="up">{satTarget.pbBuy ?? '—'}</b></span>
                  <span>不追价 <b className="down">{satTarget.chaseMax ?? '—'}</b></span>
                  <span>破位线 MA20 <b>{satTarget.ma20 ?? '—'}</b></span>
                </div>
              )}
            </div>
          </div>

          <div className="panel" style={{ marginBottom: 10 }}>
            <h3 style={{ margin: '0 0 8px' }}>
              🛡 核心底仓 4 资产 · 每日行情与操作提示
              <span className="page-tag">
                占总资金 50% · {baseMode === 'timing' ? '逆向乖离择时(10~40%)' : baseMode === 'perm' ? '改良永久(各25%)' : '全天候风险平价(波动率倒数)'} · 含 250 日年线乖离与盘中低吸价
              </span>
            </h3>
            <div className="usd-table-wrap">
              <table className="tbl compact">
                <thead>
                  <tr>
                    <th>ETF</th><th>目标占比(底/总)</th><th>现价/涨幅</th>
                    <th>距250日年线</th><th>溢价</th><th>盘中低吸价</th><th>今日操作指令</th>
                  </tr>
                </thead>
                <tbody>
                  {coreBaseRows.map((r) => {
                    const wBase = baseMode === 'timing' ? (r.timingWeight ?? 25) : baseMode === 'perm' ? r.permWeight : r.rpWeight;
                    const wTotal = +(wBase * 0.5).toFixed(1);
                    const da = r.dailyAction || {};
                    const toneCls = da.tone === 'buy' ? 'lb-green'
                      : da.tone === 'danger' ? 'lb-high'
                        : da.tone === 'trim' || da.tone === 'warn' ? 'lb-warn' : '';
                    return (
                      <tr key={r.code} className={da.tone === 'buy' ? 'row-up' : ''}>
                        <td className="name">
                          <span className="name-link" onClick={() => onOpenStock?.(r.code, r.name)}><b>{r.name}</b></span>
                          <small> {r.code}</small> <TBadge k={r.kind} />
                          <div className="muted" style={{ fontSize: 10.5 }}>{r.role} · 波动{r.vol60 ?? '—'}%</div>
                        </td>
                        <td>
                          <b>{wBase}%</b> <span className="muted" style={{ fontSize: 11 }}>/ <b className="up">{wTotal}%</b></span>
                        </td>
                        <td>
                          <b>{r.price}</b>{' '}
                          <span className={(r.pct ?? 0) >= 0 ? 'up' : 'down'} style={{ fontSize: 11 }}>
                            {r.pct != null ? `${r.pct >= 0 ? '+' : ''}${r.pct}%` : '—'}
                          </span>
                        </td>
                        <td>
                          <b className={r.ma250Dev != null ? (r.ma250Dev <= -10 ? 'up' : r.ma250Dev >= 20 ? 'down' : '') : 'muted'}>
                            {r.ma250Dev != null ? `${r.ma250Dev >= 0 ? '+' : ''}${r.ma250Dev}%` : '—'}
                          </b>
                          {r.ma250 != null && <div className="muted" style={{ fontSize: 10.5 }}>年线 {r.ma250}</div>}
                        </td>
                        <td className={r.premWarn ? 'down bold' : 'muted'} style={{ fontSize: 11 }}>
                          {r.qdiiPrem != null ? `${r.qdiiPrem}%` : '—'}
                        </td>
                        <td style={{ fontSize: 11 }}>
                          <SigBadge s={r.signal} />
                          <div>低吸 <b className="up">{r.pbBuy ?? '—'}</b></div>
                        </td>
                        <td style={{ maxWidth: 320, whiteSpace: 'normal', lineHeight: 1.4 }}>
                          {da.badge && <span className={`lb ${toneCls}`} style={{ marginRight: 5, fontSize: 10.5 }}>{da.badge}</span>}
                          <span style={{ fontSize: 11.5 }} className={da.tone === 'danger' ? 'down' : ''}>{da.action || r.buyAdvice}</span>
                        </td>
                      </tr>
                    );
                  })}
                  {coreBaseRows.length === 0 && <tr><td colSpan={7} className="empty">加载底仓数据中…</td></tr>}
                </tbody>
              </table>
            </div>
          </div>

          <div className="panel" style={{ marginBottom: 10 }}>
            <h3 style={{ margin: '0 0 8px' }}>
              ⚔️ 卫星核心 4 池 + 十年国债排位表
              <span className="page-tag">占总资金 50% · 前复权 25日等权斜率×R² · 周频 + 25%防打脸缓冲 · 破MA20/溢价&gt;3%/拥挤&gt;90%刹车</span>
            </h3>
            <div className="usd-table-wrap">
              <table className="tbl compact">
                <thead>
                  <tr>
                    <th>#</th><th>核心 ETF</th><th>角色</th><th>现价/涨幅</th><th>25日动量分(R²)</th>
                    <th>20日 / 5日</th><th>距MA20</th><th>拥挤/溢价</th><th>盘中VWAP执行</th><th>支撑/压力</th><th>状态</th>
                  </tr>
                </thead>
                <tbody>
                  {satRows.map((r, idx) => {
                    const isHeld = satTarget?.code === r.code;
                    return (
                      <tr key={r.code} className={isHeld ? 'row-up' : ''}>
                        <td className="muted">{r.safeHaven ? '🛡' : idx + 1}</td>
                        <td className="name">
                          <span className="name-link" onClick={() => onOpenStock?.(r.code, r.name)}><b>{r.name}</b></span>
                          <small> {r.code}</small> <TBadge k={r.kind} />
                          {isHeld && <span className="lb lb-high" style={{ marginLeft: 4, fontSize: 10 }}>当前持仓</span>}
                        </td>
                        <td className="muted" style={{ fontSize: 11 }}>{r.sleeve}</td>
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
                        <td style={{ fontSize: 11 }}>
                          <span className={(r.crowdPct ?? 0) > 90 ? 'down bold' : 'muted'}>拥{r.crowdPct ?? '—'}%</span>
                          {r.qdiiPrem != null && <span className={r.premWarn ? 'down bold' : 'muted'}> · 溢{r.qdiiPrem}%</span>}
                        </td>
                        <td style={{ fontSize: 11 }}>
                          <SigBadge s={r.signal} />
                          {r.pbBuy != null && <span className="muted"> 低吸{r.pbBuy}</span>}
                        </td>
                        <td><SrMini sr={r.sr} /></td>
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
                  {satRows.length === 0 && <tr><td colSpan={11} className="empty">加载核心 4 池数据中…</td></tr>}
                </tbody>
              </table>
            </div>
          </div>

          <div className="panel">
            <div className="cards" style={{ marginBottom: 8 }}>
              <div className="card"><div className="k">核心卫星 50/50</div><div className="v up">+14.6%/年</div><div className="note">11.3年实测 · 回撤 -16.3% · 1年胜率 96%</div></div>
              <div className="card"><div className="k">全天候风险平价</div><div className="v up">+6.3%/年</div><div className="note">回撤 -4.9% · 12/12年全正 · 1年胜率 100%</div></div>
              <div className="card"><div className="k">核心4池+25%缓冲</div><div className="v up">+17.6%/年</div><div className="note">回撤 -22.4% · 2018 -2% / 2022 +15.6%</div></div>
            </div>
            <div className="muted" style={{ fontSize: 11.5 }}>
              📌 <b>长线分仓铁律</b>：本页组合与「🎯 动量轮动」短/中线账户分开管理——① 50% 底仓按季度或偏离 ±5% 再平衡；② 50% 卫星仓仅在周五 14:45 评估且领先 ≥25% 才换（破 MA20 随时止损切国债）；③ 跨境 QDII 溢价 &gt;3% 暂缓买入；④ 建仓/加仓尽量等盘中分时均价线低吸价。
            </div>
          </div>
        </>
      )}

      {/* ③ 原低吸与长线估值（保留原缩量回踩 MA10 + 可一键切看强趋势 RSI(2) 低吸 + 原长线三子视图） */}
      {tab === 'dip_long' && (
        <>
          <div className="panel" style={{ marginBottom: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
              <h3 style={{ margin: 0 }}>
                {dipMode === 'ma10' ? '📥 强势缩量回踩低吸' : '📥 强趋势 RSI(2) 短线低吸'}
                <span className="page-tag">
                  {dipMode === 'ma10'
                    ? '5日动量>0 · 回调2~8% · 站稳MA10 · 缩量（优先选站稳MA60标的）'
                    : '站稳MA60且MA20>MA60 · RSI(2)≤15 急跌反抽（5年正期望 · 破5日低止损）'}
                </span>
              </h3>
              <span className="flex-sp" />
              <button className={`mini ${dipMode === 'ma10' ? 'active-mini' : ''}`} onClick={() => setDipMode('ma10')}>缩量回踩MA10 ({dipRows.length})</button>
              <button className={`mini ${dipMode === 'rsi2' ? 'active-mini' : ''}`} onClick={() => setDipMode('rsi2')}>强趋势RSI2 ({dipRsi2Rows.length})</button>
            </div>
            {dipMode === 'ma10' ? (
              <table className="tbl compact">
                <thead>
                  <tr><th>ETF</th><th>低吸分</th><th>分时信号</th><th>5日/回踩</th><th>MA10/量比</th><th>MA60趋势</th><th>支撑/压力</th><th>现价</th></tr>
                </thead>
                <tbody>
                  {dipRows.map((r) => (
                    <tr key={r.code}>
                      <td className="name"><span className="name-link" onClick={() => onOpenStock?.(r.code, r.name)}><b>{r.name}</b></span><small> {r.code}</small></td>
                      <td className="bold" style={{ color: r.dipScore >= 70 ? 'var(--up)' : '#f0883e' }}>{r.dipScore}</td>
                      <td><SigBadge s={r.signal} /></td>
                      <td style={{ fontSize: 11 }}><span className="up">+{r.mom5}%</span> / <span className="down">-{r.pullback}%</span></td>
                      <td style={{ fontSize: 11 }}><span className={r.ma10Dist >= 0 ? 'up' : 'down'}>{r.ma10Dist >= 0 ? '+' : ''}{r.ma10Dist}%</span> · <span className="muted">{r.volRatio}×</span></td>
                      <td style={{ fontSize: 11 }}>
                        {r.aboveMa60 === true ? <span className="up">✓ 站MA60</span> : r.aboveMa60 === false ? <span className="down">⚠ 破MA60</span> : '—'}
                      </td>
                      <td><SrMini sr={r.sr} alert={r.srAlert} /></td>
                      <td className="bold">{r.price ?? '—'}</td>
                    </tr>
                  ))}
                  {dipRows.length === 0 && <tr><td colSpan={8} className="empty">当前无符合强势缩量回踩 MA10 条件的 ETF（弱势盘面空仓等待更安全）</td></tr>}
                </tbody>
              </table>
            ) : (
              <table className="tbl compact">
                <thead>
                  <tr><th>ETF</th><th>低吸分</th><th>RSI(2)</th><th>3日 / 5日</th><th>距MA60</th><th>硬止损(5日低)</th><th>现价</th></tr>
                </thead>
                <tbody>
                  {dipRsi2Rows.map((r) => (
                    <tr key={r.code}>
                      <td className="name"><span className="name-link" onClick={() => onOpenStock?.(r.code, r.name)}><b>{r.name}</b></span><small> {r.code}</small></td>
                      <td className="bold" style={{ color: r.dipScore >= 75 ? 'var(--up)' : '#f0883e' }}>{r.dipScore}</td>
                      <td className="up bold">{r.rsi2}</td>
                      <td style={{ fontSize: 11 }}><span className="down">{r.ret3}%</span> / <span className={(r.mom5 ?? 0) >= 0 ? 'up' : 'down'}>{r.mom5}%</span></td>
                      <td className="up" style={{ fontSize: 11 }}>+{r.ma60Dist}%</td>
                      <td className="down" style={{ fontSize: 11 }}>{r.stop5d}</td>
                      <td className="bold">{r.price ?? '—'}</td>
                    </tr>
                  ))}
                  {dipRsi2Rows.length === 0 && <tr><td colSpan={7} className="empty">当前无符合「站稳MA60+MA20&gt;MA60 且 RSI(2)超卖」的 ETF</td></tr>}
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
              <h3>长线抄底<span className="page-tag">技术超跌 + 估值低位双确认</span></h3>
              <table className="tbl compact">
                <thead><tr><th>ETF</th><th>低估分</th><th>确认</th><th>60日回撤</th><th>RSI</th><th>估值</th><th>建议</th><th>现价</th></tr></thead>
                <tbody>
                  {longRows.map((r) => (
                    <tr key={r.code}>
                      <td className="name"><span className="name-link" onClick={() => onOpenStock?.(r.code, r.name)}>{r.name}</span><small> {r.code}</small></td>
                      <td className="bold" style={{ color: r.score >= 70 ? 'var(--up)' : '#f0883e' }}>{r.score}</td>
                      <td>{r.doubleOk ? <em className="yd-badge yd-severe">双确认</em> : <em className="yd-badge yd-info">技术面</em>}</td>
                      <td className="down">{r.drawdown}%</td>
                      <td className={r.rsi14 < 35 ? 'up bold' : 'muted'}>{r.rsi14}</td>
                      <td style={{ fontSize: 11 }}>{r.dj ? `${r.dj.eva || '—'} · PE ${r.dj.pePct != null ? (r.dj.pePct * 100).toFixed(0) + '%' : '—'}` : '—'}</td>
                      <td style={{ fontSize: 11, color: r.suggestion ? 'var(--up)' : 'var(--muted)' }}>{r.suggestion || '—'}</td>
                      <td className="bold">{r.price ?? '—'}</td>
                    </tr>
                  ))}
                  {longRows.length === 0 && <tr><td colSpan={8} className="empty">当前无达到低估门槛的 ETF</td></tr>}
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
