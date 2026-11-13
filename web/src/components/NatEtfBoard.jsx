// 国家队ETF持仓看板（2026-11-07 完整重写：ECharts 专业图表 + 协同出击/强度指数/逐日明细）
import { useEffect, useRef, useState } from 'react';
import * as echarts from 'echarts';
import { fmtPct, fmtAmount } from '../lib/format.js';
import { api } from '../lib/api.js';

const WD = ['周日','周一','周二','周三','周四','周五','周六'];
const wd = (d) => { try { const s = d.replace(/-/g,''); return WD[new Date(s.slice(0,4)+'-'+s.slice(4,6)+'-'+s.slice(6,8)+'T12:00:00+08:00').getUTCDay()]; } catch { return ''; } };
const fmtD = (d) => { const s = String(d).replace(/-/g,''); return s ? s.slice(4,6)+'/'+s.slice(6,8) : ''; };
const vcls = (n) => n > 0 ? 'up' : n < 0 ? 'down' : 'muted';

// 日期轴自适应（2026-11-13 手机适配）：按容器实际宽度算标签数，
// 窄屏（手机 ~350px）还把 "2026-01-15" 缩成 "01-15"——固定 floor(len/6)
// 在 375px 屏上 6 个全日期标签 ≈ 310px 会互相压字（实测重叠）。
const axisDate = (el, len) => {
  const w = Math.max(200, (el?.clientWidth || 900) - 76); // 扣除左右 grid 边距
  const narrow = w < 420;
  const per = Math.max(2, Math.floor(w / (narrow ? 38 : 60))); // 窄屏 MM-DD 标签 ≈38px / 全日期 ≈60px
  return { interval: Math.max(1, Math.ceil(len / per) - 1), narrow };
};

// 持仓规模 ECharts 面积图（带日期轴/纵轴/悬停 tooltip/缩放）
function MvChart({ daily, peakDate }) {
  const ref = useRef(null);
  const chart = useRef(null);
  // 用数据指纹做依赖：只在实际内容变化时重绘，不因数组引用变化而 dispose/init
  const dataKey = daily.length + '_' + (daily.at(-1)?.date || '') + '_' + (daily.at(-1)?.mvYi || 0) + '_' + (daily.at(-1)?.hs300 || 0);
  useEffect(() => {
    if (!ref.current || !daily.length) return;
    if (!chart.current) chart.current = echarts.init(ref.current);
    const dates = daily.map((d) => d.date.replace(/(\d{4})(\d{2})(\d{2})/, '$1-$2-$3'));
    const vals = daily.map((d) => d.mvYi);
    const peakIdx = daily.findIndex((d) => d.mvYi === Math.max(...vals));
    // 沪深300 叠加：重定基到规模首值（同轴，量纲一致）
    const hsRaw = daily.map((d) => d.hs300 || 0);
    const hsOk = hsRaw.every((v) => v > 0) && hsRaw.length === daily.length;
    const hsLine = hsOk ? daily.map((d, i) => +((d.hs300 / hsRaw[0]) * vals[0]).toFixed(0)) : null;
    const hsFirst = hsOk ? hsRaw[0] : null;
    const ax = axisDate(ref.current, dates.length);
    chart.current.setOption({
      tooltip: {
        trigger: 'axis', confine: true,
        formatter: (ps) => {
          const rows = ps.map((p) => p.seriesName === '沪深300'
            ? `<span style="color:#f0883e">沪深300：${hsRaw[p.dataIndex]} 点</span>`
            : `持仓规模：<b>${p.value} 亿</b>`);
          return `<b>${ps[0].name}</b><br/>` + rows.join('<br/>');
        },
      },
      grid: { left: 60, right: 16, top: 30, bottom: 24 },
      xAxis: { type: 'category', data: dates, axisLabel: { fontSize: 10, color: '#8a8a8a', interval: ax.interval, ...(ax.narrow ? { formatter: (v) => v.slice(5) } : {}) }, axisLine: { lineStyle: { color: '#333' } } },
      yAxis: { type: 'value', name: '亿', nameTextStyle: { fontSize: 10, color: '#8a8a8a' }, axisLabel: { fontSize: 10, color: '#8a8a8a', formatter: (v) => (v / 10000).toFixed(1) + '万' }, splitLine: { lineStyle: { color: '#1a1a2e' } } },
      series: [{
        type: 'line', data: vals, smooth: true, symbol: 'none', name: '持仓规模',
        lineStyle: { color: '#38bdf8', width: 2 },
        areaStyle: { color: { type: 'linear', x: 0, y: 0, x2: 0, y2: 1, colorStops: [{ offset: 0, color: 'rgba(56,189,248,.25)' }, { offset: 1, color: 'rgba(56,189,248,.02)' }] } },
        markPoint: peakIdx >= 0 ? { data: [{ coord: [dates[peakIdx], vals[peakIdx]], value: vals[peakIdx] + ' 亿' }], symbolSize: 34, label: { fontSize: 10, formatter: '{c}' }, itemStyle: { color: '#f0883e' } } : undefined,
      },
      ...(hsLine ? [{
        type: 'line', data: hsLine, smooth: true, symbol: 'none', name: '沪深300',
        lineStyle: { color: '#f0883e', width: 1.2, opacity: 0.85 },
      }] : [])],
    }, true);
    const ro = () => chart.current?.resize();
    window.addEventListener('resize', ro);
    return () => { window.removeEventListener('resize', ro); };
    // 不 dispose——chart 实例持久复用，setOption 就地更新
  }, [dataKey]); // eslint-disable-line react-hooks/exhaustive-deps
  return <div ref={ref} style={{ width: '100%', height: 220 }} />;
}

