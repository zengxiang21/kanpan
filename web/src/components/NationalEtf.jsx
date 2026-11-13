// 国家队ETF托底信号 + 盘中分钟观测（放量雷达，跟着国家队抄底）
import { useEffect, useRef, useState } from 'react';
import { api, CLOUD } from '../lib/api.js';

const VERDICT_META = {
  bottom: { cls: 'lb-high', text: '逆势抄底' },
  strong: { cls: 'lb-high', text: '强托底' },
  support: { cls: 'lb-warn', text: '托底异动' },
  calm: { cls: '', text: '无异动' },
  unknown: { cls: '', text: '暂无数据' },
};

// 柱状图：成交额从底部起；净流入可正负（零轴居中）
// 2026-11-13 移动端改造（用户：每日净申购/赎回柱子太小难点）：
//   ① 每根柱子配一条「整列全高」的透明命中区——可见柱只有 bw*0.7 宽且高度随数值变化，
//      细柱+矮柱在手机上几乎点不中；命中区占满整列全高，横向只要落在这一列就行。
//   ② 柱宽自适应：ResizeObserver 量容器宽度，bwPx = max(MIN_BAR_PX, 容器宽/根数)。
//      柱子少就铺满容器（30 天在 360px 手机上正好 12px/根，不用横滚）；
//      柱子多就维持 12px/根、让外层横滚，而不是把柱子压成 2px。
//      viewBox 宽 = 实际渲染宽（1 单位 = 1 CSS px），命中区尺寸即真实手指触达尺寸，不靠缩放猜。
//   ③ 补日期轴刻度——原来一根日期标签都没有，点了也不知道是哪天。
//   ④ 选中列加描边，选中后由调用方渲染详情卡（手机上 tooltip 很难用，改成常驻卡片）。
const MIN_BAR_PX = 10; // 每根柱子硬下限：低于此值就改为横滚，也不把柱子压得更细
function Bars({ data, field, height = 84, medianLine = null, picked = null, onPick }) {
  const boxRef = useRef(null);
  const [boxW, setBoxW] = useState(0);
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return undefined;
    const set = (w) => { if (w > 0) setBoxW(w); };
    set(el.clientWidth);
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver((entries) => set(entries[0]?.contentRect?.width || 0));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  if (!data.length) return <div className="empty">暂无量（净流入/份额自本站每日收盘存档起累积，今日起有数）</div>;
  const H = height, padT = 6, padB = 14, padL = 2, padR = 2;
  // 柱子少 → 铺满容器（30 天在 320px 机上也刚好放下，默认视图零横滚摩擦）；
  // 柱子多 → 维持 10px/根让外层横滚，而不是压成 2px。
  // 注意减 padding 要在比宽度时就算进去，否则 bw 会被 4px 边距吃掉一圈、低于 MIN_BAR_PX。
  const bwPx = boxW > 0 ? Math.max(MIN_BAR_PX, (boxW - padL - padR) / data.length) : MIN_BAR_PX;
  const W = Math.max(Math.round(bwPx * data.length + padL + padR), boxW || 320);
  const neg = data.some((d) => d[field] < 0);
  const max = Math.max(...data.map((d) => Math.abs(d[field])), medianLine || 0, 1);
  const bw = (W - padL - padR) / data.length;
  const plotH = H - padT - padB;
  const zero = neg ? padT + plotH / 2 : H - padB;
  const medY = zero - (medianLine / max) * plotH / (neg ? 2 : 1);
  // 日期轴：按像素间距决定给哪些柱子贴标签，至少隔 46px 一个，避免重叠
  const ticks = [];
  data.forEach((d, i) => {
    const x = padL + i * bw + bw / 2;
    if (!ticks.length || x - ticks.at(-1).x >= 46) ticks.push({ x, date: d.date });
  });
  if (ticks.length && data.length > 1) { // 末尾必贴，保证能看到最新一天
    const lastX = padL + (data.length - 1) * bw + bw / 2;
    if (lastX - ticks.at(-1).x >= 20) ticks.push({ x: lastX, date: data.at(-1).date });
  }
  const fmtDate = (s) => (s ? s.slice(5).replace('-', '/') : '');
  return (
    <div className="ne-bars-scroll" ref={boxRef}>
      <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H}
        style={{ display: 'block', touchAction: 'pan-y' }} role="img"
        aria-label={`柱状图，共 ${data.length} 天，点按柱子查看当日详情`}>
        {neg && <line x1={padL} x2={W - padR} y1={zero} y2={zero} stroke="var(--border)" strokeWidth="0.5" strokeDasharray="2,2" />}
        {medianLine != null && Number.isFinite(medY) && (
          <line x1={padL} x2={W - padR} y1={medY} y2={medY} stroke="var(--muted)" strokeWidth="0.6" strokeDasharray="3,3" />
        )}
        {data.map((d, i) => {
          const v = d[field];
          const h = Math.max((Math.abs(v) / max) * plotH / (neg ? 2 : 1), 1);
          const x = padL + i * bw;
          const y = v >= 0 ? zero - h : zero;
          const color = d.bottom ? 'var(--up)' : d.volumeSpike ? 'var(--warn)' : d.support ? 'var(--warn)' : field === 'turnoverYi' ? 'var(--accent)' : v >= 0 ? 'var(--up)' : 'var(--down)';
          const sel = picked === d.date;
          return (
            <g key={d.date}>
              <rect x={x + bw * 0.15} y={y} width={Math.max(bw * 0.7, 0.8)} height={h} rx={0.8} fill={color} opacity={sel ? 1 : 0.85} />
              {sel && <rect x={x + 0.5} y={padT} width={Math.max(bw - 1, 1)} height={plotH} fill="none" stroke="var(--accent)" strokeWidth="1.2" rx={1} />}
              {/* 透明命中区：整列全高。fill=transparent 才吃指针事件（fill=none 不吃） */}
              <rect x={x} y={0} width={bw} height={H} fill="transparent" pointerEvents="all"
                style={{ cursor: 'pointer' }}
                onClick={() => onPick?.(sel ? null : d)} />
            </g>
          );
        })}
        {ticks.map((t) => (
          <text key={t.date} x={t.x} y={H - 3} fontSize="8" fill="var(--muted)" textAnchor="middle">
            {fmtDate(t.date)}
          </text>
        ))}
      </svg>
    </div>
  );
}

