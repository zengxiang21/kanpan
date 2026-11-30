// 盘前决策 v2：首屏直出授权档位与行动清单，恐贪因子/日历/背景说明按需折叠
import { useEffect, useState } from 'react';
import { fmtTime, fmtPrice, fmtPct } from '../lib/format.js';
import { api, CLOUD } from '../lib/api.js';
import { useFlash } from '../lib/useFlash.js';
import FngChart from './FngChart.jsx';
import ConvergePanel from './ConvergePanel.jsx';
import MacroBriefPanel from './MacroBriefPanel.jsx';
import UsDarkPanel from './UsDarkPanel.jsx';

const KLINE_CODE = { nq: 'hf_NQ', es: 'hf_ES', ym: 'hf_YM', ixic: 'usIXIC', dji: 'usDJI', inx: 'usINX' };
const ASIA_SESSION = { int_nikkei: [480, 840], int_kospi: [480, 870], int_hangseng: [570, 960] };
const GLOBAL_MAP = {
  纳斯达克期货: '科技风向 · 连续', 标普500期货: '全球风险偏好', 道琼斯期货: '权重/价值',
  纳斯达克: '科技/成长', 道琼斯: '权重/价值', 标普指数: '美股大盘',
  恒生指数: '港股/中概情绪', 日经指数: '亚太风险偏好', 富时A50期货: 'A股开盘先行',
  纽约原油: 'WTI 原油', WTI原油: 'WTI 原油', 布伦特原油: '欧洲原油基准',
};

function asiaState(key, marketTime) {
  const win = ASIA_SESSION[key];
  if (!win) return null;
  const now = new Date();
  const bj = now.getHours() * 60 + now.getMinutes();
  const inSession = now.getDay() >= 1 && now.getDay() <= 5 && bj >= win[0] && bj <= win[1];
  const delayMin = marketTime ? Math.max(0, Math.round((Date.now() - new Date(marketTime).getTime()) / 60000)) : null;
  return { inSession, delayMin };
}

function UsCard({ s }) {
  const flash = useFlash(s.price);
  return (
    <div className={`us-card ${flash}`}>
      <div className="us-head">
        <b>{s.name}</b>
        <span className={s.pct > 0 ? 'up' : s.pct < 0 ? 'down' : 'muted'}>
          {s.pct != null ? (s.pct > 0 ? '+' : '') + s.pct + '%' : '-'}
        </span>
      </div>
      <div className="muted" style={{ fontSize: 11 }}>{s.price != null ? fmtPrice(s.price) : ''} · {s.map}</div>
    </div>
  );
}

function GlobalCard({ g, onOpenStock }) {
  const flash = useFlash(g.price);
  const kcode = KLINE_CODE[g.key];
  const asia = asiaState(g.key, g.marketTime);
  return (
    <div
      className={`us-card ${flash} ${kcode ? 'dir-btn' : ''}`}
      onClick={kcode ? () => onOpenStock?.(kcode, g.name) : undefined}
      title={kcode ? `${g.name} · 点击看K线` : g.name}
    >
      <div className="us-head">
        <b>{g.name}</b>
        <span className={g.pct > 0 ? 'up' : g.pct < 0 ? 'down' : 'muted'}>{g.pct > 0 ? '+' : ''}{g.pct}%</span>
      </div>
      <div className="muted" style={{ fontSize: 11 }}>{GLOBAL_MAP[g.name] || ''} · {g.price}</div>
      {asia && (
        <div className="muted" style={{ fontSize: 10 }}>
          {asia.inSession ? <span className="g-live">● 盘中</span> : <span>○ 收盘</span>}
          {asia.delayMin != null && <span> · 延迟{asia.delayMin}分</span>}
        </div>
      )}
    </div>
  );
}

function OilCard({ o }) {
  const flash = useFlash(o.price);
  return (
    <div className={`card ${flash}`}>
      <div className="k">{o.name}</div>
      <div className={`v ${o.pct > 0 ? 'up' : o.pct < 0 ? 'down' : ''}`} style={{ fontSize: 20 }}>{o.price}</div>
      <div className="note"><span className={o.pct > 0 ? 'up' : o.pct < 0 ? 'down' : ''}>{o.pct > 0 ? '+' : ''}{o.pct}%</span> · 美元/桶</div>
    </div>
  );
}

