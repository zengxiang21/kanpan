// 开盘前操作手册：昨日复盘 + 今日竞价实况 + 大盘环境 → 场景化方案
import { useEffect, useState } from 'react';
import { api, CLOUD } from '../lib/api.js';
import FutuPosBrief from './FutuPosBrief.jsx';

const LEVEL_META = {
  go: { cls: 'lb-high', text: '可做' },
  warn: { cls: 'lb-warn', text: '谨慎' },
  stop: { cls: 'lb-green', text: '回避' },
};

const ENV_META = {
  hot: { label: '重仓出击', cls: 'lab-hot' },
  warm: { label: '轻仓试错', cls: 'lab-warm' },
  cool: { label: '只看低吸', cls: 'lab-cool' },
  freeze: { label: '空仓观望', cls: 'lab-freeze' },
};

export default function PlaybookPage({ onOpenStock }) {
  const [pb, setPb] = useState(null);
  const [bo, setBo] = useState(null);
  const [opp, setOpp] = useState(null); // 今日机会榜（复盘×竞价一屏选票）
  const [tab, setTab] = useState('verdict'); // 操作手册分页：结论 / 选票 / 场景·推演

  useEffect(() => {
    let stop = false;
    const load = () => api('playbook').then((d) => { if (!stop && d) setPb(d); }).catch(() => {});
    load();
    if (CLOUD) return () => { stop = true; };
    const t = setInterval(load, 10_000);   // 竞价时段 10 秒一刷，跟竞价雷达同频
    const loadBo = () => api('bigorder').then((d) => { if (!stop && d && d.stocks) setBo(d); }).catch(() => {});
    loadBo();
    const t2 = setInterval(loadBo, 15_000); // 大单监控 15 秒一刷（服务端 30 秒一轮）
    const loadOpp = () => api('opportunity').then((d) => { if (!stop && d && d.list) setOpp(d); }).catch(() => {});
    loadOpp();
    const t3 = setInterval(loadOpp, 10_000); // 机会榜跟手册同频
    return () => { stop = true; clearInterval(t); clearInterval(t2); clearInterval(t3); };
  }, []);

  if (!pb) {
    return (
      <div className="page">
        <h2 className="page-title">开盘前操作手册</h2>
        <div className="empty">加载中…</div>
      </div>
    );
  }

  const em = ENV_META[pb.env.level] || ENV_META.cool;
  const live = pb.isLive;

  return (
    <div className="page">
      <h2 className="page-title">
        开盘前操作手册
        <span className="page-tag">
          {live ? '🔴 竞价实时（9:15-9:25）' : '预演模式（昨日收盘快照）'}
        </span>
      </h2>

      {/* 机构多空简报（期指前20席位 + 明日思路） */}
      <FutuPosBrief mode="playbook" />

      {/* 一页结论 */}
      <div className="panel" style={{ borderLeftWidth: 3, borderLeftColor: em.cls === 'lab-freeze' ? 'var(--down)' : 'var(--accent)' }}>
        <div className="pb-oneliner">{pb.oneLiner}</div>
        <div className="pb-envline">
          <span className={`v label ${em.cls}`} style={{ fontSize: 18 }}>{em.label}</span>
          <span className="muted">评分 {pb.env.score ?? '-'} · 周期【{pb.env.cycle}】</span>
          {pb.env.heightChange !== 0 && (
            <span className={pb.env.heightChange > 0 ? 'up' : 'down'}>
              空间高度 {pb.env.heightChange > 0 ? '↑' : '↓'}{Math.abs(pb.env.heightChange)} 板
            </span>
          )}
          {pb.env.chiefBroken && <span className="down">总龙头断板</span>}
        </div>
      </div>

      <nav className="tabs" style={{ marginBottom: 12 }}>
        <button className={tab === 'verdict' ? 'active' : ''} onClick={() => setTab('verdict')}>🎯 竞价结论</button>
        <button className={tab === 'picks' ? 'active' : ''} onClick={() => setTab('picks')}>📋 选票 · 机会/首板</button>
        <button className={tab === 'scenes' ? 'active' : ''} onClick={() => setTab('scenes')}>🎬 场景 · 推演</button>
      </nav>

      {/* ============ 今日机会榜：复盘×竞价 一屏选票 ============ */}
      {tab === 'picks' && opp?.list?.length > 0 && (
        <div className="panel" style={{ marginBottom: 12, borderColor: 'var(--accent)' }}>
          <h3>今日机会榜 · 复盘×竞价一屏选票<span className="page-tag">{opp.mode === 'auction' ? '竞价实时' : '盘前预演'} · 10 秒刷新{opp.totalCandidates != null ? ` · 候选${opp.totalCandidates}只取前${opp.topN || opp.list.length}` : ''}</span></h3>
          <div className="opp-head">
            <span className={`v label ${opp.env.level === 'hot' ? 'lab-hot' : opp.env.level === 'warm' ? 'lab-warm' : opp.env.level === 'cool' ? 'lab-cool' : 'lab-freeze'}`} style={{ fontSize: 14 }}>
              {opp.env.cycle || '—'}
            </span>
            <span className="muted">
              环境 {opp.env.level || '—'} · 昨日主线 {opp.planDirs.length ? opp.planDirs.map((d) => d.direction).join('/') : '无'}
              {opp.auctionDirs.length ? ` · 竞价最强 ${opp.auctionDirs[0].direction}（强度 ${opp.auctionDirs[0].strength}）` : ''}
            </span>
          </div>
          <div className="hint" style={{ marginBottom: 6 }}>
            <b>{opp.mode === 'auction' ? '竞价实时口径' : '盘前预演口径'}</b>：用<b>今天收盘</b>的涨停池 + 昨日复盘主线算出，服务<b>明天</b>打板；明天 9:25 竞价定稿后「竞价」列会自动替换为真实高开与方向强度。
            <br />候选来源 = <b>形态选股</b>（放量突破/缩量回踩/沿均线小阳/堆量/起爆点，已按量价评分筛选） + 首板优选 + 连板候选 + 竞价强票，统一按「昨日主线方向 + 今日竞价验证 + 高开档位」重新打分排序，<b>竞价验证通过的优先</b>。
          </div>
          <table className="tbl compact">
            <thead><tr><th>#</th><th>股票</th><th>来源</th><th>竞价</th><th>机会分</th><th>理由与买法</th></tr></thead>
            <tbody>
              {opp.list.map((x, i) => (
                <tr key={x.code} className={x.verified ? 'row-today' : ''}>
                  <td className="muted">{i + 1}</td>
                  <td className="name">
                    <span className="name-link" onClick={() => onOpenStock?.(x.code, x.name)}>{x.name}</span>
                    <div className="muted" style={{ fontSize: 10 }}>{x.direction}{x.lianban > 1 ? ` · ${x.lianban}板` : ' · 首板'}</div>
                  </td>
                  <td>{x.sources.map((s) => <span className="lb lb-warn" key={s} style={{ marginRight: 2, fontSize: 10 }}>{s}</span>)}</td>
                  <td className={x.auctionGap > 0 ? 'up' : x.auctionGap < 0 ? 'down' : ''}>
                    {x.auctionGap != null ? `${x.auctionGap > 0 ? '+' : ''}${(+x.auctionGap).toFixed(1)}%` : '—'}
                    {x.verified && <div className="muted" style={{ fontSize: 10 }}>已验证</div>}
                  </td>
                  <td className="bold">{x.score}</td>
                  <td className="opp-why">
                    {x.reasons.slice(0, 3).map((r, j) => <em key={j}>{r}</em>)}
                    <div className="opp-buy">买：{x.buy.buy} · {x.buy.position} · 止损 {x.buy.stop}</div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="hint">{opp.note}</div>
        </div>
      )}

      {/* ============ 竞价结论（来自竞价雷达，9:25 定稿） ============ */}
      {tab === 'verdict' && pb.auctionVerdict?.ok && (
        <div className="panel" style={{ marginBottom: 12, borderColor: pb.auctionVerdict.act === '可出手' ? 'var(--up)' : pb.auctionVerdict.act === '观望' ? 'var(--down)' : 'var(--accent)' }}>
          <h3>竞价结论 · 今天能不能出手<span className="page-tag">基于竞价雷达{live ? ' · 9:25 定稿' : ' · 预演口径'}</span></h3>
          <div className="av-verdict">
            <span className={`av-act ${pb.auctionVerdict.act}`}>{pb.auctionVerdict.actLabel}</span>
            <span className="av-reasons">{pb.auctionVerdict.reasons.join(' · ')}</span>
          </div>
          <div className="av-grid">
            <div className="av-cell">
              <div className="k">竞价量能</div>
              <div className={`av-energy ${pb.auctionVerdict.energy.label}`}>
                {pb.auctionVerdict.energy.label}
                {pb.auctionVerdict.energy.ratio != null && <b>{pb.auctionVerdict.energy.ratio}x</b>}
              </div>
              <div className="note">今日候选竞价 vs 近{pb.auctionVerdict.energy.histDays}日中位数</div>
            </div>
            <div className="av-cell">
              <div className="k">最强方向</div>
              <div className="av-dirs">
                {(pb.auctionVerdict.topDirs || []).map((d, i) => (
                  <div className={`av-dir ${i === 0 ? 'av-dir1' : ''}`} key={d.direction}>
                    <div className="av-dir-title">
                      {i === 0 ? '🥇' : '🥈'} {d.direction} <b>{d.count}只</b> · 强度{d.strength}
                      <span className={d.avgGap > 0 ? 'up' : 'down'}> 均高开 {d.avgGap > 0 ? '+' : ''}{d.avgGap}%</span>
                    </div>
                    <div className="av-dir-row">
                      <span className="k">龙头</span>
                      {(d.leaders || []).map((l) => (
                        <button className="av-chip av-leader" key={l.code} onClick={() => onOpenStock?.(l.code, l.name)} title={(l.reasons || []).join(' · ')}>
                          {l.name}<em>{l.lianban}板 · 高开{l.gap != null ? (l.gap > 0 ? '+' : '') + (+l.gap).toFixed(1) : '—'}%{l.isYizi ? ' · 一字' : ''}{l.sealFundYi ? ` · 封单${l.sealFundYi}亿` : ''}</em>
                        </button>
                      ))}
                    </div>
                    <div className="av-dir-row">
                      <span className="k">可套利</span>
                      {(d.follows || []).map((f) => (
                        <button className="av-chip av-follow" key={f.code} onClick={() => onOpenStock?.(f.code, f.name)} title={(f.reasons || []).join(' · ')}>
                          {f.name}<em>{f.score}分 · 高开{f.gap != null ? (f.gap > 0 ? '+' : '') + (+f.gap).toFixed(1) : '—'}%{f.lianban > 1 ? ` · ${f.lianban}板` : ''}</em>
                        </button>
                      ))}
                      {(!d.follows || d.follows.length === 0) && <span className="muted">无干净低位票（避坑：不勉强）</span>}
                    </div>
                    {(d.traps || []).length > 0 && (
                      <div className="av-dir-traps">🛡 {d.traps.join('；')}</div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>
          {(pb.auctionVerdict.picks || []).length > 0 && (
            <>
              <div className="k" style={{ marginTop: 10 }}>竞价最强票（{pb.auctionVerdict.picks.length} 只{pb.auctionVerdict.sectorGate?.crossCount ? ` · ${pb.auctionVerdict.sectorGate.crossCount} 只板块不成立已划叉` : ''}）</div>
              <div className="av-picks">
                {pb.auctionVerdict.picks.map((p, i) => (
                  <div className={`av-pick ${p.cross ? 'av-cross' : i === 0 ? 'av-pick1' : ''}`} key={p.code}>
                    <div className="av-pick-head">
                      <b>{p.cross ? <span className="av-cross-badge">✗</span> : i === 0 ? '⭐ ' : ''}{p.name}</b>
                      <span className={p.gap > 0 ? 'up' : p.gap < 0 ? 'down' : ''}>{p.gap > 0 ? '+' : ''}{p.gap}%</span>
                    </div>
                    <div className="av-pick-meta">{p.direction || '-'}{p.lianban ? ` · ${p.lianban}板` : ''}{p.sector ? <span className={`av-sector ${p.sector.level}`}> · {p.sector.label} {p.sector.count}只</span> : null}</div>
                    <div className="av-pick-reasons">{(p.reasons || []).map((r, j) => <em key={j} className={r.startsWith('✗') ? 'av-reason-cross' : ''}>{r}</em>)}</div>
                    <button className="mini" onClick={() => onOpenStock?.(p.code, p.name)}>看详情</button>
                  </div>
                ))}
              </div>
            </>
          )}
          {(pb.auctionVerdict.weakToStrong || []).length > 0 && (
            <div className="av-wts">
              <span className="k">弱转强：</span>
              {pb.auctionVerdict.weakToStrong.map((w) => (
                <button className="av-wts-item" key={w.code} onClick={() => onOpenStock?.(w.code, w.name)} title={w.sectorNote || ''}>
                  <em className="lb lb-warn">{w.tag}</em> {w.cross ? <b style={{ color: 'var(--down)' }}>✗</b> : null}{w.name} <span className={w.gap > 0 ? 'up' : 'down'}>{w.gap > 0 ? '+' : ''}{w.gap}%</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ============ 首板优选 · 明日三方向（3 方向 × 3 只，竞价后只打最强） ============ */}
      {tab === 'picks' && pb.firstBanPlan?.directions?.length > 0 && (
        <div className="panel" style={{ marginBottom: 12, borderColor: pb.auctionCheck?.ok ? 'var(--up)' : undefined }}>
          <h3>首板优选 · 明日三方向<span className="page-tag">3 方向 × 3 只 · 竞价后只打最强</span></h3>
          <div className="fbp-dirs">
            {pb.firstBanPlan.directions.map((d, i) => {
              const v = (pb.auctionCheck?.verifications || []).find((x) => x.industry === d.industry);
              const isTop = pb.auctionCheck?.ok && pb.auctionCheck.strongest?.industry === d.industry;
              // 盘前最强 = 方向评分第一名（directions 已按 score 降序）；竞价最强 = 9:25 验证后
              const isPreTop = d.isPreTop != null ? d.isPreTop : i === 0;
              const gapToNext = pb.firstBanPlan.directions[i + 1] ? d.score - pb.firstBanPlan.directions[i + 1].score : null;
              const badge = isTop
                ? <span className="lb lb-high">竞价最强</span>
                : isPreTop
                  ? <span className="lb lb-high">盘前最强</span>
                  : v?.auction
                    ? <span className={`lb ${v.strong ? 'lb-high' : 'lb-warn'}`}>{v.verified ? (v.strong ? '验证通过' : '偏弱') : '未验证'}</span>
                    : <span className="lb lb-green">竞价未出现</span>;
              return (
                <div className={`fbp-dir ${isTop || isPreTop ? 'fbp-top' : ''}`} key={d.industry}>
                  <div className="fbp-dir-head">
                    <b>{['🥇', '🥈', '🥉'][i] || ''} {d.industry}</b>
                    {d.phase && <span className="lb lb-warn">{d.phase}</span>}
                    {badge}
                  </div>
                  <div className="fbp-dir-meta">
                    方向评分 <b className={isPreTop ? 'up' : ''}>{d.score}</b>{isPreTop && gapToNext != null && gapToNext > 0 ? <span className="up">（领先第2名 +{gapToNext}）</span> : null} · 首板 {d.firstCount} 只（板块涨停 {d.ztCount} 家）{d.globalRank && d.globalRank !== d.rank ? <span className="muted"> · 全场第{d.globalRank}</span> : null}
                    {v?.auction && <> · 竞价 {v.auction.count} 只 · 高开均 <span className={v.auction.avgGap > 0 ? 'up' : 'down'}>{v.auction.avgGap > 0 ? '+' : ''}{v.auction.avgGap}%</span> · 强度 {v.auction.strength}</>}
                  </div>
                  <div className="fbp-stocks">
                    {d.stocks.map((s) => (
                      <div className="fbp-stock" key={s.code}>
                        <div className="fbp-stock-head">
                          <span className="name-link" onClick={() => onOpenStock?.(s.code, s.name)}>{s.name}</span>
                          <span className="muted">{s.score} 分</span>
                        </div>
                        <div className="fbp-stock-meta">
                          {s.firstSeal && <>首封 {s.firstSeal} · </>}
                          {s.sealRatio != null && <>封流比 {s.sealRatio}% · </>}
                          {s.turnover != null && <>换手 {s.turnover.toFixed(1)}% · </>}
                          {s.floatCapYi != null && <>流通 {s.floatCapYi} 亿</>}
                        </div>
                        <div className="fbp-reasons">{(s.reasons || []).slice(0, 3).map((r, j) => <em key={j}>{r}</em>)}</div>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
          <div className={`hint ${pb.auctionCheck?.ok ? 'fbp-advice-ok' : ''}`}>
            {pb.auctionCheck?.ok ? '🎯 ' : '💡 '}{pb.auctionCheck?.advice || pb.firstBanPlan.note}
          </div>
          <div className="hint">
            <b>盘前最强</b> = 方向评分第一名（成员均分 + 题材阶段 + 涨停家数），盘前就定；<b>竞价最强</b> = 9:25 竞价定稿后按竞价雷达强度重新验证的结果——竞价最强可能与盘前最强不同，以竞价为准。
          </div>
          <div className="hint">{pb.firstBanPlan.note}</div>
        </div>
      )}

      {tab === 'scenes' && (
        <>
      {/* 场景方案 */}
      {pb.scenes.length === 0 ? (
        <div className="panel"><div className="empty">暂无场景信号——等竞价数据（9:15 后）</div></div>
      ) : (
        pb.scenes.map((s) => (
          <div className="panel pb-scene" key={s.key}>
            <h3>{s.title}</h3>
            <div className="pb-scene-head">
              <span className={`lb ${LEVEL_META[s.level]?.cls || ''}`}>{LEVEL_META[s.level]?.text || s.level}</span>
              <b>{s.action}</b>
            </div>
            <div className="pb-scene-detail">{s.detail}</div>

            {/* 最佳票 + 选票理由 */}
            {s.best && (
              <div className="pb-best">
                <span className="pb-best-tag">最佳票</span>
                <button className="mini" onClick={() => onOpenStock?.(s.best.code, s.best.name)}>{s.best.name} →</button>
                <span className="pb-best-reasons">
                  {(s.best.reasons || []).map((r, i) => <em key={i}>{r}</em>)}
                </span>
              </div>
            )}

            {/* 一字防坑：跟随强票排序 + 排雷 */}
            {s.follows?.length > 0 && (
              <div className="pb-follows">
                <div className="k" style={{ marginTop: 8 }}>跟随强票排序（按强度，⭐ = 首选）</div>
                <div className="av-picks">
                  {s.follows.map((f, i) => (
                    <div className={`av-pick ${i === 0 ? 'av-pick1' : ''}`} key={f.code}>
                      <div className="av-pick-head">
                        <b>{i === 0 ? '⭐ ' : ''}{f.name}</b>
                        <span className={f.gap > 0 ? 'up' : f.gap < 0 ? 'down' : ''}>{f.gap > 0 ? '+' : ''}{f.gap != null ? (+f.gap).toFixed(1) : '—'}%</span>
                        <span className="muted">{f.score}分</span>
                      </div>
                      <div className="av-pick-meta">{f.direction}{f.lianban > 1 ? ` · ${f.lianban}板` : ' · 首板'}</div>
                      <div className="av-pick-reasons">{(f.reasons || []).map((r, j) => <em key={j}>{r}</em>)}</div>
                      <button className="mini" onClick={() => onOpenStock?.(f.code, f.name)}>看详情</button>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {s.traps?.length > 0 && (
              <div className="av-wts">
                <span className="k">🛡 防坑排雷：</span>
                {s.traps.map((t, i) => <em key={i} style={{ marginRight: 10 }}>{t}</em>)}
              </div>
            )}

            {/* 手把手步骤（时间轴） */}
            {s.steps?.length > 0 && (
              <div className="pb-steps">
                {s.steps.map((st, i) => (
                  <div className="pb-step" key={i}>
                    <span className="pb-step-t">{st.t}</span>
                    <span className="pb-step-do">{st.do}</span>
                  </div>
                ))}
              </div>
            )}

            {/* 买入参数 */}
            {s.params && (
              <div className="pb-params">
                <span><i>买法</i>{s.params.buy}</span>
                <span><i>仓位</i>{s.params.position}</span>
                <span><i>止损</i>{s.params.stop}</span>
                <span><i>时间窗</i>{s.params.window}</span>
              </div>
            )}

            {(s.stock || (s.stocks && s.stocks.length)) && (
              <div className="pb-scene-stocks">
                {s.stock && (
                  <button className="mini" onClick={() => onOpenStock?.(s.stock.code, s.stock.name)}>
                    看 {s.stock.name} 详情 →
                  </button>
                )}
                {(s.stocks || []).map((x) => (
                  <button className="mini" key={x.code} onClick={() => onOpenStock?.(x.code, x.name)}>
                    {x.name} →
                  </button>
                ))}
              </div>
            )}
          </div>
        ))
      )}

      {/* ============ 大单监控：分钟量能推断主动大单 ============ */}
      <div className="panel" style={{ marginBottom: 12, borderColor: bo?.stocks?.some((s) => s.verdict !== 'quiet') ? 'var(--accent)' : undefined }}>
        <h3>大单监控<span className="page-tag">分钟放量×3 + 价格急动 = 主动大单</span></h3>
        {bo?.stocks?.length ? (
          <>
            <table className="tbl compact">
              <thead><tr><th>股票</th><th>状态</th><th>现价</th><th>当日</th><th>分钟放量</th><th>分钟涨跌</th><th>vs 分时均价</th><th>更新</th></tr></thead>
              <tbody>
                {bo.stocks.map((s) => (
                  <tr key={s.code} className={s.verdict === 'bigbuy' || s.verdict === 'bigbuy2' ? 'row-today' : ''}>
                    <td className="name">
                      <span className="name-link" onClick={() => onOpenStock?.(s.code, s.name)}>{s.name}</span>
                    </td>
                    <td>
                      {s.verdict === 'bigbuy' && <span className="lb lb-high">主动买入</span>}
                      {s.verdict === 'bigsell' && <span className="lb lb-green">主动卖出</span>}
                      {s.verdict === 'bigbuy2' && <span className="lb lb-high">持续扫货{s.streak}分钟</span>}
                      {s.verdict === 'bigsell2' && <span className="lb lb-green">持续出货{s.streak}分钟</span>}
                      {s.verdict === 'vol' && <span className="lb lb-warn">放量</span>}
                      {s.verdict === 'quiet' && <span className="muted">监控中</span>}
                    </td>
                    <td className="bold">{s.price}</td>
                    <td className={s.dayPct > 0 ? 'up' : s.dayPct < 0 ? 'down' : ''}>{s.dayPct != null ? (s.dayPct > 0 ? '+' : '') + s.dayPct + '%' : '-'}</td>
                    <td className={s.ratio >= 3 ? 'up bold' : ''}>{s.ratio}x</td>
                    <td className={s.chg > 0 ? 'up' : s.chg < 0 ? 'down' : ''}>{s.chg > 0 ? '+' : ''}{s.chg}%</td>
                    <td className={s.vwapRel === 'above' ? 'up' : s.vwapRel === 'below' ? 'down' : 'muted'}>
                      {s.vwapRel === 'above' ? '上方' : s.vwapRel === 'below' ? '下方' : '-'}
                    </td>
                    <td className="muted">{s.updatedAt ? new Date(s.updatedAt).toLocaleTimeString('zh-CN', { hour12: false }) : '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="hint">
              {bo.note} 监控列表 = 自选股 + 作战卡 picks + 涨停池前 12（上限 {bo.rules?.maxStocks ?? 30} 只）；
              大单事件会自动推送到警铃（浏览器通知需在警铃面板开启）。
            </div>
          </>
        ) : (
          <div className="empty">监控列表构建中（自选股/涨停池有票后自动开始；交易时段每 30 秒一轮）</div>
        )}
      </div>

      {/* 方向速查表 */}
      {pb.directionTable.length > 0 && (
        <div className="panel">
          <h3>竞价方向速查（强度 = 家数 × 2 + 平均高开 × 8 + 金额/5000万）</h3>
          <table className="tbl compact">
            <thead><tr><th>方向</th><th>竞价家数</th><th>平均高开</th><th>强度</th><th>龙头</th><th>与昨日关系</th><th>建议</th></tr></thead>
            <tbody>
              {pb.directionTable.map((d) => (
                <tr key={d.direction}>
                  <td className="name">{d.direction}</td>
                  <td className="bold">{d.count}</td>
                  <td className={d.avgGap > 0 ? 'up' : 'down'}>{d.avgGap > 0 ? '+' : ''}{d.avgGap}%</td>
                  <td className="bold">{d.strength}</td>
                  <td className="muted">
                    {d.topCode
                      ? <span className="name-link" onClick={() => onOpenStock?.(d.topCode, d.top)}>{d.top}</span>
                      : (d.top || '-')}
                  </td>
                  <td>
                    <span className={`lb ${d.relation === '主线延续' ? 'lb-high' : d.relation === '新方向' ? 'lb-warn' : ''}`}>
                      {d.relation}
                    </span>
                  </td>
                  <td className="muted">{d.advice}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* 昨日复盘 · 明日应对（收盘复盘的结论总结进手册，第二天开盘前在这里看） */}
      {pb.yesterdayPlan && (
        <div className="panel" style={{ borderColor: 'var(--accent)' }}>
          <h3>昨日复盘 · 明日应对<span className="page-tag">已总结进手册 · 来自昨日收盘复盘</span></h3>
          <div className="pb-yesterday">
            <div>
              <span className={`v label ${(ENV_META[pb.yesterdayPlan.level] || ENV_META.cool).cls}`} style={{ fontSize: 18 }}>{pb.yesterdayPlan.action}</span>
              {(pb.yesterdayPlan.reasons || []).length > 0 && (
                <ul className="tp-risk" style={{ marginTop: 6 }}>
                  {pb.yesterdayPlan.reasons.map((r, i) => <li key={i}>{r}</li>)}
                </ul>
              )}
            </div>
            <div>
              <span className="k">做多：</span>
              {(pb.yesterdayPlan.go || []).length
                ? pb.yesterdayPlan.go.map((g) => <span className="tp-dir-item" key={g}>{g}</span>)
                : <span className="muted">无</span>}
              {(pb.yesterdayPlan.goDetail || []).map((g) => (
                <div key={g.direction} className="muted" style={{ fontSize: 11, marginTop: 2 }}>
                  {g.direction}（{g.score} 分）：{(g.reasons || []).join(' · ')}
                </div>
              ))}
            </div>
            <div>
              <span className="k">回避：</span>
              {(pb.yesterdayPlan.avoid || []).length
                ? pb.yesterdayPlan.avoid.map((a) => <span className="tp-dir-item tp-avoid" key={a}>{a}</span>)
                : <span className="muted">无</span>}
              {(pb.yesterdayPlan.watch || []).length > 0 && (
                <>
                  <span className="k" style={{ marginLeft: 10 }}>观察：</span>
                  {pb.yesterdayPlan.watch.map((w) => <span className="tp-dir-item tp-watch" key={w}>{w}</span>)}
                </>
              )}
            </div>
            {(pb.yesterdayPlan.targets || []).length > 0 && (
              <div>
                <span className="k">明日标的：</span>
                {pb.yesterdayPlan.targets.map((t) => (
                  <button className="mini" key={t.code} style={{ marginRight: 6 }} onClick={() => onOpenStock?.(t.code, t.name)} title={`${t.reason}${t.auctionVolPct != null ? ` · 竞价量 ${t.auctionVolPct}%` : t.volRatio != null ? ` · 量比 ${t.volRatio}` : t.volTimes != null ? ` · 量能 ${t.volTimes}倍` : ''}`}>
                    {t.name}{t.volRatio != null ? ` (量比${t.volRatio})` : t.volTimes != null ? ` (量能${t.volTimes}倍)` : ''} →
                  </button>
                ))}
              </div>
            )}
            {(pb.yesterdayPlan.risk || []).length > 0 && (
              <div>
                <span className="k">风控红线：</span>
                <ul className="tp-risk" style={{ marginTop: 2 }}>
                  {pb.yesterdayPlan.risk.map((r, i) => <li key={i}>{r}</li>)}
                </ul>
              </div>
            )}
            {(pb.yesterdayPlan.contingency || []).length > 0 && (
              <div>
                <span className="k">失败预案：</span>
                <table className="tbl compact" style={{ marginTop: 4 }}>
                  <thead><tr><th>触发条件</th><th>动作</th><th>说明</th></tr></thead>
                  <tbody>
                    {pb.yesterdayPlan.contingency.map((c, i) => (
                      <tr key={i}>
                        <td className="name" style={{ maxWidth: 180 }}>{c.trigger}</td>
                        <td className="warn">{c.action}</td>
                        <td className="muted reasons-cell">{c.detail}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
          <div className="hint" style={{ marginTop: 8 }}>
            手册 = 昨日复盘结论 × 今日竞价实况 × 大盘环境。竞价方向与昨日主线重叠 = 主线延续确认；出现全新方向 = 可能有新题材启动。完整复盘过程见「收盘复盘」页。
          </div>
        </div>
      )}
        </>
      )}
    </div>
  );
}
