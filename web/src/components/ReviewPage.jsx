// 收盘复盘 · 明日作战总控台（v4 精修版：
//   3-Tab 聚焦减法 = 🎯 明日作战(1屏决策+仓位刻度尺+多空天平+剧本切换+一键锁入盯盘)
//                  | 📊 今日复盘(15日情绪走势SVG+全市场6档涨跌分布柱图+双面镜+连板/拥挤度+机构多空)
//                  | 📈 复盘闭环(昨日剧本/单票记分卡+每日3问个人复盘笔记+ROI总表+自选卡+体检)）
import { useEffect, useMemo, useState } from 'react';
import { fmtPrice, fmtPct, pctCls, fmtAmount } from '../lib/format.js';
import { api, CLOUD } from '../lib/api.js';
import { useFlash } from '../lib/useFlash.js';
import FutuPosBrief from './FutuPosBrief.jsx';

const LEVEL_META = {
  hot: { label: '顺势主攻', cls: 'lab-hot', border: 'var(--up)', bg: 'rgba(248, 81, 73, 0.08)', bar: '#f85149' },
  warm: { label: '分歧低吸', cls: 'lab-warm', border: 'var(--warn)', bg: 'rgba(227, 179, 65, 0.08)', bar: '#e3b341' },
  cool: { label: '控仓防守', cls: 'lab-cool', border: '#58a6ff', bg: 'rgba(88, 166, 255, 0.08)', bar: '#58a6ff' },
  freeze: { label: '空仓观望', cls: 'lab-freeze', border: 'var(--down)', bg: 'rgba(63, 185, 80, 0.07)', bar: '#3fb950' },
};

const TONE_CLS = { up: 'up', down: 'down', warn: 'warn', info: 'rv-info', warm: 'warn', muted: 'muted' };

const STAGE_COLOR = {
  高潮: '#f85149',
  发酵: '#f0883e',
  启动: '#d29922',
  分歧: '#e3b341',
  震荡: '#8b949e',
  退潮: '#3fb950',
  冰点: '#58a6ff',
};

const PREOPEN_CHECKS = [
  { id: 'c1', text: '9:25 核对 A/B/C 剧本触发条件，锁定今日总仓上限' },
  { id: 'c2', text: '先处理现有持仓（冲高不板兑现 / 破位止损），再看新开仓' },
  { id: 'c3', text: '绝不追量比 <3 的假高开与临近严重异动红线高标' },
  { id: 'c4', text: '9:35-9:45 确认站稳分时均价线再动手，破 -3% 无条件止损' },
];

