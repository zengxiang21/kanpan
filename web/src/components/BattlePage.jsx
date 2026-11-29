// 今日作战 v3：盘中唯一执行屏（2-Tab 聚焦：
//   ⚔️ 盘中作战 = 时段导航+风控熔断灯+昨日剧本自动对号入座+仓位刻度尺 → 实时持仓卖点警报 → 活的三组作战追踪池(实时价/VWAP/封炸/买卖灯) → 极简体温条
//   📊 战绩与闭环 = 历史作战单回看 · 分策略实盘回填(当日/T+1冲高/T+1收盘) · 分时轨迹与极端雷达）
import React, { useCallback, useEffect, useState } from 'react';
import { api, postApi } from '../lib/api.js';
import { fmtTime, fmtInt, fmtAmount, fmtPct, pctCls, fmtPrice } from '../lib/format.js';

const LEVEL_META = {
  hot: { text: '顺势主攻', cls: 'lab-hot', bar: '#f85149', border: 'var(--up)' },
  warm: { text: '轻仓试错', cls: 'lab-warm', bar: '#e3b341', border: 'var(--warn)' },
  cool: { text: '只看低吸', cls: 'lab-cool', bar: '#58a6ff', border: '#58a6ff' },
  freeze: { text: '空仓观望', cls: 'lab-freeze', bar: '#3fb950', border: 'var(--down)' },
};

const SLOTS = [
  { key: 'auction', hm: '09:15-09:25', label: '竞价验真' },
  { key: 'golden', hm: '09:30-10:00', label: '黄金买点' },
  { key: 'intraday', hm: '10:00-14:30', label: '持仓风控' },
  { key: 'tail', hm: '14:30-15:00', label: '尾盘过夜' },
];

const HIST_SHORT = {
  跌停附近: '跌停', '跌7-10': '-7~10', '跌5-7': '-5~7', '跌3-5': '-3~5', '跌1-3': '-1~3', 微跌: '微跌',
  平盘: '平', 微涨: '微涨', '涨1-3': '+1~3', '涨3-5': '+3~5', '涨5-7': '+5~7', '涨7-10': '+7~10', 涨停附近: '涨停',
};

function EventsBanner() {
  const [d, setD] = useState(null);
  useEffect(() => {
    const load = () => fetch('/api/events/today').then((r) => r.json()).then((x) => !x.error && setD(x)).catch(() => {});
    load();
    const t = setInterval(load, 300_000);
    return () => clearInterval(t);
  }, []);
  if (!d || (!d.today?.length && !d.tomorrow?.length)) return null;
  const line = (list) => list.slice(0, 3).map((e) => `${e.time ? e.time + ' ' : ''}${e.title}`).join(' · ');
  return (
    <div className="v2-strip" style={{ marginBottom: 10, borderColor: d.today?.length ? 'rgba(240,136,62,.55)' : undefined }}>
      {d.today?.length > 0 && <span><b className="down">📅 今日事件</b> {line(d.today)}</span>}
      {d.tomorrow?.length > 0 && <span className="muted"><b>明日</b> {line(d.tomorrow)}</span>}
    </div>
  );
}

function emotionTypeOf(c) {
  if (c?.emotionType) return c.emotionType;
  const s = (c?.sources || []).join(' ') + ' ' + (c?.reasons || []).join(' ');
  if (/弱转强|反包|回封/.test(s)) return '弱转强';
  if (/回流|断板/.test(s)) return '断板回流';
  if (/一进二/.test(s)) return '一进二';
  if ((c?.lianban || 0) >= 2 || /连板|晋级/.test(s)) return '连板晋级';
  if (/首板/.test(s)) return '新方向首板';
  return '主线精选';
}