function UsDirectionStrip({ global }) {
  const g = (k) => (global || []).find((x) => x.key === k);
  const fut = ['nq', 'es', 'ym'].map(g).filter(Boolean);
  const hk = g('int_hangseng');
  const a50 = g('a50');
  if (!fut.length) return null;
  const avg = fut.reduce((s, x) => s + (x.pct || 0), 0) / fut.length;
  const dir = avg >= 1 ? '强偏多' : avg >= 0.3 ? '偏多' : avg > -0.3 ? '震荡' : avg > -1 ? '偏空' : '强偏空';
  const cls = (v) => (v > 0 ? 'up' : v < 0 ? 'down' : 'muted');
  return (
    <div className="v2-strip" style={{ marginBottom: 8 }}>
      <span><b>期指</b> {fut.map((x) => `${x.name.replace('指数期货', '')} ${x.pct > 0 ? '+' : ''}${x.pct}%`).join(' · ')}</span>
      <span className={cls(avg)}><b>{dir} ({avg > 0 ? '+' : ''}{avg.toFixed(1)}%)</b></span>
      {hk && <span>恒生 <b className={cls(hk.pct)}>{hk.pct > 0 ? '+' : ''}{hk.pct}%</b></span>}
      {a50 && <span>A50 <b className={cls(a50.pct)}>{a50.pct > 0 ? '+' : ''}{a50.pct}%</b></span>}
    </div>
  );
}

function RiskCalendarPanel({ onOpenStock }) {
  const [d, setD] = useState(null);
  useEffect(() => {
    const load = () => fetch('/api/riskcalendar?days=14').then((r) => r.json()).then((x) => !x.error && setD(x)).catch(() => {});
    load();
    const t = setInterval(load, 300_000);
    return () => clearInterval(t);
  }, []);
  const yi = (v) => (v != null && Number.isFinite(+v) ? v.toFixed(2) + '亿' : '—');
  const sec = (title, rows, render) => (
    <details className="v2-fold" style={{ marginBottom: 6 }}>
      <summary>{title}（{rows.length}）</summary>
      <table className="tbl compact" style={{ marginTop: 4 }}><tbody>{rows.slice(0, 15).map(render)}</tbody></table>
    </details>
  );
  return (
    <div className="panel" style={{ marginBottom: 10 }}>
      <h3>🧨 雷/利好日历<span className="page-tag">解禁 · 预告 · 增减持 · 大宗</span></h3>
      {!d ? <div className="empty">日历加载中…</div> : (
        <>
          {sec('🧱 限售解禁', d.lifts || [], (r, i) => (
            <tr key={i}><td className="muted" style={{ width: 44 }}>{r.date?.slice(5)}</td><td className="name"><span className="name-link" onClick={() => onOpenStock?.(r.code, r.name)}>{r.name}</span><small> {r.code}</small></td><td>{yi(r.capYi)}<small className="muted"> ({r.ratio ?? '—'}%)</small></td></tr>
          ))}
          {sec('📢 业绩预告', d.predicts || [], (r, i) => (
            <tr key={i}><td className="muted" style={{ width: 44 }}>{r.date?.slice(5)}</td><td className="name"><span className="name-link" onClick={() => onOpenStock?.(r.code, r.name)}>{r.name}</span><small> {r.code}</small></td><td style={{ fontSize: 11 }}><span className={/亏|减/.test(r.type) ? 'down bold' : 'up bold'}>{r.type}</span> <span className="muted">{r.content}</span></td></tr>
          ))}
          {sec('👥 股东增减持', d.holders || [], (r, i) => (
            <tr key={i}><td className="muted" style={{ width: 44 }}>{r.date?.slice(5)}</td><td className="name"><span className="name-link" onClick={() => onOpenStock?.(r.code, r.name)}>{r.name}</span><small> {r.code}</small></td><td style={{ fontSize: 11 }}>{r.holder} <span className={r.reduce > 0 ? 'down' : 'up'}>{r.reduce != null ? (r.reduce > 0 ? '减' : '增') + Math.abs(r.reduce) + '%' : ''}</span></td></tr>
          ))}
          {sec('💼 大宗交易', d.blocks || [], (r, i) => (
            <tr key={i}><td className="muted" style={{ width: 44 }}>{r.date?.slice(5)}</td><td className="name"><span className="name-link" onClick={() => onOpenStock?.(r.code, r.name)}>{r.name}</span><small> {r.code}</small></td><td style={{ fontSize: 11 }}>{yi(r.amtYi)} <span className={r.prem <= -5 ? 'down bold' : 'muted'}>{r.prem != null ? (r.prem > 0 ? '+' : '') + r.prem + '%' : '—'}</span></td></tr>
          ))}
        </>
      )}
    </div>
  );
}

