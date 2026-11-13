// ETF 作战页（2026-11-09，方案见 ctmp/ling-test/ETF作战_功能设计与实现方案.md）：
// 顶部大盘档位条（hot/warm→可T+1 / cool→偏T+0 / freeze→不开新仓）+ 今日强势方向 chips
// 短线作战表（T+0/T+1 徽标 + 分时 VWAP 动作 + 偏离% + 历史胜率）｜ 长线抄底表（低估分双确认）
// 数据全部来自 /api/etfops（服务端聚合：分时/K线/估值/回测，前端零重复请求）
import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import CandleChart from './CandleChart.jsx';

const TABS = [['picks', '🎯 最优'], ['short', '顺势跟强'], ['dip', '回踩低吸'], ['all', '全部ETF'], ['long', '长线抄底'], ['bt', '回测战绩'], ['manual', '作战手册']];

const REGIME_COLOR = {
  hot: 'var(--up)', warm: 'var(--up)', cool: '#f0883e', freeze: 'var(--muted)',
};

function SigBadge({ s }) {
  if (!s || s === '观望' || s === '分时不可用') return <span className="muted" style={{ fontSize: 12 }}>{s || '—'}</span>;
  const buy = s.includes('买');
  return (
    <em
      className={'yd-badge ' + (s === '低吸买' ? 'yd-warn' : s === '突破买' ? 'yd-severe' : 'yd-info')}
      style={buy ? { background: 'rgba(248,81,73,.18)', color: '#f85151' } : {}}
    >
      {s}
    </em>
  );
}

function TBadge({ k }) {
  return (
    <span
      className={'db-badge ' + (k === 'T+0' ? 'db-high' : '')}
      title={k === 'T+0' ? '当日可回转交易（跨境/商品/债券）：当日了结，不隔夜' : 'T+1：当日买次日卖，博次日延续'}
      style={{ fontSize: 10 }}
    >
      {k}
    </span>
  );
}

// 压力位 / 支撑位（2026-11-13）：多源取整（均线 + 区间高低 + 布林带），同侧取最近一条
// 支撑和压力并排显示；进入 1.5% 提醒带的那一侧高亮为「逼近」（同时 Bark 会推）
function SrBadge({ sr, alert: al, sideOnly }) {
  if (!sr) return null;
  const sides = sideOnly ? [sideOnly] : ['support', 'pressure'];
  const one = (s) => {
    const lv = s === 'support' ? sr.support : sr.pressure;
    if (!lv) return null;
    const urgent = al && al.side === s;
    return (
      <span
        key={s}
        className="yd-badge"
        style={{
          fontSize: 10,
          background: urgent ? (s === 'support' ? 'rgba(63,185,80,.18)' : 'rgba(248,81,73,.18)') : 'var(--panel)',
          color: urgent ? (s === 'support' ? 'var(--up)' : '#f85151') : 'var(--muted)',
        }}
        title={s === 'support'
          ? '下方支撑：' + ((sr.supports || []).map((x) => `${x.name} ${x.price}`).join(' / ') || '—')
          : '上方压力：' + ((sr.pressures || []).map((x) => `${x.name} ${x.price}`).join(' / ') || '—')}
      >
        {s === 'support' ? '支撑' : '压力'} {lv.name} {lv.price}
        <em style={{ fontStyle: 'normal', marginLeft: 4 }}>{lv.dist >= 0 ? '+' : ''}{lv.dist}%</em>
        {urgent && <em style={{ fontStyle: 'normal', marginLeft: 4 }}>· 逼近</em>}
      </span>
    );
  };
  return (
    <span style={{ display: 'inline-flex', gap: 4, flexWrap: 'wrap' }}>
      {sides.map((s) => one(s) || <span key={s} className="muted" style={{ fontSize: 10 }}>{s === 'support' ? '下方无支撑' : '上方无压力'}</span>)}
    </span>
  );
}

