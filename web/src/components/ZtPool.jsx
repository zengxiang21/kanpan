// 涨停天梯 v2：合并龙头分层（总龙头/龙二/分支/断板预警），精简卡片徽章密度，首板超长折叠展开
import { useEffect, useMemo, useState } from 'react';
import { fmtPrice, fmtPct, pctCls, fmtAmount, fmtCap } from '../lib/format.js';
import { api, CLOUD } from '../lib/api.js';
import { devTag, ydTitle } from '../lib/yidong.js';
import LeadersPage from './LeadersPage.jsx';

function boardAttr(code) {
  const c = String(code);
  if (/^30/.test(c)) return '创业板';
  if (/^68/.test(c)) return '科创板';
  if (/^(8|4|92)/.test(c)) return '北交所';
  return '主板';
}

function sealMinOf(firstSeal) {
  if (!firstSeal) return null;
  const [h, m] = String(firstSeal).split(':').map(Number);
  return h * 60 + (m || 0);
}

function promoteScore(s) {
  let score = 40;
  const sm = sealMinOf(s.firstSeal);
  if (sm != null) {
    if (sm <= 580) score += 22;
    else if (sm <= 600) score += 15;
    else if (sm <= 630) score += 8;
    else if (sm <= 780) score += 3;
    else score -= 8;
  }
  if (s.sealFund && s.floatCap) {
    const r = (s.sealFund / s.floatCap) * 100;
    if (r >= 5) score += 14; else if (r >= 3) score += 9; else if (r >= 1) score += 4;
  } else if (s.sealFund) {
    const yi = s.sealFund / 1e8;
    if (yi >= 1) score += 12; else if (yi >= 0.5) score += 8; else if (yi >= 0.2) score += 4;
  }
  if (!s.zhaCount) score += 12; else if (s.zhaCount === 1) score += 4;
  if (s.turnover != null) {
    if (s.turnover >= 3 && s.turnover <= 15) score += 8;
    else if (s.turnover > 25) score -= 5;
    else score += 3;
  }
  if (s.floatCap) {
    const yi = s.floatCap / 1e8;
    if (yi >= 15 && yi <= 150) score += 8; else if (yi > 150 && yi <= 300) score += 4;
  }
  if (s.themes?.length) score += 6;
  return Math.max(0, Math.min(100, Math.round(score)));
}