// 图表区间切换：近30天/近60天/全部。柱子多的时候手机上每根只剩 2px，
// 默认给 30 天让每根约 12px，需要看长趋势再切「全部」（此时靠外层横滚 + minBarW 保证可点）
function RangeChips({ value, onChange }) {
  return (
    <span className="ne-range">
      {[['30', '近30天'], ['60', '近60天'], ['all', '全部']].map(([k, label]) => (
        <button key={k} type="button" className={'chip' + (value === k ? ' on' : '')}
          style={{ fontSize: 11, padding: '2px 9px' }} onClick={() => onChange(k)}>{label}</button>
      ))}
    </span>
  );
}

// 某一天的详情卡（点柱子出来）：手机上比 tooltip 靠谱，常驻可读
function DayCard({ row, onClose, title }) {
  if (!row) return null;
  const tags = [];
  if (row.subPending) tags.push('份额未更新');
  if (row.subLegacy) tags.push('旧口径兜底');
  if (row.bottom) tags.push('逆势抄底');
  else if (row.subSupport) tags.push('申赎托底');
  else if (row.strong) tags.push('强托底');
  else if (row.support) tags.push('托底异动');
  if (row.volumeSpike) tags.push(`放量${row.volMult}x`);
  const kv = [
    ['申赎净流入', row.subInflowYi != null ? `${row.subInflowYi > 0 ? '+' : ''}${row.subInflowYi} 亿` : row.subPending ? '份额未更新' : '—'],
    ['区间累计', row.subCumYi != null ? `${row.subCumYi > 0 ? '+' : ''}${row.subCumYi} 亿` : '—'],
    ['持仓规模', row.scaleYi != null ? `${row.scaleYi.toLocaleString('zh-CN')} 亿` : '—'],
    ['规模环比', row.scaleChgYi != null
      ? `${row.scaleChgYi > 0 ? '+' : ''}${row.scaleChgYi.toLocaleString('zh-CN')} 亿（${row.scaleChgPct > 0 ? '+' : ''}${row.scaleChgPct}%）`
      : '—'],
    ['其中净值波动', row.scaleNavYi != null ? `${row.scaleNavYi > 0 ? '+' : ''}${row.scaleNavYi.toLocaleString('zh-CN')} 亿` : '—'],
    ['其中份额变动', row.scaleShareYi != null
      ? `${row.scaleShareYi > 0 ? '+' : ''}${row.scaleShareYi.toLocaleString('zh-CN')} 亿${row.scaleShareUnreliable ? '（份额未更新，不可比）' : ''}`
      : '—'],
    ['成交额', `${row.turnoverYi ?? '—'} 亿`],
    ['篮子份额', row.shareYi != null ? `${row.shareYi} 亿份` : '—'],
    ['份额变化', row.shareChgYi != null ? `${row.shareChgYi > 0 ? '+' : ''}${row.shareChgYi} 亿份` : '—'],
    ['沪深300', row.hs300Pct != null ? `${row.hs300Pct > 0 ? '+' : ''}${row.hs300Pct}%` : '—'],
    ['主力净流入(二级)', row.netInflowYi != null ? `${row.netInflowYi > 0 ? '+' : ''}${row.netInflowYi} 亿` : '—'],
  ];
  return (
    <div className="ne-daycard">
      <div className="ne-daycard-hd">
        <b>{row.date}</b>
        <span className="muted" style={{ fontSize: 11 }}>{title}</span>
        {tags.map((t) => <span key={t} className="lb lb-warn">{t}</span>)}
        <button type="button" className="ne-daycard-x" onClick={onClose} aria-label="关闭">×</button>
      </div>
      <div className="ne-daycard-kv">
        {kv.map(([k, v]) => (
          <div key={k}>
            <span className="muted">{k}</span>
            <b className={String(v).startsWith('-') ? 'down' : String(v).startsWith('+') ? 'up' : ''}>{v}</b>
          </div>
        ))}
      </div>
    </div>
  );
}

