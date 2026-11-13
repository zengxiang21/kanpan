// 板块轮动：新浪行业板块实时涨跌 + 领涨股 + 题材涨停数（东财涨停池口径）
import { useEffect, useRef, useState } from 'react';
import { fmtPct, pctCls, fmtAmount } from '../lib/format.js';
import { api, CLOUD } from '../lib/api.js';

export default function SectorsPage({ pools, onOpenStock }) {
  const [sectors, setSectors] = useState([]);
  const [lifecycle, setLifecycle] = useState({});
  const prevRank = useRef(new Map()); // 上一轮 code->排名，用于算轮动方向
  const [rankNow, setRankNow] = useState(new Map());
  const [openTheme, setOpenTheme] = useState(null);
  const [err, setErr] = useState(null);
  const [at, setAt] = useState(null);
  const [slog, setSlog] = useState(null); // 板块轮动快照（10 分钟一档）+ 预测
  // 轮动时间线默认折叠（2026-11-08 用户需求）：整页板块榜才是主视图，时间线是回看工具
  const [tlOpen, setTlOpen] = useState(false);
  const [leek, setLeek] = useState(null); // 板块韭菜浓度总榜（融资杠杆代理口径）

  useEffect(() => {
    let stop = false;
    const load = async () => {
      try {
        const d = await api('sectors');
        if (!stop) {
          if (d.error) setErr(d.error);
          else {
            setErr(null);
            const next = new Map(d.map((x, i) => [x.code, i]));
            setRankNow(next);
            setSectors((prev) => {
              prevRank.current = new Map(prev.map((x, i) => [x.code, i]));
              return d;
            });
            setAt(Date.now());
          }
        }
      } catch { /* 下轮重试 */ }
    };
    load();
    const t = setInterval(load, 30_000);
    // 轮动快照/预测：与板块榜同频拉（快照服务端 10 分钟才存一档，这里只读）
    const loadSlog = () => api('sectorlog').then((d) => d && !d.error && setSlog(d)).catch(() => {});
    loadSlog();
    const t2 = setInterval(loadSlog, 30_000);
    return () => { stop = true; clearInterval(t); clearInterval(t2); };
  }, []);

  // 板块生命周期：连续在榜天数（1天=启动，2-3天=发酵，4天+=高位）
  useEffect(() => {
    const loadLc = () => api('sectors/lifecycle').then((d) => d && !d.error && setLifecycle(d)).catch(() => {});
    loadLc();
    if (CLOUD) return;
    const t = setInterval(loadLc, 5 * 60_000);
    return () => clearInterval(t);
  }, []);

  // 韭菜浓度：两融明细拉取较重，3 分钟一档
  useEffect(() => {
    const loadLeek = () => api('leek').then((d) => d && !d.error && setLeek(d)).catch(() => {});
    loadLeek();
    if (CLOUD) return;
    const t = setInterval(loadLeek, 3 * 60_000);
    return () => clearInterval(t);
  }, []);

  // 题材涨停数（涨停池行业口径）
  const themeMap = new Map();
  for (const z of pools?.zt || []) {
    if (!z.industry) continue;
    const g = themeMap.get(z.industry) || { industry: z.industry, count: 0, top: z.name, lianban: 0 };
    g.count++;
    if ((z.lianban || 1) > g.lianban) { g.lianban = z.lianban; g.top = z.name; }
    themeMap.set(z.industry, g);
  }
  const themes = [...themeMap.values()].sort((a, b) => b.count - a.count).slice(0, 15);
  const up = sectors.filter((s) => s.pct > 0).length;

  // 轮动口径：10 分钟快照对比（过滤 30 秒噪音）——最新一档 vs 上一档的变化
  const snaps = slog?.snapshots || [];
  const lastSnap = snaps.length ? snaps[snaps.length - 1] : null;
  const rotMap = new Map((lastSnap?.changes || []).map((c) => [c.name, c]));
  const enteredSet = new Set(lastSnap?.entered || []);

  return (
    <div className="page">
      <h2 className="page-title">
        板块轮动
        <span className="page-tag">30 秒刷新 {at ? '· ' + new Date(at).toLocaleTimeString('zh-CN', { hour12: false }) : ''}</span>
      </h2>
      <div className="hint" style={{ marginBottom: 10 }}>
        {err ? `加载失败：${err}（30秒后自动重试）` : `共 ${sectors.length} 个行业板块，上涨 ${up} 个 · 轮动方向看排名迁移，主线 = 连续 2 天进前 10 且涨停家数 ≥3 · 「第N天」= 连续进涨幅榜的天数（1天=启动，2-3天=发酵，4天+=高位防分歧）`}
      </div>

      {/* ============ 下一时段轮动预测（基于 10 分钟快照量能） ============ */}
      <div className="panel" style={{ marginBottom: 12, borderColor: slog?.predict?.length ? 'var(--accent)' : undefined }}>
        <h3>下一时段轮动预测<span className="page-tag">10 分钟一档 · 基于量能</span></h3>
        {slog?.predict?.length ? (
          <div className="rot-predicts">
            {slog.predict.map((p, i) => (
              <div className={`rot-pred ${i === 0 ? 'rot-pred1' : ''}`} key={p.name}>
                <div className="rot-pred-head">
                  <b>{i === 0 ? '🎯 ' : ''}{p.name}</b>
                  <span className={`lb ${p.confidence === '高' ? 'lb-high' : 'lb-warn'}`}>{p.confidence}置信</span>
                </div>
                <div className="rot-pred-meta">
                  现涨幅 <span className={p.pct > 0 ? 'up' : 'down'}>{p.pct > 0 ? '+' : ''}{p.pct}%</span> · 第 {p.rank} 名 · 成交 {fmtAmount(p.amount)} · 评分 {p.score}
                </div>
                <div className="rot-pred-signals">{p.signals.map((s, j) => <em key={j}>{s}</em>)}</div>
              </div>
            ))}
          </div>
        ) : (
          <div className="empty">积累快照中（交易时段每 10 分钟一档，至少 2 档后出预测）——预测信号：量能份额提升 / 涨幅加速度 / 排名连续爬升 / 补涨候选</div>
        )}
        <div className="hint">{slog?.note || '预测逻辑：资金先于价格——某板块成交额份额连续提升但涨幅还没起来，是下一时段最可能轮动到的方向'}</div>
      </div>

      {/* ============ 轮动时间线（10 分钟一档回看）—— 默认折叠 ============ */}
      {snaps.length > 0 && (
        <div className="panel" style={{ marginBottom: 12 }}>
          <h3 style={{ cursor: 'pointer' }} onClick={() => setTlOpen(!tlOpen)}>
            轮动时间线<span className="page-tag">今日 {snaps.length} 档 · 每 10 分钟一档</span>
            <button className="mini" onClick={(e) => { e.stopPropagation(); setTlOpen(!tlOpen); }}>
              {tlOpen ? '▲ 收起' : `▼ 展开回看（最新 ${snaps[snaps.length - 1]?.hm || ''} 档）`}
            </button>
          </h3>
          {tlOpen && (
            <>
              <div className="rot-timeline">
                {snaps.slice().reverse().map((sn, i) => (
                  <div className={`rot-tl-row ${i === 0 ? 'rot-tl-latest' : ''}`} key={sn.slot}>
                    <span className="rot-tl-time">{sn.hm}</span>
                    <span className="rot-tl-top">
                      {sn.sectors.slice(0, 5).map((s, j) => (
                        <em key={s.name} className={j === 0 ? 'rot-tl-first' : ''}>
                          {j + 1}.{s.name}<span className={s.pct > 0 ? 'up' : 'down'}> {s.pct > 0 ? '+' : ''}{s.pct}%</span>
                        </em>
                      ))}
                    </span>
                    <span className="rot-tl-changes">
                      {sn.changes?.slice(0, 3).map((c) => (
                        <em key={c.name} className={c.delta > 0 ? 'up' : 'down'}>
                          {c.name}{c.delta > 0 ? `↑${c.delta}` : `↓${-c.delta}`}
                        </em>
                      ))}
                      {sn.entered?.length > 0 && <em className="up">新进:{sn.entered.slice(0, 2).join('/')}</em>}
                      {sn.exited?.length > 0 && <em className="down">掉出:{sn.exited.slice(0, 2).join('/')}</em>}
                      {!sn.changes?.length && !sn.entered?.length && i === snaps.length - 1 && <em className="muted">首档</em>}
                    </span>
                  </div>
                ))}
              </div>
              <div className="hint">倒序展示（最新在上）：每行的「变化」是与 10 分钟前一档的排名迁移——连续同向 = 趋势，突然反向 = 轮动拐点</div>
            </>
          )}
        </div>
      )}

      {/* 板块韭菜浓度总榜：散户杠杆/投机情绪聚集度（代理口径）*/}
      <div className="panel" style={{ marginBottom: 12 }}>
        <h3>板块韭菜浓度总榜<span className="page-tag">两融 T+1 · 越高越危险</span></h3>
        {leek?.industries?.length ? (
          <table className="tbl compact leek-tbl">
            <thead>
              <tr>
                <th>#</th><th>板块</th><th>韭菜浓度</th><th>融资/流通</th><th>换手</th><th>还套着没走</th><th>担保比</th><th>强平多米诺</th>
              </tr>
            </thead>
            <tbody>
              {leek.industries.map((g, i) => (
                <tr key={g.industry}>
                  <td className="muted">{i + 1}</td>
                  <td className="name">
                    {g.industry}
                    <div className="leek-label">{g.tier} · {g.label}</div>
                  </td>
                  <td className="leek-score-cell">
                    <span className={`bold ${g.score >= 60 ? 'down' : g.score >= 45 ? '' : 'up'}`}>{g.score}</span>
                    <div className="leek-bar">
                      <i className={g.score >= 60 ? 'hi' : g.score >= 45 ? 'mid' : 'lo'} style={{ width: `${g.score}%` }} />
                    </div>
                  </td>
                  <td className={g.ratio >= 3 ? 'down bold' : ''}>{g.ratio}%</td>
                  <td>{g.turnoverAvg != null ? `${g.turnoverAvg}%` : '—'}</td>
                  <td className={g.trappedPct >= 80 ? 'down' : ''}>
                    {g.trappedPct != null ? `${g.trappedPct}%` : '—'}
                    {g.trappedLoss != null && <span className="muted"> {g.trappedLoss}%</span>}
                  </td>
                  <td className={g.cascade && g.cascade.current <= 150 ? 'down bold' : ''}>
                    {g.cascade ? `${g.cascade.current}%` : '—'}
                  </td>
                  <td className="leek-wave">
                    {g.cascade?.waves.map((w) => (
                      <em key={w.line} className={w.broken ? 'w-broken' : ''}>
                        {w.line}%{w.broken ? '已破' : `再跌${w.dropPct}%`}
                      </em>
                    ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <div className="empty">计算中（需两融明细 + 60 日历史，开盘后约 1 分钟出数）</div>
        )}
        <div className="hint">
          {leek?.note || '浓度合成：融资余额占流通比 40% + 换手 20% + 炸板率 15% + 小盘占比 15% + 连板高度 10%'}
          {leek?.marginDate && ` · 两融数据日期 ${leek.marginDate}`}
        </div>
      </div>

      <div className="row2">
        <div className="panel">
          <h3>行业涨幅榜 Top15（新浪口径 · 实时）</h3>
          <table className="tbl compact">
            <thead><tr><th>板块</th><th>涨幅</th><th>轮动</th><th>家数</th><th>成交额</th><th>领涨股</th></tr></thead>
            <tbody>
              {sectors.slice(0, 15).map((s) => (
                <tr key={s.code}>
                  <td className="name">
                    {s.name}
                    {lifecycle[s.name] && (
                      <small
                        className="theme-tag"
                        style={lifecycle[s.name].days >= 4 ? { background: 'rgba(248,113,113,0.16)', color: 'var(--down)' } : undefined}
                        title={'连续在榜 ' + lifecycle[s.name].days + ' 天：' + lifecycle[s.name].pcts.map((p) => p.day.slice(5) + ' ' + p.pct.toFixed(1) + '%').join(' → ') + '（1天=启动，2-3天=发酵，4天+=高位防分歧）'}
                      >
                        第{lifecycle[s.name].days}天
                      </small>
                    )}
                  </td>
                  <td className={`bold ${pctCls(s.pct)}`}>{fmtPct(s.pct)}</td>
                  <td className="muted" title="与 10 分钟前一档快照相比的排名变化（10 分钟口径，过滤 30 秒噪音）；新进=首次进入 Top15">
                    {(() => {
                      if (enteredSet.has(s.name)) return <span className="up">新进</span>;
                      const ch = rotMap.get(s.name);
                      if (!ch) return '-';
                      const dd = ch.delta;
                      return dd > 0 ? <span className="up">↑{dd}</span> : dd < 0 ? <span className="down">↓{-dd}</span> : '·';
                    })()}
                  </td>
                  <td>{s.count}</td>
                  <td>{fmtAmount(s.amount)}</td>
                  <td className="muted">
                    {s.leaderCode
                      ? <span className="name-link" onClick={() => onOpenStock?.(s.leaderCode, s.leader)}>{s.leader}</span>
                      : s.leader}{' '}
                    {fmtPct(s.leaderPct)}
                  </td>
                </tr>
              ))}
              {sectors.length === 0 && <tr><td colSpan={6} className="empty">加载中…</td></tr>}
            </tbody>
          </table>
        </div>
        <div className="panel">
          <h3>行业跌幅榜 Top10（防补跌）</h3>
          <table className="tbl compact">
            <thead><tr><th>板块</th><th>涨幅</th><th>领涨股</th></tr></thead>
            <tbody>
              {sectors.slice(-10).reverse().map((s) => (
                <tr key={s.code}>
                  <td className="name">{s.name}</td>
                  <td className={`bold ${pctCls(s.pct)}`}>{fmtPct(s.pct)}</td>
                  <td className="muted">
                    {s.leaderCode
                      ? <span className="name-link" onClick={() => onOpenStock?.(s.leaderCode, s.leader)}>{s.leader}</span>
                      : s.leader}
                  </td>
                </tr>
              ))}
              {sectors.length === 0 && <tr><td colSpan={3} className="empty">加载中…</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      <div className="panel">
        <h3>题材涨停热度（涨停池行业口径 · 只统计已涨停）</h3>
        <div className="tianti-stocks">
          {themes.map((t) => (
            <button className="us-card dir-btn" key={t.industry} onClick={() => setOpenTheme(openTheme === t.industry ? null : t.industry)} title="点击展开该题材涨停股">
              <div className="us-head"><b>{t.industry}</b><span className="up bold">{t.count} 家</span></div>
              <div className="muted" style={{ fontSize: 11 }}>最高 {t.lianban}板 · {t.top}</div>
              {openTheme === t.industry && (
                <div style={{ marginTop: 6, textAlign: 'left' }}>
                  {(pools?.zt || []).filter((z) => z.industry === t.industry).map((z) => (
                    <div key={z.code} style={{ fontSize: 12 }}>
                      {z.lianban > 1 ? z.lianban + '板·' : ''}
                      <span className="name-link" onClick={(e) => { e.stopPropagation(); onOpenStock?.(z.code, z.name); }}>{z.name}</span>
                      <span className="muted"> {z.firstSeal || ''}</span>
                    </div>
                  ))}
                </div>
              )}
            </button>
          ))}
          {themes.length === 0 && <div className="empty">暂无涨停数据</div>}
        </div>
        <div className="hint" style={{ marginTop: 8 }}>两个榜单交叉看：行业涨幅榜靠前 + 涨停家数多 = 真主线；涨幅高但涨停少 = 权重拉动，不动</div>
      </div>
    </div>
  );
}