function PoolTable({ rows, onWatch, watchCodes, onOpenStock, lhb }) {
  const sorted = useMemo(
    () => [...rows].sort((a, b) => (b.lianban || 1) - (a.lianban || 1) || String(a.firstSeal).localeCompare(String(b.firstSeal))),
    [rows],
  );
  return (
    <table className="tbl compact">
      <thead>
        <tr><th>连板</th><th>名称</th><th>现价</th><th>涨幅</th><th>封单</th><th>首封</th><th>炸板</th><th>行业</th><th>流通</th><th></th></tr>
      </thead>
      <tbody>
        {sorted.map((s) => (
          <tr key={s.code}>
            <td><span className={`lb ${s.lianban >= 3 ? 'lb-high' : ''}`}>{s.lianban || 1}板</span></td>
            <td className="name"><span className="name-link" onClick={() => onOpenStock(s.code, s.name)}>{s.name}{lhb.has(s.code) ? ' 🐉' : ''}<small>{s.code}</small></span></td>
            <td className={pctCls(s.pct)}>{fmtPrice(s.price)}</td>
            <td className={pctCls(s.pct)}>{fmtPct(s.pct)}</td>
            <td>{fmtAmount(s.sealFund)}</td>
            <td>{s.firstSeal || '-'}</td>
            <td className={s.zhaCount > 0 ? 'warn' : ''}>{s.zhaCount}</td>
            <td className="muted">{s.industry}</td>
            <td className="muted">{fmtCap(s.floatCap)}</td>
            <td>{watchCodes.has(s.code) ? <span className="watched">已加</span> : <button className="mini" onClick={() => onWatch(s.code, s.name)}>+自选</button>}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function StockChip({ s, h, lhb, top2set, yd, dv, onOpenStock }) {
  // 只显示 1 个最高优先级异动提醒（避免双 ⚠ 徽章挤爆卡片）
  const warnBadge = dv || yd;
  const rank = top2set.get(s.code);
  const subInfo = [
    s.firstSeal ? `首${s.firstSeal}` : null,
    s.sealFund ? `封${fmtAmount(s.sealFund)}` : null,
    s.zhaCount > 0 ? `炸${s.zhaCount}` : null,
  ].filter(Boolean).join(' · ');
  const themeLabel = s.themes?.[0] || (s.kplReason ? s.kplReason.slice(0, 10) : s.industry || '');
  return (
    <button
      className="stock-chip"
      title={`${s.code} · ${boardAttr(s.code)} · ${s.industry || ''} · 流通 ${fmtCap(s.floatCap)} · 封单 ${fmtAmount(s.sealFund)} · 首封 ${s.firstSeal || '-'} · 炸${s.zhaCount}次${s.kplReason ? ` · ${s.kplReason}` : ''}`}
      onClick={() => onOpenStock(s.code, s.name)}
    >
      <div className="v2-chip-top">
        <b>{s.name}{lhb.has(s.code) ? '🐉' : ''}</b>
        <span className={`bold ${pctCls(s.pct)}`} style={{ fontSize: 12 }}>{fmtPct(s.pct)}</span>
      </div>
      <div className="v2-chip-tags">
        <span className={`db-badge ${h >= 3 ? 'db-high' : ''}`}>{s.daysBoards || `${h}板`}</span>
        {rank && <em className="db-promo" title={`晋级分 ${rank.score}`}>🥇晋{rank.rank}</em>}
        {s.popRank != null && s.popRank <= 30 && <em className="yd-badge yd-warn" style={{ fontSize: 9 }}>🔥{Math.round(s.popRank)}</em>}
        {warnBadge && <em className={`yd-badge ${warnBadge.cls}`} title={dv ? ydTitle(s) : warnBadge.text}>⚠{warnBadge.text}</em>}
      </div>
      <small className="chip-line2">{subInfo || s.code}</small>
      {themeLabel && <small className="theme-tag">{themeLabel}</small>}
    </button>
  );
}

export default function ZtPool({ tick, pools, onWatch, onOpenStock }) {
  const [hotMoney, setHotMoney] = useState(null);
  const [seatStats, setSeatStats] = useState(null);
  const [popRank, setPopRank] = useState(null);
  const [leaders, setLeaders] = useState(null);
  const [q, setQ] = useState('');
  const [view, setView] = useState('ladder');
  const [lhb, setLhb] = useState(new Set());
  const [ban, setBan] = useState(null);
  const [fBoard, setFBoard] = useState('');
  const [collapsed, setCollapsed] = useState({});
  const [expandFirst, setExpandFirst] = useState(false);
  const [viewMode, setViewMode] = useState('height');
  const [histDate, setHistDate] = useState('');
  const [histData, setHistData] = useState(null);
  const watchCodes = useMemo(() => new Set(), []);

  useEffect(() => {
    const loadHm = () => api('hotmoney').then((d) => d && !d.error && setHotMoney(d)).catch(() => {});
    const loadSt = () => api('seats/stats').then((d) => d && !d.error && setSeatStats(d)).catch(() => {});
    const loadPop = () => api('poprank').then((d) => d && !d.error && setPopRank(d)).catch(() => {});
    const loadLeaders = () => api('leaders').then((d) => d && !d.error && setLeaders(d)).catch(() => {});
    loadHm(); loadSt(); loadPop(); loadLeaders();
    fetch('/api/lhb').then((r) => r.json()).then((d) => setLhb(new Set(d.codes || []))).catch(() => {});
    if (CLOUD) return;
    const t1 = setInterval(() => { loadHm(); loadSt(); }, 15 * 60_000);
    const t2 = setInterval(loadPop, 120_000);
    const loadBan = () => api('ban').then((d) => d && !d.error && setBan(d)).catch(() => {});
    loadBan();
    const t3 = setInterval(loadBan, 15_000);
    const t4 = setInterval(loadLeaders, 60_000);
    return () => { clearInterval(t1); clearInterval(t2); clearInterval(t3); clearInterval(t4); };
  }, []);

  const pickHist = (d) => {
    setHistDate(d);
    if (!d) { setHistData(null); return; }
    api('ztpool?date=' + d.replace(/-/g, '')).then((x) => setHistData(x && x.zt ? x : null)).catch(() => setHistData(null));
  };

  const effZt = histDate && histData ? (histData.zt || []) : (pools?.zt || []);
  const effZb = histDate && histData ? (histData.zb || []) : (pools?.zb || []);
  const prevMap = useMemo(() => new Map((!histDate ? (pools?.prevZt || []) : []).map((z) => [z.code, z.lianban || 1])), [pools, histDate]);

  const zt = useMemo(() => {
    let list = effZt;
    if (fBoard) list = list.filter((s) => boardAttr(s.code) === fBoard);
    if (!q.trim()) return list;
    const k = q.trim().toLowerCase();
    return list.filter((s) => s.name.includes(k) || s.code.includes(k) || (s.industry || '').includes(k));
  }, [effZt, q, fBoard]);

  const ydTag = (s, h) => {
    const lb = h || s.lianban || 1;
    const b = boardAttr(s.code);
    if (/ST/i.test(s.name || '')) return null;
    const severeN = b === '北交所' ? 3 : (b === '创业板' || b === '科创板') ? 4 : 8;
    const left = severeN - lb;
    if (left <= 0) return { text: '严重异动', cls: 'yd-severe' };
    if (left === 1) return { text: '差1板异动', cls: 'yd-severe' };
    if (left <= 2) return { text: `差${left}板异动`, cls: 'yd-warn' };
    return null;
  };

  const ladder = useMemo(() => {
    const g = new Map();
    for (const s of zt) {
      const h = s.lianban || 1;
      if (!g.has(h)) g.set(h, []);
      g.get(h).push(s);
    }
    return [...g.entries()].sort((a, b) => b[0] - a[0]);
  }, [zt]);

  const zbList = useMemo(() => effZb.slice().sort((a, b) => (b.zhaCount || 0) - (a.zhaCount || 0)), [effZb]);
  const maxH = ladder.length ? ladder[0][0] : 0;
  const maxCnt = Math.max(1, ...ladder.map(([, ss]) => ss.length));
  const firstN = effZt.filter((x) => (x.lianban || 1) === 1).length;
  const zhaRate = effZt.length + effZb.length > 0 ? Math.round((effZb.length / (effZt.length + effZb.length)) * 100) : null;

  const themeLadder = useMemo(() => {
    const g = new Map();
    for (const s of zt) {
      const t = (s.themes && s.themes[0]) || (s.industry || '其他');
      if (!g.has(t)) g.set(t, []);
      g.get(t).push(s);
    }
    return [...g.entries()]
      .map(([t, stocks]) => {
        stocks.sort((a, b) => (b.lianban || 1) - (a.lianban || 1) || (b.sealFund || 0) - (a.sealFund || 0));
        return { key: 't_' + t, theme: t, stocks, maxH: Math.max(...stocks.map((x) => x.lianban || 1)) };
      })
      .sort((a, b) => b.maxH - a.maxH || b.stocks.length - a.stocks.length);
  }, [zt]);

  return (
    <div className="ztpool">
      <div className="toolbar" style={{ flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
        <span className="badge-zt">涨停 {effZt.length}</span>
        {tick?.dtCount != null && !histDate && <span className="badge-dt">跌停 {tick.dtCount}</span>}
        {zhaRate != null && <span className="muted" style={{ fontSize: 11 }}>炸板 {zhaRate}%</span>}
        <span className="muted" style={{ fontSize: 11 }}>最高 {maxH}板 · 首板 {firstN}</span>
        <span className="flex-sp" />
        {['', '主板', '创业板', '科创板'].map((b) => (
          <button key={b || 'all'} className={`mini ${fBoard === b ? 'active-mini' : ''}`} onClick={() => setFBoard(b)}>{b || '全部'}</button>
        ))}
        <input type="date" className="date-select" value={histDate} max={new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' })} onChange={(e) => pickHist(e.target.value)} />
        <button className={`mini ${view === 'ladder' && viewMode === 'height' ? 'active-mini' : ''}`} onClick={() => { setView('ladder'); setViewMode('height'); }}>按高度</button>
        <button className={`mini ${view === 'ladder' && viewMode === 'theme' ? 'active-mini' : ''}`} onClick={() => { setView('ladder'); setViewMode('theme'); }}>按题材</button>
        <button className={`mini ${view === 'leaders' ? 'active-mini' : ''}`} onClick={() => setView('leaders')}>
          👑 龙头分层{leaders?.stats?.chiefBroken ? ' ⚠' : ''}
        </button>
        <button className={`mini ${view === 'table' ? 'active-mini' : ''}`} onClick={() => setView('table')}>列表</button>
        {view !== 'leaders' && (
          <input placeholder="搜索 名称/代码/行业" value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 140 }} />
        )}
      </div>

      {!histDate && view !== 'leaders' && leaders?.stats && (
        <div
          className="v2-strip"
          style={{
            marginBottom: 8,
            flexWrap: 'wrap',
            gap: 8,
            borderColor: leaders.stats.chiefBroken ? 'var(--down)' : undefined,
          }}
        >
          {leaders.stats.chiefBroken ? (
            <span className="down"><b>⚠ 总龙头断板</b>（昨 {leaders.prevMaxLianban} 板未晋级）</span>
          ) : (
            <span>
              👑 总龙头：
              {(leaders.chief || []).slice(0, 2).map((c, i) => (
                <span key={c.code}>
                  {i > 0 && ' · '}
                  <button className="name-link bold" style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer', color: 'inherit' }} onClick={() => onOpenStock?.(c.code, c.name)}>
                    {c.name}
                  </button>
                  <small className="muted">({c.lianban}板)</small>
                </span>
              ))}
              {!(leaders.chief || []).length && <span className="muted">暂无</span>}
            </span>
          )}
          {leaders.stats.kawci && <span>卡位龙：<b>{leaders.stats.kawci}</b></span>}
          {leaders.stats.droppedCount > 0 && (
            <span className="muted">断板掉出 <b className={leaders.stats.chiefBroken ? 'down' : ''}>{leaders.stats.droppedCount}</b> 只</span>
          )}
          <span className="flex-sp" />
          <button className="mini" onClick={() => setView('leaders')}>查看分层明细 →</button>
        </div>
      )}

      {histDate && view !== 'leaders' && (
        <div className="v2-strip" style={{ marginBottom: 8 }}>
          <span>📅 历史回看 {histDate}</span>
          <button className="mini" onClick={() => pickHist('')}>返回实时</button>
        </div>
      )}

      {view !== 'leaders' && ladder.length > 0 && (
        <div className="ladder-dist">
          {ladder.map(([h, ss]) => (
            <button key={h} className="dist-item" onClick={() => document.getElementById('tianti-' + h)?.scrollIntoView({ block: 'start', behavior: 'smooth' })}>
              <span className="dist-k">{h}板 <b>{ss.length}</b></span>
              <span className="dist-bar"><span style={{ width: Math.round((ss.length / maxCnt) * 100) + '%' }} /></span>
            </button>
          ))}
        </div>
      )}

      {view !== 'leaders' && (ban?.approaching?.length > 0 || ban?.risk?.length > 0 || ban?.changes?.sealDrop?.length > 0) && (
        <div className="panel" style={{ marginBottom: 10, padding: '8px 10px' }}>
          {ban?.changes?.sealDrop?.length > 0 && (
            <div className="ban-chg-row warn" style={{ marginBottom: 4 }}>
              ⚠ 封单骤减：{ban.changes.sealDrop.map((x) => <button key={x.code} className="ban-chip" onClick={() => onOpenStock(x.code, x.name)}>{x.name} -{x.dropPct}%</button>)}
            </div>
          )}
          <div className="ban-chg-row up">
            <span style={{ minWidth: 66 }}>触板 {ban?.approaching?.length || 0}</span>
            {(ban?.approaching || []).slice(0, 8).map((x) => (
              <button key={x.code} className="ban-chip up" onClick={() => onOpenStock(x.code, x.name)}>{x.name} <b>{x.pct}%</b></button>
            ))}
          </div>
          {ban?.risk?.length > 0 && (
            <div className="ban-chg-row down" style={{ marginTop: 4 }}>
              <span style={{ minWidth: 66 }}>炸板 {ban.risk.length}</span>
              {ban.risk.slice(0, 8).map((x) => (
                <button key={x.code} className="ban-chip down" onClick={() => onOpenStock(x.code, x.name)}>{x.name} 炸{x.zhaCount}</button>
              ))}
            </div>
          )}
        </div>
      )}

      {view === 'ladder' && (
        <div className="tianti">
          {viewMode === 'height' && ladder.map(([h, stocks]) => {
            const gap = h > 1 && !ladder.some(([hh]) => hh === h - 1) ? h - 1 : null;
            const jj = (tick?.jinji || []).find((x) => x.to === h);
            const promoted = stocks.filter((x) => h > (prevMap.get(x.code) || 1)).length;
            const isCollapsed = collapsed[h];
            const top2set = new Map(stocks.map((s) => ({ s, sc: promoteScore(s) })).sort((a, b) => b.sc - a.sc).slice(0, 2).map((x, i) => [x.s.code, { rank: i + 1, score: x.sc }]));
            const trimFirst = h === 1 && !expandFirst && stocks.length > 18;
            const shownStocks = trimFirst ? stocks.slice(0, 18) : stocks;
            return (
              <div className="panel tianti-row" key={h} id={'tianti-' + h}>
                <div className="tianti-head" style={{ cursor: 'pointer' }} onClick={() => setCollapsed((c) => ({ ...c, [h]: !c[h] }))}>
                  <span className={`lb ${h >= 3 ? 'lb-high' : ''}`}>{h}板</span>
                  <span className="tianti-count">{stocks.length}只</span>
                  {promoted > 0 && <span className="up">晋{promoted}</span>}
                  <span className="tianti-fund">封 {fmtAmount(stocks.reduce((s, x) => s + (x.sealFund || 0), 0))}</span>
                  {jj && <span className={jj.rate >= 40 ? 'up' : jj.rate >= 20 ? '' : 'down'}>{jj.from}进{jj.to} {jj.rate}%</span>}
                  {gap && <span className="tag-hot">缺{gap}板</span>}
                  {h === maxH && <span className="tag-hot">最高</span>}
                  <span className="flex-sp" />
                  <span className="muted">{isCollapsed ? '▸' : '▾'}</span>
                </div>
                {!isCollapsed && (
                  <>
                    <div className="tianti-stocks">
                      {shownStocks.map((s) => (
                        <StockChip key={s.code} s={s} h={h} lhb={lhb} top2set={top2set} yd={ydTag(s, h)} dv={devTag(s)} onOpenStock={onOpenStock} />
                      ))}
                    </div>
                    {h === 1 && stocks.length > 18 && (
                      <div style={{ marginTop: 8, textAlign: 'center' }}>
                        <button className="mini" onClick={() => setExpandFirst((v) => !v)}>
                          {expandFirst ? '▲ 收起首板' : `▼ 展开全部 ${stocks.length} 只首板`}
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>
            );
          })}

          {viewMode === 'theme' && themeLadder.map((grp) => {
            const isCollapsedT = collapsed[grp.key];
            const top2set = new Map(grp.stocks.map((x) => ({ x, sc: promoteScore(x) })).sort((a, b) => b.sc - a.sc).slice(0, 2).map((x, i) => [x.x.code, { rank: i + 1, score: x.sc }]));
            return (
              <div className="panel tianti-row" key={grp.key}>
                <div className="tianti-head" style={{ cursor: 'pointer' }} onClick={() => setCollapsed((c) => ({ ...c, [grp.key]: !c[grp.key] }))}>
                  <span className={`lb ${grp.maxH >= 3 ? 'lb-high' : ''}`}>🗂 {grp.theme}</span>
                  <span className="tianti-count">{grp.stocks.length}只 · 最高{grp.maxH}板</span>
                  <span className="tianti-fund">封 {fmtAmount(grp.stocks.reduce((a, x) => a + (x.sealFund || 0), 0))}</span>
                  <span className="flex-sp" />
                  <span className="muted">{isCollapsedT ? '▸' : '▾'}</span>
                </div>
                {!isCollapsedT && (
                  <div className="tianti-stocks">
                    {grp.stocks.map((s) => {
                      const h = s.lianban || 1;
                      return <StockChip key={s.code} s={s} h={h} lhb={lhb} top2set={top2set} yd={ydTag(s, h)} dv={devTag(s)} onOpenStock={onOpenStock} />;
                    })}
                  </div>
                )}
              </div>
            );
          })}

          {zbList.length > 0 && (
            <details className="panel v2-fold" open={zbList.length <= 12}>
              <summary>炸板池（{zbList.length} 只 · 封板失败回落）</summary>
              <div className="tianti-stocks" style={{ marginTop: 8 }}>
                {zbList.map((s) => (
                  <button className="stock-chip zb-chip" key={s.code} onClick={() => onOpenStock(s.code, s.name)}>
                    <div className="v2-chip-top"><b>{s.name}</b><span className={pctCls(s.pct)}>{fmtPct(s.pct)}</span></div>
                    <small className="chip-line2">炸{s.zhaCount || 1}次 · {s.industry || '-'}</small>
                  </button>
                ))}
              </div>
            </details>
          )}
          {ladder.length === 0 && <div className="empty">暂无涨停数据</div>}
        </div>
      )}

      {view === 'leaders' && <LeadersPage embedded prefetched={leaders} onOpenStock={onOpenStock} />}

      {view === 'table' && <PoolTable rows={zt} onWatch={onWatch} watchCodes={watchCodes} onOpenStock={onOpenStock} lhb={lhb} />}

      {/* 辅助参考收纳到底部折叠抽屉 */}
      <details className="panel v2-fold" style={{ marginTop: 10 }}>
        <summary>🔥 股吧人气榜 Top10（连板看人气）</summary>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
          {(popRank?.rows || []).slice(0, 10).map((r) => (
            <button
              key={r.code}
              className="stock-chip"
              style={{ padding: '6px 10px', minWidth: 118, textAlign: 'left' }}
              onClick={() => onOpenStock?.(r.code, r.name || r.code)}
            >
              <div className="v2-chip-top" style={{ gap: 6 }}>
                <span className="muted" style={{ fontSize: 11, fontWeight: 700 }}>#{r.rk}</span>
                <b>{r.name || r.code}</b>
                {r.pct != null && <span className={pctCls(r.pct)} style={{ marginLeft: 'auto', fontSize: 11 }}>{fmtPct(r.pct)}</span>}
              </div>
              <small className="chip-line2 muted">{r.code}</small>
            </button>
          ))}
          {!popRank && <div className="empty">人气数据加载中…</div>}
        </div>
      </details>

      <details className="panel v2-fold" style={{ marginTop: 8 }}>
        <summary>🐉 游资席位榜{hotMoney ? `（${hotMoney.cycleName}净买 TOP）` : ''}</summary>
        <div style={{ marginTop: 8 }}>
          {hotMoney?.seats?.length > 0 ? (
            <table className="tbl compact">
              <thead><tr><th>营业部</th><th>净买</th><th>次数</th><th>次日均收</th><th>胜率</th><th>主买</th></tr></thead>
              <tbody>
                {hotMoney.seats.slice(0, 15).map((g, i) => {
                  const st = seatStats?.seats?.find((x) => x.seat === g.seat);
                  return (
                    <tr key={g.seat + i}>
                      <td className="name">{g.known ? <span className="tag-hot" style={{ marginRight: 4 }}>{g.known}</span> : null}{g.seat}</td>
                      <td className="up bold">{g.netBuy}亿</td>
                      <td>{g.onListTimes}</td>
                      <td className={st ? (st.avgRet > 0 ? 'up bold' : 'down bold') : 'muted'}>{st ? `${st.avgRet > 0 ? '+' : ''}${st.avgRet}%` : '-'}</td>
                      <td className={st ? (st.winRate >= 50 ? 'up' : 'down') : 'muted'}>{st ? `${st.winRate}%` : '-'}</td>
                      <td style={{ fontSize: 11 }}>{g.stocks.map((s) => s.name).join(' · ')}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : <div className="empty">席位数据加载中…</div>}
        </div>
      </details>
    </div>
  );
}
