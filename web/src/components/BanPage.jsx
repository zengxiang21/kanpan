// 打板监控页：晋级候选（昨日涨停∩竞价强势）+ 首板候选（放量突破）+ 炸板高危 + 空间梯队
// 规则聚合，非推荐；数据 15 秒刷新
import { useEffect, useState } from 'react';
import { fmtPrice, fmtPct, pctCls, fmtAmount } from '../lib/format.js';
import { api, CLOUD } from '../lib/api.js';

const PHASE_LABEL = { pre: '盘前', auction: '竞价中', auction_end: '竞价定稿', trading: '交易中', lunch: '午休', closed: '已收盘', after: '盘后' };
const BAN_VIEW_KEY = 'ban-view-v1';

function limitOf(code) {
  if (/^(30|68)/.test(code || '')) return 20;
  if (/^(8|4|92)/.test(code || '')) return 30;
  return 10;
}

export default function BanPage({ onOpenStock, onWatch }) {
  const [d, setD] = useState(null);
  const [at, setAt] = useState(null);
  const [err, setErr] = useState(null);
  const [view, setView] = useState(() => {
    try { return localStorage.getItem(BAN_VIEW_KEY) === 'list' ? 'list' : 'card'; } catch { return 'card'; }
  });

  useEffect(() => {
    try { localStorage.setItem(BAN_VIEW_KEY, view); } catch {}
  }, [view]);

  useEffect(() => {
    let stop = false;
    const load = async () => {
      try {
        const j = await api('ban');
        if (!stop) {
          if (j.error) setErr(j.error);
          else { setErr(null); setD(j); setAt(Date.now()); }
        }
      } catch { /* 下轮重试 */ }
    };
    load();
    if (CLOUD) return;
    const t = setInterval(load, 15_000);
    return () => { stop = true; clearInterval(t); };
  }, []);

  const isCard = view === 'card';

  return (
    <div className="page">
      <h2 className="page-title">
        打板监控
        <span className="page-tag">{d ? (PHASE_LABEL[d.phase] || d.phase) + ' · ' : ''}15 秒刷新{at ? ' · ' + new Date(at).toLocaleTimeString('zh-CN', { hour12: false }) : ''}</span>
        <span className="flex-sp" />
        <div className="scan-view-switch" role="group" aria-label="视图切换">
          <button type="button" className={`mini ${isCard ? 'active-mini' : ''}`} onClick={() => setView('card')}>卡片</button>
          <button type="button" className={`mini ${!isCard ? 'active-mini' : ''}`} onClick={() => setView('list')}>列表</button>
        </div>
      </h2>

      {err && <div className="hint" style={{ marginBottom: 10 }}>加载失败：{err}</div>}

      <div className="cards" style={{ marginBottom: 12 }}>
        <div className="card">
          <div className="k">今日涨停</div>
          <div className="v up">{d?.stats?.ztCount ?? '-'}</div>
          <div className="note">最高 {d?.stats?.maxLianban || 0} 板</div>
        </div>
        <div className="card">
          <div className="k">炸板池</div>
          <div className="v down">{d?.stats?.zbCount ?? '-'}</div>
          <div className="note">开板回落的票</div>
        </div>
        <div className="card">
          <div className="k">昨日涨停</div>
          <div className="v">{d?.stats?.prevZtCount ?? '-'}</div>
          <div className="note">今日晋级候选池</div>
        </div>
      </div>

      {/* 实时变化条（vs 上一轮，高频盯盘核心） */}
      {d?.changes && ((d.changes.newZt?.length || d.changes.newZb?.length || d.changes.sealDrop?.length) ? (
        <div className="panel ban-changes" style={{ marginBottom: 12 }}>
          {d.changes.newZt?.length > 0 && (
            <div className="ban-chg-row up">
              ▲ 新涨停 {d.changes.newZt.length} 只：
              {d.changes.newZt.map((x) => (
                <button key={x.code} className="ban-chip up" onClick={() => onOpenStock?.(x.code, x.name)}>
                  {x.name}{x.lianban > 1 ? ` ${x.lianban}板` : ''}
                </button>
              ))}
            </div>
          )}
          {d.changes.newZb?.length > 0 && (
            <div className="ban-chg-row down">
              ▼ 新炸板 {d.changes.newZb.length} 只：
              {d.changes.newZb.map((x) => (
                <button key={x.code} className="ban-chip down" onClick={() => onOpenStock?.(x.code, x.name)}>{x.name}</button>
              ))}
            </div>
          )}
          {d.changes.sealDrop?.length > 0 && (
            <div className="ban-chg-row warn">
              ⚠ 封单骤减（持仓者盯，可能要开板）：
              {d.changes.sealDrop.map((x) => (
                <button key={x.code} className="ban-chip" onClick={() => onOpenStock?.(x.code, x.name)} title="封单较上轮大幅下降">
                  {x.name} -{x.dropPct}%
                </button>
              ))}
            </div>
          )}
          <div className="hint">左下角浮窗同源展示，任何页面都能看到这些变化</div>
        </div>
      ) : null)}

      <div className="panel" style={{ marginBottom: 12, borderColor: (d?.approaching?.length || 0) > 0 ? 'var(--accent)' : undefined }}>
        <h3>触板监控<span className="page-tag">未涨停但逼近涨停线 · 打板选手盯这</span></h3>
        {d?.approaching?.length ? (
          isCard ? (
            <div className="ban-card-grid">
              {d.approaching.map((s) => {
                const lim = limitOf(s.code);
                const ratio = Math.max(0, Math.min(100, ((Number(s.pct) || 0) / lim) * 100));
                return (
                  <div className="ban-card ban-card-accent" key={s.code}>
                    <div className="ban-card-head">
                      {lim > 10 && <span className="lb lb-high">{lim}cm</span>}
                      <span className="ban-card-title">
                        <span className="name-link" onClick={() => onOpenStock?.(s.code, s.name)}>{s.name}</span>
                        <small>{s.code}</small>
                      </span>
                      <span className="flex-sp" />
                      <span className={`ban-card-pct ${pctCls(s.pct)}`}>{fmtPct(s.pct)}</span>
                      <button className="mini" onClick={() => onWatch?.(s.code, s.name)}>+自选</button>
                    </div>
                    <div className="ban-card-meta">
                      <span>现价 <b>{fmtPrice(s.price)}</b></span>
                      <span>换手 <b>{s.turnover != null ? s.turnover.toFixed(1) + '%' : '-'}</b></span>
                      {s.industry && <span>{s.industry}</span>}
                    </div>
                    <div className="ban-card-bar" title={`距 ${lim}% 涨停线 ${(lim - (Number(s.pct) || 0)).toFixed(1)}%`}>
                      <span style={{ width: `${ratio}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <table className="tbl compact">
              <thead><tr><th>名称</th><th>现价</th><th>涨幅</th><th>换手</th><th>行业</th><th></th></tr></thead>
              <tbody>
                {d.approaching.map((s) => (
                  <tr key={s.code}>
                    <td className="name"><span className="name-link" onClick={() => onOpenStock?.(s.code, s.name)}>{s.name}</span></td>
                    <td>{fmtPrice(s.price)}</td>
                    <td className={pctCls(s.pct)}>{fmtPct(s.pct)}</td>
                    <td className="muted">{s.turnover != null ? s.turnover.toFixed(1) + '%' : '-'}</td>
                    <td className="muted" style={{ fontSize: 11 }}>{s.industry}</td>
                    <td><button className="mini" onClick={() => onWatch?.(s.code, s.name)}>+自选</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        ) : (
          <div className="empty">暂无逼近涨停线的票（盘中实时；20cm 板按 ≥14%、主板按 ≥7% 监控）</div>
        )}
        <div className="hint">触板 = 封板前的黄金窗口：挂涨停价排队，封单 &gt;5000 万且板块有跟风才留，否则秒撤（炸板代价 -10%）</div>
      </div>

      {/* 盘中实时 · 同题材 20cm/30cm 弹性龙头（由已下线的「盘中打板」合并至此） */}
      {(d?.crossBoard || []).length > 0 && (
        <div className="panel" style={{ marginBottom: 12, borderColor: 'var(--up)' }}>
          <h3>⚡ 同题材 20cm/30cm 弹性龙头<span className="page-tag">按主线方向实时追踪高弹性龙头 · 15秒刷新</span></h3>
          {(d.crossBoard || []).map((x) => (
            <div key={x.direction} style={{ marginBottom: 8 }}>
              <div className="muted" style={{ fontSize: 11.5, marginBottom: 4 }}>
                <b>第{x.dirRank}强 {x.direction}</b>（{x.dirCount}只 · {x.dirTopBoard}带领 {x.dirTop || '-'}）
              </div>
              <div className="us-grid">
                {(x.leaders || []).map((l) => (
                  <button className="us-card dir-btn" key={l.code} onClick={() => onOpenStock?.(l.code, l.name)} title={`${l.board} · 点击看K线`}>
                    <div className="us-head">
                      <b>{l.name}</b>
                      <span className={`bold ${l.pct > 0 ? 'up' : l.pct < 0 ? 'down' : ''}`}>{l.pct > 0 ? '+' : ''}{l.pct}%</span>
                    </div>
                    <div className="muted" style={{ fontSize: 11 }}>
                      <em className="lb lb-high" style={{ marginRight: 4 }}>{l.board}</em>
                      {l.amountYi != null ? ` 额${l.amountYi}亿` : ''}{l.volRatio != null ? ` · 量比${l.volRatio}` : ''}{l.turnover != null ? ` · 换手${(+l.turnover).toFixed(1)}%` : ''}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="panel" style={{ marginBottom: 12 }}>
        <h3>晋级候选<span className="page-tag">昨日涨停 ∩ 今日竞价强势</span></h3>
        {d?.jinji?.length ? (
          isCard ? (
            <div className="ban-card-grid">
              {d.jinji.map((s) => (
                <div className="ban-card" key={s.code}>
                  <div className="ban-card-head">
                    <span className={`lb ${s.lianban >= 3 ? 'lb-high' : ''}`}>{s.lianban || 1}板</span>
                    <span className="ban-card-title">
                      <span className="name-link" onClick={() => onOpenStock?.(s.code, s.name)}>{s.name}</span>
                      <small>{s.code}</small>
                    </span>
                    <span className="flex-sp" />
                    <span className={`ban-card-pct ${pctCls(s.gap)}`}>{s.gap != null ? (s.gap > 0 ? '+' : '') + s.gap.toFixed(1) + '%' : '-'}</span>
                    <button className="mini" onClick={() => onWatch?.(s.code, s.name)}>+自选</button>
                  </div>
                  <div className="ban-card-meta">
                    <span>竞价分 <b className="up">{s.score}</b></span>
                    {s.dir && <span>方向 <b>{s.dir}</b></span>}
                    {s.industry && <span>{s.industry}</span>}
                  </div>
                  {((s.themes && s.themes.length > 0) || (s.reasons && s.reasons.length > 0)) && (
                    <div className="ban-card-tags">
                      {(s.themes || []).slice(0, 2).map((t, i) => <em key={`t${i}`}>{t}</em>)}
                      {(s.reasons || []).slice(0, 3).map((r, i) => <em key={`r${i}`}>{r}</em>)}
                    </div>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <table className="tbl compact">
              <thead><tr><th>名称</th><th>板数</th><th>竞价分</th><th>竞价涨幅</th><th>方向</th></tr></thead>
              <tbody>
                {d.jinji.map((s) => (
                  <tr key={s.code}>
                    <td className="name">
                      <span className="name-link" onClick={() => onOpenStock?.(s.code, s.name)}>{s.name}</span>
                      {s.themes?.length > 0 && <small className="theme-tag" style={{ marginLeft: 4 }}>{s.themes[0]}</small>}
                    </td>
                    <td><span className={`lb ${s.lianban >= 3 ? 'lb-high' : ''}`}>{s.lianban || 1}板</span></td>
                    <td className="up bold">{s.score}</td>
                    <td className={pctCls(s.gap)}>{s.gap != null ? (s.gap > 0 ? '+' : '') + s.gap.toFixed(1) + '%' : '-'}</td>
                    <td className="muted" style={{ fontSize: 11 }}>{s.dir || '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        ) : (
          <div className="empty">{d?.phase === 'trading' || d?.phase === 'closed' ? '竞价数据只在盘前/竞价时段有意义（9:15-9:25 看竞价雷达）' : '竞价数据积累中（9:15 后刷新）'}</div>
        )}
        <div className="hint">竞价分 = 竞价涨幅/量/匹配度加权；连板越高越看封单质量，别只看分高</div>
      </div>

      <div className="panel" style={{ marginBottom: 12 }}>
        <h3>首板候选<span className="page-tag">放量突破 · 未涨停</span></h3>
        {d?.shouban?.length ? (
          isCard ? (
            <div className="ban-card-grid">
              {d.shouban.map((s) => (
                <div className="ban-card" key={s.code}>
                  <div className="ban-card-head">
                    <span className={`lb ${s.score >= 80 ? 'lb-high' : ''}`}>{s.score}</span>
                    <span className="ban-card-title">
                      <span className="name-link" onClick={() => onOpenStock?.(s.code, s.name)}>{s.name}</span>
                      <small>{s.code}</small>
                    </span>
                    <span className="flex-sp" />
                    <span className={`ban-card-pct ${pctCls(s.pct)}`}>{fmtPct(s.pct)}</span>
                    <button className="mini" onClick={() => onWatch?.(s.code, s.name)}>+自选</button>
                  </div>
                  <div className="ban-card-meta">
                    <span>现价 <b>{fmtPrice(s.price)}</b></span>
                    {s.industry && <span>{s.industry}</span>}
                  </div>
                  {s.reasons?.length > 0 && (
                    <div className="ban-card-tags">
                      {s.reasons.slice(0, 4).map((r, i) => <em key={i}>{r}</em>)}
                    </div>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <table className="tbl compact">
              <thead><tr><th>名称</th><th>现价</th><th>涨幅</th><th>评分</th><th>入选理由</th></tr></thead>
              <tbody>
                {d.shouban.map((s) => (
                  <tr key={s.code}>
                    <td className="name">
                      <span className="name-link" onClick={() => onOpenStock?.(s.code, s.name)}>{s.name}</span>
                      <small className="muted" style={{ marginLeft: 4 }}>{s.industry}</small>
                    </td>
                    <td>{fmtPrice(s.price)}</td>
                    <td className={pctCls(s.pct)}>{fmtPct(s.pct)}</td>
                    <td className="up bold">{s.score}</td>
                    <td className="muted" style={{ fontSize: 11 }}>{(s.reasons || []).join(' · ')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        ) : (
          <div className="empty">{d ? '暂无候选（需要日线库就绪 + 交易时段快照）' : '加载中…'}</div>
        )}
        <div className="hint">突破未涨停 = 还有空间但确定性低一档，适合低吸不适合打板</div>
      </div>

      <div className="panel" style={{ marginBottom: 12 }}>
        <h3>炸板高危<span className="page-tag">持仓者盯</span></h3>
        {d?.risk?.length ? (
          isCard ? (
            <div className="ban-card-grid">
              {d.risk.map((s) => (
                <div className="ban-card ban-card-warn" key={s.code}>
                  <div className="ban-card-head">
                    <span className="ban-zha-badge">炸{s.zhaCount}次</span>
                    <span className="ban-card-title">
                      <span className="name-link" onClick={() => onOpenStock?.(s.code, s.name)}>{s.name}</span>
                      <small>{s.code}</small>
                    </span>
                    <span className="flex-sp" />
                    <span className={`ban-card-pct ${pctCls(s.pct)}`}>{fmtPct(s.pct)}</span>
                    <button className="mini" onClick={() => onWatch?.(s.code, s.name)}>+自选</button>
                  </div>
                  <div className="ban-card-meta">
                    {s.industry && <span>{s.industry}</span>}
                  </div>
                  {s.themes?.length > 0 && (
                    <div className="ban-card-tags">
                      {s.themes.slice(0, 3).map((t, i) => <em key={i}>{t}</em>)}
                    </div>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <table className="tbl compact">
              <thead><tr><th>名称</th><th>现价涨幅</th><th>炸板次数</th><th>行业</th></tr></thead>
              <tbody>
                {d.risk.map((s) => (
                  <tr key={s.code}>
                    <td className="name"><span className="name-link" onClick={() => onOpenStock?.(s.code, s.name)}>{s.name}</span></td>
                    <td className={pctCls(s.pct)}>{fmtPct(s.pct)}</td>
                    <td className="warn">{s.zhaCount}</td>
                    <td className="muted" style={{ fontSize: 11 }}>{s.industry}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        ) : (
          <div className="empty">暂无炸板</div>
        )}
        <div className="hint">炸板 ≥2 次且回封无力的，尾盘大概率收不上；持仓票中招的盯紧</div>
      </div>

      <div className="panel" style={{ marginBottom: 12 }}>
        <h3>空间梯队<span className="page-tag">封单合计</span></h3>
        {d?.ladder?.length ? (
          isCard ? (
            <div className="ban-card-grid">
              {d.ladder.map((g) => (
                <div className="ban-card" key={g.lianban}>
                  <div className="ban-card-head">
                    <span className={`lb ${g.lianban >= 3 ? 'lb-high' : ''}`}>{g.lianban}板</span>
                    <span className="muted" style={{ fontSize: 12 }}><b>{g.count}</b> 只</span>
                    <span className="flex-sp" />
                    <span className="muted" style={{ fontSize: 12 }}>封单 <b style={{ color: 'var(--text)' }}>{fmtAmount(g.sealFund)}</b></span>
                  </div>
                  <div className="ban-ladder-stocks">
                    {g.stocks.map((st) => (
                      <button key={st.code} className="ban-ladder-chip" onClick={() => onOpenStock?.(st.code, st.name)}>
                        {st.name}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <table className="tbl compact">
              <thead><tr><th>高度</th><th>只数</th><th>封单合计</th><th>代表股</th></tr></thead>
              <tbody>
                {d.ladder.map((g) => (
                  <tr key={g.lianban}>
                    <td><span className={`lb ${g.lianban >= 3 ? 'lb-high' : ''}`}>{g.lianban}板</span></td>
                    <td>{g.count}</td>
                    <td>{fmtAmount(g.sealFund)}</td>
                    <td className="muted" style={{ fontSize: 11 }}>
                      {g.stocks.map((st, idx) => (
                        <span key={st.code}>
                          {idx > 0 && ' · '}
                          <span className="name-link" onClick={() => onOpenStock?.(st.code, st.name)}>{st.name}</span>
                        </span>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        ) : (
          <div className="empty">加载中…</div>
        )}
        <div className="hint">{d?.note}</div>
      </div>
    </div>
  );
}