// 净申购 ECharts 柱状图（红正绿负，带日期轴/tooltip/区间切换）
// 2026-11-13 手机端重做：固定 250 根柱挤在手机 ~280px 绘图区，每根仅 ~1px、
// 又细又点不中（用户反馈「不好看、不好点击、柱子太小」）→ 加区间切换
// （默认近3月，柱宽自动变胖）+ 柱圆角 + 阴影式 axisPointer 提升点击手感。
const NET_RANGES = [[21, '近1月'], [62, '近3月'], [123, '近半年'], [250, '近1年']];
function NetChart({ daily }) {
  const ref = useRef(null);
  const chart = useRef(null);
  const [range, setRange] = useState(62);
  const rows = daily.slice(-range);
  const dataKey = range + '_' + rows.length + '_' + (rows.at(-1)?.date || '') + '_' + (rows[0]?.netYi || 0);
  useEffect(() => {
    if (!ref.current || !rows.length) return;
    if (!chart.current) chart.current = echarts.init(ref.current);
    const dates = rows.map((d) => d.date.replace(/(\d{4})(\d{2})(\d{2})/, '$1-$2-$3'));
    const vals = rows.map((d) => d.netYi);
    const rowMap = new Map(rows.map((d) => [d.date, d]));
    const sc = (x) => (x == null ? '—' : x);
    const axNet = axisDate(ref.current, dates.length);
    chart.current.setOption({
      tooltip: {
        trigger: 'axis', confine: true, axisPointer: { type: 'shadow' },
        formatter: (ps) => {
          const p = ps[0];
          const d = rowMap.get(p.name.replace(/-/g, '')) || {};
          const v = p.value;
          const up = v >= 0;
          const st = d.strength || 0;
          const stColor = st >= 80 ? '#ff4713' : st >= 50 ? '#58a6ff' : '#9aa0a6';
          // 按指数拆分 Top3（今天买的哪个宽基）
          const bi = Object.entries(d.byIdx || {}).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, 3);
          const biHtml = bi.length ? `<br/><span style="color:#9aa0a6">└ ${bi.map(([k, x]) => `${k} <b style="color:${x >= 0 ? '#f85151' : '#2ecc8f'}">${x >= 0 ? '+' : ''}${x}亿</b>`).join(' · ')}</span>` : '';
          return `<div style="font-size:12px;min-width:158px">`
            + `<b>${p.name}</b> ${wd(d.date)}<br/>`
            + `净${up ? '申购' : '赎回'}：<b style="color:${up ? '#ff4713' : '#00875a'};font-size:14px">${up ? '+' : ''}${v} 亿</b><br/>`
            + `<span style="color:#9aa0a6">申购 ${sc(d.subCount)} 只 · 赎回 ${sc(d.redCount)} 只 · 协同 ${sc(d.synergy)}%</span><br/>`
            + `强度 <b style="color:${stColor}">${sc(d.strength)}</b>/100${d.rescue > 0 ? ` <span style="color:#f0883e">逆势托底+${d.rescue}</span>` : ''} · 规模 ${sc(d.mvYi)} 亿`
            + biHtml
            + `<br/><span style="color:#9aa0a6">累计净申购 ${d.cumYi > 0 ? '+' : ''}${sc(d.cumYi)} 亿</span></div>`;
        },
      },
      grid: { left: 60, right: 16, top: 20, bottom: 24 },
      xAxis: { type: 'category', data: dates, axisLabel: { fontSize: 10, color: '#8a8a8a', interval: axNet.interval, ...(axNet.narrow ? { formatter: (v) => v.slice(5) } : {}) }, axisLine: { lineStyle: { color: '#333' } } },
      yAxis: { type: 'value', name: '亿', nameTextStyle: { fontSize: 10, color: '#8a8a8a' }, axisLabel: { fontSize: 10, color: '#8a8a8a' }, splitLine: { lineStyle: { color: '#1a1a2e' } } },
      series: [{
        type: 'bar',
        data: vals.map((v, i) => {
          const st = rows[i]?.strength || 0;
          return {
            value: v,
            itemStyle: {
              color: v >= 0 ? (st >= 80 ? 'rgba(255,88,19,.95)' : 'rgba(248,81,73,.72)') : (st >= 80 ? 'rgba(46,204,143,.95)' : 'rgba(46,204,143,.65)'),
              // 圆角方向跟随柱的朝向：正柱圆顶、负柱圆底
              borderRadius: v >= 0 ? [3, 3, 0, 0] : [0, 0, 3, 3],
              borderColor: st >= 80 ? 'rgba(255,255,255,.55)' : 'transparent',
              borderWidth: st >= 80 ? 1 : 0,
            },
          };
        }),
        barMaxWidth: 22,
      }],
    }, true);
    const ro = () => chart.current?.resize();
    window.addEventListener('resize', ro);
    return () => { window.removeEventListener('resize', ro); };
  }, [dataKey]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 4 }}>
        {NET_RANGES.map(([n, t]) => (
          <button key={t} className={'mini' + (range === n ? ' active-mini' : '')} onClick={() => setRange(n)} style={{ padding: '2px 10px', fontSize: 11 }}>{t}</button>
        ))}
      </div>
      <div ref={ref} style={{ width: '100%', height: 220 }} />
    </>
  );
}