// 分钟观测图：每分钟成交柱 + 今日累计 vs 近5日同时累计 双线
function CumChart({ series }) {
  if (!series?.length) return null;
  const W = 320, H = 110, padT = 6, padB = 12, padL = 2;
  const maxAmt = Math.max(...series.map((m) => m.amountYi), 0.5);
  const maxCum = Math.max(...series.map((m) => m.cumYi), ...series.map((m) => m.cum5Yi ?? 0), 1);
  const bw = (W - padL * 2) / series.length;
  const line = (key) => series.map((m, i) => `${i === 0 ? 'M' : 'L'}${(padL + i * bw + bw / 2).toFixed(1)},${(H - padB - (m[key] / maxCum) * (H - padT - padB)).toFixed(1)}`).join(' ');
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} style={{ display: 'block' }}>
      {series.map((m, i) => (
        <rect key={m.hm} x={padL + i * bw} y={H - padB - (m.amountYi / maxAmt) * (H - padT - padB) * 0.45} width={Math.max(bw * 0.8, 0.5)} height={(m.amountYi / maxAmt) * (H - padT - padB) * 0.45} fill={m.hot ? 'var(--up)' : 'var(--border)'} opacity={m.hot ? 0.9 : 0.6} />
      ))}
      <path d={line('cum5Yi')} fill="none" stroke="var(--muted)" strokeWidth="1" strokeDasharray="3,2" />
      <path d={line('cumYi')} fill="none" stroke="var(--accent)" strokeWidth="1.4" />
      <text x={padL} y={H - 2} fontSize="7" fill="var(--muted)">09:30</text>
      <text x={W / 2 - 8} y={H - 2} fontSize="7" fill="var(--muted)">11:30/13:00</text>
      <text x={W - padL - 18} y={H - 2} fontSize="7" fill="var(--muted)">15:00</text>
    </svg>
  );
}