const DISC_LIVE_LABEL = { armed: '布防中', triggered: '已触发', na: '需录入', cleared: '已解除', off: '休市' };
const fmtTime = (ts) => new Date(ts).toLocaleTimeString('zh-CN', { hour12: false, timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit' });

function DisciplineRecap() {
  const [disc, setDisc] = useState(null);
  useEffect(() => {
    let alive = true;
    const load = async () => {
      try { const d = await api('discipline'); if (alive && d && d.rules) setDisc(d); } catch { /* ignore */ }
    };
    load();
    const t = setInterval(load, 30000);
    return () => { alive = false; clearInterval(t); };
  }, []);
  if (!disc) return null;

  const rules = disc.rules || [];
  const log = disc.log || [];
  const hit = rules.filter((r) => r.live === 'triggered').length;
  const na = rules.filter((r) => r.live === 'na').length;

  return (
    <div className="tp-disc-recap">
      <div className="k" style={{ fontSize: 12, marginBottom: 6 }}>
        🛡 盘中纪律执行回看<span className="page-tag">今日 {hit} 条命中 · {log.length} 次触发</span>
      </div>
      <div className="tp-disc-chips">
        {rules.map((r) => (
          <span className={`tp-disc-chip ${r.live || 'armed'}`} key={r.id} title={`${r.trigger} → ${r.action}`}>
            <i className={`disc-badge ${r.live || 'armed'}`}>{DISC_LIVE_LABEL[r.live] || r.live}</i>
            {r.trigger}
          </span>
        ))}
      </div>
      {log.length > 0 && (
        <div className="tp-disc-log">
          {log.slice(0, 3).map((a) => (
            <div className="tp-disc-log-row" key={a.id}>
              <span className="tp-disc-time">{fmtTime(a.ts)}</span>
              <span>{(a.title || '').replace(/^纪律触发：/, '')}</span>
            </div>
          ))}
        </div>
      )}
      {na > 0 && (
        <div className="hint" style={{ marginTop: 6 }}>
          有 {na} 条规则需点右上角 🔔 →「纪律」录入今日成交后自动判定。
        </div>
      )}
    </div>
  );
}

// =========================================================================
// 可视化组件 1：近 15 日情绪周期折线图（纯 SVG，0ms 渲染）
// =========================================================================
function EmotionTrendSvg({ trend = [] }) {
  if (!trend.length) return <div className="muted" style={{ fontSize: 12 }}>情绪历史积累中…</div>;
  const W = 440, H = 148, padL = 28, padR = 16, padT = 18, padB = 26;
  const iw = W - padL - padR, ih = H - padT - padB;
  const n = trend.length;
  const pts = trend.map((d, i) => {
    const x = n === 1 ? padL + iw / 2 : padL + (i / (n - 1)) * iw;
    const sc = Math.max(0, Math.min(100, Number(d.score || 0)));
    const y = padT + ih - (sc / 100) * ih;
    return { ...d, x, y, sc, color: STAGE_COLOR[d.stage] || '#8b949e' };
  });
  const linePath = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const areaPath = `${linePath} L${pts[pts.length - 1].x.toFixed(1)},${(padT + ih).toFixed(1)} L${pts[0].x.toFixed(1)},${(padT + ih).toFixed(1)} Z`;
  const y50 = padT + ih * 0.5;
  const y80 = padT + ih * 0.2;

  return (
    <div className="rv4-chart-box">
      <div className="rv4-chart-head">
        <b>📈 近 {n} 日情绪周期轨迹</b>
        <div className="rv4-legend">
          {['高潮', '发酵', '分歧', '退潮', '冰点'].map((k) => (
            <span key={k}><i style={{ background: STAGE_COLOR[k] }} />{k}</span>
          ))}
        </div>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="rv4-svg" role="img" aria-label="近15日情绪周期轨迹">
        <defs>
          <linearGradient id="rv4EmoGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#58a6ff" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#58a6ff" stopOpacity="0.01" />
          </linearGradient>
        </defs>
        {/* 参考虚线 80 / 50 */}
        <line x1={padL} y1={y80} x2={W - padR} y2={y80} stroke="rgba(248,81,73,0.22)" strokeDasharray="3 3" />
        <text x={4} y={y80 + 3} fontSize="9" fill="#8b949e">80</text>
        <line x1={padL} y1={y50} x2={W - padR} y2={y50} stroke="rgba(139,148,158,0.28)" strokeDasharray="3 3" />
        <text x={4} y={y50 + 3} fontSize="9" fill="#8b949e">50</text>
        <path d={areaPath} fill="url(#rv4EmoGrad)" />
        <path d={linePath} fill="none" stroke="#79c0ff" strokeWidth="2" strokeLinejoin="round" />
        {pts.map((p, i) => {
          const showLbl = i === 0 || i === pts.length - 1 || i % 3 === 0;
          return (
            <g key={p.day}>
              {p.isToday && <circle cx={p.x} cy={p.y} r="7.5" fill={p.color} fillOpacity="0.25" />}
              <circle cx={p.x} cy={p.y} r={p.isToday ? 4.2 : 3.2} fill={p.color} stroke="#0d1117" strokeWidth="1.2">
                <title>{`${p.day.slice(4, 6)}/${p.day.slice(6, 8)} · ${p.stage} (${p.sc}分)`}</title>
              </circle>
              {p.isToday && (
                <text x={p.x} y={Math.max(11, p.y - 8)} textAnchor="end" fontSize="10" fontWeight="700" fill={p.color}>
                  {p.stage} {p.sc}
                </text>
              )}
              {showLbl && (
                <text x={p.x} y={H - 6} textAnchor="middle" fontSize="9" fill="#8b949e">
                  {p.day.slice(4, 6)}/{p.day.slice(6, 8)}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

// =========================================================================
// 可视化组件 2：全市场 6 档涨跌分布直方图（纯 CSS/Flex，秒看清赚钱分布）
// =========================================================================
function DistributionBars({ dist = [], medianPct, arms, armsText }) {
  if (!dist.length) return null;
  const maxC = Math.max(1, ...dist.map((d) => d.count || 0));
  return (
    <div className="rv4-chart-box">
      <div className="rv4-chart-head">
        <b>📊 全市场涨跌分布</b>
        <span className="muted" style={{ fontSize: 11.5 }}>
          中位数 <b className={pctCls(medianPct)}>{medianPct != null ? `${medianPct > 0 ? '+' : ''}${medianPct}%` : '—'}</b>
          {arms != null && <> · ARMS <b>{arms}</b></>}
        </span>
      </div>
      <div className="rv4-dist-bars">
        {dist.map((d) => {
          const hPct = Math.max(4, Math.round(((d.count || 0) / maxC) * 100));
          return (
            <div key={d.key} className="rv4-dist-col">
              <span className="rv4-dist-num">{d.count}</span>
              <div className="rv4-dist-track">
                <div className={`rv4-dist-fill tone-${d.tone}`} style={{ height: `${hPct}%` }} />
              </div>
              <span className="rv4-dist-lbl">{d.label}</span>
            </div>
          );
        })}
      </div>
      {armsText && <div className="muted" style={{ fontSize: 11, marginTop: 6 }}>{armsText}</div>}
    </div>
  );
}

// =========================================================================
// TAB 1：🎯 明日作战（1 屏决策行动卡：无重复文字墙 + 仓位刻度尺 + 多空天平 + 剧本切换 + 一键锁入）
// =========================================================================
function TomorrowActionTab({
  review, plans = [], tick, picked, onTogglePick, noteState, onToggleCheck, onOpenStock,
}) {
  const plan = review?.tomorrowPlan;
  const planByCode = new Map(plans.map((p) => [p.code, p]));
  const [showDebate, setShowDebate] = useState(false);
  const [openScen, setOpenScen] = useState({});
  const scenarios = plan?.scenarios || [];
  const defaultKey = (scenarios.find((s) => s.primary) || scenarios[0])?.key || 'B';
  const [activeScen, setActiveScen] = useState(defaultKey);

  useEffect(() => {
    setActiveScen((scenarios.find((s) => s.primary) || scenarios[0])?.key || 'B');
  }, [review?.date, defaultKey]);

  if (!plan?.verdict) return null;

  const v = plan.verdict;
  const meta = LEVEL_META[v.level] || LEVEL_META.cool;
  const posMax = v.posMax ?? (v.level === 'freeze' ? 0 : v.level === 'hot' ? 7 : v.level === 'warm' ? 5 : 3);
  const lamps = v.lamps || [];
  const debate = plan.debate || null;
  const bullPct = debate?.bullPct ?? 50;
  const bearPct = debate?.bearPct ?? (100 - bullPct);
  const curScen = scenarios.find((s) => s.key === activeScen) || scenarios[0];
  const timeline = plan.timeline || [];
  const holdings = plan.holdings || [];
  const accountGate = plan.accountGate || null;
  const catalyst = plan.catalyst || {};
  const overnight = review?.overnight || {};
  const delivery = review?.micro?.deliveryAlert || null;
  const margin = review?.intel?.margin || null;

  const d = plan.directions || {};
  const goDirs = d.go || [];
  const avoidDirs = d.avoid || [];
  const targets = plan.targets || [];
  const avoidTargets = plan.avoidTargets || [];
  const rightTrack = plan.rightTrack || { capacity: [], etfs: [] };
  const checks = noteState?.checks || {};

  const hasCatalyst = (catalyst.tomorrowEvents?.length > 0)
    || (overnight.clsAlerts?.length > 0)
    || (overnight.usDark?.qqq != null)
    || (overnight.usLive?.stocks?.length > 0);

  return (
    <div className="rv4-stack">
      {/* ① 极简决策头：左唯一结论 | 右可视化仓位刻度尺 + 多空力量天平 */}
      <div className="panel rv4-hero-panel" style={{ borderColor: meta.border }}>
        <div className="rv4-hero-top">
          <div className="rv4-hero-left">
            <div className="rv4-hero-badges">
              <span className={`v label ${meta.cls}`} style={{ fontSize: 21 }}>{v.action}</span>
              {v.subTag && <span className="rv3-subtag">{v.subTag}</span>}
              {goDirs.length > 0 && (
                <span className="rv4-main-pill">
                  主攻：{goDirs.slice(0, 2).map((g) => g.direction).join(' + ')}
                </span>
              )}
            </div>
            <div className="rv4-judge-line">
              {v.judgeLine || debate?.judge?.conclusion || v.posHint}
            </div>
            {debate?.judge?.styleBias && (
              <div className="rv4-style-line">🧭 {debate.judge.styleBias}</div>
            )}
          </div>

          <div className="rv4-hero-gauges">
            {/* 0~10 成可视化仓位刻度尺 */}
            <div className="rv4-gauge-block">
              <div className="rv4-gauge-lbl">
                <span className="muted">明日仓位上限</span>
                <b style={{ color: meta.bar, fontSize: 15 }}>{posMax === 0 ? '空仓 (0成)' : `≤ ${posMax} 成`}</b>
              </div>
              <div className="rv4-pos-ruler" title={v.posHint}>
                {Array.from({ length: 10 }, (_, i) => (
                  <span
                    key={i}
                    className={`rv4-ruler-seg ${i < posMax ? 'is-on' : ''}`}
                    style={i < posMax ? { background: meta.bar } : undefined}
                  />
                ))}
              </div>
            </div>

            {/* 多空力量天平条（点击可展开多空 3 条明细，绝不占满首屏！） */}
            {debate && (
              <div className="rv4-gauge-block">
                <div className="rv4-gauge-lbl">
                  <span className="up">多头 {bullPct}%</span>
                  <button type="button" className="rv4-link-btn" onClick={() => setShowDebate((x) => !x)}>
                    {showDebate ? '收起多空依据 ▲' : '查看多空依据 ▾'}
                  </button>
                  <span className="down">空头 {bearPct}%</span>
                </div>
                <div className="rv4-balance-bar">
                  <span className="rv4-bal-bull" style={{ width: `${bullPct}%` }} />
                  <span className="rv4-bal-bear" style={{ width: `${bearPct}%` }} />
                </div>
              </div>
            )}
          </div>
        </div>

        {/* 4 轨紧凑指标条 */}
        {lamps.length > 0 && (
          <div className="rv4-lamp-strip">
            {lamps.map((lp, i) => (
              <div key={i} className={`rv4-lamp-chip tone-${lp.tone || 'muted'}`}>
                <span className="muted">{lp.k}</span>
                <b className={TONE_CLS[lp.tone] || ''}>{lp.v}</b>
                <small className="muted">{lp.sub}</small>
              </div>
            ))}
          </div>
        )}

        {/* 特殊风险胶囊（交割日 / 账户回撤 / 两融 T-1） */}
        {(delivery?.active || accountGate?.active || margin?.tone === 'down') && (
          <div className="rv3-alerts">
            {accountGate?.active && <span className="rv3-alert-pill is-down">🛑 {accountGate.reason}</span>}
            {delivery?.active && <span className="rv3-alert-pill is-warn">📅 {delivery.label}：{delivery.tip}</span>}
            {margin?.tone === 'down' && <span className="rv3-alert-pill is-warn">💧 {margin.summary}</span>}
          </div>
        )}

        {/* 按需展开的多空对抗明细 */}
        {showDebate && debate && (
          <div className="rv3-debate" style={{ marginTop: 10 }}>
            <div className="rv3-debate-grid">
              <div className="rv3-side is-bull">
                <div className="rv3-side-head">🟢 多头硬证据</div>
                <ul>{(debate.bulls || []).map((b, i) => <li key={i}>{b}</li>)}</ul>
              </div>
              <div className="rv3-side is-bear">
                <div className="rv3-side-head">🔴 空头硬风险</div>
                <ul>{(debate.bears || []).map((b, i) => <li key={i}>{b}</li>)}</ul>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* ② 先持仓处置 + 明日事件与实时美股催化 */}
      <div className="rv3-precheck" style={{ marginTop: 0 }}>
        <div className="panel rv4-compact-panel">
          <div className="rv3-sec-head">
            <b>📦 现有持仓明日处置单</b>
            <span className="muted" style={{ fontSize: 11 }}>先守旧仓，再开新仓</span>
          </div>
          {holdings.length === 0 ? (
            <div className="muted" style={{ fontSize: 12 }}>当前无未平仓记录，明日轻装按剧本执行。</div>
          ) : (
            <div className="rv3-hold-list">
              {holdings.map((h) => (
                <div key={h.code} className="rv3-hold-row">
                  <span className={`lb ${h.statusTone === 'down' ? 'lb-high' : h.statusTone === 'up' ? 'lb-green' : 'lb-warn'}`}>
                    {h.statusTag}
                  </span>
                  <span className="name-link" onClick={() => onOpenStock(h.code, h.name)}>
                    <b>{h.name}</b> <small className="muted">{h.code}</small>
                  </span>
                  <span className={pctCls(h.gain)} style={{ fontWeight: 700, fontSize: 12 }}>
                    {h.gain != null ? `${h.gain > 0 ? '+' : ''}${h.gain}%` : '—'}
                  </span>
                  <span className="muted" style={{ fontSize: 11.5 }}>
                    成本 {h.avgCost} · 现 {h.price ?? '—'} · 止损 <b className="down">{h.stopPrice}</b>
                  </span>
                  {h.yidongWarn && <span className="lb lb-high">{h.yidongWarn}</span>}
                  {h.riskLabel && <span className="lb lb-high">雷:{h.riskLabel}</span>}
                  <div className="rv3-hold-act">→ {h.action}</div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="panel rv4-compact-panel">
          <div className="rv3-sec-head">
            <b>📡 隔夜实时映射 & 明日大事件</b>
            <span className="muted" style={{ fontSize: 11 }}>2分钟实时刷新</span>
          </div>
          {!hasCatalyst ? (
            <div className="muted" style={{ fontSize: 12 }}>暂无高危明日事件，隔夜外盘平稳。</div>
          ) : (
            <div className="rv3-cat-list">
              {overnight.usLive?.stocks?.length > 0 && (
                <div className="rv3-cat-item">
                  <span className="lb">美股实时</span>
                  <span>
                    {overnight.usLive.stocks.map((u, i) => (
                      <span key={u.key || i} style={{ marginRight: 8 }} title={u.map ? `映射：${u.map}` : ''}>
                        {u.name} <b className={pctCls(u.pct)}>{u.pct > 0 ? '+' : ''}{u.pct}%</b>
                      </span>
                    ))}
                    {overnight.usLive.updatedAt && <small className="muted">({fmtTime(overnight.usLive.updatedAt)})</small>}
                  </span>
                </div>
              )}
              {overnight.usDark?.qqq && (
                <div className="rv3-cat-item">
                  <span className="lb">7×24暗盘</span>
                  <span>
                    纳指暗盘 <b className={pctCls(overnight.usDark.qqq.darkPct)}>{overnight.usDark.qqq.darkPct > 0 ? '+' : ''}{overnight.usDark.qqq.darkPct}%</b>
                    {overnight.usDark.nvda && <> · 英伟达 <b className={pctCls(overnight.usDark.nvda.darkPct)}>{overnight.usDark.nvda.darkPct > 0 ? '+' : ''}{overnight.usDark.nvda.darkPct}%</b></>}
                  </span>
                </div>
              )}
              {(catalyst.tomorrowEvents || []).slice(0, 2).map((e, i) => (
                <div key={'ev' + i} className="rv3-cat-item">
                  <span className="lb lb-warn">明日事件</span>
                  <span><b>{e.time ? `${e.time} ` : ''}{e.title}</b> — <span className="muted">{e.impact}</span></span>
                </div>
              ))}
              {(overnight.clsAlerts || []).slice(0, 2).map((c, i) => (
                <div key={'cls' + i} className="rv3-cat-item">
                  <span className={`lb ${c.level === 'A' ? 'lb-high' : 'lb-warn'}`}>电报{c.level}</span>
                  <span>{c.time ? `${c.time} ` : ''}{c.title}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* ③ A / B / C 剧本胶囊切换 + 4 节点节奏 + 可勾选 9:25 核验清单 */}
      {scenarios.length > 0 && (
        <div className="panel rv4-compact-panel">
          <div className="rv4-scen-bar">
            <b>🎬 明日 If-Then 剧本</b>
            <div className="rv4-scen-pills">
              {scenarios.map((sc) => (
                <button
                  key={sc.key}
                  type="button"
                  className={`rv4-scen-pill tone-${sc.tone} ${activeScen === sc.key ? 'is-active' : ''}`}
                  onClick={() => setActiveScen(sc.key)}
                >
                  {sc.primary && <span className="rv4-star">★主推</span>}
                  {sc.tag.replace(/^剧本 [A-C] · /, `${sc.key} · `)}
                </button>
              ))}
            </div>
          </div>

          {curScen && (
            <div className={`rv4-scen-detail tone-${curScen.tone}`}>
              <div className="rv4-sd-row">
                <span className="rv4-sd-k">IF 9:25 触发</span>
                <span>{curScen.trigger925}</span>
              </div>
              <div className="rv4-sd-row">
                <span className="rv4-sd-k">仓位天花板</span>
                <b className="warn">{curScen.posCap}</b>
              </div>
              <div className="rv4-sd-row">
                <span className="rv4-sd-k">THEN 执行</span>
                <ul className="rv4-sd-ul">
                  {(curScen.actions || []).map((a, i) => <li key={i}>{a}</li>)}
                </ul>
              </div>
            </div>
          )}

          {timeline.length > 0 && (
            <div className="rv3-timeline" style={{ marginTop: 8 }}>
              {timeline.map((step, i) => (
                <div key={i} className="rv3-tl-step">
                  <div className="rv3-tl-time">{step.time} · {step.title}</div>
                  <div className="rv3-tl-do">{step.do}</div>
                </div>
              ))}
            </div>
          )}

          {/* 可勾选明早执行核验清单（状态存入本机） */}
          <div className="rv4-checklist">
            {PREOPEN_CHECKS.map((ck) => {
              const done = !!checks[ck.id];
              return (
                <label key={ck.id} className={`rv4-ck-item ${done ? 'is-done' : ''}`}>
                  <input type="checkbox" checked={done} onChange={() => onToggleCheck(ck.id)} />
                  <span>{ck.text}</span>
                </label>
              );
            })}
          </div>
        </div>
      )}

      {/* ④ 双轨精筛标的池（亮出股性硬指标 + 一键 ⭐ 锁入明早盯盘） */}
      <div className="panel rv4-compact-panel">
        <div className="rv3-dual-tracks" style={{ marginTop: 0 }}>
          <div className="rv3-track-left">
            <div className="rv-sub-head">
              <b>⚡ 左轨 · 短线核心（{targets.length} 只 · 过5关排雷）</b>
              <span className="muted" style={{ fontSize: 11 }}>点 ⭐ 锁入盯盘 · 点情景看价位</span>
            </div>
            {targets.length > 0 ? (
              <div className="rv-target-grid">
                {targets.map((t, idx) => {
                  const p = planByCode.get(t.code);
                  const showTable = !!openScen[t.code];
                  const isPicked = picked.includes(t.code);
                  return (
                    <div className={`rv-target-card ${idx === 0 ? 'is-first' : ''}`} key={t.code}>
                      <div className="rv-tc-head">
                        <span className="lb lb-green">{t.role}</span>
                        <span className="name-link rv-tc-name" onClick={() => onOpenStock(t.code, t.name)}>
                          <b>{t.name}</b><small>{t.code}</small>
                        </span>
                        <span className="rv-tc-meta">
                          {t.lianban > 0 ? `${t.lianban}板` : '弹性'}{t.industry ? ` · ${t.industry}` : ''}
                        </span>
                        {t.lhbTag && (
                          <span className={`lb ${t.lhbTone === 'up' ? 'lb-green' : t.lhbTone === 'down' ? 'lb-high' : 'lb-warn'}`}>
                            {t.lhbTag}
                          </span>
                        )}
                        <div style={{ marginLeft: 'auto', display: 'flex', gap: 5 }}>
                          <button
                            type="button"
                            className={`mini ${isPicked ? 'active-mini' : ''}`}
                            onClick={() => onTogglePick(t.code)}
                            title={isPicked ? '已锁入盯盘/自选作战卡' : '一键锁入明早盯盘(最多3只)'}
                          >
                            {isPicked ? '★ 已锁' : '☆ 锁入'}
                          </button>
                          {p?.scenarios?.length > 0 && (
                            <button
                              type="button"
                              className="mini"
                              onClick={() => setOpenScen((s) => ({ ...s, [t.code]: !showTable }))}
                            >
                              {showTable ? '收起 ▲' : '情景 ▾'}
                            </button>
                          )}
                        </div>
                      </div>

                      {/* 硬核基因与筹码指标条（不再隐藏历史封板率与次日均溢价！） */}
                      <div className="rv4-gene-bar">
                        {p && <span>现价 <b className={pctCls(p.pct)}>{fmtPrice(p.price)}</b></span>}
                        {t.sealFundYi != null && <span>封单 <b>{t.sealFundYi}亿</b></span>}
                        {t.firstSeal && <span>首封 <b>{t.firstSeal}</b></span>}
                        {t.gene?.sealSuccessRate != null && (
                          <span>
                            历史封板 <b className={t.gene.sealSuccessRate >= 70 ? 'up' : 'warn'}>{t.gene.sealSuccessRate}%</b>
                            {t.gene.avgNextOpenPremium != null && (
                              <> · 次日均溢 <b className={pctCls(t.gene.avgNextOpenPremium)}>{t.gene.avgNextOpenPremium > 0 ? '+' : ''}{t.gene.avgNextOpenPremium}%</b></>
                            )}
                          </span>
                        )}
                        {t.cyq && (
                          <span>
                            获利盘 <b>{t.cyq.winnerPct}%</b>
                            {t.cyq.overheadTrapPct >= 20 && <small className="down"> (套牢{t.cyq.overheadTrapPct}%)</small>}
                          </span>
                        )}
                      </div>

                      <div className="rv-tc-brief" style={{ marginTop: 4 }}>{t.brief}</div>
                      {t.bearCase?.[0] && !t.bearCase[0].includes('若开盘 15 分钟跌破') && (
                        <div className="rv3-bb-bear" style={{ fontSize: 11, marginTop: 3 }}>🔴 排雷：{t.bearCase[0]}</div>
                      )}

                      {showTable && p?.scenarios?.length > 0 && (
                        <table className="tbl compact rv-scen-tbl">
                          <tbody>
                            {p.scenarios.slice(0, 4).map((sc, i) => (
                              <tr key={i}>
                                <td className="plan-cond">{sc.cond}</td>
                                <td className="plan-action">{sc.action}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="rv-freeze-box">
                🛑 当前结论「{v.action}」：左轨不强行给买点，优先看右轨或空仓防守。
              </div>
            )}
          </div>

          <div className="rv3-track-right">
            <div className="rv-sub-head">
              <b>🛡 右轨 · 主线 ETF / 容量中军</b>
              <span className="muted" style={{ fontSize: 11 }}>稳健低吸替代</span>
            </div>
            <div className="rv3-right-list">
              {(rightTrack.etfs || []).map((e) => {
                const isPicked = picked.includes(e.code);
                return (
                  <div key={e.code} className="rv3-right-card is-etf">
                    <div className="rv3-rc-top">
                      <span className="lb lb-green">{e.kind}</span>
                      <span className="name-link" onClick={() => onOpenStock(e.code, e.name)}>
                        <b>{e.name}</b> <small className="muted">{e.code}</small>
                      </span>
                      <button
                        type="button"
                        className={`mini ${isPicked ? 'active-mini' : ''}`}
                        style={{ marginLeft: 'auto' }}
                        onClick={() => onTogglePick(e.code)}
                      >
                        {isPicked ? '★' : '☆'}
                      </button>
                    </div>
                    <div className="muted" style={{ fontSize: 11.5, marginTop: 4 }}>
                      {e.price != null && <>现价 <b>{e.price}</b> · </>}{e.brief}
                    </div>
                  </div>
                );
              })}
              {(rightTrack.capacity || []).map((c) => {
                const isPicked = picked.includes(c.code);
                return (
                  <div key={c.code} className="rv3-right-card">
                    <div className="rv3-rc-top">
                      <span className="lb">{c.role}</span>
                      <span className="name-link" onClick={() => onOpenStock(c.code, c.name)}>
                        <b>{c.name}</b> <small className="muted">{c.code}</small>
                      </span>
                      <span className={pctCls(c.pct)} style={{ fontWeight: 700, fontSize: 12 }}>
                        {c.pct != null ? `${c.pct > 0 ? '+' : ''}${c.pct}%` : '—'}
                      </span>
                      <button
                        type="button"
                        className={`mini ${isPicked ? 'active-mini' : ''}`}
                        style={{ marginLeft: 'auto' }}
                        onClick={() => onTogglePick(c.code)}
                      >
                        {isPicked ? '★' : '☆'}
                      </button>
                    </div>
                    <div className="muted" style={{ fontSize: 11.5, marginTop: 4 }}>{c.brief}</div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* 高位/回避方向风向标警示（紧凑隔离） */}
        {avoidTargets.length > 0 && (
          <div className="rv-avoid-box" style={{ marginTop: 10 }}>
            <div className="rv-ab-head">
              <b>⚠️ 高位 / 异动 / 回避方向风向标（只看情绪，严禁接力）</b>
              {avoidDirs.length > 0 && (
                <span className="muted" style={{ fontSize: 11, marginLeft: 8 }}>
                  回避方向：{avoidDirs.slice(0, 4).map((a) => a.industry).join(' · ')}
                </span>
              )}
            </div>
            <div className="rv-ab-list">
              {avoidTargets.map((t) => (
                <div key={t.code} className="rv-ab-row">
                  <span className="lb lb-high">{t.role}</span>
                  <span className="name-link" onClick={() => onOpenStock(t.code, t.name)}>
                    <b>{t.name}</b> <small className="muted">{t.code}</small>
                  </span>
                  <span className="muted">{t.lianban ? `${t.lianban}板` : ''}{t.industry ? ` · ${t.industry}` : ''}</span>
                  {t.yidongLabel && <span className="lb lb-high">{t.yidongLabel}</span>}
                  <span className="down" style={{ marginLeft: 'auto', fontSize: 11.5 }}>{t.brief}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* ⑤ 扫描器明日关注（从底部折叠区提至「明日作战」直接可见 + 分类筛选 + 一键锁入） */}
      <ScannerWatchPanel watchTomorrow={review?.watchTomorrow} picked={picked} onTogglePick={onTogglePick} onOpenStock={onOpenStock} />
    </div>
  );
}

function ScannerWatchPanel({ watchTomorrow, picked, onTogglePick, onOpenStock }) {
  const [cat, setCat] = useState('全部');
  const groups = [
    { key: '放量', rows: watchTomorrow?.fangliang || [] },
    { key: '回踩', rows: watchTomorrow?.huita || [] },
    { key: '均线小阳', rows: watchTomorrow?.maClimb || [] },
    { key: '回流', rows: watchTomorrow?.reflow || [] },
  ];
  const allRows = groups.flatMap((g) => g.rows.map((s) => ({ ...s, src: g.key })));
  if (!allRows.length) return null;
  const shown = cat === '全部' ? allRows : allRows.filter((r) => r.src === cat);

  return (
    <div className="panel rv4-compact-panel">
      <div className="rv4-scen-bar" style={{ marginBottom: 8 }}>
        <b>🔍 扫描器明日关注（放量 / 回踩 / 均线小阳 / 回流）</b>
        <div className="rv4-scen-pills">
          <button type="button" className={`rv4-scen-pill ${cat === '全部' ? 'is-active' : ''}`} onClick={() => setCat('全部')}>
            全部 ({allRows.length})
          </button>
          {groups.map((g) => (
            <button
              key={g.key}
              type="button"
              className={`rv4-scen-pill ${cat === g.key ? 'is-active' : ''}`}
              onClick={() => setCat(g.key)}
              disabled={!g.rows.length}
              style={!g.rows.length ? { opacity: 0.45 } : undefined}
            >
              {g.key} ({g.rows.length})
            </button>
          ))}
        </div>
      </div>
      <div className="usd-table-wrap">
        <table className="tbl compact">
          <thead>
            <tr><th>形态</th><th>名称</th><th>涨幅</th><th>评分</th><th>命中逻辑</th><th style={{ width: 64 }}>盯盘</th></tr>
          </thead>
          <tbody>
            {shown.map((s) => {
              const isPicked = picked.includes(s.code);
              return (
                <tr key={s.src + s.code}>
                  <td><span className={`lb ${s.src === '回流' ? 'lb-green' : s.src === '放量' ? 'lb-warn' : ''}`}>{s.src}</span></td>
                  <td className="name">
                    <span className="name-link" onClick={() => onOpenStock(s.code, s.name)}>
                      <b>{s.name}</b> <small className="muted">{s.code}</small>
                    </span>
                  </td>
                  <td className={pctCls(s.pct)} style={{ fontWeight: 700 }}>{fmtPct(s.pct)}</td>
                  <td>{s.score}</td>
                  <td className="muted reasons-cell">{(s.reasons || []).slice(0, 2).join(' · ')}</td>
                  <td>
                    <button
                      type="button"
                      className={`mini ${isPicked ? 'active-mini' : ''}`}
                      onClick={() => onTogglePick(s.code)}
                    >
                      {isPicked ? '★ 已锁' : '☆ 锁入'}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// =========================================================================
// TAB 2：📊 今日复盘（可视化图表 + 盘面双面镜 + 连板与拥挤度 + 机构多空简报 + 深度工具）
// =========================================================================
function TodayReviewTab({ review, viewDate, leekMap, onOpenStock }) {
  const mk = review?.market || {};
  const em = review?.emotion || {};
  const micro = review?.micro || {};
  const loss = micro.lossEffect || {};
  const cap = micro.top20Capacity || {};
  const indices = mk.indices || [];
  const adv = Number(mk.advancers || 0);
  const dec = Number(mk.decliners || 0);
  const flat = Number(mk.flat || 0);
  const tot = adv + dec + flat;
  const advPct = tot > 0 ? Math.round((adv / tot) * 100) : 50;
  const jinji = (em.jinji || []).filter((j) => j.den > 0).slice(0, 4);
  const ladder = review?.ladder || [];
  const lcMap = new Map((review?.deep?.lifecycle || []).map((l) => [l.industry, l]));
  const themes = (review?.themes || []).slice(0, 8);
  const trend15 = em.pro?.trend15 || [];

  return (
    <div className="rv4-stack">
      {/* 顶部双可视化图表：左·近15日情绪周期轨迹 | 右·全市场6档涨跌分布 */}
      <div className="rv4-charts-grid">
        <EmotionTrendSvg trend={trend15} />
        <DistributionBars dist={micro.distribution || []} medianPct={mk.medianPct} arms={mk.arms} armsText={mk.armsText} />
      </div>

      {/* 四大指数 + 成交额放缩 + 赚钱/亏钱双面镜 + Top20 中军 */}
      <div className="panel rv4-compact-panel">
        <div className="rv-idx-grid">
          {indices.map((idx) => (
            <div key={idx.code} className="rv-idx-chip">
              <span className="muted">{idx.name}</span>
              <b className={pctCls(idx.pct)}>{Number(idx.price || 0).toFixed(2)}</b>
              <span className={`rv-idx-pct ${pctCls(idx.pct)}`}>
                {idx.pct > 0 ? '+' : ''}{Number(idx.pct || 0).toFixed(2)}%
              </span>
            </div>
          ))}
          <div className="rv-idx-chip">
            <span className="muted">两市成交</span>
            <b>{fmtAmount(mk.amount2m)}</b>
            {mk.amountDeltaPct != null && (
              <span className={`rv-idx-pct ${pctCls(mk.amountDeltaPct)}`}>
                {mk.amountDeltaPct > 0 ? '+' : ''}{mk.amountDeltaPct.toFixed(1)}%
              </span>
            )}
          </div>
          <div className="rv-idx-chip">
            <span className="muted">量价结构</span>
            <b className={TONE_CLS[micro.volPrice?.tone] || ''}>{micro.volPrice?.label || '—'}</b>
          </div>
        </div>

        {tot > 0 && (
          <div className="rv-breadth-wrap" style={{ marginTop: 8 }}>
            <div className="rv-breadth-lbl">
              <span className="up">涨 <b>{adv}</b> ({advPct}%)</span>
              <span className="muted">平 {flat}</span>
              <span className="down">跌 <b>{dec}</b> ({100 - advPct}%)</span>
            </div>
            <div className="rv-breadth-bar">
              <span className="rv-b-up" style={{ width: `${advPct}%` }} />
              <span className="rv-b-dn" style={{ width: `${100 - advPct}%` }} />
            </div>
          </div>
        )}

        <div className="rv3-mirror-grid">
          <div className="rv3-mirror-box is-win">
            <div className="rv3-mb-head">📈 赚钱效应（情绪分 {em.env?.total ?? '—'}/100）</div>
            <div className="rv3-mb-nums">
              <span>涨停 <b className="up">{em.ztCount ?? 0}</b></span>
              <span>最高板 <b>{em.maxLianban ?? 0}板</b></span>
              <span>昨涨停均溢价 <b className={pctCls(em.premium?.avg)}>{em.premium ? `${em.premium.avg > 0 ? '+' : ''}${em.premium.avg}%` : '—'}</b></span>
              <span>Top20中军红盘 <b>{cap.redCount ?? 0}/{cap.total ?? 20}</b></span>
            </div>
            {jinji.length > 0 && (
              <div className="rv-jinji-list" style={{ marginTop: 6 }}>
                {jinji.map((j) => (
                  <span key={`${j.from}-${j.to}`} className="rv-jj-pill">
                    {j.from}→{j.to}: <b className={j.rate >= 35 ? 'up' : j.rate < 20 ? 'down' : ''}>{j.rate}%</b>
                    <small className="muted">({j.num}/{j.den})</small>
                  </span>
                ))}
              </div>
            )}
          </div>
          <div className="rv3-mirror-box is-loss">
            <div className="rv3-mb-head">📉 亏钱效应（负反馈体温计）</div>
            <div className="rv3-mb-nums">
              <span>跌停/核按钮 <b className="down">{loss.nuclearCount ?? em.dtCount ?? 0}</b></span>
              <span>大面家数 <b className={(loss.bigLossCount || 0) >= 12 ? 'down' : ''}>{loss.bigLossCount ?? 0}</b></span>
              <span>炸板率 <b className={(em.zhaRate || 0) >= 0.3 ? 'down' : ''}>{em.zhaRate != null ? `${Math.round(em.zhaRate * 100)}%` : '—'}</b></span>
              <span>断板负反馈 <b className={pctCls(loss.brokenAvgPct)}>{loss.brokenAvgPct != null ? `${loss.brokenAvgPct > 0 ? '+' : ''}${loss.brokenAvgPct}%` : '—'}</b></span>
              <span>尾盘偷袭 <b>{loss.tailSneakRatio ?? 0}%</b></span>
            </div>
            <div className="muted" style={{ fontSize: 11.5, marginTop: 5 }}>{loss.summary || '—'}</div>
          </div>
        </div>

        {cap.stocks?.length > 0 && (
          <div className="rv3-cap-strip">
            <span className="muted" style={{ fontSize: 11.5, fontWeight: 700 }}>🏛 容量中军(成交前8)：</span>
            {cap.stocks.map((s) => (
              <span key={s.code} className="rv3-cap-chip" onClick={() => onOpenStock(s.code, s.name)}>
                <b>{s.name}</b>
                <span className={pctCls(s.pct)}>{s.pct > 0 ? '+' : ''}{s.pct}%</span>
                <small className="muted">{s.amountYi}亿</small>
              </span>
            ))}
          </div>
        )}
      </div>

      {/* 连板梯队 vs 主线题材与拥挤度 */}
      <div className="rv-two-col">
        <div className="panel" style={{ marginBottom: 0 }}>
          <h3>🪜 今日连板梯队</h3>
          {ladder.length === 0 ? (
            <div className="muted" style={{ fontSize: 12 }}>今日暂无连板梯队</div>
          ) : (
            <div className="rv-ladder-list">
              {ladder.map((row) => (
                <div key={row.height} className={`rv-lad-row ${row.height >= 4 ? 'is-top' : ''}`}>
                  <div className="rv-lad-h">
                    <b>{row.height}板</b>
                    <span>{row.stocks.length}只</span>
                  </div>
                  <div className="rv-lad-stocks">
                    {row.stocks.slice(0, row.height >= 2 ? 10 : 8).map((s) => (
                      <button
                        key={s.code}
                        type="button"
                        className={`rv-stk-chip ${row.height >= 4 ? 'is-king' : ''}`}
                        onClick={() => onOpenStock(s.code, s.name)}
                        title={`${s.name}(${s.code})${s.firstSeal ? ` 首封 ${s.firstSeal}` : ''}${s.sealFund ? ` 封单 ${(s.sealFund / 1e8).toFixed(2)}亿` : ''}`}
                      >
                        <b>{s.name}</b>
                        {s.sealFund > 5e7 && <small>{(s.sealFund / 1e8).toFixed(1)}亿</small>}
                      </button>
                    ))}
                    {row.stocks.length > (row.height >= 2 ? 10 : 8) && (
                      <span className="muted" style={{ fontSize: 11, alignSelf: 'center' }}>
                        +{row.stocks.length - (row.height >= 2 ? 10 : 8)} 只
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="panel" style={{ marginBottom: 0 }}>
          <h3>🔥 主线题材 & 散户拥挤度</h3>
          {themes.length === 0 ? (
            <div className="muted" style={{ fontSize: 12 }}>暂无题材涨停聚合</div>
          ) : (
            <div className="rv-theme-list">
              {themes.map((th, i) => {
                const lc = lcMap.get(th.industry);
                const phase = lc?.phase || '';
                const phaseCls = phase === '高潮' ? 'lb-high' : phase === '发酵' ? 'lb-green' : phase === '分歧' ? 'lb-warn' : phase === '退潮' ? 'lb-cool' : '';
                const lk = leekMap.get(th.industry);
                return (
                  <div key={th.industry} className={`rv-th-row ${i < 2 ? 'is-lead' : ''}`}>
                    <div className="rv-th-top">
                      <span className="rv-th-rank">{i + 1}</span>
                      <b>{th.industry}</b>
                      {phase && <span className={`lb ${phaseCls}`}>{phase}</span>}
                      {lk != null && (
                        <span className={`lb ${lk >= 70 ? 'lb-high' : lk >= 55 ? 'lb-warn' : ''}`} title="散户杠杆与换手拥挤度(0-100)">
                          拥挤{Math.round(lk)}
                        </span>
                      )}
                      <span className="rv-th-stat">
                        <b className="up">{th.count}家</b> · 最高<b>{th.maxLianban}板</b>
                        {lc?.zhaCount > 0 && <span className="muted"> · 炸{lc.zhaCount}</span>}
                      </span>
                    </div>
                    <div className="rv-th-stocks">
                      {(th.stocks || []).slice(0, 4).map((s) => (
                        <span key={s.code} className="name-link rv-th-stk" onClick={() => onOpenStock(s.code, s.name)}>
                          {s.name}<small>{s.lianban}板</small>
                        </span>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* 机构多空详细简报（归入本 Tab，不再与首屏重复） */}
      <FutuPosBrief date={viewDate} />

      {/* 折叠深度工具：炸板归因 */}
      <details className="panel" style={{ marginBottom: 0 }}>
        <summary style={{ cursor: 'pointer', fontSize: 13, fontWeight: 700 }}>
          🔬 炸板归因明细（{review.emotion?.zbCount ?? 0} 只炸板 · 点击展开）
        </summary>
        <div style={{ marginTop: 10 }}>
          <table className="tbl compact">
            <thead><tr><th>归因</th><th>只数</th><th>说明</th><th>个股</th></tr></thead>
            <tbody>
              {Object.entries(review.deep?.zhaAttr || {}).map(([k, b]) => (
                <tr key={k} className={b.count === 0 ? 'zero-row' : ''}>
                  <td className="name">{b.label}</td>
                  <td className={b.count > 0 ? 'warn bold' : 'muted'}>{b.count}</td>
                  <td className="muted reasons-cell">{b.desc}</td>
                  <td className="reasons-cell">
                    {b.stocks.length === 0 ? <span className="muted">-</span> : b.stocks.slice(0, 6).map((s, i) => (
                      <span key={s.code}>
                        {i > 0 && <span className="muted"> · </span>}
                        <span className="name-link" onClick={() => onOpenStock(s.code, s.name)}>{s.name}</span>
                        <span className="muted">{s.lianban ? `${s.lianban}板` : '首板'}/开{s.zhaCount}次</span>
                      </span>
                    ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

// =========================================================================
// TAB 3：📈 复盘闭环（昨日记分卡 + 每日3问复盘笔记 + ROI总表 + 自选作战卡 + 纪律 + 体检）
// =========================================================================
function LoopGrowthTab({
  verify, roi, watch, picked, manual, setManual, addPick, removePick, customPlans,
  noteState, onSaveNote, saveHint, onOpenStock,
}) {
  const [draft, setDraft] = useState({ best: '', mistake: '', tomorrowFocus: '' });
  useEffect(() => {
    setDraft({
      best: noteState?.best || '',
      mistake: noteState?.mistake || '',
      tomorrowFocus: noteState?.tomorrowFocus || '',
    });
  }, [noteState?.best, noteState?.mistake, noteState?.tomorrowFocus]);

  const targets = verify?.targets || [];
  const sc = verify?.scenarioCheck;
  const withClose = targets.filter((t) => t.closePct != null);
  const redCount = withClose.filter((t) => t.closePct > 0).length;
  const avgClose = withClose.length
    ? +(withClose.reduce((s, t) => s + t.closePct, 0) / withClose.length).toFixed(2)
    : null;

  return (
    <div className="rv4-stack">
      {/* 1. 昨日复盘实盘记分卡 */}
      {verify && (targets.length > 0 || sc) && (
        <div className="panel rv4-compact-panel">
          <div className="rv-sub-head" style={{ marginBottom: 8 }}>
            <div>
              <b>📋 昨日复盘实盘记分卡</b>
              <span className="page-tag" style={{ marginLeft: 8 }}>{verify.reviewDay} → {verify.day}</span>
              {sc && (
                <span className={`lb ${sc.hit === true ? 'lb-green' : sc.hit === false ? 'lb-warn' : ''}`} style={{ marginLeft: 6 }}>
                  实际走出：{sc.actualLabel}{sc.hit === true ? '（命中主推✓）' : ''}
                </span>
              )}
            </div>
            <div className="rv-sc-summary">
              <span>竞价达标 <b>{verify.okCount}/{targets.length}</b></span>
              {withClose.length > 0 && (
                <>
                  <span>收红 <b>{redCount}/{withClose.length}</b></span>
                  <span>均收 <b className={pctCls(avgClose)}>{avgClose > 0 ? '+' : ''}{avgClose}%</b></span>
                </>
              )}
            </div>
          </div>
          {sc && (
            <div className="rv3-sc-verify">
              <b>剧本复核：</b>昨日主推 <b>{sc.predictedLabel || verify.verdict || '—'}</b> → 今日实盘 <b>{sc.actualLabel}</b>（{sc.evidence}）
            </div>
          )}
          {targets.length > 0 && (
            <div className="usd-table-wrap">
              <table className="tbl compact">
                <thead>
                  <tr><th>竞价判定</th><th>标的</th><th>昨日角色</th><th>开盘缺口</th><th>收盘结果</th><th>判定依据</th></tr>
                </thead>
                <tbody>
                  {targets.map((t) => {
                    const badge = t.ok === true
                      ? { icon: '✓ 可上', cls: 'lb-green' }
                      : t.ok === false
                        ? { icon: '✗ 放弃', cls: 'lb-high' }
                        : { icon: '— 待补', cls: '' };
                    return (
                      <tr key={t.code} style={{ opacity: t.ok === false ? 0.72 : 1 }}>
                        <td><span className={`lb ${badge.cls}`}>{badge.icon}</span></td>
                        <td className="name">
                          <span className="name-link" onClick={() => onOpenStock(t.code, t.name)}>
                            <b>{t.name}</b> <small className="muted">{t.code}</small>
                          </span>
                        </td>
                        <td className="muted" style={{ fontSize: 11.5 }}>{t.role || '—'}{t.lianban ? ` · ${t.lianban}板` : ''}</td>
                        <td className={pctCls(t.gap)} style={{ fontWeight: 700 }}>{t.gap != null ? `${t.gap > 0 ? '+' : ''}${(+t.gap).toFixed(2)}%` : '—'}</td>
                        <td className={pctCls(t.closePct)} style={{ fontWeight: 800 }}>
                          {t.closePct != null ? `${t.closePct > 0 ? '+' : ''}${t.closePct.toFixed(2)}%` : '—'}
                        </td>
                        <td className="muted" style={{ fontSize: 11.5 }}>{t.reason}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* 2. 每日 3 问个人复盘笔记（按交易日存本机） */}
      <div className="panel rv4-compact-panel">
        <div className="rv3-sec-head">
          <b>📝 每日 3 问个人复盘笔记</b>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {saveHint && <span className="up" style={{ fontSize: 11.5 }}>{saveHint}</span>}
            <button type="button" className="mini active-mini" onClick={() => onSaveNote(draft)}>保存笔记</button>
          </div>
        </div>
        <div className="rv4-note-grid">
          <label className="rv4-note-field">
            <span>✅ 今日做对的 1 件事</span>
            <textarea
              rows={2}
              placeholder="如：早盘忍住没追高开无量票 / 按计划在分时均价低吸…"
              value={draft.best}
              onChange={(e) => setDraft((d) => ({ ...d, best: e.target.value }))}
              onBlur={() => onSaveNote(draft)}
            />
          </label>
          <label className="rv4-note-field">
            <span>⚠️ 今日违背纪律 / 吃面教训</span>
            <textarea
              rows={2}
              placeholder="如：情绪上头追了后排跟风 / 破位犹豫没立刻止损…"
              value={draft.mistake}
              onChange={(e) => setDraft((d) => ({ ...d, mistake: e.target.value }))}
              onBlur={() => onSaveNote(draft)}
            />
          </label>
          <label className="rv4-note-field">
            <span>🎯 明日开盘只盯哪 1 件事</span>
            <textarea
              rows={2}
              placeholder="如：9:45前冲高先兑现一半，新仓只等半导体核心回踩均价…"
              value={draft.tomorrowFocus}
              onChange={(e) => setDraft((d) => ({ ...d, tomorrowFocus: e.target.value }))}
              onBlur={() => onSaveNote(draft)}
            />
          </label>
        </div>
      </div>

      {/* 3. 自选/锁入盯盘的专属作战卡 */}
      <div className="panel rv4-compact-panel">
        <div className="rv3-sec-head">
          <b>⭐ 已锁入明早盯盘 · 专属作战卡（{picked.length}/3）</b>
          <span className="muted" style={{ fontSize: 11 }}>在「明日作战」点 ☆ 锁入，或直接点选下方自选股</span>
        </div>
        <div className="plan-picker" style={{ marginBottom: 10 }}>
          {(watch || []).map((w) => (
            <button key={w.code} className={`mini ${picked.includes(w.code) ? 'active-mini' : ''}`} onClick={() => picked.includes(w.code) ? removePick(w.code) : addPick(w.code)}>
              {w.name}
            </button>
          ))}
          <input placeholder="输6位代码" value={manual} onChange={(e) => setManual(e.target.value)} style={{ width: 110 }} />
          <button className="mini" onClick={() => { addPick(manual.trim()); setManual(''); }}>加入</button>
        </div>
        <div className="row2">
          {customPlans.map((p) => <PlanCard key={p.code} plan={p} onOpenStock={onOpenStock} />)}
          {picked.length === 0 && <div className="empty">点击「明日作战」标的卡右上角的 ☆ 锁入，或点击上方自选股生成专属情景卡。</div>}
        </div>
      </div>

      {/* 4. 信号源 ROI 总表 */}
      {roi && (roi.groups || []).length > 0 && (
        <div className="panel rv4-compact-panel">
          <div className="rv3-sec-head">
            <b>🎯 信号源 ROI 总表（近期该信谁）</b>
            <span className="page-tag">
              最灵：{roi.groups.slice(0, 2).map((g) => `${g.label}(${g.winRate}% / 近5次${g.recentAvg > 0 ? '+' : ''}${g.recentAvg}%)`).join(' · ')}
            </span>
          </div>
          <div style={{ overflowX: 'auto' }}>
            <table className="tbl compact">
              <thead><tr><th>模块</th><th>信号</th><th>口径</th><th>样本</th><th>胜率</th><th>均值</th><th>近 5 次均值</th></tr></thead>
              <tbody>
                {roi.groups.map((g, i) => (
                  <tr key={i} className={i === 0 ? 'row-up' : ''}>
                    <td className="muted" style={{ fontSize: 11 }}>{g.module}</td>
                    <td className="name" style={{ fontSize: 12 }}>{g.label}</td>
                    <td className="muted" style={{ fontSize: 10 }}>{g.口径}</td>
                    <td className="muted">{g.n}</td>
                    <td className="bold" style={{ color: g.winRate >= 55 ? 'var(--up)' : g.winRate < 45 ? 'var(--down)' : undefined }}>{g.winRate}%</td>
                    <td className={g.avg > 0 ? 'up' : 'down'}>{g.avg > 0 ? '+' : ''}{g.avg}%</td>
                    <td className={g.recentAvg > 0 ? 'up bold' : 'down bold'}>{g.recentAvg > 0 ? '+' : ''}{g.recentAvg}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="panel rv4-compact-panel"><DisciplineRecap /></div>
      <DataHealthPanel />
    </div>
  );
}

// =========================================================================
// 主页面：3-Tab 聚焦架构
// =========================================================================
export default function ReviewPage({ tick, watch, onOpenStock }) {
  const [activeTab, setActiveTab] = useState('action'); // action | today | loop
  const [verify, setVerify] = useState(null);
  const [review, setReview] = useState(null);
  const [targetPlans, setTargetPlans] = useState([]);
  const [customPlans, setCustomPlans] = useState([]);
  const [dates, setDates] = useState([]);
  const [viewDate, setViewDate] = useState('');
  const [picked, setPicked] = useState([]);
  const [manual, setManual] = useState('');
  const [roi, setRoi] = useState(null);
  const [leekList, setLeekList] = useState([]);
  const [noteState, setNoteState] = useState({ best: '', mistake: '', tomorrowFocus: '', checks: {} });
  const [saveHint, setSaveHint] = useState('');
  const flash = useFlash(review?.generatedAt, 60000);

  useEffect(() => {
    api('reviewDates').then((d) => Array.isArray(d) && setDates(d)).catch(() => {});
    fetch('/api/user').then((r) => r.json()).then((u) => Array.isArray(u.picks) && u.picks.length && setPicked(u.picks)).catch(() => {});
    api('leek').then((d) => Array.isArray(d?.industries) && setLeekList(d.industries)).catch(() => {});
  }, []);

  const leekMap = useMemo(() => {
    const m = new Map();
    for (const x of leekList) {
      if (!x?.name || x.score == null) continue;
      m.set(x.name, x.score);
      for (const part of String(x.name).split('·')) {
        if (part.length >= 2 && !m.has(part)) m.set(part, x.score);
      }
    }
    return m;
  }, [leekList]);

  useEffect(() => {
    let stop = false;
    const url = viewDate ? `review/verify?date=${viewDate}` : 'review/verify';
    const load = () => api(url).then((d) => { if (!stop && d) setVerify(d); }).catch(() => {});
    load();
    if (viewDate) return () => { stop = true; };
    const t = setInterval(() => { if (!document.hidden) load(); }, 120_000);
    return () => { stop = true; clearInterval(t); };
  }, [viewDate]);

  useEffect(() => {
    const load = () => api('signalroi').then((d) => d && !d.error && setRoi(d)).catch(() => {});
    load();
    const t = setInterval(() => { if (!document.hidden) load(); }, 300_000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    const load = async () => {
      try {
        const url = viewDate ? 'review/bydate?date=' + viewDate : 'review';
        const d = await api(url);
        if (d && d.emotion) setReview(d);
      } catch { /* keep old */ }
    };
    load();
    if (viewDate) return;
    const t = setInterval(() => { if (!document.hidden) load(); }, 120_000);
    return () => clearInterval(t);
  }, [viewDate]);

  // 读取当前复盘日期的个人复盘笔记 + 9:25 勾选状态
  const activeDate = viewDate || review?.date || '';
  useEffect(() => {
    if (!activeDate) return;
    api(`review/note?date=${activeDate}`)
      .then((d) => { if (d?.note) setNoteState(d.note); })
      .catch(() => {});
  }, [activeDate]);

  const persistNote = (patch) => {
    if (!activeDate) return;
    const next = { ...noteState, ...patch };
    setNoteState(next);
    fetch('/api/review/note', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ date: activeDate, ...next }),
    })
      .then((r) => r.json())
      .then((d) => {
        if (d?.ok) setSaveHint(`已保存 ${fmtTime(Date.now())}`);
      })
      .catch(() => {});
  };
  const onToggleCheck = (id) => {
    const nextChecks = { ...(noteState.checks || {}), [id]: !noteState.checks?.[id] };
    persistNote({ checks: nextChecks });
  };

  const targetCodesKey = useMemo(
    () => (review?.tomorrowPlan?.targets || []).map((t) => t.code).filter(Boolean).slice(0, 6).join(','),
    [review]
  );
  useEffect(() => {
    if (!targetCodesKey) { setTargetPlans([]); return; }
    const load = () => api('plan?codes=' + targetCodesKey).then((d) => d && Array.isArray(d.plans) && setTargetPlans(d.plans)).catch(() => {});
    load();
    if (CLOUD) return;
    const t = setInterval(() => { if (!document.hidden) load(); }, 45_000);
    return () => clearInterval(t);
  }, [targetCodesKey]);

  const codes = picked.join(',');
  useEffect(() => {
    fetch('/api/user', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ picks: picked }) }).catch(() => {});
  }, [codes]);
  useEffect(() => {
    if (!codes) { setCustomPlans([]); return; }
    const load = () => api('plan?codes=' + codes).then((d) => d && Array.isArray(d.plans) && setCustomPlans(d.plans)).catch(() => {});
    load();
    if (CLOUD) return;
    const t = setInterval(() => { if (!document.hidden) load(); }, 45_000);
    return () => clearInterval(t);
  }, [codes]);

  const removePick = (code) => setPicked((ps) => ps.filter((x) => x !== code));
  const addPick = (code) => {
    if (!/^\d{6}$/.test(code) || picked.includes(code)) return;
    setPicked((ps) => [...ps.slice(-2), code]); // 满 3 只时自动替换最早的，保证一键锁入总有效
  };
  const onTogglePick = (code) => (picked.includes(code) ? removePick(code) : addPick(code));

  return (
    <div className="page">
      <div className="rv4-header">
        <h2 className="page-title" style={{ margin: 0 }}>
          收盘复盘
          <span className={`page-tag ${flash}`}>{review ? `${review.date.slice(4, 6)}/${review.date.slice(6, 8)}` : '加载中…'}</span>
          {review?.finalStage === 'v2-1730' && <span className="page-tag">终稿</span>}
          {dates.length > 0 && (
            <select className="date-select" value={viewDate} onChange={(e) => setViewDate(e.target.value)}>
              <option value="">最新（实时）</option>
              {dates.map((d) => <option key={d} value={d}>存档 {d.slice(4, 6)}/{d.slice(6, 8)}</option>)}
            </select>
          )}
        </h2>

        {/* 3-Tab 聚焦切换 */}
        <div className="rv4-tabs" role="tablist">
          <button type="button" className={`rv4-tab ${activeTab === 'action' ? 'is-active' : ''}`} onClick={() => setActiveTab('action')}>
            🎯 明日作战
            {review?.tomorrowPlan?.verdict?.posMax != null && (
              <span className="rv4-tab-badge">≤{review.tomorrowPlan.verdict.posMax}成</span>
            )}
          </button>
          <button type="button" className={`rv4-tab ${activeTab === 'today' ? 'is-active' : ''}`} onClick={() => setActiveTab('today')}>
            📊 今日复盘
            {review?.emotion?.ztCount != null && <span className="rv4-tab-badge">{review.emotion.ztCount}板</span>}
          </button>
          <button type="button" className={`rv4-tab ${activeTab === 'loop' ? 'is-active' : ''}`} onClick={() => setActiveTab('loop')}>
            📈 复盘闭环
            {picked.length > 0 && <span className="rv4-tab-badge">★{picked.length}</span>}
          </button>
        </div>
      </div>

      {review && activeTab === 'action' && (
        <TomorrowActionTab
          review={review}
          plans={targetPlans}
          tick={tick}
          picked={picked}
          onTogglePick={onTogglePick}
          noteState={noteState}
          onToggleCheck={onToggleCheck}
          onOpenStock={onOpenStock}
        />
      )}

      {review && activeTab === 'today' && (
        <TodayReviewTab
          review={review}
          viewDate={viewDate}
          leekMap={leekMap}
          onOpenStock={onOpenStock}
        />
      )}

      {activeTab === 'loop' && (
        <LoopGrowthTab
          verify={verify}
          roi={roi}
          watch={watch}
          picked={picked}
          manual={manual}
          setManual={setManual}
          addPick={addPick}
          removePick={removePick}
          customPlans={customPlans}
          noteState={noteState}
          onSaveNote={persistNote}
          saveHint={saveHint}
          onOpenStock={onOpenStock}
        />
      )}
    </div>
  );
}

function PlanCard({ plan, onOpenStock }) {
  const [open, setOpen] = useState(true);
  return (
    <div className="panel plan-card">
      <div className="plan-head">
        <span className="name-link" onClick={() => onOpenStock(plan.code, plan.name)}>
          <b>{plan.name}</b><small>{plan.code}</small>
        </span>
        <span className="lb lb-high">{plan.role}</span>
        <span className="plan-mode">{plan.mode}</span>
        {plan.lianban ? <span className="lb">昨日{plan.lianban}板</span> : null}
        <button className="mini" style={{ marginLeft: 'auto' }} onClick={() => setOpen((v) => !v)}>{open ? '收起 ▲' : '操作指南 ▾'}</button>
      </div>
      <div className="plan-meta">
        <span>现价 {fmtPrice(plan.price)}({fmtPct(plan.pct)})</span>
        {plan.ma5 && <span>MA5 {plan.ma5}</span>}
        {plan.ma10 && <span>MA10 {plan.ma10}</span>}
        <span className="pos-tag">仓位 {plan.position}</span>
      </div>
      <div className="plan-note">{plan.modeNote}</div>
      {open && (
        <>
          <table className="tbl compact">
            <thead><tr><th style={{ maxWidth: 210 }}>竞价情景</th><th>操作</th></tr></thead>
            <tbody>
              {plan.scenarios.map((s, i) => (
                <tr key={i}>
                  <td className="plan-cond">{s.cond}</td>
                  <td className="plan-action">{s.action}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="plan-ckpt">
            <div className="ckpt-row stop"><b>止损</b><span>{plan.stop}</span></div>
            <div className="ckpt-row"><b>目标</b><span>{plan.target}</span></div>
          </div>
        </>
      )}
    </div>
  );
}

function DataHealthPanel() {
  const [dh, setDh] = useState(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open || dh) return;
    api('datahealth').then((d) => d && d.items && setDh(d)).catch(() => {});
  }, [open]);
  const ICON = { ok: '✅', warn: '⚠️', stale: '❌', missing: '🚫' };
  const CLS = { ok: 'up', warn: '', stale: 'down', missing: 'down' };
  return (
    <details className="panel" style={{ marginBottom: 0 }} onToggle={(e) => setOpen(e.target.open)}>
      <summary style={{ cursor: 'pointer', fontSize: 13, color: 'var(--muted)' }}>
        🩺 数据源体检{dh ? <span style={{ marginLeft: 6 }}>{ICON.ok} {dh.ok}/{dh.total} 正常 · 期望最新交易日 {dh.expect?.slice(4, 6)}-{dh.expect?.slice(6, 8)}</span> : '（点开拉取）'}
      </summary>
      {dh && (
        <table className="tbl compact" style={{ marginTop: 8 }}>
          <thead><tr><th>数据链</th><th>最后更新</th><th>状态</th><th>说明</th></tr></thead>
          <tbody>
            {dh.items.map((x) => (
              <tr key={x.key}>
                <td className="name">{x.name}</td>
                <td className="muted" style={{ fontSize: 11 }}>{x.last ? `${x.last.slice(0, 4)}-${x.last.slice(4, 6)}-${x.last.slice(6, 8)}${x.age != null ? `（${x.age}天前）` : ''}` : '无文件'}</td>
                <td className={CLS[x.status]} style={{ fontSize: 12 }}>{ICON[x.status]}{x.status === 'ok' ? '正常' : x.status === 'warn' ? '落后1天' : x.status === 'stale' ? '过期' : '缺失'}</td>
                <td className="muted" style={{ fontSize: 10 }}>{x.note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </details>
  );
}
