import { useEffect, useMemo, useState } from 'react';
import { fmtPrice, fmtPct, pctCls, fmtAmount, fmtCap } from '../lib/format.js';
import { api, CLOUD } from '../lib/api.js';
import { devTag, ydTitle } from '../lib/yidong.js';

// 板块属性：超短线关键标签（20cm/10cm 涨跌幅与打法不同）
function boardAttr(code) {
  const c = String(code);
  if (/^30/.test(c)) return '创业板';
  if (/^68/.test(c)) return '科创板';
  if (/^(8|4|92)/.test(c)) return '北交所';
  return '主板';
}

// 连板晋级打分：封板越早/封单封流比越大/未炸板/换手适中/流通适中/有题材 → 越可能晋级下一板
function sealMinOf(firstSeal) {
  if (!firstSeal) return null;
  const [h, m] = String(firstSeal).split(':').map(Number);
  return h * 60 + (m || 0);
}
function promoteScore(s) {
  let score = 40;
  const sm = sealMinOf(s.firstSeal);
  if (sm != null) {
    if (sm <= 9 * 60 + 40) score += 22;
    else if (sm <= 10 * 60) score += 15;
    else if (sm <= 10 * 60 + 30) score += 8;
    else if (sm <= 13 * 60) score += 3;
    else score -= 8; // 尾盘烂板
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
    [rows]
  );
  return (
    <table className="tbl">
      <thead>
        <tr>
          <th>连板</th><th>名称</th><th>现价</th><th>涨幅</th><th>封单</th>
          <th>首封</th><th>炸板次数</th><th>行业</th><th>流通市值</th><th></th>
        </tr>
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
            <td>{s.industry}</td>
            <td>{fmtCap(s.floatCap)}</td>
            <td>
              {watchCodes.has(s.code) ? (
                <span className="watched">已加自选</span>
              ) : (
                <button className="mini" onClick={() => onWatch(s.code, s.name)}>+自选</button>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export default function ZtPool({ tick, pools, onWatch, onOpenStock }) {
  const [hotMoney, setHotMoney] = useState(null);
  const [seatStats, setSeatStats] = useState(null);
  useEffect(() => {
    const load = () => api('hotmoney').then((d) => d && !d.error && setHotMoney(d)).catch(() => {});
    const loadStats = () => api('seats/stats').then((d) => d && !d.error && setSeatStats(d)).catch(() => {});
    load();
    loadStats();
    if (CLOUD) return;
    const t = setInterval(load, 15 * 60_000);
    const t2 = setInterval(loadStats, 15 * 60_000);
    return () => { clearInterval(t); clearInterval(t2); };
  }, []);
  const [q, setQ] = useState('');
  const [view, setView] = useState('ladder');
  const [lhb, setLhb] = useState(new Set());
  const [ban, setBan] = useState(null); // 合并的打板监控（触板/高危，高频条）
  const [fBoard, setFBoard] = useState(''); // 板块属性过滤
  const [collapsed, setCollapsed] = useState({}); // 层折叠状态
  const [viewMode, setViewMode] = useState('height'); // 天梯形态：height=按高度 / theme=按题材（题材内按高度）
  const [histDate, setHistDate] = useState('');
  const [histData, setHistData] = useState(null);
  const [histLoading, setHistLoading] = useState(false);
  const watchCodes = useMemo(() => new Set(), []);
  // 龙虎榜标记（🐉）
  useEffect(() => {
    fetch('/api/lhb').then((r) => r.json()).then((d) => setLhb(new Set(d.codes || []))).catch(() => {});
  }, []);
  // 打板监控高频条
  useEffect(() => {
    if (CLOUD) return;
    const load = () => api('ban').then((d) => d && !d.error && setBan(d)).catch(() => {});
    load();
    const t = setInterval(load, 15_000);
    return () => clearInterval(t);
  }, []);

  // 历史梯队回看：任意日期按需从东财回溯（服务端缓存），可看很久的历史
  const pickHist = (d) => {
    setHistDate(d);
    if (!d) { setHistData(null); return; }
    setHistLoading(true);
    api('ztpool?date=' + d.replace(/-/g, '')).then((x) => setHistData(x && x.zt ? x : null)).catch(() => setHistData(null)).finally(() => setHistLoading(false));
  };

  // 回看模式用存档，实时模式用 pools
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

  // 异动倒计时（2026-11-07 用户需求：龙头快到异动提前标注还差几板）：
  // 交易所口径简化——主板 10日偏离+100% ≈ 8板、创业/科创(20%) ≈ 4板、北交所(30%) ≈ 3板 → 严重异动停牌核查；
  // 2 连板起即触发「异常波动公告」（龙虎榜+风险提示）。ST 5% 板需 ~15 板，不做倒计时。
  const ydTag = (s, h) => {
    const lb = h || s.lianban || 1;
    const b = boardAttr(s.code);
    const isST = /ST/i.test(s.name || '');
    const isKcb = b === '创业板' || b === '科创板' || b === '北交所';
    const severeN = isKcb ? (b === '北交所' ? 3 : 4) : isST ? 0 : 8;
    if (!severeN) return lb >= 3 ? { text: '已异动', cls: 'yd-info' } : null;
    const left = severeN - lb;
    const lead = isKcb ? 2 : 3; // 提前标注的板数窗口
    if (left <= 0) return { text: '严重异动核查', cls: 'yd-severe' };
    if (left === 1) return { text: '还差1板核查', cls: 'yd-severe' };
    if (left <= lead) return { text: `还差${left}板严重异动`, cls: left === 2 ? 'yd-warn' : 'yd-info' };
    return null;
  };
  // 异动空间徽标改用共享库 devTag（web/src/lib/yidong.js），此处不再本地定义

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
  // 题材形态（2026-11-10 用户：第二种形态按题材分组，题材内按高度排序）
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
      <div className="toolbar" style={{ flexWrap: 'wrap', gap: 6 }}>
        <span className="badge-zt" title="涨停家数">涨停 {effZt.length}</span>
        {tick?.dtCount != null && !histDate && <span className="badge-dt" title="跌停家数">跌停 {tick.dtCount}</span>}
        {zhaRate != null && <span className="muted" style={{ fontSize: 11 }}>炸板率 {zhaRate}%</span>}
        <span className="hint">最高 {maxH} 板 · 首板 {firstN} 家</span>
        <span className="flex-sp" />
        <input type="date" className="date-select" value={histDate} max={new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' })} onChange={(e) => pickHist(e.target.value)} title="回看任意历史梯队（东财数据源支持很久）" />
        <button className={`mini ${view === 'ladder' && viewMode === 'height' ? 'active-mini' : ''}`} onClick={() => { setView('ladder'); setViewMode('height'); }} title="按连板高度分层（经典天梯）">按高度</button>
        <button className={`mini ${view === 'ladder' && viewMode === 'theme' ? 'active-mini' : ''}`} onClick={() => { setView('ladder'); setViewMode('theme'); }} title="按题材分组，题材内按板数高度降序">按题材</button>
        <button className={`mini ${view === 'table' ? 'active-mini' : ''}`} onClick={() => setView('table')}>列表</button>
        <input placeholder="搜索 名称/代码/行业" value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 150 }} />
      </div>

      {histDate && (
        <div className="hint" style={{ marginBottom: 8 }}>
          📅 回看 {histDate} 的梯队存档（收盘口径）· <button className="link-btn" onClick={() => pickHist('')}>返回实时</button>
        </div>
      )}

      {/* 梯队分布条：每档家数一目了然，点击跳层 */}
      {ladder.length > 0 && (
        <div className="ladder-dist">
          {ladder.map(([h, ss]) => (
            <button key={h} className="dist-item" onClick={() => { const el = document.getElementById('tianti-' + h); el && el.scrollIntoView({ block: 'start', behavior: 'smooth' }); }} title={'跳到 ' + h + ' 板层'}>
              <span className="dist-k">{h}板 <b>{ss.length}</b></span>
              <span className="dist-bar"><span style={{ width: Math.round((ss.length / maxCnt) * 100) + '%' }} /></span>
            </button>
          ))}
        </div>
      )}

      {/* 合并的打板监控高频条：触板 + 炸板高危（与打板监控页/左下浮窗同源） */}
      {(ban?.approaching?.length > 0 || ban?.risk?.length > 0 || ban?.changes?.sealDrop?.length > 0) && (
        <div className="panel" style={{ marginBottom: 10, padding: '8px 12px' }}>
          {ban?.changes?.sealDrop?.length > 0 && (
            <div className="ban-chg-row warn" style={{ marginBottom: 6 }}>
              ⚠ 封单骤减：
              {ban.changes.sealDrop.map((x) => (
                <button key={x.code} className="ban-chip" onClick={() => onOpenStock(x.code, x.name)}>{x.name} -{x.dropPct}%</button>
              ))}
            </div>
          )}
          <div className="ban-chg-row up">
            <span style={{ minWidth: 76 }}>触板 {ban?.approaching?.length || 0} 只</span>
            {(ban?.approaching || []).slice(0, 8).map((x) => (
              <button key={x.code} className="ban-chip up" onClick={() => onOpenStock(x.code, x.name)} title="逼近涨停未板 · 点击看 K 线">
                {x.name} <b>{x.pct}%</b>
              </button>
            ))}
            {!ban?.approaching?.length && <span className="muted">暂无</span>}
          </div>
          <div className="ban-chg-row down" style={{ marginTop: 5 }}>
            <span style={{ minWidth: 76 }}>高危 {ban?.risk?.length || 0} 只</span>
            {(ban?.risk || []).slice(0, 8).map((x) => (
              <button key={x.code} className="ban-chip down" onClick={() => onOpenStock(x.code, x.name)} title="炸板池 · 点击看 K 线">
                {x.name} 炸{x.zhaCount}次
              </button>
            ))}
            {!ban?.risk?.length && <span className="muted">暂无炸板</span>}
          </div>
        </div>
      )}

      {view === 'ladder' && (
        <div className="tianti">
          {viewMode === 'height' && ladder.map(([h, stocks]) => {
            // 断层：上一高度没有票（如 5板→3板，缺4板）
            const gap = h > 1 && !ladder.some(([hh]) => hh === h - 1) ? h - 1 : null;
            // 晋级率：jinji 里 to===h 的那条（如 2进3 的成功率）
            const jj = (tick?.jinji || []).find((x) => x.to === h);
            // 平均封流比：封单额/流通市值（>3% 封板结实，<1% 封单虚）
            const withCap = stocks.filter((x) => x.floatCap > 0);
            const avgSealFlow = withCap.length
              ? (withCap.reduce((a2, x) => a2 + (x.sealFund || 0) / x.floatCap, 0) / withCap.length) * 100
              : null;
            // 本层晋级家数：昨日连板 < 今日连板
            const promoted = stocks.filter((x) => h > (prevMap.get(x.code) || 1)).length;
            const isCollapsed = collapsed[h];
            // 每层晋级概率最高 2 只（明日接力参考）
            const top2set = new Map(stocks.map((s) => ({ s, sc: promoteScore(s) })).sort((a, b) => b.sc - a.sc).slice(0, 2).map((x, i) => [x.s.code, { rank: i + 1, score: x.sc }]));
            return (
              <div className="panel tianti-row" key={h} id={'tianti-' + h}>
                <div className="tianti-head" style={{ cursor: 'pointer' }} onClick={() => setCollapsed((c) => ({ ...c, [h]: !c[h] }))} title="点击折叠/展开该层">
                  <span className={`lb ${h >= 3 ? 'lb-high' : ''}`}>{h}板</span>
                  <span className="tianti-count">{stocks.length} 只</span>
                  {promoted > 0 && <span className="up" title="本层今日晋级的家数（昨日连板更低）">晋级 {promoted}</span>}
                  <span className="tianti-fund">封单合计 {fmtAmount(stocks.reduce((s, x) => s + (x.sealFund || 0), 0))}</span>
                  {avgSealFlow != null && <span className={avgSealFlow >= 3 ? '' : 'warn'} title="封单额/流通市值，>3% 封板结实">封流比 {avgSealFlow.toFixed(2)}%</span>}
                  {jj && <span className={jj.rate >= 40 ? 'up' : jj.rate >= 20 ? '' : 'down'} title={`昨日 ${jj.from}进${jj.to} 的成功率`}>{jj.from}进{jj.to}率 {jj.rate}%</span>}
                  {gap && <span className="tag-hot" title={`缺 ${gap} 板，梯队断层说明中段乏力`}>断层(缺{gap}板)</span>}
                  {h === maxH && <span className="tag-hot">最高板</span>}
                  <span className="flex-sp" />
                  <span className="muted">{isCollapsed ? '▸ 展开层' : '▾ 收起层'}</span>
                </div>
                {!isCollapsed && (
                  <div className="tianti-stocks">
                    {stocks.map((s) => {
                      const prevLb = prevMap.get(s.code) || null;
                      const promo = prevLb != null && h > prevLb;
                      const yd = ydTag(s, h);
                      const dv = devTag(s);
                      return (
                        <button className="stock-chip" key={s.code} title={`${s.industry || ''} · 流通 ${fmtCap(s.floatCap)} · 封单 ${fmtAmount(s.sealFund)} · 首封 ${s.firstSeal || '-'} · 炸板${s.zhaCount}次 · 点击看详情`} onClick={() => onOpenStock(s.code, s.name)}>
                          <b>{s.name}{lhb.has(s.code) ? ' 🐉' : ''}</b>
                          {top2set.has(s.code) && <em className="db-promo" style={{ fontWeight: 800, fontSize: 11 }} title={`本层晋级概率第 ${top2set.get(s.code).rank}（得分 ${top2set.get(s.code).score}）· 明日接力参考`}>🥇晋级{top2set.get(s.code).rank}</em>}
                          <span className={`db-badge ${h >= 3 ? 'db-high' : ''}`}>{s.daysBoards || (h + '板')}</span>
                          {yd && <em className={`yd-badge ${yd.cls}`} title="板数倒计时：主板10日偏离+100%≈8板 · 创业/科创≈4板 · 北交所≈3板 触发严重异动停牌核查；2连板起即异常波动公告">⚠{yd.text}</em>}
                          {dv && <em className={`yd-badge ${dv.cls}`} title={ydTitle(s)}>⚠{dv.text}</em>}
                          {promo && <em className="db-promo" title={`昨日 ${prevLb} 板 → 今日 ${h} 板`}>↑晋级</em>}
                          <span className={pctCls(s.pct)} style={{ fontSize: 14, fontWeight: 700 }}>{fmtPct(s.pct)}</span>
                          <small className="chip-line2">{s.code} · {boardAttr(s.code)} · 封 {fmtAmount(s.sealFund)}</small>
                          <small className="chip-line2">首封 {s.firstSeal || '-'}{s.zhaCount > 0 ? ` · 炸${s.zhaCount}` : ''}</small>
                          {s.themes?.length > 0 && <small className="theme-tag" style={{ maxWidth: '100%' }}>{s.themes.join('/')}</small>}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
          {viewMode === 'theme' && themeLadder.map((grp) => {
            const isCollapsedT = collapsed[grp.key];
            // 组内晋级概率最高 2 只（明日接力参考，与高度形态同口径）
            const top2set = new Map(grp.stocks.map((x) => ({ x, sc: promoteScore(x) })).sort((a, b) => b.sc - a.sc).slice(0, 2).map((x, i) => [x.x.code, { rank: i + 1, score: x.sc }]));
            return (
              <div className="panel tianti-row" key={grp.key} id={'tianti-' + grp.key}>
                <div className="tianti-head" style={{ cursor: 'pointer' }} onClick={() => setCollapsed((c) => ({ ...c, [grp.key]: !c[grp.key] }))} title="点击折叠/展开该题材">
                  <span className={`lb ${grp.maxH >= 3 ? 'lb-high' : ''}`} style={{ maxWidth: 140, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>🗂 {grp.theme}</span>
                  <span className="tianti-count">{grp.stocks.length} 只</span>
                  <span className={`lb ${grp.maxH >= 3 ? 'lb-high' : ''}`}>{grp.maxH}板</span>
                  <span className="tianti-fund">封单合计 {fmtAmount(grp.stocks.reduce((acc, x) => acc + (x.sealFund || 0), 0))}</span>
                  {grp.key === themeLadder[0]?.key && grp.maxH === maxH && <span className="tag-hot">最强题材</span>}
                  <span className="flex-sp" />
                  <span className="muted">{isCollapsedT ? '▸ 展开层' : '▾ 收起层'}</span>
                </div>
                {!isCollapsedT && (
                  <div className="tianti-stocks">
                    {grp.stocks.map((s) => {
                      const h = s.lianban || 1;
                      const prevLb = prevMap.get(s.code) || null;
                      const promo = prevLb != null && h > prevLb;
                      const yd = ydTag(s, h);
                      const dv = devTag(s);
                      return (
                        <button className="stock-chip" key={s.code} title={`${s.industry || ''} · 流通 ${fmtCap(s.floatCap)} · 封单 ${fmtAmount(s.sealFund)} · 首封 ${s.firstSeal || '-'} · 炸板${s.zhaCount}次 · 点击看详情`} onClick={() => onOpenStock(s.code, s.name)}>
                          <b>{s.name}{lhb.has(s.code) ? ' 🐉' : ''}</b>
                          {top2set.has(s.code) && <em className="db-promo" style={{ fontWeight: 800, fontSize: 11 }} title={`题材内晋级概率第 ${top2set.get(s.code).rank}（得分 ${top2set.get(s.code).score}）`}>🥇晋级{top2set.get(s.code).rank}</em>}
                          <span className={`db-badge ${h >= 3 ? 'db-high' : ''}`}>{s.daysBoards || (h + '板')}</span>
                          {yd && <em className={`yd-badge ${yd.cls}`} title="板数倒计时：主板10日偏离+100%≈8板 · 创业/科创≈4板 · 北交所≈3板 触发严重异动停牌核查；2连板起即异常波动公告">⚠{yd.text}</em>}
                          {dv && <em className={`yd-badge ${dv.cls}`} title={ydTitle(s)}>⚠{dv.text}</em>}
                          {promo && <em className="db-promo" title={`昨日 ${prevLb} 板 → 今日 ${h} 板`}>↑晋级</em>}
                          <span className={pctCls(s.pct)} style={{ fontSize: 14, fontWeight: 700 }}>{fmtPct(s.pct)}</span>
                          <small className="chip-line2">{s.code} · {boardAttr(s.code)} · 封 {fmtAmount(s.sealFund)}</small>
                          <small className="chip-line2">首封 {s.firstSeal || '-'}{s.zhaCount > 0 ? ` · 炸${s.zhaCount}` : ''}</small>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
          {zbList.length > 0 && (
            <div className="panel tianti-row">
              <div className="tianti-head">
                <span className="lb">炸板池</span>
                <span className="tianti-count">{zbList.length} 只</span>
                <span className="muted" style={{ fontSize: 11 }}>封板失败回落的票：次日弱转强=机会，弱势阴跌=放弃</span>
              </div>
              <div className="tianti-stocks">
                {zbList.map((s) => {
                  const dv = devTag(s);
                  return (
                    <button className="stock-chip zb-chip" key={s.code} title={`${s.industry || ''} · 点击看详情`} onClick={() => onOpenStock(s.code, s.name)}>
                      <b>{s.name}</b>
                      <span className={pctCls(s.pct)}>{fmtPct(s.pct)}</span>
                      {dv && <em className={`yd-badge ${dv.cls}`} title="10日累计涨幅实算：≥100% 触发严重异动停牌核查">⚠{dv.text}</em>}
                      <small className="chip-line2">炸{s.zhaCount || 1} 次 · {s.industry || '-'}</small>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          {ladder.length === 0 && <div className="empty">暂无涨停数据{histDate ? '（该日无存档）' : ''}</div>}
        </div>
      )}

      {view === 'table' && <PoolTable rows={zt} onWatch={onWatch} watchCodes={watchCodes} onOpenStock={onOpenStock} lhb={lhb} />}

      <details>
        <summary>策略回测 · 打板/低吸/半路的历史胜率（本地 K 线重放）</summary>
        <div className="hint">与「形态选股」页共用回测引擎；此处只保留涨停池相关口径。</div>
      </details>

      {/* 游资席位榜：东财营业部近一月净买入 TOP（知名席位人工整理，仅供参考） */}
      <details>
        <summary>游资席位榜{hotMoney ? '（' + hotMoney.cycleName + '净买入 TOP）' : ''}</summary>
        {hotMoney && hotMoney.seats?.length > 0 ? (
          <table className="tbl">
            <thead><tr><th>营业部</th><th>净买入</th><th>上榜次数</th><th>次日均收益</th><th>胜率</th><th>主买股票</th></tr></thead>
            <tbody>
              {hotMoney.seats.slice(0, 15).map((g, i) => {
                const st = seatStats?.seats?.find((x) => x.seat === g.seat);
                return (
                  <tr key={g.seat + i}>
                    <td className="name">
                      {g.known ? <span className="tag-hot" style={{ marginRight: 4 }}>{g.known}</span> : null}
                      {g.seat}
                      {g.style && <small className="muted"> {g.style}</small>}
                    </td>
                    <td className="up bold">{g.netBuy} 亿</td>
                    <td>{g.onListTimes}</td>
                    <td className={st ? (st.avgRet > 0 ? 'up bold' : 'down bold') : 'muted'} title={st ? st.buys + ' 次新买入样本' : '样本积累中'}>
                      {st ? (st.avgRet > 0 ? '+' : '') + st.avgRet + '%' : '-'}
                    </td>
                    <td className={st ? (st.winRate >= 50 ? 'up' : 'down') : 'muted'}>{st ? st.winRate + '%' : '-'}</td>
                    <td style={{ fontSize: 11 }}>{g.stocks.map((s) => s.name).join(' · ')}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <div className="empty">席位数据加载中（东财营业部统计，15 分钟缓存）</div>
        )}
        {seatStats?.overall && (
          <div className="hint">
            接力战绩（近一月口径差分）：{seatStats.overall.events} 次新买入 · 次日均收益 <span className={seatStats.overall.avgRet > 0 ? 'up' : 'down'}>{seatStats.overall.avgRet > 0 ? '+' : ''}{seatStats.overall.avgRet}%</span> · 胜率 {seatStats.overall.winRate}%（{seatStats.overall.snapDays} 个快照日）
          </div>
        )}
        <div className="hint">净买入 = 买入额 − 卖出额（龙虎榜营业部口径）。知名席位名单为人工整理，风格会随时间变化；接力胜率从接入日起积累，样本少时别当真，仅供参考，不构成推荐。</div>
      </details>
    </div>
  );
}
