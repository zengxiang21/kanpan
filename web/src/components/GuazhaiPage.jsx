// 股债交汇 × 股债性价比（ERP / FED 模型 + 中证全指股债交汇双视图，支持自动更新与手动强制刷新）
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import echarts from '../lib/echarts.js';
import { api, CLOUD } from '../lib/api.js';

const EQ_OPTIONS = [
  { key: '000985', label: '中证全指', badge: '全A推荐' },
  { key: '000300', label: '沪深300', badge: '大盘' },
  { key: '000905', label: '中证500', badge: '中盘' },
];

const WIN_OPTIONS = [
  { key: '5y', label: '近5年', weeks: 260 },
  { key: '10y', label: '近10年', weeks: 520 },
  { key: 'all', label: '全历史', weeks: 9999 },
];

function fmt(v, digits = 2) {
  if (v == null || !Number.isFinite(Number(v))) return '—';
  return Number(v).toFixed(digits);
}
function pctTxt(v, digits = 1) {
  if (v == null || !Number.isFinite(Number(v))) return '—';
  const n = Number(v);
  return `${n > 0 ? '+' : ''}${n.toFixed(digits)}%`;
}
function fmtClock(ts) {
  if (!ts) return '—';
  try { return new Date(ts).toLocaleTimeString('zh-CN', { hour12: false }); } catch { return '—'; }
}