export default function EtfOpsPage({ onOpenStock }) {
  const [d, setD] = useState(null);
  const [tab, setTab] = useState('picks');
  const [allQ, setAllQ] = useState('');
  const [allSort, setAllSort] = useState('pctDown');
  const [selDir, setSelDir] = useState('');
  const [etfKline, setEtfKline] = useState(null); // 全部ETF tab：点名字展开日K线 {code, name}

  useEffect(() => {
    const load = () => api('etfops').then((x) => x && !x.error && setD(x)).catch(() => {});
    load();
    const t = setInterval(load, 45_000);
    return () => clearInterval(t);
  }, []);

  const regime = d?.regime || {};
  const rColor = REGIME_COLOR[regime.level] || 'var(--muted)';
  const dirs = d?.strongDirs || [];
  const shortRows = (d?.short || []).filter((r) => !selDir || r.industries.some((x) => x === selDir));
  const longRows = d?.long || [];
  const bt = d?.backtest || {};

  return (
    <div className="page">
      <h2 className="page-title">
        🚀 ETF 作战
        <span className="page-tag">强势方向→ETF · 大盘切 T+0/T+1 · 数据日 {d?.day || '—'}</span>
        <label className="auto-label">每45秒自动刷新</label>
      </h2>

      {/* 大盘档位条 */}
      <div className="panel" style={{ marginBottom: 12, borderColor: rColor }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
          <div>
            <div style={{ fontSize: 10, color: 'var(--muted)' }}>大盘档位 · 环境分 {regime.score ?? '—'}</div>
            <div style={{ fontSize: 22, fontWeight: 800, color: rColor }}>{regime.label || '加载中'}</div>
          </div>
          <div style={{ flex: 1, minWidth: 160 }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: rColor }}>{regime.mode || ''}</div>
            <div style={{ fontSize: 10, color: 'var(--muted)' }}>{regime.advice || ''}</div>
          </div>
          <div style={{ fontSize: 11, color: 'var(--muted)' }}>
            情绪周期 {regime.cycleStage || '—'} · 涨 {regime.advancers ?? '—'} / 跌 {regime.decliners ?? '—'}
          </div>
        </div>
        {/* 强势方向 chips（点击筛选） */}
        {dirs.length > 0 && (
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
            {dirs.map((x) => (
              <button
                key={x.industry}
                className={`mini ${selDir === x.industry ? 'active-mini' : ''}`}
                style={{ fontSize: 10 }}
                onClick={() => setSelDir(selDir === x.industry ? '' : x.industry)}
                title={`${x.industry} · heat ${x.heat} · 涨 ${x.avgPct}% · 涨停 ${x.limitUp} 家 · 龙头 ${x.leader || '—'}`}
              >
                {x.industry.length > 9 ? x.industry.slice(0, 9) : x.industry} {x.avgPct >= 0 ? '+' : ''}{x.avgPct?.toFixed(1)}%
              </button>
            ))}
            {selDir && <button className="mini" onClick={() => setSelDir('')}>清除筛选</button>}
          </div>
        )}
      </div>

      <div className="toolbar" style={{ flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
        {TABS.map(([k, label]) => (
          <button key={k} className={`mini ${tab === k ? 'active-mini' : ''}`} onClick={() => setTab(k)}>{label}</button>
        ))}
        <span className="flex-sp" />
        <span className="muted" style={{ fontSize: 11 }}>更新 {d ? new Date(d.updatedAt).toLocaleTimeString('zh-CN', { hour12: false }) : '—'}</span>
      </div>

      {tab === 'picks' && (
        <div className="panel" style={{ marginBottom: 12 }}>
          <h3>🎯 今日最优 ETF<span className="page-tag">方向/强度/时点/估值/竞价/大盘/护盘 七信号融合</span></h3>
          {(d?.picks || []).length === 0 && <div className="empty">等待信号聚合（历史库+行情就绪后自动生成）</div>}
          {(d?.picks || []).map((p, i) => {
            const vColor = p.verdict.includes('重点关注') ? 'var(--up)' : p.verdict.includes('候选') ? '#f0883e' : p.verdict.includes('减仓') ? 'var(--down)' : 'var(--muted)';
            const parts = [['方向', p.parts.dir, 25], ['强度', p.parts.mom, 20], ['时点', p.parts.time, 25], ['估值', p.parts.est, 10], ['竞价', p.parts.gap, 10], ['大盘', p.parts.reg, 10]];
            return (
              <div key={p.code} className="panel" style={{ marginBottom: 8, borderColor: i === 0 && p.total >= 75 ? 'var(--up)' : 'var(--border)', padding: '8px 12px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  <div style={{ minWidth: 52 }}>
                    <div style={{ fontSize: 22, fontWeight: 900, color: p.total >= 75 ? 'var(--up)' : p.total >= 60 ? '#f0883e' : 'var(--muted)' }}>{p.total}</div>
                    <div style={{ fontSize: 9, color: 'var(--muted)' }}>综合分</div>
                  </div>
                  <div style={{ flex: 1, minWidth: 120 }}>
                    <div style={{ fontSize: 14, fontWeight: 700 }}>
                      <span className="name-link" onClick={() => onOpenStock?.(p.code, p.name)}>{p.name}</span>
                      <TBadge k={p.kind} />
                      <em className={'yd-badge ' + (p.verdict.includes('重点关注') ? 'yd-severe' : p.verdict.includes('候选') ? 'yd-warn' : 'yd-info')} style={{ marginLeft: 4 }}>{p.verdict}</em>
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 2 }}>{p.reason}</div>
                    {p.price != null && <div style={{ fontSize: 10, color: 'var(--muted)' }}>现价 {p.price} · 不追价 {p.chaseMax || '—'} · 回踩买点 {p.pbBuy || '—'}</div>}
                    {p.price == null && p.sr && <div style={{ fontSize: 10, color: 'var(--muted)' }}>参考价（末根日K收盘）{p.sr.price} · 不追价 {p.chaseMax || '—'} · 回踩买点 {p.pbBuy || '—'}</div>}
                    <div style={{ marginTop: 3 }}><SrBadge sr={p.sr} alert={p.srAlert} /></div>
                    <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
                      {parts.map(([label, v, max]) => (
                        <div key={label} style={{ flex: 1, minWidth: 40 }}>
                          <div style={{ height: 5, background: 'var(--panel)', borderRadius: 3, overflow: 'hidden' }}>
                            <div style={{ height: '100%', width: Math.min(100, (v / max) * 100) + '%', background: v / max >= 0.7 ? 'var(--up)' : v / max >= 0.4 ? '#f0883e' : 'var(--muted)' }} />
                          </div>
                          <div style={{ fontSize: 9, color: 'var(--muted)', marginTop: 1 }}>{label} {v}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div style={{ fontSize: 12, fontWeight: 700 }}>{p.mode}</div>
                    <div style={{ fontSize: 11 }}><SigBadge s={p.signal} /></div>
                  </div>
                </div>
              </div>
            );
          })}
          <div className="hint" style={{ fontSize: 10 }}>
            综合分 = 方向强度(25) + 自身强度(20) + 时点(25) + 估值(10) + 竞价(10) + 大盘(10) + 国家队护盘(加分)，七信号融合。
            ≥75 重点关注且买点已现；60~74 候选等买点；卖出信号票压到末尾（那是持仓提醒不是买点）。
          </div>
        </div>
      )}

      {tab === 'short' && (
        <>
        {/* 明日观察单（昨日收盘复盘生成，今日执行） */}
        {d?.watch && (d.watch.rows || []).length > 0 && (
          <div className="panel" style={{ marginBottom: 12, borderColor: 'rgba(240,136,62,.5)' }}>
            <h3>📋 明日观察单<span className="page-tag">{d.watch.day?.slice(4, 6)}/{d.watch.day?.slice(6, 8)} 收盘复盘 · 今日执行</span></h3>
            <table className="tbl compact">
              <thead><tr><th>#</th><th>ETF</th><th>类型</th><th>入选理由</th><th>明日预案</th><th>仓位</th></tr></thead>
              <tbody>
                {d.watch.rows.map((r, i) => (
                  <tr key={r.code}>
                    <td className="muted">{i + 1}</td>
                    <td className="name"><span className="name-link" onClick={() => onOpenStock?.(r.code, r.name)}>{r.name}</span><small>{r.code}</small></td>
                    <td><em className={'yd-badge ' + (r.type === '顺势跟强' ? 'yd-severe' : r.type === '回踩低吸' ? 'yd-warn' : 'yd-info')}>{r.type}</em></td>
                    <td className="muted" style={{ fontSize: 11 }}>{r.reason}</td>
                    <td style={{ fontSize: 11 }}>{r.plan}</td>
                    <td className="muted" style={{ fontSize: 11, whiteSpace: 'nowrap' }}>{r.pos}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="hint" style={{ fontSize: 10 }}>{d.watch.note}</div>
          </div>
        )}
        {/* 竞价三剑客（今早 9:25 竞价定稿生成） */}
        {d?.auction3 && (d.auction3.rows || []).length > 0 && (
          <div className="panel" style={{ marginBottom: 12, borderColor: 'rgba(88,166,255,.5)' }}>
            <h3>🎯 竞价三剑客<span className="page-tag">9:25 竞价定稿 · 竞价涨幅+量比排序</span></h3>
            <table className="tbl compact">
              <thead><tr><th>#</th><th>ETF</th><th>竞价涨幅</th><th>量比</th><th>开盘预案</th></tr></thead>
              <tbody>
                {d.auction3.rows.map((r) => (
                  <tr key={r.code}>
                    <td className="muted">{r.rank}</td>
                    <td className="name"><span className="name-link" onClick={() => onOpenStock?.(r.code, r.name)}>{r.name}</span><small>{r.code}</small></td>
                    <td className={r.gap >= 0 ? 'up bold' : 'down bold'} style={{ fontSize: 13 }}>{r.gap >= 0 ? '+' : ''}{r.gap}%</td>
                    <td className="muted">{r.volRatio ?? '—'}</td>
                    <td style={{ fontSize: 11 }}>{r.plan}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="panel" style={{ marginBottom: 12 }}>
          <h3>
            顺势跟强 · {regime.mode}
            <span className="page-tag">分时 VWAP 时点 · 点名进详情</span>
          </h3>
          <table className="tbl compact">
            <thead>
              <tr><th>ETF</th><th>模式</th><th>现价</th><th>涨幅</th><th>分时信号</th><th>偏离均价</th><th>均价线</th><th>支撑位</th><th>压力位</th><th>不追价</th><th>回踩买点</th><th>历史胜率</th><th>方向热度</th></tr>
            </thead>
            <tbody>
              {shortRows.map((r) => (
                <tr key={r.code}>
                  <td className="name">
                    <span className="name-link" onClick={() => onOpenStock?.(r.code, r.name)}>{r.name}</span>
                    <small>{r.code}</small>
                    {(r.altNames || []).length > 0 && <small style={{ color: 'var(--muted)', display: 'block' }}>同方向备选：{r.altNames.join(' / ')}</small>}
                  </td>
                  <td><TBadge k={r.kind} />{r.preferT0 && <small style={{ color: '#f0883e', marginLeft: 3 }}>不隔夜</small>}</td>
                  <td className="bold">{r.price ?? '—'}</td>
                  <td className={r.pct >= 0 ? 'up' : 'down'}>{r.pct != null ? r.pct.toFixed(2) + '%' : '—'}</td>
                  <td><SigBadge s={r.signal} /></td>
                  <td className={r.dev >= 0 ? 'up' : 'down'} style={{ fontSize: 12 }}>{r.dev != null ? (r.dev >= 0 ? '+' : '') + r.dev + '%' : '—'}</td>
                  <td className="muted">{r.vwap ?? '—'}</td>
                  <td><SrBadge sr={r.sr} alert={r.srAlert} sideOnly="support" /></td>
                  <td><SrBadge sr={r.sr} alert={r.srAlert} sideOnly="pressure" /></td>
                  <td className="down" style={{ fontSize: 12 }}>{r.chaseMax ?? '—'}{r.ma10Dist != null && r.ma10Dist > 3 ? <small style={{ color: '#f0883e' }}> 距MA10+{r.ma10Dist}%</small> : null}</td>
                  <td className="up" style={{ fontSize: 12 }}>{r.pbBuy ?? '—'}<small style={{ color: 'var(--muted)' }}> {r.pbSrc || ''}</small></td>
                  <td className={r.win >= 50 ? 'up' : 'muted'} style={{ fontSize: 12 }}>
                    {r.win != null ? `${r.win}%(${r.winN}次)` : '—'}
                  </td>
                  <td className="muted" style={{ fontSize: 11 }} title={(r.industries || []).join(' / ')}>{r.heat ?? '—'}</td>
                </tr>
              ))}
              {shortRows.length === 0 && <tr><td colSpan={13} className="empty">{regime.level === 'freeze' ? '冰点不开新仓——只看长线低估分批' : '暂无候选（等待强势方向）'}</td></tr>}
            </tbody>
          </table>
          <div className="hint" style={{ fontSize: 10 }}>
            时点规则：<b>低吸买</b>=低于分时均价 ≥0.8% 且止跌；<b>突破买</b>=放量上穿均价线；<b>高抛卖</b>=高于均价 ≥1.5% 且滞涨；<b>跌破卖</b>=跌破均价线。
            T+0 品种当日了结；T+1 品种买入参考、次日卖出。买入信号自动推 Bark（45 分钟冷却）。历史胜率=同类信号次日为正的比例（日K 代理口径，样本随存档积累）。
            <br />
            <b>支撑位/压力位</b>=均线(MA5/10/20/60) + 区间高低(20/60日) + 布林带(20,2σ) 多源取整，只保留与现价同侧、距离最近的一条；悬停看同侧 top3 备选。
            现价进入该位 ±1.5% 内即标<b>逼近</b>并推 Bark（1 小时冷却）——支撑逼近=回踩到位可低吸，压力逼近=冲高注意兑现。
          </div>
        </div>
        </>
      )}

      {tab === 'dip' && (
        <div className="panel" style={{ marginBottom: 12 }}>
          <h3>回踩低吸 · 强势后缩量回踩<span className="page-tag">5日动量{'>'}0 · 距10日高回踩2~8% · 站稳MA10 · 缩量</span></h3>
          <table className="tbl compact">
            <thead>
              <tr><th>ETF</th><th>低吸分</th><th>盘中时点</th><th>偏离均价</th><th>5日动量</th><th>回踩幅度</th><th>MA10距离</th><th>量能比</th><th>支撑位</th><th>压力位</th><th>历史胜率</th></tr>
            </thead>
            <tbody>
              {(d.dip || []).map((r) => (
                <tr key={r.code}>
                  <td className="name">
                    <span className="name-link" onClick={() => onOpenStock?.(r.code, r.name)}>{r.name}</span>
                    <small>{r.code}</small>
                  </td>
                  <td className="bold" style={{ fontSize: 14, color: r.dipScore >= 70 ? 'var(--up)' : r.dipScore >= 50 ? '#f0883e' : 'var(--muted)' }}>{r.dipScore}</td>
                  <td><SigBadge s={r.signal} /></td>
                  <td className={r.dev >= 0 ? 'up' : 'down'} style={{ fontSize: 12 }}>{r.dev != null ? (r.dev >= 0 ? '+' : '') + r.dev + '%' : '—'}</td>
                  <td className="up" style={{ fontSize: 12 }}>{r.mom5 > 0 ? '+' : ''}{r.mom5}%</td>
                  <td className="down" style={{ fontSize: 12 }}>-{r.pullback}%</td>
                  <td className={r.ma10Dist >= 0 ? 'up' : 'down'} style={{ fontSize: 12 }}>{r.ma10Dist >= 0 ? '+' : ''}{r.ma10Dist}%</td>
                  <td className="muted" style={{ fontSize: 12 }}>{r.volRatio}×</td>
                  <td><SrBadge sr={r.sr} alert={r.srAlert} sideOnly="support" /></td>
                  <td><SrBadge sr={r.sr} alert={r.srAlert} sideOnly="pressure" /></td>
                  <td className={r.win >= 50 ? 'up' : 'muted'} style={{ fontSize: 12 }}>{r.win != null ? `${r.win}%(${r.winN})` : '—'}</td>
                </tr>
              ))}
              {(d.dip || []).length === 0 && <tr><td colSpan={11} className="empty">当前无符合「强势后缩量回踩」的 ETF（等待回踩窗口）</td></tr>}
            </tbody>
          </table>
          <div className="hint" style={{ fontSize: 10 }}>
            方案B（逆势低吸，与顺势跟强互补）：找<b>近期强势后回调</b>的 ETF——5日动量&gt;0 说明刚强过，回踩 2~8% 说明给了上车位，
            站稳 MA10 说明趋势未坏，缩量说明抛压轻。低吸分 ≥50 可小仓参与，≥70 更佳；<b>盘中时点</b>配合分时均价线（下方止跌再接）。
            破 MA10（距离 &lt;-1%）则回踩失败直接出局。<b>支撑位/压力位</b>多源取整（均线+区间高低+布林带），现价进入 ±1.5% 内标<b>逼近</b>并推 Bark。
          </div>
        </div>
      )}

      {tab === 'long' && (
        <div className="panel" style={{ marginBottom: 12 }}>
          <h3>长线抄底 · 技术面+估值面双确认<span className="page-tag">严重超跌 + 历史百分位低 · 非短线追高</span></h3>
          <table className="tbl compact">
            <thead>
              <tr><th>ETF</th><th>低估分</th><th>双确认</th><th>60日回撤</th><th>位点</th><th>RSI14</th><th>估值</th><th>建议</th><th>现价</th></tr>
            </thead>
            <tbody>
              {longRows.map((r) => (
                <tr key={r.code}>
                  <td className="name">
                    <span className="name-link" onClick={() => onOpenStock?.(r.code, r.name)}>{r.name}</span>
                    <small>{r.code}</small>
                  </td>
                  <td className="bold" style={{ fontSize: 14, color: r.score >= 70 ? 'var(--up)' : r.score >= 50 ? '#f0883e' : 'var(--muted)' }}>{r.score}</td>
                  <td style={{ fontSize: 11 }}>
                    {r.doubleOk ? <em className="yd-badge yd-severe">双确认</em> : r.dj ? <em className="yd-badge yd-info">仅技术面</em> : <span className="muted">估值缺</span>}
                  </td>
                  <td className="down" style={{ fontSize: 12 }}>{r.drawdown}%</td>
                  <td className="muted">{(r.pos * 100).toFixed(0)}%</td>
                  <td className={r.rsi14 < 35 ? 'up bold' : 'muted'} style={{ fontSize: 12 }}>{r.rsi14}</td>
                  <td style={{ fontSize: 11 }}>{r.dj ? `${r.dj.eva || '—'}·PE百分位${r.dj.pePct != null ? (r.dj.pePct * 100).toFixed(0) + '%' : '—'}` : '—'}</td>
                  <td style={{ fontSize: 11, color: r.suggestion ? 'var(--up)' : 'var(--muted)' }}>{r.suggestion || '—'}</td>
                  <td className="bold">{r.price ?? '—'}</td>
                </tr>
              ))}
              {longRows.length === 0 && <tr><td colSpan={9} className="empty">当前无达到低估门槛的 ETF（是好事——市场没在历史低位）</td></tr>}
            </tbody>
          </table>
          <div className="hint" style={{ fontSize: 10 }}>
            双确认 = 技术面（60日回撤≥15% / 位点≤25% / 破MA20·60 / RSI 超卖）+ 估值面（蛋卷 PE/PB 百分位 &lt;30% 或 eva=low）。
            估值面来自蛋卷公开接口（63 指数，未覆盖的指数只报技术面）。长线信号用于分批/定投建仓，<b>不是短线</b>。
          </div>
        </div>
      )}

      {tab === 'all' && (() => {
        let rows = (d?.allRank || []).slice();
        if (allQ.trim()) {
          const k = allQ.trim().toLowerCase();
          rows = rows.filter((x) => x.name.toLowerCase().includes(k) || x.code.includes(k));
        }
        if (allSort === 'pctUp') rows = rows.slice().sort((a, b) => a.pct - b.pct);
        if (allSort === 'amount') rows = rows.slice().sort((a, b) => (b.amountYi || 0) - (a.amountYi || 0));
        const shown = rows.slice(0, 150);
        return (
        <div className="panel" style={{ marginBottom: 12 }}>
          <h3>📊 全部 ETF 涨幅排行<span className="page-tag">{rows.length} 只 · 点名看历史K线</span></h3>
          <div className="toolbar" style={{ flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
            <input className="date-select" style={{ flex: 1, minWidth: 120 }} placeholder="搜索名称/代码" value={allQ} onChange={(ev) => setAllQ(ev.target.value)} />
            <button className={'mini ' + (allSort === 'pctDown' ? 'active-mini' : '')} onClick={() => setAllSort('pctDown')}>涨幅↓</button>
            <button className={'mini ' + (allSort === 'pctUp' ? 'active-mini' : '')} onClick={() => setAllSort('pctUp')}>涨幅↑</button>
            <button className={'mini ' + (allSort === 'amount' ? 'active-mini' : '')} onClick={() => setAllSort('amount')}>成交额↓</button>
          </div>
          <table className="tbl compact">
            <thead><tr><th>#</th><th>ETF</th><th>现价</th><th>涨幅</th><th>成交额(亿)</th></tr></thead>
            <tbody>
              {shown.map((x, i) => (
                <tr key={x.code} className={(x.pct ?? 0) >= 5 ? 'row-up' : ''}>
                  <td className="muted">{i + 1}</td>
                  <td className="name">
                    <span className="name-link" onClick={() => setEtfKline(etfKline && etfKline.code === x.code ? null : { code: x.code, name: x.name })} title="点击展开/收起该 ETF 日K线">{x.name}</span>
                    <small className="name-link" onClick={() => onOpenStock?.(x.code, x.name)} title="进个股详情（分时/资金流）">{x.code}</small>
                  </td>
                  <td className="bold">{x.price}</td>
                  <td className={(x.pct ?? 0) >= 0 ? 'up bold' : 'down bold'} style={{ fontSize: 13 }}>{x.pct != null ? (x.pct >= 0 ? '+' : '') + x.pct.toFixed(2) + '%' : '—'}</td>
                  <td className="muted" style={{ fontSize: 11 }}>{x.amountYi ?? '-'}</td>
                </tr>
              ))}
              {shown.length === 0 && <tr><td colSpan={5} className="empty">{d?.allRank ? '无匹配' : 'ETF 行情数据源维护中（盘后/白天自动恢复）'}</td></tr>}
            </tbody>
          </table>
          {rows.length > 150 && <div className="hint" style={{ fontSize: 10 }}>仅显示前 150 只，输入名称/代码筛选更多</div>}
          {etfKline && (
            <div style={{ marginTop: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                <span style={{ fontSize: 13, fontWeight: 700 }}>📈 {etfKline.name} 日K</span>
                <small className="muted">历史库前复权 · 30/60/120日可切</small>
                <span className="flex-sp" />
                <button className="mini" onClick={() => setEtfKline(null)}>收起</button>
              </div>
              <CandleChart code={etfKline.code} name={etfKline.name} />
            </div>
          )}
          <div className="hint" style={{ fontSize: 10 }}>{(d?.allRank || [])[0]?.cached ? '⚠ 数据源维护中：显示最近一次成功抓取的排名' : '全部场内 ETF 实时涨幅 · 60 秒刷新 · 点名称展开日K线，点代码进详情'}</div>
        </div>
        );
      })()}


      {tab === 'bt' && (
        <div className="panel" style={{ marginBottom: 12 }}>
          <h3>回测战绩 · 信号次日收益<span className="page-tag">每日存档 → 次日回填（日K 代理口径）</span></h3>
          <div className="cards">
            <div className="card"><div className="k">存档天数</div><div className="v">{bt.days ?? 0}</div><div className="note">自动累积</div></div>
            <div className="card"><div className="k">短线信号 · 次日</div><div className="v">{bt.short ? `${bt.short.win}%` : '—'}</div><div className="note">{bt.short ? `${bt.short.n} 次 · 均收 ${bt.short.avg1 > 0 ? '+' : ''}${bt.short.avg1}%` : '样本积累中'}</div></div>
            <div className="card"><div className="k">最优 Picks · 次日</div><div className="v">{bt.pick ? bt.pick.win + '%' : '—'}</div><div className="note">{bt.pick ? bt.pick.n + ' 次' : '样本积累中'}</div></div>
            <div className="card"><div className="k">长线低估 · 次日</div><div className="v">{bt.long ? `${bt.long.win}%` : '—'}</div><div className="note">{bt.long ? `${bt.long.n} 次 · 均收 ${bt.long.avg1 > 0 ? '+' : ''}${bt.long.avg1}%` : '样本积累中'}</div></div>
          </div>
          {(bt.signals || []).length > 0 && (
            <table className="tbl compact">
              <thead><tr><th>信号</th><th>样本数</th><th>次日胜率</th><th>次日均收</th></tr></thead>
              <tbody>
                {bt.signals.map((x) => (
                  <tr key={x.signal}>
                    <td className="name">{x.signal}</td>
                    <td>{x.n}</td>
                    <td className={x.win >= 50 ? 'up' : 'down'}>{x.win}%</td>
                    <td className={x.avg1 >= 0 ? 'up bold' : 'down bold'}>{x.avg1 > 0 ? '+' : ''}{x.avg1}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <div className="hint" style={{ fontSize: 10 }}>
            存档口径：每日盘中把「低吸买/突破买」信号与「长线低估分批」票写入信号档案，次日按日K回填次日收益（代理口径——分时买卖的实际成交价会有差异）。
            样本越多越可信，历史代表过去不保证未来。
          </div>
        </div>
      )}

      {tab === 'manual' && (() => {
        const lv = regime.level || 'cool';
        const mainPlan = lv === 'hot' || lv === 'warm' ? { plan: '顺势跟强（方案A）', pos: '单只 ≤2 成 · 总仓 ≤6 成', ban: '不追高位板对应的高溢价 ETF；分歧日不隔夜' }
          : lv === 'cool' ? { plan: '回踩低吸（方案B）+ T+0 日内（顺势表 T+0 行）', pos: '单只 ≤1.5 成 · 总仓 ≤4 成', ban: '不隔夜持有 T+1 行业 ETF；破 MA10 当日走' }
          : { plan: '长线低估分批（长线 tab）', pos: '单只 ≤1 成 · 总仓 ≤2 成', ban: '不开任何短线新仓；恐慌日不做 T' };
        return (
        <div className="panel" style={{ marginBottom: 12 }}>
          <h3>📋 ETF 作战手册<span className="page-tag">按手册执行 · 信号只负责提醒</span></h3>

          {/* 今日作战卡（动态） */}
          <div className="panel" style={{ marginBottom: 8, borderColor: rColor }}>
            <h3 style={{ fontSize: 13 }}>今日作战卡 · {regime.label || '—'}（环境分 {regime.score ?? '—'}）</h3>
            <table className="tbl compact">
              <tbody>
                <tr><td style={{ width: 90 }} className="muted">主用方案</td><td className="bold">{mainPlan.plan}</td></tr>
                <tr><td className="muted">参与方式</td><td>{regime.mode}</td></tr>
                <tr><td className="muted">仓位纪律</td><td>{mainPlan.pos}</td></tr>
                <tr><td className="muted">今日禁手</td><td className="down">{mainPlan.ban}</td></tr>
                <tr><td className="muted">情绪周期</td><td>{regime.cycleStage || '—'} · 涨 {regime.advancers ?? '—'} / 跌 {regime.decliners ?? '—'}</td></tr>
              </tbody>
            </table>
          </div>

          {/* 决策流程 */}
          <div className="panel" style={{ marginBottom: 8 }}>
            <h3 style={{ fontSize: 13 }}>每日决策流程</h3>
            <table className="tbl compact">
              <tbody>
                <tr><td className="muted" style={{ width: 80 }}>盘前 9:00</td><td>看昨日复盘 + 隔夜外围 → 预判今日档位方向（做多/防守/观望）</td></tr>
                <tr><td className="muted">9:25 竞价</td><td>竞价雷达验证方向 → 大幅低开则全天偏防守（T+0 或观望）</td></tr>
                <tr><td className="muted">9:30 开盘</td><td>看本页档位条定主用方案：<b>hot/warm→顺势跟强</b>；<b>cool→回踩低吸+T+0</b>；<b>freeze→只看长线</b></td></tr>
                <tr><td className="muted">盘中</td><td>盯「顺势跟强」表的方向票与「回踩低吸」表——<b>买入信号（低吸买/突破买）出现即推送</b>，持仓票出现卖出信号（高抛卖/跌破卖）也推送</td></tr>
                <tr><td className="muted">14:50 尾盘</td><td>T+1 仓决定是否过夜（cool 及以下不留行业 ETF 隔夜）；记录明日预案</td></tr>
                <tr><td className="muted">收盘后</td><td>看回测战绩 tab 复盘信号质量；长线低估票更新则按纪律分批</td></tr>
              </tbody>
            </table>
          </div>

          {/* 信号定义表 */}
          <div className="panel" style={{ marginBottom: 8 }}>
            <h3 style={{ fontSize: 13 }}>信号定义与操作对照</h3>
            <table className="tbl compact">
              <thead><tr><th>信号</th><th>定义</th><th>操作</th><th>仓位口径</th></tr></thead>
              <tbody>
                <tr><td><em className="yd-badge yd-warn">低吸买</em></td><td>现价低于分时均价线 ≥0.8% 且止跌（近 6 分钟不再创新低）</td><td>分批接，贴着均价线挂单；跌破均价线 1% 止损</td><td>计划仓位的 1/2 起步</td></tr>
                <tr><td><em className="yd-badge yd-severe">突破买</em></td><td>放量（1.3× 均量）上穿分时均价线</td><td>市价追入，回踩均价线不破可加仓；再次跌破即出</td><td>确认后补足计划仓位</td></tr>
                <tr><td><em className="yd-badge yd-info">高抛卖</em></td><td>高于均价线 ≥1.5% 且滞涨（近 6 分钟涨幅 &lt;0.3%）</td><td>T+0 品种当日了结；T+1 持仓者减仓 1/2</td><td>持仓部分的 1/2~全部</td></tr>
                <tr><td><em className="yd-badge yd-info">跌破卖</em></td><td>跌破分时均价线（前分钟在上、当前在下）</td><td>减仓/清仓；T+0 品种当日必须处理</td><td>破线即走，不等反弹</td></tr>
                <tr><td><em className="yd-badge yd-severe">回踩低吸</em></td><td>5 日动量&gt;0 + 距 10 日高回踩 2~8% + 站稳 MA10 + 缩量（日K 级别）</td><td>日内找分时低吸点分批；破 MA10（&lt;-1%）作废</td><td>单只 ≤1.5 成</td></tr>
                <tr><td><em className="yd-badge yd-severe">严重低估分批</em></td><td>长线双确认：技术面超跌 + 估值百分位低（长线 tab）</td><td>分批/定投建仓，拿周级以上；与短线仓位分开管理</td><td>单只 ≤1 成，越跌越买有上限</td></tr>
              </tbody>
            </table>
          </div>

          {/* T+0 / T+1 执行细则 */}
          <div className="panel" style={{ marginBottom: 8 }}>
            <h3 style={{ fontSize: 13 }}>T+0 / T+1 执行细则</h3>
            <table className="tbl compact">
              <thead><tr><th>模式</th><th>品种</th><th>规则</th><th>注意</th></tr></thead>
              <tbody>
                <tr><td><b className="up">T+0</b></td><td>跨境（恒生科技/中概/纳指/标普/恒生）· 商品（黄金/原油）· 债券</td><td>当日买卖可反复；低吸买+高抛卖=当日价差</td><td>溢价率高的 QDII 不追；境外时段跳空风险用仓位覆盖</td></tr>
                <tr><td><b>T+1</b></td><td>A股行业/宽基 ETF</td><td>当日买次日卖（博次日延续）；买入时点=当日，卖出参考次日</td><td>cool 及以下<b>不留行业 ETF 隔夜</b>；次日高开兑现、低开按纪律走</td></tr>
              </tbody>
            </table>
          </div>

          {/* 风控铁律 */}
          <div className="panel" style={{ marginBottom: 8 }}>
            <h3 style={{ fontSize: 13 }}>风控铁律（先于一切信号）</h3>
            <table className="tbl compact">
              <tbody>
                <tr><td className="muted" style={{ width: 30 }}>1</td><td>单只 ETF 亏损 <b>-3%</b> 止损离场（网格/定投仓除外），不等信号</td></tr>
                <tr><td className="muted">2</td><td>跌破买入依据（均价线/MA10）即离场——<b>买入逻辑消失 = 仓位消失</b></td></tr>
                <tr><td className="muted">3</td><td>总回撤 -5% 当日停止开新仓；连续 2 笔止损 → 当天只看不做</td></tr>
                <tr><td className="muted">4</td><td>冰点档（freeze）禁止一切短线开仓；长线分批也只按计划档位执行</td></tr>
                <tr><td className="muted">5</td><td>QDII 溢价 &gt;3% 不买（溢价回归会吞掉日内利润）</td></tr>
                <tr><td className="muted">6</td><td>信号只是提醒，<b>成交在券商 APP</b>；推送不构成投资建议</td></tr>
              </tbody>
            </table>
          </div>
        </div>
        );
      })()}

      <div className="hint" style={{ fontSize: 11, borderLeft: '3px solid var(--border)', padding: '6px 10px' }}>
        ⚠️ 免责：所有信号/评分为经验与技术规则，<b>非收益保证</b>。T+0 跨境品种有溢价/汇率/境外时段风险，QDII 高溢价不追。
        交易请在券商 APP 自行执行，本页只做信号与提醒。
      </div>
    </div>
  );
}