export default function BattlePage({ tick, onWatch, onOpenStock, onOpenPage }) {
  const [activeTab, setActiveTab] = useState('live'); // live | stats
  const [viewDate, setViewDate] = useState('');
  const [live, setLive] = useState(null);
  const [bc, setBc] = useState(null);
  const [opp, setOpp] = useState(null);
  const [sig, setSig] = useState(null);
  const [dec, setDec] = useState(null);
  const [loading, setLoading] = useState(true);
  const [freezing, setFreezing] = useState(false);
  const [freezeMsg, setFreezeMsg] = useState(null);
  const [allowForce, setAllowForce] = useState(false);

  const load = useCallback(async () => {
    try {
      const dq = viewDate ? `?date=${viewDate}` : '';
      const [lv, bcard, op, sg, dc] = await Promise.all([
        api(`battlecard/live${dq}`).catch(() => null),
        api(`battlecard${dq}`).catch(() => null),
        viewDate ? Promise.resolve(null) : api('opportunity').catch(() => null),
        api('signals/stats').catch(() => null),
        api('decision').catch(() => null),
      ]);
      if (lv) setLive(lv);
      if (bcard) setBc(bcard);
      if (op) setOpp(op);
      if (sg) setSig(sg);
      if (dc) setDec(dc);
    } finally {
      setLoading(false);
    }
  }, [viewDate]);

  useEffect(() => {
    load();
    if (viewDate) return undefined;
    const t = setInterval(() => { if (!document.hidden) load(); }, 30_000);
    return () => clearInterval(t);
  }, [load, viewDate]);

  const doFreeze = async (force = false) => {
    setFreezing(true);
    setFreezeMsg(null);
    try {
      const r = await postApi('battlecard/freeze', force ? { force: true, reason: '手动补录/修复定稿' } : {});
      if (r?.ok) {
        setFreezeMsg(r.note || '作战单已定稿');
        setAllowForce(false);
        await load();
      } else {
        setFreezeMsg(r?.reason || '定稿失败');
        if (r?.status === 409 || r?.status === 412) setAllowForce(true);
      }
    } catch (e) {
      setFreezeMsg(e.message || '定稿请求失败');
    } finally {
      setFreezing(false);
    }
  };

  const card = bc?.card || null;
  const decision = card?.decision || opp?.decision || null;
  const level = live?.circuitBreaker?.tripped ? 'freeze' : (decision?.level || tick?.env?.level || 'cool');
  const meta = LEVEL_META[level] || LEVEL_META.cool;
  const posMax = live?.posMax ?? (level === 'freeze' ? 0 : level === 'hot' ? 7 : level === 'warm' ? 5 : 2);
  const frozen = live?.circuitBreaker?.tripped || (decision ? !decision.allowBuy : level === 'freeze');

  const slot = live?.timeSlot || { idx: 0, label: '盘中作战', focus: '' };
  const fuse = live?.circuitBreaker || { tripped: false, level: 'ok', triggers: [], banner: '' };
  const sm = live?.scenarioMatch || null;
  const holdings = live?.holdings || [];
  const livePicks = card ? (live?.livePicks || card.picks || []) : (opp?.list || []).slice(0, 5);
  const lockedPicks = live?.lockedPicks || [];
  const rightEtfs = live?.rightEtfs || [];
  const dates = live?.dates || [];
  const battle = sig?.battle || null;

  const adv = tick?.advancers ?? 0;
  const decCnt = tick?.decliners ?? 0;
  const totB = adv + decCnt + (tick?.flat ?? 0);
  const advPct = totB > 0 ? Math.round((adv / totB) * 100) : null;
  const prem = tick?.premium;
  const ywDiff = tick?.yellowLine != null && tick?.whiteLine != null ? +(tick.yellowLine - tick.whiteLine).toFixed(2) : null;
  const snaps = dec?.snapshots || [];

  return (
    <div className="battle-page">
      {/* 顶部清爽栏 + 2-Tab 聚焦切换 */}
      <div className="rv4-header">
        <h2 className="page-title" style={{ margin: 0 }}>
          今日作战
          <span className="page-tag">
            {card?.tradingDay || live?.day || tick?.tradingDay || '—'} · {card ? `🔒 ${fmtTime(card.frozenAt)}定稿` : '实时推演'}
          </span>
          {dates.length > 0 && (
            <select className="date-select" value={viewDate} onChange={(e) => setViewDate(e.target.value)}>
              <option value="">今日（实时）</option>
              {dates.map((d) => <option key={d} value={d}>定稿 {d.slice(4, 6)}/{d.slice(6, 8)}</option>)}
            </select>
          )}
        </h2>

        <div className="rv4-tabs">
          <button type="button" className={`rv4-tab ${activeTab === 'live' ? 'is-active' : ''}`} onClick={() => setActiveTab('live')}>
            ⚔️ 盘中作战
            <span className="rv4-tab-badge">≤{posMax}成</span>
          </button>
          <button type="button" className={`rv4-tab ${activeTab === 'stats' ? 'is-active' : ''}`} onClick={() => setActiveTab('stats')}>
            📊 战绩与闭环
            {battle?.stat?.winRate != null && <span className="rv4-tab-badge">胜率{battle.stat.winRate}%</span>}
          </button>
        </div>
      </div>

      <EventsBanner />
      {loading && !live && !card && <div className="empty">正在加载盘中作战数据…</div>}

      {/* ===================================================================== */}
      {/* TAB 1：⚔️ 盘中唯一执行屏（时段 → 熔断+剧本+仓位 → 持仓卖点 → 活的三组追踪池 → 体温条） */}
      {/* ===================================================================== */}
      {activeTab === 'live' && (
        <div className="rv4-stack">
          {/* ① 盘中时段进度条 + 实时风控熔断横幅 + 结论与剧本对号入座 */}
          <div className="panel rv4-hero-panel" style={{ borderColor: fuse.tripped ? 'var(--down)' : meta.border }}>
            {/* 4 时段导航条 */}
            <div className="bt3-slots">
              {SLOTS.map((s, i) => (
                <div key={s.key} className={`bt3-slot ${slot.idx === i ? 'is-now' : slot.idx > i ? 'is-past' : ''}`}>
                  <span className="bt3-slot-hm">{s.hm}</span>
                  <b>{s.label}</b>
                </div>
              ))}
            </div>
            {slot.focus && <div className="bt3-slot-focus">⏱ 当前节奏：{slot.focus}</div>}

            {/* 盘中风控熔断条 */}
            {fuse.level !== 'ok' && (
              <div className={`bt3-fuse is-${fuse.level}`}>
                <b>{fuse.banner}</b>
                {fuse.triggers?.length > 0 && <span>（{fuse.triggers.join(' · ')}）</span>}
              </div>
            )}

            {/* 坏档修复提醒（历史 9:25:06 空定稿） */}
            {live?.brokenCard && (
              <div className="bt3-fuse is-warn">
                <span>⚠️ 检测到该日作战单曾于 09:25 抢跑空定稿（0 行竞价），可点击右侧「修复重定稿」或明天自动在 09:26 真竞价就绪后定稿。</span>
                {!viewDate && (
                  <button type="button" className="mini primary" style={{ marginLeft: 'auto' }} disabled={freezing} onClick={() => doFreeze(true)}>
                    {freezing ? '修复中…' : '🔧 立即修复重定稿'}
                  </button>
                )}
              </div>
            )}

            <div className="rv4-hero-top" style={{ marginTop: 10 }}>
              <div className="rv4-hero-left">
                <div className="rv4-hero-badges">
                  <span className={`v label ${meta.cls}`} style={{ fontSize: 20 }}>
                    {fuse.tripped ? '盘中熔断·禁开仓' : (decision?.action || meta.text)}
                  </span>
                  {sm && (
                    <span className={`rv4-main-pill ${sm.liveKey === 'C' ? 'is-cold' : ''}`}>
                      命中昨日：{sm.liveTag}
                    </span>
                  )}
                  {sm?.futuTag && <span className="rv3-subtag">昨期指：{sm.futuTag}</span>}
                </div>

                <div className="rv4-judge-line">
                  {card?.oneLiner || decision?.headline || '等待行情与竞价数据就绪…'}
                </div>

                {sm?.liveActions?.length > 0 && (
                  <div className="rv4-style-line">🎬 剧本执行：{sm.liveActions[0]}</div>
                )}

                {freezeMsg && <div className="warn" style={{ fontSize: 11.5, marginTop: 4 }}>· {freezeMsg}</div>}
              </div>

              <div className="rv4-hero-gauges">
                <div className="rv4-gauge-block">
                  <div className="rv4-gauge-lbl">
                    <span className="muted">盘中动态仓位上限</span>
                    <b style={{ color: meta.bar, fontSize: 15 }}>{posMax === 0 ? '空仓 (0成)' : `≤ ${posMax} 成`}</b>
                  </div>
                  <div className="rv4-pos-ruler">
                    {Array.from({ length: 10 }, (_, i) => (
                      <span
                        key={i}
                        className={`rv4-ruler-seg ${i < posMax ? 'is-on' : ''}`}
                        style={i < posMax ? { background: meta.bar } : undefined}
                      />
                    ))}
                  </div>
                </div>

                <div className="bt3-quick-actions">
                  {!card && !viewDate && (
                    <>
                      <button type="button" className="mini primary" disabled={freezing} onClick={() => doFreeze(false)}>
                        {freezing ? '定稿中…' : '9:26 定稿'}
                      </button>
                      {allowForce && (
                        <button type="button" className="mini" disabled={freezing} onClick={() => doFreeze(true)}>补录定稿</button>
                      )}
                    </>
                  )}
                  <button type="button" className="mini" onClick={() => onOpenPage?.('auction')}>📡 竞价</button>
                  <button type="button" className="mini" onClick={() => onOpenPage?.('review')}>📖 复盘</button>
                  <button type="button" className="mini" onClick={() => onOpenPage?.('tailpick')}>⏰ 尾盘</button>
                  <button type="button" className="mini" onClick={() => onOpenPage?.('ban')}>🔥 打板</button>
                </div>
              </div>
            </div>
          </div>

          {/* ② 实时持仓监控 & 卖点警报（盘中永远置顶：先保旧仓，再开新仓！） */}
          <div className="panel rv4-compact-panel">
            <div className="rv3-sec-head">
              <b>🛡 实时持仓监控 & 卖点警报（{holdings.length} 只）</b>
              <span className="muted" style={{ fontSize: 11 }}>实时对照 VWAP 分时均价 · -3%硬止损 · +6%冲高兑现</span>
            </div>
            {holdings.length === 0 ? (
              <div className="muted" style={{ fontSize: 12 }}>当前无未平仓持仓（在「交易日志」记入买入后，这里将实时监控 VWAP 与止损/兑现位）。</div>
            ) : (
              <div className="bt3-hold-grid">
                {holdings.map((h) => (
                  <div key={h.code} className={`bt3-hold-card is-${h.sellAlert?.level || 'ok'}`}>
                    <div className="bt3-hc-top">
                      <span className={`lb ${h.sellAlert?.level === 'danger' ? 'lb-high' : h.sellAlert?.level === 'profit' ? 'lb-green' : h.sellAlert?.level === 'warn' ? 'lb-warn' : ''}`}>
                        {h.sellAlert?.tag || '持有'}
                      </span>
                      <span className="name-link" onClick={() => onOpenStock?.(h.code, h.name)}>
                        <b>{h.name}</b> <small className="muted">{h.code}</small>
                      </span>
                      <span className={pctCls(h.gain)} style={{ marginLeft: 'auto', fontWeight: 800, fontSize: 13.5 }}>
                        {h.gain != null ? `${h.gain > 0 ? '+' : ''}${h.gain}%` : '—'}
                      </span>
                    </div>
                    <div className="bt3-hc-nums">
                      <span>现价 <b className={pctCls(h.pct)}>{fmtPrice(h.price)}</b> ({fmtPct(h.pct)})</span>
                      <span>成本 <b>{h.avgCost}</b></span>
                      {h.vwap && (
                        <span>
                          VWAP <b>{h.vwap}</b>{' '}
                          <b className={h.aboveVwap ? 'up' : 'down'}>{h.aboveVwap ? '↑上方' : '↓破位'}</b>
                        </span>
                      )}
                      <span>止损 <b className="down">{h.stopPrice}</b> · 兑现 <b className="up">{h.targetPrice}</b></span>
                      {h.yidongWarn && <span className="lb lb-high">{h.yidongWarn}</span>}
                    </div>
                    <div className="bt3-hc-act">→ {h.sellAlert?.action}</div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* ③ 活的「三组作战追踪池」：9:25 定稿情绪票 + ⭐ 锁入盯盘 + 右轨主线 ETF */}
          <div className="panel rv4-compact-panel">
            <div className="rv3-dual-tracks" style={{ marginTop: 0 }}>
              {/* 左侧主战区：9:25 定稿票 + 实时现价/VWAP/封炸/买卖信号灯 */}
              <div className="rv3-track-left">
                <div className="rv-sub-head">
                  <b>⚡ 9:25 定稿情绪票（{livePicks.length} 只 · 实时 VWAP 承接追踪）</b>
                  <span className="muted" style={{ fontSize: 11 }}>{frozen ? '⛔ 熔断/观望档：仅观察不开仓' : '忌 9:25 无脑市价追高，盯 9:35 VWAP 承接灯'}</span>
                </div>
                {livePicks.length === 0 ? (
                  <div className="empty">暂无候选情绪票</div>
                ) : (
                  <div className="rv-target-grid">
                    {livePicks.map((c) => {
                      const lv = c.live || null;
                      const sigTag = lv?.signal || { label: '待开盘', tone: 'muted' };
                      return (
                        <div className="rv-target-card" key={c.code}>
                          <div className="rv-tc-head">
                            <span className={`lb ${c.score >= 80 ? 'lb-high' : ''}`}>{c.score ?? '—'}分</span>
                            <span className="name-link rv-tc-name" onClick={() => onOpenStock?.(c.code, c.name)}>
                              <b>{lv?.name || c.name}</b><small>{c.code}</small>
                            </span>
                            <span className="battle-type">{emotionTypeOf(c)}</span>
                            {c.lianban ? <span className="rv3-subtag">{c.lianban}板</span> : null}
                            <span className={`bt3-sig-pill tone-${sigTag.tone}`} style={{ marginLeft: 'auto' }}>
                              {sigTag.label}
                            </span>
                            <button type="button" className="mini" onClick={() => onWatch?.(c.code, c.name)}>+自选</button>
                          </div>

                          {/* 盘中实时微缩盘口条：现价 / 涨跌 / 开盘缺口 / VWAP偏离 / 成交额 */}
                          {lv && (
                            <div className="rv4-gene-bar">
                              <span>现价 <b className={pctCls(lv.pct)}>{fmtPrice(lv.price)}</b> (<b className={pctCls(lv.pct)}>{fmtPct(lv.pct)}</b>)</span>
                              {c.auctionGap != null && <span>开盘 <b className={pctCls(c.auctionGap)}>{c.auctionGap > 0 ? '+' : ''}{c.auctionGap}%</b></span>}
                              {lv.vwap != null && (
                                <span>
                                  VWAP <b>{lv.vwap}</b>{' '}
                                  <b className={lv.aboveVwap ? 'up' : 'down'}>({lv.vwapDistPct > 0 ? '+' : ''}{lv.vwapDistPct}%)</b>
                                </span>
                              )}
                              {lv.amountYi != null && <span>额 <b>{lv.amountYi}亿</b></span>}
                              {c.cyq && <span>获利 <b>{c.cyq.winnerPct}%</b></span>}
                              {c.gene?.sealSuccessRate != null && <span>封成 <b>{c.gene.sealSuccessRate}%</b></span>}
                              {lv.yidongWarn && <span className="lb lb-high">{lv.yidongWarn}</span>}
                            </div>
                          )}

                          {!frozen && c.buy?.buy && (
                            <div className="v2-pick-buy" style={{ marginTop: 4 }}>
                              <b>买点</b> {c.buy.buy}
                              {(c.buy.position || c.buy.stop) && <span className="muted"> · {c.buy.position} {c.buy.stop}</span>}
                            </div>
                          )}

                          {(c.bullCase?.length > 0 || c.bearCase?.length > 0) && (
                            <div className="rv3-mini-bb" style={{ marginTop: 4 }}>
                              {c.bullCase?.[0] && <div className="rv3-bb-bull">🟢 {c.bullCase[0]}</div>}
                              {c.bearCase?.[0] && <div className="rv3-bb-bear">🔴 {c.bearCase[0]}</div>}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* 右侧联动区：我在收盘复盘 ⭐ 锁入的盯盘票 + 右轨主线 ETF 低吸 */}
              <div className="rv3-track-right">
                <div className="rv-sub-head">
                  <b>⭐ 我锁入的盯盘票（{lockedPicks.length} 只 · 联动收盘复盘）</b>
                </div>
                {lockedPicks.length === 0 ? (
                  <div className="muted" style={{ fontSize: 12, marginBottom: 10 }}>
                    在「收盘复盘」点 ☆ 锁入心仪标的，开盘后会自动出现在这里实时追踪 VWAP 买点。
                  </div>
                ) : (
                  <div className="rv3-right-list" style={{ marginBottom: 12 }}>
                    {lockedPicks.map((p) => {
                      const lv = p.live || {};
                      return (
                        <div key={p.code} className="rv3-right-card">
                          <div className="rv3-rc-top">
                            <span className="name-link" onClick={() => onOpenStock?.(p.code, p.name)}>
                              <b>{p.name}</b> <small className="muted">{p.code}</small>
                            </span>
                            <span className={pctCls(lv.pct)} style={{ fontWeight: 700, fontSize: 12 }}>
                              {fmtPrice(lv.price)} ({fmtPct(lv.pct)})
                            </span>
                            {lv.signal && (
                              <span className={`bt3-sig-pill tone-${lv.signal.tone}`} style={{ marginLeft: 'auto' }}>
                                {lv.signal.label}
                              </span>
                            )}
                          </div>
                          <div className="muted" style={{ fontSize: 11, marginTop: 4, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                            {lv.vwap != null && (
                              <span>VWAP {lv.vwap} <b className={lv.aboveVwap ? 'up' : 'down'}>{lv.aboveVwap ? '↑站稳' : '↓破位'}</b></span>
                            )}
                            {p.cyq && <span>获利盘 {p.cyq.winnerPct}%</span>}
                            {p.gene?.avgNextOpenPremium != null && <span>历次均溢 {p.gene.avgNextOpenPremium > 0 ? '+' : ''}{p.gene.avgNextOpenPremium}%</span>}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                <div className="rv-sub-head">
                  <b>🛡 右轨 · 主线 ETF 低吸替代</b>
                  <span className="muted" style={{ fontSize: 11 }}>分化期稳健武器</span>
                </div>
                <div className="rv3-right-list">
                  {rightEtfs.map((e) => (
                    <div key={e.code} className="rv3-right-card is-etf">
                      <div className="rv3-rc-top">
                        <span className="lb lb-green">{e.kind || '主线ETF'}</span>
                        <span className="name-link" onClick={() => onOpenStock?.(e.code, e.name)}>
                          <b>{e.name}</b> <small className="muted">{e.code}</small>
                        </span>
                        {e.price != null && <b style={{ marginLeft: 'auto', fontSize: 12 }}>{e.price}</b>}
                      </div>
                      <div className="muted" style={{ fontSize: 11.5, marginTop: 4 }}>{e.brief}</div>
                    </div>
                  ))}
                  {!rightEtfs.length && <div className="muted" style={{ fontSize: 12 }}>暂无右轨 ETF 数据</div>}
                </div>
              </div>
            </div>
          </div>

          {/* ④ 单行极简盘中体温条 */}
          {tick && (
            <div className="panel rv4-compact-panel">
              <div className="v2-kpi-row">
                <div className="v2-kpi">
                  <span className="k">涨停 / 跌停</span>
                  <span className="v"><b className="up">{tick.ztCount ?? 0}</b> : <b className={(tick.dtCount || 0) >= 10 ? 'down' : 'muted'}>{tick.dtCount ?? 0}</b></span>
                  <span className="s">炸板 {tick.zbCount ?? 0} ({tick.zhaRate != null ? `${Math.round(tick.zhaRate * 100)}%` : '-'})</span>
                </div>
                <div className="v2-kpi">
                  <span className="k">昨板溢价</span>
                  <span className={`v ${prem ? pctCls(prem.avg) : ''}`}>{prem ? `${prem.avg > 0 ? '+' : ''}${prem.avg}%` : '—'}</span>
                  <span className="s">{prem ? `红盘 ${prem.redRate}% · 中位 ${prem.median}%` : '待开盘'}</span>
                </div>
                <div className="v2-kpi">
                  <span className="k">空间高度</span>
                  <span className={`v ${(tick.maxLianban || 0) >= 5 ? 'up' : ''}`}>{tick.maxLianban || 0} 连板</span>
                  <span className="s">情绪 {tick.emotionScore ?? '—'}分 · {tick.cycleStage || '—'}</span>
                </div>
                <div className="v2-kpi">
                  <span className="k">涨跌家数</span>
                  <span className="v"><b className="up">{fmtInt(adv)}</b>/<b className="down">{fmtInt(decCnt)}</b></span>
                  <span className="s">{advPct != null ? `红盘 ${advPct}%` : '—'}{tick.arms != null ? ` · ARMS ${tick.arms.toFixed(2)}` : ''}</span>
                </div>
                <div className="v2-kpi">
                  <span className="k">两市量能 / 黄白</span>
                  <span className="v">{fmtAmount(tick.amount2m)}</span>
                  <span className="s">{ywDiff != null ? (ywDiff >= 0 ? `黄领 +${ywDiff}%` : `白抗 ${ywDiff}%`) : '—'}</span>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 2：📊 战绩与盘面闭环（分策略实盘回填 + 冲高兑现铁证 + 极端雷达 + 13档分布） */}
      {/* ===================================================================== */}
      {activeTab === 'stats' && (
        <div className="rv4-stack">
          {/* 1. 9:25 作战单实盘回填记分卡（当日收盘 vs T+1最高冲高 vs T+1收盘） */}
          <div className="panel rv4-compact-panel">
            <div className="rv3-sec-head">
              <b>🏆 9:25 作战单实盘回填战绩（{battle?.archived?.count || 0} 份定稿 · {battle?.stat?.count || 0} 笔回填）</b>
              {battle?.stat && (
                <span className="page-tag">
                  胜率 <b className={battle.stat.winRate >= 50 ? 'up' : 'down'}>{battle.stat.winRate}%</b> ·
                  T+1冲高均 <b className="up">+{battle.stat.avgHighRet1}%</b> vs T+1收盘均 <b className={pctCls(battle.stat.avgCloseRet1)}>{battle.stat.avgCloseRet1}%</b>
                </span>
              )}
            </div>

            {battle?.stat && (
              <div className="rv3-sc-verify">
                💡 <b>实盘交割铁证：</b>近 {battle.stat.days} 个交易日 9:25 开盘买 → 当日收盘均值 <b className={pctCls(battle.stat.avgDayRet)}>{battle.stat.avgDayRet}%</b>，次日最高冲高均值 <b className="up">+{battle.stat.avgHighRet1}%</b>，拿到次日收盘均值 <b className={pctCls(battle.stat.avgCloseRet1)}>{battle.stat.avgCloseRet1}%</b> → <b>9:35 等 VWAP 承接买 + 次日冲高主动兑现</b> 收益差距超 3.5 个点！
              </div>
            )}

            {battle?.byType && Object.keys(battle.byType).length > 0 && (
              <div className="usd-table-wrap">
                <table className="tbl compact">
                  <thead>
                    <tr><th>情绪类型</th><th>回填笔数</th><th>胜率</th><th>当日收盘均</th><th>T+1冲高均</th><th>T+1收盘均</th><th>近5笔均</th></tr>
                  </thead>
                  <tbody>
                    {Object.entries(battle.byType).map(([k, v]) => (
                      <tr key={k}>
                        <td className="name">{k}</td>
                        <td>{v.stat?.count || 0}</td>
                        <td className={v.stat?.winRate >= 50 ? 'up bold' : 'down'}>{v.stat ? `${v.stat.winRate}%` : '—'}</td>
                        <td className={pctCls(v.stat?.avgDayRet)}>{v.stat?.avgDayRet != null ? `${v.stat.avgDayRet > 0 ? '+' : ''}${v.stat.avgDayRet}%` : '—'}</td>
                        <td className="up bold">{v.stat?.avgHighRet1 != null ? `+${v.stat.avgHighRet1}%` : '—'}</td>
                        <td className={pctCls(v.stat?.avgCloseRet1)}>{v.stat?.avgCloseRet1 != null ? `${v.stat.avgCloseRet1 > 0 ? '+' : ''}${v.stat.avgCloseRet1}%` : '—'}</td>
                        <td className={pctCls(v.stat?.recentAvg)}>{v.stat?.recentAvg != null ? `${v.stat.recentAvg > 0 ? '+' : ''}${v.stat.recentAvg}%` : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {battle?.rows?.length > 0 && (
              <div style={{ marginTop: 10 }}>
                <div className="muted" style={{ fontSize: 11.5, marginBottom: 4 }}>最近 10 笔定稿交割明细：</div>
                <div className="usd-table-wrap">
                  <table className="tbl compact">
                    <thead><tr><th>日期</th><th>标的</th><th>类型</th><th>T+1冲高</th><th>交割收益</th></tr></thead>
                    <tbody>
                      {battle.rows.slice(-10).reverse().map((r, i) => (
                        <tr key={`${r.day}-${r.code}-${i}`}>
                          <td className="muted">{r.day}</td>
                          <td className="name">
                            <span className="name-link" onClick={() => onOpenStock?.(r.code, r.name)}>{r.name} <small className="muted">{r.code}</small></span>
                          </td>
                          <td className="muted">{r.emotionType || '—'}</td>
                          <td className={pctCls(r.highRet1)}>{r.highRet1 != null ? `${r.highRet1 > 0 ? '+' : ''}${r.highRet1}%` : '—'}</td>
                          <td className={pctCls(r.nextRet)} style={{ fontWeight: 700 }}>{r.nextRet != null ? `${r.nextRet > 0 ? '+' : ''}${r.nextRet}%` : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>

          {/* 2. 盘中极端雷达（大面榜 vs 大长腿）+ 分时轨迹 + 13 档分布 */}
          {tick && (
            <div className="panel rv4-compact-panel">
              <div className="rv3-sec-head">
                <b>🌡 盘中极端雷达 & 分时情绪轨迹</b>
              </div>

              {tick.extremeRadar && (
                <div className="emo-substrip" style={{ marginBottom: 8 }}>
                  <div className="emo-subbox">
                    <div className="emo-subbox-title">
                      <span>🍜 大面榜</span>
                      <span className={tick.extremeRadar.noodleCount >= 12 ? 'down' : 'muted'}>共 {tick.extremeRadar.noodleCount} 家</span>
                    </div>
                    {(tick.extremeRadar.bigNoodles || []).length > 0 ? (
                      <div className="emo-prem-row" style={{ flexWrap: 'wrap', gap: 5 }}>
                        {tick.extremeRadar.bigNoodles.map((n) => (
                          <button key={n.code} className="emo-stock-btn" onClick={() => onOpenStock?.(n.code, n.name)}>
                            <span className="down" style={{ fontSize: 10 }}>{n.tag}</span> {n.name} <b className="down">{n.drawdown}%</b>
                          </button>
                        ))}
                      </div>
                    ) : <div className="muted" style={{ fontSize: 11 }}>暂无极端大面</div>}
                  </div>
                  <div className="emo-subbox">
                    <div className="emo-subbox-title">
                      <span>🚀 大长腿 / 翘板</span>
                      <span className={tick.extremeRadar.legCount >= 5 ? 'up' : 'muted'}>共 {tick.extremeRadar.legCount} 家</span>
                    </div>
                    {(tick.extremeRadar.bigLegs || []).length > 0 ? (
                      <div className="emo-prem-row" style={{ flexWrap: 'wrap', gap: 5 }}>
                        {tick.extremeRadar.bigLegs.map((l) => (
                          <button key={l.code} className="emo-stock-btn" onClick={() => onOpenStock?.(l.code, l.name)}>
                            <span className="up" style={{ fontSize: 10 }}>{l.tag}</span> {l.name} <b className="up">+{l.rebound}%</b>
                          </button>
                        ))}
                      </div>
                    ) : <div className="muted" style={{ fontSize: 11 }}>暂无深水大长腿</div>}
                  </div>
                </div>
              )}

              {snaps.length > 0 && (
                <div className="emo-intraday-strip" style={{ marginBottom: 8 }}>
                  <div className="emo-intraday-head">
                    <span>⏱ 分时情绪节点轨迹</span>
                    <span>{snaps[snaps.length - 1]?.change || ''}</span>
                  </div>
                  <div className="emo-intraday-nodes">
                    {snaps.map((s) => (
                      <div key={s.slot} className="emo-node">
                        <div className="emo-node-hm"><span>{s.hm}</span><small>{s.phase}</small></div>
                        <div><b className={s.env?.total >= 50 ? 'up' : s.env?.total < 30 ? 'down' : ''}>{s.env?.total ?? '—'}分</b> · {s.cycle?.stage || '—'}</div>
                        <div className="muted" style={{ fontSize: 10 }}>涨停 {s.emotion?.ztCount ?? '—'} · 溢价 {s.premium?.avg != null ? `${s.premium.avg > 0 ? '+' : ''}${s.premium.avg}%` : '—'}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {tick.dist13?.length > 0 && (() => {
                const max = Math.max(1, ...tick.dist13.map((x) => x.count));
                const deepDown = tick.dist13.slice(0, 3).reduce((s, x) => s + x.count, 0);
                const bigUp = tick.dist13.slice(10, 13).reduce((s, x) => s + x.count, 0);
                return (
                  <div className="emo-hist-box">
                    <div className="emo-hist-head">
                      <span>📊 13 档涨跌分布</span>
                      <span>大跌≥5% <b className="down">{deepDown}</b> · 大涨≥5% <b className="up">{bigUp}</b></span>
                    </div>
                    <div className="emo-hist">
                      {tick.dist13.map((b) => {
                        const hPx = b.count > 0 ? Math.max(4, Math.round((b.count / max) * 48)) : 2;
                        const isDown = b.label.startsWith('跌') || b.label === '微跌';
                        const isUp = b.label.startsWith('涨') || b.label === '微涨';
                        return (
                          <div className="emo-hist-col" key={b.label} title={`${b.label}：${b.count} 家`}>
                            <span className={`emo-hist-cnt ${isUp ? 'up' : isDown ? 'down' : 'muted'}`}>{b.count}</span>
                            <div className={`emo-hist-bar ${isUp ? 'is-up' : isDown ? 'is-down' : 'is-flat'}`} style={{ height: `${hPx}px` }} />
                            <span className="emo-hist-lbl">{HIST_SHORT[b.label] || b.label}</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })()}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
