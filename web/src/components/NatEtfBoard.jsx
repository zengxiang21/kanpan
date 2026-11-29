// 国家队ETF持仓看板（2026-11-07 完整重写：ECharts 专业图表 + 协同出击/强度指数/逐日明细）
import { useEffect, useRef, useState } from 'react';
import echarts from '../lib/echarts.js';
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
          // 手机窄屏用紧凑气泡（2026-11-13 用户反馈「气泡太大」）：
          // 全明细版 min-width 158 + 6 行字，在 390px 屏上盖住大半个图。
          // 紧凑版 = 3 行小字（净额/强度/协同 + Top1 指数），全明细桌面保留。
          const narrow = (ref.current?.clientWidth || 900) < 420;
          if (narrow) {
            const bi1 = Object.entries(d.byIdx || {}).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, 1);
            const biHtml = bi1.length ? `<br/><span style="color:#9aa0a6">└ ${bi1.map(([k, x]) => `${k} <b style="color:${x >= 0 ? '#f85151' : '#2ecc8f'}">${x >= 0 ? '+' : ''}${x}亿</b>`).join(' · ')}</span>` : '';
            return `<div style="font-size:11px;line-height:1.45;white-space:nowrap">`
              + `<b>${p.name.slice(5)}</b> ${wd(d.date)}`
              + ` · 净${up ? '申购' : '赎回'} <b style="color:${up ? '#ff4713' : '#00875a'};font-size:13px">${up ? '+' : ''}${v} 亿</b><br/>`
              + `强度 <b style="color:${stColor}">${sc(d.strength)}</b> · 协同 ${sc(d.synergy)}% · 申购 ${sc(d.subCount)} 只`
              + biHtml + `</div>`;
          }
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
    const vals = (intra.bars || []).map((v) => +(Number(v) || 0).toFixed(3));
    const yest = intra.yestBars || null;
    chart.current.setOption({
      tooltip: {
        trigger: 'axis', confine: true,
        formatter: (ps) => {
          const p = ps[0];
          const y = yest ? yest[p.dataIndex] : null;
          return `<b>${p.name}</b><br/>今日：<b style="color:#f85151">${p.value} 亿元</b>`
            + (y != null ? `<br/><span style="color:#9aa0a6">昨日同刻 ${y} 亿元</span>` : '');
        },
      },
      grid: { left: 50, right: 12, top: 16, bottom: 24 },
      xAxis: { type: 'category', data: dates, axisLabel: { fontSize: 10, color: '#8a8a8a', interval: Math.floor(dates.length / 6) }, axisLine: { lineStyle: { color: '#333' } } },
      yAxis: { type: 'value', name: '亿元', nameTextStyle: { fontSize: 10, color: '#8a8a8a' }, axisLabel: { fontSize: 10, color: '#8a8a8a' }, splitLine: { lineStyle: { color: '#1a1a2e' } } },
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

export default function NatEtfBoard({ onOpenStock }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);
  const ltRef = useRef(null);
  const ltChart = useRef(null);
  // 分步渐进加载：核心份额数据 /api/natflow 到达即秒开首屏，不再被 nationaletf / intraday 任何一路拖死
  const load = () => {
    api('natflow').then((nf) => {
      if (nf?.daily?.length) {
        setErr(null);
        setData((prev) => ({ ...(prev || {}), nf }));
      } else {
        setData((prev) => {
          if (!prev?.nf) setErr('国家队核心份额数据暂未就绪，请点下方按钮重试');
          return prev;
        });
      }
    }).catch(() => {
      setData((prev) => {
        if (!prev?.nf) setErr('加载超时或网络波动，请点下方按钮重试');
        return prev;
      });
    });
    api('nationaletf').then((nat) => {
      if (nat && typeof nat === 'object') {
        setData((prev) => ({ ...(prev || {}), ...nat, nf: prev?.nf, intra: prev?.intra }));
      }
    }).catch(() => {});
    api('natetf-intraday').then((intra) => {
      if (intra && !intra.error) {
        setData((prev) => ({ ...(prev || {}), intra }));
      }
    }).catch(() => {});
  };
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
  }, [data?.holdings?.navSeries, data?.nf?.holdings?.navSeries]);

  // 手机端（≤768px）：外部参考 iframe 改为「新窗口按钮 + 默认折叠的懒加载嵌入」。
  // hook 必须在下方提前 return 之前声明（hooks 顺序纪律）。
  const [etfDetailView, setEtfDetailView] = useState('heat'); // 今日申赎明细：热力图（默认）/列表

  if (err && !data?.nf) return (
    <div className="natetf">
      <div className="empty">
        {err}
        <div style={{ marginTop: 10 }}>
          <button type="button" className="mini active-mini" onClick={() => { setErr(null); load(); }}>↻ 重新加载</button>
        </div>
      </div>
    </div>
  );
  if (!data?.nf) return <div className="natetf"><div className="empty">加载中…</div></div>;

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
  // 连续申赎方向 streak（2026-11-17 UI 优化：关键结论一眼可见）
  const streak = (() => {
    let n = 0;
    for (let i = daily.length - 1; i >= 0; i--) {
      const v = daily[i].netYi;
      if (i === daily.length - 1 && v === 0) break;
      if (v > 0) { if (n < 0) break; n++; }
      else if (v < 0) { if (n > 0) break; n--; }
      else break;
    }
    return n; // 正=连续净申购天数，负=连续净赎回天数
  })();
  const streakSum = (() => {
    const n = Math.abs(streak);
    if (!n) return 0;
    return +daily.slice(-n).reduce((s, x) => s + x.netYi, 0).toFixed(0);
  })();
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
      {/* ═══ Hero：今日国家队动向结论（2026-11-17 UI 优化：关键信息一眼可见）═══ */}
      <div className="panel" style={{ marginBottom: 12, borderColor: streak > 0 ? 'var(--up)' : streak < 0 ? 'var(--down)' : 'var(--border)', borderWidth: streak !== 0 ? 2 : 1 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 22, flexWrap: 'wrap' }}>
          <div style={{ minWidth: 220, flex: 1 }}>
            <div style={{ fontSize: 10, color: 'var(--muted)', display: 'flex', alignItems: 'center', gap: 6 }}>
              <span style={{ width: 8, height: 8, borderRadius: '50%', background: lastStr >= 50 ? 'var(--up)' : 'var(--muted)', display: 'inline-block', animation: 'natpulse 1.6s ease-in-out infinite' }} />
              国家队动向 · 数据日 {fmtD(last.date)}{stale ? <span style={{ color: 'var(--down)' }}>⚠滞后</span> : null}
            </div>
            <div style={{ fontSize: 21, fontWeight: 900, marginTop: 4 }}>
              {streak === 1
                ? <>当日净申购 <span style={{ color: 'var(--up)' }}>+{streakSum} 亿</span></>
                : streak === -1
                  ? <>当日净赎回 <span style={{ color: 'var(--down)' }}>{streakSum} 亿</span></>
                  : streak > 1
                    ? <>连续 <span style={{ color: 'var(--up)' }}>{streak}</span> 日净申购 · 合计 <span style={{ color: 'var(--up)' }}>+{streakSum} 亿</span></>
                    : streak < -1
                      ? <>连续 <span style={{ color: 'var(--down)' }}>{Math.abs(streak)}</span> 日净赎回 · 合计 <span style={{ color: 'var(--down)' }}>{streakSum} 亿</span></>
                      : <>最新一日 <span className="muted">无净变动</span></>}
            </div>
            <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 3 }}>
              最新净额 <b className={last.netYi >= 0 ? 'up' : 'down'}>{last.netYi >= 0 ? '+' : ''}{last.netYi} 亿</b> · {defcon.text} · {verdictTxt} · 占历史峰值 {pctOfPeak}%
            </div>
          </div>
          <div style={{ minWidth: 200 }}>
            <div style={{ fontSize: 10, color: 'var(--muted)', marginBottom: 3 }}>强度指数 <b style={{ color: lastStr >= 50 ? 'var(--accent)' : 'var(--muted)' }}>{lastStr}/100</b></div>
            <div style={{ height: 8, background: 'var(--panel)', borderRadius: 4, overflow: 'hidden' }}>
              <div style={{ height: '100%', width: lastStr + '%', background: lastStr >= 80 ? 'var(--up)' : lastStr >= 50 ? 'var(--accent)' : 'var(--muted)', borderRadius: 4, transition: 'width .4s' }} />
            </div>
            <div style={{ fontSize: 10, color: 'var(--muted)', marginTop: 4 }}>
              协同度 <b>{lastS}%</b>（{last.netYi < 0 ? `${last.redCount ?? '—'}/${last.etfCount ?? '—'} 只赎回` : `${last.subCount ?? '—'}/${last.etfCount ?? '—'} 只申购`}）· {defcon.text}
            </div>
          </div>
        </div>
      </div>

      {/* ═══ 三大 KPI ═══ */}
      <div className="cards" style={{ marginBottom: 10 }}>
        <div className="card" style={{ borderColor: 'var(--accent)' }}>
          <div className="k">国家队持仓规模</div>
          <div className="v" style={{ fontSize: 24 }}>{cur} <span style={{ fontSize: 12 }}>亿</span></div>
          <div className="note">{last.etfCount || 55} 只宽基 ETF · 份额口径</div>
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
            <h3>盘中实时 · 国家队篮子放量监控（16 只宽基合计）<span className="page-tag">{it.time} · 每60秒自动刷新</span></h3>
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
                <div style={{ fontSize: 10, color: 'var(--muted)' }}>{it.baseYi != null ? `${it.baseMode || '基准'} ${it.baseYi} 亿` : '昨日基准待积累'}</div>
              </div>
            </div>
            {/* 今日分时成交额（红柱）× 昨日同刻（灰虚线基准） */}
            {it.times?.length > 0 && <MinuteChart intra={it} />}
            {/* 实时行情条（横向滚动） */}
            {basket.length > 0 && (
              <div style={{ display: 'flex', gap: 6, overflowX: 'auto', paddingBottom: 4 }}>
                {basket.map((x) => {
                  const nm = String(x.name || x.code || '');
                  return (
                  <div key={x.code} style={{ flex: '0 0 auto', padding: '4px 8px', borderRadius: 6, border: '1px solid var(--border)', textAlign: 'center' }}>
                    <div style={{ fontSize: 10, color: 'var(--muted)', whiteSpace: 'nowrap' }}>{nm.length > 8 ? nm.slice(0, 8) : nm}</div>
                    <div style={{ fontSize: 12, fontWeight: 700, color: x.pct >= 0 ? 'var(--up)' : 'var(--down)' }}>{x.pct != null ? (x.pct >= 0 ? '+' : '') + x.pct.toFixed(2) + '%' : '-'}</div>
                    <div style={{ fontSize: 9, color: 'var(--muted)' }}>{x.amountYi != null ? x.amountYi + ' 亿' : '-'}</div>
                  </div>
                  );
                })}
              </div>
            )}
            {/* 分时脉冲流水 */}
            {(it.events || []).length > 0 && (
              <div style={{ marginTop: 8 }}>
                <div style={{ fontSize: 11, color: 'var(--muted)', marginBottom: 4 }}>分时放量脉冲（≥1亿 且 ≥2×）</div>
                {(it.events || []).map((e, i) => (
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
          </div>
        );
      })()}

      {/* ═══ 每日净申购（点柱看逐日明细）═══ */}
      <div className="panel" style={{ marginBottom: 10 }}>
        <h3>每日净申购 / 赎回<span className="page-tag">白边=强信号(≥80) · 全市场份额差×收盘价</span></h3>
        <NetChart daily={daily.slice(-250)} />
      </div>

      {/* ═══ ② 持仓规模 ECharts 面积图（每日，自动更新）═══ */}
      <div className="panel" style={{ marginBottom: 10 }}>
        <h3>持仓规模走势<span className="page-tag">宽基篮子合计(亿) · 占峰值 {pctOfPeak}% · {fmtD(last.date)}</span></h3>
        <MvChart daily={daily} peakDate={peakDay?.date} />
      </div>

      {/* ═══ ③ 折叠详情（修复原重复嵌套 details，合并为单层抽屉）═══ */}
      <details className="panel v2-fold" style={{ marginBottom: 10 }} onToggle={(e) => { if (e.target.open) setTimeout(() => ltChart.current?.resize(), 60); }}>
        <summary>📋 更多数据（长期季度规模 · 今日各ETF申赎 · 加仓指数 · 汇金区间 · 大额申购日）</summary>
        <div style={{ marginTop: 10 }}>
          <div className="panel" style={{ marginBottom: 8 }}>
            <h3>国家队持仓总规模 · 长期<span className="page-tag">2011→2026 季度净资产(亿)</span></h3>
            <div ref={ltRef} style={{ width: '100%', height: 240 }} />
          </div>

        {latestByEtf.length > 0 && (() => {
          const maxAbs = Math.max(...latestByEtf.map((x) => Math.abs(x.amountYi)), 1);
          // 热力图：按 |金额| 降序，红=净申购 绿=净赎回，色深=相对规模
          const heat = [...latestByEtf].sort((a, b) => Math.abs(b.amountYi) - Math.abs(a.amountYi));
          const tile = (x, w) => {
            const inten = Math.min(1, Math.abs(x.amountYi) / maxAbs);
            const bg = x.amountYi >= 0 ? `rgba(248,81,73,${0.15 + inten * 0.55})` : `rgba(46,204,143,${0.15 + inten * 0.55})`;
            const nm = String(x.name || x.code || '');
            return (
              <div key={x.code} style={{ width: w, background: bg, borderRadius: 6, padding: '6px 8px', border: '1px solid var(--border)' }}>
                <div style={{ fontSize: 11, fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={nm}>{nm.length > 9 ? nm.slice(0, 9) : nm}</div>
                <div style={{ fontSize: 13, fontWeight: 800, color: x.amountYi >= 0 ? '#ffb3b3' : '#a8e6cf' }}>{x.amountYi >= 0 ? '+' : ''}{x.amountYi} 亿</div>
                <div style={{ fontSize: 9, color: 'var(--muted)' }}>份额{x.dShares >= 0 ? '+' : ''}{x.dShares} 亿份</div>
              </div>
            );
          };
          return (
            <div className="panel" style={{ marginBottom: 6 }}>
              <h3 style={{ fontSize: 13, display: 'flex', alignItems: 'center', gap: 8 }}>
                今日申购 / 赎回 · 各ETF
                <span className="page-tag">{fmtD(last.date)} · 份额差×收盘价</span>
                <span style={{ marginLeft: 'auto', display: 'flex', gap: 4 }}>
                  <button className={`mini ${etfDetailView === 'heat' ? 'active-mini' : ''}`} onClick={() => setEtfDetailView('heat')}>热力图</button>
                  <button className={`mini ${etfDetailView === 'list' ? 'active-mini' : ''}`} onClick={() => setEtfDetailView('list')}>列表</button>
                </span>
              </h3>
              {etfDetailView === 'heat' ? (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {heat.map((x) => tile(x, 'calc(20% - 6px)'))}
                </div>
              ) : (
                <table className="tbl compact">
                  <thead><tr><th>ETF</th><th>份额变化</th><th>≈金额</th><th>占比条</th></tr></thead>
                  <tbody>
                    {latestByEtf.map((x) => (
                      <tr key={x.code}>
                        <td className="name"><span className="name-link" onClick={() => onOpenStock && onOpenStock(String(x.code).padStart(6, '0'), x.name)}>{x.name}</span><small>{x.code}</small></td>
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
              )}
              <div className="hint" style={{ fontSize: 10 }}>红=净申购 绿=净赎回 · 色深/条长=相对规模 · 按 |金额| 降序。盘中看不到当日份额（T+1），此为最近交易日收盘口径；盘中大额放量以推送为准。</div>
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
                      <td className="name"><span className="name-link" onClick={() => onOpenStock && onOpenStock(String(x.code).padStart(6, '0'), x.name)}>{x.name}</span><small>{x.code}</small></td>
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
                      <td className="name"><span className="name-link" onClick={() => onOpenStock && onOpenStock(String(x.code).padStart(6, '0'), x.name)}>{x.name}</span><small>{x.code}</small></td>
                      <td className="muted">{x.A}%<small style={{ display: 'block' }}>{x.asOf?.slice(5).replace('-', '/')}</small></td>
                      <td className="bold" style={{ color: x.lo >= 50 ? 'var(--up)' : x.hi <= 30 ? 'var(--muted)' : 'var(--accent)' }}>
                        {x.lo}%~{x.hi}%{x.hi > 100 && <small style={{ color: 'var(--down)' }}> 超峰</small>}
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
        </div>
      </details>

      {/* ═══ 16 只宽基篮子 · 日度申赎全景热力图（折叠）═══ */}
      {data.nf?.perEtf?.etfs?.length > 0 && (() => {
        const pe = data.nf.perEtf;
        const maxAbs = Math.max(...pe.etfs.flatMap((e) => e.deltas.map((v) => Math.abs(v ?? 0))), 1);
        const color = (v) => {
          if (v == null) return 'var(--panel)';
          const i = Math.min(1, Math.abs(v) / maxAbs);
          return v >= 0 ? `rgba(248,81,73,${0.12 + i * 0.6})` : `rgba(46,204,143,${0.12 + i * 0.6})`;
        };
        return (
          <details className="panel v2-fold">
            <summary>🧊 {pe.etfs.length} 只宽基 ETF · 日度申赎热力矩阵（红=净申购 · 绿=净赎回）</summary>
            <div style={{ overflowX: 'auto', marginTop: 8 }}>
              <table className="tbl compact" style={{ minWidth: 560 }}>
                <thead>
                  <tr>
                    <th style={{ position: 'sticky', left: 0, background: 'var(--panel)', zIndex: 1 }}>ETF</th>
                    {pe.dates.map((d) => <th key={d} style={{ fontSize: 9, padding: '3px 2px', whiteSpace: 'nowrap' }}>{d}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {pe.etfs.map((e) => (
                    <tr key={e.code}>
                      <td className="name" style={{ position: 'sticky', left: 0, background: 'var(--panel)', zIndex: 1, fontSize: 11, whiteSpace: 'nowrap' }}>{String(e.name || e.code || '').replace(/ETF|基金/g, '')}</td>
                      {e.deltas.map((v, i) => (
                        <td key={i} style={{ padding: '3px 2px' }}>
                          <div style={{ background: color(v), borderRadius: 3, height: 22, minWidth: 30, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 9, fontWeight: 700, color: v != null && Math.abs(v) / maxAbs > 0.45 ? '#fff' : 'var(--muted)' }} title={`${e.name} ${pe.dates[i]}：${v == null ? '无数据' : `${v > 0 ? '+' : ''}${v}亿`}`}>
                            {v != null && Math.abs(v) / maxAbs > 0.3 ? Math.abs(v).toFixed(1) : ''}
                          </div>
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        );
      })()}
    </div>
  );
}
