// ETF 作战 v4：基于 11.3 年(2015~2026)全周期实测重构
// 核心-卫星双轨：50% 改良永久/全天候风险平价底仓 + 50% 聚宽核心4池周频25日斜率×R²(25%防打脸缓冲+溢价/拥挤度双刹车+破MA20切十年国债) + 分时VWAP低吸执行
import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import EtfValPanel from './EtfValPanel.jsx';
import CandleChart from './CandleChart.jsx';
import TempPanel from './TempPanel.jsx';

const TABS = [
  ['rotation', '🎯 核心卫星作战'],
  ['dip_long', '📉 短线低吸与长线'],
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
  const [baseMode, setBaseMode] = useState('perm'); // perm=改良永久(4×25%) | rp=全天候风险平价(波动率倒数)
  const [sleeve, setSleeve] = useState('全部');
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
  const act = rot?.action || null;
  const coreBase = rot?.coreBase || null;
  const coreBaseRows = coreBase?.rows || [];
  const coreRows = rot?.rows || [];
  const extRows = (rot?.extendedRows || []).filter((r) => sleeve === '全部' || r.sleeve === sleeve);
  const shortRows = d?.short || [];
  const dipRows = d?.dip || [];
  const longRows = d?.long || [];
  const bt = d?.backtest || {};
  const satTarget = rot?.targets?.[0] || null;

  const actBadge = act?.type === 'rebalance' || act?.type === 'init'
    ? { txt: '🔄 触发调仓', cls: 'lb-high' }
    : act?.type === 'stop_to_bond' || act?.type === 'safe_haven'
      ? { txt: '🛡 国债避险', cls: 'lb-warn' }
      : act?.type === 'buffer_hold'
        ? { txt: '🛡 缓冲护仓', cls: 'lb-green' }
        : act?.type === 'wait_friday'
          ? { txt: '⏳ 待周五确认', cls: 'lb-warn' }
          : { txt: '✅ 持仓不动', cls: 'lb-green' };

  return (
    <div className="page">
      <h2 className="page-title">
        🚀 ETF 作战 v4
        <span className="page-tag">核心-卫星双轨 · 前复权25日斜率×R² · 周频25%缓冲 · {d?.day || '—'}</span>
      </h2>

      {/* 顶部大盘 + RSRS 择时状态条 */}
      <div className="panel" style={{ marginBottom: 10, borderLeft: `4px solid ${rColor}`, padding: '10px 12px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <b style={{ fontSize: 16, color: rColor }}>{regime.label || '加载中'}</b>
          {regime.score != null && <span className="v2-pill">大盘环境 <b>{regime.score}</b>分</span>}
          {rot?.rsrs && (
            <span className="v2-pill" title="沪深300 18日高低价 RSRS 修正标准分">
              沪深300 RSRS <b className={rot.rsrs.modZ >= 0.6 ? 'up' : rot.rsrs.modZ <= -0.6 ? 'down' : ''}>{rot.rsrs.modZ}</b>（{rot.rsrs.signal}）
            </span>
          )}
          <span className="v2-pill">核心4池达标 <b>{rot?.qualifiedCount ?? 0}</b>/4</span>
          <span className="muted" style={{ fontSize: 11.5 }}>
            周期 {regime.cycleStage || '—'}{regime.advancers != null ? ` · 涨${regime.advancers}/跌${regime.decliners}` : ''}
          </span>
        </div>
      </div>

      {/* 3 个精简工作区 */}
      <div className="sub-nav-bar" style={{ marginBottom: 10 }}>
        {TABS.map(([k, label]) => (
          <button key={k} className={`sub-nav-btn ${tab === k ? 'active' : ''}`} onClick={() => setTab(k)}>{label}</button>
        ))}
      </div>

      {/* ① 主战区：核心-卫星双轨作战（50% 长线底仓 + 50% 核心4池周频缓冲轮动） */}
      {tab === 'rotation' && (
        <>
          {/* 顶部双轨动作总览卡 */}
          <div className="v2-pick-grid" style={{ marginBottom: 10 }}>
            {/* 轨道 A：50% 核心长线底仓 */}
            <div className="panel" style={{ marginBottom: 0, borderColor: 'rgba(34,197,94,.45)' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginBottom: 6 }}>
                <span className="lb lb-green">🛡 50% 核心底仓（长线压舱）</span>
                <span className="flex-sp" />
                <button className={`mini ${baseMode === 'perm' ? 'active-mini' : ''}`} onClick={() => setBaseMode('perm')}>改良永久</button>
                <button className={`mini ${baseMode === 'rp' ? 'active-mini' : ''}`} onClick={() => setBaseMode('rp')}>全天候风险平价</button>
              </div>
              <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 4 }}>
                {baseMode === 'perm'
                  ? '纳指 + 红利低波 + 黄金 + 十年国债 各 25%（季度 / ±5% 再平衡）'
                  : '四资产按 60 日波动率倒数动态配权（11年 12/12 全正收益 · 回撤仅 -4.9%）'}
              </div>
              <div className="muted" style={{ fontSize: 11.5, marginBottom: 6 }}>
                {baseMode === 'perm'
                  ? '11.3年实测：年化 10.6%、2年胜率 100%，与卫星仓合成后年化 14.6% / 回撤 -16.3% / 1年胜率 96%。'
                  : '极稳档：高波动股票配轻仓、国债配重仓，任意买入拿 3 个月胜率 90%、拿 1 年胜率 100%。'}
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {coreBaseRows.map((r) => (
                  <span key={r.code} className="v2-pill" style={{ cursor: 'pointer', borderColor: r.premWarn ? 'var(--down)' : undefined }}
                    onClick={() => onOpenStock?.(r.code, r.name)}>
                    <b>{r.name}</b> {baseMode === 'perm' ? `${r.permWeight}%` : `${r.rpWeight}%`}
                    {r.premWarn && <span className="down"> 溢{r.qdiiPrem}%</span>}
                  </span>
                ))}
              </div>
            </div>

            {/* 轨道 B：50% 卫星波段轮动（核心 4 池 + 25% 缓冲 + 十年国债兜底） */}
            <div className="panel" style={{ marginBottom: 0, borderColor: satTarget && !satTarget.safeHaven ? 'var(--up)' : '#f0883e' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginBottom: 6 }}>
                <span className="lb lb-high">⚔️ 50% 卫星波段（核心4池轮动）</span>
                <span className={`lb ${actBadge.cls}`}>{actBadge.txt}</span>
                <span className="flex-sp" />
                <span className="muted" style={{ fontSize: 11 }}>建仓日 {act?.entryDay || '—'}</span>
              </div>
              <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 4 }}>
                {act?.label || rot?.headline || '正在计算核心 4 池前复权轮动…'}
              </div>
              <div className="muted" style={{ fontSize: 11.5, marginBottom: 6 }}>
                {act?.detail || '25日斜率×R² · 周频调仓 · 新第一领先 ≥25% 才换 · 破 MA20 切十年国债'}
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

          {/* 卫星核心 4 池 + 十年国债排位表 */}
          <div className="panel" style={{ marginBottom: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
              <h3 style={{ margin: 0 }}>
                ⚔️ 卫星核心 4 池排位表
                <span className="page-tag">前复权 25日等权斜率×R² · 破MA20 / 溢价&gt;3% / 拥挤&gt;90% 自动刹车 · 全破切十年国债</span>
              </h3>
            </div>
            <div className="usd-table-wrap">
              <table className="tbl compact">
                <thead>
                  <tr>
                    <th>#</th><th>核心 ETF</th><th>角色</th><th>现价/涨幅</th><th>25日动量分(R²)</th>
                    <th>20日 / 5日</th><th>距MA20</th><th>拥挤/溢价</th><th>盘中VWAP执行</th><th>支撑/压力</th><th>状态</th>
                  </tr>
                </thead>
                <tbody>
                  {coreRows.map((r, idx) => {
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
                          {r.qdiiPrem != null && (
                            <span className={r.premWarn ? 'down bold' : 'muted'}> · 溢{r.qdiiPrem}%</span>
                          )}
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
                  {coreRows.length === 0 && <tr><td colSpan={11} className="empty">加载核心 4 池前复权数据中…</td></tr>}
                </tbody>
              </table>
            </div>
          </div>

          {/* 核心底仓 4 资产配置明细表 */}
          <div className="panel" style={{ marginBottom: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
              <h3 style={{ margin: 0 }}>
                🛡 核心底仓 4 资产明细
                <span className="page-tag">占总资金 50% · {baseMode === 'perm' ? '改良永久(各25%)' : '全天候风险平价(波动率倒数)'} · 季度/±5%再平衡</span>
              </h3>
            </div>
            <div className="usd-table-wrap">
              <table className="tbl compact">
                <thead>
                  <tr>
                    <th>ETF</th><th>定位</th><th>底仓占比</th><th>总仓占比</th><th>现价/涨幅</th>
                    <th>60日波动率</th><th>20日 / 60日</th><th>溢价</th><th>盘中低吸价</th><th>操作提示</th>
                  </tr>
                </thead>
                <tbody>
                  {coreBaseRows.map((r) => {
                    const wBase = baseMode === 'perm' ? r.permWeight : r.rpWeight;
                    const wTotal = +(wBase * 0.5).toFixed(1);
                    return (
                      <tr key={r.code}>
                        <td className="name">
                          <span className="name-link" onClick={() => onOpenStock?.(r.code, r.name)}><b>{r.name}</b></span>
                          <small> {r.code}</small> <TBadge k={r.kind} />
                        </td>
                        <td className="muted" style={{ fontSize: 11 }}>{r.role}</td>
                        <td className="bold">{wBase}%</td>
                        <td className="up bold">{wTotal}%</td>
                        <td>
                          <b>{r.price}</b>{' '}
                          <span className={(r.pct ?? 0) >= 0 ? 'up' : 'down'} style={{ fontSize: 11 }}>
                            {r.pct != null ? `${r.pct >= 0 ? '+' : ''}${r.pct}%` : '—'}
                          </span>
                        </td>
                        <td className="muted">{r.vol60 != null ? `${r.vol60}%` : '—'}</td>
                        <td style={{ fontSize: 11 }}>
                          <span className={(r.ret20 ?? 0) >= 0 ? 'up' : 'down'}>{r.ret20 != null ? `${r.ret20 >= 0 ? '+' : ''}${r.ret20}%` : '—'}</span>
                          {' / '}
                          <span className={(r.ret60 ?? 0) >= 0 ? 'up' : 'down'}>{r.ret60 != null ? `${r.ret60 >= 0 ? '+' : ''}${r.ret60}%` : '—'}</span>
                        </td>
                        <td className={r.premWarn ? 'down bold' : 'muted'} style={{ fontSize: 11 }}>
                          {r.qdiiPrem != null ? `${r.qdiiPrem}%` : '—'}
                        </td>
                        <td style={{ fontSize: 11 }}>
                          <SigBadge s={r.signal} /> {r.pbBuy ?? '—'}
                        </td>
                        <td style={{ fontSize: 11 }} className={r.premWarn ? 'down' : 'muted'}>{r.buyAdvice}</td>
                      </tr>
                    );
                  })}
                  {coreBaseRows.length === 0 && <tr><td colSpan={10} className="empty">加载底仓数据中…</td></tr>}
                </tbody>
              </table>
            </div>
          </div>

          {/* 折叠区 1：22 只行业全景动量雷达（仅观察热点，不参与核心 4 池换仓） */}
          <details className="panel v2-fold" style={{ marginBottom: 10 }}>
            <summary>📡 行业全景动量雷达（{extRows.length} 只扩展池 · 仅看热点轮动，不干扰核心4池调仓）</summary>
            <div style={{ marginTop: 8 }}>
              <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginBottom: 8 }}>
                {SLEEVES.map((s) => (
                  <button key={s} className={`mini ${sleeve === s ? 'active-mini' : ''}`} onClick={() => setSleeve(s)}>{s}</button>
                ))}
              </div>
              <div className="usd-table-wrap">
                <table className="tbl compact">
                  <thead>
                    <tr><th>#</th><th>ETF</th><th>类别</th><th>现价/涨幅</th><th>动量分(R²)</th><th>20日 / 5日</th><th>距MA20</th><th>拥挤度</th><th>状态</th></tr>
                  </thead>
                  <tbody>
                    {extRows.map((r, idx) => (
                      <tr key={r.code}>
                        <td className="muted">{idx + 1}</td>
                        <td className="name">
                          <span className="name-link" onClick={() => onOpenStock?.(r.code, r.name)}><b>{r.name}</b></span>
                          <small> {r.code}</small> <TBadge k={r.kind} />
                        </td>
                        <td className="muted" style={{ fontSize: 11 }}>{r.sleeve}</td>
                        <td><b>{r.price}</b> <span className={(r.pct ?? 0) >= 0 ? 'up' : 'down'} style={{ fontSize: 11 }}>{r.pct != null ? `${r.pct >= 0 ? '+' : ''}${r.pct}%` : '—'}</span></td>
                        <td className={r.momScore > 0 ? 'up bold' : 'down'}>{r.momScore > -900 ? r.momScore : '—'} <small className="muted">({r.r2 ?? '—'})</small></td>
                        <td style={{ fontSize: 11 }}>
                          <span className={(r.ret20 ?? 0) >= 0 ? 'up' : 'down'}>{r.ret20 != null ? `${r.ret20 >= 0 ? '+' : ''}${r.ret20}%` : '—'}</span>
                          {' / '}
                          <span className={(r.ret5 ?? 0) >= 0 ? 'up' : 'down'}>{r.ret5 != null ? `${r.ret5 >= 0 ? '+' : ''}${r.ret5}%` : '—'}</span>
                        </td>
                        <td className={r.aboveMa20 ? 'up' : 'down'} style={{ fontSize: 11 }}>{r.ma20Dist >= 0 ? '+' : ''}{r.ma20Dist}%</td>
                        <td className={(r.crowdPct ?? 0) > 90 ? 'down bold' : 'muted'} style={{ fontSize: 11 }}>{r.crowdPct != null ? `${r.crowdPct}%` : '—'}</td>
                        <td>{r.qualified ? <span className="lb lb-green">✓</span> : <span className="muted" style={{ fontSize: 11 }}>✗ {r.blockReason}</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </details>

          {/* 折叠区 2：盘中分时 VWAP / 竞价三剑客 */}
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

      {/* ② 短线强趋势 RSI(2) 低吸 + 长线估值工具 */}
      {tab === 'dip_long' && (
        <>
          <div className="panel" style={{ marginBottom: 10 }}>
            <h3>
              📥 强趋势 RSI(2) 短线低吸
              <span className="page-tag">站稳MA60 且 MA20&gt;MA60 · RSI(2)≤15 急跌反抽（5年正期望 · 仅≤10%小仓 · 破5日低止损）</span>
            </h3>
            <table className="tbl compact">
              <thead>
                <tr><th>ETF</th><th>低吸分</th><th>RSI(2)</th><th>分时信号</th><th>3日 / 5日</th><th>距MA60</th><th>硬止损(5日低)</th><th>现价</th></tr>
              </thead>
              <tbody>
                {dipRows.map((r) => (
                  <tr key={r.code}>
                    <td className="name"><span className="name-link" onClick={() => onOpenStock?.(r.code, r.name)}><b>{r.name}</b></span><small> {r.code}</small></td>
                    <td className="bold" style={{ color: r.dipScore >= 75 ? 'var(--up)' : '#f0883e' }}>{r.dipScore}</td>
                    <td className="up bold">{r.rsi2 ?? '—'}</td>
                    <td><SigBadge s={r.signal} /></td>
                    <td style={{ fontSize: 11 }}>
                      <span className={(r.ret3 ?? 0) >= 0 ? 'up' : 'down'}>{r.ret3 != null ? `${r.ret3 >= 0 ? '+' : ''}${r.ret3}%` : '—'}</span>
                      {' / '}
                      <span className={(r.mom5 ?? 0) >= 0 ? 'up' : 'down'}>{r.mom5 != null ? `${r.mom5 >= 0 ? '+' : ''}${r.mom5}%` : '—'}</span>
                    </td>
                    <td className="up" style={{ fontSize: 11 }}>{r.ma60Dist != null ? `+${r.ma60Dist}%` : '—'}</td>
                    <td className="down" style={{ fontSize: 11 }}>{r.stop5d ?? '—'}</td>
                    <td className="bold">{r.price ?? '—'}</td>
                  </tr>
                ))}
                {dipRows.length === 0 && (
                  <tr><td colSpan={8} className="empty">当前无符合「站稳MA60+MA20&gt;MA60 且 RSI(2)急跌超卖」的 ETF（宁可空仓，绝不接下跌趋势飞刀）</td></tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="toolbar" style={{ gap: 6, marginBottom: 8 }}>
            {[['dip', `🛡 长线抄底 (${longRows.length})`], ['temp', '🌡 估值温度计'], ['plan', '📌 行业3年分位方案']].map(([k, lb]) => (
              <button key={k} className={`mini ${longSub === k ? 'active-mini' : ''}`} onClick={() => setLongSub(k)}>{lb}</button>
            ))}
          </div>
          {longSub === 'dip' && (
            <div className="panel">
              <h3>长线抄底<span className="page-tag">技术超跌 + 估值低位双确认（仅适合分批定投，不作短线买点）</span></h3>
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

      {/* ③ 全部 ETF 搜索 + 11.3 年基准与本机实盘回测 */}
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
              <h3>📈 v4 实证参数 & 本机信号存档<span className="page-tag">本机存档 {bt.days ?? 0} 天 · 11.3年(2015~2026)前复权回测基准</span></h3>
              <div className="cards" style={{ marginBottom: 8 }}>
                <div className="card"><div className="k">核心卫星 50/50</div><div className="v up">+14.6%/年</div><div className="note">回撤 -16.3% · 夏普 0.94 · 1年胜率 96%</div></div>
                <div className="card"><div className="k">全天候风险平价</div><div className="v up">+6.3%/年</div><div className="note">回撤 -4.9% · 12/12年全正 · 1年胜率 100%</div></div>
                <div className="card"><div className="k">核心4池+25%缓冲</div><div className="v up">+17.6%/年</div><div className="note">回撤 -22.4% · 2018仅-2% / 2022 +15.6%</div></div>
                <div className="card">
                  <div className="k">本机分时低吸买</div>
                  <div className="v up">{bt.signals?.[0] ? `${bt.signals[0].win}%` : '—'}</div>
                  <div className="note">{bt.signals?.[0] ? `${bt.signals[0].n}次 · 次日均+${bt.signals[0].avg1}%` : '积累中'}</div>
                </div>
              </div>
              <div className="muted" style={{ fontSize: 11.5 }}>
                📌 <b>v4 铁律</b>：① 50% 核心底仓长期不动，季度/偏离 ±5% 再平衡；② 50% 卫星仓只做核心 4 池周频轮动（周五 14:45 评估），新第一领先原仓 ≥25% 才换；③ 破 MA20 无条件止损切十年国债；④ QDII 溢价 &gt;3% 或成交拥挤度 &gt;90% 不追；⑤ 买入时尽量等盘中分时均价线低吸价。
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