// 每日份额变化 ECharts（亿份；tooltip 交叉引用当日净申购额；120 日窗口）
function DeltaChart({ delta, daily }) {
  const ref = useRef(null);
  const chart = useRef(null);
  const dataKey = delta.length + '_' + (delta.at(-1)?.date || '');
  useEffect(() => {
    if (!ref.current || !delta.length) return;
    if (!chart.current) chart.current = echarts.init(ref.current);
    const netMap = new Map((daily || []).map((d) => [d.date, d.netYi]));
    const rows = delta.slice(-120);
    const dates = rows.map((d) => d.date.replace(/(\d{4})(\d{2})(\d{2})/, '$1-$2-$3'));
    const vals = rows.map((d) => d.deltaYi);
    const sc = (x) => (x == null ? '—' : x);
    const axDelta = axisDate(ref.current, dates.length);
    chart.current.setOption({
      tooltip: {
        trigger: 'axis', confine: true,
        formatter: (ps) => {
          const p = ps[0];
          const v = p.value;
          const net = netMap.get(p.name.replace(/-/g, ''));
          return `<b>${p.name}</b><br/>份额变化：<b style="color:${v >= 0 ? '#f85151' : '#2ecc8f'};font-size:14px">${v >= 0 ? '+' : ''}${v} 亿份</b>`
            + (net != null ? `<br/><span style="color:#9aa0a6">当日净${net >= 0 ? '申购' : '赎回'} ${net >= 0 ? '+' : ''}${net} 亿</span>` : '');
        },
      },
      grid: { left: 56, right: 12, top: 16, bottom: 24 },
      xAxis: { type: 'category', data: dates, axisLabel: { fontSize: 10, color: '#8a8a8a', interval: axDelta.interval, ...(axDelta.narrow ? { formatter: (v) => v.slice(5) } : {}) }, axisLine: { lineStyle: { color: '#333' } } },
      yAxis: { type: 'value', name: '亿份', nameTextStyle: { fontSize: 10, color: '#8a8a8a' }, axisLabel: { fontSize: 10, color: '#8a8a8a' }, splitLine: { lineStyle: { color: '#1a1a2e' } } },
      series: [{
        type: 'bar',
        data: vals.map((v) => ({ value: v, itemStyle: { color: v >= 0 ? 'rgba(248,81,73,.75)' : 'rgba(46,204,143,.7)' } })),
        barMaxWidth: 8,
        markLine: { symbol: 'none', silent: true, data: [{ yAxis: 0 }], lineStyle: { color: '#444', width: 1 }, label: { show: false } },
      }],
    }, true);
    const ro = () => chart.current?.resize();
    window.addEventListener('resize', ro);
    return () => { window.removeEventListener('resize', ro); };
  }, [dataKey]); // eslint-disable-line react-hooks/exhaustive-deps
  return <div ref={ref} style={{ width: '100%', height: 150 }} />;
}

// 加仓指数 ECharts（首日=100 折线；100 基准虚线；tooltip 交叉引用当日份额变化）
function JiaCangChart({ jiacang }) {
  const ref = useRef(null);
  const chart = useRef(null);
  const dataKey = (jiacang?.index?.length || 0) + '_' + (jiacang?.index?.at(-1)?.date || '');
  useEffect(() => {
    if (!ref.current || !jiacang?.index?.length) return;
    if (!chart.current) chart.current = echarts.init(ref.current);
    const rows = jiacang.index.slice(-242);
    const dMap = new Map((jiacang.delta || []).map((d) => [d.date, d.deltaYi]));
    const dates = rows.map((r) => r.date.replace(/(\d{4})(\d{2})(\d{2})/, '$1-$2-$3'));
    const vals = rows.map((r) => r.idx);
    const last = vals.at(-1);
    const axJc = axisDate(ref.current, dates.length);
    chart.current.setOption({
      tooltip: {
        trigger: 'axis', confine: true,
        formatter: (ps) => {
          const p = ps[0];
          const d = dMap.get(p.name.replace(/-/g, ''));
          return `<b>${p.name}</b><br/>加仓指数：<b style="color:${last >= 100 ? '#f85151' : '#2ecc8f'}">${p.value}</b>`
            + (d != null ? `<br/><span style="color:#9aa0a6">当日份额变化 ${d > 0 ? '+' : ''}${d} 亿份</span>` : '');
        },
      },
      grid: { left: 50, right: 12, top: 16, bottom: 24 },
      xAxis: { type: 'category', data: dates, axisLabel: { fontSize: 10, color: '#8a8a8a', interval: axJc.interval, ...(axJc.narrow ? { formatter: (v) => v.slice(5) } : {}) }, axisLine: { lineStyle: { color: '#333' } } },
      yAxis: { type: 'value', scale: true, axisLabel: { fontSize: 10, color: '#8a8a8a' }, splitLine: { lineStyle: { color: '#1a1a2e' } } },
      series: [{
        type: 'line', data: vals, smooth: true, symbol: 'none',
        lineStyle: { color: '#f0b90b', width: 1.8 },
        areaStyle: { color: { type: 'linear', x: 0, y: 0, x2: 0, y2: 1, colorStops: [{ offset: 0, color: 'rgba(240,185,11,.18)' }, { offset: 1, color: 'rgba(240,185,11,.02)' }] } },
        markLine: { symbol: 'none', silent: true, data: [{ yAxis: 100 }], lineStyle: { color: '#666', type: 'dashed', width: 1 }, label: { show: false } },
      }],
    }, true);
    const ro = () => chart.current?.resize();
    window.addEventListener('resize', ro);
    return () => { window.removeEventListener('resize', ro); };
  }, [dataKey]); // eslint-disable-line react-hooks/exhaustive-deps
  return <div ref={ref} style={{ width: '100%', height: 150 }} />;
}

