// 🎯 竞价雷达 v2（极简高信噪比：3秒看结论/方向/精选票 → 一进二星级置顶 + 战法隐藏空组 → 8列精简候选表 + 真实盈亏验证）
import { useEffect, useMemo, useState, useRef } from 'react';
import { fmtPct, pctCls, fmtAmount } from '../lib/format.js';
import { api } from '../lib/api.js';
import { devTag, ydTitle } from '../lib/yidong.js';

// 证监会大类冗长行业名精简映射（悬停仍显示全称）
const DIR_SHORT_MAP = {
  '计算机、通信和其他电子设备制造业': '电子/通信硬件',
  '软件和信息技术服务业': '软件/IT服务',
  '电气机械和器材制造业': '电气设备',
  '化学原料和化学制品制造业': '化工制品',
  '通用设备制造业': '通用设备',
  '专用设备制造业': '专用设备',
  '汽车制造业': '汽车制造',
  '金属制品业': '金属制品',
  '医药制造业': '医药制造',
  '互联网和相关服务': '互联网服务',
  '仪器仪表制造业': '仪器仪表',
  '有色金属冶炼和压延加工业': '有色金属',
  '铁路、船舶、航空航天和其他运输设备制造业': '军工/交运设备',
  '黑色金属冶炼和压延加工业': '钢铁冶炼',
  '电力、热力生产和供应业': '电力热力',
  '非金属矿物制品业': '建材/非金属',
  '橡胶和塑料制品业': '橡塑制品',
};

function shortDir(name) {
  if (!name) return '—';
  const s = String(name).trim();
  if (DIR_SHORT_MAP[s]) return DIR_SHORT_MAP[s];
  if (s.length > 8) return s.replace(/(制造业|及其.*|和相关服务|业)$/, '').slice(0, 8);
  return s;
}

function auctionTimeline() {
  const now = new Date();
  const bj = new Date(now.getTime() + (now.getTimezoneOffset() + 480) * 60000);
  const mins = bj.getHours() * 60 + bj.getMinutes();
  const nodes = [
    { t: '9:15', key: '虚拟匹配', tip: '可撤单，仅观察不下结论' },
    { t: '9:20', key: '真实博弈', tip: '不可撤单，看量能持续抢筹' },
    { t: '9:25', key: '竞价定稿', tip: '最终开盘价锁定，按结论执行' },
    { t: '9:30', key: '开盘验证', tip: '高开高走确认，回落则放弃' },
  ];
  let idx = -1;
  if (mins >= 555 && mins < 560) idx = 0;
  else if (mins >= 560 && mins < 565) idx = 1;
  else if (mins >= 565 && mins < 570) idx = 2;
  else if (mins >= 570 && mins < 575) idx = 3;
  return { nodes, idx };
}

function AuctionCountdown() {
  const [, setTick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setTick((x) => x + 1), 1000);
    return () => clearInterval(t);
  }, []);
  const now = new Date();
  const bj = new Date(now.getTime() + (now.getTimezoneOffset() + 480) * 60000);
  const mins = bj.getHours() * 60 + bj.getMinutes() + bj.getSeconds() / 60;
  if (mins < 555 || mins >= 565) return null;
  const left = 565 - mins;
  const mm = Math.floor(left);
  const ss = Math.round((left - mm) * 60);
  return (
    <span className="auc-countdown">⏱ 距9:25定稿 {mm}:{String(ss).padStart(2, '0')}</span>
  );
}

function notify(title, body) {
  try {
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') new Notification(title, { body });
  } catch { /* ignore */ }
}