// 盘中分钟观测面板（60 秒刷新，盯着国家队什么时候动手）
function MinutePanel() {
  const [d, setD] = useState(null);
  useEffect(() => {
    let stop = false;
    const load = () => api('etfminute').then((x) => { if (!stop && x && !x.error) setD(x); }).catch(() => {});
    load();
    if (CLOUD) return () => { stop = true; };
    const t = setInterval(load, 30_000); // 服务端 60 秒缓存，这里 30 秒轮询拿最新
    return () => { stop = true; clearInterval(t); };
  }, []);

  if (!d || !d.ok) return null;
  const multCls = d.volLevel === 'clear' ? 'up' : d.volLevel === 'mild' ? '' : 'muted';
  return (
    <div className="panel" style={{ marginBottom: 12, borderColor: d.suspected ? 'var(--up)' : undefined }}>
      <h3>ETF放量雷达 · 盘中分钟观测<span className="page-tag">16只宽基篮子 · 约60秒刷新</span></h3>
      <div className="ne-head">
        <span className={`v label ${d.suspected ? 'lb-high' : d.volLevel === 'clear' ? 'lb-warn' : ''}`} style={{ fontSize: 16 }}>
          {d.suspected ? '🚨 疑似托底' : d.mult != null ? `放量 ${d.mult}x` : '—'}
        </span>
        <span className="muted">{d.date} · {d.volLabel}{d.hotMinutes > 0 ? ` · 异动分钟 ${d.hotMinutes} 个` : ''}</span>
      </div>
      <div className="cards">
        <div className="card">
          <div className="k">今日累计成交</div>
          <div className="v" style={{ fontSize: 18 }}>{d.cumYi}<span style={{ fontSize: 11 }}> 亿</span></div>
          <div className="note">vs 近5日同时 {d.cum5AvgYi} 亿</div>
        </div>
        <div className="card">
          <div className="k">放量倍数</div>
          <div className={`v ${multCls}`} style={{ fontSize: 18 }}>{d.mult ?? '—'}<span style={{ fontSize: 11 }}> x</span></div>
          <div className="note">1.3x 温和 / 1.8x 明显</div>
        </div>
        <div className="card">
          <div className="k">上证指数</div>
          <div className={`v ${(d.idxChg ?? 0) >= 0 ? 'up' : 'down'}`} style={{ fontSize: 18 }}>{d.idxNow ?? '—'}</div>
          <div className="note">盘中 {d.idxChg != null ? `${d.idxChg > 0 ? '+' : ''}${d.idxChg}%` : '—'}</div>
        </div>
      </div>
      <div className="ne-chart">
        <div className="muted" style={{ fontSize: 12, margin: '8px 0 2px' }}>
          实线=今日累计 · 虚线=近5日同时累计 · 红柱=异动分钟（单分钟超5日均值2倍）
        </div>
        <CumChart series={d.series} />
      </div>
      {d.suspected && (
        <div className="hint" style={{ color: 'var(--up)', fontWeight: 600 }}>
          🎯 明显放量 + 上证盘中跌超 0.8% = 国家队进场托底的典型形态。看「日度全景」确认今日成交是否接近历史托底日柱高；申赎口径净流入次日早上公布，是最硬确认。
        </div>
      )}
      {!d.suspected && <div className="hint">{d.note}</div>}
    </div>
  );
}
export default function NationalEtf() {
  const [d, setD] = useState(null);

  useEffect(() => {
    let stop = false;
    const load = () => api('nationaletf').then((x) => { if (!stop && x && !x.error) setD(x); }).catch(() => {});
    load();
    if (CLOUD) return () => { stop = true; };
    const t = setInterval(load, 30_000); // 盘中约30秒刷新，盯国家队什么时候出手
    return () => { stop = true; clearInterval(t); };
  }, []);

  const v = VERDICT_META[d?.verdict?.level] || VERDICT_META.unknown;
  const latest = d?.latest;
  const subDays = (d?.daily || []).filter((x) => x.subInflowYi != null);
  const topRows = (d?.topShare?.length ? d.topShare : d?.topInflow) || [];
  const basket = d?.basket || [];
  // 图表区间 + 选中日（2026-11-13 移动端：柱子可点、可选区间、点出色详情卡）
  const [barRange, setBarRange] = useState('30');
  const [pickTurn, setPickTurn] = useState(null);
  const [pickSub, setPickSub] = useState(null);
  const sliceBars = (rows) => (barRange === 'all' ? rows : rows.slice(-Number(barRange)));
  const turnBars = sliceBars(d?.daily || []);
  // 净申赎图：有申赎口径日子就用申赎，否则回退二级口径；同样按区间截取
  const subBars = sliceBars(subDays.length ? subDays : (d?.daily || []).filter((x) => x.netInflowYi != null));
  // 区间切换后原选中日可能已不在窗口内，清掉避免常驻一张对不上图的卡
  const inTurn = turnBars.some((x) => x.date === pickTurn?.date);
  const inSub = subBars.some((x) => x.date === pickSub?.date);

  return (
    <>
      <MinutePanel />
      <div className="panel" style={{ marginBottom: 12, borderColor: d?.verdict?.level === 'bottom' || d?.verdict?.level === 'strong' ? 'var(--up)' : undefined }}>
        <h3>国家队ETF托底信号 · 日度全景<span className="page-tag">16只宽基篮子 · 盘中约30秒刷新</span></h3>
        {!d && <div className="empty">加载中…</div>}
        {d && (
          <>
            <div className="ne-head">
              <span className={`v label ${v.cls}`} style={{ fontSize: 18 }}>{v.text}</span>
              <span className="muted">
                {latest?.date}{latest?.live ? ' · 实时' : ''} · 沪深300 {latest?.hs300Pct != null ? `${latest.hs300Pct > 0 ? '+' : ''}${latest.hs300Pct}%` : '—'}
                {latest?.volMult != null && <> · 成交额为20日均值 {latest.volMult}x</>}
                {d.phase === 'open' && ' · 盘中'}
              </span>
            </div>
            <div className="cards">
              <div className="card">
                <div className="k">篮子成交额</div>
                <div className="v" style={{ fontSize: 18 }}>{latest?.turnoverYi ?? '—'}<span style={{ fontSize: 11 }}> 亿</span></div>
                <div className="note">{d.pace ? `已过${d.pace.elapsedMin}分钟 · 折算全天约 ${d.pace.projectedYi} 亿` : `近20日中位 ${d.stats.median20 ?? '—'} 亿`}</div>
              </div>
              <div className="card">
                <div className="k">主力净流入（二级）</div>
                <div className={`v ${(latest?.netInflowYi ?? 0) >= 0 ? 'up' : 'down'}`} style={{ fontSize: 18 }}>
                  {latest?.netInflowYi != null ? `${latest.netInflowYi > 0 ? '+' : ''}${latest.netInflowYi}` : '—'}<span style={{ fontSize: 11 }}> 亿</span>
                </div>
                <div className="note">强托底线 {d.stats.strongThreshold} 亿</div>
              </div>
              <div className="card">
                <div className="k">净申购（申赎口径）</div>
                <div className={`v ${(latest?.subInflowYi ?? 0) >= 0 ? 'up' : 'down'}`} style={{ fontSize: 18 }}>
                  {latest?.subPending
                    ? '份额未更新'
                    : latest?.subInflowYi != null ? `${latest.subInflowYi > 0 ? '+' : ''}${latest.subInflowYi}` : '—'}<span style={{ fontSize: 11 }}> {latest?.subPending ? '' : '亿'}</span>
                </div>
                <div className="note">
                  {latest?.subPending
                    ? '份额 T+1 才出（参考站 20:00 同步），当日暂无申赎数据'
                    : latest?.subLegacy
                      ? '旧口径兜底（缺逐只份额）· 托底线 ' + d.stats.subThreshold + ' 亿'
                      : 'Σ(Δ份额×价格) 逐只求和 · 托底线 ' + d.stats.subThreshold + ' 亿'}
                </div>
              </div>
            </div>
            <div className="cards" style={{ marginTop: 8 }}>
              <div className="card">
                <div className="k">持仓规模（16只合计）</div>
                <div className="v" style={{ fontSize: 18 }}>
                  {latest?.scaleYi != null ? latest.scaleYi.toLocaleString('zh-CN') : '—'}<span style={{ fontSize: 11 }}> 亿</span>
                </div>
                <div className="note">
                  {latest?.scaleChgYi != null
                    ? <span className={latest.scaleChgYi > 0 ? 'up' : latest.scaleChgYi < 0 ? 'down' : ''}>
                        相对昨日 {latest.scaleChgYi > 0 ? '+' : ''}{latest.scaleChgYi.toLocaleString('zh-CN')} 亿
                        （{latest.scaleChgPct > 0 ? '+' : ''}{latest.scaleChgPct}%）
                      </span>
                    : latest?.scaleYi != null ? '昨日规模不可比（份额/净值缺一天）' : '份额或净值缺失，算不出规模'}
                </div>
                {latest?.scaleChgYi != null && (
                  <div className="note" style={{ marginTop: 2 }}>
                    净值波动 {latest.scaleNavYi > 0 ? '+' : ''}{(latest.scaleNavYi ?? 0).toLocaleString('zh-CN')} 亿
                    {' · '}
                    <span className={latest.scaleShareUnreliable ? 'muted' : latest.scaleShareYi > 0 ? 'up' : 'down'}>
                      份额变动 {latest.scaleShareYi > 0 ? '+' : ''}{(latest.scaleShareYi ?? 0).toLocaleString('zh-CN')} 亿
                      {latest.scaleShareUnreliable && '（份额未更新，不可比）'}
                    </span>
                  </div>
                )}
              </div>
              <div className="card">
                <div className="k">篮子份额</div>
                <div className="v" style={{ fontSize: 18 }}>{latest?.shareYi ?? '—'}<span style={{ fontSize: 11 }}> 亿份</span></div>
                <div className="note">
                  {latest?.shareChgYi != null
                    ? <span className={latest.shareChgYi > 0 ? 'up' : 'down'}>较昨日 {latest.shareChgYi > 0 ? '+' : ''}{latest.shareChgYi} 亿份（{latest.shareChgYi > 0 ? '净申购' : '净赎回'}）</span>
                    : '份额变化累积中'}
                </div>
              </div>
              <div className="card wide-card">
                <div className="k">怎么看（三秒版）</div>
            <div className="ne-chart">
              <div className="ne-chart-hd">
                <span className="muted">日度成交额（亿）· 金=托底/放量日 红=逆势抄底日 虚线=20日均值 最右=最新</span>
                <RangeChips value={barRange} onChange={setBarRange} />
              </div>
              <Bars data={turnBars} field="turnoverYi" medianLine={d.stats.median20}
                picked={inTurn ? pickTurn?.date : null} onPick={setPickTurn} />
              <DayCard row={inTurn ? pickTurn : null} onClose={() => setPickTurn(null)} title="成交额" />
            </div>
            <div className="ne-chart">
              <div className="ne-chart-hd">
                <span className="muted">每日净申购/赎回（亿）· 申赎口径 Σ(Δ份额×价格) 逐只求和（红=净申购 绿=净赎回），无逐只份额的日子回退二级口径 · <b>点柱子看当天详情</b></span>
                <RangeChips value={barRange} onChange={setBarRange} />
              </div>
              <Bars data={subBars} field={subDays.length ? 'subInflowYi' : 'netInflowYi'}
                picked={inSub ? pickSub?.date : null} onPick={setPickSub} />
              <DayCard row={inSub ? pickSub : null} onClose={() => setPickSub(null)} title="净申购/赎回" />
            </div>

            {d.topVolumeDays?.length > 0 && (
              <>
                <div className="k" style={{ marginTop: 10 }}>历史放量最猛的日子（成交额 ÷ 前20日均值）</div>
                <table className="tbl compact">
                  <thead><tr><th>日期</th><th>成交额(亿)</th><th>放量倍数</th><th>沪深300</th><th>标记</th></tr></thead>
                  <tbody>
                    {d.topVolumeDays.map((x) => (
                      <tr key={x.date} className={x.bottom ? 'row-today' : ''}>
                        <td className="name">{x.date}</td>
                        <td>{x.turnoverYi}</td>
                        <td className="bold up">{x.volMult}x</td>
                        <td className={x.hs300Pct > 0 ? 'up' : x.hs300Pct < 0 ? 'down' : ''}>{x.hs300Pct != null ? `${x.hs300Pct > 0 ? '+' : ''}${x.hs300Pct}%` : '—'}</td>
                        <td>{x.bottom ? <span className="lb lb-high">抄底</span> : x.subSupport ? <span className="lb lb-high">申赎托底</span> : x.volumeSpike ? <span className="lb lb-warn">放量</span> : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            )}

            {d.subCum?.days > 0 && (
              <>
                <div className="k" style={{ marginTop: 10 }}>
                  区间累计净流入（{d.subCum.from?.slice(0, 7)} ~ {d.subCum.to?.slice(0, 7)} · {d.subCum.days} 个交易日）
                  ——回答「国家队这段时间在吸筹还是在撤退」
                </div>
                <div style={{ display: 'flex', gap: 12, alignItems: 'baseline', margin: '4px 0 6px' }}>
                  <span className={`v ${d.subCum.inflowYi >= 0 ? 'up' : 'down'}`} style={{ fontSize: 22, fontWeight: 800 }}>
                    {d.subCum.inflowYi > 0 ? '+' : ''}{d.subCum.inflowYi}<span style={{ fontSize: 12 }}> 亿</span>
                  </span>
                  <span className="muted" style={{ fontSize: 11 }}>
                    16 只篮子合计 · 逐只 Σ(Δ份额×价格) 后累加
                    {d.subCum.legacyDays > 0 && ` · 其中 ${d.subCum.legacyDays} 天为旧口径兜底`}
                  </span>
                </div>
                <table className="tbl compact">
                  <thead><tr><th>ETF</th><th>区间累计净流入(亿)</th><th>方向</th></tr></thead>
                  <tbody>
                    {(d.subCum.perCode || []).map((r) => {
                      const b = (d.basket || []).find((x) => x.code === r.code) || {};
                      return (
                        <tr key={r.code}>
                          <td className="name">
                            <span className="name-link" onClick={() => onOpenStock?.(r.code, b.name || r.code)}>{b.name || r.code}</span>
                            <small>{r.code}{b.group ? ' · ' + b.group : ''}</small>
                          </td>
                          <td className={`bold ${r.inflowYi >= 0 ? 'up' : 'down'}`}>{r.inflowYi > 0 ? '+' : ''}{r.inflowYi}</td>
                          <td>{r.inflowYi >= 0 ? <span className="lb lb-high">净申购</span> : <span className="lb lb-low">净赎回</span>}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </>
            )}

            {(d.latestSubRows?.length > 0 || latest?.subPending) && (
              <>
                <div className="k" style={{ marginTop: 10 }}>
                  {latest?.live ? '今日' : '最新交易日'}（{d.tradingDay}）逐只拆解——看国家队具体在买哪只、卖哪只
                </div>
                {latest?.subPending && <div className="muted" style={{ fontSize: 11, margin: '4px 0' }}>当日份额尚未更新（T+1），拆分数据明天出。</div>}
                {d.latestSubRows?.length > 0 && (
                  <table className="tbl compact">
                    <thead><tr><th>ETF</th><th>Δ份额(亿份)</th><th>估算净买入(亿)</th></tr></thead>
                    <tbody>
                      {d.latestSubRows.map((r) => (
                        <tr key={r.code}>
                          <td className="name">
                            <span className="name-link" onClick={() => onOpenStock?.(r.code, r.name)}>{r.name}</span>
                            <small>{r.code}{r.group ? ' · ' + r.group : ''}</small>
                          </td>
                          <td className={r.shareChgYi >= 0 ? 'up' : 'down'}>{r.shareChgYi > 0 ? '+' : ''}{r.shareChgYi}</td>
                          <td className={`bold ${r.inflowYi >= 0 ? 'up' : 'down'}`}>{r.inflowYi > 0 ? '+' : ''}{r.inflowYi}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </>
            )}

            {d.byIndex?.length > 0 && (
              <>
                <div className="k" style={{ marginTop: 10 }}>按指数汇总（{latest?.live ? '今日实时' : '最新交易日'}）——看国家队在买哪类宽基</div>
                <table className="tbl compact">
                  <thead><tr><th>指数</th><th>只数</th><th>成交额(亿)</th><th>主力净流入(亿)</th><th>份额(亿份)</th></tr></thead>
                  <tbody>
                    {d.byIndex.map((g) => (
                      <tr key={g.index}>
                        <td className="name">{g.index}</td>
                        <td>{g.etfCount}</td>
                        <td className="bold">{g.turnoverYi}</td>
                        <td className={g.netInYi >= 0 ? 'up' : 'down'}>{g.hasFlow ? `${g.netInYi > 0 ? '+' : ''}${g.netInYi}` : '—'}</td>
                        <td>{g.hasShare ? g.shareYi : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            )}

                <div className="note" style={{ lineHeight: 1.7 }}>
                  ① 盘中「放量雷达」明显放量 + 上证急跌 = 疑似托底，准备跟；② 收盘看成交额是否接近历史托底日柱高；③ 次日早上申赎口径净流入 ≥100 亿 = 实锤（份额骗不了人）；④ 汇金买宽基，托底日买宽基 ETF 或主线龙头，别接退潮题材。
                </div>
              </div>
            </div>


            <div className="k" style={{ marginTop: 10 }}>申购 / 流入最多日期（哪几天国家队买得最凶）</div>
            <table className="tbl compact">
              <thead><tr><th>日期</th><th>份额变化(亿份)</th><th>净申购(亿)</th><th>净流入(亿)</th><th>成交额(亿)</th><th>标记</th></tr></thead>
              <tbody>
                {topRows.map((x) => (
                  <tr key={x.date} className={x.bottom ? 'row-today' : ''}>
                    <td className="name">{x.date}{x.live ? ' ·今' : ''}</td>
                    <td className={x.shareChgYi > 0 ? 'up' : x.shareChgYi != null ? 'down' : ''}>
                      {x.shareChgYi != null ? `${x.shareChgYi > 0 ? '+' : ''}${x.shareChgYi}` : '—'}
                    </td>
                    <td className={(x.subInflowYi ?? 0) >= 0 ? 'up' : 'down'}>
                      {x.subInflowYi != null ? `${x.subInflowYi > 0 ? '+' : ''}${x.subInflowYi}` : '—'}
                    </td>
                    <td className={(x.netInflowYi ?? 0) >= 0 ? 'up' : 'down'}>
                      {x.netInflowYi != null ? `${x.netInflowYi > 0 ? '+' : ''}${x.netInflowYi}` : '—'}
                    </td>
                    <td>{x.turnoverYi}</td>
                    <td>{x.bottom ? <span className="lb lb-high">抄底</span> : x.subSupport ? <span className="lb lb-high">申赎托底</span> : x.support ? <span className="lb lb-warn">托底</span> : '—'}</td>
                  </tr>
                ))}
                {topRows.length === 0 && <tr><td colSpan={6} className="muted">累积中（今日收盘后开始存档）</td></tr>}
              </tbody>
            </table>

            {basket.length > 0 && (
              <>
                <div className="k" style={{ marginTop: 10 }}>篮子明细（最新交易日）</div>
                <table className="tbl compact">
                  <thead><tr><th>ETF</th><th>成交额(亿)</th><th>净流入(亿)</th><th>份额(亿份)</th></tr></thead>
                  <tbody>
                    {basket.map((b) => (
                      <tr key={b.code}>
                        <td className="name">{b.name}<span className="muted"> {b.code}</span></td>
                        <td>{b.amountYi ?? '—'}</td>
                        <td className={(b.netInYi ?? 0) >= 0 ? 'up' : 'down'}>{b.netInYi != null ? `${b.netInYi > 0 ? '+' : ''}${b.netInYi}` : '—'}</td>
                        <td>{b.shareYi ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            )}

            <div className="hint">{d.note}</div>
          </>
        )}
      </div>
    </>
  );
}
