// 竞价雷达：方向强弱聚合 + 方向内龙头排序（连板/首封/封单）+ 竞价与收盘涨幅复盘 + 龙虎榜标记
import { useEffect, useState, useRef } from 'react';
import { fmtPrice, fmtPct, pctCls, fmtCap, fmtAmount } from '../lib/format.js';
import { api, CLOUD } from '../lib/api.js';
import { devTag, ydTitle } from '../lib/yidong.js';

// 竞价三阶段时间轴：按北京时间判断当前处于哪个阶段
// 9:15-9:20 虚拟匹配（可撤，高开可能是假的）→ 9:20-9:25 可撤单（看真实意愿）
// → 9:25 定价（不可撤，最终开盘价）→ 9:30 开盘（验证延续性）
function auctionTimeline() {
  const now = new Date();
  const bj = new Date(now.getTime() + (now.getTimezoneOffset() + 480) * 60000);
  const mins = bj.getHours() * 60 + bj.getMinutes();
  const nodes = [
    { t: '9:15', key: '虚拟匹配', tip: '可撤单。高开/涨停匹配可能是虚假单堆出来的，只观察不下结论' },
    { t: '9:20', key: '可撤单', tip: '仍可撤。看真实买入意愿：匹配量持续上升=真抢筹，撤单跳水=诱多' },
    { t: '9:25', key: '定价', tip: '不可撤单，最终开盘价定稿——本页候选的「竞价涨幅」就是这一刻的价格' },
    { t: '9:30', key: '开盘', tip: '竞价强势股开盘后是否延续：高开高走=确认，高开低走=骗炮' },
  ];
  let idx = -1;
  if (mins >= 9 * 60 + 15 && mins < 9 * 60 + 20) idx = 0;
  else if (mins >= 9 * 60 + 20 && mins < 9 * 60 + 25) idx = 1;
  else if (mins >= 9 * 60 + 25 && mins < 9 * 60 + 30) idx = 2;
  else if (mins >= 9 * 60 + 30 && mins < 9 * 60 + 35) idx = 3;
  return { nodes, idx };
}

// 竞价倒计时：9:15-9:25 期间显示距定稿的剩余时间（北京时钟，每秒刷新）
function AuctionCountdown() {
  const [, setTick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setTick((x) => x + 1), 1000);
    return () => clearInterval(t);
  }, []);
  const now = new Date();
  const bj = new Date(now.getTime() + (now.getTimezoneOffset() + 480) * 60000);
  const mins = bj.getHours() * 60 + bj.getMinutes() + bj.getSeconds() / 60;
  if (mins < 9 * 60 + 15 || mins >= 9 * 60 + 25) return null;
  const left = 9 * 60 + 25 - mins;
  const mm = Math.floor(left);
  const ss = Math.round((left - mm) * 60);
  return (
    <span style={{ marginLeft: 8, padding: '2px 8px', borderRadius: 6, background: 'var(--warn)', color: '#0d1117', fontWeight: 700, fontSize: 12 }}>
      ⏱ 距 9:25 定稿 {mm}:{String(ss).padStart(2, '0')}
    </span>
  );
}

function notify(title, body) {
  try {
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') new Notification(title, { body });
  } catch { /* 忽略 */ }
}