// 盘中分时成交额图（今日红柱 + 昨日同刻灰线基准）
function MinuteChart({ intra }) {
  const ref = useRef(null);
  const chart = useRef(null);
  const dataKey = (intra?.times?.length || 0) + '_' + (intra?.bars?.at(-1) || 0);
  useEffect(() => {
    if (!ref.current || !intra?.times?.length) return;
    if (!chart.current) chart.current = echarts.init(ref.current);
    const dates = intra.times;
    const vals = intra.bars.map((v) => +v.toFixed(3));
    const yest = intra.yestBars || null;
    chart.current.setOption({
      tooltip: {
        trigger: 'axis', confine: true,
        formatter: (ps) => {
          const p = ps[0];
          const y = yest ? yest[p.dataIndex] : null;
          return `<b>${p.name}</b><br/>今日：<b style="color:#f85151">${p.value} 亿份</b>`
            + (y != null ? `<br/><span style="color:#9aa0a6">昨日同刻 ${y} 亿份</span>` : '');
        },
      },
      grid: { left: 50, right: 12, top: 16, bottom: 24 },
      xAxis: { type: 'category', data: dates, axisLabel: { fontSize: 10, color: '#8a8a8a', interval: Math.floor(dates.length / 6) }, axisLine: { lineStyle: { color: '#333' } } },
      yAxis: { type: 'value', name: '亿份', nameTextStyle: { fontSize: 10, color: '#8a8a8a' }, axisLabel: { fontSize: 10, color: '#8a8a8a' }, splitLine: { lineStyle: { color: '#1a1a2e' } } },
      series: [
        { type: 'bar', data: vals, name: '今日', barMaxWidth: 3, itemStyle: { color: 'rgba(248,81,73,.75)' } },
        ...(yest ? [{ type: 'line', data: yest, name: '昨日', symbol: 'none', lineStyle: { color: '#666', width: 1, type: 'dashed' } }] : []),
      ],
    }, true);
    const ro = () => chart.current?.resize();
    window.addEventListener('resize', ro);
    return () => { window.removeEventListener('resize', ro); };
  }, [dataKey]); // eslint-disable-line react-hooks/exhaustive-deps
  return <div ref={ref} style={{ width: '100%', height: 140 }} />;
}