function ClsPanel() {
  const [d, setD] = useState(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const load = () => fetch('/api/cls?pages=2').then((r) => r.json()).then((x) => !x.error && setD(x)).catch(() => {});
    load();
    const t = setInterval(load, 120_000);
    return () => clearInterval(t);
  }, []);
  const all = d?.rows || [];
  const nA = all.filter((r) => r.level === 'A').length;
  const ab = all.filter((r) => r.level === 'A' || r.level === 'B');
  const shown = open ? all : [...ab, ...all.filter((r) => r.level !== 'A' && r.level !== 'B').slice(0, Math.max(0, 8 - ab.length))];
  return (
    <div className="panel" style={{ marginBottom: 10 }}>
      <h3 style={{ cursor: 'pointer' }} onClick={() => setOpen((v) => !v)}>
        📣 财联社电报<span className="page-tag">A {nA} · B {ab.length - nA} · 共 {all.length}</span>
        {all.length > ab.length && (
          <button className="mini" onClick={(e) => { e.stopPropagation(); setOpen((v) => !v); }}>{open ? '▲ 收起' : `▼ 全部 ${all.length}`}</button>
        )}
      </h3>
      {shown.length === 0 ? <div className="empty">电报加载中…</div> : shown.map((r) => (
        <div key={r.id} style={{ padding: '4px 0', borderBottom: '1px solid var(--border)', fontSize: 12, ...(r.level === 'A' ? { borderLeft: '3px solid var(--down)', paddingLeft: 8 } : {}) }}>
          <span className={r.level === 'A' ? 'down bold' : 'muted'} style={{ marginRight: 5 }}>
            {r.level === 'A' ? '🔴' : r.level === 'B' ? '🟡' : '·'}
          </span>
          <span className={r.level === 'A' ? 'bold' : ''}>{r.title || r.content}</span>
          {r.stocks.length > 0 && <em className="yd-badge yd-info" style={{ marginLeft: 5, fontSize: 10 }}>{r.stocks.join('/')}</em>}
          <span className="muted" style={{ fontSize: 10, marginLeft: 6 }}>{new Date(r.time).toLocaleTimeString('zh-CN', { hour12: false })}</span>
        </div>
      ))}
    </div>
  );
}

function BloombergPanel() {
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let stop = false;
    const load = () => fetch('/api/bloomberg').then((r) => r.json()).then((x) => {
      if (stop) return;
      if (x.error) setErr(x.error); else { setErr(''); setD(x); }
    }).catch(() => {});
    load();
    const t = setInterval(load, 300_000);
    return () => { stop = true; clearInterval(t); };
  }, []);
  const all = d?.rows || [];
  const shown = open ? all.slice(0, 15) : all.slice(0, 5);
  return (
    <div className="panel" style={{ marginBottom: 10 }}>
      <h3 style={{ cursor: 'pointer' }} onClick={() => setOpen((v) => !v)}>
        🌐 彭博新闻<span className="page-tag">标题直译</span>
        {all.length > 5 && <button className="mini" onClick={(e) => { e.stopPropagation(); setOpen((v) => !v); }}>{open ? '▲ 收起' : `▼ 展开 ${Math.min(15, all.length)}`}</button>}
      </h3>
      {err && <div className="muted" style={{ fontSize: 11 }}>{err}</div>}
      {shown.length === 0 ? <div className="empty">{err ? '暂无数据' : '加载中…'}</div> : shown.map((r) => (
        <div key={r.id} style={{ padding: '4px 0', borderBottom: '1px solid var(--border)' }}>
          <a className="news-title" href={r.url} target="_blank" rel="noreferrer" style={{ fontSize: 12 }}>{r.zh || r.title}</a>
          {open && r.zh && <div className="muted" style={{ fontSize: 10 }}>{r.title}</div>}
        </div>
      ))}
    </div>
  );
}