// ---------- 视图 A 图表：ECharts ERP 股债性价比双轴大图 ----------
function ErpChart({ erp, eqName, winKey, focusDate }) {
  const ref = useRef(null);
  const instRef = useRef(null);

  const sliced = useMemo(() => {
    const all = erp?.series || [];
    const opt = WIN_OPTIONS.find((w) => w.key === winKey) || WIN_OPTIONS[1];
    return opt.weeks >= all.length ? all : all.slice(-opt.weeks);
  }, [erp, winKey]);

  const winStat = useMemo(() => {
    if (!sliced.length) return { mean: 0, std: 1 };
    const vals = sliced.map((r) => r[1]);
    const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
    const std = Math.sqrt(vals.reduce((s, x) => s + (x - mean) ** 2, 0) / vals.length);
    return { mean: +mean.toFixed(2), std: +std.toFixed(2) };
  }, [sliced]);

  useEffect(() => {
    if (!ref.current || sliced.length < 10) return;
    if (!instRef.current) instRef.current = echarts.init(ref.current);
    const chart = instRef.current;

    const dates = sliced.map((r) => r[0]);
    const erps = sliced.map((r) => r[1]);
    const closes = sliced.map((r) => r[2]);
    const { mean, std } = winStat;
    const p1 = +(mean + std).toFixed(2);
    const p2 = +(mean + 2 * std).toFixed(2);
    const m1 = +(mean - std).toFixed(2);
    const erpMin = Math.min(...erps, m1 - 0.3);
    const erpMax = Math.max(...erps, p2 + 0.3);

    // 将历史击球信号映射到最近的周采样日期
    const sigMarks = (erp?.signals || [])
      .filter((s) => s.date >= dates[0])
      .map((s) => {
        let idx = dates.findIndex((dt) => dt >= s.date);
        if (idx < 0) idx = dates.length - 1;
        return {
          name: s.date,
          coord: [dates[idx], erps[idx]],
          value: `${s.erp}%`,
          symbolSize: focusDate === s.date ? 13 : 8,
          itemStyle: { color: focusDate === s.date ? '#fff' : '#ff5252', borderColor: '#ff5252', borderWidth: 2 },
        };
      });

    chart.setOption({
      animationDuration: 350,
      grid: { left: 46, right: 50, top: 34, bottom: 52 },
      tooltip: {
        trigger: 'axis',
        confine: true,
        backgroundColor: 'rgba(13,17,23,0.95)',
        borderColor: '#30363d',
        textStyle: { color: '#e6edf3', fontSize: 11.5 },
        formatter: (params) => {
          const i = params?.[0]?.dataIndex;
          if (i == null || !sliced[i]) return '';
          const [dt, eVal, cl, pe, y10, ratio] = sliced[i];
          const z = std > 0 ? ((eVal - mean) / std).toFixed(2) : '—';
          return [
            `<div style="font-weight:700;margin-bottom:3px">${dt}</div>`,
            `<div>ERP 股债利差：<b style="color:#58a6ff">${eVal.toFixed(2)}%</b>（${Number(z) >= 0 ? '+' : ''}${z}σ）</div>`,
            `<div>${eqName}：<b style="color:#f0f6fc">${cl}</b>（PE ${pe} · E/P ${(100 / pe).toFixed(2)}%）</div>`,
            `<div>10Y 国债：<b style="color:#a371f7">${y10.toFixed(2)}%</b> · 股债收益比 <b>${ratio}x</b></div>`,
          ].join('');
        },
      },
      legend: {
        top: 2,
        left: 6,
        textStyle: { color: '#8b949e', fontSize: 11 },
        itemWidth: 14,
        data: ['ERP 股债利差(%)', `${eqName}点位`],
      },
      dataZoom: [
        { type: 'inside', xAxisIndex: 0 },
        {
          type: 'slider', xAxisIndex: 0, height: 18, bottom: 6,
          borderColor: '#30363d', backgroundColor: 'rgba(255,255,255,0.03)',
          fillerColor: 'rgba(88,166,255,0.16)', handleSize: '85%',
          textStyle: { color: '#8b949e', fontSize: 10 },
        },
      ],
      xAxis: {
        type: 'category',
        data: dates,
        axisLine: { lineStyle: { color: '#30363d' } },
        axisLabel: { color: '#8b949e', fontSize: 10, formatter: (v) => v.slice(0, 7) },
      },
      yAxis: [
        {
          type: 'value',
          name: 'ERP(%)',
          nameTextStyle: { color: '#58a6ff', fontSize: 10 },
          min: +erpMin.toFixed(1),
          max: +erpMax.toFixed(1),
          splitLine: { lineStyle: { color: '#21262d' } },
          axisLabel: { color: '#8b949e', fontSize: 10, formatter: '{value}%' },
        },
        {
          type: 'value',
          name: eqName,
          nameTextStyle: { color: '#8b949e', fontSize: 10 },
          scale: true,
          splitLine: { show: false },
          axisLabel: { color: '#8b949e', fontSize: 10 },
        },
      ],
      series: [
        {
          name: 'ERP 股债利差(%)',
          type: 'line',
          yAxisIndex: 0,
          data: erps,
          showSymbol: false,
          lineStyle: { width: 2, color: '#58a6ff' },
          itemStyle: { color: '#58a6ff' },
          areaStyle: {
            color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
              { offset: 0, color: 'rgba(88,166,255,0.22)' },
              { offset: 1, color: 'rgba(88,166,255,0.01)' },
            ]),
          },
          markArea: {
            silent: true,
            data: [
              [{ yAxis: p1, itemStyle: { color: 'rgba(255, 82, 82, 0.08)' } }, { yAxis: erpMax }],
              [{ yAxis: erpMin, itemStyle: { color: 'rgba(46, 204, 143, 0.08)' } }, { yAxis: m1 }],
            ],
          },
          markLine: {
            silent: true,
            symbol: 'none',
            label: { fontSize: 9.5, position: 'insideEndTop' },
            data: [
              { yAxis: p2, lineStyle: { color: '#ff5252', type: 'dashed', width: 1 }, label: { formatter: `+2σ (${p2}%)`, color: '#ff7b72' } },
              { yAxis: p1, lineStyle: { color: '#f0883e', type: 'dashed', width: 1 }, label: { formatter: `+1σ 机会线 (${p1}%)`, color: '#f0883e' } },
              { yAxis: mean, lineStyle: { color: '#8b949e', type: 'dotted', width: 1 }, label: { formatter: `均值 (${mean}%)`, color: '#8b949e' } },
              { yAxis: m1, lineStyle: { color: '#2ecc8f', type: 'dashed', width: 1 }, label: { formatter: `-1σ 防守线 (${m1}%)`, color: '#3fb950' } },
            ],
          },
          markPoint: {
            data: sigMarks,
            label: { show: false },
          },
        },
        {
          name: `${eqName}点位`,
          type: 'line',
          yAxisIndex: 1,
          data: closes,
          showSymbol: false,
          lineStyle: { width: 1.35, color: 'rgba(230, 237, 243, 0.72)' },
          itemStyle: { color: '#e6edf3' },
        },
      ],
    }, { notMerge: true });
  }, [sliced, winStat, erp, eqName, focusDate]);

  useEffect(() => () => { instRef.current?.dispose?.(); instRef.current = null; }, []);
  useEffect(() => {
    const onResize = () => instRef.current?.resize?.();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  return <div ref={ref} style={{ width: '100%', height: 320 }} />;
}

// ---------- 视图 B 图表：ECharts 联动双图（对数轴股债归一化 + 股债比副图） ----------
function CrossChart({ d, focusYm }) {
  const ref = useRef(null);
  const instRef = useRef(null);

  useEffect(() => {
    if (!ref.current || !d?.ym?.length) return;
    if (!instRef.current) instRef.current = echarts.init(ref.current);
    const chart = instRef.current;

    const crossMarks = (d.cross || []).map((c) => {
      const idx = d.ym.indexOf(c.ym);
      if (idx < 0) return null;
      const val = +(((d.eq[idx] + d.bd[idx]) / 2)).toFixed(3);
      return {
        name: c.ym,
        coord: [c.ym, val],
        symbolSize: focusYm === c.ym ? 13 : 7,
        itemStyle: {
          color: focusYm === c.ym ? '#fff' : '#ff5252',
          borderColor: '#ff5252',
          borderWidth: 2,
        },
      };
    }).filter(Boolean);

    chart.setOption({
      animationDuration: 350,
      axisPointer: { link: [{ xAxisIndex: 'all' }] },
      tooltip: {
        trigger: 'axis',
        confine: true,
        backgroundColor: 'rgba(13,17,23,0.95)',
        borderColor: '#30363d',
        textStyle: { color: '#e6edf3', fontSize: 11.5 },
        formatter: (params) => {
          const i = params?.[0]?.dataIndex;
          if (i == null) return '';
          return [
            `<div style="font-weight:700;margin-bottom:3px">${d.ym[i]}</div>`,
            `<div>${d.eqName}（归一）：<b style="color:#e6edf3">${fmt(d.eq[i], 2)}</b></div>`,
            `<div>中债综合（归一）：<b style="color:#a371f7">${fmt(d.bd[i], 2)}</b></div>`,
            `<div>股债比（1.0=交汇）：<b style="color:#58a6ff">${fmt(d.ratioSeries?.[i] ?? (d.eq[i] / d.bd[i]), 3)}</b></div>`,
          ].join('');
        },
      },
      legend: {
        top: 2,
        left: 6,
        textStyle: { color: '#8b949e', fontSize: 11 },
        itemWidth: 14,
        data: [d.eqName, d.bondName, '股债比(1.0=交汇)'],
      },
      grid: [
        { left: 46, right: 16, top: 34, height: '52%' },
        { left: 46, right: 16, top: '67%', height: '18%' },
      ],
      dataZoom: [
        { type: 'inside', xAxisIndex: [0, 1] },
        {
          type: 'slider', xAxisIndex: [0, 1], height: 18, bottom: 4,
          borderColor: '#30363d', backgroundColor: 'rgba(255,255,255,0.03)',
          fillerColor: 'rgba(163,113,247,0.18)',
          textStyle: { color: '#8b949e', fontSize: 10 },
        },
      ],
      xAxis: [
        {
          type: 'category',
          gridIndex: 0,
          data: d.ym,
          axisLine: { lineStyle: { color: '#30363d' } },
          axisLabel: { show: false },
        },
        {
          type: 'category',
          gridIndex: 1,
          data: d.ym,
          axisLine: { lineStyle: { color: '#30363d' } },
          axisLabel: { color: '#8b949e', fontSize: 10 },
        },
      ],
      yAxis: [
        {
          type: 'log',
          gridIndex: 0,
          logBase: 10,
          scale: true,
          splitLine: { lineStyle: { color: '#21262d' } },
          axisLabel: { color: '#8b949e', fontSize: 10, formatter: (v) => (v >= 1 ? v : v.toFixed(1)) },
        },
        {
          type: 'value',
          gridIndex: 1,
          scale: true,
          splitNumber: 2,
          splitLine: { lineStyle: { color: '#21262d' } },
          axisLabel: { color: '#8b949e', fontSize: 9.5 },
        },
      ],
      series: [
        {
          name: d.eqName,
          type: 'line',
          xAxisIndex: 0,
          yAxisIndex: 0,
          data: d.eq,
          showSymbol: false,
          lineStyle: { width: 1.8, color: '#e6edf3' },
          itemStyle: { color: '#e6edf3' },
          markPoint: { data: crossMarks, label: { show: false } },
        },
        {
          name: d.bondName,
          type: 'line',
          xAxisIndex: 0,
          yAxisIndex: 0,
          data: d.bd,
          showSymbol: false,
          lineStyle: { width: 1.8, color: '#a371f7' },
          itemStyle: { color: '#a371f7' },
        },
        {
          name: '股债比(1.0=交汇)',
          type: 'line',
          xAxisIndex: 1,
          yAxisIndex: 1,
          data: d.ratioSeries || d.eq.map((v, i) => +(v / d.bd[i]).toFixed(3)),
          showSymbol: false,
          lineStyle: { width: 1.4, color: '#58a6ff' },
          itemStyle: { color: '#58a6ff' },
          markLine: {
            silent: true,
            symbol: 'none',
            label: { show: false },
            data: [{ yAxis: 1, lineStyle: { color: '#ff5252', type: 'dashed', width: 1 } }],
          },
        },
      ],
    }, { notMerge: true });
  }, [d, focusYm]);

  useEffect(() => () => { instRef.current?.dispose?.(); instRef.current = null; }, []);
  useEffect(() => {
    const onResize = () => instRef.current?.resize?.();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  return <div ref={ref} style={{ width: '100%', height: 350 }} />;
}

export default function GuazhaiPage() {
  const [eq, setEq] = useState('000985');
  const [view, setView] = useState('erp');       // erp | cross
  const [winKey, setWinKey] = useState('10y');   // 5y | 10y | all
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(false);
  const [focusDate, setFocusDate] = useState(null);
  const [focusYm, setFocusYm] = useState(null);

  const load = useCallback((targetEq, force = false, silent = false) => {
    if (!silent) setLoading(true);
    setErr('');
    const q = `guazhai?eq=${targetEq}${force ? '&force=1' : ''}`;
    return api(q)
      .then((x) => {
        if (x && x.error) setErr(x.error);
        else if (x) setD(x);
      })
      .catch((e) => setErr(String(e?.message || e)))
      .finally(() => { if (!silent) setLoading(false); });
  }, []);

  useEffect(() => {
    setFocusDate(null);
    setFocusYm(null);
    load(eq, false, false);
    if (CLOUD) return undefined;
    // 前端 5 分钟静默自动同步（配合后端收盘后每 30 分钟自动增量拉新）
    const timer = setInterval(() => load(eq, false, true), 5 * 60_000);
    return () => clearInterval(timer);
  }, [eq, load]);

  const erpStats = useMemo(() => {
    const sigs = d?.erp?.signals || [];
    const n12 = sigs.filter((s) => s.ret12m != null).length;
    const up12 = sigs.filter((s) => s.ret12m != null && s.ret12m > 0).length;
    const avg12 = n12 ? +(sigs.filter((s) => s.ret12m != null).reduce((a, b) => a + b.ret12m, 0) / n12).toFixed(1) : null;
    return { n: sigs.length, n12, up12, avg12 };
  }, [d]);

  const crossStats = useMemo(() => {
    const cs = d?.cross || [];
    const n12 = cs.filter((c) => c.eq12 != null).length;
    const up12 = cs.filter((c) => c.eq12 != null && c.eq12 > 0).length;
    return { n: cs.length, n12, up12 };
  }, [d]);

  if (err && !d) return <div className="page"><div className="empty">股债交汇取数失败：{err}</div></div>;
  if (!d) return <div className="page"><div className="empty">加载中…（中证全指官方 PE + 10Y国债收益率 + 中债综合，首次约 3~5 秒）</div></div>;

  const erp = d.erp;
  const alloc = erp?.allocation;

  return (
    <div className="page">
      {/* 顶栏 */}
      <div className="gz-header">
        <div className="gz-title-row">
          <h2 className="page-title" style={{ margin: 0 }}>
            ⚖️ 股债交汇 · 股债性价比
            <span className="page-tag">数据日 {d.day} · 同步于 {fmtClock(d.updatedAt)} · 自动更新</span>
          </h2>
          {!CLOUD && (
            <button
              type="button"
              className="mini"
              disabled={loading}
              onClick={() => load(eq, true, false)}
            >
              {loading ? '同步中…' : '↻ 立即刷新'}
            </button>
          )}
        </div>

        {/* 指数切换 + 双视图切换 */}
        <div className="gz-controls">
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            {EQ_OPTIONS.map((o) => (
              <button
                key={o.key}
                type="button"
                className={`chip ${eq === o.key ? 'on' : ''}`}
                disabled={CLOUD || loading}
                onClick={() => setEq(o.key)}
              >
                {o.label}
                <em style={{ fontStyle: 'normal', fontSize: 10, marginLeft: 4, opacity: 0.78 }}>{o.badge}</em>
              </button>
            ))}
          </div>

          <div className="sd-seg">
            <button
              type="button"
              className={`sd-seg-btn ${view === 'erp' ? 'active' : ''}`}
              onClick={() => setView('erp')}
            >
              📊 ERP 股债性价比
            </button>
            <button
              type="button"
              className={`sd-seg-btn ${view === 'cross' ? 'active' : ''}`}
              onClick={() => setView('cross')}
            >
              ⚖️ 股债交汇曲线
            </button>
          </div>
        </div>
      </div>

      {err && <div className="hint" style={{ color: 'var(--warn)', marginBottom: 8 }}>刷新提示：{err}（当前展示最近缓存）</div>}

      {/* ===================== 视图 A：ERP 股债性价比（FED 模型） ===================== */}
      {view === 'erp' && erp && (
        <>
          {/* 结论 + 韭圈儿式股债配比建议 */}
          <div
            className="panel gz-alloc-card"
            style={{
              marginBottom: 12,
              borderColor: alloc.tone === 'up' ? 'var(--up)' : alloc.tone === 'down' ? 'var(--down)' : 'var(--accent)',
            }}
          >
            <div className="gz-alloc-top">
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <span className={`gz-zone-badge is-${alloc.tone}`}>{alloc.zone}</span>
                  <strong style={{ fontSize: 15 }}>
                    {d.eqName} ERP {fmt(erp.latest.erp, 2)}%
                  </strong>
                  <span className="muted" style={{ fontSize: 12 }}>
                    （近10年分位 <b>{erp.pct10y}%</b> · {erp.z10y >= 0 ? '+' : ''}{erp.z10y}σ）
                  </span>
                </div>
                <div className="hint" style={{ marginTop: 4 }}>{alloc.summary}</div>
              </div>
              <div className="gz-alloc-bar-wrap">
                <div className="gz-alloc-labels">
                  <span className="up bold">建议权益 {alloc.stockPct}%</span>
                  <span style={{ color: '#a371f7', fontWeight: 700 }}>固收债券 {alloc.bondPct}%</span>
                </div>
                <div className="gz-alloc-bar">
                  <div className="gz-alloc-eq" style={{ width: `${alloc.stockPct}%` }} />
                  <div className="gz-alloc-bd" style={{ width: `${alloc.bondPct}%` }} />
                </div>
              </div>
            </div>
          </div>

          {/* 核心 4 指标 */}
          <div className="cards sd-compact-cards" style={{ marginBottom: 12 }}>
            <div className="card">
              <div className="k">当前 ERP 股债利差</div>
              <div className={`v ${erp.pct10y >= 65 ? 'up' : erp.pct10y <= 25 ? 'down' : ''}`}>
                {fmt(erp.latest.erp, 2)}<small>%</small>
              </div>
              <div className="note">
                较前日 {erp.erpDelta >= 0 ? '+' : ''}{fmt(erp.erpDelta, 2)}% · 收益比 <b>{erp.latest.ratio}x</b>
              </div>
            </div>
            <div className="card">
              <div className="k">历史分位（10Y / 全历史 / 5Y）</div>
              <div className="v small-v">
                <span className={erp.pct10y >= 65 ? 'up' : ''}>{erp.pct10y}%</span>
                <small> / {erp.pctAll}% / {erp.pct5y}%</small>
              </div>
              <div className="note">分位越高 = 股票相对国债越便宜</div>
            </div>
            <div className="card">
              <div className="k">{d.eqName} 盈利收益率 (E/P)</div>
              <div className="v small-v">{fmt(erp.latest.ep, 2)}<small>%</small></div>
              <div className="note">官方 PE <b>{fmt(erp.latest.pe, 2)}</b> · 收盘 {erp.latest.close}</div>
            </div>
            <div className="card">
              <div className="k">中国 10Y 国债收益率</div>
              <div className="v small-v" style={{ color: '#a371f7' }}>{fmt(erp.latest.y10, 2)}<small>%</small></div>
              <div className="note">
                较前日 {erp.y10Delta >= 0 ? '+' : ''}{fmt(erp.y10Delta, 3)}%
                {erp.latest.y30 != null && ` · 30Y ${fmt(erp.latest.y30, 2)}%`}
              </div>
            </div>
          </div>

          {/* ERP 双轴交互大图 */}
          <div className="panel" style={{ marginBottom: 12 }}>
            <div className="gz-chart-head">
              <h3 style={{ margin: 0 }}>
                📈 ERP 股债利差 × {d.eqName} 双轴走势
                <span className="page-tag">公式：1/PE − 10Y国债 · 均值 ± 1σ/2σ 轨道</span>
              </h3>
              <div style={{ display: 'flex', gap: 4 }}>
                {WIN_OPTIONS.map((w) => (
                  <button
                    key={w.key}
                    type="button"
                    className={`mini ${winKey === w.key ? 'active-mini' : ''}`}
                    onClick={() => setWinKey(w.key)}
                  >
                    {w.label}
                  </button>
                ))}
              </div>
            </div>
            <ErpChart erp={erp} eqName={d.eqName} winKey={winKey} focusDate={focusDate} />
          </div>

          {/* 历次高性价比大底击球时刻回测表（折叠抽屉） */}
          <details className="panel v2-fold" style={{ marginBottom: 10 }}>
            <summary>
              🎯 历次高性价比击球时刻（ERP ≥ {fmt(erp.hitThreshold, 2)}% · 共 {erpStats.n} 次 · 后12月上涨 {erpStats.up12}/{erpStats.n12}{erpStats.avg12 != null ? ` · 均 ${pctTxt(erpStats.avg12)}` : ''}）
            </summary>
            <div style={{ marginTop: 8 }}>
              {erp.signals?.length > 0 ? (
                <div className="usd-table-wrap">
                  <table className="tbl compact">
                    <thead>
                      <tr><th>触发日</th><th>ERP</th><th>PE</th><th>10Y国债</th><th>点位</th><th>后6月</th><th>后12月</th><th>后24月</th></tr>
                    </thead>
                    <tbody>
                      {erp.signals.slice().reverse().map((s) => (
                        <tr key={s.date} className={focusDate === s.date ? 'row-up' : ''} style={{ cursor: 'pointer' }}
                          onClick={() => { setWinKey('all'); setFocusDate(focusDate === s.date ? null : s.date); }}>
                          <td className="bold">{s.date}</td>
                          <td className="up bold">{fmt(s.erp, 2)}%</td>
                          <td className="muted">{fmt(s.pe, 2)}</td>
                          <td style={{ color: '#a371f7' }}>{fmt(s.y10, 2)}%</td>
                          <td className="muted">{s.close}</td>
                          <td className={s.ret6m > 0 ? 'up' : 'down'}>{pctTxt(s.ret6m)}</td>
                          <td className={s.ret12m > 0 ? 'up bold' : 'down'}>{pctTxt(s.ret12m)}</td>
                          <td className={s.ret24m > 0 ? 'up' : 'down'}>{pctTxt(s.ret24m)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : <div className="empty">暂无历史触发记录</div>}
            </div>
          </details>
        </>
      )}

      {/* ===================== 视图 B：真·全A 股债交汇曲线（对数轴） ===================== */}
      {view === 'cross' && (
        <>
          <div className="v2-strip" style={{ marginBottom: 10, borderColor: (d.pctAll ?? 50) <= 35 ? 'var(--up)' : undefined }}>
            <b>{d.verdict}</b>
            <span className="muted">后12月股票上涨 {crossStats.up12}/{crossStats.n12} 次</span>
          </div>

          <div className="cards sd-compact-cards" style={{ marginBottom: 10 }}>
            <div className="card">
              <div className="k">当前股债比</div>
              <div className="v">{fmt(d.ratioNow)}</div>
              <div className="note">极值 {fmt(d.ratioMin)}~{fmt(d.ratioMax)}</div>
            </div>
            <div className="card">
              <div className="k">全区间分位</div>
              <div className="v" style={{ color: (d.pctAll ?? 50) <= 35 ? 'var(--up)' : undefined }}>{d.pctAll ?? '—'}<small>%</small></div>
              <div className="note">{d.months} 个月样本</div>
            </div>
            <div className="card">
              <div className="k">10Y / 5Y 分位</div>
              <div className="v small-v">{d.pct10y ?? '—'}% / {d.pct5y ?? '—'}%</div>
              <div className="note">越低股票越便宜</div>
            </div>
            <div className="card">
              <div className="k">年化（股 vs 债）</div>
              <div className="v small-v"><span>{fmt(d.cum?.eqAnn, 1)}%</span><small> vs </small><span style={{ color: '#a371f7' }}>{fmt(d.cum?.bdAnn, 1)}%</span></div>
              <div className="note">累计 {pctTxt(d.cum?.eq)} vs {pctTxt(d.cum?.bd)}</div>
            </div>
          </div>

          <div className="panel" style={{ marginBottom: 10 }}>
            <h3>📈 归一化走势（对数轴）× 股债比<span className="page-tag">交汇 {crossStats.n} 次</span></h3>
            <CrossChart d={d} focusYm={focusYm} />
          </div>

          <details className="panel v2-fold">
            <summary>🔴 历次交汇时刻（{crossStats.n} 个 · 点击行定位主图）</summary>
            <div className="usd-table-wrap" style={{ marginTop: 8 }}>
              <table className="tbl compact">
                <thead><tr><th>交汇月</th><th>穿越后</th><th>股债比</th><th>股6月</th><th>股12月</th><th>债6月</th><th>债12月</th></tr></thead>
                <tbody>
                  {(d.cross || []).slice().reverse().map((c) => (
                    <tr key={c.ym} className={focusYm === c.ym ? 'row-up' : ''} style={{ cursor: 'pointer' }}
                      onClick={() => setFocusYm(focusYm === c.ym ? null : c.ym)}>
                      <td className="bold">{c.ym}</td>
                      <td><em className="yd-badge" style={{ background: c.side === '债强' ? 'rgba(46,204,143,.15)' : 'rgba(248,81,73,.15)', color: c.side === '债强' ? 'var(--down)' : 'var(--up)' }}>{c.side}</em></td>
                      <td className="muted">{fmt(c.ratio)}</td>
                      <td className={c.eq6 > 0 ? 'up' : 'down'}>{pctTxt(c.eq6)}</td>
                      <td className={c.eq12 > 0 ? 'up bold' : 'down'}>{pctTxt(c.eq12)}</td>
                      <td className="muted">{pctTxt(c.bd6)}</td>
                      <td className="muted">{pctTxt(c.bd12)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </>
      )}
    </div>
  );
}