export default function NatEtfBoard() {
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);
  const ltRef = useRef(null);
  const ltChart = useRef(null);
  const load = () => Promise.all([api('nationaletf'), api('natflow'), api('natetf-intraday').catch(() => null)]).then(([nat, nf, intra]) => setData({ ...nat, nf, intra })).catch(() => setErr('加载失败，点刷新重试'));
  useEffect(() => { load(); const t = setInterval(load, 60_000); return () => clearInterval(t); }, []);

  // 长期持仓规模 ECharts（必须挂在提前 return 之前，保证 hooks 顺序稳定）
  useEffect(() => {
    const navSeries = data?.holdings?.navSeries || data?.nf?.holdings?.navSeries || [];
    if (!ltRef.current || !navSeries.length) return;
    if (!ltChart.current) ltChart.current = echarts.init(ltRef.current);
    const dates = navSeries.map((x) => x.date);
    const axLt = axisDate(ltRef.current, dates.length);
    ltChart.current.setOption({
      tooltip: { trigger: 'axis', confine: true, formatter: (ps) => { const p = ps[0]; return '<b>' + p.name + '</b><br/>篮子合计净资产：<b>' + p.value + ' 亿</b>'; } },
      grid: { left: 70, right: 16, top: 30, bottom: 30 },
      xAxis: { type: 'category', data: dates, axisLabel: { fontSize: 10, color: '#8a8a8a', interval: axLt.interval, rotate: 30 }, axisLine: { lineStyle: { color: '#333' } } },
      yAxis: { type: 'value', name: '亿元', axisLabel: { fontSize: 10, color: '#8a8a8a', formatter: (v) => v >= 10000 ? (v / 10000).toFixed(1) + '万' : v }, splitLine: { lineStyle: { color: '#1a1a2e' } } },
      series: [{ type: 'bar', data: navSeries.map((x) => x.navYi),
        itemStyle: { color: { type: 'linear', x: 0, y: 0, x2: 0, y2: 1, colorStops: [{ offset: 0, color: 'rgba(56,189,248,.7)' }, { offset: 1, color: 'rgba(56,189,248,.15)' }] } },
        barMaxWidth: 18,
      }],
    }, true);
    const ro = () => ltChart.current?.resize();
    window.addEventListener('resize', ro);
    return () => { window.removeEventListener('resize', ro); };
  }, [data?.holdings?.navSeries]);

  // 手机端（≤768px）：外部参考 iframe 改为「新窗口按钮 + 默认折叠的懒加载嵌入」。
  // hook 必须在下方提前 return 之前声明（hooks 顺序纪律）。
  const [isMobile, setIsMobile] = useState(() => typeof window !== 'undefined' && window.matchMedia('(max-width: 768px)').matches);
  const [refOpen, setRefOpen] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 768px)');
    const fn = (e) => setIsMobile(e.matches);
    if (mq.addEventListener) mq.addEventListener('change', fn); else mq.addListener(fn);
    return () => { if (mq.removeEventListener) mq.removeEventListener('change', fn); else mq.removeListener(fn); };
  }, []);

  if (err) return <div className="natetf"><div className="empty">{err}</div></div>;
  if (!data) return <div className="natetf"><div className="empty">加载中…</div></div>;

  const h = data.nf?.holdings || {};
  const daily = (data.nf?.daily || []).filter((d) => d.mvYi > 0);
  const cur = h.curMvYi || daily.at(-1)?.mvYi || 0;
  const peak = h.peakMvYi || Math.max(...daily.map((d) => d.mvYi), 0);
  const pctOfPeak = peak > 0 ? Math.round(cur / peak * 100) : null;
  const peakDay = daily.reduce((m, d) => (d.mvYi > (m?.mvYi || 0) ? d : m), null);
  const last = daily.at(-1) || {};
  const lastS = last.synergy ?? 0, lastStr = last.strength ?? 0;
  const defcon = lastStr >= 80 ? { text: '国家队活跃', color: 'var(--up)' }
    : lastStr >= 50 ? { text: '正常运转', color: 'var(--accent)' }
    : { text: '低调观望', color: 'var(--muted)' };
  const verdictTxt = pctOfPeak < 50 ? '低位区域' : pctOfPeak < 75 ? '中位区域' : pctOfPeak < 90 ? '偏高区域' : '高位区域';
  const verdictColor = pctOfPeak < 50 ? 'var(--up)' : pctOfPeak < 75 ? 'var(--accent)' : 'var(--down)';
  // 数据新鲜度：份额数据日距今 ≥3 天视为滞后（长假除外仅提示）
  const stale = (() => {
    if (!last.date) return false;
    try {
      const t = new Date(last.date.replace(/(\d{4})(\d{2})(\d{2})/, '$1-$2-$3T15:00:00+08:00')).getTime();
      return Date.now() - t > 3 * 86400_000;
    } catch { return false; }
  })();
  const huijin = data.nf?.huijinRange || [];
  const latestByEtf = data.nf?.latestByEtf || [];

  return (
    <div className="natetf">
      {/* ═══ 外部参考：wj624/national-team-etf-flow（手机=按钮+懒加载折叠；桌面=iframe 嵌入）═══ */}
      <div className="panel" style={{ marginBottom: 12 }}>
        <h3>🌐 外部参考 · national-team-etf-flow<span className="page-tag">wj624 开源项目</span>
          {!isMobile && <a href="https://wj624.github.io/national-team-etf-flow/" target="_blank" rel="noreferrer" style={{ marginLeft: 8, fontSize: 11 }}>在新窗口打开 ↗</a>}
        </h3>
        {isMobile ? (
          <>
            {/* 手机：外站未适配窄屏（嵌入后内部自带横向滚动、KPI 挤压），iframe 高 640 还霸占整个首屏，
                把置顶的「每日净申购」顶出视野——改为醒目的新窗口按钮 + 默认折叠的懒加载嵌入。 */}
            <a href="https://wj624.github.io/national-team-etf-flow/" target="_blank" rel="noreferrer" style={{ display: 'block', textAlign: 'center', padding: '9px 10px', border: '1px solid var(--accent)', borderRadius: 8, color: 'var(--accent)', fontWeight: 600, fontSize: 13, textDecoration: 'none' }}>🔗 在新窗口打开完整看板 ↗</a>
            <details onToggle={(e) => { if (e.target.open) setRefOpen(true); }} style={{ marginTop: 8 }}>
              <summary style={{ cursor: 'pointer', fontSize: 12, color: 'var(--muted)', padding: '6px 0' }}>📱 展开内嵌视图（外站未适配手机屏，推荐用上面按钮）</summary>
              {refOpen && <iframe src="https://wj624.github.io/national-team-etf-flow/" title="national-team-etf-flow" loading="lazy" style={{ width: '100%', height: 520, border: '1px solid var(--border)', borderRadius: 6, background: '#fff' }} />}
            </details>
            <div className="hint" style={{ fontSize: 10 }}>对方站点未适配窄屏，嵌入视图内部会出现横向滚动；本站数据与之口径可能不同，以各自页面为准。</div>
          </>
        ) : (
          <>
            <iframe src="https://wj624.github.io/national-team-etf-flow/" title="national-team-etf-flow" loading="lazy" style={{ width: '100%', height: 640, border: '1px solid var(--border)', borderRadius: 6, background: '#fff' }} />
            <div className="hint" style={{ fontSize: 10 }}>若上方空白（对方站点禁止被嵌入），点 <a href="https://wj624.github.io/national-team-etf-flow/" target="_blank" rel="noreferrer">在新窗口打开</a>。本站数据与之口径可能不同，以各自页面为准。</div>
          </>
        )}
      </div>

      {/* ═══ ⓪ 每日净申购（用户要求置顶，2026-11-07）═══ */}
      <div className="panel" style={{ marginBottom: 12 }}>
        <h3>每日净申购 / 赎回<span className="page-tag">区间可切换 · 点柱看逐日明细</span></h3>
        <NetChart daily={daily.slice(-250)} />
        <div className="hint">上方按钮切换区间（默认近3月，柱更宽更好点）。点任意柱 = 当日全明细（净额 / 申赎家数 / 协同 / 强度 / 规模 / 累计）。白边高亮柱 = 强信号日（强度≥80）。协同 = 当日申购的 ETF 数占比（≥70% 强协同）；强度 = 净申购额×协同度×家数+逆势托底（0-100 分）。大额净申购 + 指数急跌 = 国家队抄底信号。</div>
      </div>

      {/* ═══ 盘中实时（60 秒刷新：分时定调 / 放量倍数 / 脉冲流水 / 实时行情条）═══ */}
      {data.intra && (() => {
        const it = data.intra;
        const basket = data.basket || [];
        const avgPct = basket.length ? +(basket.reduce((a, x) => a + (x.pct || 0), 0) / basket.length).toFixed(2) : null;
        const verdict = it.phase !== 'open' ? { t: it.phase === 'lunch' ? '午间休市' : '休市', c: 'var(--muted)' }
          : it.mult == null ? { t: '基准不足', c: 'var(--muted)' }
          : it.mult >= 1.8 ? (avgPct != null && avgPct < 0 ? { t: '放量托底', c: 'var(--up)' } : { t: '放量跟随', c: 'var(--up)' })
          : it.mult >= 1.3 ? { t: '温和放量', c: 'var(--accent)' }
          : { t: '清淡', c: 'var(--muted)' };
        return (
          <div className="panel" style={{ marginBottom: 12, borderColor: verdict.c === 'var(--up)' ? 'var(--up)' : 'var(--border)' }}>
            <h3>盘中实时 · 大额放量监控<span className="page-tag">{it.time} · 每60秒自动刷新</span></h3>
            <div style={{ display: 'flex', gap: 18, alignItems: 'flex-start', flexWrap: 'wrap', marginBottom: 8 }}>
              <div>
                <div style={{ fontSize: 10, color: 'var(--muted)' }}>分时定调</div>
                <div style={{ fontSize: 22, fontWeight: 800, color: verdict.c }}>{verdict.t}</div>
                {avgPct != null && <div style={{ fontSize: 10, color: 'var(--muted)' }}>篮子均涨跌 {avgPct >= 0 ? '+' : ''}{avgPct}%</div>}
              </div>
              <div>
                <div style={{ fontSize: 10, color: 'var(--muted)' }}>放量倍数</div>
                <div style={{ fontSize: 20, fontWeight: 700, color: it.mult >= 1.8 ? 'var(--up)' : it.mult >= 1.3 ? 'var(--accent)' : 'var(--muted)' }}>{it.mult != null ? it.mult + '×' : '—'}</div>
              </div>
              <div>
                <div style={{ fontSize: 10, color: 'var(--muted)' }}>篮子盘中累计</div>
                <div style={{ fontSize: 16, fontWeight: 600 }}>{it.cumYi} 亿</div>
                <div style={{ fontSize: 10, color: 'var(--muted)' }}>{it.baseMode || '—'} {it.baseYi ?? '—'} 亿</div>
              </div>
            </div>
            {/* 今日分时成交额（红柱）× 昨日同刻（灰虚线基准） */}
            {it.times?.length > 0 && <MinuteChart intra={it} />}
            {/* 实时行情条（横向滚动） */}
            {basket.length > 0 && (
              <div style={{ display: 'flex', gap: 6, overflowX: 'auto', paddingBottom: 4 }}>
                {basket.map((x) => (
                  <div key={x.code} style={{ flex: '0 0 auto', padding: '4px 8px', borderRadius: 6, border: '1px solid var(--border)', textAlign: 'center' }}>
                    <div style={{ fontSize: 10, color: 'var(--muted)', whiteSpace: 'nowrap' }}>{x.name.length > 8 ? x.name.slice(0, 8) : x.name}</div>
                    <div style={{ fontSize: 12, fontWeight: 700, color: x.pct >= 0 ? 'var(--up)' : 'var(--down)' }}>{x.pct != null ? (x.pct >= 0 ? '+' : '') + x.pct.toFixed(2) + '%' : '-'}</div>
                    <div style={{ fontSize: 9, color: 'var(--muted)' }}>{x.amountYi != null ? x.amountYi + ' 亿' : '-'}</div>
                  </div>
                ))}
              </div>
            )}
            {/* 分时脉冲流水 */}
            {it.events.length > 0 && (
              <div style={{ marginTop: 8 }}>
                <div style={{ fontSize: 11, color: 'var(--muted)', marginBottom: 4 }}>分时脉冲流水（双门槛：≥1亿 且 ≥2× · 命中即推送 Bark）</div>
                {it.events.map((e, i) => (
                  <div key={e.ts + '_' + i} style={{ display: 'flex', gap: 8, fontSize: 12, padding: '3px 0', borderBottom: '1px solid rgba(255,255,255,.05)' }}>
                    <span style={{ color: 'var(--muted)', width: 40 }}>{e.at}</span>
                    <span style={{ fontWeight: 600, flex: 1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{e.name}</span>
                    <span style={{ color: 'var(--up)', fontWeight: 700 }}>{e.winYi} 亿</span>
                    <span style={{ color: 'var(--accent)' }}>{e.relMult}×</span>
                    <span style={{ color: e.dayPct >= 0 ? 'var(--up)' : 'var(--down)' }}>{e.dayPct >= 0 ? '+' : ''}{e.dayPct}%</span>
                  </div>
                ))}
              </div>
            )}
            <div className="hint" style={{ fontSize: 10 }}>
              {it.phase === 'open'
                ? '盘中每5分钟自动巡检（避开 9:30-9:40 / 13:00-13:10 失真窗），命中大额放量推送 Bark 并记录进流水。份额是 T+1 收盘口径，盘中「量」看这里。'
                : '休市中 · 盘中监控 9:30-15:00 每5分钟自动巡检；下方份额类数据为最近交易日收盘口径。'}
            </div>
          </div>
        );
      })()}

      {/* ═══ ① 三大 KPI 卡 + 协同/强度/定调 ═══ */}
      <div className="cards" style={{ marginBottom: 10 }}>
        <div className="card" style={{ borderColor: 'var(--accent)' }}>
          <div className="k">国家队持仓规模</div>
          <div className="v" style={{ fontSize: 24 }}>{cur} <span style={{ fontSize: 12 }}>亿</span></div>
          <div className="note">29 只汇金宽基 ETF</div>
        </div>
        <div className="card">
          <div className="k">历史最高</div>
          <div className="v" style={{ fontSize: 24, color: 'var(--muted)' }}>{peak} <span style={{ fontSize: 12 }}>亿</span></div>
          <div className="note">{peakDay ? fmtD(peakDay.date) : '—'}</div>
        </div>
        <div className="card" style={{ borderColor: pctOfPeak < 50 ? 'var(--up)' : 'var(--border)', borderWidth: 2 }}>
          <div className="k">当前占最高</div>
          <div className="v" style={{ fontSize: 26, fontWeight: 900, color: pctOfPeak < 50 ? 'var(--up)' : pctOfPeak < 75 ? 'var(--accent)' : 'var(--down)' }}>{pctOfPeak}%</div>
          <div className="note" style={{ fontWeight: 700 }}>{verdictTxt}</div>
        </div>
      </div>

      {/* 口径免责（常驻，2026-11-07 参考 wj624/shenlong 口径自律） */}
      <div className="hint" style={{ margin: '0 0 10px', padding: '6px 10px', borderLeft: '3px solid var(--border)', fontSize: 11, color: 'var(--muted)' }}>
        ⚠️ 口径说明：每日净申购 = 全市场申赎（份额差×收盘价），含所有投资者，<b>不能精确区分国家队</b>，仅方向性跟踪；
        真实持仓以基金半年报/年报「十大持有人」为准（半年频，滞后≤6 个月）。
      </div>

      {/* 协同出击 + 强度指数 + 状态 */}
      <div className="panel" style={{ marginBottom: 12, padding: '10px 14px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 20, flexWrap: 'wrap' }}>
          <div>
            <div style={{ fontSize: 10, color: 'var(--muted)' }}>协同出击</div>
            <div style={{ fontSize: 20, fontWeight: 700, color: lastS >= 70 ? 'var(--up)' : 'var(--muted)' }}>{lastS}<span style={{ fontSize: 11 }}>%</span></div>
            <div style={{ fontSize: 10, color: 'var(--muted)' }}>{last.subCount ?? '—'}/{last.etfCount ?? Object.keys(data.basket || []).length} 只同日申购</div>
          </div>
          <div>
            <div style={{ fontSize: 10, color: 'var(--muted)' }}>强度指数</div>
            <div style={{ fontSize: 20, fontWeight: 700, color: lastStr >= 80 ? 'var(--up)' : lastStr >= 50 ? 'var(--accent)' : 'var(--muted)' }}>{lastStr}<span style={{ fontSize: 11 }}>/100</span></div>
            <div style={{ fontSize: 10, color: 'var(--muted)' }}>净申购×协同×家数{last.rescue > 0 ? '·逆势' : ''}</div>
          </div>
          <div>
            <div style={{ fontSize: 10, color: 'var(--muted)' }}>状态</div>
            <div style={{ fontSize: 16, fontWeight: 700, color: defcon.color }}>{defcon.text}</div>
            <div style={{ fontSize: 10, color: stale ? 'var(--down)' : 'var(--muted)' }}>{stale ? '⚠ 数据滞后 ' : ''}{fmtD(last.date)} {wd(last.date)}</div>
          </div>
          <div style={{ flex: 1, minWidth: 100 }}>
            <div style={{ fontSize: 10, color: 'var(--muted)', marginBottom: 3 }}>强度条</div>
            <div style={{ height: 8, background: 'var(--panel)', borderRadius: 4, overflow: 'hidden' }}>
              <div style={{ height: '100%', width: lastStr + '%', background: lastStr >= 80 ? 'var(--up)' : lastStr >= 50 ? 'var(--accent)' : 'var(--muted)', borderRadius: 4, transition: 'width .3s' }} />
            </div>
          </div>
        </div>
      </div>

      {/* ═══ ② 持仓规模 ECharts 面积图（每日，自动更新）═══ */}
      <div className="panel" style={{ marginBottom: 12 }}>
        <h3>持仓规模走势<span className="page-tag">每日更新 · 29只宽基ETF合计（亿元）</span></h3>
        <MvChart daily={daily} peakDate={peakDay?.date} />
        <div className="hint">
          <b>怎么看</b>：规模骤增 + 指数急跌 = 国家队抄底（份额暴增）；规模持续缩水 = 国家队赎回/退出。当前位置 {pctOfPeak}% = {pctOfPeak < 50 ? '已从高点大幅回落，处于历史低位' : pctOfPeak < 75 ? '处于中位区间' : '处于高位'}。
          份额数据每个交易日 20:00 后自动同步参考站缓存（<b>数据日 {fmtD(last.date)}</b>）。
        </div>
      </div>

      {/* ═══ 长期持仓规模（季度，放在每日图下方）═══ */}
      <div className="panel" style={{ marginBottom: 12 }}>
        <h3>国家队持仓总规模 · 长期<span className="page-tag">2011→2026 季度 · 篮子合计净资产</span></h3>
        <div ref={ltRef} style={{ width: '100%', height: 260 }} />
        <div className="hint">
          <b>怎么读</b>：柱高 = 当季度末 29 只汇金宽基 ETF 合计净资产（亿元）· 柱的快速增长段 = 国家队大幅申购（护底）· 柱的缩水段 = 国家队赎回（退出）。
          数据来源：东财数据中心 gmbd（基金规模变动），季度披露口径（季度末后约 15-20 天更新）。 当前 49% 占比即相对历史峰值。
        </div>
      </div>

      {/* ═══ ④ 折叠详情 ═══ */}
      <details>
        <summary style={{ cursor: 'pointer', fontSize: 13, color: 'var(--muted)', padding: '6px 0' }}>📋 更多数据（今日各ETF申购 / 加仓指数 / 汇金仓位区间 / 大额申购日）</summary>

        {latestByEtf.length > 0 && (() => {
          const maxAbs = Math.max(...latestByEtf.map((x) => Math.abs(x.amountYi)), 1);
          return (
            <div className="panel" style={{ marginBottom: 6 }}>
              <h3 style={{ fontSize: 13 }}>今日申购 / 赎回 · 各ETF明细<span className="page-tag">{fmtD(last.date)} · 份额差×收盘价</span></h3>
              <table className="tbl compact">
                <thead><tr><th>ETF</th><th>份额变化</th><th>≈金额</th><th>占比条</th></tr></thead>
                <tbody>
                  {latestByEtf.map((x) => (
                    <tr key={x.code}>
                      <td className="name">{x.name}<small>{x.code}</small></td>
                      <td className={x.dShares >= 0 ? 'up' : 'down'} style={{ whiteSpace: 'nowrap' }}>{x.dShares >= 0 ? '+' : ''}{x.dShares} 亿份</td>
                      <td className={x.amountYi >= 0 ? 'up bold' : 'down bold'} style={{ whiteSpace: 'nowrap' }}>{x.amountYi >= 0 ? '+' : ''}{x.amountYi} 亿</td>
                      <td>
                        <div style={{ position: 'relative', height: 8, minWidth: 60 }}>
                          <div style={{ position: 'absolute', left: '50%', top: 0, bottom: 0, width: 1, background: 'var(--border)' }} />
                          <div style={{ position: 'absolute', top: 1, bottom: 1, borderRadius: 3, width: (Math.abs(x.amountYi) / maxAbs * 48) + '%', left: x.amountYi >= 0 ? '50%' : undefined, right: x.amountYi < 0 ? '50%' : undefined, background: x.amountYi >= 0 ? 'rgba(248,81,73,.75)' : 'rgba(46,204,143,.7)' }} />
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="hint" style={{ fontSize: 10 }}>红=净申购 绿=净赎回 · 条长=相对规模 · 排行按 |金额| 降序。盘中看不到当日份额（T+1），此表为最近交易日收盘口径；盘中大额放量以推送为准。</div>
            </div>
          );
        })()}

        {data.nf?.jiacang?.index?.length > 0 && (() => {
          const jc = data.nf.jiacang;
          const cur = jc.index.at(-1)?.idx;
          return (
            <div className="panel" style={{ marginBottom: 8 }}>
              <h3>加仓指数<span className="page-tag">首日=100 · 当前 {cur} · 点线看明细</span></h3>
              <JiaCangChart jiacang={jc} />
              <div className="hint">加仓指数 = 100 × 当日总份额 ÷ 区间首日总份额（{jc.dates?.[0]?.slice(0,4)}-{jc.dates?.[0]?.slice(4,6)}-{jc.dates?.[0]?.slice(6,8)} 起）· 高于 100 = 区间净加仓，低于 = 净减仓</div>
            </div>
          );
        })()}

        {data.nf?.jiacang?.delta?.length > 0 && (
          <div className="panel" style={{ marginBottom: 8 }}>
            <h3>每日份额变化<span className="page-tag">亿份 · 近120日 · 点柱看明细</span></h3>
            <DeltaChart delta={data.nf.jiacang.delta} daily={data.nf?.daily || []} />
            <div className="hint" style={{ fontSize: 10 }}>红=净申购 绿=净赎回 · 1月中下旬的连续大额赎回潮为真实数据（篮子总份额 6750→4219 亿份且未回补，与参考站市值峰值→低点一致）</div>
          </div>
        )}

        {(() => {
          const g = new Map();
          for (const x of data.basket || []) {
            if (!g.has(x.group)) g.set(x.group, []);
            g.get(x.group).push(x);
          }
          return [...g.entries()].map(([grp, list]) => (
            <div className="panel" style={{ marginBottom: 6 }} key={grp}>
              <h3 style={{ fontSize: 13 }}>{grp} <span className="page-tag">{list.length} 只</span></h3>
              <table className="tbl compact">
                <thead><tr><th>名称</th><th>涨跌幅</th><th>成交额</th></tr></thead>
                <tbody>
                  {list.map((x) => (
                    <tr key={x.code}>
                      <td className="name">{x.name}<small>{x.code}</small></td>
                      <td className={x.pct >= 0 ? 'up' : 'down'}>{x.pct != null ? fmtPct(x.pct) : '-'}</td>
                      <td className="bold">{x.amountYi != null ? x.amountYi + ' 亿' : '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ));
        })()}

        {huijin.length > 0 && (
          <div className="panel" style={{ marginBottom: 6 }}>
            <h3 style={{ fontSize: 13 }}>汇金仓位区间<span className="page-tag">M3 估算 · 十大持有人真值锚定</span></h3>
            <table className="tbl compact">
              <thead><tr><th>ETF</th><th>汇金占比A</th><th>当前区间</th></tr></thead>
              <tbody>
                {huijin.slice(0, 15).map((x) => (
                  <tr key={x.code}>
                    <td className="name">{x.name}<small>{x.code}</small></td>
                    <td className="muted">{x.A}%<small> {x.asOf?.slice(5).replace('-', '/')}</small></td>
                    <td className="bold" style={{ color: x.lo >= 50 ? 'var(--up)' : x.hi <= 30 ? 'var(--muted)' : 'var(--accent)' }}>
                      {x.lo}% ~ {x.hi}%{x.hi > 100 && <small style={{ color: 'var(--down)' }}> 超峰</small>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="hint" style={{ fontSize: 10 }}>
              口径（huijin-monitor）：区间 = [B−(1−A), B] · B = 当前份额÷历史峰值份额（2021→今）· A = 半年报/年报汇金占比（新浪十大持有人，{huijin[0]?.asOf} 抓取）。
              假设其余持有人份额不变，故为宽区间估计；hi&gt;100% 说明份额已超峰值，锚定失真，仅看趋势。
            </div>
          </div>
        )}

        {(data.nf?.daily || []).filter((d) => d.netYi > 100).length > 0 && (
          <div className="panel" style={{ marginBottom: 6 }}>
            <h3 style={{ fontSize: 13 }}>大额净申购日<span className="page-tag">净买入 &gt; 100 亿</span></h3>
            <table className="tbl compact">
              <tbody>
                {(data.nf?.daily || []).filter((d) => d.netYi > 100).sort((a, b) => b.netYi - a.netYi).slice(0, 10).map((d) => (
                  <tr key={d.date}><td className="name">{fmtD(d.date)}</td><td className="up bold">净申购 {d.netYi} 亿</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </details>
    </div>
  );
}