export default function AuctionPage({ onWatch, onOpenStock }) {
  const [data, setData] = useState({ mode: 'preview', rows: [], directions: [], note: '' });
  const [selDir, setSelDir] = useState(null);
  const [viewDate, setViewDate] = useState('');
  const [dates, setDates] = useState([]);
  const [only12, setOnly12] = useState(false);
  const [avCardsOpen, setAvCardsOpen] = useState(true); // 竞价最强票卡片折叠
  const [highProb, setHighProb] = useState(true); // 候选表：高概率优选
  const [expanded, setExpanded] = useState(false); // 候选表：展开更多
  const prevMode = useRef(null);

  useEffect(() => {
    api('auctionDates').then((d) => Array.isArray(d) && setDates(d)).catch(() => {});
  }, []);

  useEffect(() => {
    let stop = false;
    const load = async () => {
      try {
        const d = await api(viewDate ? 'auction?date=' + viewDate : 'auction');
        if (!stop && d && d.mode) {
          // 竞价定稿瞬间（auction → auction_end）：推送竞价 Top3 与主攻方向
          if (prevMode.current === 'auction' && d.mode === 'auction_end') {
            const top = (d.rows || []).slice(0, 3).map((x) => `${x.name}(${(x.direction || '').slice(0, 6)})`).join('、');
            const dir = d.directions?.[0];
            notify('📢 竞价 Top3 定稿', `${top}${dir ? ` · 主攻：${dir.direction} ${d.count || ''}` : ''}`);
          }
          prevMode.current = d.mode;
          setData(d);
        }
      } catch { /* 保留旧数据 */ }
    };
    load();
    if (viewDate) return () => { stop = true; };
    const t = setInterval(load, 10_000);
    return () => { stop = true; clearInterval(t); };
  }, [viewDate]);

  const inAuction = data.mode === 'auction';
  const showClose = data.mode !== 'preview';
  // 首盘涨幅对标两列（昨日涨幅/对标）：预演模式下 gap 就是昨日涨幅，对标恒为 0 无信息量，隐藏；
  // 竞价实时与存档回看模式才显示（2026-11-08）
  const showBenchmark = data.mode !== 'preview';
  const amtLabel = data.mode === 'preview' ? '昨日成交额' : '竞价金额';
  // 列名：竞价实时/存档回看都是 9:25 竞价涨幅；预演模式区分两种口径——
  // 盘中（previewGapLive）是实时涨幅冒充不了竞价，必须点名；收盘前才是真"昨日涨幅预演"
  const gapLabel = data.mode === 'preview' ? (data.previewGapLive ? '实时涨幅(非9:25竞价)' : '昨日涨幅(预演)') : '竞价涨幅';

  // 方向钻取：选中方向后按"短线龙头强度"排序（连板高 → 首封早 → 封单大）
  let rows = data.rows || [];
  if (selDir) {
    rows = rows.filter((r) => r.direction === selDir);
    rows = [...rows].sort((a, b) => {
      const la = a.lianban || 0, lb = b.lianban || 0;
      if (la !== lb) return lb - la;
      const fa = a.firstSeal || '99:99:99', fb = b.firstSeal || '99:99:99';
      if (fa !== fb) return fa.localeCompare(fb);
      return (b.sealFund || 0) - (a.sealFund || 0);
    });
  }
  if (only12) rows = rows.filter((r) => r.lianban === 1);
  // 🎯 高概率优选：竞价换手≥0.8%(抢筹) + 评分≥60 + 高开1.5~7%(非一字)，按换手/评分降序，默认只看前12
  if (highProb) {
    rows = rows.filter((s) => (s.openTurnoverPct == null || s.openTurnoverPct >= 0.8) && (s.score || 0) >= 60 && s.gap != null && s.gap >= 1.5 && s.gap < 7);
    if (!selDir) rows = [...rows].sort((a, b) => (b.openTurnoverPct || 0) - (a.openTurnoverPct || 0) || (b.score || 0) - (a.score || 0));
  }
  const displayRows = expanded ? rows : rows.slice(0, 12);

  return (
    <div className="page">
      <h2 className="page-title">
        竞价雷达
        <span className={`page-tag ${inAuction ? 'tag-hot' : ''}`}>
          {data.mode === 'auction' ? '集合竞价实时' : data.mode === 'preview' ? '预演模式（非竞价时段）' : '存档回看'}
        </span>
        {dates.length > 0 && (
          <select className="date-select" value={viewDate} onChange={(e) => { setViewDate(e.target.value); setSelDir(null); }}>
            <option value="">最新（实时）</option>
            {dates.map((d) => <option key={d} value={d}>存档 {d.slice(4, 6)}/{d.slice(6, 8)}</option>)}
          </select>
        )}
      </h2>
      {/* 竞价三阶段时间轴 */}
      {(() => {
        const tl = auctionTimeline();
        return (
          <div className="panel" style={{ marginBottom: 12 }}>
            <h3>竞价时间轴<span className="page-tag">现在处在哪个阶段</span><AuctionCountdown /></h3>
            <div style={{ display: 'flex', gap: 4, marginTop: 4 }}>
              {tl.nodes.map((nd, i) => (
                <div key={nd.t} style={{
                  flex: 1, textAlign: 'center', padding: '6px 2px', borderRadius: 6,
                  background: i === tl.idx ? 'var(--accent)' : 'var(--panel2)',
                  color: i === tl.idx ? '#0d1117' : 'var(--muted)',
                  border: `1px solid ${i === tl.idx ? 'var(--accent)' : 'var(--border)'}`,
                }}>
                  <div style={{ fontWeight: 700, fontSize: 13 }}>{nd.t}</div>
                  <div style={{ fontSize: 11 }}>{nd.key}</div>
                </div>
              ))}
            </div>
            <div className="note" style={{ marginTop: 6 }}>
              {tl.idx >= 0 ? `当前：${tl.nodes[tl.idx].t} ${tl.nodes[tl.idx].key} —— ${tl.nodes[tl.idx].tip}` : '当前不在竞价时段（9:15-9:35）。非竞价时段本页显示预演数据或历史存档，可配合日期选择器回看。'}
            </div>
          </div>
        );
      })()}

      {/* ============ 竞价结论：能不能出手 + 最强方向 + 推荐票 ============ */}
      {data.verdict?.ok ? (
        <div className="panel av-panel" style={{ marginBottom: 12, borderColor: data.verdict.act === '可出手' ? 'var(--up)' : data.verdict.act === '观望' ? 'var(--down)' : 'var(--accent)' }}>
          <h3>
            竞价结论 · 今天能不能出手
            <span className="page-tag">
              {data.frozen || data.verdict?.frozenAt ? '🔒 9:25 已定稿 · 全天锁定（明日重算）' : inAuction ? '竞价实时生成' : '预演口径'}
            </span>
          </h3>
          <div className="av-verdict">
            <span className={`av-act ${data.verdict.act}`}>{data.verdict.actLabel}</span>
            <span className="av-reasons">{data.verdict.reasons.join(' · ')}</span>
          </div>
          <div className="av-grid">
            <div className="av-cell">
              <div className="k">竞价量能（看能量够不够）</div>
              <div className={`av-energy ${data.verdict.energy.label}`}>
                {data.verdict.energy.label}
                {data.verdict.energy.ratio != null && <b>{data.verdict.energy.ratio}x</b>}
              </div>
              <div className="note">
                今日候选竞价 {fmtAmount(data.verdict.energy.total)} vs 近{data.verdict.energy.histDays}日 {fmtAmount(data.verdict.energy.base)}
              </div>
            </div>
            <div className="av-cell">
              <div className="k">最强方向（做这个）</div>
              <div className="av-dirs">
                {(data.verdict.topDirs || []).map((d, i) => (
                  <span key={d.direction} className={`av-dir ${i === 0 ? 'av-dir1' : ''} ${d.sector?.cross ? 'av-cross' : ''}`}>
                    {i === 0 ? '🥇' : '🥈'} {d.direction} <b>{d.count}只</b> · 强度{d.strength} · 均+{d.avgGap}%{d.sealed ? ` · ${d.sealed}只封板` : ''}{d.sector?.cross ? ' ✗' : ''} <span className={`av-sector ${d.sector?.level || 'ok'}`}>{d.sector?.label || ''}</span>
                  </span>
                ))}
                {(!data.verdict.topDirs || !data.verdict.topDirs.length) && <span className="muted">暂无</span>}
              </div>
            </div>
          </div>

          <div className="k" style={{ marginTop: 10, cursor: 'pointer', userSelect: 'none' }} onClick={() => setAvCardsOpen((v) => !v)} title="点击折叠/展开">竞价最强票（{(data.verdict.picks || []).length} 只{data.verdict.sectorGate?.crossCount ? ` · ${data.verdict.sectorGate.crossCount} 只板块不成立已划叉` : ''}，强度+板块排序）{avCardsOpen ? ' ▾' : ' ▸'}</div>
          {avCardsOpen && (
          <div className="av-picks">
            {(data.verdict.picks || []).map((p, i) => (
              <div className={`av-pick ${p.cross ? 'av-cross' : i === 0 ? 'av-pick1' : ''}`} key={p.code}>
                <div className="av-pick-head">
                  <b>{p.cross ? <span className="av-cross-badge">✗</span> : i === 0 ? '⭐ ' : ''}{p.name}</b>
                  <span className={pctCls(p.gap)}>{fmtPct(p.gap)}</span>
                </div>
                <div className="av-pick-meta">
                  {p.direction || '-'}{p.lianban ? ` · ${p.lianban}板` : ''} · 竞价 {fmtAmount(p.amount)}{p.sealFund ? ` · 封单 ${fmtAmount(p.sealFund)}` : ''}
                  {p.sector && <span className={`av-sector ${p.sector.level}`}> · {p.sector.label} {p.sector.count}只</span>}
                  {/* 竞价换手（2026-11-08 主口径）= 竞价成交额/流通市值；无 floatCap 时退回竞价强度倍数 */}
                  {(() => {
                    if (p.openTurnoverPct != null) {
                      const v = p.openTurnoverPct;
                      const cls = v >= 2 ? 'up bold' : v >= 0.8 ? 'up' : '';
                      return <span className={cls}> · 竞价换手 {v}%</span>;
                    }
                    if (p.auctionVolPct != null) return <span> · 竞价强度 {(p.auctionVolPct / 100).toFixed(2)}倍</span>;
                    if (p.volRatio != null) return <span className={p.volRatio >= 3 ? 'up bold' : ''}> · 竞价强度 {p.volRatio}倍</span>;
                    if (p.volTimes != null) return <span> · 竞价强度 {p.volTimes}倍</span>;
                    return null;
                  })()}
                </div>
                <div className="av-pick-reasons">{(p.reasons || []).map((r, j) => <em key={j} className={r.startsWith('✗') ? 'av-reason-cross' : ''}>{r}</em>)}</div>
                <div className="av-pick-btns">
                  <button className="mini" onClick={() => onOpenStock(p.code, p.name)}>看详情</button>
                  <button className="mini" onClick={() => onWatch(p.code, p.name)}>+自选盯大单</button>
                </div>
              </div>
            ))}
          </div>
          )}

          {(data.verdict.defused || []).length > 0 && (
            <div className="k" style={{ marginTop: 10, color: 'var(--down)' }}>🧨 已排雷（{data.verdict.defused.length} 只：分数不低，但竞价接进去就是大面——别买）</div>
          )}
          <div className="av-picks">
            {(data.verdict.defused || []).map((p) => (
              <div className="av-pick av-cross" key={p.code}>
                <div className="av-pick-head">
                  <b><span className="av-cross-badge">✗</span>{p.name}</b>
                  <span className={pctCls(p.gap)}>{fmtPct(p.gap)}</span>
                </div>
                <div className="av-pick-meta">
                  {p.direction || '-'}{p.lianban ? ` · ${p.lianban}板` : ''} · 竞价 {fmtAmount(p.amount)}
                  {p.sector && <span className={`av-sector ${p.sector.level}`}> · {p.sector.label} {p.sector.count}只</span>}
                  {p.riskWeight ? ` · 风险权重 ${p.riskWeight}` : ''}
                </div>
                <div className="av-pick-reasons">{(p.reasons || []).filter((r) => r.startsWith('✗')).map((r, j) => <em key={j} className="av-reason-cross">{r}</em>)}</div>
                <div className="av-pick-btns">
                  <button className="mini" onClick={() => onOpenStock(p.code, p.name)}>看详情</button>
                </div>
              </div>
            ))}
          </div>

          {(data.verdict.weakToStrong || []).length > 0 && (
            <div className="av-wts">
              <span className="k">弱转强：</span>
              {data.verdict.weakToStrong.map((w) => (
                <button className="av-wts-item" key={w.code} onClick={() => onOpenStock(w.code, w.name)} title={w.sectorNote || ''}>
                  <em className="lb lb-warn">{w.tag}</em> {w.cross ? <b style={{ color: 'var(--down)' }}>✗</b> : null}{w.name} <span className={pctCls(w.gap)}>{fmtPct(w.gap)}{w.sector ? ` · ${w.sector.count}只跟风` : ''}</span>
                </button>
              ))}
            </div>
          )}
          <div className="hint">出手结论 = <b>板块方向盘</b> × <b>竞价排雷</b> × 竞价换手 × 方向集中度 × 大盘环境。① 全市场跟风最多的方向不足 {data.verdict.sectorGate?.minBreadth ?? 3} 只即无主线，一律观望；② <b>✗ = 不能进</b>：「独苗活口/梯队单薄/板块不认」是板块不成立（安泰集团式只有一个活口的高开，是给昨天资金出货的）；「竞价没越过昨日实体 / 连板高开溢价透支 / 高开但承接不足」是竞价形态就是大面（泰尔股份、天奇股份式）；③ <b>⚠ = 只提示不否决</b>：「涨幅偏离」往往是短线龙头特征，照打；「临近异动核查」提醒监管风险。加自选后自动纳入大单监控。</div>
        </div>
      ) : (
        <div className="panel" style={{ marginBottom: 12 }}><div className="empty">竞价结论生成中——竞价时段（9:15-9:25）有候选后自动输出「能不能出手 + 最强方向 + 推荐票」</div></div>
      )}

      {/* ============ 集合竞价战法（9:15-9:25 四套分组） ============ */}
      {data.strategies?.groups && (
        <div className="panel" style={{ marginBottom: 12, borderColor: 'var(--accent)' }}>
          <h3>集合竞价战法 · 分组选票<span className="page-tag">高开抢筹 / 弱转强 / 一字防坑 / 弱于预期</span></h3>
          <div className="hint" style={{ marginBottom: 8 }}>
            选股闸门：<b>同题材方向强度只做前 {data.strategies.gate?.topDirRank ?? 3} 强</b> · 同板块只留龙一 · 跨组不重复推荐 · 划叉口径与竞价结论一致
            {data.strategies.crossCount ? <b style={{ color: 'var(--down)' }}> · 本页 {data.strategies.crossCount} 只已划叉（✗ = 不能进）</b> : ''}
          </div>
          {(() => {
            const g = data.strategies.groups;
            const toneCls = { up: 'up', accent: '', warn: 'warn', down: 'muted' };
            const rowCells = (s, extra) => (
              <tr key={s.code + (extra?.key || '')}>
                <td className="name">
                  {s.veto?.cross ? <b style={{ color: 'var(--down)' }} title={s.veto.sector?.note || '竞价形态/板块不成立'}>✗</b> : null}
                  <span className="name-link" onClick={() => onOpenStock(s.code, s.name)} style={s.veto?.cross ? { textDecoration: 'line-through' } : undefined}>{s.name}</span>
                  {s.isLeader && <em className="lb lb-high" style={{ marginLeft: 4, fontSize: 10 }} title="同板块龙一（竞价金额最大），跟风票已剔除">龙一</em>}
                  {s.kind && <em className="lb lb-warn" style={{ marginLeft: 4, fontSize: 10 }}>{s.kind}</em>}
                </td>
                <td className={`bold ${s.gap > 0 ? 'up' : s.gap < 0 ? 'down' : ''}`}>{s.gap > 0 ? '+' : ''}{s.gap}%</td>
                <td className={(() => {
                  // 竞价换手主口径（≥2% 极强 / 0.8~2% 抢筹）；旧数据无 openTurnoverPct 时退回强度倍数显示
                  if (s.openTurnoverPct != null) return s.openTurnoverPct >= 2 ? 'up bold' : s.openTurnoverPct >= 0.8 ? 'up' : s.openTurnoverPct >= 0.2 ? '' : 'muted';
                  return s.volPct >= 800 ? 'up bold' : s.volPct >= 200 ? 'up' : s.volPct >= 50 ? '' : 'muted';
                })()} title="竞价换手 = 竞价成交额 ÷ 流通市值。≥2% 极强 / 0.8~2% 抢筹 / 0.2~0.8% 活跃 / <0.2% 平淡">
                  {s.openTurnoverPct != null ? s.openTurnoverPct + '%' : s.volPct != null ? (s.volPct / 100).toFixed(2) + '倍' : '-'}
                </td>
                <td className="muted">{s.amountYi != null ? s.amountYi + ' 亿' : '-'}</td>
                <td>{s.lianban ? `${s.lianban}板` : '-'}</td>
                <td className="muted" style={{ fontSize: 11 }} title={`方向强度 ${s.dirStrength ?? '—'} · 排名第 ${s.dirRank ?? '—'} · 跟风 ${s.dirCount ?? 0} 只`}>{s.direction || '-'}{s.dirRank ? ` · 第${s.dirRank}强(${s.dirStrength ?? '-'})` : ''}</td>
                <td className="muted reasons-cell">{(s.reasons || []).map((r, j) => r.startsWith('✗') ? <em key={j} className="av-reason-cross" style={{ marginRight: 4 }}>{r}</em> : r.startsWith('⚠') ? <em key={j} className="av-reason-warn" style={{ marginRight: 4 }}>{r}</em> : <span key={j} style={{ marginRight: 4 }}>{r}</span>)}</td>
                <td><button className="mini" onClick={() => onWatch(s.code, s.name)}>+自选</button></td>
              </tr>
            );
            const groupPanel = (grp, stocks, sub) => (
              <div className={`av-strategy av-tone-${grp.tone}`} key={grp.key}>
                <div className="av-strategy-head">
                  <b>{grp.name}</b>
                  <span className="av-strategy-rule">识别：{grp.rule}</span>
                  <span className={`av-strategy-act ${toneCls[grp.tone] || ''}`}>操作：{grp.action}</span>
                </div>
                {sub && <div className="av-strategy-sub">{sub}</div>}
                {stocks.length > 0 ? (
                  <table className="tbl compact">
                    <thead><tr><th>名称</th><th>高开</th><th title="竞价换手 = 竞价成交额 ÷ 流通市值。≥2% 极强 / 0.8~2% 抢筹 / 0.2~0.8% 活跃 / <0.2% 平淡">竞价换手</th><th>竞价金额</th><th>连板</th><th>方向</th><th>入选理由</th><th></th></tr></thead>
                    <tbody>{stocks.map((s) => rowCells(s))}</tbody>
                  </table>
                ) : (
                  <div className="empty">本组暂无达标（{data.strategies.live ? '规则见上，宁缺毋滥' : '竞价时段 9:15-9:25 才有实时竞价数据'}）</div>
                )}
              </div>
            );
            return (
              <>
                {groupPanel(g.qiangchou, g.qiangchou.stocks)}
                {groupPanel(g.ruanzhuanqiang, g.ruanzhuanqiang.stocks)}
                {groupPanel(
                  g.oneWord,
                  [...(g.oneWord.open || []), ...(g.oneWord.dead || [])],
                  <>{`开板一字 ${(g.oneWord.open || []).length} 只（可关注回封） · 死一字 ${(g.oneWord.dead || []).length} 只（买不进，别挂单占资金）`}</>
                )}
                {groupPanel(g.weakExpect, g.weakExpect.stocks)}
                <div className="hint">{data.strategies.note}</div>
              </>
            );
          })()}
        </div>
      )}

      <div className={`hint ${inAuction ? '' : 'warm-hint'}`} style={{ marginBottom: 10 }}>
        {data.note}
        {data.lhbDate ? ` · 🐉 标记 = ${data.lhbDate.slice(4, 6)}/${data.lhbDate.slice(6, 8)} 龙虎榜个股` : ''}
        {' · 只含有涨停基因的超短票'}
        <button className={`mini ${only12 ? 'active-mini' : ''}`} style={{ marginLeft: 10 }} onClick={() => setOnly12(!only12)}>
          {only12 ? '✓ 一进二候选' : '只看一进二（昨日首板）'}
        </button>
      </div>

      <div className="panel" style={{ marginBottom: 12 }}>
        <h3>方向强弱 · 今天做哪个方向（点击方向看该方向龙头排序）</h3>
        <div className="us-grid">
          {(data.directions || []).map((d, i) => (
            <button className={`us-card dir-btn ${selDir === d.direction ? 'dir-top' : ''}`} key={d.direction}
              onClick={() => setSelDir(selDir === d.direction ? null : d.direction)}
              title="点击筛选该方向并按龙头强度排序">
              <div className="us-head">
                <b>{i === 0 && !selDir ? '🥇 ' : ''}{d.direction}</b>
                <span className="up bold">{d.count} 只</span>
              </div>
              <div className="muted" style={{ fontSize: 11 }}>
                平均 +{d.avgGap}% · 最强 +{d.maxGap}% · 金额 {(d.amount / 1e8).toFixed(1)}亿{d.sealed ? ` · 已封 ${d.sealed}` : ''} · 代表 {d.top}
              </div>
            </button>
          ))}
          {(data.directions || []).length === 0 && <div className="empty">暂无方向聚合数据</div>}
        </div>
        <div className="hint" style={{ marginTop: 8 }}>
          主攻方向 = 家数多 + 平均高开高 + 金额大 的榜一方向（与板块轮动页交叉验证）；方向内按【连板高→首封早→封单大】做龙头，不做同方向第 3 名以外跟风
          {selDir ? ` · 当前筛选：${selDir}` : ' · 点击任一方向卡片进行钻取'}
        </div>
      </div>

      {/* ============ 跨板块龙头提醒：强方向的同行业 20cm/30cm 龙头 ============ */}
      {(data.crossBoard || []).length > 0 && (
        <div className="panel" style={{ marginBottom: 12, borderColor: 'var(--up)' }}>
          <h3>⚡ 同题材 20cm/30cm 龙头<span className="page-tag">主线强的时候，高弹性板块别漏掉</span></h3>
          <div className="av-dirs" style={{ marginBottom: 8 }}>
            {(data.crossBoard || []).map((x) => (
              <span key={x.direction} className={`av-dir ${x.dirRank === 1 ? 'av-dir1' : ''}`} title={x.reason}>
                第{x.dirRank}强 {x.direction} <b>{x.dirCount}只</b> · 强度{x.dirStrength} · {x.dirTopBoard}带领({x.dirTop || '-'})
              </span>
            ))}
          </div>
          {(data.crossBoard || []).map((x) => (
            <div key={x.direction} style={{ marginBottom: 8 }}>
              <div className="muted" style={{ fontSize: 11, marginBottom: 3 }}>{x.reason}</div>
              <div className="us-grid">
                {x.leaders.map((l) => (
                  <button className="us-card dir-btn" key={l.code} onClick={() => onOpenStock(l.code, l.name)} title={`${l.board} · 点击看详情`}>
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
          <div className="hint">20cm(300/301)/30cm(688) 涨跌幅限制更大，同题材下弹性通常高于 10cm 主板；竞价候选池只筛有涨停基因的超短票，容易漏掉这类龙头，故单独提醒。高弹性=高波动，注意仓位。</div>
        </div>
      )}

      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 8 }}>
        <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 13, cursor: 'pointer' }}>
          <input type="checkbox" checked={highProb} onChange={(e) => setHighProb(e.target.checked)} />
          🎯 高概率优选（竞价换手≥0.8%抢筹 · 评分≥60 · 高开1.5–7%非一字）
        </label>
        <span className="muted" style={{ fontSize: 12 }}>{highProb ? '高概率' : '全部'}共 {rows.length} 只{!expanded && rows.length > 12 ? ` · 显示前 12` : ''}</span>
        {rows.length > 12 && <button className="mini" onClick={() => setExpanded((v) => !v)}>{expanded ? '收起' : `展开更多（${rows.length}）`}</button>}
      </div>
      <table className="tbl">
        <thead>
          <tr>
            <th>评分</th><th>名称</th><th>方向</th><th>连板</th><th>首封/封单</th>
            <th>{gapLabel}</th>
            {showClose && <th>收盘涨幅</th>}
            {showClose && <th>结果</th>}
            {showBenchmark && <th>竞价金额</th>}
            {showBenchmark && <th title="竞价换手 = 竞价成交额 ÷ 流通市值。9:25 就完成了全天 X% 的换手：<0.2% 平淡 / 0.2~0.8% 活跃 / 0.8~2% 抢筹 / ≥2% 极强（巨量承接）">竞价换手</th>}
            {showBenchmark && <th>首盘涨幅</th>}
            {showBenchmark && <th>昨日涨幅</th>}
            {showBenchmark && <th title="竞价涨幅 − 昨日涨幅。↑越过 = 今日高开超过了昨日全天涨幅，情绪升级但要防透支；↓未越 = 还在昨日涨幅以内，属于温和补涨">越昨日实体</th>}
            <th>流通市值</th><th>业绩</th><th>命中点</th><th></th>
          </tr>
        </thead>
        <tbody>
          {displayRows.length === 0 && (
            <tr><td colSpan={showClose ? 17 : 9} className="empty">
              {selDir ? `方向【${selDir}】暂无候选` : '暂无候选 —— 竞价时段实时刷新；预演模式显示昨日强势票'}
            </td></tr>
          )}
          {displayRows.map((s) => (
            <tr key={s.code}>
              <td><span className={`lb ${s.score >= 70 ? 'lb-high' : ''}`}>{s.score}</span></td>
              <td className="name">
                <span className="name-link" onClick={() => onOpenStock(s.code, s.name)}>{s.name}<small>{s.code}</small></span>
                {s.lhb && <span className="lhb-badge" title="昨日上龙虎榜">🐉</span>}
                {(() => { const dv = devTag(s); return dv ? <em className={'yd-badge ' + dv.cls} title={ydTitle(s)}>⚠{dv.text}</em> : null; })()}
              </td>
              <td><span className="dir-tag">{s.direction || '-'}</span></td>
              <td>{s.lianban ? `${s.lianban}板` : '-'}</td>
              <td>{s.firstSeal ? `${s.firstSeal.slice(0, 5)}/${fmtAmount(s.sealFund)}` : '-'}</td>
              <td className={`bold ${pctCls(s.gap)}`}>{fmtPct(s.gap)}</td>
              {showClose && (
                <td className={s.closePct != null ? pctCls(s.closePct) : 'muted'}>
                  {s.closePct != null ? fmtPct(s.closePct) : !viewDate ? fmtPct(s.pct) + '*' : '-'}
                </td>
              )}
              {showClose && (
                <td>
                  {s.correct != null ? (
                    <span className={`lb ${s.correct > 0 ? 'lb-high' : 'lb-green'}`}>{s.correct > 0 ? `✓ +${s.correct}%` : `✗ ${s.correct}%`}</span>
                  ) : s.closePct != null ? <span className="muted">平</span> : '-'}
                </td>
              )}
              {showBenchmark && (
                <td>{fmtAmount(s.amount)}</td>
              )}
              {showBenchmark && (() => {
                // 竞价换手口径（2026-11-08 重新选型）：竞价成交额 ÷ 流通市值。
                // 量级符合直觉——正常竞价换手 <0.5%，2%+ 即巨量承接；旧"竞价量/5日全天均量"正常票只有 0.0x 倍不好读
                const v = s.openTurnoverPct != null ? s.openTurnoverPct
                  : (Number.isFinite(s.amount) && s.floatCap > 0 ? +((s.amount / s.floatCap) * 100).toFixed(2) : null);
                if (v == null) return <td className="muted">-</td>;
                const [label, cls] = v >= 2 ? ['极强', 'lb lb-high'] : v >= 0.8 ? ['抢筹', 'lb lb-warn'] : v >= 0.2 ? ['活跃', ''] : ['平淡', 'muted'];
                return (
                  <td>
                    <span className={cls} title="竞价换手 = 竞价成交额 ÷ 流通市值。9:25 就完成了全天 X% 的换手：≥2% 极强 / 0.8~2% 抢筹 / 0.2~0.8% 活跃 / <0.2% 平淡">{v}%</span>
                    <small className="muted" style={{ marginLeft: 4 }}>{label}</small>
                  </td>
                );
              })()}
              {showBenchmark && (
                <td className={s.openPct != null ? pctCls(s.openPct) : 'muted'} title="首盘涨幅 = 当日开盘至今的实时涨幅（盘中每 10 秒刷新；盘后 = 当天收盘涨幅）。竞价强 → 首盘延续 = 确认；竞价强 → 首盘回落 = 骗炮">
                  {s.openPct != null ? fmtPct(s.openPct) : '-'}
                </td>
              )}
              {showBenchmark && (
                <td className={s.prevPct != null ? pctCls(s.prevPct) : 'muted'}>
                  {s.prevPct != null ? fmtPct(s.prevPct) : '-'}
                </td>
              )}
              {showBenchmark && (() => {
                if (s.gapAhead == null || s.prevPct == null) return <td className="muted">-</td>;
                // 语义化档位：今天的高开相对昨天全天涨幅处于什么位置
                const [txt, cls] = s.gapAhead >= 3 ? ['越实体·透支警戒', 'lb lb-warn']
                  : s.gapAhead >= 0 ? ['越实体·情绪升级', 'lb lb-high']
                  : s.gapAhead >= -3 ? ['未越实体·温和补涨', '']
                  : ['远低于昨日·兑现盘', 'lb lb-green'];
                return (
                  <td title={`竞价涨幅 ${fmtPct(s.gap)} − 昨日涨幅 ${fmtPct(s.prevPct)} = ${fmtPct(s.gapAhead)}`}>
                    <span className={cls} style={{ fontSize: 11 }}>{txt}</span>
                  </td>
                );
              })()}
              <td>{fmtCap(s.floatCap)}</td>
              <td>{s.earn ? <span className={`${s.earn.superExpect ? 'lb lb-high' : 'dir-tag'}`} title={s.earn.content || ''}>{s.earn.type}{s.earn.add != null ? `+${s.earn.add}%` : ''}</span> : '-'}</td>
              <td className="muted reasons-cell">{(s.reasons || []).join(' · ')}</td>
              <td><button className="mini" onClick={() => onWatch(s.code, s.name)}>+自选</button></td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="hint" style={{ marginTop: 8 }}>
        {showClose
          ? '复盘口径：结果 = 收盘涨幅 − 竞价涨幅，>0 代表"9:25 按信号竞价买入"当日浮盈 ✓。带 * 为盘中实时涨幅（收盘后自动回填定稿）。越昨日实体 = 竞价涨幅 − 昨日涨幅：越实体=今日高开超过昨日全天涨幅（情绪升级，档位高防透支）；未越实体=温和补涨。竞价换手 = 竞价成交额 ÷ 流通市值（≥2% 极强 / 0.8~2% 抢筹 / 0.2~0.8% 活跃 / <0.2% 平淡）。首盘涨幅 = 开盘至今实时涨幅（盘后即收盘涨幅）：竞价强而首盘延续 = 确认；竞价强而首盘回落 = 骗炮。'
          : '预演模式说明：9:15 前不存在"竞价涨幅"，此列为昨日涨幅仅供预演；9:25 定稿后本页自动出现「竞价涨幅 / 金额 / 强度 / 首盘 / 昨日 / 越实体 / 收盘」完整对标链。'}
      </div>

      {/* ===== GitHub 开源竞价策略（独立分区，不影响上方原竞价雷达） ===== */}
      <GhAuctionPanel onOpenStock={onOpenStock} />
    </div>
  );
}

// ===== GitHub 开源竞价策略面板（独立分区，读 /api/auction/gh，不影响上方原竞价雷达） =====
function GhAuctionPanel({ onOpenStock }) {
  const [g, setG] = useState(null);
  useEffect(() => {
    let stop = false;
    const load = () => api('auction/gh').then((x) => { if (!stop && x) setG(x); }).catch(() => {});
    load();
    const t = setInterval(load, 20000);
    return () => { stop = true; clearInterval(t); };
  }, []);
  if (!g) return <div className="panel" style={{ marginBottom: 12 }}><h3>🧪 GitHub 开源竞价策略</h3><div className="empty">加载中…</div></div>;
  return (
    <div className="panel" style={{ marginBottom: 12, borderColor: 'var(--accent)' }}>
      <h3>🧪 GitHub 开源竞价策略<span className="page-tag">独立分区 · 选出的票单独列，不动上方原雷达</span></h3>
      <div className="hint" style={{ marginBottom: 8 }}>{g.note}</div>

      <div className="k" style={{ marginBottom: 4 }}>① wanglonggg 7因子评分 Top8（竞价强度/开盘位置/涨停记忆/前收质量/回撤缓冲/拥挤惩罚）</div>
      {(g.wanglonggg || []).length ? (
        <table className="tbl compact">
          <thead><tr><th>分</th><th>股票</th><th>竞开%</th><th>竞价换手%</th><th>连板</th><th>理由</th></tr></thead>
          <tbody>
            {g.wanglonggg.map((s) => (
              <tr key={s.code}>
                <td className="bold" style={{ color: s.whScore >= 70 ? 'var(--up)' : undefined }}>{s.whScore}</td>
                <td className="name"><span className="name-link" onClick={() => onOpenStock?.(s.code, s.name)}>{s.name}</span><small>{s.code}</small></td>
                <td className="up">{fmtPct(s.gap)}</td>
                <td className="muted">{s.openTurnoverPct ?? '—'}</td>
                <td className="muted">{s.lianban || '—'}</td>
                <td className="muted" style={{ fontSize: 11 }}>{(s.reasons || []).join(' · ')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <div className="empty">暂无候选</div>}

      <div className="k" style={{ margin: '10px 0 4px' }}>② navisfint 漏斗（③④⑤⑥ ≥4项过；①②需 9:20/9:24 快照，暂缺）</div>
      {(g.navisfint || []).length ? (
        <table className="tbl compact">
          <thead><tr><th>股票</th><th>竞开%</th><th>竞价换手%</th><th>通过项</th></tr></thead>
          <tbody>
            {g.navisfint.map((s) => (
              <tr key={s.code}>
                <td className="name"><span className="name-link" onClick={() => onOpenStock?.(s.code, s.name)}>{s.name}</span><small>{s.code}</small></td>
                <td className="up">{fmtPct(s.gap)}</td>
                <td className="muted">{s.openTurnoverPct ?? '—'}</td>
                <td className="muted" style={{ fontSize: 11 }}>{(s.checks || []).filter((c) => c.ok).map((c) => c.k).join(' ✓ ')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <div className="empty">暂无通过漏斗的候选</div>}
      <div className="hint" style={{ marginTop: 6 }}>⚠️ 开源策略移植，仅供研究，不构成投资建议。</div>
    </div>
  );
}
