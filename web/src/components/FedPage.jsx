// 美联储 FOMC 追踪看板（数据源：MacroMargin 公开追踪数据库 /api/fed）
import { useEffect, useMemo, useState } from 'react';
import { fmtTime } from '../lib/format.js';

function HawkDoveChart({ series = [], lastMeetingVal = null }) {
  if (!series || series.length < 2) return <div className="empty">暂无走势数据</div>;
  const W = 520, H = 148, padL = 36, padR = 14, padT = 14, padB = 22;
  const vals = series.map((p) => p[1]);
  const minV = Math.min(-0.5, ...vals);
  const maxV = Math.max(0.5, ...vals);
  const span = maxV - minV || 1;
  const iw = W - padL - padR;
  const ih = H - padT - padB;
  const x = (i) => padL + (i / (series.length - 1)) * iw;
  const y = (v) => padT + ((maxV - v) / span) * ih;
  const zeroY = y(0);

  const lineD = series.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(p[1]).toFixed(1)}`).join(' ');
  const last = series[series.length - 1];
  const lastColor = last[1] >= 0.8 ? 'var(--up)' : last[1] <= -0.8 ? 'var(--down)' : 'var(--accent)';

  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} style={{ display: 'block' }}>
      {/* 零轴线（正鹰负鸽分界） */}
      <line x1={padL} y1={zeroY} x2={W - padR} y2={zeroY} stroke="var(--muted)" strokeDasharray="3,3" strokeWidth="1" opacity="0.55" />
      <text x={padL - 5} y={zeroY + 3} textAnchor="end" fontSize="10" fill="var(--muted)">0</text>
      <text x={padL - 5} y={padT + 8} textAnchor="end" fontSize="10" fill="var(--up)">+{maxV.toFixed(1)}</text>
      <text x={padL - 5} y={H - padB} textAnchor="end" fontSize="10" fill="var(--down)">{minV.toFixed(1)}</text>

      {lastMeetingVal != null && (
        <line
          x1={padL} y1={y(lastMeetingVal)} x2={W - padR} y2={y(lastMeetingVal)}
          stroke="#f59e0b" strokeDasharray="2,3" strokeWidth="1" opacity="0.6"
        />
      )}

      <path d={`${lineD} L${x(series.length - 1).toFixed(1)},${zeroY.toFixed(1)} L${padL},${zeroY.toFixed(1)} Z`} fill={lastColor} opacity="0.10" />
      <path d={lineD} fill="none" stroke={lastColor} strokeWidth="1.9" />
      <circle cx={x(series.length - 1)} cy={y(last[1])} r="3.6" fill={lastColor} />

      <text x={padL} y={H - 5} fontSize="10" fill="var(--muted)">{series[0][0]}</text>
      <text x={W - padR} y={H - 5} textAnchor="end" fontSize="10" fill="var(--muted)">{last[0]} ({last[1] > 0 ? '+' : ''}{last[1]})</text>
    </svg>
  );
}

const TONE_BADGE = {
  hawk: { bg: 'rgba(239,68,68,.16)', color: 'var(--up)', border: '1px solid rgba(239,68,68,.45)' },
  dove: { bg: 'rgba(34,197,94,.16)', color: 'var(--down)', border: '1px solid rgba(34,197,94,.45)' },
  neutral: { bg: 'rgba(255,255,255,.06)', color: 'var(--muted)', border: '1px solid var(--border)' },
};

export default function FedPage() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState(null);
  const [filter, setFilter] = useState('all'); // all | voter | dissent
  const [sortBy, setSortBy] = useState('hawk'); // hawk | dove
  const [expandedSlug, setExpandedSlug] = useState(null);
  const [showAllSpeeches, setShowAllSpeeches] = useState(false);

  const load = async (force = false) => {
    try {
      const r = await fetch(`/api/fed${force ? '?force=1' : ''}`);
      const j = await r.json();
      if (j.error) setErr(j.error);
      else { setData(j); setErr(null); }
    } catch (e) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(false); }, []);

  const officials = useMemo(() => {
    const list = [...(data?.officials || [])];
    const filtered = list.filter((o) => {
      if (filter === 'voter') return o.isVoter;
      if (filter === 'dissent') return o.thisYearDissents > 0;
      return true;
    });
    filtered.sort((a, b) => {
      if (sortBy === 'hawk') return (b.bp ?? -999) - (a.bp ?? -999) || b.rank - a.rank;
      return (a.bp ?? 999) - (b.bp ?? 999) || a.rank - b.rank;
    });
    return filtered;
  }, [data, filter, sortBy]);

  if (loading && !data) return <div className="empty" style={{ padding: 24 }}>正在同步美联储 FOMC 票委与鹰鸽指数…</div>;
  if (err && !data) return <div className="empty" style={{ padding: 24 }}>加载失败：{err}</div>;

  const lm = data?.latestMeeting;
  const pm = data?.prevMeeting;
  const nm = data?.nextMeeting;
  const hd = data?.hawkDove;
  const dot = data?.dotSummary;
  const impact = data?.tradingImpact;
  const speeches = data?.speeches || [];
  const shownSpeeches = showAllSpeeches ? speeches : speeches.slice(0, 8);

  return (
    <div className="page">
      <div className="toolbar" style={{ marginBottom: 10 }}>
        <h2 className="page-title" style={{ margin: 0 }}>🏛 美联储 FOMC 追踪</h2>
        <span className="muted" style={{ fontSize: 12 }}>
          利率决议 · 鹰鸽指数 · 19位票委立场与点阵分布 · 官员讲话
        </span>
        <span style={{ flex: 1 }} />
        {data?.stale && <span className="warn" style={{ fontSize: 11 }}>⚠ 缓存兜底</span>}
        <span className="muted" style={{ fontSize: 11 }}>{fmtTime(data?.updatedAt)}</span>
        <button type="button" className="mini" onClick={() => load(true)}>↻ 刷新</button>
        <a
          className="mini"
          href={data?.sourceUrl || 'https://ocmacro.com/dashboard/fed'}
          target="_blank"
          rel="noreferrer"
          style={{ textDecoration: 'none' }}
        >
          MacroMargin 原站 ↗
        </a>
      </div>

      {/* 顶部 4 核心 KPI 卡 */}
      <div className="cards" style={{ marginBottom: 10 }}>
        <div className="card">
          <div className="k">最新决议 · {lm?.dateCn || '—'}</div>
          <div className="v">{lm?.actionZh || '—'}</div>
          <div className="note">
            利率 <b>{lm?.range || '—'}%</b> · {lm?.chairZh || '—'}主持 · 投票 {lm?.tally || '—'}
            {pm ? `（上次 ${pm.dateCn}${pm.actionZh} ${pm.tally}）` : ''}
          </div>
        </div>

        <div className="card">
          <div className="k">下次 FOMC 议息</div>
          <div className="v">{nm?.label || '—'}</div>
          <div className="note">
            {nm ? (
              <>
                还有 <b className={nm.daysLeft <= 10 ? 'up' : ''}>{nm.daysLeft}</b> 天
                {nm.hasSep ? ' · 含点阵图' : ''}
                {nm.inBlackout ? ' · 已进入静默期' : ''}
              </>
            ) : '—'}
          </div>
        </div>

        <div className="card">
          <div className="k">美联储鹰鸽指数 · {hd?.asOfCn || '—'}</div>
          <div className={`v ${hd?.tone === 'hawk' ? 'up' : hd?.tone === 'dove' ? 'down' : ''}`}>
            {hd?.latest != null ? `${hd.latest > 0 ? '+' : ''}${hd.latest}` : '—'}
            {hd?.label && <small style={{ fontSize: 13, marginLeft: 6 }}>{hd.label}</small>}
          </div>
          <div className="note">
            较上次会议{' '}
            <b className={hd?.deltaVsMeeting > 0 ? 'up' : hd?.deltaVsMeeting < 0 ? 'down' : ''}>
              {hd?.deltaVsMeeting != null ? `${hd.deltaVsMeeting > 0 ? '+' : ''}${hd.deltaVsMeeting}` : '—'}
            </b>
            {' '}· 正值偏鹰 / 负值偏鸽
          </div>
        </div>

        <div className="card">
          <div className="k">{dot?.year || 2026} 票委点阵中位</div>
          <div className={`v ${dot?.voterMedianBp > 0 ? 'up' : dot?.voterMedianBp < 0 ? 'down' : ''}`}>
            {dot?.voterMedianText || '—'}
          </div>
          <div className="note">
            年底目标 <b>{dot?.voterMedianRange || '—'}%</b> · {dot?.voterCount || 12}票委 / {dot?.totalCount || 19}成员
          </div>
        </div>
      </div>

      {/* 交易视角影响条 */}
      {impact && (
        <div
          className="panel"
          style={{
            marginBottom: 10,
            borderLeft: `4px solid ${impact.stanceTag?.cls === 'up' ? 'var(--up)' : impact.stanceTag?.cls === 'down' ? 'var(--down)' : 'var(--accent)'}`,
          }}
        >
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginBottom: 6 }}>
            <b style={{ fontSize: 13 }}>🧭 对美债 / 纳指 / 黄金 / A股交易含义</b>
            <span className={`tag ${impact.stanceTag?.cls || ''}`} style={{ fontWeight: 700 }}>
              {impact.stanceTag?.label}
            </span>
          </div>
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12.5, lineHeight: 1.65 }}>
            {(impact.bullets || []).map((b, i) => <li key={i}>{b}</li>)}
          </ul>
        </div>
      )}

      {/* 两栏：声明核心变化 + 鹰鸽指数走势 */}
      <div className="row2" style={{ marginBottom: 10 }}>
        <div className="panel">
          <h3>
            📝 最新声明改了什么
            {lm?.dissenters?.length > 0 && (
              <span className="page-tag">异议：{lm.dissenters.map((d) => d.zh).join('、')}</span>
            )}
          </h3>
          {(data?.statementChanges || []).length > 0 ? (
            <ol style={{ margin: '0 0 10px', paddingLeft: 18, fontSize: 12.5, lineHeight: 1.7 }}>
              {data.statementChanges.map((c, i) => <li key={i}>{c}</li>)}
            </ol>
          ) : (
            <div className="empty">暂无声明改动摘要</div>
          )}

          {(dot?.dissentRanking || []).length > 0 && (
            <div style={{ paddingTop: 8, borderTop: '1px solid var(--border)', fontSize: 12 }}>
              <span className="muted" style={{ marginRight: 6 }}>今年异议票统计：</span>
              {dot.dissentRanking.map((d) => (
                <span key={d.zh} className="tag" style={{ marginRight: 6, marginBottom: 4 }}>
                  <b>{d.zh}</b> {d.count}次{!d.voter2027 ? <small className="muted"> · 明年无票</small> : ''}
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="panel">
          <h3>
            📈 美联储鹰鸽指数走势
            <span className="page-tag">2023 至今 · 虚线=上次会议({hd?.lastMeetingVal ?? '—'})</span>
          </h3>
          <HawkDoveChart series={hd?.series} lastMeetingVal={hd?.lastMeetingVal} />
        </div>
      </div>

      {/* 点阵立场分档分布 */}
      {(dot?.buckets || []).length > 0 && (
        <div className="panel" style={{ marginBottom: 10 }}>
          <h3>
            🎯 {dot.year} FOMC 立场分布推演
            <span className="page-tag">按全年利率变动分档 · 粗体为 {dot.year} 票委 · * 为推测</span>
          </h3>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 }}>
            {dot.buckets.map((b) => (
              <div
                key={b.bp}
                style={{
                  padding: '8px 10px',
                  borderRadius: 8,
                  border: '1px solid var(--border)',
                  background: b.bp === dot.voterMedianBp ? 'rgba(245,158,11,.08)' : 'rgba(255,255,255,.02)',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <b className={b.bp > 0 ? 'up' : b.bp < 0 ? 'down' : ''} style={{ fontSize: 14 }}>
                    {b.bpText} <small className="muted">({b.yearEnd}%)</small>
                  </b>
                  <span className="muted" style={{ fontSize: 11.5 }}>
                    {b.allCount}人 · <b>{b.voterCount}票</b>
                  </span>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                  {b.members.map((m) => (
                    <span
                      key={m.zh}
                      style={{
                        fontSize: 11.5,
                        padding: '1px 6px',
                        borderRadius: 4,
                        fontWeight: m.isVoter ? 700 : 400,
                        opacity: m.isVoter ? 1 : 0.72,
                        border: m.isVoter ? '1px solid var(--accent)' : '1px solid var(--border)',
                        background: m.dissents > 0 ? 'rgba(239,68,68,.12)' : 'transparent',
                      }}
                    >
                      {m.zh}{m.estimated ? '*' : ''}{m.dissents > 0 ? `(${m.dissents})` : ''}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 19 位成员立场表 */}
      <div className="panel" style={{ marginBottom: 10 }}>
        <div className="toolbar" style={{ marginBottom: 8 }}>
          <h3 style={{ margin: 0 }}>👥 FOMC 19 位成员立场与最新原话</h3>
          <span style={{ flex: 1 }} />
          <button type="button" className={`mini ${filter === 'all' ? 'active-mini' : ''}`} onClick={() => setFilter('all')}>
            全部 ({dot?.totalCount || 19})
          </button>
          <button type="button" className={`mini ${filter === 'voter' ? 'active-mini' : ''}`} onClick={() => setFilter('voter')}>
            {dot?.year || 2026}票委 ({dot?.voterCount || 12})
          </button>
          <button type="button" className={`mini ${filter === 'dissent' ? 'active-mini' : ''}`} onClick={() => setFilter('dissent')}>
            有异议 ({dot?.dissentRanking?.length || 0})
          </button>
          <button type="button" className="mini" onClick={() => setSortBy((s) => (s === 'hawk' ? 'dove' : 'hawk'))}>
            排序：{sortBy === 'hawk' ? '鹰 → 鸽' : '鸽 → 鹰'}
          </button>
        </div>

        <div style={{ overflowX: 'auto' }}>
          <table className="tbl compact">
            <thead>
              <tr>
                <th>成员</th>
                <th>票权</th>
                <th>立场</th>
                <th className="num">{dot?.year || 2026}路径</th>
                <th className="num">今年异议</th>
                <th>最新表态 / 原话（点击行展开详情）</th>
              </tr>
            </thead>
            <tbody>
              {officials.map((o) => {
                const tb = TONE_BADGE[o.stanceTone] || TONE_BADGE.neutral;
                const open = expandedSlug === o.slug;
                return (
                  <tr
                    key={o.slug}
                    style={{ cursor: 'pointer', background: open ? 'rgba(255,255,255,.04)' : undefined }}
                    onClick={() => setExpandedSlug(open ? null : o.slug)}
                  >
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <b>{o.zh}</b>
                      <small className="muted" style={{ marginLeft: 5 }}>{o.roleLabel === '行长' ? o.org : o.roleLabel}</small>
                    </td>
                    <td style={{ whiteSpace: 'nowrap', fontSize: 11.5 }}>
                      {o.isVoter ? <span className="up bold">26票委</span> : <span className="muted">{o.voter2027 ? '27票委' : '非票委'}</span>}
                    </td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <span style={{ padding: '1px 6px', borderRadius: 4, fontSize: 11, fontWeight: 600, ...tb }}>
                        {o.stanceLabel}
                      </span>
                    </td>
                    <td className={`num bold ${o.bp > 0 ? 'up' : o.bp < 0 ? 'down' : ''}`} style={{ whiteSpace: 'nowrap' }}>
                      {o.bpText}{o.estimated ? '*' : ''}
                    </td>
                    <td className="num" style={{ whiteSpace: 'nowrap' }}>
                      {o.thisYearDissents > 0 ? <b className="up">{o.thisYearDissents}次</b> : <span className="muted">—</span>}
                    </td>
                    <td style={{ fontSize: 12, lineHeight: 1.5 }}>
                      <div>
                        {o.quote ? `“${o.quote}”` : (o.stance || '—')}
                        {(o.quoteDate || o.stanceDate) && (
                          <small className="muted" style={{ marginLeft: 6 }}>{o.quoteDate || o.stanceDate}</small>
                        )}
                      </div>
                      {open && (
                        <div style={{ marginTop: 6, paddingTop: 6, borderTop: '1px dashed var(--border)', fontSize: 11.5 }} className="muted">
                          <div><b>{o.full}</b>（{o.en}）· {o.org}{o.sinceText ? ` · ${o.sinceText}` : ''}{o.appointedBy ? ` · ${o.appointedBy}提名` : ''}</div>
                          {o.previousJob && <div>前职：{o.previousJob}</div>}
                          {o.stance && <div style={{ color: 'var(--text)', marginTop: 3 }}>立场摘要：{o.stance}</div>}
                          {o.quoteUrl && (
                            <div style={{ marginTop: 3 }}>
                              <a href={o.quoteUrl} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
                                出处：{o.quoteTitle || '查看原文/发布会'} ↗
                              </a>
                            </div>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* 最新官员讲话与 FOMC 动态流 */}
      <div className="panel" style={{ marginBottom: 10 }}>
        <div className="toolbar" style={{ marginBottom: 8 }}>
          <h3 style={{ margin: 0 }}>🎙 最新官员讲话与 FOMC 动态</h3>
          <span style={{ flex: 1 }} />
          {speeches.length > 8 && (
            <button type="button" className="mini" onClick={() => setShowAllSpeeches((v) => !v)}>
              {showAllSpeeches ? '▲ 收起' : `▼ 展开全部 ${speeches.length} 条`}
            </button>
          )}
        </div>
        {shownSpeeches.length === 0 ? (
          <div className="empty">暂无动态</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {shownSpeeches.map((sp) => (
              <div key={sp.id} style={{ paddingBottom: 8, borderBottom: '1px solid var(--border)' }}>
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, marginBottom: 3 }}>
                  <span className="tag" style={{ fontSize: 10.5 }}>{sp.category}</span>
                  <a href={sp.url} target="_blank" rel="noreferrer" style={{ fontWeight: 700, fontSize: 13 }}>
                    {sp.title}
                  </a>
                  {sp.officials?.length > 0 && (
                    <span className="muted" style={{ fontSize: 11 }}>{sp.officials.join(' · ')}</span>
                  )}
                  <span style={{ flex: 1 }} />
                  <span className="muted" style={{ fontSize: 11 }}>{sp.dateCn}</span>
                </div>
                {sp.summary && (
                  <div className="muted" style={{ fontSize: 12, lineHeight: 1.55, whiteSpace: 'pre-line' }}>
                    {sp.summary.length > 220 ? `${sp.summary.slice(0, 220)}…` : sp.summary}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="muted" style={{ fontSize: 11.5 }}>
        数据源：{data?.source || 'MacroMargin'}（<a href={data?.sourceUrl || 'https://ocmacro.com/dashboard/fed'} target="_blank" rel="noreferrer">ocmacro.com/dashboard/fed</a>），每 30 分钟自动缓存同步。立场推演与鹰鸽指数口径与源站一致。
      </div>
    </div>
  );
}