export default function AuctionPage({ onWatch, onOpenStock }) {
  const [data, setData] = useState({ mode: 'preview', rows: [], directions: [], note: '' });
  const [selDir, setSelDir] = useState(null);
  const [viewDate, setViewDate] = useState('');
  const [dates, setDates] = useState([]);
  const [only12, setOnly12] = useState(false);
  const [highProb, setHighProb] = useState(true);
  const [expanded, setExpanded] = useState(false);
  const [showAllYje, setShowAllYje] = useState(false);
  const [aucSection, setAucSection] = useState('core'); // core | table | extra
  const prevMode = useRef(null);
  const [yje, setYje] = useState(null);

  useEffect(() => {
    api('auctionDates').then((d) => Array.isArray(d) && setDates(d)).catch(() => {});
  }, []);

  useEffect(() => {
    let stop = false;
    const loadYje = () => api(viewDate ? 'yijiner?day=' + viewDate : 'yijiner')
      .then((x) => { if (!stop && x && !x.error) setYje(x); })
      .catch(() => {});
    loadYje();
    if (viewDate) return () => { stop = true; };
    const ty = setInterval(loadYje, 30_000);
    return () => { stop = true; clearInterval(ty); };
  }, [viewDate]);

  useEffect(() => {
    let stop = false;
    const load = async () => {
      try {
        const d = await api(viewDate ? 'auction?date=' + viewDate : 'auction');
        if (!stop && d && d.mode) {
          if (prevMode.current === 'auction' && d.mode === 'auction_end') {
            const top = (d.rows || []).slice(0, 3).map((x) => `${x.name}(${shortDir(x.direction)})`).join('、');
            const dir = d.directions?.[0];
            notify('📢 竞价 Top3 定稿', `${top}${dir ? ` · 主攻：${shortDir(dir.direction)}` : ''}`);
          }
          prevMode.current = d.mode;
          setData(d);
        }
      } catch { /* keep old */ }
    };
    load();
    if (viewDate) return () => { stop = true; };
    const t = setInterval(load, 10_000);
    return () => { stop = true; clearInterval(t); };
  }, [viewDate]);

  const inAuction = data.mode === 'auction';
  const showClose = data.mode !== 'preview';
  const tl = auctionTimeline();

  // 用 rows 建立 code -> 行情映射，方便在精选卡和一进二里直接显示实时/收盘验证
  const rowByCode = useMemo(() => {
    const m = new Map();
    for (const r of data.rows || []) m.set(r.code, r);
    return m;
  }, [data.rows]);

  const getRealClose = (code, fallbackRow) => {
    const r = fallbackRow || rowByCode.get(code);
    if (!r) return { closePct: null, delta: null };
    const closePct = r.closePct != null ? Number(r.closePct) : (r.openPct != null ? Number(r.openPct) : null);
    const delta = r.correct != null
      ? Number(r.correct)
      : (closePct != null && r.gap != null ? +(closePct - Number(r.gap)).toFixed(2) : null);
    return { closePct, delta };
  };

  // 分离「通过排雷的可看精选票」与「已排雷/划叉避坑票」
  const cleanPicks = (data.verdict?.picks || []).filter((p) => !p.cross);
  const crossedPicks = [
    ...(data.verdict?.picks || []).filter((p) => p.cross),
    ...(data.verdict?.defused || []),
  ];
  const cleanWts = (data.verdict?.weakToStrong || []).filter((w) => !w.cross);

  // 一进二按星级优先排序（⭐⭐强爆量 > ⭐量比达标 > 高开带内），默认只展示星级达标票
  const sortedYje = useMemo(() => {
    const list = [...(yje?.candidates || [])];
    const rank = (c) => (c.priority?.startsWith('⭐⭐') ? 0 : c.priority?.startsWith('⭐') ? 1 : c.inBand ? 2 : 3);
    list.sort((a, b) => rank(a) - rank(b) || (b.volRatio || 0) - (a.volRatio || 0));
    return list;
  }, [yje]);
  const starYje = sortedYje.filter((c) => c.priority?.startsWith('⭐'));
  const displayYje = showAllYje || starYje.length === 0 ? sortedYje : starYje;

  // 候选总表过滤
  let rows = data.rows || [];
  if (selDir) {
    rows = rows.filter((r) => r.direction === selDir);
    rows = [...rows].sort((a, b) => (b.lianban || 0) - (a.lianban || 0) || (b.openTurnoverPct || 0) - (a.openTurnoverPct || 0));
  }
  if (only12) rows = rows.filter((r) => r.lianban === 1);
  if (highProb) {
    rows = rows.filter((s) => (s.openTurnoverPct == null || s.openTurnoverPct >= 0.8) && (s.score || 0) >= 60 && s.gap != null && s.gap >= 1.5 && s.gap < 7);
    if (!selDir) rows = [...rows].sort((a, b) => (b.openTurnoverPct || 0) - (a.openTurnoverPct || 0) || (b.score || 0) - (a.score || 0));
  }
  const displayRows = expanded ? rows : rows.slice(0, 15);

  const verdict = data.verdict;
  const actBorder = verdict?.act === '可出手' ? 'var(--up)' : verdict?.act === '观望' ? 'var(--down)' : 'var(--accent)';

  return (
    <div className="page auc-page">
      {/* 极简页头 + 存档切换 + 竞价时间灯 */}
      <div className="auc-head-row">
        <h2 className="page-title" style={{ margin: 0 }}>
          竞价雷达
          <span className={`page-tag ${inAuction ? 'tag-hot' : ''}`}>
            {inAuction
              ? '9:15-9:25 实时'
              : data.date
                ? `9:25 快照 ${data.date.slice(4, 6)}/${data.date.slice(6, 8)}${data.fallbackFromMissingToday ? '(近档)' : ''}`
                : '预演'}
          </span>
          <AuctionCountdown />
        </h2>
        <div className="auc-head-right">
          {tl.idx >= 0 && (
            <div className="auc-tl-mini">
              {tl.nodes.map((nd, i) => (
                <span key={nd.t} className={`auc-tl-dot ${i === tl.idx ? 'is-now' : ''}`} title={nd.tip}>
                  {nd.t} {nd.key}
                </span>
              ))}
            </div>
          )}
          {dates.length > 0 && (
            <select className="date-select" value={viewDate} onChange={(e) => { setViewDate(e.target.value); setSelDir(null); }}>
              <option value="">最新竞价</option>
              {dates.map((d) => <option key={d} value={d}>存档 {d.slice(4, 6)}/{d.slice(6, 8)}</option>)}
            </select>
          )}
        </div>
      </div>

      {/* ① 核心结论一屏卡：能不能出手 + 量能 + 2大主线 + 干净精选票（排雷票自动折叠） */}
      {verdict?.ok ? (
        <div className="panel auc-hero" style={{ borderColor: actBorder }}>
          <div className="auc-hero-top">
            <span className={`av-act ${verdict.act}`} style={{ fontSize: 18 }}>{verdict.actLabel}</span>
            <div className="auc-hero-kpis">
              <span className={`auc-kpi-chip eng-${verdict.energy?.label}`}>
                量能 <b>{verdict.energy?.label}{verdict.energy?.ratio != null ? ` ${verdict.energy.ratio}x` : ''}</b>
                <small> ({fmtAmount(verdict.energy?.total)})</small>
              </span>
              {(verdict.topDirs || []).slice(0, 2).map((d, i) => (
                <button
                  key={d.direction}
                  type="button"
                  className={`auc-kpi-chip is-dir ${i === 0 ? 'is-top1' : ''}`}
                  title={d.direction}
                  onClick={() => { setSelDir(d.direction); setHighProb(false); setAucSection('table'); }}
                >
                  {i === 0 ? '🥇' : '🥈'} <b>{shortDir(d.direction)}</b>
                  <small>{d.count}只 · 均+{d.avgGap}%</small>
                </button>
              ))}
            </div>
            <span className="muted" style={{ fontSize: 11, marginLeft: 'auto' }}>
              {data.frozen || verdict.frozenAt ? '🔒 9:25定稿' : inAuction ? '实时刷新' : '预演'}
            </span>
          </div>

          <div className="auc-hero-reasons">
            {(verdict.reasons || []).slice(0, 3).map((r, i) => <span key={i}>• {r}</span>)}
          </div>

          {/* 只展示通过排雷的干净精选票 */}
          {cleanPicks.length > 0 && (
            <div className="auc-picks-wrap">
              <div className="auc-sub-lbl">
                <b>⭐ 竞价精选（已通过排雷 · {cleanPicks.length} 只）</b>
                {cleanWts.length > 0 && (
                  <span className="auc-wts-inline">
                    弱转强：
                    {cleanWts.map((w) => (
                      <button key={w.code} type="button" className="mini" onClick={() => onOpenStock(w.code, w.name)}>
                        {w.name} <b className={pctCls(w.gap)}>{fmtPct(w.gap)}</b>
                      </button>
                    ))}
                  </span>
                )}
              </div>
              <div className="auc-pick-grid">
                {cleanPicks.map((p, i) => {
                  const rc = showClose ? getRealClose(p.code) : { closePct: null, delta: null };
                  const cleanReasons = (p.reasons || []).filter((r) => !r.startsWith('✗')).slice(0, 2);
                  return (
                    <div key={p.code} className={`auc-pick-card ${i === 0 ? 'is-lead' : ''}`}>
                      <div className="auc-pc-top">
                        <span className="name-link auc-pc-name" onClick={() => onOpenStock(p.code, p.name)}>
                          {i === 0 ? '⭐ ' : ''}<b>{p.name}</b>
                        </span>
                        <b className={`auc-pc-gap ${pctCls(p.gap)}`}>{fmtPct(p.gap)}</b>
                        {rc.closePct != null && (
                          <span className={`auc-pc-res ${pctCls(rc.delta)}`} title="今日收盘/实时涨幅（竞价买入盈亏）">
                            → 收 {fmtPct(rc.closePct)}
                          </span>
                        )}
                      </div>
                      <div className="auc-pc-meta" title={p.direction || ''}>
                        <span>{shortDir(p.direction)}</span>
                        {p.lianban ? <span>· {p.lianban}板</span> : null}
                        <span>· 额 {fmtAmount(p.amount)}</span>
                        {p.openTurnoverPct != null && (
                          <span className={p.openTurnoverPct >= 0.8 ? 'up bold' : ''}>· 换手 {p.openTurnoverPct}%</span>
                        )}
                      </div>
                      {cleanReasons.length > 0 && (
                        <div className="auc-pc-tags">
                          {cleanReasons.map((r, j) => <span key={j}>{r}</span>)}
                        </div>
                      )}
                      <div className="auc-pc-actions">
                        <button type="button" className="mini" onClick={() => onOpenStock(p.code, p.name)}>K线</button>
                        <button type="button" className="mini" onClick={() => onWatch(p.code, p.name)}>+自选</button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* 排雷/划叉票全部干净折叠，不再与精选票抢第一屏 */}
          {crossedPicks.length > 0 && (
            <details className="auc-defused-fold">
              <summary>
                🧨 已排雷避坑（{crossedPicks.length} 只：高开但承接不足或板块不成立，建议不接 · 点开查看）
              </summary>
              <div className="auc-defused-list">
                {crossedPicks.map((p) => (
                  <div key={p.code} className="auc-def-row">
                    <span className="down bold">✗</span>
                    <span className="name-link" onClick={() => onOpenStock(p.code, p.name)}><b>{p.name}</b></span>
                    <span className={pctCls(p.gap)}>{fmtPct(p.gap)}</span>
                    <span className="muted">换手 {p.openTurnoverPct ?? '—'}%</span>
                    <span className="down" style={{ marginLeft: 'auto', fontSize: 11 }}>
                      {(p.risks?.[0]) || (p.reasons || []).find((r) => r.startsWith('✗')) || '形态不成立'}
                    </span>
                  </div>
                ))}
              </div>
            </details>
          )}
        </div>
      ) : (
        <div className="panel" style={{ marginBottom: 10 }}>
          <div className="empty">竞价结论生成中（9:15-9:25 实时产出「能不能出手 + 主线 + 精选票」）</div>
        </div>
      )}

      {/* ② 精简 3 分区 Tab */}
      <div className="sub-nav-bar" style={{ marginBottom: 10 }}>
        {[
          ['core', `🎯 一进二与战法 (${starYje.length || sortedYje.length})`],
          ['table', `📊 方向与候选表 (${(data.rows || []).length})`],
          ['extra', '🧪 回测与开源策略'],
        ].map(([k, label]) => (
          <button key={k} type="button" className={`sub-nav-btn ${aucSection === k ? 'active' : ''}`} onClick={() => setAucSection(k)}>
            {label}
          </button>
        ))}
      </div>

      {/* ===== TAB 1：一进二（星级置顶） + 竞价战法（自动隐藏空组） ===== */}
      {aucSection === 'core' && (
        <div className="auc-tab-body">
          {yje && sortedYje.length > 0 && (
            <div className="panel">
              <div className="auc-sec-head">
                <div>
                  <h3 style={{ margin: 0, display: 'inline' }}>🚀 一进二竞价专项</h3>
                  <span className="page-tag" style={{ marginLeft: 8 }}>
                    {yje.day?.slice(4, 6)}/{yje.day?.slice(6, 8)} · 达标 {starYje.length} 只 / 共 {sortedYje.length} 只 · {yje.emotion || '—'}
                  </span>
                </div>
                {sortedYje.length > starYje.length && starYje.length > 0 && (
                  <button type="button" className="mini" onClick={() => setShowAllYje((v) => !v)}>
                    {showAllYje ? `只看星级达标 (${starYje.length})` : `展开全部 (${sortedYje.length})`}
                  </button>
                )}
              </div>
              <div className="usd-table-wrap">
                <table className="tbl compact">
                  <thead>
                    <tr>
                      <th>判定</th>
                      <th>股票</th>
                      <th>竞价高开</th>
                      <th>爆量比</th>
                      <th>竞价额</th>
                      {showClose && <th>今日实绩</th>}
                      <th>题材/原因</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {displayYje.map((c) => {
                      const rc = showClose ? getRealClose(c.code) : { closePct: null, delta: null };
                      return (
                        <tr key={c.code} className={c.priority?.startsWith('⭐⭐') ? 'row-up' : ''}>
                          <td style={{ whiteSpace: 'nowrap' }}>
                            <span className={`lb ${c.priority?.startsWith('⭐') ? 'lb-high' : c.inBand ? 'lb-warn' : ''}`}>
                              {c.priority}
                            </span>
                          </td>
                          <td className="name">
                            <span className="name-link" onClick={() => onOpenStock(c.code, c.name)}>
                              <b>{c.name}</b><small> {c.code}</small>
                            </span>
                          </td>
                          <td className={`bold ${pctCls(c.gap)}`}>{fmtPct(c.gap)}</td>
                          <td className={(c.volRatio ?? 0) >= 8 ? 'up bold' : (c.volRatio ?? 0) >= 5 ? 'up' : 'muted'}>
                            {c.volRatio != null ? `${c.volRatio}%` : '—'}
                          </td>
                          <td className="muted">{c.amountYi != null ? `${c.amountYi}亿` : '—'}</td>
                          {showClose && (
                            <td className={pctCls(rc.closePct)} style={{ fontWeight: 700, whiteSpace: 'nowrap' }}>
                              {rc.closePct != null ? (
                                <>
                                  {fmtPct(rc.closePct)}
                                  {rc.delta != null && <small className="muted"> ({rc.delta >= 0 ? '+' : ''}{rc.delta}%)</small>}
                                </>
                              ) : '—'}
                            </td>
                          )}
                          <td className="muted" style={{ fontSize: 11.5 }}>{(c.reason || c.tags || '—').slice(0, 26)}</td>
                          <td><button type="button" className="mini" onClick={() => onWatch(c.code, c.name)}>+自选</button></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* 竞价战法分组：仅渲染有股票的非空组，自动把划叉票折叠 */}
          {data.strategies?.groups && (() => {
            const g = data.strategies.groups;
            const nonEmpty = [
              { ...g.qiangchou, stocks: g.qiangchou?.stocks || [] },
              { ...g.ruanzhuanqiang, stocks: g.ruanzhuanqiang?.stocks || [] },
              { ...g.oneWord, stocks: [...(g.oneWord?.open || []), ...(g.oneWord?.dead || [])] },
              { ...g.weakExpect, stocks: g.weakExpect?.stocks || [] },
            ].filter((grp) => grp.stocks.length > 0);

            if (!nonEmpty.length) return null;
            return (
              <div className="panel">
                <div className="auc-sec-head">
                  <h3 style={{ margin: 0 }}>⚡ 竞价战法分组<span className="page-tag" style={{ marginLeft: 8 }}>仅展示有票分组 · 同板块只留龙一</span></h3>
                </div>
                <div className="auc-strat-list">
                  {nonEmpty.map((grp) => {
                    const clean = grp.stocks.filter((s) => !s.veto?.cross);
                    const vetoed = grp.stocks.filter((s) => s.veto?.cross);
                    return (
                      <div key={grp.key} className={`auc-strat-box tone-${grp.tone}`}>
                        <div className="auc-sb-head">
                          <b>{grp.name}</b>
                          <span className="muted">{grp.action}</span>
                          <span className="page-tag" style={{ marginLeft: 'auto' }}>
                            可用 {clean.length} 只{vetoed.length ? ` · 避坑 ${vetoed.length} 只` : ''}
                          </span>
                        </div>
                        {clean.length > 0 ? (
                          <div className="usd-table-wrap">
                            <table className="tbl compact">
                              <thead>
                                <tr><th>股票</th><th>高开</th><th>换手</th><th>金额</th><th>方向</th>{showClose && <th>今日收盘</th>}<th>亮点</th><th></th></tr>
                              </thead>
                              <tbody>
                                {clean.map((s) => {
                                  const rc = showClose ? getRealClose(s.code) : { closePct: null };
                                  return (
                                    <tr key={s.code}>
                                      <td className="name">
                                        <span className="name-link" onClick={() => onOpenStock(s.code, s.name)}><b>{s.name}</b></span>
                                        {s.isLeader && <em className="lb lb-high" style={{ marginLeft: 4, fontSize: 10 }}>龙一</em>}
                                        {s.lianban ? <small className="muted" style={{ marginLeft: 4 }}>{s.lianban}板</small> : null}
                                      </td>
                                      <td className={`bold ${pctCls(s.gap)}`}>{fmtPct(s.gap)}</td>
                                      <td className={(s.openTurnoverPct ?? 0) >= 0.8 ? 'up bold' : 'muted'}>
                                        {s.openTurnoverPct != null ? `${s.openTurnoverPct}%` : '—'}
                                      </td>
                                      <td className="muted">{s.amountYi != null ? `${s.amountYi}亿` : '—'}</td>
                                      <td className="muted" title={s.direction || ''}>{shortDir(s.direction)}</td>
                                      {showClose && (
                                        <td className={pctCls(rc.closePct)} style={{ fontWeight: 700 }}>
                                          {rc.closePct != null ? fmtPct(rc.closePct) : '—'}
                                        </td>
                                      )}
                                      <td className="muted" style={{ fontSize: 11 }}>
                                        {(s.reasons || []).filter((r) => !r.startsWith('✗')).slice(0, 2).join(' · ')}
                                      </td>
                                      <td><button type="button" className="mini" onClick={() => onWatch(s.code, s.name)}>+自选</button></td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        ) : (
                          <div className="muted" style={{ fontSize: 11.5 }}>本组个股均未通过排雷（已移至下方避坑）</div>
                        )}
                        {vetoed.length > 0 && (
                          <details style={{ marginTop: 4, fontSize: 11.5, color: 'var(--muted)' }}>
                            <summary style={{ cursor: 'pointer' }}>已划叉 {vetoed.length} 只：{vetoed.map((x) => x.name).join('、')}</summary>
                            <div className="auc-defused-list" style={{ marginTop: 4 }}>
                              {vetoed.map((s) => (
                                <div key={s.code} className="auc-def-row">
                                  <span className="down">✗</span>
                                  <span className="name-link" onClick={() => onOpenStock(s.code, s.name)}>{s.name}</span>
                                  <span className={pctCls(s.gap)}>{fmtPct(s.gap)}</span>
                                  <span className="down" style={{ marginLeft: 'auto', fontSize: 11 }}>
                                    {(s.reasons || []).find((r) => r.startsWith('✗')) || '板块/承接不成立'}
                                  </span>
                                </div>
                              ))}
                            </div>
                          </details>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {/* ===== TAB 2：方向强弱 + 精简 8 列候选总表 ===== */}
      {aucSection === 'table' && (
        <div className="auc-tab-body">
          {/* 紧凑方向强弱条 */}
          {(data.directions || []).length > 0 && (
            <div className="panel">
              <div className="auc-sec-head">
                <h3 style={{ margin: 0 }}>🧭 方向强弱<span className="page-tag" style={{ marginLeft: 8 }}>点方向筛选该板块龙头</span></h3>
                {selDir && <button type="button" className="mini" onClick={() => setSelDir(null)}>清除筛选 ({shortDir(selDir)})</button>}
              </div>
              <div className="auc-dir-grid">
                {(data.directions || []).slice(0, 8).map((d, i) => (
                  <button
                    key={d.direction}
                    type="button"
                    className={`auc-dir-card ${selDir === d.direction ? 'is-sel' : ''}`}
                    title={d.direction}
                    onClick={() => setSelDir(selDir === d.direction ? null : d.direction)}
                  >
                    <div className="auc-dc-top">
                      <b>{i === 0 ? '🥇 ' : ''}{shortDir(d.direction)}</b>
                      <span className="up bold">{d.count}只</span>
                    </div>
                    <div className="muted" style={{ fontSize: 11 }}>
                      均+{d.avgGap}% · {(d.amount / 1e8).toFixed(1)}亿 · 领涨 {d.top}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* 20cm/30cm 弹性龙头（如有） */}
          {(data.crossBoard || []).length > 0 && (
            <div className="panel">
              <h3 style={{ margin: '0 0 8px' }}>⚡ 同题材 20cm/30cm 弹性龙头（9:25口径）</h3>
              <div className="auc-dir-grid">
                {(data.crossBoard || []).flatMap((x) => (x.leaders || []).map((l) => ({ ...l, dir: x.direction }))).slice(0, 6).map((l) => (
                  <button key={l.code} type="button" className="auc-dir-card" onClick={() => onOpenStock(l.code, l.name)}>
                    <div className="auc-dc-top">
                      <b>{l.name}</b>
                      <span className={`bold ${pctCls(l.pct)}`}>{fmtPct(l.pct)}</span>
                    </div>
                    <div className="muted" style={{ fontSize: 11 }}>
                      <em className="lb lb-high" style={{ marginRight: 4, fontSize: 10 }}>{l.board}</em>
                      {shortDir(l.dir)}{l.amountYi != null ? ` · ${l.amountYi}亿` : ''}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* 8 列清爽候选总表 */}
          <div className="panel">
            <div className="auc-table-bar">
              <label className="auc-chk">
                <input type="checkbox" checked={highProb} onChange={(e) => setHighProb(e.target.checked)} />
                <span>🎯 高概率优选（换手≥0.8% · 高开1.5~7%）</span>
              </label>
              <label className="auc-chk">
                <input type="checkbox" checked={only12} onChange={(e) => setOnly12(e.target.checked)} />
                <span>仅昨日首板</span>
              </label>
              <span className="muted" style={{ fontSize: 11.5, marginLeft: 'auto' }}>
                共 {rows.length} 只{!expanded && rows.length > 15 ? ' · 显示前 15' : ''}
              </span>
              {rows.length > 15 && (
                <button type="button" className="mini" onClick={() => setExpanded((v) => !v)}>
                  {expanded ? '收起' : `展开全部 (${rows.length})`}
                </button>
              )}
            </div>

            <div className="usd-table-wrap">
              <table className="tbl compact">
                <thead>
                  <tr>
                    <th>评分</th>
                    <th>股票</th>
                    <th>方向 / 连板</th>
                    <th>{data.mode === 'preview' ? '昨涨(预演)' : '竞价高开'}</th>
                    <th>竞价额 / 换手</th>
                    {showClose && <th>收盘 & 竞价盈亏</th>}
                    <th>核心亮点</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {displayRows.length === 0 ? (
                    <tr><td colSpan={showClose ? 8 : 7} className="empty">当前筛选下暂无候选（可取消「高概率优选」查看全量）</td></tr>
                  ) : displayRows.map((s) => {
                    const rc = showClose ? getRealClose(s.code, s) : { closePct: null, delta: null };
                    const ot = s.openTurnoverPct != null
                      ? s.openTurnoverPct
                      : (Number.isFinite(s.amount) && s.floatCap > 0 ? +((s.amount / s.floatCap) * 100).toFixed(2) : null);
                    const dv = devTag(s);
                    const cleanReasons = (s.reasons || []).filter((r) => !r.includes('弱于昨日实体')).slice(0, 2);
                    return (
                      <tr key={s.code}>
                        <td><span className={`lb ${s.score >= 70 ? 'lb-high' : ''}`}>{s.score}</span></td>
                        <td className="name">
                          <span className="name-link" onClick={() => onOpenStock(s.code, s.name)}>
                            <b>{s.name}</b><small> {s.code}</small>
                          </span>
                          {s.lhb && <span className="lhb-badge" title="昨日上龙虎榜">🐉</span>}
                          {dv && <em className={'yd-badge ' + dv.cls} title={ydTitle(s)}>⚠{dv.text}</em>}
                        </td>
                        <td style={{ whiteSpace: 'nowrap' }} title={s.direction || ''}>
                          <span className="dir-tag">{shortDir(s.direction)}</span>
                          {s.lianban ? <small className="muted" style={{ marginLeft: 4 }}>{s.lianban}板</small> : null}
                        </td>
                        <td className={`bold ${pctCls(s.gap)}`}>{fmtPct(s.gap)}</td>
                        <td style={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                          {fmtAmount(s.amount)}
                          {ot != null && (
                            <span className={ot >= 2 ? 'up bold' : ot >= 0.8 ? 'up' : 'muted'} style={{ marginLeft: 5 }}>
                              {ot}%
                            </span>
                          )}
                        </td>
                        {showClose && (
                          <td style={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                            {rc.closePct != null ? (
                              <>
                                <b className={pctCls(rc.closePct)}>{fmtPct(rc.closePct)}</b>
                                {rc.delta != null && (
                                  <span className={`lb ${rc.delta >= 0 ? 'lb-high' : 'lb-green'}`} style={{ marginLeft: 5, fontSize: 10 }}>
                                    {rc.delta >= 0 ? `✓+${rc.delta}%` : `✗${rc.delta}%`}
                                  </span>
                                )}
                              </>
                            ) : <span className="muted">—</span>}
                          </td>
                        )}
                        <td className="muted" style={{ fontSize: 11 }}>{cleanReasons.join(' · ')}</td>
                        <td><button type="button" className="mini" onClick={() => onWatch(s.code, s.name)}>+自选</button></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ===== TAB 3：回测战绩 & 开源策略 ===== */}
      {aucSection === 'extra' && (
        <div className="auc-tab-body">
          {yje?.backtest?.overall?.n > 0 && (
            <div className="panel">
              <h3>🧪 一进二回测战绩<span className="page-tag">{yje.backtest.dayCount} 日 · 样本 {yje.backtest.overall.n} 笔</span></h3>
              <div className="auc-bt-grid">
                {[
                  ['封板率', `${yje.backtest.overall.ztRate}%`, 'up'],
                  ['触板率', `${yje.backtest.overall.touchRate}%`, 'up'],
                  ['胜率', `${yje.backtest.overall.winRate}%`, yje.backtest.overall.winRate >= 50 ? 'up' : 'down'],
                  ['当日均收', `${yje.backtest.overall.avgRet1 > 0 ? '+' : ''}${yje.backtest.overall.avgRet1}%`, yje.backtest.overall.avgRet1 > 0 ? 'up' : 'down'],
                  ['次日均开', `${yje.backtest.overall.avgNextGap > 0 ? '+' : ''}${yje.backtest.overall.avgNextGap}%`, yje.backtest.overall.avgNextGap > 0 ? 'up' : 'down'],
                ].map(([k, v, cls]) => (
                  <div key={k} className="auc-bt-cell">
                    <span>{k}</span>
                    <b className={cls}>{v}</b>
                  </div>
                ))}
              </div>
              <table className="tbl compact">
                <thead><tr><th>档位</th><th>样本</th><th>封板率</th><th>胜率</th><th>当日均收</th><th>持有至次日</th></tr></thead>
                <tbody>
                  {['强爆量', '量比达标', '高开带内'].map((t) => {
                    const g = yje.backtest.byTier?.[t];
                    if (!g?.n) return null;
                    return (
                      <tr key={t}>
                        <td>{t === '强爆量' ? '⭐⭐ 强爆量' : t === '量比达标' ? '⭐ 量比达标' : '高开带内'}</td>
                        <td className="muted">{g.n}</td>
                        <td className="up">{g.ztRate}%</td>
                        <td className={g.winRate >= 50 ? 'up' : 'down'}>{g.winRate}%</td>
                        <td className={g.avgRet1 > 0 ? 'up' : 'down'}>{g.avgRet1 > 0 ? '+' : ''}{g.avgRet1}%</td>
                        <td className={g.avgHold2 > 0 ? 'up' : 'down'}>{g.avgHold2 > 0 ? '+' : ''}{g.avgHold2}%</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <GhAuctionPanel onOpenStock={onOpenStock} />
        </div>
      )}
    </div>
  );
}

function GhAuctionPanel({ onOpenStock }) {
  const [g, setG] = useState(null);
  const [showAllNavis, setShowAllNavis] = useState(false);
  useEffect(() => {
    let stop = false;
    const load = () => api('auction/gh').then((x) => { if (!stop && x) setG(x); }).catch(() => {});
    load();
    const t = setInterval(load, 20000);
    return () => { stop = true; clearInterval(t); };
  }, []);
  if (!g) return <div className="panel"><h3>🧪 开源竞价策略</h3><div className="empty">加载中…</div></div>;
  const navisList = g.navisfint || [];
  const navisShown = showAllNavis ? navisList : navisList.slice(0, 3);
  return (
    <div className="panel">
      <h3>🧪 开源竞价策略<span className="page-tag">参考对照</span></h3>
      <div className="k" style={{ marginBottom: 6 }}>① 7因子评分 Top8</div>
      {(g.wanglonggg || []).length ? (
        <table className="tbl compact">
          <thead><tr><th>分</th><th>股票</th><th>竞开</th><th>换手</th><th>连板</th><th>亮点</th></tr></thead>
          <tbody>
            {g.wanglonggg.map((s) => (
              <tr key={s.code}>
                <td className="bold" style={{ color: s.whScore >= 70 ? 'var(--up)' : undefined }}>{s.whScore}</td>
                <td className="name"><span className="name-link" onClick={() => onOpenStock?.(s.code, s.name)}><b>{s.name}</b></span><small> {s.code}</small></td>
                <td className="up">{fmtPct(s.gap)}</td>
                <td className="muted">{s.openTurnoverPct ?? '—'}%</td>
                <td className="muted">{s.lianban || '—'}</td>
                <td className="muted" style={{ fontSize: 11 }}>{(s.reasons || []).slice(0, 2).join(' · ')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <div className="empty">暂无候选</div>}
      {navisList.length > 0 && (
        <>
          <div className="auc-sec-head" style={{ margin: '10px 0 6px' }}>
            <div className="k" style={{ margin: 0 }}>
              ② 漏斗筛选
              <span className="muted" style={{ fontWeight: 400, marginLeft: 6 }}>
                共 {navisList.length} 只{!showAllNavis && navisList.length > 3 ? ' · 默认前 3' : ''}
              </span>
            </div>
            {navisList.length > 3 && (
              <button type="button" className="mini" onClick={() => setShowAllNavis((v) => !v)}>
                {showAllNavis ? '收起只看前 3 ▲' : `展开其余 ${navisList.length - 3} 只 ▾`}
              </button>
            )}
          </div>
          <table className="tbl compact">
            <thead><tr><th>股票</th><th>竞开</th><th>换手</th><th>通过项</th></tr></thead>
            <tbody>
              {navisShown.map((s) => (
                <tr key={s.code}>
                  <td className="name"><span className="name-link" onClick={() => onOpenStock?.(s.code, s.name)}><b>{s.name}</b></span></td>
                  <td className="up">{fmtPct(s.gap)}</td>
                  <td className="muted">{s.openTurnoverPct ?? '—'}%</td>
                  <td className="muted" style={{ fontSize: 11 }}>{(s.checks || []).filter((c) => c.ok).map((c) => c.k).join(' ✓ ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}