export default function PreMarket({ tick, onOpenStock, onOpenPage }) {
  const [global, setGlobal] = useState([]);
  const [us, setUs] = useState([]);
  const [news, setNews] = useState([]);
  const [sent, setSent] = useState(null);
  const [fngAll, setFng] = useState(null);
  const [fngTab, setFngTab] = useState('ashare');
  const [events, setEvents] = useState(null);
  const [evAll, setEvAll] = useState(false);
  const [evOpen, setEvOpen] = useState(false);
  const [decision, setDecision] = useState(null);
  const [pmd, setPmd] = useState(null);
  const [pcr, setPcr] = useState(null);
  const [fed, setFed] = useState(null);
  const [pmSection, setPmSection] = useState('core');

  useEffect(() => {
    const fast = () => {
      api('us').then((d) => Array.isArray(d) && setUs(d)).catch(() => {});
      api('global').then((d) => Array.isArray(d) && setGlobal(d)).catch(() => {});
    };
    const slow = () => {
      api('news').then((d) => Array.isArray(d) && setNews(d)).catch(() => {});
      api('sentiment').then((d) => d?.themes && setSent(d)).catch(() => {});
      api('events/calendar?days=180').then((d) => d && setEvents(d)).catch(() => {});
      api('fng').then((d) => d && !d.error && setFng(d)).catch(() => {});
      api('decision').then((d) => d && setDecision(d)).catch(() => {});
      api('premarket-decision').then((d) => d && setPmd(d)).catch(() => {});
      api('pcr').then((d) => d?.market && setPcr(d)).catch(() => {});
      api('fed').then((d) => d && !d.error && setFed(d)).catch(() => {});
    };
    fast(); slow();
    if (CLOUD) return;
    const t1 = setInterval(fast, 5_000);
    const t2 = setInterval(slow, 60_000);
    return () => { clearInterval(t1); clearInterval(t2); };
  }, []);

  const env = tick?.env;
  const prem = tick?.premium;
  const jinji = tick?.jinji || [];
  const cycleStage = tick?.cycleStage || null;
  const cyclePlaybook = tick?.cyclePlaybook || '';
  const showCore = pmSection === 'core' || pmSection === 'all';
  const showGlobal = pmSection === 'global' || pmSection === 'all';
  const showNews = pmSection === 'news' || pmSection === 'all';
  const showMacro = pmSection === 'macro' || pmSection === 'all';

  return (
    <div className="page">
      <h2 className="page-title">盘前决策<span className="page-tag">环境授权 · 外围暗盘 · 电报热度 · 宏观避雷</span></h2>

      <div className="sub-nav-bar">
        {[
          ['core', '🎯 决策情绪'],
          ['global', '🌍 外围暗盘'],
          ['news', '📣 电报热度'],
          ['macro', '📅 避雷宏观'],
          ['all', '📋 全部'],
        ].map(([k, label]) => (
          <button key={k} className={`sub-nav-btn ${pmSection === k ? 'active' : ''}`} onClick={() => setPmSection(k)}>{label}</button>
        ))}
      </div>

      {showCore && (
        <>
          {/* ① 核心决策总卡 */}
          <div className="panel pm-hero-card" style={{ marginBottom: 10, borderColor: pmd?.auth === 'A' ? 'var(--up)' : pmd?.auth === 'D' ? 'var(--down)' : 'var(--accent)' }}>
            {(() => {
              const label = env?.label || pmd?.action || '…';
              const labelCls = label === '重仓出击' ? 'lab-hot' : label === '轻仓试错' ? 'lab-warm' : label === '只看低吸' ? 'lab-cool' : 'lab-freeze';
              const PLAYS = {
                重仓出击: ['主线高标可打板，竞价强势直接上', '仓位放到上限，去弱留强'],
                轻仓试错: ['只做主线首板或低吸，不打加速板', '单票仓位减半，等确定性'],
                只看低吸: ['不打板，只低吸强势股回踩', '看竞价雷达验证方向再动手'],
                空仓观望: ['空仓看戏，等冰点后启动信号', '记录分歧信号，为明日准备'],
              };
              const plays = PLAYS[label] || ['等待开盘数据生成'];
              const liveKeys = new Set(['nq', 'es', 'ym', 'a50', 'wti', 'brent']);
              const liveDirs = (global || []).filter((x) => liveKeys.has(x.key) && x.pct != null && Math.abs(x.pct) >= 1.2).slice(0, 4);
              const themes = (sent?.themes || []).slice(0, 3);
              return (
                <>
                  <div className="pm-hero-head">
                    <div className="pm-hero-verdict">
                      {pmd?.ok && <span className="pm-auth-badge">{pmd.auth}级</span>}
                      <span className={`v label ${labelCls}`} style={{ fontSize: 18, margin: 0 }}>{label}</span>
                      {env?.total != null && <span className="pm-score-pill">环境 <b>{env.total}</b>分</span>}
                      {pmd?.ok && <span className="pm-score-pill">仓位 <b>{pmd.pos}</b></span>}
                      {cycleStage && <span className="pm-score-pill">周期 <b>{cycleStage}</b></span>}
                    </div>
                    <button type="button" className="mini" onClick={() => setPmSection('global')}>外围暗盘 →</button>
                  </div>

                  <div className="pm-hero-meta">
                    {pmd?.ok && <div><b>外围：</b>{pmd.ext?.note}{pmd.gates?.length > 0 && <span className="down"> · {pmd.gates.join('；')}</span>}</div>}
                    {cyclePlaybook && <div><b>打法：</b>{cyclePlaybook}</div>}
                  </div>

                  <div className="pm-hero-grid">
                    <div className="pm-subbox">
                      <div className="k">今日动作</div>
                      <ul className="tp-risk" style={{ marginTop: 4 }}>{plays.map((p, i) => <li key={i}>{p}</li>)}</ul>
                    </div>
                    <div className="pm-subbox">
                      <div className="k">外围异动 & 舆论热点</div>
                      <div className="note" style={{ marginTop: 4, lineHeight: 1.6 }}>
                        {liveDirs.length > 0 ? liveDirs.map((x) => (
                          <span key={x.key} style={{ marginRight: 10 }} className={x.pct > 0 ? 'up bold' : 'down bold'}>
                            {x.name.replace('指数期货', '期指')} {x.pct > 0 ? '+' : ''}{x.pct}%
                          </span>
                        )) : <span className="muted">期指/原油平稳</span>}
                        {themes.length > 0 && (
                          <div style={{ marginTop: 4 }}>热点：{themes.map((th) => `${th.name}(${th.count})`).join(' · ')}</div>
                        )}
                      </div>
                    </div>
                  </div>

                  {env?.parts?.length > 0 && (
                    <div className="env-parts pm-env-parts">
                      {env.parts.map((p) => (
                        <div className="env-part" key={p.name} title={p.note}>
                          <div className="env-part-head"><span>{p.name}</span><span className="muted">{p.score}/{p.weight}</span></div>
                          <div className="bar-track slim"><div className="bar-fill" style={{ width: `${(p.score / p.weight) * 100}%` }} /></div>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              );
            })()}
          </div>

          {/* ② 情绪核心 3 卡 + 昨板明细折叠 */}
          <div className="cards" style={{ marginBottom: 10 }}>
            <div className="card">
              <div className="k">昨日涨停溢价</div>
              <div className={`v ${prem ? (prem.avg > 0 ? 'up' : 'down') : ''}`}>{prem ? `${prem.avg > 0 ? '+' : ''}${prem.avg}%` : '-'}</div>
              <div className="note">{prem ? `${prem.count}只 · 中位 ${prem.median}% · 红盘 ${prem.redRate}%` : '待开盘'}</div>
            </div>
            <div className="card">
              <div className="k">连板晋级率</div>
              <div className="v jinji-line">
                {jinji.length ? jinji.map((j) => (
                  <span key={j.from} className="jinji-item">{j.from}进{j.to} <b className={j.rate >= 40 ? 'up' : j.rate >= 20 ? '' : 'down'}>{j.rate}%</b></span>
                )) : '-'}
              </div>
              <div className="note">接力意愿指标</div>
            </div>
            <div className="card">
              <div className="k">情绪快照</div>
              <div className="v">{tick?.emotionLabel || '-'}</div>
              <div className="note">{tick ? `涨停 ${tick.ztCount} · 炸 ${tick.zbCount} (${tick.zhaRate != null ? (tick.zhaRate * 100).toFixed(0) + '%' : '-'}) · 高 ${tick.maxLianban}板` : ''}</div>
            </div>
          </div>

          <details className="panel v2-fold" style={{ marginBottom: 10 }}>
            <summary>昨日涨停股今日表现明细（最强 Top8 vs 最弱 Top8）</summary>
            <div style={{ marginTop: 8 }}>
              {tick?.premiumDetail?.length ? (
                <div className="prem-detail">
                  <div>
                    <div className="k" style={{ color: 'var(--up)', marginBottom: 4 }}>最强 Top8</div>
                    {tick.premiumDetail.slice(0, 8).map((p) => (
                      <div className="prem-row" key={p.code}>
                        <span className="lb">{p.lianban}板</span>
                        <span className="name-link" onClick={() => onOpenStock?.(p.code, p.name)}>{p.name}</span>
                        <span className="up">{fmtPct(p.pct)}</span>
                      </div>
                    ))}
                  </div>
                  <div>
                    <div className="k" style={{ color: 'var(--down)', marginBottom: 4 }}>最弱 Top8</div>
                    {tick.premiumDetail.slice(-8).reverse().map((p) => (
                      <div className="prem-row" key={p.code}>
                        <span className="lb">{p.lianban}板</span>
                        <span className="name-link" onClick={() => onOpenStock?.(p.code, p.name)}>{p.name}</span>
                        <span className="down">{fmtPct(p.pct)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : <div className="empty">待开盘</div>}
            </div>
          </details>

          {/* ③ 恐慌&贪婪指数（仪表盘+走势图，因子明细折叠） */}
          <div className="panel" style={{ marginBottom: 10 }}>
            <div className="v2-sec-head" style={{ marginBottom: 8 }}>
              <h3 style={{ margin: 0 }}>恐慌&贪婪指数</h3>
              <div style={{ display: 'flex', gap: 5 }}>
                {[['ashare', '🇨🇳 A股'], ['us', '🇺🇸 美股'], ['crypto', '🪙 币圈']].map(([k, lb]) => (
                  <button key={k} className={`mini ${fngTab === k ? 'active-mini' : ''}`} onClick={() => setFngTab(k)}>{lb}</button>
                ))}
              </div>
            </div>
            {(() => {
              const fng = fngTab === 'crypto' ? fngAll?.crypto : fngTab === 'us' ? fngAll?.us : fngAll?.ashare;
              if (!fng?.now) return <div className="empty">加载中…</div>;
              const TIER_COLORS = { 极度恐惧: '#16a34a', 恐惧: '#65a30d', 中性: '#ca8a04', 贪婪: '#ea580c', 极度贪婪: '#dc2626' };
              const v = fng.now.value;
              const color = TIER_COLORS[fng.now.tier] || '#ca8a04';
              const polar = (cx, cy, r, deg) => [cx + r * Math.cos((deg * Math.PI) / 180), cy - r * Math.sin((deg * Math.PI) / 180)];
              const arc = (a0, a1, r) => {
                const [x0, y0] = polar(100, 95, r, a0);
                const [x1, y1] = polar(100, 95, r, a1);
                return `M${x0.toFixed(1)},${y0.toFixed(1)} A${r},${r} 0 0 1 ${x1.toFixed(1)},${y1.toFixed(1)}`;
              };
              const [nx, ny] = polar(100, 95, 62, 180 - (v / 100) * 180);
              return (
                <>
                  <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
                    <svg viewBox="0 0 200 112" style={{ width: 165, flexShrink: 0 }}>
                      {[[180, 136.8, '#16a34a'], [135, 91.8, '#65a30d'], [90, 81, '#ca8a04'], [79.2, 46.8, '#ea580c'], [45, 0, '#dc2626']].map(([a0, a1, c], i) => (
                        <path key={i} d={arc(a0, a1, 78)} stroke={c} strokeWidth="12" fill="none" opacity="0.9" />
                      ))}
                      <line x1="100" y1="95" x2={nx.toFixed(1)} y2={ny.toFixed(1)} stroke="var(--text)" strokeWidth="2.5" />
                      <circle cx="100" cy="95" r="4" fill="var(--text)" />
                      <text x="100" y="76" textAnchor="middle" fontSize="26" fontWeight="700" fill={color}>{v}</text>
                      <text x="100" y="91" textAnchor="middle" fontSize="11" fill={color}>{fng.now.tier}</text>
                    </svg>
                    <div style={{ flex: 1, minWidth: 220 }}>
                      <div style={{ fontSize: 12, marginBottom: 6 }}>
                        {fng.delta != null && <>较昨 <b className={fng.delta > 0 ? 'up' : fng.delta < 0 ? 'down' : 'muted'}>{fng.delta > 0 ? '+' : ''}{fng.delta}</b> · </>}
                        <span className="muted">数据日 {fng.now.date || fng.now.day || '-'}{fng.allMin != null ? ` · 区间 ${fng.allMin}~${fng.allMax}` : ''}</span>
                        {fng.stale && <span className="warn"> (缓存)</span>}
                      </div>
                      <FngChart points={(fng.chart || fng.history || []).map((p) => [p.day ?? p[0], p.value ?? p[1]])} color={color} />
                    </div>
                  </div>
                  <details className="v2-fold" style={{ marginTop: 6 }}>
                    <summary>查看因子构成 / 历史分位</summary>
                    {fngTab === 'ashare' ? (
                      <table className="tbl compact" style={{ marginTop: 4 }}>
                        <tbody>{(fng.factors || []).map((f) => <tr key={f.k}><td className="name">{f.k} <small className="muted">{f.note}</small></td><td className="bold">{f.v}</td><td className="muted">{f.w}%</td></tr>)}</tbody>
                      </table>
                    ) : (
                      <table className="tbl compact" style={{ marginTop: 4 }}>
                        <tbody>{['极度恐惧', '恐惧', '中性', '贪婪', '极度贪婪'].map((t) => <tr key={t}><td className="name" style={{ color: TIER_COLORS[t] }}>{t}</td><td>{fng.dist?.[t]?.days ?? '-'}天</td><td className="muted">{fng.dist?.[t]?.pct ?? '-'}%</td></tr>)}</tbody>
                      </table>
                    )}
                  </details>
                </>
              );
            })()}
          </div>

          {/* ④ 关键节点快照 */}
          {decision?.snapshots?.length > 0 && (
            <div className="panel" style={{ marginBottom: 10 }}>
              <h3>关键节点快照<span className="page-tag">9:15 · 9:25 · 10:00 · 10:30</span></h3>
              <div className="decision-timeline">
                {decision.snapshots.map((s, i) => (
                  <div className={`ds-row ${i === decision.snapshots.length - 1 ? 'ds-latest' : ''}`} key={s.slot}>
                    <span className="ds-time">{s.hm}</span>
                    <span className="ds-phase">{s.phase}</span>
                    <b>{s.env?.label || '—'}</b>
                    <span className="ds-score">{s.env?.total != null ? `${s.env.total}分` : '—'}</span>
                    <span className="ds-stage">{s.cycle?.stage || '—'}</span>
                    {s.emotion?.ztCount != null && <span className="ds-score">涨停{s.emotion.ztCount}</span>}
                    <span className="ds-change">{s.change}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      {showGlobal && (
        <>
          <div className="panel" style={{ marginBottom: 10 }}>
            <h3>隔夜外围 · 实时映射<span className="page-tag">5秒刷新 · 期指点开看K线</span></h3>
            <UsDirectionStrip global={global} />
            <div className="us-grid">
              {global.filter((g) => g.key !== 'wti' && g.key !== 'brent').map((g) => <GlobalCard key={g.key} g={g} onOpenStock={onOpenStock} />)}
              {global.filter((g) => g.key !== 'wti' && g.key !== 'brent').length === 0 && <div className="empty">加载中…</div>}
            </div>
          </div>

          <UsDarkPanel compact />

          {(() => {
            const oils = (global || []).filter((g) => g.key === 'wti' || g.key === 'brent');
            if (!oils.length) return null;
            const top = oils.reduce((m, x) => (Math.abs(x.pct || 0) > Math.abs(m.pct || 0) ? x : m), oils[0]);
            const big = top.pct != null && Math.abs(top.pct) >= 2;
            return (
              <div className="panel" style={{ marginBottom: 10 }}>
                <h3>原油 · 板块传导</h3>
                <div className="cards">{oils.map((o) => <OilCard key={o.key} o={o} />)}</div>
                {big && (
                  <div className="v2-strip" style={{ marginTop: 8 }}>
                    {top.pct > 0
                      ? <><b className="up">大涨 {top.pct}%</b> 利好油气/油服/煤炭 · 承压航空/物流/化工</>
                      : <><b className="down">大跌 {top.pct}%</b> 利好航空/物流/化工 · 承压油气/油服</>}
                  </div>
                )}
              </div>
            );
          })()}

          <div className="panel" style={{ marginBottom: 10 }}>
            <h3>美股明星股 → A股概念</h3>
            <div className="us-grid">
              {us.map((s) => <UsCard key={s.key} s={s} />)}
              {us.length === 0 && <div className="empty">加载中…</div>}
            </div>
          </div>
        </>
      )}

      {showNews && (
        <>
          <ClsPanel />
          <BloombergPanel />
          <div className="row2">
            <div className="panel">
              <h3>题材热度<span className="page-tag">近60条词频 × 板块联动</span></h3>
              <table className="tbl compact">
                <tbody>
                  {(() => {
                    const ts = (sent?.themes || []).slice(0, 8);
                    const max = Math.max(1, ...ts.map((t) => t.score || t.count));
                    return ts.map((t) => (
                      <tr key={t.name}>
                        <td className="name" style={{ maxWidth: 88 }}>
                          {t.name}{(t.recent1h || 0) >= 2 && <em className="label lab-hot" style={{ marginLeft: 3, fontSize: 9 }}>🔥</em>}
                        </td>
                        <td style={{ maxWidth: 96 }}>
                          <div className="bar-track slim"><div className="bar-fill" style={{ width: Math.round(((t.score || t.count) / max) * 100) + '%' }} /></div>
                          <div className="muted" style={{ fontSize: 10 }}>{t.count}条 · 1h+{t.recent1h || 0}</div>
                        </td>
                        <td style={{ maxWidth: 120 }}>
                          {t.sector
                            ? <span className={t.sector.pct > 0 ? 'up bold' : t.sector.pct < 0 ? 'down bold' : ''}>{t.sector.name} {t.sector.pct > 0 ? '+' : ''}{Number(t.sector.pct).toFixed(1)}%</span>
                            : <span className="muted">—</span>}
                        </td>
                      </tr>
                    ));
                  })()}
                  {(!sent || !sent.themes?.length) && <tr><td className="empty" colSpan={3}>暂无热点命中</td></tr>}
                </tbody>
              </table>
            </div>
            <div className="panel">
              <h3>7×24 快讯</h3>
              <div className="news-list">
                {news.slice(0, 15).map((n, i) => (
                  <div className="news-item" key={i}>
                    <span className="news-time">{n.time ? fmtTime(n.time) : ''}</span>
                    <a className="news-title" href={n.url || '#'} target="_blank" rel="noreferrer">{n.title}</a>
                  </div>
                ))}
                {news.length === 0 && <div className="empty">加载中…</div>}
              </div>
            </div>
          </div>
        </>
      )}

      {showMacro && (
        <>
          {fed && (
            <div className="panel" style={{ marginBottom: 10 }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, fontSize: 12.5 }}>
                <b>🏛 美联储 FOMC</b>
                <span>利率 <b>{fed.latestMeeting?.range || '—'}%</b>（{fed.latestMeeting?.actionZh} · {fed.latestMeeting?.tally}）</span>
                <span>
                  鹰鸽指数{' '}
                  <b className={fed.hawkDove?.tone === 'hawk' ? 'up' : fed.hawkDove?.tone === 'dove' ? 'down' : ''}>
                    {fed.hawkDove?.latest != null ? `${fed.hawkDove.latest > 0 ? '+' : ''}${fed.hawkDove.latest} ${fed.hawkDove.label}` : '—'}
                  </b>
                </span>
                {fed.nextMeeting && (
                  <span className="muted">
                    下次 {fed.nextMeeting.label}（还有 {fed.nextMeeting.daysLeft} 天{fed.nextMeeting.inBlackout ? '·静默期' : ''}）
                  </span>
                )}
                <span style={{ flex: 1 }} />
                <button type="button" className="mini" onClick={() => onOpenPage?.('fed')}>
                  票委立场与讲话 →
                </button>
              </div>
            </div>
          )}
          <RiskCalendarPanel onOpenStock={onOpenStock} />
          <div className="panel" style={{ marginBottom: 10 }}>
            <h3 style={{ cursor: 'pointer' }} onClick={() => setEvOpen((v) => !v)}>
              📅 近期大事件<span className="page-tag">宏观 · 央行 · 财报</span>
              <button className="mini" onClick={(e) => { e.stopPropagation(); setEvOpen((v) => !v); }}>{evOpen ? '▲ 收起' : '▼ 展开'}</button>
            </h3>
            {!evOpen ? (
              <div className="muted" style={{ fontSize: 11 }}>
                {(events?.events || []).length ? `近14天 ${events.events.filter((e) => e.daysAhead >= -7 && e.daysAhead <= 14).length} 条 · 共 ${events.events.length} 条` : '加载中…'}
              </div>
            ) : (() => {
              const all = events?.events || [];
              const near = all.filter((e) => e.daysAhead >= -7 && e.daysAhead <= 14);
              const shown = evAll ? all : (near.length ? near : all.slice(0, 6));
              return (
                <div>
                  {shown.map((e) => (
                    <div className="ev-card" key={e.kind + e.date + (e.title || e.company) + (e.label || '')}>
                      <div className="ev-head">
                        <b className="ev-date">{String(e.date).slice(5)}</b>
                        <span className="ev-region">{e.region}</span>
                        <b className="ev-title">{e.title || `${e.company} ${e.label || ''}财报`}</b>
                        <span className="flex-sp" />
                        <span className={e.daysAhead === 0 ? 'ev-hot' : 'ev-count'}>{e.daysAhead === 0 ? '今天' : e.daysAhead > 0 ? `+${e.daysAhead}天` : `${-e.daysAhead}天前`}</span>
                      </div>
                      {e.result && (
                        <div className={'ev-res ' + (e.result.verdict === '利好' ? 'res-good' : e.result.verdict === '利空' ? 'res-bad' : '')}>
                          <b>{e.result.verdict || '结果'}</b>{e.result.actual ? ` · 实际 ${e.result.actual}` : ''}{e.result.expect ? ` / 预期 ${e.result.expect}` : ''}
                        </div>
                      )}
                    </div>
                  ))}
                  <div style={{ textAlign: 'center', marginTop: 6 }}>
                    <button className="mini" onClick={() => setEvAll(!evAll)}>{evAll ? '收起' : `展开全部 ${all.length} 条`}</button>
                  </div>
                </div>
              );
            })()}
          </div>

          {pcr?.market && (
            <div className="panel" style={{ marginBottom: 10 }}>
              <h3>📊 ETF 期权 PCR<span className="page-tag">成交 {pcr.market.pcrVol}% · 持仓 {pcr.market.pcrHold}% · {pcr.market.level}</span></h3>
              <div className="v2-strip" style={{ marginBottom: 6 }}>{pcr.market.act}</div>
              <table className="tbl compact">
                <thead><tr><th>标的</th><th>认购</th><th>认沽</th><th>成交PCR</th><th>持仓PCR</th><th>成交(亿)</th></tr></thead>
                <tbody>
                  {pcr.etfs.map((x) => (
                    <tr key={x.code}>
                      <td className="name">{x.name}</td>
                      <td className="up">{(x.call / 10000).toFixed(1)}万</td>
                      <td className="down">{(x.put / 10000).toFixed(1)}万</td>
                      <td className={x.pcrVol >= 60 ? 'down bold' : x.pcrVol < 40 ? 'up bold' : ''}>{x.pcrVol}%</td>
                      <td className="muted">{x.pcrHold}%</td>
                      <td className="muted">{x.moneyYi}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <MacroBriefPanel />
          <ConvergePanel />
        </>
      )}
    </div>
  );
}
