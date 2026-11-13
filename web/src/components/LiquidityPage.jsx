// 杠杆与流动性：两融余额 + 爆仓风险 + 美债收益率
import { useEffect, useState } from 'react';
import NationalEtf from './NationalEtf.jsx';
import { api } from '../lib/api.js';
import { fmtPct, pctCls } from '../lib/format.js';
import LiquidityGuide from './LiquidityGuide.jsx';
import PctTrendChart from './PctTrendChart.jsx';

// 简易 SVG 折线（两融余额 / 美债10Y 趋势复用）
function Sparkline({ points, height = 56, color = 'var(--accent)' }) {
  if (!points || points.length < 2) return <div className="muted" style={{ fontSize: 12 }}>暂无趋势数据</div>;
  const vals = points.map((p) => p[1]);
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const span = max - min || 1;
  const W = 300;
  const H = height;
  const step = W / (points.length - 1);
  const d = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${(i * step).toFixed(1)},${(H - ((p[1] - min) / span) * (H - 6) - 3).toFixed(1)}`).join(' ');
  const area = `${d} L${W},${H} L0,${H} Z`;
  const last = points[points.length - 1];
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} preserveAspectRatio="none" style={{ display: 'block' }}>
      <path d={area} fill={color} opacity="0.10" />
      <path d={d} fill="none" stroke={color} strokeWidth="1.6" />
      <text x={W - 2} y={11} textAnchor="end" fontSize="11" fill="var(--muted)">{last[1]}</text>
    </svg>
  );
}

// 子弹图：当前杠杆水位 vs 定性分区（出清 ≤2.3 / 中性 / 过热 ≥2.8）
// 量程截到 3.2%——2015 的 4.70% 是异常值，压进量程会把三个分区挤成一条线；
// 超出量程的极值用 » 引用标记标出，信息不丢。
function LeverageBullet({ ratio, min, max }) {
  const AXIS_MAX = 3.2;
  const W = 300, H = 60, padL = 32, padR = 40, padT = 6;
  const iw = W - padL - padR;
  const x = (v) => padL + ((Math.min(Math.max(v, min), AXIS_MAX) - min) / (AXIS_MAX - min)) * iw;
  const zones = [
    { from: min, to: 2.3, fill: 'var(--down)', label: '出清' },
    { from: 2.3, to: 2.8, fill: 'var(--muted)', label: '中性' },
    { from: 2.8, to: AXIS_MAX, fill: 'var(--up)', label: '过热' },
  ];
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} style={{ display: 'block' }}>
      {zones.map((z) => (
        <rect key={z.label} x={x(z.from)} y={padT} width={Math.max(0, x(z.to) - x(z.from))} height={14} fill={z.fill} opacity="0.16" />
      ))}
      <rect x={padL} y={padT} width={Math.max(0, x(ratio) - padL)} height={14} fill="var(--accent)" opacity="0.9" rx="2" />
      <line x1={x(ratio)} y1={padT - 2} x2={x(ratio)} y2={padT + 16} stroke="var(--accent)" strokeWidth="1.8" />
      {zones.map((z) => (
        <text key={z.label} x={(x(z.from) + x(z.to)) / 2} y={padT + 27} textAnchor="middle" fontSize="9" fill="var(--muted)">{z.label}</text>
      ))}
      <text x={padL} y={H - 4} fontSize="9" fill="var(--muted)">{min}%</text>
      <text x={x(AXIS_MAX)} y={H - 4} textAnchor="end" fontSize="9" fill="var(--muted)">{AXIS_MAX}%</text>
      {max > AXIS_MAX && <text x={W - 2} y={padT + 11} textAnchor="end" fontSize="9" fill="var(--up)">»{max}%</text>}
      <text x={x(ratio)} y={padT + 45} textAnchor="middle" fontSize="11" fill="var(--accent)">当前 {ratio}%</text>
    </svg>
  );
}

function PctBar({ pct, label }) {
  if (pct == null) return <span className="muted">-</span>;
  const cls = pct >= 90 ? 'up' : pct >= 70 ? 'warn' : pct >= 30 ? '' : 'down';
  return (
    <span className={cls} style={{ fontWeight: 600 }}>
      {pct}%{label ? ` · ${label}` : ''}
    </span>
  );
}

// 强平风险等级：排序权重 + 展示徽章（critical=危险 / high=高 / mid=偏高 / watch=观察 / low=—）
const RISK_ORDER = { critical: 4, high: 3, mid: 2, watch: 1, low: 0 };
const RISK_LABEL = {
  critical: <span className="up bold">危险</span>,
  high: <span className="up">高</span>,
  mid: <span className="warn">偏高</span>,
  watch: <span className="warn">观察</span>,
  low: <span className="muted">—</span>,
};

// 全球流动性一句话结论：偏紧还是正常，直接给对 A 股的含义
function globalVerdict(tsy) {
  if (!tsy) return '';
  const y10 = (tsy.rows || []).find((r) => r.id === 'DGS10');
  const dxy = (tsy.globals || []).find((g) => g.id === 'DTWEXBGS');
  const vix = (tsy.globals || []).find((g) => g.id === 'VIXCLS');
  const fx = (tsy.globals || []).find((g) => g.id === 'DEXCHUS');
  const tight = [];
  if (y10 && y10.pct1y >= 80) tight.push(`美债10Y ${y10.value}% 在近1年 ${y10.pct1y}% 分位`);
  if (dxy && dxy.pct1y >= 85) tight.push(`美元指数近1年 ${dxy.pct1y}% 分位`);
  if (vix && vix.value >= 25) tight.push(`VIX ${vix.value} 触发 risk-off`);
  const ease = [];
  if (fx && fx.pct1y <= 10) ease.push(`人民币处于近1年最强区间（${fx.pct1y}% 分位），外资流出压力有限`);
  if (!tight.length) return '全球流动性无系统性风险：美债、美元、VIX 均在常态区间，按国内情绪周期节奏操作即可。';
  return tight.join(' + ') + ' → 外围流动性偏紧，隔夜利空易被放大，A股竞价别追高、跟涨谨慎。' + (ease.length ? ' 对冲因素：' + ease.join('、') + '。' : '');
}

// ---- 流动性环境分（0-100）：量能 40 + 杠杆 35 + 外围 25，透明计分 ----
// 分高 = 钱在场内且风险小。交易时段外自动回退 T+1 数据，不会变白板。
function liquidityScore({ amountDeltaPct, buyYi, buyVs20dPct, ratio, tsy }) {
  const parts = [];
  // 1) 量能 40：盘中看成交额环比；收盘后看融资买入额较 20 日均（T+1 可得的资金活跃度）
  let volScore; let volNote;
  if (amountDeltaPct != null) {
    volScore = amountDeltaPct >= 5 ? 40 : amountDeltaPct >= 0 ? 32 : amountDeltaPct >= -10 ? 20 : 8;
    volNote = `成交额较昨日同时段 ${amountDeltaPct > 0 ? '+' : ''}${amountDeltaPct.toFixed(1)}%`;
  } else if (buyVs20dPct != null) {
    volScore = buyVs20dPct >= 10 ? 38 : buyVs20dPct >= 0 ? 32 : buyVs20dPct >= -10 ? 20 : 10;
    volNote = `非交易时段·融资买入额 ${buyYi ?? '-'} 亿，较 20 日均 ${buyVs20dPct > 0 ? '+' : ''}${buyVs20dPct}%`;
  } else {
    volScore = 24; volNote = '量能数据缺失，按中性计';
  }
  parts.push({ name: '量能', weight: 40, score: volScore, note: volNote });
  // 2) 杠杆 35：出清区是机会给中高分，过热区是风险给低分
  let levScore; let levNote;
  if (ratio == null) { levScore = 20; levNote = '数据缺失'; }
  else if (ratio <= 2.3) { levScore = 26; levNote = `水位 ${ratio}% 出清区（机会区）`; }
  else if (ratio <= 2.6) { levScore = 35; levNote = `水位 ${ratio}% 中性`; }
  else if (ratio <= 2.8) { levScore = 20; levNote = `水位 ${ratio}% 偏热`; }
  else { levScore = 8; levNote = `水位 ${ratio}% 过热`; }
  parts.push({ name: '杠杆', weight: 35, score: levScore, note: levNote });
  // 3) 外围 25：VIX 为主，强美元小幅扣分
  const vix = (tsy?.globals || []).find((g) => g.id === 'VIXCLS');
  const dxy = (tsy?.globals || []).find((g) => g.id === 'DTWEXBGS');
  let outScore = 25; let outNote = '外围平稳';
  if (vix?.value != null) {
    if (vix.value >= 25) { outScore = 5; outNote = `VIX ${vix.value} 外围risk-off`; }
    else if (vix.value >= 18) { outScore = 14; outNote = `VIX ${vix.value} 偏高`; }
    else if (vix.value < 15) { outNote = `VIX ${vix.value} 风险偏好高`; }
    else { outNote = `VIX ${vix.value} 平稳`; }
  }
  if (dxy?.pct1y != null && dxy.pct1y >= 85 && outScore > 14) {
    outScore = Math.min(outScore, 18);
    outNote += ` · 美元指数 1 年 ${dxy.pct1y}% 分位偏强`;
  }
  parts.push({ name: '外围', weight: 25, score: outScore, note: outNote });
  const total = parts.reduce((a, p) => a + p.score, 0);
  const level = total >= 75 ? { label: '充沛', cls: 'down' }
    : total >= 50 ? { label: '正常', cls: '' }
      : total >= 30 ? { label: '偏紧', cls: 'warn' }
        : { label: '枯竭/高风险', cls: 'up' };
  return { total, level, parts };
}

export default function LiquidityPage({ tick }) {
  const [margin, setMargin] = useState(null);
  const [liq, setLiq] = useState(null);
  const [tsy, setTsy] = useState(null);
  const [archive, setArchive] = useState(null);

  useEffect(() => {
    const load = () => {
      api('margin').then((d) => d && !d.error && setMargin(d)).catch(() => {});
      api('liquidation').then((d) => d && !d.error && setLiq(d)).catch(() => {});
      api('treasury?limit=120').then((d) => d && !d.error && setTsy(d)).catch(() => {});
    };
    // 每日档案：数据日更，5 分钟一拉足够（服务端每 30 分钟才抓一次源）
    const loadArc = () => api('liquidity/archive').then((d) => d && !d.error && setArchive(d)).catch(() => {});
    load();
    loadArc();
    // 这三个都是低频数据（两融 T+1、美债日频），不需要快刷
    const t = setInterval(load, 5 * 60_000);
    const t2 = setInterval(loadArc, 5 * 60_000);
    return () => { clearInterval(t); clearInterval(t2); };
  }, []);

  return (
    <div className="page">
      <h2 className="page-title">杠杆与流动性 · 量能 / 两融 / 爆仓压力 / 全球锚</h2>

      {/* ============ 每日更新状态 + 每日档案 ============ */}
      <div className="panel" style={{ marginBottom: 12 }}>
        <h3>每日更新状态 · 杠杆流动性档案<span className="page-tag">每日自动存档</span></h3>
        {(() => {
          const fr = archive?.freshness;
          const days = archive?.days || [];
          const pending = fr?.pendingNewData;
          return (
            <>
              <div className="liq-fresh">
                <span className={`liq-fresh-dot ${pending ? 'pending' : 'ok'}`} />
                <span>
                  两融数据日期 <b>{fr?.marginDate || margin?.date || '--'}</b>
                  {fr?.marginDate && <span className="muted">（T+1 盘后发布，当日数据当晚更新）</span>}
                </span>
                <span className="muted">美债数据日期 {fr?.treasuryDate || tsy?.rows?.[0]?.date || '--'}</span>
                <span className="muted">档案 {archive?.total ?? 0} 天</span>
                {pending && <span className="warn">源已发布新数据，档案将在下次抓取（30 分钟内）自动补入</span>}
              </div>
              {days.length > 0 ? (
                <table className="tbl compact" style={{ marginTop: 8 }}>
                  <thead><tr><th>两融数据日</th><th>融资余额</th><th>较上日</th><th>杠杆水位</th><th>历史分位</th><th>爆仓评分</th><th>美债10Y</th><th>10Y-2Y</th><th>VIX</th></tr></thead>
                  <tbody>
                    {days.slice().reverse().slice(0, 15).map((d, i, arr) => {
                      const prev = arr[i + 1];
                      const dBal = prev && d.balanceYi != null && prev.balanceYi != null ? d.balanceYi - prev.balanceYi : null;
                      return (
                        <tr key={d.marginDate} className={i === 0 ? 'row-today' : ''}>
                          <td className="name">{d.marginDate}{i === 0 && <em className="label lab-hot" style={{ marginLeft: 4 }}>最新</em>}</td>
                          <td className="bold">{d.balanceWanYi ?? '-'} 万亿</td>
                          <td className={dBal > 0 ? 'up' : dBal < 0 ? 'down' : 'muted'}>
                            {dBal != null ? (dBal > 0 ? '+' : '') + dBal + ' 亿' : '-'}
                          </td>
                          <td className={d.ratio >= 2.8 ? 'up' : d.ratio >= 2.6 ? 'warn' : ''}>{d.ratio ?? '-'}%</td>
                          <td className="muted">{d.pctAll ?? '-'}%</td>
                          <td className={d.liqScore >= 70 ? 'up' : d.liqScore >= 45 ? 'warn' : ''}>{d.liqScore ?? '-'}</td>
                          <td>{d.tsy?.['美债10Y']?.value ?? '-'}%</td>
                          <td className={d.spread < 0 ? 'up' : ''}>{d.spread ?? '-'}</td>
                          <td className="muted">{d.globals?.VIX?.value ?? '-'}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              ) : (
                <div className="empty" style={{ marginTop: 6 }}>档案建立中——服务端每 30 分钟抓取一次源，两融发布新数据日自动追加（今天盘后即可看到首条）</div>
              )}
              <div className="hint" style={{ marginTop: 6 }}>
                更新规律：两融 T+1 盘后发布（当日余额当晚可查）· 美债 FRED 日频滞后约 1 天 · 美元指数周更。
                档案按「两融数据日期」逐日追加，同一天不重复；「较上日」= 融资余额日变化，连续下降即去杠杆进行中。
              </div>
            </>
          );
        })()}
      </div>

      {/* ============ 核心指标 KPI 带 ============ */}
      <div className="panel" style={{ marginBottom: 12 }}>
        <h3>
          核心指标一览
          <span className="page-tag">2 秒扫完</span>
        </h3>
        {(() => {
          const pctTrend = margin?.extremes?.ratioPctTrend || [];
          const lastPct = pctTrend.length ? pctTrend[pctTrend.length - 1][1] : null;
          const vix = (tsy?.globals || []).find((g) => g.id === 'VIXCLS');
          const dxy = (tsy?.globals || []).find((g) => g.id === 'DTWEXBGS');
          const amt = tick?.amount2m || tick?.prevAmount || 0;
          const levCls = margin?.ratio >= 2.8 ? 'up' : margin?.ratio >= 2.6 ? 'warn' : '';
          const kpis = [
            { k: '两市成交额', v: amt ? (amt / 1e12).toFixed(2) : '-', u: '万亿', n: tick?.amount2m ? '今日盘中' : '上一完整交易日', cls: '' },
            { k: '融资余额', v: margin?.balanceWanYi ?? '-', u: '万亿', n: margin?.date || '--', cls: '' },
            { k: '杠杆水位', v: margin?.ratio ?? '-', u: '%', n: `历史分位 ${margin?.pctAll ?? '--'}%`, cls: levCls },
            { k: '每日百分位', v: lastPct ?? '-', u: '%', n: '2015 至今全历史', cls: lastPct >= 80 ? 'warn' : lastPct <= 20 ? 'down' : '' },
            { k: '距历史顶', v: margin?.extremes?.distToTop?.pct ?? '-', u: '%', n: `还差 ${margin?.extremes?.distToTop?.yi?.toLocaleString() ?? '--'} 亿`, cls: 'down' },
            { k: 'VIX 恐慌指数', v: vix?.value ?? '-', u: '', n: `${vix?.change != null ? (vix.change > 0 ? '+' : '') + vix.change : '--'} · 美元指数 ${dxy?.pct1y ?? '--'}% 分位`, cls: vix?.value >= 25 ? 'up' : vix?.value >= 18 ? 'warn' : '' },
          ];
          return (
            <div className="kpi-strip">
              {kpis.map((t) => (
                <div className="kpi" key={t.k}>
                  <div className="kpi-k">{t.k}</div>
                  <div className={`kpi-v ${t.cls}`}>{t.v}{t.u && <span className="kpi-u">{t.u}</span>}</div>
                  <div className="kpi-n">{t.n}</div>
                </div>
              ))}
            </div>
          );
        })()}
      </div>

      {/* ============ 流动性总览（先看这里） ============ */}
      <div className="panel" style={{ marginBottom: 12, borderColor: 'var(--accent)' }}>
        <h3>
          流动性总览
          <span className="page-tag">先看这里 · 综合评分</span>
        </h3>
        {(() => {
          const sc = liquidityScore({
            amountDeltaPct: tick?.amountDeltaPct,
            buyYi: margin?.buyYi,
            buyVs20dPct: margin?.buyVs20dPct,
            ratio: margin?.ratio,
            tsy,
          });
          const weak = sc.parts.filter((p) => p.score / p.weight < 0.6).map((p) => p.name);
          const conclusion = sc.total >= 75
            ? '流动性充沛：量能、杠杆、外围均无预警，按情绪周期节奏正常操作。'
            : sc.total >= 50
              ? weak.length
                ? `流动性正常，但 ${weak.join('、')} 偏弱——对应方向控制仓位、不追高。`
                : '流动性正常：无系统性风险，按情绪周期节奏操作。'
              : sc.total >= 30
                ? `流动性偏紧（${weak.join('、')}）：降低仓位，只做低吸，等信号修复。`
                : `流动性枯竭/高风险（${weak.join('、')}）：观望或极小仓，等出清信号。`;
          return (
            <>
              <div className="cards">
                <div className="card">
                  <div className="k">流动性环境分</div>
                  <div className={`v ${sc.level.cls}`}>
                    {sc.total}
                    <small className="muted" style={{ fontSize: 13 }}> / 100</small>
                  </div>
                  <div className="note">量能 40 + 杠杆 35 + 外围 25 · 分高 = 钱在场内且风险小</div>
                </div>
                <div className="card wide-card">
                  <div className="k">评分构成</div>
                  <div className="env-parts">
                    {sc.parts.map((p) => (
                      <div className="env-part" key={p.name}>
                        <div className="env-part-head">
                          <span>{p.name}</span>
                          <span className="muted">{p.score}/{p.weight}</span>
                        </div>
                        <div className="bar-track slim">
                          <div className="bar-fill" style={{ width: `${(p.score / p.weight) * 100}%` }} />
                        </div>
                        <div className="muted" style={{ fontSize: 11 }}>{p.note}</div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
              <div className="hint" style={{ marginTop: 8, fontSize: 13 }}>{conclusion}</div>
              <div className="hint">
                口径：量能盘中看成交额环比、收盘后看融资买入额较 20 日均；杠杆看出清区（≤2.3%）给机会分、过热（≥2.8%）扣风险分；外围看 VIX 与美元指数分位。交易时段外自动用 T+1 数据，不会变白板。
              </div>
            </>
          );
        })()}
      </div>

      {/* ============ 距历史极值 ============ */}
      <div className="panel" style={{ marginBottom: 12 }}>
        <h3>
          距历史极值还有多远
          <span className="page-tag">抄底 / 逃顶刻度</span>
        </h3>
        {!margin?.extremes ? (
          <div className="empty">极值计算中（基于 2015 至今全量两融历史，首次加载需几秒）…</div>
        ) : (
          <>
            <div className="cards">
              <div className="card">
                <div className="k">当前位置（2015 至今水位区间）</div>
                <div className="v">
                  {margin.extremes.ratioPosition}
                  <small className="muted" style={{ fontSize: 13 }}> %</small>
                </div>
                <div className="note">0% = 历史底 {margin.extremes.ratioMin.value}% · 100% = 历史顶 {margin.extremes.ratioMax.value}%</div>
              </div>
              <div className="card">
                <div className="k">距历史顶</div>
                <div className="v down">
                  {margin.extremes.distToTop.pct}
                  <small className="muted" style={{ fontSize: 13 }}> %</small>
                </div>
                <div className="note">
                  还差 {margin.extremes.distToTop.yi.toLocaleString()} 亿 · 水位差 {margin.extremes.distToTop.pp} pp
                </div>
                <div className="note">
                  顶 {margin.extremes.balanceMax.date}：{margin.extremes.balanceMax.yi.toLocaleString()} 亿（水位 {margin.extremes.ratioMax.value}%）
                </div>
              </div>
              <div className="card">
                <div className="k">距历史底</div>
                <div className="v up">
                  +{margin.extremes.distToBottom.pct}
                  <small className="muted" style={{ fontSize: 13 }}> %</small>
                </div>
                <div className="note">
                  高出 {margin.extremes.distToBottom.yi.toLocaleString()} 亿 · 水位差 {margin.extremes.distToBottom.pp} pp
                </div>
                <div className="note">
                  底 {margin.extremes.balanceMin.date}：{margin.extremes.balanceMin.yi.toLocaleString()} 亿（水位 {margin.extremes.ratioMin.value}%）
                </div>
              </div>
            </div>
            <div style={{ marginTop: 10 }}>
              <div className="muted" style={{ fontSize: 12, marginBottom: 4 }}>杠杆水位刻度（分区：出清 / 中性 / 过热）</div>
              <LeverageBullet ratio={margin.ratio} min={margin.extremes.ratioMin.value} max={margin.extremes.ratioMax.value} />
            </div>
            <div style={{ marginTop: 12 }}>
              <div className="muted" style={{ fontSize: 12, marginBottom: 4 }}>
                每日百分位走势（{margin.extremes.ratioPctTrend?.length || 0} 个交易日 · {margin.extremes.windowStart} ~ {margin.extremes.windowEnd}）
                ——每一天的杠杆水位在当时全部历史中的百分位
              </div>
              <PctTrendChart points={margin.extremes.ratioPctTrend} />
            </div>
            <div className="hint" style={{ marginTop: 6 }}>
              怎么看：曲线越高说明当天杠杆水平越接近历史高位。跌进绿色出清区（20% 以下）就是抄底观察期——2019-02、2024-02、2024-09、2025-04 几轮大底都落在 0~35% 区间；冲进红色高位区（80% 以上）则防多杀多。当前 {margin.extremes.ratioPctTrend?.[margin.extremes.ratioPctTrend.length - 1]?.[1]}%。
            </div>
            <div className="hint" style={{ marginTop: 8 }}>
              {/* 判读口径：绝对水位对照「近年底部线 2.2%~2.3%」（2019 底是极端值、2024 底才是近年常态底），
                  历史极值距离只作刻度参考，不单独作为出手依据 */}
              {margin.extremes.distToTop.pp <= 0.5
                ? '距历史顶不到 0.5 个百分点：高位区，杠杆资金充裕，防多杀多，不追高。'
                : margin.ratio <= 2.3
                  ? `绝对水位 ${margin.ratio}% 已进入近年底部区（2.2%~2.3%），距 2019 历史底仅 ${margin.extremes.distToBottom.pp} pp：若同时出现「净买入降幅收敛 + 地量后爆量」，就是抄底观察信号。`
                  : `区间中段：绝对水位 ${margin.ratio}%，未进近年底部区（2.2%~2.3%）；历史刻度上距 2019 底 ${margin.extremes.distToBottom.pp} pp、距 2015 顶 ${margin.extremes.distToTop.pp} pp；距 2026-06 顶已回撤 ${Math.abs(margin.drawdownPct ?? 0)}%，去杠杆${(margin.drawdownPct ?? 0) <= -15 ? '已较深' : '进行中'}。`}
            </div>
          </>
        )}
      </div>

      {/* ============ 爆仓风险 ============ */}
      <div className="panel" style={{ marginBottom: 12 }}>
        <h3>
          融资盘强平压力
          <span className="page-tag">市场层面 · 非具体机构</span>
        </h3>
        {!liq ? <div className="empty">加载中…</div> : (
          <>
            <div className="cards">
              <div className="card">
                <div className="k">爆仓压力评分</div>
                <div className={`v ${liq.level?.cls || ''}`}>{liq.score}<small className="muted" style={{ fontSize: 13 }}> / 100</small></div>
                <div className="note">{liq.level?.label}</div>
              </div>
              <div className="card">
                <div className="k">因子1 杠杆水位百分位</div>
                <div className="v"><PctBar pct={liq.factors?.leveragePct} /></div>
                <div className="note">基于近 {liq.factors?.leverageSamples} 个交易日 · 权重 50</div>
              </div>
              <div className="card">
                <div className="k">因子2 融资重仓股强平信号</div>
                <div className="v">
                  {liq.factors?.heavyAvgPct != null
                    ? <span className={pctCls(liq.factors.heavyAvgPct)}>均幅 {liq.factors.heavyAvgPct}%</span>
                    : <span>偿还/买入比 {liq.factors?.heavyAvgRepayRatio ?? '-'}</span>}
                </div>
                <div className="note">
                  {liq.factors?.heavyAvgRepayRatio != null && liq.factors?.heavyAvgPct == null
                    ? `偿还/买入比 ${liq.factors.heavyAvgRepayRatio} = 还款是借新钱的 ${liq.factors.heavyAvgRepayRatio} 倍 · `
                    : ''}
                  {liq.factors?.forcedOutCount ? `${liq.factors.forcedOutCount} 只偿还比>1.5 · ` : ''}权重 30
                </div>
              </div>
              <div className="card">
                <div className="k">因子3 去杠杆速度</div>
                <div className={`v ${(liq.factors?.balanceChg5d ?? 0) < 0 ? 'down' : 'up'}`}>
                  {liq.factors?.balanceChg5d != null ? `${liq.factors.balanceChg5d}%` : '-'}
                </div>
                <div className="note">融资余额 5 日变化 · 权重 20</div>
              </div>
            </div>

            <div className="panel" style={{ background: 'var(--panel2)', marginTop: 10 }}>
              <h3>对投资的影响</h3>
              <ul className="tp-risk">
                {(liq.impacts || []).map((t, i) => <li key={i}>{t}</li>)}
              </ul>
            </div>

            {liq.heavyStocks?.length > 0 && (
              <>
                <div className="muted" style={{ fontSize: 12, marginTop: 10 }}>
                  融资重仓股 Top {liq.heavyStocks.length} · 按危险度排序。压力 = 高杠杆筹码 + 当日跌幅 + 偿还/买入比综合判定；
                  非交易时段用偿还比推导（≥2 = 还款是借新钱的 2 倍，通常对应被动强平或集中撤杠杆）。
                </div>
                <table className="tbl compact" style={{ marginTop: 6 }}>
                  <thead><tr><th>名称</th><th>压力</th><th>融资余额</th><th>占流通比</th><th>偿还/买入比</th><th>净买入</th><th>当日涨跌</th></tr></thead>
                  <tbody>
                    {[...liq.heavyStocks]
                      .sort((a, b) => (RISK_ORDER[b.riskLevel] ?? 0) - (RISK_ORDER[a.riskLevel] ?? 0) || (b.repayRatio ?? 0) - (a.repayRatio ?? 0))
                      .map((h) => (
                        <tr key={h.code} className={h.riskLevel === 'critical' ? 'row-today' : ''}>
                          <td className="name">{h.name}<small>{h.code}</small></td>
                          <td>{RISK_LABEL[h.riskLevel] || RISK_LABEL.low}</td>
                          <td>{h.marginYi} 亿</td>
                          <td className={h.ratio >= 5 ? 'warn' : ''}>{h.ratio}%</td>
                          <td className={(h.repayRatio ?? 0) >= 1.5 ? 'up' : ''}>{h.repayRatio ?? '-'}</td>
                          <td className={h.netYi >= 0 ? 'up' : 'down'}>{h.netYi != null ? `${h.netYi} 亿` : '-'}</td>
                          <td className={pctCls(h.pct)}>{h.pct != null ? fmtPct(h.pct) : '-'}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </>
            )}
            <div className="hint" style={{ marginTop: 8 }}>
              {liq.note}
              <br />
              <span className="muted">
                两融明细数据日期 {liq.marginDate}（东财 T+1，非交易时段自动回退到最近有数据的一天）；行情来源 {liq.quoteSource}。
                占流通比 ≥5% 视为高杠杆筹码。维持担保比例因券商与客户而异，此处用 130% 经验值做定性判断。
              </span>
            </div>
          </>
        )}
      </div>

      {/* ============ 市场量能 ============ */}
      <div className="panel" style={{ marginBottom: 12 }}>
        <h3>
          市场量能（两市成交额）
          <span className="page-tag">超短第一变量</span>
        </h3>
        <div className="cards">
          <div className="card">
            <div className="k">{tick?.amount2m ? '两市成交额（今日盘中）' : '两市成交额（上一完整交易日）'}</div>
            <div className="v">
              {((tick?.amount2m || tick?.prevAmount) / 1e12).toFixed(2)}
              <small className="muted" style={{ fontSize: 13 }}> 万亿</small>
            </div>
            <div className="note">
              {tick?.amount2m
                ? `${tick.tradingDay || '--'} · ${tick.phase || ''}`
                : tick?.prevAmount
                  ? '收盘后数据 · 盘前准备的量能基准'
                  : '等待数据'}
            </div>
          </div>
          <div className="card">
            <div className="k">较昨日同时段</div>
            <div className={`v ${(tick?.amountDeltaPct ?? 0) >= 0 ? 'up' : 'down'}`}>
              {tick?.amountDeltaPct != null ? `${tick.amountDeltaPct > 0 ? '+' : ''}${tick.amountDeltaPct.toFixed(1)}%` : '-'}
            </div>
            <div className="note">
              {tick?.amountDeltaPct == null
                ? '昨日基准生成中'
                : tick.amountDeltaPct >= 5 ? '明显放量，可跟随'
                  : tick.amountDeltaPct >= 0 ? '量能平稳'
                    : tick.amountDeltaPct >= -10 ? '缩量，降低预期'
                      : '大幅缩量，观望为主'}
            </div>
          </div>
          <div className="card">
            <div className="k">预测全天成交额</div>
            <div className="v">
              {tick?.amountForecast ? (tick.amountForecast / 1e12).toFixed(2) : '-'}
              <small className="muted" style={{ fontSize: 13 }}> 万亿</small>
            </div>
            <div className="note">按已走时长线性外推 · 仅盘中有效</div>
          </div>
          <div className="card">
            <div className="k">较 20 日均额</div>
            <div className={`v ${(tick?.amountVsAvg20 ?? 0) >= 0 ? 'up' : 'down'}`}>
              {tick?.amountVsAvg20 != null ? `${tick.amountVsAvg20 > 0 ? '+' : ''}${tick.amountVsAvg20}%` : '-'}
            </div>
            <div className="note">
              {tick?.amountAvg20 ? `20 日均 ${(tick.amountAvg20 / 1e12).toFixed(2)} 万亿 · 历史 ${tick.amountAvgSamples} 日` : '历史积累中（每交易日落盘）'}
            </div>
          </div>
          <div className="card">
            <div className="k">融资买入额（上一交易日）</div>
            <div className="v">
              {margin?.buyYi != null ? margin.buyYi.toLocaleString() : '-'}
              <small className="muted" style={{ fontSize: 13 }}> 亿</small>
            </div>
            <div className="note">
              5日累计 {margin?.buy5dYi != null ? margin.buy5dYi.toLocaleString() : '-'} 亿 · 偿还/买入比 {margin?.buyRepayRatio ?? '-'}
            </div>
          </div>
        </div>
        <div className="hint" style={{ marginTop: 8, fontSize: 13 }}>
          {(() => {
            const v = tick?.amountVsAvg20;
            const d = tick?.amountDeltaPct;
            const ref = v != null ? v : d;
            if (ref == null) return '量能评价：暂无基准（非交易时段或历史未积累），参考上一完整交易日成交额即可。';
            if (ref >= 20) return '量能评价：显著放量——资金进场，上攻可跟随，注意天量后的分歧。';
            if (ref >= 5) return '量能评价：温和放量——正常偏强，按节奏做。';
            if (ref >= -5) return '量能评价：量能平稳——无系统性风险。';
            if (ref >= -15) return '量能评价：缩量——降低预期，反弹慎追，只做确定性。';
            return '量能评价：大幅缩量——地量特征，观望为主或极小仓，等地量后的变盘。';
          })()}
        </div>
        <div className="hint">
          量能是超短线的第一变量：放量上攻可跟随、缩量反弹慎追；融资买入额为东财 T+1 数据，衡量杠杆资金是否还在场内（偿还/买入比大于 1 = 还款多于新借）。
        </div>
      </div>

      {/* ============ 两融余额 ============ */}
      <div className="panel" style={{ marginBottom: 12 }}>
        <h3>
          两融余额（融资融券）
          <span className="page-tag">杠杆水位</span>
        </h3>
        {!margin ? <div className="empty">加载中…</div> : (
          <>
            <div className="cards">
              <div className="card">
                <div className="k">融资余额</div>
                <div className="v">{margin.balanceWanYi}<small className="muted" style={{ fontSize: 13 }}> 万亿</small></div>
                <div className="note">{margin.date} · 流通市值 {margin.floatCapWanYi} 万亿</div>
              </div>
              <div className="card">
                <div className="k">杠杆水位（融资余额/流通市值）</div>
                <div className="v">{margin.ratio}<small className="muted" style={{ fontSize: 13 }}> %</small></div>
                <div className="note">
                  历史百分位 <PctBar pct={margin.pctAll} label={margin.level?.label} />
                </div>
              </div>
              <div className="card">
                <div className="k">融资净买入</div>
                <div className={`v ${margin.netBuy >= 0 ? 'up' : 'down'}`}>{margin.netBuyYi}<small className="muted" style={{ fontSize: 13 }}> 亿</small></div>
                <div className="note">连续净流出 {margin.negStreak} 日</div>
              </div>
              <div className="card">
                <div className="k">融资余额 5 日变化</div>
                <div className={`v ${margin.chg5d >= 0 ? 'up' : 'down'}`}>{margin.chg5d != null ? `${margin.chg5d > 0 ? '+' : ''}${margin.chg5d}%` : '-'}</div>
                <div className="note">负值=去杠杆进行中</div>
              </div>
            </div>
            <div style={{ marginTop: 10 }}>
              <div className="muted" style={{ fontSize: 12, marginBottom: 4 }}>融资余额趋势（近 {margin.trend?.length || 0} 个交易日，单位 亿元）</div>
              <Sparkline points={margin.trend} />
            </div>
            <div className="cards" style={{ marginTop: 10 }}>
              <div className="card">
                <div className="k">两融余额总额</div>
                <div className="v">
                  {margin.totalYi != null ? margin.totalYi.toLocaleString() : '-'}
                  <small className="muted" style={{ fontSize: 13 }}> 亿</small>
                </div>
                <div className="note">融资 + 融券 · {margin.date}</div>
              </div>
              <div className="card">
                <div className="k">融券余额（做空水位）</div>
                <div className="v">
                  {margin.shortBalYi != null ? margin.shortBalYi.toLocaleString() : '-'}
                  <small className="muted" style={{ fontSize: 13 }}> 亿</small>
                </div>
                <div className="note">占两融总额 {margin.shortBalPct ?? '-'}%</div>
              </div>
              <div className="card">
                <div className="k">净买入多日累计</div>
                <div className="note" style={{ marginTop: 4, lineHeight: 1.8 }}>
                  3日 <span className={(margin.netBuy3dYi ?? 0) >= 0 ? 'up' : 'down'}>{margin.netBuy3dYi ?? '-'}</span> 亿<br />
                  5日 <span className={(margin.netBuy5dYi ?? 0) >= 0 ? 'up' : 'down'}>{margin.netBuy5dYi ?? '-'}</span> 亿<br />
                  10日 <span className={(margin.netBuy10dYi ?? 0) >= 0 ? 'up' : 'down'}>{margin.netBuy10dYi ?? '-'}</span> 亿
                </div>
                <div className="note">持续为负 = 杠杆资金撤离</div>
              </div>
            </div>
            <div style={{ marginTop: 10 }}>
              <div className="muted" style={{ fontSize: 12, marginBottom: 4 }}>
                融资买入额趋势（近 {margin.buyTrend?.length || 0} 个交易日，单位 亿元）——杠杆资金活跃度
              </div>
              <Sparkline points={margin.buyTrend} />
            </div>
            <div className="hint" style={{ marginTop: 8 }}>{margin.note}</div>
          </>
        )}
      </div>

      {/* ============ 全球流动性锚 ============ */}
      <div className="panel" style={{ marginBottom: 12 }}>
        <h3>
          全球流动性锚（美债 / 汇率 / VIX / 美元）
          <span className="page-tag">外围环境</span>
        </h3>
        {!tsy ? <div className="empty">加载中…</div> : (
          <>
            {/* 结论行：这一屏的中心思想，先给判断再给数据 */}
            <div className="hint" style={{ fontSize: 13, marginTop: 0 }}>{globalVerdict(tsy)}</div>

            {/* 全球三指标解读卡：值 + 语境 + 一句影响（影响文案服务端维护） */}
            {tsy.globals?.length > 0 && (
              <div className="cards" style={{ marginTop: 8 }}>
                {tsy.globals.map((g) => (
                  <div className="card" key={g.id}>
                    <div className="k">{g.name}</div>
                    <div className={`v ${g.id === 'VIXCLS' && g.value >= 25 ? 'up' : ''}`}>{g.value}</div>
                    <div className="note">
                      日变动 <span className={(g.change ?? 0) >= 0 ? 'up' : 'down'}>
                        {g.change != null ? `${g.change > 0 ? '+' : ''}${g.change}` : '-'}
                      </span>
                      {g.pct1y != null ? ` · 近1年 ${g.pct1y}% 分位` : ''}
                    </div>
                    <div className="note">{g.note}</div>
                  </div>
                ))}
              </div>
            )}

            {/* 美债明细表：瘦身为 6 列（近3年/全历史对决策增量小，挪到 note） */}
            <div className="muted" style={{ fontSize: 12, margin: '10px 0 4px' }}>美债收益率明细（全球风险定价之锚）</div>
            <table className="tbl compact">
              <thead><tr><th>品种</th><th>最新</th><th>日变动</th><th>近1年</th><th>近10年</th><th>位置</th></tr></thead>
              <tbody>
                {(tsy.rows || []).map((r) => (
                  <tr key={r.id}>
                    <td className="name">{r.short}<small>{r.date}</small></td>
                    <td className="bold">{r.value}%</td>
                    <td className={r.change >= 0 ? 'up' : 'down'}>{r.change != null ? `${r.change > 0 ? '+' : ''}${r.change}` : '-'}</td>
                    <td><PctBar pct={r.pct1y} /></td>
                    <td><PctBar pct={r.pct10y} /></td>
                    <td className={r.level?.cls}>{r.level?.label}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            {/* 期限利差：内联一行，不再嵌套面板占一整块 */}
            {tsy.spread && (
              <div className="hint" style={{ marginTop: 8 }}>
                期限利差 10Y−2Y = <span className={tsy.spread.inverted ? 'up' : ''} style={{ fontWeight: 700 }}>{tsy.spread.value > 0 ? '+' : ''}{tsy.spread.value}</span>（{tsy.spread.label} · 全历史 {tsy.spread.pctAll}% 分位）：{tsy.spread.note}。
              </div>
            )}

            {/* 走势 */}
            <div style={{ marginTop: 10 }}>
              <div className="muted" style={{ fontSize: 12, marginBottom: 4 }}>美债10Y 走势（近 {tsy.rows?.[0]?.trend?.length || 0} 个交易日）</div>
              <Sparkline points={tsy.rows?.[0]?.trend} color="var(--up)" />
            </div>

            {tsy.pctTrend && (
              <div style={{ marginTop: 12 }}>
                <div className="muted" style={{ fontSize: 12, marginBottom: 4 }}>
                  美债10Y 每日百分位走势（{tsy.pctTrend.points.length} 个交易日 · {tsy.pctTrend.windowStart} ~ {tsy.pctTrend.windowEnd}）
                  ——每一天的收益率在 {tsy.pctTrend.refStart} 至今全历史（{tsy.pctTrend.refSamples.toLocaleString()} 日）中的百分位
                </div>
                <PctTrendChart points={tsy.pctTrend.points} />
                <div className="hint" style={{ marginTop: 6 }}>
                  怎么看：曲线越高说明当天收益率越接近历史高位。2020-08 零利率时代是 0%，2008 危机约 10%，2023 的 5% 时代约 46%——当前 {tsy.pctTrend.points[tsy.pctTrend.points.length - 1]?.[1]}%。高位（80% 以上）压制全球成长股估值，低位（20% 以下）对应流动性宽松周期。
                </div>
              </div>
            )}

            <div className="hint" style={{ marginTop: 8 }}>
              {tsy.note}
              <br />
              <span className="muted">
                为什么看百分位而不是绝对值：4.5% 在 2023 年是高位、在 2007 年是低位，脱离历史分布单看数字会误判。
              </span>
            </div>
          </>
        )}

        {/* ============ 使用指南（默认折叠） ============ */}
        {/* ============ 国家队ETF托底信号 ============ */}
        <NationalEtf />

        <LiquidityGuide margin={margin} />
      </div>
    </div>
  );
}
